// Springs (section 7.3, ruling P2-23): the call, the ease and the two Figma forms. The closed form itself is proven against a
// numeric integration in src/shared/spring.test.ts; here it is the sampler the baked keys come from that is held to it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Animated, BezierPath, Keyframe, ReportItem, Vec2 } from '../../src/ir/types.ts';
import { compileTrack } from '../../src/shared/compile.ts';
import type { TrackInfo } from '../../src/shared/index.ts';
import { springSample, springSettle } from '../../src/shared/spring.ts';
import { CALIBRATION } from '../../src/calibration.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { insertKey, insertSegment, isKeyed, keysFromList, springTrack, valueAt, type KeyedTrack } from '../../src/motion/keys.ts';
import { spring } from '../../src/motion/spring.ts';
import type { KeyContext, ResolvedSpring } from '../../src/motion/types.ts';

const ONE_D: TrackInfo = { kind: 'oneD', arity: 1 };
const POSITION: TrackInfo = { kind: 'spatial', arity: 1, tanDims: 3 };
const SHAPE: TrackInfo = { kind: 'shape', arity: 1 };

function ctx(info: TrackInfo = ONE_D, report: ReportItem[] = [], over: Partial<KeyContext> = {}): KeyContext {
  return { fps: 30, compEnd: 600, layerId: 'l', pointer: '/opacity', info, separable: false, report, ...over };
}

function keyed<T>(t: Animated<T>): KeyedTrack<T> {
  assert.ok(isKeyed(t));
  return t;
}

const params = (zeta: number, stiffness = 180, mass = 1): { mass: number; stiffness: number; damping: number; velocity: number } => ({ mass, stiffness, damping: 2 * zeta * Math.sqrt(stiffness * mass), velocity: 0 });
const call = <T>(from: T, to: T, at: number, over: Partial<ResolvedSpring<T>> = {}): ResolvedSpring<T> => ({ from, to, at, clip: false, ...params(0.4), ...over });
const codes = (r: ReportItem[]): string[] => r.map((i) => i.code);

test('the baked keys are the closed form at damping ratios 0.3, 0.7 and 1.2, frame by frame, per component', () => {
  for (const fps of [24, 30, 60]) {
    for (const zeta of [0.3, 0.7, 1.2]) {
      const p = params(zeta);
      const c = ctx(POSITION, [], { fps });
      const { track, settle } = springTrack<Vec2>({ k: [0, 0] }, call<Vec2>([10, 200], [300, 40], 6, p), c);
      const t = keyed(track);
      assert.equal(t.keys.length, settle - 6 + 1, 'one key per frame from at to the settle frame');
      for (const k of t.keys.slice(0, -1)) {
        const expected = springSample({ ...p, from: [10, 200], to: [300, 40] }, (k.t - 6) / fps) as number[];
        assert.ok(Math.abs(k.v[0] - (expected[0] as number)) < 1e-6 && Math.abs(k.v[1] - (expected[1] as number)) < 1e-6, `zeta ${zeta} frame ${k.t}: ${k.v} vs ${expected}`);
      }
      assert.deepEqual(t.keys[t.keys.length - 1]?.v, [300, 40], 'the last key snaps to the target');
    }
  }
});

test('the settle frame is the one shared.springSettle finds, and it is monotone in damping up to critical', () => {
  const span = 100;
  const frames = [0.15, 0.25, 0.35, 0.5, 0.7].map((zeta) => {
    const p = params(zeta);
    const { settle } = springTrack({ k: 0 }, call(0, span, 0, p), ctx());
    assert.equal(settle, springSettle({ ...p, from: 0, to: span }, 30, 600).frame, `zeta ${zeta}`);
    return settle;
  });
  for (let i = 1; i < frames.length; i += 1) assert.ok((frames[i] as number) <= (frames[i - 1] as number), `settle frames ${frames.join(', ')} grow with damping`);
  // past critical the mass of the tail moves the other way: an overdamped spring only creeps
  const over = [1.2, 2, 4].map((zeta) => springTrack({ k: 0 }, call(0, span, 0, params(zeta)), ctx()).settle);
  for (let i = 1; i < over.length; i += 1) assert.ok((over[i] as number) > (over[i - 1] as number), `overdamped settle frames ${over.join(', ')}`);
});

