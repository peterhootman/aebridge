import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from './lint.ts';
import { defaultArity, builtinArity } from './arity.ts';
import { validate } from './validate.ts';
import type { BezierPath, Keyframe, Mask, ReportItem, ShapeGroup, TextDocument, Vec2 } from './types.ts';
import { loadPhase0, textLayer, cardLayer, bgLayer } from './test-util.ts';

function codes(items: ReportItem[]): string[] {
  return items.filter((item) => item.level !== 'info').map((item) => item.code);
}

function only(items: ReportItem[], code: string): ReportItem[] {
  return items.filter((item) => item.code === code);
}

const square = (n: number): BezierPath => ({
  closed: true,
  v: [
    [0, 0],
    [n, 0],
    [n, n],
    [0, n],
  ],
  i: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ],
  o: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ],
});

const mask = (name: string, mode: Mask['mode'], inverted = false): Mask => ({
  id: `mask:${name}`,
  name,
  mode,
  inverted,
  path: { k: square(10) },
  opacity: { k: 100 },
  feather: { k: [0, 0] },
  expansion: { k: 0 },
  derivedFrom: 'fillGeometry',
});

test('IR_DUPLICATE_ID: a layer id used twice in one comp', () => {
  const doc = loadPhase0();
  cardLayer(doc).id = bgLayer(doc).id;
  const items = only(lint(doc), 'IR_DUPLICATE_ID');
  assert.equal(items.length, 1);
  assert.equal(items[0]!.at, '/comps/0/layers/2');
});

test('IR_DUPLICATE_ID: a font id used twice', () => {
  const doc = loadPhase0();
  doc.fonts.push({ ...doc.fonts[0]! });
  assert.deepEqual(codes(lint(doc)), ['IR_DUPLICATE_ID']);
});

test('IR_DANGLING_REF: parent, helperOf, matte source, footage, comp and font references must resolve', () => {
  const doc = loadPhase0();
  const card = cardLayer(doc);
  card.parent = 'fig:9:9';
  card.helperOf = 'fig:9:8';
  card.matte = { source: 'fig:9:7', type: 'ALPHA' };
  textLayer(doc).doc = { k: { ...(textLayer(doc).doc as { k: TextDocument }).k, font: 'font:missing' } };
  doc.comps[0]!.layers.push({
    kind: 'precomp',
    id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S9Z',
    name: 'Pre',
    role: 'content',
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label: 15, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } },
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
    comp: 'fig:0:0',
  });
  const items = only(lint(doc), 'IR_DANGLING_REF');
  assert.deepEqual(
    items.map((item) => item.at).sort(),
    ['/comps/0/layers/0/doc/k/font', '/comps/0/layers/1/helperOf', '/comps/0/layers/1/matte/source', '/comps/0/layers/1/parent', '/comps/0/layers/3/comp'].sort(),
  );
});

test('IR_REF_CYCLE: parent chains and precomp graphs must not loop', () => {
  const doc = loadPhase0();
  cardLayer(doc).parent = bgLayer(doc).id;
  bgLayer(doc).parent = cardLayer(doc).id;
  const chain = lint(doc);
  assert.equal(only(chain, 'IR_REF_CYCLE').length, 2);

  const doc2 = loadPhase0();
  doc2.comps[0]!.layers.push({
    kind: 'precomp',
    id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S9Z',
    name: 'Self',
    role: 'content',
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label: 15, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } },
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
    comp: doc2.comps[0]!.id,
  });
  assert.equal(only(lint(doc2), 'IR_REF_CYCLE').length, 1);
});

test('IR_MATTE_ORDER: the matte must sit above its consumer', () => {
  const doc = loadPhase0();
  // The text layer is above the card; a card matted by the text layer is fine, the reverse is not.
  cardLayer(doc).matte = { source: textLayer(doc).id, type: 'ALPHA' };
  assert.deepEqual(codes(lint(doc)), []);
  const doc2 = loadPhase0();
  textLayer(doc2).matte = { source: cardLayer(doc2).id, type: 'LUMA' };
  assert.deepEqual(codes(lint(doc2)), ['IR_MATTE_ORDER']);
});

