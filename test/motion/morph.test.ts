// Path morph (section 7.4, ruling P2-11): equal lengths out, the curve never moved by the subdivision, the rotation that really is
// the minimum, and the fixture of the spec, the hamburger to the X.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lint, validate } from '../../src/ir/index.ts';
import type { AeirProject, BezierPath, Layer, PathItem, ShapeGroup, ShapeLayer, Vec2 } from '../../src/ir/types.ts';
import { cubicLength, cubicPoint } from '../../src/shared/cubic.ts';
import { compileKeys } from '../../src/motion/compile.ts';
import { ease } from '../../src/motion/ease.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { insertSegment, isKeyed } from '../../src/motion/keys.ts';
import { morphPaths } from '../../src/motion/morph.ts';
import type { KeyContext } from '../../src/motion/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { FIXTURE_PATH } from '../fixtures/ir/build-motion-example.ts';
import { script } from './api-util.ts';

const ARC = 0.5522847498;

function polygon(points: Vec2[], closed = true): BezierPath {
  return { closed, v: points, i: points.map(() => [0, 0]), o: points.map(() => [0, 0]) };
}

function circle(r: number, cx = 0, cy = 0): BezierPath {
  const k = r * ARC;
  return {
    closed: true,
    v: [[cx + r, cy], [cx, cy + r], [cx - r, cy], [cx, cy - r]],
    i: [[0, -k], [k, 0], [0, k], [-k, 0]],
    o: [[0, k], [-k, 0], [0, -k], [k, 0]],
  };
}

function shoelace(p: BezierPath): number {
  return p.v.reduce((s, a, i) => {
    const b = p.v[(i + 1) % p.v.length] as Vec2;
    return s + a[0] * b[1] - b[0] * a[1];
  }, 0) / 2;
}

function outline(p: BezierPath, steps = 40): Vec2[] {
  const out: Vec2[] = [];
  const n = p.closed ? p.v.length : p.v.length - 1;
  for (let j = 0; j < n; j += 1) {
    const k = (j + 1) % p.v.length;
    const a = p.v[j] as Vec2, b = p.v[k] as Vec2, o = p.o[j] as Vec2, i = p.i[k] as Vec2;
    for (let s = 0; s <= steps; s += 1) out.push(cubicPoint(a, [a[0] + o[0], a[1] + o[1]], [b[0] + i[0], b[1] + i[1]], b, s / steps));
  }
  return out;
}

function pathLength(p: BezierPath): number {
  let total = 0;
  const n = p.closed ? p.v.length : p.v.length - 1;
  for (let j = 0; j < n; j += 1) {
    const k = (j + 1) % p.v.length;
    const a = p.v[j] as Vec2, b = p.v[k] as Vec2, o = p.o[j] as Vec2, i = p.i[k] as Vec2;
    total += cubicLength(a, [a[0] + o[0], a[1] + o[1]], [b[0] + i[0], b[1] + i[1]], b);
  }
  return total;
}

function toSegment(q: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(a[0] + t * dx - q[0], a[1] + t * dy - q[1]);
}

/** Every point of `sub` lies on the curve of `whole`, and the two are as long: the subdivision kept the outline. */
function sameCurve(sub: BezierPath, whole: BezierPath, eps = 1e-3): void {
  const dense = outline(whole, 200);
  for (const q of outline(sub, 12)) {
    let nearest = Infinity;
    for (let n = 0; n + 1 < dense.length; n += 1) nearest = Math.min(nearest, toSegment(q, dense[n] as Vec2, dense[n + 1] as Vec2));
    assert.ok(nearest < eps, `${q} is ${nearest} off the curve`);
  }
  assert.ok(Math.abs(pathLength(sub) - pathLength(whole)) < 1e-2, 'same length');
}

function equalLengths(a: BezierPath, b: BezierPath): void {
  assert.equal(a.v.length, b.v.length);
  assert.equal(a.i.length, a.v.length);
  assert.equal(a.o.length, a.v.length);
  assert.equal(b.i.length, b.v.length);
  assert.equal(b.o.length, b.v.length);
}

