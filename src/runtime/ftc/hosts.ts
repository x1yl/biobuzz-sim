// FTC SDK-style host device wrappers backed by the simulation World.
import { World } from '../../sim/world';
import { Tunables, IN, HALF_FIELD, PEDRO_HALF_IN } from '../../sim/config';
import { DEG } from '../../sim/math';
import { MOTOR_BY_NAME, SERVOS, MotorId, ServoId, MotorDef } from '../../sim/hardware';
import { HostInstance, formatJava, javaString, isClassRef } from '../java/host';
import { JavaRuntimeError } from '../java/interpreter';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
export interface GamepadInput {
  left_stick_x: number;
  left_stick_y: number;
  right_stick_x: number;
  right_stick_y: number;
  left_trigger: number;
  right_trigger: number;
  a: boolean;
  b: boolean;
  x: boolean;
  y: boolean;
  dpad_up: boolean;
  dpad_down: boolean;
  dpad_left: boolean;
  dpad_right: boolean;
  left_bumper: boolean;
  right_bumper: boolean;
  back: boolean;
  start: boolean;
  guide: boolean;
  left_stick_button: boolean;
  right_stick_button: boolean;
  touchpad: boolean;
  ps: boolean;
  options: boolean;
  share: boolean;
  circle: boolean;
  cross: boolean;
  square: boolean;
  triangle: boolean;
}

export function emptyGamepad(): GamepadInput {
  return {
    left_stick_x: 0, left_stick_y: 0, right_stick_x: 0, right_stick_y: 0,
    left_trigger: 0, right_trigger: 0,
    a: false, b: false, x: false, y: false,
    dpad_up: false, dpad_down: false, dpad_left: false, dpad_right: false,
    left_bumper: false, right_bumper: false,
    back: false, start: false, guide: false,
    left_stick_button: false, right_stick_button: false,
    touchpad: false, ps: false, options: false, share: false, circle: false, cross: false, square: false, triangle: false,
  };
}

export interface InputState {
  gamepad1: GamepadInput;
  gamepad2: GamepadInput;
}

export function emptyInput(): InputState {
  return { gamepad1: emptyGamepad(), gamepad2: emptyGamepad() };
}

export interface FtcContext {
  world: World;
  getTunables(): Tunables;
  getInput(): InputState;
  log(msg: string, level?: 'info' | 'warn' | 'error'): void;
  telemetry: TelemetryHost;
  rumble(gp: number, durationMs: number): void;
}

// ---------------------------------------------------------------------------
// Telemetry
// ---------------------------------------------------------------------------
export class TelemetryHost implements HostInstance {
  __host: true = true;
  hostType = 'Telemetry';
  tags = ['Telemetry'];
  pending: string[] = [];
  displayed: string[] = [];
  version = 0;
  updateCount = 0;
  private ctx: FtcContext;
  constructor(ctx: FtcContext) {
    this.ctx = ctx;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    switch (name) {
      case 'addData': {
        if (args.length >= 3 && typeof args[1] === 'string' && args[1].includes('%')) {
          const key = javaString(args[0]);
          this.pending.push(`${key}: ${formatJava(args[1], args.slice(2))}`);
        } else if (args.length === 2) {
          this.pending.push(`${javaString(args[0])}: ${javaString(args[1])}`);
        } else if (args.length >= 2 && typeof args[1] === 'string' && args[1].includes('%')) {
          this.pending.push(`${javaString(args[0])}: ${args[1]}`);
        } else if (args.length === 1) {
          this.pending.push(javaString(args[0]));
        } else {
          this.pending.push(args.map(javaString).join(' '));
        }
        if (this.pending.length > 80) this.pending.splice(0, this.pending.length - 80);
        return undefined;
      }
      case 'addLine': {
        this.pending.push(args.map(javaString).join(''));
        if (this.pending.length > 80) this.pending.splice(0, this.pending.length - 80);
        return undefined;
      }
      case 'addAction':
        return undefined;
      case 'update':
      case 'send':
        this.displayed = this.pending;
        this.pending = [];
        this.version++;
        this.updateCount++;
        return undefined;
      case 'clear':
        this.pending = [];
        return undefined;
      case 'clearAll':
        this.pending = [];
        this.displayed = [];
        this.version++;
        return undefined;
      case 'speak':
      case 'play':
      case 'setDisplayFormat':
      case 'setMsTransmissionInterval':
      case 'setAutoClear':
      case 'log':
      case 'logAndDisplay':
        return undefined;
      case 'toString':
        return this.displayed.join('\n');
      default:
        throw new JavaRuntimeError(`Unknown Telemetry method '${name}'`);
    }
  }
  toString(): string {
    return this.displayed.join('\n');
  }
}

