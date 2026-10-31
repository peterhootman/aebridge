// compileKeys over the shared compiler, and the overshoot rule of P2-8, row by row. The rows are real pointers in real layers, so
// the kind each one reads is the kind trackInfoOf gives the build.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import type { AeEase, AeirProject, Animated, BezierPath, Effect, Keyframe, Layer, ReportItem, ShapeGroup, ShapeItem, ShapeLayer, TextLayer, Vec2 } from '../../src/ir/types.ts';
import { curvesLost, walkTracks } from '../../src/shared/compile.ts';
import { DEFAULT_INFLUENCE } from '../../src/shared/ease.ts';
import { comp, fill, group, layerBase, project, rect, shapeLayer, textDoc, textLayer } from '../../src/shared/test-helpers.ts';
import { bakeOvershoot, compileKeys } from '../../src/motion/compile.ts';
import { ease } from '../../src/motion/ease.ts';
import { keysFromList } from '../../src/motion/keys.ts';
import type { KeyContext } from '../../src/motion/types.ts';

function ctx(pointer: string, layer: Layer, report: ReportItem[] = []): KeyContext {
  const info = trackInfoOf(pointer, layer);
  assert.ok(info, `no track info at ${pointer}`);
  return { fps: 30, compEnd: 150, layerId: layer.id, pointer, info, separable: pointer === '/transform/position', report };
}

const backOver = <T>(a: T, b: T, c: KeyContext): Animated<T> => keysFromList([{ t: 0, v: a }, { t: 30, v: b }], ease.outBack, c);

function doc(...layers: Layer[]): AeirProject {
  return project([comp('main', layers)]);
}

const only = (d: AeirProject): Layer => d.comps[0]?.layers[0] as Layer;

function keyedAt(track: Animated<unknown>): Keyframe<unknown>[] {
  assert.ok('keys' in track, 'expected keys');
  return track.keys;
}

function shapeWith(items: ShapeItem[]): ShapeLayer {
  return shapeLayer('s', [group('g', items)]) as ShapeLayer;
}

test('P2-8: layer Position, joint: left to the compile, which separates and keeps BEZIER keys on both axes', () => {
  const layer = shapeLayer('a', []);
  layer.transform.position = backOver<Vec2>([0, 0], [100, 50], ctx('/transform/position', layer));
  const report: ReportItem[] = [];
  const baked = bakeOvershoot(doc(layer), { noSeparate: false, report });
  assert.deepEqual(report, []);
  assert.deepEqual(only(baked).transform.position, layer.transform.position);
  const pos = only(compileKeys(baked)).transform.position;
  assert.ok('separated' in pos);
  if (!('separated' in pos)) return;
  assert.ok('keys' in pos.x && 'keys' in pos.y);
  if (!('keys' in pos.x)) return;
  assert.equal(pos.x.keys[0]?.ae?.interpOut, 'BEZIER');
  assert.ok((pos.x.keys[0]?.ae?.easeOut[0] as AeEase).speed > 0);
  assert.equal(only(compileKeys(baked)).ae.dimensionsSeparated, true);
});

test('P2-8: --no-separate bakes it instead, and the baked track stays joint with LINEAR keys', () => {
  const layer = shapeLayer('a', []);
  layer.transform.position = backOver<Vec2>([0, 0], [100, 50], ctx('/transform/position', layer));
  const report: ReportItem[] = [];
  const baked = bakeOvershoot(doc(layer), { noSeparate: true, report });
  const pos = only(baked).transform.position;
  assert.ok('keys' in pos);
  if (!('keys' in pos)) return;
  assert.equal(pos.keys.length, 31);
  assert.equal(pos.baked?.kind, 'overshoot');
  assert.deepEqual([pos.baked?.from, pos.baked?.to], [0, 30]);
  assert.deepEqual(pos.authored, { kind: 'penner', name: 'outBack' });
  assert.ok(pos.keys.some((k) => k.v[0] > 100), 'the overshoot is in the keys now');
  assert.deepEqual(report.map((i) => i.code), ['EASE_BAKED']);
  const compiled = only(compileKeys(baked)).transform.position;
  assert.ok(!('separated' in compiled));
  if ('keys' in compiled) for (const k of compiled.keys) assert.equal(k.ae?.interpOut, 'LINEAR');
});

