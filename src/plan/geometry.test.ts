// Geometry of the plan rules: parametric shapes, polygon flattening, containment, and the mask synthesis of section 10.11.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BezierPath, Vec2 } from '../ir/types.ts';
import { anyIntersection, ellipsePath, flatten, fromTransform, insideMasks, invert, mul, nesting, outsideMasks, rectPath, roundRectPath, signedArea, transformPath, type FillGeometry } from './geometry.ts';
import { decisionId, derivedId } from './util.ts';
import { isClId } from '../ir/index.ts';
import { poly, square } from './test-util.ts';

const geom = (paths: BezierPath[], fillRule: 1 | 2 = 1): FillGeometry => ({ subpaths: paths.map((p) => ({ track: { k: p }, path: p })), fillRule, open: false, complex: false, staticOnly: false });
const modes = (ms: { mode: string; inverted: boolean }[] | null): string[] | null => (ms === null ? null : ms.map((m) => `${m.mode}${m.inverted ? '-inv' : ''}`));

test('rectangles, rounded rectangles and ellipses as Bezier paths', () => {
  const r = rectPath([50, 25], [100, 50]);
  assert.deepEqual(r.v, [
    [100, 0],
    [100, 50],
    [0, 50],
    [0, 0],
  ]);
  const rr = roundRectPath(0, 0, 100, 50, [10, 10, 10, 10]);
  assert.equal(rr.v.length, 8);
  assert.deepEqual(rr.v[0], [90, 0]);
  assert.ok(Math.abs((rr.o[0] as Vec2)[0] - 10 * 0.5522847498) < 1e-6);
  // radii clamp to half the shorter side, the AE Rect Roundness rule
  assert.deepEqual(rectPath([0, 0], [20, 10], 50).v[0], [5, -5]);
  const e = ellipsePath([0, 0], [20, 10]);
  assert.deepEqual(e.v[1], [10, 0]);
  const pts = flatten(e);
  assert.ok(pts.every((p) => Math.abs((p[0] / 10) ** 2 + (p[1] / 5) ** 2 - 1) < 0.01), 'kappa arcs stay on the ellipse');
});

test('flatten drops the duplicate closing vertex Figma leaves in; signed area gives the winding', () => {
  const dup: BezierPath = { closed: true, v: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], i: Array(5).fill([0, 0]), o: Array(5).fill([0, 0]) };
  assert.equal(flatten(dup).length, 4);
  assert.ok(signedArea(flatten(square(0, 0, 10))) > 0);
  assert.ok(signedArea(flatten(square(0, 0, 10, true))) < 0);
});

test('intersections: crossing and touching subpaths are ambiguous, nested and disjoint ones are not', () => {
  assert.equal(anyIntersection([flatten(square(0, 0, 100)), flatten(square(25, 25, 50))]), false);
  assert.equal(anyIntersection([flatten(square(0, 0, 40)), flatten(square(60, 60, 40))]), false);
  assert.equal(anyIntersection([flatten(square(0, 0, 60)), flatten(square(30, 30, 60))]), true);
  assert.equal(anyIntersection([flatten(square(0, 0, 50)), flatten(square(50, 0, 50))]), true, 'a shared edge');
  const bowtie = poly([
    [0, 0],
    [10, 10],
    [10, 0],
    [0, 10],
  ]);
  assert.equal(anyIntersection([flatten(bowtie)]), true, 'self-intersection');
  const n = nesting([flatten(square(40, 40, 20)), flatten(square(0, 0, 100)), flatten(square(20, 20, 60))]);
  assert.deepEqual(n.depth, [2, 0, 1]);
  assert.deepEqual(n.parent, [2, -1, 1]);
});

