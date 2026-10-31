// The line between the host realm and a script's node:vm context. Everything the host hands a script goes through toScript and
// everything a script hands the host goes through fromScript, so this file is the one place the rule lives:
//
//   host to script   a primitive as it is; a function as a frozen arrow with a null prototype; an object as a frozen
//                    null-prototype copy; an array as a fresh array of the context's own realm; a thrown host Error as an
//                    Error of the context's own realm (original() recovers the host one when it leaves the script)
//   script to host   a surface back to the host object behind it; a function as a host function that crosses the line again
//                    on every call; arrays and plain objects as host copies (P2-6)
//
// So `ease.constructor`, `sel.constructor`, `Object.getPrototypeOf(comp)` and a caught error's constructor chain all stop
// before the host's Function, and the loader's context has code generation from strings off, so the context's own Function
// cannot compile anything either.
//
// The limit: node:vm is not a security boundary and this is not one either. It stops the accidents and the obvious chain
// (section 15: scripts are Claude's or the user's own code). A deliberate attacker with the same process still has V8 and
// Node internals to look for, such as a future CallSite leak or a bug in contextify, and a script can always exhaust memory.
// Anything that needs real isolation must run scripts in a separate process.
//
// A surface is strict: a script is stripped, never type-checked, so reading a name an API object does not have must say so at
// that line. Plain JS would hand back undefined, and `ease: ease.outQuintic` would then be a silent straight line (P2-10) and
// `sel('Fab').opacitty.keys(...)` a TypeError that names neither the layer nor the verb. The get trap is host code, and what it
// throws crosses the line like any other error.
import { MotionError } from '../errors.ts';
import { closestName } from '../selectors.ts';

export interface Boundary {
  toScript(v: unknown): unknown;
  fromScript(v: unknown): unknown;
  /** The host error a context error stands for, when it is one. */
  original(e: unknown): unknown;
}

export interface ContextIntrinsics {
  /** The context's Error constructor, captured before any script code runs. */
  error: new (message?: string) => Error;
  /** Makes an empty array of the context's realm. */
  array: () => unknown[];
}

const MAX_DEPTH = 64;

/** Names a language feature reads on any object: `await`, JSON.stringify, String(x). They stay undefined, never an error. */
const QUIET = new Set(['then', 'catch', 'finally', 'toJSON', 'constructor', 'prototype', '__proto__', 'toString', 'toLocaleString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable']);

/** How a host object is named when a script reads something it does not have, and the code that refusal carries. */
export interface ApiLabel {
  name: string;
  code: string;
}

const LABELS = new WeakMap<object, ApiLabel>();

/** Names `host` in the strict surface's refusal: `labelApi(handle, { name: '"Fab"', code: 'PROPERTY_NOT_ANIMATABLE' })`. */
export function labelApi(host: object, label: ApiLabel): void {
  LABELS.set(host, label);
}

function missingName(host: object, name: string, known: string[]): MotionError {
  const label = LABELS.get(host) ?? { name: 'this object', code: 'MOTION_SCRIPT_INVALID' };
  const near = closestName(name, known);
  const hint = near === null ? '' : ` Did you mean ${near}?`;
  return new MotionError(label.code, `${label.name} has no ${JSON.stringify(name)}.${hint} It has ${known.join(', ') || 'nothing a script can read'}`);
}

function isObject(v: unknown): v is object {
  return (typeof v === 'object' && v !== null) || typeof v === 'function';
}

