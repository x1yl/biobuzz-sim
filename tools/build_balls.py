"""Offline AndyMark BIOBUZZ ball CAD -> web GLB converter.

Reads the three ball STEP files, tessellates the CAD, welds, decimates to a
browser-friendly triangle budget and writes centred, metre-scale GLBs:
    pollen.glb, nectar_red.glb, nectar_blue.glb
"""
from __future__ import annotations
import os, sys, time
import numpy as np
import trimesh
from OCP.STEPControl import STEPControl_Reader
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRep import BRep_Tool
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'models')

JOBS = [
    # file, name, triangle budget, sRGB, nominal CAD radius (mm)
    ('am-5851_yellow Pollen.STEP', 'pollen', 1400, (0.96, 0.74, 0.12), 35.56),
    ('am-5852_red Red Alliance Nectar.STEP', 'nectar_red', 1900, (0.86, 0.18, 0.22), 45.974),
    ('am-5852_blue Blue Alliance Nectar.STEP', 'nectar_blue', 1900, (0.18, 0.42, 0.90), 45.974),
]

def load_mesh(path, defl=0.18, ang=0.28):
    r = STEPControl_Reader()
    if not r.ReadFile(path):
        raise RuntimeError('STEP read failed: ' + path)
    r.TransferRoots()
    sh = r.OneShape()
    BRepMesh_IncrementalMesh(sh, defl, False, ang, True)
    verts, tris = [], []
    ex = TopExp_Explorer(sh, TopAbs_FACE)
    while ex.More():
        f = TopoDS.Face(ex.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(f, loc)
        if tri is not None:
            tr = loc.Transformation()
            base = len(verts)
            for i in range(1, tri.NbNodes() + 1):
                p = tri.Node(i).Transformed(tr)
                verts.append((p.X(), p.Y(), p.Z()))
            rev = f.Orientation() == TopAbs_REVERSED
            for i in range(1, tri.NbTriangles() + 1):
                a, b, c = tri.Triangle(i).Get()
                if rev:
                    tris.append((base + a - 1, base + c - 1, base + b - 1))
                else:
                    tris.append((base + a - 1, base + b - 1, base + c - 1))
        ex.Next()
    return np.asarray(verts, np.float64), np.asarray(tris, np.int64)

def weld(v, f, tol=1e-4):
    key = np.round(v / tol).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.ravel()
    acc = np.zeros((inv.max() + 1, 3), np.float64)
    cnt = np.zeros(inv.max() + 1, np.float64)
    np.add.at(acc, inv, v)
    np.add.at(cnt, inv, 1.0)
    nv = (acc / cnt[:, None]).astype(np.float32)
    nf = inv[f]
    ok = (nf[:, 0] != nf[:, 1]) & (nf[:, 1] != nf[:, 2]) & (nf[:, 0] != nf[:, 2])
    return nv, nf[ok].astype(np.int32)

def simplify(v, f, target):
    import pyfqmr
    s = pyfqmr.Simplify()
    s.setMesh(v.astype('float64'), f.astype('int32'))
    s.simplify_mesh(target_count=int(target), aggressiveness=8, preserve_border=True, verbose=False)
    nv, nf, _ = s.getMesh()
    if nv is None or len(nf) == 0:
        raise RuntimeError('decimation failed')
    return nv.astype(np.float32), nf.astype(np.int32)

def main():
    os.makedirs(OUT, exist_ok=True)
    for fn, name, budget, rgb, nominal_r in JOBS:
        t0 = time.time()
        v, f = load_mesh(os.path.join(ROOT, fn))
        v = v / 1000.0  # mm -> m
        v -= (v.min(0) + v.max(0)) / 2.0
        v, f = weld(v, f)
        raw = len(f)
        nv, nf = simplify(v, f, budget)
        # re-centre after simplification, then normalise to a unit bounding radius so the
        # renderer can simply scale by the physics radius (ball.r) for every element
        nv -= (nv.min(0) + nv.max(0)) / 2.0
        max_r = float(np.linalg.norm(nv, axis=1).max())
        nv = nv * ((nominal_r / 1000.0) / max_r)
        mesh = trimesh.Trimesh(vertices=nv, faces=nf, process=False)
        ext = mesh.extents
        print(f'{name}: raw {raw} tris -> {len(nf)} tris, verts {len(nv)}, radius {max_r*1000:.2f} mm, unit bbox {np.round(ext*1000,1)} mm, watertight={mesh.is_watertight}, t={time.time()-t0:.1f}s')
        from trimesh.visual.material import PBRMaterial
        def lin(c):
            return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
        mat = PBRMaterial(name=name + '_mat', baseColorFactor=[lin(rgb[0]), lin(rgb[1]), lin(rgb[2]), 1.0], metallicFactor=0.0, roughnessFactor=0.62, doubleSided=True)
        mesh.visual = trimesh.visual.TextureVisuals(material=mat)
        scene = trimesh.Scene()
        scene.add_geometry(mesh, node_name=name, geom_name=name)
        out = os.path.join(OUT, name + '.glb')
        scene.export(out)
        print('  wrote', out, os.path.getsize(out), 'bytes')

if __name__ == '__main__':
    main()