test('--no-separate also bakes per-dimension handles, which the joint property cannot hold either', () => {
  const layer = shapeLayer('a', []);
  layer.transform.position = { keys: [{ t: 0, v: [0, 0], easeOut: { x: [0.4, 0.1], y: [0.2, 0.2] } }, { t: 20, v: [100, 50], easeIn: { x: [0.6, 0.9], y: [0.8, 0.8] } }] };
  const left = only(bakeOvershoot(doc(layer), { noSeparate: false })).transform.position;
  assert.ok('keys' in left && left.keys.length === 2, 'separating stays open');
  const pos = only(bakeOvershoot(doc(layer), { noSeparate: true })).transform.position;
  assert.ok('keys' in pos && pos.keys.length === 21 && pos.baked?.kind === 'overshoot');
});

test('P2-8: an ae block already pins the joint property, so an overshoot beside it bakes rather than compiles away', () => {
  const layer = shapeLayer('a', []);
  const c = ctx('/transform/position', layer);
  layer.transform.position = keysFromList<Vec2>([{ t: 0, v: [0, 0], ease: ease.aeEasyEase }, { t: 30, v: [10, 0], ease: ease.outBack }, { t: 60, v: [90, 0] }], undefined, c);
  const pos = only(bakeOvershoot(doc(layer), { noSeparate: false })).transform.position;
  assert.ok('keys' in pos);
  if (!('keys' in pos)) return;
  assert.deepEqual([pos.baked?.from, pos.baked?.to], [30, 60]);
  assert.ok(pos.keys[0]?.ae, 'the literal key is untouched');
  assert.deepEqual(pos.keys[0]?.ae?.easeOut, [{ speed: 0, influence: 33.33 }]);
});

test('P2-8: every other spatial property bakes: Anchor, shape group Position and Anchor, gradient ends, text animator Position, tileCenter', () => {
  const anchor = shapeLayer('a', []);
  anchor.transform.anchor = backOver<Vec2>([0, 0], [10, 0], ctx('/transform/anchor', anchor));
  assert.equal(keyedAt(only(bakeOvershoot(doc(anchor), { noSeparate: false })).transform.anchor).length, 31);

  const g = group('g', [rect('r', [10, 10], [0, 0]), fill('f')]) as ShapeGroup;
  const shape = shapeLayer('b', [g]) as ShapeLayer;
  g.transform.position = backOver<Vec2>([0, 0], [10, 0], ctx('/contents/0/transform/position', shape));
  g.transform.anchor = backOver<Vec2>([0, 0], [0, 10], ctx('/contents/0/transform/anchor', shape));
  const out = (only(bakeOvershoot(doc(shape), { noSeparate: false })) as ShapeLayer).contents[0] as ShapeGroup;
  assert.equal(keyedAt(out.transform.position).length, 31);
  assert.equal(keyedAt(out.transform.anchor).length, 31);

  const paint: ShapeItem = {
    kind: 'gradientFill', id: 'gf', name: 'gf', enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [10, 0] },
    highlightLength: { k: 0 }, highlightAngle: { k: 0 }, opacity: { k: 100 }, fillRule: 1, stops: [],
  } as unknown as ShapeItem;
  const gl = shapeLayer('c', [group('g', [rect('r', [10, 10], [0, 0]), paint])]) as ShapeLayer;
  const pointer = '/contents/0/items/1/start';
  ((gl.contents[0] as ShapeGroup).items[1] as unknown as { start: Animated<Vec2> }).start = backOver<Vec2>([0, 0], [5, 5], ctx(pointer, gl));
  const gb = ((only(bakeOvershoot(doc(gl), { noSeparate: false })) as ShapeLayer).contents[0] as ShapeGroup).items[1] as unknown as { start: Animated<Vec2> };
  assert.equal(keyedAt(gb.start).length, 31);

  const text = textLayer('t', textDoc()) as TextLayer;
  text.animators = [{ name: 'aeb', selectors: [], props: { position: { k: [0, 0] } } }] as unknown as TextLayer['animators'];
  const tp = '/animators/0/props/position';
  (text.animators[0] as unknown as { props: { position: Animated<Vec2> } }).props.position = backOver<Vec2>([0, 0], [5, 0], ctx(tp, text));
  const tb = (only(bakeOvershoot(doc(text), { noSeparate: false })) as TextLayer).animators[0] as unknown as { props: { position: Animated<Vec2> } };
  assert.equal(keyedAt(tb.props.position).length, 31);

  const tile = shapeLayer('m', []);
  const effect = { kind: 'motionTile', name: 'Motion Tile', tileCenter: { k: [0, 0] }, tileWidth: { k: 100 }, tileHeight: { k: 100 }, outputWidth: { k: 100 }, outputHeight: { k: 100 } } as unknown as Effect;
  tile.effects = [effect];
  (effect as unknown as { tileCenter: Animated<Vec2> }).tileCenter = backOver<Vec2>([0, 0], [5, 0], ctx('/effects/0/tileCenter', tile));
  const eb = only(bakeOvershoot(doc(tile), { noSeparate: false })).effects[0] as unknown as { tileCenter: Animated<Vec2> };
  assert.equal(keyedAt(eb.tileCenter).length, 31);
});

