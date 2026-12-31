// Pedro Pathing (v2 / v3-style) host library backed by the BIOBUZZ simulation.
// Pedro field frame (https://pedropathing.com/docs/pathing/reference/coordinates):
// origin at the bottom-left corner (0, 0), field spans 0..141.5 in on both axes,
// +x right, +y up, heading 0 rad = +x with positive CCW (90 deg = +y).
// Internal physics uses field-centred metres; followers/Pinpoint/ShotPredictor use this frame.
import { World } from '../../sim/world';
import { DEG, RAD, clamp, wrapPi } from '../../sim/math';
import { IN, PEDRO_HALF_IN, hoodPosToAngle } from '../../sim/config';
import { shotChanceForLaunch } from '../../sim/plannerChance';
import { HostInstance, javaString } from '../java/host';
import { JavaRuntimeError } from '../java/interpreter';
import { HardwareMapHost } from './hosts';

export const PEDRO_HOST_CLASSES = new Set([
  'Follower', 'FollowerBuilder', 'Constants', 'PoseFactory', 'Paths', 'Pose', 'Path', 'PathChain', 'PathBuilder',
  'BezierLine', 'BezierCurve', 'BezierPoint', 'PinpointLocalizer', 'MecanumDrivetrain', 'SwerveDrivetrain',
  'DrivetrainConstants', 'LocalizationConstants', 'PathConstraints', 'FollowerConstants', 'Foresight', 'Timer',
  'Vector2D', 'Point', 'Loop', 'PathBuilder', 'PathState',
  // Simulator helper for robot-code shot gating (see README: Shot & match log / threshold gate)
  'ShotPredictor',
]);

interface PoseD { x: number; y: number; h: number }
interface Vec { x: number; y: number }

interface Seg {
  pts: Vec[];
  cum: number[];
  total: number;
  mode: 'tangent' | 'linear' | 'constant';
  h0: number;
  h1: number;
  constH: number;
  reverse: boolean;
  endPose: PoseD;
}

function wrapRad(a: number): number {
  return wrapPi(a);
}
function angleDelta(from: number, to: number): number {
  return wrapPi(to - from);
}

function sampleBezier(ctrl: Vec[], n = 48): Vec[] {
  const out: Vec[] = [];
  if (ctrl.length < 2) return ctrl.slice();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const work = ctrl.map((p) => ({ x: p.x, y: p.y }));
    for (let k = work.length - 1; k > 0; k--) {
      for (let j = 0; j < k; j++) {
        work[j] = { x: work[j].x + (work[j + 1].x - work[j].x) * t, y: work[j].y + (work[j + 1].y - work[j].y) * t };
      }
    }
    out.push(work[0]);
  }
  return out;
}