test('IR_KEY_ORDER: keyframe times must be strictly ascending', () => {
  const doc = loadPhase0();
  const opacity = cardLayer(doc).opacity as { keys: Keyframe<number>[] };
  opacity.keys[1]!.t = 0;
  const items = only(lint(doc), 'IR_KEY_ORDER');
  assert.equal(items.length, 1);
  assert.equal(items[0]!.at, '/comps/0/layers/1/opacity/keys/1');
});

test('IR_HANDLE_RANGE: handle x stays within [0, 1], y may overshoot', () => {
  const doc = loadPhase0();
  const opacity = cardLayer(doc).opacity as { keys: Keyframe<number>[] };
  opacity.keys[0]!.easeOut = { x: 1.2, y: -0.4 };
  opacity.keys[1]!.easeIn = { x: [0.5, -0.1], y: [1, 1] };
  const items = only(lint(doc), 'IR_HANDLE_RANGE');
  assert.deepEqual(
    items.map((item) => item.at),
    ['/comps/0/layers/1/opacity/keys/0/easeOut/x', '/comps/0/layers/1/opacity/keys/1/easeIn/x'],
  );
});

test('IR_PATH_LENGTHS, IR_PATH_TOO_SHORT and IR_PATH_VERTEX_COUNT on animated paths', () => {
  const doc = loadPhase0();
  const group = cardLayer(doc).contents[0] as ShapeGroup;
  const uneven = square(10);
  uneven.o = uneven.o.slice(0, 3);
  const short: BezierPath = { closed: false, v: [[0, 0]], i: [[0, 0]], o: [[0, 0]] };
  const tri: BezierPath = { closed: true, v: [[0, 0], [5, 0], [5, 5]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };
  group.items.push({
    kind: 'path',
    id: 'fig:1:3#path',
    name: 'Path 1',
    enabled: true,
    direction: 1,
    path: {
      keys: [
        { t: 0, v: uneven, hold: true },
        { t: 10, v: tri, hold: true },
        { t: 20, v: short, hold: true },
      ],
    },
  });
  const got = codes(lint(doc)).sort();
  assert.deepEqual(got, ['IR_PATH_LENGTHS', 'IR_PATH_TOO_SHORT', 'IR_PATH_VERTEX_COUNT', 'IR_PATH_VERTEX_COUNT']);
});

test('IR_NAN: no NaN or infinite number anywhere', () => {
  const doc = loadPhase0();
  (cardLayer(doc).transform.anchor as { k: Vec2 }).k = [Number.NaN, 60];
  doc.comps[0]!.width = Number.POSITIVE_INFINITY;
  const items = only(lint(doc), 'IR_NAN');
  assert.deepEqual(items.map((item) => item.at).sort(), ['/comps/0/layers/1/transform/anchor/k/0', '/comps/0/width']);
});

test('IR_TEXT_RUN_RANGE: runs stay inside the string and never span the final paragraph break', () => {
  const doc = loadPhase0();
  const text = textLayer(doc);
  text.doc = {
    k: {
      ...(text.doc as { k: TextDocument }).k,
      text: 'Hello\rbridge\r',
      font: 'font:helvetica',
      size: 36,
      tracking: 0,
      leading: 43.2,
      justification: 0,
      runs: [
        { start: 0, end: 5 },
        { start: 6, end: 13 },
        { start: 4, end: 3 },
        { start: 0, end: 14 },
      ],
    },
  };
  const items = only(lint(doc), 'IR_TEXT_RUN_RANGE');
  assert.deepEqual(items.map((item) => item.at), ['/comps/0/layers/0/doc/k/runs/1', '/comps/0/layers/0/doc/k/runs/2', '/comps/0/layers/0/doc/k/runs/3']);
});

test('IR_GROUP_ORDER: indexed matchName siblings in an extra tree stay in insertion order', () => {
  const doc = loadPhase0();
  cardLayer(doc).extra = [
    {
      mn: 'ADBE Vector Stroke Dashes',
      children: [
        { mn: 'ADBE Vector Stroke Dash 1', type: 'OneD', value: 8 },
        { mn: 'ADBE Vector Stroke Gap 1', type: 'OneD', value: 4 },
        { mn: 'ADBE Vector Stroke Dash 3', type: 'OneD', value: 2 },
        { mn: 'ADBE Vector Stroke Dash 2', type: 'OneD', value: 2 },
      ],
    },
  ];
  const items = only(lint(doc), 'IR_GROUP_ORDER');
  assert.deepEqual(items.map((item) => item.at), ['/comps/0/layers/1/extra/0/children/3']);
});

test('IR_MASK_MODES: a fill-geometry mask list carries ADD and SUBTRACT, helpers ADD with an inverted outer path', () => {
  const doc = loadPhase0();
  cardLayer(doc).masks = [mask('outer', 'ADD'), mask('hole', 'SUBTRACT')];
  assert.deepEqual(codes(lint(doc)), []);

  const bad = loadPhase0();
  cardLayer(bad).masks = [mask('outer', 'INTERSECT'), mask('hole', 'SUBTRACT')];
  assert.deepEqual(codes(lint(bad)), ['IR_MASK_MODES', 'IR_MASK_MODES']);

  const helper = loadPhase0();
  const layer = cardLayer(helper);
  layer.origin!.figma!.strokeTrick = 'helper';
  layer.masks = [mask('outer', 'ADD', true), mask('hole', 'ADD')];
  assert.deepEqual(codes(lint(helper)), []);
  layer.masks = [mask('outer', 'SUBTRACT'), mask('hole', 'ADD')];
  assert.deepEqual(codes(lint(helper)), ['IR_MASK_MODES', 'IR_MASK_MODES']);
});

test('TEXT_ANCHOR_LOCKED: no keys on a text layer anchor', () => {
  const doc = loadPhase0();
  textLayer(doc).transform.anchor = { keys: [{ t: 0, v: [0, 0], hold: true }, { t: 10, v: [5, 0], hold: true }] };
  assert.deepEqual(codes(lint(doc)), ['TEXT_ANCHOR_LOCKED']);
});

test('TEXT_HOLD_ONLY: text document keys are hold keys', () => {
  const doc = loadPhase0();
  const text = textLayer(doc);
  const value = (text.doc as { k: TextDocument }).k;
  text.doc = {
    keys: [
      { t: 0, v: value, hold: true },
      { t: 10, v: value, ae: { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] } },
      { t: 20, v: value, easeIn: { x: 0.5, y: 1 } },
    ],
  };
  const items = only(lint(doc), 'TEXT_HOLD_ONLY');
  assert.deepEqual(items.map((item) => item.at), ['/comps/0/layers/0/doc/keys/2']);
});

