// Three.js renderer for the BIOBUZZ field, game elements and ByteKnights V4 robot.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { World, Ball, HiveState, TAG_CLUSTER_THREE } from '../sim/world';
import { Tunables, IN, HALF_FIELD, FIELD_WALL_HALF, WALL_HEIGHT, TILE_SIZE, Alliance, hoodPosToAngle, gatePosToDeg } from '../sim/config';
import { field, HiveDef, flowerStackHeights } from '../sim/field';
import { RAD, DEG, clamp, lerp } from '../sim/math';
import { TAG36H11_BITS } from './tags36h11';

export interface ViewFlags {
  modelMode: 'cad' | 'box';
  cameraMode: 'broadcast' | 'follow' | 'orbit' | 'top' | 'driver';
  showDebug: boolean;
  showTrails: boolean;
  showTags: boolean;
  showLimeDebug: boolean;
}

export interface CadAssets {
  staticScene: THREE.Group | null;
  wheelsScene: THREE.Group | null;
  turretScene: THREE.Group | null;
  armScene?: THREE.Group | null;
  hoodScene?: THREE.Group | null;
  /** true when the CAD GLBs contain the whole robot incl. roller / hood / gate / flower arm */
  full?: boolean;
}

export interface CadFieldAssets {
  core: THREE.Object3D | null;
  hives: { red: THREE.Object3D | null; blue: THREE.Object3D | null };
  flower: THREE.Object3D | null;
}

/** GLBs built from the AndyMark ball STEP files (unit nominal radius, centred at origin). */
export interface CadBallAssets {
  pollen: THREE.Object3D | null;
  nectarRed: THREE.Object3D | null;
  nectarBlue: THREE.Object3D | null;
}

const THREE_COLORS = {
  pollen: 0xf6c21a,
  nectarRed: 0xe64a52,
  nectarBlue: 0x4082f4,
};

/** sim (x right, y away, z up) -> three (x, y up, z toward audience) */
function V3(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, z, -y);
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeLabelSprite(text: string, color = '#ffffff', bg = 'rgba(10,14,20,0.72)', scale = 0.5): THREE.Sprite {
  const tex = canvasTexture(512, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.font = 'bold 62px Segoe UI, Arial, sans-serif';
    const w = Math.min(s - 40, ctx.measureText(text).width + 64);
    const h = 106;
    const x = (s - w) / 2;
    const y = (s - h) / 2;
    ctx.fillStyle = bg;
    roundRect(ctx, x, y, w, h, 22);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    roundRect(ctx, x, y, w, h, 22);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, s / 2, s / 2 + 4);
  });
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(scale, scale, 1);
  return sp;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawAprilTagPattern(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, id: number) {
  // Real 36h11 tag (8x8 module grid incl. the 1-module black border), sampled from the
  // AprilRobotics tag36h11 family used on the BIOBUZZ HIVE CELLs.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, size, size);
  const cells = 8;
  const cell = size / cells;
  const bits = TAG36H11_BITS[id];
  ctx.fillStyle = '#000000';
  if (bits && bits.length === 64) {
    for (let yy = 0; yy < cells; yy++) {
      for (let xx = 0; xx < cells; xx++) {
        if (bits[yy * cells + xx] === '1') {
          ctx.fillRect(x + xx * cell, y + yy * cell, cell + 0.5, cell + 0.5);
        }
      }
    }
  } else {
    // unknown id fallback: tagged pattern so no caller ever draws an empty square
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(1, size / 16);
    ctx.strokeRect(x + cell, y + cell, size - 2 * cell, size - 2 * cell);
  }
}

function apriltagTexture(id: number): THREE.CanvasTexture {
  return canvasTexture(128, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    drawAprilTagPattern(ctx, 18, 6, 92, id);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(id), s / 2, s - 14);
  });
}

/** BIOBUZZ A-frame panel sticker graphic (Onshape blob BIOBUZZ_Panel_Resized.png, approximated). */
function makePanelStickerTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 220;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f4f4ef';
  ctx.fillRect(0, 0, c.width, c.height);
  // honeycomb motif on the left
  const hex = (cx: number, cy: number, r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i + Math.PI / 6;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };
  for (const [hx, hy, col] of [
    [108, 110, '#f2b616'],
    [168, 76, '#2a2f36'],
    [168, 144, '#f2b616'],
    [228, 110, '#2a2f36'],
  ] as Array<[number, number, string]>) {
    hex(hx, hy, 36);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#f4f4ef';
    ctx.stroke();
  }
  ctx.fillStyle = '#16191d';
  ctx.font = '900 104px Segoe UI, Arial Black, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('BIOBUZZ', 302, 106);
  ctx.fillStyle = '#f2b616';
  ctx.fillRect(302, 164, 570, 10);
  ctx.fillStyle = '#5c6470';
  ctx.font = 'bold 28px Segoe UI, Arial, sans-serif';
  ctx.fillText('FIRST TECH CHALLENGE', 304, 192);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 4-tag AprilTag Cluster sticker (432 x 127 mm) with the official 3.25 in tags and spacing. */
