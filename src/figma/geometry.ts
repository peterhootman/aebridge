// Figma geometry to IR paths: SVG path strings (fillGeometry, strokeGeometry, vectorPaths; the same dialect in REST and in
// the Plugin API) to BezierPath subpaths with tangents relative to their vertices, plus the matrix, area and containment
// helpers the stroke masks (section 10.11) and the boolean operands need. Vertices are emitted in Figma's order (direction 1,
// decisions row Shape direction); the only rewrite is that a closing vertex identical to the first is folded into it, the
// way every SVG-to-shape converter closes a path.
import { SVGPathData } from 'svg-pathdata';
import type { BezierPath, Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';

const EPS = 1e-9;

/** Parse one SVG path string into its subpaths. Throws on text svg-pathdata cannot parse. */
export function parsePath(d: string): BezierPath[] {
  const data = new SVGPathData(d).toAbs().normalizeHVZ(false, true, true).normalizeST().qtToC().aToC();
  const out: BezierPath[] = [];
  const st: { cur: BezierPath | null; start: Vec2; pen: Vec2 } = { cur: null, start: [0, 0], pen: [0, 0] };
  const flush = (): void => {
    if (st.cur && st.cur.v.length > 0) out.push(st.cur);
    st.cur = null;
  };
  const current = (): BezierPath => {
    if (st.cur === null) st.cur = { closed: false, v: [st.pen], i: [[0, 0]], o: [[0, 0]] };
    return st.cur;
  };
  for (const c of data.commands) {
    if (c.type === SVGPathData.MOVE_TO) {
      flush();
      st.pen = [c.x, c.y];
      st.start = st.pen;
      current();
    } else if (c.type === SVGPathData.LINE_TO) {
      const path = current();
      st.pen = [c.x, c.y];
      path.v.push(st.pen);
      path.i.push([0, 0]);
      path.o.push([0, 0]);
    } else if (c.type === SVGPathData.CURVE_TO) {
      const path = current();
      const last = path.v.length - 1;
      const p0 = path.v[last] as Vec2;
      path.o[last] = [c.x1 - p0[0], c.y1 - p0[1]];
      st.pen = [c.x, c.y];
      path.v.push(st.pen);
      path.i.push([c.x2 - c.x, c.y2 - c.y]);
      path.o.push([0, 0]);
    } else if (c.type === SVGPathData.CLOSE_PATH) {
      if (st.cur !== null) {
        st.cur.closed = true;
        foldClosingVertex(st.cur);
        flush();
      }
      st.pen = st.start;
    } else {
      throw new Error(`unsupported path command ${c.type}`);
    }
  }
  flush();
  return out;
}

/** A closed path whose last vertex equals its first: the last vertex's in-tangent moves to the first and the vertex goes. */
function foldClosingVertex(path: BezierPath): void {
  const n = path.v.length;
  if (n < 3) return;
  const a = path.v[0] as Vec2;
  const b = path.v[n - 1] as Vec2;
  if (Math.abs(a[0] - b[0]) > EPS || Math.abs(a[1] - b[1]) > EPS) return;
  path.i[0] = path.i[n - 1] as Vec2;
  path.v.pop();
  path.i.pop();
  path.o.pop();
}

/** Apply a 2x3 matrix to a path (vertices transformed, tangents by the linear part). */
export function transformPath(path: BezierPath, m: Mat2x3): BezierPath {
  const lin = (p: Vec2): Vec2 => [m[0][0] * p[0] + m[0][1] * p[1], m[1][0] * p[0] + m[1][1] * p[1]];
  return {
    closed: path.closed,
    v: path.v.map((p) => [m[0][0] * p[0] + m[0][1] * p[1] + m[0][2], m[1][0] * p[0] + m[1][1] * p[1] + m[1][2]] as Vec2),
    i: path.i.map(lin),
    o: path.o.map(lin),
  };
}

export function scalePath(path: BezierPath, s: number): BezierPath {
  if (s === 1) return path;
  return transformPath(path, [[s, 0, 0], [0, s, 0]]);
}

/** Round every number to 1e-6 so float noise from matrix products never reaches a golden file. */
export function cleanPath(path: BezierPath): BezierPath {
  const r = (x: number): number => {
    const v = Math.round(x * 1e6) / 1e6;
    return Object.is(v, -0) ? 0 : v;
  };
  const rv = (p: Vec2): Vec2 => [r(p[0]), r(p[1])];
  return { closed: path.closed, v: path.v.map(rv), i: path.i.map(rv), o: path.o.map(rv) };
}

/** Axis-aligned rectangle path, clockwise from the top-left (the order Figma's rectangles use). */
export function rectPath(x: number, y: number, w: number, h: number): BezierPath {
  return {
    closed: true,
    v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
    i: [[0, 0], [0, 0], [0, 0], [0, 0]],
    o: [[0, 0], [0, 0], [0, 0], [0, 0]],
  };
}

/** Full ellipse inscribed in [0, w] x [0, h], four cubic quadrants starting at the right-hand point, clockwise. */
export function ellipsePath(w: number, h: number): BezierPath {
  const k = 0.5522847498;
  const rx = w / 2;
  const ry = h / 2;
  const cx = rx;
  const cy = ry;
  return {
    closed: true,
    v: [[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]],
    i: [[0, -k * ry], [k * rx, 0], [0, k * ry], [-k * rx, 0]],
    o: [[0, k * ry], [-k * rx, 0], [0, -k * ry], [k * rx, 0]],
  };
}

/** Exact extents of a path (tangent extrema included). */
export function pathExtent(paths: BezierPath[]): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (p: Vec2): void => {
    if (p[0] < x0) x0 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[0] > x1) x1 = p[0];
    if (p[1] > y1) y1 = p[1];
  };
  for (const path of paths) {
    const n = path.v.length;
    for (const p of path.v) add(p);
    const segs = path.closed ? n : n - 1;
    for (let k = 0; k < segs; k++) {
      const p0 = path.v[k] as Vec2;
      const p3 = path.v[(k + 1) % n] as Vec2;
      const o = path.o[k] as Vec2;
      const ii = path.i[(k + 1) % n] as Vec2;
      if (o[0] === 0 && o[1] === 0 && ii[0] === 0 && ii[1] === 0) continue;
      const p1: Vec2 = [p0[0] + o[0], p0[1] + o[1]];
      const p2: Vec2 = [p3[0] + ii[0], p3[1] + ii[1]];
      for (let s = 1; s < 32; s++) add(cubicAt(p0, p1, p2, p3, s / 32));
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

function cubicAt(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

/** The path as a polygon (each cubic sampled 16 times); used for area, winding and containment only. */
export function flatten(path: BezierPath, steps = 16): Vec2[] {
  const n = path.v.length;
  const pts: Vec2[] = [];
  const segs = path.closed ? n : n - 1;
  for (let k = 0; k < segs; k++) {
    const p0 = path.v[k] as Vec2;
    const p3 = path.v[(k + 1) % n] as Vec2;
    const o = path.o[k] as Vec2;
    const ii = path.i[(k + 1) % n] as Vec2;
    pts.push(p0);
    if (o[0] === 0 && o[1] === 0 && ii[0] === 0 && ii[1] === 0) continue;
    const p1: Vec2 = [p0[0] + o[0], p0[1] + o[1]];
    const p2: Vec2 = [p3[0] + ii[0], p3[1] + ii[1]];
    for (let s = 1; s < steps; s++) pts.push(cubicAt(p0, p1, p2, p3, s / steps));
  }
  if (!path.closed && n > 0) pts.push(path.v[n - 1] as Vec2);
  return pts;
}

/** Signed area of the polygon (positive = clockwise on a y-down canvas). */
export function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k] as Vec2;
    const q = poly[(k + 1) % poly.length] as Vec2;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

/** True when the two polygons' boundaries cross (overlapping subpaths make containment ambiguous). */
export function polygonsCross(a: Vec2[], b: Vec2[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i] as Vec2;
    const a1 = a[(i + 1) % a.length] as Vec2;
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a0, a1, b[j] as Vec2, b[(j + 1) % b.length] as Vec2)) return true;
    }
  }
  return false;
}

