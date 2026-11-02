// Lint on keyed documents: what a motion pass can leave that the schema cannot see and the build would reach and fail on, or
// quietly not do. One broken track per rule, on the Phase 0 fixture, and a clean keyed document for the rules that must stay
// quiet. The schema already refuses a track on a kind that has no such field (`timeRemap` on a shape, `doc` on anything but
// text) and a value of the wrong shape, so those are pinned here too: they are the same promise, kept one stage earlier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from './lint.ts';
import { validate } from './validate.ts';
import type { AeirProject, Animated, BezierPath, Keyframe, Layer, NullLayer, ReportItem, ShapeGroup, ShapeItem, Vec2 } from './types.ts';
import { bgLayer, cardLayer, loadPhase0, textLayer } from './test-util.ts';

const only = (items: ReportItem[], code: string): ReportItem[] => items.filter((item) => item.code === code);
const errors = (doc: AeirProject): ReportItem[] => lint(doc).filter((item) => item.level === 'error');

function keys<T>(...pairs: [number, T][]): Animated<T> {
  return { keys: pairs.map(([t, v]) => ({ t, v, hold: true })), owner: 'motion' };
}

const rootGroup = (doc: AeirProject): ShapeGroup => cardLayer(doc).contents[0] as ShapeGroup;
const durationOf = (doc: AeirProject): number => (doc.comps[0] as AeirProject['comps'][number]).durationFrames;

const tri = (x = 0): BezierPath => ({
  closed: true,
  v: [[x, 0], [10, 0], [10, 10]],
  i: [[0, 0], [0, 0], [0, 0]],
  o: [[0, 0], [0, 0], [0, 0]],
});

function pathItem(path: Animated<BezierPath>): ShapeItem {
  return { kind: 'path', id: 'item:morph', name: 'Path 1', enabled: true, direction: 1, path };
}

test('the Phase 0 fixture, with the keys it already has, stays clean under every keyed rule', () => {
  assert.deepEqual(lint(loadPhase0()).filter((item) => item.level !== 'info'), []);
});

test('path keys: unequal v, i and o inside a key and unequal vertex counts across keys, on a mask as on a shape', () => {
  const doc = loadPhase0();
  const uneven: BezierPath = { ...tri(), i: [[0, 0], [0, 0]] };
  const square: BezierPath = { closed: true, v: [[0, 0], [1, 0], [1, 1], [0, 1]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] };
  rootGroup(doc).items.unshift(pathItem(keys<BezierPath>([0, tri()], [10, uneven], [20, square])));
  cardLayer(doc).masks = [{ id: 'mask:1', name: 'Mask 1', mode: 'ADD', inverted: false, path: keys<BezierPath>([0, tri()], [10, square]), opacity: { k: 100 }, feather: { k: [0, 0] }, expansion: { k: 0 } }];
  const items = lint(doc);
  assert.deepEqual(only(items, 'IR_PATH_LENGTHS').map((i) => i.at), ['/comps/0/layers/1/contents/0/items/0/path/keys/1/v']);
  assert.deepEqual(only(items, 'IR_PATH_VERTEX_COUNT').map((i) => i.at).sort(), ['/comps/0/layers/1/contents/0/items/0/path/keys/2/v', '/comps/0/layers/1/masks/0/path/keys/1/v']);
});