test('handle.spring: LINEAR keys, the bake record, the provenance, SPRING_SETTLED, and the absolute frame comes back (P2-23)', () => {
  const r: ReportItem[] = [];
  const p = params(0.5);
  const { track, settle } = springTrack<Vec2>({ k: [348, 748] }, call<Vec2>([348, 748], [320, 640], 12, { ...p, velocity: 3 }), ctx(POSITION, r, { pointer: '/transform/position' }));
  const t = keyed(track);
  assert.ok(settle > 12, 'absolute: at + s');
  assert.equal(t.keys[0]?.t, 12);
  assert.equal(t.keys[t.keys.length - 1]?.t, settle);
  assert.deepEqual(t.baked, { kind: 'spring', from: 12, to: settle, everyFrame: 1, smooth: false, settled: 'threshold' });
  assert.deepEqual(t.authored, { kind: 'spring', mass: 1, stiffness: 180, damping: p.damping, velocity: 3, from: [348, 748], to: [320, 640], at: 12, settleFrame: settle });
  assert.equal(t.owner, 'motion');
  assert.deepEqual(codes(r), ['SPRING_SETTLED']);
  compileTrack(t, POSITION, 30);
  for (const k of t.keys) {
    assert.equal(k.ae?.interpOut, 'LINEAR');
    assert.equal(k.ae?.interpIn, 'LINEAR');
    assert.equal(k.ae?.tanIn?.length, 3);
  }
});

test('from defaults to the value at `at`: the static value, or the key the track holds there', () => {
  const c = ctx();
  const onStatic = valueAt({ k: 40 }, 10, c);
  assert.equal(onStatic, 40);
  const base = keysFromList([{ t: 0, v: 0 }, { t: 20, v: 100 }], undefined, c);
  const from = valueAt(base, 10, c);
  const { track } = springTrack(base, call(from, 0, 10), c);
  const t = keyed(track);
  assert.deepEqual([t.keys[0]?.t, t.keys[1]?.t], [0, 10]);
  assert.equal(t.keys[1]?.v, 50, 'it takes over mid-segment at the value the track had there');
  assert.notEqual(t.keys.find((k) => k.t === 20)?.v, 100, 'the key inside the run went');
});

test('clip: true stops at at + dur with the last key on the target, SPRING_CLIPPED, and clipped in the provenance', () => {
  const r: ReportItem[] = [];
  const p = params(0.2);
  const { track, settle } = springTrack({ k: 0 }, call(0, 100, 5, { ...p, dur: 10, clip: true }), ctx(ONE_D, r));
  const t = keyed(track);
  assert.equal(settle, 15);
  assert.equal(t.keys.length, 11);
  assert.equal(t.keys[10]?.v, 100);
  assert.equal(t.baked?.settled, 'clipped');
  assert.equal((t.authored as { clipped?: boolean }).clipped, true);
  assert.deepEqual(codes(r), ['SPRING_CLIPPED']);
});

test('clip with a dur longer than the spring needs: it settles first, and that is what it says', () => {
  const r: ReportItem[] = [];
  const { track, settle } = springTrack({ k: 0 }, call(0, 100, 0, { ...params(0.9), dur: 400, clip: true }), ctx(ONE_D, r));
  assert.ok(settle < 400);
  assert.equal(keyed(track).baked?.settled, 'threshold');
  assert.deepEqual(codes(r), ['SPRING_SETTLED']);
});