test('KEY_NO_EASE: a key with neither handles nor an ae block, except hold keys and single keys', () => {
  const doc = loadPhase0();
  const opacity = cardLayer(doc).opacity as { keys: Keyframe<number>[] };
  delete opacity.keys[0]!.easeOut;
  delete opacity.keys[0]!.ae;
  const items = only(lint(doc), 'KEY_NO_EASE');
  assert.deepEqual(items.map((item) => item.at), ['/comps/0/layers/1/opacity/keys/0']);
  opacity.keys[0]!.hold = true;
  assert.deepEqual(only(lint(doc), 'KEY_NO_EASE'), []);
  opacity.keys = [{ t: 0, v: 50 }];
  assert.deepEqual(only(lint(doc), 'KEY_NO_EASE'), []);
});

test('IR_INFLUENCE_RANGE and IR_EASE_ARITY from the ae block', () => {
  const doc = loadPhase0();
  const card = cardLayer(doc);
  const opacity = card.opacity as { keys: Keyframe<number>[] };
  opacity.keys[0]!.ae!.easeOut = [{ speed: 0, influence: 0.01 }];
  opacity.keys[1]!.ae!.easeIn = [{ speed: 0, influence: 101 }, { speed: 0, influence: 50 }];
  card.transform.scale = {
    keys: [
      { t: 0, v: [100, 100], ae: { interpIn: 'LINEAR', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 16.667 }], easeOut: [{ speed: 0, influence: 33.33 }] } },
      { t: 10, v: [50, 50], ae: { interpIn: 'BEZIER', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 33.33 }, { speed: 0, influence: 33.33 }, { speed: 0, influence: 33.33 }], easeOut: [{ speed: 0, influence: 16.667 }, { speed: 0, influence: 16.667 }, { speed: 0, influence: 16.667 }] } },
    ],
  };
  const items = lint(doc);
  assert.deepEqual(only(items, 'IR_INFLUENCE_RANGE').map((item) => item.at), ['/comps/0/layers/1/opacity/keys/0/ae/easeOut/0/influence', '/comps/0/layers/1/opacity/keys/1/ae/easeIn/0/influence']);
  assert.deepEqual(
    only(items, 'IR_EASE_ARITY').map((item) => item.at),
    ['/comps/0/layers/1/transform/scale/keys/0/ae/easeIn', '/comps/0/layers/1/transform/scale/keys/0/ae/easeOut', '/comps/0/layers/1/opacity/keys/1/ae/easeIn'],
  );
});

