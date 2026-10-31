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
import { MotionError } from '../errors.ts';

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
      surfaceOf.set(v, surface);
      hostOf.set(surface, v);
      for (const k of Object.keys(fn)) (surface as unknown as Record<string, unknown>)[k] = toScript((fn as unknown as Record<string, unknown>)[k]);
      return seal(surface);
    }
    if (Array.isArray(v)) {
      const a = intrinsics.array();
      for (let i = 0; i < v.length; i++) a[i] = toScript(v[i]);
      return a;
    }
    const surface = Object.create(null) as Record<string, unknown>;
    surfaceOf.set(v, surface);
    hostOf.set(surface, v);
    for (const k of Object.keys(v)) surface[k] = toScript((v as Record<string, unknown>)[k]);
    return Object.freeze(surface);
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
      (then as (ok: undefined, no: () => void) => unknown).call(v, undefined, () => undefined);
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
