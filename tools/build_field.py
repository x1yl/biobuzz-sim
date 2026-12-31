"""Offline field CAD -> web GLB converter for the BIOBUZZ field.

Reads ``field-cad-step.step`` (official BIOBUZZ field assembly) with OpenCascade
XDE, tessellates + welds + decimates every leaf prototype (pyfqmr) and writes
compact GLBs into ``public/models/``:

    field_core.glb   soft tiles, perimeter (rails/glass/links), centre A-frame,
                     artifact trays and gaffer tape floor markings
    hive_blue.glb    blue hive (rotating cells + static pivot assembly)
    hive_red.glb     red hive
    flower.glb       one flower assembly, origin at its top-opening axis

Coordinate system: the field CAD is already Y-up with X along the field length
and Z along the field width; in the simulator three.js world
``(x, y, z) = (sim_x, sim_up, -sim_y)`` coincides with ``CAD/1000`` metres.
Hive GLBs are expressed relative to their pivot (``x = hiveDef.x``,
``y = 1.1163 m`` hinge height, ``z = 0``) and split into two node groups:
``rot_*`` (the two swinging cell assemblies) and ``sta_*`` (the fixed goal
pivot brackets/axle which live on the A-frame).
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import time

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STEP = os.path.join(ROOT, "field-cad-step.step")
OUT_DIR = os.path.join(ROOT, "public", "models")
META = os.path.join(ROOT, ".work", "field_export.json")

from OCP.STEPCAFControl import STEPCAFControl_Reader  # noqa: E402
from OCP.TDocStd import TDocStd_Document  # noqa: E402
from OCP.XCAFApp import XCAFApp_Application  # noqa: E402
from OCP.TCollection import TCollection_ExtendedString, TCollection_AsciiString  # noqa: E402
from OCP.TDF import TDF_Label, TDF_Tool  # noqa: E402
from OCP.collections import Sequence_TDF_Label  # noqa: E402
from OCP.TDataStd import TDataStd_Name  # noqa: E402
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool, XCAFDoc_ColorTool, XCAFDoc_ColorSurf, XCAFDoc_ColorGen  # noqa: E402
from OCP.Quantity import Quantity_Color  # noqa: E402
from OCP.TopLoc import TopLoc_Location  # noqa: E402
from OCP.TopoDS import TopoDS_Shape, TopoDS  # noqa: E402
from OCP.BRep import BRep_Tool  # noqa: E402
from OCP.BRepMesh import BRepMesh_IncrementalMesh  # noqa: E402
from OCP.TopExp import TopExp_Explorer  # noqa: E402
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED  # noqa: E402
from OCP.Bnd import Bnd_Box  # noqa: E402
from OCP.BRepBndLib import BRepBndLib  # noqa: E402

# ---------------------------------------------------------------------------
# Filters / budgets
# ---------------------------------------------------------------------------
# Only small fasteners / hidden hardware are skipped. Structural pieces whose names contain
# "rivet" or "clip" (Riveted FTC Panel, FTC Rail with Rivet Holes, Corner Hinge Rivet Field,
# NewStrapClip) and the field panel quick-release pins MUST stay in the field GLB.
SKIP_RE = re.compile(
    r"screw|washer|lock ?nut|wing ?nut|rivnut|bearing|press[- ]in plug|bolt|"
    r"fhts|cable tie|pop ?rivet|nylon spacer|shaft collar|"
    r"hex hub|set screw|spacer|dampener",
    re.IGNORECASE,
)
GLASS_RE = re.compile(r"Glass", re.IGNORECASE)
TAPE_RE = re.compile(r"Gaffer Tape", re.IGNORECASE)

# group budgets (target triangles after decimation)
BUDGET = {
    "field_core": 70000,
    "hive_blue": 26000,
    "hive_red": 26000,
    "flower": 7000,
}
# tessellation (mm deflection, radians angular deflection)
MESH_DEFL = {
    "field_core": (0.9, 0.55),
    "hive_blue": (0.7, 0.5),
    "hive_red": (0.7, 0.5),
    "flower": (0.6, 0.45),
}
MIN_DIAG_MM = 12.0  # leaf prototypes smaller than this (mm) are dropped

# CAD constants
HINGE_Y_M = 1.1163  # goal pivot shaft centre height (mm: 1110.8..1121.8)
HIVE_X = {"red": -0.32385, "blue": 0.32385}
FLOWER_AXIS_MM = (-594.2, -1728.25)  # top-opening axis of "Flower Assembly <1>"


def srgb_to_linear(c: float) -> float:
    c = max(0.0, min(1.0, c))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


# ---------------------------------------------------------------------------
# XDE loading
# ---------------------------------------------------------------------------
def load_doc():
    t0 = time.time()
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    app.InitDocument(doc)
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    reader.SetColorMode(True)
    res = reader.ReadFile(STEP)
    if not res:
        raise RuntimeError("STEP read failed")
    reader.Transfer(doc)
    print(f"loaded in {time.time()-t0:.1f}s", flush=True)
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    # keep the document alive alongside the shape tool (the tool holds a handle to it)
    return st, doc, app


def lname(label) -> str:
    attr = TDataStd_Name()
    if label.FindAttribute(TDataStd_Name.GetID_s(), attr):
        return attr.Get().ToExtString()
    return ""


def lcolor(label):
    c = Quantity_Color()
    for kind in (XCAFDoc_ColorSurf, XCAFDoc_ColorGen):
        if XCAFDoc_ColorTool.GetColor_s(label, kind, c):
            return (round(c.Red(), 3), round(c.Green(), 3), round(c.Blue(), 3))
    return None


def entry(label) -> str:
    s = TCollection_AsciiString()
    TDF_Tool.Entry_s(label, s)
    return s.ToCString()


def shape_of(label):
    shape = TopoDS_Shape()
    XCAFDoc_ShapeTool.GetShape_s(label, shape)
    return shape


def bbox_shape(shape):
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box, False)
    if box.IsVoid():
        return None
    mn, mx = box.CornerMin(), box.CornerMax()
    return (mn.X(), mn.Y(), mn.Z(), mx.X(), mx.Y(), mx.Z())


def loc_matrix(loc) -> np.ndarray:
    """Rigid TopLoc_Location -> 4x4 homogeneous matrix (mm)."""
    if loc.IsIdentity():
        return np.eye(4, dtype=np.float64)
    tr = loc.Transformation()
    M = np.eye(4, dtype=np.float64)
    for r in range(3):
        for c in range(4):
            M[r, c] = tr.Value(r + 1, c + 1)
    return M


def collect_group(st, label, parent_loc, out, inherited_color=None, path_names=()):
    """Walk an XDE assembly and append leaf occurrences (proto label, location, color, name)."""
    loc = parent_loc @ loc_matrix(st.GetLocation_s(label))
    if st.IsReference_s(label):
        ref = TDF_Label()
        st.GetReferredShape_s(label, ref)
        proto = ref
    else:
        proto = label
    nm = lname(label) or lname(proto)
    col = lcolor(proto) or lcolor(label) or inherited_color
    if st.IsAssembly_s(proto):
        seq = Sequence_TDF_Label()
        st.GetComponents_s(proto, seq, False)
        for i in range(1, seq.Length() + 1):
            collect_group(st, seq.Value(i), loc, out, col, path_names + (nm,))
    else:
        out.append(
            {
                "proto": proto,
                "key": entry(proto),
                "loc": loc,
                "color": col,
                "name": nm,
                "path": path_names,
            }
        )


# ---------------------------------------------------------------------------
# Tessellation + decimation
# ---------------------------------------------------------------------------
def mesh_shape_faces(shape):
    verts = []
    tris = []
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        face = TopoDS.Face(explorer.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            n_nodes = tri.NbNodes()
            base = len(verts)
            for i in range(1, n_nodes + 1):
                p = tri.Node(i).Transformed(trsf)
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


def cluster_decimate(verts: np.ndarray, faces: np.ndarray, cell: float):
    """Vertex-clustering decimation (collapses vertices inside a grid cell)."""
    kv = np.floor(verts.astype(np.float64) / cell).astype(np.int64)
    _, inv = np.unique(kv, axis=0, return_inverse=True)
    n = int(inv.max()) + 1
    acc = np.zeros((n, 3), dtype=np.float64)
    cnt = np.zeros((n, 1), dtype=np.float64)
    np.add.at(acc, inv, verts.astype(np.float64))
    np.add.at(cnt, inv, 1.0)
    v2 = (acc / cnt).astype(np.float32)
    f2 = inv[faces]
    ok = (f2[:, 0] != f2[:, 1]) & (f2[:, 1] != f2[:, 2]) & (f2[:, 0] != f2[:, 2])
    return v2, f2[ok].astype(np.int32)


def _pyfqmr(verts: np.ndarray, faces: np.ndarray, target_tris: int):
    try:
        import pyfqmr

        s = pyfqmr.Simplify()
        s.setMesh(verts.astype("float64"), faces.astype("int32"))
        s.simplify_mesh(target_count=max(8, int(target_tris)), aggressiveness=8, preserve_border=True, verbose=False)
        v, f, _ = s.getMesh()
        if v is None or len(f) == 0:
            return None
        return v.astype(np.float32), f.astype(np.int32)
    except Exception:
        return None


def simplify_mesh(verts: np.ndarray, faces: np.ndarray, target_tris: int, diag_mm: float = 100.0):
    """Quadric decimation; falls back to vertex clustering when the CAD mesh has
    non-manifold / duplicated shells that stop pyfqmr from reaching the target."""
    if len(faces) <= max(target_tris, 8):
        return verts, faces
    best = _pyfqmr(verts, faces, target_tris)
    if best is not None and len(best[1]) <= target_tris * 1.35 + 40:
        return best
    base_v, base_f = verts, faces
    cell = max(0.45, min(3.0, diag_mm / 300.0))
    for _ in range(7):
        vc, fc = cluster_decimate(base_v, base_f, cell)
        if len(fc) == 0:
            break
        if len(fc) <= max(target_tris * 1.1, 32):
            cand = (vc, fc)
        else:
            cand = _pyfqmr(vc, fc, target_tris) or (vc, fc)
        if best is None or len(cand[1]) < len(best[1]):
            best = cand
        if len(cand[1]) <= target_tris * 1.35 + 40:
            break
        cell *= 1.45
    if best is None:
        return verts, faces
    return best


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------
def material_params(group: str, color, name: str):
    if GLASS_RE.search(name):
        return ("glass", (0.66, 0.78, 0.95), 0.0, 0.08)
    if color is None:
        color = (0.62, 0.62, 0.62)
    r, g, b = color
    mx, mn = max(r, g, b), min(r, g, b)
    sat = mx - mn
    if sat < 0.08:
        if mx > 0.85:
            return (f"white_{r:.2f}", (r, g, b), 0.05, 0.55)  # stickers / tags
        if mx > 0.6:
            return (f"metal_{r:.2f}", (r, g, b), 0.6, 0.38)  # anodized / galvanized
        if mx > 0.3:
            return (f"gray_{r:.2f}", (r, g, b), 0.35, 0.5)
        if mx > 0.18:
            return (f"dark_{r:.2f}", (r, g, b), 0.1, 0.78)
        return (f"black_{r:.2f}", (r, g, b), 0.25, 0.62)
    # saturated plastic / painted colours
    if TAPE_RE.search(name):
        return (f"tape_{r:.2f}_{g:.2f}_{b:.2f}", (r, g, b), 0.0, 0.85)
    return (f"color_{r:.2f}_{g:.2f}_{b:.2f}", (r, g, b), 0.08, 0.5)


# ---------------------------------------------------------------------------
# Main build
# ---------------------------------------------------------------------------
def main():
    t0 = time.time()
    only = set(sys.argv[1:])  # optional subset of groups
    st, _doc, _app = load_doc()
    roots = Sequence_TDF_Label()
    st.GetFreeShapes(roots)
    root = roots.Value(1)
    comps = Sequence_TDF_Label()
    st.GetComponents_s(root, comps, False)
    print(f"root components: {comps.Length()}", flush=True)

    groups = {"field_core": [], "hive_blue": [], "hive_red": [], "flower": []}
    for i in range(1, comps.Length() + 1):
        c = comps.Value(i)
        nm = lname(c)
        if any(k in nm for k in ("Pollen", "Nectar")):
            continue
        if "Blue Hive" in nm:
            gname = "hive_blue"
        elif "Red Hive" in nm:
            gname = "hive_red"
        elif "Flower Assembly" in nm:
            if "<1>" not in nm:
                continue
            gname = "flower"
        else:
            gname = "field_core"
        if only and gname not in only:
            continue
        collect_group(st, c, np.eye(4, dtype=np.float64), groups[gname])
    for k, v in groups.items():
        print(f"group {k}: {len(v)} leaf occurrences", flush=True)

    # dedupe prototypes & filter by name / diag
    leaf_info = {}  # key -> {label, name, diag, bbox}
    group_instances = {}
    for gname, insts in groups.items():
        kept = []
        skipped_name = 0
        skipped_small = 0
        for inst in insts:
            nm = inst["name"] or ""
            proto_nm = lname(inst["proto"]) or ""
            if SKIP_RE.search(nm) or SKIP_RE.search(proto_nm):
                skipped_name += 1
                continue
            key = inst["key"]
            if key not in leaf_info:
                shape = shape_of(inst["proto"])
                bb = bbox_shape(shape)
                if bb is None:
                    leaf_info[key] = None
                else:
                    diag = math.sqrt((bb[3] - bb[0]) ** 2 + (bb[4] - bb[1]) ** 2 + (bb[5] - bb[2]) ** 2)
                    leaf_info[key] = {
                        "label": inst["proto"],
                        "name": proto_nm or nm,
                        "diag": diag,
                        "bbox": bb,
                    }
            info = leaf_info[key]
            if info is None or info["diag"] < MIN_DIAG_MM:
                skipped_small += 1
                continue
            kept.append(inst)
        group_instances[gname] = kept
        print(f"group {gname}: kept {len(kept)}/{len(insts)} (name-skip {skipped_name}, small-skip {skipped_small})", flush=True)

    # tessellate prototypes lazily with cache
    meshes = {}  # key -> (verts, faces) raw welded (mm)
    simp_cache = {}  # (key, target) -> (verts, faces)

    def raw_mesh(key):
        if key not in meshes:
            info = leaf_info[key]
            shape = shape_of(info["label"])
            v, f = mesh_shape_faces(shape)
            if v is None or len(f) == 0:
                meshes[key] = None
            else:
                v, f = weld(v, f)
                meshes[key] = (v, f) if len(f) > 0 else None
        return meshes[key]

    export_meta = {}
    for gname, insts in group_instances.items():
        if not insts:
            continue
        tg = time.time()
        defl, ang = MESH_DEFL[gname]
        # count instances per proto
        proto_counts = {}
        proto_order = []
        for inst in insts:
            key = inst["key"]
            if key not in proto_counts:
                proto_counts[key] = 0
                proto_order.append(key)
            proto_counts[key] += 1

        # tessellate all prototypes of this group
        t_tess = time.time()
        for key in proto_order:
            if key not in meshes:
                info = leaf_info[key]
                shape = shape_of(info["label"])
                BRepMesh_IncrementalMesh(shape, defl, False, ang, True)
                v, f = mesh_shape_faces(shape)
                if v is None or len(f) == 0:
                    meshes[key] = None
                else:
                    v, f = weld(v, f)
                    meshes[key] = (v, f) if len(f) > 0 else None
        raw_total = 0
        for key in proto_order:
            m = meshes[key]
            if m is not None:
                raw_total += len(m[1]) * proto_counts[key]
                info = leaf_info[key]
                if len(m[1]) >= 4000 or proto_counts[key] > 20:
                    print(
                        f"  [{gname}] proto {info['name'][:52]:52s} x{proto_counts[key]:<3d} "
                        f"raw={len(m[1])} diag={info['diag']:.0f}mm",
                        flush=True,
                    )
        print(f"[{gname}] tessellated {len(proto_order)} protos in {time.time()-t_tess:.1f}s, raw tris {raw_total}", flush=True)

        # Decimation targets: cap every prototype by a size-aware triangle allowance
        # (small intricate brackets would otherwise eat the whole budget), then scale
        # everything down proportionally if the group still exceeds its budget.
        budget = BUDGET[gname]
        if gname.startswith("hive"):
            cap_per_mm, cap_max = 2.0, 3200
        elif gname == "flower":
            cap_per_mm, cap_max = 2.8, 1200
        else:
            cap_per_mm, cap_max = 0.6, 1200
        caps = {}
        total_capped = 0
        for key in proto_order:
            m = meshes[key]
            if m is None:
                continue
            T = len(m[1])
            diag = leaf_info[key]["diag"]
            cap = int(min(T, max(24, min(cap_max, diag * cap_per_mm))))
            if T <= 160:
                cap = T
            caps[key] = cap
            total_capped += cap * proto_counts[key]
        scale = min(1.0, budget / max(1, total_capped))
        targets = {}
        for key in proto_order:
            m = meshes[key]
            if m is None:
                continue
            T = len(m[1])
            t = caps[key]
            if scale < 1.0 and T > 160:
                t = max(20, int(t * scale))
            targets[key] = min(T, t)
        print(f"[{gname}] capped total {total_capped}, scale {scale:.2f}", flush=True)
        for key in proto_order:
            m = meshes[key]
            if m is None:
                continue
            info = leaf_info[key]
            print(
                f"  [{gname}] {info['name'][:46]:46s} x{proto_counts[key]:<3d} diag={info['diag']:6.0f}mm "
                f"raw={len(m[1]):6d} -> {targets[key]}",
                flush=True,
            )

        # simplify prototypes once (only those with instances kept)
        t_simp = time.time()
        for key in proto_order:
            m = meshes[key]
            if m is None:
                continue
            target = targets[key]
            ck = (key, target)
            if ck not in simp_cache:
                v, f = m
                if target < len(f):
                    v, f = simplify_mesh(v, f, target, leaf_info[key]["diag"])
                simp_cache[ck] = (v.astype(np.float32), f.astype(np.int32))
            info = leaf_info[key]
            if len(m[1]) >= 8000:
                print(
                    f"  [{gname}] simplified {info['name'][:46]:46s} {len(m[1])} -> {len(simp_cache[ck][1])} tris",
                    flush=True,
                )
        print(f"[{gname}] simplified protos in {time.time()-t_simp:.1f}s", flush=True)

        # gather geometry per material
        mats = {}  # matkey -> {verts:[], faces:[], color, metallic, roughness, name, tris}
        for inst in insts:
            key = inst["key"]
            m = meshes.get(key)
            if m is None:
                continue
            v, f = simp_cache[(key, targets[key])]
            if len(f) == 0:
                continue
            # instance transform: accumulated XDE locations (mm, CAD world)
            L = inst["loc"]
            # world mm coords
            vw = (v @ L[:3, :3].T + L[:3, 3]).astype(np.float64)
            # world metres (three.js)
            w = vw / 1000.0
            name = inst["name"] or ""
            # drop parts entirely below the floor plane (under-tile hardware)
            if w[:, 1].max() < -0.002:
                continue
            # group-local offset
            if gname == "flower":
                w[:, 0] -= FLOWER_AXIS_MM[0] / 1000.0
                w[:, 2] -= FLOWER_AXIS_MM[1] / 1000.0
            elif gname in ("hive_blue", "hive_red"):
                color_key = "blue" if gname == "hive_blue" else "red"
                w[:, 0] -= HIVE_X[color_key]
                w[:, 1] -= HINGE_Y_M
            # hive node prefix: rot if under a cell sub-assembly, else static
            prefix = ""
            if gname in ("hive_blue", "hive_red"):
                is_cell = any("Cell (" in p for p in inst["path"])
                prefix = "rot_" if is_cell else "sta_"
            base_mk, col, met, rough = material_params(gname, inst["color"], name)
            mk = prefix + base_mk
            entry_m = mats.get(mk)
            if entry_m is None:
                entry_m = {
                    "verts": [],
                    "faces": [],
                    "color": col,
                    "metallic": met,
                    "roughness": rough,
                    "tris": 0,
                    "name": base_mk,
                    "prefix": prefix,
                }
                mats[mk] = entry_m
            base = entry_m.get("nverts", 0)
            entry_m["verts"].append(w.astype(np.float32))
            entry_m["faces"].append(f.astype(np.int32) + base)
            entry_m["nverts"] = base + len(w)
            entry_m["tris"] += len(f)

        # export GLB
        import trimesh
        from trimesh.visual.material import PBRMaterial

        scene = trimesh.Scene()
        total = 0
        meta_mats = []
        for mk, em in sorted(mats.items()):
            if em["tris"] == 0:
                continue
            v = np.vstack(em["verts"]).astype(np.float32)
            f = np.vstack(em["faces"]).astype(np.int32)
            mesh = trimesh.Trimesh(vertices=v, faces=f, process=False)
            r, g, b = em["color"]
            lin = [srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0]
            mat = PBRMaterial(
                name=em["name"] + "_mat",
                baseColorFactor=lin,
                metallicFactor=em["metallic"],
                roughnessFactor=em["roughness"],
                doubleSided=True,
            )
            mesh.visual = trimesh.visual.TextureVisuals(material=mat)
            node_name = f'{em["prefix"]}{em["name"]}'
            scene.add_geometry(mesh, node_name=node_name, geom_name=node_name)
            total += len(f)
            meta_mats.append(
                {
                    "name": node_name,
                    "tris": int(len(f)),
                    "srgb": [round(r, 3), round(g, 3), round(b, 3)],
                    "metallic": em["metallic"],
                    "roughness": em["roughness"],
                }
            )
        out_path = os.path.join(OUT_DIR, gname + ".glb")
        os.makedirs(OUT_DIR, exist_ok=True)
        scene.export(out_path)
        size_mb = os.path.getsize(out_path) / (1024 * 1024)
        print(f"[{gname}] WROTE {os.path.basename(out_path)}: {total} tris, {size_mb:.2f} MB ({time.time()-tg:.1f}s)", flush=True)
        export_meta[gname] = {"tris": total, "materials": meta_mats, "raw_tris": raw_total}
        for mm in meta_mats:
            print(f"    {mm['name']:24s} {mm['tris']:7d} tris  srgb={mm['srgb']}", flush=True)

    os.makedirs(os.path.dirname(META), exist_ok=True)
    with open(META, "w") as fh:
        json.dump(export_meta, fh, indent=1)
    print(f"done in {time.time()-t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