test('a path key at any depth of nested groups is reached', () => {
  const doc = loadPhase0();
  let items: ShapeItem[] = [pathItem(keys<BezierPath>([0, tri()], [10, { ...tri(), v: [[0, 0], [1, 1]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }]))];
  const shell = rootGroup(doc);
  for (let n = 0; n < 20; n++) items = [{ ...structuredClone(shell), id: `item:nest-${n}`, items }];
  cardLayer(doc).contents = items;
  assert.equal(only(lint(doc), 'IR_PATH_VERTEX_COUNT').length, 1);
});

test('key times: out of order and equal frames are errors, ascending ones are not', () => {
  const doc = loadPhase0();
  textLayer(doc).opacity = keys<number>([10, 100], [5, 50], [5, 25], [20, 0]);
  assert.deepEqual(only(errors(doc), 'IR_KEY_ORDER').map((i) => i.at), ['/comps/0/layers/0/opacity/keys/1', '/comps/0/layers/0/opacity/keys/2']);
  textLayer(doc).opacity = keys<number>([5, 100], [10, 50]);
  assert.deepEqual(only(errors(doc), 'IR_KEY_ORDER'), []);
});

test('a keyed track with no keys is an error: sampleTrack and the planner throw on one', () => {
  const doc = loadPhase0();
  bgLayer(doc).transform.rotation = { keys: [] };
  const items = errors(doc);
  assert.deepEqual(items.map((i) => [i.code, i.at]), [['IR_KEY_EMPTY', '/comps/0/layers/2/transform/rotation']]);
});

test('FLIP_SIGN_CHANGED: a key that changes an axis sign warns, on the layer and in a shape group', () => {
  const doc = loadPhase0();
  cardLayer(doc).transform.scale = keys<Vec2>([0, [100, 100]], [10, [-100, 100]], [20, [-50, -50]]);
  rootGroup(doc).transform.scale = keys<Vec2>([0, [100, 100]], [10, [100, -100]]);
  const flips = only(lint(doc), 'FLIP_SIGN_CHANGED');
  assert.ok(flips.every((i) => i.level === 'warn'));
  assert.deepEqual(flips.map((i) => i.at), ['/comps/0/layers/1/transform/scale/keys/1', '/comps/0/layers/1/transform/scale/keys/2', '/comps/0/layers/1/contents/0/transform/scale/keys/1']);
});

test('FLIP_SIGN_CHANGED: a flip through a key on zero is still a flip, a shrink to zero and back is not', () => {
  const doc = loadPhase0();
  cardLayer(doc).transform.scale = keys<Vec2>([0, [100, 100]], [10, [0, 100]], [20, [-100, 100]]);
  assert.deepEqual(only(lint(doc), 'FLIP_SIGN_CHANGED').map((i) => i.at), ['/comps/0/layers/1/transform/scale/keys/2']);
  cardLayer(doc).transform.scale = keys<Vec2>([0, [100, 100]], [10, [0, 100]], [20, [80, 100]]);
  assert.deepEqual(only(lint(doc), 'FLIP_SIGN_CHANGED'), []);
});

test('a key beyond the comp warns once per track; a key exactly at the comp end is the example\'s last key and is allowed', () => {
  const doc = loadPhase0();
  const end = durationOf(doc);
  cardLayer(doc).transform.rotation = keys<number>([0, 0], [end, 10]);
  assert.deepEqual(only(lint(doc), 'KEY_OUTSIDE_COMP'), []);
  cardLayer(doc).transform.rotation = keys<number>([0, 0], [end + 1, 10], [end + 5, 20]);
  const items = only(lint(doc), 'KEY_OUTSIDE_COMP');
  assert.equal(items.length, 1);
  assert.equal(items[0]?.level, 'warn');
  assert.deepEqual((items[0]?.data as { frames: number[] }).frames, [end + 1, end + 5]);
});

test('a key before frame 0 warns as well, and a roving key is not judged: AE assigns its time', () => {
  const doc = loadPhase0();
  cardLayer(doc).transform.rotation = keys<number>([-3, 0], [10, 10]);
  assert.equal(only(lint(doc), 'KEY_OUTSIDE_COMP').length, 1);
  const end = durationOf(doc);
  const ease = [{ speed: 0, influence: 33 }];
  const roving: Keyframe<Vec2> = { t: end + 9, v: [1, 1], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease, easeOut: ease, roving: true } };
  cardLayer(doc).transform.rotation = { k: 0 };
  cardLayer(doc).transform.position = { keys: [{ t: 0, v: [0, 0], hold: true }, roving, { t: end, v: [2, 2], hold: true }] };
  assert.deepEqual(only(lint(doc), 'KEY_OUTSIDE_COMP'), []);
});

test('a track on the wrong kind: the schema refuses the field outright, so lint never sees one', () => {
  const doc = loadPhase0();
  (cardLayer(doc) as unknown as { timeRemap: unknown }).timeRemap = keys<number>([0, 0], [10, 10]);
  assert.ok(validate(doc).some((i) => /timeRemap/.test(i.message)));
  const text = loadPhase0();
  (bgLayer(text) as unknown as { doc: unknown }).doc = { k: {} };
  assert.ok(validate(text).some((i) => /doc/.test(i.message)));
  const shape = loadPhase0();
  (cardLayer(shape).transform as unknown as { rotation: unknown }).rotation = keys<number[]>([0, [1, 2]]);
  assert.ok(validate(shape).length > 0, 'a vector on a scalar track');
});

test('a keyed track at a pointer with no After Effects property: lint refuses what the build could never write', () => {
  const doc = loadPhase0();
  const repeater: ShapeItem = {
    kind: 'repeater',
    id: 'item:rep',
    name: 'Repeater 1',
    enabled: true,
    copies: { k: 3 },
    offset: { k: 0 },
    composite: 1,
    transform: {
      anchor: { k: [0, 0] },
      position: { k: [10, 0] },
      scale: { k: [100, 100] },
      rotation: { k: 0 },
      skew: keys<number>([0, 0], [10, 5]),
      skewAxis: { k: 0 },
      opacity: { k: 100 },
      startOpacity: { k: 100 },
      endOpacity: { k: 100 },
    },
  };
  rootGroup(doc).items.push(repeater);
  assert.deepEqual(errors(doc).map((i) => i.code), ['IR_TRACK_UNMAPPED']);
});

