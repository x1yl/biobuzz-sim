// Convert the full-robot Onshape GLB export ("ByteKnights V4 2026-27.glb": ~50M tris,
// 434k primitives, Draco-compressed, Onshape Z-up CAD frame) into compact web GLBs:
//   public/models/robot_static.glb  – frame, ramp, intake, electronics, odometry, deck, turret drive…
//   public/models/robot_wheels.glb  – drivetrain running gear (mecanum wheels, gears)
//   public/models/robot_turret.glb  – rotating turret/shooter/camera/base/ring/gate (turret-pivot local)
//   public/models/robot_hood.glb    – hood sub-assembly (hood-hinge local)
//   public/models/robot_arm.glb     – flower arms + blade (flower-arm shaft local)
// expressed in the simulator's robot-local Three.js frame:
//   localX = forward, localY = up, localZ = -left   (metres)
//   local = (0.199 - glbY, glbZ, -glbX)
//
// Usage (needs @gltf-transform/core, @gltf-transform/extensions, draco3dgltf, meshoptimizer):
//   node tools/convert_robot.mjs "ByteKnights V4 2026-27.glb" public/models
//   ROBOT_DEBUG=1 node tools/convert_robot.mjs ... (prints per-part triangle report)
// The heavy lifting happens once: fasteners / tiny parts are filtered out by name and
// bounding-box diagonal, vertices are welded per (position, normal bin), and each material
// bucket is decimated with meshoptimizer's permissive simplifier to a size-aware budget
// (≈209k rendered triangles / 6.7 MB total).
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { MeshoptSimplifier } from 'meshoptimizer';
import fs from 'node:fs';

const t0 = Date.now();
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const SRC = process.argv[2];
const OUT_DIR = process.argv[3] || 'public/models';

// ---- tunables --------------------------------------------------------------
const TURRET_AXIS = [-0.056, 0.255, 0.0]; // robot-local (fwd, up, z=-left)
const ARM_PIVOT = [0.081, 0.125, 0.0]; // flower-arm shaft axis (robot-local)
const HOOD_HINGE = [-0.0405, 0.3495, 0.0]; // hood hinge axis (robot-local)
const PIVOTS = { turret: TURRET_AXIS, arm: ARM_PIVOT, hood: HOOD_HINGE };
const MIN_NODE_DIAG = 0.009; // skip parts smaller than this (world bbox diagonal)
const KEEP_TRIS_PASSTHROUGH = 160; // unique-material buckets at/below this are kept as-is
const MIN_UNIQUE_BUDGET = 56;
const DEBUG = process.env.ROBOT_DEBUG === '1';

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});
const doc = await io.read(SRC);
log('read source');
const root = doc.getRoot();
const rootNode = root.listScenes()[0].listChildren()[0];

// ---- frame matrix F (column-major): glb -> robot-local ----------------------
// x' = -y + 0.199 ; y' = z ; z' = -x
const F = new Float64Array([
  0, 0, -1, 0,
  -1, 0, 0, 0,
  0, 1, 0, 0,
  0.199, 0, 0, 1,
]);
function mul4(a, b) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}

// ---- node walk: collect instances, skip fasteners / tiny parts -------------
const SKIP_SEG = /screw|nuts?\b|washers?\b|retaining|\brivets?\b/i;
const SKIP_LEAF = /screw|bolt|nylock|\bnut\b|nut m\d|washer|shim|bearing|retaining|snap ring|rivet|cable tie|zip tie|spacer|standoff|collar|\bpin\b|M\d+(\.\d+)?\s*x\s*\d/i;

const instances = []; // { mesh, C: combined matrix, group, name, top, diag }
const meshTris = new Map();
const meshInst = new Map();
const groupRules = (top, path) => {
  if (/^Shooter/.test(top)) return path.includes('Hood <1>') ? 'hood' : 'turret';
  if (/^Turret V4/.test(top)) return path.includes('Turret Drive <1>') ? 'static' : 'turret';
  if (/^Gate V4/.test(top)) return 'turret';
  if (/^Flower V4/.test(top) && path.includes('Flower Arms and Blade <1>')) return 'arm';
  if (/^Drivetrain V4/.test(top) && path.includes('Drivetrain Wheels and Gears <1>')) return 'wheels';
  return 'static';
};

