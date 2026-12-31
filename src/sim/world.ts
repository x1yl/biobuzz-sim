import {
  Tunables,
  Alliance,
  IN,
  GRAVITY,
  HALF_FIELD,
  FIELD_WALL_HALF,
  FIELD_SIZE,
  WALL_HEIGHT,
  hoodPosToAngle,
  turretAngleToPos,
} from './config';
import {
  field,
  rectContains,
  rectOverlapsCircle,
  hiveLegPositionsAtHeight,
  hiveFootBarPositions,
  startsFor,
  flowerStackHeights,
} from './field';
import { Robot, RobotEvent } from './robot';
import { clamp, DEG, RAD, wrapPi, wrapDeg, gauss, mulberry32 } from './math';
import { shotCalibration, type ShotRecord, type MatchRecord, type ShotOutcome } from './shotLog';
import { shotChanceForLaunch } from './plannerChance';
import {
  HiveSolids,
  CellSolid,
  SolidNormal,
  CellFrame,
  ballAero,
  shooterModel,
  launchSpin,
  aeroAccel,
  bounceBall,
  buildHiveSolids,
  cellDistance,
  tubeDistance,
  openingMargin,
  hiveCellFrame,
  cellWorldToLocal,
  cellLocalToWorld,
} from './ballistics';

// AprilTag cluster sticker centres on the bottom face of each CELL, pivot-local three.js
// coordinates (x right, y up, z toward audience) measured from field-cad-step.step.
// Apriltag row centers on the four HIVE cells (pivot-local Three.js coords, metres),
// measured from the CAD board rectangles + the manual's 2.75 in tag centerline offset.
export const TAG_CLUSTER_THREE: Record<Alliance, Record<'near' | 'far', [number, number, number]>> = {
  red: { near: [0.000212, 0.148284, 0.332904], far: [0.000212, -0.21415, -0.294851] },
  blue: { near: [0.000212, -0.21415, 0.294851], far: [0.000212, 0.148284, -0.332904] },
};

export type BallKind = 'pollen' | 'nectarRed' | 'nectarBlue';
export type BallState = 'free' | 'robot' | 'flower' | 'cell' | 'tray';
export type Phase = 'idle' | 'countdown' | 'auto' | 'transition' | 'teleop' | 'ended' | 'sandbox';
export type Severity = 'info' | 'good' | 'warn' | 'error';

export interface GameEvent {
  id: number;
  t: number; // match elapsed seconds if in match, else sim time
  wall: number;
  type: string;
  msg: string;
  severity: Severity;
}

export interface Ball {
  id: number;
  kind: BallKind;
  r: number;
  mass: number;
  state: BallState;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** spin vector (rad/s) — used for aerodynamic lift and panel bounces */
  wx: number;
  wy: number;
  wz: number;
  /** for robot-held balls */
  slot?: 'magazine' | 'chamber' | 'transit';
  magazineIndex?: number;
  /** flower / cell bookkeeping */
  flowerId?: string;
  hiveColor?: Alliance;
  cellSide?: 'near' | 'far';
  /** last time ball was launched */
  launchT?: number;
  /** shot-log record id for a ball launched by the robot */
  launchId?: number;
  /** true for the 3 NECTAR staged in each upward CELL at field setup (they DO count toward tip weight) */
  staged?: boolean;
  /** alliance artifact tray a NECTAR is staged in (state 'tray') */
  trayColor?: Alliance;
  /** trail for rendering */
  trail?: number[];
  /** one-shot flag so cell bounce events are not spammed while resting on geometry */
  bounceAnnounced?: boolean;
  /** a CELL ball is physically resting inside the pentagonal prism (skipped by integration) */
  cellSettled?: boolean;
  /** low-speed timer used to put a CELL ball to sleep once it has genuinely come to rest */
  cellRestT?: number;
}

export interface HiveState {
  def: (typeof field.hiveDefs)[number];
  x: number;
  upSide: 'near' | 'far';
  upCellBalls: number[];
  tipCount: number;
  tipping: boolean;
  tipT: number;
  tipPeriod: 'auto' | 'teleop' | 'none';
  /** animation helpers */
  animFrom: 'near' | 'far';
}

export interface Foul {
  t: number;
  rule: string;
  desc: string;
  type: 'minor' | 'major';
  points: number;
}

export interface FlowerScore {
  id: string;
  balls: number;
  pollen: number;
  nectarOwn: number;
  nectarEnemy: number;
  owner: Alliance | null;
  bottomNectar: Alliance | null;
  ownedPoints: number;
  bottomBonus: number;
}

export interface ScoreBreakdown {
  auto: { leave: number; park: number; tip: number; total: number };
  teleop: { park: number; tip: number; cell: number; flowerOwned: number; flowerBottom: number; garden: number; total: number };
  flowers: FlowerScore[];
  cellCount: number;
  gardenCount: number;
  fouls: Foul[];
  foulPointsToOpponent: number;
  matchTotal: number;
  tipsTotal: number;
  leaveParkPoints: number;
  rp: { swarm: boolean; pollinator1: boolean; pollinator2: boolean; swarmProgress: number; tipsProgress: number };
}

export interface LimelightReading {
  tv: number; // 1 if target valid
  tx: number; // deg, + = target right of camera axis
  ty: number; // deg, + = target above camera axis
  ta: number; // target area %
  tid: number; // primary AprilTag id (lowest id of cluster)
  dist: number; // metres, camera to cluster centre (simulated sensor)
  targetKind: 'near' | 'far' | 'other' | 'none';
  hiveColor: Alliance | 'none';
}

export interface ColorReading {
  active: boolean;
  kind: BallKind | null;
  r: number;
  g: number;
  b: number;
  alpha: number;
  distanceCm: number;
}

function ballProps(kind: BallKind, t: Tunables) {
  if (kind === 'pollen') return { r: t.shooter.ballRadiusM, mass: t.shooter.ballMassKg };
  return { r: t.shooter.nectarRadiusM, mass: t.shooter.nectarMassKg };
}

export class World {
  t: Tunables;
  robot = new Robot();
  alliance: Alliance = 'red';
  phase: Phase = 'idle';
  matchElapsed = 0;
  matchTimeLeft = 0;
  mode: 'match' | 'sandbox' = 'match';

  balls: Ball[] = [];
  nextBallId = 1;
  ballById = new Map<number, Ball>();

  flowers: Record<string, number[]> = {};
  hiveSolids: HiveSolids;
  private solidNormal: SolidNormal = { x: 0, y: 0, z: 0 };
  private aeroAccBuf = { ax: 0, ay: 0, az: 0 };
  hives: Record<Alliance, HiveState>;
  // last "CELL that's up" tuning values (so live tuning only reacts when the setting changes,
  // instead of snapping a real HIVE tip back to the default side every step)
  private desiredUpCache: Record<Alliance, 'near' | 'far'>;

  // robot internals
  magazine: number[] = [];
  chamberBall: number | null = null;
  chamberTimer = 0;
  feedTimer = 0;
  chamberJammed = false;
  chamberJamTimer = 0;
  intakeInTransit: { ballId: number; progress: number; fromX: number; fromY: number; fromZ: number; kind: BallKind; source: 'floor' | 'flower' } | null = null;
  intakeJam = false;
  intakeUnjamTimer = 0;
  intakeReverseTimer = 0;
  transferRubWarned = false;
  gateOpenStoppedWarned = false;
  kickerStuck = false;
  kickerStuckAnnounced = false;
  flowerTargetId: string | null = null;
  flowerBladeStick = false;
  nectarBlockedWarned = false;
  scoopTimer = 0;
  gatePrevOpen = false;
  sensorColorTimer = 0;
  sensorColorKind: BallKind | null = null;
  overCapTimer = 0;
  overCapWarned = false;
  private g407Warned = false;
  private g407Fouled = false;
  private g408Warned = false;
  private g408Repeat = false;
  private g408ControlT = 0;
  private g408ControlCooldown = 0;
  private g417Warned = false;
  private g417Fouled = false;
  private lastHiveHitT = -999;
  private endSettlePending = false;
  private endSettleT = 0;
  stallInfo = { intake: 0 };

  // game state
  events: GameEvent[] = [];
  private eventId = 1;
  nectarInArea: Record<Alliance, number> = { red: 0, blue: 0 };
  nectarUnlocked = 0;
  nectarEntered = 0;
  foulCooldown: Record<string, number> = {};
  private autoOpponentSideFouled = false;

  awards = {
    autoLeave: false,
    autoPark: false,
    teleopPark: false,
    tipAuto: 0,
    tipTeleop: 0,
    autoEvaluated: false,
    finalEvaluated: false,
  };
  fouls: Foul[] = [];
  finalScore: ScoreBreakdown | null = null;
  autoSnapshot: ScoreBreakdown | null = null;

  // sensors
  odom = { x: 0, y: 0, headingDeg: 0 };
  imuDriftDeg = 0;
  ll: LimelightReading = { tv: 0, tx: 0, ty: 0, ta: 0, tid: 0, dist: 0, targetKind: 'none', hiveColor: 'none' };
  llBuffer: { t: number; reading: LimelightReading }[] = [];
  llFilter: { tv: number; tx: number; ty: number; dist: number; id: number; age: number } = { tv: 0, tx: 0, ty: 0, dist: 0, id: -1, age: 0 };
  private llDropoutT = 0;
  private llGlitchT = 0;
  private llGlitchMode: 'none' | 'misread' | 'wrong-cell' = 'none';
  private llGlitchTid = 0;
  colorReading: ColorReading = { active: false, kind: null, r: 0, g: 0, b: 0, alpha: 0, distanceCm: 8 };
  private prevPose = { x: 0, y: 0, heading: 0 };

  // diagnostics
  time = 0;
  shotsFired = 0;
  lastShot: { t: number; rpm: number; speed: number; angleDeg: number; kind: BallKind } | null = null;
  // shot / match log (kept for the whole browser session; reset starts a new run)
  shotLog: ShotRecord[] = [];
  matchLog: MatchRecord[] = [];
  private shotById = new Map<number, ShotRecord>();
  private pendingShots = new Set<ShotRecord>();
  private nextShotId = 1;
  private nextMatchId = 1;
  runIndex = 0;
  currentStartLabel = '';
  driveslipAvg = 0;
  rng: () => number;

  constructor(tunables: Tunables) {
    this.t = tunables;
    this.rng = mulberry32(20261230);
    this.hives = {
      red: this.makeHive('red'),
      blue: this.makeHive('blue'),
    };
    this.desiredUpCache = { red: this.desiredUpSide('red'), blue: this.desiredUpSide('blue') };
    this.hiveSolids = this.buildSolids();
    this.stageField(false);
  }

  private hiveLift(color: Alliance): number {
    return color === 'red' ? this.t.game.redHiveLiftM || 0 : this.t.game.blueHiveLiftM || 0;
  }
  private cellPivotAngle(color: Alliance, side: 'near' | 'far'): number {
    const restUp = color === 'red' ? 'near' : 'far';
    return side === restUp ? 0 : (color === 'red' ? 1 : -1) * (Math.PI / 3);
  }
  private cellFrame(color: Alliance, side: 'near' | 'far'): CellFrame {
    return hiveCellFrame(color, side, this.cellPivotAngle(color, side), this.hives[color].x, this.hiveLift(color));
  }
  private buildSolids(): HiveSolids {
    const solids = buildHiveSolids(
      { red: this.hives.red.upSide, blue: this.hives.blue.upSide },
      { red: this.hiveLift('red'), blue: this.hiveLift('blue') }
    );
    // Sheet-metal A-frame foot bars (CAD am-5878) are part of the HIVE frame: add them as
    // static horizontal round tubes so loose balls also bounce off them instead of passing through.
    for (const sx of [-1, 1]) {
      solids.tubes.push({
        x: sx * 0.603,
        y: -0.4946,
        z: 0.027,
        ux: 0,
        uy: 1,
        uz: 0,
        len: 0.9892,
        r: 0.027,
      });
    }
    return solids;
  }
  private rebuildHiveSolids(): void {
    this.hiveSolids = this.buildSolids();
    this.solidsKey = this.solidsSignature();
  }
  private solidsSignature(): string {
    return `${this.hives.red.upSide}|${this.hives.blue.upSide}|${this.hiveLift('red').toFixed(4)}|${this.hiveLift('blue').toFixed(4)}`;
  }
  solidsKey = '';

  private desiredUpSide(color: Alliance): 'near' | 'far' {
    // planner "CELL that's up": aud = audience side ('near'), far = far side
    const audUp = color === 'red' ? this.t.game.redUpSide !== 'far' : this.t.game.blueUpSide === 'aud';
    return audUp ? 'near' : 'far';
  }
  private makeHive(color: Alliance): HiveState {
    const def = field.hiveDefs.find((h) => h.color === color)!;
    const upSide = this.desiredUpSide(color);
    return { def, x: def.x, upSide, upCellBalls: [], tipCount: 0, tipping: false, tipT: 0, tipPeriod: 'none', animFrom: upSide };
  }

  // ------------------------------------------------------------------
  //  Setup / reset
  // ------------------------------------------------------------------
  reset(mode: 'match' | 'sandbox', alliance: Alliance, startIndex: number): void {
    this.mode = mode;
    this.alliance = alliance;
    const legal = startsFor(alliance);
    const starts = mode === 'sandbox' ? [...legal, ...field.practiceStarts.filter((s) => s.alliance === alliance)] : legal;
    const st = starts[clamp(startIndex, 0, starts.length - 1)];
    this.runIndex++;
    this.currentStartLabel = st.id;
    // any shot still in flight when the field resets never scored
    for (const rec of [...this.pendingShots]) this.resolveShot(rec, 'MISSED');
    this.robot.reset(st.x, st.y, st.headingDeg, this.t);
    this.robot.servos.turret.target = turretAngleToPos(0, this.t);
    this.robot.servos.turret.angleDeg = 0;
    this.phase = mode === 'sandbox' ? 'sandbox' : 'idle';
    this.matchElapsed = 0;
    this.matchTimeLeft = this.t.game.autoTimeS + this.t.game.teleopTimeS;
    this.finalScore = null;
    this.autoSnapshot = null;
    this.endSettlePending = false;
    this.endSettleT = 0;
    this.g407Warned = false;
    this.g407Fouled = false;
    this.g408Warned = false;
    this.g408Repeat = false;
    this.g408ControlT = 0;
    this.g408ControlCooldown = 0;
    this.g417Warned = false;
    this.g417Fouled = false;
    this.lastHiveHitT = -999;
    this.awards = { autoLeave: false, autoPark: false, teleopPark: false, tipAuto: 0, tipTeleop: 0, autoEvaluated: false, finalEvaluated: false };
    this.fouls = [];
    this.events = [];
    this.nectarUnlocked = 0;
    this.nectarEntered = 0;
    this.foulCooldown = {};
    this.autoOpponentSideFouled = false;
    this.time = 0;
    this.shotsFired = 0;
    this.lastShot = null;
    this.odom = { x: st.x / IN, y: st.y / IN, headingDeg: st.headingDeg };
    this.imuDriftDeg = 0;
    this.llBuffer = [];
    this.llFilter = { tv: 0, tx: 0, ty: 0, dist: 0, id: -1, age: 99 };
    this.llDropoutT = 0;
    this.llGlitchT = 0;
    this.llGlitchMode = 'none';
    this.llGlitchTid = 0;
    this.colourReset();
    this.stageField(true);
    this.updateCarriedBalls();
    this.prevPose = { x: st.x, y: st.y, heading: st.headingDeg * DEG };
    this.addEvent('info', 'sim', `Field reset — ${st.id}. Alliance ${alliance.toUpperCase()}.`);
  }