test('dur without clip: true is an error, as is a dur that is not a positive frame count', () => {
  const code = (fn: () => unknown, want: string): void => assert.throws(fn, (e: unknown) => e instanceof MotionError && e.code === want);
  code(() => springTrack({ k: 0 }, call(0, 1, 0, { dur: 10 }), ctx()), 'MOTION_SPRING_DUR');
  code(() => springTrack({ k: 0 }, call(0, 1, 0, { dur: 0, clip: true }), ctx()), 'MOTION_SPRING_DUR');
  code(() => springTrack({ k: 0 }, call(0, 1, 0, { dur: 1.5, clip: true }), ctx()), 'MOTION_SPRING_DUR');
  code(() => springTrack({ k: 0 }, call(0, 1, 0.5), ctx()), 'MOTION_FRAME_NOT_INTEGER');
  code(() => springTrack({ k: 0 }, call(0, 1, 0, { stiffness: 0 }), ctx()), 'MOTION_SPRING_INVALID');
});

test('the comp end stops an unsettled spring: compEnd, the last key on the target, and an undamped one ends there too', () => {
  const r: ReportItem[] = [];
  const { track, settle } = springTrack({ k: 0 }, call(0, 100, 50, params(0.1)), ctx(ONE_D, r, { compEnd: 60 }));
  const t = keyed(track);
  assert.equal(settle, 60);
  assert.equal(t.baked?.settled, 'compEnd');
  assert.equal(t.keys[t.keys.length - 1]?.v, 100);
  assert.deepEqual(codes(r), ['SPRING_CLIPPED']);
  const undamped = springTrack({ k: 0 }, call(0, 1, 0, { damping: 0 }), ctx(ONE_D, [], { compEnd: 90 }));
  assert.equal(undamped.settle, 90);
  // dur past the comp end is the comp's stop, not the clip's
  assert.equal(keyed(springTrack({ k: 0 }, call(0, 1, 50, { ...params(0.1), dur: 100, clip: true }), ctx(ONE_D, [], { compEnd: 60 })).track).baked?.settled, 'compEnd');
});

test('a spring at or past the comp end is one hold key on the target, not a crash', () => {
  for (const at of [60, 70]) {
    const r: ReportItem[] = [];
    const { track, settle } = springTrack({ k: 0 }, call(0, 100, at), ctx(ONE_D, r, { compEnd: 60 }));
    assert.equal(settle, at);
    assert.deepEqual(keyed(track).keys, [{ t: at, v: 100, hold: true }]);
    assert.deepEqual(codes(r), ['SPRING_CLIPPED']);
  }
  const last = springTrack({ k: 0 }, call(0, 100, 59), ctx(ONE_D, [], { compEnd: 60 }));
  assert.deepEqual(keyed(last.track).keys.map((k) => [k.t, k.v]), [[59, 0], [60, 100]]);
});

test('from equal to to is one hold key at `at`, settled at once, with the bake record kept for the marker', () => {
  const r: ReportItem[] = [];
  const { track, settle } = springTrack<Vec2>({ k: [5, 5] }, call<Vec2>([5, 5], [5, 5], 20), ctx(POSITION, r));
  const t = keyed(track);
  assert.equal(settle, 20);
  assert.deepEqual(t.keys, [{ t: 20, v: [5, 5], hold: true }]);
  assert.deepEqual(t.baked, { kind: 'spring', from: 20, to: 20, everyFrame: 1, smooth: false, settled: 'threshold' });
  assert.deepEqual(codes(r), ['SPRING_SETTLED']);
  const moving: ReportItem[] = [];
  springTrack({ k: 1 }, call(1, 1, 0, { velocity: 50 }), ctx(ONE_D, moving));
  assert.ok(moving.some((i) => i.message.includes('velocity 50 is ignored')), 'section 7.3 says one hold key, so the velocity goes, and the report says so');
});

