// Geometry for the plan rules: 2x3 matrices, parametric shapes as Bezier paths, the layer-space fill geometry of a shape
// layer, polygon flattening, and the compound mask synthesis of section 10.11.
//
// Mask synthesis (10.11). A shape layer's masks live in the shape's own space (measured, probe p12: the mask with the
// identical vertex list clipped the stroke to its inner half), so every mask path here is the fill path in layer space.
//   INSIDE: one mask per subpath, sorted by containment depth (outermost first). A subpath whose interior is filled becomes
//     ADD, one whose interior is empty becomes SUBTRACT. EVENODD: filled when the depth is even. NONZERO: the winding
//     number inside the subpath (its own direction plus every ancestor's) is non-zero, so a hole whose winding opposes its
//     container is SUBTRACT and a same-direction nested subpath is a redundant ADD. Processing outermost first makes the
//     ADD/SUBTRACT sequence exact for any proper nesting.
//   OUTSIDE (the complement, on a stroke-only helper): exactly one outermost subpath, ADD inverted (the region outside its
//     edge), and its holes ADD (the hole interiors). Any other topology (two outer subpaths, an island inside a hole) has no
//     ADD-only form: two inverted ADDs union to the whole plane, and lint (IR_MASK_MODES) admits only ADD on a helper, so
//     those fall back to the matte construction (STROKE_MASK_COMPOUND).
//   Ambiguous containment (a subpath crossing or touching itself or another subpath) returns null; the caller falls back to
//   a duplicated fill layer used as a track matte (STROKE_MASK_COMPOUND).

import type { Animated, BezierPath, Mask, ShapeGroup, ShapeItem, Vec2 } from '../ir/types.ts';
import { firstValue, isKeyed, mapAnimated } from './util.ts';

/** [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export type Mat = [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
export const KAPPA = 0.5522847498307936;

export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function apply(m: Mat, p: Vec2): Vec2 {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

export function applyVec(m: Mat, v: Vec2): Vec2 {
  return [m[0] * v[0] + m[2] * v[1], m[1] * v[0] + m[3] * v[1]];
}

export function invert(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) throw new Error('plan: singular matrix');
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** T(position) R(rotation) S(scale / 100) T(-anchor): local to parent, the AE layer and shape-group order. */
export function fromTransform(t: { anchor: Vec2; position: Vec2; scale: Vec2; rotation: number }): Mat {
  const rad = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = t.scale[0] / 100;
  const sy = t.scale[1] / 100;
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;
  return [a, b, c, d, t.position[0] - (a * t.anchor[0] + c * t.anchor[1]), t.position[1] - (b * t.anchor[0] + d * t.anchor[1])];
}

export function isTranslation(m: Mat, eps = 1e-9): boolean {
  return Math.abs(m[0] - 1) < eps && Math.abs(m[1]) < eps && Math.abs(m[2]) < eps && Math.abs(m[3] - 1) < eps;
}

export function transformPath(path: BezierPath, m: Mat): BezierPath {
  return {
    closed: path.closed,
    v: path.v.map((p) => apply(m, p)),
    i: path.i.map((p) => applyVec(m, p)),
    o: path.o.map((p) => applyVec(m, p)),
  };
}

// ------------------------------------------------------------------------------------------- parametric shapes

/** A rectangle centred on c, AE Rect semantics: roundness clamped to half the shorter side. Starts at the top-left corner, clockwise. */
export function rectPath(c: Vec2, size: Vec2, roundness = 0): BezierPath {
  const w = Math.abs(size[0]);
  const h = Math.abs(size[1]);
  const r = Math.max(0, Math.min(roundness, w / 2, h / 2));
  return roundRectPath(c[0] - w / 2, c[1] - h / 2, w, h, [r, r, r, r]);
}

/** A rectangle with per-corner radii [tl, tr, br, bl], each clamped to half the shorter side; clockwise from the top edge. */
export function roundRectPath(x: number, y: number, w: number, h: number, radii: [number, number, number, number]): BezierPath {
  const lim = Math.min(w, h) / 2;
  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, Math.min(r, lim))) as [number, number, number, number];
  const v: Vec2[] = [];
  const i: Vec2[] = [];
  const o: Vec2[] = [];
  const corner = (p0: Vec2, p1: Vec2, h0: Vec2, h1: Vec2, r: number): void => {
    // p0 ends the incoming edge, p1 starts the outgoing one; h0 and h1 are the unit directions of the arc tangents
    if (r <= 0) {
      v.push(p0);
      i.push([0, 0]);
      o.push([0, 0]);
      return;
    }
    v.push(p0);
    i.push([0, 0]);
    o.push([h0[0] * r * KAPPA, h0[1] * r * KAPPA]);
    v.push(p1);
    i.push([-h1[0] * r * KAPPA, -h1[1] * r * KAPPA]);
    o.push([0, 0]);
  };
  corner([x + w - tr, y], [x + w, y + tr], [1, 0], [0, 1], tr);
  corner([x + w, y + h - br], [x + w - br, y + h], [0, 1], [-1, 0], br);
  corner([x + bl, y + h], [x, y + h - bl], [-1, 0], [0, -1], bl);
  corner([x, y + tl], [x + tl, y], [0, -1], [1, 0], tl);
  return { closed: true, v, i, o };
}