// ---------------------------------------------------------------------------
// Gamepad
// ---------------------------------------------------------------------------
export class GamepadHost implements HostInstance {
  __host: true = true;
  hostType = 'Gamepad';
  tags = ['Gamepad'];
  gp: 'gamepad1' | 'gamepad2';
  private ctx: FtcContext;
  constructor(ctx: FtcContext, gp: 'gamepad1' | 'gamepad2') {
    this.ctx = ctx;
    this.gp = gp;
  }
  private st(): GamepadInput {
    // G401: DRIVERS may not provide input to the ROBOT during the countdown or AUTO.
    const w = this.ctx.world;
    if (w.mode === 'match' && (w.phase === 'countdown' || w.phase === 'auto')) return emptyGamepad();
    return this.ctx.getInput()[this.gp];
  }
  getField(_i: any, name: string): any {
    const s = this.st();
    switch (name) {
      case 'id': return this.gp === 'gamepad1' ? 1 : 2;
      case 'left_stick_x': return s.left_stick_x;
      case 'left_stick_y': return s.left_stick_y;
      case 'right_stick_x': return s.right_stick_x;
      case 'right_stick_y': return s.right_stick_y;
      case 'left_trigger': return s.left_trigger;
      case 'right_trigger': return s.right_trigger;
      case 'a': case 'b': case 'x': case 'y':
      case 'dpad_up': case 'dpad_down': case 'dpad_left': case 'dpad_right':
      case 'left_bumper': case 'right_bumper':
      case 'back': case 'start': case 'guide':
      case 'left_stick_button': case 'right_stick_button':
      case 'touchpad': case 'ps': case 'options': case 'share': case 'circle': case 'cross': case 'square': case 'triangle':
        return s[name];
      default:
        return undefined;
    }
  }
  setField(_i: any, name: string, value: any): void {
    const s = this.st() as any;
    if (name in s) s[name] = value;
  }
  callMethod(_i: any, name: string, args: any[]): any {
    switch (name) {
      case 'rumble':
        this.ctx.rumble(this.gp === 'gamepad1' ? 1 : 2, Number(args[0] ?? 200));
        return undefined;
      case 'rumbleBlips':
        this.ctx.rumble(this.gp === 'gamepad1' ? 1 : 2, Number(args[0] ?? 1) * 150);
        return undefined;
      case 'stopRumble':
        return undefined;
      case 'setLedColor':
      case 'setLightColor':
        return undefined;
      case 'isConnected':
        return true;
      case 'getGamepadId':
        return this.gp;
      case 'toString':
        return `Gamepad(${this.gp})`;
      default:
        return undefined;
    }
  }
  toString(): string {
    return `Gamepad(${this.gp})`;
  }
}

// ---------------------------------------------------------------------------
// Device name resolution
// ---------------------------------------------------------------------------
function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const MOTOR_ALIASES: Record<string, MotorId> = {};
for (const m of Object.values(MOTOR_BY_NAME)) MOTOR_ALIASES[norm(m.name)] = m.id;
Object.assign(MOTOR_ALIASES, {
  fl: 'fl', fr: 'fr', bl: 'bl', br: 'br',
  frontleft: 'fl', frontright: 'fr', backleft: 'bl', backright: 'br',
  frontleftdrive: 'fl', frontrightdrive: 'fr', backleftdrive: 'bl', backrightdrive: 'br',
  leftfront: 'fl', rightfront: 'fr', leftback: 'bl', rightback: 'br', leftrear: 'bl', rightrear: 'br',
  intakeleft: 'intakeL', intakeright: 'intakeR',
  leftintake: 'intakeL', rightintake: 'intakeR', intake1: 'intakeL', intake2: 'intakeR',
  intake: 'intakeL', transfer: 'intakeR', feeder: 'intakeR', transfermotor: 'intakeR',
  shooterleft: 'shootL', shooterright: 'shootR',
  launchleft: 'shootL', launchright: 'shootR',
  leftshooter: 'shootL', rightshooter: 'shootR', shooter1: 'shootL', shooter2: 'shootR',
  leftflywheel: 'shootL', rightflywheel: 'shootR', flywheelleft: 'shootL', flywheelright: 'shootR',
  leftlauncher: 'shootL', rightlauncher: 'shootR',
}) as Record<string, MotorId>;

const SERVO_ALIASES: Record<string, ServoId> = {};
for (const s of SERVOS) SERVO_ALIASES[norm(s.name)] = s.id;
Object.assign(SERVO_ALIASES, {
  arm: 'flower', flowerarmblade: 'flower', flowerblade: 'flower', scoop: 'flower',
  turretrotation: 'turret', shooterservo: 'hood', hoodservo: 'hood', gateservo: 'gate',
}) as Record<string, ServoId>;

type SensorKind = 'color' | 'limelight' | 'pinpoint' | 'imu';
const SENSOR_ALIASES: Record<string, SensorKind> = {
  color: 'color', colorsensor: 'color', pollen: 'color', pollensensor: 'color', pollenSensor: 'color',
  limelight: 'limelight', limelight3a: 'limelight', camera: 'limelight', ll: 'limelight',
  pinpoint: 'pinpoint', odometry: 'pinpoint', gobildapinpoint: 'pinpoint', odopod: 'pinpoint',
  imu: 'imu', gyro: 'imu', bno055: 'imu', controlhubimu: 'imu',
} as any;

