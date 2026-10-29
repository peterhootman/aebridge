// mergePathShapes (section 4, shared row): a port of penpot-exporter-figma-plugin's
// plugin-src/translators/vectors/mergePathShapes.ts (MPL-2.0, Kaleidos; ported, not copied, see NOTICE). Figma keeps each
// disjoint region of a flattened vector as its own path; sibling regions filled the same way can be one path under the
// NONZERO rule when every outline is oriented by its nesting depth: outermost outlines one way, the holes inside them the
// other, the islands inside those holes the first way again (winding-number parity), which is exactly the EVENODD region
// of the same outlines and the union of the separate regions.
//
// Each BezierPath is one subpath here (the IR's unit). The merge is refused (the paths come back unchanged, `merged: false`
// with the reason) when the outlines cross each other (NONZERO and EVENODD then differ), when the flattened outlines hold
// more than 2000 points (the quadratic crossing test), or when no outline encloses any area.
import type { BezierPath, Vec2 } from '../ir/types.ts';

export const MERGE_MAX_POINTS = 2000;
/** Points per cubic segment when an outline is flattened for the area, crossing and winding tests (penpot uses 8). */
const STEPS = 8;

export interface MergeResult {
  paths: BezierPath[];
  merged: boolean;
  reason?: 'crossing' | 'too-many-points' | 'no-area' | 'open-path' | 'empty';
}

/** The subpath flattened to a polygon (curves sampled STEPS times). */
export function flattenPath(p: BezierPath): Vec2[] {
  const n = p.v.length;
  const pts: Vec2[] = [];
  if (n === 0) return pts;
  pts.push([p.v[0]![0], p.v[0]![1]]);
  const segs = p.closed ? n : n - 1;
  for (let k = 0; k < segs; k++) {
    const p0 = p.v[k] as Vec2;
    const p3 = p.v[(k + 1) % n] as Vec2;
    const o = p.o[k] ?? [0, 0];
    const i = p.i[(k + 1) % n] ?? [0, 0];
    const curved = o[0] !== 0 || o[1] !== 0 || i[0] !== 0 || i[1] !== 0;
    if (!curved) {
      pts.push([p3[0], p3[1]]);
      continue;
    }
    const c1: Vec2 = [p0[0] + o[0], p0[1] + o[1]];
    const c2: Vec2 = [p3[0] + i[0], p3[1] + i[1]];
    for (let s = 1; s <= STEPS; s++) {
      const t = s / STEPS;
      const u = 1 - t;
      pts.push([u ** 3 * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * p3[0], u ** 3 * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * p3[1]]);
    }
  }
  const last = pts[pts.length - 1] as Vec2;
  if (pts.length > 1 && last[0] === pts[0]![0] && last[1] === pts[0]![1]) pts.pop();
  return pts;
}

/** Twice the signed area (shoelace); positive is clockwise on screen (y down). */
export function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let k = 0; k < poly.length; k++) {
    const [x1, y1] = poly[k] as Vec2;
    const [x2, y2] = poly[(k + 1) % poly.length] as Vec2;
    a += x1 * y2 - x2 * y1;
  }
  return a;
}

function cross(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** True when two edges of the polygons properly cross (adjacent edges of one polygon excluded). */
export function hasCrossings(polys: Vec2[][]): boolean {
  const edges: { a: Vec2; b: Vec2; poly: number; idx: number; count: number }[] = [];
  polys.forEach((poly, pi) => poly.forEach((a, idx) => edges.push({ a, b: poly[(idx + 1) % poly.length] as Vec2, poly: pi, idx, count: poly.length })));
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]!;
    for (let j = i + 1; j < edges.length; j++) {
      const f = edges[j]!;
      if (e.poly === f.poly && (Math.abs(e.idx - f.idx) === 1 || Math.abs(e.idx - f.idx) === e.count - 1)) continue;
      if (Math.max(e.a[0], e.b[0]) < Math.min(f.a[0], f.b[0]) || Math.max(f.a[0], f.b[0]) < Math.min(e.a[0], e.b[0])) continue;
      if (Math.max(e.a[1], e.b[1]) < Math.min(f.a[1], f.b[1]) || Math.max(f.a[1], f.b[1]) < Math.min(e.a[1], e.b[1])) continue;
      const ab1 = cross(e.a, e.b, f.a);
      const ab2 = cross(e.a, e.b, f.b);
      const ba1 = cross(f.a, f.b, e.a);
      const ba2 = cross(f.a, f.b, e.b);
      if (ab1 * ab2 < 0 && ba1 * ba2 < 0) return true;
    }
  }
  return false;
}

export function windingNumber(poly: Vec2[], p: Vec2): number {
  let w = 0;
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k] as Vec2;
    const b = poly[(k + 1) % poly.length] as Vec2;
    if (a[1] <= p[1] && b[1] > p[1] && cross(a, b, p) > 0) w++;
    if (a[1] > p[1] && b[1] <= p[1] && cross(a, b, p) < 0) w--;
  }
  return w;
}

/** The same outline drawn backwards: vertices reversed, in and out tangents swapped. */
export function reversePath(p: BezierPath): BezierPath {
  const n = p.v.length;
  if (n < 2) return { closed: p.closed, v: p.v.map((q) => [q[0], q[1]]), i: p.i.map((q) => [q[0], q[1]]), o: p.o.map((q) => [q[0], q[1]]) };
  const order = Array.from({ length: n }, (_, k) => n - 1 - k);
  return {
    closed: p.closed,
    v: order.map((k) => [(p.v[k] as Vec2)[0], (p.v[k] as Vec2)[1]]),
    i: order.map((k) => [(p.o[k] ?? [0, 0])[0], (p.o[k] ?? [0, 0])[1]]),
    o: order.map((k) => [(p.i[k] ?? [0, 0])[0], (p.i[k] ?? [0, 0])[1]]),
  };
}

/**
 * Orients every closed outline by its nesting depth so one NONZERO path draws what the separate regions (or the same
 * outlines under EVENODD) draw: depth 0 (outermost) clockwise, depth 1 counter-clockwise, and so on.
 */
export function mergePathShapesDetail(paths: BezierPath[]): MergeResult {
  if (paths.length === 0) return { paths, merged: false, reason: 'empty' };
  if (paths.some((p) => !p.closed)) return { paths, merged: false, reason: 'open-path' };
  const polys = paths.map(flattenPath);
  if (polys.reduce((n, p) => n + p.length, 0) > MERGE_MAX_POINTS) return { paths, merged: false, reason: 'too-many-points' };
  const areas = polys.map(signedArea);
  if (areas.every((a) => a === 0)) return { paths, merged: false, reason: 'no-area' };
  if (hasCrossings(polys)) return { paths, merged: false, reason: 'crossing' };
  const out = paths.map((p, k) => {
    const area = areas[k] as number;
    const probe = polys[k]?.[0];
    if (area === 0 || probe === undefined) return p;
    const depth = polys.filter((other, j) => j !== k && windingNumber(other, probe) !== 0).length;
    const want = depth % 2 === 0 ? 1 : -1;
    return Math.sign(area) === want ? p : reversePath(p);
  });
  return { paths: out, merged: true };
}

/** Section 4 contract: the outlines oriented for one NONZERO path, or the input unchanged when the merge is refused. */
export function mergePathShapes(paths: BezierPath[]): BezierPath[] {
  return mergePathShapesDetail(paths).paths;
}
