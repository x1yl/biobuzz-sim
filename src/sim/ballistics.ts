// Ballistics, flywheel launch model and HIVE geometry for BIOBUZZ.
//
// The shot physics in this file are adapted from the HIVE Shot Planner by Raptoria 25068
// (https://github.com/Raptoria25068/hive-shot-planner), used under the MIT License:
//   - shooter(): flywheel + hood squeeze model -> ball speed, backspin/topspin, per-ball dip
//   - flight: 3D gravity, quadratic drag (Cd) and spin lift in midpoint sub-steps
//   - HIVE: Section 9 dimensions, tilted 30 deg CELL opening (pentagon), rim & frame tube
//     collision, and panel bounce with friction <-> spin exchange.
// Units here are SI metres / kilograms / seconds / radians unless a name says otherwise.
import { IN, Tunables } from './config';
import { DEG } from './math';

export { IN, DEG };
export const GRAV = 9.80665;
export const RHO = 1.2; // air density kg/m^3
export const AERO_STEP = 0.008;

export type HiveColor = 'red' | 'blue';
export type CellSide = 'near' | 'far';

export interface BallAero {
  r: number;
  m: number;
  kd: number; // drag 1/m
  km: number; // lift 1/m
}

export interface ShooterModel extends BallAero {
  Rc: number; // effective flywheel contact radius
  re: number; // effective ball radius in the squeeze
  grip: number;
  kv: number; // ball speed / wheel surface speed (instant, after dip excluded)
  spin: number;
  roll: number; // signed spin share: + backspin, - topspin
  dip: number; // share of set speed one ball takes
  q: number;
  vPerRpm: number; // m/s of ball per rpm set before the shot (post-dip)
}

export function ballAero(kind: 'pollen' | 'nectar', t: Tunables): BallAero {
  const sh = t.shooter;
  const r = kind === 'pollen' ? sh.ballRadiusM : sh.nectarRadiusM;
  const m = kind === 'pollen' ? sh.ballMassKg : sh.nectarMassKg;
  const k = (0.5 * sh.airDensity * Math.PI * r * r) / Math.max(m, 1e-4);
  return { r, m, kd: k * sh.dragCd, km: k * sh.liftCoef };
}

/** Flywheel motor preset (planner MOTORS: goBILDA 5203 6000 rpm / REV HD Hex 6000 rpm). */
export const MOTOR_PRESETS: Record<string, { name: string; rpm: number; torque: number }> = {
  gobilda: { name: 'goBILDA 6000 rpm', rpm: 6000, torque: 0.1442 },
  rev: { name: 'REV HD Hex 6000 rpm', rpm: 6000, torque: 0.105 },
};

/** Effective per-flywheel motor free speed and stall torque with preset / count / gearing. */
export function shooterMotor(t: Tunables): { freeRpm: number; stallTorqueNm: number; count: number; gear: number } {
  const sh = t.shooter;
  const preset = sh.motorPreset !== 'custom' ? MOTOR_PRESETS[sh.motorPreset] : undefined;
  const motorRpm = preset ? preset.rpm : sh.motorFreeRpm;
  const motorTorque = preset ? preset.torque : sh.motorStallTorqueNm;
  const count = Math.max(1, Math.round(sh.motorCount || 1));
  const gear = Math.max(0.05, sh.gearRatio || 1);
  return { freeRpm: motorRpm * gear, stallTorqueNm: (motorTorque * count) / gear, count, gear };
}

const RPM = (2 * Math.PI) / 60;

