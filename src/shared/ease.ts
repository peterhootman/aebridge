// Temporal ease math between cubic handles (Lottie o and i, the editable source) and After Effects
// speed and influence (the exact `ae` block). The forward direction (AE to handles) is Bodymovin's
// keyframeHelper.jsx; the inverse (handles to AE) is its importer, ImportFilesHelper.js. Units are
// the ones probe p04 measured on AE 26.5: OneD speed in value units per second, COLOR speed
// 255 x the RGBA delta norm per second, SHAPE linear speed 1 per segment, spatial speed in px per
// second along the Bodymovin 200-sample cubic length, influence within [0.1, 100].
import type { AeEase, Handle } from '../ir/types.ts';
import type { AeSegment, EaseKind, EaseValue, HandleSegment, HandleSegmentSide } from './types.ts';
import { cubicLength } from './cubic.ts';

// AE reports 16.666666666999998 on a default LINEAR key (measured p17 b_values; p04 rounded it to 16.667). 100 / 6 is written, and
// a LINEAR side compares at the readback tier, so the two need not be equal.
export const DEFAULT_INFLUENCE = 100 / 6;
export const MIN_INFLUENCE = 0.1;
export const MAX_INFLUENCE = 100;
// Handle x is kept inside [0.01, 0.99] on BEZIER keys so the influence lands within AE's range with
// a margin (1..99 percent) and no side ever asks for a zero-length or full-length tangent.
export const MIN_HANDLE_X = 0.01;
export const MAX_HANDLE_X = 0.99;
const ZERO_DELTA = 1e-7;    // Bodymovin: |delta| below this is replaced by 1 in the forward direction
const DIAGONAL_EPS = 1e-9;

export function round3(n: number): number;
export function round3(n: number[]): number[];
export function round3(n: number | number[]): number | number[] {
  if (Array.isArray(n)) return n.map((x) => round3(x));
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(x: number, lo: number, hi: number): number { return x < lo ? lo : x > hi ? hi : x; }

// Handle component k with lottie-web's fallback: a missing index falls back to [0].
export function handleAt(h: Handle, k: number): { x: number; y: number } {
  const x = Array.isArray(h.x) ? (h.x[k] ?? h.x[0] ?? 0) : h.x;
  const y = Array.isArray(h.y) ? (h.y[k] ?? h.y[0] ?? 0) : h.y;
  return { x, y };
}

function handleLength(h: Handle | undefined): number {
  if (!h) return 1;
  return Math.max(Array.isArray(h.x) ? h.x.length : 1, Array.isArray(h.y) ? h.y.length : 1);
}

// A handle on the diagonal (x == y in every dimension) encodes a linear tangent.
export function isDiagonal(h: Handle | undefined): boolean {
  if (!h) return true;
  const n = handleLength(h);
  for (let k = 0; k < n; k += 1) {
    const c = handleAt(h, k);
    if (Math.abs(c.x - c.y) > DIAGONAL_EPS) return false;
  }
  return true;
}

// A segment is LINEAR on both sides when both handles are absent or on the diagonal.
export function isLinearSegment(seg: HandleSegment): boolean {
  return isDiagonal(seg.easeOut) && isDiagonal(seg.easeIn);
}

function numbers(v: EaseValue): number[] {
  if (typeof v === 'number') return [v];
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? x : 0));
  return [];
}

// Per-dimension delta of a segment in AE speed units (COLOR: one scalar, 255 x the RGBA norm).
export function segmentDelta(seg: { from: EaseValue; to: EaseValue }, kind: EaseKind, k: number): number {
  const from = numbers(seg.from), to = numbers(seg.to);
  if (kind === 'color') {
    let sum = 0;
    const n = Math.max(from.length, to.length);
    for (let i = 0; i < n; i += 1) sum += ((to[i] ?? 0) - (from[i] ?? 0)) ** 2;
    return 255 * Math.sqrt(sum);
  }
  return (to[k] ?? 0) - (from[k] ?? 0);
}

// The Bodymovin cubic length of a spatial segment (zero tangents when none are given).
export function spatialLength(seg: { from: EaseValue; to: EaseValue; tanOut?: number[] | undefined; tanIn?: number[] | undefined }): number {
  const p0 = numbers(seg.from), p3 = numbers(seg.to);
  const dims = Math.max(p0.length, p3.length);
  const p1: number[] = [], p2: number[] = [];
  for (let i = 0; i < dims; i += 1) {
    p1.push((p0[i] ?? 0) + (seg.tanOut?.[i] ?? 0));
    p2.push((p3[i] ?? 0) + (seg.tanIn?.[i] ?? 0));
  }
  return cubicLength(p0, p1, p2, p3);
}

// Average speed of the segment per ease entry, what AE reports on a LINEAR side.
export function averageSpeed(seg: HandleSegment, kind: EaseKind, k: number): number {
  if (kind === 'shape') return 1;
  if (seg.dur <= 0) return 0;
  if (kind === 'spatial') return spatialLength(seg) / seg.dur;
  return segmentDelta(seg, kind, k) / seg.dur;
}

export function defaultEase(arity: number, speed: number = 0): AeEase[] {
  const out: AeEase[] = [];
  for (let k = 0; k < arity; k += 1) out.push({ speed, influence: DEFAULT_INFLUENCE });
  return out;
}

