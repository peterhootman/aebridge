// The section 7 example end to end, every property handle of 7.2, the key verbs of P2-5 and every guard. Most tests talk to the API
// directly, with no vm in between; test/motion/loader.test.ts covers the crossing.
import assert from 'node:assert/strict';
import moduleNs from 'node:module';
import { test } from 'node:test';
import { lint, validate } from '../../src/ir/index.ts';
import type {
  AeirProject, Animated, BezierPath, Comp, Effect, GradientFillItem, Keyframe, Layer, PrecompLayer, ShapeGroup, ShapeLayer, SolidLayer, TextLayer, TrimItem, Vec2,
} from '../../src/ir/types.ts';
import { ease } from '../../src/motion/ease.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { spring } from '../../src/motion/spring.ts';
import { EXAMPLE_JS, EXAMPLE_TS, fixture, script, session, type Session } from './api-util.ts';

const canStrip = typeof (moduleNs as unknown as { stripTypeScriptTypes?: unknown }).stripTypeScriptTypes === 'function';
const HEADER = `import { motion, ease, spring, stagger, t, color, path } from 'aeb/motion';\n`;

function keysOf<T>(track: Animated<T> | undefined): Keyframe<T>[] {
  assert.ok(track !== undefined && 'keys' in track, 'a keyed track');
  return track.keys;
}
const frames = <T>(track: Animated<T> | undefined): number[] => keysOf(track).map((k) => k.t);
const values = <T>(track: Animated<T> | undefined): T[] => keysOf(track).map((k) => k.v);

