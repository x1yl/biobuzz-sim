import { Tunables, turretPosToAngle, hoodPosToAngle, gateClampPos, GRAVITY } from './config';
import { MOTORS, SERVOS, MotorDef, MotorId, ServoId } from './hardware';
import { clamp, DEG, wrapPi } from './math';
import { shooterMotor } from './ballistics';

export interface PIDF {
  p: number;
  i: number;
  d: number;
  f: number;
}

export interface MotorState {
  def: MotorDef;
  direction: 1 | -1;
  zeroBehavior: 'brake' | 'float';
  runMode: 'power' | 'velocity' | 'position';
  power: number; // logical power set by OpMode [-1,1]
  targetVelocityTps: number; // logical ticks/s
  targetPosition: number; // logical ticks
  pidf: PIDF;
  pidIntegral: number;
  pidPrevError: number;
  // physical state
  speed: number; // drive: wheel rad/s (+ = forward rolling), shooter: rpm, intake: rpm
  angleRad: number; // physical integrated wheel rotation (drive)
  current: number;
  torque: number;
  logicalPowerOut: number;
}

export interface ServoState {
  id: ServoId;
  target: number; // commanded position 0..1
  pos: number; // actual physical position 0..1 (may be outside 0..1? no, clamped by stops)
  angleDeg: number; // turret actual angle (others unused)
  stallTimer: number;
  fault: boolean;
  stopContact: boolean; // pushing against a hard stop
  stopSide: 'min' | 'max' | null;
  faultWarned?: boolean;
}

export interface RobotEvent {
  type: string;
  t: number;
  msg: string;
  severity?: 'info' | 'warn' | 'error';
}

export interface DriveDebug {
  wheelRadS: number[];
  slip: number[];
  latAccel: number;
  longAccel: number;
}

const WHEELS: { id: MotorId; sx: number; sy: number; ex: number; ey: number }[] = [
  // sx: +1 front / -1 rear, sy: +1 left / -1 right
  { id: 'fl', sx: 1, sy: 1, ex: Math.SQRT1_2, ey: -Math.SQRT1_2 },
  { id: 'fr', sx: 1, sy: -1, ex: Math.SQRT1_2, ey: Math.SQRT1_2 },
  { id: 'bl', sx: -1, sy: 1, ex: Math.SQRT1_2, ey: Math.SQRT1_2 },
  { id: 'br', sx: -1, sy: -1, ex: Math.SQRT1_2, ey: -Math.SQRT1_2 },
];

export class Robot {
  // pose in field-centred metres / rad; heading CCW from +x
  x = 0;
  y = 0;
  heading = 0;
  vx = 0;
  vy = 0;
  omega = 0;
  ax = 0;
  ay = 0; // world acceleration
  axLocalFwd = 0;
  wheelSlip = 0; // accumulated slip integral
  wheelSlipRate = 0;
  touchingWall = false;
  lastImpact = 0; // timestamp of wall/obstacle impact
  lastImpactSpeed = 0;

  motors: Record<MotorId, MotorState>;
  servos: Record<ServoId, ServoState>;

  batteryV = 12.4;
  batteryCurrent = 0;
  totalCurrent = 0;
  brownout = false;
  time = 0;

  constructor() {
    this.motors = {} as Record<MotorId, MotorState>;
    for (const def of MOTORS) {
      this.motors[def.id] = {
        def,
        direction: 1,
        zeroBehavior: 'brake',
        runMode: 'power',
        power: 0,
        targetVelocityTps: 0,
        targetPosition: 0,
        pidf: { ...defaultPidf(def.kind) },
        pidIntegral: 0,
        pidPrevError: 0,
        speed: 0,
        angleRad: 0,
        current: 0,
        torque: 0,
        logicalPowerOut: 0,
      };
    }
    this.servos = {} as Record<ServoId, ServoState>;
    for (const s of SERVOS) {
      this.servos[s.id] = { id: s.id, target: 0.5, pos: 0.5, angleDeg: 0, stallTimer: 0, fault: false, stopContact: false, stopSide: null };
    }
  }

