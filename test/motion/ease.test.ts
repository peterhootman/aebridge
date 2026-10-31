// The eases of section 7.2: what each one resolves to, and the property the exit rests on: an ease written through keys.ts,
// compiled to speed and influence and read back through aeToHandles lands within 1e-3 of the handle it started as, over a grid of
// durations, value deltas and frame rates, on every property family. Back on a spatial or SHAPE track is the one hole, and it is
// not a hole in the math: those bake (P2-8, compile.test.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeEase, BezierPath, Ease, Handle, Keyframe, PennerName, ReportItem } from '../../src/ir/types.ts';
import { compileTrack } from '../../src/shared/compile.ts';
import { bezierEasing } from '../../src/shared/cubic.ts';
import { aeToHandles, handleAt } from '../../src/shared/ease.ts';
import type { EaseKind, TrackInfo } from '../../src/shared/index.ts';
import { clampHandle } from '../../src/motion/check.ts';
import { ease, pennerValue, resolveEase } from '../../src/motion/ease.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { isKeyed, keysFromList } from '../../src/motion/keys.ts';
import { PENNER_BAKED, PENNER_CUBIC, PENNER_NAMES, PENNER_OVERSHOOT } from '../../src/motion/penner.ts';
import type { KeyContext } from '../../src/motion/types.ts';

const DURATIONS = [1, 2, 3, 7, 30, 121, 600];
const RATES = [23.976, 24, 25, 29.97, 30, 60];
const DELTAS = [1, -1, 0.001, 0.25, 123.456, -987.654, 1e6, -1e6, 1e9];

function ctx(info: TrackInfo, fps: number, report: ReportItem[] = []): KeyContext {
  return { fps, compEnd: 100000, layerId: 'l', pointer: '/p', info, separable: false, report };
}

interface Family {
  name: string;
  info: TrackInfo;
  pair(delta: number): [unknown, unknown];
}

const square = (shift: number): BezierPath => {
  const v: [number, number][] = [[0, 0], [10 + shift, 0], [10 + shift, 10], [0, 10]];
  return { closed: true, v, i: v.map(() => [0, 0]), o: v.map(() => [0, 0]) };
};

const FAMILIES: Family[] = [
  { name: 'OneD', info: { kind: 'oneD', arity: 1 }, pair: (d) => [10, 10 + d] },
  { name: 'TwoD', info: { kind: 'multiD', arity: 2 }, pair: (d) => [[1, 2], [1 + d, 2 - d / 2]] },
  { name: 'ThreeD (a Vec2 on Scale)', info: { kind: 'multiD', arity: 3 }, pair: (d) => [[100, 100], [100 + d, 100 + d]] },
  { name: 'ThreeD_SPATIAL', info: { kind: 'spatial', arity: 1, tanDims: 3 }, pair: (d) => [[5, 5], [5 + d, 5 - d / 3]] },
  { name: 'TwoD_SPATIAL', info: { kind: 'spatial', arity: 1, tanDims: 2 }, pair: (d) => [[0, 0], [d, 0]] },
  { name: 'COLOR', info: { kind: 'color', arity: 1 }, pair: (d) => [[0.1, 0.2, 0.3], [0.1 + d, 0.2, 0.3 - d]] },
  { name: 'SHAPE', info: { kind: 'shape', arity: 1 }, pair: (d) => [square(0), square(d)] },
];

function roundTrip(f: Family, e: Ease | undefined, frames: number, fps: number, delta: number): { first: Keyframe<unknown>; last: Keyframe<unknown>; back: { out: Handle; in: Handle; hold: boolean } } {
  const [from, to] = f.pair(delta);
  const c = ctx(f.info, fps);
  const track = keysFromList<unknown>([{ t: 0, v: from, ease: e }, { t: frames, v: to }], undefined, c);
  assert.ok(isKeyed(track));
  compileTrack(track, f.info, fps);
  const first = track.keys[0] as Keyframe<unknown>, last = track.keys[1] as Keyframe<unknown>;
  const a = first.ae, b = last.ae;
  assert.ok(a && b);
  const back = aeToHandles({ from, to, dur: frames / fps, kind: f.info.kind as EaseKind, interpOut: a.interpOut, interpIn: b.interpIn, easeOut: a.easeOut, easeIn: b.easeIn });
  return { first, last, back };
}

function near(actual: number, expected: number, why: string): void {
  assert.ok(Math.abs(actual - expected) <= 1e-3, `${why}: expected ${expected}, got ${actual}`);
}

