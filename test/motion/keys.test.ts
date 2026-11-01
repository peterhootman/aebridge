// keys.ts: what each verb does to a track, the rulings P2-5 and P2-10, and the degenerate shapes a script can hand it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeEase, Animated, BezierPath, Keyframe, ReportItem, TextDocument, Vec2 } from '../../src/ir/types.ts';
import { compileTrack } from '../../src/shared/compile.ts';
import { bezierEasing } from '../../src/shared/cubic.ts';
import { DEFAULT_INFLUENCE } from '../../src/shared/ease.ts';
import type { TrackInfo } from '../../src/shared/index.ts';
import { squirclePath } from '../../src/shared/squircle.ts';
import { ease } from '../../src/motion/ease.ts';
import { MotionError } from '../../src/motion/errors.ts';
import {
  bakeTrack, insertHold, insertKey, insertSegment, isKeyed, keysFromList, squircleContext, squircleTrack, springTrack, valueAt,
  type KeyedTrack,
} from '../../src/motion/keys.ts';
import { spring } from '../../src/motion/spring.ts';
import type { KeyContext } from '../../src/motion/types.ts';

const ONE_D: TrackInfo = { kind: 'oneD', arity: 1 };
const SCALE: TrackInfo = { kind: 'multiD', arity: 3 };
const POSITION: TrackInfo = { kind: 'spatial', arity: 1, tanDims: 3 };
const COLOR: TrackInfo = { kind: 'color', arity: 1 };
const SHAPE: TrackInfo = { kind: 'shape', arity: 1 };
const DOC: TrackInfo = { kind: 'hold', arity: 0 };

function ctx(info: TrackInfo = ONE_D, report: ReportItem[] = [], over: Partial<KeyContext> = {}): KeyContext {
  return { fps: 30, compEnd: 300, layerId: 'l', pointer: '/opacity', info, separable: false, report, ...over };
}

function keyed<T>(t: Animated<T>): KeyedTrack<T> {
  assert.ok(isKeyed(t), 'expected a keyed track');
  return t;
}

function rejects(fn: () => unknown, code: string): void {
  assert.throws(fn, (e: unknown) => e instanceof MotionError && e.code === code, code);
}

const frames = <T>(t: Animated<T>): number[] => keyed(t).keys.map((k) => k.t);
const values = <T>(t: Animated<T>): T[] => keyed(t).keys.map((k) => k.v);
const codes = (r: ReportItem[]): string[] => r.map((i) => i.code);

const OUT_LINEAR = { x: [0], y: [0] }, IN_LINEAR = { x: [1], y: [1] };

test('keys: no ease anywhere is linear, every key carries its side of it, and the track says who wrote it', () => {
  const t = keyed(keysFromList([{ t: 0, v: 0 }, { t: 10, v: 5 }, { t: 20, v: 1 }], undefined, ctx()));
  assert.equal(t.owner, 'motion');
  assert.deepEqual(t.keys, [
    { t: 0, v: 0, easeOut: OUT_LINEAR },
    { t: 10, v: 5, easeOut: OUT_LINEAR, easeIn: IN_LINEAR },
    { t: 20, v: 1, easeIn: IN_LINEAR },
  ]);
  assert.equal(t.authored, undefined);
});

test('keys: KeyOpts.ease covers every segment, the handles fit the track, and the ease is the track\'s `authored`', () => {
  const t = keyed(keysFromList([{ t: 0, v: 0 }, { t: 18, v: 100 }], ease.outCubic, ctx()));
  assert.deepEqual(t.keys[0]?.easeOut, { x: [0.33], y: [1] });
  assert.deepEqual(t.keys[1]?.easeIn, { x: [0.68], y: [1] });
  assert.deepEqual(t.authored, { kind: 'penner', name: 'outCubic' });
  const scale = keyed(keysFromList<Vec2>([{ t: 0, v: [100, 100] }, { t: 18, v: [50, 50] }], ease.outCubic, ctx(SCALE)));
  assert.deepEqual(scale.keys[0]?.easeOut, { x: [0.33, 0.33, 0.33], y: [1, 1, 1] }, 'three eases on Scale, measured p04');
  const position = keyed(keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 18, v: [5, 5] }], ease.outCubic, ctx(POSITION)));
  assert.deepEqual(position.keys[0]?.easeOut, { x: 0.33, y: 1 }, 'scalar on spatial');
  const color = keyed(keysFromList<number[]>([{ t: 0, v: [0, 0, 0] }, { t: 18, v: [1, 1, 1] }], ease.outCubic, ctx(COLOR)));
  assert.deepEqual(color.keys[0]?.easeOut, { x: [0.33], y: [1] }, 'one ease on COLOR');
});

test('keys: the ease of a key leaves it (P2-10), beats KeyOpts, and two eases on one track mean no `authored`', () => {
  const r: ReportItem[] = [];
  const t = keyed(keysFromList([{ t: 0, v: 0, ease: ease.inCubic }, { t: 10, v: 5 }, { t: 20, v: 1, ease: ease.outCubic }], ease.outQuad, ctx(ONE_D, r)));
  assert.deepEqual(t.keys[0]?.easeOut, { x: [0.32], y: [0] });
  assert.deepEqual(t.keys[1]?.easeIn, { x: [0.67], y: [0] });
  assert.deepEqual(t.keys[1]?.easeOut, { x: [0.5], y: [1] });
  assert.deepEqual(t.keys[2]?.easeIn, { x: [0.89], y: [1] });
  assert.equal(t.keys[2]?.easeOut, undefined);
  assert.equal(t.authored, undefined);
  assert.deepEqual(codes(r), ['MOTION_EASE_IGNORED'], 'the last key has no segment to shape');
});

