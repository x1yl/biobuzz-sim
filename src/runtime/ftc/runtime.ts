// FTC-style Driver Station + OpMode runtime + BIOBUZZ match state machine.
import { Tunables, Alliance, cloneTunables } from '../../sim/config';
import { World, Phase, BallKind } from '../../sim/world';
import { field } from '../../sim/field';
import { parseJava, JavaSyntaxError } from '../java/parser';
import { Program } from '../java/ast';
import {
  Interpreter,
  JavaRuntimeError,
  JavaInstance,
  RuntimeClass,
  StopSignal,
  ElapsedTimeHost,
} from '../java/interpreter';
import { Co, InterpBridge, HostInstance, WaitRequest, javaString } from '../java/host';
import {
  FtcContext,
  InputState,
  emptyInput,
  TelemetryHost,
  HardwareMapHost,
  GamepadHost,
} from './hosts';
import { createPedroHosting, PEDRO_HOST_CLASSES } from './pedro';

export type MatchState = 'pre' | 'countdown' | 'auto' | 'transition' | 'teleop' | 'ended';
export type OpModeKind = 'auto' | 'teleop';

export interface SourceFile {
  id: string;
  name: string;
  source: string;
}

export interface OpModeInfo {
  fileId: string;
  fileName: string;
  className: string;
  kind: OpModeKind;
  annotationName: string;
  group: string;
  name: string;
  description: string;
  preselectTeleOp: string;
}

export interface CompileResult {
  fileId: string;
  ok: boolean;
  error?: string;
  line?: number;
  col?: number;
  opmodes: OpModeInfo[];
  classes: string[];
  program?: Program;
}

export interface Cue {
  name: string;
  detail?: string;
  t: number;
}

export interface RunResult {
  ok: boolean;
  run?: OpModeRun;
  error?: string;
}

export interface OpModeRun {
  id: number;
  fileId: string;
  fileName: string;
  className: string;
  kind: 'auto' | 'teleop' | 'sandbox';
  info?: OpModeInfo;
  linear: boolean;
  interp: Interpreter;
  inst?: JavaInstance;
  generator?: Co<any>;
  blocked: null | { kind: WaitRequest['kind']; until?: number };
  pendingLoop?: Co<any>;
  active: boolean;
  started: boolean;
  stopRequested: boolean;
  finished: boolean;
  startedOnce: boolean;
  initCalled: boolean;
  startCalled: boolean;
  stopCalled: boolean;
  clock: number;
  startClock: number;
  telemetry: TelemetryHost;
  hardwareMap: HardwareMapHost;
  bridge: InterpBridge;
  error?: string;
  status: 'initialized' | 'running' | 'finished' | 'stopped' | 'error';
  log: string[];
}

export class DriverStation {
  t: Tunables;
  world: World;
  input: InputState = emptyInput();

  mode: 'match' | 'sandbox' = 'match';
  alliance: Alliance = 'red';
  startIndex = 0;
  paused = false;

  matchState: MatchState = 'pre';
  autoLeft = 30;
  transitionLeft = 8;
  teleopLeft = 120;
  countdownLeft = 5;
  endedAt = 0;
  resultsReadyAt = 0;
  teleopArmed = false;
  private lastCountdownCeil = 0;
  private lastTransCeil = 0;

  sources: SourceFile[] = [];
  compileResults = new Map<string, CompileResult>();
  opmodes: OpModeInfo[] = [];
  selectedAuto: { fileId: string; className: string } | null = null;
  selectedTeleop: { fileId: string; className: string } | null = null;
  selectedSandbox: { fileId: string; className: string } | null = null;

  runs: OpModeRun[] = [];
  private nextRunId = 1;
  activeRunId: number | null = null;

  cues: Cue[] = [];
  logs: string[] = [];
  telemetryVersionCounter = 0;

  constructor(tunables: Tunables) {
    this.t = tunables;
    this.world = new World(tunables);
    this.world.reset('match', 'red', 0);
    this.resetMatchClock();
  }

  setTunables(t: Tunables): void {
    this.t = t;
    this.world.t = t;
  }

