// Animated property conversion in both directions between the IR and Lottie.
//
// IR keys carry Lottie-convention cubic handles (section 3.2): key k's easeOut and key k+1's easeIn are the out and in
// handles of segment k, which Lottie stores on key k as `o` and `i`. Spatial tangents follow the same split: IR key k's `to`
// and key k+1's `ti` are Lottie key k's `to` and `ti`. Times are composition frames on both sides, also on a layer with a
// non-zero `st` (measured on CanvasKit, @napi-rs/canvas and lottie-web, 2026-10-31: a key at t lands on comp frame t whatever
// `st` says). The writer emits the Bodymovin 5.12.2 form (modern keys with a bare `{t, s}` tail, scalars wrapped in
// one-element `s` arrays) with times, handles and tangents at 6 decimals: Bodymovin's 3 decimals move a value by up to
// 0.05 % of the segment's delta, which is 0.2 px on a 400 px move and fails the 1e-3 ease check of section 13. The reader
// follows lottie-web (a property is keyed when `k[0]` is an object with `t`, legacy `e` end values fill a missing `s`, a
// missing handle index falls back to [0]).
//
// Three rules the writer keeps, each measured on the three backends on 2026-10-31:
//   - A track with one key is written static: lottie-web reads keyframes[1] unguarded and the whole animation stops
//     drawing, and one key in After Effects is that value everywhere.
//   - `o` and `i` are both scalars or both per-dimension: lottie-web tests `o.x` alone, so a mixed pair evaluates to NaN.
//   - Skottie reads element [0] of a handle array for every dimension, so a segment whose dimensions really ease
//     differently cannot be one Lottie key on two of the three backends. It is sampled to linear keys on every frame, which
//     all three draw alike at whole frames (onSampled reports it). A dimension that does not move has no ease of its own.
import type { AeKeyData, Animated, BezierPath, Handle, Keyframe, ReportItem } from '../ir/types.ts';
import { aeToHandles } from '../shared/index.ts';
import type { EaseKind } from '../shared/index.ts';
import { bezierEasing } from '../shared/cubic.ts';
import { handleAt } from '../shared/ease.ts';
import type { LottieKeyframe, LottieProp, LottieShapePath } from './types.ts';

const DEFAULT_OUT: Handle = { x: 1 / 6, y: 1 / 6 };
const DEFAULT_IN: Handle = { x: 5 / 6, y: 5 / 6 };
const SAME_HANDLE = 1e-9;

