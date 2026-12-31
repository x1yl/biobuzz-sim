// Shared host/runtime interfaces for the Java interpreter.
export interface WaitRequest {
  kind: 'tick' | 'sleep' | 'waitStart' | 'yield';
  ms?: number;
}

export type Co<T = any> = Generator<WaitRequest, T, any>;

export interface ClassRef {
  __classRef: true;
  name: string;
}

export interface StaticNamespace {
  __static: true;
  name: string;
}

export interface HostInstance {
  __host: true;
  hostType: string;
  tags?: string[];
  callMethod?(interp: any, name: string, args: any[]): any;
  getField?(interp: any, name: string): any;
  setField?(interp: any, name: string, value: any): any;
  iterate?(interp: any): any[];
  /** invoked when the value is used in string concatenation */
  toJavaString?(): string;
  toString(): string;
}

export interface InterpBridge {
  isActive(): boolean;
  isStarted(): boolean;
  isStopRequested(): boolean;
  runtimeSeconds(): number;
  wallSeconds(): number;
  getBaseField(name: string): { found: boolean; value?: any };
  log(msg: string): void;
}

export interface JavaRuntimeClass {
  __class: true;
  name: string;
}

export function isHost(v: any): v is HostInstance {
  return !!v && typeof v === 'object' && v.__host === true;
}
export function isClassRef(v: any): v is ClassRef {
  return !!v && typeof v === 'object' && v.__classRef === true;
}
export function isStaticNs(v: any): v is StaticNamespace {
  return !!v && typeof v === 'object' && v.__static === true;
}
export function isRuntimeClass(v: any): v is JavaRuntimeClass {
  return !!v && typeof v === 'object' && v.__class === true;
}

export function formatJava(fmt: string, args: any[]): string {
  let ai = 0;
  return fmt.replace(/%([-+ 0,(]*)(\d*)(?:\.(\d+))?([sdfbxXeEgGc%])/g, (_m, _flags, widthS, precS, conv) => {
    if (conv === '%') return '%';
    const arg = args[ai++];
    let out: string;
    switch (conv) {
      case 'd': {
        const n = Math.trunc(Number(arg));
        out = String(n);
        break;
      }
      case 'f': {
        const p = precS !== undefined ? parseInt(precS, 10) : 6;
        out = Number(arg).toFixed(p);
        break;
      }
      case 'e':
      case 'g': {
        const p = precS !== undefined ? parseInt(precS, 10) : 6;
        out = Number(arg).toExponential(p);
        break;
      }
      case 'x':
      case 'X':
        out = Math.trunc(Number(arg)).toString(16);
        if (conv === 'X') out = out.toUpperCase();
        break;
      case 'b':
        out = arg === null ? 'false' : arg === false ? 'false' : 'true';
        break;
      case 'c':
        out = typeof arg === 'number' ? String.fromCharCode(arg) : String(arg);
        break;
      default:
        out = arg === null || arg === undefined ? 'null' : String(arg);
    }
    if (widthS) {
      const w = parseInt(widthS, 10);
      while (out.length < w) out = ' ' + out;
    }
    return out;
  });
}

export function javaString(v: any): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
    return String(v);
  }
  if (typeof v === 'string') return v;
  if (isHost(v)) return v.toJavaString ? v.toJavaString() : v.toString();
  if (Array.isArray(v)) return '[array]';
  return String(v);
}