  // -------------------------------------------------------------------------
  //  Sources & compilation
  // -------------------------------------------------------------------------
  compileSource(file: SourceFile): CompileResult {
    let res: CompileResult;
    try {
      const program = parseJava(file.source);
      const opmodes: OpModeInfo[] = [];
      const classes: string[] = [];
      for (const cls of program.types) {
        classes.push(cls.name);
        const auto = cls.annotations.find((a) => a.name === 'Autonomous');
        const tele = cls.annotations.find((a) => a.name === 'TeleOp');
        if (auto) {
          opmodes.push({
            fileId: file.id, fileName: file.name, className: cls.name, kind: 'auto', annotationName: 'Autonomous',
            group: String(auto.args.group ?? ''), name: String(auto.args.name ?? cls.name),
            description: String(auto.args.notes ?? ''), preselectTeleOp: String(auto.args.preselectTeleOp ?? ''),
          });
        } else if (tele) {
          opmodes.push({
            fileId: file.id, fileName: file.name, className: cls.name, kind: 'teleop', annotationName: 'TeleOp',
            group: String(tele.args.group ?? ''), name: String(tele.args.name ?? cls.name),
            description: String(tele.args.notes ?? ''), preselectTeleOp: '',
          });
        }
      }
      res = { fileId: file.id, ok: true, opmodes, classes, program };
    } catch (e: any) {
      const msg = e instanceof JavaSyntaxError ? e.message : String(e?.message ?? e);
      res = {
        fileId: file.id,
        ok: false,
        error: msg,
        line: e instanceof JavaSyntaxError ? e.line : undefined,
        col: e instanceof JavaSyntaxError ? e.col : undefined,
        opmodes: [],
        classes: [],
      };
    }
    this.compileResults.set(file.id, res);
    return res;
  }

  setSources(files: SourceFile[]): CompileResult[] {
    // preserve editor content of existing ids if caller only changes code
    this.sources = files.map((f) => ({ ...f }));
    const results = this.sources.map((f) => this.compileSource(f));
    this.refreshOpModeList();
    return results;
  }

  updateSource(fileId: string, source: string): CompileResult | null {
    const f = this.sources.find((s) => s.id === fileId);
    if (!f) return null;
    f.source = source;
    const r = this.compileSource(f);
    this.refreshOpModeList();
    return r;
  }

  addSource(name: string, source: string): SourceFile {
    const id = 'file-' + Math.random().toString(36).slice(2, 8);
    const f = { id, name, source };
    this.sources.push(f);
    this.compileSource(f);
    this.refreshOpModeList();
    return f;
  }

  recompileAll(): CompileResult[] {
    const results = this.sources.map((f) => this.compileSource(f));
    this.refreshOpModeList();
    return results;
  }

  private refreshOpModeList(): void {
    this.opmodes = [];
    for (const f of this.sources) {
      const r = this.compileResults.get(f.id);
      if (r?.ok) this.opmodes.push(...r.opmodes);
    }
    // fix selections
    const fix = (sel: { fileId: string; className: string } | null, pool: OpModeInfo[]) => {
      if (sel && pool.some((o) => o.fileId === sel!.fileId && o.className === sel!.className)) return sel;
      return pool.length ? { fileId: pool[0].fileId, className: pool[0].className } : null;
    };
    this.selectedAuto = fix(this.selectedAuto, this.opmodes.filter((o) => o.kind === 'auto'));
    this.selectedTeleop = fix(this.selectedTeleop, this.opmodes.filter((o) => o.kind === 'teleop'));
    const all = this.opmodes;
    const sandboxPool = [...all.filter((o) => o.kind === 'teleop'), ...all.filter((o) => o.kind === 'auto')];
    this.selectedSandbox = fix(this.selectedSandbox, sandboxPool);
  }

  findOpMode(fileId: string, className: string): OpModeInfo | undefined {
    return this.opmodes.find((o) => o.fileId === fileId && o.className === className);
  }

  findAutoRun(): OpModeRun | undefined {
    for (let i = this.runs.length - 1; i >= 0; i--) if (this.runs[i].kind === 'auto') return this.runs[i];
    return undefined;
  }
  findTeleopRun(): OpModeRun | undefined {
    for (let i = this.runs.length - 1; i >= 0; i--) if (this.runs[i].kind === 'teleop') return this.runs[i];
    return undefined;
  }
  findSandboxRun(): OpModeRun | undefined {
    for (let i = this.runs.length - 1; i >= 0; i--) if (this.runs[i].kind === 'sandbox') return this.runs[i];
    return undefined;
  }

  currentRun(): OpModeRun | undefined {
    if (this.activeRunId !== null) {
      const r = this.runs.find((x) => x.id === this.activeRunId);
      if (r) return r;
    }
    for (let i = this.runs.length - 1; i >= 0; i--) if (!this.runs[i].finished) return this.runs[i];
    return this.runs.length ? this.runs[this.runs.length - 1] : undefined;
  }

  // -------------------------------------------------------------------------
  //  Logging / cues
  // -------------------------------------------------------------------------
  pushLog(msg: string, level: 'info' | 'warn' | 'error' = 'info'): void {
    const secs = this.mode === 'match' ? this.matchElapsedForLog() : this.world.time;
    const prefix = level === 'error' ? 'ERR ' : level === 'warn' ? 'WRN ' : '';
    this.logs.push(`[${secs.toFixed(1).padStart(6)}s] ${prefix}${msg}`);
    if (this.logs.length > 220) this.logs.shift();
  }