function distanceAt(a: BezierPath, b: BezierPath, r: number): number {
  const n = b.v.length;
  let sum = 0;
  for (let q = 0; q < n; q += 1) {
    const x = a.v[q] as Vec2, y = b.v[(q + r) % n] as Vec2;
    sum += (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2;
  }
  return sum;
}

function isMinimal(a: BezierPath, b: BezierPath): void {
  const here = distanceAt(a, b, 0);
  for (let r = 1; r < b.v.length; r += 1) assert.ok(here <= distanceAt(a, b, r) + 1e-9, `rotation ${r} is closer: ${distanceAt(a, b, r)} < ${here}`);
}

const doc = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as AeirProject;
const pathOf = (name: string): BezierPath => {
  const layer = (doc.comps[0] as AeirProject['comps'][number]).layers.find((l: Layer) => (l.figmaName ?? l.name) === name) as ShapeLayer;
  const item = (layer.contents[0] as ShapeGroup).items.find((i) => i.kind === 'path') as PathItem;
  return (item.path as { k: BezierPath }).k;
};

test('the 12-vertex hamburger to the 8-vertex X, on one contour each (P2-11): both corresponds, lengths equal, X keeps its outline', () => {
  const menu = pathOf('Menu'), close = pathOf('Close');
  assert.equal(menu.v.length, 12);
  assert.equal(close.v.length, 8);
  for (const correspondence of ['arclength', 'index'] as const) {
    const { from, to } = morphPaths(menu, close, { correspondence });
    equalLengths(from, to);
    assert.equal(from.v.length, 12);
    assert.deepEqual(from.v, menu.v, 'the longer path keeps its vertices');
    sameCurve(to, close);
    isMinimal(from, to);
    assert.ok(Math.sign(shoelace(from)) === Math.sign(shoelace(to)), 'same winding');
  }
});

test('the two directions of a morph both land on the larger count', () => {
  const small = polygon([[0, 0], [10, 0], [10, 10], [0, 10]]);
  const large = polygon([[0, 0], [5, -1], [10, 0], [11, 5], [10, 10], [5, 11], [0, 10], [-1, 5]]);
  for (const [a, b] of [[small, large], [large, small]] as const) {
    const { from, to } = morphPaths(a, b, { correspondence: 'arclength' });
    equalLengths(from, to);
    assert.equal(from.v.length, 8);
    sameCurve(from, a);
    sameCurve(to, b);
  }
});

test('arc length: a vertex lands at the fraction of the other path\'s vertex, on a curve as on a line', () => {
  // a square, then the same square with a vertex a quarter of the way along its first edge
  const small = polygon([[0, 0], [8, 0], [8, 8], [0, 8]]);
  const large = polygon([[0, 0], [2, 0], [8, 0], [8, 8], [0, 8]]);
  const { from } = morphPaths(small, large, { correspondence: 'arclength' });
  assert.ok(Math.hypot((from.v[1] as Vec2)[0] - 2, (from.v[1] as Vec2)[1]) < 1e-3, `${from.v[1]}`);
  // a circle has uniform speed along each quarter, so a fraction of the length is that fraction of the angle
  const round = morphPaths(circle(10), polygon([[10, 0], [7.07, 7.07], [0, 10], [-10, 0], [0, -10]]), { correspondence: 'arclength' });
  equalLengths(round.from, round.to);
  assert.equal(round.from.v.length, 5);
  sameCurve(round.from, circle(10));
});

test('arc length, two vertices equally far from anything: the lower index goes in first (P2-11)', () => {
  // edges 1, 1, 2, 1, 3 out along a line and back, so the fractions are 0, 1/8, 1/4, 1/2, 5/8
  const longer = polygon([[0, 0], [1, 0], [2, 0], [4, 0], [3, 0]]);
  const square = polygon([[0, 0], [2, 0], [2, 2], [0, 2]]);
  const { from } = morphPaths(square, longer, { correspondence: 'arclength' });
  assert.equal(from.v.length, 5);
  assert.ok(Math.hypot((from.v[1] as Vec2)[0] - 1, (from.v[1] as Vec2)[1]) < 1e-3, `1/8 goes before 5/8: ${from.v[1]}`);
});

test('index: the longest segment halves first, ties to the lowest index, until the counts match', () => {
  const small = polygon([[0, 0], [100, 0], [100, 1], [0, 1]]);
  const large = polygon([[0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [2, 1]]);
  const { from } = morphPaths(small, large, { correspondence: 'index' });
  assert.equal(from.v.length, 6);
  assert.deepEqual(from.v.slice(0, 3), [[0, 0], [50, 0], [100, 0]]);
  sameCurve(from, small);
});

test('a target wound the other way is flipped before anything else, and its curve survives', () => {
  const cw = circle(10);
  const ccw: BezierPath = { closed: true, v: cw.v.slice().reverse(), i: cw.o.slice().reverse(), o: cw.i.slice().reverse() };
  assert.ok(Math.sign(shoelace(cw)) !== Math.sign(shoelace(ccw)));
  const { from, to } = morphPaths(cw, ccw, { correspondence: 'arclength' });
  assert.ok(Math.sign(shoelace(from)) === Math.sign(shoelace(to)));
  for (let j = 0; j < 4; j += 1) {
    assert.ok(Math.hypot((from.v[j] as Vec2)[0] - (to.v[j] as Vec2)[0], (from.v[j] as Vec2)[1] - (to.v[j] as Vec2)[1]) < 1e-9, 'a shape to itself goes nowhere');
  }
  sameCurve(to, ccw);
});

test('winding reads the curves: two vertices of a blob have no polygon area, and the bulge still decides', () => {
  const blob = (s: number): BezierPath => ({ closed: true, v: [[0, 0], [10, 0]], i: [[0, s * 5], [0, -s * 5]], o: [[0, -s * 5], [0, s * 5]] });
  const a = blob(1), b = blob(-1);
  assert.equal(shoelace(a), 0);
  const { from, to } = morphPaths(a, b, { correspondence: 'index' });
  equalLengths(from, to);
  // flipped, the second path traces the first one's direction: its out tangent at vertex 0 now points the same way
  assert.deepEqual(to.o[0], from.o[0]);
  assert.deepEqual(to.i[0], from.i[0]);
});

test('the rotation is the real minimum over a spread of shapes and start points', () => {
  const ngon = (n: number, r: number, start: number): BezierPath => polygon(Array.from({ length: n }, (_, q) => {
    const a = start + (2 * Math.PI * q) / n;
    return [Math.cos(a) * r, Math.sin(a) * r] as Vec2;
  }));
  for (const n of [3, 4, 5, 8, 12]) {
    for (const m of [3, 4, 6, 8, 13]) {
      for (const start of [0, 0.3, 1.1, 2.9]) {
        const { from, to } = morphPaths(ngon(n, 10, 0), ngon(m, 14, start), { correspondence: 'arclength' });
        equalLengths(from, to);
        isMinimal(from, to);
      }
    }
  }
  const shifted = morphPaths(polygon([[0, 0], [10, 0], [10, 10], [0, 10]]), polygon([[10, 10], [0, 10], [0, 0], [10, 0]]), { correspondence: 'arclength' });
  assert.deepEqual(shifted.to.v, shifted.from.v, 'the same square, starting elsewhere, is the same square');
});

test('an open path is never rotated: its ends stay its ends', () => {
  const a = polygon([[0, 0], [10, 0], [20, 0]], false);
  const b = polygon([[0, 5], [20, 5]], false);
  const { from, to } = morphPaths(a, b, { correspondence: 'arclength' });
  equalLengths(from, to);
  assert.deepEqual(to.v, [[0, 5], [10, 5], [20, 5]]);
  assert.equal(to.closed, false);
  // a turn of the list would match better here, and it would be a different line
  const turned = morphPaths(polygon([[0, 0], [10, 0], [20, 0]], false), polygon([[20, 0], [0, 0], [10, 0]], false), { correspondence: 'arclength' });
  assert.deepEqual(turned.to.v, [[20, 0], [0, 0], [10, 0]]);
});

test('closed against open has no key that could do it; a path of one vertex is no path', () => {
  const code = (fn: () => unknown, want: string): void => assert.throws(fn, (e: unknown) => e instanceof MotionError && e.code === want);
  code(() => morphPaths(polygon([[0, 0], [1, 0], [1, 1]], true), polygon([[0, 0], [1, 1]], false), { correspondence: 'arclength' }), 'MORPH_SUBPATH_MISMATCH');
  code(() => morphPaths(polygon([[0, 0]]), polygon([[0, 0], [1, 1]]), { correspondence: 'arclength' }), 'IR_PATH_TOO_SHORT');
});

test('degenerate paths: coincident vertices and a path of one point come out finite, with the right count', () => {
  const dot = polygon([[3, 3], [3, 3]]);
  const shape = polygon([[0, 0], [4, 0], [4, 4], [0, 4], [-1, 2]]);
  for (const correspondence of ['arclength', 'index'] as const) {
    const { from, to } = morphPaths(dot, shape, { correspondence });
    equalLengths(from, to);
    for (const p of [...from.v, ...from.i, ...from.o, ...to.v]) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
    assert.ok(from.v.every((p) => p[0] === 3 && p[1] === 3));
  }
  const spine = polygon([[0, 0], [10, 0], [10, 0], [10, 2], [0, 2], [0, 2]]);
  const { from } = morphPaths(polygon([[0, 0], [10, 0], [10, 2]]), spine, { correspondence: 'arclength' });
  assert.equal(from.v.length, 6);
});

test('the inputs are left alone, and -0 never reaches the IR', () => {
  const a = circle(10), b = polygon([[0, 0], [10, 0], [10, 10], [5, 12], [0, 10], [-2, 5]]);
  const before = JSON.stringify([a, b]);
  const { from, to } = morphPaths(a, b, { correspondence: 'arclength' });
  assert.equal(JSON.stringify([a, b]), before);
  for (const p of [...from.v, ...from.i, ...from.o, ...to.v, ...to.i, ...to.o]) assert.ok(!Object.is(p[0], -0) && !Object.is(p[1], -0));
});

test('the two keys a morph writes pass lint in a real document: equal vertices, SHAPE speeds, Menu to Close at inOutCubic', () => {
  const work = structuredClone(doc);
  const comp = work.comps[0] as AeirProject['comps'][number];
  const menu = comp.layers.find((l: Layer) => (l.figmaName ?? l.name) === 'Menu') as ShapeLayer;
  const item = (menu.contents[0] as ShapeGroup).items.find((i) => i.kind === 'path') as PathItem;
  const { from, to } = morphPaths(pathOf('Menu'), pathOf('Close'), { correspondence: 'arclength' });
  const c: KeyContext = { fps: 30, compEnd: 90, layerId: menu.id, pointer: '/contents/0/items/0/path', info: { kind: 'shape', arity: 1 }, separable: false, report: [] };
  const track = insertSegment(item.path, from, to, 0, 12, ease.inOutCubic, c);
  assert.ok(isKeyed(track));
  track.authored = { kind: 'morph', from: menu.id, to: 'fig:12:21', correspondence: 'arclength' };
  item.path = track;
  const out = compileKeys(work);
  assert.deepEqual(validate(out), []);
  assert.deepEqual(lint(out, 'ae').filter((i) => i.level === 'error'), []);
});

function menuKeys(doc: AeirProject): { t: number; v: Vec2[] }[] {
  const menu = doc.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === 'Menu') as ShapeLayer;
  const root = menu.contents[0] as ShapeGroup;
  const item = root.items.find((i) => i.kind === 'path') as PathItem;
  assert.ok(isKeyed(item.path));
  return item.path.keys.map((k) => ({ t: k.t, v: k.v.v }));
}

const morphing = (lines: string): string => script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => {
    const m = sel('Menu');
    ${lines}
  });