test('keys: frames are ascending integers, never sorted; a list of one key with an ease reports it', () => {
  rejects(() => keysFromList([{ t: 10, v: 0 }, { t: 5, v: 1 }], undefined, ctx()), 'IR_KEY_ORDER');
  rejects(() => keysFromList([{ t: 10, v: 0 }, { t: 10, v: 1 }], undefined, ctx()), 'IR_KEY_ORDER');
  rejects(() => keysFromList([], undefined, ctx()), 'IR_KEY_ORDER');
  rejects(() => keysFromList([{ t: 1.5, v: 0 }], undefined, ctx()), 'MOTION_FRAME_NOT_INTEGER');
  const r: ReportItem[] = [];
  const t = keyed(keysFromList([{ t: 4, v: 7 }], ease.outCubic, ctx(ONE_D, r)));
  assert.deepEqual(t.keys, [{ t: 4, v: 7 }]);
  assert.deepEqual(codes(r), ['MOTION_EASE_IGNORED']);
});

test('a one-key track compiles to one LINEAR key with no segment on either side', () => {
  const t = keyed(keysFromList([{ t: 12, v: 3 }], undefined, ctx()));
  compileTrack(t, ONE_D, 30);
  assert.deepEqual(t.keys[0]?.ae, { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: DEFAULT_INFLUENCE }], easeOut: [{ speed: 0, influence: DEFAULT_INFLUENCE }] });
});

test('hold ease: the key holds, the segment has no handles, and the last key stays eased in as HOLD', () => {
  const t = keyed(keysFromList([{ t: 0, v: 0 }, { t: 10, v: 5 }], ease.hold, ctx()));
  assert.deepEqual(t.keys, [{ t: 0, v: 0, hold: true }, { t: 10, v: 5 }]);
  compileTrack(t, ONE_D, 30);
  assert.equal(t.keys[0]?.ae?.interpOut, 'HOLD');
  assert.equal(t.keys[1]?.ae?.interpIn, 'HOLD');
});

test('TEXT_DOCUMENT: every key is a hold key whatever was asked, and the compile writes HOLD with no eases', () => {
  const doc = (text: string): TextDocument => ({ text, font: 'f', size: 10, tracking: 0, leading: 12, justification: 0, runs: [] });
  const r: ReportItem[] = [];
  const t = keyed(keysFromList([{ t: 0, v: doc('a') }, { t: 10, v: doc('b') }], ease.outCubic, ctx(DOC, r, { pointer: '/doc' })));
  assert.deepEqual(t.keys.map((k) => k.hold), [true, true]);
  assert.deepEqual([t.keys[0]?.easeOut, t.keys[1]?.easeIn], [undefined, undefined]);
  assert.ok(codes(r).includes('MOTION_EASE_IGNORED'));
  compileTrack(t, DOC, 30);
  assert.deepEqual(t.keys[0]?.ae, { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] });
  const added = keyed(insertKey(t, 20, doc('c'), undefined, ctx(DOC)));
  assert.deepEqual(added.keys.map((k) => k.hold), [true, true, true]);
  const seg = keyed(insertSegment(t, doc('x'), doc('y'), 30, 5, ease.linear, ctx(DOC, r)));
  assert.deepEqual(seg.keys.map((k) => k.hold), [true, true, true, true]);
});

test('ease.ae: Out on the first key, In on the second, repeated to the arity, literal, with no handles beside them (P2-10)', () => {
  const t = keyed(keysFromList([{ t: 0, v: -6 }, { t: 24, v: 0 }], ease.ae(0, 33.33, 5, 75), ctx()));
  const a = t.keys[0]?.ae, b = t.keys[1]?.ae;
  assert.deepEqual(a?.easeOut, [{ speed: 5, influence: 75 }]);
  assert.deepEqual(b?.easeIn, [{ speed: 0, influence: 33.33 }]);
  assert.equal(t.keys[0]?.easeOut, undefined);
  assert.equal(t.keys[1]?.easeIn, undefined);
  assert.deepEqual([a?.interpIn, a?.interpOut, b?.interpIn, b?.interpOut], ['BEZIER', 'BEZIER', 'BEZIER', 'BEZIER']);
  assert.deepEqual([a?.temporalContinuous, a?.temporalAutoBezier], [false, false]);
  assert.deepEqual(t.authored, { kind: 'ae', speedIn: 0, influenceIn: 33.33, speedOut: 5, influenceOut: 75 });
  const scale = keyed(keysFromList<Vec2>([{ t: 0, v: [10, 20] }, { t: 24, v: [20, 40] }], ease.aeEasyEase, ctx(SCALE)));
  assert.deepEqual(scale.keys[0]?.ae?.easeOut, [{ speed: 0, influence: 33.33 }, { speed: 0, influence: 33.33 }, { speed: 0, influence: 33.33 }]);
});

test('ease.ae beside another ease: the other side of the key comes from the handles, so the block is whole, and `authored` is gone', () => {
  const t = keyed(keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 10, v: 30, ease: ease.ae(7, 40, 9, 60) }, { t: 20, v: 60 }], undefined, ctx()));
  const mid = t.keys[1] as Keyframe<number>;
  assert.deepEqual(mid.ae?.easeOut, [{ speed: 9, influence: 60 }]);
  // in side of the cubic segment: (1 - y) d / ((1 - x) dur) with y 1: speed 0 at influence 32
  const inSide = mid.ae?.easeIn[0] as AeEase;
  assert.ok(Math.abs(inSide.speed) < 1e-9);
  assert.ok(Math.abs(inSide.influence - 32) < 1e-9);
  assert.deepEqual(mid.easeIn, { x: [0.68], y: [1] }, 'the handles of the cubic side stay');
  assert.equal(mid.easeOut, undefined);
  assert.equal(t.authored, undefined);
  // the keys with no literal side get theirs from the compile, untouched
  assert.equal(t.keys[0]?.ae, undefined);
  compileTrack(t, ONE_D, 30);
  assert.deepEqual(t.keys[1]?.ae?.easeOut, [{ speed: 9, influence: 60 }], 'compileAe leaves the block alone');
});