/** Flywheel + hood launch model (planner `shooter()` + `vPerRpm`). */
export function shooterModel(kind: 'pollen' | 'nectar', t: Tunables): ShooterModel {
  const sh = t.shooter;
  const a = ballAero(kind, t);
  const { r, m } = a;
  const squeeze = Math.max(sh.compressionM, 0);
  const share = Math.min(Math.max(sh.wheelShare, 0), 1);
  const Rc = Math.max(sh.flywheelDiameterM / 2 - share * squeeze, 0.2 * (sh.flywheelDiameterM / 2));
  const re = Math.max(r - ((1 - share) * squeeze) / 2, 0.3 * r);
  const onset = sh.gripOnsetM;
  const grip = onset > 0 ? 1 - Math.exp(-Math.max(sh.compressionM, 0) / onset) : 1;
  const top = Math.min(Math.max(sh.secondWheelRatio, -0.5), 2);
  // Ball grip is the biggest cadder GUESS (0.6..1.0, default 0.8). The squeeze/onset terms
  // model the 2 mm strip contact; sagRate/dip is UNKNOWN and can be toggled in tunables.
  const kv = Math.min(Math.max(sh.grip, 0.01), 1) * grip * ((1 + top) / 2);
  const spin = (1 - top) / (1 + top);
  const I = Math.max(sh.flywheelInertia, 1e-7);
  const wheelPush = (1 + (2 / 3) * Math.pow(r / re, 2) * spin) / 2;
  const hoodPush = 1 - wheelPush;
  // planner "sag": false removes the wheel energy dip (q = 0), so vPerRpm = RPM * kv * Rc
  const q = sh.sagEnabled === false ? 0 : (m * kv * Rc * Rc * (wheelPush + top * hoodPush)) / I;
  const roll = sh.spinDir === 'top' ? -spin : spin;
  return {
    ...a,
    Rc,
    re,
    grip,
    kv,
    spin,
    roll,
    q,
    dip: q / (1 + q),
    vPerRpm: (RPM * kv * Rc) / (1 + q),
  };
}

/** Spin vector the ball leaves with: horizontal axis perpendicular to the shot heading. */
export function launchSpin(sm: ShooterModel, speed: number, yaw: number): [number, number, number] {
  const w = (sm.roll * speed) / sm.re;
  return [w * Math.sin(yaw), -w * Math.cos(yaw), 0];
}

/**
 * Acceleration at a flight state (midpoint/RK2 helper):
 *   a = -kd |v| v - g zhat + f (w x v),  f = (km r |v|) / (2 r |w| + |v|)
 */
export function aeroAccel(
  sm: BallAero,
  vx: number,
  vy: number,
  vz: number,
  wx: number,
  wy: number,
  wz: number,
  g: number,
  out: { ax: number; ay: number; az: number }
): void {
  const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
  const k = sm.kd * sp;
  let ax = -k * vx;
  let ay = -k * vy;
  let az = -g - k * vz;
  const W = Math.sqrt(wx * wx + wy * wy + wz * wz);
  if (sm.km > 0 && W > 1e-9) {
    const f = (sm.km * sm.r * sp) / (2 * sm.r * W + sp);
    ax += f * (wy * vz - wz * vy);
    ay += f * (wz * vx - wx * vz);
    az += f * (wx * vy - wy * vx);
  }
  out.ax = ax;
  out.ay = ay;
  out.az = az;
}