  /** Reset robot to starting pose with mechanisms in a legal starting configuration. */
  reset(x: number, y: number, headingDeg: number, t: Tunables): void {
    this.x = x;
    this.y = y;
    this.heading = headingDeg * DEG;
    this.vx = this.vy = this.omega = 0;
    this.ax = this.ay = 0;
    this.axLocalFwd = 0;
    this.wheelSlip = 0;
    this.wheelSlipRate = 0;
    this.touchingWall = false;
    this.lastImpact = -10;
    this.lastImpactSpeed = 0;
    this.batteryV = t.robot.nominalVoltage;
    this.batteryCurrent = 0;
    this.totalCurrent = 0;
    this.brownout = false;
    this.time = 0;
    for (const id of Object.keys(this.motors) as MotorId[]) {
      const m = this.motors[id];
      m.direction = 1;
      // Cadder: BRAKE mode is required on intake and transfer motors so pollen is held when stopped.
      m.zeroBehavior = 'brake';
      m.runMode = 'power';
      m.power = 0;
      m.targetVelocityTps = 0;
      m.targetPosition = 0;
      m.pidf = { ...defaultPidf(m.def.kind) };
      m.pidIntegral = 0;
      m.pidPrevError = 0;
      m.speed = 0;
      m.angleRad = 0;
      m.current = 0;
      m.torque = 0;
      m.logicalPowerOut = 0;
    }
    // starting configuration: turret straight ahead, hood mid, gate closed, flower arm stowed
    const turretPos = clamp((0 - t.turret.cmdMinDeg) / (t.turret.cmdMaxDeg - t.turret.cmdMinDeg), 0, 1);
    this.setServoInstant('turret', turretPos, t);
    this.setServoInstant('hood', 0.5, t);
    this.setServoInstant('gate', t.gate.closedPos, t);
    this.setServoInstant('flower', t.flowerArm.stowedPos, t);
  }

  setServoInstant(id: ServoId, pos: number, t: Tunables): void {
    const s = this.servos[id];
    s.pos = clamp(pos, 0, 1);
    s.target = s.pos;
    s.stallTimer = 0;
    s.fault = false;
    s.stopContact = false;
    s.stopSide = null;
    if (id === 'turret') s.angleDeg = turretPosToAngle(s.pos, t);
  }

  /** Reset runtime control state for a new OpMode run. */
  resetCommands(): void {
    for (const m of Object.values(this.motors)) {
      m.direction = 1;
      m.zeroBehavior = 'brake'; // all motors brake at zero power; intake/transfer must hold pollen
      m.power = 0;
      m.targetVelocityTps = 0;
      m.targetPosition = 0;
      m.runMode = 'power';
      m.pidf = { ...defaultPidf(m.def.kind) };
      m.pidIntegral = 0;
      m.pidPrevError = 0;
    }
  }

  /** Actual turret yaw relative to chassis in radians (CCW/left positive). */
  get turretAngleRad(): number {
    return this.servos.turret.angleDeg * DEG;
  }
  /** Compute physical power for a motor given its control mode (logical output, before direction). */
  private controlPower(m: MotorState, dt: number, t: Tunables): number {
    const isDrive = m.def.kind === 'drive';
    // logical velocity feedback in ticks/s
    const logicalTicksPerSec =
      (isDrive ? (m.speed / (2 * Math.PI)) * m.def.ticksPerRev : (m.speed / 60) * m.def.ticksPerRev) * m.direction;
    if (m.runMode === 'power') return clamp(m.power, -1, 1);
    const logicalPos = m.angleRad * m.direction * (isDrive ? m.def.ticksPerRev / (2 * Math.PI) : 0);
    if (m.runMode === 'velocity') {
      const err = m.targetVelocityTps - logicalTicksPerSec;
      const { p, i, d, f } = m.pidf;
      m.pidIntegral += err * dt;
      m.pidIntegral = clamp(m.pidIntegral, -20000, 20000);
      const deriv = (err - m.pidPrevError) / Math.max(dt, 1e-4);
      m.pidPrevError = err;
      let out = p * err + i * m.pidIntegral + d * deriv + f * m.targetVelocityTps;
      // simple anti-windup: don't let integral grow when saturated
      if (Math.abs(out) > 1) m.pidIntegral -= err * dt * 0.9;
      return clamp(out, -1, 1);
    }
    // position mode (drive wheels / turret-style motors if configured via encoder)
    const err = m.targetPosition - logicalPos;
    const { p, i, d } = m.pidf;
    m.pidIntegral += err * dt;
    m.pidIntegral = clamp(m.pidIntegral, -5000, 5000);
    const deriv = (err - m.pidPrevError) / Math.max(dt, 1e-4);
    m.pidPrevError = err;
    let out = p * err + i * m.pidIntegral + d * deriv;
    if (Math.abs(out) > 1) m.pidIntegral -= err * dt * 0.9;
    return clamp(out, -1, 1) * 0.4 + clamp(err * 0.002, -1, 1) * 0;
  }

