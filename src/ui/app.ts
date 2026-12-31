// DOM UI: Driver Station, match HUD, telemetry/robot/events, code editor, tuning/failures,
// sandbox tools, virtual controller, results screen and modals.
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { java } from '@codemirror/lang-java';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { DriverStation, OpModeInfo, SourceFile, CompileResult } from '../runtime/ftc/runtime';
import { Tunables, defaultTunables, cloneTunables, hoodPosToAngle, gatePosToDeg, Alliance, IN, PEDRO_HALF_IN } from '../sim/config';
import { field, startsFor } from '../sim/field';
import { formatClock, clamp } from '../sim/math';
import { BallKind, World } from '../sim/world';
import { SimView, ViewFlags } from '../render/view';
import { InputManager, summarizeInput } from './input';
import { AudioManager } from './audio';
import { plannerShotChance } from '../sim/plannerChance';
import { shotLogToCSV, matchLogToCSV, shotStats, shotCalibration } from '../sim/shotLog';
import { runAllScenarios } from '../sim/scenarios';
import { RULES_INTERPRETATIONS, RULES_NOT_SIMULATED } from '../sim/rules';

const STORAGE_KEY = 'biobuzz-sim-sources-v5';
const STORAGE_TUNING = 'biobuzz-sim-tuning-v4';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function keyOf(fileId: string, className: string): string {
  return `${fileId}::${className}`;
}

interface TuneItem {
  path: string;
  label: string;
  kind?: 'number' | 'select' | 'check';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: [string, string][];
}

const TUNE_GROUPS: { title: string; items: TuneItem[] }[] = [
  {
    title: 'Drivetrain',
    items: [
      { path: 'robot.massKg', label: 'Robot mass', min: 6, max: 16, step: 0.1, unit: 'kg' },
      { path: 'robot.freeWheelRpm', label: 'Drive wheel free speed', min: 250, max: 600, step: 5, unit: 'rpm' },
      { path: 'robot.stallTorqueNm', label: 'Wheel stall torque', min: 0.8, max: 4, step: 0.05, unit: 'N·m' },
      { path: 'robot.tractionCoeff', label: 'Tire traction µ', min: 0.4, max: 1.5, step: 0.01 },
      { path: 'robot.lateralGrip', label: 'Mecanum lateral grip', min: 0.2, max: 1.2, step: 0.01 },
      { path: 'robot.rollerEfficiency', label: 'Roller efficiency', min: 0.5, max: 1.0, step: 0.01 },
    ],
  },
  {
    title: 'Intake',
    items: [
      { path: 'intake.maxBalls', label: 'Max held elements (rule cap)', min: 1, max: 6, step: 1 },
      { path: 'intake.intakeTimeS', label: 'Intake pull time', min: 0.08, max: 0.6, step: 0.01, unit: 's' },
      { path: 'intake.captureFwdM', label: 'Intake mouth ahead of centre', min: 0.15, max: 0.36, step: 0.005, unit: 'm' },
      { path: 'intake.frontRollerAheadM', label: 'Front roller R1 ahead of centre', min: 0.12, max: 0.28, step: 0.001, unit: 'm' },
      { path: 'intake.pathWidthM', label: 'Intake opening width (pollen-only)', min: 0.06, max: 0.12, step: 0.001, unit: 'm' },
      { path: 'intake.sensorThresholdMm', label: 'Colour sensor threshold (GUESS 30-40; pollen 14-20 mm)', min: 10, max: 80, step: 1, unit: 'mm' },
      { path: 'intake.captureHalfWidthM', label: 'Intake capture half-width', min: 0.08, max: 0.24, step: 0.005, unit: 'm' },
    ],
  },
  {
    title: 'Planner — Shooter details',
    items: [
      { path: 'shooter.flywheelDiameterM', label: 'Wheel size', min: 0.06, max: 0.15, step: 0.001, unit: 'm' },
      { path: 'shooter.motorPreset', label: 'Motor', kind: 'select', options: [['custom', 'Custom (values below)'], ['gobilda', 'goBILDA 6000 rpm'], ['rev', 'REV HD Hex 6000 rpm']] },
      { path: 'shooter.motorFreeRpm', label: 'Motor free speed (custom)', min: 2500, max: 7000, step: 50, unit: 'rpm' },
      { path: 'shooter.motorStallTorqueNm', label: 'Motor stall torque (custom)', min: 0.05, max: 0.6, step: 0.01, unit: 'N·m' },
      { path: 'shooter.motorCount', label: 'Motors on the wheel', min: 1, max: 4, step: 1 },
      { path: 'shooter.gearRatio', label: 'Wheel turns per motor turn', min: 0.2, max: 3, step: 0.05 },
      { path: 'shooter.flywheelInertia', label: 'Flywheel inertia', min: 0.00005, max: 0.002, step: 0.00001, unit: 'kg·m²' },
      { path: 'shooter.maxTargetRpm', label: 'Flywheel top speed (max target)', min: 500, max: 7000, step: 50, unit: 'rpm' },
      { path: 'shooter.grip', label: 'Ball grip (GUESS 0.6..1.0, cadder 0.8)', min: 0.6, max: 1.0, step: 0.005 },
      { path: 'shooter.secondWheelRatio', label: 'Second wheel speed (0 = plain hood)', min: -0.5, max: 2, step: 0.05 },
      { path: 'shooter.compressionM', label: 'Ball squeeze (2 mm strip ~3 mm)', min: 0, max: 0.012, step: 0.0005, unit: 'm' },
      { path: 'shooter.wheelShare', label: 'Squeeze share on wheel tread', min: 0, max: 1, step: 0.01 },
      { path: 'shooter.gripOnsetM', label: 'Squeeze at which slip stops', min: 0.0001, max: 0.01, step: 0.0002, unit: 'm' },
      { path: 'shooter.spinDir', label: 'Spin', kind: 'select', options: [['back', 'Backspin (wheel under ball)'], ['top', 'Topspin (wheel over ball)']] },
      { path: 'shooter.sagEnabled', label: 'Flywheel sags per ball (energy dip)', kind: 'check' },
      { path: 'shooter.recoverRateRpmPerS', label: 'Wheel recovery rate (0 = motor physics)', min: 0, max: 5000, step: 50, unit: 'rpm/s' },
      { path: 'shooter.launchAngleMinDeg', label: 'Lowest usable hood angle (CAD ~60; use 62)', min: 50, max: 88, step: 1, unit: '°' },
      { path: 'shooter.launchAngleMaxDeg', label: 'Highest usable hood angle', min: 50, max: 89, step: 1, unit: '°' },
      { path: 'shooter.exitAxleHeightM', label: 'Launch axle height above floor', min: 0.2, max: 0.55, step: 0.001, unit: 'm' },
      { path: 'shooter.exitRadiusM', label: 'Exit radius 70.5 mm (axle to exit)', min: 0.04, max: 0.12, step: 0.0005, unit: 'm' },
      { path: 'shooter.kickerRatio', label: 'Kicker wheel speed ratio (belt 1:2)', min: 0.1, max: 1, step: 0.05 },
      { path: 'turret.axisLeftM', label: 'Shooter left of centre', min: -0.2, max: 0.2, step: 0.005, unit: 'm' },
      { path: 'planner.ballKind', label: 'Planner ball', kind: 'select', options: [['pollen', 'POLLEN'], ['nectar', 'NECTAR'], ['both', 'Both (POLLEN / NECTAR)']] },
      { path: 'planner.hoodMode', label: 'Planner hood', kind: 'select', options: [['range', 'Moves (range)'], ['fixed', 'Fixed angle']] },
      { path: 'planner.hoodLoDeg', label: 'Planner lowest hood angle', min: 5, max: 88, step: 1, unit: '°' },
      { path: 'planner.hoodHiDeg', label: 'Planner highest hood angle', min: 5, max: 88, step: 1, unit: '°' },
      { path: 'planner.hoodAtDeg', label: 'Planner fixed hood angle', min: 5, max: 88, step: 1, unit: '°' },
      { path: 'planner.rpmMode', label: 'Planner flywheel', kind: 'select', options: [['range', 'Changes (range)'], ['fixed', 'One fixed speed']] },
      { path: 'planner.rpmTop', label: 'Planner top speed (0 = 97% motor)', min: 0, max: 7000, step: 50, unit: 'rpm' },
      { path: 'planner.rpmAt', label: 'Planner fixed speed', min: 300, max: 7000, step: 50, unit: 'rpm' },
      { path: 'shooter.minLaunchRpm', label: 'Min launch RPM (below = stuck at kicker)', min: 200, max: 2500, step: 50, unit: 'rpm' },
      { path: 'shooter.feedIntervalS', label: 'Feed interval (gate open + transfer)', min: 0.15, max: 0.8, step: 0.01, unit: 's' },
      { path: 'shooter.feedDelayS', label: 'Feed delay (gate -> launch wheel)', min: 0.03, max: 0.4, step: 0.01, unit: 's' },
      { path: 'shooter.spinUpBonusTorque', label: 'Spin-up feed-forward torque', min: 0, max: 0.5, step: 0.01, unit: 'N·m' },
    ],
  },
  {
    title: 'Planner — Ball and air',
    items: [
      { path: 'shooter.ballMassKg', label: 'POLLEN weight', min: 0.01, max: 0.09, step: 0.00001, unit: 'kg' },
      { path: 'shooter.ballRadiusM', label: 'POLLEN radius', min: 0.025, max: 0.057, step: 0.0005, unit: 'm' },
      { path: 'shooter.nectarMassKg', label: 'NECTAR weight', min: 0.02, max: 0.09, step: 0.00001, unit: 'kg' },
      { path: 'shooter.nectarRadiusM', label: 'NECTAR radius', min: 0.02, max: 0.06, step: 0.0005, unit: 'm' },
      { path: 'shooter.dragCd', label: 'Drag Cd', min: 0.1, max: 1.2, step: 0.01 },
      { path: 'shooter.liftCoef', label: 'Spin lift (topspin CL; cadder math ~0.10)', min: 0, max: 1, step: 0.01 },
      { path: 'shooter.airDensity', label: 'Air density', min: 0.8, max: 1.4, step: 0.01, unit: 'kg/m³' },
      { path: 'shooter.restitution', label: 'Bounce (cor)', min: 0, max: 0.95, step: 0.01 },
      { path: 'shooter.friction', label: 'Grip (mu)', min: 0, max: 1, step: 0.01 },
      { path: 'shooter.gravityScale', label: 'Gravity scale', min: 0.5, max: 2, step: 0.01 },
    ],
  },
  {
    title: 'Planner — How far off things get (± = 19 in 20)',
    items: [
      { path: 'shooter.eHoodDeg', label: 'Hood angle ±', min: 0, max: 5, step: 0.1, unit: '°' },
      { path: 'shooter.eHeadDeg', label: 'Aim ±', min: 0, max: 5, step: 0.1, unit: '°' },
      { path: 'shooter.eRpm', label: 'Flywheel speed ±', min: 0, max: 300, step: 5, unit: 'rpm' },
      { path: 'shooter.eSpdPct', label: 'Ball-to-ball ±', min: 0, max: 10, step: 0.5, unit: '%' },
      { path: 'shooter.eAeroPct', label: 'Drag and lift ± (chance estimate)', min: 0, max: 50, step: 1, unit: '%' },
      { path: 'planner.ePosIn', label: 'Robot position ±', min: 0, max: 6, step: 0.25, unit: 'in' },
      { path: 'planner.eFieldIn', label: 'HIVE position ±', min: 0, max: 2, step: 0.25, unit: 'in' },
    ],
  },
  {
    title: 'Planner — Moving while shooting, burst, match',
    items: [
      { path: 'planner.speedInS', label: 'Driving speed', min: 0, max: 100, step: 5, unit: 'in/s' },
      { path: 'planner.rotDegS', label: 'Turning speed (+ left)', min: -360, max: 360, step: 15, unit: '°/s' },
      { path: 'planner.lead', label: 'Robot aims ahead (lead)', kind: 'check' },
      { path: 'planner.dirMode', label: 'Direction from', kind: 'select', options: [['hive', 'HIVE'], ['field', 'Field']] },
      { path: 'planner.dirAngleDeg', label: 'Direction', min: 0, max: 360, step: 15, unit: '°' },
      { path: 'planner.eVelInS', label: 'Speed reading ±', min: 0, max: 15, step: 0.5, unit: 'in/s' },
      { path: 'planner.eRotDegS', label: 'Turn reading ±', min: 0, max: 30, step: 1, unit: '°/s' },
      { path: 'planner.eTimeMs', label: 'Release time ±', min: 0, max: 100, step: 5, unit: 'ms' },
      { path: 'planner.burstN', label: 'Balls in a row', min: 1, max: 4, step: 1 },
      { path: 'planner.burstGapS', label: 'Time between balls', min: 0, max: 2, step: 0.05, unit: 's' },
      { path: 'planner.robotSizeIn', label: 'Robot size (one side)', min: 10, max: 18, step: 0.5, unit: 'in' },
      { path: 'planner.reloadS', label: 'Match estimate: time to pick up balls', min: 0, max: 30, step: 0.5, unit: 's' },
      { path: 'planner.driveSpeedInS', label: 'Match estimate: average driving speed', min: 5, max: 120, step: 5, unit: 'in/s' },
    ],
  },
  {
    title: 'Planner — Field & HIVE',
    items: [
      { path: 'game.redUpSide', label: 'RED HIVE CELL up', kind: 'select', options: [['aud', 'Audience side'], ['far', 'Far side']] },
      { path: 'game.blueUpSide', label: 'BLUE HIVE CELL up', kind: 'select', options: [['aud', 'Audience side'], ['far', 'Far side']] },
      { path: 'game.redHiveLiftM', label: 'RED HIVE sits higher by', min: -0.15, max: 0.15, step: 0.005, unit: 'm' },
      { path: 'game.blueHiveLiftM', label: 'BLUE HIVE sits higher by', min: -0.15, max: 0.15, step: 0.005, unit: 'm' },
      { path: 'game.tipRule', label: 'HIVE TIP weight rule', kind: 'select', options: [['weight', 'Weight (187 g, planner)'], ['units', 'Legacy weight units']] },
      { path: 'game.tipGrams', label: 'HIVE TIP threshold (weight rule)', min: 100, max: 300, step: 1, unit: 'g' },
      { path: 'game.hiveTipThreshold', label: 'HIVE TIP threshold (legacy units)', min: 1, max: 12, step: 0.5 },
    ],
  },
  {
    title: 'Turret, Servos, Sensors',
    items: [
      { path: 'turret.minDeg', label: 'Turret right stop', min: -140, max: -40, step: 1, unit: '°' },
      { path: 'turret.maxDeg', label: 'Turret left stop', min: 100, max: 240, step: 1, unit: '°' },
      { path: 'turret.slewRateDegPerS', label: 'Turret slew rate', min: 120, max: 720, step: 10, unit: '°/s' },
      { path: 'turret.stallTimeToFaultS', label: 'Turret stall time to fault', min: 0.1, max: 2.5, step: 0.1, unit: 's' },
      { path: 'servos.hoodSlewPerS', label: 'Hood servo speed (~0.4 s full travel)', min: 0.5, max: 5, step: 0.05, unit: '/s' },
      { path: 'servos.gateSlewPerS', label: 'Gate servo speed (~0.12 s 0..40 deg)', min: 0.5, max: 10, step: 0.05, unit: '/s' },
      { path: 'servos.flowerSlewPerS', label: 'Flower arm servo speed (~0.3 s up/down)', min: 0.5, max: 5, step: 0.05, unit: '/s' },
      { path: 'gate.closedPos', label: 'Gate servo CLOSED value (UNKNOWN)', min: 0, max: 0.4, step: 0.01 },
      { path: 'gate.openPos', label: 'Gate servo OPEN value (UNKNOWN)', min: 0.4, max: 0.95, step: 0.01 },
      { path: 'gate.feedOpenThreshold', label: 'Gate counts OPEN above position', min: 0.05, max: 0.9, step: 0.01 },
      { path: 'gate.stopDeg', label: 'Gate physical stop angle (CAD ~43°)', min: 35, max: 55, step: 1, unit: '°' },
      { path: 'flowerArm.stowedPos', label: 'Flower arm UP servo value (UNKNOWN)', min: 0, max: 0.4, step: 0.01 },
      { path: 'flowerArm.midPos', label: 'Flower arm DRIVE 73° servo value (UNKNOWN)', min: 0, max: 0.5, step: 0.01 },
      { path: 'flowerArm.scoopPos', label: 'Flower arm DOWN servo value (UNKNOWN)', min: 0.6, max: 1, step: 0.01 },
      { path: 'flowerArm.scoopTimePerBallS', label: 'Flower hold-down drop rate (GUESS)', min: 0.15, max: 1.2, step: 0.05, unit: 's' },
      { path: 'flowerArm.sideToleranceM', label: 'Flower blade side tolerance (GUESS)', min: 0.015, max: 0.09, step: 0.005, unit: 'm' },
      { path: 'flowerArm.bladeStickProbability', label: 'Flower blade stick chance (GUESS)', min: 0, max: 0.3, step: 0.01 },
      { path: 'sensors.llBearingNoiseDeg', label: 'Limelight bearing noise σ', min: 0, max: 3, step: 0.05, unit: '°' },
      { path: 'sensors.llDistNoiseM', label: 'Limelight distance noise σ', min: 0, max: 0.25, step: 0.005, unit: 'm' },
      { path: 'sensors.llLatencyS', label: 'Limelight latency', min: 0, max: 0.2, step: 0.005, unit: 's' },
      { path: 'sensors.llDropoutRatePerS', label: 'Limelight dropout rate', min: 0, max: 2, step: 0.05, unit: '/s' },
      { path: 'sensors.llDropoutS', label: 'Limelight dropout duration', min: 0.02, max: 1, step: 0.02, unit: 's' },
      { path: 'sensors.llMisreadRatePerS', label: 'Limelight tag-ID misread rate', min: 0, max: 2, step: 0.05, unit: '/s' },
      { path: 'sensors.llWrongCellRatePerS', label: 'Limelight wrong-CELL rate', min: 0, max: 1, step: 0.02, unit: '/s' },
      { path: 'sensors.llGlitchHoldS', label: 'Limelight misread hold time', min: 0.02, max: 0.6, step: 0.01, unit: 's' },
      { path: 'sensors.odomSlipDuringAccel', label: 'Odometry accel slip', min: 0, max: 1, step: 0.05 },
      { path: 'sensors.imuDriftDegPerS', label: 'IMU drift', min: 0, max: 1, step: 0.01, unit: '°/s' },
    ],
  },
  {
    title: 'Game Rules',
    items: [
      { path: 'game.autoTimeS', label: 'AUTO length', min: 10, max: 60, step: 1, unit: 's' },
      { path: 'game.teleopTimeS', label: 'TELEOP length', min: 30, max: 180, step: 5, unit: 's' },
      { path: 'game.countdownS', label: 'Pre-start countdown', min: 0, max: 5, step: 1, unit: 's' },
    ],
  },
];