function rawTris(mesh) {
  let t = meshTris.get(mesh);
  if (t !== undefined) return t;
  t = 0;
  for (const p of mesh.listPrimitives()) {
    const idx = p.getIndices(); const pos = p.getAttribute('POSITION');
    t += idx ? idx.getCount() / 3 : (pos ? pos.getCount() / 3 : 0);
  }
  meshTris.set(mesh, t);
  return t;
}
const meshBBox = new Map();
function getLocalBBox(mesh) {
  let bb = meshBBox.get(mesh);
  if (bb) return bb;
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of mesh.listPrimitives()) {
    const pos = p.getAttribute('POSITION');
    if (!pos) continue;
    const a = pos.getArray();
    for (let i = 0; i < a.length; i += 3) {
      if (a[i] < mn[0]) mn[0] = a[i]; if (a[i] > mx[0]) mx[0] = a[i];
      if (a[i + 1] < mn[1]) mn[1] = a[i + 1]; if (a[i + 1] > mx[1]) mx[1] = a[i + 1];
      if (a[i + 2] < mn[2]) mn[2] = a[i + 2]; if (a[i + 2] > mx[2]) mx[2] = a[i + 2];
    }
  }
  bb = { mn, mx };
  meshBBox.set(mesh, bb);
  return bb;
}
function worldDiag(mesh, W) {
  const { mn, mx } = getLocalBBox(mesh);
  if (!isFinite(mn[0])) return 0;
  let lmn = [Infinity, Infinity, Infinity], lmx = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? mx[0] : mn[0];
    const y = k & 2 ? mx[1] : mn[1];
    const z = k & 4 ? mx[2] : mn[2];
    const gx = W[0] * x + W[4] * y + W[8] * z + W[12];
    const gy = W[1] * x + W[5] * y + W[9] * z + W[13];
    const gz = W[2] * x + W[6] * y + W[10] * z + W[14];
    const lx = 0.199 - gy, ly = gz, lz = -gx;
    if (lx < lmn[0]) lmn[0] = lx; if (lx > lmx[0]) lmx[0] = lx;
    if (ly < lmn[1]) lmn[1] = ly; if (ly > lmx[1]) lmx[1] = ly;
    if (lz < lmn[2]) lmn[2] = lz; if (lz > lmx[2]) lmx[2] = lz;
  }
  return Math.hypot(lmx[0] - lmn[0], lmx[1] - lmn[1], lmx[2] - lmn[2]);
}

let skippedSeg = 0, skippedLeaf = 0, skippedTiny = 0, keptCount = 0, keptRenderedTris = 0;
function walk(node, path) {
  const name = node.getName();
  const p = [...path, name];
  const mesh = node.getMesh();
  if (mesh) {
    const leafName = name;
    const segs = p.slice(0, -1);
    let skip = false;
    for (const s of segs) {
      if (SKIP_SEG.test(s)) { skip = true; skippedSeg++; break; }
    }
    if (!skip && SKIP_LEAF.test(leafName)) {
      skip = true; skippedLeaf++;
    }
    if (!skip) {
      const W = node.getWorldMatrix();
      const diag = worldDiag(mesh, W);
      if (diag < MIN_NODE_DIAG) {
        skip = true; skippedTiny++;
      }
      if (!skip) {
        const C = mul4(F, new Float64Array(W));
        const group = groupRules(p[0] || '', segs);
        instances.push({ mesh, C, group, name: leafName, top: p[0], diag });
        meshInst.set(mesh, (meshInst.get(mesh) || 0) + 1);
        keptCount++;
        keptRenderedTris += rawTris(mesh);
      }
    }
  }
  for (const child of node.listChildren()) walk(child, p);
}
for (const child of rootNode.listChildren()) walk(child, []);
log('walk done. kept nodes', keptCount, 'unique meshes', meshInst.size, 'raw rendered tris', Math.round(keptRenderedTris));
log('skipped leaf', skippedLeaf, 'seg', skippedSeg, 'tiny', skippedTiny);