function apriltagClusterTexture(ids: number[]): THREE.CanvasTexture {
  const W = 1024;
  const H = Math.round((W * 0.127) / 0.4318); // 301
  const pxPerM = W / 0.4318;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f1f1ee';
  ctx.fillRect(0, 0, W, H);
  const size = 0.08255 * pxPerM;
  // Official printed tag-center offsets from the sticker centerline (production art):
  // -6.5, -2.75, +2.75, +6.5 in, left to right in production (front) view.
  const offsetsIn = [-6.5, -2.75, 2.75, 6.5];
  const cx = W / 2;
  const cy = H / 2 - 0.00635 * pxPerM; // tag centerline is 0.25 in above the geometric center
  ids.forEach((id, i) => {
    const x = cx + offsetsIn[i] * 0.0254 * pxPerM - size / 2;
    const y = cy - size / 2;
    drawAprilTagPattern(ctx, x, y, size, id);
  });
  // Printed alliance strip along the bottom edge (with small tag IDs).
  const stripH = Math.round(0.009 * pxPerM);
  ctx.fillStyle = ids[0] <= 37 ? '#c8102e' : '#0057b8';
  ctx.fillRect(0, H - stripH, W, stripH);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 15px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ids.forEach((id, i) => {
    ctx.fillText(String(id), cx + offsetsIn[i] * 0.0254 * pxPerM, H - stripH / 2 + 1);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------------------------------------------------------------------------
//  Field floor texture
// ---------------------------------------------------------------------------
function buildFieldTexture(): THREE.CanvasTexture {
  const S = 2048;
  const tex = canvasTexture(S, (ctx) => {
    const H = HALF_FIELD;
    const p = (x: number, y: number): [number, number] => [
      ((x + H) / (2 * H)) * S,
      ((H - y) / (2 * H)) * S,
    ];
    const rect = (x0: number, y0: number, x1: number, y1: number, fill: string | CanvasGradient, stroke?: string, lw = 0) => {
      const [ax, ay] = p(x0, y0);
      const [bx, by] = p(x1, y1);
      const rx = Math.min(ax, bx);
      const ry = Math.min(ay, by);
      const rw = Math.abs(bx - ax);
      const rh = Math.abs(by - ay);
      ctx.fillStyle = fill;
      ctx.fillRect(rx, ry, rw, rh);
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.strokeRect(rx, ry, rw, rh);
      }
    };

    // arena floor
    const bg = ctx.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#0b1017');
    bg.addColorStop(1, '#111923');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

    // outer apron accents (alliance areas)
    rect(-H - 0.55, -H, -H - 0.02, H, 'rgba(210,55,60,0.28)', 'rgba(255,90,95,0.75)', 4);
    rect(H + 0.02, -H, H + 0.55, H, 'rgba(50,110,235,0.28)', 'rgba(95,160,255,0.75)', 4);

    // field mat base
    const mat = ctx.createLinearGradient(0, 0, S, 0);
    mat.addColorStop(0, '#103a32');
    mat.addColorStop(0.5, '#12443a');
    mat.addColorStop(1, '#0d3140');
    rect(-H, -H, H, H, mat);

    // alliance half tint
    rect(-H, -H, 0, H, 'rgba(230,70,80,0.075)');
    rect(0, -H, H, H, 'rgba(70,130,240,0.085)');

    // tiles 24 in = 0.6096 m (6 x 6)
    const n = Math.round((2 * H) / TILE_SIZE);
    for (let ix = 0; ix < n; ix++) {
      for (let iy = 0; iy < n; iy++) {
        const x0 = -H + ix * TILE_SIZE;
        const y0 = -H + iy * TILE_SIZE;
        const alt = (ix + iy) % 2 === 0;
        rect(x0, y0, x0 + TILE_SIZE, y0 + TILE_SIZE, alt ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.045)');
        rect(x0, y0, x0 + TILE_SIZE, y0 + TILE_SIZE, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.16)', 2);
      }
    }

    // outer white tape border
    rect(-H + 0.02, -H + 0.02, H - 0.02, H - 0.02, 'rgba(0,0,0,0)', 'rgba(255,255,255,0.82)', 7);
    // center line tape
    const [cx0, cy0] = p(0, -H);
    const [cx1, cy1] = p(0, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 5;
    ctx.setLineDash([26, 18]);
    ctx.beginPath();
    ctx.moveTo(cx0, cy0);
    ctx.lineTo(cx1, cy1);
    ctx.stroke();
    ctx.setLineDash([]);

    // loading zones
    const lzR = field.loadingZones.red;
    const lzB = field.loadingZones.blue;
    rect(lzR.x0, lzR.y0, lzR.x1, lzR.y1, 'rgba(225,70,78,0.28)', 'rgba(255,105,110,0.95)', 8);
    rect(lzB.x0, lzB.y0, lzB.x1, lzB.y1, 'rgba(60,120,240,0.28)', 'rgba(105,165,255,0.95)', 8);
    // hatch loading zones
    const hatch = (x0: number, y0: number, x1: number, y1: number, col: string) => {
      const [ax, ay] = p(x0, y0);
      const [bx, by] = p(x1, y1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      ctx.clip();
      ctx.strokeStyle = col;
      ctx.lineWidth = 5;
      for (let k = -S; k < S * 2; k += 34) {
        ctx.beginPath();
        ctx.moveTo(ax + k, Math.min(ay, by));
        ctx.lineTo(ax + k - 150, Math.max(ay, by));
        ctx.stroke();
      }
      ctx.restore();
    };
    hatch(lzR.x0, lzR.y0, lzR.x1, lzR.y1, 'rgba(255,120,120,0.28)');
    hatch(lzB.x0, lzB.y0, lzB.x1, lzB.y1, 'rgba(120,170,255,0.28)');

    // gardens (23 x 2 in strips in opposite corners)
    const gR = field.gardens.red;
    const gB = field.gardens.blue;
    rect(gR.x0, gR.y0, gR.x1, gR.y1, 'rgba(250,205,40,0.30)', 'rgba(255,225,90,0.95)', 6);
    rect(gB.x0, gB.y0, gB.x1, gB.y1, 'rgba(250,205,40,0.30)', 'rgba(255,225,90,0.95)', 6);

    // flower base rings drawn on floor
    for (const f of field.flowers) {
      const [fx, fy] = p(f.x, f.y);
      const rpx = (0.16 / (2 * H)) * S;
      ctx.beginPath();
      ctx.arc(fx, fy, rpx, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(150,95,255,0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(205,175,255,0.8)';
      ctx.lineWidth = 6;
      ctx.stroke();
    }

    // center emblem
    const [mx, my] = p(0, 0);
    ctx.save();
    ctx.translate(mx, my);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 150, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.font = '900 120px Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BIOBUZZ', 0, 6);
    ctx.restore();

    // labels
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = 'bold 46px Segoe UI, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = (text: string, x: number, y: number, rot = 0, color = 'rgba(255,255,255,0.78)', size = 46) => {
      const [lx, ly] = p(x, y);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.font = `bold ${size}px Segoe UI, Arial, sans-serif`;
      ctx.fillStyle = color;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    label('RED LOADING ZONE', (lzR.x0 + lzR.x1) / 2, (lzR.y0 + lzR.y1) / 2 - 0.02, Math.PI / 2, 'rgba(255,175,175,0.95)', 52);
    label('BLUE LOADING ZONE', (lzB.x0 + lzB.x1) / 2, (lzB.y0 + lzB.y1) / 2 + 0.02, -Math.PI / 2, 'rgba(175,210,255,0.95)', 52);
    label('GARDEN', (gR.x0 + gR.x1) / 2, gR.y0 + 0.13, 0, 'rgba(255,235,150,0.95)', 40);
    label('GARDEN', (gB.x0 + gB.x1) / 2, gB.y1 - 0.13, 0, 'rgba(255,235,150,0.95)', 40);
    label('RED ALLIANCE', -H - 0.29, 0.7, Math.PI / 2, 'rgba(255,130,135,0.8)', 40);
    label('BLUE ALLIANCE', H + 0.29, -0.7, -Math.PI / 2, 'rgba(135,180,255,0.8)', 40);
    label('AUDIENCE', 0, -H - 0.24, 0, 'rgba(255,255,255,0.32)', 34);
    ctx.restore();
  });
  return tex;
}

/** Clean 6x6 foam-tile mat for the CAD field (the raw CAD tile mesh is far too noisy when decimated). */
function makeCadTileTexture(): THREE.CanvasTexture {
  return canvasTexture(2048, (ctx, S) => {
    // deterministic LCG for repeatable tile shading
    let seed = 1337;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    ctx.fillStyle = '#0d0f12';
    ctx.fillRect(0, 0, S, S);
    const n = 6; // 6 x 6 tiles of 24 in (0.6096 m) across the 3.6576 m field
    const step = S / n;
    const gap = Math.max(2, Math.round(S * 0.0014));
    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const x0 = ix * step + gap;
        const y0 = iy * step + gap;
        const w = step - gap * 2;
        const h = step - gap * 2;
        const shade = (rnd() - 0.5) * 9;
        const base = [31 + shade, 34 + shade, 38 + shade];
        ctx.fillStyle = `rgb(${base.map((v) => Math.round(v)).join(',')})`;
        ctx.fillRect(x0, y0, w, h);
        // soft per-tile gradient (lighter centre, darker edges = worn foam pad)
        const g = ctx.createLinearGradient(x0, y0, x0 + w, y0 + h);
        g.addColorStop(0, 'rgba(255,255,255,0.045)');
        g.addColorStop(0.5, 'rgba(255,255,255,0.0)');
        g.addColorStop(1, 'rgba(0,0,0,0.09)');
        ctx.fillStyle = g;
        ctx.fillRect(x0, y0, w, h);
        // bevel: bright top/left lip, dark bottom/right lip
        const lip = Math.max(2, Math.round(S * 0.0012));
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(x0, y0, w, lip);
        ctx.fillRect(x0, y0, lip, h);
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(x0, y0 + h - lip, w, lip);
        ctx.fillRect(x0 + w - lip, y0, lip, h);
        // fine foam speckle
        const dots = 260;
        for (let k = 0; k < dots; k++) {
          const px = x0 + rnd() * w;
          const py = y0 + rnd() * h;
          const sz = rnd() < 0.85 ? 1 : 2;
          const bright = rnd() < 0.5;
          ctx.fillStyle = bright ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
          ctx.fillRect(px, py, sz, sz);
        }
      }
    }
    // faint darkening toward the outer perimeter (soft rubber edge seal)
    const vg = ctx.createRadialGradient(S / 2, S / 2, S * 0.32, S / 2, S / 2, S * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, S, S);
  });
}

// ---------------------------------------------------------------------------
//  Hive view
// ---------------------------------------------------------------------------
interface HiveView {
  color: Alliance;
  group: THREE.Group;
  pivot: THREE.Group;
  cellNear: THREE.Group;
  cellFar: THREE.Group;
  rimNear: THREE.Mesh;
  rimFar: THREE.Mesh;
  ballGroup: THREE.Group;
  cellBallsNear: Map<number, THREE.Mesh>;
  cellBallsFar: Map<number, THREE.Mesh>;
  restUpSide: 'near' | 'far';
  flipAngle: number;
  lastTipAngle: number;
  lastTipCount: number;
  wobbleT: number;
}

function buildHive(def: HiveDef, world: World): HiveView {
  const h = field.hive;
  const colorHex = def.color === 'red' ? 0xd8454d : 0x3e78e0;
  const colorCss = def.color === 'red' ? '#ff7d84' : '#7db4ff';
  const group = new THREE.Group();
  group.position.set(def.x, 0, 0);

  const metal = new THREE.MeshStandardMaterial({ color: 0x252b34, metalness: 0.75, roughness: 0.4 });
  const alloy = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.8, roughness: 0.35 });
  const accent = new THREE.MeshStandardMaterial({ color: colorHex, metalness: 0.5, roughness: 0.4 });
  const cellMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    metalness: 0.35,
    roughness: 0.4,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const edgeMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });

  // static legs: slanted struts from base corners to pivot (y=0) at pivot height
  const halfW = h.frameHalfWidthM;
  const halfD = h.frameHalfDepthM;
  const pivotZ = h.pivotHeightM;
  const strut = (a: THREE.Vector3, b: THREE.Vector3, mat: THREE.Material, r = 0.019) => {
    const dir = b.clone().sub(a);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(r, r, len, 10);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const base = V3(sx * halfW, sy * halfD, 0.03);
      const top = V3(sx * halfW, sy * 0.022, pivotZ);
      strut(base, top, metal, 0.022);
      // foot pad
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.04, 0.09), accent);
      foot.position.set(sx * halfW, 0.02, -sy * halfD);
      foot.castShadow = true;
      group.add(foot);
    }
    // vertical side posts
    strut(V3(sx * halfW, 0, 0.02), V3(sx * halfW, 0, pivotZ), alloy, 0.012);
  }
  // base cross rails
  for (const sy of [-1, 1]) {
    strut(V3(-halfW, sy * halfD, 0.025), V3(halfW, sy * halfD, 0.025), metal, 0.018);
  }
  // pivot axle
  strut(V3(-halfW - 0.03, 0, pivotZ), V3(halfW + 0.03, 0, pivotZ), alloy, 0.028);
  // top back brace
  strut(V3(-halfW, 0.0, pivotZ + 0.04), V3(halfW, 0.0, pivotZ + 0.04), metal, 0.02);

  // colored base plate
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.3), accent);
  plate.position.set(0, 0.012, 0);
  plate.receiveShadow = true;
  group.add(plate);

  // rotating pivot + two cells
  const pivot = new THREE.Group();
  pivot.position.set(0, pivotZ, 0);
  group.add(pivot);

  const cw = h.cellBoxHalfX * 2; // 20 in across the field (x)
  const cd = h.cellBoxHalfZ * 2; // 12.04 in deep along the CELL axis (opening outward +z)
  const ch = h.cellBoxHalfY * 2; // 14 in tall in the opening plane along w (+y)
  // CAD rest pose (pivot-local, three.js y-up, +z = audience side):
  //   red  : audience-side ("near") CELL is up, tilted 30 deg above horizontal toward +z;
  //   blue : far-side ("far") CELL is up (z-mirror of red).
  // The CELL opening normal is 30 deg above horizontal (n = (0, 0.5, +-sqrt3/2)), the in-plane
  // pentagon "roof" direction is w = (0, sqrt3/2, -+0.5). The two CELLs are congruent partners
  // pointing opposite ways; the whole rigid HIVE flips about the x pivot by +-60 deg, NOT 180 deg
  // (the downward CELL swings up on its own side at 30 deg tilt).
  const S3 = Math.sqrt(3) / 2;
  const mirror = def.color === 'red' ? 1 : -1;
  const wAxis = new THREE.Vector3(0, S3, -0.5 * mirror).normalize();
  const upAxisRest = new THREE.Vector3(0, 0.5, S3 * mirror).normalize();
  const restUpSide: 'near' | 'far' = def.upYInitial < 0 ? 'near' : 'far';
  const flipAngle = (def.color === 'red' ? 1 : -1) * (Math.PI / 3);
  const cellCentreA = h.cellOffsetY; // mid-depth along the CELL axis from pivot (~0.392 m)
  const cellCentreH = 0.134; // mid-height along w (CAD floor -0.038 .. apex 0.332)

  const makeCell = (side: 'near' | 'far'): { cell: THREE.Group; rim: THREE.Mesh } => {
    const cell = new THREE.Group();
    // Cell-local frame: x across the field, y = w (roof up), z = n (opening outward).
    const nAxis = (side === restUpSide ? upAxisRest : upAxisRest.clone().negate()).normalize();
    const xAxis = new THREE.Vector3().crossVectors(wAxis, nAxis).normalize();
    cell.position.copy(nAxis).multiplyScalar(cellCentreA).addScaledVector(wAxis, cellCentreH);
    cell.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, wAxis, nAxis));
    // cell box panels (open face at +z = opening, floor at -y, back wall at -z)
    const t = 0.012;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(cw, t, cd), cellMat);
    floor.position.y = -ch / 2;
    cell.add(floor);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(cw, t, cd), cellMat);
    roof.position.y = ch / 2;
    cell.add(roof);
    const wallBack = new THREE.Mesh(new THREE.PlaneGeometry(cw, ch), cellMat);
    wallBack.position.set(0, 0, -cd / 2);
    cell.add(wallBack);
    const wallL = new THREE.Mesh(new THREE.PlaneGeometry(cd, ch), cellMat);
    wallL.position.set(-cw / 2, 0, 0);
    wallL.rotation.y = -Math.PI / 2;
    cell.add(wallL);
    const wallR = new THREE.Mesh(new THREE.PlaneGeometry(cd, ch), cellMat);
    wallR.position.set(cw / 2, 0, 0);
    wallR.rotation.y = Math.PI / 2;
    cell.add(wallR);
    // edges
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(cw, ch, cd)), edgeMat);
    cell.add(edges);
    // thick corner posts (run along the depth axis)
    const postMat = new THREE.MeshStandardMaterial({ color: 0x1c2128, metalness: 0.7, roughness: 0.45 });
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, cd + 0.01), postMat);
        post.position.set(sx * (cw / 2), sy * (ch / 2), 0);
        cell.add(post);
      }
    }
    // glowing rim around the opening (toggled per frame; CAD cells have their own rib)
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.011, 8, 32),
      new THREE.MeshBasicMaterial({ color: colorHex })
    );
    rim.position.set(0, 0, cd / 2 + 0.006);
    rim.visible = false;
    cell.add(rim);
    // AprilTag cluster: 4 tags in a row on the bottom face of the CELL (manual Section 9.6)
    const tags = side === 'near' ? (def.color === 'red' ? [34, 35, 36, 37] : [38, 39, 40, 41]) : def.color === 'red' ? [30, 31, 32, 33] : [42, 43, 44, 45];
    const tagGeo = new THREE.PlaneGeometry(0.085, 0.085);
    tags.forEach((id, i) => {
      const m = new THREE.MeshBasicMaterial({ map: apriltagTexture(id), side: THREE.DoubleSide });
      const p = new THREE.Mesh(tagGeo, m);
      p.position.set((i - 1.5) * 0.108, -ch / 2 - 0.004, -0.036);
      p.rotation.x = Math.PI / 2;
      p.userData.tagId = id;
      cell.add(p);
    });
    return { cell, rim };
  };
  const near = makeCell('near');
  const far = makeCell('far');
  pivot.add(near.cell);
  pivot.add(far.cell);

  // internal ball rendering
  const ballGroup = new THREE.Group();
  group.add(ballGroup);
  const label = makeLabelSprite(`${def.color.toUpperCase()} HIVE`, colorCss, 'rgba(10,14,20,0.78)', 0.72);
  label.position.set(0, pivotZ + 0.86, 0);
  group.add(label);

  return {
    color: def.color,
    group,
    pivot,
    cellNear: near.cell,
    cellFar: far.cell,
    rimNear: near.rim,
    rimFar: far.rim,
    ballGroup,
    cellBallsNear: new Map(),
    cellBallsFar: new Map(),
    restUpSide,
    flipAngle,
    lastTipAngle: 0,
    lastTipCount: 0,
    wobbleT: 0,
  };
}