  /**
   * Advance robot hardware & drivetrain physics by dt seconds.
   * World handles ball interactions / game logic separately.
   */
  step(dt: number, t: Tunables, events: RobotEvent[]): void {
    this.time += dt;
    const r = t.robot;

    // ---------- 1. Battery open-circuit estimate (slow recovery) ----------
    const vOpen = r.nominalVoltage;
    let vScale = clamp(this.batteryV / r.nominalVoltage, 0.35, 1.05);

    // ---------- 2. Drivetrain (sub-stepped traction) ----------
    const a = r.wheelBaseM / 2;
    const b = r.trackWidthM / 2;
    const m = r.massKg;
    const inertia = r.yawInertia;
    const R = r.wheelRadiusM;
    const omegaNom = (r.freeWheelRpm * 2 * Math.PI) / 60; // wheel rad/s at 12 V no load
    // wheel reflected inertia (wheel + rotor through 12:1 gear train)
    const iWheel = 0.5 * 0.22 * R * R + 0.00022;
    const nSub = 12;
    const h = dt / nSub;
    const g = GRAVITY;
    const normalLoad = (m * g) / 4;
    const fMaxTrac = r.tractionCoeff * normalLoad * 1.35; // force along roller-constraint diagonal
    const kSlip = 260; // N per (m/s) of slip (stable with explicit wheel integration)
    const tanh = Math.tanh;

    // Determine logical power for each drive motor once per tick (PID uses readings from previous state)
    const driveOut: Record<string, number> = {};
    let totalCurrent = 0;
    for (const w of WHEELS) {
      const ms = this.motors[w.id];
      const logical = this.controlPower(ms, dt, t);
      ms.logicalPowerOut = logical;
      driveOut[w.id] = logical * ms.direction; // physical forward positive
    }

    let slipRateAccum = 0;
    for (let sub = 0; sub < nSub; sub++) {
      const cos = Math.cos(this.heading);
      const sin = Math.sin(this.heading);
      // world -> local (fwd, left)
      let vFwd = this.vx * cos + this.vy * sin;
      let vLeft = -this.vx * sin + this.vy * cos;
      let omega = this.omega;
      let Fx = 0; // local forward force
      let Fy = 0; // local left force
      let Tz = 0;
      const currSub = [];
      for (const w of WHEELS) {
        const ms = this.motors[w.id];
        const rx = a * w.sx; // fwd offset
        const ry = b * w.sy; // left offset
        const vcx = vFwd - omega * ry;
        const vcy = vLeft + omega * rx;
        const u = w.ex * vcx + w.ey * vcy; // velocity along wheel force diagonal
        const rolling = (R * ms.speed) / Math.SQRT2;
        const slipV = rolling - u;
        let fTrac = clamp(kSlip * slipV, -fMaxTrac, fMaxTrac);
        if (Math.abs(slipV) > 0.05) slipRateAccum += Math.abs(slipV) * h;
        // motor torque
        const p = driveOut[w.id];
        let torq: number;
        if (p === 0) {
          if (ms.zeroBehavior === 'brake') {
            // partial cancellation (damped, avoids Euler chatter with stiff tyre slip)
            const bt = clamp(ms.speed * (iWheel / h) * 0.6, -r.brakeTorqueNm, r.brakeTorqueNm);
            torq = -bt;
          } else {
            torq = -0.012 * ms.speed; // light viscous drag when floating
          }
        } else {
          torq = r.stallTorqueNm * (p * vScale - ms.speed / omegaNom);
          torq = clamp(torq, -r.stallTorqueNm, r.stallTorqueNm);
        }
        // wheel dynamics: I dw = torq - (R/sqrt2) fTrac - rolling drag
        const roll = -0.015 * ms.speed;
        const dw = (torq + roll - (R / Math.SQRT2) * fTrac) / iWheel;
        let newSpeed = ms.speed + dw * h;
        if (p === 0 && ms.zeroBehavior === 'brake' && Math.abs(newSpeed) < 0.02 && Math.abs(u) < 0.02) newSpeed = 0;
        ms.speed = newSpeed;
        ms.angleRad += ms.speed * h;

        // electrical current for battery sag / telemetry
        const idrive = Math.abs(torq) / r.stallTorqueNm * ms.def.stallCurrentA + (Math.abs(ms.speed) > 0.1 ? 0.25 : 0);
        ms.torque = torq;
        currSub.push(idrive);
        ms.current = idrive;

        Fx += fTrac * w.ex;
        Fy += fTrac * w.ey;
        Tz += rx * (fTrac * w.ey) - ry * (fTrac * w.ex);
      }
      // rolling resistance & drag
      const speed = Math.hypot(vFwd, vLeft);
      if (speed > 0.02) {
        const fr = r.rollingResistance * m * g;
        Fx -= (vFwd / speed) * fr;
        Fy -= (vLeft / speed) * fr;
      }
      Fx -= 0.6 * vFwd * Math.abs(vFwd) * 0; // aero negligible
      const axL = Fx / m;
      const ayL = Fy / m;
      const alpha = Tz / inertia;
      vFwd += axL * h;
      vLeft += ayL * h;
      omega += alpha * h;
      // convert back to world
      this.vx = vFwd * cos - vLeft * sin;
      this.vy = vFwd * sin + vLeft * cos;
      this.omega = omega;
      // integrate pose
      this.x += this.vx * h;
      this.y += this.vy * h;
      this.heading = wrapPi(this.heading + this.omega * h);
      const prevAx = this.axLocalFwd;
      this.axLocalFwd = axL;
      this.ax = axL * cos - ayL * sin;
      this.ay = axL * sin + ayL * cos;
      if (sub === nSub - 1) {
        for (let i = 0; i < 4; i++) totalCurrent += currSub[i];
      }
      void prevAx;
    }
    totalCurrent /= nSub;
    this.wheelSlipRate = slipRateAccum / dt;

    // ---------- 3. Intake motors ----------
    for (const id of ['intakeL', 'intakeR'] as MotorId[]) {
      const ms = this.motors[id];
      const logical = this.controlPower(ms, dt, t);
      ms.logicalPowerOut = logical;
      const physical = clamp(logical * ms.direction, -1, 1);
      const targetRpm = physical * t.intake.motorRpm;
      const tau = 0.07;
      ms.speed += (targetRpm - ms.speed) * Math.min(1, dt / tau);
      ms.torque = Math.abs(physical) * 0.05;
      ms.current = Math.abs(physical) * 1.9 + (Math.abs(ms.speed) > 30 ? 0.18 : 0);
      totalCurrent += ms.current;
    }

    // ---------- 4. Shooter flywheel motors ----------
    // The REV UltraPlanetary + flywheel is a stiff first-order system (motor electrical time
    // constant is milliseconds), so integrate with an exponential step toward the steady-state
    // speed for the commanded voltage instead of explicit Euler.
    for (const id of ['shootL', 'shootR'] as MotorId[]) {
      const ms = this.motors[id];
      const logical = this.controlPower(ms, dt, t);
      ms.logicalPowerOut = logical;
      const physical = clamp(logical * ms.direction, -1, 1);
      // planner motor preset / motor count / gear ratio
      const mot = shooterMotor(t);
      const prevRpm = ms.speed;
      const omegaNomMotor = (mot.freeRpm * 2 * Math.PI) / 60;
      const omegaFly = (ms.speed * 2 * Math.PI) / 60;
      // steady-state speed at this voltage: omega_ss = omegaNom * (physical*vScale - lossFactor)
      const vEff = physical * vScale;
      const stall = Math.max(1e-4, mot.stallTorqueNm);
      const tauMotor = t.shooter.flywheelInertia * omegaNomMotor / stall; // s (mech time constant)
      // linearised: dω/dt = (ω_ss - ω) / tau, ω_ss = omegaNom * vEff - loss*tau_scale
      const lossCoef = 0.000012;
      const omegaTarget = vEff * omegaNomMotor - (lossCoef * omegaFly * tauMotor) / t.shooter.flywheelInertia;
      const alpha = 1 - Math.exp(-dt / Math.max(tauMotor, 0.004));
      const newOmega = omegaFly + (omegaTarget - omegaFly) * alpha;
      const maxRpm = Math.max(6000, mot.freeRpm * 1.2);
      let newRpm = clamp((newOmega * 60) / (2 * Math.PI), -maxRpm, maxRpm);
      const recover = t.shooter.recoverRateRpmPerS;
      if (recover > 0 && ms.runMode === 'velocity') {
        // planner "recover": wheel speed rises linearly at `recover` rpm/s toward the set speed
        const setRpm = (ms.targetVelocityTps / ms.def.ticksPerRev) * 60 * ms.direction;
        if (prevRpm < setRpm) newRpm = Math.min(newRpm, setRpm, prevRpm + recover * dt);
        else newRpm = clamp(newRpm, setRpm, prevRpm);
      }
      ms.speed = newRpm;
      const torq = clamp(stall * (vEff - omegaFly / omegaNomMotor), -stall, stall);
      ms.torque = torq;
      // Two motor channels share one launch shaft; split the combined motor current across them.
      ms.current = (Math.abs(torq) / stall) * ms.def.stallCurrentA * (mot.count / 2) + (Math.abs(ms.speed) > 60 ? 0.4 : 0);
      totalCurrent += ms.current;
    }

    // ---------- 5. Servos ----------
    for (const id of SERVOS.map((s) => s.id)) {
      const s = this.servos[id];
      if (id === 'turret') {
        this.stepTurret(s, dt, t, events);
        totalCurrent += s.stopContact ? 1.8 : Math.abs(s.target - s.pos) > 0.002 ? 0.55 : 0.12;
      } else {
        const prev = s.pos;
        const slew = id === 'hood' ? t.servos.hoodSlewPerS : id === 'gate' ? t.servos.gateSlewPerS : t.servos.flowerSlewPerS;
        const maxStep = slew * dt;
        const target = id === 'gate' ? gateClampPos(s.target, t) : clamp(s.target, 0, 1);
        const diff = target - s.pos;
        s.pos += clamp(diff, -maxStep, maxStep);
        s.pos = clamp(s.pos, 0, 1);
        s.stopContact = false;
        // small current draw while moving
        totalCurrent += Math.abs(s.pos - prev) > 1e-5 ? 0.45 : 0.08;
      }
    }

    // ---------- 6. Battery sag ----------
    this.totalCurrent = totalCurrent;
    const V = Math.max(6.0, vOpen - totalCurrent * r.batteryResistance);
    this.batteryVoltageTarget = V;
    this.batteryV += (V - this.batteryV) * Math.min(1, dt / 0.03);
    this.batteryCurrent = totalCurrent;
    if (t.failures.brownout && this.batteryV < 7.2 && !this.brownout) {
      this.brownout = true;
      events.push({ type: 'brownout', t: this.time, msg: 'Brownout! Battery voltage dropped below 7.2 V', severity: 'error' });
    }
    if (this.batteryV > 9.5) this.brownout = false;
  }