  private colourReset() {
    this.fuelReset();
  }
  private fuelReset() {
    this.magazine = [];
    this.chamberBall = null;
    this.chamberTimer = 0;
    this.feedTimer = 0;
    this.chamberJammed = false;
    this.chamberJamTimer = 0;
    this.intakeInTransit = null;
    this.intakeJam = false;
    this.intakeUnjamTimer = 0;
    this.intakeReverseTimer = 0;
    this.transferRubWarned = false;
    this.gateOpenStoppedWarned = false;
    this.kickerStuck = false;
    this.kickerStuckAnnounced = false;
    this.flowerTargetId = null;
    this.flowerBladeStick = false;
    this.nectarBlockedWarned = false;
    this.scoopTimer = 0;
    this.sensorColorTimer = 0;
    this.sensorColorKind = null;
    this.overCapTimer = 0;
    this.overCapWarned = false;
  }

  private addBall(kind: BallKind, x: number, y: number, z: number, state: BallState = 'free'): Ball {
    const p = ballProps(kind, this.t);
    const b: Ball = {
      id: this.nextBallId++,
      kind,
      r: p.r,
      mass: p.mass,
      state,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
    };
    this.balls.push(b);
    this.ballById.set(b.id, b);
    return b;
  }

  private stageField(withPreload: boolean): void {
    this.balls = [];
    this.ballById.clear();
    this.nextBallId = 1;
    this.flowers = {};
    for (const f of field.flowers) this.flowers[f.id] = [];
    this.hives = { red: this.makeHive('red'), blue: this.makeHive('blue') };
    this.desiredUpCache = { red: this.desiredUpSide('red'), blue: this.desiredUpSide('blue') };
    this.rebuildHiveSolids();
    this.nectarInArea = { red: 0, blue: 0 };
    // 1. 4 pollen in each of the 4 flowers (CAD stacking: centres 35.5, 109.0, 182.4, 255.8 mm)
    for (const f of field.flowers) {
      for (let i = 0; i < 4; i++) {
        const b = this.addBall('pollen', f.x, f.y, 0.03556 + i * 0.07346, 'flower');
        b.flowerId = f.id;
        this.flowers[f.id].push(b.id);
      }
    }
    // 2. 4 pollen in the red GARDEN (bottom-left corner line along bottom wall, CAD positions)
    const rPG = this.t.shooter.ballRadiusM;
    const gardenWall = FIELD_WALL_HALF - rPG; // balls rest tangent to the perimeter glass
    for (const x of [-1.5393, -1.6128, -1.6862, -1.7595]) {
      this.addBall('pollen', x, -gardenWall, rPG);
    }
    // 3. 4 pollen in the blue GARDEN (top-right corner line along top wall, CAD positions)
    for (const x of [1.5393, 1.6128, 1.6862, 1.7595]) {
      this.addBall('pollen', x, gardenWall, rPG);
    }
    // 4. pre-loads: our robot 4 pollen (in magazine), absent partner 4 pollen in our loading
    // zone against the perimeter wall, absent opponents 8 in the enemy loading zone.
    // x = inner wall face (CAD 1.798 m) minus ball radius; loading zones match CAD tape lines.
    const own = this.alliance;
    const enemy: Alliance = own === 'red' ? 'blue' : 'red';
    if (withPreload) {
      for (let i = 0; i < this.t.game.initialPreload; i++) {
        const b = this.addBall('pollen', this.robot.x, this.robot.y, 0.2, 'robot');
        b.slot = 'magazine';
        b.magazineIndex = this.magazine.length;
        this.magazine.push(b.id);
      }
    }
    const rP = this.t.shooter.ballRadiusM;
    const wallX = FIELD_WALL_HALF - rP; // perimeter glass inner surface minus ball radius (CAD am-2500/am-0481b)
    const loadCenterY = (0.6072 + 1.1836) / 2; // exact centre of the 23 in CAD loading-zone tape span
    for (let i = 0; i < 4; i++) {
      const y = loadCenterY + (i - 1.5) * (2 * rP);
      this.addBall('pollen', own === 'red' ? -wallX : wallX, own === 'red' ? y : -y, rP);
    }
    for (let i = 0; i < 8; i++) {
      const y = loadCenterY + (i - 3.5) * (2 * rP);
      this.addBall('pollen', enemy === 'red' ? -wallX : wallX, enemy === 'red' ? y : -y, rP);
    }
    // 5. nectar: 3 staged in each upward-facing CELL + 5 in each artifact tray / ALLIANCE AREA
    for (const color of ['red', 'blue'] as Alliance[]) {
      const hive = this.hives[color];
      const kind: BallKind = color === 'red' ? 'nectarRed' : 'nectarBlue';
      // Manual 10.3.1 staging: 3 NECTAR in a line against the own-alliance side wall,
      // contacting the back wall and resting on the CELL floor. Initialize them in the
      // physical CELL-local frame (same coordinates the renderer and interior physics use).
      const frame = this.cellFrame(color, hive.upSide);
      const sideSign = (hive.upSide === 'near' ? -1 : 1) * (color === 'red' ? 1 : -1);
      for (let i = 0; i < field.hive.initialStagedNectar; i++) {
        const b = this.addBall(kind, 0, 0, 0, 'cell');
        const lx = sideSign * (frame.HX - (2 * i + 1) * b.r);
        const ly = -frame.HY + b.r;
        const lz = -frame.HZ + b.r;
        const [wx, wy, wz] = cellLocalToWorld(frame, lx, ly, lz);
        b.x = wx;
        b.y = wy;
        b.z = wz;
        b.hiveColor = color;
        b.cellSide = hive.upSide;
        b.staged = true;
        b.cellSettled = true;
        hive.upCellBalls.push(b.id);
      }
      // 5 NECTAR sitting in the artifact tray outside each alliance wall (CAD am-5852 positions):
      // 3 in the inner row at +/-92 mm, 2 in the outer row at +/-46 mm; centre height 34 mm.
      const side = color === 'red' ? -1 : 1;
      const trayPos: Array<[number, number]> = [
        [1.8688, -0.09144],
        [1.8688, 0],
        [1.8688, 0.09144],
        [1.9485, -0.04572],
        [1.9485, 0.04572],
      ];
      for (const [tx, ty] of trayPos) {
        const b = this.addBall(kind, side * tx, ty, 0.034, 'tray');
        b.trayColor = color;
      }
      this.nectarInArea[color] = 5;
    }
  }

  // ------------------------------------------------------------------
  //  Events / phase
  // ------------------------------------------------------------------
  addEvent(severity: Severity, type: string, msg: string): void {
    this.events.push({ id: this.eventId++, t: this.mode === 'match' ? this.matchElapsed : this.time, wall: this.time, type, msg, severity });
    if (this.events.length > 250) this.events.shift();
  }

  setPhase(phase: Phase): void {
    if (phase === this.phase) return;
    const prev = this.phase;
    this.phase = phase;
    // Programmer sheet section 9 starting-configuration guards (match start only).
    if (prev === 'countdown' && phase === 'auto') {
      const fa = this.t.flowerArm;
      const pos = this.robot.servos.flower.pos;
      const frac = clamp((pos - fa.stowedPos) / Math.max(1e-4, fa.scoopPos - fa.stowedPos), 0, 1);
      const armDeg = fa.upAngleDeg + (fa.downAngleDeg - fa.upAngleDeg) * frac;
      if (armDeg < 78) {
        this.addEvent('warn', 'start', 'Start config: flower arm is not all the way UP (80°). The programmer sheet requires the arm stowed at match start.');
      }
      if (this.robot.servos.turret.angleDeg > 148.5) {
        this.addEvent('warn', 'start', 'Start config: turret is past +148° left — the robot is too long to fit the starting zone.');
      }
    }
  }

  onAutoEnd(): void {
    if (this.awards.autoEvaluated) return;
    this.awards.autoEvaluated = true;
    // LEAVE: no longer contacting perimeter wall
    this.awards.autoLeave = !this.robot.touchingWall;
    const lz = field.loadingZones[this.alliance];
    this.awards.autoPark = this.robotOverlapsRect(lz);
    if (this.awards.autoLeave) this.addEvent('good', 'score', 'AUTO: LEAVE +3 (robot is clear of the perimeter wall)');
    else this.addEvent('info', 'score', 'AUTO: no LEAVE (robot still contacting the perimeter wall)');
    if (this.awards.autoPark) this.addEvent('good', 'score', 'AUTO: PARK +5 (robot in LOADING ZONE)');
    else this.addEvent('info', 'score', 'AUTO: no PARK (robot not in LOADING ZONE)');
    this.autoSnapshot = this.computeScore();
  }

  onMatchEnd(): void {
    if (this.awards.finalEvaluated) return;
    this.awards.finalEvaluated = true;
    // Per 10.5: HIVE TIPs, CELL/FLOWER/GARDEN scoring and TELEOP PARK are assessed only
    // after all SCORING ELEMENTS and ROBOTS have come to rest at the conclusion of the MATCH.
    this.finalScore = null;
    this.endSettlePending = true;
    this.endSettleT = 0;
    this.addEvent('info', 'match', 'TELEOP ended — scoring settles once all robots and elements come to rest.');
  }

  /** Record the outcome of a logged shot and stop tracking it as pending. */
  private resolveShot(rec: ShotRecord, outcome: ShotOutcome, landedHive?: Alliance): void {
    rec.outcome = outcome;
    rec.flightTimeS = Math.max(0, this.time - rec.launchSimT);
    if (landedHive !== undefined) rec.landedHive = landedHive;
    this.pendingShots.delete(rec);
  }

  /** Classify shots that hit the floor, got collected, or timed out without entering a CELL. */
  private stepShotLog(): void {
    if (this.pendingShots.size === 0) return;
    for (const rec of [...this.pendingShots]) {
      const b = this.ballById.get(rec.ballId);
      const age = this.time - rec.launchSimT;
      if (!b) {
        this.resolveShot(rec, 'MISSED');
        continue;
      }
      if (b.state === 'cell') continue; // resolved in ballIntoCell
      if (b.state === 'robot' || b.state === 'flower' || b.state === 'tray') {
        this.resolveShot(rec, 'MISSED');
        continue;
      }
      if (age > 0.35 && b.z <= b.r + 0.02 && Math.hypot(b.vx, b.vy, b.vz) < 0.25) {
        this.resolveShot(rec, 'MISSED');
        continue;
      }
      if (age > 6.0) this.resolveShot(rec, 'MISSED');
    }
  }

  private recordMatch(s: ScoreBreakdown): void {
    if (this.mode !== 'match') return;
    const runShots = this.shotLog.filter((x) => x.run === this.runIndex);
    const scored = runShots.filter((x) => x.outcome === 'SCORED').length;
    const cal = shotCalibration(runShots);
    const rec: MatchRecord = {
      id: this.nextMatchId++,
      run: this.runIndex,
      alliance: this.alliance,
      start: this.currentStartLabel,
      autoPts: s.auto.total,
      teleopPts: s.teleop.total,
      totalPts: s.matchTotal,
      autoLeave: s.auto.leave > 0,
      autoPark: s.auto.park > 0,
      teleopPark: s.teleop.park > 0,
      tips: s.tipsTotal,
      fouls: s.fouls.length,
      foulPts: s.foulPointsToOpponent,
      cellElements: s.cellCount,
      gardenElements: s.gardenCount,
      flowerOwnedPts: s.teleop.flowerOwned,
      flowerBottomPts: s.teleop.flowerBottom,
      shots: runShots.length,
      scoredShots: scored,
      accuracyPct: runShots.length ? (scored / runShots.length) * 100 : 0,
      avgPredictedPct: cal.n ? cal.predictedPct : 0,
      brierScore: cal.n ? cal.brier : null,
      swarmRp: s.rp.swarm,
      pollinator1Rp: s.rp.pollinator1,
      pollinator2Rp: s.rp.pollinator2,
    };
    this.matchLog.push(rec);
    if (this.matchLog.length > 200) this.matchLog.shift();
  }

  private stepEndSettle(dt: number): void {
    if (!this.endSettlePending) return;
    this.endSettleT += dt;
    const r = this.robot;
    const robotRest = Math.hypot(r.vx, r.vy) < 0.04 && Math.abs(r.omega) < 0.08;
    const tipsRest = !this.hives.red.tipping && !this.hives.blue.tipping;
    const ballsRest = this.balls.every((b) => {
      if (b.state === 'cell') return this.endSettleT > 3.0 || b.cellSettled === true;
      if (b.state !== 'free') return true;
      const speed = Math.hypot(b.vx, b.vy, b.vz);
      // settled on the TILE floor (or slow enough at the 3 s evaluation cap)
      return this.endSettleT > 3.0 || (speed < 0.18 && (b.z <= b.r + 0.035 || this.endSettleT > 2.0));
    });
    if (tipsRest && ((robotRest && ballsRest && this.endSettleT >= 0.25) || this.endSettleT >= 3.0)) {
      this.endSettlePending = false;
      const lz = field.loadingZones[this.alliance];
      this.awards.teleopPark = this.robotOverlapsRect(lz);
      if (this.awards.teleopPark) this.addEvent('good', 'score', 'TELEOP: PARK +5 (robot in LOADING ZONE)');
      else this.addEvent('info', 'score', 'TELEOP: no PARK (robot not in LOADING ZONE)');
      for (const rec of [...this.pendingShots]) this.resolveShot(rec, 'MISSED');
      this.finalScore = this.computeScore();
      this.recordMatch(this.finalScore);
      this.addEvent('info', 'match', 'Final score evaluated after all robots and elements came to rest.');
    }
  }

  // ------------------------------------------------------------------
  //  Geometry helpers
  // ------------------------------------------------------------------
  robotOverlapsRect(rect: { x0: number; y0: number; x1: number; y1: number }): boolean {
    const r = this.robot;
    const cos = Math.cos(r.heading);
    const sin = Math.sin(r.heading);
    const front = this.t.robot.bodyFrontM + (this.robot.servos.flower.pos > 0.72 ? 0.055 : 0);
    const c = (front + this.t.robot.bodyRearM) / 2;
    const hl = (front - this.t.robot.bodyRearM) / 2;
    const hw = this.t.robot.bodyHalfWidthM;
    const cx = r.x + cos * c;
    const cy = r.y + sin * c;
    const ex = Math.abs(cos) * hl + Math.abs(sin) * hw;
    const ey = Math.abs(sin) * hl + Math.abs(cos) * hw;
    return cx + ex >= rect.x0 && cx - ex <= rect.x1 && cy + ey >= rect.y0 && cy - ey <= rect.y1;
  }

  private robotCorners(): { x: number; y: number; lx: number; ly: number }[] {
    const r = this.robot;
    const cos = Math.cos(r.heading);
    const sin = Math.sin(r.heading);
    const front = this.t.robot.bodyFrontM + (this.robot.servos.flower.pos > 0.72 ? 0.055 : 0);
    const rear = this.t.robot.bodyRearM;
    const hw = this.t.robot.bodyHalfWidthM;
    const pts: { x: number; y: number; lx: number; ly: number }[] = [];
    for (const f of [front, rear]) {
      for (const s of [-1, 1]) {
        const lx = f;
        const ly = s * hw;
        pts.push({ lx, ly, x: r.x + lx * cos - ly * sin, y: r.y + lx * sin + ly * cos });
      }
    }
    return pts;
  }

  private robotPointVel(px: number, py: number): { vx: number; vy: number } {
    const r = this.robot;
    const rx = px - r.x;
    const ry = py - r.y;
    return { vx: r.vx - r.omega * ry, vy: r.vy + r.omega * rx };
  }

