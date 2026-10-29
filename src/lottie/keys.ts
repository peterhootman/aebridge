// Animated property conversion in both directions between the IR and Lottie.
//
// IR keys carry Lottie-convention cubic handles (section 3.2): key k's easeOut and key k+1's easeIn are the out and in
// handles of segment k, which Lottie stores on key k as `o` and `i`. Spatial tangents follow the same split: IR key k's `to`
// and key k+1's `ti` are Lottie key k's `to` and `ti`. Times are composition frames on both sides. The writer emits the
// Bodymovin 5.12.2 form (modern keys with a bare `{t, s}` tail, scalars wrapped in one-element `s` arrays, handles and
// times rounded by round3); the reader follows lottie-web (a property is keyed when `k[0]` is an object with `t`, legacy
// `e` end values fill a missing `s`, a missing handle index falls back to [0]).
import type { AeKeyData, Animated, BezierPath, Handle, Keyframe, ReportItem } from '../ir/types.ts';
import { aeToHandles, round3 } from '../shared/index.ts';
import type { EaseKind } from '../shared/index.ts';
import type { LottieKeyframe, LottieProp, LottieShapePath } from './types.ts';

const DEFAULT_OUT: Handle = { x: 1 / 6, y: 1 / 6 };
const DEFAULT_IN: Handle = { x: 5 / 6, y: 5 / 6 };

export interface WriteOptions {
  kind: EaseKind;      // the ease family of the track (spatial and shape keys get scalar handles)
  fps: number;         // the comp's frame rate, for deriving handles from an ae block
  expressions: boolean;
  spatialDims?: 2 | 3; // length of to/ti on spatial tracks (3 on layer Position and Anchor, as Bodymovin writes them)
}

export function isKeyed<T>(a: Animated<T>): a is Extract<Animated<T>, { keys: Keyframe<T>[] }> {
  return Array.isArray((a as { keys?: unknown }).keys);
}

/** The value at frame 0 of a track (the first key's value when keyed). */
export function firstValue<T>(a: Animated<T>): T {
  if (isKeyed(a)) {
    const k = a.keys[0];
    if (!k) throw new Error('keyed track without keys');
    return k.v;
  }
  return a.k;
}

function roundAny(v: number | number[]): number | number[] {
  return Array.isArray(v) ? round3(v) : round3(v);
}

function roundHandle(h: Handle): { x: number | number[]; y: number | number[] } {
  return { x: roundAny(h.x), y: roundAny(h.y) };
}

function scalarHandle(h: Handle): Handle {
  const x = Array.isArray(h.x) ? (h.x[0] ?? 0) : h.x;
  const y = Array.isArray(h.y) ? (h.y[0] ?? 0) : h.y;
  return { x, y };
}

function holdOut(key: Keyframe<unknown>): boolean {
  return key.hold === true || key.ae?.interpOut === 'HOLD';
}

/** The out and in handles of segment k: stored handles first, else the exact ae block, else the diagonal defaults. */
export function segmentHandles(keys: Keyframe<unknown>[], k: number, opts: { kind: EaseKind; fps: number }): { o: Handle; i: Handle } {
  const a = keys[k] as Keyframe<unknown>;
  const b = keys[k + 1] as Keyframe<unknown>;
  let o = a.easeOut;
  let i = b.easeIn;
  if (!o && !i && a.ae && b.ae) {
    const aeA: AeKeyData = a.ae;
    const aeB: AeKeyData = b.ae;
    const h = aeToHandles({
      from: a.v, to: b.v, dur: (b.t - a.t) / (opts.fps > 0 ? opts.fps : 30), kind: opts.kind,
      interpOut: aeA.interpOut, interpIn: aeB.interpIn, easeOut: aeA.easeOut, easeIn: aeB.easeIn,
      tanOut: a.to, tanIn: b.ti,
    });
    o = h.out;
    i = h.in;
  }
  o = o ?? DEFAULT_OUT;
  i = i ?? DEFAULT_IN;
  if (opts.kind === 'spatial' || opts.kind === 'shape') {
    o = scalarHandle(o);
    i = scalarHandle(i);
  }
  return { o, i };
}

function pad(v: number[] | undefined, dims: number): number[] {
  const out: number[] = [];
  for (let d = 0; d < dims; d++) out.push(v?.[d] ?? 0);
  return out;
}

/**
 * IR track to a Lottie property. `encode` turns one IR value into the static `k` form; `encodeKey` (default: scalars
 * wrapped in an array, everything else as encode) gives the keyed `s` form.
 */
