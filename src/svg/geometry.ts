// Steps 7, 8 and 10 of the SVG pipeline: primitives to path commands, path data normalized with svg-pathdata (absolute,
// H and V to L, S and T expanded, quadratics and arcs to cubics) and split into subpaths, then the bezier model the IR
// uses (BezierPath: v, i, o with tangents relative to their vertex, section 3.1). Also the geometry helpers the importer
// needs: affine transforms of paths, the exact extent, signed area and the ADD and SUBTRACT synthesis of a compound
// region (section 10.11) used for clip paths and for Figma's inside-stroke mask.
import { SVGPathData } from 'svg-pathdata';
import type { BezierPath, Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { cubicExtent, cubicPoint } from '../shared/cubic.ts';
import { LIMITS } from './sanitize.ts';

export const KAPPA = 0.5522847498307936;
const EPS = 1e-9;

export class GeometryError extends Error {}

const r6 = (x: number): number => {
  const v = Math.round(x * 1e6) / 1e6;
  return Object.is(v, -0) ? 0 : v;
};

function checkPoint(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > LIMITS.maxCoordinate || Math.abs(y) > LIMITS.maxCoordinate) {
    throw new GeometryError(`coordinate (${x}, ${y}) is not finite or exceeds ${LIMITS.maxCoordinate}`);
  }
}