const MOTOR_ID_BY_ID: Record<string, MotorDef> = Object.fromEntries(Object.values(MOTOR_BY_NAME).map((m) => [m.id, m]));

function describeAvailable(): string {
  return `motors: ${Object.values(MOTOR_BY_NAME).map((m) => m.name).join(', ')} | servos: ${SERVOS.map((s) => s.name).join(', ')} | sensors: color, limelight, pinpoint, imu`;
}

// ---------------------------------------------------------------------------
// HardwareMap
// ---------------------------------------------------------------------------
export class HardwareMapHost implements HostInstance {
  __host: true = true;
  hostType = 'HardwareMap';
  tags = ['HardwareMap'];
  ctx: FtcContext;
  cache = new Map<string, HostInstance>();
  constructor(ctx: FtcContext) {
    this.ctx = ctx;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    if (name === 'get' || name === 'tryGet') {
      const tryMode = name === 'tryGet';
      let className = '';
      let rawName = '';
      if (args.length >= 2) {
        const a0 = args[0];
        if (isClassRef(a0)) className = String(a0.name).split('.').pop()!;
        else if (typeof a0 === 'string') className = a0;
        rawName = javaString(args[1]);
      } else if (args.length === 1) {
        const a0 = args[0];
        if (isClassRef(a0)) {
          throw new JavaRuntimeError(`hardwareMap.get(${a0.name}.class) requires a device name as second argument`);
        }
        rawName = javaString(a0);
      } else {
        throw new JavaRuntimeError('hardwareMap.get requires a device class and name');
      }
      try {
        return this.resolve(className, rawName);
      } catch (e) {
        if (tryMode) return null;
        throw e;
      }
    }
    if (name === 'getAll') {
      return null;
    }
    if (name === 'updateFlags') return undefined;
    if (name === 'toString') return 'HardwareMap';
    throw new JavaRuntimeError(`Unknown HardwareMap method '${name}'`);
  }
  getField(_i: any, name: string): any {
    const lists: Record<string, string> = {
      dcMotor: 'motor', motor: 'motor', servo: 'servo', crservo: 'servo', colorSensor: 'color', color: 'color',
      i2cDevice: 'any', device: 'any',
    };
    if (name in lists) {
      const kind = lists[name];
      const self = this;
      return {
        __host: true,
        hostType: 'HardwareMapList',
        callMethod(_i: any, m: string, args: any[]) {
          if (m === 'get') {
            const nm = javaString(args[0]);
            if (kind === 'motor') return self.resolve('DcMotor', nm);
            if (kind === 'servo') return self.resolve('Servo', nm);
            if (kind === 'color') return self.resolve('ColorSensor', nm);
            return self.resolve('', nm);
          }
          if (m === 'size') return 8;
          throw new JavaRuntimeError(`Unknown device list method '${m}'`);
        },
        toString: () => `hardwareMap.${name}`,
      };
    }
    return undefined;
  }
  resolve(className: string, rawName: string): HostInstance {
    const cls = className.split('.').pop() || '';
    const key = norm(rawName);
    const tun = this.ctx.getTunables();
    const world = this.ctx.world;

    // motor classes
    if (!cls || ['DcMotor', 'DcMotorEx', 'DcMotorSimple', 'Motor'].includes(cls) || /motor/i.test(cls)) {
      const id = MOTOR_ALIASES[key];
      if (id) {
        const ck = `motor:${id}`;
        if (!this.cache.has(ck)) this.cache.set(ck, new DcMotorHost(this.ctx, id));
        return this.cache.get(ck)!;
      }
      // fall through to other kinds if class was unspecified
      if (cls && /motor/i.test(cls)) {
        throw new JavaRuntimeError(`Hardware device "${rawName}" is not a known motor. Available ${describeAvailable()}`);
      }
    }
    if (!cls || ['Servo', 'CRServo', 'ServoController'].includes(cls)) {
      const id = SERVO_ALIASES[key];
      if (id) {
        const ck = `servo:${id}`;
        if (!this.cache.has(ck)) this.cache.set(ck, new ServoHost(this.ctx, id));
        return this.cache.get(ck)!;
      }
      if (cls === 'Servo' || cls === 'CRServo') {
        throw new JavaRuntimeError(`Hardware device "${rawName}" is not a known servo. Available ${describeAvailable()}`);
      }
    }
    if (['ColorSensor', 'NormalizedColorSensor', 'RevColorSensorV3', 'ColorRangeSensor', 'PollenSensor'].includes(cls) || SENSOR_ALIASES[key] === 'color') {
      const nm = rawName.toLowerCase();
      if (['color', 'pollen', 'pollensensor', 'colorsensor'].includes(nm) || ['ColorSensor', 'NormalizedColorSensor', 'RevColorSensorV3', 'ColorRangeSensor', 'PollenSensor'].includes(cls)) {
        const ck = 'sensor:color';
        if (!this.cache.has(ck)) this.cache.set(ck, new ColorSensorHost(this.ctx));
        return this.cache.get(ck)!;
      }
    }
    if (['Limelight3A', 'Limelight'].includes(cls) || SENSOR_ALIASES[key] === 'limelight') {
      const ck = 'sensor:limelight';
      if (!this.cache.has(ck)) this.cache.set(ck, new LimelightHost(this.ctx));
      return this.cache.get(ck)!;
    }
    if (['GoBildaPinpointDriver', 'Pinpoint'].includes(cls) || SENSOR_ALIASES[key] === 'pinpoint') {
      const ck = 'sensor:pinpoint';
      if (!this.cache.has(ck)) this.cache.set(ck, new PinpointHost(this.ctx));
      return this.cache.get(ck)!;
    }
    if (['IMU', 'BNO055IMU', 'RevIMU'].includes(cls) || SENSOR_ALIASES[key] === 'imu') {
      const ck = 'sensor:imu';
      if (!this.cache.has(ck)) this.cache.set(ck, new ImuHost(this.ctx));
      return this.cache.get(ck)!;
    }
    // final fallback: sensor by name if no class was specified
    if (!cls) {
      const sens = SENSOR_ALIASES[key];
      if (sens) return this.resolve(sens === 'color' ? 'ColorSensor' : sens === 'limelight' ? 'Limelight3A' : sens === 'pinpoint' ? 'GoBildaPinpointDriver' : 'IMU', rawName);
    }
    void tun; void world;
    throw new JavaRuntimeError(`Unable to find hardware device ${cls ? cls + ' ' : ''}"${rawName}" in hardwareMap. Available ${describeAvailable()}`);
  }
  toString(): string {
    return 'HardwareMap';
  }
}

