// comp.fps and comp.duration, both ways (section 7.2 Comp timing, ruling P2-31).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Animated, BakeInfo, Comp, Keyframe, Layer, PrecompLayer, TextDocument, TextLayer } from '../../src/ir/types.ts';
import { compileKeys } from '../../src/motion/compile.ts';
import { ease } from '../../src/motion/ease.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { aeToHandles } from '../../src/shared/index.ts';
import { fixture, session } from './api-util.ts';

function refused(fn: () => unknown, code: string, text?: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, `expected MotionError ${code}, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    if (text !== undefined) assert.match(e.message, text);
    return true;
  });
}

const keysOf = <T>(t: Animated<T>): Keyframe<T>[] => (t as { keys: Keyframe<T>[] }).keys;

test('comp.fps at the same rate is a no-op, and duration at the same length too', () => {
  const s = session();
  const before = structuredClone(s.doc);
  assert.equal(s.api.comp.fps(30), s.api.comp);
  assert.equal(s.api.comp.duration(90), s.api.comp);
  assert.deepEqual(s.doc, before);
  assert.deepEqual(s.report, []);
});

test('comp.fps up: every comp, its keys, points, markers and durations double', () => {
  const s = session();
  s.api.sel('Hero').opacity.keys([[0, 0], [15, 100]], { ease: ease.inOutCubic });
  s.api.sel('Hero').marker(10, 'beat');
  s.api.sel('Spinner/Spinner dot').opacity.keys([[5, 0], [10, 100]]);
  s.api.cue('intro', 15, 30);
  s.comp.workArea = [10, 80];
  s.api.comp.fps(60);
  assert.equal(s.comp.fps, 60);
  assert.equal(s.comp.durationFrames, 180);
  assert.deepEqual(s.comp.workArea, [20, 160]);
  assert.deepEqual(s.comp.markers, [{ t: 30, comment: 'intro', duration: 60 }]);
  const hero = s.layer('Hero');
  assert.deepEqual(keysOf(hero.opacity).map((k) => k.t), [0, 30]);
  assert.deepEqual(hero.markers, [{ t: 20, comment: 'beat' }]);
  assert.deepEqual([hero.inPoint, hero.outPoint], [0, 180]);
  const inner = s.doc.comps[1] as Comp;
  assert.equal(inner.fps, 60);
  assert.equal(inner.durationFrames, 180);
  assert.deepEqual(keysOf((inner.layers[0] as Layer).opacity).map((k) => k.t), [10, 20]);
  assert.deepEqual(s.report.filter((i) => i.code === 'TIME_ROUNDED'), []);
});

test('comp.fps down: a key off the frame grid rounds and reports, one item per key', () => {
  const s = session();
  s.api.sel('Hero').opacity.keys([[0, 0], [10, 50], [31, 100]]);
  s.api.comp.fps(24);
  assert.deepEqual(keysOf(s.layer('Hero').opacity).map((k) => k.t), [0, 8, 25]);
  const rounded = s.report.filter((i) => i.code === 'TIME_ROUNDED');
  assert.equal(rounded.length, 1, 'frame 10 lands exactly on 8');
  assert.match(rounded[0]?.message ?? '', /frame 31 lands on 24\.8.*rounded to 25/);
  assert.equal(rounded[0]?.at, 'fig:12:50/opacity/keys/2');
  assert.equal(s.comp.durationFrames, 72);
});

test('keys that land on one frame collapse, and the last key of the track survives', () => {
  const s = session();
  s.api.sel('Hero').opacity.keys([[0, 0], [1, 10], [2, 20], [3, 30], [4, 90], [5, 100]]);
  s.api.comp.fps(6);
  const keys = keysOf(s.layer('Hero').opacity);
  assert.deepEqual(keys.map((k) => k.t), [0, 1]);
  assert.deepEqual(keys.map((k) => k.v), [0, 100]);
  assert.ok(s.report.some((i) => i.code === 'TIME_ROUNDED' && /two keys landed on frame/.test(i.message)));
  assert.deepEqual(lint(compileKeys(s.doc), 'ae').filter((i) => i.code === 'IR_KEY_ORDER'), []);
});

test("an ae block is turned into handles before it is dropped, so no key is left with neither (KEY_NO_EASE)", () => {
  const s = session();
  s.api.sel('Hero').rotation.keys([[0, -6], [24, 0]], { ease: ease.ae(0, 33.33, 0, 75) });
  const hero = s.layer('Hero');
  hero.transform.rotation = compileKeys(s.doc).comps[0]?.layers.find((l) => l.id === hero.id)?.transform.rotation as Animated<number>;
  const compiled = keysOf(hero.transform.rotation);
  assert.ok(compiled[0]?.ae !== undefined);
  for (const k of compiled) {
    delete k.easeOut;
    delete k.easeIn;
  }
  const want = aeToHandles({
    from: -6, to: 0, dur: 0.8, kind: 'oneD', interpOut: compiled[0]?.ae?.interpOut as 'BEZIER', interpIn: compiled[1]?.ae?.interpIn as 'BEZIER',
    easeOut: compiled[0]?.ae?.easeOut ?? [], easeIn: compiled[1]?.ae?.easeIn ?? [],
  });
  s.api.comp.fps(60);
  const keys = keysOf(hero.transform.rotation);
  assert.deepEqual(keys.map((k) => k.t), [0, 48]);
  assert.equal(keys[0]?.ae, undefined);
  assert.equal(keys[1]?.ae, undefined);
  assert.deepEqual(keys[0]?.easeOut, want.out);
  assert.deepEqual(keys[1]?.easeIn, want.in);
  assert.deepEqual(lint(compileKeys(s.doc), 'ae').filter((i) => i.code === 'KEY_NO_EASE'), []);
});

test('hold and text document keys stay holds across a rescale', () => {
  const s = session();
  s.api.sel('Card title').text.doc.hold(10, { text: 'x' } as Partial<TextDocument> as TextDocument);
  s.api.sel('Hero').rotation.hold(10, 45);
  const compiled = compileKeys(s.doc);
  s.doc.comps = compiled.comps;
  s.state.comp = compiled.comps[0] as Comp;
  s.api.comp.fps(60);
  const title = (s.doc.comps[0] as Comp).layers.find((l) => l.name === 'Card title') as TextLayer;
  assert.deepEqual(keysOf(title.doc).map((k) => [k.t, k.hold]), [[0, true], [20, true]]);
  assert.deepEqual(lint(compileKeys(s.doc), 'ae').filter((i) => i.code === 'TEXT_HOLD_ONLY' || i.code === 'KEY_NO_EASE'), []);
});

test('a time remap holds frames of the nested comp, so its values follow that comp', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const inner = doc.comps[1] as Comp;
  inner.fps = 15;
  inner.durationFrames = 45;
  const s = session(doc);
  s.api.sel('Spinner:precomp').timeRemap.keys([[0, 0], [30, 15]]);
  s.api.comp.fps(60);
  const remap = (comp.layers.find((l) => l.kind === 'precomp') as PrecompLayer).timeRemap as Animated<number>;
  assert.deepEqual(keysOf(remap).map((k) => [k.t, k.v]), [[0, 0], [60, 60]]);
  assert.equal(inner.fps, 60);
  assert.equal(inner.durationFrames, 180);
});

test('baked tracks carry their record to the new rate', () => {
  const s = session();
  s.api.sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });
  const fab = s.layer('Fab');
  const track = fab.transform.position as { keys: Keyframe<unknown>[]; baked: { from: number; to: number }; authored: { at: number; settleFrame: number } };
  const to = track.baked.to;
  s.api.comp.fps(60);
  assert.deepEqual(track.baked.from, 24);
  assert.equal(track.baked.to, to * 2);
  assert.equal(track.authored.at, 24);
  assert.equal(track.authored.settleFrame, to * 2);
});

test('a bake with a source record keeps its frames in step with the keys', () => {
  const s = session();
  s.api.sel('Hero').opacity.keys([[0, 0], [10, 100], [20, 0]], { ease: ease.inOutCubic });
  s.api.sel('Hero').opacity.bake();
  const track = s.layer('Hero').opacity as { keys: Keyframe<number>[]; baked: BakeInfo };
  const source = track.baked.source as NonNullable<BakeInfo['source']>;
  assert.ok(source.keys.length > 0);
  const before = source.keys.map((k) => k.t);
  s.api.comp.fps(60);
  assert.deepEqual(source.keys.map((k) => k.t), before.map((t) => t * 2));
  assert.deepEqual([track.baked.from, track.baked.to], [0, 40]);
  assert.deepEqual(source.runs.map((r) => [r.from, r.to]), [[0, 40]]);
});

test('--no-rescale refuses on a keyed document and allows an unkeyed one', () => {
  const keyed = session(fixture(), { noRescale: true });
  keyed.api.sel('Hero').opacity.keys([[0, 0], [10, 100]]);
  refused(() => keyed.api.comp.fps(60), 'MOTION_RESCALE_REFUSED', /--no-rescale/);
  assert.equal(keyed.comp.fps, 30);
  const empty = session(fixture(), { noRescale: true });
  empty.api.comp.fps(60);
  assert.equal(empty.comp.fps, 60);
  assert.equal(empty.comp.durationFrames, 180);
  const same = session(fixture(), { noRescale: true });
  same.api.sel('Hero').opacity.keys([[0, 0]]);
  same.api.comp.fps(30);
});

test('a bad rate is refused', () => {
  const s = session();
  refused(() => s.api.comp.fps(0), 'MOTION_SCRIPT_INVALID', /positive number/);
  refused(() => s.api.comp.fps(NaN), 'MOTION_SCRIPT_INVALID');
});

test('comp.duration shorter clamps out points and the work area, in the bound comp only, and names what it cut', () => {
  const doc: AeirProject = fixture();
  const s = session(doc);
  s.comp.workArea = [10, 80];
  const late = s.layer('Hero');
  late.inPoint = 70;
  s.api.comp.duration('2s');
  assert.equal(s.comp.durationFrames, 60);
  assert.deepEqual(s.comp.workArea, [10, 60]);
  assert.ok(s.comp.layers.filter((l) => l !== late).every((l) => l.outPoint === 60));
  assert.equal(late.outPoint, 70, 'a layer that starts past the end keeps its in point, and an out point before it would mean nothing');
  assert.equal((doc.comps[1] as Comp).durationFrames, 90);
  const cut = s.report.find((i) => i.code === 'COMP_CUT');
  assert.equal(cut?.level, 'info');
  assert.match(cut?.message ?? '', /from 90 to 60 frames and cut 19 layer\(s\): Close, Menu/);
  assert.equal((cut?.data as { layers: string[] }).layers.length, 19);
});

test('comp.duration longer carries what ran to the old end, and leaves what ended early', () => {
  const s = session();
  s.comp.workArea = [0, 90];
  const short = s.layer('Hero');
  short.outPoint = 40;
  s.api.comp.duration('5s');
  assert.equal(s.comp.durationFrames, 150);
  assert.deepEqual(s.comp.workArea, [0, 150]);
  assert.equal(s.layer('Fab').outPoint, 150);
  assert.equal(short.outPoint, 40);
  assert.deepEqual(s.report.filter((i) => i.code === 'COMP_CUT'), []);
});

test('comp.duration: a work area left empty falls back to the whole comp, a time string rounds and reports, and a non-positive length is refused', () => {
  const s = session();
  s.comp.workArea = [70, 80];
  s.api.comp.duration(60);
  assert.deepEqual(s.comp.workArea, [0, 60]);
  const r = session();
  r.api.comp.duration('1.01s');
  assert.equal(r.comp.durationFrames, 30);
  assert.deepEqual(r.report.filter((i) => i.code === 'TIME_ROUNDED').length, 1);
  refused(() => r.api.comp.duration(0), 'MOTION_SCRIPT_INVALID', /at least one frame/);
  refused(() => r.api.comp.duration(1.5), 'MOTION_FRAME_NOT_INTEGER');
});

test('fps then duration chain, as the example does', () => {
  const s = session();
  s.api.comp.fps(30).duration('2s');
  assert.equal(s.comp.durationFrames, 60);
  const up = session();
  up.api.comp.fps(60).duration('2s');
  assert.equal(up.comp.durationFrames, 120, 'a time string reads the new rate');
});