export function ellipsePath(c: Vec2, size: Vec2): BezierPath {
  const rx = Math.abs(size[0]) / 2;
  const ry = Math.abs(size[1]) / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    closed: true,
    v: [
      [c[0], c[1] - ry],
      [c[0] + rx, c[1]],
      [c[0], c[1] + ry],
      [c[0] - rx, c[1]],
    ],
    i: [
      [-kx, 0],
      [0, -ky],
      [kx, 0],
      [0, ky],
    ],
    o: [
      [kx, 0],
      [0, ky],
      [-kx, 0],
      [0, -ky],
    ],
  };
}

export function pathBounds(paths: BezierPath[]): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of paths) {
    for (const q of flatten(p)) {
      x0 = Math.min(x0, q[0]);
      y0 = Math.min(y0, q[1]);
      x1 = Math.max(x1, q[0]);
      y1 = Math.max(y1, q[1]);
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

// ------------------------------------------------------------------------------------------- shape geometry

/** One subpath of a layer's fill geometry: its track in layer space and its frame-0 value. */
export interface SubPath {
  track: Animated<BezierPath>;
  path: BezierPath;
}

export interface FillGeometry {
  subpaths: SubPath[];
  fillRule: 1 | 2; // 1 NONZERO, 2 EVENODD
  open: boolean; // an open subpath: the stroke cannot be aligned (STROKE_ALIGN_CENTERED)
  complex: boolean; // merge, trim, offset, repeater, round corners or polystar items: the paths are not the fill region
  staticOnly: boolean; // a parametric item or group transform is keyed: the mask was built from frame 0 (STROKE_MASK_STATIC)
}

const COMPLEX = new Set<ShapeItem['kind']>(['merge', 'trim', 'offset', 'repeater', 'roundCorners', 'polystar']);

export function groupMatrix(g: ShapeGroup): { m: Mat; keyed: boolean } {
  const t = g.transform;
  const keyed = isKeyed(t.anchor) || isKeyed(t.position) || isKeyed(t.scale) || isKeyed(t.rotation) || isKeyed(t.skew);
  const m = fromTransform({ anchor: firstValue(t.anchor), position: firstValue(t.position), scale: firstValue(t.scale), rotation: firstValue(t.rotation) });
  const skew = firstValue(t.skew);
  if (Math.abs(skew) > 1e-9) {
    // AE shape skew: a shear along the skew axis between scale and rotation; folded in for the static geometry only
    const ax = (firstValue(t.skewAxis) * Math.PI) / 180;
    const sh = Math.tan((-skew * Math.PI) / 180);
    const rot: Mat = [Math.cos(ax), Math.sin(ax), -Math.sin(ax), Math.cos(ax), 0, 0];
    const unrot: Mat = [Math.cos(ax), -Math.sin(ax), Math.sin(ax), Math.cos(ax), 0, 0];
    const shear: Mat = [1, 0, sh, 1, 0, 0];
    const anchor = firstValue(t.anchor);
    const pos = firstValue(t.position);
    const sc = firstValue(t.scale);
    const r = (firstValue(t.rotation) * Math.PI) / 180;
    const R: Mat = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
    const S: Mat = [sc[0] / 100, 0, 0, sc[1] / 100, 0, 0];
    return { m: mul([1, 0, 0, 1, pos[0], pos[1]], mul(R, mul(mul(rot, mul(shear, unrot)), mul(S, [1, 0, 0, 1, -anchor[0], -anchor[1]])))), keyed: true };
  }
  return { m, keyed };
}

function isPaint(item: ShapeItem): boolean {
  return item.kind === 'fill' || item.kind === 'gradientFill' || item.kind === 'stroke' || item.kind === 'gradientStroke';
}

/**
 * The fill geometry the strokes of a shape layer outline, in layer space: the path items of every group that directly holds
 * an enabled stroke (with nested groups, through their transforms), or of the top level when strokes sit there. Groups
 * without strokes are left out so the elliptical-gradient construction of 10.12 (a pre-transformed duplicate path in a
 * nested fill group) is not counted twice.
 */
export function strokeGeometry(contents: ShapeItem[]): FillGeometry {
  const out: FillGeometry = { subpaths: [], fillRule: 1, open: false, complex: false, staticOnly: false };
  const visit = (items: ShapeItem[], m: Mat, keyed: boolean, collect: boolean): void => {
    const here = collect || items.some((it) => it.enabled !== false && (it.kind === 'stroke' || it.kind === 'gradientStroke'));
    for (const item of items) {
      if (item.enabled === false) continue;
      if (item.kind === 'group') {
        const gm = groupMatrix(item);
        visit(item.items, mul(m, gm.m), keyed || gm.keyed, here);
        continue;
      }
      if (!here) continue;
      if (COMPLEX.has(item.kind)) out.complex = true;
      if ((item.kind === 'fill' || item.kind === 'gradientFill') && item.fillRule === 2) out.fillRule = 2;
      collectPath(item, m, keyed, out);
    }
  };
  visit(contents, IDENTITY, false, false);
  return out;
}

/** Every path-like item of the contents in layer space (used for crops, mattes and per-side borders). */
export function allGeometry(contents: ShapeItem[]): FillGeometry {
  const out: FillGeometry = { subpaths: [], fillRule: 1, open: false, complex: false, staticOnly: false };
  const visit = (items: ShapeItem[], m: Mat, keyed: boolean): void => {
    for (const item of items) {
      if (item.enabled === false) continue;
      if (item.kind === 'group') {
        const gm = groupMatrix(item);
        visit(item.items, mul(m, gm.m), keyed || gm.keyed);
        continue;
      }
      if (COMPLEX.has(item.kind)) out.complex = true;
      if ((item.kind === 'fill' || item.kind === 'gradientFill') && item.fillRule === 2) out.fillRule = 2;
      collectPath(item, m, keyed, out);
    }
  };
  visit(contents, IDENTITY, false);
  return out;
}

function collectPath(item: ShapeItem, m: Mat, keyed: boolean, out: FillGeometry): void {
  if (item.kind === 'path') {
    const first = firstValue(item.path);
    if (!first.closed) out.open = true;
    if (keyed && isKeyed(item.path)) out.staticOnly = true;
    const track = keyed ? ({ k: transformPath(first, m) } as Animated<BezierPath>) : mapAnimated(item.path, (p) => transformPath(p, m));
    if (keyed) out.staticOnly = out.staticOnly || isKeyed(item.path);
    out.subpaths.push({ track, path: transformPath(first, m) });
  } else if (item.kind === 'rect') {
    if (isKeyed(item.size) || isKeyed(item.position) || isKeyed(item.roundness) || keyed) out.staticOnly = true;
    const p = transformPath(rectPath(firstValue(item.position), firstValue(item.size), firstValue(item.roundness)), m);
    out.subpaths.push({ track: { k: p }, path: p });
  } else if (item.kind === 'ellipse') {
    if (isKeyed(item.size) || isKeyed(item.position) || keyed) out.staticOnly = true;
    const p = transformPath(ellipsePath(firstValue(item.position), firstValue(item.size)), m);
    out.subpaths.push({ track: { k: p }, path: p });
  }
}

export function hasPaintItems(contents: ShapeItem[]): boolean {
  return contents.some((it) => it.enabled !== false && (isPaint(it) || (it.kind === 'group' && hasPaintItems(it.items))));
}

// ------------------------------------------------------------------------------------------- polygons

/** The path as a polygon: straight segments kept as one edge, curved ones sampled; consecutive duplicates removed. */
export function flatten(path: BezierPath, samples = 12): Vec2[] {
  const n = path.v.length;
  const pts: Vec2[] = [];
  const push = (p: Vec2): void => {
    const last = pts[pts.length - 1];
    if (last === undefined || Math.abs(last[0] - p[0]) > 1e-9 || Math.abs(last[1] - p[1]) > 1e-9) pts.push(p);
  };
  if (n === 0) return pts;
  const segments = path.closed ? n : n - 1;
  push(path.v[0] as Vec2);
  for (let j = 0; j < segments; j++) {
    const k = (j + 1) % n;
    const p0 = path.v[j] as Vec2;
    const p3 = path.v[k] as Vec2;
    const o = path.o[j] ?? [0, 0];
    const i = path.i[k] ?? [0, 0];
    const straight = Math.abs(o[0]) < 1e-12 && Math.abs(o[1]) < 1e-12 && Math.abs(i[0]) < 1e-12 && Math.abs(i[1]) < 1e-12;
    if (straight) {
      push(p3);
      continue;
    }
    const p1: Vec2 = [p0[0] + o[0], p0[1] + o[1]];
    const p2: Vec2 = [p3[0] + i[0], p3[1] + i[1]];
    for (let s = 1; s <= samples; s++) {
      const t = s / samples;
      const u = 1 - t;
      push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ]);
    }
  }
  // a closed path whose last point repeats the first (Figma's duplicate closing vertex)
  if (path.closed && pts.length > 1) {
    const a = pts[0] as Vec2;
    const b = pts[pts.length - 1] as Vec2;
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) pts.pop();
  }
  return pts;
}