test('every cubic in the table, plus custom cubics, holds within 1e-3 over the grid on every family', () => {
  const custom: Ease[] = [ease.cubic(0.25, 0.1, 0.25, 1), ease.cubic(0.42, 0, 1, 1), ease.cubic(0, 0, 0.58, 1), ease.cubic(0.1, 0.9, 0.9, 0.1)];
  const named = (Object.keys(PENNER_CUBIC) as PennerName[]).map((name) => ease[name]);
  let checks = 0;
  for (const e of [...named, ...custom]) {
    const r = resolveEase(e);
    assert.equal(r.mode, 'cubic');
    if (r.mode !== 'cubic') continue;
    const overshoot = [r.out.y as number, r.in.y as number].some((y) => y < 0 || y > 1);
    for (const f of FAMILIES) {
      // baked instead, with the same reason everywhere: AE cannot hold it, see compile.test.ts
      if (overshoot && (f.info.kind === 'spatial' || f.info.kind === 'shape')) continue;
      const dims = Math.max(1, f.info.arity);
      for (const frames of DURATIONS) {
        for (const fps of RATES) {
          for (const delta of DELTAS) {
            const { back } = roundTrip(f, e, frames, fps, delta);
            const why = `${JSON.stringify(e)} on ${f.name}, ${frames} frames at ${fps}, delta ${delta}`;
            const refOut = clampHandle(r.out), refIn = clampHandle(r.in);
            for (let k = 0; k < dims; k += 1) {
              // the third element of Scale has no delta, so its y is not there to read (P2-29)
              const zero = f.info.kind === 'multiD' && k >= 2;
              const o = handleAt(back.out, k), i = handleAt(back.in, k);
              near(o.x, refOut.x as number, `${why} o.x`);
              near(i.x, refIn.x as number, `${why} i.x`);
              if (!zero) {
                near(o.y, refOut.y as number, `${why} o.y`);
                near(i.y, refIn.y as number, `${why} i.y`);
              }
              checks += 4;
            }
          }
        }
      }
    }
  }
  assert.ok(checks > 100000, `${checks} checks`);
});

test('a zero delta: speed 0, the influence survives, and only y is lost, which the check skips (P2-29); SHAPE keeps both', () => {
  for (const e of [ease.outCubic, ease.inOutSine, ease.cubic(0.3, 0.1, 0.7, 0.9)]) {
    const r = resolveEase(e);
    assert.equal(r.mode, 'cubic');
    if (r.mode !== 'cubic') continue;
    for (const f of FAMILIES) {
      for (const frames of [1, 2, 600]) {
        const { first, last, back } = roundTrip(f, e, frames, 29.97, 0);
        const o = handleAt(back.out, 0), i = handleAt(back.in, 0);
        near(o.x, r.out.x as number, `${f.name} o.x`);
        near(i.x, r.in.x as number, `${f.name} i.x`);
        assert.equal(first.ae?.interpOut, 'BEZIER', f.name);
        if (f.info.kind === 'shape') {
          near(o.y, r.out.y as number, 'SHAPE o.y');
          near(i.y, r.in.y as number, 'SHAPE i.y');
        } else {
          for (const a of [...(first.ae?.easeOut as AeEase[]), ...(last.ae?.easeIn as AeEase[])]) assert.equal(a.speed, 0, f.name);
        }
      }
    }
  }
});

test('linear: LINEAR on both keys at the average speed, and the diagonal handles read back as a diagonal, over the grid', () => {
  for (const f of FAMILIES) {
    for (const e of [undefined, ease.linear]) {
      for (const frames of DURATIONS) {
        for (const fps of RATES) {
          for (const delta of [0, ...DELTAS]) {
            const { first, last, back } = roundTrip(f, e, frames, fps, delta);
            assert.equal(first.ae?.interpOut, 'LINEAR', f.name);
            assert.equal(last.ae?.interpIn, 'LINEAR', f.name);
            assert.equal(first.ae?.easeOut[0]?.influence, 100 / 6);
            const o = handleAt(back.out, 0), i = handleAt(back.in, 0);
            near(o.x, o.y, `${f.name} out on the diagonal`);
            near(i.x, i.y, `${f.name} in on the diagonal`);
          }
        }
      }
    }
  }
  const { first } = roundTrip(FAMILIES[0] as Family, ease.linear, 30, 30, 50);
  assert.equal(first.ae?.easeOut[0]?.speed, 50);
});

