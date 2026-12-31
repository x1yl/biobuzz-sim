"""Offline CAD -> web-ready GLB converter for the ByteKnights V4 robot.

Reads the per-assembly STEP files in ``ByteKnights V4 2026-27/`` with OpenCascade
(OCP), tessellates + welds + decimates them (pyfqmr) and writes compact GLB models
into ``public/models/`` in the robot-local simulation frame:

    three.js local x = sim forward  = (199 - CAD_Y) / 1000   (robot centre at CAD y=199)
    three.js local y = sim up       = CAD_Z / 1000
    three.js local z = -sim left    = -CAD_X / 1000

Usage:
    python tools/build_cad.py static
    python tools/build_cad.py turret
    python tools/build_cad.py wheels
"""
from __future__ import annotations

import json
import math
import os
import sys
import time

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAD_DIR = os.path.join(ROOT, "ByteKnights V4 2026-27")
OUT_DIR = os.path.join(ROOT, "public", "models")

from OCP.STEPControl import STEPControl_Reader  # noqa: E402
from OCP.IFSelect import IFSelect_RetDone  # noqa: E402
from OCP.BRepMesh import BRepMesh_IncrementalMesh  # noqa: E402
from OCP.BRep import BRep_Tool  # noqa: E402
from OCP.TopExp import TopExp_Explorer  # noqa: E402
from OCP.TopAbs import TopAbs_SOLID, TopAbs_FACE, TopAbs_REVERSED  # noqa: E402
from OCP.TopLoc import TopLoc_Location  # noqa: E402
from OCP.TopoDS import TopoDS  # noqa: E402
from OCP.Bnd import Bnd_Box  # noqa: E402
from OCP.BRepBndLib import BRepBndLib  # noqa: E402
from OCP.GProp import GProp_GProps  # noqa: E402
from OCP.BRepGProp import BRepGProp  # noqa: E402


def find_file(prefix: str) -> str:
    for name in os.listdir(CAD_DIR):
        if name.startswith(prefix) and name.endswith(".step"):
            return os.path.join(CAD_DIR, name)
    raise FileNotFoundError(prefix)


def load_shape(path: str):
    reader = STEPControl_Reader()
    if reader.ReadFile(path) != IFSelect_RetDone:
        raise RuntimeError("STEP read failed: " + path)
    reader.TransferRoots()
    return reader.OneShape()


def solid_volume_cm3(solid) -> float:
    try:
        props = GProp_GProps()
        BRepGProp.VolumeProperties_s(solid, props)
        return props.Mass() / 1000.0
    except Exception:
        return 0.0


def solid_bbox_diag(solid) -> float:
    try:
        box = Bnd_Box()
        BRepBndLib.Add_s(solid, box, False)
        mn, mx = box.CornerMin(), box.CornerMax()
        return math.sqrt((mx.X() - mn.X()) ** 2 + (mx.Y() - mn.Y()) ** 2 + (mx.Z() - mn.Z()) ** 2)
    except Exception:
        return 999.0


def mesh_solid_faces(solid):
    """Extract already-tessellated triangles of a solid's faces."""
    verts = []
    tris = []
    explorer = TopExp_Explorer(solid, TopAbs_FACE)
    while explorer.More():
        face = TopoDS.Face(explorer.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            n_nodes = tri.NbNodes()
            base = len(verts)
            for i in range(1, n_nodes + 1):
                p = tri.Node(i)
                p = p.Transformed(trsf)
                verts.append((p.X(), p.Y(), p.Z()))
            rev = face.Orientation() == TopAbs_REVERSED
            for i in range(1, tri.NbTriangles() + 1):
                t = tri.Triangle(i)
                a, b, c = t.Get()
                if rev:
                    b, c = c, b
                if a == b or b == c or a == c:
                    continue
                tris.append((base + a - 1, base + b - 1, base + c - 1))
        explorer.Next()
    if not verts or not tris:
        return None, None
    return np.asarray(verts, dtype=np.float32), np.asarray(tris, dtype=np.int32)


def weld(verts: np.ndarray, faces: np.ndarray):
    rounded = np.round(verts, 2)
    _, idx, inv = np.unique(rounded, axis=0, return_index=True, return_inverse=True)
    v = verts[idx]
    f = inv[faces]
    ok = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])
    return v, f[ok]


def simplify_mesh(verts: np.ndarray, faces: np.ndarray, target_tris: int):
    if len(faces) <= max(target_tris, 8):
        return verts, faces
    try:
        import pyfqmr

        s = pyfqmr.Simplify()
        s.setMesh(verts.astype("float64"), faces.astype("int32"))
        s.simplify_mesh(
            target_count=max(8, int(target_tris)),
            aggressiveness=8,
            preserve_border=True,
            verbose=False,
        )
        v, f, _ = s.getMesh()
        if v is None or len(f) == 0:
            return verts, faces
        return v.astype(np.float32), f.astype(np.int32)
    except Exception as exc:  # pragma: no cover - fallback if decimator fails
        print("  simplify failed:", exc)
        return verts, faces