test('a spring ease on .keys springs between the two keys and clips at the second (P2-23)', () => {
  const r: ReportItem[] = [];
  const t = keyed(keysFromList([{ t: 0, v: 0, ease: spring(params(0.2)) }, { t: 10, v: 100 }], undefined, ctx(ONE_D, r)));
  assert.deepEqual(t.keys.map((k) => k.t), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(t.keys[10]?.v, 100);
  assert.equal(t.baked?.settled, 'clipped');
  assert.deepEqual(codes(r), ['SPRING_CLIPPED']);
  const q: ReportItem[] = [];
  const early = keyed(keysFromList([{ t: 0, v: 0, ease: spring(params(0.9)) }, { t: 100, v: 100 }], undefined, ctx(ONE_D, q)));
  const s = early.baked?.to as number;
  assert.ok(s < 100);
  assert.deepEqual(early.keys.slice(-2).map((k) => [k.t, k.v]), [[s, 100], [100, 100]], 'settled early: on the target, and the authored key stays');
  assert.equal(early.baked?.settled, 'threshold');
  assert.deepEqual(codes(q), ['SPRING_SETTLED']);
});

test('a spring ease over equal values, or a segment past the comp end, has nothing to spring: LINEAR, no bake', () => {
  const flat = keyed(keysFromList([{ t: 0, v: 5, ease: spring(params(0.2)) }, { t: 10, v: 5 }], undefined, ctx()));
  assert.equal(flat.baked, undefined);
  assert.equal(flat.keys.length, 2);
  const past = keyed(keysFromList([{ t: 50, v: 5, ease: spring(params(0.2)) }, { t: 60, v: 9 }], undefined, ctx(ONE_D, [], { compEnd: 50 })));
  assert.equal(past.baked, undefined);
  assert.equal(past.keys.length, 2);
});

test('a spring ease on a path springs through its progress (SHAPE, the ease matrix column)', () => {
  const r: ReportItem[] = [];
  const p = (w: number): BezierPath => ({ closed: true, v: [[0, 0], [w, 0], [w, w]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] });
  const t = keyed(keysFromList([{ t: 0, v: p(10) }, { t: 30, v: p(20) }], spring(params(0.5)), ctx(SHAPE, r)));
  assert.ok(t.keys.length > 2);
  assert.equal(t.keys[t.keys.length - 1]?.t, 30);
  const mid = t.keys[6] as Keyframe<BezierPath>;
  const progress = springSample({ ...params(0.5), from: 0, to: 1 }, 6 / 30) as number;
  assert.ok(Math.abs((mid.v.v[1] as Vec2)[0] - (10 + 10 * progress)) < 1e-6);
  assert.ok(t.baked?.source, 'on a path the record does not lean on `authored`: a morph takes that field');
});

test('.to with a spring ease: no dur runs to settle, dur clips, and .from sets the start', () => {
  const c = ctx();
  const e = spring(params(0.5));
  const free = keyed(insertKey({ k: 80 }, 3, 100, e, c));
  assert.equal(free.baked?.settled, 'threshold');
  assert.equal(free.keys[0]?.v, 80, 'starts at the rest value');
  assert.equal(free.keys[0]?.t, 3);
  const clipped = keyed(insertSegment({ k: 0 }, 80, 100, 3, 5, e, c));
  assert.equal(clipped.baked?.to, 8);
  assert.equal(clipped.baked?.settled, 'clipped');
  assert.equal(clipped.keys[0]?.v, 80);
});

test('the example\'s item line: from [80, 80] to [100, 100] with stagger offsets stays inside the comp and returns nothing strange', () => {
  for (const i of [0, 1, 2, 3]) {
    const { track, settle } = springTrack<Vec2>({ k: [100, 100] }, { from: [80, 80], to: [100, 100], at: 3 * i, clip: false, mass: 1, stiffness: 180, damping: 14, velocity: 0 }, ctx({ kind: 'multiD', arity: 3 }, [], { compEnd: 60, pointer: '/transform/scale' }));
    const t = keyed(track);
    assert.ok(settle <= 60);
    assert.deepEqual(t.keys[0]?.easeOut, { x: [0, 0, 0], y: [0, 0, 0] });
    compileTrack(t, { kind: 'multiD', arity: 3 }, 30);
    assert.equal(t.keys[0]?.ae?.easeOut.length, 3);
  }
});

test('spring.bounce: zeta 1 - b, stiffness 100, mass 1, and it carries SPRING_PRESET_UNVERIFIED to wherever it is written', () => {
  const e = spring.bounce(0.3);
  assert.ok(e.kind === 'spring');
  if (e.kind !== 'spring') return;
  assert.equal(e.stiffness, 100);
  assert.equal(e.mass, 1);
  assert.ok(Math.abs(e.damping / (2 * Math.sqrt(100)) - 0.7) < 1e-12);
  const viaKeys: ReportItem[] = [];
  keysFromList([{ t: 0, v: 0 }, { t: 90, v: 1 }], e, ctx(ONE_D, viaKeys));
  assert.ok(codes(viaKeys).includes('SPRING_PRESET_UNVERIFIED'));
  assert.equal(viaKeys.find((i) => i.code === 'SPRING_PRESET_UNVERIFIED')?.level, 'warn');
  const viaTo: ReportItem[] = [];
  insertKey({ k: 0 }, 0, 1, e, ctx(ONE_D, viaTo));
  assert.ok(codes(viaTo).includes('SPRING_PRESET_UNVERIFIED'));
  assert.throws(() => spring.bounce(1.5), (x: unknown) => x instanceof MotionError && x.code === 'MOTION_SPRING_INVALID');
});

test('spring.figma: the calibration.json placeholders, with the same warning', () => {
  for (const preset of ['GENTLE', 'QUICK', 'BOUNCY', 'SLOW'] as const) {
    const e = spring.figma(preset);
    assert.ok(e.kind === 'spring');
    if (e.kind !== 'spring') continue;
    const entry = CALIBRATION.entries[`springs.${preset}@default`]?.value as { stiffness: number; damping: number };
    assert.equal(e.stiffness, entry.stiffness);
    assert.equal(e.damping, entry.damping);
    assert.match(e.unverified as string, /placeholders/);
  }
  assert.throws(() => spring.figma('ZIPPY' as 'SLOW'), (x: unknown) => x instanceof MotionError && x.code === 'MOTION_SPRING_INVALID');
});

test('spring() fills its defaults', () => {
  assert.deepEqual(spring({ stiffness: 180, damping: 14 }), { kind: 'spring', mass: 1, stiffness: 180, damping: 14, velocity: 0 });
  assert.deepEqual(spring({ mass: 2, stiffness: 1, damping: 3, velocity: 4 }), { kind: 'spring', mass: 2, stiffness: 1, damping: 3, velocity: 4 });
});

test('every and smooth on the spring: the same keys .spring() then .bake() gives, on the call and on the ease (7.3)', async () => {
  const { session } = await import('./api-util.ts');
  const onBake = session();
  onBake.api.sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });
  onBake.api.sel('Fab').position.bake({ every: 2, smooth: true });
  const want = onBake.layer('Fab').transform.position as KeyedTrack<Vec2>;
  assert.equal(want.baked?.everyFrame, 2);
  assert.ok(want.keys.some((k) => k.ae?.temporalAutoBezier === true));

  const onCall = session();
  const settle = onCall.api.sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12, every: 2, smooth: true });
  assert.deepEqual(onCall.layer('Fab').transform.position, want);
  assert.equal(settle, want.baked?.to);

  const onEase = session();
  onEase.api.sel('Fab').position.to([320, 640], { at: 12, ease: spring({ stiffness: 220, damping: 18 }), every: 2, smooth: true });
  assert.deepEqual((onEase.layer('Fab').transform.position as KeyedTrack<Vec2>).baked, want.baked);

  const nothing = session();
  nothing.api.sel('Fab').opacity.keys([[0, 0], [10, 100]], { every: 2 });
  assert.deepEqual(nothing.report.map((i) => [i.code, i.level]), [['MOTION_EASE_IGNORED', 'warn']], 'no bake to shape: said, not swallowed');
});

test("spring's from defaults to the value at `at`, mid-segment too: the one that does not jump (L-17)", () => {
  const c = ctx();
  const t = keyed(keysFromList([{ t: 0, v: 0 }, { t: 20, v: 100 }], undefined, c));
  assert.equal(valueAt(t, 10, c), 50);
});
