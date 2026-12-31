"""Faster turret GLB build: single-pass tessellate -> mesh-space filtering -> decimate -> GLB.

Avoids the slow per-solid BRep volume/bbox queries used by build_cad.py (which can take tens of
minutes on the 110 MB turret STEP) and prints progress with unbuffered output.
"""
from __future__ import annotations

import math
import os
import sys
import time

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))

from build_cad import (  # noqa: E402
    find_file,
    load_shape,
    mesh_solid_faces,
    weld,
    simplify_mesh,
    make_robot_transform,
    export_glb,
    OUT_DIR,
    TURRET_AXIS_FWD,
    TURRET_AXIS_UP,
    TURRET_AXIS_LEFT,
)

from OCP.BRepMesh import BRepMesh_IncrementalMesh  # noqa: E402
from OCP.TopExp import TopExp_Explorer  # noqa: E402
from OCP.TopAbs import TopAbs_SOLID  # noqa: E402

PREFIX = os.environ.get("TURRET_PREFIX", "29b2fbf615")
DEFL = float(os.environ.get("TURRET_DEFL", "1.8"))
ANG = float(os.environ.get("TURRET_ANG", "0.85"))
BUDGET = int(os.environ.get("TURRET_BUDGET", "20000"))
MAX_PER_SOLID = int(os.environ.get("TURRET_MAX_PER_SOLID", "900"))
MIN_DIAG = float(os.environ.get("TURRET_MIN_DIAG", "14.0"))
OUT_NAME = os.environ.get("TURRET_OUT", "robot_turret_fast.glb")


def main() -> None:
    t0 = time.time()
    path = find_file(PREFIX)
    shape = load_shape(path)
    print(f"[turret:{PREFIX}] loaded in {time.time()-t0:.1f}s: {os.path.basename(path)}", flush=True)
    t1 = time.time()
    BRepMesh_IncrementalMesh(shape, DEFL, False, ANG, True)
    print(f"[turret:{PREFIX}] tessellated in {time.time()-t1:.1f}s", flush=True)

    raw = []
    total_raw = 0
    total_solids = 0
    exp = TopExp_Explorer(shape, TopAbs_SOLID)
    t2 = time.time()
    while exp.More():
        solid = exp.Current()
        exp.Next()
        total_solids += 1
        v, f = mesh_solid_faces(solid)
        if v is None or len(f) == 0:
            continue
        lo = v.min(axis=0)
        hi = v.max(axis=0)
        diag = float(np.linalg.norm(hi - lo))
        if diag < MIN_DIAG or len(f) < 8:
            continue
        v, f = weld(v, f)
        if len(f) < 8:
            continue
        raw.append((v, f))
        total_raw += len(f)
        if total_solids % 25 == 0:
            print(f"[turret] scanned {total_solids} solids, kept {len(raw)}, raw tris {total_raw} ({time.time()-t2:.1f}s)", flush=True)
    print(f"[turret] solids {len(raw)}/{total_solids} raw tris {total_raw} ({time.time()-t2:.1f}s)", flush=True)
    if not raw:
        raise SystemExit("no geometry")

    scale = min(1.0, BUDGET / max(1, total_raw))
    tf = make_robot_transform(TURRET_AXIS_FWD, TURRET_AXIS_UP, TURRET_AXIS_LEFT)
    out_v = []
    out_f = []
    base = 0
    t3 = time.time()
    for i, (v, f) in enumerate(raw):
        target = int(min(MAX_PER_SOLID, max(12, math.ceil(len(f) * scale))))
        if len(f) > target:
            v2, f2 = simplify_mesh(v, f, target)
            if v2 is not None and len(f2) > 0:
                v, f = v2, f2
        v = tf(v)
        out_v.append(v)
        out_f.append(f + base)
        base += len(v)
        if (i + 1) % 25 == 0 or i == len(raw) - 1:
            print(f"[turret] simplified {i+1}/{len(raw)} (total {len(np.vstack(out_f))} tris, {time.time()-t3:.1f}s elapsed)", flush=True)
    verts = np.vstack(out_v).astype(np.float32)
    faces = np.vstack(out_f).astype(np.int32) if isinstance(out_f[0], np.ndarray) else np.array(out_f, dtype=np.int32)
    faces = np.vstack(out_f).astype(np.int32)
    print(f"[turret] finished geometry in {time.time()-t0:.1f}s total", flush=True)
    export_glb(
        os.path.join(OUT_DIR, OUT_NAME),
        [
            dict(
                name="turret",
                verts=verts,
                faces=faces,
                color=[0.72, 0.75, 0.80, 1.0],
                metallic=0.65,
                roughness=0.4,
            )
        ],
    )


if __name__ == "__main__":
    main()