  // ------------------------------------------------------------------
  //  Main step (called at fixed 100 Hz)
  // ------------------------------------------------------------------
  step(dt: number): void {
    this.time += dt;
    if (this.mode === 'match' && (this.phase === 'auto' || this.phase === 'transition' || this.phase === 'teleop')) this.matchElapsed += dt;
    const r = this.robot;
    const t = this.t;
    // live tuning of "CELL that's up": only when the tuning value actually changes, flip a
    // non-tipping HIVE and move its up-cell balls along. (Real tips must persist between steps.)
    for (const color of ['red', 'blue'] as const) {
      const h = this.hives[color];
      const want = this.desiredUpSide(color);
      if (this.desiredUpCache[color] === want) continue;
      this.desiredUpCache[color] = want;
      if (h.upSide !== want && !h.tipping) {
        const oldSide = h.upSide;
        const oldFrame = this.cellFrame(color, oldSide);
        h.upSide = want;
        const newFrame = this.cellFrame(color, want);
        const oldY = oldSide === 'near' ? -field.hive.cellOffsetY : field.hive.cellOffsetY;
        const newY = want === 'near' ? -field.hive.cellOffsetY : field.hive.cellOffsetY;
        h.upCellBalls.forEach((id) => {
          const b = this.ballById.get(id);
          if (!b) return;
          const [lx, ly, lz] = cellWorldToLocal(oldFrame, b.x, b.y, b.z);
          const [wx, wy, wz] = cellLocalToWorld(newFrame, lx, ly, lz);
          b.cellSide = want;
          b.x = wx;
          b.y = wy;
          b.z = wz;
          b.vx = 0;
          b.vy = 0;
          b.vz = 0;
          b.wx = 0;
          b.wy = 0;
          b.wz = 0;
          b.cellSettled = true;
          b.cellRestT = 0;
          b.trail = [];
        });
        this.rebuildHiveSolids();
        this.addEvent('info', 'sim', `${color.toUpperCase()} HIVE CELL up side → ${want} (tuning, ${oldY.toFixed(2)} → ${newY.toFixed(2)}).`);
      }
    }
    // live tuning of "HIVE sits higher by" rebuilds the CELL / tube collision geometry
    if (this.solidsSignature() !== this.solidsKey && !this.hives.red.tipping && !this.hives.blue.tipping) {
      this.rebuildHiveSolids();
    }
    const events: RobotEvent[] = [];
    const px0 = r.x;
    const py0 = r.y;
    const ph0 = r.heading;

    // powered movement allowed only in auto/teleop/sandbox
    const powered = this.phase === 'auto' || this.phase === 'teleop' || this.phase === 'sandbox';
    if (!powered) {
      // freeze motor commands (robot still settles physically with brake mode)
      for (const m of Object.values(r.motors)) m.power = m.runMode === 'power' ? 0 : m.runMode === 'velocity' ? 0 : m.power;
      for (const id of ['shootL', 'shootR', 'intakeL', 'intakeR'] as const) {
        if (r.motors[id].runMode === 'velocity') r.motors[id].targetVelocityTps = 0;
        r.motors[id].power = 0;
      }
    }
    r.step(dt, t, events);
    for (const e of events) {
      this.addEvent(e.severity === 'error' ? 'error' : e.severity === 'warn' ? 'warn' : 'info', e.type, e.msg);
    }
    if (r.brownout && this.phase !== 'sandbox') {
      // brownout kills OpMode outputs (DriverStation watches world.robot.brownout)
    }

    // collisions of robot with walls & field elements
    this.collideRobotWithField();

    // G402: during AUTO the red side is FIELD columns A-C (x < 0) and the blue side is D-F
    // (x > 0). Navigating into the opposing ALLIANCE'S side during AUTO is a G402 MAJOR FOUL.
    if (this.mode === 'match' && this.phase === 'auto' && !this.autoOpponentSideFouled) {
      const ownSign = this.alliance === 'red' ? -1 : 1;
      if (this.robot.x * ownSign < 0) {
        this.autoOpponentSideFouled = true;
        const col = this.robot.x > 0 ? 'D-F (blue side)' : 'A-C (red side)';
        this.addFoul('G402', `Robot entered the opposing ALLIANCE'S side of the FIELD during AUTO (${col}) — disrupting AUTO is a MAJOR FOUL`, 'major');
      }
    }

    // mechanism logic
    const intakeCmdPhysical = this.intakeCommand();
    const transferCmdPhysical = this.transferCommand();
    this.stepIntake(dt, intakeCmdPhysical, transferCmdPhysical, px0, py0, ph0);
    this.stepGateAndFeed(dt, transferCmdPhysical);
    this.stepFlowerArm(dt);

    // physical balls
    this.stepBalls(dt);
    this.stepCellBalls(dt);
    this.stepBallBall();
    this.stepG408Control(dt);

    // carried ball bookkeeping (positions for visuals/query)
    this.updateCarriedBalls();

    // sensors
    this.stepSensors(dt, px0, py0, ph0);

    // rule enforcement: max 4 controlled (G407: VERBAL WARNING; at most 1 MAJOR FOUL per
    // MATCH and YELLOW CARD if STRATEGIC). A ball in the intake transit counts as controlled.
    const controlled = this.magazine.length + (this.chamberBall !== null ? 1 : 0) + (this.intakeInTransit ? 1 : 0);
    if (controlled > t.intake.maxBalls) {
      this.overCapTimer += dt;
      if (t.failures.overCapacity) {
        if (!this.g407Warned && this.overCapTimer > 0.25) {
          this.g407Warned = true;
          this.addEvent('warn', 'rule', `G407 VERBAL WARNING: robot is controlling ${controlled} scoring elements (max 4).`);
        }
        if (!this.g407Fouled && this.overCapTimer > 0.8) {
          this.g407Fouled = true;
          this.addFoul('G407', `Controlling ${controlled} scoring elements (>4) for more than a momentary period — MAJOR FOUL (one per MATCH; YELLOW CARD if STRATEGIC)`, 'major');
        }
      }
    } else {
      this.overCapTimer = 0;
    }

    // hive tipping: the HIVE TIP is complete when the pivot reaches the other stable state.
    // Per 10.5.B, tips completed before TELEOP starts (AUTO + transition) are AUTO tips;
    // tips complete during TELEOP or the post-MATCH settle are TELEOP tips.
    for (const color of ['red', 'blue'] as Alliance[]) {
      const h = this.hives[color];
      if (h.tipping) {
        h.tipT += dt;
        if (h.tipT >= 0.45) {
          h.tipping = false;
          h.upSide = h.upSide === 'near' ? 'far' : 'near';
          h.upCellBalls = [];
          this.rebuildHiveSolids();
          const period: 'auto' | 'teleop' | 'none' =
            this.phase === 'auto' || this.phase === 'countdown' || this.phase === 'transition'
              ? 'auto'
              : this.phase === 'teleop' || this.phase === 'ended'
                ? 'teleop'
                : 'none';
          h.tipPeriod = period;
          h.tipCount++;
          if (this.mode === 'match' && color === this.alliance && period !== 'none') {
            if (period === 'auto') this.awards.tipAuto += 20;
            else this.awards.tipTeleop += 20;
            const before = this.nectarUnlocked;
            this.nectarUnlocked = Math.min(5, this.nectarUnlocked + 1);
            if (this.nectarUnlocked > before) {
              this.addEvent('good', 'nectar', `NECTAR unlocked (${this.nectarUnlocked}/5) — a human player may now enter 1 NECTAR via the LOADING ZONE.`);
            }
            this.addEvent('good', 'score', `HIVE TIP #${h.tipCount} (${period === 'auto' ? 'AUTO' : 'TELEOP'}) +20 pts!`);
          } else if (this.mode === 'match') {
            this.addEvent('info', 'hive', `${color.toUpperCase()} HIVE tipped — ${period === 'auto' ? 'AUTO' : 'TELEOP'} points are credited to the ${color.toUpperCase()} ALLIANCE (opponent not simulated).`);
          } else {
            this.addEvent('good', 'score', `HIVE TIP #${h.tipCount} (sandbox practice — no points)`);
          }
        }
      }
    }

    this.stepShotLog();
    this.stepEndSettle(dt);
  }

  private intakeCommand(): number {
    const m = this.robot.motors.intakeL;
    return clamp(m.logicalPowerOut * m.direction, -1, 1);
  }

  private transferCommand(): number {
    const m = this.robot.motors.intakeR;
    return clamp(m.logicalPowerOut * m.direction, -1, 1);
  }

  // ------------------------------------------------------------------
  //  Robot <-> field collisions
  // ------------------------------------------------------------------
  private collideRobotWithField(): void {
    const r = this.robot;
    const t = this.t;
    const H = FIELD_WALL_HALF;
    const m = t.robot.massKg;
    const I = t.robot.yawInertia;
    r.touchingWall = false;

    const applyImpulseAt = (px: number, py: number, nx: number, ny: number, pen: number, restitution: number) => {
      // positional correction
      r.x += nx * pen;
      r.y += ny * pen;
      const rx = px - r.x;
      const ry = py - r.y;
      const vpx = r.vx - r.omega * ry;
      const vpy = r.vy + r.omega * rx;
      const vn = vpx * nx + vpy * ny;
      if (vn < 0) {
        const rn = rx * ny - ry * nx;
        const denom = 1 / m + (rn * rn) / I;
        const j = (-(1 + restitution) * vn) / denom;
        r.vx += (j * nx) / m;
        r.vy += (j * ny) / m;
        r.omega += (rn * j) / I;
        // tangential friction impulse (Coulomb-ish)
        const tx = -ny;
        const ty = nx;
        const vt = vpx * tx + vpy * ty;
        const rt = rx * ty - ry * tx;
        const denomT = 1 / m + (rt * rt) / I;
        let jt = -vt / denomT;
        const maxJT = 0.45 * Math.abs(j);
        jt = clamp(jt, -maxJT, maxJT);
        r.vx += (jt * tx) / m;
        r.vy += (jt * ty) / m;
        r.omega += (rt * jt) / I;
        const impact = Math.abs(vn);
        if (impact > 0.25) {
          r.lastImpact = this.time;
          r.lastImpactSpeed = impact;
        }
      }
    };

    // walls — check every corner. A small contact tolerance makes a robot staged flush
    // against the wall count as touching it even when its corner sits exactly at -H/+H
    // (required for LEAVE: an idle robot that never moved must NOT earn LEAVE).
    const CONTACT_EPS = 2e-4;
    for (const c of this.robotCorners()) {
      if (c.x > H - CONTACT_EPS) {
        r.touchingWall = true;
        if (c.x > H) applyImpulseAt(c.x, c.y, -1, 0, c.x - H, 0.08);
      } else if (c.x < -H + CONTACT_EPS) {
        r.touchingWall = true;
        if (c.x < -H) applyImpulseAt(c.x, c.y, 1, 0, -H - c.x, 0.08);
      }
      if (c.y > H - CONTACT_EPS) {
        r.touchingWall = true;
        if (c.y > H) applyImpulseAt(c.x, c.y, 0, -1, c.y - H, 0.08);
      } else if (c.y < -H + CONTACT_EPS) {
        r.touchingWall = true;
        if (c.y < -H) applyImpulseAt(c.x, c.y, 0, 1, -H - c.y, 0.08);
      }
    }

    // circle obstacles: flowers, hive legs & continuous A-frame foot bars
    const obstacles: { x: number; y: number; r: number; kind: 'flower' | 'hive' }[] = [];
    // FLOWER cage radius 62 mm; when the blade is down the arm reaches 39 mm past the body
    // (CAD: robot body ~39 mm from the FLOWER when fully in / blade at the back posts).
    for (const f of field.flowers) obstacles.push({ x: f.x, y: f.y, r: 0.062, kind: 'flower' });
    // continuous sheet-metal foot bars on the floor (CAD am-5878) — closes the gap between front/back legs
    for (const bar of hiveFootBarPositions()) obstacles.push({ ...bar, kind: 'hive' });
    // hive legs projected at low height
    for (const z of [0.1, 0.3]) {
      for (const leg of hiveLegPositionsAtHeight(z)) obstacles.push({ ...leg, kind: 'hive' });
    }
    // resolve circle vs oriented robot rectangle
    const cos = Math.cos(r.heading);
    const sin = Math.sin(r.heading);
    const armDown = r.servos.flower.pos >= t.flowerArm.scoopPos - 0.08;
    const front = t.robot.bodyFrontM + (armDown ? t.flowerArm.robotFlowerClearanceM : 0);
    const rear = t.robot.bodyRearM;
    const hw = t.robot.bodyHalfWidthM;
    const cf = (front + rear) / 2;
    const hl = (front - rear) / 2;
    for (const o of obstacles) {
      // to local
      const dx = o.x - r.x;
      const dy = o.y - r.y;
      let lf = dx * cos + dy * sin;
      let ll = -dx * sin + dy * cos;
      const nf = clamp(lf - cf, -hl, hl) + cf;
      const nl = clamp(ll, -hw, hw);
      let df = lf - nf;
      let dl = ll - nl;
      let dist = Math.hypot(df, dl);
      if (dist < o.r) {
        if (dist < 1e-5) {
          // obstacle centre is inside the robot rectangle: push the robot away from the obstacle
          const ax = r.x - o.x;
          const ay = r.y - o.y;
          const al = Math.hypot(ax, ay) || 1;
          const nxw = ax / al;
          const nyw = ay / al;
          const pen = o.r + 0.015;
          applyImpulseAt(o.x + nxw * o.r, o.y + nyw * o.r, nxw, nyw, pen, 0.1);
          continue;
        }
        // normal points from the obstacle surface towards the robot
        const nxLocal = -df / dist;
        const nyLocal = -dl / dist;
        const nxw = nxLocal * cos - nyLocal * sin;
        const nyw = nxLocal * sin + nyLocal * cos;
        const pen = o.r - dist;
        const contactX = o.x + nxw * o.r;
        const contactY = o.y + nyw * o.r;
        // G417: high-speed ramming of the HIVE frame / legs is meddling with the HIVE
        // structure. A normal accidental bump while picking up a nearby POLLEN is not a
        // violation; first hard hit = VERBAL WARNING, a later hard hit = MAJOR FOUL
        // (one per MATCH; YELLOW CARD if STRATEGIC).
        if (o.kind === 'hive' && this.mode === 'match') {
          const vpx = r.vx - r.omega * (contactY - r.y);
          const vpy = r.vy + r.omega * (contactX - r.x);
          const closing = -(vpx * nxw + vpy * nyw);
          if (closing > 0.9 && this.time - this.lastHiveHitT > 0.8) {
            this.lastHiveHitT = this.time;
            if (!this.g417Warned) {
              this.g417Warned = true;
              this.addEvent('warn', 'rule', 'G417 VERBAL WARNING: hard contact with the HIVE structure — the HIVE may only be moved by scoring elements launched into its upward-facing CELL.');
            } else if (!this.g417Fouled) {
              this.g417Fouled = true;
              this.addFoul('G417', 'REPEATED hard contact with the HIVE structure — MAJOR FOUL (YELLOW CARD if STRATEGIC)', 'major');
            }
          }
        }
        applyImpulseAt(contactX, contactY, nxw, nyw, pen, 0.12);
      }
    }
  }

