import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Vec2 } from '../ir/types.ts';
import { cornerParams, distributeBudgets, squirclePath } from './squircle.ts';
import type { SquirclePath } from './types.ts';

// The one Figma-produced squircle sample (REST fixture waha3_nodes.json node 0:1355): a 135x5
// RECTANGLE with cornerRadius 10 and cornerSmoothing 0.6 whose fillGeometry is a plain rounded
// rectangle at r 2.5 with handle 1.11929 (smoothing saturates at r = min(w, h) / 2).
const SATURATED = {
  size: [135, 5] as Vec2, cornerRadius: 10, cornerSmoothing: 0.6000000238418579,
  path: 'M0 2.5C0 1.11929 1.11929 0 2.5 0L132.5 0C133.881 0 135 1.11929 135 2.5L135 2.5C135 3.88071 133.881 5 132.5 5L2.5 5C1.11929 5 0 3.88071 0 2.5L0 2.5Z',
};

interface Seg { p0: Vec2; p1: Vec2; p2: Vec2; p3: Vec2 }

// Absolute M, L, C, Z only (what Figma's fillGeometry uses here).
function parseSvg(d: string): Seg[] {
  const tokens = d.match(/[MLCZ]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const segs: Seg[] = [];
  let cur: Vec2 = [0, 0], start: Vec2 = [0, 0];
  let i = 0;
  const num = (): number => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') { cur = [num(), num()]; start = cur; }
    else if (cmd === 'L') { const p: Vec2 = [num(), num()]; segs.push({ p0: cur, p1: cur, p2: p, p3: p }); cur = p; }
    else if (cmd === 'C') { const p1: Vec2 = [num(), num()], p2: Vec2 = [num(), num()], p3: Vec2 = [num(), num()]; segs.push({ p0: cur, p1, p2, p3 }); cur = p3; }
    else if (cmd === 'Z') { if (Math.hypot(cur[0] - start[0], cur[1] - start[1]) > 1e-9) segs.push({ p0: cur, p1: cur, p2: start, p3: start }); cur = start; }
  }
  return segs;
}

function same(a: Vec2, b: Vec2, eps: number = 1e-9): boolean { return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps; }

function dropDegenerate(segs: Seg[]): Seg[] {
  return segs.filter((s) => !(same(s.p0, s.p3) && same(s.p0, s.p1) && same(s.p0, s.p2)));
}

function toSegs(path: SquirclePath): Seg[] {
  const n = path.v.length;
  const segs: Seg[] = [];
  for (let j = 0; j < n; j += 1) {
    const k = (j + 1) % n;
    const p0 = path.v[j]!, p3 = path.v[k]!, o = path.o[j]!, i = path.i[k]!;
    segs.push({ p0, p1: [p0[0] + o[0], p0[1] + o[1]], p2: [p3[0] + i[0], p3[1] + i[1]], p3 });
  }
  return segs;
}

function maxDist(a: Seg[], b: Seg[]): number {
  assert.equal(a.length, b.length, 'segment counts differ');
  let worst = 0;
  for (let j = 0; j < a.length; j += 1) {
    for (const key of ['p0', 'p1', 'p2', 'p3'] as const) {
      worst = Math.max(worst, Math.hypot(a[j]![key][0] - b[j]![key][0], a[j]![key][1] - b[j]![key][1]));
    }
  }
  return worst;
}

test('saturated golden: 135x5, r 10, s 0.6 reproduces Figma fillGeometry (r 2.5, handle 1.11929)', () => {
  const r = SATURATED.cornerRadius;
  const ours = squirclePath(SATURATED.size[0], SATURATED.size[1], [r, r, r, r], SATURATED.cornerSmoothing);
  const figma = dropDegenerate(parseSvg(SATURATED.path));
  assert.equal(ours.v.length, 6);
  assert.deepEqual(ours.v[0], [0, 2.5]);
  const dist = maxDist(toSegs(ours), figma);
  assert.ok(dist < 1e-3, `max control-point distance ${dist}`);
  // the arc handle length r (1 - 4/3 tan(pi / 8)) = 1.11929 to five decimals
  const inAt = ours.i[3]!;   // incoming tangent at (135, 2.5)
  assert.ok(Math.abs(2.5 + inAt[1] - 1.11929) < 5e-6, `handle ${2.5 + inAt[1]}`);
  for (const c of ours.corners) {
    assert.equal(c.s, 0);
    assert.equal(c.p, 2.5);
    assert.ok(Math.abs(c.L - 2.5) < 1e-12);
    assert.equal(c.a, 0); assert.equal(c.b, 0); assert.equal(c.c, 0); assert.equal(c.d, 0);
  }
});