`);
const load = (): AeirProject => JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as AeirProject;
const MORPH = `m.path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12, ease: ease.inOutCubic });`;

test('an entrance on the morphing icon: the morph lands where the same morph on a static icon lands (L-12)', () => {
  const plain = menuKeys(runScript(morphing(MORPH), load(), { script: 'motion/test.js' }));
  // keys that end on the design place by frame 10, so at frame 12 the layer is where the static one is
  const keyed = menuKeys(runScript(morphing(`
    m.scale.keys([[0, [50, 50]], [10, [100, 100]]], { ease: ease.outCubic });
    m.position.keys([[0, [100, 200]], [10, [28, 32]]], { ease: ease.outCubic });
    ${MORPH}
  `), load(), { script: 'motion/test.js' }));
  assert.deepEqual(keyed[1]?.v, plain[1]?.v, 'sampled at frame 0 this was 144, 338 px away');
});

test('a transform keyed under the morph is read where the morph lands, and one keyed after it says so (L-12)', () => {
  const lines = runScript(morphing(`${MORPH}\n    m.position.keys([[0, [100, 200]], [10, [128, 32]]]);`), load(), { script: 'motion/test.js' }).report.filter((i) => i.code === 'MORPH_LANDING_MOVED');
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.level, 'warn');
  assert.match(lines[0]?.message ?? '', /it lands 100 px from the target at frame 12; write morphTo below those keys/);
  const inPlace = runScript(morphing(`m.path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12, inPlace: true });\n    m.position.keys([[0, [100, 200]], [10, [128, 32]]]);`), load(), { script: 'motion/test.js' });
  assert.deepEqual(inPlace.report.filter((i) => i.code === 'MORPH_LANDING_MOVED'), [], 'it was asked to stay where it stands');
});