  // ------------------------------------------------------------------
  //  Intake
  // ------------------------------------------------------------------
  private stepIntake(dt: number, cmd: number, transferCmd: number, px0: number, py0: number, ph0: number): void {
    const r = this.robot;
    const t = this.t;
    // colour sensor timer
    if (this.sensorColorTimer > 0) {
      this.sensorColorTimer -= dt;
      if (this.sensorColorTimer <= 0) this.sensorColorKind = null;
    }
    // jam handling (reverse either roller clears it; intake reverse is the normal recovery)
    if (this.intakeJam) {
      if (cmd < -0.25 || transferCmd < -0.25) {
        this.intakeUnjamTimer += dt;
        if (this.intakeUnjamTimer > 0.45) {
          this.intakeJam = false;
          this.intakeUnjamTimer = 0;
          this.addEvent('good', 'intake', 'Intake jam cleared by reversing rollers.');
        }
      } else this.intakeUnjamTimer = 0;
      return;
    }
    const reverseIntake = cmd < -0.2;
    const reverseTransfer = transferCmd < -0.2;
    if (reverseIntake || reverseTransfer) {
      // R4/R5 (transfer) reverse backs the front stack up; it only spits a ball out of the
      // robot when the intake rollers R1-R3 also reverse.
      if (reverseTransfer && !reverseIntake && this.chamberBall !== null) {
        const id = this.chamberBall;
        this.chamberBall = null;
        this.kickerStuck = false;
        this.kickerStuckAnnounced = false;
        const b = this.ballById.get(id)!;
        b.slot = 'magazine';
        this.magazine.unshift(id);
        this.feedTimer = Math.max(this.feedTimer, 0.15);
      }
      this.intakeReverseTimer -= dt;
      if (this.intakeReverseTimer <= 0) {
        let id: number | null = null;
        if (reverseIntake) {
          if (this.intakeInTransit) {
            id = this.intakeInTransit.ballId;
            this.intakeInTransit = null;
          } else if (this.magazine.length > 0) {
            id = this.magazine.pop()!;
          } else if (this.chamberBall !== null) {
            id = this.chamberBall;
            this.chamberBall = null;
            this.kickerStuck = false;
            this.kickerStuckAnnounced = false;
          }
        }
        if (id !== null) {
          const b = this.ballById.get(id)!;
          const fwd = r.heading;
          const lf = t.intake.captureFwdM + 0.05;
          b.state = 'free';
          b.slot = undefined;
          b.magazineIndex = undefined;
          b.x = r.x + Math.cos(fwd) * lf;
          b.y = r.y + Math.sin(fwd) * lf;
          b.z = t.robot.bodyHeightM + 0.05;
          b.vx = Math.cos(fwd) * 1.1 + r.vx * 0.5;
          b.vy = Math.sin(fwd) * 1.1 + r.vy * 0.5;
          b.vz = 1.2;
          this.addEvent('info', 'intake', 'Intake reversed — ejected a ball.');
          this.intakeReverseTimer = 0.35;
        }
      }
      return;
    }
    // random jam risk while intake is running / pushing into a full queue
    if (cmd > 0.45 && t.failures.intakeJam) {
      const load = this.magazine.length + (this.chamberBall !== null ? 1 : 0) >= t.intake.maxBalls ? 2.2 : 0.6;
      if (this.rng() < t.intake.jamProbability * load * dt) {
        this.intakeJam = true;
        if (this.intakeInTransit) {
          const stuck = this.ballById.get(this.intakeInTransit.ballId);
          if (stuck) {
            stuck.state = 'free';
            stuck.slot = undefined;
            stuck.vx = r.vx;
            stuck.vy = r.vy;
            stuck.vz = 0;
          }
          this.intakeInTransit = null;
        }
        this.addEvent('warn', 'intake', 'Intake JAMMED! A ball wedged in the 76 mm opening. Reverse intake to clear.');
        return;
      }
    }
    // Transfer running against a closed gate with a full stack: R4/R5 rub on held pollen.
    const heldNow = this.magazine.length + (this.chamberBall !== null ? 1 : 0) + (this.intakeInTransit ? 1 : 0);
    const gateIsOpen = r.servos.gate.pos >= t.gate.feedOpenThreshold;
    if (!this.transferRubWarned && transferCmd > 0.35 && heldNow >= t.intake.maxBalls && !gateIsOpen) {
      this.transferRubWarned = true;
      this.addEvent('warn', 'intake', 'Transfer motor (R4/R5) is running with the gate closed and a full stack — rollers are rubbing on pollen. Stop transfer when full/gate closed.');
    }
    if (transferCmd < 0.1 || gateIsOpen || heldNow < t.intake.maxBalls) this.transferRubWarned = false;
    if (cmd > 0.2) {
      const cos = Math.cos(r.heading);
      const sin = Math.sin(r.heading);
      if (!this.intakeInTransit) {
        const capacity = t.intake.maxBalls + (t.failures.overCapacity ? 2 : 0);
        if (this.magazine.length + (this.chamberBall !== null ? 1 : 0) < capacity) {
          // Free POLLEN on the floor in the intake mouth zone. Pollen only: CAD opening is
          // 76 mm wide, NECTAR is ~92 mm, so NECTAR physically cannot enter.
          let best: Ball | null = null;
          let bestD = 1e9;
          let blockedNectar = false;
          for (const b of this.balls) {
            if (b.state !== 'free') continue;
            if (b.z > 0.15) continue;
            const dx = b.x - r.x;
            const dy = b.y - r.y;
            const lf = dx * cos + dy * sin;
            const ll = -dx * sin + dy * cos;
            const inMouth =
              lf > t.intake.frontRollerAheadM - 0.235 &&
              lf < t.intake.frontRollerAheadM + 0.137 &&
              Math.abs(ll) <= t.intake.captureHalfWidthM + b.r * 0.35;
            if (!inMouth) continue;
            if (b.kind !== 'pollen') {
              blockedNectar = true;
              continue;
            }
            const d = Math.abs(lf - t.intake.frontRollerAheadM) + Math.abs(ll) * 0.4;
            if (d < bestD) {
              bestD = d;
              best = b;
            }
          }
          if (blockedNectar && !this.nectarBlockedWarned) {
            this.nectarBlockedWarned = true;
            this.addEvent('warn', 'intake', 'NECTAR is ~92 mm wide and will not pass the 76 mm intake opening — the intake is POLLEN ONLY.');
          }
          if (best) {
            this.intakeInTransit = { ballId: best.id, progress: 0, fromX: best.x, fromY: best.y, fromZ: best.z, kind: best.kind, source: 'floor' };
            best.state = 'robot';
            best.slot = 'transit';
          }
        }
      }
      if (this.intakeInTransit) {
        this.intakeInTransit.progress += dt / t.intake.intakeTimeS;
        const b = this.ballById.get(this.intakeInTransit.ballId)!;
        // move ball visually toward throat
        const p = clamp(this.intakeInTransit.progress, 0, 1);
        const tx = r.x + cos * (t.intake.captureFwdM - 0.03);
        const ty = r.y + sin * (t.intake.captureFwdM - 0.03);
        b.x = this.intakeInTransit.fromX + (tx - this.intakeInTransit.fromX) * p;
        b.y = this.intakeInTransit.fromY + (ty - this.intakeInTransit.fromY) * p;
        b.z = 0.06 + Math.sin(p * Math.PI) * 0.10;
        if (this.intakeInTransit.progress >= 1) {
          const ball = this.ballById.get(this.intakeInTransit.ballId)!;
          // if intake jam toggles right at entry, keep it simple: always deliver
          ball.state = 'robot';
          ball.slot = 'magazine';
          ball.magazineIndex = this.magazine.length;
          this.magazine.push(ball.id);
          // Cadder: pollen passes 14..20 mm from the colour sensor; count one only when
          // the configured threshold (30..40 mm GUESS) is above that reading.
          if (t.intake.sensorThresholdMm >= 17) {
            this.sensorColorTimer = t.intake.sensorDelayS;
            this.sensorColorKind = ball.kind;
          } else {
            this.sensorColorTimer = 0;
            this.sensorColorKind = null;
          }
          this.intakeInTransit = null;
          const cnt = this.magazine.length + (this.chamberBall !== null ? 1 : 0);
          this.addEvent(cnt > t.intake.maxBalls ? 'warn' : 'info', 'intake', `Pollen sensor: ${labelKind(ball.kind)} loaded — robot now holds ${cnt} (max ${t.intake.maxBalls}).`);
        }
      }
    }
    void px0; void py0; void ph0;
  }

  // ------------------------------------------------------------------
  //  Gate + shooter feed
  // ------------------------------------------------------------------
  private stepGateAndFeed(dt: number, transferCmd: number): void {
    const r = this.robot;
    const t = this.t;
    const gateOpen = r.servos.gate.pos >= t.gate.feedOpenThreshold;
    if (gateOpen && !this.gatePrevOpen) {
      this.addEvent('info', 'gate', `Gate opened (${t.gate.openDeg.toFixed(0)}° plate; servo pos ${r.servos.gate.pos.toFixed(2)}).`);
    } else if (!gateOpen && this.gatePrevOpen) {
      this.addEvent('info', 'gate', 'Gate closed.');
    }
    this.gatePrevOpen = gateOpen;
    this.feedTimer = Math.max(0, this.feedTimer - dt);
    const transferRun = transferCmd > 0.25;

    if (this.chamberJammed) {
      this.chamberJamTimer -= dt;
      if (this.chamberJamTimer <= 0) {
        this.chamberJammed = false;
        this.addEvent('good', 'shooter', 'Shooter jam cleared.');
      }
      return;
    }
    // Gate open but transfer motor stopped: R4/R5 squeeze/hold the stack, nothing feeds.
    if (gateOpen && !transferRun && this.magazine.length > 0 && !this.gateOpenStoppedWarned) {
      this.gateOpenStoppedWarned = true;
      this.addEvent('info', 'gate', 'Gate open, transfer stopped: pollen is squeezed between R4/R5 and will not feed until the transfer motor runs.');
    }
    if (!gateOpen || transferRun) this.gateOpenStoppedWarned = false;
    // No separate chamber: all pollen waits on the ramp until the gate opens AND the
    // transfer motor advances the first pollen through the deck hole toward the kicker.
    if (this.chamberBall === null && gateOpen && transferRun && this.magazine.length > 0 && this.feedTimer <= 0) {
      const id = this.magazine.shift()!;
      for (let i = 0; i < this.magazine.length; i++) this.ballById.get(this.magazine[i])!.magazineIndex = i;
      const b = this.ballById.get(id)!;
      b.state = 'robot';
      b.slot = 'chamber';
      b.magazineIndex = undefined;
      this.chamberBall = id;
      this.chamberTimer = t.shooter.feedDelayS;
      this.feedTimer = t.shooter.feedIntervalS;
      this.kickerStuck = false;
      this.kickerStuckAnnounced = false;
    }
    if (this.chamberBall !== null) {
      // Once the ball passes the gate it travels down to the kicker even if the gate closes
      // behind it. The kicker is belted to the launch wheel at half speed and only turns
      // when the launch motors turn, so with a stopped wheel the ball waits at the kicker.
      this.chamberTimer -= dt;
      const b = this.ballById.get(this.chamberBall)!;
      if (this.chamberTimer <= 0) {
        const mL = r.motors.shootL;
        const mR = r.motors.shootR;
        const rpmL = mL.speed * mL.direction;
        const rpmR = mR.speed * mR.direction;
        const avg = (rpmL + rpmR) / 2;
        const diff = (rpmL - rpmR) / 2;
        const minRpm = t.shooter.minLaunchRpm;
        const hoodAngle = hoodPosToAngle(r.servos.hood.pos, t);
        const hoodRad = hoodAngle * DEG;
        const muzzleYaw = r.heading + r.turretAngleRad;
        const dirX = Math.cos(muzzleYaw);
        const dirY = Math.sin(muzzleYaw);
        // Cadder CAD exit geometry: ahead = 70.5*sin(hood), height = 349 - 70.5*cos(hood) mm.
        const muzzleF = t.turret.axisFwdM + t.shooter.exitRadiusM * Math.sin(hoodRad);
        const mx = r.x + dirX * muzzleF - dirY * t.turret.axisLeftM;
        const my = r.y + dirY * muzzleF + dirX * t.turret.axisLeftM;
        const mz = t.shooter.exitAxleHeightM - t.shooter.exitRadiusM * Math.cos(hoodRad);
        if (avg >= minRpm) {
          // launch using the planner-style flywheel/hood squeeze model
          const kindModel = b.kind === 'pollen' ? 'pollen' : 'nectar';
          const sm = shooterModel(kindModel, t);
          const mismatch = avg > 1 ? Math.abs(diff) / avg : 0;
          const dip = sm.dip;
          // Ball leaves at kv * Rc * (wheel speed after the ball takes its share of energy):
          // exit = avg * (1 - dip) * kv * Rc * 2pi/60 = avg * vPerRpm.
          // planner error model ("19 shots in 20 within ±"): each error is uniform inside ±e/2
          const eSh = t.shooter;
          const hoodErrDeg = (this.rng() * 2 - 1) * eSh.eHoodDeg * 0.5;
          const yawErrDeg = (this.rng() * 2 - 1) * eSh.eHeadDeg * 0.5;
          const rpmErr = (this.rng() * 2 - 1) * eSh.eRpm * 0.5;
          const spdScale = 1 + (this.rng() * 2 - 1) * eSh.eSpdPct * 0.005;
          const exit = Math.max(0.3, (avg + rpmErr) * sm.vPerRpm * (1 - 0.22 * clamp(mismatch, 0, 1)) * spdScale);
          const elev = (hoodAngle + hoodErrDeg + mismatch * 6 * Math.sign(diff || 1)) * DEG;
          const yawErr = yawErrDeg * DEG + mismatch * 0.16 * Math.sign(diff || 1);
          const yaw = muzzleYaw + yawErr;
          b.state = 'free';
          b.slot = undefined;
          b.x = mx;
          b.y = my;
          b.z = mz;
          // robot velocity is carried into the shot (full horizontal velocity at the muzzle)
          const rvx = r.vx - r.omega * (my - r.y);
          const rvy = r.vy + r.omega * (mx - r.x);
          b.vx = Math.cos(yaw) * Math.cos(elev) * exit + rvx;
          b.vy = Math.sin(yaw) * Math.cos(elev) * exit + rvy;
          b.vz = Math.sin(elev) * exit;
          const [swx, swy, swz] = launchSpin(sm, exit, yaw);
          b.wx = swx;
          b.wy = swy;
          b.wz = swz;
          b.launchT = this.time;
          b.trail = [];
          b.bounceAnnounced = false;
          this.shotsFired++;
          this.lastShot = { t: this.time, rpm: avg, speed: exit, angleDeg: hoodAngle, kind: b.kind };
          // ---- shot log: distance and aim error against the middle of our raised CELL ----
          const ownUp = this.hiveSolids.up[this.alliance];
          const openTW = 6.2 * IN; // planner aims 6.2 in up the opening plane from its lip
          const aimX = ownUp.M0[0] + ownUp.wH[0] * openTW;
          const aimY = ownUp.M0[1] + ownUp.wH[1] * openTW;
          const toTargetX = aimX - mx;
          const toTargetY = aimY - my;
          const targetYaw = Math.atan2(toTargetY, toTargetX);
          const departYaw = Math.atan2(b.vy, b.vx);
          let predictedChance: number | null = null;
          try {
            const planned = shotChanceForLaunch(
              this.t,
              {
                kind: b.kind === 'pollen' ? 'pollen' : 'nectar',
                mx,
                my,
                mz,
                yaw: muzzleYaw,
                hoodDeg: hoodAngle,
                rpm: avg,
                mismatch,
                diffSign: Math.sign(diff || 1),
                rvx,
                rvy,
              },
              ownUp
            );
            if (planned.samples > 0) predictedChance = planned.chance;
          } catch {
            predictedChance = null;
          }
          const shotRec: ShotRecord = {
            id: this.nextShotId++,
            run: this.runIndex,
            ballId: b.id,
            t: this.mode === 'match' ? this.matchElapsed : this.time,
            launchSimT: this.time,
            phase: this.mode === 'sandbox' ? 'sandbox' : this.phase,
            kind: b.kind,
            targetHive: this.alliance,
            distanceM: Math.hypot(toTargetX, toTargetY),
            rpm: avg,
            hoodDeg: hoodAngle,
            speedMps: exit,
            aimErrorDeg: wrapDeg((departYaw - targetYaw) * RAD),
            yawScatterDeg: yawErrDeg,
            hoodScatterDeg: hoodErrDeg,
            rpmScatter: rpmErr,
            speedScatterPct: (spdScale - 1) * 100,
            robotSpeedMps: Math.hypot(r.vx, r.vy),
            predictedChance,
            outcome: 'PENDING',
            landedHive: null,
            flightTimeS: null,
          };
          b.launchId = shotRec.id;
          this.shotLog.push(shotRec);
          this.shotById.set(shotRec.id, shotRec);
          this.pendingShots.add(shotRec);
          if (this.shotLog.length > 2000) {
            const old = this.shotLog.shift()!;
            this.shotById.delete(old.id);
            this.pendingShots.delete(old);
          }
          this.chamberBall = null;
          // each ball takes a share `dip` of the flywheel speed; the velocity PID brings it back
          r.motors.shootL.speed *= 1 - dip;
          r.motors.shootR.speed *= 1 - dip;
          this.kickerStuck = false;
          this.kickerStuckAnnounced = false;
          this.addEvent('info', 'shooter', `LAUNCH ${labelKind(b.kind)} @ ${avg.toFixed(0)} RPM (kicker ${Math.round(avg * t.shooter.kickerRatio)} RPM), hood ${hoodAngle.toFixed(0)}°, exit ${exit.toFixed(2)} m/s, spin ${Math.round((sm.roll * exit) / sm.re)} rpm`);
        } else {
          // Launch wheel not spinning (or below launch minimum): the belted kicker is stopped
          // (or too slow), so pollen stops at the kicker. It blocks the throat until the
          // launch wheel spins up — no random dribble/jam is invented here.
          this.kickerStuck = true;
          if (!this.kickerStuckAnnounced) {
            this.kickerStuckAnnounced = true;
            this.addEvent('warn', 'shooter', `Pollen stuck at kicker: launch wheel is at ${avg.toFixed(0)} RPM (need ≥ ${minRpm}). Spin up the shooter to launch it; the gate/transfer cannot feed past it.`);
          }
          this.chamberTimer = 0;
        }
      }
    }
  }