def convert_assembly(
    prefix: str,
    transform,
    defl: float,
    ang: float = 0.7,
    min_diag: float = 10.0,
    min_vol: float = 0.12,
    tri_budget: int = 8000,
    max_tris_per_solid: int = 1400,
):
    """Return (verts, faces) for one assembly file in output coordinates."""
    path = find_file(prefix)
    t0 = time.time()
    shape = load_shape(path)
    print(f"[{prefix}] loaded in {time.time()-t0:.1f}s: {os.path.basename(path)}")
    t1 = time.time()
    BRepMesh_IncrementalMesh(shape, defl, False, ang, True)
    print(f"[{prefix}] tessellated in {time.time()-t1:.1f}s")

    raw_parts = []
    total_raw = 0
    total_solids = 0
    kept_solids = 0
    exp = TopExp_Explorer(shape, TopAbs_SOLID)
    while exp.More():
        solid = exp.Current()
        total_solids += 1
        exp.Next()
        if solid_volume_cm3(solid) < min_vol or solid_bbox_diag(solid) < min_diag:
            continue
        v, f = mesh_solid_faces(solid)
        if v is None or len(f) == 0:
            continue
        v, f = weld(v, f)
        if len(f) == 0:
            continue
        kept_solids += 1
        total_raw += len(f)
        raw_parts.append((v, f))

    print(
        f"[{prefix}] solids {kept_solids}/{total_solids} raw tris {total_raw} "
        f"({time.time()-t1:.1f}s)"
    )
    if total_raw == 0:
        return None, None

    # Budget: split proportionally, cap per solid, floor 12 tris.
    scale = min(1.0, tri_budget / total_raw)
    out_v = []
    out_f = []
    base = 0
    t2 = time.time()
    for v, f in raw_parts:
        target = int(min(max_tris_per_solid, max(12, math.ceil(len(f) * scale))))
        if len(f) > target:
            v, f = simplify_mesh(v, f, target)
        v = transform(v)
        out_v.append(v)
        out_f.append(f + base)
        base += len(v)
    verts = np.vstack(out_v).astype(np.float32)
    faces = np.vstack(out_f).astype(np.int32)
    print(
        f"[{prefix}] simplified to {len(faces)} tris / {len(verts)} verts "
        f"({time.time()-t2:.1f}s, total {time.time()-t0:.1f}s)"
    )
    return verts, faces


def make_robot_transform(origin_fwd=0.0, origin_up=0.0, origin_left=0.0):
    """CAD mm -> three.js robot-local metres (optional subtract of pivot offset)."""
    def tf(v: np.ndarray) -> np.ndarray:
        x = (199.0 - v[:, 1]) / 1000.0 - origin_fwd
        y = v[:, 2] / 1000.0 - origin_up
        z = -v[:, 0] / 1000.0 + origin_left
        return np.stack([x, y, z], axis=1).astype(np.float32)

    return tf


def export_glb(path: str, groups: list[dict]):
    """groups: [{name, verts, faces, color:[r,g,b,a], metallic, roughness}]"""
    import trimesh
    from trimesh.visual.material import PBRMaterial

    scene = trimesh.Scene()
    total_tris = 0
    for g in groups:
        v, f = g["verts"], g["faces"]
        if v is None or f is None or len(f) == 0:
            continue
        total_tris += len(f)
        mesh = trimesh.Trimesh(vertices=v, faces=f, process=False)
        color = g.get("color", [0.6, 0.62, 0.65, 1.0])
        rgba = [int(max(0, min(1, c)) * 255) for c in color[:3]] + [255]
        mat = PBRMaterial(
            name=g["name"] + "_mat",
            baseColorFactor=rgba,
            metallicFactor=g.get("metallic", 0.35),
            roughnessFactor=g.get("roughness", 0.55),
            doubleSided=True,
        )
        mesh.visual = trimesh.visual.TextureVisuals(material=mat)
        scene.add_geometry(mesh, node_name=g["name"], geom_name=g["name"])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    scene.export(path)
    size_mb = os.path.getsize(path) / (1024 * 1024)
    print(f"WROTE {path}: {total_tris} tris, {size_mb:.2f} MB")


