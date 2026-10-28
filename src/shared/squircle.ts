// Portions ported from figma-squircle (MIT License, Copyright (c) 2021 Tien Pham): src/draw.ts
// (getPathParamsForCorner and the per-corner path assembly) and src/distribute.ts
// (distributeAndNormalize). The construction is Figma's "Desperately seeking squircles" corner.
//
// squirclePath builds the smoothed rounded rectangle as one closed cubic Bezier path with tangents
// relative to their vertices, starting at (0, p_tl) on the left edge and running clockwise on a
// y-down canvas, the order Figma's fillGeometry uses. Each corner contributes four vertices: the
// start of the first smoothing cubic, the start of the circular arc, the end of the arc and the end
// of the second smoothing cubic; the arc is one cubic with the general kappa 4/3 tan(arc/4), which is
// 0.552285 at 90 degrees. With keepDegenerate every corner keeps its four vertices even when they
// coincide (16 in all), so two squircle keys always share a vertex count; without it zero-length
// segments and the closing duplicate are removed, which matches Figma's own geometry after dedupe.
import type { Vec2 } from '../ir/types.ts';
import type { SquircleCorner, SquircleOptions, SquirclePath } from './types.ts';

type CornerName = 'tl' | 'tr' | 'br' | 'bl';

interface CornerParams { a: number; b: number; c: number; d: number; p: number; L: number; r: number; s: number; arc: number }

const DEG = Math.PI / 180;

// figma-squircle getPathParamsForCorner (draw.ts 23-69), plus the MartinRGB ramp as an alternative
// back-off between min(w, h) / 4 and min(w, h) / 2 (rounded-corners.js 63-103, reference only).
export function cornerParams(r: number, s: number, budget: number, opts: { preserveSmoothing: boolean; ramp: 'figma-squircle' | 'martinrgb'; shortSide: number }): CornerParams {
  if (!(r > 0)) return { a: 0, b: 0, c: 0, d: 0, p: 0, L: 0, r: 0, s, arc: 90 };
  let p = (1 + s) * r;
  let sEff = s;
  if (opts.ramp === 'martinrgb') {
    const quarter = opts.shortSide / 4;
    if (r > quarter) sEff = Math.max(0, s * (1 - (r - quarter) / quarter));
    p = Math.min(opts.shortSide / 2, p);
  } else if (!opts.preserveSmoothing) {
    const maxS = budget / r - 1;
    sEff = Math.min(s, maxS);
    p = Math.min(p, budget);
  }
  const arc = 90 * (1 - sEff);
  const L = Math.sin((arc / 2) * DEG) * r * Math.SQRT2;
  const angleAlpha = (90 - arc) / 2;
  const p3ToP4 = r * Math.tan((angleAlpha / 2) * DEG);
  const angleBeta = 45 * sEff;
  const c = p3ToP4 * Math.cos(angleBeta * DEG);
  const d = c * Math.tan(angleBeta * DEG);
  let b = (p - L - c - d) / 3;
  let a = 2 * b;
  if (opts.ramp === 'figma-squircle' && opts.preserveSmoothing && p > budget) {
    const p1ToP3Max = budget - d - L - c;
    const minA = p1ToP3Max / 6;
    const maxB = p1ToP3Max - minA;
    b = Math.min(b, maxB);
    a = p1ToP3Max - b;
    p = Math.min(p, budget);
  }
  return { a, b, c, d, p, L, r, s: sEff, arc };
}

// figma-squircle distributeAndNormalize (distribute.ts 31-154): the bigger corners choose first,
// each takes the smaller of its two side budgets, an already-served neighbour leaves the rest of the
// side, an unserved one splits it in proportion to the radii.
export function distributeBudgets(radii: [number, number, number, number], w: number, h: number): Record<CornerName, { radius: number; budget: number }> {
  const names: CornerName[] = ['tl', 'tr', 'bl', 'br'];   // insertion order of the original map
  const radius: Record<CornerName, number> = { tl: radii[0], tr: radii[1], br: radii[2], bl: radii[3] };
  const budget: Record<CornerName, number> = { tl: -1, tr: -1, bl: -1, br: -1 };
  const adjacents: Record<CornerName, { corner: CornerName; side: 'top' | 'bottom' | 'left' | 'right' }[]> = {
    tl: [{ corner: 'tr', side: 'top' }, { corner: 'bl', side: 'left' }],
    tr: [{ corner: 'tl', side: 'top' }, { corner: 'br', side: 'right' }],
    bl: [{ corner: 'br', side: 'bottom' }, { corner: 'tl', side: 'left' }],
    br: [{ corner: 'bl', side: 'bottom' }, { corner: 'tr', side: 'right' }],
  };
  const order = names.slice().sort((x, y) => radius[y] - radius[x]);   // stable, ties keep insertion order
  for (const corner of order) {
    const r = radius[corner];
    let best = Infinity;
    for (const adj of adjacents[corner]) {
      const adjRadius = radius[adj.corner];
      let share: number;
      if (r === 0 && adjRadius === 0) {
        share = 0;
      } else {
        const adjBudget = budget[adj.corner];
        const side = adj.side === 'top' || adj.side === 'bottom' ? w : h;
        share = adjBudget >= 0 ? side - adjBudget : (r / (r + adjRadius)) * side;
      }
      best = Math.min(best, share);
    }
    budget[corner] = best;
    radius[corner] = Math.min(r, best);
  }
  return {
    tl: { radius: radius.tl, budget: budget.tl },
    tr: { radius: radius.tr, budget: budget.tr },
    br: { radius: radius.br, budget: budget.br },
    bl: { radius: radius.bl, budget: budget.bl },
  };
}