// ---------------------------------------------------------------------------
// DcMotor / DcMotorEx
// ---------------------------------------------------------------------------
function maxTpsFor(ctx: FtcContext, def: MotorDef): number {
  const t = ctx.getTunables();
  if (def.kind === 'drive') return (t.robot.freeWheelRpm / 60) * def.ticksPerRev;
  if (def.kind === 'shooter') return (t.shooter.motorFreeRpm / 60) * def.ticksPerRev;
  return (t.intake.motorRpm / 60) * def.ticksPerRev;
}

export class DcMotorHost implements HostInstance {
  __host: true = true;
  hostType = 'DcMotor';
  tags = ['DcMotorEx', 'DcMotorSimple', 'Motor', 'DcMotor'];
  motorId: MotorId;
  ctx: FtcContext;
  enabled = true;
  constructor(ctx: FtcContext, id: MotorId) {
    this.ctx = ctx;
    this.motorId = id;
  }
  private m() {
    return this.ctx.world.robot.motors[this.motorId];
  }
  private logicalPos(): number {
    const m = this.m();
    if (m.def.kind === 'drive') {
      return m.angleRad * m.direction * (m.def.ticksPerRev / (2 * Math.PI));
    }
    return 0;
  }
  private logicalTps(): number {
    const m = this.m();
    if (m.def.kind === 'drive') return (m.speed / (2 * Math.PI)) * m.def.ticksPerRev * m.direction;
    return (m.speed / 60) * m.def.ticksPerRev * m.direction;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    const m = this.m();
    switch (name) {
      case 'setPower': {
        const p = Math.max(-1, Math.min(1, Number(args[0] ?? 0)));
        m.power = p;
        if (m.runMode === 'velocity') m.targetVelocityTps = p * maxTpsFor(this.ctx, m.def);
        return undefined;
      }
      case 'getPower':
        return m.power;
      case 'setDirection':
        m.direction = javaString(args[0]).toUpperCase().includes('REV') ? -1 : 1;
        return undefined;
      case 'getDirection':
        return m.direction === -1 ? 'REVERSE' : 'FORWARD';
      case 'setZeroPowerBehavior':
        m.zeroBehavior = javaString(args[0]).toUpperCase().includes('BRAKE') ? 'brake' : 'float';
        return undefined;
      case 'getZeroPowerBehavior':
        return m.zeroBehavior === 'brake' ? 'BRAKE' : 'FLOAT';
      case 'setMode': {
        const mode = javaString(args[0]).toUpperCase();
        m.pidIntegral = 0;
        m.pidPrevError = 0;
        if (mode.includes('STOP_AND_RESET')) {
          m.angleRad = 0;
          m.power = 0;
          m.runMode = 'power';
        } else if (mode.includes('TO_POSITION')) {
          m.runMode = 'position';
        } else if (mode.includes('USING_ENCODER')) {
          m.runMode = 'velocity';
        } else {
          m.runMode = 'power';
        }
        return undefined;
      }
      case 'getMode':
        if (m.runMode === 'velocity') return 'RUN_USING_ENCODER';
        if (m.runMode === 'position') return 'RUN_TO_POSITION';
        return 'RUN_WITHOUT_ENCODER';
      case 'setTargetPosition':
        m.targetPosition = Math.trunc(Number(args[0] ?? 0));
        return undefined;
      case 'getTargetPosition':
        return m.targetPosition;
      case 'getCurrentPosition':
        return Math.round(this.logicalPos());
      case 'setVelocity':
        m.runMode = 'velocity';
        m.targetVelocityTps = Number(args[0] ?? 0);
        return undefined;
      case 'setVelocityUsingAcceleration': {
        m.runMode = 'velocity';
        m.targetVelocityTps = Number(args[0] ?? 0);
        return undefined;
      }
      case 'getVelocity':
        return this.logicalTps();
      case 'setVelocityPIDFCoefficients':
      case 'setPIDFCoefficients': {
        let pid: any = null;
        for (const a of args) {
          if (a && typeof a === 'object' && ('p' in a)) pid = a;
        }
        if (pid) {
          if (typeof pid.getField === 'function') {
            m.pidf = {
              p: Number(pid.getField(null, 'p') ?? 0),
              i: Number(pid.getField(null, 'i') ?? 0),
              d: Number(pid.getField(null, 'd') ?? 0),
              f: Number(pid.getField(null, 'f') ?? 0),
            };
          } else {
            m.pidf = { p: Number(pid.p ?? 0), i: Number(pid.i ?? 0), d: Number(pid.d ?? 0), f: Number(pid.f ?? 0) };
          }
          m.pidIntegral = 0;
          m.pidPrevError = 0;
        } else if (args.length >= 4 && args.slice(0, 4).every((a) => typeof a === 'number')) {
          // Java SDK overload: setVelocityPIDFCoefficients(p, i, d, f)
          m.pidf = { p: Number(args[0]), i: Number(args[1]), d: Number(args[2]), f: Number(args[3]) };
          m.pidIntegral = 0;
          m.pidPrevError = 0;
        }
        return undefined;
      }
      case 'setPositionPIDFCoefficients':
        // position PID shares the motor's PIDF storage in the sim; keep velocity gains if already configured
        m.pidf.p = Number(args[0] ?? m.pidf.p);
        return undefined;
      case 'getPIDFCoefficients':
        return {
          __host: true,
          hostType: 'PIDFCoefficients',
          p: m.pidf.p, i: m.pidf.i, d: m.pidf.d, f: m.pidf.f,
          getField(_i: any, f: string) { return (this as any)[f]; },
          callMethod() { return undefined; },
          toString() { return `PIDF(${m.pidf.p}, ${m.pidf.i}, ${m.pidf.d}, ${m.pidf.f})`; },
        };
      case 'isBusy': {
        if (m.runMode !== 'position') return false;
        return Math.abs(m.targetPosition - this.logicalPos()) > 10;
      }
      case 'getDeviceName':
        return m.def.name;
      case 'getPortNumber':
        return ['fl', 'fr', 'bl', 'br', 'intakeL', 'intakeR', 'shootL', 'shootR'].indexOf(this.motorId);
      case 'getController':
        return this.motorId === 'intakeR' || this.motorId === 'shootR' || this.motorId === 'br' ? 'Expansion Hub' : 'Control Hub';
      case 'getManufacturer':
        return 'goBILDA';
      case 'getCurrent':
        return Math.abs(m.current) * 1000;
      case 'setMotorEnable':
        this.enabled = true;
        return undefined;
      case 'setMotorDisable':
        this.enabled = false;
        m.power = 0;
        m.targetVelocityTps = 0;
        return undefined;
      case 'isMotorEnabled':
        return this.enabled;
      case 'resetDeviceConfigurationForOpMode':
        m.pidIntegral = 0;
        m.pidPrevError = 0;
        return undefined;
      case 'getConnectionInfo':
      case 'getVersion':
        return 'sim';
      case 'toString':
        return `DcMotor(${m.def.name})`;
      default:
        throw new JavaRuntimeError(`Unknown DcMotor method '${name}'`);
    }
  }
  toString(): string {
    return `DcMotor(${this.m().def.name})`;
  }
}

