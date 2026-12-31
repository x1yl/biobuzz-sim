import {
  BlockStmt,
  ClassDecl,
  Expr,
  FieldDecl,
  MethodDecl,
  Program,
  Stmt,
  TypeNode,
} from './ast';
import {
  Co,
  ClassRef,
  HostInstance,
  InterpBridge,
  JavaRuntimeClass,
  WaitRequest,
  formatJava,
  isClassRef,
  isHost,
  isRuntimeClass,
  isStaticNs,
  javaString,
} from './host';

// ---------------------------------------------------------------------------
// Errors & control flow
// ---------------------------------------------------------------------------
export class JavaRuntimeError extends Error {
  line?: number;
  constructor(msg: string, line?: number) {
    super(line ? `Line ${line}: ${msg}` : msg);
    this.line = line;
  }
}
export class StopSignal extends Error {
  constructor() {
    super('__stopsignal__');
  }
}
class ReturnSignal {
  constructor(public value: any) {}
}
class BreakSignal {}
class ContinueSignal {}
export class JavaThrown {
  constructor(public value: any) {}
}

// ---------------------------------------------------------------------------
// Runtime model
// ---------------------------------------------------------------------------
export interface RuntimeClass {
  __class: true;
  name: string;
  decl: ClassDecl;
  superCls?: RuntimeClass;
  baseKind?: 'LinearOpMode' | 'OpMode' | null;
  staticFields: Map<string, any>;
  staticState: 'none' | 'initing' | 'done';
  methods: MethodDecl[];
  constructors: MethodDecl[];
  fields: FieldDecl[];
  annotations: { name: string; args: Record<string, any> }[];
  superClassRaw?: string;
}

export interface JavaInstance {
  __inst: true;
  cls: RuntimeClass;
  fields: Map<string, any>;
}

interface Scope {
  vars: Map<string, any>;
  parent?: Scope;
  thisInst?: JavaInstance;
  cls?: RuntimeClass;
  static?: boolean;
}

const BASE_METHODS = new Set(['waitForStart', 'sleep', 'idle', 'opModeIsActive', 'isStarted', 'isStopRequested', 'getRuntime']);

const BUILTIN_NAMESPACES = new Set([
  'Math', 'String', 'Integer', 'Double', 'Float', 'Boolean', 'Character', 'System', 'Arrays', 'Range', 'Thread', 'TimeUnit',
  'Direction', 'RunMode', 'ZeroPowerBehavior', 'FeedBackType', 'DcMotor', 'DcMotorSimple', 'DcMotorEx', 'Servo', 'CRServo',
  'PIDFCoefficients', 'PIDF', 'Gamepad', 'Telemetry', 'HardwareMap', 'ColorSensor', 'NormalizedColorSensor', 'ElapsedTime',
  'DistanceUnit', 'MotorControlAlgorithm', 'BulkRead', 'LynxModule', 'RevColorSensorV3', 'PollenSensor', 'OpMode', 'LinearOpMode',
  'IllegalStateException', 'RuntimeException', 'Exception', 'InterruptedException', 'ArrayList', 'HashMap', 'List', 'Map', 'Collections',
  'IMU', 'RevHubOrientationOnRobot', 'AngleUnit', 'UnnormalizedAngleUnit', 'Pose2D', 'Angle', 'AxesOrder', 'AxesReference',
  'YawPitchRollAngles', 'GoBildaPinpointDriver', 'Limelight3A', 'BNO055IMU', 'ColorRangeSensor',
]);

export const HOST_BASE_FIELDS = new Set(['gamepad1', 'gamepad2', 'telemetry', 'hardwareMap', 'runtime', 'time', 'msStuckDetect']);

export class Interpreter {
  bridge: InterpBridge;
  classes = new Map<string, RuntimeClass>();
  mainClass: RuntimeClass | null = null;
  ops = 0;
  currentLine = 0;
  steps = 0;

  constructor(bridge: InterpBridge) {
    this.bridge = bridge;
  }

  load(prog: Program): RuntimeClass[] {
    const created: RuntimeClass[] = [];
    // remember static wildcard imports (e.g. import static com.pedropathing.api.Paths.*;)
    const staticNs: string[] = [];
    for (const imp of prog.imports as any[]) {
      if (imp && imp.isStatic) {
        const segs = String(imp.name).split('.');
        const ns = imp.isWildcard ? segs[segs.length - 1] : segs[segs.length - 2];
        if (ns) staticNs.push(ns);
      }
    }
    (this as any).__staticImportNs = staticNs;
    for (const decl of prog.types) {
      const rc: RuntimeClass = {
        __class: true,
        name: decl.name,
        decl,
        baseKind: null,
        staticFields: new Map(),
        staticState: 'none',
        methods: decl.methods.filter((m) => !m.isConstructor),
        constructors: decl.methods.filter((m) => m.isConstructor),
        fields: decl.fields,
        annotations: decl.annotations,
        superClassRaw: decl.superClass,
      };
      this.classes.set(decl.name, rc);
      created.push(rc);
    }
    for (const rc of created) {
      const sup = rc.decl.superClass;
      if (sup === 'LinearOpMode' || sup === 'OpMode') {
        rc.baseKind = sup;
      } else if (sup) {
        const s = this.classes.get(sup);
        if (s) rc.superCls = s;
        else rc.baseKind = null;
      }
    }
    // default initial values for static fields are set during static init
    return created;
  }

  classAnnotated(cls: RuntimeClass, annName: string): { name: string; args: Record<string, any> } | null {
    const a = cls.annotations.find((x) => x.name === annName);
    return a ?? null;
  }

  // -------------------------------------------------------------------------
  //  Static initialization
  // -------------------------------------------------------------------------
  *ensureStatic(cls: RuntimeClass): Co<void> {
    if (cls.staticState !== 'none') return;
    cls.staticState = 'initing';
    for (const f of cls.fields) {
      if (f.modifiers.includes('static')) {
        if (!cls.staticFields.has(f.name)) cls.staticFields.set(f.name, this.defaultForType(f.type));
      }
    }
    for (const f of cls.fields) {
      if (f.modifiers.includes('static') && f.init) {
        const scope: Scope = { vars: new Map(), cls };
        const v = yield* this.evalExpr(f.init, scope);
        cls.staticFields.set(f.name, this.coerceToType(v, f.type));
      }
    }
    cls.staticState = 'done';
  }

  private defaultForType(t: TypeNode): any {
    if (t.dims > 0) return null;
    switch (t.name) {
      case 'int':
      case 'long':
      case 'short':
      case 'byte':
      case 'double':
      case 'float':
        return 0;
      case 'char':
        return 0;
      case 'boolean':
        return false;
      default:
        return null;
    }
  }

  private coerceToType(v: any, t: TypeNode): any {
    if (t.dims > 0) return v;
    switch (t.name) {
      case 'double':
      case 'float':
        return v === null || v === undefined ? 0 : Number(v);
      case 'int':
      case 'long':
      case 'short':
      case 'byte':
        return v === null || v === undefined ? 0 : Math.trunc(Number(v));
      case 'boolean':
        return !!v;
      case 'char':
        return typeof v === 'string' ? v.charCodeAt(0) : v;
      default:
        return v;
    }
  }

  // -------------------------------------------------------------------------
  //  Instantiation & lifecycle
  // -------------------------------------------------------------------------
  *instantiate(cls: RuntimeClass, args: any[]): Co<JavaInstance> {
    yield* this.ensureStatic(cls);
    // create instance and default-initialise hierarchy fields
    const inst: JavaInstance = { __inst: true, cls, fields: new Map() };
    const chain: RuntimeClass[] = [];
    let c: RuntimeClass | undefined = cls;
    while (c) {
      chain.unshift(c);
      c = c.superCls;
    }
    for (const rc of chain) {
      yield* this.ensureStatic(rc);
      for (const f of rc.fields) {
        if (f.modifiers.includes('static')) continue;
        if (f.modifiers.includes('final') && !f.init) continue;
        inst.fields.set(f.name, this.defaultForType(f.type));
      }
    }
    // run instance initializers base -> derived
    for (const rc of chain) {
      const scope: Scope = { vars: new Map(), thisInst: inst, cls: rc };
      for (const f of rc.fields) {
        if (f.modifiers.includes('static') || !f.init) continue;
        const v = yield* this.evalExpr(f.init, scope);
        inst.fields.set(f.name, this.coerceToType(v, f.type));
      }
      for (const m of rc.methods) {
        if (m.name === '__initBlock' && m.body) {
          try {
            yield* this.execBlock(m.body, scope);
          } catch (e) {
            if (e instanceof ReturnSignal) break;
            throw e;
          }
        }
      }
    }
    // constructor
    const ctor = cls.constructors.find((m) => m.params.length === args.length) ?? (cls.constructors.length === 0 ? undefined : null);
    if (ctor) {
      yield* this.invokeMethod(cls, ctor, inst, args);
    } else if (ctor === null || args.length > 0) {
      throw new JavaRuntimeError(`No matching constructor for ${cls.name}(${args.length} args)`);
    }
    return inst;
  }

