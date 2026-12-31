// Planner shot-chance estimate using the HIVE Shot Planner configuration surface.
// Every setting from the planner's "Shooting", "How far off things get", "Moving while shooting",
// "Ball and air" and burst groups feeds this Monte-Carlo estimate (the live simulator physics keeps
// its own exact robot pose; these are the planner's "what-if" shooting conditions).
//
// Adapted from the HIVE Shot Planner by Raptoria 25068 (MIT):
//   - aim/speed solution for the tilted pentagon CELL opening
//   - flight with quadratic drag + backspin/topspin lift (0.008 s midpoint steps)
//   - error model: each ± setting covers 19 shots in 20 (Gaussian sigma = ± / 2)
import { Tunables, IN, GRAVITY, HALF_FIELD } from './config';
import { DEG } from './math';
import {
  UpOpening,
  ShooterModel,
  shooterModel,
  shooterMotor,
  launchSpin,
  aeroAccel,
  openingMargin,
} from './ballistics';

export interface PlannerChanceResult {
  chance: number;
  hoodDeg: number;
  rpm: number;
  speed: number;
  samples: number;
  why: string;
}

export interface LaunchState {
  kind: 'pollen' | 'nectar';
  /** muzzle exit point (nominal, before launch scatter), m */
  mx: number;
  my: number;
  mz: number;
  /** nominal muzzle yaw before launch scatter, rad */
  yaw: number;
  /** nominal hood angle, deg */
  hoodDeg: number;
  /** nominal average flywheel speed, rpm */
  rpm: number;
  /** |left-right| / avg wheel speed, 0..1 */
  mismatch?: number;
  /** sign of the left-right wheel speed difference */
  diffSign?: number;
  /** robot velocity carried into the shot at the muzzle, m/s */
  rvx?: number;
  rvy?: number;
  /** Monte-Carlo sample count (default 160) */
  samples?: number;
}