function makeSeg(ctrl: Vec[], startPose: PoseD, endPose: PoseD, curve: boolean): Seg {
  let pts: Vec[];
  if (curve) {
    pts = sampleBezier(ctrl);
  } else {
    // subdivide straight lines too, so path projection / lookahead / distance are continuous
    const a = ctrl[0];
    const b = ctrl[ctrl.length - 1];
    pts = [];
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = Math.max(1e-6, cum[cum.length - 1]);
  return {
    pts, cum, total,
    mode: 'tangent',
    h0: startPose.h,
    h1: endPose.h,
    constH: startPose.h,
    reverse: false,
    endPose,
  };
}

function segPointAt(seg: Seg, sIn: number): Vec {
  const s = clamp(sIn, 0, seg.total);
  let i = 1;
  while (i < seg.cum.length - 1 && seg.cum[i] < s) i++;
  const a = seg.pts[i - 1];
  const b = seg.pts[i];
  const span = seg.cum[i] - seg.cum[i - 1];
  const f = span > 1e-9 ? (s - seg.cum[i - 1]) / span : 0;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

function segTangentAt(seg: Seg, sIn: number): Vec {
  const s = clamp(sIn, 0, seg.total);
  const a = segPointAt(seg, Math.max(0, s - 1.0));
  const b = segPointAt(seg, Math.min(seg.total, s + 1.0));
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const m = Math.hypot(dx, dy) || 1;
  return { x: dx / m, y: dy / m };
}

function projectOnSeg(seg: Seg, x: number, y: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < seg.pts.length; i++) {
    const d = (seg.pts[i].x - x) ** 2 + (seg.pts[i].y - y) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  // refine between neighbours
  const i = best;
  let s = seg.cum[i];
  if (i > 0 && i < seg.pts.length - 1) {
    const a = seg.pts[i - 1], b = seg.pts[i], c = seg.pts[i + 1];
    const abx = b.x - a.x, aby = b.y - a.y;
    const bcx = c.x - b.x, bcy = c.y - b.y;
    const t1 = ((x - a.x) * abx + (y - a.y) * aby) / (abx * abx + aby * aby || 1);
    const t2 = ((x - b.x) * bcx + (y - b.y) * bcy) / (bcx * bcx + bcy * bcy || 1);
    if (t1 > 0.5 && t2 < 0.5) {
      // nearest near vertex b
      s = seg.cum[i];
    }
  }
  return clamp(s, 0, seg.total);
}

export class P3Pose implements HostInstance {
  __host = true as const;
  hostType = 'Pose';
  tags = ['com.pedropathing.geometry.Pose'];
  pose: PoseD;
  constructor(x: number, y: number, h = 0) {
    this.pose = { x: Number(x), y: Number(y), h: wrapRad(Number(h)) };
  }
  callMethod(_i: any, name: string, args: any[]): any {
    const p = this.pose;
    switch (name) {
      case 'x': case 'getX': return p.x;
      case 'y': case 'getY': return p.y;
      case 'heading': case 'getHeading': return p.h;
      case 'withX': return new P3Pose(Number(args[0]), p.y, p.h);
      case 'withY': return new P3Pose(p.x, Number(args[0]), p.h);
      case 'withHeading': return new P3Pose(p.x, p.y, Number(args[0]));
      case 'distance': {
        const o = args[0] instanceof P3Pose ? args[0].pose : null;
        return o ? Math.hypot(p.x - o.x, p.y - o.y) : 0;
      }
      case 'plus': {
        const o = args[0] instanceof P3Pose ? args[0].pose : { x: 0, y: 0, h: 0 };
        return new P3Pose(p.x + o.x, p.y + o.y, p.h + o.h);
      }
      case 'toString': return `(${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${(p.h * RAD).toFixed(1)} deg)`;
      default: throw new JavaRuntimeError(`Unknown Pose method '${name}'`);
    }
  }
  getField(_i: any, name: string): any {
    if (name === 'x' || name === 'X') return this.pose.x;
    if (name === 'y' || name === 'Y') return this.pose.y;
    if (name === 'heading' || name === 'Heading') return this.pose.h;
    return undefined;
  }
  toString(): string {
    return `Pose(${this.pose.x.toFixed(2)}, ${this.pose.y.toFixed(2)}, ${(this.pose.h * RAD).toFixed(1)}°)`;
  }
}

function poseOf(v: any): PoseD {
  if (v instanceof P3Pose) return v.pose;
  if (v && v.pose && typeof v.pose.x === 'number') return v.pose;
  return { x: 0, y: 0, h: 0 };
}

export class PadPathHost implements HostInstance {
  __host = true as const;
  hostType: string;
  tags: string[] = [];
  segments: Seg[] = [];
  constructor(hostType: string, segments: Seg[] = []) {
    this.hostType = hostType;
    this.segments = segments;
  }
  last(): Seg | undefined {
    return this.segments[this.segments.length - 1];
  }
  callMethod(_i: any, name: string, args: any[]): any {
    const seg = this.last();
    switch (name) {
      case 'addPath': {
        const p = args[0];
        if (p instanceof PadPathHost) {
          if (p.segments.length > 0) this.segments.push(...p.segments);
          else if (p instanceof BezierPathHost) this.segments.push(p.segment);
        }
        return this;
      }
      case 'addLine': {
        // legacy PathBuilder.addLine(x1,y1,x2,y2,...)
        for (let k = 0; k + 3 < args.length; k += 4) {
          const a = new P3Pose(Number(args[k]), Number(args[k + 1]), 0);
          const b = new P3Pose(Number(args[k + 2]), Number(args[k + 3]), 0);
          this.segments.push(makeSeg([{ x: a.pose.x, y: a.pose.y }, { x: b.pose.x, y: b.pose.y }], a.pose, b.pose, false));
        }
        return this;
      }
      case 'setLinearHeadingInterpolation': {
        if (seg) {
          seg.mode = 'linear';
          if (args.length >= 2 && typeof args[0] === 'number') {
            seg.h0 = Number(args[0]);
            seg.h1 = Number(args[1]);
          }
        }
        return this;
      }
      case 'setConstantHeadingInterpolation': {
        if (seg) {
          seg.mode = 'constant';
          seg.constH = Number(args[0] ?? 0);
        }
        return this;
      }
      case 'setTangentialHeadingInterpolation':
        if (seg) seg.mode = 'tangent';
        return this;
      case 'setReversed':
      case 'setReverse':
        if (seg) seg.reverse = args.length === 0 ? true : !!args[0];
        return this;
      case 'reverse':
        if (seg) seg.reverse = true;
        return this;
      case 'linear': {
        if (seg) {
          seg.mode = 'linear';
          if (args.length >= 2 && args[0] instanceof P3Pose && args[args.length - 1] instanceof P3Pose) {
            seg.h0 = poseOf(args[0]).h;
            seg.h1 = poseOf(args[args.length - 1]).h;
          } else {
            seg.h0 = seg.h0;
            seg.h1 = seg.h1;
          }
        }
        return this;
      }
      case 'tangential':
      case 'tangent':
        if (seg) seg.mode = 'tangent';
        return this;
      case 'constantHeading':
      case 'constant':
        if (seg) { seg.mode = 'constant'; seg.constH = Number(args[0] ?? 0); }
        return this;
      case 'build':
        return this;
      case 'setHoldEnd':
      case 'setTimeoutConstraint':
      case 'setNoDeceleration':
      case 'setMaxVelocity':
      case 'setMaxAcceleration':
      case 'setBraking':
      case 'setMotorPower':
        return this;
      case 'toString': return `${this.hostType}(${this.segments.length} paths)`;
      default:
        throw new JavaRuntimeError(`Unknown ${this.hostType} method '${name}'`);
    }
  }
  toString(): string { return `${this.hostType}(${this.segments.length} paths)`; }
}

class BezierPathHost extends PadPathHost {
  segment: Seg;
  constructor(type: string, poses: PoseD[]) {
    super(type);
    const ctrl = poses.map((p) => ({ x: p.x, y: p.y }));
    const start = poses[0];
    const end = poses[poses.length - 1];
    this.segment = makeSeg(ctrl, start, end, type === 'BezierCurve');
    this.segments.push(this.segment);
  }
}

export class PedroFollowerHost implements HostInstance {
  __host = true as const;
  hostType = 'Follower';
  tags = ['com.pedropathing.follower.Follower'];
  world: World;
  mode: 'idle' | 'follow' | 'hold' = 'idle';
  queue: Seg[] = [];
  segIndex = 0;
  segS = 0;
  holdPose: PoseD = { x: 0, y: 0, h: 0 };
  holdEnd = true;
  busy = false;
  lastT = -1;
  settleT = 0;
  lastLook: Vec | null = null;

  constructor(world: World) {
    this.world = world;
  }

  private odomPose(): PoseD {
    // World odometry is field-centred inches; expose the Pedro corner-origin frame.
    const o = this.world.odom;
    return { x: o.x + PEDRO_HALF_IN, y: o.y + PEDRO_HALF_IN, h: o.headingDeg * DEG };
  }

  private setDrive(forward: number, strafeLeft: number, turnCCW: number): void {
    const r = this.world.robot;
    let fl = forward - strafeLeft - turnCCW;
    let fr = forward + strafeLeft + turnCCW;
    let bl = forward + strafeLeft - turnCCW;
    let br = forward - strafeLeft + turnCCW;
    const max = Math.max(Math.abs(fl), Math.abs(fr), Math.abs(bl), Math.abs(br), 1);
    fl /= max; fr /= max; bl /= max; br /= max;
    for (const [id, p] of [['fl', fl], ['fr', fr], ['bl', bl], ['br', br]] as [string, number][]) {
      const m = (r.motors as any)[id];
      if (!m) continue;
      m.runMode = 'power';
      m.power = clamp(p, -1, 1);
    }
  }

  private driveToward(tx: number, ty: number, targetH: number, maxPower: number, minPower: number, turnGain: number): { dist: number; herrDeg: number } {
    const p = this.odomPose();
    const dx = tx - p.x;
    const dy = ty - p.y;
    const dist = Math.hypot(dx, dy);
    const c = Math.cos(p.h);
    const s = Math.sin(p.h);
    const fwdErr = dx * c + dy * s;
    const leftErr = -dx * s + dy * c;
    const mag = Math.hypot(fwdErr, leftErr);
    const speed = clamp(dist * 0.035, minPower, maxPower);
    let fwd = 0;
    let left = 0;
    if (mag > 1e-4 && dist > 0.3) {
      fwd = (fwdErr / mag) * speed;
      left = (leftErr / mag) * speed;
    }
    const herrDeg = (angleDelta(p.h, targetH) * RAD);
    const turn = clamp(herrDeg * turnGain, -0.58, 0.58);
    this.setDrive(fwd, left, turn);
    return { dist, herrDeg };
  }

  update(): void {
    const now = this.world.time;
    const dtRaw = this.lastT < 0 ? 0 : now - this.lastT;
    this.lastT = now;
    const dt = clamp(dtRaw, 0, 0.05);
    if (this.mode === 'idle') {
      return;
    }
    if (this.mode === 'hold') {
      const res = this.driveToward(this.holdPose.x, this.holdPose.y, this.holdPose.h, 0.45, 0, 0.035);
      if (res.dist < 0.45 && Math.abs(res.herrDeg) < 2.5) this.setDrive(0, 0, 0);
      return;
    }
    if (this.mode === 'follow') {
      if (this.segIndex >= this.queue.length) {
        this.mode = this.holdEnd ? 'hold' : 'idle';
        this.busy = false;
        this.setDrive(0, 0, 0);
        return;
      }
      const seg = this.queue[this.segIndex];
      const p = this.odomPose();
      const proj = projectOnSeg(seg, p.x, p.y);
      // keep (mostly) monotonic progress along the current curve
      if (proj >= this.segS - 2.5) this.segS = proj;
      this.segS = clamp(this.segS, 0, seg.total);
      const remaining = seg.total - this.segS;
      const t = clamp(this.segS / seg.total, 0, 1);
      let desiredH: number;
      if (seg.mode === 'linear') {
        desiredH = seg.h0 + angleDelta(seg.h0, seg.h1) * t;
      } else if (seg.mode === 'constant') {
        desiredH = seg.constH;
      } else {
        const tan = segTangentAt(seg, this.segS);
        desiredH = Math.atan2(tan.y, tan.x) + (seg.reverse ? Math.PI : 0);
      }
      const lookahead = Math.min(seg.total, this.segS + clamp(remaining * 0.55, 3.0, 9.0));
      const look = segPointAt(seg, lookahead);
      this.lastLook = look;
      const res = this.driveToward(look.x, look.y, desiredH, 0.86, 0.16, 0.032);
      const endDist = Math.hypot(p.x - seg.endPose.x, p.y - seg.endPose.y);
      const endHerr = Math.abs(angleDelta(p.h, seg.h1) * RAD);
      if (remaining < 0.75 || (endDist < 0.85 && endHerr < 3.5)) {
        this.settleT += dt;
        if (remaining < 0.35 || (endDist < 0.75 && endHerr < 3.0) || this.settleT > 0.65) {
          this.settleT = 0;
          this.segIndex++;
          this.segS = 0;
          if (this.segIndex >= this.queue.length) {
            this.holdPose = seg.endPose;
            this.busy = false;
            this.mode = this.holdEnd ? 'hold' : 'idle';
            this.setDrive(0, 0, 0);
            return;
          }
          // align progress to the next segment's nearest point
          const ns = this.queue[this.segIndex];
          this.segS = projectOnSeg(ns, p.x, p.y);
        }
      } else {
        this.settleT = 0;
      }
      return;
    }
  }

  followPath(pathHost: any, holdEnd?: boolean): void {
    if (!(pathHost instanceof PadPathHost)) throw new JavaRuntimeError('followPath expects a Path / PathChain / PathBuilder result');
    if (pathHost.segments.length === 0) throw new JavaRuntimeError('Cannot follow an empty path');
    this.queue = pathHost.segments.slice();
    this.segIndex = 0;
    this.mode = 'follow';
    this.busy = true;
    this.holdEnd = holdEnd === undefined ? true : !!holdEnd;
    this.settleT = 0;
    const p = this.odomPose();
    this.segS = projectOnSeg(this.queue[0], p.x, p.y);
    this.lastT = this.world.time;
  }

  setPose(pose: P3Pose): void {
    const p = poseOf(pose);
    const hDeg = p.h * RAD;
    this.world.setPinpoint(p.x - PEDRO_HALF_IN, p.y - PEDRO_HALF_IN, hDeg);
    this.world.imuDriftDeg = -(this.world.robot.heading * RAD) + hDeg;
    // keep follower's notion of current progress coherent if a path is active
    if (this.mode === 'follow' && this.queue[this.segIndex]) {
      this.segS = projectOnSeg(this.queue[this.segIndex], p.x, p.y);
    }
  }

  pose(): P3Pose {
    const p = this.odomPose();
    return new P3Pose(p.x, p.y, p.h);
  }

  callMethod(_i: any, name: string, args: any[]): any {
    switch (name) {
      case 'update':
        this.update();
        return undefined;
      case 'followPath':
        this.followPath(args[0], args.length > 1 ? !!args[1] : undefined);
        return undefined;
      case 'follow':
        this.followPath(args[0], true);
        return undefined;
      case 'isBusy':
        return this.busy;
      case 'isFollowing':
      case 'following':
        return this.mode === 'follow';
      case 'holding':
        return this.mode === 'hold';
      case 'idle':
        return this.mode === 'idle';
      case 'mode':
        return this.mode.toUpperCase();
      case 'atParametricEnd':
        return !this.busy;
      case 'getPose':
      case 'pose':
      case 'getCurrentPose':
        return this.pose();
      case 'setStartingPose':
      case 'setPose':
      case 'setCurrentPose':
        this.setPose(args[0]);
        return undefined;
      case 'setX':
        this.world.setPinpoint(Number(args[0]) - PEDRO_HALF_IN, this.world.odom.y, this.world.odom.headingDeg);
        return undefined;
      case 'setY':
        this.world.setPinpoint(this.world.odom.x, Number(args[0]) - PEDRO_HALF_IN, this.world.odom.headingDeg);
        return undefined;
      case 'setHeading':
        this.world.setPinpoint(this.world.odom.x, this.world.odom.y, Number(args[0]) * RAD);
        return undefined;
      case 'pathBuilder':
        return new PadPathHost('PathBuilder');
      case 'getPathBuilder':
        return new PadPathHost('PathBuilder');
      case 'stop':
        this.mode = 'idle';
        this.busy = false;
        this.queue = [];
        this.setDrive(0, 0, 0);
        return undefined;
      case 'halt':
      case 'pause':
        this.busy = false;
        this.setDrive(0, 0, 0);
        return undefined;
      case 'resume':
        this.busy = this.mode === 'follow';
        return undefined;
      case 'hold':
        this.holdPose = poseOf(args[0]);
        this.mode = 'hold';
        this.busy = false;
        return undefined;
      case 'setMaxPower':
        return undefined;
      case 'breakFollowing':
        return undefined;
      case 'localizer':
        return this;
      case 'getVelocity':
      case 'velocity':
        return new GenericHost('Vector2D');
      case 'toString':
      case 'debug':
        return `Follower(${this.mode}, busy=${this.busy})`;
      default:
        throw new JavaRuntimeError(`Unknown Follower method '${name}'`);
    }
  }
  toString(): string {
    return `Follower(${this.mode}, busy=${this.busy})`;
  }
}

class GenericHost implements HostInstance {
  __host = true as const;
  hostType: string;
  tags: string[] = ['com.pedropathing'];
  props = new Map<string, any>();
  constructor(type: string) {
    this.hostType = type;
    this.tags = ['com.pedropathing'];
  }
  getField(_i: any, name: string): any {
    return this.props.get(name);
  }
  setField(_i: any, name: string, value: any): void {
    this.props.set(name, value);
  }
  callMethod(_i: any, name: string, args: any[]): any {
    if (name === 'toString') return `${this.hostType}`;
    if (name.startsWith('get')) return this.props.get(name.slice(3)) ?? 0;
    if (name.startsWith('is')) return false;
    if (args.length === 1) {
      this.props.set(name, args[0]);
      return this;
    }
    return this;
  }
  toString(): string {
    return this.hostType;
  }
}

class PoseFactoryHost implements HostInstance {
  __host = true as const;
  hostType = 'PoseFactory';
  tags = ['com.pedropathing.geometry.PoseFactory'];
  private deg: boolean;
  constructor(deg: boolean) { this.deg = deg; }
  callMethod(_i: any, name: string, args: any[]): any {
    if (name === 'of') {
      const h = this.deg ? Number(args[2] ?? 0) * DEG : Number(args[2] ?? 0);
      return new P3Pose(Number(args[0] ?? 0), Number(args[1] ?? 0), h);
    }
    if (name === 'toString') return `PoseFactory(${this.deg ? 'degrees' : 'radians'})`;
    throw new JavaRuntimeError(`Unknown PoseFactory method '${name}'`);
  }
  toString(): string { return 'PoseFactory'; }
}

class TimerHost implements HostInstance {
  __host = true as const;
  hostType = 'Timer';
  tags = ['com.pedropathing.util.Timer'];
  constructor(private world: World) {}
  private start = 0;
  callMethod(_i: any, name: string, args: any[]): any {
    switch (name) {
      case 'reset': this.start = this.world.time; return undefined;
      case 'getElapsedTime': return this.world.time - this.start;
      case 'getElapsedTimeSeconds':
      case 'seconds': return this.world.time - this.start;
      case 'getElapsedTimeMillis':
      case 'milliseconds': return (this.world.time - this.start) * 1000;
      case 'pause':
      case 'resume':
        return undefined;
      case 'toString': return `Timer(${((this.world.time - this.start) * 1000).toFixed(0)} ms)`;
      default: throw new JavaRuntimeError(`Unknown Timer method '${name}'`);
    }
  }
  toString(): string { return 'Timer'; }
}

class BuilderHost implements HostInstance {
  __host = true as const;
  hostType = 'FollowerBuilder';
  tags = ['com.pedropathing.follower.FollowerBuilder'];
  private follower: PedroFollowerHost;
  constructor(world: World) {
    this.follower = new PedroFollowerHost(world);
  }
  callMethod(_i: any, name: string, args: any[]): any {
    if (name === 'build') return this.follower;
    if (name === 'toString') return 'FollowerBuilder';
    return this; // fluent config methods
  }
  toString(): string { return 'FollowerBuilder'; }
}

function poseArgs(args: any[]): PoseD[] {
  const out: PoseD[] = [];
  for (const a of args) {
    if (a instanceof P3Pose) out.push(a.pose);
    else if (a && typeof a === 'object' && a.items && Array.isArray(a.items)) {
      for (const it of a.items) if (it instanceof P3Pose) out.push(it.pose);
    }
  }
  return out;
}

export interface PedroHosting {
  newInstance(short: string, args: any[], world: World): HostInstance | undefined;
  statics: {
    callStatic(ns: string, name: string, args: any[], world: World): any;
    getField(ns: string, field: string): any;
  };
}

export function createPedroHosting(getWorld: () => World): PedroHosting {
  const newInstance = (short: string, args: any[], world: World): HostInstance | undefined => {
    switch (short) {
      case 'Pose': return new P3Pose(Number(args[0] ?? 0), Number(args[1] ?? 0), Number(args[2] ?? 0));
      case 'BezierLine':
      case 'BezierCurve': {
        const poses = poseArgs(args);
        const ps = poses.length >= 2 ? poses : [{ x: 0, y: 0, h: 0 }, { x: 0, y: 0, h: 0 }];
        return new BezierPathHost(short, ps);
      }
      case 'BezierPoint':
      case 'Path':
      case 'PathChain':
      case 'PathBuilder':
        return new PadPathHost(short);
      case 'Follower':
        return new PedroFollowerHost(world);
      case 'FollowerBuilder':
        return new BuilderHost(world);
      case 'Timer':
        return new TimerHost(world);
      case 'PoseFactory':
        return new PoseFactoryHost(false);
      case 'PinpointLocalizer':
      case 'MecanumDrivetrain':
      case 'SwerveDrivetrain':
      case 'DrivetrainConstants':
      case 'LocalizationConstants':
      case 'PathConstraints':
      case 'FollowerConstants':
      case 'Foresight':
      case 'Constants':
      case 'Vector2D':
      case 'Point':
        return new GenericHost(short);
      default:
        return undefined;
    }
  };

  const statics = {
    callStatic(ns: string, name: string, args: any[], world: World): any {
      switch (ns) {
        case 'PoseFactory':
          if (name === 'degrees') return new PoseFactoryHost(true);
          if (name === 'radians') return new PoseFactoryHost(false);
          break;
        case 'Paths': {
          const poses = poseArgs(args);
          if (name === 'line') {
            if (poses.length < 2) throw new JavaRuntimeError('Paths.line requires two Poses');
            const h = new BezierPathHost('Path', poses.slice(0, 2));
            return h;
          }
          if (name === 'curve') {
            if (poses.length < 2) throw new JavaRuntimeError('Paths.curve requires at least two Poses');
            return new BezierPathHost('Path', poses);
          }
          break;
        }
        case 'Constants':
          if (name === 'create') return new PedroFollowerHost(world);
          break;
        case 'FollowerBuilder':
          if (name === 'create') return new BuilderHost(world);
          break;
        case 'Pose':
          if (name === 'zero') return new P3Pose(0, 0, 0);
          break;
        case 'Math':
          break;
        case 'ShotPredictor': {
          // ShotPredictor.chance(pxIn, pyIn, headingDeg, turretDeg, hoodPos, rpm, vxMps, vyMps, omegaDegS)
          // pxIn/pyIn use the Pedro corner-origin field frame (0..141.5 in), matching Pinpoint.
          // Returns the estimated make probability 0..1 for the commanded shot state, using the
          // simulator's launch-scatter model and the alliance's currently raised CELL opening.
          if (name === 'chance') {
            const a = args.map((v) => Number(v) || 0);
            const pxIn = a[0] ?? 0;
            const pyIn = a[1] ?? 0;
            const headingDeg = a[2] ?? 0;
            const turretDeg = a[3] ?? 0;
            const hoodPos = a[4] ?? 0.05;
            const rpm = a[5] ?? 3700;
            const vx = a[6] ?? 0;
            const vy = a[7] ?? 0;
            const omegaDegS = a[8] ?? 0;
            const t = world.t;
            const up = world.hiveSolids.up[world.alliance];
            const heading = headingDeg * DEG;
            const yaw = heading + turretDeg * DEG;
            const hoodDeg = hoodPosToAngle(hoodPos, t);
            const hoodRad = hoodDeg * DEG;
            const dirX = Math.cos(heading);
            const dirY = Math.sin(heading);
            const muzzleF = t.turret.axisFwdM + t.shooter.exitRadiusM * Math.sin(hoodRad);
            const rx = (pxIn - PEDRO_HALF_IN) * IN;
            const ry = (pyIn - PEDRO_HALF_IN) * IN;
            const mx = rx + dirX * muzzleF - dirY * t.turret.axisLeftM;
            const my = ry + dirY * muzzleF + dirX * t.turret.axisLeftM;
            const mz = t.shooter.exitAxleHeightM - t.shooter.exitRadiusM * Math.cos(hoodRad);
            const omega = omegaDegS * DEG;
            const rvx = vx - omega * (my - ry);
            const rvy = vy + omega * (mx - rx);
            const res = shotChanceForLaunch(t, { kind: 'pollen', mx, my, mz, yaw, hoodDeg, rpm, mismatch: 0, diffSign: 1, rvx, rvy }, up);
            return res.samples > 0 ? res.chance : 0;
          }
          break;
        }
        default:
          break;
      }
      if (name === 'toString') return ns;
      throw new JavaRuntimeError(`Unknown PedroPathing static method '${ns}.${name}'`);
    },
    getField(ns: string, field: string): any {
      if (ns === 'Math') return undefined;
      if (ns === 'PoseFactory' && field === 'degrees') return new PoseFactoryHost(true);
      return undefined;
    },
  };
  void getWorld;
  return { newInstance, statics };
}

// HardwareMap is imported for typing compatibility; the host factory receives the World directly.
export type _HardwareMap = HardwareMapHost;
void javaString;