// ---- materials -------------------------------------------------------------
const srcMats = root.listMaterials();
function srgbToLin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const matDefs = [];
for (const m of srcMats) {
  const bc = m.getBaseColorFactor();
  const r = bc[0], g = bc[1], b = bc[2], a = bc[3];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  let metal = 0.2, rough = 0.5;
  if (sat > 0.2) { metal = 0.12; rough = 0.42; }
  else if (lum > 0.86) { metal = 0.04; rough = 0.5; }
  else if (lum > 0.6) { metal = 0.35; rough = 0.4; }
  else if (lum > 0.32) { metal = 0.35; rough = 0.45; }
  else if (lum > 0.12) { metal = 0.28; rough = 0.5; }
  else { metal = 0.08; rough = 0.62; }
  const blend = m.getAlphaMode() === 'BLEND' || a < 0.98;
  matDefs.push({
    name: 'rm_' + m.getName().replace(/[^0-9a-zA-Z]+/g, '_'),
    lin: [srgbToLin(r), srgbToLin(g), srgbToLin(b)],
    alpha: blend ? a : 1,
    blend, metal, rough,
  });
}
const matKeyOf = (mat) => srcMats.indexOf(mat);
const DEFAULT_MAT = matDefs.length;
matDefs.push({ name: 'rm_default', lin: [0.35, 0.36, 0.38], alpha: 1, blend: false, metal: 0.3, rough: 0.45 });

// ---- per-unique-mesh simplification (meshoptimizer) ------------------------
function renderedBudget(diag) {
  const t = 100 + 460 * Math.pow(diag / 0.1, 1.25);
  return Math.min(1500, Math.max(190, t));
}

// returns Map<matKey, {pos: Float32Array, nrm: Float32Array, idx: Uint32Array}>
const simplified = new Map();

function weldBucket(prims, bb) {
  // weld vertices by position (0.05mm grid) + normal direction bin so hard edges survive
  const map = new Map();
  const pos = [], nrm = [], idx = [];
  const q = 20000; // 0.05 mm
  const ox = bb.mn[0], oy = bb.mn[1], oz = bb.mn[2];
  const Ny = Math.max(1, Math.round((bb.mx[1] - bb.mn[1]) * q) + 1);
  const Nz = Math.max(1, Math.round((bb.mx[2] - bb.mn[2]) * q) + 1);
  for (const pr of prims) {
    const pa = pr.pos.getArray();
    const na = pr.nrm ? pr.nrm.getArray() : null;
    const nv = pr.nv;
    const remap = new Uint32Array(nv);
    for (let i = 0; i < nv; i++) {
      const x = pa[i * 3], y = pa[i * 3 + 1], z = pa[i * 3 + 2];
      let nx = 0, ny = 0, nz = 1;
      if (na) { nx = na[i * 3]; ny = na[i * 3 + 1]; nz = na[i * 3 + 2]; }
      const ix = Math.max(0, Math.round((x - ox) * q));
      const iy = Math.max(0, Math.round((y - oy) * q));
      const iz = Math.max(0, Math.round((z - oz) * q));
      const bx = Math.min(4, Math.max(0, Math.floor((nx + 1) * 2.5)));
      const by = Math.min(4, Math.max(0, Math.floor((ny + 1) * 2.5)));
      const bz = Math.min(4, Math.max(0, Math.floor((nz + 1) * 2.5)));
      const nbin = bx + by * 5 + bz * 25;
      const key = ((ix * Ny + iy) * Nz + iz) * 125 + nbin;
      let id = map.get(key);
      if (id === undefined) {
        id = pos.length / 3;
        map.set(key, id);
        pos.push(x, y, z);
        const l = Math.hypot(nx, ny, nz) || 1;
        nrm.push(nx / l, ny / l, nz / l);
      }
      remap[i] = id;
    }
    const ia = pr.idx ? pr.idx.getArray() : null;
    for (let i = 0; i < pr.nt * 3; i++) {
      idx.push(remap[(ia ? ia[i] : i)]);
    }
  }
  return { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), idx: Uint32Array.from(idx) };
}

