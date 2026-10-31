// The vm realm a script runs in, and the conversions across its boundary.
//
// Host objects (app, layers, properties) live in Node's realm and are handed to the script through proxies.
// Everything else that crosses the boundary is converted: arrays and plain objects the fake returns become
// arrays and objects of the script's own realm (so `v instanceof Array` holds inside the script, as it does in
// ExtendScript), and arrays the script passes in become Node arrays before the model stores them. Errors the
// model raises are rethrown as the script realm's Error or ReferenceError with an ExtendScript-style `line`.
import vm from 'node:vm';
import { esLiteral, esSnap } from './es-number.ts';

export interface Realm {
  ctx: vm.Context;
  global: Record<string, unknown>;
  Array: ArrayConstructor;
  Object: ObjectConstructor;
  Error: ErrorConstructor;
  ReferenceError: ReferenceErrorConstructor;
  TypeError: TypeErrorConstructor;
  SyntaxError: SyntaxErrorConstructor;
  arrayProto: object;
  objectProto: object;
}

// ES5 and later built-ins that ExtendScript 4.5.6 (AE 26.5) does not have. `typeof JSON`, `Array.prototype.map`
// and `Object.keys` read "undefined" on 26.5 (measured p01); the rest follow from ExtendScript being ES3. The
// runtime's own es3-shim.jsx puts back exactly what it needs (indexOf, map, forEach, filter, Object.keys, trim).
const STRIP = `(function (g) {
  var i, k;
  var gone = ['JSON', 'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Symbol',
    'Proxy', 'Reflect', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array',
    'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array',
    'Float16Array', 'BigInt', 'BigInt64Array', 'BigUint64Array', 'Atomics', 'WebAssembly', 'Intl', 'globalThis',
    'queueMicrotask', 'structuredClone', 'AggregateError', 'Iterator', 'console', 'SuppressedError',
    'DisposableStack', 'AsyncDisposableStack', 'EvalError', 'URIError'];
  for (i = 0; i < gone.length; i++) { try { delete g[gone[i]]; } catch (e) {} }
  var strip = function (o, names) { for (k = 0; k < names.length; k++) { try { delete o[names[k]]; } catch (e) {} } };
  strip(Array.prototype, ['indexOf', 'lastIndexOf', 'every', 'some', 'forEach', 'map', 'filter', 'reduce',
    'reduceRight', 'find', 'findIndex', 'findLast', 'findLastIndex', 'includes', 'fill', 'copyWithin', 'entries',
    'keys', 'values', 'flat', 'flatMap', 'at', 'toReversed', 'toSorted', 'toSpliced', 'with']);
  strip(Array, ['isArray', 'from', 'of', 'fromAsync']);
  strip(Object, ['keys', 'create', 'defineProperty', 'defineProperties', 'getOwnPropertyNames',
    'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertySymbols', 'getPrototypeOf',
    'setPrototypeOf', 'freeze', 'isFrozen', 'seal', 'isSealed', 'preventExtensions', 'isExtensible', 'assign',
    'entries', 'values', 'fromEntries', 'is', 'groupBy', 'hasOwn']);
  strip(String.prototype, ['trim', 'trimLeft', 'trimRight', 'trimStart', 'trimEnd', 'includes', 'startsWith',
    'endsWith', 'repeat', 'padStart', 'padEnd', 'codePointAt', 'normalize', 'at', 'replaceAll', 'matchAll',
    'isWellFormed', 'toWellFormed']);
  strip(String, ['fromCodePoint', 'raw']);
  strip(Function.prototype, ['bind']);
  strip(Date, ['now']);
  strip(Date.prototype, ['toISOString', 'toJSON']);
  strip(Number, ['isFinite', 'isNaN', 'isInteger', 'isSafeInteger', 'parseFloat', 'parseInt', 'EPSILON',
    'MAX_SAFE_INTEGER', 'MIN_SAFE_INTEGER']);
  strip(Math, ['trunc', 'sign', 'cbrt', 'log10', 'log2', 'log1p', 'expm1', 'hypot', 'clz32', 'fround', 'imul',
    'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'f16round', 'sumPrecise']);
})(this);`;