/** Shoelace area; positive for a clockwise loop in y-down coordinates. */
export function signedArea(poly: Vec2[]): number {
  let s = 0;
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k] as Vec2;
    const b = poly[(k + 1) % poly.length] as Vec2;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
    const a = poly[k] as Vec2;
    const b = poly[j] as Vec2;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

interface Seg {
  poly: number;
  idx: number;
  a: Vec2;
  b: Vec2;
  minX: number;
  maxX: number;
}

function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: Vec2, b: Vec2, p: Vec2, eps: number): boolean {
  return Math.min(a[0], b[0]) - eps <= p[0] && p[0] <= Math.max(a[0], b[0]) + eps && Math.min(a[1], b[1]) - eps <= p[1] && p[1] <= Math.max(a[1], b[1]) + eps;
}

/** True when two segments cross or touch (collinear overlap included). */
function segmentsMeet(s: Seg, t: Seg, eps: number): boolean {
  const o1 = orient(s.a, s.b, t.a);
  const o2 = orient(s.a, s.b, t.b);
  const o3 = orient(t.a, t.b, s.a);
  const o4 = orient(t.a, t.b, s.b);
  const z = (v: number): number => (Math.abs(v) < eps ? 0 : Math.sign(v));
  const d1 = z(o1);
  const d2 = z(o2);
  const d3 = z(o3);
  const d4 = z(o4);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  if (d1 === 0 && onSegment(s.a, s.b, t.a, 1e-9)) return true;
  if (d2 === 0 && onSegment(s.a, s.b, t.b, 1e-9)) return true;
  if (d3 === 0 && onSegment(t.a, t.b, s.a, 1e-9)) return true;
  if (d4 === 0 && onSegment(t.a, t.b, s.b, 1e-9)) return true;
  return false;
}