test('hold: HOLD out of the first key, and aeToHandles says so, over the grid', () => {
  for (const f of FAMILIES) {
    for (const frames of DURATIONS) {
      for (const fps of RATES) {
        for (const delta of [0, ...DELTAS]) {
          const { first, last, back } = roundTrip(f, ease.hold, frames, fps, delta);
          assert.equal(first.hold, true);
          assert.equal(first.ae?.interpOut, 'HOLD', f.name);
          assert.equal(last.ae?.interpIn, 'HOLD', f.name);
          assert.equal(back.hold, true);
        }
      }
    }
  }
});

test('Elastic and Bounce bake: LINEAR keys on every frame that are the formula, both ends exact, over the grid', () => {
  for (const name of PENNER_BAKED) {
    for (const frames of DURATIONS) {
      for (const fps of [23.976, 30, 60]) {
        for (const delta of [0, 1, -987.654, 1e6]) {
          const f = FAMILIES[0] as Family;
          const [from, to] = f.pair(delta) as [number, number];
          const c = ctx(f.info, fps);
          const t = keysFromList<number>([{ t: 0, v: from }, { t: frames, v: to }], ease[name], c);
          assert.ok(isKeyed(t));
          assert.equal(t.keys.length, frames + 1);
          assert.equal(t.baked?.kind, name.endsWith('Elastic') ? 'elastic' : 'bounce');
          assert.deepEqual(t.authored, { kind: 'penner', name });
          assert.equal(t.keys[0]?.v, from);
          assert.equal(t.keys[frames]?.v, to);
          t.keys.slice(1, -1).forEach((k) => {
            const want = from + (to - from) * pennerValue(name, k.t / frames);
            assert.ok(Math.abs(k.v - want) <= 1e-6 * Math.max(1, Math.abs(want)), `${name} frame ${k.t} of ${frames}: ${k.v} vs ${want}`);
          });
          compileTrack(t, f.info, fps);
          for (const k of t.keys) assert.ok(k.ae?.interpOut === 'LINEAR' && k.ae?.interpIn === 'LINEAR', name);
        }
      }
    }
  }
});

test('ease.ae and aeEasyEase are the literal numbers on every family, and read back as handles where a handle can hold them', () => {
  for (const e of [ease.aeEasyEase, ease.ae(0, 33.33, 0, 75), ease.ae(40, 20, 80, 10)]) {
    const r = resolveEase(e);
    assert.equal(r.mode, 'ae');
    if (r.mode !== 'ae') continue;
    for (const f of FAMILIES) {
      for (const frames of [1, 2, 30, 600]) {
        for (const fps of RATES) {
          for (const delta of [1, -7.5, 1234.5]) {
            const { first, last, back } = roundTrip(f, e, frames, fps, delta);
            // the third element of Scale does not move, so it takes no speed (L-13)
            const flat = (k: number, a: AeEase, want: AeEase): void => assert.deepEqual(a, f.info.kind === 'multiD' && k >= 2 ? { speed: 0, influence: want.influence } : want);
            (first.ae?.easeOut as AeEase[]).forEach((a, k) => flat(k, a, r.out));
            (last.ae?.easeIn as AeEase[]).forEach((a, k) => flat(k, a, r.in));
            assert.equal(first.easeOut, undefined, 'no handles beside the literal numbers (P2-10)');
            assert.equal(last.easeIn, undefined);
            // a speed past the segment is legal in AE (measured p04) and has no handle: aeToHandles cuts its influence, as
            // Bodymovin does, so the literal numbers are the only truth there and tier 'bit' is what holds them
            const overflow = (f.info.kind === 'spatial' || f.info.kind === 'shape') && (r.out.speed > 0 || r.in.speed > 0);
            if (overflow) continue;
            near(handleAt(back.out, 0).x, r.out.influence / 100, `${f.name} o.x`);
            near(handleAt(back.in, 0).x, 1 - r.in.influence / 100, `${f.name} i.x`);
          }
        }
      }
    }
  }
});