test('ease.ae next to a hold and to linear: HOLD stays, LINEAR turns BEZIER as a set ease does in AE (p04)', () => {
  const t = keyed(keysFromList([{ t: 0, v: 0, ease: ease.hold }, { t: 10, v: 30, ease: ease.ae(1, 50, 2, 50) }, { t: 20, v: 60 }], undefined, ctx()));
  assert.deepEqual([t.keys[1]?.ae?.interpIn, t.keys[1]?.ae?.interpOut], ['HOLD', 'BEZIER']);
  const l = keyed(keysFromList([{ t: 0, v: 0, ease: ease.linear }, { t: 10, v: 30, ease: ease.ae(1, 50, 2, 50) }, { t: 20, v: 60 }], undefined, ctx()));
  assert.deepEqual([l.keys[1]?.ae?.interpIn, l.keys[1]?.ae?.interpOut], ['BEZIER', 'BEZIER']);
  assert.deepEqual(l.keys[1]?.ae?.easeIn, [{ speed: 90, influence: DEFAULT_INFLUENCE }], 'the average speed: the segment stays straight');
});

test('ease.ae on a spatial track: tangents complete the block, and a negative speed is written as the 0 AE would store (p04)', () => {
  const r: ReportItem[] = [];
  const t = keyed(keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 30, v: [100, 0] }], ease.ae(-40, 50, 20, 50), ctx(POSITION, r, { pointer: '/transform/position' })));
  assert.deepEqual(t.keys[1]?.ae?.easeIn, [{ speed: 0, influence: 50 }]);
  assert.deepEqual(t.keys[0]?.ae?.easeOut, [{ speed: 20, influence: 50 }]);
  assert.deepEqual(t.keys[0]?.ae?.tanOut, [0, 0, 0]);
  assert.equal(t.keys[0]?.ae?.spatialAutoBezier, false);
  assert.ok(codes(r).includes('EASE_HANDLE_CLAMPED'));
});

test('a cubic x outside [0.01, 0.99] is kept for the preview and reported; outside [0, 1] it cannot stand and is clamped', () => {
  const r: ReportItem[] = [];
  const t = keyed(keysFromList([{ t: 0, v: 0 }, { t: 10, v: 1 }], ease.inCirc, ctx(ONE_D, r)));
  assert.deepEqual(t.keys[1]?.easeIn, { x: [1], y: [0.45] });
  assert.deepEqual(r.map((i) => [i.code, i.level]), [['EASE_HANDLE_CLAMPED', 'info']]);
  compileTrack(t, ONE_D, 30);
  assert.ok(Math.abs((t.keys[1]?.ae?.easeIn[0] as AeEase).influence - 1) < 1e-9, 'the compile has x at 0.99');
  const w: ReportItem[] = [];
  const out = keyed(keysFromList([{ t: 0, v: 0 }, { t: 10, v: 1 }], ease.cubic(1.4, 0, -0.2, 1), ctx(ONE_D, w)));
  assert.deepEqual([out.keys[0]?.easeOut?.x, out.keys[1]?.easeIn?.x], [[1], [0]]);
  assert.ok(w.every((i) => i.level === 'warn' && i.code === 'EASE_HANDLE_CLAMPED'));
});

test('.from.to on a static track: two keys, and the rest value before them is the first key\'s', () => {
  const t = keyed(insertSegment({ k: 50 }, 0, 100, 10, 20, ease.outCubic, ctx()));
  assert.deepEqual(frames(t), [10, 30]);
  assert.deepEqual(values(t), [0, 100]);
  assert.deepEqual(t.authored, { kind: 'penner', name: 'outCubic' });
  assert.equal(t.owner, 'motion');
});

test('.to merges: the keys inside the range go, the rest stay, and the cut segments keep their shape on both sides (P2-5)', () => {
  const base = keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 20, v: 20, ease: ease.inCubic }, { t: 40, v: 40, ease: ease.linear }, { t: 60, v: 60 }], undefined, ctx());
  const t = keyed(insertSegment(base, 5, 15, 10, 25, ease.inOutSine, ctx()));
  assert.deepEqual(frames(t), [0, 10, 35, 40, 60]);
  assert.deepEqual(values(t), [0, 5, 15, 40, 60]);
  const [k0, a, b, k40] = t.keys as [Keyframe<number>, Keyframe<number>, Keyframe<number>, Keyframe<number>];
  assert.deepEqual(k0.easeOut, { x: [0.33], y: [1] }, 'the first segment keeps its out handle');
  assert.deepEqual(a.easeIn, { x: [0.68], y: [1] }, 'and takes the in handle of the key that went');
  assert.deepEqual(a.easeOut, { x: [0.37], y: [0] });
  assert.deepEqual(b.easeIn, { x: [0.63], y: [1] });
  assert.deepEqual(b.easeOut, { x: [0.32], y: [0] }, 'the segment after keeps the out handle of the last key removed');
  assert.deepEqual(k40.easeIn, { x: [0.67], y: [0] });
  assert.equal(t.authored, undefined, 'three eases now');
});