test('P2-8: SHAPE bakes, per vertex and past the target', () => {
  const p = (w: number): BezierPath => ({ closed: true, v: [[0, 0], [w, 0], [w, w]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] });
  for (const e of [ease.inBack, ease.outBack, ease.inOutBack]) {
    const item: ShapeItem = { kind: 'path', id: 'p', name: 'p', enabled: true, direction: 1, path: { k: p(10) } };
    const layer = shapeLayer('a', [group('g', [item])]) as ShapeLayer;
    const c = ctx('/contents/0/items/0/path', layer);
    (item as { path: Animated<BezierPath> }).path = keysFromList([{ t: 0, v: p(10) }, { t: 30, v: p(20) }], e, c);
    const out = ((only(bakeOvershoot(doc(layer), { noSeparate: false })) as ShapeLayer).contents[0] as ShapeGroup).items[0] as { path: Animated<BezierPath> };
    const keys = keyedAt(out.path) as Keyframe<BezierPath>[];
    assert.equal(keys.length, 31);
    const xs = keys.map((k) => (k.v.v[1] as Vec2)[0]);
    assert.ok(Math.max(...xs) > 20 || Math.min(...xs) < 10, 'it overshoots at some frame');
    assert.deepEqual([xs[0], xs[30]], [10, 20]);
  }
});

test('ruling L-3: COLOR bakes an overshoot, AE stores its negative speed as 0 (measured p16 d)', () => {
  const g = group('g', [rect('r', [10, 10], [0, 0]), fill('f')]) as ShapeGroup;
  const layer = shapeLayer('a', [g]) as ShapeLayer;
  const f = g.items[1] as Extract<ShapeItem, { kind: 'fill' }>;
  f.color = backOver<[number, number, number]>([1, 0, 0], [0, 0, 1], ctx('/contents/0/items/1/color', layer));
  const out = only(bakeOvershoot(doc(layer), { noSeparate: false })) as ShapeLayer;
  const color = ((out.contents[0] as ShapeGroup).items[1] as Extract<ShapeItem, { kind: 'fill' }>).color;
  assert.ok('keys' in color && color.keys.length > 2 && color.baked?.kind === 'overshoot');
  const compiled = only(compileKeys(doc(out))) as ShapeLayer;
  const keys = keyedAt(((compiled.contents[0] as ShapeGroup).items[1] as Extract<ShapeItem, { kind: 'fill' }>).color);
  for (const k of keys) for (const e of [...(k.ae?.easeIn as AeEase[]), ...(k.ae?.easeOut as AeEase[])]) assert.ok(e.speed >= 0, 'no negative COLOR speed');
});