function gaussFactory(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000003) / 1000003;
  };
  return () => {
    const u = Math.max(1e-9, rnd());
    const v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

function motorTau(t: Tunables): { free: number; tau: number } {
  const mot = shooterMotor(t);
  const omegaFree = (mot.freeRpm * 2 * Math.PI) / 60;
  const tau = (Math.max(t.shooter.flywheelInertia, 1e-7) * omegaFree) / Math.max(1e-4, mot.stallTorqueNm);
  return { free: mot.freeRpm, tau };
}

/** Planner wheel speed `gap` seconds after a ball leaves at `rpm`, capped at the set speed. */
function afterBall(t: Tunables, rpm: number, gap: number, setRpm: number): number {
  const recover = t.shooter.recoverRateRpmPerS;
  if (recover > 0) return Math.min(setRpm, rpm + recover * gap);
  const { free, tau } = motorTau(t);
  return Math.min(setRpm, Math.max(rpm, free - (free - rpm) * Math.exp(-gap / Math.max(tau, 0.004))));
}

interface FlightInit {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

interface CrossResult {
  crossed: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

function flyToOpening(
  t: Tunables,
  sm: ShooterModel,
  kdScale: number,
  liftScale: number,
  init: FlightInit,
  up: UpOpening
): CrossResult {
  const g = GRAVITY * t.shooter.gravityScale;
  const aero = { r: sm.r, m: sm.m, kd: sm.kd * kdScale, km: sm.km * liftScale };
  const buf = { ax: 0, ay: 0, az: 0 };
  const buf2 = { ax: 0, ay: 0, az: 0 };
  const dt = 0.008;
  const half = dt * 0.5;
  let { x, y, z, vx, vy, vz } = init;
  const N = up.nH;
  let f0 = (x - up.M0[0]) * N[0] + (y - up.M0[1]) * N[1] + (z - up.M0[2]) * N[2];
  const steps = Math.ceil(3 / dt);
  for (let i = 0; i < steps; i++) {
    aeroAccel(aero, vx, vy, vz, init.wx, init.wy, init.wz, g, buf);
    const hx = vx + half * buf.ax;
    const hy = vy + half * buf.ay;
    const hz = vz + half * buf.az;
    aeroAccel(aero, hx, hy, hz, init.wx, init.wy, init.wz, g, buf2);
    const nx = x + dt * hx;
    const ny = y + dt * hy;
    const nz = z + dt * hz;
    const nvx = vx + dt * buf2.ax;
    const nvy = vy + dt * buf2.ay;
    const nvz = vz + dt * buf2.az;
    const f1 = (nx - up.M0[0]) * N[0] + (ny - up.M0[1]) * N[1] + (nz - up.M0[2]) * N[2];
    if (f0 > 0 && f1 <= 0) {
      const f = f0 / (f0 - f1);
      return {
        crossed: true,
        x: x + (nx - x) * f,
        y: y + (ny - y) * f,
        z: z + (nz - z) * f,
        vx: nvx,
        vy: nvy,
        vz: nvz,
      };
    }
    if (nz < sm.r * 0.5) return { crossed: false, x: nx, y: ny, z: nz, vx: nvx, vy: nvy, vz: nvz };
    x = nx;
    y = ny;
    z = nz;
    vx = nvx;
    vy = nvy;
    vz = nvz;
    f0 = f1;
  }
  return { crossed: false, x, y, z, vx, vy, vz };
}

function crossW(up: UpOpening, c: CrossResult): number {
  return (c.y - up.M0[1]) * up.wH[1] + (c.z - up.M0[2]) * up.wH[2];
}

/** Planar margin of an arrival against the opening (nominal opening position, no field error). */
function marginAt(up: UpOpening, c: CrossResult, r: number): number {
  const sp = Math.hypot(c.vx, c.vy, c.vz) || 1;
  return openingMargin(up, c.x, c.y, c.z, c.vx / sp, c.vy / sp, c.vz / sp, r);
}

function uniformFactory(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000003) / 1000003;
  };
}

/**
 * Make-probability estimate for an actual commanded launch state (muzzle position, yaw, hood,
 * RPM, wheel mismatch and robot velocity carry) using the SAME uniform launch-scatter model
 * as the live physics (`world.ts` stepGateAndFeed). Deterministic for a given state.
 * Unlike `plannerShotChance`, this does not optimise hood/RPM or assume a perfectly centred aim:
 * a moving or mis-aimed shot gets a lower chance because its nominal trajectory misses the CELL.
 */
export function shotChanceForLaunch(t: Tunables, launch: LaunchState, up: UpOpening): PlannerChanceResult {
  const sh = t.shooter;
  const sm = shooterModel(launch.kind, t);
  const r = sm.r;
  const mismatch = Math.max(0, Math.min(1, launch.mismatch ?? 0));
  const diffSign = launch.diffSign ?? 1;
  const rvx = launch.rvx ?? 0;
  const rvy = launch.rvy ?? 0;
  const N = Math.max(24, Math.min(1000, Math.round(launch.samples ?? 160)));
  const seed =
    Math.imul(Math.round(launch.mx * 1e4), 73856093) ^
    Math.imul(Math.round(launch.my * 1e4), 19349663) ^
    Math.imul(Math.round(launch.mz * 1e4), 83492791) ^
    Math.imul(Math.round(launch.yaw * 1e4), 2654435761) ^
    Math.imul(Math.round(launch.hoodDeg * 100), 40503) ^
    Math.imul(Math.round(launch.rpm), 97);
  const rnd = uniformFactory(seed);
  let hits = 0;
  for (let i = 0; i < N; i++) {
    // same uniform ±(setting/2) scatter as the live launch code
    const hoodErr = (rnd() * 2 - 1) * sh.eHoodDeg * 0.5;
    const yawErr = (rnd() * 2 - 1) * sh.eHeadDeg * 0.5;
    const rpmErr = (rnd() * 2 - 1) * sh.eRpm * 0.5;
    const spdScale = 1 + (rnd() * 2 - 1) * sh.eSpdPct * 0.005;
    const exit = Math.max(0.3, (launch.rpm + rpmErr) * sm.vPerRpm * (1 - 0.22 * mismatch) * spdScale);
    const elev = (launch.hoodDeg + hoodErr + mismatch * 6 * diffSign) * DEG;
    const yaw = launch.yaw + yawErr * DEG + mismatch * 0.16 * diffSign;
    const ca = Math.cos(elev);
    const vx = Math.cos(yaw) * ca * exit + rvx;
    const vy = Math.sin(yaw) * ca * exit + rvy;
    const vz = Math.sin(elev) * exit;
    const [wx, wy, wz] = launchSpin(sm, exit, yaw);
    const c = flyToOpening(t, sm, 1, 1, { x: launch.mx, y: launch.my, z: launch.mz, vx, vy, vz, wx, wy, wz }, up);
    if (c.crossed && marginAt(up, c, r) >= 0) hits++;
  }
  return {
    chance: hits / N,
    hoodDeg: launch.hoodDeg,
    rpm: launch.rpm,
    speed: launch.rpm * sm.vPerRpm,
    samples: N,
    why: '',
  };
}

/**
 * Estimate the chance (%) that a burst of `planner.burstN` pollen shots from the current robot
 * position lands in the alliance's raised CELL, aiming at its centre with the best hood angle in
 * [launchAngleMinDeg, launchAngleMaxDeg] and a wheel speed at or below maxTargetRpm.
 */
export function plannerShotChance(
  t: Tunables,
  robotX: number,
  robotY: number,
  up: UpOpening,
  kind: 'pollen' | 'nectar' = 'pollen'
): PlannerChanceResult {
  const sh = t.shooter;
  const pl = t.planner;
  const sm = shooterModel(kind, t);
  const r = sm.r;
  const side = t.turret.axisLeftM;
  // A robot of `planner.robotSizeIn` square won't fit if its centre is too close to a wall.
  const halfRobot = (pl.robotSizeIn * IN) / 2;
  if (Math.abs(robotX) > HALF_FIELD - halfRobot || Math.abs(robotY) > HALF_FIELD - halfRobot) {
    return { chance: 0, hoodDeg: 0, rpm: 0, speed: 0, samples: 0, why: 'robot size does not fit at this spot' };
  }
  // planner aims at the middle of the raised opening (6.2 in up the opening plane)
  const TW = 6.2 * IN;
  const T = [
    up.M0[0] + up.wH[0] * TW,
    up.M0[1] + up.wH[1] * TW,
    up.M0[2] + up.wH[2] * TW,
  ] as [number, number, number];
  const dxT = T[0] - robotX;
  const dyT = T[1] - robotY;
  const aim0 = Math.atan2(dyT, dxT);

  const hoodLo = Math.min(pl.hoodLoDeg, pl.hoodHiDeg);
  const hoodHi = Math.max(pl.hoodLoDeg, pl.hoodHiDeg);
  const autoTop = 0.97 * shooterMotor(t).freeRpm;
  const maxRpm = Math.max(
    200,
    pl.rpmMode === 'fixed' ? pl.rpmAt : pl.rpmTop > 0 ? pl.rpmTop : autoTop
  );
  const maxV = maxRpm * sm.vPerRpm;

  // Deterministic launch at heading psi, elevation theta, speed v from the robot centre.
  const deterministicCross = (psi: number, theta: number, v: number, cx: number, cy: number): CrossResult => {
    const ch = Math.cos(psi);
    const shd = Math.sin(psi);
    // Cadder CAD exit geometry: ahead=70.5*sin(hood), height=349-70.5*cos(hood) mm.
    const exitAhead = t.turret.axisFwdM + sh.exitRadiusM * Math.sin(theta);
    const exitH = sh.exitAxleHeightM - sh.exitRadiusM * Math.cos(theta);
    const ex = cx + ch * exitAhead - shd * side;
    const ey = cy + shd * exitAhead + ch * side;
    const ca = Math.cos(theta);
    const vx = v * ca * ch;
    const vy = v * ca * shd;
    const vz = v * Math.sin(theta);
    const [wx, wy, wz] = launchSpin(sm, v, psi);
    return flyToOpening(t, sm, 1, 1, { x: ex, y: ey, z: exitH, vx, vy, vz, wx, wy, wz }, up);
  };

  // Solve wheel speed for a hood angle so the deterministic shot crosses the opening plane at
  // the target height (the aim direction already points at the target horizontally).
  const solveSpeed = (theta: number): { ok: boolean; v: number } => {
    const f = (v: number): number | null => {
      const c = deterministicCross(aim0, theta, v, robotX, robotY);
      if (!c.crossed) return null;
      return crossW(up, c) - TW;
    };
    const grid = 14;
    let prevV = 0.6;
    let prevF = f(prevV);
    let bracket: [number, number] | null = null;
    for (let i = 1; i <= grid; i++) {
      const v = 0.6 + ((Math.min(maxV, 14) - 0.6) * i) / grid;
      const curF = f(v);
      if (prevF !== null && curF !== null && prevF * curF <= 0) {
        bracket = [prevV, v];
        break;
      }
      prevV = v;
      prevF = curF;
    }
    if (!bracket) return { ok: false, v: 0 };
    let [lo, hi] = bracket;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      const fm = f(mid);
      if (fm === null) {
        hi = mid;
        continue;
      }
      const flo = f(lo);
      if (flo !== null && flo * fm <= 0) hi = mid;
      else lo = mid;
    }
    const v = (lo + hi) / 2;
    return { ok: v <= maxV * 1.001, v: Math.min(v, maxV) };
  };

  // Error sigmas (planner: ± covers 19 in 20 -> sigma = ± / 2)
  const sig = {
    hood: (sh.eHoodDeg * 0.5) * DEG,
    head: (sh.eHeadDeg * 0.5) * DEG,
    rpm: sh.eRpm * 0.5,
    spd: sh.eSpdPct / 200, // ±% -> sigma fraction
    aero: sh.eAeroPct / 200,
    pos: (pl.ePosIn * IN) / 2,
    field: (pl.eFieldIn * IN) / 2,
    vel: (pl.eVelInS * IN) / 2,
    rot: (pl.eRotDegS * 0.5) * DEG,
    time: (pl.eTimeMs / 1000) * 0.5,
  };

  const speedInS = Math.max(0, pl.speedInS);
  const speed = speedInS * IN;
  const om = pl.rotDegS * DEG;
  const moving = speed > 1e-9 || Math.abs(om) > 1e-9;
  const burstN = Math.max(1, Math.min(4, Math.round(pl.burstN || 1)));
  const trials = Math.max(36, burstN * 12);

  const evalHood = (theta: number): PlannerChanceResult => {
    // Cadder CAD exit geometry at this hood angle (also used by deterministic solver).
    const ahead = t.turret.axisFwdM + sh.exitRadiusM * Math.sin(theta);
    const h = sh.exitAxleHeightM - sh.exitRadiusM * Math.cos(theta);
    let v0: number;
    if (pl.rpmMode === 'fixed') {
      v0 = Math.max(0.3, pl.rpmAt * sm.vPerRpm);
    } else {
      const sol = solveSpeed(theta);
      if (!sol.ok) return { chance: 0, hoodDeg: theta / DEG, rpm: 0, speed: 0, samples: 0, why: 'cannot reach opening (speed out of range)' };
      v0 = sol.v;
    }
    const rpm0 = v0 / Math.max(sm.vPerRpm, 1e-9);
    const rng = gaussFactory(0x9e3779b9 ^ Math.round(theta * 1e4) ^ Math.round(robotX * 1000) ^ Math.round(robotY * 1000));
    let hits = 0;
    let total = 0;
    for (let i = 0; i < trials; i++) {
      const ballIdx = i % burstN;
      // wheel speed of this ball in the burst (energy dip + recovery between balls)
      let wheelRpm = rpm0;
      if (ballIdx > 0 && sh.sagEnabled !== false) {
        let rr = rpm0;
        for (let k = 0; k < ballIdx; k++) rr = afterBall(t, rr * (1 - sm.dip), pl.burstGapS, rpm0);
        wheelRpm = rr;
      }
      // robot launch motion (planner "Moving while shooting")
      let vrx = 0;
      let vry = 0;
      let omUse = 0;
      if (moving) {
        let dir: number;
        if (pl.lead) {
          dir = pl.dirAngleDeg * DEG + (pl.dirMode === 'field' ? 0 : Math.atan2(T[1] - robotY, T[0] - robotX));
        } else {
          dir = rng() * Math.PI * 2;
        }
        vrx = speed * Math.cos(dir);
        vry = speed * Math.sin(dir);
        omUse = om;
        if (pl.eVelInS > 0 && pl.lead) {
          vrx += rng() * sig.vel;
          vry += rng() * sig.vel;
        }
        if (pl.eRotDegS > 0 && pl.lead) {
          const er = rng() * sig.rot;
          const rx0 = Math.cos(aim0) * ahead;
          const ry0 = Math.sin(aim0) * ahead;
          vrx += -ry0 * er;
          vry += rx0 * er;
        }
      }
      // position errors (robot spot + HIVE placement tolerance)
      const px = robotX + rng() * sig.pos;
      const py = robotY + rng() * sig.pos;
      const fx = rng() * sig.field;
      const fy = rng() * sig.field;
      const fz = rng() * sig.field;
      // aim + motion lead + aim error + release-time error
      const ch0 = Math.cos(aim0);
      const sh0 = Math.sin(aim0);
      const ex0 = px + ch0 * ahead - robotX;
      const ey0 = py + sh0 * ahead - robotY;
      let leadAng = 0;
      if (moving && pl.lead) {
        const rvx = vrx - omUse * ey0;
        const rvy = vry + omUse * ex0;
        const ux = (T[0] - robotX);
        const uy = (T[1] - robotY);
        const ul = Math.hypot(ux, uy) || 1;
        const tx = ux / ul;
        const ty = uy / ul;
        const cross = tx * rvy - ty * rvx;
        const along = tx * rvx + ty * rvy;
        const horizBall = v0 * Math.cos(theta);
        leadAng = -Math.atan2(cross, Math.max(0.2, horizBall - along));
      }
      let etime = 0;
      if (moving && pl.lead && pl.eTimeMs > 0) etime = rng() * sig.time;
      const psi = aim0 + leadAng + rng() * sig.head + omUse * etime * 0.5;
      // launch elevation + error
      const elev = theta + rng() * sig.hood;
      // ball speed: wheel error + ball-to-ball error (planner faster() adds a little more lift too)
      const rpmErr = rng() * sig.rpm;
      const spdErr = rng() * sig.spd;
      const rpmThis = wheelRpm + rpmErr;
      const exit = Math.max(0.3, rpmThis * sm.vPerRpm * (1 + spdErr));
      const ch = Math.cos(psi);
      const shd = Math.sin(psi);
      const ex = px + ch * ahead - shd * side + (vrx * etime - omUse * ey0 * etime);
      const ey = py + shd * ahead + ch * side + (vry * etime + omUse * ex0 * etime);
      const hor = exit * Math.cos(elev);
      // robot velocity carried into the shot (full horizontal velocity at the muzzle)
      const rvx = vrx - omUse * (ey - robotY);
      const rvy = vry + omUse * (ex - robotX);
      const vx = hor * ch + rvx;
      const vy = hor * shd + rvy;
      const vz = exit * Math.sin(elev);
      const [wx, wy, wz] = launchSpin(sm, exit, psi);
      // aero uncertainty (drag + lift tolerance)
      const air = Math.max(0.05, 1 + rng() * sig.aero);
      const liftScale = air;
      const c = flyToOpening(t, sm, Math.max(0.05, air), liftScale, { x: ex, y: ey, z: h, vx, vy, vz, wx, wy, wz }, up);
      total++;
      if (!c.crossed) continue;
      const margin = marginAt(up, { ...c, x: c.x - fx, y: c.y - fy, z: c.z - fz }, r);
      if (margin >= 0) hits++;
    }
    return {
      chance: total > 0 ? hits / total : 0,
      hoodDeg: theta / DEG,
      rpm: rpm0,
      speed: v0,
      samples: total,
      why: '',
    };
  };

  let best: PlannerChanceResult = { chance: -1, hoodDeg: hoodHi, rpm: 0, speed: 0, samples: 0, why: 'no solution' };
  if (pl.hoodMode === 'fixed') {
    best = evalHood(pl.hoodAtDeg * DEG);
  } else {
    const candidates = 7;
    for (let i = 0; i < candidates; i++) {
      const theta = (hoodLo + ((hoodHi - hoodLo) * i) / (candidates - 1)) * DEG;
      const res = evalHood(theta);
      if (res.chance > best.chance) best = res;
      if (best.chance >= 0.999) break;
    }
  }
  if (best.chance < 0) best.chance = 0;
  return best;
}