test('.to at an existing key replaces it; a segment cut in the middle gives both pieces its handles', () => {
  const base = keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 100, v: 100 }], undefined, ctx());
  const t = keyed(insertSegment(base, 30, 60, 30, 30, undefined, ctx()));
  assert.deepEqual(frames(t), [0, 30, 60, 100]);
  assert.deepEqual(t.keys[1]?.easeIn, { x: [0.68], y: [1] });
  assert.deepEqual(t.keys[2]?.easeOut, { x: [0.33], y: [1] });
  assert.deepEqual(t.keys[1]?.easeOut, OUT_LINEAR);
  assert.deepEqual(t.keys[2]?.easeIn, IN_LINEAR);
  const over = keyed(insertSegment(base, 5, 7, 0, 100, undefined, ctx()));
  assert.deepEqual(values(over), [5, 7]);
});

test('a neighbour whose segment changed loses its ae block, and keeps the handles the block stood for (3.2, P2-31)', () => {
  const c = ctx();
  const t0 = keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 30, v: 30, ease: ease.outCubic }, { t: 60, v: 60, ease: ease.outCubic }, { t: 90, v: 90 }], undefined, c);
  const compiled = keyed(t0);
  compileTrack(compiled, ONE_D, 30);
  const t = keyed(insertSegment(compiled, 40, 50, 40, 10, ease.linear, c));
  assert.deepEqual(frames(t), [0, 30, 40, 50, 60, 90]);
  assert.ok(t.keys[0]?.ae, 'a key whose segments are as they were keeps its block');
  assert.equal(t.keys[1]?.ae, undefined);
  assert.equal(t.keys[4]?.ae, undefined);
  assert.ok(t.keys[5]?.ae);
  // a literal key: only the block says what its segment was
  const lit = keysFromList([{ t: 0, v: 0, ease: ease.ae(0, 25, 150, 25) }, { t: 30, v: 30 }], undefined, c);
  const moved = keyed(insertKey(lit, 60, 90, undefined, c));
  const k1 = moved.keys[1] as Keyframe<number>;
  assert.ok(k1.ae, 'it took a literal in side along');
  assert.deepEqual(k1.ae?.easeIn, [{ speed: 0, influence: 25 }]);
  assert.ok(moved.keys[0]?.ae, 'the first key did not change');
  // the out side of the last key was never written: that is the side that changed
  assert.deepEqual(k1.easeOut, OUT_LINEAR);
});

test('.to(v, { at }): a key, the ease shapes the arrival, a static track gets its frame 0 first (P2-5)', () => {
  const t = keyed(insertKey({ k: 40 }, 20, 100, ease.inCubic, ctx()));
  assert.deepEqual(frames(t), [0, 20]);
  assert.deepEqual(values(t), [40, 100]);
  assert.deepEqual(t.keys[0]?.easeOut, { x: [0.32], y: [0] });
  assert.deepEqual(t.authored, { kind: 'penner', name: 'inCubic' });
});

test('a key at frame 0 with an ease has nothing to arrive from: one key and a warning, on a static track or before the first key', () => {
  const r: ReportItem[] = [];
  const t = keyed(insertKey({ k: 40 }, 0, 100, ease.inCubic, ctx(ONE_D, r)));
  assert.deepEqual(t.keys, [{ t: 0, v: 100 }]);
  assert.deepEqual(codes(r), ['MOTION_EASE_IGNORED']);
  compileTrack(t, ONE_D, 30);
  assert.equal(t.keys[0]?.ae?.interpIn, 'LINEAR');
  const q: ReportItem[] = [];
  const before = keyed(insertKey(keysFromList([{ t: 10, v: 1 }, { t: 20, v: 2 }], undefined, ctx()), 0, 9, ease.outCubic, ctx(ONE_D, q)));
  assert.deepEqual(frames(before), [0, 10, 20]);
  assert.deepEqual(before.keys[0]?.easeOut, OUT_LINEAR, 'the new first segment is linear');
  assert.deepEqual(before.keys[1]?.easeIn, IN_LINEAR);
  assert.deepEqual(codes(q), ['MOTION_EASE_IGNORED']);
});

test('.to(v, { at }) past the last key, on a key, and after a hold', () => {
  const base = keysFromList([{ t: 0, v: 0 }, { t: 10, v: 10 }], ease.outCubic, ctx());
  const after = keyed(insertKey(base, 20, 30, ease.inCubic, ctx()));
  assert.deepEqual(after.keys[1]?.easeOut, { x: [0.32], y: [0] });
  assert.equal(after.authored, undefined);
  const on = keyed(insertKey(base, 10, 99, ease.outCubic, ctx()));
  assert.deepEqual(values(on), [0, 99]);
  assert.deepEqual(on.authored, { kind: 'penner', name: 'outCubic' }, 'one ease still covers the track');
  const held = keyed(insertKey(insertHold(base, 10, 4, ctx()), 20, 8, undefined, ctx()));
  assert.equal(held.keys[1]?.hold, true, 'no ease asked: the hold stands');
  const eased = keyed(insertKey(insertHold(base, 10, 4, ctx()), 20, 8, ease.linear, ctx()));
  assert.equal(eased.keys[1]?.hold, undefined, 'an ease asked for: it replaces the hold');
});

test('.hold on a static track: hold keys at 0 and at the frame, or one when the frame is 0 or the value is the rest value (P2-5)', () => {
  assert.deepEqual(keyed(insertHold({ k: 2 }, 10, 4, ctx())).keys, [{ t: 0, v: 2, hold: true }, { t: 10, v: 4, hold: true }]);
  assert.deepEqual(keyed(insertHold({ k: 2 }, 0, 4, ctx())).keys, [{ t: 0, v: 4, hold: true }]);
  assert.deepEqual(keyed(insertHold({ k: 2 }, 10, 2, ctx())).keys, [{ t: 10, v: 2, hold: true }]);
  assert.deepEqual(keyed(insertHold<Vec2>({ k: [1, 2] }, 5, [1, 2], ctx())).keys, [{ t: 5, v: [1, 2], hold: true }]);
});

