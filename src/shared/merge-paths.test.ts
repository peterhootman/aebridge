import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BezierPath } from '../ir/types.ts';
import { MERGE_MAX_POINTS, mergePathShapes, mergePathShapesDetail, reversePath } from './merge-paths.ts';

const square = (x: number, y: number, s: number, cw = true): BezierPath => {
  const v: [number, number][] = [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  const z: [number, number][] = v.map(() => [0, 0]);
  const p: BezierPath = { closed: true, v, i: z, o: z.map((q) => [q[0], q[1]]) };
  return cw ? p : reversePath(p);
};
const area = (p: BezierPath): number => p.v.reduce((a, q, k) => a + q[0] * (p.v[(k + 1) % p.v.length] as [number, number])[1] - (p.v[(k + 1) % p.v.length] as [number, number])[0] * q[1], 0);

test('mergePathShapes: nested EVENODD outlines alternate by winding parity (ring, then an island in the hole)', () => {
  // all drawn clockwise, as EVENODD sources often are: outer 0..100, hole 20..80, island 40..60
  const out = mergePathShapes([square(0, 0, 100), square(20, 20, 60), square(40, 40, 20)]);
  assert.deepEqual(out.map((p) => Math.sign(area(p))), [1, -1, 1]);
});

test('mergePathShapes: disjoint regions drawn either way all fill under NONZERO', () => {
  const out = mergePathShapes([square(0, 0, 10, true), square(20, 0, 10, false)]);
  assert.deepEqual(out.map((p) => Math.sign(area(p))), [1, 1]);
});

test('mergePathShapes refuses crossing outlines, open paths and more than 2000 points (input unchanged)', () => {
  const crossing = [square(0, 0, 10), square(5, 5, 10)];
  const r = mergePathShapesDetail(crossing);
  assert.deepEqual([r.merged, r.reason], [false, 'crossing']);
  assert.equal(r.paths, crossing);
  const open: BezierPath = { ...square(0, 0, 10), closed: false };
  assert.equal(mergePathShapesDetail([open]).reason, 'open-path');
  const many: BezierPath[] = Array.from({ length: Math.ceil(MERGE_MAX_POINTS / 4) + 1 }, (_, k) => square(k * 20, 0, 10));
  assert.equal(mergePathShapesDetail(many).reason, 'too-many-points');
});

test('reversePath swaps the tangents so curves keep their shape', () => {
  const p: BezierPath = { closed: true, v: [[0, 0], [10, 0], [10, 10]], i: [[0, 0], [-2, 0], [0, -2]], o: [[3, 0], [0, 3], [0, 0]] };
  const r = reversePath(p);
  assert.deepEqual(r.v, [[10, 10], [10, 0], [0, 0]]);
  assert.deepEqual(r.o, [[0, -2], [-2, 0], [0, 0]]);
  assert.deepEqual(r.i, [[0, 0], [0, 3], [3, 0]]);
});