  private matchElapsedForLog(): number {
    if (this.matchState === 'pre' || this.matchState === 'countdown') return 0;
    if (this.matchState === 'auto') return this.t.game.autoTimeS - this.autoLeft;
    if (this.matchState === 'transition') return this.t.game.autoTimeS + (this.t.game.transitionTimeS - this.transitionLeft);
    if (this.matchState === 'teleop') return this.t.game.autoTimeS + this.t.game.transitionTimeS + (this.t.game.teleopTimeS - this.teleopLeft);
    return this.t.game.autoTimeS + this.t.game.transitionTimeS + this.t.game.teleopTimeS;
  }

  pushCue(name: string, detail?: string): void {
    this.cues.push({ name, detail, t: this.world.time });
  }

  takeCues(): Cue[] {
    const c = this.cues;
    this.cues = [];
    return c;
  }

  // -------------------------------------------------------------------------
  //  OpMode plumbing
  // -------------------------------------------------------------------------
  private makeContext(run: OpModeRun): FtcContext {
    const ctx: FtcContext = {
      world: this.world,
      getTunables: () => this.t,
      getInput: () => this.input,
      log: (msg, level) => this.pushLog(`[${run.className}] ${msg}`, level ?? 'info'),
      telemetry: undefined as unknown as TelemetryHost,
      rumble: () => undefined,
    };
    return ctx;
  }

  private killOutputs(): void {
    const robot = this.world.robot;
    for (const m of Object.values(robot.motors)) {
      m.power = 0;
      m.targetVelocityTps = 0;
    }
  }

  private handleRunError(run: OpModeRun, e: any): void {
    if (e instanceof StopSignal) return;
    let msg: string;
    if (e instanceof JavaRuntimeError) msg = e.message;
    else if (e instanceof Error) msg = e.message;
    else msg = String(e);
    run.error = msg;
    run.status = 'error';
    run.finished = true;
    run.active = false;
    run.stopRequested = true;
    this.killOutputs();
    this.pushLog(`${run.className}: runtime error — ${msg}`, 'error');
    this.world.addEvent('error', 'code', `${run.className} crashed: ${msg}`);
  }

  private finishRun(run: OpModeRun, status: 'finished' | 'stopped'): void {
    run.finished = true;
    run.active = false;
    run.status = status;
    this.killOutputs();
  }

  /** Drive an immediate (non-blocking) generator until completion; tolerant of cooperative 'yield's. */
  private driveImmediate(gen: Co<any>, maxYields = 500): { done: boolean; value?: any; wait?: WaitRequest } {
    let yields = 0;
    for (;;) {
      let r: IteratorResult<WaitRequest, any>;
      try {
        r = gen.next();
      } catch (e) {
        if (e instanceof StopSignal) return { done: true };
        throw e;
      }
      if (r.done) return { done: true, value: r.value };
      const w = r.value;
      if (w.kind === 'yield') {
        if (++yields > maxYields) return { done: false, wait: w };
        continue;
      }
      return { done: false, wait: w };
    }
  }

  private callImmediateLifecycle(run: OpModeRun, name: string): void {
    try {
      const gen = run.interp.callLifecycle(name);
      if (!gen) return;
      const res = this.driveImmediate(gen);
      if (!res.done && res.wait && res.wait.kind !== 'yield') {
        // Iterative OpMode methods should not block; report once.
        const w = `(${run.log.length})`;
        if (!run.log.includes(w)) {
          run.log.push(w);
          this.pushLog(`${run.className}: ${name}() tried to block (${res.wait.kind}) — ignored`, 'warn');
        }
      }
    } catch (e) {
      this.handleRunError(run, e);
    }
  }