  batteryVoltageTarget = 12.4;

  private stepTurret(s: ServoState, dt: number, t: Tunables, events: RobotEvent[]): void {
    const tt = t.turret;
    const targetPos = clamp(s.target, 0, 1);
    const targetAngle = turretPosToAngle(targetPos, t); // degrees, may be beyond hard stops
    const stopMin = tt.minDeg;
    const stopMax = tt.maxDeg;
    if (s.fault) {
      // damaged servo: drifts passively / holds nothing
      s.angleDeg += (0 - s.angleDeg) * Math.min(1, dt * 0.2);
      s.pos = clamp((s.angleDeg - tt.cmdMinDeg) / (tt.cmdMaxDeg - tt.cmdMinDeg), 0, 1);
      s.stopContact = false;
      return;
    }
    const maxStep = tt.slewRateDegPerS * dt;
    const diff = targetAngle - s.angleDeg;
    if (targetAngle > stopMax + 0.05) {
      // pushing into max (left) stop
      if (s.angleDeg < stopMax) {
        s.angleDeg = Math.min(stopMax, s.angleDeg + maxStep);
        s.stopContact = false;
        s.stallTimer = 0;
      } else {
        s.angleDeg = stopMax + Math.min(tt.stallImpactDeg, Math.abs(diff));
        s.stopContact = true;
        s.stopSide = 'max';
        s.stallTimer += dt;
      }
    } else if (targetAngle < stopMin - 0.05) {
      if (s.angleDeg > stopMin) {
        s.angleDeg = Math.max(stopMin, s.angleDeg - maxStep);
        s.stopContact = false;
        s.stallTimer = 0;
      } else {
        s.angleDeg = stopMin - Math.min(tt.stallImpactDeg, Math.abs(diff));
        s.stopContact = true;
        s.stopSide = 'min';
        s.stallTimer += dt;
      }
    } else {
      s.stopSide = null;
      s.angleDeg += clamp(diff, -maxStep, maxStep);
      // leave stop zone toward the interior
      s.angleDeg = clamp(s.angleDeg, stopMin, stopMax);
      s.stallTimer = Math.max(0, s.stallTimer - dt * 2);
      s.stopContact = false;
    }
    if (s.stopContact && t.failures.turretStallDamage && s.stallTimer > tt.stallTimeToFaultS) {
      s.fault = true;
      events.push({
        type: 'turret-fault',
        t: this.time,
        msg: `TURRET FAILURE: servo stalled against the ${s.stopSide === 'max' ? 'left (+174°)' : 'right (-76°)'} hard stop for ${(tt.stallTimeToFaultS).toFixed(1)} s — servo/wiring damaged. Turret is now limp.`,
        severity: 'error',
      });
    } else if (s.stopContact && t.failures.enforceTurretStops && s.stallTimer > 0.08 && !s.faultWarned) {
      s.faultWarned = true;
      events.push({
        type: 'turret-stop',
        t: this.time,
        msg: `Turret hit its ${s.stopSide === 'max' ? 'left' : 'right'} hard stop (${(s.stopSide === 'max' ? stopMax : stopMin).toFixed(0)}°) — command is past the mechanical limit!`,
        severity: 'warn',
      });
    }
    if (!s.stopContact) s.faultWarned = false;
    s.pos = clamp((s.angleDeg - tt.cmdMinDeg) / (tt.cmdMaxDeg - tt.cmdMinDeg), 0, 1);
  }
}

function defaultPidf(kind: MotorDef['kind']): PIDF {
  if (kind === 'shooter') return { p: 0.00022, i: 0.000045, d: 0.0, f: 0.000034 };
  if (kind === 'drive') return { p: 0.0012, i: 0.00005, d: 0.00002, f: 0.000012 };
  return { p: 0.0006, i: 0.0001, d: 0, f: 0.00002 };
}