// Date with a virtual clock and a seeded Math.random, so a run (and its run.json timings and minted ulids) is
// the same on every machine. `new Date(x)` with arguments behaves exactly like the built-in.
const DETERMINISM = `(function (g, nowFn, rnd) {
  var RD = g.Date;
  var D = function (y, mo, d, h, mi, s, ms) {
    var n = arguments.length;
    if (!(this instanceof D)) { return new RD(nowFn()).toString(); }
    if (n === 0) { return new RD(nowFn()); }
    if (n === 1) { return new RD(y); }
    return new RD(y, mo, n > 2 ? d : 1, n > 3 ? h : 0, n > 4 ? mi : 0, n > 5 ? s : 0, n > 6 ? ms : 0);
  };
  D.prototype = RD.prototype;
  D.UTC = RD.UTC;
  D.parse = RD.parse;
  RD.prototype.constructor = D;
  g.Date = D;
  g.Math.random = rnd;
})`;

// Number(x) and parseFloat(x) are not the identity on a number in ExtendScript, and neither is correctly rounded on a string (es-number.ts,
// measured p21, p25). Everything else about the two is V8's, new Number(x) included: its valueOf reads x unchanged (p25).
const NUMBER_READS = `(function (g, snap, literal) {
  var RN = g.Number, rp = g.parseFloat;
  var read = function (v) {
    if (typeof v === 'number') { return snap(v); }
    if (typeof v === 'string' && /^\\s*-?\\d*\\.\\d+\\s*$/.test(v)) { return literal(v.replace(/\\s/g, '')); }
    return RN(v);
  };
  var N = function (v) {
    if (this instanceof N) { return new RN(arguments.length ? v : 0); }
    return arguments.length ? read(v) : 0;
  };
  var names = ['MAX_VALUE', 'MIN_VALUE', 'NaN', 'NEGATIVE_INFINITY', 'POSITIVE_INFINITY'], i;
  N.prototype = RN.prototype;
  for (i = 0; i < names.length; i++) { N[names[i]] = RN[names[i]]; }
  RN.prototype.constructor = N;
  g.Number = N;
  g.parseFloat = function (v) { return typeof v === 'number' ? snap(v) : (typeof v === 'string' && /^\\s*-?\\d*\\.\\d+\\s*$/.test(v)) ? literal(v.replace(/\\s/g, '')) : rp(v); };
})`;

// An array past LONG_ARRAY is dear on 26.5 and Node's is not, so the two calls a script grows and flattens one with are reported to the
// host (p26, p28). An indexed write costs the same on 26.5 and cannot be seen from here; join sees most of those arrays afterwards.
export const LONG_ARRAY = 10000;
const ARRAY_COST = `(function (g, limit, over) {
  var P = g.Array.prototype, push = P.push, join = P.join;
  P.push = function () {
    var n = push.apply(this, arguments);
    if (n > limit) { over('push', n); }
    return n;
  };
  P.join = function () {
    if (this.length > limit) { over('join', this.length); }
    return join.apply(this, arguments);
  };
})`;

// ExtendScript errors carry `line` (the probes read e.line). The getter reads the first stack frame that points
// into a script the fake evaluated and maps it back through the include table.
const LINE_GETTER = `(function (g, lineOf) {
  var dp = Object.defineProperty;
  var install = function (P) {
    try {
      dp(P, 'line', { configurable: true, enumerable: false,
        get: function () { if (this.__aebLine !== undefined) { return this.__aebLine; } return lineOf(String(this.stack || '')); },
        set: function (v) { dp(this, '__aebLine', { value: v, writable: true, configurable: true, enumerable: false }); } });
    } catch (e) {}
  };
  install(g.Error.prototype);
})`;