// ---------------------------------------------------------------------------
// Servo
// ---------------------------------------------------------------------------
export class ServoHost implements HostInstance {
  __host: true = true;
  hostType = 'Servo';
  tags = ['CRServo', 'ServoController', 'HardwareDevice'];
  servoId: ServoId;
  ctx: FtcContext;
  constructor(ctx: FtcContext, id: ServoId) {
    this.ctx = ctx;
    this.servoId = id;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    const s = this.ctx.world.robot.servos[this.servoId];
    switch (name) {
      case 'setPosition': {
        const p = Math.max(0, Math.min(1, Number(args[0] ?? 0)));
        s.target = p;
        return undefined;
      }
      case 'getPosition':
        return s.pos;
      case 'getDeviceName':
        return SERVOS.find((x) => x.id === this.servoId)?.name ?? this.servoId;
      case 'setDirection':
        // CRServo-style power if someone misuses it
        s.target = Math.max(0, Math.min(1, s.target + Number(args[0] ?? 0) * 0.01));
        return undefined;
      case 'getController':
        return 'Control Hub';
      case 'getPortNumber':
        return 0;
      case 'getManufacturer':
        return 'Axon';
      case 'getConnectionInfo':
      case 'getVersion':
        return 'sim';
      case 'resetDeviceConfigurationForOpMode':
        return undefined;
      case 'toString':
        return `Servo(${this.servoId})`;
      default:
        throw new JavaRuntimeError(`Unknown Servo method '${name}'`);
    }
  }
  toString(): string {
    return `Servo(${this.servoId})`;
  }
}

