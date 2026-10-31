// Path morph (section 7.4, rulings P2-11), owner motion-compile. morphPaths never touches a document: api.ts reads both paths,
// maps the target into the source layer's space, calls this and writes the two keys through keys.ts.
//
// One contour to one contour. The order is the spec's: flip the target when its winding differs, bring the shorter path up to the
// longer one's vertex count, then rotate the target's start. Subdividing never moves the curve: de Casteljau splits a cubic into
// two that trace it exactly, so the path with fewer vertices draws the same outline after the morph has its keys.
import type { BezierPath, Vec2 } from '../ir/types.ts';
import { cubicLength, cubicPoint } from '../shared/cubic.ts';
import { MotionError } from './errors.ts';
import type { MorphResult } from './types.ts';

export interface MorphOptions {
  correspondence: 'arclength' | 'index';
}

const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

interface Cubic {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
}

function segmentCount(p: BezierPath): number {
  return p.closed ? p.v.length : p.v.length - 1;
}

function segmentAt(p: BezierPath, j: number): Cubic {
  const k = (j + 1) % p.v.length;
  const p0 = p.v[j] as Vec2, p3 = p.v[k] as Vec2;
  return { p0, p1: add(p0, p.o[j] as Vec2), p2: add(p3, p.i[k] as Vec2), p3 };
}

function lengthOf(c: Cubic): number {
  return cubicLength(c.p0, c.p1, c.p2, c.p3);
}

/** The area the path encloses, read off its curves: a vertex polygon reads 0 for a two-vertex blob. */
function signedArea(p: BezierPath): number {
  const STEPS = 16;
  const points: Vec2[] = [];
  for (let j = 0; j < segmentCount(p); j += 1) {
    const c = segmentAt(p, j);
    for (let s = 0; s < STEPS; s += 1) points.push(cubicPoint(c.p0, c.p1, c.p2, c.p3, s / STEPS));
  }
  if (!p.closed) points.push(p.v[p.v.length - 1] as Vec2);
  let area = 0;
  points.forEach((a, n) => {
    const b = points[(n + 1) % points.length] as Vec2;
    area += a[0] * b[1] - b[0] * a[1];
  });
  return area / 2;
}

function reversed(p: BezierPath): BezierPath {
  return { closed: p.closed, v: p.v.slice().reverse(), i: p.o.slice().reverse(), o: p.i.slice().reverse() };
}

/** Each vertex's arc-length position, 0 to 1 along the path: the first is 0, and on an open path the last is 1. */
function fractions(p: BezierPath): number[] {
  const lengths: number[] = [];
  for (let j = 0; j < segmentCount(p); j += 1) lengths.push(lengthOf(segmentAt(p, j)));
  const total = lengths.reduce((s, l) => s + l, 0);
  const out: number[] = [0];
  let run = 0;
  for (let j = 1; j < p.v.length; j += 1) {
    run += lengths[j - 1] as number;
    out.push(total > 0 ? run / total : 0);
  }
  return out;
}

/** de Casteljau: splits segment j at parameter t, the new vertex at index j + 1. */
function split(p: BezierPath, j: number, t: number): void {
  const n = p.v.length;
  const k = (j + 1) % n;
  const { p0, p1, p2, p3 } = segmentAt(p, j);
  const q0 = lerp(p0, p1, t), q1 = lerp(p1, p2, t), q2 = lerp(p2, p3, t);
  const r0 = lerp(q0, q1, t), r1 = lerp(q1, q2, t);
  const s = lerp(r0, r1, t);
  p.o[j] = sub(q0, p0);
  p.i[k] = sub(q2, p3);
  p.v.splice(j + 1, 0, s);
  p.i.splice(j + 1, 0, sub(r0, s));
  p.o.splice(j + 1, 0, sub(r1, s));
}

/** The parameter at a distance along one cubic, from the same polyline cubicLength measures. */
function parameterAt(c: Cubic, distance: number): number {
  const STEPS = 200;
  let run = 0;
  let last = c.p0;
  for (let s = 1; s <= STEPS; s += 1) {
    const q = cubicPoint(c.p0, c.p1, c.p2, c.p3, s / STEPS);
    const step = Math.hypot(q[0] - last[0], q[1] - last[1]);
    if (run + step >= distance) return step > 0 ? (s - 1 + (distance - run) / step) / STEPS : (s - 1) / STEPS;
    run += step;
    last = q;
  }
  return 1;
}