// Handles to AE speed and influence for one side of a segment (the Bodymovin importer, inverse of
// keyframeHelper.jsx). Returns `arity` entries. A LINEAR segment (both handles absent or diagonal)
// returns what AE reports for a linear key: the average speed with influence 100 / 6. On a BEZIER
// segment a missing handle is taken at the diagonal default (1/6 out, 5/6 in), handle x is clamped to
// [0.01, 0.99], influence to [0.1, 100], a zero delta yields speed 0, and spatial speeds are never
// negative (AE clamps them to 0).
export function handlesToAe(seg: HandleSegmentSide, arity: number, kind: EaseKind): AeEase[] {
  const out: AeEase[] = [];
  if (isLinearSegment(seg)) {
    for (let k = 0; k < arity; k += 1) {
      const speed = kind === 'spatial' ? Math.max(0, averageSpeed(seg, kind, k)) : averageSpeed(seg, kind, k);
      out.push({ speed, influence: DEFAULT_INFLUENCE });
    }
    return out;
  }
  const dur = seg.dur;
  const handle = seg.side === 'out' ? seg.easeOut : seg.easeIn;
  const length = kind === 'spatial' ? spatialLength(seg) : 0;
  for (let k = 0; k < arity; k += 1) {
    const c = handle ? handleAt(handle, k) : (seg.side === 'out' ? { x: 1 / 6, y: 1 / 6 } : { x: 5 / 6, y: 5 / 6 });
    const x = clamp(c.x, MIN_HANDLE_X, MAX_HANDLE_X);
    const y = c.y;
    // Fraction of the segment the tangent covers (out: x, in: 1 - x) and its value fraction.
    const fx = seg.side === 'out' ? x : 1 - x;
    const fy = seg.side === 'out' ? y : 1 - y;
    let speed: number;
    if (kind === 'shape') {
      speed = fy / fx;
    } else if (kind === 'spatial') {
      speed = length === 0 || dur <= 0 ? 0 : (fy * length) / (fx * dur);
      if (speed < 0) speed = 0;
    } else {
      const d = segmentDelta(seg, kind, k);
      speed = d === 0 || dur <= 0 ? 0 : (fy * d) / (fx * dur);
    }
    out.push({ speed, influence: clamp(fx * 100, MIN_INFLUENCE, MAX_INFLUENCE) });
  }
  return out;
}

// AE speed and influence to handles, exactly Bodymovin's keyframeHelper.jsx (without its 3-decimal
// rounding; use round3 when emitting Lottie). Spatial and shape segments yield scalar handles,
// OneD, multi-dimensional and COLOR segments per-dimension arrays with one entry per ease. A HOLD
// out side returns the linear pair with hold: true.
export function aeToHandles(seg: AeSegment): { out: Handle; in: Handle; hold: boolean } {
  if (seg.interpOut === 'HOLD') return { out: { x: 0, y: 0 }, in: { x: 1, y: 1 }, hold: true };
  const linear = seg.interpOut === 'LINEAR' && seg.interpIn === 'LINEAR';
  const dur = seg.dur;
  const first = (eases: AeEase[]): AeEase => eases[0] ?? { speed: 0, influence: DEFAULT_INFLUENCE };
  if (seg.kind === 'spatial' || seg.kind === 'shape') {
    const eo = first(seg.easeOut), ei = first(seg.easeIn);
    let infOut = eo.influence, infIn = ei.influence;
    let avg: number;
    if (seg.kind === 'spatial') {
      const length = spatialLength(seg);
      avg = dur > 0 ? length / dur : 0;
      if (length !== 0 && dur > 0) {
        // Pre-clamp the influence so y never exceeds 1 (AE allows the overflow, Lottie does not).
        if (eo.speed > 0) infOut = Math.min((100 * length) / (eo.speed * dur), infOut);
        if (ei.speed > 0) infIn = Math.min((100 * length) / (ei.speed * dur), infIn);
      }
    } else {
      avg = 1;
      if (eo.speed > 0) infOut = Math.min(100 / eo.speed, infOut);
      if (ei.speed > 0) infIn = Math.min(100 / ei.speed, infIn);
    }
    const ox = infOut / 100, ix = 1 - infIn / 100;
    let oy: number, iy: number;
    if (avg === 0 || linear) { oy = ox; iy = ix; } else {
      oy = (eo.speed / avg) * (infOut / 100);
      iy = 1 - (ei.speed / avg) * (infIn / 100);
    }
    return { out: { x: ox, y: oy }, in: { x: ix, y: iy }, hold: false };
  }
  const n = Math.max(seg.easeOut.length, seg.easeIn.length, 1);
  const ox: number[] = [], oy: number[] = [], ix: number[] = [], iy: number[] = [];
  for (let k = 0; k < n; k += 1) {
    const eo = seg.easeOut[k] ?? first(seg.easeOut);
    const ei = seg.easeIn[k] ?? first(seg.easeIn);
    const x0 = eo.influence / 100, x1 = 1 - ei.influence / 100;
    ox.push(x0); ix.push(x1);
    if (linear) { oy.push(x0); iy.push(x1); continue; }
    let yNormal = segmentDelta(seg, seg.kind, k);
    if (Math.abs(yNormal) < ZERO_DELTA) yNormal = 1;
    const bezierY = (eo.speed * eo.influence) / 100;
    const bezierInY = (ei.speed * ei.influence) / 100;
    oy.push((bezierY * dur) / yNormal);
    iy.push(1 - (bezierInY * dur) / yNormal);
  }
  return { out: { x: ox, y: oy }, in: { x: ix, y: iy }, hold: false };
}