test('P2-8: OneD, TwoD and ThreeD stay BEZIER, and a separated axis is OneD', () => {
  const g = group('g', [rect('r', [10, 10], [0, 0]), fill('f')]) as ShapeGroup;
  const layer = shapeLayer('a', [g]) as ShapeLayer;
  layer.transform.rotation = backOver(0, 90, ctx('/transform/rotation', layer));
  layer.transform.scale = backOver<Vec2>([100, 100], [50, 80], ctx('/transform/scale', layer));
  const r = g.items[0] as Extract<ShapeItem, { kind: 'rect' }>;
  r.size = backOver<Vec2>([10, 10], [20, 30], ctx('/contents/0/items/0/size', layer));
  const before = JSON.stringify(doc(layer).comps);
  const out = bakeOvershoot(doc(layer), { noSeparate: false });
  assert.equal(JSON.stringify(out.comps), before);
  const compiled = only(compileKeys(out)) as ShapeLayer;
  assert.equal(keyedAt(compiled.transform.rotation)[0]?.ae?.interpOut, 'BEZIER');
  assert.equal(keyedAt(compiled.transform.scale)[0]?.ae?.easeOut.length, 3);
});

test('nothing overshoots, nothing moves: the same document comes out, and the input is never written to', () => {
  const layer = shapeLayer('a', []);
  layer.transform.anchor = keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 30, v: [10, 0] }], ease.outQuint, ctx('/transform/anchor', layer));
  const d = doc(layer);
  const before = JSON.stringify(d);
  const out = bakeOvershoot(d, { noSeparate: false });
  assert.equal(JSON.stringify(out), before);
  layer.transform.anchor = backOver<Vec2>([0, 0], [10, 0], ctx('/transform/anchor', layer));
  const d2 = doc(layer), b2 = JSON.stringify(d2);
  bakeOvershoot(d2, { noSeparate: false });
  assert.equal(JSON.stringify(d2), b2);
});

test('with no report given the document\'s own report takes the item', () => {
  const layer = shapeLayer('a', []);
  layer.transform.anchor = backOver<Vec2>([0, 0], [10, 0], ctx('/transform/anchor', layer));
  assert.deepEqual(bakeOvershoot(doc(layer), { noSeparate: false }).report.map((i) => i.code), ['EASE_BAKED']);
});

test('a segment beside an overshoot keeps its keys: only the overshooting one goes dense, and hold keys are left alone', () => {
  const layer = shapeLayer('a', []);
  const c = ctx('/transform/anchor', layer);
  layer.transform.anchor = keysFromList<Vec2>([{ t: 0, v: [0, 0], ease: ease.outCubic }, { t: 10, v: [5, 0], ease: ease.hold }, { t: 20, v: [7, 0], ease: ease.outBack }, { t: 25, v: [9, 0] }], undefined, c);
  const out = only(bakeOvershoot(doc(layer), { noSeparate: false })).transform.anchor;
  assert.deepEqual(keyedAt(out).map((k) => k.t), [0, 10, 20, 21, 22, 23, 24, 25]);
  assert.deepEqual(keyedAt(out)[0]?.easeOut, { x: 0.33, y: 1 });
  assert.equal(keyedAt(out)[1]?.hold, true);
});