export interface WriteOptions {
  kind: EaseKind;      // the ease family of the track (spatial and shape keys get scalar handles)
  fps: number;         // the comp's frame rate, for deriving handles from an ae block
  expressions: boolean;
  spatialDims?: 2 | 3; // length of to/ti on spatial tracks (3 on layer Position and Anchor, as Bodymovin writes them)
  /** Told when a segment whose dimensions ease differently was sampled to one linear key per frame. */
  onSampled?: (from: number, to: number) => void;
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

/** 6 decimals, the precision of everything the writer rounds (the header says why not Bodymovin's 3). */
export function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function round6All(n: number[]): number[] {
  return n.map(round6);
}

function roundHandle(h: Handle): { x: number | number[]; y: number | number[] } {
  return { x: Array.isArray(h.x) ? round6All(h.x) : round6(h.x), y: Array.isArray(h.y) ? round6All(h.y) : round6(h.y) };
}

function scalarHandle(h: Handle): Handle {
  const x = Array.isArray(h.x) ? (h.x[0] ?? 0) : h.x;
  const y = Array.isArray(h.y) ? (h.y[0] ?? 0) : h.y;
  return { x, y };
}

function holdOut(key: Keyframe<unknown>): boolean {
  return key.hold === true || key.ae?.interpOut === 'HOLD';
}

/** A key's spatial tangents: the stored ones, else the ae block's (an export read back holds only those). */
function tangentOut(key: Keyframe<unknown>): number[] | undefined {
  return key.to ?? key.ae?.tanOut;
}
function tangentIn(key: Keyframe<unknown>): number[] | undefined {
  return key.ti ?? key.ae?.tanIn;
}

/** The out and in handles of segment k, each side on its own: the stored handle, else the exact ae block, else the diagonal default. */
export function segmentHandles(keys: Keyframe<unknown>[], k: number, opts: { kind: EaseKind; fps: number }): { o: Handle; i: Handle } {
  const a = keys[k] as Keyframe<unknown>;
  const b = keys[k + 1] as Keyframe<unknown>;
  let o = a.easeOut;
  let i = b.easeIn;
  if ((!o || !i) && a.ae && b.ae) {
    const aeA: AeKeyData = a.ae;
    const aeB: AeKeyData = b.ae;
    const h = aeToHandles({
      from: a.v, to: b.v, dur: (b.t - a.t) / (opts.fps > 0 ? opts.fps : 30), kind: opts.kind,
      interpOut: aeA.interpOut, interpIn: aeB.interpIn, easeOut: aeA.easeOut, easeIn: aeB.easeIn,
      tanOut: tangentOut(a), tanIn: tangentIn(b),
    });
    o = o ?? h.out;
    i = i ?? h.in;
  }
  o = o ?? DEFAULT_OUT;
  i = i ?? DEFAULT_IN;
  if (opts.kind === 'spatial' || opts.kind === 'shape') {
    o = scalarHandle(o);
    i = scalarHandle(i);
  }
  return { o, i };
}

/** Dimensions of a segment that move, as numbers; a scalar value is one dimension. */
function movingDims(from: unknown, to: unknown): number[] {
  const a = Array.isArray(from) ? (from as number[]) : [from as number];
  const b = Array.isArray(to) ? (to as number[]) : [to as number];
  const out: number[] = [];
  for (let d = 0; d < a.length; d++) if (Math.abs((b[d] ?? (a[d] as number)) - (a[d] as number)) > 1e-9) out.push(d);
  return out;
}

/**
 * One scalar pair for a segment, or null when its moving dimensions ease differently. A per-dimension handle may be longer
 * or shorter than the value (lottie-web falls back to [0]; AE's Scale has 3 eases on 2 IR dimensions).
 */
function commonHandles(o: Handle, i: Handle, from: unknown, to: unknown): { o: Handle; i: Handle } | null {
  if (!Array.isArray(o.x) && !Array.isArray(o.y) && !Array.isArray(i.x) && !Array.isArray(i.y)) return { o, i };
  const moving = movingDims(from, to);
  const dims = moving.length ? moving : [0];
  const first = dims[0] as number;
  const po = handleAt(o, first);
  const pi = handleAt(i, first);
  for (const d of dims) {
    const qo = handleAt(o, d);
    const qi = handleAt(i, d);
    if (Math.abs(qo.x - po.x) > SAME_HANDLE || Math.abs(qo.y - po.y) > SAME_HANDLE || Math.abs(qi.x - pi.x) > SAME_HANDLE || Math.abs(qi.y - pi.y) > SAME_HANDLE) return null;
  }
  return { o: { x: po.x, y: po.y }, i: { x: pi.x, y: pi.y } };
}

/** The values of a per-dimension segment at the whole frames strictly inside it. */
function sampledFrames(a: Keyframe<unknown>, b: Keyframe<unknown>, o: Handle, i: Handle): { t: number; v: unknown }[] {
  const from = a.v as number[];
  const to = b.v as number[];
  const out: { t: number; v: unknown }[] = [];
  for (let f = Math.floor(a.t) + 1; f < b.t; f++) {
    const u = (f - a.t) / (b.t - a.t);
    out.push({
      t: f,
      v: from.map((x, d) => {
        const end = to[d] ?? x;
        if (end === x) return x;
        const po = handleAt(o, d);
        const pi = handleAt(i, d);
        return x + (end - x) * bezierEasing(po.x, po.y, pi.x, pi.y, u);
      }),
    });
  }
  return out;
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
  } else if (a.keys.length === 1) {
    prop = { a: 0, k: encode((a.keys[0] as Keyframe<T>).v) };
  } else {
    const keys = a.keys as Keyframe<unknown>[];
    const out: LottieKeyframe[] = [];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k] as Keyframe<unknown>;
      const lk: LottieKeyframe = { t: round6(key.t), s: keyEnc(key.v as T) };
      out.push(lk);
      if (k === keys.length - 1) break;
      if (holdOut(key)) {
        lk.h = 1;
        continue;
      }
      const { o, i } = segmentHandles(keys, k, opts);
      const next = keys[k + 1] as Keyframe<unknown>;
      const common = commonHandles(o, i, key.v, next.v);
      if (!common) {
        // the dimensions ease differently: linear keys on every frame, the same on all three backends
        const inside = sampledFrames(key, next, o, i);
        lk.o = roundHandle(DEFAULT_OUT);
        lk.i = roundHandle(DEFAULT_IN);
        for (const f of inside) out.push({ t: f.t, s: keyEnc(f.v as T), o: roundHandle(DEFAULT_OUT), i: roundHandle(DEFAULT_IN) });
        opts.onSampled?.(key.t, next.t);
        continue;
      }
      lk.o = roundHandle(common.o);
      lk.i = roundHandle(common.i);
      if (opts.kind === 'spatial') {
        const dims = opts.spatialDims ?? 2;
        lk.to = round6All(pad(tangentOut(key), dims));
        lk.ti = round6All(pad(tangentIn(next), dims));
      }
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