export function createRealm(name: string, nowFn: () => number, rnd: () => number, lineOf: (stack: string) => number | null, numberMoved: (from: number, to: number) => void = () => {}, arrayOver: (op: 'push' | 'join', n: number) => void = () => {}): Realm {
  const ctx = vm.createContext({}, { name, codeGeneration: { strings: true, wasm: false } });
  // Capture the intrinsics before stripping (Object.defineProperty is needed for the line getter).
  const g = vm.runInContext('this', ctx) as Record<string, unknown>;
  (vm.runInContext(LINE_GETTER, ctx) as (g: unknown, f: unknown) => void)(g, lineOf);
  const realm: Realm = {
    ctx,
    global: g,
    Array: vm.runInContext('Array', ctx) as ArrayConstructor,
    Object: vm.runInContext('Object', ctx) as ObjectConstructor,
    Error: vm.runInContext('Error', ctx) as ErrorConstructor,
    ReferenceError: vm.runInContext('ReferenceError', ctx) as ReferenceErrorConstructor,
    TypeError: vm.runInContext('TypeError', ctx) as TypeErrorConstructor,
    SyntaxError: vm.runInContext('SyntaxError', ctx) as SyntaxErrorConstructor,
    arrayProto: vm.runInContext('Array.prototype', ctx) as object,
    objectProto: vm.runInContext('Object.prototype', ctx) as object,
  };
  (vm.runInContext(DETERMINISM, ctx) as (g: unknown, n: unknown, r: unknown) => void)(g, nowFn, rnd);
  vm.runInContext(STRIP, ctx);
  const snap = (x: number): number => {
    const read = esSnap(x);
    if (read !== x) numberMoved(x, read);
    return read;
  };
  (vm.runInContext(NUMBER_READS, ctx) as (g: unknown, s: unknown, l: unknown) => void)(g, snap, esLiteral);
  (vm.runInContext(ARRAY_COST, ctx) as (g: unknown, limit: number, over: unknown) => void)(g, LONG_ARRAY, arrayOver);
  return realm;
}

export function isPlainOuter(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const p = Object.getPrototypeOf(v) as unknown;
  return p === Object.prototype || p === null;
}

/**
 * Converts a model value for the script: arrays and plain objects become script-realm arrays and objects;
 * `expose` turns host objects into their proxies. Primitives pass through.
 */
export function toInner(realm: Realm, v: unknown, expose: (o: object) => unknown, depth = 0): unknown {
  if (depth > 64) throw new Error('fake AE: value nested deeper than 64 levels');
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = new realm.Array(v.length) as unknown[];
    for (let i = 0; i < v.length; i++) out[i] = toInner(realm, v[i], expose, depth + 1);
    return out;
  }
  const p = Object.getPrototypeOf(v) as unknown;
  if (p === realm.objectProto) return v;
  if (p === Object.prototype || p === null) {
    const out = new realm.Object() as Record<string, unknown>;
    for (const k of Object.keys(v)) out[k] = toInner(realm, (v as Record<string, unknown>)[k], expose, depth + 1);
    return out;
  }
  return expose(v);
}

/**
 * Converts a script value for the model: script arrays and plain objects become Node arrays and objects,
 * proxies become the host objects behind them (`unwrap`). Primitives pass through.
 */
export function toOuter(realm: Realm, v: unknown, unwrap: (o: object) => unknown, depth = 0): unknown {
  if (depth > 64) throw new Error('fake AE: value nested deeper than 64 levels');
  if (v === null || typeof v !== 'object') return v;
  const host = unwrap(v);
  if (host !== undefined) return host;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (let i = 0; i < v.length; i++) out.push(toOuter(realm, v[i], unwrap, depth + 1));
    return out;
  }
  const p = Object.getPrototypeOf(v) as unknown;
  if (p === realm.objectProto || p === Object.prototype || p === null) {
    const out: Record<string, unknown> = {};
    for (const k in v as Record<string, unknown>) {
      if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = toOuter(realm, (v as Record<string, unknown>)[k], unwrap, depth + 1);
    }
    return out;
  }
  return v;
}