test('.hold on a keyed track: a hold key, the segment before it untouched', () => {
  const base = keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 20, v: 20 }], undefined, ctx());
  const mid = keyed(insertHold(base, 10, 7, ctx()));
  assert.deepEqual(frames(mid), [0, 10, 20]);
  assert.equal(mid.keys[1]?.hold, true);
  assert.deepEqual(mid.keys[0]?.easeOut, { x: [0.33], y: [1] });
  assert.deepEqual(mid.keys[1]?.easeIn, { x: [0.68], y: [1] });
  const on = keyed(insertHold(base, 20, 7, ctx()));
  assert.deepEqual(on.keys[1]?.easeIn, { x: [0.68], y: [1] });
  assert.equal(on.keys[1]?.hold, true);
  const past = keyed(insertHold(base, 40, 7, ctx()));
  assert.deepEqual(frames(past), [0, 20, 40]);
  assert.deepEqual(past.keys[1]?.easeOut, OUT_LINEAR, 'nothing shaped the new segment: linear');
  compileTrack(past, ONE_D, 30);
  assert.equal(past.keys[2]?.ae?.interpOut, 'HOLD');
});

test('valueAt: a static value, the key values, the value past either end, a hold', () => {
  const c = ctx();
  assert.equal(valueAt({ k: 7 }, 99, c), 7);
  const t = keysFromList([{ t: 10, v: 0, ease: ease.hold }, { t: 20, v: 5 }, { t: 30, v: 15 }], undefined, c);
  assert.equal(valueAt(t, 0, c), 0);
  assert.equal(valueAt(t, 10, c), 0);
  assert.equal(valueAt(t, 19, c), 0);
  assert.equal(valueAt(t, 20, c), 5);
  assert.equal(valueAt(t, 25, c), 10);
  assert.equal(valueAt(t, 30, c), 15);
  assert.equal(valueAt(t, 99, c), 15);
});

test('valueAt follows the ease on every family, overshoot included', () => {
  const eased = (u: number, c: readonly number[]): number => bezierEasing(c[0] as number, c[1] as number, c[2] as number, c[3] as number, u);
  const out = [0.34, 1.56, 0.64, 1];
  const c = ctx();
  const t = keysFromList([{ t: 0, v: 10 }, { t: 30, v: 20 }], ease.outBack, c);
  assert.equal(valueAt(t, 15, c), 10 + 10 * eased(0.5, out));
  assert.ok((valueAt(t, 20, c) as number) > 20, 'past the target before it comes back');
  const v = ctx(SCALE);
  const s = keysFromList<Vec2>([{ t: 0, v: [0, 100] }, { t: 30, v: [100, 0] }], ease.outCubic, v);
  const at = valueAt(s, 10, v), p = eased(1 / 3, [0.33, 1, 0.68, 1]);
  assert.ok(Math.abs(at[0] - 100 * p) < 1e-9 && Math.abs(at[1] - (100 - 100 * p)) < 1e-9);
  const ps = ctx(SHAPE);
  const square = (w: number): BezierPath => ({ closed: true, v: [[0, 0], [w, 0], [w, w]], i: [[0, 0], [1, 0], [0, 0]], o: [[0, 0], [0, 2], [0, 0]] });
  const morph = keysFromList([{ t: 0, v: square(10) }, { t: 10, v: square(20) }], undefined, ps);
  assert.deepEqual(valueAt(morph, 5, ps).v[2], [15, 15]);
});

test('valueAt reads a key with only an ae block', () => {
  const c = ctx();
  const t = keysFromList([{ t: 0, v: 0 }, { t: 30, v: 100 }], ease.aeEasyEase, c);
  const mid = valueAt(t, 15, c) as number;
  assert.ok(Math.abs(mid - 50) < 1e-6, `symmetric ease, midpoint ${mid}`);
  assert.ok((valueAt(t, 3, c) as number) < 10, 'slow out of the first key');
});

test('valueAt on a spatial segment with tangents goes along the curve, by distance', () => {
  const c = ctx(POSITION);
  const a: Keyframe<Vec2> = { t: 0, v: [0, 0], to: [0, 50], easeOut: { x: 0, y: 0 } };
  const b: Keyframe<Vec2> = { t: 30, v: [100, 0], ti: [0, 50], easeIn: { x: 1, y: 1 } };
  const track: Animated<Vec2> = { keys: [a, b] };
  const mid = valueAt(track, 15, c);
  assert.ok(Math.abs(mid[0] - 50) < 0.1, `${mid}`);
  assert.ok(Math.abs(mid[1] - 37.5) < 0.1, `the curve bulges, ${mid}`);
});

test('a segment needs a duration: dur 0 would put two keys on one frame', () => {
  rejects(() => insertSegment({ k: 0 }, 0, 1, 10, 0, undefined, ctx()), 'MOTION_DUR_REQUIRED');
  rejects(() => insertSegment({ k: 0 }, 0, 1, 10, -4, undefined, ctx()), 'MOTION_DUR_REQUIRED');
  rejects(() => insertSegment({ k: 0 }, 0, 1, 0.5, 4, undefined, ctx()), 'MOTION_FRAME_NOT_INTEGER');
  rejects(() => insertSegment({ k: 0 }, 0, 1, 2, 2.5, undefined, ctx()), 'MOTION_FRAME_NOT_INTEGER');
});