  // ------------------------------------------------------------------
  //  Flower arm (low ramp blade) — slides under the FLOWER pollen and drops it on the tile
  // ------------------------------------------------------------------
  private stepFlowerArm(dt: number): void {
    const r = this.robot;
    const t = this.t;
    const fa = t.flowerArm;
    const pos = r.servos.flower.pos;
    const armDown = pos >= fa.scoopPos - 0.08;
    if (!armDown) {
      this.scoopTimer = Math.max(0, this.scoopTimer - dt * 2);
      this.flowerTargetId = null;
      this.flowerBladeStick = false;
      return;
    }
    const cos = Math.cos(r.heading);
    const sin = Math.sin(r.heading);
    let target: string | null = null;
    let bestErr = 1e9;
    for (const f of field.flowers) {
      const dx = f.x - r.x;
      const dy = f.y - r.y;
      const lf = dx * cos + dy * sin;
      const ll = -dx * sin + dy * cos;
      // Blade tip is 165 mm ahead of the front roller; the 50 mm blade must reach the flower's
      // back posts (cadder: front-to-back nearly all the way in). Side tolerance ~40 mm GUESS.
      const inDepth = lf >= fa.scoopReachM - fa.bladeDepthM - 0.05 && lf <= fa.scoopReachM + 0.045;
      const inLateral = Math.abs(ll) <= fa.sideToleranceM; // GUESS tunable, unknown until tested
      if (!inDepth || !inLateral) continue;
      const err = Math.abs(ll) + Math.abs(lf - fa.scoopReachM) * 0.4;
      if (err < bestErr) {
        bestErr = err;
        target = f.id;
      }
    }
    if (!target) {
      this.scoopTimer = Math.max(0, this.scoopTimer - dt * 2);
      this.flowerTargetId = null;
      this.flowerBladeStick = false;
      return;
    }
    if (this.flowerTargetId !== target) {
      this.flowerTargetId = target;
      this.scoopTimer = 0;
      // Failure mode from cadder: blade can occasionally stick on friction / a back post and
      // bring no pollen out until the driver backs off and re-approaches.
      this.flowerBladeStick = this.rng() < fa.bladeStickProbability;
      if (this.flowerBladeStick) {
        this.addEvent('warn', 'flower-arm', 'Flower blade stuck on the back posts — no pollen stripped. Back off and re-approach.');
      }
    }
    if (this.flowerBladeStick) return;
    const list = this.flowers[target];
    if (list.length === 0) return;
    const bottom = this.ballById.get(list[0])!;
    if (bottom.kind !== 'pollen') return; // NECTAR blocks the bottom retrieval path; pollen only
    this.scoopTimer += dt;
    if (this.scoopTimer >= fa.scoopTimePerBallS) {
      this.scoopTimer = 0;
      list.shift();
      bottom.flowerId = undefined;
      const f = field.flowers.find((x) => x.id === target)!;
      // Drops through the bottom opening onto the tile between flower and the robot front;
      // intake must be running to catch it. Free physics carries it from here.
      const dropOff = 0.064;
      bottom.state = 'free';
      bottom.slot = undefined;
      bottom.magazineIndex = undefined;
      bottom.x = f.x + f.nx * dropOff;
      bottom.y = f.y + f.ny * dropOff;
      bottom.z = bottom.r + 0.002;
      const rollV = 0.16 + this.rng() * 0.10;
      bottom.vx = f.nx * rollV + r.vx * 0.25;
      bottom.vy = f.ny * rollV + r.vy * 0.25;
      bottom.vz = 0.04;
      bottom.wx = 0;
      bottom.wy = 0;
      bottom.wz = 0;
      this.addEvent('info', 'flower-arm', `Flower blade lifted 1 pollen out of the ${f.id} FLOWER (${list.length} remain). It drops on the tile; intake catches it.`);
    }
  }