test('the arity resolver can be replaced and receives the layer (the matchnames hook)', () => {
  const doc = loadPhase0();
  const asked: [string, string][] = [];
  const items = lint(doc, 'ae', {
    arity: (pointer, layer) => {
      asked.push([pointer, layer.id]);
      return 2;
    },
  });
  assert.ok(asked.some(([pointer, id]) => pointer === '/opacity' && id === 'fig:1:3'));
  assert.ok(asked.some(([pointer, id]) => pointer === '/transform/position' && id === 'fig:1:3'));
  assert.equal(only(items, 'IR_EASE_ARITY').length, 8);
});

test('the default resolver reads the measured matchnames table and agrees with the built-in fallback', () => {
  const card = cardLayer(loadPhase0());
  for (const [pointer, expected] of [
    ['/opacity', 1],
    ['/transform/position', 1],
    ['/transform/anchor', 1],
    ['/transform/scale', 3],
    ['/transform/rotation', 1],
    ['/contents/0/transform/scale', 2],
    ['/contents/0/transform/opacity', 1],
    ['/contents/0/items/0/size', 2],
    ['/contents/0/items/0/position', 1],
    ['/contents/0/items/1/width', 1],
    ['/contents/0/items/2/color', 1],
  ] as const) {
    assert.equal(defaultArity(pointer, card), expected, `${pointer} default`);
    assert.equal(builtinArity(pointer, card), expected, `${pointer} builtin`);
  }
  assert.equal(defaultArity('/no/such/property', card), undefined);
});

test('FLIP_SIGN_CHANGED: a scale key that flips an axis is a warning', () => {
  const doc = loadPhase0();
  cardLayer(doc).transform.scale = {
    keys: [
      { t: 0, v: [100, 100], hold: true },
      { t: 10, v: [-100, 100], hold: true },
    ],
  };
  const items = only(lint(doc), 'FLIP_SIGN_CHANGED');
  assert.equal(items.length, 1);
  assert.equal(items[0]!.level, 'warn');
});