test('keepDegenerate keeps 16 vertices whose zero-length segments add nothing', () => {
  const r = SATURATED.cornerRadius;
  const kept = squirclePath(135, 5, [r, r, r, r], 0.6, { keepDegenerate: true });
  assert.equal(kept.v.length, 16);
  assert.equal(kept.i.length, 16);
  assert.equal(kept.o.length, 16);
  assert.equal(kept.closed, true);
  const figma = dropDegenerate(parseSvg(SATURATED.path));
  assert.ok(maxDist(dropDegenerate(toSegs(kept)), figma) < 1e-3);
  const square = squirclePath(200, 200, [24, 24, 24, 24], 0.6, { keepDegenerate: true });
  assert.equal(square.v.length, 16);
  assert.equal(squirclePath(200, 200, [24, 24, 24, 24], 0.6).v.length, 16);   // nothing degenerate here
  assert.equal(squirclePath(200, 200, [0, 0, 0, 0], 0.6, { keepDegenerate: true }).v.length, 16);
  assert.equal(squirclePath(200, 200, [0, 0, 0, 0], 0.6).v.length, 4);
});

test('200x200 r 24 s 0.6: figma-squircle corner numbers, G1 continuity, arc on the corner circle, clockwise from (0, p)', () => {
  const path = squirclePath(200, 200, [24, 24, 24, 24], 0.6);
  const tr = path.corners[1]!;
  assert.equal(tr.corner, 'tr');
  // from the original package's output: c 13.4413 0 20.1619 0 25.2958 2.6158 a 24 24 0 0 1 10.4884 10.4884
  assert.ok(Math.abs(tr.a - 13.4413) < 1e-4); assert.ok(Math.abs(tr.b - 6.7206) < 1e-4);
  assert.ok(Math.abs(tr.c - 5.1339) < 1e-4); assert.ok(Math.abs(tr.d - 2.6158) < 1e-4);
  assert.ok(Math.abs(tr.L - 10.4884) < 1e-4); assert.ok(Math.abs(tr.p - 38.4) < 1e-9); assert.equal(tr.s, 0.6);
  assert.ok(Math.abs(path.v[0]![0]) < 1e-9 && Math.abs(path.v[0]![1] - 38.4) < 1e-9);
  assert.ok(Math.abs(path.v[4]![0] - 161.6) < 1e-9 && Math.abs(path.v[4]![1]) < 1e-9);
  // clockwise on a y-down canvas: negative signed area in the usual (x, y) orientation is clockwise on screen
  let area = 0;
  for (let j = 0; j < path.v.length; j += 1) {
    const a = path.v[j]!, b = path.v[(j + 1) % path.v.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  assert.ok(area > 0, 'clockwise on screen (y down)');
  const cross = (u: Vec2, v: Vec2): number => u[0] * v[1] - u[1] * v[0];
  for (let corner = 0; corner < 4; corner += 1) {
    const base = corner * 4;
    for (const j of [base + 1, base + 2]) {
      const inn = path.i[j]!, out = path.o[j]!;
      assert.ok(Math.abs(cross([-inn[0], -inn[1]], out)) < 1e-9, `G1 break at vertex ${j}`);
    }
    const centers: Vec2[] = [[24, 24], [176, 24], [176, 176], [24, 176]];
    const c = centers[corner]!;
    for (const j of [base + 1, base + 2]) {
      assert.ok(Math.abs(Math.hypot(path.v[j]![0] - c[0], path.v[j]![1] - c[1]) - 24) < 1e-9);
    }
    // the arc cubic stays within 0.03 px of the circle
    const p0 = path.v[base + 1]!, p3 = path.v[base + 2]!;
    const p1: Vec2 = [p0[0] + path.o[base + 1]![0], p0[1] + path.o[base + 1]![1]];
    const p2: Vec2 = [p3[0] + path.i[base + 2]![0], p3[1] + path.i[base + 2]![1]];
    for (let t = 0; t <= 1; t += 0.05) {
      const mt = 1 - t;
      const x = mt ** 3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t ** 3 * p3[0];
      const y = mt ** 3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t ** 3 * p3[1];
      assert.ok(Math.abs(Math.hypot(x - c[0], y - c[1]) - 24) < 0.03);
    }
  }
  // the four corners are the same numbers
  for (const c of path.corners) assert.deepEqual([c.a, c.b, c.c, c.d, c.L, c.p], [tr.a, tr.b, tr.c, tr.d, tr.L, tr.p]);
});

test('the two back-off rules disagree between min/4 and min/2: 200x200 r 60 s 0.6 is 0.6 (figma-squircle) vs 0.48 (MartinRGB)', () => {
  const fs = squirclePath(200, 200, [60, 60, 60, 60], 0.6);
  const mr = squirclePath(200, 200, [60, 60, 60, 60], 0.6, { cornerBudget: 'martinrgb' });
  for (const c of fs.corners) { assert.ok(Math.abs(c.s - 0.6) < 1e-12); assert.ok(Math.abs(c.p - 96) < 1e-9); }
  for (const c of mr.corners) { assert.ok(Math.abs(c.s - 0.48) < 1e-12); assert.ok(Math.abs(c.p - 96) < 1e-9); }
  // from the original package: c 33.6032 0 50.4047 0 63.2394 6.5396 a 60 60 0 0 1 26.2210 26.2210
  const tr = fs.corners[1]!;
  assert.ok(Math.abs(tr.a - 33.6032) < 1e-4); assert.ok(Math.abs(tr.c - (63.2394 - 50.4047)) < 1e-4);
  assert.ok(Math.abs(tr.d - 6.5396) < 1e-4); assert.ok(Math.abs(tr.L - 26.221) < 1e-4);
  // the clamp drives smoothing to 0 at r = min(w, h) / 2 under both rules
  for (const opt of [undefined, { cornerBudget: 'martinrgb' as const }]) {
    for (const c of squirclePath(100, 100, [50, 50, 50, 50], 0.6, opt).corners) assert.ok(Math.abs(c.s) < 1e-12);
  }
});

test('unequal radii: the figma-squircle budget distributor (200x100, [40, 10, 0, 25], s 0.6)', () => {
  const budgets = distributeBudgets([40, 10, 0, 25], 200, 100);
  assert.ok(Math.abs(budgets.tl.budget - 61.53846153846154) < 1e-12);
  assert.equal(budgets.tr.budget, 100);
  assert.ok(Math.abs(budgets.bl.budget - 38.46153846153846) < 1e-12);
  assert.equal(budgets.br.budget, 0);
  assert.deepEqual([budgets.tl.radius, budgets.tr.radius, budgets.br.radius, budgets.bl.radius], [40, 10, 0, 25]);
  const path = squirclePath(200, 100, [40, 10, 0, 25], 0.6);
  const [tl, tr, br, bl] = path.corners as [typeof path.corners[number], typeof path.corners[number], typeof path.corners[number], typeof path.corners[number]];
  // original output: TR c 5.6005 0 8.4008 0 10.5399 1.0899 a 10 ... 4.3702 4.3702
  assert.ok(Math.abs(tr.a - 5.6005) < 1e-4); assert.ok(Math.abs(tr.c - (10.5399 - 8.4008)) < 1e-4); assert.ok(Math.abs(tr.d - 1.0899) < 1e-4); assert.ok(Math.abs(tr.L - 4.3702) < 1e-4);
  // BL c -12.5521 0 -18.8281 0 -23.7219 -2.2025 a 25 ... 12.5372
  assert.ok(Math.abs(bl.a - 12.5521) < 1e-4); assert.ok(Math.abs(bl.c - (23.7219 - 18.8281)) < 1e-4); assert.ok(Math.abs(bl.d - 2.2025) < 1e-4); assert.ok(Math.abs(bl.L - 12.5372) < 1e-4);
  // TL c 0 -20.0833 0 -30.1250 3.5240 -37.9550 a 40 ... 20.0595
  assert.ok(Math.abs(tl.a - 20.0833) < 1e-4); assert.ok(Math.abs(tl.c - (37.955 - 30.125)) < 1e-4); assert.ok(Math.abs(tl.d - 3.524) < 1e-4); assert.ok(Math.abs(tl.L - 20.0595) < 1e-4);
  assert.equal(br.p, 0);
  assert.deepEqual(path.v[0], [0, tl.p]);
  // the sharp corner collapses to one vertex at (200, 100)
  assert.ok(path.v.some((v) => v[0] === 200 && v[1] === 100));
  // preserveSmoothing keeps s and reshapes the smoothing cubics: BL c -12.4629 0 -19.4635 0 -24.8113 -2.7248 a 25 ... 10.9254
  const keep = squirclePath(200, 100, [40, 10, 0, 25], 0.6, { preserveSmoothing: true });
  const kbl = keep.corners[3]!;
  assert.ok(Math.abs(kbl.a - 12.4629) < 1e-4); assert.ok(Math.abs(kbl.d - 2.7248) < 1e-4); assert.ok(Math.abs(kbl.L - 10.9254) < 1e-4);
  assert.equal(kbl.s, 0.6);
  // 60x40 [30, 30, 30, 5] s 0.8: three corners saturate on their shares, the small one keeps its smoothing
  const small = distributeBudgets([30, 30, 30, 5], 60, 40);
  assert.deepEqual([small.tl.budget, small.tr.budget, small.br.budget, small.bl.budget], [30, 20, 20, 10]);
  assert.deepEqual([small.tl.radius, small.tr.radius, small.br.radius, small.bl.radius], [30, 20, 20, 5]);
  const sp = squirclePath(60, 40, [30, 30, 30, 5], 0.8);
  const sbl = sp.corners[3]!;
  assert.ok(Math.abs(sbl.p - 9) < 1e-9); assert.ok(Math.abs(sbl.a - 3.7497) < 1e-4); assert.ok(Math.abs(sbl.L - 1.1062) < 1e-4);
  assert.equal(sp.corners[1]!.s, 0);
  // MartinRGB has no per-corner distributor: every corner clamps to min(w, h) / 2
  const m = squirclePath(200, 100, [40, 10, 0, 25], 0.6, { cornerBudget: 'martinrgb' });
  assert.ok(Math.abs(m.corners[0]!.s - 0.6 * (1 - (40 - 25) / 25)) < 1e-12);
  assert.equal(cornerParams(0, 0.6, 10, { preserveSmoothing: false, ramp: 'figma-squircle', shortSide: 20 }).p, 0);
});