// ---------------------------------------------------------------------------
//  Flower view
// ---------------------------------------------------------------------------
interface FlowerView {
  id: string;
  group: THREE.Group;
  ballGroup: THREE.Group;
  balls: Map<number, THREE.Mesh>;
}

function buildFlower(f: (typeof field.flowers)[number]): FlowerView {
  const g = new THREE.Group();
  g.position.copy(V3(f.x, f.y, 0));
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.7, roughness: 0.42 });
  const tubeMat = new THREE.MeshStandardMaterial({
    color: 0xc9a6ff,
    transparent: true,
    opacity: 0.11,
    roughness: 0.15,
    metalness: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const topRingMat = new THREE.MeshStandardMaterial({ color: 0xffd23a, metalness: 0.5, roughness: 0.3, emissive: 0x3a2a00, emissiveIntensity: 0.5 });
  const midRingMat = new THREE.MeshStandardMaterial({ color: 0xa66bff, metalness: 0.4, roughness: 0.35, emissive: 0x2a1050, emissiveIntensity: 0.6 });
  const R = f.radius;
  const topZ = f.topZ;
  const midZ = field.flowerMiddleHeightM; // CAD middle ring centre (~4.65 in)
  const bottomZ = 4.4 * IN;

  // base plate / pedestal
  const base = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.025, R + 0.035, 0.045, 24), frameMat);
  base.position.y = 0.022;
  base.receiveShadow = true;
  base.castShadow = true;
  g.add(base);

  // 4 vertical frame rails (around the cage)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const px = Math.cos(a) * (R + 0.006);
    const pz = Math.sin(a) * (R + 0.006);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.011, topZ - 0.03, 0.011), frameMat);
    post.position.set(px, (topZ - 0.03) / 2 + 0.02, pz);
    post.castShadow = true;
    g.add(post);
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0035, 6, 12, Math.PI), frameMat);
    hook.position.set(px, topZ, pz);
    hook.rotation.y = -a;
    g.add(hook);
  }

  // translucent scoring tube
  const tubeH = topZ - midZ;
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(R, R, tubeH, 24, 1, true), tubeMat);
  tube.position.y = midZ + tubeH / 2;
  g.add(tube);
  const tubeLow = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.92, midZ - 0.04, 24, 1, true), tubeMat);
  tubeLow.position.y = 0.04 + (midZ - 0.04) / 2;
  g.add(tubeLow);

  // rings
  const topRing = new THREE.Mesh(new THREE.TorusGeometry(field.flowerTopOpeningRadiusM + 0.012, 0.011, 10, 36), topRingMat);
  topRing.rotation.x = Math.PI / 2;
  topRing.position.y = topZ;
  topRing.castShadow = true;
  g.add(topRing);
  const midRing = new THREE.Mesh(new THREE.TorusGeometry(R + 0.004, 0.007, 8, 32), midRingMat);
  midRing.rotation.x = Math.PI / 2;
  midRing.position.y = midZ;
  g.add(midRing);
  const botRing = new THREE.Mesh(new THREE.TorusGeometry(R * 0.88, 0.008, 8, 32), frameMat);
  botRing.rotation.x = Math.PI / 2;
  botRing.position.y = bottomZ;
  g.add(botRing);

  // inner dark sleeve / fence to read as a flower structure
  const fence = new THREE.Mesh(
    new THREE.CylinderGeometry(R * 0.93, R * 0.93, midZ - bottomZ, 16, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x1b2028, metalness: 0.3, roughness: 0.7, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
  );
  fence.position.y = (midZ + bottomZ) / 2;
  g.add(fence);

  // backstop against wall
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.15, topZ * 0.92, 0.018), frameMat);
  back.position.copy(V3(-f.nx * (R + 0.04), -f.ny * (R + 0.04), topZ * 0.46));
  if (f.wall === 'left' || f.wall === 'right') back.rotation.y = Math.PI / 2;
  g.add(back);

  const ballGroup = new THREE.Group();
  g.add(ballGroup);
  return { id: f.id, group: g, ballGroup, balls: new Map() };
}

// ---------------------------------------------------------------------------
//  Simplified box robot model built from CAD dimensions
// ---------------------------------------------------------------------------
function buildBoxRobot(t: Tunables): THREE.Group {
  const g = new THREE.Group();
  const matBody = new THREE.MeshStandardMaterial({ color: 0x2b323d, metalness: 0.45, roughness: 0.5 });
  const matDark = new THREE.MeshStandardMaterial({ color: 0x14171c, metalness: 0.3, roughness: 0.65 });
  const matYellow = new THREE.MeshStandardMaterial({ color: 0xf2b616, metalness: 0.4, roughness: 0.4 });
  const matSilver = new THREE.MeshStandardMaterial({ color: 0x9aa3ae, metalness: 0.7, roughness: 0.35 });
  const matRedPcb = new THREE.MeshStandardMaterial({ color: 0x8e2f2f, roughness: 0.6 });

  const r = t.robot;
  const length = r.bodyFrontM - r.bodyRearM;
  const centerF = (r.bodyFrontM + r.bodyRearM) / 2;

  // chassis box (local +X = sim forward, +Y = up, +Z = -left)
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(length, r.bodyHeightM, r.bodyHalfWidthM * 2), matBody);
  chassis.position.set(centerF, r.bodyHeightM / 2, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  g.add(chassis);
  // deck plate
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.025, 0.25), matSilver);
  deck.position.set(0, 0.25, 0);
  g.add(deck);
  // battery
  const bat = new THREE.Mesh(new THREE.BoxGeometry(0.1135, 0.09, 0.023), new THREE.MeshStandardMaterial({ color: 0x1f4f9a, roughness: 0.5 }));
  bat.position.set(0.0, 0.28, 0.06);
  g.add(bat);
  // control + expansion hubs
  const hub1 = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.03, 0.075), matBody);
  hub1.position.set(-0.05, 0.285, -0.06);
  g.add(hub1);
  const hub2 = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.03, 0.075), matBody);
  hub2.position.set(-0.05, 0.26, -0.06);
  g.add(hub2);
  // limelight
  const ll = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.055, 0.05), matDark);
  ll.position.copy(V3(0.16, 0.0, 0.28));
  ll.position.set(0.16, 0.28, 0);
  g.add(ll);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.015, 12), new THREE.MeshStandardMaterial({ color: 0x101820, emissive: 0x1a3a66, emissiveIntensity: 0.8 }));
  lens.rotation.z = Math.PI / 2;
  lens.position.set(0.198, 0.28, 0);
  g.add(lens);
  // pinpoint + odo pods
  const pin = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.015, 0.045), matRedPcb);
  pin.position.set(0.02, 0.268, 0.11);
  g.add(pin);

  // drive wheels (4) at CAD axle positions: x +-0.116 fwd, z +-0.137 left, radius .052
  for (const fwd of [r.wheelBaseM / 2, -r.wheelBaseM / 2]) {
    for (const left of [r.trackWidthM / 2, -r.trackWidthM / 2]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(r.wheelRadiusM, r.wheelRadiusM, r.wheelWidthM, 14), matDark);
      w.rotation.x = Math.PI / 2;
      w.position.set(fwd, r.wheelRadiusM, -left);
      w.castShadow = true;
      g.add(w);
    }
  }
  // intake feed box / ramp
  const intake = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.085, 0.21), matDark);
  intake.position.set(r.bodyFrontM - 0.01, 0.085, 0);
  g.add(intake);
  const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 12), matYellow);
  roller.rotation.x = Math.PI / 2;
  roller.position.set(r.bodyFrontM + 0.055, 0.075, 0);
  roller.name = 'boxRoller';
  g.add(roller);

  // turret box + shooter + hood (children of turretPivot)
  const turretPivot = new THREE.Group();
  turretPivot.position.set(t.turret.axisFwdM, t.turret.axisHeightM, -t.turret.axisLeftM);
  g.add(turretPivot);
  const turretBase = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.06, 18), matYellow);
  turretBase.position.y = -0.035;
  turretPivot.add(turretBase);
  const turretBody = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.12, 0.21), matSilver);
  turretBody.position.set(0.03, 0.075, 0);
  turretBody.castShadow = true;
  turretPivot.add(turretBody);
  const flyA = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.038, 16), matDark);
  flyA.rotation.x = Math.PI / 2;
  flyA.position.set(0.09, 0.09, 0.115);
  flyA.name = 'boxFlyA';
  turretPivot.add(flyA);
  const flyB = flyA.clone();
  flyB.position.z = -0.115;
  flyB.name = 'boxFlyB';
  turretPivot.add(flyB);
  // hood plate on a hinge at front of turret
  const hoodPivot = new THREE.Group();
  hoodPivot.position.set(0.15, 0.1, 0);
  hoodPivot.name = 'boxHoodPivot';
  turretPivot.add(hoodPivot);
  const hoodPlate = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.012, 0.16), matYellow);
  hoodPlate.position.set(0.035, 0, 0);
  hoodPivot.add(hoodPlate);
  // gate flap
  const gatePivot = new THREE.Group();
  gatePivot.position.set(0.05, 0.02, 0);
  gatePivot.name = 'boxGatePivot';
  turretPivot.add(gatePivot);
  const gatePlate = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.07, 0.11), matYellow);
  gatePlate.position.set(0, 0.02, 0);
  gatePivot.add(gatePlate);

  // flower arm (scoop) at front
  const armPivot = new THREE.Group();
  armPivot.position.set(0.16, 0.2, 0);
  armPivot.name = 'boxArmPivot';
  g.add(armPivot);
  const armBar = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.02, 0.022), matYellow);
  armBar.position.set(0.095, 0, 0);
  armPivot.add(armBar);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.015, 0.26), matSilver);
  blade.position.set(0.2, 0, 0);
  armPivot.add(blade);

  // decorative side frame plates from CAD dims
  for (const left of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.17, 0.012), matBody);
    side.position.set(0.03, 0.27, -left * 0.158);
    g.add(side);
  }
  // flower blade front overhead bar (dims from 'Flower Arms and Blade')
  const flowerBar = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.315), matYellow);
  flowerBar.position.set(0.23, 0.365, 0);
  g.add(flowerBar);

  return g;
}