/** True when any subpath crosses or touches itself or another subpath (adjacent edges of one loop excepted). */
export function anyIntersection(polys: Vec2[][]): boolean {
  const segs: Seg[] = [];
  let scale = 1;
  polys.forEach((poly, pi) => {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k] as Vec2;
      const b = poly[(k + 1) % poly.length] as Vec2;
      scale = Math.max(scale, Math.abs(a[0]), Math.abs(a[1]));
      segs.push({ poly: pi, idx: k, a, b, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]) });
    }
  });
  const eps = 1e-9 * scale * scale;
  segs.sort((s, t) => s.minX - t.minX);
  for (let x = 0; x < segs.length; x++) {
    const s = segs[x] as Seg;
    for (let y = x + 1; y < segs.length; y++) {
      const t = segs[y] as Seg;
      if (t.minX > s.maxX + 1e-9) break;
      if (Math.max(s.a[1], s.b[1]) < Math.min(t.a[1], t.b[1]) - 1e-9 || Math.max(t.a[1], t.b[1]) < Math.min(s.a[1], s.b[1]) - 1e-9) continue;
      if (s.poly === t.poly) {
        const n = (polys[s.poly] as Vec2[]).length;
        const diff = Math.abs(s.idx - t.idx);
        if (diff === 1 || diff === n - 1 || diff === 0) continue; // edges sharing a vertex
      }
      if (segmentsMeet(s, t, eps)) return true;
    }
  }
  return false;
}

export interface Nesting {
  depth: number[];
  parent: number[]; // -1 for an outermost subpath
  winding: number[]; // +1 or -1 by signed area
}