test('equal values under a nonzero ease stay BEZIER at speed 0 on every family; SHAPE keeps its handle speeds', () => {
  const same: [TrackInfo, unknown][] = [[ONE_D, 5], [SCALE, [100, 100]], [POSITION, [10, 10]], [COLOR, [1, 0, 0]]];
  for (const [info, v] of same) {
    const t = keyed(keysFromList<unknown>([{ t: 0, v }, { t: 10, v }], ease.inOutCubic, ctx(info)));
    compileTrack(t, info, 30);
    assert.equal(t.keys[0]?.ae?.interpOut, 'BEZIER');
    for (const e of t.keys[0]?.ae?.easeOut as AeEase[]) {
      assert.equal(e.speed, 0);
      assert.ok(Math.abs(e.influence - 65) < 1e-9);
    }
  }
  const p: BezierPath = { closed: false, v: [[0, 0], [1, 1]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
  const t = keyed(keysFromList([{ t: 0, v: p }, { t: 10, v: p }], ease.outCubic, ctx(SHAPE)));
  compileTrack(t, SHAPE, 30);
  assert.ok(Math.abs((t.keys[0]?.ae?.easeOut[0] as AeEase).speed - 1 / 0.33) < 1e-9, 'y / x, delta plays no part in SHAPE');
});

test('a one-frame and a two-frame segment under every kind of ease', () => {
  for (const dur of [1, 2]) {
    for (const e of [ease.outCubic, ease.linear, ease.hold, ease.aeEasyEase, ease.outElastic, ease.outBounce, spring({ stiffness: 200, damping: 10 })]) {
      const c = ctx();
      const t = keyed(keysFromList([{ t: 0, v: 0 }, { t: dur, v: 100 }], e, c));
      compileTrack(t, ONE_D, 30);
      const why = `${JSON.stringify(e)} over ${dur} frames`;
      const bakes = e.kind === 'spring' || (e.kind === 'penner' && e !== ease.outCubic);
      assert.deepEqual(frames(t), bakes ? (dur === 1 ? [0, 1] : [0, 1, 2]) : [0, dur], why);
      assert.deepEqual([t.keys[0]?.v, t.keys[t.keys.length - 1]?.v], [0, 100], why);
      assert.equal(t.baked !== undefined, bakes, why);
      if (bakes) for (const k of t.keys) assert.ok(k.ae?.interpOut === 'LINEAR', why);
    }
  }
});

test('handle.bake(): per frame by default, LINEAR, first and last keys as they were, `manual` with the original keys recorded', () => {
  const c = ctx();
  const r: ReportItem[] = [];
  const base = keysFromList([{ t: 0, v: 0 }, { t: 10, v: 100 }], ease.inOutCubic, c);
  const t = keyed(bakeTrack(base, {}, ctx(ONE_D, r)));
  assert.deepEqual(frames(t), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(t.keys[5]?.v, 50);
  assert.ok(Math.abs((t.keys[2]?.v as number) - (valueAt(base, 2, c) as number)) < 1e-6);
  assert.deepEqual(t.keys[1]?.easeIn, IN_LINEAR);
  assert.deepEqual(t.keys[1]?.easeOut, OUT_LINEAR);
  assert.deepEqual({ ...t.baked, source: undefined }, { kind: 'manual', from: 0, to: 10, everyFrame: 1, smooth: false, source: undefined });
  assert.deepEqual(t.baked?.source?.keys, keyed(base).keys);
  assert.deepEqual(t.authored, { kind: 'penner', name: 'inOutCubic' });
  assert.deepEqual(codes(r), ['EASE_BAKED']);
});

test('handle.bake({ every: 2 }): the last frame is always a key', () => {
  const c = ctx();
  const odd = keyed(bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 7, v: 7 }], undefined, c), { every: 2 }, c));
  assert.deepEqual(frames(odd), [0, 2, 4, 6, 7]);
  assert.equal(odd.baked?.everyFrame, 2);
  const even = keyed(bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 8, v: 8 }], undefined, c), { every: 2 }, c));
  assert.deepEqual(frames(even), [0, 2, 4, 6, 8]);
});

test('every: 2, smooth: BEZIER, auto, continuous, speed the Catmull-Rom slope, influence 16.667 (P2-24, p04 flags_set_true)', () => {
  const c = ctx();
  const t = keyed(bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 8, v: 80 }], undefined, c), { every: 2, smooth: true }, c));
  assert.deepEqual(frames(t), [0, 2, 4, 6, 8]);
  assert.deepEqual([t.baked?.everyFrame, t.baked?.smooth], [2, true]);
  for (const k of t.keys) {
    assert.deepEqual([k.ae?.temporalAutoBezier, k.ae?.temporalContinuous], [true, true]);
    assert.deepEqual([k.ae?.interpIn, k.ae?.interpOut], ['BEZIER', 'BEZIER']);
    assert.equal(k.easeOut, undefined);
    assert.equal(k.easeIn, undefined);
  }
  const mid = t.keys[2] as Keyframe<number>;
  assert.deepEqual(mid.ae?.easeIn, [{ speed: 300, influence: DEFAULT_INFLUENCE }], '10 units a frame, 30 fps');
  assert.deepEqual(mid.ae?.easeOut, mid.ae?.easeIn);
  // an end key has its one segment on one side and speed 0 past the track's end (measured p17 f_auto)
  assert.deepEqual((t.keys[0]?.ae?.easeOut as AeEase[])[0]?.speed, 300);
  assert.deepEqual((t.keys[0]?.ae?.easeIn as AeEase[])[0]?.speed, 0);
  assert.deepEqual((t.keys[4]?.ae?.easeIn as AeEase[])[0]?.speed, 300);
  assert.deepEqual((t.keys[4]?.ae?.easeOut as AeEase[])[0]?.speed, 0);
  // the two lengths add on a corner, not the chord (measured p17 f_auto: 66.667 px/s where the chord would read 47.1)
  const corner = keyed(bakeTrack(keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 2, v: [60, 0] }, { t: 4, v: [60, 60] }], undefined, ctx(POSITION)), { every: 2, smooth: true }, ctx(POSITION)));
  assert.ok(Math.abs(((corner.keys[1]?.ae?.easeOut as AeEase[])[0]?.speed as number) - 900) < 1e-9, '120 px over 4 frames at 30 fps');
  const curved = keyed(bakeTrack(keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 10, v: [90, 0] }], ease.inOutSine, ctx(POSITION)), { every: 2, smooth: true }, ctx(POSITION)));
  for (const k of curved.keys) {
    for (const e of [...(k.ae?.easeIn as AeEase[]), ...(k.ae?.easeOut as AeEase[])]) assert.ok(e.speed >= 0, 'no negative spatial speed');
    assert.deepEqual(k.ae?.tanOut, [0, 0, 0]);
  }
});

