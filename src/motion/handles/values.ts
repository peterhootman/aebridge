// Script values to IR values: what every handle checks before a number, a vector or a path reaches keys.ts. The boundary
// (boundary.ts) has already copied a value into the host realm; these functions only decide whether it is the right shape.
import type { BezierPath, Vec2 } from '../../ir/types.ts';
import { MotionError } from '../errors.ts';
import { closestName } from '../selectors.ts';

export function invalid(message: string): MotionError {
  return new MotionError('MOTION_SCRIPT_INVALID', message);
}

export function notAnimatable(message: string): MotionError {
  return new MotionError('PROPERTY_NOT_ANIMATABLE', message);
}

/**
 * An option object is as strict as an API object (7.2): a script is never type-checked, and a name no verb reads would otherwise
 * pass in silence, so `easing:` would be a straight line and `frmo:` a spring from the wrong value.
 */
export function checkOptions(o: unknown, known: readonly string[], what: string): void {
  if (o === undefined) return;
  if (o === null || typeof o !== 'object') throw invalid(`${what} takes an options object, got ${show(o)}`);
  for (const name of Object.keys(o)) {
    if (known.includes(name)) continue;
    // `easing` is three edits from `ease`, which is as far as a name goes, and the likeliest slip of all
    const near = closestName(name, known) ?? known.find((k) => name.toLowerCase().startsWith(k.slice(0, 3).toLowerCase())) ?? null;
    throw invalid(`${what} has no option ${JSON.stringify(name)}.${near === null ? '' : ` Did you mean ${near}?`} It takes ${known.join(', ')}`);
  }
}

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function num(v: unknown, what: string): number {
  if (!isFiniteNumber(v)) throw invalid(`${what} must be a finite number, got ${show(v)}`);
  return v;
}

export function vec2(v: unknown, what: string): Vec2 {
  if (!Array.isArray(v) || v.length !== 2 || !isFiniteNumber(v[0]) || !isFiniteNumber(v[1])) {
    throw invalid(`${what} must be a two-number array, got ${show(v)}`);
  }
  return [v[0], v[1]];
}

/** A required frame option: `undefined is not a frame` would not say which option is missing. */
export function required<T>(v: T | undefined, option: string, verb: string): T {
  if (v === undefined) throw new MotionError('MOTION_FRAME_NOT_INTEGER', `${verb} needs ${option}: the frame it starts on, as an integer or a time string such as '500ms'`);
  return v;
}

/** Corner radii: one number for all four, or [tl, tr, br, bl]. */
export function radii(v: unknown, what: string): [number, number, number, number] {
  if (isFiniteNumber(v)) return [v, v, v, v];
  if (Array.isArray(v) && v.length === 4 && v.every(isFiniteNumber)) return [v[0], v[1], v[2], v[3]] as [number, number, number, number];
  throw invalid(`${what} must be a number or [tl, tr, br, bl], got ${show(v)}`);
}

export function bezier(v: unknown, what: string): BezierPath {
  const p = v as Partial<BezierPath> | null;
  const list = (a: unknown): a is Vec2[] => Array.isArray(a) && a.every((q) => Array.isArray(q) && q.length === 2 && q.every(isFiniteNumber));
  if (p === null || typeof p !== 'object' || typeof p.closed !== 'boolean' || !list(p.v) || !list(p.i) || !list(p.o) || p.v.length !== p.i.length || p.v.length !== p.o.length) {
    throw invalid(`${what} must be a BezierPath { closed, v, i, o } with equal lengths, got ${show(v)}. Make one from SVG path data with path('M0 0 L10 0 ...'), imported from 'aeb/motion'`);
  }
  return { closed: p.closed, v: p.v.map((q) => [q[0], q[1]]), i: p.i.map((q) => [q[0], q[1]]), o: p.o.map((q) => [q[0], q[1]]) };
}

/** A short rendering of a script value for an error message. */
export function show(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'function') return 'a function';
  try {
    const s = JSON.stringify(v);
    return s === undefined ? String(v) : s.length > 60 ? `${s.slice(0, 57)}...` : s;
  } catch {
    return String(v);
  }
}