  // ------------------------------------------------------------------
  //  Ball physics
  // ------------------------------------------------------------------
  private stepBalls(dt: number): void {
    const t = this.t;
    const H = FIELD_WALL_HALF;
    const g = GRAVITY * t.shooter.gravityScale;
    const sub = 4;
    const h = dt / sub;
    const freeBalls = this.balls.filter((b) => b.state === 'free');
    for (const b of freeBalls) {
      const aero = ballAero(b.kind === 'pollen' ? 'pollen' : 'nectar', t);
      for (let s = 0; s < sub; s++) {
        const prevX = b.x;
        const prevY = b.y;
        const prevZ = b.z;
        const airborne = b.z > b.r + 1e-4 || b.vz > 0.001;
        if (airborne) {
          // midpoint integration: gravity + quadratic drag + spin lift (HIVE Shot Planner model)
          aeroAccel(aero, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz, g, this.aeroAccBuf);
          const hvx = b.vx + 0.5 * h * this.aeroAccBuf.ax;
          const hvy = b.vy + 0.5 * h * this.aeroAccBuf.ay;
          const hvz = b.vz + 0.5 * h * this.aeroAccBuf.az;
          aeroAccel(aero, hvx, hvy, hvz, b.wx, b.wy, b.wz, g, this.aeroAccBuf);
          b.x += h * hvx;
          b.y += h * hvy;
          b.z += h * hvz;
          b.vx += h * this.aeroAccBuf.ax;
          b.vy += h * this.aeroAccBuf.ay;
          b.vz += h * this.aeroAccBuf.az;
        } else {
          // rolling on tile floor
          b.z = b.r;
          b.wx *= 0.85;
          b.wy *= 0.85;
          b.wz *= 0.85;
          const sp = Math.hypot(b.vx, b.vy);
          if (sp > 1e-4) {
            const dec = 1.6 * h;
            const f = Math.max(0, sp - dec) / sp;
            b.vx *= f;
            b.vy *= f;
          } else {
            b.vx = 0;
            b.vy = 0;
          }
          b.vz = 0;
          b.x += b.vx * h;
          b.y += b.vy * h;
        }
        if (b.z < b.r) {
          b.z = b.r;
          if (b.vz < -0.35) {
            b.vz = -b.vz * t.shooter.restitution;
            b.vx *= 0.9;
            b.vy *= 0.9;
          } else {
            b.vz = 0;
          }
        }
        // perimeter walls (12 in high — high arcs can clear the wall)
        if (b.z - b.r < WALL_HEIGHT) {
          if (b.x > H - b.r) {
            b.x = H - b.r;
            b.vx = -Math.abs(b.vx) * 0.55;
          } else if (b.x < -H + b.r) {
            b.x = -H + b.r;
            b.vx = Math.abs(b.vx) * 0.55;
          }
          if (b.y > H - b.r) {
            b.y = H - b.r;
            b.vy = -Math.abs(b.vy) * 0.55;
          } else if (b.y < -H + b.r) {
            b.y = -H + b.r;
            b.vy = Math.abs(b.vy) * 0.55;
          }
        }
        // flower cage catch / collision
        for (const f of field.flowers) {
          const dx = b.x - f.x;
          const dy = b.y - f.y;
          const dist = Math.hypot(dx, dy);
          // entering top opening
          if (b.vz < 0 && prevZ >= f.topZ && b.z < f.topZ && dist <= f.catchRadius(b)) {
            this.ballIntoFlower(b, f.id);
            break;
          }
          if (b.state !== 'free') break;
          // Bottom retrieval opening: pollen dropped/lifted out of the FLOWER must be able to
          // sit and roll on the tile on the field side of the cage (cadder flower arm path).
          const fieldward = dx * f.nx + dy * f.ny;
          if (b.z < field.flowerBottomHeightM + 0.015 && fieldward > -0.06) continue;
          // side/ring collision with cage (below top)
          if (b.z < f.topZ + 0.01 && dist < 0.068 + b.r) {
            if (b.z > f.topZ - 0.06 && dist <= f.catchRadius(b)) {
              // just above opening rim; allow to drop
            } else {
              const push = 0.068 + b.r - dist;
              const nx = dist > 1e-5 ? dx / dist : f.nx;
              const ny = dist > 1e-5 ? dy / dist : f.ny;
              b.x += nx * push;
              b.y += ny * push;
              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                b.vx -= 1.35 * vn * nx;
                b.vy -= 1.35 * vn * ny;
              }
            }
          }
        }
        if (b.state !== 'free') break;
        // Raised CELL opening: a ball crossing the tilted opening plane inward and clearing
        // the rim/insets is captured (HIVE Shot Planner geometry, Section 9).
        if (b.state === 'free') {
          for (const color of ['red', 'blue'] as Alliance[]) {
            const hive = this.hives[color];
            if (hive.tipping) continue;
            const up = this.hiveSolids.up[color];
            const f0 = (prevX - up.M0[0]) * up.nH[0] + (prevY - up.M0[1]) * up.nH[1] + (prevZ - up.M0[2]) * up.nH[2];
            const f1 = (b.x - up.M0[0]) * up.nH[0] + (b.y - up.M0[1]) * up.nH[1] + (b.z - up.M0[2]) * up.nH[2];
            if (f0 > 0 && f1 <= 0) {
              const spd = Math.hypot(b.vx, b.vy, b.vz) || 1;
              const dx = b.vx / spd;
              const dy = b.vy / spd;
              const dz = b.vz / spd;
              const inward = dx * up.nH[0] + dy * up.nH[1] + dz * up.nH[2];
              if (inward <= -0.12) {
                const f = f0 / (f0 - f1);
                const cx = prevX + (b.x - prevX) * f;
                const cy = prevY + (b.y - prevY) * f;
                const cz = prevZ + (b.z - prevZ) * f;
                if (openingMargin(up, cx, cy, cz, dx, dy, dz, b.r) >= 0) {
                  b.x = cx;
                  b.y = cy;
                  b.z = cz;
                  this.ballIntoCell(b, color, hive.upSide);
                  break;
                }
              }
            }
          }
        }
        if (b.state !== 'free') break;
        // HIVE solids: both CELL prisms (pentagon cross-section, tilted 30 deg), the raised
        // CELL's rim (opening is a hole), the hub tubes and frame tubes.
        {
          for (let iter = 0; iter < 2; iter++) {
            let touched = false;
            for (const cell of this.hiveSolids.cells) {
              if (this.hives[cell.hive].tipping) continue;
              const d = cellDistance(this.hiveSolids, cell, b.x, b.y, b.z, this.solidNormal) - b.r;
              if (d < 0) {
                b.x -= d * this.solidNormal.x;
                b.y -= d * this.solidNormal.y;
                b.z -= d * this.solidNormal.z;
                const imp = bounceBall(b, this.solidNormal.x, this.solidNormal.y, this.solidNormal.z, b.r, t.shooter.restitution, t.shooter.friction);
                if (imp > 0.5 && !b.bounceAnnounced) {
                  b.bounceAnnounced = true;
                  this.addEvent('info', 'hive', 'Ball bounced off the CELL wall / rim.');
                }
                touched = true;
              }
            }
            const dtb = tubeDistance(this.hiveSolids.tubes, b.x, b.y, b.z, this.solidNormal) - b.r;
            if (dtb < 0) {
              b.x -= dtb * this.solidNormal.x;
              b.y -= dtb * this.solidNormal.y;
              b.z -= dtb * this.solidNormal.z;
              const imp = bounceBall(b, this.solidNormal.x, this.solidNormal.y, this.solidNormal.z, b.r, t.shooter.restitution, t.shooter.friction);
              if (imp > 0.5 && !b.bounceAnnounced) {
                b.bounceAnnounced = true;
                this.addEvent('info', 'hive', 'Ball bounced off the HIVE frame tube.');
              }
              touched = true;
            }
            if (!touched) break;
          }
        }
        // robot collision (bulldozing / bouncing off chassis)
        const r = this.robot;
        if (b.z < t.robot.bodyHeightM + b.r && b.z > -0.5) {
          const cos = Math.cos(r.heading);
          const sin = Math.sin(r.heading);
          const dx = b.x - r.x;
          const dy = b.y - r.y;
          const lf = dx * cos + dy * sin;
          const ll = -dx * sin + dy * cos;
          const front = t.robot.bodyFrontM;
          const rear = t.robot.bodyRearM;
          const hw = t.robot.bodyHalfWidthM + b.r;
          if (lf > rear - b.r && lf < front + b.r && Math.abs(ll) < hw) {
            // find nearest face
            const penF = front + b.r - lf;
            const penR = lf - (rear - b.r);
            const penL = hw - Math.abs(ll);
            let nlx = 0;
            let nly = 0;
            let pen = 0;
            if (penF < penR && penF < penL) {
              nlx = 1; pen = penF;
            } else if (penR < penL) {
              nlx = -1; pen = penR;
            } else {
              nly = Math.sign(ll) || 1; pen = penL;
            }
            const nx = nlx * cos - nly * sin;
            const ny = nlx * sin + nly * cos;
            const rvx = r.vx - r.omega * dy;
            const rvy = r.vy + r.omega * dx;
            // if ball is slow on floor and robot is moving into it -> push (bulldoze)
            const relVn = (b.vx - rvx) * nx + (b.vy - rvy) * ny;
            if (relVn < 0) {
              const e = 0.28;
              b.vx -= (1 + e) * relVn * nx;
              b.vy -= (1 + e) * relVn * ny;
              b.vz = Math.max(b.vz, 0.15);
            }
            b.x += nx * pen;
            b.y += ny * pen;
          }
        }
        // Pushing a ball against a wall with the robot: re-seat it inside the perimeter and
        // kill the inward velocity so it squirts sideways along the wall instead of tunnelling.
        if (b.z - b.r < WALL_HEIGHT) {
          if (b.x > H - b.r) {
            b.x = H - b.r;
            if (b.vx > 0) b.vx = -b.vx * 0.35;
          } else if (b.x < -H + b.r) {
            b.x = -H + b.r;
            if (b.vx < 0) b.vx = -b.vx * 0.35;
          }
          if (b.y > H - b.r) {
            b.y = H - b.r;
            if (b.vy > 0) b.vy = -b.vy * 0.35;
          } else if (b.y < -H + b.r) {
            b.y = -H + b.r;
            if (b.vy < 0) b.vy = -b.vy * 0.35;
          }
        }
        if (b.z < b.r) {
          b.z = b.r;
          if (b.vz < 0) b.vz = 0;
        }
      }
      // record trail
      if (b.trail && t.view.showTrails) {
        if (b.trail.length === 0 || Math.hypot(b.x - b.trail[b.trail.length - 2], b.y - b.trail[b.trail.length - 1]) > 0.04) {
          b.trail.push(b.x, b.y, b.z);
          if (b.trail.length > 60) b.trail.splice(0, 3);
        }
      }
    }
  }

  /**
   * Physical ball motion inside the upward-facing CELL's pentagonal prism (world sim
   * coordinates). Balls keep their momentum on entry, feel gravity/drag/spin lift, bounce
   * with restitution + friction off the floor/back wall/side walls/sloped roof, collide with
   * each other inside the same CELL, and sleep once settled. A ball that rebounds all the way
   * back out through the opening plane becomes free again and drops out of the CELL count.
   */
  private stepCellBalls(dt: number): void {
    const t = this.t;
    const g = GRAVITY * t.shooter.gravityScale;
    const sub = 8;
    const h = dt / sub;
    const cellBalls = this.balls.filter((b) => b.state === 'cell' && b.hiveColor && b.cellSide);
    if (cellBalls.length === 0) return;
    const frames = new Map<string, CellFrame>();
    const getFrame = (b: Ball): CellFrame => {
      const key = `${b.hiveColor}:${b.cellSide}`;
      let f = frames.get(key);
      if (!f) {
        f = this.cellFrame(b.hiveColor!, b.cellSide!);
        frames.set(key, f);
      }
      return f;
    };
    for (const b of cellBalls) {
      if (b.cellSettled) continue;
      const frame = getFrame(b);
      const { ex, ey, ez, HX, HY, HZ, shoulder } = frame;
      const aero = ballAero(b.kind === 'pollen' ? 'pollen' : 'nectar', t);
      const roofK = (HY - shoulder) / HX;
      const invRoof = 1 / Math.sqrt(1 + roofK * roofK);
      let exited = false;
      for (let s = 0; s < sub && !exited; s++) {
        // midpoint flight integration in world coordinates (same aero model as free flight)
        aeroAccel(aero, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz, g, this.aeroAccBuf);
        const hvx = b.vx + 0.5 * h * this.aeroAccBuf.ax;
        const hvy = b.vy + 0.5 * h * this.aeroAccBuf.ay;
        const hvz = b.vz + 0.5 * h * this.aeroAccBuf.az;
        aeroAccel(aero, hvx, hvy, hvz, b.wx, b.wy, b.wz, g, this.aeroAccBuf);
        b.x += h * hvx;
        b.y += h * hvy;
        b.z += h * hvz;
        b.vx += h * this.aeroAccBuf.ax;
        b.vy += h * this.aeroAccBuf.ay;
        b.vz += h * this.aeroAccBuf.az;

        // transform into CELL-local frame (x across, y up the pentagon, z out of opening)
        let [lx, ly, lz] = cellWorldToLocal(frame, b.x, b.y, b.z);
        const sb = {
          vx: b.vx * ex[0] + b.vy * ex[1] + b.vz * ex[2],
          vy: b.vx * ey[0] + b.vy * ey[1] + b.vz * ey[2],
          vz: b.vx * ez[0] + b.vy * ez[1] + b.vz * ez[2],
          wx: b.wx * ex[0] + b.wy * ex[1] + b.wz * ex[2],
          wy: b.wx * ey[0] + b.wy * ey[1] + b.wz * ey[2],
          wz: b.wx * ez[0] + b.wy * ez[1] + b.wz * ez[2],
        };
        const rest = t.shooter.restitution;
        const mu = t.shooter.friction;
        let impact = 0;
        let hitLabel = '';
        for (let iter = 0; iter < 3; iter++) {
          let hit = false;
          // floor (-y)
          const minY = -HY + b.r;
          if (ly < minY) {
            ly = minY;
            const imp = bounceBall(sb, 0, 1, 0, b.r, rest, mu);
            if (imp > impact) {
              impact = imp;
              hitLabel = 'floor';
            }
            hit = true;
          }
          // back wall (-z)
          const minZ = -HZ + b.r;
          if (lz < minZ) {
            lz = minZ;
            const imp = bounceBall(sb, 0, 0, 1, b.r, rest, mu);
            if (imp > impact) {
              impact = imp;
              hitLabel = 'back wall';
            }
            hit = true;
          }
          // side walls (+/-x)
          const minX = -HX + b.r;
          const maxX = HX - b.r;
          if (lx < minX) {
            lx = minX;
            const imp = bounceBall(sb, 1, 0, 0, b.r, rest, mu);
            if (imp > impact) {
              impact = imp;
              hitLabel = 'side wall';
            }
            hit = true;
          } else if (lx > maxX) {
            lx = maxX;
            const imp = bounceBall(sb, -1, 0, 0, b.r, rest, mu);
            if (imp > impact) {
              impact = imp;
              hitLabel = 'side wall';
            }
            hit = true;
          }
          // sloped roof (pentagon: shoulder at +/-HX rising to peak at x=0)
          const ax = Math.min(Math.abs(lx), HX);
          const roofY = shoulder + (1 - ax / HX) * (HY - shoulder);
          const sgn = lx >= 0 ? 1 : -1;
          const d = (ly - roofY) * invRoof;
          if (d > -b.r) {
            const pen = d + b.r;
            const nx = -sgn * roofK * invRoof;
            const ny = -invRoof;
            lx += nx * pen;
            ly += ny * pen;
            const imp = bounceBall(sb, nx, ny, 0, b.r, rest, mu);
            if (imp > impact) {
              impact = imp;
              hitLabel = 'roof';
            }
            hit = true;
          }
          if (!hit) break;
        }

        // If it rebounds back through the open mouth, it is no longer in the CELL.
        if (lz > HZ + 0.001 && sb.vz > 0) {
          const [wx, wy, wz] = cellLocalToWorld(frame, lx, ly, lz);
          b.x = wx;
          b.y = wy;
          b.z = wz;
          b.vx = sb.vx * ex[0] + sb.vy * ey[0] + sb.vz * ez[0];
          b.vy = sb.vx * ex[1] + sb.vy * ey[1] + sb.vz * ez[1];
          b.vz = sb.vx * ex[2] + sb.vy * ey[2] + sb.vz * ez[2];
          b.wx = sb.wx * ex[0] + sb.wy * ey[0] + sb.wz * ez[0];
          b.wy = sb.wx * ex[1] + sb.wy * ey[1] + sb.wz * ez[1];
          b.wz = sb.wx * ex[2] + sb.wy * ey[2] + sb.wz * ez[2];
          const color = b.hiveColor!;
          const side = b.cellSide!;
          b.state = 'free';
          b.hiveColor = undefined;
          b.cellSide = undefined;
          b.cellSettled = false;
          b.cellRestT = 0;
          b.staged = false;
          b.trail = [];
          const hstate = this.hives[color];
          hstate.upCellBalls = hstate.upCellBalls.filter((id) => id !== b.id);
          if (b.launchId !== undefined) {
            const rec = this.shotById.get(b.launchId);
            if (rec && (rec.outcome === 'SCORED' || rec.outcome === 'WRONG_CELL')) {
              rec.outcome = 'BOUNCED_OUT';
              rec.flightTimeS = Math.max(0, this.time - rec.launchSimT);
            }
          }
          this.addEvent('info', 'hive', `${labelKind(b.kind)} bounced back out of the ${color.toUpperCase()} HIVE ${side} CELL opening.`);
          exited = true;
          break;
        }

        // write resolved position / velocities / spin back to world coordinates
        const [wx, wy, wz] = cellLocalToWorld(frame, lx, ly, lz);
        b.x = wx;
        b.y = wy;
        b.z = wz;
        b.vx = sb.vx * ex[0] + sb.vy * ey[0] + sb.vz * ez[0];
        b.vy = sb.vx * ex[1] + sb.vy * ey[1] + sb.vz * ez[1];
        b.vz = sb.vx * ex[2] + sb.vy * ey[2] + sb.vz * ez[2];
        b.wx = sb.wx * ex[0] + sb.wy * ey[0] + sb.wz * ez[0];
        b.wy = sb.wx * ex[1] + sb.wy * ey[1] + sb.wz * ez[1];
        b.wz = sb.wx * ex[2] + sb.wy * ey[2] + sb.wz * ez[2];

        if (impact > 0.45 && !b.bounceAnnounced) {
          b.bounceAnnounced = true;
          this.addEvent('info', 'hive', `Ball bounced off the CELL ${hitLabel || 'wall'} and stayed in the ${(b.hiveColor ?? 'red').toUpperCase()} HIVE.`);
        }

        // settle / sleep once genuinely slow for a short time (works on the floor, back wall,
        // or stacked on other balls), not just because it is momentarily at an apex
        const speed = Math.hypot(sb.vx, sb.vy, sb.vz);
        if (speed < 0.11) {
          b.cellRestT = (b.cellRestT ?? 0) + h;
        } else {
          b.cellRestT = 0;
        }
        if (speed < 0.08 && (b.cellRestT ?? 0) > 0.09) {
          b.vx = 0;
          b.vy = 0;
          b.vz = 0;
          b.wx = 0;
          b.wy = 0;
          b.wz = 0;
          b.cellSettled = true;
          b.cellRestT = 0;
          break;
        }
      }
      // trail inside the CELL (shows the real entry / bounce path when trails are enabled)
      if (b.state === 'cell' && b.trail && t.view.showTrails) {
        const n = b.trail.length;
        if (n === 0 || Math.hypot(b.x - b.trail[n - 3], b.y - b.trail[n - 2], b.z - b.trail[n - 1]) > 0.03) {
          b.trail.push(b.x, b.y, b.z);
          if (b.trail.length > 60) b.trail.splice(0, 3);
        }
      }
    }
  }

  private stageBallIntoContainer(b: Ball, state: BallState): void {
    b.state = state;
    b.vx = b.vy = b.vz = 0;
    b.trail = undefined;
  }

  private ballIntoFlower(b: Ball, flowerId: string): void {
    this.stageBallIntoContainer(b, 'flower');
    b.flowerId = flowerId;
    b.z = 0.05;
    const f = field.flowers.find((x) => x.id === flowerId)!;
    b.x = f.x;
    b.y = f.y;
    const list = this.flowers[flowerId];
    list.push(b.id);
    const idx = list.length - 1;
    const kindLabel = labelKind(b.kind);
    this.addEvent(b.kind === 'pollen' ? 'info' : 'good', 'flower', `${kindLabel} entered FLOWER ${flowerId} top opening (${list.length} in flower).`);
    // G410: NECTAR may not enter the FLOWER scoring volume until the last 60 seconds of
    // the MATCH. MAJOR FOUL per NECTAR (no cooldown suppression — each NECTAR is its own foul).
    if (b.kind !== 'pollen' && this.mode === 'match' && this.matchTimeLeft > this.t.game.nectarUnlockMinS + 1e-6) {
      this.addFoul('G410', 'NECTAR entered into a FLOWER with more than 60 s remaining — MAJOR FOUL', 'major', 0);
    }
    void idx;
  }

  private ballIntoCell(b: Ball, color: Alliance, side: 'near' | 'far'): void {
    const hive = this.hives[color];
    // Keep the ball's real arrival position, velocity and spin: inside the CELL it stays a
    // dynamically simulated body that bounces off the pentagonal walls / rim and settles.
    b.state = 'cell';
    b.hiveColor = color;
    b.cellSide = side;
    b.cellSettled = false;
    b.cellRestT = 0;
    b.bounceAnnounced = false;
    b.trail = [];
    if (b.launchId !== undefined) {
      const rec = this.shotById.get(b.launchId);
      if (rec) this.resolveShot(rec, color === this.alliance ? 'SCORED' : 'WRONG_CELL', color);
    }
    const frame = this.cellFrame(color, side);
    b.x -= frame.ez[0] * 0.002;
    b.y -= frame.ez[1] * 0.002;
    b.z -= frame.ez[2] * 0.002;
    hive.upCellBalls.push(b.id);
    const g = this.t.game;
    const byWeight = g.tipRule === 'weight';
    // Every element sitting in the upward CELL counts — including the 3 NECTAR staged there
    // at field setup (manual §10.3.1, calibration: 2P+3N = 173.7 g < 187 g, 3P+3N = 198.7 g >= 187 g).
    const weight = hive.upCellBalls.reduce((acc, id) => {
      const bb = this.ballById.get(id)!;
      return acc + (byWeight ? bb.mass * 1000 : bb.kind === 'pollen' ? 1 : 1.5);
    }, 0);
    const need = byWeight ? g.tipGrams : g.hiveTipThreshold;
    const unit = byWeight ? ' g' : '';
    const stagedNote = hive.upCellBalls.some((id) => this.ballById.get(id)?.staged) ? ' incl. staged NECTAR' : '';
    this.addEvent('info', 'hive', `${labelKind(b.kind)} launched into ${color.toUpperCase()} HIVE upward CELL (${weight.toFixed(1)}${unit}${stagedNote} / ${need}${unit} to tip).`);
    if (weight >= need - 1e-6 && !hive.tipping) {
      this.startTip(color);
    }
  }

  startTip(color: Alliance): void {
    const hive = this.hives[color];
    if (hive.tipping) return;
    hive.tipping = true;
    hive.tipT = 0;
    hive.animFrom = hive.upSide;
    hive.tipPeriod = 'none';
    this.addEvent('info', 'hive', `${color.toUpperCase()} HIVE pushed past balance — tipping…`);
    // Spill the old upward-cell contents as the HIVE rotates (they must fall to the TILE
    // before a robot may collect them per G409). Scoring of the TIP itself happens when the
    // HIVE reaches the opposite stable state (10.5.1). Preserve each ball's simulated
    // position/momentum so the spill is continuous with the interior bounce physics.
    const frame = this.cellFrame(color, hive.upSide);
    const spilled = [...hive.upCellBalls];
    hive.upCellBalls = [];
    for (const id of spilled) {
      const b = this.ballById.get(id)!;
      b.state = 'free';
      b.hiveColor = undefined;
      b.cellSide = undefined;
      b.cellSettled = false;
      b.cellRestT = 0;
      b.staged = false;
      // fling the balls out of the opening as the CELL rotates over
      const kick = 0.45 + this.rng() * 0.3;
      const lat = (this.rng() - 0.5) * 0.55;
      b.vx += frame.ez[0] * kick + frame.ex[0] * lat;
      b.vy += frame.ez[1] * kick + frame.ex[1] * lat;
      b.vz += frame.ez[2] * kick + 0.12 + this.rng() * 0.18;
      b.trail = [];
    }
  }

  /** G408: a robot may not CONTROL the opponent's NECTAR (push/herd it with the chassis). */
  private stepG408Control(dt: number): void {
    if (this.mode !== 'match') return;
    this.g408ControlCooldown = Math.max(0, this.g408ControlCooldown - dt);
    const r = this.robot;
    const enemyKind: BallKind = this.alliance === 'red' ? 'nectarBlue' : 'nectarRed';
    const cos = Math.cos(r.heading);
    const sin = Math.sin(r.heading);
    const speed = Math.hypot(r.vx, r.vy);
    let controlling = false;
    if (speed > 0.12) {
      for (const b of this.balls) {
        if (b.kind !== enemyKind || b.state !== 'free') continue;
        const dx = b.x - r.x;
        const dy = b.y - r.y;
        const lf = dx * cos + dy * sin;
        const ll = -dx * sin + dy * cos;
        const front = this.t.robot.bodyFrontM + b.r + 0.02;
        const rear = this.t.robot.bodyRearM - b.r - 0.02;
        const hw = this.t.robot.bodyHalfWidthM + b.r + 0.02;
        if (lf <= rear || lf >= front || Math.abs(ll) >= hw) continue;
        const d = Math.hypot(dx, dy) || 1;
        // Only count contact where the robot is moving into/pushing the ball (herding).
        if ((r.vx * dx + r.vy * dy) / d > 0.1) {
          controlling = true;
          break;
        }
      }
    }
    if (!controlling) {
      this.g408ControlT = 0;
      return;
    }
    this.g408ControlT += dt;
    if (this.g408ControlT < 0.5 || this.g408ControlCooldown > 0) return;
    this.g408ControlT = 0;
    this.g408ControlCooldown = 1.5;
    if (!this.g408Warned) {
      this.g408Warned = true;
      this.addEvent('warn', 'rule', "G408 VERBAL WARNING: robot is controlling the opponent's NECTAR. Do not push or herd opponent NECTAR.");
    } else if (!this.g408Repeat) {
      this.g408Repeat = true;
      this.addEvent('warn', 'rule', "G408 REPEATED control of opponent NECTAR — YELLOW CARD if STRATEGIC.");
    }
  }

  private stepBallBall(): void {
    const active = this.balls.filter((b) => b.state === 'free' || b.state === 'cell');
    const n = active.length;
    for (let i = 0; i < n; i++) {
      const a = active[i];
      for (let j = i + 1; j < n; j++) {
        const b = active[j];
        const bothCell = a.state === 'cell' && b.state === 'cell';
        if (a.state !== b.state && !bothCell) continue;
        if (bothCell && (a.hiveColor !== b.hiveColor || a.cellSide !== b.cellSide)) continue;
        const dx = b.x - a.x;
        if (Math.abs(dx) > a.r + b.r) continue;
        const dy = b.y - a.y;
        if (Math.abs(dy) > a.r + b.r) continue;
        const dz = b.z - a.z;
        if (Math.abs(dz) > a.r + b.r) continue;
        const d2 = dx * dx + dy * dy + dz * dz;
        const rr = a.r + b.r;
        if (d2 >= rr * rr || d2 < 1e-10) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const nz = dz / d;
        const pen = rr - d;
        const ma = a.mass;
        const mb = b.mass;
        const wa = mb / (ma + mb);
        const wb = ma / (ma + mb);
        a.x -= nx * pen * wa;
        a.y -= ny * pen * wa;
        a.z -= nz * pen * wa;
        b.x += nx * pen * wb;
        b.y += ny * pen * wb;
        b.z += nz * pen * wb;
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const rvz = b.vz - a.vz;
        const vn = rvx * nx + rvy * ny + rvz * nz;
        if (bothCell) {
          // A real incoming collision wakes sleeping CELL balls so the pile re-settles. Ignore
          // resting overlaps / micro-jitter between neighbours, and do NOT wake a ball just
          // because its neighbour settled at a different moment (that loops forever and
          // leaves the whole pile permanently 'unsettled' after a HIVE tip).
          const relSpeed = Math.hypot(rvx, rvy, rvz);
          if (pen > 0.01 || relSpeed > 0.10) {
            a.cellSettled = false;
            b.cellSettled = false;
            a.cellRestT = 0;
            b.cellRestT = 0;
          }
        }
        if (vn < 0) {
          const e = 0.35;
          const jimp = (-(1 + e) * vn) / (1 / ma + 1 / mb);
          a.vx -= (jimp * nx) / ma;
          a.vy -= (jimp * ny) / ma;
          a.vz -= (jimp * nz) / ma;
          b.vx += (jimp * nx) / mb;
          b.vy += (jimp * ny) / mb;
          b.vz += (jimp * nz) / mb;
        }
      }
    }
  }

  private updateCarriedBalls(): void {
    const r = this.robot;
    const cos = Math.cos(r.heading);
    const sin = Math.sin(r.heading);
    // magazine balls line up from front of ramp toward rear
    for (let i = 0; i < this.magazine.length; i++) {
      const b = this.ballById.get(this.magazine[i])!;
      b.magazineIndex = i;
      const lf = 0.02 + i * 0.062;
      const ll = 0.0;
      const p = rampPoint(i, this.t);
      b.x = r.x + p.lf * cos - p.ll * sin;
      b.y = r.y + p.lf * sin + p.ll * cos;
      b.z = p.z;
    }
    if (this.chamberBall !== null) {
      const b = this.ballById.get(this.chamberBall)!;
      const p = rampPoint(-1, this.t);
      b.x = r.x + p.lf * cos - p.ll * sin;
      b.y = r.y + p.lf * sin + p.ll * cos;
      b.z = p.z;
    }
    if (this.intakeInTransit) {
      const b = this.ballById.get(this.intakeInTransit.ballId)!;
      if (b.state === 'robot') b.slot = 'transit';
    }
    void cos;
  }

  // ------------------------------------------------------------------
  //  Sensors
  // ------------------------------------------------------------------
  private stepSensors(dt: number, px0: number, py0: number, ph0: number): void {
    const r = this.robot;
    const t = this.t;
    const s = t.sensors;

    // ---- Color sensor ----
    if (this.sensorColorTimer > 0 && this.sensorColorKind) {
      const k = this.sensorColorKind;
      if (k === 'pollen') {
        this.colorReading = { active: true, kind: k, r: 0.58, g: 0.52, b: 0.08, alpha: 0.92, distanceCm: 1.7 };
      } else if (k === 'nectarRed') {
        this.colorReading = { active: true, kind: k, r: 0.72, g: 0.1, b: 0.12, alpha: 0.95, distanceCm: 1.7 };
      } else {
        this.colorReading = { active: true, kind: k, r: 0.12, g: 0.22, b: 0.74, alpha: 0.95, distanceCm: 1.7 };
      }
    } else {
      this.colorReading = { active: false, kind: null, r: 0.03, g: 0.035, b: 0.04, alpha: 0.1, distanceCm: 8 };
    }

    // ---- IMU drift ----
    if (t.failures.odometryRealistic) {
      this.imuDriftDeg += s.imuDriftDegPerS * dt + gauss(this.rng) * s.imuNoiseDeg * Math.sqrt(dt) * 0.4;
    }

    // ---- Pinpoint odometry ----
    const dxw = r.x - px0;
    const dyw = r.y - py0;
    const dth = wrapPi(r.heading - ph0);
    const dist = Math.hypot(dxw, dyw);
    if (!t.failures.odometryRealistic || !s.pinpointEnabled) {
      // perfect dead reckoning (pod wheels still track perfectly)
      const c = Math.cos(ph0);
      const sn = Math.sin(ph0);
      const dlf = dxw * c + dyw * sn;
      const dll = -dxw * sn + dyw * c;
      this.integrateOdom(dlf, dll, dth, 0);
    } else {
      let scale = 1;
      // wheel slip reduces odometry accuracy
      const slip = r.wheelSlipRate;
      if (slip > 0.25) scale -= clamp(0.16 * slip, 0, 0.3);
      if (this.time - r.lastImpact < 0.12) scale -= 0.2;
      // sag: lateral acceleration causes pod wheel hop
      const lat = Math.abs(r.axLocalFwd);
      void lat;
      const noise = dist * s.odomNoisePerM * gauss(this.rng) * 10;
      const c = Math.cos(ph0);
      const sn = Math.sin(ph0);
      let dlf = dxw * c + dyw * sn;
      let dll = -dxw * sn + dyw * c;
      dlf *= scale;
      dll *= scale;
      dlf += noise * 0.5;
      dll += noise * 0.5;
      this.integrateOdom(dlf, dll, dth, 0);
    }
    // heading from IMU (with drift)
    this.odom.headingDeg = wrapDeg(r.heading * RAD + (t.failures.odometryRealistic ? this.imuDriftDeg : 0));

    // ---- Limelight ----
    this.stepLimelight(dt);
  }

  private integrateOdom(dlf: number, dll: number, dth: number, _extra: number): void {
    const h = this.odom.headingDeg * DEG;
    const c = Math.cos(h);
    const sn = Math.sin(h);
    // robot-local (fwd,left) -> field (x right, y away)
    const dx = dlf * c - dll * sn;
    const dy = dlf * sn + dll * c;
    this.odom.x += dx / IN;
    this.odom.y += dy / IN;
    this.odom.headingDeg = wrapDeg(this.odom.headingDeg + dth * RAD);
  }

  setPinpoint(xIn: number, yIn: number, headingDeg: number): void {
    this.odom.x = xIn;
    this.odom.y = yIn;
    this.odom.headingDeg = headingDeg;
  }

  private stepLimelight(dt: number): void {
    const r = this.robot;
    const t = this.t;
    const s = t.sensors;
    let reading: LimelightReading = { tv: 0, tx: 0, ty: 0, ta: 0, tid: 0, dist: 0, targetKind: 'none', hiveColor: 'none' };
    // Programmer sheet: the flower arm blocks the turret-mounted Limelight when it is all the
    // way UP. Lowering to DRIVE (73 deg) or DOWN clears the view; threshold sits between them.
    const fa = t.flowerArm;
    const armFrac = clamp(
      (r.servos.flower.pos - fa.stowedPos) / Math.max(1e-4, fa.scoopPos - fa.stowedPos),
      0,
      1
    );
    const armDeg = fa.upAngleDeg + (fa.downAngleDeg - fa.upAngleDeg) * armFrac;
    const armBlocksCamera = armDeg > 76.5;
    if (!s.llDisabled && !armBlocksCamera) {
      // camera pose
      const camYaw = r.heading + (s.cameraOnTurret ? r.turretAngleRad : 0);
      const axisX = r.x + Math.cos(r.heading) * t.turret.axisFwdM - Math.sin(r.heading) * t.turret.axisLeftM;
      const axisY = r.y + Math.sin(r.heading) * t.turret.axisFwdM + Math.cos(r.heading) * t.turret.axisLeftM;
      const camX = s.cameraOnTurret ? axisX + Math.cos(camYaw) * s.cameraFwdM - Math.sin(camYaw) * s.cameraLeftM : r.x + Math.cos(r.heading) * s.cameraFwdM - Math.sin(r.heading) * s.cameraLeftM;
      const camY = s.cameraOnTurret ? axisY + Math.sin(camYaw) * s.cameraFwdM + Math.cos(camYaw) * s.cameraLeftM : r.y + Math.sin(r.heading) * s.cameraFwdM + Math.cos(r.heading) * s.cameraLeftM;
      const camZ = s.cameraHeightM;
      // candidate AprilTag clusters on the bottoms of all 4 cells (CAD cluster centres,
      // rotated rigidly with the HIVE pivot just like the rendered GLB)
      let bestScore = -1;
      let best: LimelightReading | null = null;
      let decoy: LimelightReading | null = null;
      let decoyScore = -Infinity;
      const flipAngle = (color: Alliance) => (color === 'red' ? 1 : -1) * (Math.PI / 3);
      const restUp = (color: Alliance): 'near' | 'far' => (color === 'red' ? 'near' : 'far');
      for (const color of ['red', 'blue'] as Alliance[]) {
        const hive = this.hives[color];
        const lift = this.hiveLift(color);
        // current pivot rotation: 0 at rest pose, +-60 deg when tipped, smoothly interpolated while tipping
        const targetAngle = (side: 'near' | 'far') => (side === restUp(color) ? 0 : flipAngle(color));
        let pivotAngle = targetAngle(hive.upSide);
        if (hive.tipping) {
          const frac = clamp(hive.tipT / 0.45, 0, 1);
          const smooth = frac * frac * (3 - 2 * frac);
          const from = targetAngle(hive.upSide);
          const to = targetAngle(hive.upSide === 'near' ? 'far' : 'near');
          pivotAngle = from + (to - from) * smooth;
        }
        const ca = Math.cos(pivotAngle);
        const sa = Math.sin(pivotAngle);
        for (const side of ['near', 'far'] as const) {
          const isUp = side === hive.upSide;
          const cluster = TAG_CLUSTER_THREE[color][side];
          // three.js: rotate pivot-local (x, y, z) about the x axis, then add pivot world pos;
          // convert to sim coordinates (x, -z_three, y_three).
          const y3 = cluster[1] * ca - cluster[2] * sa;
          const z3 = cluster[1] * sa + cluster[2] * ca;
          const tx0 = hive.x + cluster[0];
          const ty0 = -z3;
          const tagZ = field.hive.pivotHeightM + lift + y3;
          const dx = tx0 - camX;
          const dy = ty0 - camY;
          const dz = tagZ - camZ;
          const horiz = Math.hypot(dx, dy);
          const range = Math.hypot(horiz, dz);
          if (range > s.llMaxRangeM || range < 0.15) continue;
          const bearing = wrapPi(Math.atan2(dy, dx) - camYaw);
          const txDeg = -bearing * RAD; // + = target to the right
          const elevDeg = Math.atan2(dz, horiz) * RAD;
          const tyDeg = elevDeg - s.cameraPitchDeg; // + = above camera axis
          const inFov = Math.abs(txDeg) <= s.llFovHdeg / 2 && Math.abs(tyDeg) <= s.llFovVdeg / 2;
          const ta = clamp((0.25 / (range * range)) * 100 * 0.6, 0.05, 25);
          const ids = side === 'far' ? hive.def.tagUpFar : hive.def.tagUpNear;
          // report the tag closest to the centre of the 4-tag cluster
          const id = ids.reduce((bestId, cand) => (Math.abs(cand - (ids[0] + 1.5)) < Math.abs(bestId - (ids[0] + 1.5)) ? cand : bestId), ids[0]);
          const candReading: LimelightReading = { tv: 1, tx: txDeg, ty: tyDeg, ta, tid: id, dist: range, targetKind: side, hiveColor: color };
          // Simulated Limelight pipeline is tuned to our alliance's raised CELL tags only.
          // Realistic-mode wrong-CELL detections can instead pick another CELL cluster
          // (opponent CELL or our lower CELL); prefer one inside the FOV, otherwise fall
          // back to the least off-axis decoy so a wrong-CELL misdetection can still occur.
          if (!(isUp && color === this.alliance)) {
            const decScore = inFov ? 1e6 + ta : -(Math.abs(txDeg) + Math.abs(tyDeg));
            if (decScore > decoyScore) {
              decoyScore = decScore;
              decoy = candReading;
            }
            continue;
          }
          if (!inFov) continue;
          const score = ta;
          if (score > bestScore) {
            bestScore = score;
            best = candReading;
          }
        }
      }
      if (best) {
        reading = best;
        if (t.failures.limelightRealistic) {
          const misreadId = (r0: LimelightReading): number => {
            const h = this.hives[r0.hiveColor as Alliance];
            const ids = r0.targetKind === 'far' ? h.def.tagUpFar : h.def.tagUpNear;
            const others = ids.filter((x) => x !== r0.tid);
            return others.length ? others[Math.floor(this.rng() * others.length) % others.length] : r0.tid;
          };
          if (this.llGlitchT > 0) {
            this.llGlitchT -= dt;
            if (this.llGlitchMode === 'wrong-cell' && decoy) {
              reading = { ...decoy };
            } else if (this.llGlitchMode === 'misread') {
              reading = { ...reading, tid: this.llGlitchTid || misreadId(reading) };
            }
            if (this.llGlitchT <= 0) {
              this.llGlitchMode = 'none';
              this.llGlitchTid = 0;
            }
          } else if (this.llDropoutT <= 0) {
            const rDrop = 1 - Math.exp(-Math.max(0, s.llDropoutRatePerS) * dt);
            const rCell = 1 - Math.exp(-Math.max(0, s.llWrongCellRatePerS) * dt);
            const rMis = 1 - Math.exp(-Math.max(0, s.llMisreadRatePerS) * dt);
            const roll = this.rng();
            if (roll < rDrop) {
              this.llDropoutT = Math.max(0.02, s.llDropoutS * (0.7 + 0.6 * this.rng()));
            } else if (roll < rDrop + rCell && decoy) {
              this.llGlitchMode = 'wrong-cell';
              this.llGlitchT = Math.max(0.02, s.llGlitchHoldS);
              reading = { ...decoy };
            } else if (roll < rDrop + rCell + rMis) {
              this.llGlitchMode = 'misread';
              this.llGlitchT = Math.max(0.02, s.llGlitchHoldS);
              this.llGlitchTid = misreadId(reading);
              reading = { ...reading, tid: this.llGlitchTid };
            }
          }
          if (this.llDropoutT > 0) {
            this.llDropoutT -= dt;
            reading = { ...reading, tv: 0 };
            if (this.llDropoutT <= 0) this.llDropoutT = 0;
          } else if (reading.tv) {
            reading.tx += gauss(this.rng) * s.llBearingNoiseDeg;
            reading.ty += gauss(this.rng) * s.llBearingNoiseDeg;
            reading.dist = Math.max(0.2, reading.dist + gauss(this.rng) * s.llDistNoiseM);
          }
          // occlusion if robot is right under the hive? skip
        }
      } else if (t.failures.limelightRealistic) {
        if (this.llGlitchT > 0) this.llGlitchT = Math.max(0, this.llGlitchT - dt);
        if (this.llDropoutT > 0) this.llDropoutT = Math.max(0, this.llDropoutT - dt);
        if (this.llGlitchT <= 0) {
          this.llGlitchMode = 'none';
          this.llGlitchTid = 0;
        }
      }
      if (!t.failures.limelightRealistic) {
        this.llDropoutT = 0;
        this.llGlitchT = 0;
        this.llGlitchMode = 'none';
        this.llGlitchTid = 0;
      }
    }
    // latency buffer
    this.llBuffer.push({ t: this.time, reading });
    if (this.llBuffer.length > 40) this.llBuffer.shift();
    const targetT = this.time - (t.failures.limelightRealistic ? s.llLatencyS : 0);
    let delayed = reading;
    for (let i = this.llBuffer.length - 1; i >= 0; i--) {
      if (this.llBuffer[i].t <= targetT) {
        delayed = this.llBuffer[i].reading;
        break;
      }
    }
    // optional internal target smoothing (Limelight "LL filter")
    const a = t.failures.limelightRealistic ? clamp(s.llTargetSmoothing, 0, 0.95) : 0;
    if (delayed.tv) {
      if (this.llFilter.tv && this.llFilter.id === delayed.tid) {
        this.llFilter.tx = this.llFilter.tx * a + delayed.tx * (1 - a);
        this.llFilter.ty = this.llFilter.ty * a + delayed.ty * (1 - a);
        this.llFilter.dist = this.llFilter.dist * a + delayed.dist * (1 - a);
      } else {
        this.llFilter.tx = delayed.tx;
        this.llFilter.ty = delayed.ty;
        this.llFilter.dist = delayed.dist;
      }
      this.llFilter.tv = 1;
      this.llFilter.id = delayed.tid;
      this.ll = { ...delayed, tx: this.llFilter.tx, ty: this.llFilter.ty, dist: this.llFilter.dist };
    } else {
      this.llFilter.tv = 0;
      this.llFilter.id = -1;
      this.ll = { ...delayed, tv: 0 };
    }
    void dt;
  }

  // ------------------------------------------------------------------
  //  Nectar entry by human player
  // ------------------------------------------------------------------
  nectarAllowedReason(): { ok: boolean; reason: string } {
    const own = this.alliance;
    if (this.mode === 'match' && this.phase === 'ended') return { ok: false, reason: 'Match is over — no more NECTAR may be entered.' };
    if (this.nectarInArea[own] <= 0) return { ok: false, reason: 'No NECTAR left in your ALLIANCE AREA.' };
    if (this.mode === 'sandbox') return { ok: true, reason: 'Sandbox — enter NECTAR freely.' };
    const remaining = this.matchTimeLeft;
    if (this.phase === 'teleop' && remaining <= this.t.game.nectarUnlockMinS + 1e-6) {
      return { ok: true, reason: 'Last 60 s — all remaining NECTAR may be entered.' };
    }
    const tipsThisMatch = this.hives[this.alliance].tipCount;
    const unlockedTotal = Math.min(5, tipsThisMatch);
    if (this.nectarEntered < unlockedTotal) {
      return { ok: true, reason: `Unlocked by HIVE TIP (${this.nectarEntered}/${unlockedTotal} entered).` };
    }
    return { ok: false, reason: 'Locked: enter 1 NECTAR per HIVE TIP, or wait until 60 s remain.' };
  }

  enterNectar(): boolean {
    const chk = this.nectarAllowedReason();
    if (!chk.ok) return false;
    const own = this.alliance;
    const kind: BallKind = own === 'red' ? 'nectarRed' : 'nectarBlue';
    const z = field.loadingZones[own];
    const p = ballProps(kind, this.t);
    const x = (z.x0 + z.x1) / 2 + (this.rng() - 0.5) * 0.08;
    const y = (z.y0 + z.y1) / 2 + (this.rng() - 0.5) * 0.25;
    // Take one of the NECTAR actually staged in the artifact tray and drop it into the
    // LOADING ZONE (visual + physical consistency with the CAD field setup).
    const trayBall = this.balls.find((bb) => bb.kind === kind && bb.state === 'tray');
    let b: Ball;
    if (trayBall) {
      b = trayBall;
      b.state = 'free';
      b.trayColor = undefined;
      b.x = x;
      b.y = y;
      b.z = p.r + 0.02;
      b.vx = b.vy = b.vz = 0;
      b.wx = b.wy = b.wz = 0;
      b.trail = [];
    } else {
      b = this.addBall(kind, x, y, p.r + 0.02);
    }
    b.vz = 0;
    this.nectarInArea[own]--;
    this.nectarEntered++;
    this.addEvent('info', 'nectar', `Human player entered a ${own.toUpperCase()} NECTAR into the ${own.toUpperCase()} LOADING ZONE.`);
    return true;
  }

  // ------------------------------------------------------------------
  //  Fouls / scoring
  // ------------------------------------------------------------------
  addFoul(rule: string, desc: string, type: 'minor' | 'major', cooldownS = 1.5): void {
    if (this.mode !== 'match') {
      this.addEvent('warn', 'rule', `${rule}: ${desc} (sandbox — no penalty)`);
      return;
    }
    const now = this.matchElapsed;
    if (cooldownS > 0) {
      if (this.foulCooldown[rule] !== undefined && now - this.foulCooldown[rule] < cooldownS) return;
      this.foulCooldown[rule] = now;
    }
    const points = type === 'major' ? 20 : 5;
    this.fouls.push({ t: now, rule, desc, type, points });
    this.addEvent('error', 'foul', `${rule} ${type.toUpperCase()} FOUL (+${points} to opponent): ${desc}`);
  }

  computeScore(): ScoreBreakdown {
    const own = this.alliance;
    const enemy: Alliance = own === 'red' ? 'blue' : 'red';
    // live/final flower & cell & garden
    const flowerScores: FlowerScore[] = [];
    let flowerOwnedTotal = 0;
    let flowerBottomTotal = 0;
    for (const f of field.flowers) {
      const list = this.flowers[f.id];
      const heights = flowerStackHeights(list.map((id) => this.ballById.get(id)?.r ?? 0));
      let pollen = 0;
      let ownNec = 0;
      let enemyNec = 0;
      let qualifying = 0;
      let owner: Alliance | null = null;
      let bottomNectar: Alliance | null = null;
      for (let i = 0; i < list.length; i++) {
        const b = this.ballById.get(list[i]);
        if (!b) continue;
        // §10.5.2: a POLLEN/NECTAR scores when at least partially inside the FLOWER
        // scoring volume between the middle ring and the top ring.
        const z = heights[i] ?? b.r;
        const inVolume = z + b.r > field.flowerScoringBottomM + 1e-6 && z - b.r < f.topZ - 1e-6;
        if (!inVolume) continue;
        qualifying++;
        if (b.kind === 'pollen') pollen++;
        else {
          const col: Alliance = b.kind === 'nectarRed' ? 'red' : 'blue';
          if (col === own) ownNec++;
          else enemyNec++;
          // list order is bottom -> top: last qualifying NECTAR is top-most (owner),
          // first qualifying NECTAR is bottom-most (bottom NECTAR bonus).
          owner = col;
          if (bottomNectar === null) bottomNectar = col;
        }
      }
      const balls = qualifying;
      const ownedPoints = owner === own ? balls * 2 : 0;
      const bottomBonus = bottomNectar === own ? 5 : 0;
      flowerOwnedTotal += ownedPoints;
      flowerBottomTotal += bottomBonus;
      flowerScores.push({ id: f.id, balls, pollen, nectarOwn: ownNec, nectarEnemy: enemyNec, owner, bottomNectar, ownedPoints, bottomBonus });
    }
    const hive = this.hives[own];
    // Per TU15 §10.5.1: any POLLEN and/or NECTAR left in an upward-facing CELL at the end
    // of the MATCH earns 2 pts each (includes the 3 NECTAR staged in the cell at setup;
    // tipping the HIVE spills them and resets the new up-cell to empty).
    const cellCount = hive.upCellBalls.filter((id) => this.ballById.get(id)?.state === 'cell').length;
    const cellPts = cellCount * 2;
    // §10.5.3 GARDEN: POLLEN or NECTAR of either alliance at least partially in our GARDEN
    // zone (1 pt each); infinitely tall so robot-carried elements in the zone also count.
    const gr = field.gardens[own];
    let gardenCount = 0;
    for (const b of this.balls) {
      if (b.state !== 'free' && b.state !== 'robot') continue;
      if (rectOverlapsCircle(gr, b.x, b.y, b.r)) gardenCount++;
    }
    const gardenPts = gardenCount * 1;
    const autoLeave = this.awards.autoLeave ? 3 : 0;
    const autoPark = this.awards.autoPark ? 5 : 0;
    const telePark = this.awards.teleopPark ? 5 : 0;
    const autoTip = this.awards.tipAuto;
    const teleTip = this.awards.tipTeleop;
    const autoTotal = autoLeave + autoPark + autoTip;
    const teleTotal = telePark + teleTip + cellPts + flowerOwnedTotal + flowerBottomTotal + gardenPts;
    const foulPoints = this.fouls.reduce((a, f) => a + f.points, 0);
    const tipsTotal = this.hives[own].tipCount;
    const leavePark = autoLeave + autoPark + telePark;
    const rp = {
      swarm: leavePark >= 16,
      pollinator1: tipsTotal >= 4,
      pollinator2: tipsTotal >= 7,
      swarmProgress: leavePark,
      tipsProgress: tipsTotal,
    };
    void enemy;
    return {
      auto: { leave: autoLeave, park: autoPark, tip: autoTip, total: autoTotal },
      teleop: { park: telePark, tip: teleTip, cell: cellPts, flowerOwned: flowerOwnedTotal, flowerBottom: flowerBottomTotal, garden: gardenPts, total: teleTotal },
      flowers: flowerScores,
      cellCount,
      gardenCount,
      fouls: [...this.fouls],
      foulPointsToOpponent: foulPoints,
      matchTotal: autoTotal + teleTotal,
      tipsTotal,
      leaveParkPoints: leavePark,
      rp,
    };
  }

  // ------------------------------------------------------------------
  //  Sandbox helpers
  // ------------------------------------------------------------------
  spawnFreeBall(kind: BallKind, x: number, y: number, z?: number, vx = 0, vy = 0, vz = 0): Ball {
    const p = ballProps(kind, this.t);
    const b = this.addBall(kind, x, y, z ?? p.r + 0.01, 'free');
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.trail = [];
    return b;
  }

  /** Spawn a ball just in front of the robot (sandbox spawn button). */
  spawnBallInFront(kind: BallKind): Ball {
    const r = this.robot;
    const x = r.x + Math.cos(r.heading) * 0.42;
    const y = r.y + Math.sin(r.heading) * 0.42;
    const b = this.spawnFreeBall(kind, clamp(x, -FIELD_WALL_HALF + 0.08, FIELD_WALL_HALF - 0.08), clamp(y, -FIELD_WALL_HALF + 0.08, FIELD_WALL_HALF - 0.08));
    this.addEvent('info', 'sandbox', `Spawned ${labelKind(kind)} in front of the robot.`);
    return b;
  }

  /** Put n fresh balls directly into the robot magazine (sandbox, bypasses intake). */
  sandboxLoadMagazine(kind: BallKind, n: number): void {
    const r = this.robot;
    for (let i = 0; i < n; i++) {
      const b = this.addBall(kind, r.x, r.y, 0.2, 'robot');
      b.slot = 'magazine';
      b.magazineIndex = this.magazine.length;
      this.magazine.push(b.id);
    }
    this.sensorColorTimer = this.t.intake.sensorDelayS;
    this.sensorColorKind = kind;
    this.addEvent('info', 'sandbox', `Loaded ${n} × ${labelKind(kind)} into magazine (held: ${this.magazine.length + (this.chamberBall !== null ? 1 : 0)}).`);
  }

  sandboxClearMagazine(): void {
    const ids = [...this.magazine, ...(this.chamberBall !== null ? [this.chamberBall] : []), ...(this.intakeInTransit ? [this.intakeInTransit.ballId] : [])];
    this.balls = this.balls.filter((b) => !ids.includes(b.id));
    for (const id of ids) this.ballById.delete(id);
    this.magazine = [];
    this.chamberBall = null;
    this.intakeInTransit = null;
    this.addEvent('info', 'sandbox', 'Magazine cleared.');
  }

  sandboxClearFieldBalls(): void {
    const keep = this.balls.filter((b) => b.state !== 'free');
    this.balls = keep;
    this.ballById.clear();
    for (const b of keep) this.ballById.set(b.id, b);
    this.addEvent('info', 'sandbox', 'Loose balls cleared from the field.');
  }

  teleportRobot(x: number, y: number, headingDeg: number): void {
    const r = this.robot;
    r.x = x;
    r.y = y;
    r.heading = headingDeg * DEG;
    r.vx = r.vy = r.omega = 0;
    r.touchingWall = false;
    this.odom.x = x / IN;
    this.odom.y = y / IN;
    this.odom.headingDeg = wrapDeg(headingDeg);
    this.imuDriftDeg = 0;
    this.prevPose = { x, y, heading: headingDeg * DEG };
    this.addEvent('info', 'sandbox', `Robot teleported to (${(x / IN).toFixed(1)} in, ${(y / IN).toFixed(1)} in, ${headingDeg.toFixed(0)}°).`);
  }

  /** Clear all logged shots and match summaries (UI "Clear log"). */
  clearLog(): void {
    this.shotLog = [];
    this.matchLog = [];
    this.shotById.clear();
    this.pendingShots.clear();
  }

  clearFaults(): void {
    const r = this.robot;
    r.servos.turret.fault = false;
    r.servos.turret.faultWarned = false;
    r.servos.turret.stallTimer = 0;
    r.servos.turret.stopContact = false;
    r.servos.turret.stopSide = null;
    r.brownout = false;
    r.batteryV = this.t.robot.nominalVoltage;
    this.intakeJam = false;
    this.chamberJammed = false;
    this.intakeInTransit = null;
    this.intakeUnjamTimer = 0;
    this.addEvent('good', 'sandbox', 'All faults cleared (turret servo, jams, battery).');
  }
}