function refused(fn: () => unknown, code: string, text?: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, `expected MotionError ${code}, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    if (text !== undefined) assert.match(e.message, text);
    return true;
  });
}

const rootItems = (layer: Layer): ShapeGroup['items'] => ((layer as ShapeLayer).contents[0] as ShapeGroup).items;
const itemOf = <K extends ShapeGroup['items'][number]['kind']>(layer: Layer, kind: K): Extract<ShapeGroup['items'][number], { kind: K }> =>
  rootItems(layer).find((i) => i.kind === kind) as Extract<ShapeGroup['items'][number], { kind: K }>;
const find = (comps: Comp[], id: string): Layer => comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;

// ------------------------------------------------------------------------------------------- section 7 end to end

test('the section 7 example runs end to end against the fixture', () => {
  const doc = fixture();
  const before = structuredClone(doc);
  const out = runScript(EXAMPLE_JS, doc);
  assert.deepEqual(doc, before, 'the input document is never mutated');
  assert.deepEqual(validate(out, 'motion'), []);
  assert.deepEqual(lint(out, 'ae').filter((i) => i.level === 'error'), []);
  const home = out.comps[0] as Comp;
  assert.equal(home.durationFrames, 60);
  assert.equal(home.fps, 30);
  assert.deepEqual(home.markers, [{ t: 0, comment: 'intro', duration: 30 }]);

  const card = find(out.comps, 'fig:12:30');
  assert.equal(card.kind, 'precomp', 'promoted at motion run (P2-15)');
  assert.deepEqual(frames(card.transform.position as Animated<Vec2>), [0, 18]);
  assert.deepEqual(values(card.transform.position as Animated<Vec2>)[1], (find(doc.comps, 'fig:12:30').transform.position as { k: Vec2 }).k, 'the card ends where it rests');
  assert.deepEqual(values(card.opacity), [0, 100]);

  for (const [n, id] of ['fig:12:34', 'fig:12:35', 'fig:12:36', 'fig:12:37'].entries()) {
    const track = find(out.comps, id).transform.scale as Extract<Animated<Vec2>, { keys: unknown }>;
    assert.equal(track.authored?.kind, 'spring');
    assert.equal(track.keys[0]?.t, 3 * n, 'stagger(i, 3)');
    assert.deepEqual(track.keys[0]?.v, [80, 80]);
    assert.deepEqual(track.keys[track.keys.length - 1]?.v, [100, 100]);
  }

  const hero = find(out.comps, 'fig:12:50');
  assert.deepEqual(values(hero.transform.scale), [[108, 108], [100, 100]]);
  const rotation = keysOf(hero.transform.rotation);
  assert.equal(rotation[0]?.ae?.easeOut[0]?.speed, 0);
  assert.equal(rotation[0]?.ae?.easeOut[0]?.influence, 75);
  assert.equal(rotation[1]?.ae?.easeIn[0]?.influence, 33.33, 'ease.ae lands literally (P2-10)');

  const nested = out.comps.flatMap((c) => c.layers);
  const bg = nested.find((l) => l.role === 'bg' && l.name.includes('Card')) as Layer;
  assert.deepEqual(values(itemOf(bg, 'fill').color)[0], [0x2e / 255, 0x5b / 255, 1]);
  const stroke = nested.find((l) => l.role === 'framestroke') as Layer;
  assert.deepEqual(keysOf(itemOf(stroke, 'stroke').width).map((k) => [k.t, k.v, k.hold]), [[0, 2, true], [10, 4, true]]);

  const title = nested.find((l) => l.name === 'Card title') as TextLayer;
  assert.equal(title.animators.length, 1);
  assert.equal(title.animators[0]?.name, 'aeb');
  assert.deepEqual(values(title.animators[0]?.props.tracking), [200, 0]);

  const fab = find(out.comps, 'fig:12:40');
  const fabPosition = fab.transform.position as Extract<Animated<Vec2>, { keys: unknown }>;
  assert.equal(fabPosition.authored?.kind, 'spring');
  const settled = fabPosition.keys[fabPosition.keys.length - 1]?.t as number;
  assert.deepEqual(fabPosition.keys[fabPosition.keys.length - 1]?.v, [320, 640]);
  // fab.opacity keys start at the settle frame the spring returned, and the plan moved them to the root group (P2-28)
  const fabOpacity = ((fab as ShapeLayer).contents[0] as ShapeGroup).transform.opacity;
  assert.deepEqual(frames(fabOpacity), [settled, settled + 10]);

  const menu = find(out.comps, 'fig:12:20');
  const morph = itemOf(menu, 'path').path as Extract<Animated<BezierPath>, { keys: unknown }>;
  assert.deepEqual(morph.authored, { kind: 'morph', from: 'fig:12:20', to: 'fig:12:21', correspondence: 'arclength' });
  assert.deepEqual(morph.keys.map((k) => k.t), [0, 12]);
  assert.equal(morph.keys[0]?.v.v.length, morph.keys[1]?.v.v.length);

  const spinner = find(out.comps, 'fig:12:60') as PrecompLayer;
  assert.deepEqual(values(spinner.timeRemap), [0, 30]);

  const header = find(out.comps, 'fig:12:10');
  assert.equal(header.kind, 'precomp');
  const codes = out.report.map((i) => i.code);
  assert.equal(codes.filter((c) => c === 'ISOLATE_AUTO').length, 2);
  assert.equal(codes.filter((c) => c === 'PARENT_REBASE_ANIMATED').length, 4);
  assert.ok(codes.includes('COMP_CUT'));

  const ctrl = home.layers.find((l) => l.name === 'List ctrl') as Layer;
  assert.match(ctrl.id, /^cl:[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.equal(ctrl.kind, 'null');
  assert.equal(ctrl.ae.label, 6);
  assert.deepEqual(ctrl.createdBy, { stage: 'motion', script: EXAMPLE_JS });
  assert.equal(find(out.comps, 'fig:12:34').parent, ctrl.id);

  const dim = home.layers.find((l) => l.name === 'Dim') as SolidLayer;
  const solid = out.footage.find((f) => f.id === dim.footage);
  assert.deepEqual(solid?.source, { kind: 'solid', color: [0, 0, 0], width: 400, height: 800 });
  assert.equal(out.folders.find((f) => f.id === solid?.folder)?.name, 'Solids');
  assert.deepEqual(values(dim.opacity), [0, 60]);
  assert.ok(home.layers.indexOf(dim) > home.layers.indexOf(card), 'Dim is below the whole card');

  assert.deepEqual(out.meta.source, { kind: 'motion', script: EXAMPLE_JS, base: doc.id, from: doc.meta.source });
});

test('the same script over the same scene writes the same document', () => {
  assert.deepEqual(runScript(EXAMPLE_JS, fixture()), runScript(EXAMPLE_JS, fixture()));
});

test('the .ts and .js copies give identical IR', { skip: !canStrip }, () => {
  const ts = runScript(EXAMPLE_TS, fixture(), { script: 'motion/example' });
  const js = runScript(EXAMPLE_JS, fixture(), { script: 'motion/example' });
  assert.deepEqual(ts, js);
  // and the ids do not depend on the extension, recorded path aside
  const ids = (d: AeirProject): string[] => d.comps[0]?.layers.map((l) => l.id) ?? [];
  assert.deepEqual(ids(runScript(EXAMPLE_TS, fixture())), ids(runScript(EXAMPLE_JS, fixture())));
});

test('on a Node with no type stripping the .ts refuses and the .js runs', () => {
  refused(() => runScript(EXAMPLE_TS, fixture(), {}, { strip: null }), 'MOTION_TS_UNSUPPORTED');
  assert.equal(runScript(EXAMPLE_JS, fixture(), {}, { strip: null }).comps[0]?.durationFrames, 60);
});

test('runScript binds the comp motion() named, and an unknown name lists what exists', () => {
  refused(() => runScript(script(`${HEADER}export default motion('Nowhere', () => {});\n`), fixture()), 'MOTION_COMP_NOT_FOUND', /"Nowhere".*"Home", "Spinner"/);
  const out = runScript(script(`${HEADER}export default motion('Spinner', ({ sel, comp }) => {
    sel('Spinner dot').opacity.keys([[0, 100], [t('0.5s'), 0]]);
    comp.duration(45);
  });\n`), fixture());
  const spinner = out.comps.find((c) => c.name === 'Spinner') as Comp;
  assert.equal(spinner.durationFrames, 45);
  assert.equal(out.comps[0]?.durationFrames, 90, 'comp.duration touches the bound comp only');
});

test('a run reports the console, keys past the end and what lint finds, and a failed run keeps the report so far', () => {
  const doc = fixture();
  const out = runScript(script(`${HEADER}export default motion('Home', ({ sel }) => {
    console.log('hello', 1);
    sel('Hero').opacity.keys([[0, 0], [120, 100]]);
    sel('Fab').scale.abs().keys([[0, [100, 100]], [10, [-100, 100]]]);
  });\n`), doc);
  const added = out.report.slice(doc.report.length);
  assert.ok(added.some((i) => i.code === 'MOTION_CONSOLE' && i.message === 'hello 1'));
  const past = added.find((i) => i.code === 'MOTION_KEY_PAST_END');
  assert.equal(past?.level, 'warn');
  assert.match(past?.message ?? '', /frame 120 is past the end of comp Home: the comp ends at frame 90, lengthen it with comp\.duration or end the keys there \(line \d+\)$/);
  assert.ok(added.some((i) => i.code === 'FLIP_SIGN_CHANGED'), 'lint finds the flip abs() let through');

  assert.throws(() => runScript(script(`${HEADER}export default motion('Home', ({ sel, comp }) => {
    comp.duration(60);
    sel('Nope');
  });\n`), fixture()), (e: unknown) => {
    assert.ok(e instanceof MotionError);
    assert.equal(e.code, 'SELECTOR_NO_MATCH');
    assert.ok(e.items.some((i) => i.code === 'COMP_CUT'));
    return true;
  });
});

test('no planner item is reported twice', () => {
  const out = runScript(EXAMPLE_JS, fixture());
  const seen = out.report.filter((i) => i.code === 'ISOLATE_AUTO').map((i) => i.at);
  assert.equal(new Set(seen).size, seen.length);
});

// ------------------------------------------------------------------------------------------- P2-5, the verbs

test('.keys replaces the whole track and writes through keys.ts', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.opacity.keys([[0, 0], [10, 100]]);
  hero.opacity.keys([[5, 50], [20, 60]]);
  const track = s.layer('Hero').opacity as Extract<Animated<number>, { keys: unknown }>;
  assert.deepEqual(track.keys.map((k) => [k.t, k.v]), [[5, 50], [20, 60]]);
  assert.equal(track.owner, 'motion');
});

test('frames: integers or time strings; a quarter frame is the reporting line', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.rotation.keys([['500ms', 0], ['1s', 10]]);
  assert.deepEqual(frames(s.layer('Hero').transform.rotation), [15, 30]);
  assert.deepEqual(s.codes(), []);
  hero.rotation.keys([['505ms', 0], ['1s', 10]]);
  assert.deepEqual(frames(s.layer('Hero').transform.rotation), [15, 30]);
  assert.deepEqual(s.codes(), [], '15.15 is under a quarter frame off');
  hero.rotation.keys([['510ms', 0], ['1s', 10]]);
  assert.deepEqual(frames(s.layer('Hero').transform.rotation), [15, 30]);
  assert.deepEqual(s.codes(), ['TIME_ROUNDED'], '15.3 is over it');
  assert.match(s.report[0]?.message ?? '', /'510ms' is frame 15\.3, rounded to 15/);
  refused(() => hero.opacity.keys([[1.5, 0]]), 'MOTION_FRAME_NOT_INTEGER', /1\.5 is not a frame/);
  refused(() => hero.opacity.keys([['soon', 0]]), 'MOTION_FRAME_NOT_INTEGER', /"soon" is not a frame/);
  refused(() => hero.opacity.to(1, { at: NaN }), 'MOTION_FRAME_NOT_INTEGER');
});

test('keys are never sorted silently, and the ease on the last key is reported', () => {
  const s = session();
  refused(() => s.api.sel('Hero').opacity.keys([[10, 0], [5, 100]]), 'IR_KEY_ORDER', /never sorted/);
  refused(() => s.api.sel('Hero').opacity.keys([[5, 0], [5, 100]]), 'IR_KEY_ORDER');
  s.api.sel('Hero').opacity.keys([[0, 0, ease.outCubic], [10, 100, ease.linear]]);
  const item = s.report.find((i) => i.code === 'MOTION_EASE_IGNORED');
  assert.equal(item?.level, 'warn');
  assert.deepEqual(frames(s.layer('Hero').opacity), [0, 10]);
  assert.throws(() => s.api.sel('Hero').opacity.keys([]), /list of \[frame, value, ease\?\]/);
  assert.throws(() => s.api.sel('Hero').opacity.keys([[0]] as never), /must be \[frame, value, ease\?\]/);
});

test('.from(v) starts at v; relative adds to the rest value; to({}) ends at the rest value', () => {
  const s = session();
  const card = s.api.sel('Card');
  card.position.from([0, 40], { relative: true }).to({ at: 0, dur: 18, ease: ease.outQuint });
  assert.deepEqual(values(s.layer('Card').transform.position as Animated<Vec2>), [[200, 464], [200, 424]]);
  const hero = s.api.sel('Hero');
  hero.opacity.from(0).to({ at: 5, dur: 10 });
  assert.deepEqual(keysOf(s.layer('Hero').opacity).map((k) => [k.t, k.v]), [[5, 0], [15, 100]]);
  hero.rotation.from(30, { relative: true }).to(90, { at: 0, dur: 10 });
  assert.deepEqual(values(s.layer('Hero').transform.rotation), [30, 90]);
});

test('.from needs dur unless the ease is a spring', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  refused(() => hero.opacity.from(0).to({ at: 0 }), 'MOTION_DUR_REQUIRED', /needs dur/);
  refused(() => hero.opacity.from(0).to(50, { at: 0, ease: ease.linear }), 'MOTION_DUR_REQUIRED');
  refused(() => hero.opacity.from(0).to(50, { at: 0, dur: 0 }), 'MOTION_DUR_REQUIRED', /at least one frame/);
  hero.opacity.from(0).to(50, { at: 0, ease: spring({ stiffness: 200, damping: 20 }) });
  const track = s.layer('Hero').opacity as Extract<Animated<number>, { keys: unknown }>;
  assert.equal(track.authored?.kind, 'spring');
  assert.equal(track.keys[0]?.v, 0);
  assert.equal(track.keys[track.keys.length - 1]?.v, 50);
});

test('.to without from starts at the rest value, with dur two keys, without one key and a key at 0 when the track was static', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.rotation.to(45, { at: 10, dur: 5 });
  assert.deepEqual(keysOf(s.layer('Hero').transform.rotation).map((k) => [k.t, k.v]), [[10, 0], [15, 45]]);
  hero.opacity.to(0, { at: 10, ease: ease.linear });
  assert.deepEqual(keysOf(s.layer('Hero').opacity).map((k) => [k.t, k.v]), [[0, 100], [10, 0]]);
  hero.anchor.to([10, 10], { at: 0 });
  assert.deepEqual(values(s.layer('Hero').transform.anchor), [[10, 10]]);
  assert.throws(() => hero.opacity.to(0, undefined as never), /to\(\) takes \(value, \{ at, dur\?, ease\? \}\)/);
});

test('.to and .from merge into a track: keys inside the span go, the rest stay', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.opacity.keys([[0, 0], [10, 10], [20, 20], [30, 30]]);
  hero.opacity.from(100).to(50, { at: 8, dur: 14 });
  assert.deepEqual(keysOf(s.layer('Hero').opacity).map((k) => [k.t, k.v]), [[0, 0], [8, 100], [22, 50], [30, 30]]);
});

test('.hold on a static and on a keyed track (P2-5)', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.rotation.hold(10, 45);
  assert.deepEqual(keysOf(s.layer('Hero').transform.rotation).map((k) => [k.t, k.v, k.hold]), [[0, 0, true], [10, 45, true]]);
  hero.opacity.keys([[0, 0], [20, 100]]);
  hero.opacity.hold(10, 50);
  assert.deepEqual(keysOf(s.layer('Hero').opacity).filter((k) => k.t === 10).map((k) => [k.v, k.hold]), [[50, true]]);
  assert.equal(frames(s.layer('Hero').opacity).length, 3);
});

test('.spring returns the absolute settle frame; dur needs clip', () => {
  const s = session();
  const fab = s.api.sel('Fab');
  const settled = fab.position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });
  const track = s.layer('Fab').transform.position as Extract<Animated<Vec2>, { keys: unknown }>;
  assert.equal(settled, track.keys[track.keys.length - 1]?.t);
  assert.equal(track.keys[0]?.t, 12);
  refused(() => fab.scale.spring({ to: [50, 50], stiffness: 100, damping: 10, at: 0, dur: 10 }), 'MOTION_SPRING_DUR', /clip: true/);
  const clipped = fab.scale.spring({ to: [50, 50], stiffness: 100, damping: 1, at: 0, dur: 10, clip: true });
  assert.equal(clipped, 10);
  assert.deepEqual(values(s.layer('Fab').transform.scale).pop(), [50, 50]);
  assert.throws(() => fab.rotation.spring(undefined as never), /spring\(\) takes/);
  assert.throws(() => fab.rotation.spring({ to: 1, at: 0 } as never), /spring stiffness must be a finite number/);
});

test('.bake makes per-frame keys from what the track holds', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.opacity.keys([[0, 0], [10, 100]], { ease: ease.inOutCubic });
  hero.opacity.bake();
  assert.equal(frames(s.layer('Hero').opacity).length, 11);
});

test('colors: hex forms, float triples and the refusal', () => {
  const s = session();
  const fill = s.api.sel('Hero').fill(0);
  fill.color.keys([[0, '#2E5BFF'], [10, '#fff'], [20, [0.5, 0.25, 0]]]);
  const hero = itemOf(s.layer('Hero'), 'fill');
  assert.deepEqual(values(hero.color), [[0x2e / 255, 0x5b / 255, 1], [1, 1, 1], [0.5, 0.25, 0]]);
  refused(() => fill.color.keys([[0, 'red']]), 'MOTION_COLOR_INVALID', /"red" is not a color/);
  refused(() => fill.color.keys([[0, '#12345']]), 'MOTION_COLOR_INVALID');
  refused(() => fill.color.keys([[0, [255, 0, 0]]]), 'MOTION_COLOR_INVALID', /in 0\.\.1/);
  refused(() => fill.color.from('#000', { relative: true }).to({ at: 0, dur: 5 }), 'MOTION_RELATIVE_UNSUPPORTED', /not on a color/);
});

test('relative is for numbers and vectors only', () => {
  const s = session();
  const path = fixture().comps[0]?.layers.find((l) => l.name === 'Menu') as ShapeLayer;
  refused(() => s.api.sel('Menu').path(0).from((itemOf(path, 'path').path as { k: BezierPath }).k, { relative: true }).to({ at: 0, dur: 5 }), 'MOTION_RELATIVE_UNSUPPORTED', /not on a path/);
});

test('bad values name the property', () => {
  const s = session();
  assert.throws(() => s.api.sel('Hero').position.keys([[0, 5 as unknown as Vec2]]), /"Hero" position must be a two-number array, got 5/);
  assert.throws(() => s.api.sel('Hero').opacity.keys([[0, 'x' as unknown as number]]), /"Hero" opacity must be a finite number, got "x"/);
  assert.throws(() => s.api.sel('Hero').position.keys([[0, [1, NaN]]]), /two-number array/);
});

test("space: 'comp' goes through the static chain; an animated ancestor is the spec's error", () => {
  const s = session();
  const title = s.api.sel('Card title');
  const before = (s.layer('Card title').transform.position as { k: Vec2 }).k;
  title.position.to([100, 100], { at: 10, space: 'comp' });
  const card = s.layer('Card');
  const origin: Vec2 = [(card.transform.position as { k: Vec2 }).k[0] - (card.transform.anchor as { k: Vec2 }).k[0], (card.transform.position as { k: Vec2 }).k[1] - (card.transform.anchor as { k: Vec2 }).k[1]];
  assert.deepEqual(values(s.layer('Card title').transform.position as Animated<Vec2>), [before, [100 - origin[0], 100 - origin[1]]]);
  title.position.to([1, 2], { at: 12, space: 'parent' });
  s.api.sel('Card').position.keys([[0, [0, 0]], [10, [10, 10]]]);
  refused(() => title.position.to([5, 5], { at: 20, space: 'comp' }), 'MOTION_ANIMATED_ANCESTOR', /static parent chain/);
  assert.throws(() => title.opacity.to(5, { at: 2, space: 'comp' }), /applies to a layer's position only/);
  assert.throws(() => title.position.to([1, 1], { at: 2, space: 'world' as 'comp' }), /'comp' or 'parent'/);
});

test('scale values are magnitudes on a flipped layer, abs() opts out, relative keeps the flip', () => {
  const doc = fixture();
  const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  hero.transform.scale = { k: [-100, 50] };
  const s = session(doc);
  const h = s.api.sel('Hero');
  h.scale.keys([[0, [80, 80]], [10, [100, 100]]]);
  assert.deepEqual(values(hero.transform.scale), [[-80, 80], [-100, 100]]);
  h.scale.to([50, 50], { at: 20, dur: 5 });
  assert.deepEqual(values(hero.transform.scale).at(-1), [-50, 50]);
  h.scale.abs().keys([[0, [80, 80]], [10, [-100, 100]]]);
  assert.deepEqual(values(hero.transform.scale), [[80, 80], [-100, 100]]);
  assert.equal(h.position.abs(), h.position, 'abs() means nothing on another property');
  assert.ok(lint(doc, 'ae').some((i) => i.code === 'FLIP_SIGN_CHANGED'));
  const fresh = fixture();
  ((fresh.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer).transform.scale = { k: [-100, 100] };
  const r = session(fresh);
  r.api.sel('Hero').scale.from([-10, 10], { relative: true }).to({ at: 0, dur: 5 });
  assert.deepEqual(values(r.layer('Hero').transform.scale), [[-90, 110], [-100, 100]], 'a magnitude of -10 on a flipped axis adds 10 to -100');
});

test('position works the same on a separated track', () => {
  const doc = fixture();
  const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  hero.transform.position = { separated: true, x: { k: 200 }, y: { k: 188 } };
  const s = session(doc);
  const h = s.api.sel('Hero');
  h.position.keys([[0, [1, 2]], [10, [3, 4]]], { ease: ease.outCubic });
  const sep = hero.transform.position as { x: Animated<number>; y: Animated<number> };
  assert.deepEqual(values(sep.x), [1, 3]);
  assert.deepEqual(values(sep.y), [2, 4]);
  h.position.from([10, 20], { relative: true }).to({ at: 20, dur: 10 });
  assert.deepEqual(values(sep.y).slice(-2), [24, 4]);
  h.position.from([7, 8]).to([9, 11], { at: 40, dur: 10 });
  assert.deepEqual(values(sep.x).slice(-2), [7, 9]);
  h.position.to([50, 60], { at: 60, dur: 5 });
  assert.deepEqual(values(sep.y).slice(-1), [60]);
  h.position.hold(80, [5, 6]);
  assert.deepEqual(values(sep.y).slice(-1), [6]);
  const settled = h.position.spring({ to: [0, 0], stiffness: 200, damping: 20, at: 84 });
  assert.equal(settled, 90, 'the later axis decides, here both run into the comp end');
  h.position.bake();
  h.position.to([1, 1], { at: 2, space: 'comp' });
  assert.equal(s.report.filter((i) => i.level === 'error').length, 0);
});

// ------------------------------------------------------------------------------------------- 7.2 property handles

test('fill, stroke and path index 0-based in AE contents order, with the missing index named', () => {
  const s = session();
  const hero = s.api.sel('Hero');
  hero.fill(0).opacity.keys([[0, 100], [5, 0]]);
  assert.deepEqual(values(itemOf(s.layer('Hero'), 'fill').opacity), [100, 0]);
  refused(() => hero.fill(1), 'PROPERTY_NOT_ANIMATABLE', /"Hero" has no fill\(1\); it has rect\(0\), fill\(0\)/);
  refused(() => hero.stroke(0), 'PROPERTY_NOT_ANIMATABLE', /has no stroke\(0\)/);
  refused(() => hero.path(0), 'PROPERTY_NOT_ANIMATABLE', /has no path\(0\)/);
  assert.throws(() => hero.fill(-1), /0-based index/);
  assert.throws(() => hero.fill(0.5), /0-based index/);
  refused(() => s.api.sel('Card title').fill(0), 'PROPERTY_NOT_ANIMATABLE', /text layer.*text\.doc/);
  s.api.sel('Menu').path(0).keys([[0, { closed: true, v: [[0, 0], [1, 1]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }]]);
  assert.throws(() => s.api.sel('Menu').path(0).keys([[0, { closed: true, v: [[0, 0]] } as BezierPath]]), /BezierPath/);
});

test('a stroke takes width, color and, with dashes, dashOffset', () => {
  const doc = fixture();
  const stroke = (doc.comps[0] as Comp).layers.find((l) => l.role === 'framestroke') as ShapeLayer;
  const s = session(doc);
  const handle = s.api.sel('Card').stroke(0);
  handle.width.keys([[0, 1], [10, 3]]);
  handle.color.keys([[0, '#000'], [10, '#fff']]);
  assert.deepEqual(values(itemOf(stroke, 'stroke').width), [1, 3]);
  refused(() => handle.dashOffset.keys([[0, 0], [5, 10]]), 'PROPERTY_NOT_ANIMATABLE', /no dashes/);
  itemOf(stroke, 'stroke').dashes = [{ dash: { k: 4 }, gap: { k: 2 } }];
  handle.dashOffset.keys([[0, 0], [5, 10]]);
  assert.deepEqual(values(itemOf(stroke, 'stroke').dashOffset), [0, 10]);
});

test('P2-9: paint verbs on a guide reach the bg and framestroke helpers; a guide with none says so', () => {
  const s = session();
  const card = s.api.sel('Card');
  card.fill(0).color.keys([[0, '#000'], [5, '#111']]);
  const bg = s.comp.layers.find((l) => l.role === 'bg' && l.helperOf === 'fig:12:30') as Layer;
  assert.ok('keys' in itemOf(bg, 'fill').color);
  assert.ok(!('keys' in itemOf(s.layer('Card'), 'fill').color), "never the guide's own group");
  card.rect(0).size.keys([[0, [360, 288]], [5, [100, 100]]]);
  assert.ok('keys' in itemOf(bg, 'rect').size);
  refused(() => s.api.sel('List').fill(0), 'PROPERTY_NOT_ANIMATABLE', /guide with no bg helper/);
  refused(() => s.api.sel('List').stroke(0), 'PROPERTY_NOT_ANIMATABLE', /guide with no framestroke helper/);
  card.position.keys([[0, [0, 0]], [5, [1, 1]]]);
  assert.ok('keys' in s.layer('Card').transform.position, 'transform stays on the guide');
});

test('gradient(n).start, end and opacity key; colors is GRADIENT_ANIM_REJECTED with the crossfade named', () => {
  const doc = fixture();
  const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as ShapeLayer;
  const gradient: GradientFillItem = {
    kind: 'gradientFill', id: 'g', name: 'Gradient', enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [10, 0] },
    stops: { color: [], alpha: [] }, opacity: { k: 100 }, fillRule: 1,
  };
  rootItems(hero).push(gradient);
  const s = session(doc);
  const g = s.api.sel('Hero').gradient(0);
  g.start.keys([[0, [0, 0]], [5, [5, 5]]]);
  g.end.to([20, 0], { at: 5, dur: 5 });
  g.opacity.hold(3, 50);
  assert.deepEqual(values(gradient.start), [[0, 0], [5, 5]]);
  assert.deepEqual(frames(gradient.end), [5, 10]);
  for (const verb of [
    () => g.colors.keys([[0, 1]]), () => g.colors.to(1, { at: 0 }), () => g.colors.from(1), () => g.colors.hold(0, 1), () => g.colors.spring({ to: 1, at: 0, stiffness: 1, damping: 1 }), () => g.colors.bake(),
  ]) refused(verb, 'GRADIENT_ANIM_REJECTED', /crossfade two gradient fills/);
  assert.equal(g.colors.abs(), g.colors);
  refused(() => s.api.sel('Fab').gradient(0), 'PROPERTY_NOT_ANIMATABLE', /has no gradient\(0\)/);
  assert.throws(() => s.api.sel('Fab').gradient(-1), /0-based index/);
});

test('a guide counts gradients across its bg and stroke helpers', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const add = (layer: Layer, id: string): GradientFillItem => {
    const g: GradientFillItem = { kind: 'gradientFill', id, name: id, enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [10, 0] }, stops: { color: [], alpha: [] }, opacity: { k: 100 }, fillRule: 1 };
    rootItems(layer).push(g);
    return g;
  };
  const a = add(comp.layers.find((l) => l.role === 'bg' && l.helperOf === 'fig:12:30') as Layer, 'a');
  const b = add(comp.layers.find((l) => l.role === 'framestroke') as Layer, 'b');
  const card = session(doc).api.sel('Card');
  card.gradient(0).opacity.hold(1, 0);
  card.gradient(1).opacity.hold(2, 0);
  assert.deepEqual(frames(a.opacity).at(-1), 1);
  assert.deepEqual(frames(b.opacity).at(-1), 2);
  assert.throws(() => card.gradient(2), /has no gradient\(2\)/);
});

test('rect(n) on a parametric rect keys size and roundness and names the alternative for the rest', () => {
  const s = session();
  const rect = s.api.sel('Hero').rect(0);
  rect.size.keys([[0, [10, 10]], [5, [20, 20]]]);
  rect.roundness.keys([[0, 0], [5, 8]]);
  const item = itemOf(s.layer('Hero'), 'rect');
  assert.deepEqual(values(item.size), [[10, 10], [20, 20]]);
  assert.deepEqual(values(item.roundness), [0, 8]);
  refused(() => rect.radii.keys([[0, [1, 2, 3, 4]]]), 'PROPERTY_NOT_ANIMATABLE', /no per-corner radii; key rect\(0\)\.roundness, or make a squircle/);
  refused(() => rect.smoothing.to(1, { at: 0 }), 'PROPERTY_NOT_ANIMATABLE', /no corner smoothing/);
});

test('rect(n) on a squircle regenerates 16-vertex path keys over the union of frames', () => {
  const s = session();
  const h = s.api.comp.add.squircle('Tile', { size: [100, 50], radii: 12, smoothing: 0.6, fill: '#fff' });
  const rect = h.rect(0);
  rect.smoothing.keys([[0, 0], [20, 1]]);
  rect.size.keys([[10, [100, 50]], [20, [200, 50]]], { ease: ease.outCubic });
  rect.radii.hold(5, [1, 2, 3, 4]);
  const layer = s.comp.layers.find((l) => l.name === 'Tile') as Layer;
  const item = itemOf(layer, 'path');
  assert.deepEqual(frames(item.path), [0, 5, 10, 20]);
  for (const k of keysOf(item.path)) assert.equal(k.v.v.length, 16);
  assert.ok(s.codes().includes('SQUIRCLE_REGEN'));
  assert.deepEqual(item.squircle?.size, [100, 50], 'the block stays the rest geometry');
  refused(() => rect.roundness.keys([[0, 1]]), 'PROPERTY_NOT_ANIMATABLE', /squircle path.*rect\(0\)\.radii/);
  assert.throws(() => rect.radii.keys([[0, [1, 2]]] as never), /\[tl, tr, br, bl\]/);
  rect.radii.keys([[0, 8]] as never);
  assert.equal(h.path(0).from !== undefined, true, 'the same item also answers path(0)');
});

test('the first trim key adds one Trim Paths item in the root group, after the last path and before the first paint', () => {
  const s = session();
  const fab = s.api.sel('Fab');
  fab.trim.end.keys([[0, 0], [20, 100]]);
  fab.trim.start.to(10, { at: 20, dur: 5 });
  fab.trim.offset.hold(3, 90);
  const items = rootItems(s.layer('Fab'));
  assert.deepEqual(items.map((i) => i.kind), ['ellipse', 'trim', 'fill']);
  const trim = items[1] as TrimItem;
  assert.deepEqual(trim.id, 'fig:12:40#trim');
  assert.equal(trim.multiple, 1);
  assert.deepEqual(values(trim.end), [0, 100]);
  assert.deepEqual(frames(trim.start), [20, 25]);
  assert.deepEqual(frames(trim.offset), [0, 3]);
  const info = s.report.filter((i) => i.code === 'TRIM_DIRECTION_UNNORMALIZED');
  assert.equal(info.length, 1, 'once, for the one item');
  assert.equal(info[0]?.level, 'info');
  refused(() => s.api.sel('Card title').trim.end.keys([[0, 0]]), 'PROPERTY_NOT_ANIMATABLE', /text layer: trim/);
  refused(() => s.api.sel('Card').trim.end.keys([[0, 0]]), 'PROPERTY_NOT_ANIMATABLE', /guide and draws nothing/);
  refused(() => s.api.comp.add.null('N').trim.end.keys([[0, 0]]), 'PROPERTY_NOT_ANIMATABLE', /null layer: trim/);
});

test('text.doc takes hold keys, fills a partial document in, and refuses everything else', () => {
  const s = session();
  const t = s.api.sel('Card title');
  t.text.doc.hold(10, { text: 'Tomorrow' } as never);
  const layer = s.layer('Card title') as TextLayer;
  const keys = keysOf(layer.doc);
  assert.deepEqual(keys.map((k) => [k.t, k.v.text, k.hold]), [[0, 'Today', true], [10, 'Tomorrow', true]]);
  t.text.doc.hold(20, { text: 'two\nlines' } as never);
  assert.equal(keysOf(layer.doc).at(-1)?.v.text, 'two\rlines', 'a paragraph break is \\r (3.2)');
  assert.equal(keys[1]?.v.font, keys[0]?.v.font, 'what the partial left out stays');
  t.text.doc.keys([[0, { text: 'A' } as never], [5, { text: 'B' } as never, ease.hold]]);
  assert.deepEqual(keysOf(layer.doc).map((k) => [k.v.text, k.hold]), [['A', true], ['B', true]]);
  refused(() => t.text.doc.to({ text: 'x' } as never, { at: 3 }), 'PROPERTY_NOT_ANIMATABLE', /hold keys only.*text\.doc\.hold/);
  refused(() => t.text.doc.from({ text: 'x' } as never).to({ at: 3, dur: 2 }), 'PROPERTY_NOT_ANIMATABLE', /hold keys only/);
  refused(() => t.text.doc.spring({ to: {} as never, at: 0, stiffness: 1, damping: 1 }), 'PROPERTY_NOT_ANIMATABLE');
  refused(() => t.text.doc.bake(), 'PROPERTY_NOT_ANIMATABLE');
  refused(() => t.text.doc.keys([[0, {} as never]], { ease: ease.linear }), 'PROPERTY_NOT_ANIMATABLE');
  refused(() => t.text.doc.keys([[0, {} as never, ease.linear]]), 'PROPERTY_NOT_ANIMATABLE');
  assert.throws(() => t.text.doc.hold(3, 'x' as never), /a value is a TextDocument/);
  refused(() => s.api.sel('Hero').text.doc.hold(0, {} as never), 'PROPERTY_NOT_ANIMATABLE', /shape layer: text\.doc/);
});

test('text.* adds one animator named aeb with a full range selector, shared by every text property', () => {
  const s = session();
  const t = s.api.sel('Card title');
  t.text.tracking.keys([[0, 200], [20, 0]]);
  t.text.opacity.from(0).to({ at: 0, dur: 10 });
  t.text.position.keys([[0, [0, 20]], [10, [0, 0]]]);
  t.text.scale.keys([[0, [50, 50]], [10, [100, 100]]]);
  t.text.rotation.to(15, { at: 5, dur: 5 });
  const layer = s.layer('Card title') as TextLayer;
  assert.equal(layer.animators.length, 1);
  const a = layer.animators[0];
  assert.equal(a?.name, 'aeb');
  assert.deepEqual(a?.selectors, [{ start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 }]);
  assert.deepEqual(values(a?.props.tracking), [200, 0]);
  assert.deepEqual(values(a?.props.opacity), [0, 100], 'the rest value of the opacity target is 100');
  assert.deepEqual(values(a?.props.position), [[0, 20], [0, 0]]);
  assert.deepEqual(values(a?.props.scale), [[50, 50], [100, 100]]);
  assert.deepEqual(values(a?.props.rotation), [0, 15]);
  refused(() => s.api.sel('Hero').text.opacity.keys([[0, 0]]), 'PROPERTY_NOT_ANIMATABLE', /shape layer: text\.opacity/);
});

test('effect(name) keys what the kind has; style(kind) throws STYLE_ANIM_REJECTED on every verb', () => {
  const doc = fixture();
  const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  const shadow: Effect = { kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity: { k: 0.5 }, direction: { k: 135 }, distance: { k: 4 }, softness: { k: 2 } };
  const blur: Effect = { kind: 'gaussianBlur', name: 'Soft', blurriness: { k: 3 }, dimensions: 1, repeatEdge: false };
  const named: Effect = { kind: 'tint', name: 'Mood', black: { k: [0, 0, 0] }, white: { k: [1, 1, 1] }, amount: { k: 50 } };
  hero.effects.push(shadow, blur, named);
  hero.effects.push({ kind: 'raw', matchName: 'ADBE Noise', params: [{ matchName: 'amount', value: { k: 2 } }, { matchName: 'pair', value: { k: [1, 2] } }] });
  hero.effects.push({ kind: 'setMatte', source: 'x', channel: 1, invert: false });
  hero.styles.push({ kind: 'dropShadow', color: [0, 0, 0], opacity: 0.5, angle: 90, distance: 2, size: 2, spread: 0 });
  const s = session(doc);
  const h = s.api.sel('Hero');
  h.effect('Drop Shadow')['distance']?.keys([[0, 4], [10, 20]]);
  h.effect('Drop Shadow')['color']?.keys([[0, '#000'], [10, '#fff']]);
  h.effect('Soft')['blurriness']?.keys([[0, 0], [10, 8]]);
  h.effect('Tint')['amount']?.keys([[0, 0], [10, 8]]);
  assert.deepEqual(values((named as { amount: Animated<number> }).amount), [0, 8], 'the default name reaches a renamed effect');
  h.effect('ADBE Noise')['amount']?.keys([[0, 0], [10, 8]]);
  h.effect('ADBE Noise')['pair']?.keys([[0, [0, 0]], [10, [8, 8]]]);
  assert.deepEqual(values((shadow as { distance: Animated<number> }).distance), [4, 20]);
  assert.deepEqual(values((blur as { blurriness: Animated<number> }).blurriness), [0, 8]);
  refused(() => h.effect('Glow'), 'PROPERTY_NOT_ANIMATABLE', /no effect "Glow"; it has Drop Shadow, Soft, Mood/);
  refused(() => h.effect('Set Matte'), 'PROPERTY_NOT_ANIMATABLE', /nothing a key can drive/);
  refused(() => s.api.sel('Fab').effect('Glow'), 'PROPERTY_NOT_ANIMATABLE', /no effects/);
  const style = h.style('dropShadow');
  const opacity = style['opacity'];
  assert.ok(opacity !== undefined);
  for (const verb of [() => opacity.keys([[0, 1]]), () => opacity.to(1, { at: 0 }), () => opacity.from(0), () => opacity.hold(0, 1), () => opacity.bake()]) {
    refused(verb, 'STYLE_ANIM_REJECTED', /cannot be animated from a script.*by hand in After Effects, under Layer Styles/);
  }
});

test('timeRemap keys a precomp and nothing else; marker and cue write markers', () => {
  const s = session();
  s.api.sel('Spinner:precomp').timeRemap.keys([[0, 0], [60, 30]]);
  assert.deepEqual(values((s.layer('Spinner') as PrecompLayer).timeRemap), [0, 30]);
  refused(() => s.api.sel('Hero').timeRemap.keys([[0, 0]]), 'PROPERTY_NOT_ANIMATABLE', /timeRemap works on precomp layers/);
  s.api.sel('Hero').marker('1s', 'beat');
  assert.deepEqual(s.layer('Hero').markers, [{ t: 30, comment: 'beat' }]);
  s.api.cue('outro', 60, '1s');
  s.api.cue('intro', 0);
  assert.deepEqual(s.comp.markers, [{ t: 0, comment: 'intro' }, { t: 60, comment: 'outro', duration: 30 }]);
  assert.throws(() => s.api.cue('', 0), /name is a string/);
  assert.throws(() => s.api.sel('Hero').marker(0, 5 as unknown as string), /takes a string/);
});

// ------------------------------------------------------------------------------------------- 7.2 guards

test('HUMAN_TRACK: every verb on an animator-owned track needs force', () => {
  const human = (): Session2 => {
    const doc = fixture();
    const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
    hero.opacity = { keys: [{ t: 0, v: 0 }, { t: 10, v: 100 }], owner: 'human' };
    hero.transform.position = { keys: [{ t: 0, v: [0, 0] }, { t: 10, v: [1, 1] }], owner: 'human' };
    return { s: session(doc), hero };
  };
  type Session2 = { s: ReturnType<typeof session>; hero: Layer };
  const { s, hero } = human();
  const h = s.api.sel('Hero');
  refused(() => h.opacity.keys([[0, 1]]), 'HUMAN_TRACK', /"Hero" opacity: an animator edited these keys.*\{ force: true \}/);
  refused(() => h.opacity.to(1, { at: 0 }), 'HUMAN_TRACK');
  refused(() => h.opacity.from(1).to({ at: 0, dur: 5 }), 'HUMAN_TRACK');
  refused(() => h.opacity.hold(0, 1), 'HUMAN_TRACK');
  refused(() => h.opacity.spring({ to: 1, at: 0, stiffness: 1, damping: 1 }), 'HUMAN_TRACK');
  refused(() => h.opacity.bake(), 'HUMAN_TRACK');
  refused(() => h.position.to([1, 1], { at: 0 }), 'HUMAN_TRACK');
  assert.equal((hero.opacity as { owner: string }).owner, 'human', 'nothing was written');
  h.opacity.keys([[0, 1], [5, 2]], { force: true });
  assert.equal((hero.opacity as { owner: string }).owner, 'motion');
  h.position.to([9, 9], { at: 20, dur: 5, force: true });
  const second = human();
  second.s.api.sel('Hero').opacity.hold(5, 1, { force: true });
  second.s.api.sel('Hero').position.from([0, 0]).to({ at: 0, dur: 2, force: true });
  const third = human();
  third.s.api.sel('Hero').opacity.spring({ to: 1, at: 0, stiffness: 100, damping: 10, force: true });
  third.s.api.sel('Hero').position.bake({ force: true });
});

test('HUMAN_TRACK protects a helper that would be faded with its primary, and a path under morphTo', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const title = comp.layers.find((l) => l.name === 'Card title') as Layer;
  const helper = { ...structuredClone(comp.layers.find((l) => l.name === 'Hero') as Layer), id: 'cl:helper', name: '» underline', role: 'stroke' as const, helperOf: title.id, parent: title.id };
  helper.opacity = { keys: [{ t: 0, v: 50 }], owner: 'human' };
  comp.layers.push(helper);
  const menu = comp.layers.find((l) => l.name === 'Menu') as ShapeLayer;
  const shape = (itemOf(menu, 'path').path as { k: BezierPath }).k;
  itemOf(menu, 'path').path = { keys: [{ t: 0, v: shape }], owner: 'human' };
  const s = session(doc);
  refused(() => s.api.sel('Card title').opacity.keys([[0, 1]]), 'HUMAN_TRACK');
  refused(() => s.api.sel('Menu').path(0).morphTo(s.api.sel('Close').path(0), { at: 0, dur: 5 }), 'HUMAN_TRACK', /force: true/);
});

test('TEXT_ANCHOR_LOCKED: every verb on a text anchor throws, and position is named', () => {
  const { api } = session();
  const anchor = api.sel('Card title').anchor;
  for (const verb of [() => anchor.keys([[0, [0, 0]]]), () => anchor.to([0, 0], { at: 0 }), () => anchor.hold(0, [0, 0]), () => anchor.from([0, 0]).to({ at: 0, dur: 2 }), () => anchor.bake()]) {
    refused(verb, 'TEXT_ANCHOR_LOCKED', /animate position instead/);
  }
  api.sel('Hero').anchor.keys([[0, [1, 1]]]);
});

test('STROKE_COVER_TRICK warns on the fill opacity of a coverInner node only', () => {
  const doc = fixture();
  const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  (hero.origin?.figma as { strokeTrick?: string }).strokeTrick = 'coverInner';
  const s = session(doc);
  s.api.sel('Hero').fill(0).color.keys([[0, '#000'], [5, '#111']]);
  assert.deepEqual(s.codes(), []);
  s.api.sel('Hero').fill(0).opacity.keys([[0, 100], [5, 0]]);
  s.api.sel('Hero').fill(0).opacity.keys([[0, 100], [5, 10]]);
  assert.equal(s.codes().filter((c) => c === 'STROKE_COVER_TRICK').length, 1, 'once per node');
  assert.equal(s.report.find((i) => i.code === 'STROKE_COVER_TRICK')?.level, 'warn');
  const clean = session();
  clean.api.sel('Hero').fill(0).opacity.keys([[0, 100], [5, 0]]);
  assert.deepEqual(clean.codes(), []);
});

test('STROKE_MASK_STATIC warns on size and path keys beside a stroke clip built from frame 0', () => {
  const s = session();
  s.api.sel('Card').rect(0).roundness.keys([[0, 0], [5, 8]]);
  assert.deepEqual(s.codes(), []);
  s.api.sel('Card').rect(0).size.keys([[0, [360, 288]], [5, [100, 100]]]);
  assert.deepEqual(s.codes(), ['STROKE_MASK_STATIC']);
  assert.equal(s.report[0]?.level, 'warn');
  const doc = fixture();
  const menu = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Menu') as ShapeLayer;
  (menu.origin?.figma as { strokeTrick?: string }).strokeTrick = 'helper';
  const shape = (itemOf(menu, 'path').path as { k: BezierPath }).k;
  menu.masks.push({ id: 'm', name: 'm', mode: 'ADD', inverted: false, path: { k: shape }, opacity: { k: 100 }, feather: { k: [0, 0] }, expansion: { k: 0 }, derivedFrom: 'fillGeometry' });
  const p = session(doc);
  p.api.sel('Menu').path(0).keys([[0, shape], [5, shape]]);
  assert.deepEqual(p.codes(), ['STROKE_MASK_STATIC']);
  const clean = session();
  clean.api.sel('Menu').path(0).keys([[0, shape]]);
  clean.api.sel('Hero').rect(0).size.keys([[0, [1, 1]]]);
  assert.deepEqual(clean.codes(), []);
});

test("opacity on a multi-layer group handle or a CT-on precomp sets isolate: 'auto'; a leaf does not; an explicit choice stands", () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  (comp.layers.find((l) => l.name === 'Spinner') as Layer).ae.collapse = true;
  const s = session(doc);
  s.api.sel('Header').opacity.keys([[0, 100], [5, 0]]);
  s.api.sel('Spinner:precomp').opacity.keys([[0, 100], [5, 0]]);
  s.api.sel('Hero').opacity.keys([[0, 100], [5, 0]]);
  assert.equal(s.layer('Header').isolate, 'auto');
  assert.equal(s.layer('Spinner').isolate, 'auto');
  assert.equal(s.layer('Hero').isolate, undefined);
  assert.equal(s.layer('Card').isolate, undefined);
  s.api.sel('List').isolate(false);
  s.api.sel('List').opacity.keys([[0, 100], [5, 0]]);
  assert.equal(s.layer('List').isolate, false);
  s.api.sel('Card').isolate('precomp');
  s.api.sel('Card').opacity.keys([[0, 100], [5, 0]]);
  assert.equal(s.layer('Card').isolate, 'precomp');
  refused(() => s.api.sel('Card').isolate('stroke' as 'auto'), 'ISOLATE_STROKE_DEFERRED', /not built/);
  assert.throws(() => s.api.sel('Card').isolate('none' as 'auto'), /isolate takes/);
  s.api.sel('Card').isolate('auto');
  assert.equal(s.layer('Card').isolate, 'auto');
});

test('opacity on a primary fans the same keys out to its non-matte helpers only', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const title = comp.layers.find((l) => l.name === 'Card title') as Layer;
  const donor = comp.layers.find((l) => l.name === 'Hero') as Layer;
  const helper = (id: string, role: Layer['role']): Layer => ({ ...structuredClone(donor), id, name: `» ${id}`, role, helperOf: title.id, parent: title.id }) as Layer;
  const stroke = helper('cl:stroke', 'stroke');
  const matte = helper('cl:matte', 'matte');
  const crop = helper('cl:crop', 'crop');
  comp.layers.push(stroke, matte, crop);
  const s = session(doc);
  s.api.sel('Card title').opacity.keys([[0, 100], [5, 0]]);
  assert.deepEqual(stroke.opacity, title.opacity);
  assert.notEqual(stroke.opacity, title.opacity, 'a copy, not a shared track');
  assert.deepEqual(matte.opacity, { k: 100 });
  assert.deepEqual(crop.opacity, { k: 100 });
  assert.equal(title.isolate, undefined);
  const hs = s.api.sel('Card title').helpers();
  assert.deepEqual(hs.map((h) => h.id), ['cl:crop', 'cl:matte', 'cl:stroke'], 'in Figma child order');
});

test('a guide does not fan out: its helpers are inside the promotion', () => {
  const s = session();
  s.api.sel('Card').opacity.keys([[0, 100], [5, 0]]);
  for (const h of s.comp.layers.filter((l) => l.helperOf === 'fig:12:30')) assert.deepEqual(h.opacity, { k: 100 });
});

function withImage(by: 'matte' | 'mask'): { doc: AeirProject; image: Layer } {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const donor = comp.layers.find((l) => l.name === 'Hero') as Layer;
  const image = { ...structuredClone(donor), id: 'cl:image', name: 'Photo', kind: 'footage', footage: 'f', crop: { mode: 'FILL', placement: [1, 0, 0, 1, 0, 0], by } } as unknown as Layer;
  comp.layers.push(image);
  return { doc, image };
}

test("scale or rotation on a matte-cropped image sets isolate: 'auto'; a mask crop reports CROP_MOVES_WITH_LAYER instead", () => {
  const matte = withImage('matte');
  const s = session(matte.doc);
  s.api.sel('Photo').position.keys([[0, [1, 1]], [5, [2, 2]]]);
  assert.equal(matte.image.isolate, undefined, 'the image pans inside its fixed crop');
  s.api.sel('Photo').scale.keys([[0, [100, 100]], [5, [120, 120]]]);
  assert.equal(matte.image.isolate, 'auto');
  const rotated = withImage('matte');
  session(rotated.doc).api.sel('Photo').rotation.keys([[0, 0], [5, 5]]);
  assert.equal(rotated.image.isolate, 'auto');
  const mask = withImage('mask');
  const m = session(mask.doc);
  m.api.sel('Photo').rotation.keys([[0, 0], [5, 5]]);
  m.api.sel('Photo').scale.keys([[0, [100, 100]], [5, [120, 120]]]);
  assert.equal(mask.image.isolate, undefined);
  assert.deepEqual(m.codes(), ['CROP_MOVES_WITH_LAYER'], 'once per image');
  assert.equal(m.report[0]?.level, 'warn');
});

// ------------------------------------------------------------------------------------------- helpers

test('t, stagger, color and path', () => {
  const { helpers, report } = session();
  assert.equal(helpers.t('0.5s'), 15);
  assert.equal(helpers.t(12), 12);
  assert.equal(helpers.stagger(3, 2), 6);
  assert.equal(helpers.stagger(2, 3, { start: 10 }), 16);
  assert.equal(helpers.stagger(2, '100ms', { start: '1s' }), 36);
  assert.equal(helpers.stagger(1, '50ms'), 2, 'the product rounds once');
  assert.equal(helpers.stagger(2, '50ms'), 3);
  assert.deepEqual(helpers.color('#000'), [0, 0, 0]);
  assert.deepEqual(helpers.color('#ffffff'), [1, 1, 1]);
  const p = helpers.path('M0 0L10 0L10 10Z');
  assert.equal(p.closed, true);
  assert.equal(p.v.length, 3);
  refused(() => helpers.path('M0 0L1 1M5 5L6 6'), 'MORPH_SUBPATH_MISMATCH', /one morphTo per PathItem/);
  assert.throws(() => helpers.path('nonsense'), /path\(\)/);
  assert.throws(() => helpers.path(''), /holds no contour/);
  assert.throws(() => helpers.path(5 as unknown as string), /takes SVG path data/);
  assert.throws(() => helpers.stagger('x' as unknown as number, 1), /i must be a number/);
  assert.equal(report.filter((i) => i.code === 'TIME_ROUNDED').length, 1, '1.5 frames is half a frame off, and 3 is exact');
});

test('morphTo reads both paths, maps the target into the source layer and records provenance', () => {
  const s = session();
  s.api.sel('Menu').path(0).morphTo(s.api.sel('Close').path(0), { at: 5, dur: 10, ease: ease.inOutCubic, correspondence: 'index' });
  const item = itemOf(s.layer('Menu'), 'path');
  const track = item.path as Extract<Animated<BezierPath>, { keys: unknown }>;
  assert.deepEqual(track.keys.map((k) => k.t), [5, 15]);
  assert.deepEqual(track.authored, { kind: 'morph', from: 'fig:12:20', to: 'fig:12:21', correspondence: 'index' });
  assert.equal(track.keys[0]?.v.v.length, track.keys[1]?.v.v.length);
  const raw = session();
  raw.api.sel('Menu').path(0).morphTo(raw.helpers.path('M0 0L10 0L10 10L0 10Z'), { at: 0, dur: 5 });
  assert.equal((itemOf(raw.layer('Menu'), 'path').path as { authored?: { to: string } }).authored?.to, 'path');
});

test('morphTo { inPlace: true } centres the target on the source; without it a far target reports MORPH_TRAVELS', () => {
  const far = session();
  far.api.sel('Close').position.keys([[0, [228, 232]]]);
  far.api.sel('Menu').path(0).morphTo(far.api.sel('Close').path(0), { at: 0, dur: 12 });
  assert.match(far.report.find((i) => i.code === 'MORPH_TRAVELS')?.message ?? '', /sits 283 px away.*\{ inPlace: true \}/);
  const kept = session();
  kept.api.sel('Close').position.keys([[0, [228, 232]]]);
  kept.api.sel('Menu').path(0).morphTo(kept.api.sel('Close').path(0), { at: 0, dur: 12, inPlace: true });
  assert.equal(kept.report.some((i) => i.code === 'MORPH_TRAVELS'), false);
  refused(() => kept.api.sel('Menu').path(0).morphTo(kept.api.sel('Close').path(0), { at: 0, dur: 12, inPlace: 'yes' as never }), 'MOTION_SCRIPT_INVALID', /inPlace is true or false/);
});

test('morphTo refusals', () => {
  const s = session();
  const menu = s.api.sel('Menu').path(0);
  const close = s.api.sel('Close').path(0);
  refused(() => menu.morphTo(close, { at: 0 } as never), 'MOTION_DUR_REQUIRED', /morphTo needs dur/);
  refused(() => menu.morphTo(close, { at: 0, dur: 0 }), 'MOTION_DUR_REQUIRED', /at least one frame/);
  assert.throws(() => menu.morphTo(close, { at: 0, dur: 5, correspondence: 'x' as 'index' }), /'arclength' or 'index'/);
  assert.throws(() => menu.morphTo({ nope: true } as never, { at: 0, dur: 5 }), /BezierPath/);
  assert.throws(() => menu.morphTo(close, undefined as never), /morphTo\(target/);
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const mid: Layer = { ...structuredClone(comp.layers.find((l) => l.name === 'Fab') as Layer), id: 'cl:mover', name: 'Mover' };
  mid.transform.position = { keys: [{ t: 0, v: [0, 0] }, { t: 5, v: [1, 1] }] };
  comp.layers.push(mid);
  (comp.layers.find((l) => l.name === 'Close') as Layer).parent = 'cl:mover';
  const a = session(doc);
  refused(() => a.api.sel('Menu').path(0).morphTo(a.api.sel('Close').path(0), { at: 0, dur: 5 }), 'MOTION_ANIMATED_ANCESTOR', /sits under "Mover"/);
});

test('.to and .from().to() with a spring preset keep SPRING_PRESET_UNVERIFIED', () => {
  const s = session();
  s.api.sel('Hero').opacity.to(50, { at: 0, ease: spring.bounce(0.3) });
  assert.ok(s.codes().includes('SPRING_PRESET_UNVERIFIED'));
  const f = session();
  f.api.sel('Hero').opacity.from(0).to(50, { at: 0, ease: spring.figma('BOUNCY') });
  assert.ok(f.codes().includes('SPRING_PRESET_UNVERIFIED'));
});

test('.keys replaces the keys and keeps the expression that drives them, as every other verb does', () => {
  const s = session();
  const hero = s.layer('Hero') as ShapeLayer;
  hero.opacity = { k: 100, expression: 'wiggle(1, 1)' };
  s.api.sel('Hero').opacity.keys([[0, 0], [10, 100]]);
  assert.equal((hero.opacity as { expression?: string }).expression, 'wiggle(1, 1)');
});

test('fill(n), stroke(n) and path(n) reach the paint of a guide an earlier run promoted, keyed at the nested comp', () => {
  const first = runScript(script(`${HEADER}export default motion('Home', ({ sel }) => { sel('Card').opacity.from(0).to({ at: 0, dur: 10 }); });\n`), fixture());
  const card = (first.comps[0] as Comp).layers.find((l) => l.id === 'fig:12:30') as PrecompLayer;
  assert.equal(card.kind, 'precomp');
  const nested = first.comps.find((c) => c.id === card.comp) as Comp;
  const s = session(first);
  const handle = s.api.sel('Card');
  handle.fill(0).color.to('#ff0000', { at: 0, dur: 10 });
  handle.stroke(0).width.hold(10, 4);
  const paint = (role: string, kind: string): { color?: Animated<number[]>; width?: Animated<number> } => {
    const bg = nested.layers.find((l) => l.role === role) as ShapeLayer;
    return (bg.contents[0] as ShapeGroup).items.find((x) => x.kind === kind) as never;
  };
  assert.deepEqual(frames(paint('bg', 'fill').color), [0, 10]);
  assert.deepEqual(frames(paint('framestroke', 'stroke').width), [0, 10]);
  refused(() => s.api.sel('Spinner:precomp').fill(0), 'PROPERTY_NOT_ANIMATABLE');
});

test('a transform key on a shape with a stroke-fallback matte beside it sets the isolate hint; isolate(false) stays', () => {
  const s = session();
  const hero = s.layer('Hero') as ShapeLayer;
  s.comp.layers.push({ ...structuredClone(hero), id: 'cl:MATTE', name: 'matte', role: 'matte', helperOf: hero.id });
  s.api.sel('Hero').position.to([0, 0], { at: 0, dur: 10 });
  assert.equal(hero.isolate, 'auto');
  const off = session();
  const kept = off.layer('Hero') as ShapeLayer;
  off.comp.layers.push({ ...structuredClone(kept), id: 'cl:MATTE', name: 'matte', role: 'matte', helperOf: kept.id });
  off.api.sel('Hero').isolate(false);
  off.api.sel('Hero').rotation.to(10, { at: 0, dur: 10 });
  assert.equal(kept.isolate, false);
});

test('an option object is as strict as an API object: a misspelt name refuses at its verb, with the closest name (7.2, L-16)', () => {
  const cases: [string, (s: Session) => unknown, RegExp][] = [
    ['keys easing', (s) => s.api.sel('Hero').rotation.keys([[0, 0], [10, 90]], { easing: ease.outCubic } as never), /keys\(\) has no option "easing"\. Did you mean ease\?/],
    ['to Ease', (s) => s.api.sel('Fab').rotation.to(90, { at: 0, dur: 10, Ease: ease.outBack } as never), /to\(\) has no option "Ease"\. Did you mean ease\?/],
    ['from relatve', (s) => s.api.sel('Fab').opacity.from(0, { relatve: true } as never), /from\(\) has no option "relatve"\. Did you mean relative\?/],
    ['spring frmo', (s) => s.api.sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12, frmo: [0, 0] } as never), /spring\(\) has no option "frmo"\. Did you mean from\?/],
    ['from to dur', (s) => s.api.sel('Fab').opacity.from(0).to({ at: 0, duration: 10 } as never), /from\(\)\.to\(\) has no option "duration"/],
    ['hold', (s) => s.api.sel('Fab').opacity.hold(10, 0, { forse: true } as never), /hold\(\) has no option "forse"/],
    ['bake', (s) => s.api.sel('Fab').opacity.bake({ evry: 2 } as never), /bake\(\) has no option "evry"/],
    ['parentTo', (s) => s.api.sel('Fab').parentTo(null, { at: 0, frame: 2 } as never), /parentTo\(\) has no option "frame"/],
    ['morphTo', (s) => s.api.sel('Menu').path(0).morphTo(s.api.sel('Close').path(0), { at: 0, dur: 2, inplace: true } as never), /morphTo\(\) has no option "inplace"\. Did you mean inPlace\?/],
    ['add', (s) => s.api.comp.add.null('N', { abov: s.api.sel('Fab') } as never), /has no option "abov"\. Did you mean above\?/],
    ['sel', (s) => s.api.sel('Fab', { in: s.api.sel('Card') } as never), /has no option "in"/],
    ['stagger', (s) => s.helpers.stagger(1, 3, { begin: 2 } as never), /has no option "begin"/],
    ['spring ease', () => spring({ stifness: 100, stiffness: 200, damping: 10 } as never), /has no option "stifness"\. Did you mean stiffness\?/],
    ['every', (s) => s.api.sel('Fab').opacity.bake({ every: 3 } as never), /every is 1 or 2/],
    ['smooth', (s) => s.api.sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12, smooth: 'yes' } as never), /smooth is true or false/],
  ];
  for (const [name, fn, text] of cases) refused(() => fn(session()), 'MOTION_SCRIPT_INVALID', text);
  assert.ok(cases.length > 10);
});

test('space on from().to() is refused out loud: only the target would convert, and the target was silently taken in parent space', () => {
  const s = session();
  refused(() => s.api.sel('Card/List/Item 1').position.from([0, 0], { relative: true }).to([100, 100], { at: 0, dur: 10, space: 'comp' } as never), 'MOTION_SCRIPT_INVALID', /from\(\)\.to\(\) takes no space/);
  const plain = session();
  plain.api.sel('Card/List/Item 2').position.to([100, 100], { at: 0, dur: 10, space: 'comp' });
  assert.deepEqual(plain.report.filter((i) => i.level === 'warn'), [], 'the plain form converts, as 7.2 says');
});

test('a keyed guide comes back to the timeline, its eyeball off; a guide above it too (10.7)', () => {
  const s = session();
  const row = s.comp.layers.find((l) => l.ae.guide === true && l.parent !== undefined) as Layer;
  const up = s.comp.layers.find((l) => l.id === row.parent) as Layer;
  assert.equal(row.ae.shy, true);
  assert.equal(up.ae.shy, true);
  s.api.sel(row.figmaName ?? row.name).scale.keys([[0, [90, 90]], [10, [100, 100]]]);
  assert.equal(row.ae.shy, false);
  assert.equal(up.ae.shy, false, 'a shy parent row is as hidden as a shy row');
  assert.equal(row.ae.enabled, false);
});

test('GUIDE_SHOWN is said once a guide is still a guide when the plan has run: a promoted group is a precomp that draws, and was never hidden', () => {
  const run = (line: string): ReturnType<typeof runScript> => runScript(script(`${HEADER}export default motion('Home', ({ sel }) => { ${line} });`), fixture());
  const list = run("sel('Card/List').scale.keys([[0, [90, 90]], [10, [100, 100]]]);");
  const shown = list.report.filter((i) => i.code === 'GUIDE_SHOWN');
  assert.ok(shown.length >= 1);
  assert.ok(shown.every((i) => /it still draws nothing/.test(i.message)));
  const promoted = run("sel('Header').opacity.keys([[0, 100], [30, 0]]);");
  assert.deepEqual(promoted.report.filter((i) => i.code === 'GUIDE_SHOWN'), [], 'Header is a precomp now, and it draws');
  assert.deepEqual(run("sel('Fab').opacity.keys([[0, 0], [10, 100]]);").report.filter((i) => i.code === 'GUIDE_SHOWN'), [], 'a plain layer says nothing');
});

test('a Position the compile separates is reported, per layer, with the reason', () => {
  const file = script(`${HEADER}export default motion('Home', ({ sel }) => {
    sel('Fab').position.to([100, 100], { at: 0, dur: 20, ease: ease.outBack });
    sel('Hero').rotation.keys([[0, 0], [20, 10]], { ease: ease.outBack });
  });\n`);
  const rows = runScript(file, fixture(), { script: 'motion/test.js' }).report.filter((i) => i.code === 'POSITION_SEPARATED');
  assert.equal(rows.length, 1);
  assert.match(rows[0]?.message ?? '', /"Fab": an ease with y outside 0\.\.1, or a different ease per dimension/);
});