  private createRun(fileId: string, className: string, kind: 'auto' | 'teleop' | 'sandbox'): RunResult {
    const file = this.sources.find((f) => f.id === fileId);
    if (!file) return { ok: false, error: `Source file not found (${fileId})` };
    let comp = this.compileResults.get(fileId);
    if (!comp || !comp.ok) {
      comp = this.compileSource(file);
      if (comp.ok) this.refreshOpModeList();
    }
    if (!comp.ok || !comp.program) return { ok: false, error: comp.error ?? 'Compile error' };
    const info = this.opmodes.find((o) => o.fileId === fileId && o.className === className);

    this.world.robot.resetCommands();
    // placeholder run object so bridge callbacks can reference it
    const run: OpModeRun = {
      id: this.nextRunId++,
      fileId,
      fileName: file.name,
      className,
      kind,
      info,
      linear: false,
      interp: null as unknown as Interpreter,
      inst: undefined,
      generator: undefined,
      blocked: null,
      active: false,
      started: false,
      stopRequested: false,
      finished: false,
      startedOnce: false,
      initCalled: false,
      startCalled: false,
      stopCalled: false,
      clock: 0,
      startClock: 0,
      telemetry: null as unknown as TelemetryHost,
      hardwareMap: null as unknown as HardwareMapHost,
      bridge: null as unknown as InterpBridge,
      error: undefined,
      status: 'initialized',
      log: [],
    };
    const ctx = this.makeContext(run);
    run.telemetry = new TelemetryHost(ctx);
    ctx.telemetry = run.telemetry;
    run.hardwareMap = new HardwareMapHost(ctx);
    const gamepad1 = new GamepadHost(ctx, 'gamepad1');
    const gamepad2 = new GamepadHost(ctx, 'gamepad2');
    const runtimeHost = new ElapsedTimeHost(
      {
        isActive: () => false,
        isStarted: () => false,
        isStopRequested: () => false,
        runtimeSeconds: () => run.clock,
        wallSeconds: () => run.clock,
        getBaseField: () => ({ found: false }),
        log: () => undefined,
      },
      [],
    );
    run.bridge = {
      isActive: () => run.active && run.started && !run.stopRequested && !run.finished,
      isStarted: () => run.started && !run.stopRequested && !run.finished,
      isStopRequested: () => run.stopRequested,
      runtimeSeconds: () => run.clock,
      wallSeconds: () => run.clock,
      getBaseField: (name: string) => {
        switch (name) {
          case 'gamepad1': return { found: true, value: gamepad1 };
          case 'gamepad2': return { found: true, value: gamepad2 };
          case 'telemetry': return { found: true, value: run.telemetry };
          case 'hardwareMap': return { found: true, value: run.hardwareMap };
          case 'runtime': return { found: true, value: runtimeHost };
          case 'time': return { found: true, value: run.started ? run.clock - run.startClock : 0 };
          default: return { found: false };
        }
      },
      log: (msg: string) => this.pushLog(`[${run.className}] ${msg}`),
    };

    const interp = new Interpreter(run.bridge);
    const pedro = createPedroHosting(() => this.world);
    (interp as any).__hostFactory = (name: string, args: any[]) => pedro.newInstance(name, args, this.world);
    (interp as any).__hostClasses = PEDRO_HOST_CLASSES;
    (interp as any).__hostStatics = pedro.statics;
    (interp as any).__hostWorld = this.world;
    run.interp = interp;
    try {
      interp.load(comp.program);
      const rc = interp.classes.get(className);
      if (!rc) return { ok: false, error: `Class '${className}' not found in ${file.name}` };
      const baseKind = interp.baseKindOf(rc);
      if (!baseKind) return { ok: false, error: `Class '${className}' must extend LinearOpMode or OpMode` };
      run.linear = baseKind === 'LinearOpMode';
      // instantiate
      const instGen = interp.instantiate(rc, []);
      const res = this.driveImmediate(instGen);
      if (!res.done) return { ok: false, error: `Constructor of '${className}' attempted to wait; constructors must finish immediately` };
      run.inst = res.value as JavaInstance;
      interp.setOpModeInstance(run.inst);
    } catch (e: any) {
      const msg = e instanceof JavaRuntimeError ? e.message : String(e?.message ?? e);
      return { ok: false, error: `Error creating ${className}: ${msg}` };
    }

    this.runs.push(run);
    this.activeRunId = run.id;
    this.pushLog(`INIT ${className} (${file.name})${run.linear ? ' [LinearOpMode]' : ' [OpMode]'}`);

    if (run.linear) {
      run.generator = run.interp.callLifecycle('runOpMode');
      run.blocked = null;
      run.status = 'initialized';
      // Run init code up to the first blocking call (typically waitForStart)
      this.advanceLinear(run, 0);
      if (run.finished) {
        // finished or crashed during init; report error if any
        if (run.error) return { ok: false, error: run.error, run };
      }
    } else {
      run.initCalled = true;
      this.callImmediateLifecycle(run, 'init');
      run.status = run.finished ? (run.error ? 'error' : 'finished') : 'initialized';
      if (run.error) return { ok: false, error: run.error, run };
    }
    return { ok: true, run };
  }

  private advanceLinear(run: OpModeRun, _dt: number): void {
    if (run.finished || !run.generator) return;
    const gen = run.generator;
    const blocked = run.blocked;
    if (blocked) {
      if (blocked.kind === 'waitStart') {
        if (!(run.started && run.active && !run.stopRequested)) return;
      } else if (blocked.kind === 'sleep') {
        if (run.stopRequested) {
          this.abortLinear(run);
          return;
        }
        if (run.clock < (blocked.until ?? 0)) return;
      } else if (blocked.kind === 'tick') {
        if (run.stopRequested) {
          this.abortLinear(run);
          return;
        }
        // resume this tick
      } else {
        return;
      }
    }
    run.blocked = null;
    let yields = 0;
    for (;;) {
      if (run.stopRequested) {
        this.abortLinear(run);
        return;
      }
      let r: IteratorResult<WaitRequest, any>;
      try {
        r = gen.next();
      } catch (e) {
        if (e instanceof StopSignal) {
          this.finishRun(run, 'finished');
          return;
        }
        this.handleRunError(run, e);
        return;
      }
      if (r.done) {
        run.generator = undefined;
        const wasActive = run.active;
        this.finishRun(run, 'finished');
        run.stopRequested = true;
        this.pushLog(`${run.className}: runOpMode() returned — OpMode finished${wasActive ? ' (outputs disabled)' : ''}.`);
        this.world.addEvent('info', 'code', `${run.className} finished.`);
        return;
      }
      const w = r.value;
      if (w.kind === 'yield') {
        if (++yields > 200) {
          // cooperative budget exhausted — resume next tick
          return;
        }
        continue;
      }
      if (w.kind === 'waitStart') {
        run.blocked = { kind: 'waitStart' };
        return;
      }
      if (w.kind === 'tick') {
        run.blocked = { kind: 'tick' };
        return;
      }
      if (w.kind === 'sleep') {
        const until = (w as any).__until ?? run.clock + (w.ms ?? 0) / 1000;
        run.blocked = { kind: 'sleep', until };
        // sleep(0) yields immediately next tick
        return;
      }
    }
  }