  /** Call an OpMode lifecycle method (init, start, loop, stop, runOpMode, init_loop) if the user defined it. */
  *callLifecycle(name: string): Co<any> {
    const inst = (this as any).__opModeInst as JavaInstance | undefined;
    if (!inst) return undefined;
    if (name === 'runOpMode' || name === 'init' || name === 'init_loop' || name === 'start' || name === 'loop' || name === 'stop') {
      const m = this.findMethod(inst.cls, name, 0);
      if (m) return yield* this.invokeMethod(m.owner, m.method, inst, []);
      return undefined;
    }
    const m = this.findMethod(inst.cls, name, 0);
    if (m) return yield* this.invokeMethod(m.owner, m.method, inst, []);
    return undefined;
  }

  setOpModeInstance(inst: JavaInstance): void {
    (this as any).__opModeInst = inst;
  }
  getOpModeInstance(): JavaInstance | undefined {
    return (this as any).__opModeInst;
  }

  findMethod(cls: RuntimeClass, name: string, argc: number): { owner: RuntimeClass; method: MethodDecl } | null {
    let c: RuntimeClass | undefined = cls;
    while (c) {
      for (const m of c.methods) {
        if (m.isConstructor || m.name !== name || m.name === '__initBlock') continue;
        // accept if arg count matches, or method has params and last is... (no varargs support)
        if (m.params.length === argc) return { owner: c, method: m };
      }
      // fall back: same name any arity (be forgiving)
      for (const m of c.methods) {
        if (!m.isConstructor && m.name === name && m.name !== '__initBlock') {
          if (argc === 0 && m.params.length === 0) return { owner: c, method: m };
        }
      }
      c = c.superCls;
    }
    // relaxed: match name regardless of arity
    c = cls;
    while (c) {
      for (const m of c.methods) {
        if (!m.isConstructor && m.name === name && m.name !== '__initBlock') return { owner: c, method: m };
      }
      c = c.superCls;
    }
    return null;
  }