test('smooth beside other keys: the end of the run stays plain, so the neighbour\'s segment keeps its own side', () => {
  const c = ctx();
  const base = keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 10, v: 10, ease: ease.hold }, { t: 20, v: 30, ease: ease.linear }, { t: 28, v: 70 }], undefined, c);
  const t = keyed(bakeTrack(base, { every: 2, smooth: true }, c));
  assert.deepEqual(t.keys.map((k) => k.t), [0, 2, 4, 6, 8, 10, 20, 22, 24, 26, 28]);
  const last = t.keys[5] as Keyframe<number>, first = t.keys[6] as Keyframe<number>;
  assert.deepEqual([last.ae?.temporalAutoBezier, last.ae?.interpOut], [false, 'HOLD'], 'it holds after the run');
  assert.deepEqual([first.ae?.temporalAutoBezier, first.ae?.interpIn], [false, 'HOLD'], 'it arrives from a hold');
  assert.equal(t.keys[7]?.ae?.temporalAutoBezier, true);
  assert.equal(t.keys[10]?.ae?.temporalAutoBezier, true, 'nothing after the last key: it is the run\'s on both sides');
});

test('bake leaves a hold step alone and a track with nothing to sample as it was', () => {
  const c = ctx();
  const t = keyed(bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 4, v: 4, ease: ease.hold }, { t: 8, v: 8 }, { t: 12, v: 12 }], undefined, c), {}, c));
  assert.deepEqual(frames(t), [0, 1, 2, 3, 4, 8, 9, 10, 11, 12]);
  assert.equal(t.keys[4]?.hold, true);
  const s: Animated<number> = { k: 1 };
  assert.equal(bakeTrack(s, {}, c), s);
  const one = keysFromList([{ t: 1, v: 1 }], undefined, c);
  assert.equal(bakeTrack(one, {}, c), one);
});

test('a write away from a bake leaves it alone; one that crosses it keeps the keys that stay and says the record is gone', () => {
  const r: ReportItem[] = [];
  const c = ctx(ONE_D, r);
  const sprung = springTrack({ k: 0 }, { from: 0, to: 50, at: 0, clip: false, mass: 1, stiffness: 300, damping: 24, velocity: 0 }, c);
  const end = sprung.settle;
  const after = keyed(insertSegment(sprung.track, 50, 0, end + 5, 10, ease.outCubic, c));
  assert.deepEqual(after.baked, keyed(sprung.track).baked);
  assert.deepEqual(after.keys.slice(0, end + 1).map((k) => k.v), keyed(sprung.track).keys.map((k) => k.v));
  const chained = keyed(insertSegment(sprung.track, 50, 0, end, 10, ease.outCubic, c));
  assert.deepEqual(chained.baked, keyed(sprung.track).baked, 'starting where the spring ended, at its value, changes nothing');
  const changed = keyed(insertSegment(sprung.track, 40, 0, end, 10, ease.outCubic, c));
  assert.equal(changed.baked, undefined, 'a different value at that frame does');
  const cut = keyed(insertSegment(sprung.track, 10, 20, 3, 2, undefined, c));
  assert.equal(cut.baked, undefined);
  assert.equal(cut.authored, undefined);
  assert.deepEqual(frames(cut).slice(0, 6), [0, 1, 2, 3, 5, 6]);
  assert.deepEqual(cut.keys.slice(0, 3).map((k) => k.v), keyed(sprung.track).keys.slice(0, 3).map((k) => k.v));
  assert.ok(codes(r).includes('UNBAKE_NO_PROVENANCE'));
});

test('a key write on a track with an expression keeps it', () => {
  const c = ctx();
  const t = keyed(insertKey({ k: 1, expression: 'wiggle(1, 1)' }, 10, 2, undefined, c));
  assert.equal(t.expression, 'wiggle(1, 1)');
});