/** Inserts a vertex at an arc-length fraction of the path. */
function insertAt(p: BezierPath, fraction: number): void {
  const lengths: number[] = [];
  for (let j = 0; j < segmentCount(p); j += 1) lengths.push(lengthOf(segmentAt(p, j)));
  const total = lengths.reduce((s, l) => s + l, 0);
  let want = fraction * total;
  let j = 0;
  while (j < lengths.length - 1 && want > (lengths[j] as number)) {
    want -= lengths[j] as number;
    j += 1;
  }
  split(p, j, parameterAt(segmentAt(p, j), want));
}

/** Step 3, 'arclength' (P2-11): the other path's vertex farthest from any vertex already here, n - m times, so the count lands. */
function matchArcLength(shorter: BezierPath, longer: BezierPath): void {
  const want = fractions(longer);
  const gap = (a: number, b: number): number => {
    const d = Math.abs(a - b);
    return shorter.closed ? Math.min(d, 1 - d) : d;
  };
  for (let added = shorter.v.length; added < longer.v.length; added += 1) {
    const have = fractions(shorter);
    let best = 0, widest = -1;
    want.forEach((f, q) => {
      const d = Math.min(...have.map((h) => gap(f, h)));
      // a tie is a tie up to the noise of summing 200-sample lengths, and it goes to the lowest index
      if (d > widest + 1e-9) {
        widest = d;
        best = q;
      }
    });
    insertAt(shorter, want[best] as number);
  }
}

/** Step 3, 'index': halves the longest segment, ties to the lowest index, until the counts match. */
function matchIndex(shorter: BezierPath, longer: BezierPath): void {
  while (shorter.v.length < longer.v.length) {
    let longest = 0, length = -1;
    for (let j = 0; j < segmentCount(shorter); j += 1) {
      const l = lengthOf(segmentAt(shorter, j));
      if (l > length) {
        length = l;
        longest = j;
      }
    }
    split(shorter, longest, 0.5);
  }
}

/** Step 4: the start of `b` that minimizes the summed squared vertex distance to `a`, ties to the smallest shift. */
function rotateTo(a: BezierPath, b: BezierPath): BezierPath {
  const n = b.v.length;
  let best = 0, least = Infinity;
  for (let r = 0; r < n; r += 1) {
    let sum = 0;
    for (let q = 0; q < n; q += 1) {
      const x = a.v[q] as Vec2, y = b.v[(q + r) % n] as Vec2;
      sum += (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2;
    }
    if (sum < least) {
      least = sum;
      best = r;
    }
  }
  const turn = <T>(list: T[]): T[] => [...list.slice(best), ...list.slice(0, best)];
  return { closed: b.closed, v: turn(b.v), i: turn(b.i), o: turn(b.o) };
}

function own(p: BezierPath): BezierPath {
  const copy = (list: Vec2[]): Vec2[] => list.map((q) => [q[0], q[1]]);
  return { closed: p.closed, v: copy(p.v), i: copy(p.i), o: copy(p.o) };
}

function clean(p: BezierPath): BezierPath {
  const zero = (x: number): number => (Object.is(x, -0) ? 0 : x);
  const fix = (list: Vec2[]): Vec2[] => list.map((q) => [zero(q[0]), zero(q[1])]);
  return { closed: p.closed, v: fix(p.v), i: fix(p.i), o: fix(p.o) };
}

export function morphPaths(source: BezierPath, target: BezierPath, o: MorphOptions): MorphResult<BezierPath> {
  if (source.closed !== target.closed) {
    throw new MotionError('MORPH_SUBPATH_MISMATCH', `a ${source.closed ? 'closed' : 'open'} path cannot morph to ${target.closed ? 'a closed' : 'an open'} one: a key cannot open or close a contour`);
  }
  if (source.v.length < 2 || target.v.length < 2) throw new MotionError('IR_PATH_TOO_SHORT', `a morph needs two vertices on both paths, got ${source.v.length} and ${target.v.length}`);
  const a = own(source);
  let b = own(target);
  if (signedArea(a) * signedArea(b) < 0) b = reversed(b);
  const [shorter, longer] = a.v.length < b.v.length ? [a, b] : [b, a];
  if (o.correspondence === 'index') matchIndex(shorter, longer);
  else matchArcLength(shorter, longer);
  if (a.closed) b = rotateTo(a, b);
  return { from: clean(a), to: clean(b) };
}