// ---------------------------------------------------------------------------
// ColorSensor
// ---------------------------------------------------------------------------
export class ColorSensorHost implements HostInstance {
  __host: true = true;
  hostType = 'ColorSensor';
  tags = ['NormalizedColorSensor', 'ColorRangeSensor', 'RevColorSensorV3', 'PollenSensor', 'HardwareDevice'];
  ctx: FtcContext;
  led = true;
  constructor(ctx: FtcContext) {
    this.ctx = ctx;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    const r = this.ctx.world.colorReading;
    switch (name) {
      case 'red': return Math.round(r.r * 255);
      case 'green': return Math.round(r.g * 255);
      case 'blue': return Math.round(r.b * 255);
      case 'alpha': return Math.round(r.alpha * 255);
      case 'argb': return (Math.round(r.alpha * 255) << 24) | (Math.round(r.r * 255) << 16) | (Math.round(r.g * 255) << 8) | Math.round(r.b * 255);
      case 'enableLed':
        this.led = !!args[0];
        return undefined;
      case 'enableLight':
        this.led = !!args[0];
        return undefined;
      case 'getDeviceName':
        return 'color';
      case 'getConnectionInfo':
      case 'getVersion':
        return 'sim';
      case 'getDistance':
        return r.distanceCm;
      case 'toString':
        return `ColorSensor(r=${Math.round(r.r * 255)}, g=${Math.round(r.g * 255)}, b=${Math.round(r.b * 255)}, a=${Math.round(r.alpha * 255)})`;
      default:
        throw new JavaRuntimeError(`Unknown ColorSensor method '${name}'`);
    }
  }
  toString(): string {
    return 'ColorSensor(color)';
  }
}

// ---------------------------------------------------------------------------
// Limelight 3A
// ---------------------------------------------------------------------------
export class LLResultHost implements HostInstance {
  __host: true = true;
  hostType = 'LLResult';
  tags = ['LLResult'];
  tx: number;
  ty: number;
  ta: number;
  tid: number;
  valid: boolean;
  constructor(reading: { tv: number; tx: number; ty: number; ta: number; tid: number }) {
    this.valid = reading.tv > 0.5;
    this.tx = reading.tx;
    this.ty = reading.ty;
    this.ta = reading.ta;
    this.tid = reading.tid;
  }
  callMethod(_interp: any, name: string, _args: any[]): any {
    switch (name) {
      case 'isValid': return this.valid;
      case 'getTx': return this.tx;
      case 'getTxNC': return this.tx;
      case 'getTy': return this.ty;
      case 'getTyNC': return this.ty;
      case 'getTa': return this.ta;
      case 'getTid': return this.tid;
      case 'getLatency': return 0;
      case 'getTimestamp': return 0;
      case 'getFiducialResults': {
        const list = new ArrayListHost();
        if (this.valid) {
          list.items.push({
            __host: true,
            hostType: 'LLFiducialResult',
            callMethod(_i: any, m: string) {
              if (m === 'getFiducialId') return this.tid;
              if (m === 'getFamily') return 'AprilTag';
              if (m === 'getTx') return this.tx;
              if (m === 'getTy') return this.ty;
              if (m === 'getTa') return this.ta;
              if (m === 'getRobotPoseTargetSpace') return null;
              return undefined;
            },
            tid: this.tid, tx: this.tx, ty: this.ty, ta: this.ta,
            toString: () => `Fiducial(${this.tid})`,
          });
        }
        return list;
      }
      case 'toString':
        return `LLResult(valid=${this.valid}, tx=${this.tx.toFixed(2)}, ty=${this.ty.toFixed(2)}, tid=${this.tid})`;
      default:
        return undefined;
    }
  }
  toString(): string {
    return `LLResult(valid=${this.valid}, tx=${this.tx.toFixed(2)}, ty=${this.ty.toFixed(2)})`;
  }
}