test('AABB_MISMATCH: warn above 0.05 px, error above 0.5 px, info when the check cannot run', () => {
  const doc = loadPhase0();
  (bgLayer(doc).transform.position as { k: Vec2 }).k = [200.2, 150];
  const warn = only(lint(doc), 'AABB_MISMATCH');
  assert.equal(warn.length, 1);
  assert.equal(warn[0]!.level, 'warn');

  (bgLayer(doc).transform.position as { k: Vec2 }).k = [201, 150];
  const error = only(lint(doc), 'AABB_MISMATCH');
  assert.equal(error[0]!.level, 'error');
  assert.deepEqual((error[0]!.data as { expected: number[] }).expected, [0, 0, 400, 300]);

  // A rotated rectangle: the comp-space AABB of the rotated corners is compared, not the unrotated box.
  const rotated = loadPhase0();
  (bgLayer(rotated).transform.position as { k: Vec2 }).k = [200, 150];
  (bgLayer(rotated).transform.rotation as { k: number }).k = 90;
  bgLayer(rotated).origin!.figma!.absoluteBoundingBox = { x: 50, y: -50, width: 300, height: 400 };
  assert.deepEqual(only(lint(rotated), 'AABB_MISMATCH'), []);

  const nullBox = loadPhase0();
  bgLayer(nullBox).origin!.figma!.absoluteBoundingBox = null;
  const info = only(lint(nullBox), 'AABB_UNCHECKED');
  assert.ok(info.some((item) => item.at === '/comps/0/layers/2' && item.level === 'info'));
});

test('lottie-safe profile reports what the projection cannot carry', () => {
  const doc = loadPhase0();
  cardLayer(doc).blend = 'LINEAR_BURN';
  cardLayer(doc).styles = [{ kind: 'innerShadow', color: [0, 0, 0], opacity: 0.5, angle: 90, distance: 2, size: 4, choke: 0 }];
  (cardLayer(doc).opacity as { expression?: string }).expression = 'wiggle(2, 10)';
  assert.deepEqual(codes(lint(doc)), []);
  const items = only(lint(doc, 'lottie-safe'), 'IR_LOTTIE_UNSUPPORTED');
  assert.ok(items.every((item) => item.level === 'loss'));
  assert.deepEqual(items.map((item) => item.at), ['/comps/0/layers/1/blend', '/comps/0/layers/1/styles', '/comps/0/layers/1/opacity/expression']);
});

test('every bad fixture above still has a schema-valid shape, so lint and not the schema catches it', () => {
  const doc = loadPhase0();
  cardLayer(doc).parent = 'fig:9:9';
  (cardLayer(doc).opacity as { keys: Keyframe<number>[] }).keys[1]!.t = 0;
  assert.deepEqual(validate(doc), []);
  assert.ok(codes(lint(doc)).length >= 2);
});

test('IR_EMITTER_MARK: identity tokens and frame-0 aeb markers are emitter-only (11.2)', () => {
  const clean = loadPhase0();
  assert.deepEqual(only(lint(clean), 'IR_EMITTER_MARK'), [], 'the Phase 0 fixture carries neither');
  const doc = loadPhase0();
  const card = cardLayer(doc);
  card.ae.comment = 'aeb:fig:1:3\nhuman note';
  card.markers = [{ t: 0, comment: 'aeb' }];
  doc.comps[0]!.markers = [{ t: 0, comment: 'aeb', protected: true }, { t: 0, comment: 'intro' }];
  (doc.folders[0] as { comment?: string }).comment = 'aeb:cl:01JBG7QZ7V3M2X9K4N5P6R8S0T';
  const items = only(lint(doc), 'IR_EMITTER_MARK');
  assert.deepEqual(items.map((i) => i.at).sort(), ['/comps/0/layers/1/ae/comment', '/comps/0/layers/1/markers/0', '/comps/0/markers/0', '/folders/0/comment']);
  assert.ok(items.every((i) => i.level === 'error'));
});