export interface SpinBall {
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

/**
 * Bounce off a surface whose normal points out of the surface (away from it, towards the ball).
 * Friction couples tangential speed and spin (thin-shell ball, 2/5 factor). Returns impact speed
 * along the normal (0 when the ball was already separating). Ported from planner `bounce()`.
 */
export function bounceBall(b: SpinBall, n0: number, n1: number, n2: number, r: number, e: number, mu: number): number {
  const vn = b.vx * n0 + b.vy * n1 + b.vz * n2;
  if (vn >= 0) return 0;
  const u0 = b.vx - vn * n0 - r * (b.wy * n2 - b.wz * n1);
  const u1 = b.vy - vn * n1 - r * (b.wz * n0 - b.wx * n2);
  const u2 = b.vz - vn * n2 - r * (b.wx * n1 - b.wy * n0);
  // Very low-speed contacts are resting contacts, not bounces. Keeping restitution > 0
  // there causes endless micro-bouncing of balls packed on a CELL floor (matrix step h=2.5ms),
  // so they never come to rest. Real balls also stop bouncing below ~0.15 m/s.
  const effE = -vn < 0.20 ? 0 : e;
  const slip = Math.sqrt(u0 * u0 + u1 * u1 + u2 * u2);
  const k = slip > 1e-9 ? -Math.min(0.4 * slip, -mu * (1 + effE) * vn) / slip : 0;
  const j0 = k * u0;
  const j1 = k * u1;
  const j2 = k * u2;
  const back = (1 + effE) * vn;
  const t = -1.5 / r;
  b.vx += j0 - back * n0;
  b.vy += j1 - back * n1;
  b.vz += j2 - back * n2;
  b.wx += t * (n1 * j2 - n2 * j1);
  b.wy += t * (n2 * j0 - n0 * j2);
  b.wz += t * (n0 * j1 - n1 * j0);
  return -vn;
}

// ---------------------------------------------------------------------------
//  HIVE geometry (Section 9 dimensions, TU06/TU15), field-centred metres
//  +x = audience right, +y = away from the audience, +z = up.
// ---------------------------------------------------------------------------
export const HIVE = {
  pivotZ: 43.95 * IN, // Figure 9-8
  tilt: 30 * DEG, // Figure 9-10
  mouthZ: 53.5 * IN, // bottom of the raised opening
  openW: 20 * IN,
  openShoulder: 7.61 * IN,
  openPeak: 14 * IN,
  cellGap: 18.84 * IN,
  cellDepth: 12.04 * IN,
  hiveSep: 25.5 * IN,
  frameW: 49.46 * IN,
  frameD: 38.95 * IN,
  rim: 0.5 * IN,
  crossbarZ: 40 * IN,
  tubeR: 0.75 * IN,
  hubR: 0.8 * IN,
  maxBallInset: 0.05,
};

export type Vec3 = [number, number, number];

export interface CellSolid {
  hive: HiveColor;
  raised: boolean;
  px: number;
  py: number;
  pz: number;
  a1: number;
  a2: number;
  drop: number;
  u: Vec3;
  w: Vec3;
  /** opening face is a hole (rim only) — the raised CELLs */
  target: boolean;
}

export interface TubeGeom {
  x: number;
  y: number;
  z: number;
  ux: number;
  uy: number;
  uz: number;
  len: number;
  r: number;
}

export interface UpOpening {
  cell: CellSolid;
  /** bottom-centre of the raised opening */
  M0: Vec3;
  /** outward normal of the opening plane (into the cell is negative) */
  nH: Vec3;
  /** up-the-opening direction (from the lip/floor towards the peak) */
  wH: Vec3;
  edges: Vec3[];
  pent: [number, number][];
  W: number;
  Hs: number;
  Hp: number;
}

export interface HiveSolids {
  cells: CellSolid[];
  tubes: TubeGeom[];
  up: Record<HiveColor, UpOpening>;
  W: number;
  Hs: number;
  Hp: number;
  pent: [number, number][];
  edges: Vec3[];
  rim: number;
}

export interface SolidNormal {
  x: number;
  y: number;
  z: number;
}

function openingEdges(W: number, Hs: number, Hp: number): Vec3[] {
  const L = Math.hypot(W / 2, Hp - Hs);
  const a = (Hp - Hs) / L;
  const b = W / 2 / L;
  return [
    [0, 1, 0], // floor
    [-1, 0, -W / 2], // left wall
    [1, 0, -W / 2], // right wall
    [-a, -b, -a * (W / 2) - b * Hs], // left roof slope
    [a, -b, -a * (W / 2) - b * Hs], // right roof slope
  ];
}

/** Build both HIVEs' CELL prisms and frame tubes for the current up-facing cells.
 *  `lifts` shifts each HIVE vertically (planner "HIVE sits higher by", practice HIVEs). */
export function buildHiveSolids(upSides: Record<HiveColor, CellSide>, lifts?: Record<HiveColor, number>): HiveSolids {
  const g = HIVE;
  const ct = Math.cos(g.tilt);
  const st = Math.sin(g.tilt);
  const pz = g.pivotZ;
  const a1 = g.cellGap / 2;
  const a2 = a1 + g.cellDepth;
  const drop = (pz + a2 * st - g.mouthZ) / ct;
  const W = g.openW;
  const Hs = g.openShoulder;
  const Hp = Math.max(g.openPeak, g.openShoulder + 0.01);
  const half = g.hiveSep / 2;
  const tube = g.tubeR;
  const hub = g.hubR;
  const pent: [number, number][] = [
    [-W / 2, 0],
    [W / 2, 0],
    [W / 2, Hs],
    [0, Hp],
    [-W / 2, Hs],
  ];
  const edges = openingEdges(W, Hs, Hp);
  const cells: CellSolid[] = [];
  const bars: [number, number, number, number, number, number, number][] = [];
  const up = {} as Record<HiveColor, UpOpening>;
  for (const [hive, x] of [
    ['red', -half],
    ['blue', half],
  ] as [HiveColor, number][]) {
    const lift = lifts ? lifts[hive] ?? 0 : 0;
    const pzh = pz + lift;
    // Raising the HIVE ("HIVE sits higher by") translates the whole CELL/opening by +lift;
    // the drop from pivot to mouth stays the same length.
    const dropH = drop;
    const sig = upSides[hive] === 'near' ? -1 : 1;
    const w: Vec3 = [0, -sig * st, ct];
    const uUp: Vec3 = [0, sig * ct, st];
    const uDown: Vec3 = [0, -sig * ct, -st];
    for (const [u, raised] of [
      [uUp, true],
      [uDown, false],
    ] as [Vec3, boolean][]) {
      const cell: CellSolid = { hive, raised, px: x, py: 0, pz: pzh, a1, a2, drop: dropH, u, w, target: raised };
      cells.push(cell);
      const under = (a: number): Vec3 => [x, a * u[1] - (dropH + hub) * w[1], pzh + a * u[2] - (dropH + hub) * w[2]];
      const b0 = under(a1);
      const b1 = under(a2);
      bars.push([b0[0], b0[1], b0[2], b1[0], b1[1], b1[2], hub]);
      if (raised) {
        const M0: Vec3 = [x + a2 * u[0] - dropH * w[0], a2 * u[1] - dropH * w[1], pzh + a2 * u[2] - dropH * w[2]];
        up[hive] = { cell, M0, nH: u, wH: w, edges, pent, W, Hs, Hp };
      }
    }
    // arm between the CELLS
    bars.push([x, a1 * uDown[1], pzh + a1 * uDown[2], x, a1 * uUp[1], pzh + a1 * uUp[2], tube]);
    // the frame's two legs on this side
    const foot = Math.sign(x) * (g.frameW / 2);
    const fd = g.frameD / 2;
    for (const s of [-1, 1]) bars.push([foot, s * fd, 0, x, 0, pzh, tube]);
  }
  // crossbar between the two HIVEs (follows the average raise when either HIVE is lifted)
  const cbLift = lifts ? ((lifts.red ?? 0) + (lifts.blue ?? 0)) / 2 : 0;
  bars.push([-half, 0, g.crossbarZ + cbLift, half, 0, g.crossbarZ + cbLift, tube]);
  const tubes: TubeGeom[] = bars.map(([x, y, z, x2, y2, z2, r]) => {
    const len = Math.hypot(x2 - x, y2 - y, z2 - z);
    return { x, y, z, ux: (x2 - x) / len, uy: (y2 - y) / len, uz: (z2 - z) / len, len, r };
  });
  return { cells, tubes, up, W, Hs, Hp, pent, edges, rim: g.rim };
}

/** Distance from a point to a CELL's outside (negative inside solid; the opening face is a hole). */
export function cellDistance(c: HiveSolids, q: CellSolid, x: number, y: number, z: number, out: SolidNormal): number {
  const rx = x - q.px;
  const ry = y - q.py;
  const rz = z - q.pz;
  const a = ry * q.u[1] + rz * q.u[2];
  const h = ry * q.w[1] + rz * q.w[2] + q.drop;
  const s = rx;
  const along = a > q.a2 ? a - q.a2 : a < q.a1 ? a - q.a1 : 0;
  const P = c.pent;
  const E = c.edges;
  let inside = true;
  let best = Infinity;
  let bs = 0;
  let bh = 0;
  let dep = -Infinity;
  let de = 0;
  for (let e = 0; e < 5; e++) {
    const d = -(E[e][0] * s + E[e][1] * h - E[e][2]);
    if (d > 0) inside = false;
    if (d > dep) {
      dep = d;
      de = e;
    }
  }
  if (inside) {
    best = -dep;
    bs = -E[de][0];
    bh = -E[de][1];
  } else {
    for (let e = 0; e < 5; e++) {
      const p = P[e];
      const n = P[(e + 1) % 5];
      const ds = n[0] - p[0];
      const dh = n[1] - p[1];
      let u = ((s - p[0]) * ds + (h - p[1]) * dh) / (ds * ds + dh * dh);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const es = s - p[0] - u * ds;
      const eh = h - p[1] - u * dh;
      const d = es * es + eh * eh;
      if (d < best) {
        best = d;
        bs = es;
        bh = eh;
      }
    }
    best = Math.sqrt(best);
    bs /= best || 1;
    bh /= best || 1;
  }
  let d2 = inside ? -best : best;
  d2 -= c.rim;
  let ns = bs;
  let nh = bh;
  let na = 0;
  let dist = d2;
  if (along !== 0) {
    // In front of the raised CELL's face only the rim is solid, not the hole.
    const hole = q.target && inside && along > 0;
    const m = hole ? best : Math.max(d2, 0);
    if (hole) {
      bs = -bs;
      bh = -bh;
    }
    const D = Math.sqrt(m * m + along * along);
    na = along / D;
    ns = (bs * m) / D;
    nh = (bh * m) / D;
    dist = D;
  } else if (inside) {
    const back = q.a1 - a;
    const front = a - q.a2;
    const end = Math.max(back, front);
    if (end > d2) {
      dist = end;
      ns = 0;
      nh = 0;
      na = back > front ? -1 : 1;
    }
  }
  out.x = ns;
  out.y = na * q.u[1] + nh * q.w[1];
  out.z = na * q.u[2] + nh * q.w[2];
  return dist;
}

/** Distance from a point to the closest round frame tube (flat ends). */
export function tubeDistance(tubes: TubeGeom[], x: number, y: number, z: number, out: SolidNormal): number {
  let best = Infinity;
  let of: TubeGeom = tubes[0];
  let way = 0;
  for (const b of tubes) {
    const px = x - b.x;
    const py = y - b.y;
    const pz = z - b.z;
    const a = px * b.ux + py * b.uy + pz * b.uz;
    const side = Math.sqrt(Math.max(px * px + py * py + pz * pz - a * a, 0)) - b.r;
    const past = a > b.len ? a - b.len : a < 0 ? a : 0;
    const D = past ? Math.hypot(Math.max(side, 0), past) : side;
    if (D < best) {
      best = D;
      of = b;
      way = a;
    }
  }
  const px = x - of.x - way * of.ux;
  const py = y - of.y - way * of.uy;
  const pz = z - of.z - way * of.uz;
  const d = Math.sqrt(px * px + py * py + pz * pz) || 1e-9;
  const past = way > of.len ? way - of.len : way < 0 ? way : 0;
  const k = (past ? Math.max(d - of.r, 0) / best : 1) / d;
  const e = past / (best || 1);
  out.x = px * k + of.ux * e;
  out.y = py * k + of.uy * e;
  out.z = pz * k + of.uz * e;
  return best;
}

/**
 * CELL-local frame used by both the renderer and the interior ball physics.
 * Local axes (metres, world sim coordinates): +x across the CELL, +y up the pentagon
 * ("w", floor -> peak), +z out of the opening ("n").  The origin is the geometric CELL
 * box centre at its rest attachment, rotated with the HIVE pivot by `angle`.
 */
export interface CellFrame {
  color: HiveColor;
  side: CellSide;
  ox: number;
  oy: number;
  oz: number;
  ex: Vec3;
  ey: Vec3;
  ez: Vec3;
  HX: number;
  HY: number;
  HZ: number;
  shoulder: number;
}

export function hiveCellFrame(color: HiveColor, side: CellSide, angle: number, hiveX: number, lift = 0): CellFrame {
  const S3 = Math.sqrt(3) / 2;
  const mirror = color === 'red' ? 1 : -1;
  // Rest-pose axes in Three.js coordinates (x right, y up, z toward audience), matching buildHive().
  const wT: Vec3 = [0, S3, -0.5 * mirror];
  const upT: Vec3 = [0, 0.5, S3 * mirror];
  const restUp: CellSide = color === 'red' ? 'near' : 'far';
  const sgn = side === restUp ? 1 : -1;
  const nT: Vec3 = [0, upT[1] * sgn, upT[2] * sgn];
  const xT: Vec3 = [
    wT[1] * nT[2] - wT[2] * nT[1],
    wT[2] * nT[0] - wT[0] * nT[2],
    wT[0] * nT[1] - wT[1] * nT[0],
  ];
  // Three.js -> sim field coords: view uses (x_three, y_three, z_three) = (sim_x, sim_z, -sim_y),
  // so sim = (x_three, -z_three, y_three).
  const toSim = (v: Vec3): Vec3 => [v[0], -v[2], v[1]];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const rotX = (v: Vec3): Vec3 => [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
  const ex = toSim(xT);
  const ey = rotX(toSim(wT));
  const ez = rotX(toSim(nT));
  const cellCentreA = HIVE.cellGap / 2 + HIVE.cellDepth / 2; // 15.44 in from pivot
  // Exact planner floor offset (cellDistance h = r.w + drop): put local y=0 halfway between
  // the pentagon floor (h=0) and peak (h=openPeak), so the physical cavity matches cellDistance().
  const ct = Math.cos(HIVE.tilt);
  const st = Math.sin(HIVE.tilt);
  const a2 = HIVE.cellGap / 2 + HIVE.cellDepth;
  const drop = (HIVE.pivotZ + a2 * st - HIVE.mouthZ) / ct;
  const HY = HIVE.openPeak / 2; // 7 in half-height of the mounting box
  const cellCentreH = HY - drop;
  const ox = hiveX + ey[0] * cellCentreH + ez[0] * cellCentreA;
  const oy = ey[1] * cellCentreH + ez[1] * cellCentreA;
  const oz = HIVE.pivotZ + lift + ey[2] * cellCentreH + ez[2] * cellCentreA;
  const shoulder = -HY + HIVE.openShoulder; // straight walls 7.61 in above the floor
  return {
    color,
    side,
    ox,
    oy,
    oz,
    ex,
    ey,
    ez,
    HX: HIVE.openW / 2,
    HY,
    HZ: HIVE.cellDepth / 2,
    shoulder,
  };
}

export function cellWorldToLocal(f: CellFrame, x: number, y: number, z: number): Vec3 {
  const rx = x - f.ox;
  const ry = y - f.oy;
  const rz = z - f.oz;
  return [
    rx * f.ex[0] + ry * f.ex[1] + rz * f.ex[2],
    rx * f.ey[0] + ry * f.ey[1] + rz * f.ey[2],
    rx * f.ez[0] + ry * f.ez[1] + rz * f.ez[2],
  ];
}

export function cellLocalToWorld(f: CellFrame, lx: number, ly: number, lz: number): Vec3 {
  return [
    f.ox + f.ex[0] * lx + f.ey[0] * ly + f.ez[0] * lz,
    f.oy + f.ex[1] * lx + f.ey[1] * ly + f.ez[1] * lz,
    f.oz + f.ex[2] * lx + f.ey[2] * ly + f.ez[2] * lz,
  ];
}

/** Signed margin to the raised CELL's opening edges, with the rim/ball inset for arrival dir d. */
export function openingMargin(up: UpOpening, x: number, y: number, z: number, dx: number, dy: number, dz: number, r: number): number {
  const M = up.M0;
  const w = up.wH;
  const N = up.nH;
  const s = x - M[0];
  const wc = (y - M[1]) * w[1] + (z - M[2]) * w[2];
  const dn = dx * N[0] + dy * N[1] + dz * N[2];
  const dw = dy * w[1] + dz * w[2];
  let m = Infinity;
  for (const E of up.edges) {
    const dm = E[0] * dx + E[1] * dw;
    const hyp = Math.hypot(dn, dm);
    const inset = r / Math.max(Math.abs(dn) / Math.max(hyp, 1e-9), 0.2);
    m = Math.min(m, E[0] * s + E[1] * wc - E[2] - inset);
  }
  return m;
}