  private abortLinear(run: OpModeRun): void {
    if (run.finished) return;
    const gen = run.generator;
    run.generator = undefined;
    run.blocked = null;
    if (gen) {
      try {
        // run finally blocks / complete interruption
        const r = gen.throw(new StopSignal());
        void r;
      } catch {
        // expected: StopSignal propagates out
      }
    }
    this.finishRun(run, 'stopped');
    this.pushLog(`${run.className}: stopped.`);
  }

  private tickRun(run: OpModeRun, dt: number): void {
    if (run.finished) return;
    run.clock += dt;
    if (run.linear) {
      this.advanceLinear(run, dt);
      return;
    }
    // iterative OpMode
    if (run.stopRequested) {
      if (!run.stopCalled) {
        run.stopCalled = true;
        this.callImmediateLifecycle(run, 'stop');
      }
      this.finishRun(run, 'stopped');
      this.pushLog(`${run.className}: stopped.`);
      return;
    }
    if (!run.started) {
      if (run.initCalled) this.callImmediateLifecycle(run, 'init_loop');
      return;
    }
    if (!run.startCalled) {
      run.startCalled = true;
      run.startClock = run.clock;
      run.startedOnce = true;
      this.callImmediateLifecycle(run, 'start');
      if (run.finished) return;
    }
    if (run.active) {
      if (run.pendingLoop) {
        // resume a loop() that exceeded its cooperative budget last tick
        try {
          const res = this.driveImmediate(run.pendingLoop);
          if (res.done) run.pendingLoop = undefined;
          else return;
        } catch (e) {
          run.pendingLoop = undefined;
          this.handleRunError(run, e);
          return;
        }
      }
      try {
        const gen = run.interp.callLifecycle('loop');
        if (gen) {
          const res = this.driveImmediate(gen);
          if (!res.done) {
            if (res.wait?.kind === 'yield') {
              // persistent generator cannot resume later once returned; unavoidable rare
              this.pushLog(`${run.className}: loop() exceeded cycle budget`, 'warn');
            } else {
              const w = 'blocked';
              if (!run.log.includes(w)) {
                run.log.push(w);
                this.pushLog(`${run.className}: loop() called a blocking method (${res.wait?.kind}) — ignored`, 'warn');
              }
            }
          }
        }
      } catch (e) {
        this.handleRunError(run, e);
      }
    }
  }

  private activateRun(run: OpModeRun): void {
    if (run.finished || run.stopRequested) return;
    run.started = true;
    run.active = true;
    run.status = 'running';
    run.startedOnce = true;
    run.startClock = run.clock;
    this.activeRunId = run.id;
    if (!run.linear && !run.startCalled) {
      run.startCalled = true;
      this.callImmediateLifecycle(run, 'start');
    }
    this.pushLog(`START ${run.className}`);
    this.world.addEvent('info', 'code', `${run.className} started.`);
  }

  private stopRun(run: OpModeRun | undefined): void {
    if (!run || run.finished) return;
    run.stopRequested = true;
    run.active = false;
    if (run.linear) {
      this.abortLinear(run);
    } else {
      if (!run.stopCalled) {
        run.stopCalled = true;
        this.callImmediateLifecycle(run, 'stop');
      }
      this.finishRun(run, 'stopped');
      this.pushLog(`${run.className}: stopped.`);
    }
  }

  /** Driver Station STOP: stop the active/initialized OpMode(s), leave match clock running. */
  stopCurrentOpMode(): void {
    for (const run of this.runs) {
      if (!run.finished) this.stopRun(run);
    }
    this.killOutputs();
    this.pushLog('STOP requested — OpMode outputs disabled.');
  }

  stopAllRuns(clear = true): void {
    for (const run of this.runs) {
      if (!run.finished) this.stopRun(run);
    }
    if (clear) {
      this.runs = [];
      this.activeRunId = null;
    }
    this.killOutputs();
  }