test('P3-16: a document back from After Effects goes unchecked against its Figma boxes, with the row, since a human may have moved anything', () => {
  const doc = loadPhase0();
  const moved = structuredClone(doc);
  const figma = doc.meta.source;
  moved.meta.source = { kind: 'ae', appVersion: '26.5x89', exportedAt: '', from: figma };
  (moved.comps[0]?.layers[0] as { origin?: unknown }).origin = { figma: { nodeId: '1:1', absoluteBoundingBox: { x: 0, y: 0, width: 1, height: 1 } } };
  const items = lint(moved);
  assert.deepEqual(items.filter((i) => i.code === 'AABB_MISMATCH'), []);
  assert.ok(items.some((i) => i.code === 'AABB_UNCHECKED' && /came back from After Effects/.test(i.message)));
});

test('P3-7: an aeb marker is found by its comment on any frame, since markers follow startTime (p17)', () => {
  const doc = loadPhase0();
  (doc.comps[0]?.layers[0] as { markers: unknown[] }).markers = [{ t: 12, comment: 'aeb', params: {} }];
  assert.equal(only(lint(doc), 'IR_EMITTER_MARK').length, 1);
});

test('a document back from After Effects holds what AE holds: a side at influence 0 is no refusal there, and is one everywhere else', () => {
  const doc = loadPhase0();
  const ease = { speed: 0, influence: 0 };
  const key: Keyframe<number> = { t: 0, v: 50, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [ease], easeOut: [ease] } };
  cardLayer(doc).opacity = { keys: [key, { ...key, t: 10 }] };
  const influence = (d: typeof doc): number => lint(d, 'ae').filter((i) => i.code === 'IR_INFLUENCE_RANGE').length;
  assert.ok(influence(doc) > 0);
  doc.meta.source = { kind: 'ae', appVersion: '26.5', exportedAt: '' };
  assert.equal(influence(doc), 0);
});

test('P3-36: on a document from After Effects the rules that advise a script say nothing, and on any other they stand', () => {
  const doc = loadPhase0();
  const card = doc.comps[0]?.layers.find((l) => l.kind === 'shape') as Extract<ReturnType<typeof cardLayer>, { kind: 'shape' }>;
  const point = (v: Vec2): BezierPath => ({ closed: true, v: [v], i: [[0, 0]], o: [[0, 0]] });
  const ae = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.7 }], easeOut: [{ speed: 0, influence: 16.7 }] } as NonNullable<Keyframe<unknown>['ae']>;
  card.contents = [
    { id: 'a', name: 'a', enabled: true, kind: 'path', direction: 1, path: { k: point([0, 0]) } },
    { id: 'b', name: 'b', enabled: true, kind: 'path', direction: 1, path: { keys: [{ t: 0, v: square(4), ae }, { t: 10, v: { closed: true, v: [[0, 0], [1, 1], [2, 2]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }, ae }] } },
  ] as never;
  card.extra = [{ mn: 'ADBE Effect Parade', children: [{ mn: 'ADBE Gaussian Blur 2', children: [] }, { mn: 'ADBE Gaussian Blur 2', children: [] }] }];
  const script = codes(lint(doc));
  for (const code of ['IR_PATH_TOO_SHORT', 'IR_PATH_VERTEX_COUNT', 'IR_GROUP_ORDER']) assert.ok(script.includes(code), code);
  doc.meta.source = { kind: 'ae', appVersion: '26.5', exportedAt: '' };
  assert.deepEqual(lint(doc).filter((i) => i.level === 'error').map((i) => i.code), []);
});

test('P3-36: only the id grammar is a token: a line that opens like one and does not hold to it is a human\'s note', () => {
  for (const [comment, code] of [['aeb:fig:12:21', true], ['aeb:cl:01JBSESS10N000000000000000', true], ['aeb:fig:12', false], ['aeb:fig:', false], ['aeb:cl:3WF9VV', false], ['aeb:ae: needs review', false], ['aeb:fig:12: 62 (a typo)', false]] as const) {
    const doc = loadPhase0();
    (doc.comps[0] as { comment?: string }).comment = comment;
    assert.equal(codes(lint(doc)).includes('IR_EMITTER_MARK'), code, comment);
  }
});