const FAILURE_TOGGLES: { path: string; label: string; desc: string }[] = [
  { path: 'failures.enforceTurretStops', label: 'Turret mechanical hard stops', desc: 'Servo command beyond ±limits hits hard stop and stalls.' },
  { path: 'failures.turretStallDamage', label: 'Turret stall → damage/fault', desc: 'Pushing on a hard stop for >0.7 s faults the turret servo.' },
  { path: 'failures.shooterJam', label: 'Kicker/shooter feed failure', desc: 'Feeding with a stopped launch wheel leaves pollen stuck at the kicker until the wheel spins up.' },
  { path: 'failures.intakeJam', label: 'Intake jams / overcapacity', desc: '76 mm single-file opening can jam; a 5th pollen physically fits under R1 and triggers G407 unless code stops intake.' },
  { path: 'failures.overCapacity', label: 'G407 over-capacity fouls', desc: 'Holding >4 elements warns/fouls after a grace period.' },
  { path: 'failures.brownout', label: 'Battery brownout', desc: 'High current + low battery voltage throttles motors.' },
  { path: 'failures.collisionDamage', label: 'Collision stress', desc: 'High-speed wall impacts can disturb mechanisms / slip odometry.' },
  { path: 'failures.ballBounce', label: 'Ball bounce & ricochet', desc: 'Balls collide with hive cells, robots and each other.' },
  { path: 'failures.odometryRealistic', label: 'Realistic odometry', desc: 'Wheel-slip scale error, noise, IMU drift on Pinpoint.' },
  { path: 'failures.limelightRealistic', label: 'Realistic Limelight', desc: 'Latency, noise, FOV, target filtering, dropouts, tag-ID misreads and wrong-CELL detections.' },
];

function getPath(obj: any, path: string): any {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj: any, path: string, val: any): void {
  const parts = path.split('.');
  const last = parts.pop()!;
  let o = obj;
  for (const p of parts) o = o[p];
  o[last] = val;
}

export class App {
  private ds: DriverStation;
  private view: SimView;
  private input: InputManager;
  private audio: AudioManager;
  private root: HTMLElement;
  private tunables: Tunables;
  private editorView!: EditorView;
  private activeFileId = 'teleop';
  private suppressEditorChange = false;
  private compileDebounce: number | null = null;
  private uiAccum = 0;
  private lastEventsCount = 0;
  private lastEventsKey = '';
  private eventStickBottom = true;
  private modalKind: 'results' | 'settings' | 'controls' | 'tests' | 'rules' | 'calibration' | null = null;
  private resultsShownForMatch = false;
  private rightTab: 'telemetry' | 'robot' | 'events' | 'log' = 'telemetry';
  private lastLogKey = '';
  private leftCollapsed = false;
  private rightCollapsed = false;
  private padCollapsed = false;
  private lastTelemetryKey = '';
  private toastTimer: number | null = null;
  private pendingStartSignal = false;