export function createBoundary(intrinsics: ContextIntrinsics): Boundary {
  const surfaceOf = new WeakMap<object, object>(); // host object to its surface
  const hostOf = new WeakMap<object, object>(); // surface to the host object, and a script function to its host wrapper
  const scriptFnOf = new WeakMap<object, object>(); // the host wrapper of a script function to that script function
  const origins = new WeakMap<object, unknown>();

  const seal = <T extends object>(s: T): T => {
    Object.setPrototypeOf(s, null);
    return Object.freeze(s);
  };

  /** The surface of `host` over `target`, which the caller fills and freezes. */
  const strict = <T extends object>(target: T, host: object): T =>
    new Proxy(target, {
      get(t, name, receiver) {
        if (typeof name !== 'string' || name in t || QUIET.has(name)) return Reflect.get(t, name, receiver) as unknown;
        try {
          // `ease` is a host Proxy with its own refusal (MOTION_EASE_UNKNOWN), and it knows its names better than this does
          void Reflect.get(host, name);
        } catch (e) {
          throw scriptError(e);
        }
        throw scriptError(missingName(host, name, Object.keys(t)));
      },
    });

  const scriptError = (e: unknown): unknown => {
    // an error the script threw through a host frame (a callback of each()) is already its own, and a primitive is harmless
    if (!(e instanceof Error)) return e;
    const ce = new intrinsics.error(e.message);
    ce.name = e.name;
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') (ce as unknown as { code: string }).code = code;
    origins.set(ce, e);
    return ce;
  };

  const toScript = (v: unknown): unknown => {
    if (!isObject(v)) return v;
    const script = scriptFnOf.get(v);
    if (script !== undefined) return script;
    const known = surfaceOf.get(v);
    if (known !== undefined) return known;
    if (hostOf.has(v)) return v; // already a surface
    if (typeof v === 'function') {
      const fn = v as (...args: unknown[]) => unknown;
      // an arrow: no `prototype` object to climb from, and `new` is refused
      const surface = (...args: unknown[]): unknown => {
        try {
          return toScript(fn(...args.map((a) => fromScript(a))));
        } catch (e) {
          throw scriptError(e);
        }
      };
      // a function with members (spring.bounce, spring.figma) is strict like an object; a plain one has nothing to misspell
      const members = Object.keys(fn);
      const shown = members.length > 0 ? strict(surface, v) : surface;
      surfaceOf.set(v, shown);
      hostOf.set(shown, v);
      for (const k of members) (surface as unknown as Record<string, unknown>)[k] = toScript((fn as unknown as Record<string, unknown>)[k]);
      seal(surface);
      return shown;
    }
    if (Array.isArray(v)) {
      const a = intrinsics.array();
      for (let i = 0; i < v.length; i++) a[i] = toScript(v[i]);
      return a;
    }
    const target = Object.create(null) as Record<string, unknown>;
    const surface = strict(target, v);
    surfaceOf.set(v, surface);
    hostOf.set(surface, v);
    for (const k of Object.keys(v)) target[k] = toScript((v as Record<string, unknown>)[k]);
    Object.freeze(target);
    return surface;
  };

  const hostFunction = (fn: (...args: unknown[]) => unknown): object => {
    const known = hostOf.get(fn);
    if (known !== undefined) return known;
    const wrapped = (...args: unknown[]): unknown => fromScript(fn(...args.map((a) => toScript(a))));
    hostOf.set(fn, wrapped);
    scriptFnOf.set(wrapped, fn);
    return wrapped;
  };

  const fromScript = (v: unknown, depth = 0): unknown => {
    if (!isObject(v)) return v;
    const host = hostOf.get(v);
    if (host !== undefined) return host;
    if (typeof v === 'function') return hostFunction(v as (...args: unknown[]) => unknown);
    if (depth > MAX_DEPTH) throw new MotionError('MOTION_SCRIPT_INVALID', `a value nests deeper than ${MAX_DEPTH} levels (or refers to itself)`);
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (let i = 0; i < v.length; i++) out.push(fromScript(v[i], depth + 1));
      return out;
    }
    const then = (v as { then?: unknown }).then;
    if (typeof then === 'function') {
      // nothing will ever wait for it, so a rejection must not surface later as an unhandled rejection in the host
      // the handler crosses like any other host function: a bare host arrow would hand a script its constructor, the host's Function
      (then as (ok: undefined, no: unknown) => unknown).call(v, undefined, toScript(() => undefined));
      throw new MotionError('MOTION_SCRIPT_INVALID', 'a promise reached the API: motion scripts run synchronously, so an async callback or an await cannot work');
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) out[k] = fromScript((v as Record<string, unknown>)[k], depth + 1);
    return out;
  };

  return {
    toScript,
    fromScript: (v) => fromScript(v),
    original: (e) => (isObject(e) ? origins.get(e) : undefined),
  };
}