export function labelKind(k: BallKind): string {
  return k === 'pollen' ? 'POLLEN' : k === 'nectarRed' ? 'RED NECTAR' : 'BLUE NECTAR';
}

/** approximate ball position inside robot magazine/ramp for visuals (robot local) */
export function rampPoint(index: number, t: Tunables): { lf: number; ll: number; z: number } {
  // chamber: inside the turret throat just above the funnel / between the feed guides
  if (index < 0) return { lf: t.turret.axisFwdM + 0.016, ll: 0, z: 0.298 };
  // All 4 pollen wait in one line on the ramp before the gate (no separate chamber).
  // Cadder CAD packed positions relative to front roller at 199 mm ahead of drive centre:
  // #1 next to shoot 239 behind (lf -40, z 189), #2 201 (lf -2, z 129),
  // #3 144 (lf 55, z 86), #4 sensor 77 (lf 122, z 62), #5 overcapacity 11 (lf 188, z 36) mm.
  const slots: Array<[number, number]> = [
    [-0.040, 0.189],
    [-0.002, 0.129],
    [0.055, 0.086],
    [0.122, 0.062],
    [0.188, 0.036],
    [0.254, 0.020],
  ];
  const s = slots[Math.max(0, Math.min(slots.length - 1, index))];
  return { lf: s[0], ll: 0, z: s[1] };
}