  // element handles
  private $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
    const el = this.root.querySelector(sel) as T | null;
    if (!el) throw new Error('Missing UI element: ' + sel);
    return el;
  };

  constructor(ds: DriverStation, view: SimView, input: InputManager, audio: AudioManager) {
    this.ds = ds;
    this.view = view;
    this.input = input;
    this.audio = audio;
    this.tunables = ds.t;
    this.root = document.getElementById('ui-root')!;
    if (!this.ds.sources.some((s) => s.id === this.activeFileId)) {
      this.activeFileId = this.ds.sources[0]?.id ?? 'teleop';
    }
    this.buildDom();
    this.buildEditor();
    this.bindTopbar();
    this.bindDriverStation();
    this.bindSandboxTools();
    this.bindRightTabs();
    this.bindVirtualPad();
    this.bindModal();
    this.refreshStartOptions();
    this.refreshOpModes(true);
    this.syncViewFlags();
    this.renderModalControls();
    this.restoreTuning();
    this.uiTick(0, true);
  }

  // -------------------------------------------------------------------------
  //  DOM skeleton
  // -------------------------------------------------------------------------
  private buildDom(): void {
    this.root.innerHTML = `
      <header id="topbar">
        <div class="brand">
          <span class="brand-mark">◉</span>
          <div class="brand-text">
            <div class="brand-title">BIOBUZZ <em>SIM</em></div>
            <div class="brand-sub">ByteKnights V4 · 2026–27</div>
          </div>
        </div>
        <div class="top-group seg" title="Match / Sandbox mode">
          <button id="mode-match" class="seg-btn active">MATCH</button>
          <button id="mode-sandbox" class="seg-btn">SANDBOX</button>
        </div>
        <div class="top-group seg" title="Alliance">
          <button id="alliance-red" class="seg-btn red active">RED</button>
          <button id="alliance-blue" class="seg-btn blue">BLUE</button>
        </div>
        <div class="top-group seg" title="Robot model">
          <button id="model-cad" class="seg-btn active">CAD MESH</button>
          <button id="model-box" class="seg-btn">BOX MODEL</button>
        </div>
        <label class="top-select"><span>Camera</span>
          <select id="camera-select">
            <option value="broadcast">Broadcast</option>
            <option value="follow">Chase</option>
            <option value="orbit">Orbit (drag)</option>
            <option value="top">Top‑down</option>
            <option value="driver">Driver POV</option>
          </select>
        </label>
        <div class="top-toggles">
          <label class="chip-toggle" title="Debug overlays: footprint, velocity, odometry marker"><input id="chk-debug" type="checkbox" /><span>DBG</span></label>
          <label class="chip-toggle" title="Ball trails"><input id="chk-trails" type="checkbox" checked /><span>TRAIL</span></label>
          <label class="chip-toggle" title="AprilTag debug markers"><input id="chk-tags" type="checkbox" /><span>TAGS</span></label>
          <label class="chip-toggle" title="Limelight frustum and aim ray"><input id="chk-ll" type="checkbox" /><span>LL</span></label>
        </div>
        <div class="top-actions">
          <button id="btn-pause" class="icon-btn" title="Pause simulation">⏸</button>
          <button id="btn-controls" class="ghost-btn">Controls</button>
          <button id="btn-rules" class="ghost-btn">Rules</button>
          <button id="btn-tests" class="ghost-btn">Tests</button>
          <button id="btn-settings" class="ghost-btn" title="Tuning &amp; Failure Modes">Tuning</button>
          <button id="btn-audio" class="icon-btn" title="Toggle sound">🔊</button>
        </div>
      </header>

      <div id="hud">
        <div class="hud-main">
          <div class="hud-phase" id="hud-phase">MATCH READY</div>
          <div class="hud-clock" id="hud-clock">2:30</div>
          <div class="hud-score">
            <div class="score-chip"><span>AUTO</span><b id="hud-auto">0</b></div>
            <div class="score-chip"><span>TELEOP</span><b id="hud-teleop">0</b></div>
            <div class="score-chip total"><span>TOTAL</span><b id="hud-total">0</b></div>
            <div class="score-chip"><span>TIPS</span><b id="hud-tips">0</b></div>
          </div>
          <div class="hud-rp" id="hud-rp">
            <span class="rp-chip" id="rp-swarm">SWARM 0/16</span>
            <span class="rp-chip" id="rp-p1">POLLINATOR 1 0/4</span>
            <span class="rp-chip" id="rp-p2">POLLINATOR 2 0/7</span>
          </div>
        </div>
        <div class="hud-progress"><i id="hud-progress-fill"></i></div>
      </div>

      <div id="count-overlay"></div>

      <aside id="left-panel">
        <section class="card" id="ds-card">
          <div class="card-head">
            <div class="card-title"><span class="status-dot" id="ds-dot"></span> DRIVER STATION</div>
            <div class="card-head-actions">
              <span class="mini-tag" id="mode-badge">MATCH</span>
              <button class="collapse-btn" data-collapse="left" title="Collapse panels">‹</button>
            </div>
          </div>
          <div class="card-body" id="left-body">
            <div class="ds-status" id="ds-status">Select an OpMode and press INIT.</div>
            <div class="ds-row start-row">
              <label class="field"><span>Start position</span><select id="start-select"></select></label>
            </div>

            <div id="match-controls">
              <div class="ds-row">
                <label class="field"><span>@Autonomous</span><select id="sel-auto"></select></label>
                <button id="btn-init-auto" class="btn">INIT</button>
              </div>
              <div class="ds-row">
                <label class="field"><span>@TeleOp</span><select id="sel-teleop"></select></label>
                <button id="btn-init-teleop" class="btn">INIT</button>
              </div>
              <div class="ds-buttons">
                <button id="btn-start" class="btn primary">▶ START MATCH</button>
                <button id="btn-stop" class="btn danger">■ STOP</button>
                <button id="btn-skip" class="btn">SKIP ▶</button>
                <button id="btn-reset" class="btn">⟲ RESET</button>
              </div>
              <div class="ds-runline">
                <span>AUTO:</span><b id="auto-run-status">—</b>
                <span>TELEOP:</span><b id="teleop-run-status">—</b>
              </div>
            </div>

            <div id="sandbox-controls" class="hidden">
              <div class="ds-row">
                <label class="field"><span>OpMode</span><select id="sel-sandbox"></select></label>
                <button id="sb-init" class="btn">INIT</button>
              </div>
              <div class="ds-buttons">
                <button id="sb-start" class="btn primary">▶ START</button>
                <button id="sb-stop" class="btn danger">■ STOP</button>
                <button id="sb-reset" class="btn">⟲ RESET FIELD</button>
              </div>
              <div class="sandbox-tools">
                <div class="tool-title">SANDBOX TOOLS</div>
                <div class="tool-grid">
                  <button class="btn small" data-tool="spawn-pollen">＋ Pollen ahead</button>
                  <button class="btn small" data-tool="spawn-nectarR">＋ Red nectar ahead</button>
                  <button class="btn small" data-tool="spawn-nectarB">＋ Blue nectar ahead</button>
                  <button class="btn small" data-tool="load-4-pollen">⇪ Load 4 pollen</button>
                  <button class="btn small" data-tool="load-4-nectarR">⇪ Load 4 red nectar</button>
                  <button class="btn small" data-tool="clear-mag">✕ Clear magazine</button>
                  <button class="btn small" data-tool="clear-field">✕ Clear loose elements</button>
                  <button class="btn small" data-tool="enter-nectar">✦ Enter NECTAR (human player)</button>
                  <button class="btn small" data-tool="tip-red">↻ Tip RED hive</button>
                  <button class="btn small" data-tool="tip-blue">↻ Tip BLUE hive</button>
                  <button class="btn small" data-tool="clear-faults">✚ Clear faults</button>
                  <button class="btn small" data-tool="teleport-flower">◎ Teleport to left FLOWER</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="card code-card" id="code-card">
          <div class="card-head">
            <div class="card-title">JAVA OPMODES</div>
            <div class="card-head-actions">
              <span class="mini-tag" id="compile-status">OK</span>
              <button id="btn-reset-samples" class="collapse-btn" title="Restore default sample code">↺</button>
            </div>
          </div>
          <div class="card-body code-body">
            <div id="code-tabs"></div>
            <div id="editor-host"></div>
            <div id="compile-msg"></div>
          </div>
        </section>
        <button id="left-expand" class="expand-tab hidden" title="Show panels">›</button>
      </aside>

      <aside id="right-panel">
        <section class="card" id="info-card">
          <div class="card-head">
            <div class="tabs">
              <button class="tab active" data-tab="telemetry">Telemetry</button>
              <button class="tab" data-tab="robot">Robot &amp; Sensors</button>
              <button class="tab" data-tab="events">Events</button>
              <button class="tab" data-tab="log" title="Shot and match log">Shot Log</button>
            </div>
            <div class="card-head-actions">
              <button class="collapse-btn" data-collapse="right" title="Collapse panel">›</button>
            </div>
          </div>
          <div class="card-body tab-body">
            <div id="tab-telemetry" class="tab-pane active"><div class="telemetry" id="telemetry-lines"></div></div>
            <div id="tab-robot" class="tab-pane">
              <div class="robot-grid">
                <div class="readout">
                  <div class="readout-title">POSITION &amp; POSE</div>
                  <div class="kv"><span>True pose</span><b id="r-pose">—</b></div>
                  <div class="kv"><span>Pinpoint odom (Pedro)</span><b id="r-odom">—</b></div>
                  <div class="kv"><span>Heading</span><b id="r-head">—</b></div>
                  <div class="kv"><span>Velocity</span><b id="r-vel">—</b></div>
                  <div class="kv"><span>Battery</span><b id="r-batt">—</b></div>
                  <div class="kv"><span>Current draw</span><b id="r-curr">—</b></div>
                </div>
                <div class="readout">
                  <div class="readout-title">ELEMENTS &amp; INTAKE</div>
                  <div class="kv"><span>Held</span><b id="r-held">0 / 4</b></div>
                  <div class="kv"><span>Magazine</span><b id="r-mag">—</b></div>
                  <div class="kv"><span>Chamber</span><b id="r-chamber">—</b></div>
                  <div class="kv"><span>Color sensor</span><b id="r-color">—</b></div>
                  <div class="kv"><span>Intake</span><b id="r-intake">—</b></div>
                  <div class="kv"><span>NECTAR unlocked</span><b id="r-nectar">0 / 5</b></div>
                </div>
                <div class="readout">
                  <div class="readout-title">TURRET &amp; SHOOTER</div>
                  <div class="kv"><span>Turret angle</span><b id="r-turret">0°</b></div>
                  <div class="turret-bar"><i id="r-turret-fill"></i><span class="lim lim-r">−76</span><span class="lim lim-l">+174</span></div>
                  <div class="kv"><span>Hood</span><b id="r-hood">—</b></div>
                  <div class="kv"><span>Gate</span><b id="r-gate">—</b></div>
                  <div class="kv"><span>Flower arm</span><b id="r-arm">—</b></div>
                  <div class="kv"><span>Flywheel</span><b id="r-fly">—</b></div>
                  <div class="kv"><span>Last shot</span><b id="r-shot">—</b></div>
                </div>
                <div class="readout">
                  <div class="readout-title">FAULTS &amp; HEALTH</div>
                  <div id="r-faults" class="faults">No faults</div>
                  <div class="readout-title" style="margin-top:8px">INPUT</div>
                  <div class="kv"><span>Keyboard / pad</span><b id="r-input">—</b></div>
                  <div class="kv"><span>Gamepad</span><b id="r-pad">—</b></div>
                </div>
              </div>
              <div class="ll-box">
                <div class="readout-title">LIMELIGHT 3A</div>
                <div class="ll-flex">
                  <canvas id="ll-view" width="180" height="110"></canvas>
                  <div class="ll-info">
                    <div class="kv"><span>Target</span><b id="ll-tv">—</b></div>
                    <div class="kv"><span>tx / ty</span><b id="ll-tx">—</b></div>
                    <div class="kv"><span>Tag cluster</span><b id="ll-tid">—</b></div>
                    <div class="kv"><span>Distance</span><b id="ll-dist">—</b></div>
                    <div class="kv"><span>Target kind</span><b id="ll-kind">—</b></div>
                  </div>
                </div>
              </div>
            </div>
            <div id="tab-events" class="tab-pane"><div class="events" id="event-lines"></div></div>
            <div id="tab-log" class="tab-pane"><div class="log-pane" id="log-pane"></div></div>
          </div>
          <button id="right-expand" class="expand-tab hidden" title="Show info panel">‹</button>
        </section>
      </aside>

      <div id="virtual-pad">
        <div class="vp-head">
          <span class="vp-head-title">CONTROLS</span>
          <span class="vp-head-legend">WASD drive &middot; Left/Right turn<br>Q/E turret &middot; Up/Down hood (manual only)<br>Shift intake &middot; Ctrl/X reverse &middot; Space gate<br>G flywheel &middot; F arm &middot; R aim (starts ON)</span>
          <button id="vp-collapse" class="collapse-btn" title="Collapse">▾</button>
        </div>
        <div class="vp-quick">
          <button id="vp-q-y" class="vp-qbtn" title="Toggle flywheel: keyboard G / gamepad Y. Feed also needs Space gate request.">G / Y &middot; FLYWHEEL</button>
          <button id="vp-q-r" class="vp-qbtn" title="Toggle world-locked Limelight auto-aim: keyboard R / gamepad X. Auto-aim starts ON in TeleOp with the arm already in DRIVE.">R / X &middot; AUTO-AIM</button>
          <button id="vp-q-f" class="vp-qbtn" title="Cycle flower arm UP 80 / DRIVE 73 / DOWN 0 blade: keyboard F / gamepad B. DRIVE clears the Limelight.">F / B &middot; FLOWER ARM</button>
          <button id="vp-q-x" class="vp-qbtn" title="Hold intake + transfer in: keyboard Shift / gamepad RT; auto-stops at 4. Reverse: Ctrl/X or LT.">SHIFT / RT &middot; INTAKE</button>
        </div>
        <div class="vp-body">
          <div class="vp-cluster">
            <div class="vp-label">DRIVE</div>
            <div class="vp-dpad">
              <button class="vp-btn vp-up" data-vstick="ly:-1">W</button>
              <button class="vp-btn vp-left" data-vstick="lx:-1">A</button>
              <button class="vp-btn vp-down" data-vstick="ly:1">S</button>
              <button class="vp-btn vp-right" data-vstick="lx:1">D</button>
            </div>
          </div>
          <div class="vp-cluster">
            <div class="vp-label">ACTIONS</div>
            <div class="vp-grid-3">
              <button class="vp-btn small" data-vbtn="left_bumper">LB<br><i>turret L</i></button>
              <button class="vp-btn small" data-vbtn="right_bumper">RB<br><i>turret R</i></button>
              <button class="vp-btn small" data-vbtn="dpad_up">▲<br><i>hood up</i></button>
              <button class="vp-btn act a" data-vbtn="a">A<br><i>gate</i></button>
              <button class="vp-btn act b" data-vbtn="b">B<br><i>arm</i></button>
              <button class="vp-btn small" data-vbtn="dpad_down">▼<br><i>hood dn</i></button>
              <button class="vp-btn act x" data-vbtn="x">X<br><i>auto‑aim</i></button>
              <button class="vp-btn act y" data-vbtn="y">Y<br><i>flywheel</i></button>
              <button class="vp-btn small"></button>
            </div>
          </div>
          <div class="vp-cluster">
            <div class="vp-label">TURN / TRIGGERS</div>
            <div class="vp-turn">
              <button class="vp-btn" data-vstick="rx:-1">⟲</button>
              <button class="vp-btn" data-vstick="rx:1">⟳</button>
            </div>
            <div class="vp-triggers">
              <button class="vp-btn trig lt" data-vtrig="lt">LT<br><i>reverse</i></button>
              <button class="vp-btn trig rt" data-vtrig="rt">RT<br><i>intake</i></button>
            </div>
          </div>
        </div>
      </div>

      <div id="toast-root"></div>
      <div id="modal-root" class="hidden"></div>
    `;
  }

  // -------------------------------------------------------------------------
  //  CodeMirror editor
  // -------------------------------------------------------------------------
  private buildEditor(): void {
    const host = this.$('#editor-host');
    const cmTheme = EditorView.theme(
      {
        '&': { backgroundColor: '#0a0f17', color: '#dde8f4', fontSize: '12.5px', height: '100%' },
        '.cm-scroller': { fontFamily: 'Consolas, "Cascadia Mono", monospace', lineHeight: '1.45', overflow: 'auto' },
        '.cm-content': { caretColor: '#ffb81c', padding: '6px 0' },
        '.cm-cursor': { borderLeftColor: '#ffb81c' },
        '.cm-gutters': { backgroundColor: '#080c13', color: '#46566c', border: 'none', minWidth: '34px' },
        '.cm-activeLine': { backgroundColor: 'rgba(255,184,28,0.06)' },
        '.cm-activeLineGutter': { backgroundColor: 'rgba(255,184,28,0.08)', color: '#ffb81c' },
        '.cm-selectionBackground, ::selection': { backgroundColor: 'rgba(80,150,255,0.28)' },
        '.cm-matchingBracket': { backgroundColor: 'rgba(80,220,180,0.22)', outline: '1px solid rgba(80,220,180,0.5)' },
        '.cm-focused': { outline: 'none' },
      },
      { dark: true }
    );
    const state = EditorState.create({
      doc: this.ds.sources.find((s) => s.id === this.activeFileId)?.source ?? '',
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        history(),
        bracketMatching(),
        closeBrackets(),
        indentOnInput(),
        java(),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        cmTheme,
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !this.suppressEditorChange) this.onEditorChange();
        }),
      ],
    });
    this.editorView = new EditorView({ state, parent: host });
    this.renderTabs();
    this.updateCompileUI();
  }

  private currentSource(): SourceFile | undefined {
    return this.ds.sources.find((s) => s.id === this.activeFileId);
  }

  private onEditorChange(): void {
    const src = this.currentSource();
    if (!src) return;
    src.source = this.editorView.state.doc.toString();
    if (this.compileDebounce !== null) window.clearTimeout(this.compileDebounce);
    this.compileDebounce = window.setTimeout(() => {
      this.compileActive();
      this.persistSources();
    }, 420);
  }

  private compileActive(): void {
    const src = this.currentSource();
    if (!src) return;
    const res = this.ds.updateSource(src.id, this.editorView.state.doc.toString());
    if (res) this.afterCompile(res);
  }

  private afterCompile(res: CompileResult): void {
    this.updateCompileUI();
    this.refreshOpModes(false);
    this.renderTabs();
  }

  private updateCompileUI(): void {
    const src = this.currentSource();
    const res = src ? this.ds.compileResults.get(src.id) : undefined;
    const badge = this.$('#compile-status');
    const msg = this.$('#compile-msg');
    if (!res) {
      badge.textContent = '—';
      msg.textContent = '';
      return;
    }
    if (res.ok) {
      badge.textContent = 'OK';
      badge.className = 'mini-tag ok';
      const n = res.opmodes.length;
      const cls = res.classes.join(', ');
      msg.innerHTML = `<span class="ok-text">✓ Compiled ${esc(src!.name)} — classes: ${esc(cls)}${n ? ` · OpModes: ${res.opmodes.map((o) => esc(o.name)).join(', ')}` : ' (no @TeleOp/@Autonomous annotation)'}</span>`;
      msg.className = 'compile-msg';
    } else {
      badge.textContent = 'ERROR';
      badge.className = 'mini-tag error';
      msg.innerHTML = `<span class="err-text clickable" title="Click to jump to line">✕ ${esc(res.error ?? 'Syntax error')}</span>`;
      msg.className = 'compile-msg';
    }
  }

  private renderTabs(): void {
    const tabs = this.$('#code-tabs');
    tabs.innerHTML = '';
    for (const f of this.ds.sources) {
      const res = this.ds.compileResults.get(f.id);
      const btn = document.createElement('button');
      btn.className = 'code-tab' + (f.id === this.activeFileId ? ' active' : '') + (res && !res.ok ? ' has-error' : '');
      btn.innerHTML = `<span class="dot"></span>${esc(f.name)}`;
      btn.title = f.name;
      btn.addEventListener('click', () => this.switchFile(f.id));
      if (f.id.startsWith('file-')) {
        const x = document.createElement('span');
        x.className = 'tab-x';
        x.textContent = '×';
        x.title = 'Delete file';
        x.addEventListener('click', (e) => {
          e.stopPropagation();
          this.deleteFile(f.id);
        });
        btn.appendChild(x);
      }
      tabs.appendChild(btn);
    }
    const add = document.createElement('button');
    add.className = 'code-tab add';
    add.textContent = '＋';
    add.title = 'New Java OpMode';
    add.addEventListener('click', () => this.addNewFile());
    tabs.appendChild(add);
  }

  private switchFile(id: string): void {
    if (id === this.activeFileId) return;
    const cur = this.currentSource();
    if (cur) cur.source = this.editorView.state.doc.toString();
    this.activeFileId = id;
    const next = this.currentSource();
    this.suppressEditorChange = true;
    this.editorView.dispatch({
      changes: { from: 0, to: this.editorView.state.doc.length, insert: next?.source ?? '' },
      selection: { anchor: 0 },
    });
    this.suppressEditorChange = false;
    this.renderTabs();
    this.updateCompileUI();
  }

  private addNewFile(): void {
    let n = 1;
    while (this.ds.sources.some((s) => s.name === `MyOpMode${n}.java`)) n++;
    const cls = `MyOpMode${n}`;
    const template = `package org.firstinspires.ftc.teamcode;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.Servo;

@TeleOp(name = "My OpMode ${n}", group = "User")
public class ${cls} extends LinearOpMode {

    @Override
    public void runOpMode() throws InterruptedException {
        telemetry.addLine("Hello from ${cls}!");
        telemetry.update();
        waitForStart();
        while (opModeIsActive()) {
            telemetry.addData("Runtime", "%.1f s", getRuntime());
            telemetry.update();
            idle();
        }
    }
}
`;
    const f = this.ds.addSource(`${cls}.java`, template);
    this.persistSources();
    this.renderTabs();
    this.switchFile(f.id);
    this.updateCompileUI();
    this.refreshOpModes(false);
    this.toast(`Created ${f.name}`);
  }

  private deleteFile(id: string): void {
    const f = this.ds.sources.find((s) => s.id === id);
    if (!f || !confirm(`Delete ${f.name}?`)) return;
    this.ds.sources = this.ds.sources.filter((s) => s.id !== id);
    this.ds.compileResults.delete(id);
    this.ds.recompileAll();
    if (this.activeFileId === id) {
      this.activeFileId = this.ds.sources[0]?.id ?? '';
      const next = this.currentSource();
      this.suppressEditorChange = true;
      this.editorView.dispatch({ changes: { from: 0, to: this.editorView.state.doc.length, insert: next?.source ?? '' } });
      this.suppressEditorChange = false;
    }
    this.persistSources();
    this.renderTabs();
    this.updateCompileUI();
    this.refreshOpModes(false);
  }

  private persistSources(): void {
    try {
      const data = this.ds.sources.map((s) => ({ id: s.id, name: s.name, source: s.source }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* ignore quota */
    }
  }

  private restoreTuning(): void {
    try {
      const raw = localStorage.getItem(STORAGE_TUNING);
      if (!raw) return;
      const saved = JSON.parse(raw);
      const base = defaultTunables();
      for (const g of TUNE_GROUPS) for (const it of g.items) {
        const v = getPath(saved, it.path);
        const cur = getPath(base, it.path);
        if (v !== undefined && typeof v === typeof cur) setPath(base, it.path, v);
      }
      for (const f of FAILURE_TOGGLES) if (typeof getPath(saved, f.path) === 'boolean') setPath(base, f.path, getPath(saved, f.path));
      // Migrate the old default 3 s pre-start to 5 s so the official countdown clip fits.
      if (saved.audioVersion !== 2 && getPath(saved, 'game.countdownS') === 3) setPath(base, 'game.countdownS', 5);
      if (saved.view) {
        base.view.cameraMode = saved.view.cameraMode ?? base.view.cameraMode;
        base.view.modelMode = saved.view.modelMode ?? base.view.modelMode;
        base.view.showDebug = !!saved.view.showDebug;
        base.view.showTrails = saved.view.showTrails !== false;
        base.view.showTags = !!saved.view.showTags;
      }
      this.tunables = base;
      this.ds.setTunables(base);
      this.view.setTunables(base);
      this.view.refreshBoxModel(base);
      this.syncViewFlags();
      if (this.modalKind === 'settings') this.renderModalControls();
    } catch {
      /* ignore */
    }
  }

  private persistTuning(): void {
    try {
      const out: any = {};
      for (const g of TUNE_GROUPS) for (const it of g.items) setPath(out, it.path, getPath(this.tunables, it.path));
      for (const f of FAILURE_TOGGLES) setPath(out, f.path, getPath(this.tunables, f.path));
      out.view = { ...this.tunables.view };
      out.audioVersion = 2;
      localStorage.setItem(STORAGE_TUNING, JSON.stringify(out));
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  //  Top bar
  // -------------------------------------------------------------------------
  private bindTopbar(): void {
    this.$('#mode-match').addEventListener('click', () => this.setMode('match'));
    this.$('#mode-sandbox').addEventListener('click', () => this.setMode('sandbox'));
    this.$('#alliance-red').addEventListener('click', () => this.setAlliance('red'));
    this.$('#alliance-blue').addEventListener('click', () => this.setAlliance('blue'));
    this.$('#start-select').addEventListener('change', (e) => {
      const idx = Number((e.target as HTMLSelectElement).value);
      this.ds.startIndex = idx;
      this.audio.stopMatchTimer();
      if (this.ds.mode === 'match') {
        this.ds.resetMatch({ alliance: this.ds.alliance, startIndex: idx });
        this.resultsShownForMatch = false;
        this.closeModal();
      } else {
        this.ds.enterSandbox({ alliance: this.ds.alliance, startIndex: idx });
      }
      this.lastEventsCount = 0;
      this.toast('Field reset to ' + this.currentStartLabel());
    });
    this.$('#model-cad').addEventListener('click', () => this.setViewFlag('modelMode', 'cad'));
    this.$('#model-box').addEventListener('click', () => this.setViewFlag('modelMode', 'box'));
    this.$('#camera-select').addEventListener('change', (e) => {
      this.tunables.view.cameraMode = (e.target as HTMLSelectElement).value as Tunables['view']['cameraMode'];
      this.persistTuning();
      this.syncViewFlags();
    });
    this.$('#chk-debug').addEventListener('change', (e) => this.setViewFlag('showDebug', (e.target as HTMLInputElement).checked));
    this.$('#chk-trails').addEventListener('change', (e) => this.setViewFlag('showTrails', (e.target as HTMLInputElement).checked));
    this.$('#chk-tags').addEventListener('change', (e) => this.setViewFlag('showTags', (e.target as HTMLInputElement).checked));
    this.$('#chk-ll').addEventListener('change', (e) => {
      (this.tunables.view as any).showLimeDebug = (e.target as HTMLInputElement).checked;
      this.syncViewFlags();
    });
    this.$('#btn-settings').addEventListener('click', () => this.openSettings());
    this.$('#btn-rules').addEventListener('click', () => this.openRules());
    this.$('#btn-tests').addEventListener('click', () => this.openTests());
    this.$('#btn-controls').addEventListener('click', () => this.openControls());
    this.$('#btn-pause').addEventListener('click', () => {
      this.ds.paused = !this.ds.paused;
      this.$('#btn-pause').classList.toggle('active', this.ds.paused);
      this.$('#btn-pause').textContent = this.ds.paused ? '▶' : '⏸';
      this.audio.setPaused(this.ds.paused);
      this.toast(this.ds.paused ? 'Simulation paused' : 'Simulation resumed');
    });
    this.$('#btn-audio').addEventListener('click', () => {
      this.audio.setEnabled(!this.audio.enabled);
      this.$('#btn-audio').textContent = this.audio.enabled ? '🔊' : '🔇';
    });
    this.root.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });
  }

  private setMode(mode: 'match' | 'sandbox'): void {
    if (this.ds.mode === mode) return;
    this.audio.stopMatchTimer();
    this.ds.mode = mode;
    this.resultsShownForMatch = false;
    this.closeModal();
    if (mode === 'match') this.ds.resetMatch({ alliance: this.ds.alliance, startIndex: 0 });
    else this.ds.enterSandbox({ alliance: this.ds.alliance, startIndex: 0 });
    this.refreshStartOptions();
    this.lastEventsCount = 0;
    this.toast(mode === 'match' ? 'Match mode' : 'Sandbox mode — free play');
  }

  private setAlliance(alliance: Alliance): void {
    if (this.ds.alliance === alliance && this.ds.mode) {
      // still reset for clarity
    }
    this.audio.stopMatchTimer();
    if (this.ds.mode === 'match') this.ds.resetMatch({ alliance, startIndex: 0 });
    else this.ds.enterSandbox({ alliance, startIndex: 0 });
    this.resultsShownForMatch = false;
    this.refreshStartOptions();
    const wantAuto = alliance === 'blue' ? 'ByteKnightsAutoBlue' : 'ByteKnightsAuto';
    const foundAuto = this.ds.opmodes.find((o) => o.kind === 'auto' && o.className === wantAuto);
    if (foundAuto) {
      this.ds.selectedAuto = { fileId: foundAuto.fileId, className: foundAuto.className };
      this.refreshOpModes(false);
    }
    this.lastEventsCount = 0;
    this.toast(`Alliance: ${alliance.toUpperCase()}`);
  }

  private refreshStartOptions(): void {
    const sel = this.$<HTMLSelectElement>('#start-select');
    const legal = startsFor(this.ds.alliance);
    let opts: { id: string; label: string }[];
    if (this.ds.mode === 'sandbox') {
      const practice = field.practiceStarts.filter((s) => s.alliance === this.ds.alliance);
      opts = [...legal.map((s) => ({ id: s.id, label: s.id })), ...practice.map((s) => ({ id: s.id, label: s.id }))];
    } else {
      opts = legal.map((s) => ({ id: s.id, label: s.id }));
    }
    sel.innerHTML = opts.map((o, i) => `<option value="${i}">${esc(o.label)}</option>`).join('');
    this.ds.startIndex = clamp(this.ds.startIndex, 0, Math.max(0, opts.length - 1));
    sel.value = String(this.ds.startIndex);
  }

  private currentStartLabel(): string {
    const sel = this.$<HTMLSelectElement>('#start-select');
    return sel.selectedOptions[0]?.textContent ?? '';
  }

  private setViewFlag<K extends keyof Tunables['view']>(key: K, val: Tunables['view'][K]): void {
    this.tunables.view[key] = val;
    this.persistTuning();
    this.syncViewFlags();
  }

  syncFlagsPublic(): void {
    this.syncViewFlags();
  }

  private syncViewFlags(): void {
    const v = this.tunables.view;
    this.$('#model-cad').classList.toggle('active', v.modelMode === 'cad');
    this.$('#model-box').classList.toggle('active', v.modelMode === 'box');
    this.$<HTMLSelectElement>('#camera-select').value = v.cameraMode;
    this.$<HTMLInputElement>('#chk-debug').checked = v.showDebug;
    this.$<HTMLInputElement>('#chk-trails').checked = v.showTrails;
    this.$<HTMLInputElement>('#chk-tags').checked = v.showTags;
    this.$<HTMLInputElement>('#chk-ll').checked = !!(v as any).showLimeDebug;
    const flags: ViewFlags = {
      modelMode: v.modelMode,
      cameraMode: v.cameraMode,
      showDebug: v.showDebug,
      showTrails: v.showTrails,
      showTags: v.showTags,
      showLimeDebug: !!(v as any).showLimeDebug,
    };
    this.view.flags = flags;
    this.view.flags = flags;
  }

  // -------------------------------------------------------------------------
  //  Driver Station controls & OpMode selectors
  // -------------------------------------------------------------------------
  private bindDriverStation(): void {
    this.$('#btn-init-auto').addEventListener('click', () => {
      const res = this.ds.initAuto();
      if (!res.ok) this.toast(res.error ?? 'INIT failed', true);
      else this.toast('Initialized ' + res.run?.className);
    });
    this.$('#btn-init-teleop').addEventListener('click', () => {
      const res = this.ds.initTeleop();
      if (!res.ok) {
        this.toast(res.error ?? 'INIT failed', true);
      } else if (this.ds.mode === 'match' && this.ds.matchState === 'teleop') {
        const started = this.ds.startTeleopManually();
        this.toast(started.ok ? 'Initialized & started ' + res.run?.className : started.error ?? 'Could not start TeleOp', !started.ok);
      } else {
        this.toast('Initialized ' + res.run?.className);
      }
    });
    this.$('#btn-start').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.stopMatchTimer();
      const res = this.ds.startMatch();
      this.resultsShownForMatch = false;
      if (!res.ok) this.toast(res.error ?? 'Cannot start', true);
    });
    this.$('#btn-stop').addEventListener('click', () => {
      if (this.ds.mode === 'sandbox') this.ds.stopSandbox();
      else this.ds.stopCurrentOpMode();
      this.toast('STOP — outputs disabled');
    });
    this.$('#btn-skip').addEventListener('click', () => {
      if (this.ds.mode === 'match' && (this.ds.matchState === 'auto' || this.ds.matchState === 'transition')) {
        this.ds.skipPhase();
        this.toast('Skipped phase');
      }
    });
    this.$('#btn-reset').addEventListener('click', () => {
      const wasLive = this.ds.mode === 'match' && ['countdown', 'auto', 'transition', 'teleop'].includes(this.ds.matchState);
      this.audio.stopMatchTimer();
      if (wasLive) this.audio.playCue('match-abort');
      this.ds.resetMatch({ alliance: this.ds.alliance, startIndex: this.ds.startIndex });
      this.resultsShownForMatch = false;
      this.closeModal();
      this.lastEventsCount = 0;
      this.toast('Match reset');
    });
    this.$('#sb-init').addEventListener('click', () => {
      const sel = this.ds.selectedSandbox;
      const res = this.ds.initSandboxOpMode(sel?.fileId, sel?.className);
      if (!res.ok) this.toast(res.error ?? 'INIT failed', true);
      else this.toast('Initialized ' + res.run?.className + ' (sandbox)');
    });
    this.$('#sb-start').addEventListener('click', () => {
      this.audio.unlock();
      const res = this.ds.startSandbox();
      if (!res.ok) this.toast(res.error ?? 'Cannot start', true);
    });
    this.$('#sb-stop').addEventListener('click', () => {
      this.ds.stopSandbox();
      this.toast('Stopped (sandbox)');
    });
    this.$('#sb-reset').addEventListener('click', () => {
      this.ds.enterSandbox({ alliance: this.ds.alliance, startIndex: this.ds.startIndex });
      this.lastEventsCount = 0;
      this.toast('Sandbox reset');
    });
    this.$('#sel-auto').addEventListener('change', (e) => {
      const [fileId, className] = (e.target as HTMLSelectElement).value.split('::');
      this.ds.selectedAuto = { fileId, className };
      const run = this.ds.findAutoRun();
      if (run && this.ds.matchState === 'pre') this.ds.initAuto();
    });
    this.$('#sel-teleop').addEventListener('change', (e) => {
      const [fileId, className] = (e.target as HTMLSelectElement).value.split('::');
      this.ds.selectedTeleop = { fileId, className };
    });
    this.$('#sel-sandbox').addEventListener('change', (e) => {
      const [fileId, className] = (e.target as HTMLSelectElement).value.split('::');
      this.ds.selectedSandbox = { fileId, className };
    });
    this.$('#btn-reset-samples').addEventListener('click', () => {
      if (!confirm('Restore the default sample OpModes? Your current Java code will be replaced.')) return;
      localStorage.removeItem(STORAGE_KEY);
      import('../runtime/ftc/samples').then(({ DEFAULT_SOURCES }) => {
        this.ds.setSources(DEFAULT_SOURCES);
        this.activeFileId = 'teleop';
        const next = this.currentSource();
        this.suppressEditorChange = true;
        this.editorView.dispatch({ changes: { from: 0, to: this.editorView.state.doc.length, insert: next?.source ?? '' } });
        this.suppressEditorChange = false;
        this.renderTabs();
        this.updateCompileUI();
        this.refreshOpModes(true);
        this.toast('Sample OpModes restored');
      });
    });
    this.$('#compile-msg').addEventListener('click', () => {
      const res = this.currentSource() ? this.ds.compileResults.get(this.activeFileId) : undefined;
      if (res && !res.ok && res.line) {
        const lineNo = clamp(res.line, 1, this.editorView.state.doc.lines);
        const line = this.editorView.state.doc.line(lineNo);
        this.editorView.dispatch({ selection: { anchor: line.from + Math.max(0, (res.col ?? 1) - 1) }, scrollIntoView: true });
        this.editorView.focus();
      }
    });
    this.root.querySelectorAll('[data-collapse]').forEach((b) => {
      b.addEventListener('click', () => {
        const which = (b as HTMLElement).dataset.collapse;
        if (which === 'left') this.toggleLeft(true);
        else this.toggleRight(true);
      });
    });
    this.$('#left-expand').addEventListener('click', () => this.toggleLeft(false));
    this.$('#right-expand').addEventListener('click', () => this.toggleRight(false));
  }

  private toggleLeft(collapse: boolean): void {
    this.leftCollapsed = collapse;
    const p = this.$('#left-panel');
    p.classList.toggle('collapsed', collapse);
    this.$('#left-body').classList.toggle('hidden', collapse);
    this.$('#code-card').classList.toggle('hidden', collapse);
    this.$('#left-expand').classList.toggle('hidden', !collapse);
  }

  private toggleRight(collapse: boolean): void {
    this.rightCollapsed = collapse;
    const p = this.$('#right-panel');
    p.classList.toggle('collapsed', collapse);
    this.$('#info-card').classList.toggle('collapsed', collapse);
    this.$('#right-expand').classList.toggle('hidden', !collapse);
  }

  private refreshOpModes(initial: boolean): void {
    const autos = this.ds.opmodes.filter((o) => o.kind === 'auto');
    const teles = this.ds.opmodes.filter((o) => o.kind === 'teleop');
    const all = this.ds.opmodes;

    const pick = (list: OpModeInfo[], cur: { fileId: string; className: string } | null, preferred?: string): { fileId: string; className: string } | null => {
      if (cur && list.some((o) => o.fileId === cur.fileId && o.className === cur.className)) return cur;
      if (preferred) {
        const found = list.find((o) => o.className === preferred || o.name === preferred);
        if (found) return { fileId: found.fileId, className: found.className };
      }
      if (list.length) return { fileId: list[0].fileId, className: list[0].className };
      return null;
    };
    const preferredAuto = this.ds.alliance === 'blue' ? 'ByteKnightsAutoBlue' : 'ByteKnightsAuto';
    this.ds.selectedAuto = pick(autos, this.ds.selectedAuto, preferredAuto);
    this.ds.selectedTeleop = pick(teles, this.ds.selectedTeleop, 'ByteKnightsTeleOp');
    this.ds.selectedSandbox = pick(all, this.ds.selectedSandbox, this.ds.selectedTeleop?.className ?? 'ByteKnightsTeleOp');

    const fill = (sel: HTMLSelectElement, list: OpModeInfo[], cur: { fileId: string; className: string } | null) => {
      sel.innerHTML = '';
      if (!list.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = '(none compiled)';
        sel.appendChild(o);
        return;
      }
      for (const o of list) {
        const opt = document.createElement('option');
        opt.value = keyOf(o.fileId, o.className);
        opt.textContent = `${o.name} — ${o.className}`;
        sel.appendChild(opt);
      }
      if (cur) sel.value = keyOf(cur.fileId, cur.className);
    };
    fill(this.$<HTMLSelectElement>('#sel-auto'), autos, this.ds.selectedAuto);
    fill(this.$<HTMLSelectElement>('#sel-teleop'), teles, this.ds.selectedTeleop);
    fill(this.$<HTMLSelectElement>('#sel-sandbox'), all, this.ds.selectedSandbox);

    // If the currently initialized auto's source no longer compiles, keep but status shows error
    if (initial) {
      // nothing auto-started
    }
  }

  // -------------------------------------------------------------------------
  //  Sandbox tools
  // -------------------------------------------------------------------------
  private bindSandboxTools(): void {
    const w = () => this.ds.world;
    this.root.querySelectorAll('[data-tool]').forEach((b) => {
      b.addEventListener('click', () => {
        const tool = (b as HTMLElement).dataset.tool!;
        const world = w();
        try {
          if (tool === 'spawn-pollen') world.spawnBallInFront('pollen');
          else if (tool === 'spawn-nectarR') world.spawnBallInFront('nectarRed');
          else if (tool === 'spawn-nectarB') world.spawnBallInFront('nectarBlue');
          else if (tool === 'load-4-pollen') world.sandboxLoadMagazine('pollen', 4);
          else if (tool === 'load-4-nectarR') world.sandboxLoadMagazine('nectarRed', 4);
          else if (tool === 'clear-mag') world.sandboxClearMagazine();
          else if (tool === 'clear-field') world.sandboxClearFieldBalls();
          else if (tool === 'enter-nectar') {
            const ok = world.enterNectar();
            if (!ok) this.toast(world.nectarAllowedReason().reason, true);
          } else if (tool === 'tip-red') world.startTip('red');
          else if (tool === 'tip-blue') world.startTip('blue');
          else if (tool === 'clear-faults') {
            world.clearFaults();
            this.toast('Faults cleared');
          } else if (tool === 'teleport-flower') {
            const f = field.flowers.find((x) => x.id === 'left')!;
            const hx = f.x + f.nx * 0.62;
            const hy = f.y + f.ny * 0.62;
            const headingToward = (Math.atan2(f.y - hy, f.x - hx) * 180) / Math.PI;
            world.teleportRobot(hx, hy, headingToward);
          }
        } catch (err: any) {
          this.toast(String(err?.message ?? err), true);
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  //  Right tabs
  // -------------------------------------------------------------------------
  private bindRightTabs(): void {
    this.root.querySelectorAll('.tab').forEach((t) => {
      t.addEventListener('click', () => {
        this.rightTab = (t as HTMLElement).dataset.tab as typeof this.rightTab;
        this.root.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
        this.root.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', (p as HTMLElement).id === `tab-${this.rightTab}`));
        this.uiTick(0, true);
      });
    });
    // Keep the user's scroll position when new events arrive; only auto-follow if they were
    // already at the bottom (otherwise the old render loop snapped back every frame).
    const ev = this.$('#event-lines');
    ev.addEventListener('scroll', () => {
      this.eventStickBottom = ev.scrollHeight - ev.scrollTop - ev.clientHeight < 24;
    }, { passive: true });
    this.$('#tab-log').addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-log-act]')?.dataset.logAct;
      if (!act) return;
      if (act === 'export-shots') this.exportShots();
      else if (act === 'export-matches') this.exportMatches();
      else if (act === 'clear-log') {
        this.ds.world.clearLog();
        this.lastLogKey = '';
        this.uiTick(0, true);
        this.toast('Shot and match log cleared');
      }
    });
  }

  // -------------------------------------------------------------------------
  //  Virtual controller
  // -------------------------------------------------------------------------
  private bindVirtualPad(): void {
    this.root.querySelectorAll<HTMLElement>('[data-vstick]').forEach((el) => {
      const [stick, val] = el.dataset.vstick!.split(':');
      this.input.bindVirtualStick(el, stick as 'lx' | 'ly' | 'rx' | 'ry', Number(val));
    });
    this.root.querySelectorAll<HTMLElement>('[data-vbtn]').forEach((el) => {
      this.input.bindVirtualButton(el, el.dataset.vbtn as any);
    });
    this.root.querySelectorAll<HTMLElement>('[data-vtrig]').forEach((el) => {
      this.input.bindVirtualTrigger(el, el.dataset.vtrig as 'lt' | 'rt');
    });
    const bindClick = (sel: string, fn: () => void) => {
      const el = this.$(sel);
      el.addEventListener('click', fn);
    };
    const press = (code: string, ms = 160) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
      window.setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })), ms);
    };
    bindClick('#vp-q-y', () => press('KeyG'));
    bindClick('#vp-q-r', () => press('KeyR'));
    bindClick('#vp-q-f', () => press('KeyF'));
    bindClick('#vp-q-x', () => press('ShiftLeft'));
    this.$('#vp-collapse').addEventListener('click', () => {
      this.padCollapsed = !this.padCollapsed;
      this.$('#virtual-pad').classList.toggle('collapsed', this.padCollapsed);
      this.$('#vp-collapse').textContent = this.padCollapsed ? '▴' : '▾';
    });
  }

  // -------------------------------------------------------------------------
  //  Modals
  // -------------------------------------------------------------------------
  private bindModal(): void {
    const root = this.$('#modal-root');
    root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t === root || t.classList.contains('modal-backdrop') || t.closest('[data-close]')) {
        this.closeModal();
        return;
      }
      const act = t.closest<HTMLElement>('[data-modal-act]')?.dataset.modalAct;
      if (!act) return;
      if (act === 'export-shots') {
        this.exportShots(this.ds.world.runIndex);
      } else if (act === 'export-matches') {
        this.exportMatches();
      } else if (act === 'results-again') {
        this.audio.stopMatchTimer();
        this.ds.resetMatch({ alliance: this.ds.alliance, startIndex: this.ds.startIndex });
        this.resultsShownForMatch = false;
        const res = this.ds.initAuto();
        this.closeModal();
        if (!res.ok) this.toast(res.error ?? 'INIT failed', true);
        else this.toast('Reset & re-initialized Auto — press START MATCH');
      } else if (act === 'results-sandbox') {
        this.closeModal();
        this.setMode('sandbox');
      } else if (act === 'tuning-reset') {
        const d = defaultTunables();
        this.tunables = d;
        this.ds.setTunables(d);
        this.view.setTunables(d);
        this.view.refreshBoxModel(d);
        this.persistTuning();
        this.syncViewFlags();
        this.renderModalControls();
        this.toast('Tuning reset to defaults');
      } else if (act === 'run-tests') {
        this.runScenarioTestsInModal();
      } else if (act === 'open-calibration') {
        this.openCalibration();
      } else if (act === 'open-settings-back') {
        this.openSettings();
      }
    });
    const onTuneEvent = (e: Event) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      const input = t as HTMLInputElement;
      let changed = false;
      if (t.dataset.tune) {
        const val = Number(input.value);
        setPath(this.tunables, t.dataset.tune, val);
        const lbl = root.querySelector(`[data-tune-val="${t.dataset.tune}"]`);
        if (lbl) lbl.textContent = this.formatTuneVal(t.dataset.tune, val);
        changed = true;
      } else if (t.dataset.tuneSelect) {
        setPath(this.tunables, t.dataset.tuneSelect, t.value);
        changed = true;
      } else if (t.dataset.tuneCheck) {
        setPath(this.tunables, t.dataset.tuneCheck, input.checked);
        changed = true;
      } else if (input.dataset.fail) {
        setPath(this.tunables, input.dataset.fail, input.checked);
        changed = true;
      }
      if (changed) {
        this.ds.setTunables(this.tunables);
        this.view.setTunables(this.tunables);
        this.persistTuning();
        if (this.modalKind === 'settings' && (e.type === 'change' || t.tagName === 'SELECT' || input.type === 'checkbox')) {
          this.updatePlannerChance();
        }
      }
    };
    root.addEventListener('input', onTuneEvent);
    root.addEventListener('change', onTuneEvent);
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.modalKind) this.closeModal();
    });
  }

  private formatTuneVal(path: string, val: number): string {
    let unit = '';
    let step = 0.01;
    for (const g of TUNE_GROUPS) for (const it of g.items) if (it.path === path) { unit = it.unit ?? ''; step = it.step ?? 0.01; }
    if (path === 'shooter.ballMassKg' || path === 'shooter.nectarMassKg') {
      // scoring-element masses are specified in pounds (POLLEN 0.055 lb, NECTAR 0.091 lb)
      return `${val.toFixed(5)} kg (${(val / 0.45359237).toFixed(3)} lb)`;
    }
    const digits = Math.abs(val) >= 100 ? 0 : Math.max(0, Math.min(5, Math.ceil(-Math.log10(Math.max(step, 1e-6)))));
    return val.toFixed(digits) + (unit ? ' ' + unit : '');
  }

  private openModal(kind: 'results' | 'settings' | 'controls' | 'tests' | 'rules' | 'calibration', html: string): void {
    this.modalKind = kind;
    const root = this.$('#modal-root');
    root.innerHTML = `<div class="modal-backdrop"><div class="modal-card ${kind}"><button class="modal-close" data-close>✕</button>${html}</div></div>`;
    root.classList.remove('hidden');
  }

  private closeModal(): void {
    this.modalKind = null;
    const root = this.$('#modal-root');
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  private openCalibration(): void {
    this.openModal(
      'calibration',
      `<div class="modal-title">Real-Hardware Calibration Guide</div>
       <div class="modal-sub">The defaults are CAD/manual estimates. Calibrate in this order on the real robot, enter measured values in <b>Tuning &amp; Failures</b>, and use the Shot Log + Matches CSV to check the ballistics model. Changes apply live and persist in this browser.</div>
       <div class="calib-grid">
         <div class="calib-step">
           <div class="calib-num">1</div>
           <div><b>Servo endpoints &amp; geometry</b>
             <p>Command turret/hood/gate/flower arm through their range and read measured servo values or physical angles. Update <code>gate.closedPos</code>, <code>gate.openPos</code>, <code>gate.stopDeg</code>, <code>gate.feedOpenThreshold</code>, <code>flowerArm.stowedPos/midPos/scoopPos</code>, <code>shooter.launchAngleMinDeg/MaxDeg</code>, <code>servos.hoodSafeMin/Max</code> and <code>turret.cmdMinDeg/cmdMaxDeg</code>. Use the box/CAD view and telemetry degrees to confirm direction and limits (−72°..+170° software inside −76°..+174° hard stops). Calibrate <code>servos.gateSlewPerS</code>, <code>hoodSlewPerS</code> and <code>flowerSlewPerS</code> from measured travel time.</p></div>
         </div>
         <div class="calib-step">
           <div class="calib-num">2</div>
           <div><b>Drive, odometry &amp; IMU</b>
             <p>Confirm motor directions, mecanum roller orientation, wheel radius (52 mm CAD) and gearing. Set <code>pinpoint.setOffsets(139.5, 20.0, MM)</code> in code to match the real pod positions; push the robot 2 m straight and tune <code>sensors.podWheelDiameterM</code>, <code>sensors.odomNoisePerM</code> and <code>sensors.odomSlipDuringAccel</code> (plus <code>imuDriftDegPerS</code>, <code>imuNoiseDeg</code>) so Pinpoint pose matches tape measurements.</p></div>
         </div>
         <div class="calib-step">
           <div class="calib-num">3</div>
           <div><b>Limelight &amp; AprilTags</b>
             <p>On the Limelight, choose family <code>apriltag3_36h11_classic</code>, 82.55 mm tag size and upload a BIOBUZZ <code>.fmap</code> from <code>public/fmaps/</code> (match the current HIVE state, or use the field map). Filter to your alliance’s raised CELL IDs (Red 34–37 near / 30–33 far; Blue 38–41 near / 42–45 far). Lower the arm to DRIVE and confirm telemetry shows <code>LOCK tid ... dist ...</code>; adjust <code>sensors.cameraFwdM/LeftM/HeightM/PitchDeg</code> and FOV until reported distance matches tape. Start with realistic noise/latency, then set <code>llDropoutRatePerS</code>, <code>llDropoutS</code>, <code>llMisreadRatePerS</code>, <code>llWrongCellRatePerS</code> and <code>llGlitchHoldS</code> from observed field behavior.</p></div>
         </div>
         <div class="calib-step">
           <div class="calib-num">4</div>
           <div><b>Shooter ballistics &amp; shot log</b>
             <p>In Sandbox, load 4 pollen, fix hood/RPM and fire from several known distances (1 m, 1.5 m, 2 m, 2.5 m). Open <b>Shot Log</b>, inspect <code>distance_m, rpm, hood_deg, speed_mps, aim_error_deg, predicted_chance, outcome</code>, and export the CSV. Tune <code>shooter.grip</code> (0.6–1.0), <code>liftCoef</code>, <code>dragCd</code>, <code>compressionM</code> and the error spreads <code>eRpm/eHoodDeg/eHeadDeg/eSpdPct/eAeroPct</code> so the calibration table’s mean predicted % tracks actual % and the Brier score drops. Keep the physical scatter settings honest: the same values drive both live physics and the predicted chance.</p></div>
         </div>
         <div class="calib-step">
           <div class="calib-num">5</div>
           <div><b>Feed, sensors &amp; make-chance gate</b>
             <p>Verify <code>intake.sensorThresholdMm</code> counts each pollen once at the real sensor height and stops at 4. Measure gate-to-launch delay and burst gap, then set <code>shooter.feedDelayS</code> and <code>feedIntervalS</code>. In TeleOp, watch telemetry <code>ShotChance</code> and <code>Feed</code>; adjust <code>SHOT_CHANCE_MIN</code> in the Java sample (default 0.70) to trade cycle time for accuracy. <code>ShotPredictor</code> is a simulator helper — port its launch-scatter estimator to the real robot with your calibrated constants.</p></div>
         </div>
         <div class="calib-step">
           <div class="calib-num">6</div>
           <div><b>Validate against matches</b>
             <p>Run the <b>Tests</b> scenarios (built-in samples/default tuning) to verify the simulator itself. Then run a full Red and Blue AUTO and a TELEOP match: export <b>Matches CSV</b> and compare <code>auto_pts, total_pts, tips, shots, accuracy_pct, avg_predicted_pct, brier_score</code>. If you changed defaults, note them in your engineering notebook; use <b>Reset tuning defaults</b> only after exporting your calibration values.</p></div>
         </div>
       </div>
       <div class="rule-foot">
         <div class="tune-title">Quick calibration map</div>
         <ul class="guide-list">
           <li><b>Servos &amp; mechanisms:</b> gate, flowerArm, servos, turret, shooter.launchAngleMin/Max.</li>
           <li><b>Drivetrain &amp; odometry:</b> robot, sensors.pod/odom/imu.</li>
           <li><b>Vision:</b> sensors.camera*, llFov*, llLatencyS, ll*Noise*, llDropout*, llMisread*, llWrongCell*, llGlitchHoldS.</li>
           <li><b>Shooter &amp; ballistics:</b> shooter.*, planner error fields; validate with Shot Log calibration + Brier score.</li>
           <li><b>Rules &amp; timing:</b> game.*; see the Rules modal for TU15 interpretations and Q&amp;A checks.</li>
         </ul>
       </div>
       <div class="modal-actions">
         <button class="btn" data-modal-act="open-settings-back">Back to Tuning</button>
         <button class="btn primary" data-close>Close</button>
       </div>`
    );
  }

  private openRules(): void {
    const rows = RULES_INTERPRETATIONS.map(
      (r) => `<tr>
        <td><b>${esc(r.rule)}</b></td>
        <td class="rule-ref">${esc(r.ref)}</td>
        <td>${esc(r.implementation)}</td>
        <td class="rule-confirm">${r.confirm ? esc(r.confirm) : '—'}</td>
      </tr>`
    ).join('');
    const notSim = RULES_NOT_SIMULATED.map((s) => `<li>${esc(s)}</li>`).join('');
    this.openModal(
      'rules',
      `<div class="modal-title">TU15 Rules &amp; Interpretations</div>
       <div class="modal-sub">How the simulator reads the BIOBUZZ TU15 rules, with manual references and edge cases to confirm with the event Head Referee / official Q&A. This is a simulator aid, not an official ruling — adjust constants in <code>src/sim/world.ts</code> or Tuning if your event clarifies a call.</div>
       <table class="rules-table">
         <thead><tr><th>Rule / topic</th><th>Reference</th><th>Simulator implementation</th><th>Confirm with Q&amp;A</th></tr></thead>
         <tbody>${rows}</tbody>
       </table>
       <div class="rule-foot">
         <div class="tune-title">Not simulated / assumptions</div>
         <ul class="guide-list">${notSim}</ul>
       </div>
       <div class="modal-actions">
         <button class="btn primary" data-close>Close</button>
       </div>`
    );
  }

  private openTests(): void {
    this.openModal(
      'tests',
      `<div class="modal-title">Scenario Regression Runner</div>
       <div class="modal-sub">Runs the built-in scripted checks on fresh simulator instances using the built-in sample OpModes and default tuning. Your current match, editor code and tuning are not changed.</div>
       <div id="tests-output" class="tests-output"><div class="tests-empty">Press “Run all scenarios” to run the checks.</div></div>
       <div class="modal-actions">
         <button class="btn" data-modal-act="run-tests">▶ Run all scenarios</button>
         <button class="btn primary" data-close>Close</button>
       </div>`
    );
  }

  private runScenarioTestsInModal(): void {
    const root = this.$('#modal-root');
    const out = root.querySelector('#tests-output') as HTMLElement | null;
    const btn = root.querySelector<HTMLButtonElement>('[data-modal-act="run-tests"]');
    if (!out) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Running…';
    }
    out.innerHTML = `<div class="tests-empty">Running scenarios…</div>`;
    // yield one frame so the button/status repaint before the synchronous runner starts
    window.setTimeout(() => {
      if (this.modalKind !== 'tests') return;
      const results = runAllScenarios();
      const passed = results.filter((r) => r.pass).length;
      const rows = results
        .map(
          (r) => `<div class="test-row ${r.pass ? 'pass' : 'fail'}">
            <div class="test-head">
              <span class="test-status">${r.pass ? 'PASS' : 'FAIL'}</span>
              <b>${esc(r.name)}</b>
              <span class="test-ms">${r.ms.toFixed(0)} ms</span>
            </div>
            <div class="test-detail">${esc(r.detail)}</div>
          </div>`
        )
        .join('');
      out.innerHTML = `<div class="tests-summary ${passed === results.length ? 'pass' : 'fail'}">${passed} / ${results.length} scenarios passed</div>${rows}`;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '▶ Run all scenarios';
      }
    }, 20);
  }

  private renderModalControls(): void {
    if (this.modalKind !== 'settings') return;
    const root = this.$('#modal-root');
    for (const g of TUNE_GROUPS) {
      for (const it of g.items) {
        const val = getPath(this.tunables, it.path);
        if (it.kind === 'select') {
          const sel = root.querySelector<HTMLSelectElement>(`select[data-tune-select="${it.path}"]`);
          if (sel) sel.value = String(val);
        } else if (it.kind === 'check') {
          const chk = root.querySelector<HTMLInputElement>(`input[data-tune-check="${it.path}"]`);
          if (chk) chk.checked = !!val;
        } else {
          const slider = root.querySelector<HTMLInputElement>(`input[data-tune="${it.path}"]`);
          if (slider) slider.value = String(val);
          const lbl = root.querySelector(`[data-tune-val="${it.path}"]`);
          if (lbl) lbl.textContent = this.formatTuneVal(it.path, Number(val));
        }
      }
    }
  }

  private openSettings(): void {
    const groupsHtml = TUNE_GROUPS.map(
      (g) => `
      <div class="tune-group">
        <div class="tune-title">${esc(g.title)}</div>
        ${g.items
          .map((it) => {
            if (it.kind === 'select') {
              const cur = String(getPath(this.tunables, it.path));
              const opts = (it.options ?? []).map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
              return `<label class="tune-row tune-row-select">
                <span class="tune-name">${esc(it.label)}</span>
                <select data-tune-select="${it.path}">${opts}</select>
              </label>`;
            }
            if (it.kind === 'check') {
              const cur = !!getPath(this.tunables, it.path);
              return `<label class="tune-row tune-row-check">
                <span class="tune-name">${esc(it.label)}</span>
                <input type="checkbox" data-tune-check="${it.path}" ${cur ? 'checked' : ''} />
              </label>`;
            }
            const val = Number(getPath(this.tunables, it.path));
            return `<label class="tune-row">
              <span class="tune-name">${esc(it.label)}</span>
              <input type="range" data-tune="${it.path}" min="${it.min}" max="${it.max}" step="${it.step}" value="${val}" />
              <span class="tune-val" data-tune-val="${it.path}">${this.formatTuneVal(it.path, val)}</span>
            </label>`;
          })
          .join('')}
      </div>`
    ).join('');
    const failHtml = FAILURE_TOGGLES.map((f) => {
      const checked = !!getPath(this.tunables, f.path);
      return `<label class="fail-row">
        <input type="checkbox" data-fail="${f.path}" ${checked ? 'checked' : ''} />
        <span><b>${esc(f.label)}</b><i>${esc(f.desc)}</i></span>
      </label>`;
    }).join('');
    this.openModal(
      'settings',
      `<div class="modal-title">Tuning &amp; Failure Modes</div>
       <div class="modal-sub">Values are simulator estimates reconstructed from the CAD and game manual — tune them to match your real robot. Changes apply live.</div>
       <div class="settings-grid">
         <div class="settings-col">${groupsHtml}</div>
         <div class="settings-col">
           <div class="tune-group">
             <div class="tune-title">Planner — Shot chance at current robot position</div>
             <div id="planner-chance" class="chance-box">Calculating…</div>
           </div>
           <div class="tune-group">
             <div class="tune-title">Failure Mode Modeling</div>
             ${failHtml}
           </div>
           <div class="modal-actions">
             <button class="btn" data-modal-act="open-calibration">Calibration guide</button>
             <button class="btn" data-modal-act="tuning-reset">Reset tuning defaults</button>
             <button class="btn primary" data-close>Done</button>
           </div>
         </div>
       </div>`
    );
    this.updatePlannerChance();
  }

  /** Monte-Carlo planner hit-chance readout for every planner setting in the Tuning modal. */
  private updatePlannerChance(): void {
    const root = this.$('#modal-root');
    const el = root.querySelector('#planner-chance') as HTMLElement | null;
    if (!el) return;
    try {
      const w = this.ds.world;
      const up = w.hiveSolids.up[w.alliance];
      const pl = this.tunables.planner;
      const kinds: Array<'pollen' | 'nectar'> =
        pl.ballKind === 'both' ? ['pollen', 'nectar'] : [pl.ballKind];
      const results = kinds.map((k) => ({ kind: k, r: plannerShotChance(this.tunables, w.robot.x, w.robot.y, up, k) }));
      const main = results[0].r;
      const pct = (x: number) => `${Math.round(x * 100)}%`;
      const big = results.map(({ kind, r }) =>
        pl.ballKind === 'both' && kind === 'nectar'
          ? ''
          : `${pct(r.chance)}${pl.ballKind === 'both' ? ` <span style="font-size:13px;color:#b9c9dc">POLLEN / ${pct(results[1].r.chance)} NECTAR</span>` : ''}`
      ).join('');
      if (!main.samples) {
        el.innerHTML = `<div class="chance-big">0%</div><div>${esc(main.why || 'no ballistic solution from here')}</div>`;
        return;
      }
      // Match-estimate cycle from the planner's hidden Match group (pickup time + driving speed)
      const distToT = Math.hypot(
        up.M0[0] + up.wH[0] * 6.2 * 0.0254 - w.robot.x,
        up.M0[1] + up.wH[1] * 6.2 * 0.0254 - w.robot.y
      );
      const toSpotS = (distToT / 0.0254) / Math.max(1, pl.driveSpeedInS);
      const cycleS = pl.reloadS + toSpotS + pl.burstN * pl.burstGapS;
      const solveLine = pl.rpmMode === 'fixed'
        ? `Fixed <b>${pl.rpmAt.toFixed(0)} rpm</b>`
        : `Best hood <b>${main.hoodDeg.toFixed(1)}°</b> · <b>${main.rpm.toFixed(0)} rpm</b> (${main.speed.toFixed(2)} m/s)`;
      el.innerHTML = `<div class="chance-big">${big}</div>
        <div>${solveLine} · ${main.samples} shots per ball · burst ${pl.burstN}</div>
        <div>Match estimate: pickup <b>${pl.reloadS.toFixed(1)} s</b> + drive <b>${toSpotS.toFixed(1)} s</b> @ ${pl.driveSpeedInS.toFixed(0)} in/s + shot gap → ≈ <b>${cycleS.toFixed(1)} s</b>/cycle</div>
        <div class="chance-sub">Aimed at the centre of the raised CELL opening. Includes the ± error settings, moving-while-shooting conditions, burst dip/recovery, aero, robot-size fit and HIVE tolerances. Live physics still uses the robot's real pose and velocities.</div>`;
    } catch {
      el.textContent = 'Chance estimate unavailable.';
    }
  }

  private openControls(): void {
    this.openModal(
      'controls',
      `<div class="modal-title">Controls &amp; Quick Guide</div>
       <div class="modal-sub">BIOBUZZ match simulation — solo ByteKnights V4 robot. Keyboard, USB/Bluetooth gamepad (standard mapping) and the on-screen pad all drive <b>gamepad1</b>. Keys below are shown as <b>keyboard / gamepad</b>.</div>
       <div class="controls-grid">
         <div>
           <h4>Driver controls (default TeleOp)</h4>
           <table class="keytable">
             <tr><td>W A S D / Left stick</td><td>Field-centric mecanum drive / strafe: W = away from audience, A/D = field left/right, independent of robot heading. Left/Right arrows (right stick X) rotate the chassis.</td></tr>
             <tr><td>Left Shift / RT</td><td>Hold to run intake R1-R3 + transfer R4-R5; stops at 4 elements. POLLEN ONLY: 76 mm opening, 92 mm NECTAR cannot enter.</td></tr>
             <tr><td>Left Ctrl or X / LT</td><td>Hold to reverse intake + transfer (rollers default BRAKE, backing the stack up / ejecting).</td></tr>
             <tr><td>Space / A</td><td>Toggle feed request. Gate opens only when flywheel is ON, near target RPM, balls are held, and feed is requested. Transfer waits ~0.14 s for the gate, then feeds one pollen at a time; stops automatically at 0. Turning flywheel OFF closes the gate and cancels feed.</td></tr>
             <tr><td>F / B</td><td>Cycle flower arm: UP 80 &rarr; DRIVE 73 &rarr; DOWN 0 low blade. TeleOp starts in DRIVE so the turret Limelight is clear immediately (auto-aim starts ON); UP blocks the camera. Drive into a FLOWER with the arm DOWN and intake running; holding DOWN drops pollen onto the tile for intake to catch. Blade can stick occasionally - back off and re-approach.</td></tr>
             <tr><td>G / Y</td><td>Toggle shooter flywheels ON/OFF (closed-loop velocity).</td></tr>
             <tr><td>R / X</td><td>Toggle Limelight auto-aim. It starts ON when TeleOp begins, with the flower arm already in DRIVE so the camera is clear. The turret is world-locked to the HIVE while the robot turns (holds last aim if the tag drops), limited to -72..+170 deg. Auto-aim fixes hood ~63 deg and solves RPM from range; manual turret/hood inputs are ignored while ON.</td></tr>
             <tr><td>Q/E, Z/C / LB/RB</td><td>Manual turret left / right (only when auto-aim is OFF).</td></tr>
             <tr><td>Up / Down / D-pad</td><td>Manual hood angle up / down, 62-83 deg (only when auto-aim is OFF). Manual flywheel target is 3700 rpm.</td></tr>
           </table>
         </div>
         <div>
           <h4>Match format (BIOBUZZ TU15)</h4>
           <ul class="guide-list">
             <li><b>30 s AUTO</b> — LEAVE (3), PARK in LOADING ZONE (5), HIVE TIP (20 each).</li>
             <li><b>8 s transition</b> — OpModes stop, drivers pick up controllers, TeleOp is auto-armed via INIT.</li>
             <li><b>2:00 TELEOP</b> — PARK (5), HIVE TIP (20), upward-CELL elements (2 each at end), FLOWER scoring-volume elements (2 each) with bottom NECTAR bonus (+5), GARDEN elements (1 each at end).</li>
             <li>FLOWER scoring volume is between the middle ring and top ring (CAD); NECTAR entering a FLOWER before the last 60 s is a <b>G410 major foul per NECTAR</b> (the placement still scores at the end). At 1:00 all remaining NECTAR may be entered; earlier, 1 NECTAR unlocks per HIVE TIP (G426).</li>
             <li>HIVE TIPs completed before TELEOP starts count as AUTO tips; after that they count as TELEOP tips. Final CELL/FLOWER/GARDEN/TELEOP-PARK scoring is evaluated after all robots and elements come to rest.</li>
             <li>Max 4 controlled elements at a time (G407); a 5th pollen physically fits under the front roller unless code stops intake. Turret hard stops at −76° / +174° with software limits −72° / +170° (4° inside the stops).</li>
             <li><b>CAD/MATH vs GUESS/UNKNOWN:</b> CAD geometry and math (wheel 72 mm, 6000 rpm 1:1, exit 349−70.5·cos(hood) mm, hood 62–83°, 1.165° turret per servo degree) are defaults. Servo endpoint values/direction, shooter grip, sensor threshold, feed rate, blade side tolerance and blade stick chance are explicitly named sliders/settings (GUESS/UNKNOWN) — calibrate them on the real robot.</li>
             <li>RP: SWARM ≥16 LEAVE+PARK pts (alliance-wide) · POLLINATOR #1 4 tips · POLLINATOR #2 7 tips · WIN 3 / TIE 1.</li>
             <li><b>Sandbox</b> — no clock, spawn elements, load magazine, flip hives, teleport, clear faults, run any OpMode.</li>
           </ul>
         </div>
       </div>`
    );
  }

  private openResults(): void {
    const w = this.ds.world;
    const s = w.finalScore ?? w.computeScore();
    const f = (n: number) => `${n > 0 ? '+' : ''}${n}`;
    const flowerRows = s.flowers
      .map(
        (fl) => `<tr><td>${esc(fl.id)}</td><td>${fl.balls}</td><td>${fl.pollen}</td><td>${fl.nectarOwn}/${fl.nectarEnemy}</td><td>${fl.owner ?? '—'}</td><td>${f(fl.ownedPoints)}</td><td>${f(fl.bottomBonus)}</td></tr>`
      )
      .join('');
    const foulRows = s.fouls.length
      ? s.fouls.map((fo) => `<tr><td>${esc(fo.rule)}</td><td>${esc(fo.type.toUpperCase())}</td><td>${esc(fo.desc)}</td></tr>`).join('')
      : `<tr><td colspan="3" class="muted">No fouls</td></tr>`;
    const rpChip = (ok: boolean, label: string, progress: string) =>
      `<span class="rp-result ${ok ? 'ok' : ''}">${ok ? '✓' : '○'} ${label} <i>${progress}</i>${ok ? ' +1 RP' : ''}</span>`;
    const runShots = w.shotLog.filter((x) => x.run === w.runIndex);
    const st = shotStats(runShots);
    const cal = shotCalibration(runShots);
    const outLabel = (o: string) => o.replace('_', ' ');
    const shotRows = runShots
      .slice(-30)
      .reverse()
      .map(
        (x) => `<tr><td>${x.id}</td><td>${x.t.toFixed(1)}s</td><td>${esc(x.kind)}</td><td>${x.distanceM.toFixed(2)}</td><td>${x.rpm.toFixed(0)}</td><td>${x.hoodDeg.toFixed(1)}°</td><td>${x.aimErrorDeg.toFixed(2)}°</td><td>${x.predictedChance === null ? '—' : Math.round(x.predictedChance * 100) + '%'}</td><td class="out-${x.outcome.toLowerCase()}">${esc(outLabel(x.outcome))}</td></tr>`
      )
      .join('');
    const shotCard = `<div class="res-card wide">
          <h4>SHOTS THIS MATCH <span>${st.shots} fired · ${st.scored} scored · ${st.accuracyPct.toFixed(0)}%${cal.n ? ` · pred ${cal.predictedPct.toFixed(0)}% · Brier ${cal.brier.toFixed(2)}` : ''}</span></h4>
          ${st.shots ? `<table class="restable comp logtable"><tr><th>Shot</th><th>Time</th><th>Ball</th><th>Dist m</th><th>RPM</th><th>Hood</th><th>Aim err</th><th>Pred</th><th>Outcome</th></tr>${shotRows}</table>${st.shots > 30 ? '<div class="muted">Showing the latest 30 shots — export the CSV for all shots.</div>' : ''}` : '<div class="muted">No shots launched in this match.</div>'}
        </div>`;
    this.openModal(
      'results',
      `<div class="results-head">
        <div>
          <div class="modal-title">MATCH COMPLETE</div>
          <div class="modal-sub">Alliance ${this.ds.alliance.toUpperCase()} · ${esc(this.currentStartLabel())}</div>
        </div>
        <div class="results-total"><span>MATCH TOTAL</span><b>${s.matchTotal}</b><small>+ ${s.foulPointsToOpponent} foul pts to opponent</small></div>
      </div>
      <div class="results-grid">
        <div class="res-card">
          <h4>AUTO <span>${s.auto.total} pts</span></h4>
          <table class="restable">
            <tr><td>LEAVE</td><td>${s.auto.leave ? '✓' : '—'}</td><td>${s.auto.leave}</td></tr>
            <tr><td>PARK (LOADING ZONE)</td><td>${s.auto.park ? '✓' : '—'}</td><td>${s.auto.park}</td></tr>
            <tr><td>HIVE TIP</td><td></td><td>${s.auto.tip}</td></tr>
            <tr class="sum"><td>TOTAL</td><td></td><td>${s.auto.total}</td></tr>
          </table>
        </div>
        <div class="res-card">
          <h4>TELEOP <span>${s.teleop.total} pts</span></h4>
          <table class="restable">
            <tr><td>PARK</td><td>${s.teleop.park ? '✓' : '—'}</td><td>${s.teleop.park}</td></tr>
            <tr><td>HIVE TIP</td><td></td><td>${s.teleop.tip}</td></tr>
            <tr><td>CELL elements (${s.cellCount})</td><td></td><td>${s.teleop.cell}</td></tr>
            <tr><td>FLOWER owned elements</td><td></td><td>${s.teleop.flowerOwned}</td></tr>
            <tr><td>FLOWER bottom NECTAR bonus</td><td></td><td>${s.teleop.flowerBottom}</td></tr>
            <tr><td>GARDEN elements (${s.gardenCount})</td><td></td><td>${s.teleop.garden}</td></tr>
            <tr class="sum"><td>TOTAL</td><td></td><td>${s.teleop.total}</td></tr>
          </table>
        </div>
        <div class="res-card wide">
          <h4>FLOWERS</h4>
          <table class="restable comp">
            <tr><th>Flower</th><th>Elements</th><th>Pollen</th><th>Nectar own/enemy</th><th>Owner</th><th>Owned pts</th><th>Bottom bonus</th></tr>
            ${flowerRows}
          </table>
        </div>
        ${shotCard}
        <div class="res-card">
          <h4>RANKING POINTS</h4>
          <div class="rp-list">
            ${rpChip(s.rp.swarm, 'SWARM', `${s.rp.swarmProgress}/16 leave+park pts`)}
            ${rpChip(s.rp.pollinator1, 'POLLINATOR #1', `${s.rp.tipsProgress}/4 tips`)}
            ${rpChip(s.rp.pollinator2, 'POLLINATOR #2', `${s.rp.tipsProgress}/7 tips`)}
            <span class="rp-result">WIN +3 / TIE +1 <i>opponent not simulated</i></span>
            <span class="rp-result">Solo robot <i>SWARM is alliance-wide (max 13 solo); partner robot not simulated</i></span>
          </div>
        </div>
        <div class="res-card">
          <h4>FOULS</h4>
          <table class="restable comp"><tr><th>Rule</th><th>Type</th><th>Description</th></tr>${foulRows}</table>
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn" data-modal-act="export-shots">Export Shots CSV</button>
        <button class="btn" data-modal-act="export-matches">Export Matches CSV</button>
        <button class="btn" data-close>Inspect field</button>
        <button class="btn" data-modal-act="results-sandbox">Open Sandbox</button>
        <button class="btn primary" data-modal-act="results-again">Reset &amp; INIT Auto</button>
      </div>`
    );
  }

  // -------------------------------------------------------------------------
  //  Keyboard shortcuts (outside driving keys)
  // -------------------------------------------------------------------------
  handleKey(e: KeyboardEvent): void {
    if (!this.modalKind && e.code === 'Escape') {
      // nothing
    }
  }

  // -------------------------------------------------------------------------
  //  Per-frame UI sync (throttled internally)
  // -------------------------------------------------------------------------
  frame(dtMs: number): void {
    this.uiAccum += dtMs;
    if (this.uiAccum >= 75) {
      const d = this.uiAccum;
      this.uiAccum = 0;
      this.uiTick(d, false);
    }
  }

  private processNewEvents(): void {
    const events = this.ds.world.events;
    if (events.length < this.lastEventsCount) this.lastEventsCount = 0;
    if (events.length > this.lastEventsCount) {
      for (let i = this.lastEventsCount; i < events.length; i++) {
        const e = events[i];
        this.audio.playEvent(e.severity, e.type, e.msg);
      }
      this.lastEventsCount = events.length;
    }
  }

  private uiTick(_dt: number, force: boolean): void {
    const ds = this.ds;
    const w = ds.world;
    this.processNewEvents();
    const mode = ds.mode;
    const matchState = ds.matchState;

    // ---- mode / alliance / start labels ----
    this.$('#mode-match').classList.toggle('active', mode === 'match');
    this.$('#mode-sandbox').classList.toggle('active', mode === 'sandbox');
    this.$('#alliance-red').classList.toggle('active', ds.alliance === 'red');
    this.$('#alliance-blue').classList.toggle('active', ds.alliance === 'blue');
    this.$('#mode-badge').textContent = mode === 'match' ? 'MATCH' : 'SANDBOX';
    this.$('#match-controls').classList.toggle('hidden', mode !== 'match');
    this.$('#sandbox-controls').classList.toggle('hidden', mode !== 'sandbox');
    this.$('#btn-skip').classList.toggle('hidden', mode !== 'match');

    // ---- Driver Station status & buttons ----
    const cur = ds.currentRun();
    const autoRun = ds.findAutoRun();
    const teleRun = ds.findTeleopRun();
    const sbRun = ds.findSandboxRun();
    let statusText = '';
    let dotClass = 'idle';
    if (mode === 'match') {
      if (matchState === 'pre') {
        const auto = ds.opmodes.find((o) => ds.selectedAuto && o.fileId === ds.selectedAuto.fileId && o.className === ds.selectedAuto.className);
        statusText = autoRun ? `Robot initialized: ${autoRun.className}${autoRun.error ? ' — ERROR: ' + autoRun.error : ' — press START MATCH'}` : `Select an @Autonomous OpMode and press INIT (${auto?.name ?? 'none selected'}).`;
        dotClass = autoRun ? (autoRun.error ? 'error' : 'ready') : 'idle';
      } else if (matchState === 'countdown') {
        statusText = 'Match start pressed — countdown…';
        dotClass = 'warn';
      } else if (matchState === 'auto') {
        statusText = `AUTO running — ${autoRun?.className ?? 'no OpMode'}${autoRun?.error ? ' — ERROR: ' + autoRun.error : ''}`;
        dotClass = autoRun?.error ? 'error' : 'running';
      } else if (matchState === 'transition') {
        statusText = `Transition — TeleOp ${ds.teleopArmed ? 'auto-armed' : 'not armed'}. Drivers pick up controllers.`;
        dotClass = 'warn';
      } else if (matchState === 'teleop') {
        statusText = `TELEOP running — ${teleRun ? teleRun.className + ' (' + teleRun.status + ')' : 'no OpMode'}${teleRun?.error ? ' — ERROR: ' + teleRun.error : ''}`;
        dotClass = teleRun?.error ? 'error' : teleRun ? 'running' : 'warn';
      } else {
        statusText = 'Match complete — results available.';
        dotClass = 'idle';
      }
    } else {
      statusText = sbRun ? `${sbRun.className}: ${sbRun.status}${sbRun.error ? ' — ERROR: ' + sbRun.error : ''}` : 'Sandbox — select an OpMode and press INIT.';
      dotClass = sbRun ? (sbRun.error ? 'error' : sbRun.status === 'running' ? 'running' : sbRun.status === 'initialized' ? 'ready' : 'idle') : 'idle';
    }
    this.$('#ds-status').textContent = statusText;
    this.$('#ds-dot').className = 'status-dot ' + dotClass;
    this.$('#auto-run-status').textContent = autoRun ? `${autoRun.className} · ${autoRun.status}${autoRun.error ? ' · ERR' : ''}` : 'not initialized';
    this.$('#teleop-run-status').textContent = teleRun ? `${teleRun.className} · ${teleRun.status}${teleRun.error ? ' · ERR' : ''}` : ds.teleopArmed ? 'armed' : 'not initialized';

    const matchPre = mode === 'match' && matchState === 'pre';
    const anyRunning = mode === 'match' && ['countdown', 'auto', 'transition', 'teleop'].includes(matchState);
    const setDisabled = (sel: string, dis: boolean) => {
      const b = this.$<HTMLButtonElement>(sel);
      if (b.disabled !== dis) b.disabled = dis;
    };
    if (mode === 'match') {
      setDisabled('#btn-init-auto', !matchPre);
      setDisabled('#btn-init-teleop', !(matchPre || matchState === 'transition' || (matchState === 'teleop' && (!teleRun || teleRun.finished))));
      setDisabled('#btn-start', !matchPre);
      setDisabled('#btn-stop', !anyRunning && matchState !== 'teleop');
      setDisabled('#btn-reset', false);
      this.$('#btn-skip').classList.toggle('hidden', !(matchState === 'auto' || matchState === 'transition'));
      const startBtn = this.$<HTMLButtonElement>('#btn-start');
      startBtn.classList.toggle('pulse', matchPre && !!autoRun && !autoRun.error);
    } else {
      setDisabled('#sb-init', false);
      setDisabled('#sb-start', !sbRun || sbRun.finished || sbRun.status === 'running');
      setDisabled('#sb-stop', !sbRun || sbRun.finished);
    }

    // ---- HUD ----
    const score = w.finalScore ?? w.computeScore();
    const showScore = mode === 'match' && matchState !== 'pre' && matchState !== 'countdown';
    this.$('#hud-auto').textContent = showScore ? String(score.auto.total) : '—';
    this.$('#hud-teleop').textContent = showScore ? String(score.teleop.total) : '—';
    this.$('#hud-total').textContent = showScore ? String(score.matchTotal) : '—';
    this.$('#hud-tips').textContent = showScore ? String(score.tipsTotal) : '—';
    const rpSwarm = this.$('#rp-swarm');
    rpSwarm.textContent = `SWARM ${Math.min(score.rp.swarmProgress, 16)}/16`;
    rpSwarm.classList.toggle('done', score.rp.swarm);
    const rpP1 = this.$('#rp-p1');
    rpP1.textContent = `POLLINATOR 1 ${Math.min(score.rp.tipsProgress, 4)}/4`;
    rpP1.classList.toggle('done', score.rp.pollinator1);
    const rpP2 = this.$('#rp-p2');
    rpP2.textContent = `POLLINATOR 2 ${Math.min(score.rp.tipsProgress, 7)}/7`;
    rpP2.classList.toggle('done', score.rp.pollinator2);

    const phaseEl = this.$('#hud-phase');
    const clockEl = this.$('#hud-clock');
    const countEl = this.$('#count-overlay');
    const progressFill = this.$('#hud-progress-fill');
    let phaseLabel = '';
    let clockText = '';
    let progress = 0;
    let countText = '';
    if (mode === 'sandbox') {
      phaseLabel = 'SANDBOX · FREE PLAY';
      phaseEl.className = 'hud-phase sandbox';
      const mins = Math.floor(w.time / 60);
      const secs = Math.floor(w.time % 60);
      clockText = `${mins}:${secs.toString().padStart(2, '0')}`;
      progress = 0;
    } else {
      const mapping: Record<string, string> = {
        pre: 'MATCH READY',
        countdown: 'COUNTDOWN',
        auto: 'AUTONOMOUS',
        transition: 'TRANSITION',
        teleop: 'TELEOPERATED',
        ended: 'MATCH COMPLETE',
      };
      phaseLabel = mapping[matchState] ?? matchState;
      phaseEl.className = 'hud-phase ' + matchState;
      const secs = ds.clockSeconds() ?? 0;
      // Table 9-1: during the AUTO-to-TELEOP transition the field timer shows 0:08 down to 0:01.
      clockText = matchState === 'transition' ? formatClock(Math.max(0, ds.transitionLeft)) : formatClock(secs);
      if (matchState === 'countdown') {
        countText = String(Math.max(1, Math.ceil(ds.countdownLeft)));
      } else if (matchState === 'auto') {
        progress = 1 - ds.autoLeft / Math.max(1, this.tunables.game.autoTimeS);
      } else if (matchState === 'transition') {
        progress = 1 - ds.transitionLeft / Math.max(1, this.tunables.game.transitionTimeS);
      } else if (matchState === 'teleop') {
        progress = 1 - ds.teleopLeft / Math.max(1, this.tunables.game.teleopTimeS);
      } else if (matchState === 'ended') {
        progress = 1;
      }
    }
    phaseEl.textContent = phaseLabel;
    clockEl.textContent = clockText;
    clockEl.classList.toggle('warning', mode === 'match' && matchState === 'teleop' && ds.teleopLeft <= 20);
    clockEl.classList.toggle('auto', mode === 'match' && matchState === 'auto');
    progressFill.style.width = `${clamp(progress, 0, 1) * 100}%`;
    if (ds.paused) countText = 'PAUSED';
    countEl.textContent = countText;
    countEl.className = countText ? 'show' + (countText === 'PAUSED' ? ' paused' : '') : '';

    // ---- results modal auto-open ----
    if (mode === 'match' && matchState === 'ended' && w.finalScore !== null && w.time >= ds.resultsReadyAt && !this.resultsShownForMatch && !this.modalKind) {
      this.resultsShownForMatch = true;
      this.openResults();
    }
    if (mode === 'match' && matchState === 'pre') this.resultsShownForMatch = false;

    // ---- telemetry ----
    const lines = ds.telemetryLines();
    const tkey = lines.join('\n');
    if (force || tkey !== this.lastTelemetryKey) {
      this.lastTelemetryKey = tkey;
      const telEl = this.$('#telemetry-lines');
      telEl.innerHTML = lines.length
        ? lines.map((l) => `<div class="tel-line">${esc(l)}</div>`).join('')
        : `<div class="muted">No telemetry yet — INIT and START an OpMode, or press telemetry.update() in your code.</div>`;
    }

    if (this.rightTab === 'robot' || force) this.updateRobotPanel();
    if (this.rightTab === 'events' || force) this.updateEvents();
    if (this.rightTab === 'log' || force) this.updateLogPanel();
  }

  private updateLogPanel(): void {
    const w = this.ds.world;
    const shots = w.shotLog;
    const st = shotStats(shots);
    const last = shots[shots.length - 1];
    const lastMatch = w.matchLog[w.matchLog.length - 1];
    const key = `${shots.length}:${st.scored}:${st.bouncedOut}:${st.missed}:${st.wrongCell}:${st.pending}:${last?.id ?? 0}:${last?.outcome ?? ''}:${w.matchLog.length}:${lastMatch?.id ?? 0}`;
    if (key === this.lastLogKey) return;
    this.lastLogKey = key;
    const el = this.$('#log-pane');
    const cal = shotCalibration(shots);
    const shotRows = shots
      .slice(-20)
      .reverse()
      .map(
        (s) => `<tr><td>${s.id}</td><td>${s.t.toFixed(1)}</td><td>${s.kind === 'pollen' ? 'P' : s.kind === 'nectarRed' ? 'R-N' : 'B-N'}</td><td>${s.distanceM.toFixed(2)}</td><td>${s.rpm.toFixed(0)}</td><td>${s.hoodDeg.toFixed(0)}°</td><td>${s.aimErrorDeg.toFixed(1)}°</td><td>${s.predictedChance === null ? '—' : Math.round(s.predictedChance * 100) + '%'}</td><td class="out-${s.outcome.toLowerCase()}">${esc(s.outcome.replace('_', ' '))}</td></tr>`
      )
      .join('');
    const calRows = [...cal.byDistance, ...cal.byRpm]
      .map(
        (b) => `<tr><td>${esc(b.label)}</td><td>${b.n}</td><td>${b.predictedPct.toFixed(0)}%</td><td>${b.actualPct.toFixed(0)}%</td></tr>`
      )
      .join('');
    const matchRows = w.matchLog
      .slice(-12)
      .reverse()
      .map(
        (m) => `<tr><td>${m.id}</td><td>${m.run}</td><td>${m.alliance.toUpperCase()}</td><td>${m.totalPts}</td><td>${m.tips}</td><td>${m.shots}</td><td>${m.shots ? Math.round(m.accuracyPct) + '%' : '—'}</td></tr>`
      )
      .join('');
    el.innerHTML = `
      <div class="log-summary">
        <div class="log-big">${st.shots} shots · ${st.accuracyPct.toFixed(0)}% scored</div>
        <div class="log-sub">${st.scored} scored · ${st.bouncedOut} bounced out · ${st.missed} missed${st.wrongCell ? ` · ${st.wrongCell} wrong cell` : ''}${st.pending ? ` · ${st.pending} in flight` : ''}</div>
      </div>
      <div class="log-actions">
        <button class="btn small" data-log-act="export-shots">Export shots CSV</button>
        <button class="btn small" data-log-act="export-matches">Export matches CSV</button>
        <button class="btn small" data-log-act="clear-log">Clear log</button>
      </div>
      <div class="log-section-title">CALIBRATION · PREDICTED VS ACTUAL</div>
      ${cal.n ? `<div class="log-sub">Predicted ${cal.predictedPct.toFixed(0)}% · Actual ${cal.actualPct.toFixed(0)}% · Brier ${cal.brier.toFixed(3)} (n=${cal.n}, lower Brier is better)</div><div class="log-table-wrap"><table class="logtable"><thead><tr><th>Bucket</th><th>n</th><th>Pred.</th><th>Actual</th></tr></thead><tbody>${calRows}</tbody></table></div>` : '<div class="muted">No resolved shots with a prediction yet.</div>'}
      <div class="log-section-title">RECENT SHOTS</div>
      ${recentShotsHtml(shotRows, st.shots)}
      <div class="log-section-title">MATCHES (${w.matchLog.length})</div>
      ${matchRows ? `<div class="log-table-wrap"><table class="logtable"><thead><tr><th>#</th><th>Run</th><th>All.</th><th>Pts</th><th>Tips</th><th>Shots</th><th>Acc.</th></tr></thead><tbody>${matchRows}</tbody></table></div>` : '<div class="muted">No completed matches yet.</div>'}
    `;
    function recentShotsHtml(rows: string, total: number): string {
      if (!total) return '<div class="muted">No shots logged yet. Launch from the robot to record distance, RPM, hood, aim error and outcome.</div>';
      return `<div class="log-table-wrap"><table class="logtable"><thead><tr><th>#</th><th>Time</th><th>Ball</th><th>Dist</th><th>RPM</th><th>Hood</th><th>Aim err</th><th>Pred</th><th>Outcome</th></tr></thead><tbody>${rows}</tbody></table></div>${total > 20 ? '<div class="muted">Showing the latest 20 shots — export the CSV for all shots.</div>' : ''}`;
    }
  }

  private fileStamp(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  private downloadCSV(filename: string, csv: string): void {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private exportShots(run?: number): void {
    const w = this.ds.world;
    const recs = run === undefined ? w.shotLog : w.shotLog.filter((s) => s.run === run);
    if (!recs.length) {
      this.toast('No shots logged yet', true);
      return;
    }
    const tag = run === undefined ? 'session' : `run${run}`;
    this.downloadCSV(`biobuzz-shots-${tag}-${this.fileStamp()}.csv`, shotLogToCSV(recs));
    this.toast(`Exported ${recs.length} shot${recs.length === 1 ? '' : 's'} to CSV`);
  }

  private exportMatches(): void {
    const recs = this.ds.world.matchLog;
    if (!recs.length) {
      this.toast('No completed matches logged yet', true);
      return;
    }
    this.downloadCSV(`biobuzz-matches-${this.fileStamp()}.csv`, matchLogToCSV(recs));
    this.toast(`Exported ${recs.length} match${recs.length === 1 ? '' : 'es'} to CSV`);
  }

  private updateEvents(): void {
    const list = this.ds.world.events;
    const el = this.$('#event-lines');
    const key = `${this.ds.mode}:${list.length}:${list[0]?.id ?? 0}:${list[list.length - 1]?.id ?? 0}`;
    if (key === this.lastEventsKey) return;
    this.lastEventsKey = key;
    const start = Math.max(0, list.length - 80);
    let html = '';
    for (let i = start; i < list.length; i++) {
      const e = list[i];
      const ts = this.ds.mode === 'match' ? formatClock(e.t) : `${e.t.toFixed(1)}s`;
      html += `<div class="ev-row ${e.severity}"><span class="ev-t">${ts}</span><span class="ev-type">${esc(e.type)}</span><span class="ev-msg">${esc(e.msg)}</span></div>`;
    }
    if (!list.length) {
      html = `<div class="muted">Events will appear here.</div>`;
      this.eventStickBottom = true;
    }
    const prevTop = el.scrollTop;
    el.innerHTML = html;
    if (this.eventStickBottom) el.scrollTop = el.scrollHeight;
    else el.scrollTop = Math.min(prevTop, el.scrollHeight);
  }

  private updateRobotPanel(): void {
    const w = this.ds.world;
    const r = w.robot;
    const t = this.tunables;
    const inch = (m: number) => (m / IN).toFixed(1);
    this.$('#r-pose').textContent = `${inch(r.x)}, ${inch(r.y)} in · ${((r.heading * 180) / Math.PI).toFixed(1)}°`;
    this.$('#r-odom').textContent = `${(w.odom.x + PEDRO_HALF_IN).toFixed(1)}, ${(w.odom.y + PEDRO_HALF_IN).toFixed(1)} in · ${w.odom.headingDeg.toFixed(1)}°`;
    this.$('#r-head').textContent = `${((r.heading * 180) / Math.PI).toFixed(1)}° · ω ${((r.omega * 180) / Math.PI).toFixed(0)}°/s`;
    this.$('#r-vel').textContent = `${Math.hypot(r.vx, r.vy).toFixed(2)} m/s`;
    const batt = this.$('#r-batt');
    batt.textContent = `${r.batteryV.toFixed(2)} V${r.brownout ? ' · BROWNOUT' : ''}`;
    batt.className = r.batteryV < 10.5 || r.brownout ? 'bad' : '';
    this.$('#r-curr').textContent = `${r.batteryCurrent.toFixed(1)} A`;

    const totalHeld = w.magazine.length + (w.chamberBall !== null ? 1 : 0) + (w.intakeInTransit ? 1 : 0);
    this.$('#r-held').textContent = `${totalHeld} / ${t.intake.maxBalls}`;
    const magKinds = w.magazine
      .map((id) => w.ballById.get(id)?.kind)
      .filter(Boolean)
      .map((k) => (k === 'pollen' ? 'P' : k === 'nectarRed' ? 'R' : 'B'))
      .join(' ');
    this.$('#r-mag').textContent = w.magazine.length ? `${magKinds}` : 'empty';
    const ch = w.chamberBall !== null ? w.ballById.get(w.chamberBall) : null;
    this.$('#r-chamber').textContent = ch ? ch.kind : w.chamberJammed ? 'JAMMED' : 'empty';
    const col = w.colorReading;
    this.$('#r-color').textContent = col.active ? `${col.kind} · α ${(col.alpha * 255).toFixed(0)} · RGB ${(col.r * 255).toFixed(0)},${(col.g * 255).toFixed(0)},${(col.b * 255).toFixed(0)}` : 'clear';
    const inPow = r.motors.intakeL.power;
    const trPow = r.motors.intakeR.power;
    const modeTxt = (p: number) => (p === 0 ? 'idle' : p > 0 ? 'run' : 'rev');
    this.$('#r-intake').textContent = `I(R1-R3) ${inPow.toFixed(2)} ${modeTxt(inPow)} · T(R4-R5) ${trPow.toFixed(2)} ${modeTxt(trPow)}${w.intakeJam ? ' · JAMMED' : ''}`;
    this.$('#r-nectar').textContent = `${w.nectarUnlocked} / 5 (entered ${w.nectarEntered})`;

    const tur = r.servos.turret;
    const turEl = this.$('#r-turret');
    turEl.textContent = `${tur.angleDeg.toFixed(1)}°${tur.fault ? ' · FAULT' : ''}`;
    turEl.className = tur.fault ? 'bad' : '';
    const span = t.turret.cmdMaxDeg - t.turret.cmdMinDeg;
    const pct = clamp((tur.angleDeg - t.turret.cmdMinDeg) / span, 0, 1);
    const fill = this.$('#r-turret-fill');
    fill.style.left = `${pct * 100}%`;
    fill.className = tur.fault ? 'bad' : '';
    const hood = r.servos.hood;
    this.$('#r-hood').textContent = `${hood.pos.toFixed(2)} · ${hoodPosToAngle(hood.pos, t).toFixed(1)}°`;
    const gate = r.servos.gate;
    this.$('#r-gate').textContent = `${gate.pos.toFixed(2)} · ${gatePosToDeg(gate.pos, t).toFixed(0)}° · ${gate.pos >= t.gate.feedOpenThreshold ? 'OPEN' : 'closed'}`;
    const arm = r.servos.flower;
    const armDown = arm.pos >= t.flowerArm.scoopPos - 0.08;
    this.$('#r-arm').textContent = `${arm.pos.toFixed(2)} · ${armDown ? 'DOWN (blade)' : arm.pos <= t.flowerArm.stowedPos + 0.04 ? 'UP' : 'DRIVE 73°'}`;
    const rpmL = r.motors.shootL.speed * r.motors.shootL.direction;
    const rpmR = r.motors.shootR.speed * r.motors.shootR.direction;
    const tgtRpm = ((r.motors.shootL.targetVelocityTps * Math.abs(r.motors.shootL.direction || 1)) / r.motors.shootL.def.ticksPerRev) * 60;
    this.$('#r-fly').textContent = `${rpmL.toFixed(0)} / ${rpmR.toFixed(0)} rpm · tgt ${r.motors.shootL.runMode === 'velocity' ? tgtRpm.toFixed(0) : '—'} · ${r.motors.shootL.runMode}`;
    this.$('#r-shot').textContent = w.lastShot
      ? `${w.lastShot.rpm.toFixed(0)} rpm · ${w.lastShot.angleDeg.toFixed(0)}° · ${w.lastShot.speed.toFixed(1)} m/s (${w.shotsFired} shots)`
      : `${w.shotsFired} shots`;

    // faults
    const faults: string[] = [];
    for (const [id, sv] of Object.entries(r.servos)) {
      if (sv.fault) faults.push(`Servo ${id} FAULT`);
      else if (sv.stopContact) faults.push(`Servo ${id} on hard stop`);
    }
    if (r.brownout) faults.push('Brownout');
    if (w.chamberJammed) faults.push('Shooter chamber JAM');
    if (w.kickerStuck) faults.push('Pollen stuck at kicker (launch wheel off)');
    if (w.intakeJam) faults.push('Intake JAM');
    if (w.overCapWarned) faults.push('Over capacity >4');
    if (r.batteryV < 10.5) faults.push('Low battery');
    const faultsEl = this.$('#r-faults');
    faultsEl.innerHTML = faults.length ? faults.map((f) => `<div class="fault-item">⚠ ${esc(f)}</div>`).join('') : `<span class="muted">No faults</span>`;

    const inp = this.ds.input.gamepad1;
    this.$('#r-input').textContent = summarizeInput(inp);
    this.$('#r-pad').textContent = this.input.gamepadConnected ? this.input.gamepadName.slice(0, 28) : 'none (keyboard / on-screen)';

    // Limelight panel + mini view
    const ll = w.ll;
    this.$('#ll-tv').textContent = ll.tv > 0.5 ? 'VALID TARGET' : 'no target';
    this.$('#ll-tv').className = ll.tv > 0.5 ? 'ok-text' : '';
    this.$('#ll-tx').textContent = ll.tv > 0.5 ? `${ll.tx.toFixed(1)}° / ${ll.ty.toFixed(1)}°` : '—';
    this.$('#ll-tid').textContent = ll.tv > 0.5 ? `${ll.tid} (${ll.ta.toFixed(1)}% area)` : '—';
    this.$('#ll-dist').textContent = ll.tv > 0.5 ? `${ll.dist.toFixed(2)} m` : '—';
    this.$('#ll-kind').textContent = ll.tv > 0.5 ? `${ll.targetKind} · ${ll.hiveColor} hive` : '—';
    this.drawLLMini();
  }

  private drawLLMini(): void {
    const c = this.$<HTMLCanvasElement>('#ll-view');
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = this.ds.world;
    const ll = w.ll;
    const s = this.tunables.sensors;
    const W = c.width;
    const H = c.height;
    ctx.fillStyle = '#05090e';
    ctx.fillRect(0, 0, W, H);
    // FOV grid
    ctx.strokeStyle = 'rgba(80,200,255,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo((W * i) / 4, 0);
      ctx.lineTo((W * i) / 4, H);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (H * i) / 4);
      ctx.lineTo(W, (H * i) / 4);
      ctx.stroke();
    }
    // simulated horizon & crosshair
    const horizonY = H * 0.5 + (s.cameraPitchDeg / s.llFovVdeg) * H;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(W, horizonY);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,184,28,0.8)';
    ctx.beginPath();
    ctx.moveTo(W / 2 - 8, H / 2);
    ctx.lineTo(W / 2 + 8, H / 2);
    ctx.moveTo(W / 2, H / 2 - 8);
    ctx.lineTo(W / 2, H / 2 + 8);
    ctx.stroke();
    if (ll.tv > 0.5) {
      const px = W / 2 + (ll.tx / s.llFovHdeg) * W;
      const py = H / 2 - (ll.ty / s.llFovVdeg) * H;
      const size = clamp(0.3 / Math.max(0.4, ll.dist), 0.08, 0.35) * W;
      ctx.strokeStyle = ll.hiveColor === 'red' ? '#ff7078' : ll.hiveColor === 'blue' ? '#77adff' : '#ffe14d';
      ctx.lineWidth = 2;
      ctx.strokeRect(px - size / 2, py - size / 2, size, size);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.fillText(`#${ll.tid} ${ll.dist.toFixed(1)}m`, px + size / 2 + 4, py + 4);
    }
    // label
    ctx.fillStyle = 'rgba(140,200,255,0.75)';
    ctx.font = '10px Consolas, monospace';
    ctx.fillText('LIMELIGHT 3A · SIM VIEW', 6, 13);
  }

  private toast(msg: string, isError = false): void {
    const root = this.$('#toast-root');
    root.innerHTML = `<div class="toast ${isError ? 'error' : ''}">${esc(msg)}</div>`;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      root.innerHTML = '';
    }, 3200);
  }
}
