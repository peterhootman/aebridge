// The fake's valueAtTime for COLOR and SHAPE keys uses the units AE reports and compileAe writes (6.5): COLOR speed is
// 255 x the RGBA delta norm per second, SHAPE speed 1 per segment whatever the duration. An ease at the average speed
// with the default influence is the linear segment in either unit, so the midpoint must sit halfway (before the
// normalization a COLOR speed of 255 overshot by orders of magnitude and SHAPE progress depended on dt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newKey, valueAtTime, type Key } from './model/keys.ts';

function eased(t: number, v: unknown, speed: number): Key {
  const k = newKey(t, v, 0, false);
  k.inType = 'BEZIER';
  k.outType = 'BEZIER';
  k.inEase = [{ speed, influence: 33.333 }];
  k.outEase = [{ speed, influence: 33.333 }];
  return k;
}

test('COLOR: an ease at 255 x norm per second is the linear segment; the midpoint is halfway', () => {
  const a = [1, 0, 0, 1];
  const b = [0, 0, 1, 1];
  const dt = 2;
  const avg = (255 * Math.hypot(...a.map((x, i) => (b[i] as number) - x))) / dt;
  const keys = [eased(0, a, avg), eased(dt, b, avg)];
  const mid = valueAtTime('color', keys, dt / 2, 1) as number[];
  for (let i = 0; i < 4; i++) assert.ok(Math.abs((mid[i] as number) - ((a[i] as number) + (b[i] as number)) / 2) < 1e-3, `channel ${i}: ${mid[i]}`);
});

test('SHAPE: speed 1 is the linear segment whatever the duration', () => {
  const shape = (x: number): unknown => ({ _vertices: [[x, 0], [x + 10, 0]], _inTangents: [[0, 0], [0, 0]], _outTangents: [[0, 0], [0, 0]], _closed: false });
  for (const dt of [0.5, 4]) {
    const keys = [eased(0, shape(0), 1), eased(dt, shape(100), 1)];
    const mid = valueAtTime('shape', keys, dt / 2, 1) as { _vertices: number[][] };
    assert.ok(Math.abs((mid._vertices[0]?.[0] as number) - 50) < 1e-3, `dt ${dt}: ${mid._vertices[0]?.[0]}`);
  }
});