test('compileKeys: the arity of the build\'s table, COLOR at 255 x the norm, SHAPE at 1, text documents HOLD, no negative spatial speed', () => {
  const item: ShapeItem = { kind: 'path', id: 'p', name: 'p', enabled: true, direction: 1, path: { k: { closed: false, v: [[0, 0], [1, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] } } };
  const f = fill('f') as Extract<ShapeItem, { kind: 'fill' }>;
  const layer = shapeLayer('a', [group('g', [item, f])]) as ShapeLayer;
  layer.transform.scale = keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 30, v: [100, 50] }], undefined, ctx('/transform/scale', layer));
  f.color = keysFromList<[number, number, number]>([{ t: 0, v: [0, 0, 0] }, { t: 30, v: [1, 0.5, 0] }], undefined, ctx('/contents/0/items/1/color', layer));
  (item as { path: Animated<BezierPath> }).path = keysFromList<BezierPath>([
    { t: 0, v: { closed: false, v: [[0, 0], [1, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] } },
    { t: 60, v: { closed: false, v: [[0, 5], [1, 5]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] } },
  ], undefined, ctx('/contents/0/items/0/path', layer));
  layer.transform.position = keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 30, v: [100, 0] }], ease.inOutCubic, ctx('/transform/position', layer));
  const text = textLayer('t', textDoc({ text: 'a' })) as TextLayer;
  text.doc = keysFromList([{ t: 0, v: textDoc({ text: 'a' }) }, { t: 9, v: textDoc({ text: 'b' }) }], undefined, ctx('/doc', text));
  const out = compileKeys(doc(layer, text));
  const [s, t] = out.comps[0]?.layers as [ShapeLayer, TextLayer];
  assert.deepEqual(keyedAt(s.transform.scale)[0]?.ae?.easeOut, [{ speed: 100, influence: DEFAULT_INFLUENCE }, { speed: 50, influence: DEFAULT_INFLUENCE }, { speed: 0, influence: DEFAULT_INFLUENCE }]);
  const items = (s.contents[0] as ShapeGroup).items as [{ path: Animated<BezierPath> }, Extract<ShapeItem, { kind: 'fill' }>];
  assert.ok(Math.abs((keyedAt(items[1].color)[0]?.ae?.easeOut[0] as AeEase).speed - 255 * Math.hypot(1, 0.5)) < 1e-9);
  assert.equal((keyedAt(items[0].path)[0]?.ae?.easeOut[0] as AeEase).speed, 1);
  assert.deepEqual(keyedAt(t.doc).map((k) => [k.ae?.interpIn, k.ae?.interpOut]), [['HOLD', 'HOLD'], ['HOLD', 'HOLD']]);
  walkTracks(s, (track, pointer) => {
    if (pointer !== '/transform/position') return;
    for (const k of track.keys) for (const e of [...(k.ae?.easeIn ?? []), ...(k.ae?.easeOut ?? [])]) assert.ok(e.speed >= 0);
  });
});

test('layerBase is what the rows above stand on: a default layer has no keys to bake', () => {
  assert.equal(JSON.stringify(bakeOvershoot(project([comp('c', [{ ...layerBase('n'), kind: 'null' }])]), { noSeparate: true }).comps[0]?.layers[0]?.transform.position), '{"k":[0,0]}');
});

test('a Position with tangents never separates: tangents cannot live on OneD, so the overshoot bakes and the curve stays (P2-8)', () => {
  const layer = shapeLayer('curved', []);
  const c = ctx('/transform/position', layer);
  const base = keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 30, v: [100, 0], ease: ease.outBack }, { t: 60, v: [200, 0] }], undefined, c) as { keys: Keyframe<Vec2>[] };
  (base.keys[0] as Keyframe<Vec2>).to = [50, 40];
  (base.keys[1] as Keyframe<Vec2>).ti = [-50, 40];
  layer.transform.position = base as Animated<Vec2>;
  const report: ReportItem[] = [];
  const out = compileKeys(bakeOvershoot(doc(layer), { noSeparate: false, report }));
  const pos = (out.comps[0] as { layers: Layer[] }).layers[0]?.transform.position as { keys: Keyframe<Vec2>[]; baked?: { kind: string } };
  assert.equal('separated' in pos, false);
  assert.equal(pos.baked?.kind, 'overshoot');
  assert.deepEqual(pos.keys[0]?.to, [50, 40], 'the curved segment keeps its tangents');
  assert.ok(pos.keys.length > 3, 'the Back segment went dense');
  assert.deepEqual(report.map((i) => i.code), ['EASE_BAKED']);

  // straight from an import to a build there is no script to bake it: the compile separates, and says what that cost
  const direct = doc(layer);
  const lost = curvesLost(direct, compileKeys(direct));
  assert.deepEqual(lost.map((l) => l.id), ['curved']);

  // the same ease on a plain Position still separates: nothing is lost there
  const plain = shapeLayer('plain', []);
  plain.transform.position = backOver<Vec2>([0, 0], [100, 50], ctx('/transform/position', plain));
  const sep = compileKeys(bakeOvershoot(doc(plain), { noSeparate: false }));
  assert.equal('separated' in ((sep.comps[0] as { layers: Layer[] }).layers[0] as Layer).transform.position, true);
  assert.deepEqual(curvesLost(doc(plain), sep), []);
});