export function toLottieProp<T>(
  a: Animated<T>,
  encode: (v: T) => unknown,
  opts: WriteOptions,
  encodeKey?: (v: T) => unknown,
): LottieProp {
  const keyEnc = encodeKey ?? ((v: T) => {
    const e = encode(v);
    return typeof e === 'number' ? [e] : e;
  });
  let prop: LottieProp;
  if (!isKeyed(a)) {
    prop = { a: 0, k: encode(a.k) };
  } else {
    const keys = a.keys as Keyframe<unknown>[];
    const out: LottieKeyframe[] = [];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k] as Keyframe<unknown>;
      const lk: LottieKeyframe = { t: round3(key.t), s: keyEnc(key.v as T) };
      if (k < keys.length - 1) {
        if (holdOut(key)) {
          lk.h = 1;
        } else {
          const { o, i } = segmentHandles(keys, k, opts);
          lk.o = roundHandle(o);
          lk.i = roundHandle(i);
          if (opts.kind === 'spatial') {
            const dims = opts.spatialDims ?? 2;
            const next = keys[k + 1] as Keyframe<unknown>;
            lk.to = round3(pad(key.to, dims));
            lk.ti = round3(pad(next.ti, dims));
          }
        }
      }
      out.push(lk);
    }
    prop = { a: 1, k: out };
  }
  if (opts.expressions && typeof a.expression === 'string') prop.x = a.expression;
  return prop;
}

// ------------------------------------------------------------------------------------------------------------- reading

export interface ReadContext {
  /** Report sink for keyframe problems (unsorted keys, unreadable values). */
  report: ReportItem[];
  /** JSON pointer of the property inside the source Lottie, for report items. */
  at: string;
  /** Root `slots` (lottie-web 5.11): a property with `sid` reads its value from slots[sid].p. */
  slots?: Record<string, { p?: unknown }> | undefined;
}

export interface ReadOptions<T> {
  kind: EaseKind;
  decode: (raw: unknown) => T | undefined; // undefined: unreadable value
  fallback: T;                              // used when the property is absent or unreadable
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** lottie-web's keyed test: `k` is a non-empty array whose first element is an object with a numeric `t`. */
export function isKeyedRaw(k: unknown): k is LottieKeyframe[] {
  return Array.isArray(k) && k.length > 0 && isRecord(k[0]) && typeof (k[0] as { t?: unknown }).t === 'number';
}

function num(x: unknown, fallback: number): number {
  return typeof x === 'number' && Number.isFinite(x) ? x : fallback;
}

function readHandle(raw: unknown, kind: EaseKind): Handle | undefined {
  if (!isRecord(raw)) return undefined;
  const fix = (v: unknown): number | number[] | undefined => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (Array.isArray(v)) {
      const arr = v.map((n) => num(n, 0));
      if (arr.length === 0) return undefined;
      if (kind === 'spatial' || kind === 'shape' || kind === 'oneD' || arr.length === 1) return arr[0] as number;
      return arr;
    }
    return undefined;
  };
  const x = fix(raw['x']);
  const y = fix(raw['y']);
  if (x === undefined || y === undefined) return undefined;
  const clampX = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
  return { x: Array.isArray(x) ? x.map(clampX) : clampX(x), y };
}

function vec2(raw: unknown): [number, number] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return [num(raw[0], 0), num(raw[1], 0)];
}