  // -------------------------------------------------------------------------
  //  Match mode
  // -------------------------------------------------------------------------
  private resetMatchClock(): void {
    this.autoLeft = this.t.game.autoTimeS;
    this.transitionLeft = this.t.game.transitionTimeS;
    this.teleopLeft = this.t.game.teleopTimeS;
    this.countdownLeft = this.t.game.countdownS;
    this.lastCountdownCeil = Math.ceil(this.countdownLeft);
    this.lastTransCeil = Math.ceil(this.transitionLeft);
    this.endedAt = 0;
    this.resultsReadyAt = 0;
    this.teleopArmed = false;
  }

  resetMatch(opts?: { alliance?: Alliance; startIndex?: number; keepSources?: boolean }): void {
    this.stopAllRuns(true);
    if (opts?.alliance) this.alliance = opts.alliance;
    if (opts?.startIndex !== undefined) this.startIndex = opts.startIndex;
    this.mode = 'match';
    this.matchState = 'pre';
    this.resetMatchClock();
    this.world.reset('match', this.alliance, this.startIndex);
    this.world.setPhase('idle');
    this.cues = [];
    this.paused = false;
    this.pushLog('Match reset — field staged, robot at start pose.');
  }

  initAuto(): RunResult {
    this.stopRun(this.findAutoRun());
    this.runs = this.runs.filter((r) => r.kind !== 'auto');
    if (!this.selectedAuto) return { ok: false, error: 'No @Autonomous OpMode selected. Write or select an Autonomous OpMode first.' };
    const res = this.createRun(this.selectedAuto.fileId, this.selectedAuto.className, 'auto');
    if (!res.ok) {
      this.world.addEvent('error', 'code', `INIT failed: ${res.error}`);
      this.pushLog(`INIT failed: ${res.error}`, 'error');
    } else {
      this.world.addEvent('info', 'code', `${res.run!.className} initialized (AUTO).`);
    }
    return res;
  }

  initTeleop(): RunResult {
    this.stopRun(this.findTeleopRun());
    this.runs = this.runs.filter((r) => r.kind !== 'teleop');
    const sel = this.selectedTeleop;
    if (!sel) return { ok: false, error: 'No @TeleOp OpMode selected.' };
    const res = this.createRun(sel.fileId, sel.className, 'teleop');
    if (!res.ok) {
      this.world.addEvent('error', 'code', `INIT failed: ${res.error}`);
      this.pushLog(`INIT failed: ${res.error}`, 'error');
    } else {
      this.teleopArmed = true;
      this.world.addEvent('info', 'code', `${res.run!.className} initialized (TELEOP).`);
    }
    return res;
  }

  startMatch(): { ok: boolean; error?: string } {
    if (this.mode !== 'match') this.mode = 'match';
    if (this.matchState !== 'pre') return { ok: false, error: 'Match already in progress.' };
    // drop any teleop run initialised prematurely
    for (const r of this.runs) {
      if (r.kind !== 'auto' && !r.finished) this.stopRun(r);
    }
    this.runs = this.runs.filter((r) => r.kind === 'auto');
    this.resetMatchClock();
    const auto = this.findAutoRun();
    if (!auto || auto.finished) {
      this.world.addEvent('warn', 'match', 'Match starting without an initialized @Autonomous OpMode — robot will stay idle in AUTO.');
    }
    this.matchState = 'countdown';
    this.world.setPhase('countdown');
    this.pushCue('countdown', String(Math.max(0, Math.ceil(this.countdownLeft))));
    this.lastCountdownCeil = Math.ceil(this.countdownLeft);
    const cd = Math.max(0, Math.ceil(this.countdownLeft));
    this.world.addEvent('info', 'match', cd > 0 ? `Match start — ${cd} s pre-start countdown.` : 'Match start — GO.');
    this.pushLog('Match start pressed (countdown).');
    return { ok: true };
  }

  private beginAuto(): void {
    this.matchState = 'auto';
    this.world.setPhase('auto');
    this.autoLeft = this.t.game.autoTimeS;
    this.pushCue('go');
    this.world.addEvent('good', 'match', 'AUTO period started (0:30).');
    this.pushLog('AUTO started.');
    const auto = this.findAutoRun();
    if (auto && !auto.finished) this.activateRun(auto);
  }