export class LimelightHost implements HostInstance {
  __host: true = true;
  hostType = 'Limelight3A';
  tags = ['Limelight', 'HardwareDevice'];
  ctx: FtcContext;
  running = false;
  constructor(ctx: FtcContext) {
    this.ctx = ctx;
  }
  callMethod(_interp: any, name: string, _args: any[]): any {
    switch (name) {
      case 'start':
      case 'resume':
        this.running = true;
        return undefined;
      case 'stop':
      case 'pause':
        this.running = false;
        return undefined;
      case 'isRunning':
        return this.running;
      case 'setPollRateHz':
      case 'setPipelineIndex':
      case 'pipelineSwitch':
      case 'setFiducialDownscale':
      case 'setThrottle':
      case 'updatePythonSnapshot':
        return undefined;
      case 'getLatestResult': {
        const r = this.ctx.world.ll;
        return new LLResultHost({ tv: this.running ? r.tv : 0, tx: r.tx, ty: r.ty, ta: r.ta, tid: r.tid });
      }
      case 'getDeviceName':
        return 'limelight';
      case 'getState':
        return this.running ? 'RUNNING' : 'STOPPED';
      case 'getStatus':
        return { __host: true, hostType: 'LLStatus', callMethod: () => undefined, toString: () => 'LLStatus' };
      case 'getConnectionInfo':
      case 'getVersion':
        return 'sim';
      case 'toString':
        return 'Limelight3A(limelight)';
      default:
        return undefined;
    }
  }
  toString(): string {
    return 'Limelight3A(limelight)';
  }
}

// ---------------------------------------------------------------------------
// goBILDA Pinpoint
// ---------------------------------------------------------------------------
function toInches(v: number, unit: string): number {
  switch (unit) {
    case 'CM': return v * 2.54;
    case 'MM': return v * 25.4;
    case 'METER': return v * IN;
    case 'FEET': return v / 12;
    default: return v;
  }
}

export class Pose2DHost implements HostInstance {
  __host: true = true;
  hostType = 'Pose2D';
  tags = ['Pose2D'];
  constructor(private xIn: number, private yIn: number, private headingDeg: number) {}
  callMethod(_interp: any, name: string, args: any[]): any {
    const unit = args[0] !== undefined ? javaString(args[0]).toUpperCase() : 'INCH';
    switch (name) {
      case 'getX': return toInches(this.xIn, unit);
      case 'getY': return toInches(this.yIn, unit);
      case 'getHeading':
        if (unit.startsWith('RAD')) return this.headingDeg * DEG;
        return this.headingDeg;
      case 'getHeadingDegrees': return this.headingDeg;
      case 'getHeadingRadians': return this.headingDeg * DEG;
      case 'toString': return `Pose2D(${this.xIn.toFixed(1)} in, ${this.yIn.toFixed(1)} in, ${this.headingDeg.toFixed(1)}°)`;
      default:
        throw new JavaRuntimeError(`Unknown Pose2D method '${name}'`);
    }
  }
  toString(): string {
    return `Pose2D(${this.xIn.toFixed(1)}, ${this.yIn.toFixed(1)}, ${this.headingDeg.toFixed(1)}°)`;
  }
}

export class PinpointHost implements HostInstance {
  __host: true = true;
  hostType = 'GoBildaPinpointDriver';
  tags = ['Pinpoint', 'HardwareDevice'];
  ctx: FtcContext;
  constructor(ctx: FtcContext) {
    this.ctx = ctx;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    const odom = this.ctx.world.odom;
    switch (name) {
      case 'update':
      case 'setOffsets':
      case 'setEncoderResolution':
      case 'setEncoderDirections':
      case 'setYawScalar':
      case 'setLinearScalar':
      case 'resetDeviceConfigurationForOpMode':
        return undefined;
      case 'resetPosAndIMU':
        // Reset reports the Pedro corner origin (0, 0) until the robot moves.
        this.ctx.world.setPinpoint(-PEDRO_HALF_IN, -PEDRO_HALF_IN, 0);
        this.ctx.world.imuDriftDeg = -this.ctx.world.robot.heading / DEG;
        return undefined;
      case 'rezeroIMU':
        this.ctx.world.imuDriftDeg = -this.ctx.world.robot.heading / DEG;
        this.ctx.world.setPinpoint(odom.x, odom.y, 0);
        return undefined;
      case 'getPosition':
        return new Pose2DHost(odom.x + PEDRO_HALF_IN, odom.y + PEDRO_HALF_IN, odom.headingDeg);
      case 'getHeading': {
        if (args.length > 0) {
          const unit = javaString(args[0]).toUpperCase();
          return unit.startsWith('RAD') ? odom.headingDeg * DEG : odom.headingDeg;
        }
        return odom.headingDeg;
      }
      case 'getHeadingRadians':
        return odom.headingDeg * DEG;
      case 'getHeadingDegrees':
        return odom.headingDeg;
      case 'getDeviceStatus':
        return 'READY';
      case 'getDeviceName':
        return 'pinpoint';
      case 'getXOffset':
      case 'getYOffset':
        return 0;
      case 'toString':
        return `Pinpoint(x=${(odom.x + PEDRO_HALF_IN).toFixed(1)}in, y=${(odom.y + PEDRO_HALF_IN).toFixed(1)}in, h=${odom.headingDeg.toFixed(1)}°)`;
      default:
        throw new JavaRuntimeError(`Unknown Pinpoint method '${name}'`);
    }
  }
  toString(): string {
    return 'GoBildaPinpointDriver(pinpoint)';
  }
}