# ---------------------------------------------------------------------------
# Model recipes
# ---------------------------------------------------------------------------
STATIC_PARTS = [
    # prefix, color (RGB 0..1), metallic, roughness, budget, min_diag, min_vol
    ("a1eee8b3f0", [0.16, 0.18, 0.21], 0.55, 0.45, 7000, 9.0, 0.15),   # Frame Plates
    ("69750f9863", [0.30, 0.33, 0.37], 0.55, 0.45, 5500, 7.0, 0.10),   # Drivetrain Motors and Pinions
    ("c053012ce3", [0.62, 0.65, 0.70], 0.80, 0.35, 2500, 6.0, 0.08),   # Drivetrain Axles
    ("133538597f", [0.22, 0.26, 0.32], 0.45, 0.50, 4500, 7.0, 0.15),   # Ramp and Front Plate
    ("bd904a84c0", [0.27, 0.30, 0.35], 0.50, 0.48, 4000, 7.0, 0.10),   # Intake Feed Motors and Mounts
    ("0f64a39bb6", [0.95, 0.66, 0.10], 0.35, 0.42, 1800, 7.0, 0.10),   # Funnels and Railings
    ("8031b692e4", [0.14, 0.17, 0.20], 0.45, 0.50, 600, 9.0, 0.20),    # Deck Plate
    ("d67c92867c", [0.12, 0.30, 0.58], 0.25, 0.55, 300, 15.0, 1.0),    # Battery
    ("1eaba0862f", [0.40, 0.44, 0.49], 0.70, 0.40, 3800, 7.0, 0.08),   # Frame Standoffs Spacers and Brackets
    ("6cc92feec9", [0.55, 0.58, 0.62], 0.75, 0.38, 2200, 7.0, 0.08),   # Ramp Shafts and Standoffs
    ("3d9f1d3463", [0.90, 0.60, 0.08], 0.35, 0.45, 1600, 8.0, 0.15),   # Funnel
    ("0554299b86", [0.16, 0.44, 0.28], 0.20, 0.65, 1200, 6.0, 0.05),   # Pollen Sensor
    ("16636f7ec5", [0.58, 0.14, 0.14], 0.20, 0.65, 900, 7.0, 0.05),    # Color Sensor V3
    ("fe7f11ca9d", [0.72, 0.18, 0.16], 0.30, 0.50, 700, 7.0, 0.05),    # Power Switch
    ("5b1f080d91", [0.20, 0.22, 0.25], 0.30, 0.55, 900, 7.0, 0.05),    # Power Block
    ("d15edd4b0c", [0.88, 0.60, 0.12], 0.40, 0.45, 700, 6.0, 0.04),    # Gate Stops
    ("07e1b47da1", [0.95, 0.67, 0.12], 0.35, 0.42, 4200, 10.0, 0.30),  # Flower Arms and Blade
]

TURRET_AXIS_FWD = -0.056
TURRET_AXIS_LEFT = 0.0
TURRET_AXIS_UP = 0.255


def build_static():
    groups = []
    for prefix, color, metallic, rough, budget, min_diag, min_vol in STATIC_PARTS:
        try:
            v, f = convert_assembly(
                prefix,
                make_robot_transform(),
                defl=1.4,
                ang=0.75,
                min_diag=min_diag,
                min_vol=min_vol,
                tri_budget=budget,
                max_tris_per_solid=1200,
            )
        except Exception as exc:
            print(f"[{prefix}] FAILED: {exc}")
            continue
        if v is None:
            continue
        groups.append(
            dict(
                name=prefix,
                verts=v,
                faces=f,
                color=color + [1.0],
                metallic=metallic,
                roughness=rough,
            )
        )
    export_glb(os.path.join(OUT_DIR, "robot_static.glb"), groups)


def build_turret():
    # 29b2fbf615 is the complete rotating turret / shooter / flywheel assembly.
    v, f = convert_assembly(
        "29b2fbf615",
        make_robot_transform(TURRET_AXIS_FWD, TURRET_AXIS_UP, TURRET_AXIS_LEFT),
        defl=1.8,
        ang=0.85,
        min_diag=11.0,
        min_vol=0.20,
        tri_budget=22000,
        max_tris_per_solid=1500,
    )
    groups = []
    if v is not None:
        groups.append(
            dict(
                name="turret",
                verts=v,
                faces=f,
                color=[0.72, 0.75, 0.80, 1.0],
                metallic=0.65,
                roughness=0.4,
            )
        )
    # add the funnel ring on top of the chassis (static base of the turret)
    try:
        v2, f2 = convert_assembly(
            "3d9f1d3463",
            make_robot_transform(),
            defl=1.2,
            ang=0.6,
            min_diag=8.0,
            min_vol=0.1,
            tri_budget=1000,
        )
        if v2 is not None:
            groups.append(
                dict(
                    name="funnel_ring",
                    verts=v2,
                    faces=f2,
                    color=[0.90, 0.60, 0.08, 1.0],
                    metallic=0.35,
                    roughness=0.45,
                )
            )
    except Exception as exc:
        print("funnel ring failed:", exc)
    export_glb(os.path.join(OUT_DIR, "robot_turret.glb"), groups)


def build_wheels():
    # Complete drivetrain running gear: 4 mecanum wheels, rollers, chains, sprockets.
    v, f = convert_assembly(
        "3f7a07add4",
        make_robot_transform(),
        defl=1.6,
        ang=0.8,
        min_diag=10.0,
        min_vol=0.15,
        tri_budget=14000,
        max_tris_per_solid=500,
    )
    groups = []
    if v is not None:
        groups.append(
            dict(
                name="drivetrain",
                verts=v,
                faces=f,
                color=[0.12, 0.13, 0.15, 1.0],
                metallic=0.45,
                roughness=0.55,
            )
        )
    export_glb(os.path.join(OUT_DIR, "robot_wheels.glb"), groups)


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "static"
    if which == "static":
        build_static()
    elif which == "turret":
        build_turret()
    elif which == "wheels":
        build_wheels()
    else:
        raise SystemExit("usage: build_cad.py [static|turret|wheels]")