  private beginTransition(): void {
    this.autoLeft = 0;
    const auto = this.findAutoRun();
    this.stopRun(auto);
    this.world.setPhase('transition');
    this.world.onAutoEnd();
    this.matchState = 'transition';
    this.transitionLeft = this.t.game.transitionTimeS;
    this.lastTransCeil = Math.ceil(this.transitionLeft);
    this.pushCue('auto-end');
    this.world.addEvent('info', 'match', 'AUTO ended — 8 s transition. Drivers pick up controllers.');
    this.pushLog('AUTO ended.');
    // auto-arm the TeleOp OpMode (preselectTeleOp from the autonomous, else the selected TeleOp)
    const autoInfo = auto?.info;
    let pick: OpModeInfo | undefined;
    if (autoInfo?.preselectTeleOp) {
      const want = autoInfo.preselectTeleOp.trim();
      pick = this.opmodes.find((o) => o.kind === 'teleop' && (o.className === want || o.name === want));
    }
    if (!pick && this.selectedTeleop) pick = this.opmodes.find((o) => o.kind === 'teleop' && o.fileId === this.selectedTeleop!.fileId && o.className === this.selectedTeleop!.className);
    if (!pick) pick = this.opmodes.find((o) => o.kind === 'teleop');
    if (pick) {
      if (!this.selectedTeleop || this.selectedTeleop.className !== pick.className || this.selectedTeleop.fileId !== pick.fileId) {
        this.selectedTeleop = { fileId: pick.fileId, className: pick.className };
      }
      // only auto-init if no teleop run is currently alive and initialized
      const existing = this.findTeleopRun();
      if (!existing || existing.finished) {
        const res = this.createRun(pick.fileId, pick.className, 'teleop');
        if (res.ok) {
          this.teleopArmed = true;
          this.world.addEvent('info', 'code', `${pick.className} auto-armed for TELEOP (INIT).`);
          this.pushLog(`Auto-armed TeleOp: ${pick.className}`);
        } else {
          this.world.addEvent('error', 'code', `TeleOp auto-Init failed: ${res.error}`);
          this.pushLog(`TeleOp auto-Init failed: ${res.error}`, 'error');
        }
      } else {
        this.teleopArmed = true;
      }
    } else {
      this.world.addEvent('warn', 'match', 'No @TeleOp OpMode found — initialize one manually during the transition.');
    }
  }

  private beginTeleop(): void {
    this.transitionLeft = 0;
    this.matchState = 'teleop';
    this.world.setPhase('teleop');
    this.teleopLeft = this.t.game.teleopTimeS;
    this.pushCue('teleop-start');
    this.world.addEvent('good', 'match', 'TELEOP period started (2:00).');
    this.pushLog('TELEOP started.');
    const tele = this.findTeleopRun();
    if (tele && !tele.finished) {
      this.activateRun(tele);
    } else {
      this.world.addEvent('warn', 'match', 'TELEOP started with no initialized TeleOp OpMode — press INIT then START to run one.');
    }
  }

  /** Manually start an initialized TeleOp run during TELEOP (if it was not auto-started). */
  startTeleopManually(): { ok: boolean; error?: string } {
    if (this.matchState !== 'teleop') return { ok: false, error: 'Not in TELEOP.' };
    const tele = this.findTeleopRun();
    if (!tele) return { ok: false, error: 'No TeleOp OpMode initialized — press INIT first.' };
    if (tele.finished) return { ok: false, error: 'TeleOp OpMode has stopped — press INIT to re-initialize.' };
    if (!tele.started) this.activateRun(tele);
    return { ok: true };
  }

  private endMatch(): void {
    this.teleopLeft = 0;
    for (const run of this.runs) {
      if (!run.finished) this.stopRun(run);
    }
    this.killOutputs();
    this.world.onMatchEnd();
    this.matchState = 'ended';
    this.world.setPhase('ended');
    this.endedAt = this.world.time;
    this.resultsReadyAt = this.world.time + 1.6;
    this.pushCue('match-end');
    this.world.addEvent('good', 'match', 'Match complete.');
    this.pushLog('Match ended.');
  }

  /** Skip the rest of AUTO / transition (practice convenience). */
  skipPhase(): void {
    if (this.mode !== 'match') return;
    if (this.matchState === 'auto') this.beginTransition();
    else if (this.matchState === 'transition') this.beginTeleop();
  }

  // -------------------------------------------------------------------------
  //  Sandbox mode
  // -------------------------------------------------------------------------
  enterSandbox(opts?: { alliance?: Alliance; startIndex?: number }): void {
    this.stopAllRuns(true);
    this.mode = 'sandbox';
    this.paused = false;
    if (opts?.alliance) this.alliance = opts.alliance;
    if (opts?.startIndex !== undefined) this.startIndex = opts.startIndex;
    this.matchState = 'pre';
    this.resetMatchClock();
    this.world.reset('sandbox', this.alliance, this.startIndex);
    this.world.setPhase('sandbox');
    this.cues = [];
    this.pushLog('Sandbox mode — free play. OpModes run without a match clock.');
  }

  resetSandbox(): void {
    this.stopAllRuns(true);
    this.mode = 'sandbox';
    this.world.reset('sandbox', this.alliance, this.startIndex);
    this.world.setPhase('sandbox');
    this.paused = false;
    this.pushLog('Sandbox reset — field re-staged, robot at start pose.');
  }

  initSandboxOpMode(fileId?: string, className?: string): RunResult {
    this.stopAllRuns(true);
    const sel = fileId && className ? { fileId, className } : this.selectedSandbox;
    if (!sel) return { ok: false, error: 'No OpMode selected / available.' };
    this.selectedSandbox = sel;
    const res = this.createRun(sel.fileId, sel.className, 'sandbox');
    if (!res.ok) {
      this.world.addEvent('error', 'code', `INIT failed: ${res.error}`);
      this.pushLog(`INIT failed: ${res.error}`, 'error');
    } else {
      this.world.addEvent('info', 'code', `${res.run!.className} initialized (sandbox).`);
    }
    return res;
  }