  *invokeMethod(owner: RuntimeClass, method: MethodDecl, inst: JavaInstance | null, args: any[]): Co<any> {
    if (!method.body) throw new JavaRuntimeError(`Method '${method.name}' has no body (abstract/native)`, method.line);
    const scope: Scope = { vars: new Map(), thisInst: inst ?? undefined, cls: owner, static: inst === null };
    for (let i = 0; i < method.params.length; i++) {
      const p = method.params[i];
      let v = i < args.length ? args[i] : this.defaultForType(p.type);
      if (p.type.dims === 0 && ['double', 'float', 'int', 'long', 'short', 'byte'].includes(p.type.name)) {
        v = p.type.name === 'double' || p.type.name === 'float' ? Number(v) : Math.trunc(Number(v));
      }
      scope.vars.set(p.name, v);
    }
    try {
      yield* this.execBlock(method.body, scope, true);
    } catch (e) {
      if (e instanceof ReturnSignal) return e.value;
      throw e;
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  //  Statements
  // -------------------------------------------------------------------------
  *tickOps(): Co<void> {
    this.ops++;
    if (this.ops > 1200) {
      this.ops = 0;
      yield { kind: 'yield' };
    }
  }

  *execBlock(block: BlockStmt, parent: Scope, reuseScope = false): Co<void> {
    const scope: Scope = reuseScope ? parent : { vars: new Map(), parent, thisInst: parent.thisInst, cls: parent.cls, static: parent.static };
    for (const s of block.stmts) {
      yield* this.execStmt(s, scope);
      yield* this.tickOps();
    }
  }

  *execStmt(stmt: Stmt, scope: Scope): Co<void> {
    switch (stmt.kind) {
      case 'Block':
        yield* this.execBlock(stmt, scope);
        return;
      case 'Empty':
        return;
      case 'LocalVar': {
        for (const d of stmt.decls) {
          let v: any = d.init ? yield* this.evalExpr(d.init, scope) : this.defaultForType(stmt.type);
          if (d.init) v = this.coerceToType(v, stmt.type);
          scope.vars.set(d.name, v);
        }
        return;
      }
      case 'ExprStmt':
        yield* this.evalExpr(stmt.expr, scope);
        return;
      case 'If': {
        const c = yield* this.evalExpr(stmt.cond, scope);
        if (truthy(c)) {
          yield* this.execStmt(stmt.then, scope);
        } else if (stmt.else) {
          yield* this.execStmt(stmt.else, scope);
        }
        return;
      }
      case 'While': {
        while (truthy(yield* this.evalExpr(stmt.cond, scope))) {
          try {
            yield* this.execStmt(stmt.body, scope);
          } catch (e) {
            if (e instanceof BreakSignal) break;
            if (e instanceof ContinueSignal) {
              // continue
            } else throw e;
          }
          yield* this.tickOps();
        }
        return;
      }
      case 'DoWhile': {
        do {
          try {
            yield* this.execStmt(stmt.body, scope);
          } catch (e) {
            if (e instanceof BreakSignal) break;
            if (!(e instanceof ContinueSignal)) throw e;
          }
          yield* this.tickOps();
        } while (truthy(yield* this.evalExpr(stmt.cond, scope)));
        return;
      }
      case 'For': {
        const fscope: Scope = { vars: new Map(), parent: scope, thisInst: scope.thisInst, cls: scope.cls, static: scope.static };
        if (stmt.init) yield* this.execStmt(stmt.init, fscope);
        let guard = 0;
        while (true) {
          if (stmt.cond) {
            if (!truthy(yield* this.evalExpr(stmt.cond, fscope))) break;
          }
          try {
            yield* this.execStmt(stmt.body, fscope);
          } catch (e) {
            if (e instanceof BreakSignal) break;
            if (!(e instanceof ContinueSignal)) throw e;
          }
          for (const u of stmt.update ?? []) yield* this.evalExpr(u, fscope);
          yield* this.tickOps();
          if (++guard > 5_000_000) throw new JavaRuntimeError('Loop exceeded iteration limit', stmt.line);
        }
        return;
      }
      case 'ForEach': {
        const iterable = yield* this.evalExpr(stmt.iter, scope);
        let items: any[];
        if (Array.isArray(iterable)) items = iterable;
        else if (isHost(iterable) && iterable.iterate) items = iterable.iterate(this);
        else throw new JavaRuntimeError('Value is not iterable in enhanced for loop', stmt.line);
        for (const item of items.slice()) {
          const v = this.coerceToType(item, stmt.type);
          const fscope: Scope = { vars: new Map([[stmt.name, v]]), parent: scope, thisInst: scope.thisInst, cls: scope.cls, static: scope.static };
          try {
            yield* this.execStmt(stmt.body, fscope);
          } catch (e) {
            if (e instanceof BreakSignal) break;
            if (!(e instanceof ContinueSignal)) throw e;
          }
          yield* this.tickOps();
        }
        return;
      }
      case 'Return': {
        const v = stmt.expr ? yield* this.evalExpr(stmt.expr, scope) : undefined;
        throw new ReturnSignal(v);
      }
      case 'Break':
        throw new BreakSignal();
      case 'Continue':
        throw new ContinueSignal();
      case 'Switch': {
        const v = yield* this.evalExpr(stmt.expr, scope);
        let idx = -1;
        for (let ci = 0; ci < stmt.cases.length; ci++) {
          const c = stmt.cases[ci];
          if (c.match !== null) {
            const mv = yield* this.evalExpr(c.match, scope);
            if (this.javaEquals(mv, v)) {
              idx = ci;
              break;
            }
          }
        }
        if (idx < 0) idx = stmt.cases.findIndex((c) => c.match === null);
        if (idx >= 0) {
          try {
            for (let i = idx; i < stmt.cases.length; i++) {
              yield* this.execBlock({ kind: 'Block', stmts: stmt.cases[i].stmts }, scope, true);
            }
          } catch (e) {
            if (e instanceof BreakSignal) {
              // done
            } else throw e;
          }
        }
        return;
      }
      case 'Throw': {
        const v = yield* this.evalExpr(stmt.expr, scope);
        throw new JavaThrown(v);
      }
      case 'Try': {
        let rethrow: any = null;
        let handled = false;
        try {
          yield* this.execBlock(stmt.block, scope);
        } catch (e: any) {
          if (e instanceof JavaThrown || e instanceof JavaRuntimeError) {
            for (const c of stmt.catches) {
              const typeMatches = c.types.some((t) => this.exceptionMatches(e, t.name));
              if (typeMatches) {
                const cscope: Scope = { vars: new Map([[c.name, e instanceof JavaThrown ? e.value : e]]), parent: scope, thisInst: scope.thisInst, cls: scope.cls, static: scope.static };
                try {
                  yield* this.execBlock(c.block, cscope);
                } catch (e2) {
                  rethrow = e2;
                }
                handled = true;
                break;
              }
            }
            if (!handled) rethrow = e;
          } else {
            rethrow = e;
          }
        } finally {
          if (stmt.finallyBlock) {
            // run finally unless it itself throws
            try {
              yield* this.execBlock(stmt.finallyBlock, scope);
            } catch (ef) {
              rethrow = ef;
            }
          }
        }
        if (rethrow) throw rethrow;
        return;
      }
      default:
        throw new JavaRuntimeError(`Unsupported statement kind: ${(stmt as any).kind}`);
    }
  }

  exceptionMatches(e: any, typeName: string): boolean {
    const short = typeName.split('.').pop()!;
    if (short === 'Exception' || short === 'Throwable') return true;
    if (e instanceof JavaThrown) {
      const v = e.value;
      if (isHost(v)) return v.hostType === short || (v.tags?.includes(short) ?? false);
      return short === 'Exception' || short === 'RuntimeException';
    }
    if (e instanceof JavaRuntimeError) return short === 'RuntimeException' || short === 'Exception' || short === 'IllegalArgumentException';
    return false;
  }

  // -------------------------------------------------------------------------
  //  Expressions
  // -------------------------------------------------------------------------
  *evalExpr(e: Expr, scope: Scope): Co<any> {
    this.currentLine = e.line;
    switch (e.kind) {
      case 'Literal':
        return e.value;
      case 'This':
        return scope.thisInst ?? null;
      case 'Super': {
        if (!scope.thisInst) throw new JavaRuntimeError("'super' used outside instance method", e.line);
        return { __super: true, inst: scope.thisInst };
      }
      case 'Ident':
        return yield* this.resolveIdent(e.name, scope, e.line);
      case 'FieldAccess': {
        const obj = yield* this.evalExpr(e.obj, scope);
        return yield* this.getMember(obj, e.name, e.line);
      }
      case 'ArrayAccess': {
        const arr = yield* this.evalExpr(e.arr, scope);
        const idx = Math.trunc(Number(yield* this.evalExpr(e.index, scope)));
        if (arr === null || arr === undefined) throw new JavaRuntimeError('NullPointerException: array is null', e.line);
        if (idx < 0 || idx >= arr.length) throw new JavaRuntimeError(`ArrayIndexOutOfBoundsException: index ${idx} (length ${arr.length})`, e.line);
        return arr[idx];
      }
      case 'Call': {
        const args: any[] = [];
        for (const a of e.args) args.push(yield* this.evalExpr(a, scope));
        return yield* this.evalCall(e, args, scope);
      }
      case 'NewObject': {
        const args: any[] = [];
        for (const a of e.args) args.push(yield* this.evalExpr(a, scope));
        return yield* this.evalNew(e.type, args, e.line);
      }
      case 'NewArray': {
        const dims: number[] = [];
        for (const d of e.dims) {
          if (d.kind === 'Literal' && d.litType === 'null') continue;
          const n = Math.trunc(Number(yield* this.evalExpr(d, scope)));
          dims.push(n);
        }
        if (e.init) {
          const items = e.init.map((x) => x);
          return yield* this.evalArrayItems(items, scope);
        }
        return this.makeArray(dims, 0);
      }
      case 'ArrayInit': {
        return yield* this.evalArrayItems(e.items, scope);
      }
      case 'Unary':
        return yield* this.evalUnary(e, scope);
      case 'Binary':
        return yield* this.evalBinary(e, scope);
      case 'Assign': {
        let value = yield* this.evalExpr(e.value, scope);
        if (e.op !== '=') {
          const cur = yield* this.evalExpr(e.target, scope);
          const op = e.op.slice(0, -1);
          value = this.applyBinaryOp(op, cur, value);
        }
        yield* this.assignTarget(e.target, value, scope, e.line);
        return value;
      }
      case 'Ternary': {
        const c = yield* this.evalExpr(e.cond, scope);
        return truthy(c) ? yield* this.evalExpr(e.a, scope) : yield* this.evalExpr(e.b, scope);
      }
      case 'Cast': {
        const v = yield* this.evalExpr(e.expr, scope);
        return this.castValue(v, e.type);
      }
      case 'InstanceOf': {
        const v = yield* this.evalExpr(e.expr, scope);
        return this.instanceOf(v, e.type.name);
      }
      case 'ClassLiteral':
        return { __classRef: true, name: e.type.name } as ClassRef;
      default:
        throw new JavaRuntimeError(`Unsupported expression kind: ${(e as any).kind}`, (e as any).line);
    }
  }

  private *evalArrayItems(items: Expr[], scope: Scope): Co<any[]> {
    const out: any[] = [];
    for (const it of items) out.push(yield* this.evalExpr(it, scope));
    return out;
  }

  private makeArray(dims: number[], value: any): any {
    if (dims.length === 0) return value;
    const n = dims[0];
    const out: any[] = new Array(Math.max(0, n));
    const rest = dims.slice(1);
    for (let i = 0; i < n; i++) {
      out[i] = rest.length ? this.makeArray(rest, value) : value;
    }
    return out;
  }

  private castValue(v: any, t: TypeNode): any {
    if (t.dims > 0) return v;
    switch (t.name) {
      case 'int':
      case 'long':
      case 'short':
      case 'byte':
        return Math.trunc(Number(v));
      case 'double':
      case 'float':
        return Number(v);
      case 'boolean':
        return !!v;
      case 'char':
        if (typeof v === 'number') return v;
        return typeof v === 'string' ? v.charCodeAt(0) : v;
      default:
        return v;
    }
  }

  private castArg(v: any, t: TypeNode): any {
    return this.castValue(v, t);
  }

  private instanceOf(v: any, typeName: string): boolean {
    if (v === null || v === undefined) return false;
    const short = typeName.split('.').pop()!;
    if (short === 'Object') return true;
    if (v.__inst) {
      let c: RuntimeClass | undefined = v.cls;
      while (c) {
        if (c.name === short) return true;
        if (c.baseKind === short) return true;
        c = c.superCls;
      }
      return false;
    }
    if (isHost(v)) {
      if (v.hostType === short) return true;
      if (v.tags?.includes(short)) return true;
      return false;
    }
    if (Array.isArray(v)) return short === 'Object';
    return false;
  }

  *evalUnary(e: Extract<Expr, { kind: 'Unary' }>, scope: Scope): Co<any> {
    if (e.op === '++' || e.op === '--') {
      const old = Number(yield* this.evalExpr(e.expr, scope));
      const nv = e.op === '++' ? old + 1 : old - 1;
      yield* this.assignTarget(e.expr, nv, scope, e.line);
      return e.prefix ? nv : old;
    }
    const v = yield* this.evalExpr(e.expr, scope);
    switch (e.op) {
      case '+': return Number(v);
      case '-': return -Number(v);
      case '!': return !truthy(v);
      case '~': return ~Math.trunc(Number(v));
      default: throw new JavaRuntimeError(`Unknown unary operator ${e.op}`, e.line);
    }
  }

  private *evalBinary(e: Extract<Expr, { kind: 'Binary' }>, scope: Scope): Co<any> {
    if (e.op === '&&') {
      const l = yield* this.evalExpr(e.left, scope);
      if (!truthy(l)) return false;
      return truthy(yield* this.evalExpr(e.right, scope));
    }
    if (e.op === '||') {
      const l = yield* this.evalExpr(e.left, scope);
      if (truthy(l)) return true;
      return truthy(yield* this.evalExpr(e.right, scope));
    }
    const l = yield* this.evalExpr(e.left, scope);
    const r = yield* this.evalExpr(e.right, scope);
    return this.applyBinaryOp(e.op, l, r);
  }

  private applyBinaryOp(op: string, l: any, r: any): any {
    switch (op) {
      case '+':
        if (typeof l === 'string' || typeof r === 'string') {
          return (typeof l === 'string' ? l : javaString(l)) + (typeof r === 'string' ? r : javaString(r));
        }
        if (isHost(l) && isHost(r) && false) return l;
        return Number(l) + Number(r);
      case '-': return Number(l) - Number(r);
      case '*': return Number(l) * Number(r);
      case '/': return Number(l) / Number(r);
      case '%': return Number(l) % Number(r);
      case '==': return this.javaEquals(l, r);
      case '!=': return !this.javaEquals(l, r);
      case '<': return Number(l) < Number(r);
      case '>': return Number(l) > Number(r);
      case '<=': return Number(l) <= Number(r);
      case '>=': return Number(l) >= Number(r);
      case '&':
        if (typeof l === 'boolean' && typeof r === 'boolean') return l && r;
        return Math.trunc(Number(l)) & Math.trunc(Number(r));
      case '|':
        if (typeof l === 'boolean' && typeof r === 'boolean') return l || r;
        return Math.trunc(Number(l)) | Math.trunc(Number(r));
      case '^':
        if (typeof l === 'boolean' && typeof r === 'boolean') return l !== r;
        return Math.trunc(Number(l)) ^ Math.trunc(Number(r));
      case '<<': return Math.trunc(Number(l)) << Math.trunc(Number(r));
      case '>>': return Math.trunc(Number(l)) >> Math.trunc(Number(r));
      case '>>>': return Math.trunc(Number(l)) >>> Math.trunc(Number(r));
      default:
        throw new JavaRuntimeError(`Unknown operator ${op}`);
    }
  }

  private javaEquals(a: any, b: any): boolean {
    if (a === b) return true;
    if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
    if (typeof a === 'number' && typeof b === 'number') return a === b;
    if (typeof a === 'string' && typeof b === 'string') return a === b;
    if (typeof a === 'boolean' && typeof b === 'boolean') return a === b;
    if (isHost(a) && isHost(b)) {
      if (a.callMethod) {
        try {
          return !!a.callMethod(null, 'equals', [b]);
        } catch {
          return a === b;
        }
      }
    }
    return false;
  }

  // -------------------------------------------------------------------------
  //  Identifiers & members
  // -------------------------------------------------------------------------
  baseKindOf(cls: RuntimeClass | undefined): 'LinearOpMode' | 'OpMode' | null {
    let c = cls;
    while (c) {
      if (c.baseKind) return c.baseKind;
      c = c.superCls;
    }
    return null;
  }

  *resolveIdent(name: string, scope: Scope, line?: number): Co<any> {
    // 1. local variables
    let s: Scope | undefined = scope;
    while (s) {
      if (s.vars.has(name)) return s.vars.get(name);
      s = s.parent;
    }
    // 2. instance fields
    if (scope.thisInst) {
      const res = yield* this.getInstanceField(scope.thisInst, name);
      if (res.found) return res.value;
      if (this.baseKindOf(scope.thisInst.cls)) {
        const bf = this.bridge.getBaseField(name);
        if (bf.found) return bf.value;
      }
    }
    // 3. static fields of current class chain
    let cls = scope.cls;
    while (cls) {
      let c: RuntimeClass | undefined = cls;
      while (c) {
        if (c.fields.some((f) => f.modifiers.includes('static') && f.name === name)) {
          yield* this.ensureStatic(c);
          return c.staticFields.get(name);
        }
        c = c.superCls;
      }
      cls = cls.superCls;
    }
    // 4. user class name (static reference)
    const userCls = this.classes.get(name);
    if (userCls) return userCls;
    // 5. builtin static namespace
    if (BUILTIN_NAMESPACES.has(name)) return { __static: true, name };
    const hostClasses = (this as any).__hostClasses as Set<string> | undefined;
    if (hostClasses && hostClasses.has(name)) return { __classRef: true, name };
    // 6. enum-ish bare constants
    const bare: Record<string, string> = {
      FORWARD: 'FORWARD', REVERSE: 'REVERSE', BRAKE: 'BRAKE', FLOAT: 'FLOAT',
      RUN_WITHOUT_ENCODER: 'RUN_WITHOUT_ENCODER', RUN_USING_ENCODER: 'RUN_USING_ENCODER', RUN_TO_POSITION: 'RUN_TO_POSITION',
      STOP_AND_RESET_ENCODER: 'STOP_AND_RESET_ENCODER',
    };
    if (name in bare) return bare[name];
    throw new JavaRuntimeError(`Unknown identifier '${name}'`, line);
  }

  *getInstanceField(inst: JavaInstance, name: string): Co<{ found: boolean; value?: any }> {
    let c: RuntimeClass | undefined = inst.cls;
    while (c) {
      const f = c.fields.find((x) => x.name === name);
      if (f) {
        if (f.modifiers.includes('static')) {
          yield* this.ensureStatic(c);
          return { found: true, value: c.staticFields.get(name) };
        }
        return { found: true, value: inst.fields.get(name) };
      }
      c = c.superCls;
    }
    return { found: false };
  }

  *getStaticField(cls: RuntimeClass, name: string): Co<{ found: boolean; value?: any }> {
    let c: RuntimeClass | undefined = cls;
    while (c) {
      if (c.fields.some((f) => f.modifiers.includes('static') && f.name === name)) {
        yield* this.ensureStatic(c);
        return { found: true, value: c.staticFields.get(name) };
      }
      c = c.superCls;
    }
    return { found: false };
  }

  *getMember(obj: any, name: string, line?: number): Co<any> {
    if (obj === null || obj === undefined) throw new JavaRuntimeError(`NullPointerException: cannot access '.${name}' on null`, line);
    if (obj.__super) {
      // super.field
      const inst: JavaInstance = obj.inst;
      const c = inst.cls.superCls;
      if (c) {
        const f = c.fields.find((x) => x.name === name);
        if (f) return inst.fields.get(name);
        const base = this.bridge.getBaseField(name);
        if (base.found) return base.value;
      }
      throw new JavaRuntimeError(`Cannot resolve super field '${name}'`, line);
    }
    if (obj.__inst) {
      const res = yield* this.getInstanceField(obj, name);
      if (res.found) return res.value;
      if (this.baseKindOf(obj.cls)) {
        const bf = this.bridge.getBaseField(name);
        if (bf.found) return bf.value;
      }
    }
    if (obj.__class) {
      const res = yield* this.getStaticField(obj as RuntimeClass, name);
      if (res.found) return res.value;
    }
    if (obj.__static) {
      return this.getBuiltinStaticField(obj.name, name);
    }
    if (obj.__classRef) {
      // e.g. ClassName.staticField via class literal
      const rc = this.classes.get(obj.name);
      if (rc) {
        const res = yield* this.getStaticField(rc, name);
        if (res.found) return res.value;
      }
      return this.getBuiltinStaticField(obj.name.split('.').pop()!, name);
    }
    if (isHost(obj)) {
      if (obj.getField) {
        const v = obj.getField(this, name);
        if (v !== undefined) return v;
      }
      if (name === 'length' && (obj.hostType === 'String')) return String(obj).length;
    }
    if (typeof obj === 'string') {
      if (name === 'length') return obj.length;
      throw new JavaRuntimeError(`Unknown String field '${name}'`, line);
    }
    if (Array.isArray(obj)) {
      if (name === 'length') return obj.length;
    }
    if (typeof obj === 'number') {
      throw new JavaRuntimeError(`Cannot access field '${name}' on a number`, line);
    }
    // static via instance class (Java allows ClassName.field when resolved through instance)
    if (obj && typeof obj === 'object' && obj.classRef) return obj;
    throw new JavaRuntimeError(`Unknown field '${name}'`, line);
  }

  getBuiltinStaticField(ns: string, field: string): any {
    const hostClasses = (this as any).__hostClasses as Set<string> | undefined;
    if (hostClasses && hostClasses.has(ns)) {
      const hs = (this as any).__hostStatics;
      const v = hs?.getField?.(ns, field);
      if (v !== undefined) return v;
    }
    switch (ns) {
      case 'Math':
        if (field === 'PI') return Math.PI;
        if (field === 'E') return Math.E;
        break;
      case 'Double':
        if (field === 'NaN') return NaN;
        if (field === 'POSITIVE_INFINITY') return Infinity;
        if (field === 'NEGATIVE_INFINITY') return -Infinity;
        if (field === 'MAX_VALUE') return Number.MAX_VALUE;
        break;
      case 'Integer':
        if (field === 'MAX_VALUE') return 2147483647;
        if (field === 'MIN_VALUE') return -2147483648;
        break;
      case 'Boolean':
        if (field === 'TRUE') return true;
        if (field === 'FALSE') return false;
        break;
      case 'DcMotor':
      case 'DcMotorEx':
      case 'DcMotorSimple':
      case 'Servo':
      case 'CRServo':
        if (field === 'Direction') return { __static: true, name: 'Direction' };
        if (field === 'RunMode') return { __static: true, name: 'RunMode' };
        if (field === 'ZeroPowerBehavior') return { __static: true, name: 'ZeroPowerBehavior' };
        break;
      case 'PIDFCoefficients':
        if (field === 'FeedBackType') return { __static: true, name: 'FeedBackType' };
        break;
      case 'ElapsedTime':
        if (field === 'Resolution') return { __static: true, name: 'Resolution' };
        break;
      case 'Resolution':
        if (['SECONDS', 'MILLISECONDS', 'NANOSECONDS'].includes(field)) return field;
        break;
      case 'IMU':
        if (field === 'Parameters') return { __static: true, name: 'IMU.Parameters' };
        if (field === 'Direction') return { __static: true, name: 'Direction' };
        break;
      case 'IMU.Parameters':
        if (field === 'IMUAccelerationUnits' || field === 'AngleUnit') return { __static: true, name: 'AngleUnit' };
        break;
      case 'RevHubOrientationOnRobot':
        if (field === 'LogoFacingDirection' || field === 'UsbFacingDirection') return { __static: true, name: `RevHubOrientationOnRobot.${field}` };
        break;
      case 'RevHubOrientationOnRobot.LogoFacingDirection':
      case 'RevHubOrientationOnRobot.UsbFacingDirection':
        if (['UP', 'DOWN', 'LEFT', 'RIGHT', 'FORWARD', 'BACKWARD'].includes(field)) return field;
        break;
      case 'AngleUnit':
      case 'UnnormalizedAngleUnit':
        if (['DEGREES', 'RADIANS'].includes(field)) return field;
        break;
      case 'AxesOrder':
        if (/^[XYZ]{3}$/.test(field)) return field;
        break;
      case 'AxesReference':
        if (['EXTRINSIC', 'INTRINSIC'].includes(field)) return field;
        break;
      case 'Gamepad':
        if (field === 'NUM_GAMEPADS') return 2;
        break;
      case 'Direction':
        if (['FORWARD', 'REVERSE', 'LEFT', 'RIGHT', 'CLOCKWISE', 'COUNTERCLOCKWISE'].includes(field)) return field;
        break;
      case 'RunMode':
        if (['RUN_WITHOUT_ENCODER', 'RUN_USING_ENCODER', 'RUN_TO_POSITION', 'STOP_AND_RESET_ENCODER'].includes(field)) return field;
        break;
      case 'ZeroPowerBehavior':
        if (['BRAKE', 'FLOAT', 'UNKNOWN'].includes(field)) return field;
        break;
      case 'TimeUnit':
        if (['SECONDS', 'MILLISECONDS', 'NANOSECONDS', 'MINUTES'].includes(field)) return field;
        break;
      case 'DistanceUnit':
        if (['CM', 'MM', 'METER', 'INCH', 'FEET'].includes(field)) return field;
        break;
      case 'FeedBackType':
        if (['P', 'I', 'D', 'F', 'PD', 'PID', 'PIDF'].includes(field)) return field;
        break;
      case 'System':
        if (field === 'out') {
          const b = this.bridge;
          return {
            __host: true,
            hostType: 'PrintStream',
            callMethod: (_i: any, m: string, args: any[]) => {
              if (m === 'println' || m === 'print') b.log(args.map(javaString).join(' '));
              return undefined;
            },
            toString: () => 'System.out',
          } as HostInstance;
        }
        break;
      default:
        break;
    }
    throw new JavaRuntimeError(`Unknown static field '${ns}.${field}'`);
  }

  // -------------------------------------------------------------------------
  //  Method calls
  // -------------------------------------------------------------------------
  private *evalCall(e: Extract<Expr, { kind: 'Call' }>, args: any[], scope: Scope): Co<any> {
    const name = e.name;
    if (name === '__thisCtor') {
      // constructor chaining this(args) — not supported beyond ignoring
      return undefined;
    }
    if (!e.receiver) {
      // unqualified call: base OpMode methods
      if (scope.thisInst && this.baseKindOf(scope.thisInst.cls) && BASE_METHODS.has(name)) {
        const userDefined = this.findMethod(scope.thisInst.cls, name, args.length);
        if (!userDefined) return yield* this.callBaseMethod(name, args);
      }
      // user method on this (or static method in class)
      if (scope.thisInst) {
        const m = this.findMethod(scope.thisInst.cls, name, args.length);
        if (m) return yield* this.invokeMethod(m.owner, m.method, scope.thisInst, args);
      }
      if (scope.cls) {
        const m = this.findMethod(scope.cls, name, args.length);
        if (m) return yield* this.invokeMethod(m.owner, m.method, scope.static ? null : scope.thisInst ?? null, args);
      }
      // base class fallback even if baseKind not flagged
      if (BASE_METHODS.has(name)) return yield* this.callBaseMethod(name, args);
      // static wildcard imports from host namespaces (Pedro Pathing Paths.line etc.)
      const staticNs = (this as any).__staticImportNs as string[] | undefined;
      const hostClasses = (this as any).__hostClasses as Set<string> | undefined;
      if (staticNs && hostClasses) {
        for (const ns of staticNs) {
          if (!hostClasses.has(ns)) continue;
          try {
            const hs = (this as any).__hostStatics;
            const world = (this as any).__hostWorld;
            return hs.callStatic(ns, name, args, world);
          } catch (err) {
            if (!(err instanceof JavaRuntimeError) || !/Unknown PedroPathing/.test(err.message)) throw err;
          }
        }
      }
      throw new JavaRuntimeError(`Unknown method '${name}'`, e.line);
    }
    const recv = yield* this.evalExpr(e.receiver, scope);
    if (recv && recv.__super) {
      // super.method(args)
      const inst: JavaInstance = recv.inst;
      if (inst.cls.superCls) {
        const m = this.findMethod(inst.cls.superCls, name, args.length);
        if (m) return yield* this.invokeMethod(m.owner, m.method, inst, args);
      }
      if (BASE_METHODS.has(name)) return yield* this.callBaseMethod(name, args);
      if (this.baseKindOf(inst.cls)) {
        // OpMode base init/start/loop are no-ops
        return undefined;
      }
      throw new JavaRuntimeError(`Unknown super method '${name}'`, e.line);
    }
    if (recv === null || recv === undefined) throw new JavaRuntimeError(`NullPointerException: calling '${name}()' on null`, e.line);
    if (recv.__inst) {
      const m = this.findMethod(recv.cls, name, args.length);
      if (m) return yield* this.invokeMethod(m.owner, m.method, recv, args);
      if (this.baseKindOf(recv.cls) && BASE_METHODS.has(name)) return yield* this.callBaseMethod(name, args);
      throw new JavaRuntimeError(`Unknown method '${name}' on ${recv.cls.name}`, e.line);
    }
    if (recv.__static) {
      return yield* this.callBuiltinStatic(recv.name, name, args, e.line);
    }
    if (recv.__class) {
      const m = this.findMethod(recv as RuntimeClass, name, args.length);
      if (m) return yield* this.invokeMethod(m.owner, m.method, null, args);
      throw new JavaRuntimeError(`Unknown static method '${recv.name}.${name}'`, e.line);
    }
    if (recv.__classRef) {
      const rc = this.classes.get(recv.name);
      if (rc) {
        const m = this.findMethod(rc, name, args.length);
        if (m) return yield* this.invokeMethod(m.owner, m.method, null, args);
      }
      return yield* this.callBuiltinStatic(recv.name.split('.').pop()!, name, args, e.line);
    }
    if (isHost(recv)) {
      if (recv.callMethod) return recv.callMethod(this, name, args);
      throw new JavaRuntimeError(`Method '${name}' is not available on ${recv.hostType}`, e.line);
    }
    if (typeof recv === 'string') return this.callStringMethod(recv, name, args, e.line);
    if (Array.isArray(recv)) {
      if (name === 'clone') return [...recv];
      if (name === 'equals') return this.javaEquals(recv, args[0]);
      throw new JavaRuntimeError(`Unknown array method '${name}'`, e.line);
    }
    if (typeof recv === 'number') {
      throw new JavaRuntimeError(`Cannot call method '${name}' on a number`, e.line);
    }
    throw new JavaRuntimeError(`Unknown method '${name}'`, e.line);
  }

  *callBaseMethod(name: string, args: any[]): Co<any> {
    const b = this.bridge;
    switch (name) {
      case 'waitForStart':
        while (!b.isStarted() && !b.isStopRequested()) {
          yield { kind: 'waitStart' } as WaitRequest;
        }
        return undefined;
      case 'sleep': {
        const ms = Number(args[0] ?? 0);
        if (ms > 0) {
          yield { kind: 'sleep', ms, __until: b.runtimeSeconds() + ms / 1000 } as any;
        } else {
          yield { kind: 'tick' } as WaitRequest;
        }
        return undefined;
      }
      case 'idle':
        yield { kind: 'tick' } as WaitRequest;
        return undefined;
      case 'opModeIsActive':
        return b.isActive() && b.isStarted() && !b.isStopRequested();
      case 'isStarted':
        return b.isStarted();
      case 'isStopRequested':
        return b.isStopRequested();
      case 'getRuntime':
        return b.runtimeSeconds();
      default:
        throw new JavaRuntimeError(`Unknown OpMode method '${name}'`);
    }
  }

  callStringMethod(s: string, name: string, args: any[], line?: number): any {
    const a = args;
    switch (name) {
      case 'length': return s.length;
      case 'charAt': return s.charCodeAt(Math.trunc(Number(a[0])));
      case 'substring': {
        const start = Math.trunc(Number(a[0]));
        const end = a.length > 1 ? Math.trunc(Number(a[1])) : s.length;
        return s.substring(start, end);
      }
      case 'indexOf': return s.indexOf(javaString(a[0]));
      case 'lastIndexOf': return s.lastIndexOf(javaString(a[0]));
      case 'contains': return s.includes(javaString(a[0]));
      case 'startsWith': return s.startsWith(javaString(a[0]));
      case 'endsWith': return s.endsWith(javaString(a[0]));
      case 'equals': return s === javaString(a[0]);
      case 'equalsIgnoreCase': return typeof a[0] === 'string' && s.toLowerCase() === a[0].toLowerCase();
      case 'toLowerCase': return s.toLowerCase();
      case 'toUpperCase': return s.toUpperCase();
      case 'trim': return s.trim();
      case 'strip': return s.trim();
      case 'isEmpty': return s.length === 0;
      case 'replace': return s.split(javaString(a[0])).join(javaString(a[1]));
      case 'replaceAll': return s.replace(new RegExp(javaString(a[0]), 'g'), javaString(a[1]));
      case 'split': return s.split(javaString(a[0]));
      case 'concat': return s + javaString(a[0]);
      case 'compareTo': return s < javaString(a[0]) ? -1 : s > javaString(a[0]) ? 1 : 0;
      case 'toCharArray': return s.split('').map((c) => c.charCodeAt(0));
      case 'toString': return s;
      default:
        throw new JavaRuntimeError(`Unknown String method '${name}'`, line);
    }
  }

  *callBuiltinStatic(ns: string, name: string, args: any[], line?: number): Co<any> {
    const num = (i: number) => Number(args[i]);
    const hostClasses = (this as any).__hostClasses as Set<string> | undefined;
    if (hostClasses && hostClasses.has(ns)) {
      const hs = (this as any).__hostStatics;
      const world = (this as any).__hostWorld;
      return hs.callStatic(ns, name, args, world);
    }
    switch (ns) {
      case 'Math':
        switch (name) {
          case 'abs': return Math.abs(num(0));
          case 'max': return Math.max(num(0), num(1));
          case 'min': return Math.min(num(0), num(1));
          case 'pow': return Math.pow(num(0), num(1));
          case 'sqrt': return Math.sqrt(num(0));
          case 'cbrt': return Math.cbrt(num(0));
          case 'sin': return Math.sin(num(0));
          case 'cos': return Math.cos(num(0));
          case 'tan': return Math.tan(num(0));
          case 'asin': return Math.asin(num(0));
          case 'acos': return Math.acos(num(0));
          case 'atan': return Math.atan(num(0));
          case 'atan2': return Math.atan2(num(0), num(1));
          case 'hypot': return Math.hypot(num(0), num(1));
          case 'toRadians': return (num(0) * Math.PI) / 180;
          case 'toDegrees': return (num(0) * 180) / Math.PI;
          case 'round': return Math.round(num(0));
          case 'floor': return Math.floor(num(0));
          case 'ceil': return Math.ceil(num(0));
          case 'signum': return Math.sign(num(0));
          case 'copySign': return Math.abs(num(0)) * Math.sign(num(1));
          case 'exp': return Math.exp(num(0));
          case 'log': return Math.log(num(0));
          case 'log10': return Math.log10(num(0));
          case 'random': return Math.random();
          case 'sinh': return Math.sinh(num(0));
          case 'cosh': return Math.cosh(num(0));
          default: throw new JavaRuntimeError(`Unknown Math method '${name}'`, line);
        }
      case 'String':
        switch (name) {
          case 'format': return formatJava(javaString(args[0]), args.slice(1));
          case 'valueOf': return javaString(args[0]);
          case 'join': {
            const sep = javaString(args[0]);
            const items = args.length === 2 && Array.isArray(args[1]) ? args[1] : args.slice(1);
            return items.map(javaString).join(sep);
          }
          default: throw new JavaRuntimeError(`Unknown String static method '${name}'`, line);
        }
      case 'Integer':
        switch (name) {
          case 'parseInt': return parseInt(javaString(args[0]), args.length > 1 ? num(1) : 10);
          case 'valueOf': return Math.trunc(num(0));
          case 'toString': return String(Math.trunc(num(0)));
          case 'compare': return num(0) < num(1) ? -1 : num(0) > num(1) ? 1 : 0;
          default: throw new JavaRuntimeError(`Unknown Integer method '${name}'`, line);
        }
      case 'Double':
        switch (name) {
          case 'parseDouble': return parseFloat(javaString(args[0]));
          case 'valueOf': return Number(args[0]);
          case 'toString': return String(Number(args[0]));
          case 'isNaN': return Number.isNaN(num(0));
          case 'isInfinite': return !Number.isFinite(num(0));
          case 'isFinite': return Number.isFinite(num(0));
          case 'compare': return num(0) < num(1) ? -1 : num(0) > num(1) ? 1 : 0;
          case 'max': return Math.max(num(0), num(1));
          case 'min': return Math.min(num(0), num(1));
          default: throw new JavaRuntimeError(`Unknown Double method '${name}'`, line);
        }
      case 'Float':
      case 'Long':
        if (name === 'parseFloat' || name === 'parseDouble') return parseFloat(javaString(args[0]));
        if (name === 'parseLong' || name === 'parseInt') return parseInt(javaString(args[0]));
        if (name === 'isNaN') return Number.isNaN(num(0));
        if (name === 'valueOf') return Number(args[0]);
        throw new JavaRuntimeError(`Unknown ${ns} method '${name}'`, line);
      case 'Boolean':
        if (name === 'parseBoolean') return javaString(args[0]).toLowerCase() === 'true';
        if (name === 'valueOf') return !!args[0];
        if (name === 'toString') return javaString(!!args[0]);
        throw new JavaRuntimeError(`Unknown Boolean method '${name}'`, line);
      case 'Arrays':
        switch (name) {
          case 'toString': return '[' + (args[0] ?? []).map(javaString).join(', ') + ']';
          case 'fill': {
            const arr = args[0];
            if (args.length >= 2 && Array.isArray(arr)) arr.fill(args[args.length - 1]);
            return undefined;
          }
          case 'copyOf': {
            const arr = args[0] ?? [];
            const n = Math.trunc(num(1));
            const out = [];
            for (let i = 0; i < n; i++) out.push(i < arr.length ? arr[i] : 0);
            return out;
          }
          case 'copyOfRange': {
            const arr = args[0] ?? [];
            const from = Math.trunc(num(1));
            const to = Math.trunc(num(2));
            const out = [];
            for (let i = from; i < to; i++) out.push(i < arr.length ? arr[i] : 0);
            return out;
          }
          case 'sort': {
            const arr = args[0];
            if (Array.isArray(arr)) arr.sort((x, y) => Number(x) - Number(y));
            return undefined;
          }
          case 'equals': {
            const a0 = args[0] ?? [];
            const a1 = args[1] ?? [];
            return a0.length === a1.length && a0.every((v: any, i: number) => this.javaEquals(v, a1[i]));
          }
          default: throw new JavaRuntimeError(`Unknown Arrays method '${name}'`, line);
        }
      case 'Range':
        switch (name) {
          case 'clip': return Math.min(num(2), Math.max(num(1), num(0)));
          case 'scale': {
            const x = num(0), minIn = num(1), maxIn = num(2), minOut = num(3), maxOut = num(4);
            if (maxIn === minIn) return minOut;
            return minOut + ((x - minIn) / (maxIn - minIn)) * (maxOut - minOut);
          }
          case 'contains': {
            const x = num(0), a = num(1), b = num(2);
            return x >= Math.min(a, b) && x <= Math.max(a, b);
          }
          default: throw new JavaRuntimeError(`Unknown Range method '${name}'`, line);
        }
      case 'System':
        if (name === 'currentTimeMillis') return Math.round(this.bridge.wallSeconds() * 1000);
        if (name === 'nanoTime') return Math.round(this.bridge.wallSeconds() * 1e9);
        if (name === 'arraycopy') {
          const src = args[0], srcPos = Math.trunc(num(1)), dest = args[2], destPos = Math.trunc(num(3)), len = Math.trunc(num(4));
          for (let i = 0; i < len; i++) dest[destPos + i] = src[srcPos + i];
          return undefined;
        }
        throw new JavaRuntimeError(`Unknown System method '${name}'`, line);
      case 'Thread':
        if (name === 'sleep') {
          const ms = num(0);
          if (ms > 0) yield { kind: 'sleep', ms, __until: this.bridge.runtimeSeconds() + ms / 1000 } as any;
          return undefined;
        }
        throw new JavaRuntimeError(`Unknown Thread method '${name}'`, line);
      default:
        throw new JavaRuntimeError(`Unknown static method '${ns}.${name}'`, line);
    }
  }

  // -------------------------------------------------------------------------
  //  new
  // -------------------------------------------------------------------------
  *evalNew(type: TypeNode, args: any[], line?: number): Co<any> {
    const short = type.name.split('.').pop()!;
    // built-in host classes
    const hostFactory = (this as any).__hostFactory as ((name: string, args: any[], interp: Interpreter) => any) | undefined;
    if (hostFactory) {
      const made = hostFactory(short, args, this);
      if (made !== undefined) return made;
    }
    switch (short) {
      case 'ArrayList':
      case 'LinkedList':
        return makeHost('ArrayList', new ArrayListHost(args[0] ?? []));
      case 'ElapsedTime':
        return makeHost('ElapsedTime', new ElapsedTimeHost(this.bridge, args));
      case 'PIDFCoefficients':
        return makeHost('PIDFCoefficients', new PIDFCoefficientsHost(args));
      case 'PIDF':
        return makeHost('PIDF', new PIDCoefficientsHost(args));
      case 'StringBuilder':
        return makeHost('StringBuilder', new StringBuilderHost(args[0] ? javaString(args[0]) : ''));
      case 'String':
        if (args.length === 0) return '';
        if (Array.isArray(args[0])) return args[0].map((c: any) => (typeof c === 'number' ? String.fromCharCode(c) : String(c))).join('');
        return javaString(args[0]);
      case 'RuntimeException':
      case 'Exception':
      case 'IllegalStateException':
      case 'IllegalArgumentException':
      case 'InterruptedException':
        return makeHost('Exception', new ExceptionHost(short, args[0] !== undefined ? javaString(args[0]) : ''));
      case 'Thread':
        throw new JavaRuntimeError('Instantiating Thread is not supported', line);
      case 'RevHubOrientationOnRobot':
      case 'Parameters':
        return makeHost(short, { callMethod: () => undefined, getField: () => undefined });
      default:
        break;
    }
    const rc = this.classes.get(type.name) ?? this.classes.get(short);
    if (rc) return yield* this.instantiate(rc, args);
    throw new JavaRuntimeError(`Unknown class '${type.name}' in new expression`, line);
  }

  // -------------------------------------------------------------------------
  //  lvalue assignment
  // -------------------------------------------------------------------------
  *assignTarget(target: Expr, value: any, scope: Scope, line?: number): Co<void> {
    if (target.kind === 'Ident') {
      // local var in chain?
      let s: Scope | undefined = scope;
      while (s) {
        if (s.vars.has(target.name)) {
          s.vars.set(target.name, value);
          return;
        }
        s = s.parent;
      }
      // instance field
      if (scope.thisInst) {
        let c: RuntimeClass | undefined = scope.thisInst.cls;
        while (c) {
          const f = c.fields.find((x) => x.name === target.name);
          if (f) {
            if (f.modifiers.includes('static')) {
              yield* this.ensureStatic(c);
              c.staticFields.set(target.name, value);
            } else {
              scope.thisInst.fields.set(target.name, value);
            }
            return;
          }
          c = c.superCls;
        }
      }
      // static field of current class
      let cls = scope.cls;
      while (cls) {
        const res = yield* this.getStaticField(cls, target.name);
        if (res.found) {
          let c: RuntimeClass | undefined = cls;
          while (c) {
            if (c.fields.some((f) => f.modifiers.includes('static') && f.name === target.name)) {
              c.staticFields.set(target.name, value);
              return;
            }
            c = c.superCls;
          }
        }
        cls = cls.superCls;
      }
      // implicit declaration (be forgiving for untyped loops): declare local
      scope.vars.set(target.name, value);
      return;
    }
    if (target.kind === 'FieldAccess') {
      const obj = yield* this.evalExpr(target.obj, scope);
      if (obj === null || obj === undefined) throw new JavaRuntimeError('NullPointerException in field assignment', line);
      if (obj.__inst) {
        let c: RuntimeClass | undefined = obj.cls;
        while (c) {
          const f = c.fields.find((x) => x.name === target.name);
          if (f) break;
          c = c.superCls;
        }
        if (!c) throw new JavaRuntimeError(`Unknown field '${target.name}' on ${obj.cls.name}`, line);
        const f = c.fields.find((x) => x.name === target.name)!;
        if (f.modifiers.includes('static')) {
          yield* this.ensureStatic(c);
          c.staticFields.set(target.name, value);
        } else obj.fields.set(target.name, value);
        return;
      }
      if (obj.__class) {
        const rc = obj as RuntimeClass;
        let c: RuntimeClass | undefined = rc;
        while (c) {
          if (c.fields.some((x) => x.modifiers.includes('static') && x.name === target.name)) {
            c.staticFields.set(target.name, value);
            return;
          }
          c = c.superCls;
        }
        rc.staticFields.set(target.name, value);
        return;
      }
      if (isHost(obj)) {
        if (obj.setField) {
          obj.setField(this, target.name, value);
          return;
        }
        throw new JavaRuntimeError(`Cannot assign field '${target.name}' on ${obj.hostType}`, line);
      }
      throw new JavaRuntimeError(`Cannot assign field '${target.name}'`, line);
    }
    if (target.kind === 'ArrayAccess') {
      const arr = yield* this.evalExpr(target.arr, scope);
      const idx = Math.trunc(Number(yield* this.evalExpr(target.index, scope)));
      if (!Array.isArray(arr)) throw new JavaRuntimeError('NullPointerException / not an array', line);
      if (idx < 0 || idx >= arr.length) throw new JavaRuntimeError(`ArrayIndexOutOfBoundsException: index ${idx} (length ${arr.length})`, line);
      arr[idx] = value;
      return;
    }
    throw new JavaRuntimeError('Invalid assignment target', line);
  }
}

function truthy(v: any): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  return true;
}

function makeHost<T extends object>(hostType: string, obj: T): HostInstance {
  const h = obj as any;
  h.__host = true;
  h.hostType = hostType;
  if (!h.toString || h.toString === Object.prototype.toString) h.toString = () => `[${hostType}]`;
  return h as HostInstance;
}

// ---------------------------------------------------------------------------
// Built-in host value classes
// ---------------------------------------------------------------------------
export class ArrayListHost {
  __host = true;
  hostType = 'ArrayList';
  tags = ['List', 'Collection', 'Iterable'];
  items: any[];
  constructor(initial?: any) {
    if (initial === undefined) this.items = [];
    else if (Array.isArray(initial)) this.items = [...initial];
    else this.items = [];
  }
  iterate(): any[] {
    return this.items;
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    switch (name) {
      case 'add':
        if (args.length >= 2) {
          this.items.splice(Math.trunc(Number(args[0])), 0, args[1]);
          return undefined;
        }
        this.items.push(args[0]);
        return true;
      case 'addAll': {
        const other = args[0];
        if (other && other.items) this.items.push(...other.items);
        else if (Array.isArray(other)) this.items.push(...other);
        return true;
      }
      case 'get': {
        const i = Math.trunc(Number(args[0]));
        if (i < 0 || i >= this.items.length) throw new JavaRuntimeError(`IndexOutOfBoundsException: index ${i}, size ${this.items.length}`);
        return this.items[i];
      }
      case 'set': {
        const i = Math.trunc(Number(args[0]));
        const old = this.items[i];
        this.items[i] = args[1];
        return old;
      }
      case 'remove':
        if (typeof args[0] === 'number') return this.items.splice(Math.trunc(args[0]), 1)[0];
        {
          const idx = this.items.indexOf(args[0]);
          if (idx >= 0) {
            this.items.splice(idx, 1);
            return true;
          }
          return false;
        }
      case 'size': return this.items.length;
      case 'clear': this.items.length = 0; return undefined;
      case 'isEmpty': return this.items.length === 0;
      case 'contains': return this.items.includes(args[0]);
      case 'indexOf': return this.items.indexOf(args[0]);
      case 'toArray': return [...this.items];
      case 'toString': return '[' + this.items.map(javaString).join(', ') + ']';
      default:
        throw new JavaRuntimeError(`Unknown ArrayList method '${name}'`);
    }
  }
  toString(): string {
    return '[' + this.items.map(javaString).join(', ') + ']';
  }
}

export class ElapsedTimeHost {
  __host = true;
  hostType = 'ElapsedTime';
  private startS: number;
  private bridge: InterpBridge;
  constructor(bridge: InterpBridge, _args: any[]) {
    this.bridge = bridge;
    this.startS = bridge.runtimeSeconds();
  }
  callMethod(_interp: any, name: string, args: any[]): any {
    const now = this.bridge.runtimeSeconds();
    switch (name) {
      case 'reset':
        this.startS = now;
        return undefined;
      case 'seconds':
        return now - this.startS;
      case 'milliseconds':
        return (now - this.startS) * 1000;
      case 'time': {
        const unit = args[0] ?? 'SECONDS';
        const secs = now - this.startS;
        if (unit === 'MILLISECONDS') return secs * 1000;
        if (unit === 'NANOSECONDS') return secs * 1e9;
        if (unit === 'MINUTES') return secs / 60;
        return secs;
      }
      case 'startTime': return this.startS;
      case 'toString': return `${(now - this.startS).toFixed(3)}s`;
      default:
        throw new JavaRuntimeError(`Unknown ElapsedTime method '${name}'`);
    }
  }
  toString(): string {
    return `${(this.bridge.runtimeSeconds() - this.startS).toFixed(3)}s`;
  }
}

export class PIDFCoefficientsHost {
  __host = true;
  hostType = 'PIDFCoefficients';
  p: number;
  i: number;
  d: number;
  f: number;
  constructor(args: any[]) {
    this.p = Number(args[0] ?? 0);
    this.i = Number(args[1] ?? 0);
    this.d = Number(args[2] ?? 0);
    this.f = Number(args[3] ?? 0);
  }
  getField(_i: any, name: string): any {
    if (name === 'p' || name === 'i' || name === 'd' || name === 'f') return (this as any)[name];
    if (name === 'positionP' || name === 'velocityP' || name === 'velocityI' || name === 'velocityD' || name === 'velocityF') return 0;
    return undefined;
  }
  callMethod(_i: any, name: string, args: any[]): any {
    if (name === 'toString') return `PIDF(${this.p}, ${this.i}, ${this.d}, ${this.f})`;
    throw new JavaRuntimeError(`Unknown PIDFCoefficients method '${name}'`);
  }
  toString(): string {
    return `PIDF(${this.p}, ${this.i}, ${this.d}, ${this.f})`;
  }
}

export class PIDCoefficientsHost {
  __host = true;
  hostType = 'PIDF';
  p: number;
  i: number;
  d: number;
  f: number;
  constructor(args: any[]) {
    this.p = Number(args[0] ?? 0);
    this.i = Number(args[1] ?? 0);
    this.d = Number(args[2] ?? 0);
    this.f = Number(args[3] ?? 0);
  }
  getField(_i: any, name: string): any {
    if (name === 'p' || name === 'i' || name === 'd' || name === 'f') return (this as any)[name];
    return undefined;
  }
}

export class StringBuilderHost {
  __host = true;
  hostType = 'StringBuilder';
  private s: string;
  constructor(s = '') {
    this.s = s;
  }
  callMethod(_i: any, name: string, args: any[]): any {
    switch (name) {
      case 'append':
        this.s += args.map(javaString).join('');
        return this;
      case 'toString':
        return this.s;
      case 'length':
        return this.s.length;
      case 'reverse':
        this.s = this.s.split('').reverse().join('');
        return this;
      case 'setLength':
        this.s = this.s.slice(0, Math.max(0, Math.trunc(Number(args[0]))));
        return undefined;
      default:
        throw new JavaRuntimeError(`Unknown StringBuilder method '${name}'`);
    }
  }
  toString(): string {
    return this.s;
  }
}

export class ExceptionHost {
  __host = true;
  hostType: string;
  tags: string[];
  message: string;
  constructor(type: string, message: string) {
    this.hostType = type;
    this.message = message;
    this.tags = ['Exception', 'Throwable', type];
  }
  getField(_i: any, name: string): any {
    if (name === 'message' || name === 'detailMessage') return this.message;
    return undefined;
  }
  callMethod(_i: any, name: string, _args: any[]): any {
    if (name === 'getMessage' || name === 'toString') return this.message || this.hostType;
    if (name === 'printStackTrace') return undefined;
    throw new JavaRuntimeError(`Unknown exception method '${name}'`);
  }
  toString(): string {
    return `${this.hostType}: ${this.message}`;
  }
}