// ---------------------------------------------------------------------------
//  Main view
// ---------------------------------------------------------------------------
export class SimView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly canvas: HTMLCanvasElement;

  flags: ViewFlags = {
    modelMode: 'cad',
    cameraMode: 'broadcast',
    showDebug: false,
    showTrails: true,
    showTags: false,
    showLimeDebug: false,
  };

  private world: World;
  private tunables: Tunables;
  private fieldGroup = new THREE.Group();
  private fieldProc: THREE.Group | null = null;
  private fieldCad = false;
  private cadTileFloor: THREE.Mesh | null = null;
  /** full-robot CAD: procedural roller/hood/gate/arm accents are hidden (real CAD parts used) */
  private fullCad = false;
  private robotRoot = new THREE.Group();
  private cadStatic = new THREE.Group();
  private cadTurretPivot = new THREE.Group();
  private cadTurretHolder = new THREE.Group();
  private boxRoot: THREE.Group;
  private ballGroup = new THREE.Group();
  private ballMeshes = new Map<number, THREE.Mesh>();
  private trailGroup = new THREE.Group();
  private trailLines = new Map<number, { line: THREE.Line; geom: THREE.BufferGeometry }>();
  private hiveViews: Record<Alliance, HiveView>;
  private flowerViews: Record<string, FlowerView>;
  private particleGroup = new THREE.Group();
  private debugGroup = new THREE.Group();
  private debugFootprint: THREE.Line;
  private debugVelArrow: THREE.ArrowHelper;
  private debugOdomMarker: THREE.Mesh;
  private debugLLLine: THREE.Line;
  private debugLLHit: THREE.Mesh;
  private debugLLFrustum: THREE.LineSegments;
  private debugTagGroups: THREE.Group[] = [];
  private materials = new Map<string, THREE.Material>();
  private ballGeo = new THREE.SphereGeometry(1, 14, 10);
  private cadBallGeos: Partial<Record<Ball['kind'], THREE.BufferGeometry>> = {};
  private cellLayoutCache: Record<Alliance, { key: string; pos: Map<number, { x: number; y: number; z: number }> }> = {
    red: { key: '', pos: new Map() },
    blue: { key: '', pos: new Map() },
  };
  private spinAxis = new THREE.Vector3();
  private flowerBalls: Record<string, Map<number, THREE.Mesh>> = {};
  private boxTilt = new THREE.Vector3();

  // custom CAD accents (animated)
  private cadIntakeRoller: THREE.Mesh | null = null;
  private cadHoodPivot: THREE.Group | null = null;
  private cadGatePivot: THREE.Group | null = null;
  private cadArmPivot: THREE.Group | null = null;
  /** pivots for the real CAD hood / flower-arm sub-assemblies (full robot GLB) */
  private cadHoodFull: THREE.Group | null = null;
  private cadArmFull: THREE.Group | null = null;
  private cadFaultLight: THREE.Mesh | null = null;

  // camera state
  private orbitYaw = -0.62;
  private orbitPitch = 0.42;
  private orbitDist = 2.4;
  private followPos = new THREE.Vector3();
  private followLook = new THREE.Vector3();
  private lastTime = 0;
  private time = 0;
  private raf = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, tunables: Tunables, world: World) {
    this.canvas = canvas;
    this.tunables = tunables;
    this.world = world;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070a10);
    scene.fog = new THREE.Fog(0x070a10, 9, 18);
    this.scene = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 60);
    camera.position.set(0, 3.2, 4.8);
    camera.lookAt(0, 0.7, 0);
    this.camera = camera;

    this.setupLights();
    this.setupArena();
    this.fieldProc = this.buildField();
    this.fieldGroup.add(this.fieldProc);
    scene.add(this.fieldGroup);
    this.flowerViews = {};
    for (const f of field.flowers) {
      const fv = buildFlower(f);
      this.flowerViews[f.id] = fv;
      this.flowerBalls[f.id] = new Map();
      this.fieldGroup.add(fv.group);
    }
    this.hiveViews = {
      red: buildHive(field.hiveDefs[0], world),
      blue: buildHive(field.hiveDefs[1], world),
    };
    this.fieldGroup.add(this.hiveViews.red.group, this.hiveViews.blue.group);

    this.boxRoot = buildBoxRobot(tunables);
    this.setupRobot();
    scene.add(this.robotRoot);
    scene.add(this.ballGroup, this.trailGroup, this.particleGroup, this.debugGroup);

    this.debugFootprint = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0x35e0ff })
    );
    this.debugFootprint.frustumCulled = false;
    this.debugGroup.add(this.debugFootprint);
    this.debugVelArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.35, 0xff9d2e, 0.08, 0.045);
    this.debugGroup.add(this.debugVelArrow);
    this.debugOdomMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.06, 0.085, 20),
      new THREE.MeshBasicMaterial({ color: 0x33e0ff, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    this.debugOdomMarker.rotation.x = -Math.PI / 2;
    this.debugGroup.add(this.debugOdomMarker);
    this.debugLLLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.9 })
    );
    this.debugLLLine.frustumCulled = false;
    this.debugGroup.add(this.debugLLLine);
    this.debugLLHit = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffe14d, wireframe: true }));
    this.debugGroup.add(this.debugLLHit);
    this.debugGroup.add(this.debugLLFrustum = this.buildFrustum());
    this.buildTagMarkers();
    this.debugGroup.visible = false;

    // orbit controls on canvas
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    canvas.addEventListener('pointerdown', (e) => {
      if (this.flags.cameraMode !== 'orbit') return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging || this.flags.cameraMode !== 'orbit') return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.orbitYaw -= dx * 0.006;
      this.orbitPitch = clamp(this.orbitPitch + dy * 0.004, 0.12, 1.35);
    });
    const stopDrag = () => (dragging = false);
    canvas.addEventListener('pointerup', stopDrag);
    canvas.addEventListener('pointercancel', stopDrag);
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.flags.cameraMode !== 'orbit') return;
        this.orbitDist = clamp(this.orbitDist + e.deltaY * 0.003, 0.7, 10);
        e.preventDefault();
      },
      { passive: false }
    );

    window.addEventListener('resize', this.resize);
    this.resize();
  }

  private setupLights() {
    const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x15151c, 0.55);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff2d9, 1.7);
    key.position.set(2.6, 5.4, 3.4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -2.6;
    key.shadow.camera.right = 2.6;
    key.shadow.camera.top = 2.6;
    key.shadow.camera.bottom = -2.6;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 14;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.015;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x86aaff, 0.45);
    fill.position.set(-3.2, 3.8, -2.6);
    this.scene.add(fill);
    const rimRed = new THREE.PointLight(0xff5050, 10, 6, 2);
    rimRed.position.set(-2.6, 1.7, 0.2);
    this.scene.add(rimRed);
    const rimBlue = new THREE.PointLight(0x4d8dff, 10, 6, 2);
    rimBlue.position.set(2.6, 1.7, 0.2);
    this.scene.add(rimBlue);
  }

  private setupArena() {
    // arena floor under the field
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({ color: 0x0c1118, roughness: 0.9, metalness: 0.05 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.0152; // CAD floor tiles bottom is at -15 mm
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  private buildField(): THREE.Group {
    const g = new THREE.Group();
    const H = HALF_FIELD;
    // field mat with layout texture
    const tex = buildFieldTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, metalness: 0.08 });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * H, 2 * H), mat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = 0.002;
    plane.receiveShadow = true;
    g.add(plane);

    // perimeter walls (clear panels + top rail + posts), leave audience side low/transparent
    const wallMat = new THREE.MeshPhysicalMaterial({
      color: 0xa8c8ff,
      transparent: true,
      opacity: 0.13,
      roughness: 0.1,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x1c222b, metalness: 0.6, roughness: 0.45 });
    const sides: Array<{ x: number; y: number; len: number; ry: number }> = [
      { x: 0, y: H, len: 2 * H, ry: 0 },
      { x: 0, y: -H, len: 2 * H, ry: 0 },
      { x: -H, y: 0, len: 2 * H, ry: Math.PI / 2 },
      { x: H, y: 0, len: 2 * H, ry: Math.PI / 2 },
    ];
    for (const s of sides) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(s.len, WALL_HEIGHT), wallMat);
      wall.position.copy(V3(s.x, s.y, WALL_HEIGHT / 2));
      wall.rotation.y = s.ry;
      g.add(wall);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(s.len, 0.018, 0.045), railMat);
      rail.position.copy(V3(s.x, s.y, WALL_HEIGHT));
      rail.rotation.y = s.ry;
      g.add(rail);
      // bottom rail
      const railB = new THREE.Mesh(new THREE.BoxGeometry(s.len, 0.05, 0.03), railMat);
      railB.position.copy(V3(s.x, s.y, 0.025));
      railB.rotation.y = s.ry;
      g.add(railB);
    }
    // corner posts + intermediate wall posts
    const postMat = new THREE.MeshStandardMaterial({ color: 0x202630, metalness: 0.6, roughness: 0.45 });
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, WALL_HEIGHT + 0.02, 0.05), postMat);
        post.position.copy(V3(sx * H, sy * H, WALL_HEIGHT / 2));
        g.add(post);
      }
    }
    for (const side of [-1, 1]) {
      for (let k = -2; k <= 2; k++) {
        const x = (k * H) / 3;
        const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, WALL_HEIGHT, 0.03), postMat);
        p1.position.copy(V3(x, side * H, WALL_HEIGHT / 2));
        g.add(p1);
        const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, WALL_HEIGHT, 0.03), postMat);
        p2.position.copy(V3(side * H, x, WALL_HEIGHT / 2));
        g.add(p2);
      }
    }
    // alliance colored banners along outside of left / right walls
    for (const side of [-1, 1]) {
      const col = side < 0 ? 0xd8454d : 0x3e78e0;
      const banner = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.09, 1.6),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, emissive: col, emissiveIntensity: 0.12 })
      );
      banner.position.copy(V3(side * (H + 0.004), 0, 0.12));
      g.add(banner);
    }
    // audience barrier / scorer's table suggestion (kept low so the broadcast camera stays clear)
    const table = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.34, 0.32),
      new THREE.MeshStandardMaterial({ color: 0x10161f, roughness: 0.7, metalness: 0.2 })
    );
    table.position.copy(V3(0, -H - 0.62, 0.17));
    table.receiveShadow = true;
    g.add(table);
    const tableTop = new THREE.Mesh(
      new THREE.BoxGeometry(2.46, 0.03, 0.36),
      new THREE.MeshStandardMaterial({ color: 0x1b2634, roughness: 0.45, metalness: 0.3 })
    );
    tableTop.position.copy(V3(0, -H - 0.62, 0.355));
    g.add(tableTop);

    return g;
  }

  private setupRobot() {
    this.robotRoot.add(this.cadStatic);
    this.cadTurretPivot.position.set(this.tunables.turret.axisFwdM, this.tunables.turret.axisHeightM, -this.tunables.turret.axisLeftM);
    this.cadTurretHolder.position.set(0, 0, 0);
    this.cadTurretPivot.add(this.cadTurretHolder);
    this.robotRoot.add(this.cadTurretPivot);
    this.robotRoot.add(this.boxRoot);
    this.boxRoot.visible = false;

    // CAD accents: intake roller (front), hood flap, gate flap, flower arm scoop, fault beacon
    const yellow = new THREE.MeshStandardMaterial({ color: 0xf2b616, metalness: 0.45, roughness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1e25, metalness: 0.45, roughness: 0.55 });
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.19, 12), yellow);
    roller.rotation.x = Math.PI / 2;
    roller.position.set(this.tunables.robot.bodyFrontM - 0.02, 0.085, 0);
    this.cadStatic.add(roller);
    this.cadIntakeRoller = roller;

    // hood pivot in turret local coordinates (sim local turret frame: +X forward, +Y up, +Z right)
    const hoodPivot = new THREE.Group();
    hoodPivot.position.set(0.105, 0.03, 0);
    this.cadTurretHolder.add(hoodPivot);
    const hoodPlate = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.012, 0.15), dark);
    hoodPlate.position.set(0.04, 0, 0);
    hoodPivot.add(hoodPlate);
    const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.014, 0.152), yellow);
    hoodStripe.position.set(0.075, 0, 0);
    hoodPivot.add(hoodStripe);
    this.cadHoodPivot = hoodPivot;

    const gatePivot = new THREE.Group();
    gatePivot.position.set(0.03, -0.01, 0);
    this.cadTurretHolder.add(gatePivot);
    const gatePlate = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.06, 0.1), yellow);
    gatePlate.position.set(0, 0.015, 0);
    gatePivot.add(gatePlate);
    this.cadGatePivot = gatePivot;

    // flower arm scoop (robot local)
    const armPivot = new THREE.Group();
    armPivot.position.set(0.175, 0.20, 0);
    this.robotRoot.add(armPivot);
    const armBar = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.018, 0.02), yellow);
    armBar.position.set(0.085, 0, 0);
    armPivot.add(armBar);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.012, 0.24), dark);
    blade.position.set(0.18, 0, 0);
    armPivot.add(blade);
    this.cadArmPivot = armPivot;

    // pivots for the full-CAD hood (turret-local) and flower arm (robot-local)
    // hinge/axis positions measured from the ByteKnights V4 CAD assembly
    const hoodFull = new THREE.Group();
    hoodFull.position.set(0.0155, 0.0945, 0); // (-0.0405, 0.3495) robot-local minus turret axis (-0.056, 0.255)
    this.cadTurretHolder.add(hoodFull);
    this.cadHoodFull = hoodFull;
    const armFull = new THREE.Group();
    armFull.position.set(0.081, 0.125, 0);
    this.cadStatic.add(armFull);
    this.cadArmFull = armFull;

    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2a2a })
    );
    beacon.position.set(-0.05, 0.37, 0);
    beacon.visible = false;
    this.robotRoot.add(beacon);
    this.cadFaultLight = beacon;
  }

  setCadAssets(assets: CadAssets) {
    const prepare = (obj: THREE.Object3D | null, parent: THREE.Object3D, filter?: (o: THREE.Object3D) => boolean) => {
      if (!obj) return;
      // detach from previous parent first
      if (obj.parent) obj.parent.remove(obj);
      const clone = obj;
      clone.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          m.castShadow = true;
          m.receiveShadow = true;
          m.frustumCulled = true;
          const mat = m.material;
          if (mat && !Array.isArray(mat)) {
            const sm = mat as THREE.MeshStandardMaterial;
            if ('envMapIntensity' in sm) sm.envMapIntensity = 0.75;
            if ('metalness' in sm && sm.metalness > 0.85) sm.metalness = 0.8;
          }
        }
      });
      if (filter) {
        const toRemove: THREE.Object3D[] = [];
        clone.traverse((o) => {
          if (filter(o)) toRemove.push(o);
        });
        for (const o of toRemove) o.parent?.remove(o);
      }
      parent.add(clone);
    };
    // clear existing CAD
    for (const g of [this.cadStatic, this.cadTurretHolder]) {
      // remove previous loads only, keep custom accents (they are re-attached below)
    }
    prepare(assets.staticScene, this.cadStatic);
    prepare(assets.wheelsScene, this.cadStatic);
    prepare(assets.turretScene, this.cadTurretHolder, (o) => o.name.startsWith('funnel_ring'));
    prepare(assets.hoodScene ?? null, this.cadHoodFull ?? this.cadTurretHolder);
    prepare(assets.armScene ?? null, this.cadArmFull ?? this.cadStatic);
    this.fullCad = !!assets.full;
    if (assets.full) {
      // the full CAD robot already contains the roller, hood, gate and flower arm
      if (this.cadIntakeRoller) this.cadIntakeRoller.visible = false;
      if (this.cadHoodPivot) this.cadHoodPivot.visible = false;
      if (this.cadGatePivot) this.cadGatePivot.visible = false;
      if (this.cadArmPivot) this.cadArmPivot.visible = false;
    } else {
      // ensure custom accents sit in front of CAD
      for (const acc of [this.cadIntakeRoller]) {
        if (acc) this.cadStatic.add(acc);
      }
    }
  }

  /** Replace the procedural field / flowers / hives with the official field CAD meshes. */
  setFieldCadAssets(assets: CadFieldAssets) {
    if (this.fieldCad) return;
    const any = assets.core || assets.hives.red || assets.hives.blue || assets.flower;
    if (!any) return;
    this.fieldCad = true;
    if (this.fieldProc) this.fieldProc.visible = false;

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xc4dcff,
      transparent: true,
      opacity: 0.07,
      roughness: 0.22,
      metalness: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      envMapIntensity: 0.25,
    });
    const IDENTITY = new THREE.Matrix4();

    // Flatten a loaded GLB scene into meshes with geometry baked in the GLB root frame
    // (the field GLBs are authored in field/three.js world coordinates).
    const takeMeshes = (root: THREE.Object3D): THREE.Mesh[] => {
      root.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
      });
      for (const mesh of meshes) {
        // GLTFLoader keeps the node name on the wrapper group; lift it onto the mesh
        let nm = mesh.name;
        let cur: THREE.Object3D | null = mesh;
        while (!nm && cur && cur !== root) {
          nm = cur.name;
          cur = cur.parent;
        }
        mesh.name = nm;
        const wm = mesh.matrixWorld;
        if (!wm.equals(IDENTITY)) {
          mesh.geometry = mesh.geometry.clone();
          mesh.geometry.applyMatrix4(wm);
        }
        mesh.position.set(0, 0, 0);
        mesh.quaternion.identity();
        mesh.scale.set(1, 1, 1);
        mesh.updateMatrix();
      }
      return meshes;
    };

    const prepMesh = (mesh: THREE.Mesh) => {
      if (mesh.name.toLowerCase().includes('glass')) {
        mesh.material = glassMat;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        mesh.renderOrder = 2;
        return;
      }
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mat = mesh.material;
      if (mat && !Array.isArray(mat)) {
        const sm = mat as THREE.MeshStandardMaterial;
        if ('envMapIntensity' in sm) sm.envMapIntensity = 0.6;
        // light-gray CAD parts are painted / anodized panels, not chrome
        if (mesh.name.startsWith('metal_') && 'metalness' in sm) {
          sm.metalness = Math.min(sm.metalness ?? 0.5, 0.3);
          sm.roughness = Math.max(sm.roughness ?? 0.5, 0.55);
        }
        // soft foam tiles: matte rubber, not glossy
        if (mesh.name.startsWith('dark_') && 'metalness' in sm) {
          sm.metalness = 0;
          sm.roughness = 0.93;
        }
      }
    };

    // ---- static field (tiles, perimeter, A-frame, trays, tape) ----
    if (assets.core) {
      for (const mesh of takeMeshes(assets.core)) {
        // the CAD soft-tile slab ("dark_0.22", sanitised to "dark_022" by GLTFLoader) is
        // replaced by a clean procedural tile mat
        if (mesh.name.startsWith('dark_0')) continue;
        prepMesh(mesh);
        // CAD gaffer tape is only 0.25 mm thick in the STEP export; lift it slightly so it
        // reads clearly above the procedural foam mat without z-fighting.
        if (mesh.name.startsWith('tape_')) {
          mesh.position.y += 0.0012;
          if (mesh.material && !Array.isArray(mesh.material)) {
            const tm = mesh.material as THREE.MeshStandardMaterial;
            tm.roughness = Math.min(0.85, Math.max(0.55, tm.roughness ?? 0.65));
            tm.metalness = 0;
            tm.side = THREE.DoubleSide;
          }
        }
        this.fieldGroup.add(mesh);
      }
      if (!this.cadTileFloor) {
        const H = FIELD_WALL_HALF;
        const mat = new THREE.MeshStandardMaterial({
          map: makeCadTileTexture(),
          roughness: 0.84,
          metalness: 0.0,
        });
        mat.envMapIntensity = 0.2;
        const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * H, 2 * H), mat);
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = 0.00015;
        floor.receiveShadow = true;
        floor.name = 'cad_tile_floor';
        this.cadTileFloor = floor;
        this.fieldGroup.add(floor);
      }
      // BIOBUZZ stickers on the two sloped white A-frame panels (CAD am-5883 Panel Sticker).
      if (!this.fieldGroup.getObjectByName('biobuzz_panel_sticker')) {
        const tex = makePanelStickerTexture();
        const stickerMat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.55,
          metalness: 0,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
        const addSticker = (
          centre: [number, number, number],
          n: [number, number, number],
          axisX: [number, number, number],
          axisY: [number, number, number],
        ) => {
          const quad = new THREE.Mesh(new THREE.PlaneGeometry(0.765, 0.164), stickerMat);
          const q = new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(new THREE.Vector3(...axisX), new THREE.Vector3(...axisY), new THREE.Vector3(...n))
          );
          quad.position.set(...centre).addScaledVector(new THREE.Vector3(...n), 0.0012);
          quad.quaternion.copy(q);
          quad.name = 'biobuzz_panel_sticker';
          this.fieldGroup.add(quad);
        };
        // front (audience-side) panel: centre (0.0154, 0.9576, 0.0683), outward normal (0, 0.406, 0.914)
        addSticker([0.0154, 0.9576, 0.0683], [0, 0.406, 0.914], [1, 0, 0], [0, 0.913, -0.407]);
        // back panel: centre (-0.0154, 0.9576, -0.0683), outward normal (0, 0.406, -0.914)
        addSticker([-0.0154, 0.9576, -0.0683], [0, 0.406, -0.914], [-1, 0, 0], [0, 0.913, 0.407]);
      }
    }

    // ---- flowers ----
    if (assets.flower) {
      const protoMeshes = takeMeshes(assets.flower);
      for (const f of field.flowers) {
        const fv = this.flowerViews[f.id];
        for (const c of [...fv.group.children]) if (c !== fv.ballGroup) c.visible = false;
        // Flower Assembly <1> has its mounting wall on three.js -Z; rotate +Y to face this wall
        fv.group.rotation.y = Math.atan2(f.nx, -f.ny);
        for (const pm of protoMeshes) {
          const mesh = pm.clone();
          prepMesh(mesh);
          fv.group.add(mesh);
        }
      }
    }

    // ---- hives ----
    for (const color of ['red', 'blue'] as Alliance[]) {
      const src = assets.hives[color];
      const hv = this.hiveViews[color];
      if (!src) continue;
      // hide procedural hive visuals (pivot + runtime ball group stay active)
      for (const c of [...hv.group.children]) {
        if (c !== hv.pivot && c !== hv.ballGroup) c.visible = false;
      }
      for (const cell of [hv.cellNear, hv.cellFar]) {
        for (const c of [...cell.children]) c.visible = false;
      }
      // static goal-pivot hardware sits on the A-frame, not on the swinging pivot
      const staticHolder = new THREE.Group();
      staticHolder.position.set(0, field.hive.pivotHeightM, 0);
      hv.group.add(staticHolder);
      for (const mesh of takeMeshes(src)) {
        prepMesh(mesh);
        if (mesh.name.startsWith('rot_metal')) {
          // the cell walls / skins become clear tinted polycarbonate so the pollen inside is visible
          const base = mesh.material as THREE.MeshStandardMaterial;
          const glass = base.clone() as THREE.MeshPhysicalMaterial;
          glass.transparent = true;
          glass.opacity = 0.24;
          glass.depthWrite = false;
          glass.side = THREE.DoubleSide;
          glass.roughness = 0.12;
          glass.metalness = 0.0;
          glass.envMapIntensity = 1.0;
          const tint = color === 'red' ? new THREE.Color(1.0, 0.72, 0.72) : new THREE.Color(0.72, 0.84, 1.0);
          glass.color.lerp(tint, 0.35);
          mesh.material = glass;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.renderOrder = 3;
        }
        if (mesh.name.startsWith('sta_')) staticHolder.add(mesh);
        else hv.pivot.add(mesh);
      }
      // AprilTag Cluster stickers (4 tags in a row) on the white cell tag boards.
      // Board centres / outward normals / in-plane axes measured from the CAD
      // (Goal April Tag parts, pivot-local metres, boards tilted 30 deg from horizontal).
      // The physical stickers on the far/near cells are rotated 180 degrees in their planes
      // per the manual (bottom edge toward field center), so ID order stays in production
      // order and the quad basis (tag right, tag up, outward normal) applies the rotation.
      const clusters: Array<{
        boardCenter: [number, number, number];
        n: [number, number, number];
        u: [number, number, number];
        sign: number;
        ids: number[];
      }> =
        color === 'blue'
          ? [
              { boardCenter: [0.000212, -0.210975, 0.289351], n: [0, -0.8660254, -0.5], u: [0, 0.5, -0.8660254], sign: -1, ids: [38, 39, 40, 41] },
              { boardCenter: [0.000212, 0.145109, -0.327404], n: [0, -0.8660254, -0.5], u: [0, 0.5, -0.8660254], sign: 1, ids: [42, 43, 44, 45] },
            ]
          : [
              { boardCenter: [0.000212, 0.145109, 0.327404], n: [0, -0.8660254, 0.5], u: [0, 0.5, 0.8660254], sign: 1, ids: [34, 35, 36, 37] },
              { boardCenter: [0.000212, -0.210975, -0.289351], n: [0, -0.8660254, 0.5], u: [0, 0.5, 0.8660254], sign: -1, ids: [30, 31, 32, 33] },
            ];
      for (const cl of clusters) {
        const n = new THREE.Vector3(...cl.n).normalize();
        const u = new THREE.Vector3(...cl.u).normalize();
        const t = new THREE.Vector3().crossVectors(u, n).normalize();
        const tagRight = t.clone().multiplyScalar(cl.sign);
        const tagUp = u.clone().multiplyScalar(cl.sign);
        const mat = new THREE.MeshStandardMaterial({
          map: apriltagClusterTexture(cl.ids),
          roughness: 0.6,
          metalness: 0,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(0.4318, 0.127), mat);
        quad.matrix.makeBasis(tagRight, tagUp, n);
        quad.matrix.setPosition(new THREE.Vector3(...cl.boardCenter).addScaledVector(n, 0.0025));
        quad.matrixAutoUpdate = false;
        quad.name = 'apriltag_cluster_' + cl.ids[0];
        hv.pivot.add(quad);
      }
    }
  }

  /** Install the ball CAD meshes (from the am-5851/am-5852 STEP files). */
  setBallAssets(assets: CadBallAssets): void {
    for (const kind of ['pollen', 'nectarRed', 'nectarBlue'] as Ball['kind'][]) {
      const root = assets[kind];
      if (!root) continue;
      root.updateMatrixWorld(true);
      let geom: THREE.BufferGeometry | null = null;
      root.traverse((o) => {
        if (geom) return;
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const g = m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        g.computeVertexNormals();
        geom = g;
      });
      const g2 = geom as THREE.BufferGeometry | null;
      if (g2) {
        // The GLBs are exported in metres at true radius; every ball mesh is drawn with
        // mesh.scale = b.r (the generic fallback sphere has unit radius), so normalize the
        // CAD geometry to unit radius here or the balls render at ~2 mm.
        g2.computeBoundingBox();
        const bb = g2.boundingBox!;
        const cx = (bb.min.x + bb.max.x) / 2;
        const cy = (bb.min.y + bb.max.y) / 2;
        const cz = (bb.min.z + bb.max.z) / 2;
        g2.translate(-cx, -cy, -cz);
        let rad = 0;
        const pos = g2.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);
          const z = pos.getZ(i);
          const d = Math.hypot(x, y, z);
          if (d > rad) rad = d;
        }
        if (rad > 1e-6) g2.scale(1 / rad, 1 / rad, 1 / rad);
        g2.computeBoundingBox();
        g2.computeBoundingSphere();
        this.cadBallGeos[kind] = g2;
      }
    }
  }

  private getBallGeo(kind: Ball['kind']): THREE.BufferGeometry {
    return this.cadBallGeos[kind] ?? this.ballGeo;
  }

  private orientBallMesh(mesh: THREE.Mesh, id: number): void {
    // deterministic varied orientation so dimples / finger holes do not line up across balls
    const a = (id * 2.399963) % (Math.PI * 2);
    const b = (id * 1.618034) % Math.PI;
    mesh.rotation.set(b, a, (id * 0.777) % (Math.PI * 2));
  }

  resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  };

  private buildFrustum(): THREE.LineSegments {
    const s = this.tunables.sensors;
    const hFov = (s.llFovHdeg * DEG) / 2;
    const vFov = (s.llFovVdeg * DEG) / 2;
    const len = 1.4 * Math.min(1, s.llMaxRangeM);
    const pts: THREE.Vector3[] = [];
    const corners = [
      new THREE.Vector3(len, Math.tan(vFov) * len, Math.tan(hFov) * len),
      new THREE.Vector3(len, Math.tan(vFov) * len, -Math.tan(hFov) * len),
      new THREE.Vector3(len, -Math.tan(vFov) * len, Math.tan(hFov) * len),
      new THREE.Vector3(len, -Math.tan(vFov) * len, -Math.tan(hFov) * len),
    ];
    // remember: local group axes x=fwd, y=up, z=-left (here +z = right)
    for (const c of corners) {
      pts.push(new THREE.Vector3(0, 0, 0), c.clone());
    }
    pts.push(corners[0], corners[1], corners[1], corners[3], corners[3], corners[2], corners[2], corners[0]);
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const seg = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x50e3ff, transparent: true, opacity: 0.5 }));
    seg.frustumCulled = false;
    return seg;
  }

  private buildTagMarkers(): void {
    // One marker group per HIVE CELL cluster, parented to the HIVE pivot so the markers
    // follow the rendered CELL through tip rotation, height adjustment and settle wobble.
    const mat = new THREE.MeshBasicMaterial({ color: 0xffe14d, wireframe: true });
    const tagSpacingM = 0.09525; // 3.75 in between tag centres (manual Figure 9-15)
    const tagSizeM = 0.08255; // 3.25 in AprilTag
    for (const color of ['red', 'blue'] as Alliance[]) {
      for (const side of ['near', 'far'] as const) {
        const ids = color === 'red'
          ? side === 'near' ? [34, 35, 36, 37] : [30, 31, 32, 33]
          : side === 'near' ? [38, 39, 40, 41] : [42, 43, 44, 45];
        const cluster = TAG_CLUSTER_THREE[color][side];
        const grp = new THREE.Group();
        ids.forEach((id, i) => {
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(tagSizeM, 0.006, tagSizeM), mat);
          mesh.position.set(cluster[0] + (i - 1.5) * tagSpacingM, cluster[1], cluster[2]);
          mesh.userData.tagId = id;
          grp.add(mesh);
        });
        grp.visible = false;
        this.hiveViews[color].pivot.add(grp);
        this.debugTagGroups.push(grp);
      }
    }
  }

  private getBallMaterial(kind: Ball['kind']): THREE.Material {
    const key = 'ball-' + kind;
    let m = this.materials.get(key);
    if (!m) {
      const color = THREE_COLORS[kind];
      m = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.5,
        metalness: 0.03,
        emissive: color,
        emissiveIntensity: 0.08,
        side: THREE.DoubleSide, // hollow CAD shells with finger holes
      });
      this.materials.set(key, m);
    }
    return m as THREE.Material;
  }

  private syncBallMesh(pool: Map<number, THREE.Mesh>, parent: THREE.Object3D, id: number, kind: Ball['kind'], r: number): THREE.Mesh {
    let mesh = pool.get(id);
    if (!mesh) {
      mesh = new THREE.Mesh(this.getBallGeo(kind), this.getBallMaterial(kind));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.orientBallMesh(mesh, id);
      pool.set(id, mesh);
      parent.add(mesh);
    } else {
      mesh.geometry = this.getBallGeo(kind);
      if (mesh.material !== this.getBallMaterial(kind)) mesh.material = this.getBallMaterial(kind);
    }
    mesh.scale.setScalar(r);
    mesh.visible = true;
    return mesh;
  }

  private updateBalls(dt: number, world: World) {
    const aliveFree = new Set<number>();
    const aliveFlower: Record<string, Set<number>> = {};
    for (const id of Object.keys(this.flowerBalls)) aliveFlower[id] = new Set();

    for (const b of world.balls) {
      if (b.state === 'cell') {
        // CELL balls keep world sim coordinates (including their live bounce inside the CELL),
        // so render them from the generic world pool; the CELL group itself still carries the
        // HIVE tilt/rotation visuals.
        aliveFree.add(b.id);
        const mesh = this.syncBallMesh(this.ballMeshes, this.ballGroup, b.id, b.kind, b.r);
        mesh.position.set(b.x, Math.max(b.z, b.r * 0.5), -b.y);
        if (dt > 0) {
          const w2 = b.wx * b.wx + b.wy * b.wy + b.wz * b.wz;
          if (w2 > 1e-5) {
            const w = Math.sqrt(w2);
            this.spinAxis.set(b.wx / w, b.wz / w, -b.wy / w);
            mesh.rotateOnWorldAxis(this.spinAxis, w * dt);
          }
        }
      } else if (b.state === 'flower') {
        const fid = b.flowerId || 'top';
        const fv = this.flowerViews[fid];
        if (!fv) continue;
        aliveFlower[fid].add(b.id);
        const mesh = this.syncBallMesh(fv.balls, fv.ballGroup, b.id, b.kind, b.r);
        const list = world.flowers[fid] ?? [];
        const idx = list.indexOf(b.id);
        const order = Math.max(0, idx);
        // Bottom-to-top stack using real POLLEN/NECTAR radii (first ball rests on the
        // tile/lower ring; each next ball sits on the one below it).
        const heights = flowerStackHeights(list.map((id) => world.ballById.get(id)?.r ?? b.r));
        const y = heights[order] ?? b.r;
        const angle = order * 2.3 + b.id;
        mesh.position.set(Math.cos(angle) * 0.015, y, Math.sin(angle) * 0.015);
      } else if (b.state === 'tray') {
        // staged NECTAR in the ALLIANCE AREA artifact trays (CAD positions)
        aliveFree.add(b.id);
        const mesh = this.syncBallMesh(this.ballMeshes, this.ballGroup, b.id, b.kind, b.r);
        mesh.position.set(b.x, b.z, -b.y);
      } else {
        // free / robot
        aliveFree.add(b.id);
        const mesh = this.syncBallMesh(this.ballMeshes, this.ballGroup, b.id, b.kind, b.r);
        if (b.state === 'robot' && b.slot === 'magazine') {
          mesh.position.set(b.x, b.z, -b.y);
        } else {
          mesh.position.set(b.x, Math.max(b.z, b.r * 0.5), -b.y);
          // spin the hollow ball visually (sim spin vector wx,wy,wz -> three x, z, -y)
          if (b.state === 'free' && dt > 0) {
            const w2 = b.wx * b.wx + b.wy * b.wy + b.wz * b.wz;
            if (w2 > 1e-5) {
              const w = Math.sqrt(w2);
              this.spinAxis.set(b.wx / w, b.wz / w, -b.wy / w);
              mesh.rotateOnWorldAxis(this.spinAxis, w * dt);
            }
          }
        }
      }
    }

    // cleanup generic pool
    for (const [id, mesh] of this.ballMeshes) {
      if (!aliveFree.has(id)) {
        const stillExists = world.balls.some(
          (b) => b.id === id && (b.state === 'free' || b.state === 'robot' || b.state === 'cell' || b.state === 'tray')
        );
        if (!stillExists) {
          this.ballGroup.remove(mesh);
          this.ballMeshes.delete(id);
        }
      }
    }
    // cell ball pools are retired (cell balls now render in the generic world pool)
    for (const hv of [this.hiveViews.red, this.hiveViews.blue]) {
      for (const pool of [hv.cellBallsNear, hv.cellBallsFar]) {
        for (const [, mesh] of pool) mesh.parent?.remove(mesh);
        pool.clear();
      }
    }
    // cleanup flower pools
    for (const fid of Object.keys(this.flowerViews)) {
      const fv = this.flowerViews[fid];
      aliveFlower[fid] = aliveFlower[fid] ?? new Set();
      for (const [id, mesh] of fv.balls) {
        if (!aliveFlower[fid].has(id)) {
          fv.ballGroup.remove(mesh);
          fv.balls.delete(id);
        }
      }
    }

    // trails
    if (this.flags.showTrails) {
      const activeTrails = new Set<number>();
      for (const b of world.balls) {
        if ((b.state !== 'free' && b.state !== 'cell') || !b.trail || b.trail.length < 6) continue;
        activeTrails.add(b.id);
        let entry = this.trailLines.get(b.id);
        const n = b.trail.length / 3;
        if (!entry) {
          const geom = new THREE.BufferGeometry();
          const pos = new Float32Array(60 * 3);
          geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          const mat = new THREE.LineBasicMaterial({
            color: THREE_COLORS[b.kind],
            transparent: true,
            opacity: 0.55,
          });
          const line = new THREE.Line(geom, mat);
          line.frustumCulled = false;
          this.trailGroup.add(line);
          entry = { line, geom };
          this.trailLines.set(b.id, entry);
        }
        const attr = entry.geom.getAttribute('position') as THREE.BufferAttribute;
        const count = Math.min(n, 20);
        for (let i = 0; i < count; i++) {
          const src = b.trail.length - count * 3 + i * 3;
          attr.setXYZ(i, b.trail[src], Math.max(b.trail[src + 2], 0.01), -b.trail[src + 1]);
        }
        attr.needsUpdate = true;
        entry.geom.setDrawRange(0, count);
        (entry.line.material as THREE.LineBasicMaterial).opacity = 0.55;
      }
      for (const [id, entry] of this.trailLines) {
        if (!activeTrails.has(id)) {
          this.trailGroup.remove(entry.line);
          entry.geom.dispose();
          (entry.line.material as THREE.Material).dispose();
          this.trailLines.delete(id);
        }
      }
    } else if (this.trailLines.size > 0) {
      for (const [id, entry] of this.trailLines) {
        this.trailGroup.remove(entry.line);
        entry.geom.dispose();
        (entry.line.material as THREE.Material).dispose();
        this.trailLines.delete(id);
      }
      this.trailLines.clear();
    }
  }

  /**
   * Settle the balls of one CELL into a physically plausible pile inside the CELL-local
   * frame (+x width, +y along the upward-tilted CELL height axis, +z out of the opening).
   * Gravity in the CELL frame pushes diagonally into the bottom/back-wall corner
   * (g = -0.866 y - 0.5 z), so every ball ends up tangent to the back wall (z = -HZ + r)
   * and packs in the x-y plane like disks with projected contact distance 2*sqrt(r_i*r_j).
   */
  private computeCellLayout(balls: Ball[], side: 'near' | 'far', color: Alliance): Map<number, { x: number; y: number; z: number }> {
    const out = new Map<number, { x: number; y: number; z: number }>();
    if (balls.length === 0) return out;
    const HX = field.hive.cellBoxHalfX;
    const HY = field.hive.cellBoxHalfY;
    const HZ = field.hive.cellBoxHalfZ;
    const floor = -HY;
    const shoulder = -HY + 7.61 * IN; // manual: CELL straight walls 7.61 in above the floor
    const peak = HY;
    const roofY = (x: number) => {
      const ax = Math.min(Math.abs(x), HX);
      return shoulder + (1 - ax / HX) * (peak - shoulder);
    };
    // The CELL-local +x maps to field +x for the red near CELL and the blue near CELL, and
    // to field -x for the red far CELL and the blue far CELL (xAxis = w x n flips with the
    // cell's n), so the side closest to the matching ALLIANCE AREA (left wall for red, right
    // wall for blue) is local -x for red near / blue far and local +x for red far / blue near.
    const sideSign = (side === 'near' ? -1 : 1) * (color === 'red' ? 1 : -1);
    const items = balls.map((b) => ({ id: b.id, r: b.r, x: 0, y: 0, staged: !!b.staged }));
    // Manual 10.3.1 staging: the 3 staged NECTAR sit in a line against the own-alliance side
    // wall, contacting the back wall; they are laid out first and the rest of the pile packs
    // in around them.
    const staged = items.filter((p) => p.staged).sort((a, b) => a.id - b.id);
    const loose = items.filter((p) => !p.staged);
    // larger elements settle first / lower, then by id so layout is deterministic
    const order = [...loose].sort((a, b) => b.r - a.r || a.id - b.id);
    // Pack rows touching along x, wrapping to a new layer when full, anchored against the
    // own-alliance side wall (staged NECTAR first on the bottom layer).
    const rows: typeof items[] = [];
    let row: typeof items = [...staged];
    let cursor = staged.reduce((a, p) => a + 2 * p.r, 0);
    for (const it of order) {
      if (row.length > 0 && cursor + 2 * it.r > 2 * HX + 1e-6) {
        rows.push(row);
        row = [];
        cursor = 0;
      }
      row.push(it);
      cursor += 2 * it.r;
    }
    if (row.length) rows.push(row);
    let yBase = floor;
    rows.forEach((rw, ri) => {
      const maxR = rw.reduce((a, p) => Math.max(a, p.r), 0);
      let cursorIn = ri % 2 === 1 ? maxR * 0.85 : 0; // stagger alternate layers for close packing
      for (const p of rw) {
        p.x = sideSign * (HX - cursorIn - p.r);
        cursorIn += 2 * p.r;
        p.y = yBase + p.r;
      }
      yBase += 2 * maxR;
    });
    const clampWalls = (p: { r: number; x: number; y: number }) => {
      const maxX = HX - p.r;
      if (p.x < -maxX) p.x = -maxX;
      if (p.x > maxX) p.x = maxX;
      const minY = floor + p.r;
      if (p.y < minY) p.y = minY;
      const maxY = roofY(p.x) - p.r;
      if (p.y > maxY) p.y = maxY;
    };
    const GRAV = 0.0025;
    for (let it = 0; it < 300; it++) {
      const g = it < 265 ? GRAV : 0;
      for (const p of items) {
        p.y -= g;
        clampWalls(p);
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < items.length; i++) {
          for (let j = i + 1; j < items.length; j++) {
            const a = items[i];
            const b = items[j];
            const minD = 2 * Math.sqrt(a.r * b.r) * 1.004;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let d = Math.hypot(dx, dy);
            if (d < minD) {
              if (d < 1e-6) {
                dx = (j - i) * 0.01;
                dy = 0.02;
                d = Math.hypot(dx, dy);
              }
              const push = (minD - d) * 0.5;
              dx /= d;
              dy /= d;
              a.x -= dx * push;
              a.y -= dy * push;
              b.x += dx * push;
              b.y += dy * push;
            }
          }
        }
        for (const p of items) clampWalls(p);
      }
    }
    for (const p of items) out.set(p.id, { x: p.x, y: p.y, z: -HZ + p.r });
    return out;
  }

  private updateHives(dt: number, world: World) {
    for (const color of ['red', 'blue'] as Alliance[]) {
      const hv = this.hiveViews[color];
      const hive: HiveState = world.hives[color];
      // Stable pose angle: 0 = CAD rest pose (red near CELL up / blue far CELL up);
      // the other stable pose is the whole rigid HIVE rotated +-60 deg about the x pivot.
      const targetAngle = (side: 'near' | 'far') => (side === hv.restUpSide ? 0 : hv.flipAngle);
      let angle: number;
      if (hive.tipping) {
        const frac = clamp(hive.tipT / 0.45, 0, 1);
        const smooth = frac * frac * (3 - 2 * frac);
        const from = targetAngle(hive.upSide);
        const to = targetAngle(hive.upSide === 'near' ? 'far' : 'near');
        angle = from + (to - from) * smooth;
      } else {
        angle = targetAngle(hive.upSide);
      }
      // springy settle wobble after a tip
      if (hive.tipCount !== hv.lastTipCount) {
        hv.lastTipCount = hive.tipCount;
        hv.wobbleT = 0.0;
      }
      hv.lastTipAngle = angle;
      // planner "HIVE sits higher by": shift the whole rendered HIVE group vertically (three.js +y)
      const lift = color === 'red' ? world.t.game.redHiveLiftM || 0 : world.t.game.blueHiveLiftM || 0;
      hv.group.position.y = lift;
      hv.pivot.rotation.x = angle;
      // subtle wobble when settling (damped)
      hv.wobbleT += dt;
      const settle = Math.exp(-hv.wobbleT * 4) * Math.sin(hv.wobbleT * 26) * 0.018;
      hv.pivot.rotation.x = angle + (hive.tipping ? 0 : settle);

      // Which cell is currently up (world side)
      const upNear = hive.upSide === 'near';
      const ensureUp = (isUp: boolean, rim: THREE.Mesh) => {
        // world upSide flips at end of tip; rim visibility tracks it (CAD cells have their own panels)
        rim.visible = isUp && !hive.tipping && !this.fieldCad;
      };
      ensureUp(upNear, hv.rimNear);
      ensureUp(!upNear, hv.rimFar);

      // CELL balls are rendered with their physically simulated world positions in
      // updateBalls(); no scripted packed layout is computed here anymore.
    }
  }

  private updateRobot(dt: number, world: World) {
    const r = world.robot;
    const t = this.tunables;
    this.robotRoot.position.set(r.x, 0, -r.y);
    this.robotRoot.rotation.y = r.heading;
    this.cadTurretPivot.rotation.y = r.turretAngleRad;

    // model toggle
    const showCad = this.flags.modelMode === 'cad';
    this.cadStatic.visible = showCad;
    this.cadTurretPivot.visible = showCad;
    const showAccents = showCad && !this.fullCad;
    this.cadIntakeRoller!.visible = showAccents;
    if (this.cadHoodPivot) this.cadHoodPivot.visible = showAccents;
    if (this.cadGatePivot) this.cadGatePivot.visible = showAccents;
    if (this.cadArmPivot) this.cadArmPivot.visible = showAccents;
    this.boxRoot.visible = !showCad;

    // front intake roller R1 spin (intake motor; transfer R4/R5 is a separate motor)
    const intakeSpin = r.motors.intakeL.speed;
    if (this.cadIntakeRoller) this.cadIntakeRoller.rotation.z += (intakeSpin * dt) / 60 * Math.PI * 2;
    const boxRoller = this.boxRoot.getObjectByName('boxRoller') as THREE.Mesh | undefined;
    if (boxRoller) boxRoller.rotation.z += (intakeSpin * dt) / 60 * Math.PI * 2 * 0.2;

    // hood / gate / flower arm
    const hoodPos = r.servos.hood.pos;
    const hoodAngle = hoodPosToAngle(hoodPos, t);
    // CAD hood is drawn at its lowest pose (~60 deg); usable range is 62..83 deg.
    const hoodTilt = -((hoodAngle - 60) * DEG);
    if (this.cadHoodPivot) this.cadHoodPivot.rotation.z = hoodTilt;
    if (this.cadHoodFull) this.cadHoodFull.rotation.z = hoodTilt;
    // Gate is a flat plate: 0 deg closed -> 40 deg open (never past 40 in normal use).
    const gateDeg = gatePosToDeg(r.servos.gate.pos, t);
    const gateRad = gateDeg * DEG;
    if (this.cadGatePivot) this.cadGatePivot.rotation.y = -gateRad;
    const flowerPos = r.servos.flower.pos;
    const fa = t.flowerArm;
    const faFrac = clamp((flowerPos - fa.stowedPos) / Math.max(1e-4, fa.scoopPos - fa.stowedPos), 0, 1);
    const flowerDeg = lerp(fa.upAngleDeg, fa.downAngleDeg, faFrac);
    const armDelta = (fa.upAngleDeg - flowerDeg) * DEG;
    const armAngle = 1.05 - armDelta;
    if (this.cadArmPivot) this.cadArmPivot.rotation.z = armAngle;
    if (this.cadArmFull) this.cadArmFull.rotation.z = -armDelta; // CAD rest pose = stowed (up 80 deg)

    // box model moving parts
    const boxHood = this.boxRoot.getObjectByName('boxHoodPivot') as THREE.Group | undefined;
    if (boxHood) boxHood.rotation.z = hoodTilt;
    const boxGate = this.boxRoot.getObjectByName('boxGatePivot') as THREE.Group | undefined;
    if (boxGate) boxGate.rotation.y = -gateRad;
    const boxArm = this.boxRoot.getObjectByName('boxArmPivot') as THREE.Group | undefined;
    if (boxArm) boxArm.rotation.z = armAngle;

    // flywheel visuals in box mode (CAD flywheels are part of the static turret mesh)
    const rpm = (r.motors.shootL.speed + r.motors.shootR.speed) / 2;
    for (const name of ['boxFlyA', 'boxFlyB']) {
      const fly = this.boxRoot.getObjectByName(name) as THREE.Mesh | undefined;
      if (fly) fly.rotation.y += (rpm / 60) * Math.PI * 2 * dt;
    }

    // fault beacon
    const anyFault =
      r.servos.turret.fault || r.servos.hood.fault || r.servos.gate.fault || r.servos.flower.fault || r.brownout;
    if (this.cadFaultLight) {
      this.cadFaultLight.visible = anyFault;
      if (anyFault) {
        const mat = this.cadFaultLight.material as THREE.MeshBasicMaterial;
        mat.color.setHex(Math.sin(this.time * 16) > 0 ? 0xff2a2a : 0x551111);
      }
    }
  }

  private updateDebug(world: World) {
    const r = world.robot;
    const t = this.tunables;
    const showLL = !!(this.flags.showDebug || this.flags.showLimeDebug);
    const showTags = !!(this.flags.showTags || this.flags.showDebug);
    this.debugGroup.visible = !!(this.flags.showDebug || showTags || showLL);
    for (const g of this.debugTagGroups) g.visible = showTags;
    this.debugFootprint.visible = this.flags.showDebug;
    this.debugVelArrow.visible = this.flags.showDebug;
    this.debugOdomMarker.visible = this.flags.showDebug;
    this.debugLLLine.visible = showLL;
    this.debugLLHit.visible = showLL;
    this.debugLLFrustum.visible = showLL;

    // footprint
    if (this.flags.showDebug) {
      const cos = Math.cos(r.heading);
      const sin = Math.sin(r.heading);
      const corners: Array<[number, number]> = [
        [t.robot.bodyFrontM, t.robot.bodyHalfWidthM],
        [t.robot.bodyFrontM, -t.robot.bodyHalfWidthM],
        [t.robot.bodyRearM, -t.robot.bodyHalfWidthM],
        [t.robot.bodyRearM, t.robot.bodyHalfWidthM],
        [t.robot.bodyFrontM, t.robot.bodyHalfWidthM],
      ];
      const pos = this.debugFootprint.geometry.getAttribute('position') as THREE.BufferAttribute;
      corners.forEach(([lf, ll], i) => {
        const x = r.x + lf * cos - ll * sin;
        const y = r.y + lf * sin + ll * cos;
        pos.setXYZ(i, x, 0.04, -y);
      });
      pos.needsUpdate = true;
      this.debugFootprint.geometry.computeBoundingSphere();
      // velocity arrow
      const speed = Math.hypot(r.vx, r.vy);
      this.debugVelArrow.position.set(r.x, 0.08, -r.y);
      if (speed > 0.03) {
        const dir = new THREE.Vector3(r.vx, 0, -r.vy).normalize();
        this.debugVelArrow.setDirection(dir);
        this.debugVelArrow.setLength(Math.min(0.7, 0.25 + speed * 0.25), 0.08, 0.045);
      } else {
        this.debugVelArrow.setLength(0.001, 0.001, 0.001);
      }
      // odom marker
      const oh = world.odom.headingDeg * DEG;
      this.debugOdomMarker.position.set(world.odom.x * IN, 0.035, -world.odom.y * IN);
      this.debugOdomMarker.rotation.z = -oh;
    }

    // Limelight frustum and ray — same camera pose model as World.stepLimelight:
    // turret-mounted camera yaws with the turret, otherwise it stays robot-fixed.
    const s = t.sensors;
    const camYaw = r.heading + (s.cameraOnTurret ? r.turretAngleRad : 0);
    let anchorX = r.x;
    let anchorY = r.y;
    if (s.cameraOnTurret) {
      anchorX += Math.cos(r.heading) * t.turret.axisFwdM - Math.sin(r.heading) * t.turret.axisLeftM;
      anchorY += Math.sin(r.heading) * t.turret.axisFwdM + Math.cos(r.heading) * t.turret.axisLeftM;
    }
    const cx = anchorX + Math.cos(camYaw) * s.cameraFwdM - Math.sin(camYaw) * s.cameraLeftM;
    const cy = anchorY + Math.sin(camYaw) * s.cameraFwdM + Math.cos(camYaw) * s.cameraLeftM;
    const cz = s.cameraHeightM;
    this.debugLLFrustum.position.set(cx, cz, -cy);
    // frustum local axes: +X forward, +Y up, +Z right; yaw by camera heading, then pitch up about local right (+Z)
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), camYaw);
    const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), s.cameraPitchDeg * DEG);
    this.debugLLFrustum.quaternion.copy(qYaw.multiply(qPitch));
    const ll = world.ll;
    if (showLL && ll.tv > 0.5 && ll.dist > 0.05) {
      const yaw = camYaw - ll.tx * DEG; // tx positive = target to the right of camera axis
      const pitch = (s.cameraPitchDeg + ll.ty) * DEG;
      const dir = new THREE.Vector3(
        Math.cos(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.sin(yaw) * Math.cos(pitch)
      );
      const start = new THREE.Vector3(cx, cz, -cy);
      const end = start.clone().addScaledVector(dir, ll.dist);
      const pos = this.debugLLLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, start.x, start.y, start.z);
      pos.setXYZ(1, end.x, end.y, end.z);
      pos.needsUpdate = true;
      this.debugLLLine.geometry.computeBoundingSphere();
      this.debugLLHit.position.copy(end);
      this.debugLLHit.visible = true;
      this.debugLLLine.visible = true;
    } else {
      this.debugLLLine.visible = false;
      this.debugLLHit.visible = false;
    }
  }

  private updateCamera(dt: number, world: World) {
    const r = world.robot;
    const mode = this.flags.cameraMode;
    const cam = this.camera;
    cam.up.set(0, 1, 0);
    if (mode === 'broadcast') {
      const t = this.time;
      const sway = Math.sin(t * 0.12) * 0.12;
      cam.fov = 39;
      cam.position.set(sway, 3.98 + Math.sin(t * 0.09) * 0.04, 6.2);
      cam.lookAt(-0.14, 0.42, 0.08);
    } else if (mode === 'top') {
      cam.fov = 38;
      cam.position.set(0, 6.4, 0.001);
      cam.up.set(0, 0, -1);
      cam.lookAt(0, 0, 0);
    } else if (mode === 'orbit') {
      cam.fov = 42;
      cam.up.set(0, 1, 0);
      const tx = r.x;
      const ty = 0.2;
      const tz = -r.y;
      const cx = Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * this.orbitDist;
      const cy = Math.sin(this.orbitPitch) * this.orbitDist;
      const cz = Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * this.orbitDist;
      cam.position.set(tx + cx, Math.max(0.12, ty + cy), tz + cz);
      cam.lookAt(tx, ty, tz);
    } else if (mode === 'driver') {
      cam.fov = 78;
      cam.up.set(0, 1, 0);
      const cos = Math.cos(r.heading);
      const sin = Math.sin(r.heading);
      const eyeF = 0.15;
      const eyeH = 0.37;
      const ex = r.x + cos * eyeF;
      const ey = r.y + sin * eyeF;
      cam.position.set(ex, eyeH, -ey);
      const lookF = 1.3;
      const lx = r.x + cos * lookF;
      const ly = r.y + sin * lookF;
      cam.lookAt(lx, 0.3, -ly);
    } else {
      // follow
      cam.fov = 50;
      cam.up.set(0, 1, 0);
      const cos = Math.cos(r.heading);
      const sin = Math.sin(r.heading);
      const back = 2.25;
      const side = 0.15;
      const targetPos = new THREE.Vector3(
        r.x - cos * back + -sin * side,
        1.55,
        -(r.y - sin * back + cos * side)
      );
      const targetLook = new THREE.Vector3(r.x + cos * 0.55, 0.42, -(r.y + sin * 0.55));
      const k = 1 - Math.exp(-dt * 4.5);
      if (this.followPos.lengthSq() === 0) this.followPos.copy(targetPos);
      this.followPos.lerp(targetPos, k);
      if (this.followLook.lengthSq() === 0) this.followLook.copy(targetLook);
      this.followLook.lerp(targetLook, k);
      cam.position.copy(this.followPos);
      cam.lookAt(this.followLook);
    }
    if (mode !== 'top') cam.up.set(0, 1, 0);
    cam.updateProjectionMatrix();
  }

  /** Advance and draw a frame; called from the main loop after world stepping. */
  renderFrame(dt: number, world: World, flags: ViewFlags) {
    this.world = world;
    this.flags = flags;
    this.time += dt;
    this.updateRobot(dt, world);
    // updateBalls first so a newly captured CELL ball mesh exists before updateHives places it
    // (otherwise the first shot sits at the CELL mouth for a frame / while paused).
    this.updateBalls(dt, world);
    this.updateHives(dt, world);
    this.updateDebug(world);
    this.updateCamera(dt, world);
    this.renderer.render(this.scene, this.camera);
  }

  setSize() {
    this.resize();
  }

  setTunables(t: Tunables) {
    this.tunables = t;
  }

  refreshBoxModel(t: Tunables) {
    this.tunables = t;
    const wasVisible = this.boxRoot.visible;
    this.robotRoot.remove(this.boxRoot);
    this.boxRoot = buildBoxRobot(t);
    this.boxRoot.visible = wasVisible;
    this.robotRoot.add(this.boxRoot);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
  }
}