test('keys on a property AE will not key: lint refuses them when the schema was not asked first', () => {
  const doc = loadPhase0();
  const item = rootGroup(doc).items.find((i) => i.kind === 'path' || i.kind === 'rect') as unknown as { direction: unknown };
  item.direction = keys<number>([0, 1], [10, 3]);
  assert.deepEqual(errors(doc).map((i) => i.code), ['IR_TRACK_NOT_KEYABLE']);
});

test('a key value outside the AE range is refused at lint, as the build would: a spring baked below zero on a stroke width', () => {
  const doc = loadPhase0();
  const stroke: ShapeItem = { kind: 'stroke', id: 'item:stroke', name: 'Stroke 1', enabled: true, color: { k: [0, 0, 0] }, opacity: { k: 100 }, width: keys<number>([0, 4], [1, -0.6], [2, 0]), cap: 1, join: 1, miterLimit: 4 };
  rootGroup(doc).items.push(stroke);
  textLayer(doc).opacity = keys<number>([0, 0], [10, 104]);
  const items = only(errors(doc), 'IR_VALUE_RANGE');
  assert.deepEqual(items.map((i) => i.at).sort(), [`/comps/0/layers/0/opacity/keys/1`, `/comps/0/layers/1/contents/0/items/${rootGroup(doc).items.length - 1}/width/keys/1`].sort());
});

test('a comp of no size is out of range, at width and height, 0 and below', () => {
  for (const [side, value] of [['width', -1], ['height', 0]] as const) {
    const doc = loadPhase0();
    (doc.comps[0] as unknown as Record<string, number>)[side] = value;
    assert.deepEqual(only(errors(doc), 'IR_VALUE_RANGE').map((i) => i.at), [`/comps/0/${side}`]);
  }
  assert.deepEqual(only(lint(loadPhase0()), 'IR_VALUE_RANGE'), [], 'control: 1 and up is a size');
});

test('values in other units than the row\'s range are not judged here: time remap frames, effect opacity, colors', () => {
  const doc = loadPhase0();
  (cardLayer(doc).effects as unknown[]).push({ kind: 'dropShadow', id: 'fx:1', name: 'Drop Shadow', enabled: true, color: { k: [0, 0, 0] }, opacity: keys<number>([0, 0], [10, 1]), direction: { k: 180 }, distance: { k: 4 }, softness: { k: 8 } });
  rootGroup(doc).items.filter((i) => i.kind === 'fill').forEach((f) => {
    if (f.kind === 'fill') f.color = keys<[number, number, number]>([0, [0, 0, 0]], [10, [1, 1, 1]]);
  });
  assert.deepEqual(only(lint(doc), 'IR_VALUE_RANGE'), []);
});

test('keyed opacity on a guide or a null fades nothing and says so; on anything that draws it is fine', () => {
  const doc = loadPhase0();
  const guide = bgLayer(doc);
  guide.ae.guide = true;
  guide.opacity = keys<number>([0, 100], [10, 0]);
  const ctrl = { ...structuredClone(cardLayer(doc)), id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8NUL', name: 'ctrl', kind: 'null', opacity: keys<number>([0, 100], [10, 0]) } as unknown as NullLayer;
  delete (ctrl as unknown as { contents?: unknown }).contents;
  (doc.comps[0]?.layers as Layer[]).unshift(ctrl);
  const items = only(lint(doc), 'OPACITY_INERT');
  assert.deepEqual(items.map((i) => [i.level, i.at]), [['warn', '/comps/0/layers/0/opacity'], ['warn', '/comps/0/layers/3/opacity']]);
});

test('a negative speed on a spatial property warns: AE clamps it to 0, so the segment would not read back (p04)', () => {
  const doc = loadPhase0();
  const ease = (speed: number): { speed: number; influence: number }[] => [{ speed, influence: 33 }];
  const key = (t: number, speed: number): Keyframe<Vec2> => ({ t, v: [t, 0], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(speed), easeOut: ease(speed) } });
  cardLayer(doc).transform.position = { keys: [key(0, 0), key(10, -5)] };
  assert.deepEqual(only(lint(doc), 'SPATIAL_SPEED_NEGATIVE').map((i) => [i.level, i.at]), [['warn', '/comps/0/layers/1/transform/position/keys/1']]);
  cardLayer(doc).transform.position = { k: [0, 0] };
  const number = (t: number, speed: number): Keyframe<number> => ({ t, v: t, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(speed), easeOut: ease(speed) } });
  cardLayer(doc).transform.rotation = { keys: [number(0, 0), number(10, -5)] };
  assert.deepEqual(only(lint(doc), 'SPATIAL_SPEED_NEGATIVE'), [], 'a falling rotation is a negative speed that AE keeps');
});