function simplifyBucket(welded, budgetTris) {
  const tris = welded.idx.length / 3;
  if (tris <= budgetTris * 1.35 || tris <= KEEP_TRIS_PASSTHROUGH) {
    return { pos: welded.pos, nrm: welded.nrm, idx: welded.idx };
  }
  const targetIdx = Math.max(12, Math.round(budgetTris) * 3);
  let outIdx;
  try {
    [outIdx] = MeshoptSimplifier.simplify(welded.idx, welded.pos, 3, targetIdx, 1.0, ['Permissive']);
  } catch (err) {
    outIdx = welded.idx;
  }
  if (!outIdx || outIdx.length === 0) return { pos: welded.pos, nrm: welded.nrm, idx: welded.idx };
  // compact vertices
  const map = new Int32Array(welded.pos.length / 3).fill(-1);
  const pos = [], nrm = [], idx = new Uint32Array(outIdx.length);
  let next = 0;
  for (let i = 0; i < outIdx.length; i++) {
    const v = outIdx[i];
    let nv = map[v];
    if (nv === -1) {
      nv = next++;
      map[v] = nv;
      pos.push(welded.pos[v * 3], welded.pos[v * 3 + 1], welded.pos[v * 3 + 2]);
      nrm.push(welded.nrm[v * 3], welded.nrm[v * 3 + 1], welded.nrm[v * 3 + 2]);
    }
    idx[i] = nv;
  }
  return { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), idx };
}

function simplifyMesh(mesh, instCount) {
  // group primitives by material
  const buckets = new Map();
  let totalT = 0;
  for (const p of mesh.listPrimitives()) {
    const pos = p.getAttribute('POSITION'); if (!pos) continue;
    const idx = p.getIndices();
    const nv = pos.getCount();
    const ni = idx ? idx.getCount() : nv;
    const nt = Math.floor(ni / 3);
    if (nt === 0) continue;
    const mk = matKeyOf(p.getMaterial()); const key = mk < 0 ? DEFAULT_MAT : mk;
    let arr = buckets.get(key);
    if (!arr) { arr = []; buckets.set(key, arr); }
    arr.push({ pos, nrm: p.getAttribute('NORMAL'), idx, nv, nt });
    totalT += nt;
  }
  // mesh bbox diag for budget
  const bb = getLocalBBox(mesh);
  const diag = isFinite(bb.mn[0]) ? Math.hypot(bb.mx[0] - bb.mn[0], bb.mx[1] - bb.mn[1], bb.mx[2] - bb.mn[2]) : 0.05;
  const totalBudget = Math.max(MIN_UNIQUE_BUDGET, renderedBudget(diag) / instCount);
  const out = {};
  for (const [key, prims] of buckets) {
    let bucketT = 0;
    for (const pr of prims) bucketT += pr.nt;
    const welded = weldBucket(prims, bb);
    const budget = Math.max(8, Math.round(totalBudget * (bucketT / totalT)));
    out[key] = simplifyBucket(welded, budget);
  }
  return out;
}

// ---- accumulate transformed geometry per group & material ------------------
const groups = { static: new Map(), wheels: new Map(), turret: new Map(), arm: new Map(), hood: new Map() };
function accPush(map, matKey, pos, nrm, idx, C, offset) {
  let part = map.get(matKey);
  if (!part) { part = { pos: [], nrm: [], idx: [], vcount: 0 }; map.set(matKey, part); }
  const base = part.vcount;
  const nv = pos.length / 3;
  const ox = offset[0], oy = offset[1], oz = offset[2];
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    part.pos.push(
      C[0] * x + C[4] * y + C[8] * z + C[12] + ox,
      C[1] * x + C[5] * y + C[9] * z + C[13] + oy,
      C[2] * x + C[6] * y + C[10] * z + C[14] + oz
    );
    const nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
    const tx = C[0] * nx + C[4] * ny + C[8] * nz;
    const ty = C[1] * nx + C[5] * ny + C[9] * nz;
    const tz = C[2] * nx + C[6] * ny + C[10] * nz;
    const l = Math.hypot(tx, ty, tz) || 1;
    part.nrm.push(tx / l, ty / l, tz / l);
  }
  for (let i = 0; i < idx.length; i++) part.idx.push(idx[i] + base);
  part.vcount += nv;
}

const meshList = [...meshInst.keys()].sort((a, b) => rawTris(b) - rawTris(a));
let done = 0, uniqueOutTris = 0;
for (const mesh of meshList) {
  const inst = meshInst.get(mesh);
  const simp = simplifyMesh(mesh, inst);
  let ut = 0;
  for (const k in simp) ut += simp[k].idx.length / 3;
  uniqueOutTris += ut;
  simplified.set(mesh, { simp, tris: ut });
  done++;
  if (done % 100 === 0) log('simplified', done, '/', meshList.length, 'unique out tris so far', Math.round(uniqueOutTris));
}
log('simplified all unique meshes, unique out tris', Math.round(uniqueOutTris));

