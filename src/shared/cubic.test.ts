import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bezierEasing, cubicExtent, cubicLength, cubicPoint } from './cubic.ts';

// A transcription of Bodymovin's getCurveLength (keyframeHelper.jsx) as the oracle.
function bodymovinLength(initPos: number[], endPos: number[], outBezier: number[], inBezier: number[]): number {
  const curveSegments = 200;
  let lastPoint: number[] | null = null;
  let addedLength = 0;
  for (let k = 0; k < curveSegments; k += 1) {
    const point: number[] = [];
    const perc = k / (curveSegments - 1);
    let ptDistance = 0;
    for (let i = 0; i < outBezier.length; i += 1) {
      const absTo = initPos[i]! + outBezier[i]!;
      const absTi = endPos[i]! + inBezier[i]!;
      const t1 = initPos[i]! + (absTo - initPos[i]!) * perc;
      const t2 = absTo + (absTi - absTo) * perc;
      const t3 = absTi + (endPos[i]! - absTi) * perc;
      const l1 = t1 + (t2 - t1) * perc;
      const l2 = t2 + (t3 - t2) * perc;
      const pt = l1 + (l2 - l1) * perc;
      point.push(pt);
      if (lastPoint !== null) ptDistance += (pt - lastPoint[i]!) ** 2;
    }
    addedLength += Math.sqrt(ptDistance);
    lastPoint = point;
  }
  return addedLength;
}

test('cubicLength matches Bodymovin getCurveLength to the bit', () => {
  const cases: [number[], number[], number[], number[]][] = [
    [[0, 0, 0], [100, 0, 0], [30, -40, 0], [-30, -40, 0]],
    [[10, 20], [-50, 5], [0, 0], [0, 0]],
    [[0, 0], [0, 0], [25, 25], [-25, 25]],
  ];
  for (const [p0, p3, to, ti] of cases) {
    const p1 = p0.map((x, i) => x + to[i]!), p2 = p3.map((x, i) => x + ti[i]!);
    assert.equal(cubicLength(p0, p1, p2, p3), bodymovinLength(p0, p3, to, ti));
  }
});

test('cubicLength on a straight segment is the chord, on a quarter circle close to pi r / 2', () => {
  assert.ok(Math.abs(cubicLength([0, 0], [30, 0], [70, 0], [100, 0]) - 100) < 1e-9);
  const kappa = 0.552285;
  const r = 50;
  const quarter = cubicLength([0, r], [kappa * r, r], [r, kappa * r], [r, 0]);
  const exact = (Math.PI * r) / 2;
  assert.ok(Math.abs(quarter - exact) / exact < 1e-3, `quarter ${quarter} vs ${exact}`);
  assert.ok(Math.abs(cubicLength([0, 0], [0, 0], [0, 0], [100, 0], 2) - 100) < 1e-9);
});

test('cubicExtent finds the interior extremum and cubicPoint evaluates the curve', () => {
  const e = cubicExtent([0, 0], [0, -100], [100, -100], [100, 0]);
  assert.deepEqual(e.min, [0, -75]);
  assert.deepEqual(e.max, [100, 0]);
  const mid = cubicPoint([0, 0], [0, -100], [100, -100], [100, 0], 0.5);
  assert.deepEqual(mid, [50, -75]);
  const flat = cubicExtent([0, 0], [10, 0], [20, 0], [30, 0]);
  assert.deepEqual(flat.min, [0, 0]);
  assert.deepEqual(flat.max, [30, 0]);
});

test('bezierEasing solves the timing curve', () => {
  assert.equal(bezierEasing(0.25, 0.25, 0.75, 0.75, 0.3), 0.3);
  assert.ok(Math.abs(bezierEasing(0.42, 0, 0.58, 1, 0.5) - 0.5) < 1e-6);
  let prev = 0;
  for (let x = 0; x <= 1; x += 0.05) {
    const y = bezierEasing(0.42, 0, 0.58, 1, x);
    assert.ok(y >= prev - 1e-9);
    prev = y;
  }
  assert.equal(bezierEasing(0.42, 0, 0.58, 1, 0), 0);
  assert.equal(bezierEasing(0.42, 0, 0.58, 1, 1), 1);
  // overshoot (easeOutBack) exceeds 1 inside the segment
  assert.ok(bezierEasing(0.34, 1.56, 0.64, 1, 0.6) > 1);
});