test('INSIDE masks: outermost first; ADD where the interior is filled, SUBTRACT where it is a hole', () => {
  assert.deepEqual(modes(insideMasks(geom([square(0, 0, 100)]), 'x#')), ['ADD']);
  assert.deepEqual(modes(insideMasks(geom([square(25, 25, 50, true), square(0, 0, 100)]), 'x#')), ['ADD', 'SUBTRACT'], 'sorted by depth');
  assert.deepEqual(modes(insideMasks(geom([square(0, 0, 100), square(25, 25, 50)]), 'x#')), ['ADD', 'ADD'], 'NONZERO same direction');
  assert.deepEqual(modes(insideMasks(geom([square(0, 0, 100), square(25, 25, 50)], 2), 'x#')), ['ADD', 'SUBTRACT'], 'EVENODD');
  assert.deepEqual(modes(insideMasks(geom([square(0, 0, 100), square(20, 20, 60, true), square(40, 40, 20)]), 'x#')), ['ADD', 'SUBTRACT', 'ADD']);
  // NONZERO: an island that winds like the hole stays unfilled (winding 0 + ... ) only when the sum is zero
  assert.deepEqual(modes(insideMasks(geom([square(0, 0, 100), square(20, 20, 60, true), square(40, 40, 20, true)]), 'x#')), ['ADD', 'SUBTRACT', 'ADD'], 'winding -1 inside the island is filled');
  assert.deepEqual(modes(insideMasks(geom([square(0, 0, 40), square(60, 60, 40)]), 'x#')), ['ADD', 'ADD'], 'two outer subpaths');
  assert.equal(insideMasks(geom([square(0, 0, 60), square(30, 30, 60)]), 'x#'), null);
  const ms = insideMasks(geom([square(0, 0, 100)]), 'fig:1:2#clip-');
  assert.equal(ms?.[0]?.id, 'fig:1:2#clip-1');
  assert.equal(ms?.[0]?.derivedFrom, 'fillGeometry');
});

test('OUTSIDE masks: the outer edge ADD inverted and its holes ADD; other topologies have no ADD-only form', () => {
  assert.deepEqual(modes(outsideMasks(geom([square(0, 0, 100)]), 'x#')), ['ADD-inv']);
  assert.deepEqual(modes(outsideMasks(geom([square(0, 0, 100), square(25, 25, 50, true)]), 'x#')), ['ADD-inv', 'ADD']);
  assert.deepEqual(modes(outsideMasks(geom([square(0, 0, 100), square(25, 25, 50)]), 'x#')), ['ADD-inv'], 'a same-direction nested subpath adds nothing');
  assert.equal(outsideMasks(geom([square(0, 0, 40), square(60, 60, 40)]), 'x#'), null, 'two outer subpaths');
  assert.equal(outsideMasks(geom([square(0, 0, 100), square(20, 20, 60, true), square(40, 40, 20)]), 'x#'), null, 'an island');
});

test('matrices: AE transform order and inversion', () => {
  const m = fromTransform({ anchor: [50, 25], position: [200, 100], scale: [200, 100], rotation: 90 });
  const p = transformPath(square(50, 25, 0.0001), m).v[0] as Vec2;
  assert.ok(Math.abs(p[0] - 200) < 1e-3 && Math.abs(p[1] - 100) < 1e-3, 'the anchor lands on the position');
  const id = mul(m, invert(m));
  assert.ok(Math.abs(id[0] - 1) < 1e-12 && Math.abs(id[1]) < 1e-12 && Math.abs(id[4]) < 1e-9);
});

test('derived ids are ULID-shaped cl: ids and stable; decision ids hash kind, target and params', () => {
  const a = derivedId('stroke', 'fig:1:2');
  assert.equal(a, derivedId('stroke', 'fig:1:2'));
  assert.notEqual(a, derivedId('stroke', 'fig:1:3'));
  assert.ok(isClId(a), a);
  assert.equal(decisionId('skip', 'fig:1:2', { reason: 'noPaint' }), decisionId('skip', 'fig:1:2', { reason: 'noPaint' }));
  assert.notEqual(decisionId('skip', 'fig:1:2', { reason: 'noPaint' }), decisionId('skip', 'fig:1:2', { reason: 'hiddenMask' }));
  // key order does not matter
  assert.equal(decisionId('framePaints', 't', { bg: 'a', stroke: 'b' }), decisionId('framePaints', 't', { stroke: 'b', bg: 'a' }));
});