test('squircle regeneration: keys on the union of the frames, 16 vertices each, the keying parameter shapes the segment (P2-35)', () => {
  const r: ReportItem[] = [];
  const c = ctx(SHAPE, r, { pointer: '/contents/0/items/0/path' });
  const size = keysFromList<Vec2>([{ t: 0, v: [100, 100] }, { t: 30, v: [200, 100] }], ease.outCubic, squircleContext(c, 'size'));
  const smoothing = keysFromList([{ t: 15, v: 0.2 }, { t: 45, v: 0.8 }], ease.inCubic, squircleContext(c, 'smoothing'));
  const t = keyed(squircleTrack({ size, radii: { k: [20, 20, 20, 20] }, smoothing, rest: [100, 100] }, c));
  assert.deepEqual(frames(t), [0, 15, 30, 45]);
  for (const k of t.keys) assert.equal(k.v.v.length, 16, 'keepDegenerate: lint wants equal vertex counts');
  const s30 = valueAt(smoothing, 30, squircleContext(c, 'smoothing'));
  assert.deepEqual(t.keys[2]?.v.v, squirclePath(200, 100, [20, 20, 20, 20], s30, { keepDegenerate: true }).v.map((p) => [p[0] - 50, p[1]]), 'frame 30: size at its end, smoothing part way, around the middle of the rest size (L-42)');
  assert.deepEqual(t.keys[0]?.easeOut, { x: 0.33, y: 1 }, 'size keyed frame 0');
  assert.deepEqual(t.keys[1]?.easeIn, { x: 0.68, y: 1 });
  assert.deepEqual(t.keys[1]?.easeOut, { x: 0.32, y: 0 }, 'smoothing keyed frame 15');
  assert.deepEqual(t.keys[2]?.easeIn, { x: 0.67, y: 0 });
  assert.deepEqual(t.keys[2]?.easeOut, { x: 0, y: 0 }, 'size keyed frame 30 and leaves no segment, and nothing else keyed it: linear');
  assert.equal(t.owner, 'motion');
  assert.deepEqual(codes(r), ['SQUIRCLE_REGEN']);
  const flat = squircleTrack({ size: { k: [10, 10] }, radii: { k: [2, 2, 2, 2] }, smoothing: { k: 0.5 }, rest: [10, 10] }, ctx(SHAPE));
  assert.equal(isKeyed(flat), false);
  const zero = keyed(squircleTrack({ size: keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 9, v: [40, 20] }], undefined, squircleContext(c, 'size')), radii: { k: [5, 5, 5, 5] }, smoothing: { k: 0.6 }, rest: [0, 0] }, c));
  assert.equal(zero.keys[0]?.v.v.length, 16, 'a size of 0 is a path too');
  assert.ok(zero.keys[0]?.v.v.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
});

test('ease.ae on a dimension that does not move writes speed 0 and says so: the preview holds it, and AE would be told to leave (L-13)', () => {
  const report: ReportItem[] = [];
  const t = keysFromList<Vec2>([{ t: 0, v: [100, 100], ease: ease.ae(0, 33, 300, 50) }, { t: 30, v: [100, 150] }], undefined, ctx(SCALE, report));
  assert.ok(isKeyed(t));
  assert.deepEqual(t.keys[0]?.ae?.easeOut, [{ speed: 0, influence: 50 }, { speed: 300, influence: 50 }, { speed: 0, influence: 50 }]);
  assert.deepEqual(report.map((i) => [i.code, i.level]), [['EASE_AE_FLAT_DIMENSION', 'warn']], 'x only: the IR holds no z, so nobody typed a speed for it');
  // a one-dimensional value that does not move: the same rule
  const r2: ReportItem[] = [];
  const flat = keysFromList([{ t: 0, v: 10, ease: ease.ae(100, 33, 100, 33) }, { t: 30, v: 10 }], undefined, ctx(ONE_D, r2));
  assert.ok(isKeyed(flat));
  assert.deepEqual(flat.keys[0]?.ae?.easeOut, [{ speed: 0, influence: 33 }]);
  assert.deepEqual(flat.keys[1]?.ae?.easeIn, [{ speed: 0, influence: 33 }]);
});

test('ease.ae on a flipped Scale runs with the axis: the value is a magnitude, so its speed is too (7.2, L-13)', () => {
  const t = keysFromList<Vec2>([{ t: 0, v: [-50, 50], ease: ease.ae(0, 50, 200, 50) }, { t: 30, v: [-100, 100] }], undefined, ctx(SCALE, [], { flip: [-1, 1] }));
  assert.ok(isKeyed(t));
  assert.deepEqual(t.keys[0]?.ae?.easeOut.slice(0, 2), [{ speed: -200, influence: 50 }, { speed: 200, influence: 50 }]);
});

test('a negative ease.ae speed is 0 on COLOR and SHAPE as on spatial, with the warning (L-3)', () => {
  const square = (k: number): BezierPath => ({ closed: true, v: [[0, 0], [k, 0], [k, k], [0, k]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] });
  for (const [info, a, b] of [[COLOR, [0, 0, 0], [1, 1, 1]], [SHAPE, square(1), square(2)], [POSITION, [0, 0], [10, 10]]] as [TrackInfo, unknown, unknown][]) {
    const report: ReportItem[] = [];
    const t = keysFromList<unknown>([{ t: 0, v: a, ease: ease.ae(-10, 33, -120, 50) }, { t: 30, v: b }], undefined, ctx(info, report));
    assert.ok(isKeyed(t));
    assert.deepEqual(t.keys[0]?.ae?.easeOut, [{ speed: 0, influence: 50 }], info.kind);
    assert.deepEqual(t.keys[1]?.ae?.easeIn, [{ speed: 0, influence: 33 }], info.kind);
    assert.ok(report.every((i) => i.code === 'EASE_HANDLE_CLAMPED' && i.level === 'warn'));
    assert.equal(report.length, 2, info.kind);
  }
  const kept = keysFromList([{ t: 0, v: 0, ease: ease.ae(-10, 33, -120, 50) }, { t: 30, v: 90 }], undefined, ctx(ONE_D));
  assert.ok(isKeyed(kept));
  assert.equal(kept.keys[0]?.ae?.easeOut[0]?.speed, -120, 'OneD keeps a negative speed (L-3)');
});