/** Containment depth and parent of each polygon; assumes no intersections (check anyIntersection first). */
export function nesting(polys: Vec2[][]): Nesting {
  const n = polys.length;
  const contains: boolean[][] = polys.map(() => new Array<boolean>(n).fill(false));
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      if (a === b) continue;
      const pa = polys[a] as Vec2[];
      const pb = polys[b] as Vec2[];
      (contains[a] as boolean[])[b] = pointInPolygon(pb[0] as Vec2, pa);
    }
  }
  const depth = polys.map((_, b) => polys.reduce((acc, _p, a) => acc + ((contains[a] as boolean[])[b] ? 1 : 0), 0));
  const parent = polys.map((_, b) => {
    let best = -1;
    for (let a = 0; a < n; a++) if ((contains[a] as boolean[])[b] && (best === -1 || (depth[a] as number) > (depth[best] as number))) best = a;
    return best;
  });
  const winding = polys.map((p) => (signedArea(p) >= 0 ? 1 : -1));
  return { depth, parent, winding };
}

function filledInside(k: number, nest: Nesting, rule: 1 | 2): boolean {
  if (rule === 2) return (nest.depth[k] as number) % 2 === 0;
  let wn = 0;
  for (let a = k; a !== -1; a = nest.parent[a] as number) wn += nest.winding[a] as number;
  return wn !== 0;
}

function mask(id: string, name: string, track: Animated<BezierPath>, mode: 'ADD' | 'SUBTRACT', inverted: boolean): Mask {
  return {
    id,
    name,
    mode,
    inverted,
    path: track,
    opacity: { k: 100 },
    feather: { k: [0, 0] },
    expansion: { k: 0 },
    derivedFrom: 'fillGeometry',
  };
}

interface Analysed {
  order: number[];
  nest: Nesting;
}

function analyse(subpaths: SubPath[]): Analysed | null {
  const usable: number[] = [];
  const polys: Vec2[][] = [];
  subpaths.forEach((s, k) => {
    const poly = flatten(s.path);
    if (poly.length >= 3 && Math.abs(signedArea(poly)) > 1e-9) {
      usable.push(k);
      polys.push(poly);
    }
  });
  if (polys.length === 0) return null;
  if (anyIntersection(polys)) return null;
  const nest = nesting(polys);
  const order = polys.map((_, k) => k).sort((x, y) => (nest.depth[x] as number) - (nest.depth[y] as number) || x - y);
  // map back to subpath indexes through `usable`
  return { order: order.map((k) => usable[k] as number), nest: remap(nest, usable, subpaths.length) };
}

function remap(nest: Nesting, usable: number[], total: number): Nesting {
  const depth = new Array<number>(total).fill(0);
  const parent = new Array<number>(total).fill(-1);
  const winding = new Array<number>(total).fill(1);
  usable.forEach((orig, k) => {
    depth[orig] = nest.depth[k] as number;
    const p = nest.parent[k] as number;
    parent[orig] = p === -1 ? -1 : (usable[p] as number);
    winding[orig] = nest.winding[k] as number;
  });
  return { depth, parent, winding };
}

/** The INSIDE clip of 10.11 as a mask list (outermost first), or null when containment is ambiguous. */
export function insideMasks(geom: FillGeometry, idPrefix: string): Mask[] | null {
  const a = analyse(geom.subpaths);
  if (a === null) return null;
  return a.order.map((k, n) => {
    const sub = geom.subpaths[k] as SubPath;
    return mask(`${idPrefix}${n + 1}`, `Fill clip ${n + 1}`, sub.track, filledInside(k, a.nest, geom.fillRule) ? 'ADD' : 'SUBTRACT', false);
  });
}

/** The OUTSIDE complement of 10.11 (outer ADD inverted, holes ADD), or null when the topology has no ADD-only form. */
export function outsideMasks(geom: FillGeometry, idPrefix: string): Mask[] | null {
  const a = analyse(geom.subpaths);
  if (a === null) return null;
  const outer = a.order.filter((k) => (a.nest.depth[k] as number) === 0);
  if (outer.length !== 1) return null;
  if (a.order.some((k) => (a.nest.depth[k] as number) >= 2)) return null;
  const masks: Mask[] = [];
  const o = outer[0] as number;
  masks.push(mask(`${idPrefix}1`, 'Outside clip 1', (geom.subpaths[o] as SubPath).track, 'ADD', true));
  for (const k of a.order) {
    if (k === o) continue;
    if (filledInside(k, a.nest, geom.fillRule)) continue; // a same-direction nested subpath adds nothing to the complement
    masks.push(mask(`${idPrefix}${masks.length + 1}`, `Outside clip ${masks.length + 1}`, (geom.subpaths[k] as SubPath).track, 'ADD', false));
  }
  return masks;
}