  initSandboxSelected(): RunResult {
    return this.initSandboxOpMode();
  }

  startSandbox(): { ok: boolean; error?: string } {
    if (this.mode !== 'sandbox') return { ok: false, error: 'Not in sandbox mode.' };
    const run = this.findSandboxRun();
    if (!run) return { ok: false, error: 'No OpMode initialized — press INIT first.' };
    if (run.finished) return { ok: false, error: 'OpMode has stopped — press INIT to re-initialize.' };
    if (!run.started) this.activateRun(run);
    return { ok: true };
  }

  stopSandbox(): void {
    for (const run of this.runs) {
      if (!run.finished) this.stopRun(run);
    }
    this.killOutputs();
  }

  // -------------------------------------------------------------------------
  //  Simulation tick
  // -------------------------------------------------------------------------
  private syncWorldPhase(): void {
    if (this.mode === 'sandbox') {
      this.world.setPhase('sandbox');
      return;
    }
    const map: Record<MatchState, Phase> = {
      pre: 'idle',
      countdown: 'countdown',
      auto: 'auto',
      transition: 'transition',
      teleop: 'teleop',
      ended: 'ended',
    };
    this.world.setPhase(map[this.matchState]);
  }

  fixedStep(dt: number): void {
    if (this.paused) return;
    // 1. advance OpModes (they read previous tick's sensors and set commands for this tick)
    for (const run of this.runs) {
      if (!run.finished) this.tickRun(run, dt);
    }
    // 2. match clock
    if (this.mode === 'match') {
      switch (this.matchState) {
        case 'countdown': {
          this.countdownLeft -= dt;
          const c = Math.ceil(this.countdownLeft);
          if (c !== this.lastCountdownCeil && c > 0) {
            this.lastCountdownCeil = c;
            this.pushCue('countdown', String(c));
          }
          if (this.countdownLeft <= 1e-9) this.beginAuto();
          break;
        }
        case 'auto': {
          this.autoLeft -= dt;
          if (this.autoLeft <= 1e-9) this.beginTransition();
          break;
        }
        case 'transition': {
          this.transitionLeft -= dt;
          const c = Math.ceil(this.transitionLeft);
          if (c !== this.lastTransCeil && c > 0) {
            this.lastTransCeil = c;
            this.pushCue('transition-tick', String(c));
          }
          if (this.transitionLeft <= 1e-9) this.beginTeleop();
          break;
        }
        case 'teleop': {
          const prev = this.teleopLeft;
          this.teleopLeft -= dt;
          const unlock = this.t.game.nectarUnlockMinS;
          if (prev > unlock + 1e-9 && this.teleopLeft <= unlock + 1e-9) {
            this.pushCue('flower-unlock');
            this.world.addEvent('info', 'match', 'One minute remaining — NECTAR may now enter FLOWERS without a G410 foul; all remaining NECTAR may be entered.');
          }
          if (prev > 20 + 1e-9 && this.teleopLeft <= 20 + 1e-9) {
            this.pushCue('final-20');
            this.world.addEvent('warn', 'match', 'Final 20 seconds!');
          }
          if (this.teleopLeft <= 1e-9) this.endMatch();
          break;
        }
        default:
          break;
      }
    }
    // 3. world phase + physics
    this.syncWorldPhase();
    // Overall MATCH clock (2:30 start, 2:00 at AUTO end/transition, 2:00..0:00 in TELEOP)
    // drives G410 (last 60 s) and G426 NECTAR entry rules inside the World.
    this.world.matchTimeLeft = this.clockSeconds() ?? 0;
    this.world.step(dt);
  }

  // -------------------------------------------------------------------------
  //  Display helpers
  // -------------------------------------------------------------------------
  clockSeconds(): number | null {
    if (this.mode !== 'match') return null;
    switch (this.matchState) {
      case 'pre': return this.t.game.autoTimeS + this.t.game.teleopTimeS; // 2:30
      case 'countdown': return this.t.game.autoTimeS + this.t.game.teleopTimeS;
      case 'auto': return this.t.game.teleopTimeS + Math.max(0, this.autoLeft);
      case 'transition': return this.t.game.teleopTimeS;
      case 'teleop': return Math.max(0, this.teleopLeft);
      case 'ended': return 0;
    }
  }

  telemetryLines(): string[] {
    const run = this.currentRun();
    return run ? run.telemetry.displayed : [];
  }

  /** Sandbox controls */
  sandboxSpawn(kind: BallKind): void {
    this.world.spawnBallInFront(kind);
  }
  sandboxLoad(kind: BallKind, n: number): void {
    this.world.sandboxLoadMagazine(kind, n);
  }
}