test('the table: 30 names, 24 cubic and 6 baked, and Back is the only cubic row that overshoots', () => {
  assert.equal(PENNER_NAMES.length, 30);
  assert.equal(PENNER_BAKED.length, 6);
  for (const name of PENNER_NAMES) {
    const r = resolveEase(ease[name]);
    if (PENNER_BAKED.includes(name)) {
      assert.equal(r.mode, 'bake', name);
      if (r.mode === 'bake') {
        assert.equal(r.kind, name.endsWith('Elastic') ? 'elastic' : 'bounce');
        assert.deepEqual(r.authored, { kind: 'penner', name });
      }
    } else {
      assert.equal(r.mode, 'cubic', name);
      if (r.mode !== 'cubic') continue;
      assert.deepEqual(r.authored, { kind: 'penner', name });
      const c = PENNER_CUBIC[name] as readonly number[];
      assert.deepEqual([r.out.x, r.out.y, r.in.x, r.in.y], [...c]);
      const over = [c[1] as number, c[3] as number].some((y) => y < 0 || y > 1);
      assert.equal(over, PENNER_OVERSHOOT.includes(name), name);
    }
  }
});

test('resolveEase: undefined is linear; hold, cubic and spring as written', () => {
  assert.deepEqual(resolveEase(undefined), { mode: 'linear' });
  assert.deepEqual(resolveEase(ease.linear), { mode: 'linear' });
  assert.deepEqual(resolveEase(ease.hold), { mode: 'hold' });
  assert.deepEqual(resolveEase(ease.cubic(0.1, 0.2, 0.3, 0.4)), { mode: 'cubic', out: { x: 0.1, y: 0.2 }, in: { x: 0.3, y: 0.4 }, authored: { kind: 'cubic', x1: 0.1, y1: 0.2, x2: 0.3, y2: 0.4 } });
  assert.deepEqual(resolveEase({ kind: 'spring', mass: 1, stiffness: 100, damping: 10, velocity: 2 }), { mode: 'spring', mass: 1, stiffness: 100, damping: 10, velocity: 2 });
});

test('a wrong ease is an error at the call, never a straight line', () => {
  const code = (fn: () => unknown, want: string): void => assert.throws(fn, (e: unknown) => e instanceof MotionError && e.code === want, want);
  code(() => (ease as unknown as Record<string, Ease>)['outQuintt'], 'MOTION_EASE_UNKNOWN');
  code(() => resolveEase({ kind: 'nope' } as unknown as Ease), 'MOTION_EASE_UNKNOWN');
  code(() => resolveEase({ kind: 'penner', name: 'outWobble' as PennerName }), 'MOTION_EASE_UNKNOWN');
  code(() => resolveEase(ease.cubic(Number.NaN, 0, 1, 1)), 'IR_NAN');
  code(() => resolveEase(ease.ae(0, 0, 0, 50)), 'IR_INFLUENCE_RANGE');
  code(() => resolveEase(ease.ae(0, 50, 0, 101)), 'IR_INFLUENCE_RANGE');
  code(() => resolveEase({ kind: 'spring', mass: 0, stiffness: 100, damping: 10, velocity: 0 }), 'MOTION_SPRING_INVALID');
  code(() => resolveEase({ kind: 'spring', mass: 1, stiffness: -1, damping: 10, velocity: 0 }), 'MOTION_SPRING_INVALID');
  code(() => resolveEase({ kind: 'spring', mass: 1, stiffness: 100, damping: -1, velocity: 0 }), 'MOTION_SPRING_INVALID');
});

test('pennerValue: the easings.net formulas at points worked by hand, exact ends, and the mirror of each pair', () => {
  const close = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  close(pennerValue('outBounce', 0.5), 0.765625);
  close(pennerValue('inBounce', 0.5), 0.234375);
  close(pennerValue('inOutBounce', 0.25), 0.1171875);
  close(pennerValue('outElastic', 0.5), 1.015625); // sin(150 degrees) / 32 + 1
  close(pennerValue('inElastic', 0.5), -0.015625);
  close(pennerValue('inOutElastic', 0.5), 0.5);
  for (const name of PENNER_NAMES) {
    assert.equal(pennerValue(name, 0), 0, name);
    assert.equal(pennerValue(name, 1), 1, name);
    assert.equal(pennerValue(name, -1), 0, name);
    assert.equal(pennerValue(name, 2), 1, name);
  }
  for (let u = 0.05; u < 1; u += 0.05) {
    close(pennerValue('inBounce', u), 1 - pennerValue('outBounce', 1 - u));
    close(pennerValue('inElastic', u), 1 - pennerValue('outElastic', 1 - u));
    close(pennerValue('inOutBounce', u), 1 - pennerValue('inOutBounce', 1 - u));
    const c = PENNER_CUBIC.outQuint as readonly [number, number, number, number];
    close(pennerValue('outQuint', u), bezierEasing(c[0], c[1], c[2], c[3], u));
  }
});