/** Path data to subpaths. Throws GeometryError on unparseable or oversized data. */
export function parsePathData(d: string): BezierPath[] {
  if (d.length > LIMITS.maxPathChars) throw new GeometryError(`path data is ${d.length} characters (limit ${LIMITS.maxPathChars})`);
  let commands;
  try {
    commands = new SVGPathData(d).toAbs().normalizeHVZ(false, true, true).normalizeST().qtToC().aToC().commands;
  } catch (e) {
    throw new GeometryError(`path data does not parse: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (commands.length > LIMITS.maxPathCommands) throw new GeometryError(`path has ${commands.length} commands (limit ${LIMITS.maxPathCommands})`);
  const out: BezierPath[] = [];
  let cur: BezierPath | null = null;
  let start: Vec2 = [0, 0];
  let pen: Vec2 = [0, 0];
  const finish = (): void => {
    if (cur && cur.v.length >= 2) out.push(cur);
    cur = null;
  };
  const open = (p: Vec2): BezierPath => ({ closed: false, v: [[p[0], p[1]]], i: [[0, 0]], o: [[0, 0]] });
  for (const c of commands) {
    switch (c.type) {
      case SVGPathData.MOVE_TO:
        checkPoint(c.x, c.y);
        finish();
        cur = open([c.x, c.y]);
        start = [c.x, c.y];
        pen = [c.x, c.y];
        break;
      case SVGPathData.LINE_TO: {
        checkPoint(c.x, c.y);
        if (!cur) cur = open(pen);
        cur.v.push([c.x, c.y]);
        cur.i.push([0, 0]);
        cur.o.push([0, 0]);
        pen = [c.x, c.y];
        break;
      }
      case SVGPathData.CURVE_TO: {
        checkPoint(c.x, c.y);
        checkPoint(c.x1, c.y1);
        checkPoint(c.x2, c.y2);
        if (!cur) cur = open(pen);
        const last = cur.v.length - 1;
        const lv = cur.v[last] as Vec2;
        cur.o[last] = [c.x1 - lv[0], c.y1 - lv[1]];
        cur.v.push([c.x, c.y]);
        cur.i.push([c.x2 - c.x, c.y2 - c.y]);
        cur.o.push([0, 0]);
        pen = [c.x, c.y];
        break;
      }
      case SVGPathData.CLOSE_PATH: {
        if (cur) {
          const path: BezierPath = cur;
          const n = path.v.length;
          const first = path.v[0] as Vec2, last = path.v[n - 1] as Vec2;
          if (n > 1 && Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) {
            path.i[0] = path.i[n - 1] as Vec2;
            path.v.pop();
            path.i.pop();
            path.o.pop();
          }
          path.closed = true;
          finish();
        }
        pen = [start[0], start[1]];
        break;
      }
      default:
        // H, V, S, Q, T and A were normalized away above
        throw new GeometryError(`unexpected path command type ${c.type} after normalization`);
    }
  }
  finish();
  return out;
}

/** An axis-aligned rectangle with optional elliptical corners, clockwise from the top edge. */
export function rectPath(x: number, y: number, w: number, h: number, rx: number, ry: number): BezierPath {
  checkPoint(x, y);
  checkPoint(x + w, y + h);
  const rX = Math.max(0, Math.min(rx, w / 2)), rY = Math.max(0, Math.min(ry, h / 2));
  if (rX <= EPS || rY <= EPS) {
    return { closed: true, v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] };
  }
  const kx = rX * KAPPA, ky = rY * KAPPA;
  return {
    closed: true,
    v: [[x + rX, y], [x + w - rX, y], [x + w, y + rY], [x + w, y + h - rY], [x + w - rX, y + h], [x + rX, y + h], [x, y + h - rY], [x, y + rY]],
    i: [[-kx, 0], [0, 0], [0, -ky], [0, 0], [kx, 0], [0, 0], [0, ky], [0, 0]],
    o: [[0, 0], [kx, 0], [0, 0], [0, ky], [0, 0], [-kx, 0], [0, 0], [0, -ky]],
  };
}

/** A full ellipse as four cubics, clockwise (y down) from the rightmost point. */
export function ellipsePath(cx: number, cy: number, rx: number, ry: number): BezierPath {
  checkPoint(cx - rx, cy - ry);
  checkPoint(cx + rx, cy + ry);
  const kx = rx * KAPPA, ky = ry * KAPPA;
  return {
    closed: true,
    v: [[cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]],
    i: [[0, -ky], [kx, 0], [0, ky], [-kx, 0]],
    o: [[0, ky], [-kx, 0], [0, -ky], [kx, 0]],
  };
}

/** A polyline or polygon from a points list. */
export function polyPath(points: Vec2[], closed: boolean): BezierPath {
  for (const p of points) checkPoint(p[0], p[1]);
  return { closed, v: points.map((p) => [p[0], p[1]] as Vec2), i: points.map(() => [0, 0] as Vec2), o: points.map(() => [0, 0] as Vec2) };
}

/** "x1,y1 x2 y2 ..." to points; an odd trailing number is dropped (SVG error handling). */
export function parsePoints(input: string | null): Vec2[] {
  if (!input) return [];
  const nums = (input.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
  const out: Vec2[] = [];
  for (let k = 0; k + 1 < nums.length; k += 2) out.push([nums[k] as number, nums[k + 1] as number]);
  return out;
}

export function applyMat(m: Mat2x3, p: Vec2): Vec2 {
  return [m[0][0] * p[0] + m[0][1] * p[1] + m[0][2], m[1][0] * p[0] + m[1][1] * p[1] + m[1][2]];
}

export function applyLinear(m: Mat2x3, p: Vec2): Vec2 {
  return [m[0][0] * p[0] + m[0][1] * p[1], m[1][0] * p[0] + m[1][1] * p[1]];
}

/** The path through an affine matrix: vertices fully, tangents by the linear part only. */
export function transformPath(path: BezierPath, m: Mat2x3): BezierPath {
  return {
    closed: path.closed,
    v: path.v.map((p) => applyMat(m, p)),
    i: path.i.map((t) => applyLinear(m, t)),
    o: path.o.map((t) => applyLinear(m, t)),
  };
}

export function transformPaths(paths: BezierPath[], m: Mat2x3): BezierPath[] {
  return paths.map((p) => transformPath(p, m));
}

/** Vertex and tangent values rounded to 1e-6, negative zero removed (stable JSON, no float noise in diffs). */
export function roundPath(path: BezierPath): BezierPath {
  const rv = (p: Vec2): Vec2 => [r6(p[0]), r6(p[1])];
  return { closed: path.closed, v: path.v.map(rv), i: path.i.map(rv), o: path.o.map(rv) };
}

export interface Extent { min: Vec2; max: Vec2 }

/** The exact axis-aligned extent of the drawn curves (cubic extrema, not control points). */
export function pathsExtent(paths: BezierPath[]): Extent | null {
  let min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  const grow = (e: Extent): void => {
    min = [Math.min(min[0], e.min[0]), Math.min(min[1], e.min[1])];
    max = [Math.max(max[0], e.max[0]), Math.max(max[1], e.max[1])];
  };
  for (const path of paths) {
    const n = path.v.length;
    for (let k = 0; k < n; k += 1) {
      const p = path.v[k] as Vec2;
      grow({ min: p, max: p });
      if (k === n - 1 && !path.closed) break;
      const q = path.v[(k + 1) % n] as Vec2;
      const o = path.o[k] as Vec2, i = path.i[(k + 1) % n] as Vec2;
      grow(cubicExtent(p, [p[0] + o[0], p[1] + o[1]], [q[0] + i[0], q[1] + i[1]], q));
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/** The subpath as a polygon, each cubic sampled at `steps` points. */
export function flatten(path: BezierPath, steps = 16): Vec2[] {
  const out: Vec2[] = [];
  const n = path.v.length;
  for (let k = 0; k < n; k += 1) {
    const p = path.v[k] as Vec2;
    out.push(p);
    if (k === n - 1 && !path.closed) break;
    const q = path.v[(k + 1) % n] as Vec2;
    const o = path.o[k] as Vec2, i = path.i[(k + 1) % n] as Vec2;
    if (o[0] === 0 && o[1] === 0 && i[0] === 0 && i[1] === 0) continue;
    for (let s = 1; s < steps; s += 1) out.push(cubicPoint(p, [p[0] + o[0], p[1] + o[1]], [q[0] + i[0], q[1] + i[1]], q, s / steps));
  }
  return out;
}

export function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let k = 0; k < poly.length; k += 1) {
    const p = poly[k] as Vec2, q = poly[(k + 1) % poly.length] as Vec2;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Crossing-number containment of a point in a simple polygon. */
export function insidePolygon(pt: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let k = 0, j = poly.length - 1; k < poly.length; j = k, k += 1) {
    const a = poly[k] as Vec2, b = poly[j] as Vec2;
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** A point slightly inside the subpath (the midpoint of its first edge nudged toward the interior). */
function interiorProbe(poly: Vec2[], area: number): Vec2 {
  const a = poly[0] as Vec2, b = (poly[1] ?? poly[0]) as Vec2;
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  // y-down: a positive shoelace area is clockwise on screen, whose interior is to the right of travel
  const side = area >= 0 ? 1 : -1;
  const nudge = Math.min(1e-3, len * 1e-3);
  return [mx - (dy / len) * nudge * side, my + (dx / len) * nudge * side];
}

/**
 * The same-layer mask modes that reproduce a compound region (section 10.11): one entry per closed subpath, outermost
 * first. EVENODD: containment depth parity. NONZERO: a subpath is a hole (SUBTRACT) when the winding just inside it is
 * zero. Open subpaths are skipped (they bound no area).
 */
export function compoundModes(paths: BezierPath[], rule: 'nonzero' | 'evenodd'): { index: number; mode: 'ADD' | 'SUBTRACT'; depth: number }[] {
  const polys = paths.map((p) => (p.closed || p.v.length > 2 ? flatten(p) : []));
  const areas = polys.map((p) => (p.length >= 3 ? signedArea(p) : 0));
  const out: { index: number; mode: 'ADD' | 'SUBTRACT'; depth: number }[] = [];
  paths.forEach((_p, k) => {
    const poly = polys[k] as Vec2[];
    if (poly.length < 3 || Math.abs(areas[k] as number) < 1e-12) return;
    const probe = interiorProbe(poly, areas[k] as number);
    let depth = 0, winding = 0;
    polys.forEach((other, j) => {
      if (j === k || other.length < 3) return;
      if (insidePolygon(probe, other)) {
        depth += 1;
        winding += (areas[j] as number) >= 0 ? 1 : -1;
      }
    });
    const own = (areas[k] as number) >= 0 ? 1 : -1;
    const hole = rule === 'evenodd' ? depth % 2 === 1 : winding !== 0 && winding + own === 0;
    out.push({ index: k, mode: hole ? 'SUBTRACT' : 'ADD', depth });
  });
  out.sort((a, b) => a.depth - b.depth || a.index - b.index);
  return out;
}

/** True when the subpaths form exactly one axis-aligned rectangle (4 corner vertices, straight edges). */
export function axisRect(paths: BezierPath[]): Extent | null {
  if (paths.length !== 1) return null;
  const p = paths[0] as BezierPath;
  if (!p.closed) return null;
  const pts = p.v.filter((_v, k) => {
    const a = p.v[(k + p.v.length - 1) % p.v.length] as Vec2, b = p.v[k] as Vec2;
    return Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9;
  });
  if (pts.length !== 4) return null;
  if (p.i.some((t) => Math.hypot(t[0], t[1]) > 1e-9) || p.o.some((t) => Math.hypot(t[0], t[1]) > 1e-9)) return null;
  for (let k = 0; k < 4; k += 1) {
    const a = pts[k] as Vec2, b = pts[(k + 1) % 4] as Vec2;
    if (Math.abs(a[0] - b[0]) > 1e-6 && Math.abs(a[1] - b[1]) > 1e-6) return null;
  }
  const e = pathsExtent(paths);
  return e;
}
