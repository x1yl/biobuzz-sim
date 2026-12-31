"""Merge turret sub-assembly GLBs into public/models/robot_turret.glb.

The turret STEP assembly (29b2fbf615, 110 MB) can spend tens of minutes in a single
BRepMesh call. Building its sub-assemblies in parallel with build_turret_fast.py is much
faster and produces the same turret (all parts share the turret-pivot transform):

  $env:TURRET_PREFIX='75055a977f'; $env:TURRET_OUT='..\..\.work\turret_parts\turret_75055a977f.glb'
  python -u tools/build_turret_fast.py      # repeat per prefix, in parallel

  python tools/merge_turret.py

Parts (prefix -> role): 75055a977f launcher/flywheel, 2d3e174b15 turret structure,
09ebc54f7e hood/chute, 095a1b43ef turret ring gear, 07d2f7fa84 gears, 958f50c95f base.
Missing/empty parts are skipped with a warning.
"""
import os
import sys

import numpy as np
import trimesh
from trimesh.visual.material import PBRMaterial

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PARTS_DIR = os.path.join(ROOT, ".work", "turret_parts")
OUT = os.path.join(ROOT, "public", "models", "robot_turret.glb")

ORDER = ["75055a977f", "2d3e174b15", "09ebc54f7e", "095a1b43ef", "07d2f7fa84", "958f50c95f"]


def main() -> None:
    files = []
    for p in ORDER:
        f = os.path.join(PARTS_DIR, f"turret_{p}.glb")
        if os.path.exists(f) and os.path.getsize(f) > 2000:
            files.append((p, f))
        else:
            print(f"WARN missing/empty part {p}: {f}")
    if not files:
        raise SystemExit("no turret parts found in " + PARTS_DIR)

    scene = trimesh.Scene()
    total_tris = 0
    total_verts = 0
    for p, f in files:
        sc = trimesh.load(f, process=False, force="scene")
        for name, geom in sc.geometry.items():
            if not isinstance(geom, trimesh.Trimesh) or len(geom.faces) == 0:
                continue
            v = np.asarray(geom.vertices, dtype=np.float32)
            fc = np.asarray(geom.faces, dtype=np.int32)
            mesh = trimesh.Trimesh(vertices=v, faces=fc, process=False)
            mat = PBRMaterial(
                name=f"turret_{p}_mat",
                baseColorFactor=[122, 130, 146, 255],
                metallicFactor=0.62,
                roughnessFactor=0.42,
                doubleSided=True,
            )
            mesh.visual = trimesh.visual.TextureVisuals(material=mat)
            scene.add_geometry(mesh, node_name=f"turret_{p}", geom_name=f"turret_{p}_{name}")
            total_tris += len(fc)
            total_verts += len(v)
            print(f"added {p}/{name}: {len(v)} verts, {len(fc)} tris")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    scene.export(OUT)
    print(f"WROTE {OUT}: {total_tris} tris, {total_verts} verts, {os.path.getsize(OUT)/1024/1024:.2f} MB")


if __name__ == "__main__":
    main()