export function selfIntersects(a: Vec2[]): boolean {
  const n = a.length;
  for (let i = 0; i < n; i++) {
    const a0 = a[i] as Vec2;
    const a1 = a[(i + 1) % n] as Vec2;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(a0, a1, a[j] as Vec2, a[(j + 1) % n] as Vec2)) return true;
    }
  }
  return false;
}

/**
 * Containment structure of compound fill geometry (section 10.11): for each subpath its nesting depth, its container and
 * whether its winding opposes the container's; `ambiguous` when subpaths cross or self-intersect (the planner's fallback).
 */
export interface Containment {
  depth: number[];
  parent: number[];
  opposes: boolean[];
  ambiguous: boolean;
  area: number[];
}

export function containment(paths: BezierPath[]): Containment {
  const polys = paths.map((p) => flatten(p));
  const area = polys.map(signedArea);
  const n = paths.length;
  let ambiguous = false;
  for (let i = 0; i < n && !ambiguous; i++) {
    if (selfIntersects(polys[i] as Vec2[])) ambiguous = true;
    for (let j = i + 1; j < n && !ambiguous; j++) if (polygonsCross(polys[i] as Vec2[], polys[j] as Vec2[])) ambiguous = true;
  }
  // i is inside j when one of i's vertices is inside j and |area j| > |area i|
  const parent: number[] = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const probe = (polys[i] as Vec2[])[0];
    if (probe === undefined) continue;
    let best = -1;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      if (Math.abs(area[j] as number) <= Math.abs(area[i] as number)) continue;
      if (!pointInPolygon(probe, polys[j] as Vec2[])) continue;
      if (best === -1 || Math.abs(area[j] as number) < Math.abs(area[best] as number)) best = j;
    }
    parent[i] = best;
  }
  const depth = parent.map((_, i) => {
    let d = 0;
    let p = parent[i] as number;
    const seen = new Set<number>();
    while (p !== -1 && !seen.has(p)) {
      seen.add(p);
      d++;
      p = parent[p] as number;
    }
    return d;
  });
  const opposes = parent.map((p, i) => p !== -1 && Math.sign(area[i] as number) !== Math.sign(area[p] as number));
  return { depth, parent, opposes, ambiguous, area };
}

/** True when two vertex lists hold the same set of points (within 1e-6), the VECTOR reconciliation test of section 4. */
export function sameVertexSet(a: BezierPath[], b: BezierPath[]): boolean {
  const key = (p: Vec2): string => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
  const sa = new Set(a.flatMap((p) => p.v.map(key)));
  const sb = new Set(b.flatMap((p) => p.v.map(key)));
  if (sa.size === 0) return false;
  for (const k of sa) if (!sb.has(k)) return false;
  return true;
}

/** Max distance from each vertex of `a` to the nearest vertex of `b` and back (the SQUIRCLE_MISMATCH metric). */
export function vertexDistance(a: Vec2[], b: Vec2[]): number {
  const one = (xs: Vec2[], ys: Vec2[]): number => {
    let worst = 0;
    for (const p of xs) {
      let best = Infinity;
      for (const q of ys) best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
      worst = Math.max(worst, best);
    }
    return worst;
  };
  if (a.length === 0 || b.length === 0) return Infinity;
  return Math.max(one(a, b), one(b, a));
}