// ---------------------------------------------------------------------------
// IMU (Control Hub)
// ---------------------------------------------------------------------------
export class OrientationHost implements HostInstance {
  __host: true = true;
  hostType = 'Orientation';
  constructor(public firstAngle: number, public secondAngle: number, public thirdAngle: number) {}
  getField(_i: any, name: string): any {
    if (name === 'firstAngle') return this.firstAngle;
    if (name === 'secondAngle') return this.secondAngle;
    if (name === 'thirdAngle') return this.thirdAngle;
    if (name === 'angleUnit') return 'DEGREES';
    if (name === 'axesOrder') return 'XYZ';
    return undefined;
  }
  callMethod(_i: any, name: string): any {
    if (name === 'toString') return `Orientation(yaw=${this.firstAngle.toFixed(1)}, pitch=${this.secondAngle.toFixed(1)}, roll=${this.thirdAngle.toFixed(1)})`;
    return undefined;
  }
  toString(): string {
    return `Orientation(${this.firstAngle.toFixed(1)}, ${this.secondAngle.toFixed(1)}, ${this.thirdAngle.toFixed(1)})`;
  }
}

export class YawPitchRollHost implements HostInstance {
  __host: true = true;
  hostType = 'YawPitchRollAngles';
  constructor(public yaw: number, public pitch: number, public roll: number) {}
  callMethod(_i: any, name: string, args: any[]): any {
    const unit = args[0] ? javaString(args[0]).toUpperCase() : 'DEGREES';
    const conv = (v: number) => (unit.startsWith('RAD') ? v * DEG : v);
    if (name === 'getYaw') return conv(this.yaw);
    if (name === 'getPitch') return conv(this.pitch);
    if (name === 'getRoll') return conv(this.roll);
    if (name === 'toString') return `Yaw=${this.yaw.toFixed(1)}, Pitch=${this.pitch.toFixed(1)}, Roll=${this.roll.toFixed(1)}`;
    return undefined;
  }
  toString(): string {
    return `YPR(${this.yaw.toFixed(1)}, ${this.pitch.toFixed(1)}, ${this.roll.toFixed(1)})`;
  }
}

export class ImuHost implements HostInstance {
  __host: true = true;
  hostType = 'IMU';
  tags = ['BNO055IMU', 'Orientation', 'HardwareDevice'];
  ctx: FtcContext;
  constructor(ctx: FtcContext) {
    this.ctx = ctx;
  }
  private headingDeg(): number {
    const w = this.ctx.world;
    return ((w.odom.headingDeg + 540) % 360) - 180;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    switch (name) {
      case 'initialize':
      case 'close':
        return undefined;
      case 'getYaw':
        return this.headingDeg();
      case 'getPitch':
        return 0;
      case 'getRoll':
        return 0;
      case 'getAngularOrientation':
        return new OrientationHost(this.headingDeg(), 0, 0);
      case 'getRobotYawPitchRollAngles':
        return new YawPitchRollHost(this.headingDeg(), 0, 0);
      case 'getRobotHeading': {
        const unit = args[0] ? javaString(args[0]).toUpperCase() : 'DEGREES';
        return unit.startsWith('RAD') ? this.headingDeg() * DEG : this.headingDeg();
      }
      case 'getAngularVelocity':
        return {
          __host: true,
          hostType: 'AngularVelocity',
          xVelocity: 0, yVelocity: 0, zVelocity: this.ctx.world.robot.omega,
          getField(_i: any, f: string) { return (this as any)[f]; },
          toString: () => 'AngularVelocity',
        };
      case 'resetYaw': {
        const w = this.ctx.world;
        w.imuDriftDeg = -w.robot.heading / DEG;
        w.setPinpoint(w.odom.x, w.odom.y, 0);
        return undefined;
      }
      case 'isSystemCalibrated':
        return true;
      case 'isGyroCalibrated':
        return true;
      case 'getDeviceName':
        return 'imu';
      case 'getConnectionInfo':
      case 'getVersion':
        return 'sim';
      case 'toString':
        return `IMU(yaw=${this.headingDeg().toFixed(1)}°)`;
      default:
        return undefined;
    }
  }
  toString(): string {
    return 'IMU(imu)';
  }
}

import { ArrayListHost } from '../java/interpreter';

// generic host helpers for classes used in `new` expressions
export function createGenericHost(name: string, args: any[]): HostInstance | undefined {
  void name;
  void args;
  return undefined;
}

export function ballColorName(r: { r: number; g: number; b: number; alpha: number }): string {
  return `r=${r.r} g=${r.g} b=${r.b} a=${r.alpha}`;
}

export function fieldInchesSummary(): string {
  return `field half-size ${(HALF_FIELD / IN).toFixed(1)} in`;
}