test('P3-16, P3-36: what After Effects holds and a build would refuse lints clean on a document from AE, merged or not, and errors on a Figma one (E-lint-merged-strict)', () => {
  const doc0 = loadPhase0();
  const ease = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 0 }], easeOut: [{ speed: 0, influence: 0 }] };
  const eased = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: 0, influence: 33 }] };
  const sq = (n: number): BezierPath => ({ closed: true, v: Array.from({ length: n }, (_, i) => [i, i] as Vec2), i: Array.from({ length: n }, () => [0, 0] as Vec2), o: Array.from({ length: n }, () => [0, 0] as Vec2) });
  type Doc = ReturnType<typeof loadPhase0>;
  const layersOf = (d: Doc): Doc['comps'][number]['layers'] => (d.comps[0] as Doc['comps'][number]).layers;
  const card = (d: Doc): Record<string, unknown> => layersOf(d).find((l) => l.kind === 'shape') as unknown as Record<string, unknown>;
  const constructs: [string, string, (d: Doc) => void][] = [
    ['a matte source below its consumer', 'IR_MATTE_ORDER', (d) => {
      const ls = layersOf(d);
      (ls[0] as { matte?: unknown }).matte = { source: (ls[ls.length - 1] as { id: string }).id, type: 'ALPHA' };
    }],
    ['a side at influence 0', 'IR_INFLUENCE_RANGE', (d) => void (card(d)['opacity'] = { keys: [{ t: 0, v: 50, ae: ease }, { t: 10, v: 60, ae: ease }] })],
    ['a keyed path of unequal vertex counts', 'IR_PATH_VERTEX_COUNT', (d) => void (card(d)['contents'] = [{ id: 'b', name: 'b', enabled: true, kind: 'path', direction: 1, path: { keys: [{ t: 0, v: sq(4), ae: eased }, { t: 10, v: sq(3), ae: eased }] } }])],
    ['a path of one vertex', 'IR_PATH_TOO_SHORT', (d) => void (card(d)['contents'] = [{ id: 'a', name: 'a', enabled: true, kind: 'path', direction: 1, path: { k: sq(1) } }])],
    ['a group order of a human\'s in extra', 'IR_GROUP_ORDER', (d) => void (card(d)['extra'] = [{ mn: 'ADBE Effect Parade', children: [{ mn: 'ADBE Gaussian Blur 2', children: [] }, { mn: 'ADBE Gaussian Blur 2', children: [] }] }])],
    ['a Set Matte on its own layer', 'IR_DANGLING_REF', (d) => void (card(d)['effects'] = [{ kind: 'setMatte', source: card(d)['id'], channel: 4, invert: false }])],
  ];
  const forms: [string, (d: Doc) => void][] = [
    ['from AE', (d) => void (d.meta.source = { kind: 'ae', appVersion: '26.5', exportedAt: '', from: doc0.meta.source })],
    ['merged', (d) => {
      d.meta.source = { kind: 'ae', appVersion: '26.5', exportedAt: '', base: 'B1', next: 'next.aeir.json', from: doc0.meta.source };
      d.merge = { base: 'B1', aeSha256: '', changed: {}, humanLayers: [], deletedLayers: [], removedLayers: [] };
    }],
  ];
  const all = constructs.map(([, code]) => code);
  for (const [what, code, make] of constructs) {
    const figma = loadPhase0();
    make(figma);
    assert.ok(codes(lint(figma, 'ae').filter((i) => i.level === 'error')).includes(code), `${what}: ${code} on a Figma document`);
    for (const [form, as] of forms) {
      const d = loadPhase0();
      make(d);
      as(d);
      assert.deepEqual(lint(d, 'ae').filter((i) => i.level === 'error' && all.includes(i.code)).map((i) => i.code), [], `${what}, ${form}`);
    }
  }
});