/** Lottie property to an IR track. Missing or unreadable input yields `{k: fallback}`. */
export function fromLottieProp<T>(raw: unknown, opts: ReadOptions<T>, ctx: ReadContext): Animated<T> {
  let prop = raw;
  if (isRecord(prop) && typeof prop['sid'] === 'string' && ctx.slots) {
    const slot = ctx.slots[prop['sid'] as string];
    if (slot && isRecord(slot.p)) prop = slot.p;
  }
  if (!isRecord(prop) || !('k' in prop)) return { k: opts.fallback };
  const expression = typeof prop['x'] === 'string' ? (prop['x'] as string) : undefined;
  const k = prop['k'];
  let out: Animated<T>;
  if (isKeyedRaw(k)) {
    const keys: Keyframe<T>[] = [];
    let prevEnd: unknown;
    let lastT = -Infinity;
    let dropped = 0;
    for (let j = 0; j < k.length; j++) {
      const lk = k[j] as LottieKeyframe;
      const t = num(lk.t, NaN);
      let rawValue = lk.s;
      if (rawValue === undefined) rawValue = prevEnd;
      prevEnd = lk.e;
      if (!Number.isFinite(t) || rawValue === undefined || t <= lastT) {
        if (!(j === k.length - 1 && lk.s === undefined && rawValue === undefined)) dropped++;
        continue;
      }
      const v = opts.decode(rawValue);
      if (v === undefined) {
        dropped++;
        continue;
      }
      const key: Keyframe<T> = { t, v };
      keys.push(key);
      lastT = t;
    }
    // Handles and tangents: Lottie key j describes segment j, so they land on IR keys j (out) and j + 1 (in). Walk the
    // source again against the kept keys by time.
    const byT = new Map<number, number>();
    keys.forEach((key, idx) => byT.set(key.t, idx));
    for (let j = 0; j < k.length; j++) {
      const lk = k[j] as LottieKeyframe;
      const idx = byT.get(num(lk.t, NaN));
      if (idx === undefined || idx >= keys.length - 1) continue;
      const a = keys[idx] as Keyframe<T>;
      const b = keys[idx + 1] as Keyframe<T>;
      if (lk.h === 1) {
        a.hold = true;
        continue;
      }
      const o = readHandle(lk.o, opts.kind);
      const i = readHandle(lk.i, opts.kind);
      if (o) a.easeOut = o;
      if (i) b.easeIn = i;
      if (opts.kind === 'spatial') {
        const to = vec2(lk.to);
        const ti = vec2(lk.ti);
        if (to) a.to = to;
        if (ti) b.ti = ti;
      }
    }
    if (dropped > 0) {
      ctx.report.push({
        level: 'warn', code: 'LOTTIE_IMPORT_REPAIRED', stage: 'import', at: ctx.at,
        message: `${dropped} keyframe(s) at ${ctx.at} were dropped: no value, a non-finite time, or a time not after the previous key`,
      });
    }
    if (keys.length === 0) out = { k: opts.fallback };
    else if (keys.length === 1) out = { k: (keys[0] as Keyframe<T>).v };
    else out = { keys };
  } else {
    const v = opts.decode(k);
    if (v === undefined) {
      ctx.report.push({ level: 'warn', code: 'LOTTIE_IMPORT_REPAIRED', stage: 'import', at: ctx.at, message: `unreadable value at ${ctx.at}; the default is used` });
      out = { k: opts.fallback };
    } else {
      out = { k: v };
    }
  }
  if (expression !== undefined) out.expression = expression;
  return out;
}

// ------------------------------------------------------------------------------------------------------- value codecs

export const decodeScalar = (raw: unknown): number | undefined => {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

export const decodeVec2 = (raw: unknown): [number, number] | undefined => {
  if (!Array.isArray(raw) || raw.length < 2) return undefined;
  const [x, y] = raw;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? [x, y] : undefined;
};

export const decodeNumbers = (raw: unknown): number[] | undefined => {
  if (typeof raw === 'number') return [raw];
  if (!Array.isArray(raw) || raw.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return undefined;
  return raw as number[];
};

/** Lottie color (0..1 floats, 3 or 4 components; components above 1 are taken as 0..255) to an IR RGB. */
export const decodeColor = (raw: unknown): [number, number, number] | undefined => {
  if (!Array.isArray(raw) || raw.length < 3) return undefined;
  const c = raw.slice(0, 3);
  if (c.some((n) => typeof n !== 'number' || !Number.isFinite(n))) return undefined;
  const scale = (c as number[]).some((n) => n > 1) ? 255 : 1;
  return (c as number[]).map((n) => Math.min(1, Math.max(0, n / scale))) as [number, number, number];
};

export function decodePath(raw: unknown): BezierPath | undefined {
  const p = Array.isArray(raw) ? raw[0] : raw;
  if (!isRecord(p) || !Array.isArray(p['v'])) return undefined;
  const v = (p['v'] as unknown[]).map((pt): [number, number] => vec2(pt) ?? [0, 0]);
  const n = v.length;
  const side = (key: string): [number, number][] => {
    const arr = Array.isArray(p[key]) ? (p[key] as unknown[]) : [];
    const out: [number, number][] = [];
    for (let j = 0; j < n; j++) out.push(vec2(arr[j]) ?? [0, 0]);
    return out;
  };
  return { closed: p['c'] === true, v, i: side('i'), o: side('o') };
}

export function encodePath(p: BezierPath): LottieShapePath {
  return { c: p.closed, v: p.v.map((x) => [x[0], x[1]]), i: p.i.map((x) => [x[0], x[1]]), o: p.o.map((x) => [x[0], x[1]]) };
}

export const encodeColor = (c: [number, number, number]): number[] => [c[0], c[1], c[2], 1];