if (DEBUG) {
  const rows = [...simplified.entries()].map(([mesh, s]) => {
    const insts = instances.filter(r => r.mesh === mesh);
    return { name: insts[0]?.name, top: insts[0]?.top, inst: insts.length, raw: Math.round(rawTris(mesh)), out: s.tris, rendered: s.tris * insts.length, diag: insts[0]?.diag };
  }).sort((a, b) => b.rendered - a.rendered);
  console.log('TOP rendered contributors:');
  for (const r of rows.slice(0, 25)) console.log(`  ${String(r.rendered).padStart(7)} = ${r.out}x${r.inst} raw=${r.raw} diag=${r.diag?.toFixed(3)} ${r.top} / ${r.name}`);
  const byTop = {};
  for (const r of rows) byTop[r.top] = (byTop[r.top] || 0) + r.rendered;
  console.log('rendered by top:', Object.entries(byTop).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${Math.round(v)}`).join(', '));
}

let renderedTris = 0;
const renderedByGroup = { static: 0, wheels: 0, turret: 0, arm: 0, hood: 0 };
for (const rec of instances) {
  const { simp, tris } = simplified.get(rec.mesh);
  const pv = PIVOTS[rec.group];
  const off = pv ? [-pv[0], -pv[1], -pv[2]] : [0, 0, 0];
  const gmap = groups[rec.group];
  for (const key in simp) {
    const part = simp[key];
    accPush(gmap, key, part.pos, part.nrm, part.idx, rec.C, off);
  }
  renderedTris += tris;
  renderedByGroup[rec.group] += tris;
}
log('accumulated rendered tris', Math.round(renderedTris), renderedByGroup);

// ---- export GLBs -----------------------------------------------------------
function exportGroup(group, file) {
  const map = groups[group];
  const out = new Document();
  const buffer = out.createBuffer();
  const scene = out.createScene(group);
  const matCache = new Map();
  const getMat = (key) => {
    if (matCache.has(key)) return matCache.get(key);
    const def = matDefs[key] || matDefs[DEFAULT_MAT];
    const m = out.createMaterial(def.name + '_' + key);
    m.setBaseColorFactor([def.lin[0], def.lin[1], def.lin[2], def.alpha]);
    m.setMetallicFactor(def.metal);
    m.setRoughnessFactor(def.rough);
    m.setDoubleSided(true);
    if (def.blend) m.setAlphaMode('BLEND');
    matCache.set(key, m);
    return m;
  };
  let tris = 0, verts = 0;
  const node = out.createNode(group + '_root');
  scene.addChild(node);
  for (const [key, part] of [...map.entries()].sort((a, b) => a[0] - b[0])) {
    if (!part.idx.length) continue;
    const pAcc = out.createAccessor().setType('VEC3').setArray(new Float32Array(part.pos)).setBuffer(buffer);
    const nAcc = out.createAccessor().setType('VEC3').setArray(new Float32Array(part.nrm)).setBuffer(buffer);
    const iAcc = out.createAccessor().setType('SCALAR').setArray(new Uint32Array(part.idx)).setBuffer(buffer);
    const mesh = out.createMesh(`${group}_m${key}`).addPrimitive(
      out.createPrimitive().setAttribute('POSITION', pAcc).setAttribute('NORMAL', nAcc).setIndices(iAcc).setMaterial(getMat(key))
    );
    const n = out.createNode(`${group}_m${key}`).setMesh(mesh);
    node.addChild(n);
    tris += part.idx.length / 3; verts += part.pos.length / 3;
  }
  const outPath = OUT_DIR + '/' + file;
  return io.write(outPath, out).then(() => {
    log(`wrote ${file}: tris=${Math.round(tris)} verts=${Math.round(verts)} mats=${map.size} bytes=${fs.statSync(outPath).size}`);
  });
}
fs.mkdirSync(OUT_DIR, { recursive: true });
await exportGroup('static', 'robot_static.glb');
await exportGroup('wheels', 'robot_wheels.glb');
await exportGroup('turret', 'robot_turret.glb');
await exportGroup('arm', 'robot_arm.glb');
await exportGroup('hood', 'robot_hood.glb');
log('all done');