// Local frame of a corner: C is the rectangle corner, u the direction of travel along the incoming
// edge (toward C), n the direction of travel along the outgoing edge (away from C), clockwise order.
function frames(w: number, h: number): Record<CornerName, { C: Vec2; u: Vec2; n: Vec2 }> {
  return {
    tl: { C: [0, 0], u: [0, -1], n: [1, 0] },
    tr: { C: [w, 0], u: [1, 0], n: [0, 1] },
    br: { C: [w, h], u: [0, 1], n: [-1, 0] },
    bl: { C: [0, h], u: [-1, 0], n: [0, -1] },
  };
}

function lin(C: Vec2, u: Vec2, n: Vec2, ku: number, kn: number): Vec2 {
  return [C[0] + ku * u[0] + kn * n[0], C[1] + ku * u[1] + kn * n[1]];
}

function vec(u: Vec2, n: Vec2, ku: number, kn: number): Vec2 {
  return [ku * u[0] + kn * n[0], ku * u[1] + kn * n[1]];
}

function clean(v: Vec2): Vec2 {
  return [Object.is(v[0], -0) ? 0 : v[0], Object.is(v[1], -0) ? 0 : v[1]];
}

export function squirclePath(w: number, h: number, radii: [number, number, number, number], smoothing: number, opts: SquircleOptions = {}): SquirclePath {
  const ramp = opts.cornerBudget ?? 'figma-squircle';
  const preserve = opts.preserveSmoothing === true;
  const keep = opts.keepDegenerate === true;
  const s = Math.max(0, Math.min(1, smoothing));
  const shortSide = Math.min(w, h);
  const names: CornerName[] = ['tl', 'tr', 'br', 'bl'];
  const equal = radii.every((r) => r === radii[0]);
  let perCorner: Record<CornerName, { radius: number; budget: number }>;
  if (equal || ramp === 'martinrgb') {
    const budget = shortSide / 2;
    const one = (r: number): { radius: number; budget: number } => ({ radius: Math.max(0, Math.min(r, budget)), budget });
    perCorner = { tl: one(radii[0]), tr: one(radii[1]), br: one(radii[2]), bl: one(radii[3]) };
  } else {
    perCorner = distributeBudgets([Math.max(0, radii[0]), Math.max(0, radii[1]), Math.max(0, radii[2]), Math.max(0, radii[3])], w, h);
  }
  const fr = frames(w, h);
  const v: Vec2[] = [], i: Vec2[] = [], o: Vec2[] = [];
  const corners: SquircleCorner[] = [];
  for (const name of names) {
    const { radius, budget } = perCorner[name];
    const cp = cornerParams(radius, s, budget, { preserveSmoothing: preserve, ramp, shortSide });
    const { C, u, n } = fr[name];
    const { a, b, c, d, p, L, r, arc } = cp;
    const k = (4 / 3) * Math.tan((arc * DEG) / 4);
    const th = 45 * cp.s * DEG;
    const kr = k * r;
    // P0: start of the first smoothing cubic, on the incoming edge
    v.push(lin(C, u, n, -p, 0)); i.push([0, 0]); o.push(vec(u, n, a, 0));
    // P3: start of the arc
    v.push(lin(C, u, n, -p + a + b + c, d)); i.push(vec(u, n, -c, -d)); o.push(vec(u, n, kr * Math.cos(th), kr * Math.sin(th)));
    // P4: end of the arc
    v.push(lin(C, u, n, -p + a + b + c + L, d + L)); i.push(vec(u, n, -kr * Math.sin(th), -kr * Math.cos(th))); o.push(vec(u, n, d, c));
    // P7: end of the second smoothing cubic, on the outgoing edge
    v.push(lin(C, u, n, 0, p)); i.push(vec(u, n, 0, -a)); o.push([0, 0]);
    corners.push({ corner: name, p, s: cp.s, a, b, c, d, L });
  }
  const path: SquirclePath = { closed: true, v: v.map(clean), i: i.map(clean), o: o.map(clean), corners };
  return keep ? path : dedupe(path);
}

function isZero(t: Vec2): boolean { return Math.abs(t[0]) < 1e-9 && Math.abs(t[1]) < 1e-9; }
function same(a: Vec2, b: Vec2): boolean { return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9; }

// Remove zero-length segments (coincident vertices joined by zero tangents), the closing one included.
// The start vertex is kept: a degenerate closing segment drops the last vertex instead.
export function dedupe(path: SquirclePath): SquirclePath {
  const v = path.v.slice(), i = path.i.slice(), o = path.o.slice();
  let changed = true;
  while (changed && v.length > 1) {
    changed = false;
    for (let j = 0; j < v.length; j += 1) {
      const next = (j + 1) % v.length;
      const vj = v[j] as Vec2, vn = v[next] as Vec2, oj = o[j] as Vec2, inx = i[next] as Vec2;
      if (!(same(vj, vn) && isZero(oj) && isZero(inx))) continue;
      if (next === 0) {
        // wrap: vertex 0 inherits the last vertex's incoming tangent and the last vertex goes
        i[0] = i[j] as Vec2;
        v.pop(); i.pop(); o.pop();
      } else {
        // the surviving vertex keeps its incoming tangent and takes the removed one's outgoing
        o[j] = o[next] as Vec2;
        v.splice(next, 1); i.splice(next, 1); o.splice(next, 1);
      }
      changed = true;
      break;
    }
  }
  return { closed: true, v, i, o, corners: path.corners };
}
