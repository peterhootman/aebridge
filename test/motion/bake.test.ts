// bake and unbake (ruling P2-24): unbake gives the authored keys back, and baking those again gives the same track, key for key,
// for every way a track gets baked. The degenerate ends of that promise are here too: what cannot be restored stays, and says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { lint, validate } from '../../src/ir/index.ts';
import type { AeirProject, Animated, Effect, Keyframe, Layer, ReportItem, ShapeGroup, ShapeItem, ShapeLayer, Vec2 } from '../../src/ir/types.ts';
import { comp, fill, group, project, rect, shapeLayer } from '../../src/shared/test-helpers.ts';
import { bake, clampBaked, unbake } from '../../src/motion/bake.ts';
import { bakeOvershoot, compileKeys } from '../../src/motion/compile.ts';
import { ease } from '../../src/motion/ease.ts';
import { bakeTrack, insertKey, insertSegment, keysFromList, springTrack, isKeyed, type KeyedTrack } from '../../src/motion/keys.ts';
import { spring } from '../../src/motion/spring.ts';
import type { KeyContext } from '../../src/motion/types.ts';

function ctx(layer: Layer, pointer: string, report: ReportItem[] = []): KeyContext {
  const info = trackInfoOf(pointer, layer);
  assert.ok(info);
  return { fps: 30, compEnd: 300, layerId: layer.id, pointer, info, separable: pointer === '/transform/position', report };
}

const SPRING = { mass: 1, stiffness: 180, damping: 14, velocity: 0 };

type Rig = (layer: Layer) => void;

/** One way of baking a track, on a layer of its own, with the document as a script would finish it (no ae blocks yet). */
const RIGS: Record<string, Rig> = {
  'a spring': (l) => { l.transform.rotation = springTrack({ k: 0 }, { ...SPRING, from: 0, to: 90, at: 10, clip: false }, ctx(l, '/transform/rotation')).track; },
  'a clipped spring': (l) => { l.transform.rotation = springTrack({ k: 0 }, { ...SPRING, from: 0, to: 90, at: 10, dur: 5, clip: true }, ctx(l, '/transform/rotation')).track; },
  'a vector spring': (l) => { l.transform.position = springTrack<Vec2>({ k: [5, 5] }, { ...SPRING, from: [5, 5], to: [100, 50], at: 3, clip: false }, ctx(l, '/transform/position')).track; },
  'a spring to its own value': (l) => { l.transform.rotation = springTrack({ k: 0 }, { ...SPRING, from: 7, to: 7, at: 10, clip: false }, ctx(l, '/transform/rotation')).track; },
  'a spring after keys and before keys': (l) => {
    const c = ctx(l, '/transform/rotation');
    const base = keysFromList([{ t: 0, v: 0, ease: ease.outCubic }, { t: 5, v: 10 }, { t: 200, v: 20, ease: ease.inCubic }, { t: 210, v: 30 }], undefined, c);
    l.transform.rotation = springTrack(base, { ...SPRING, from: 10, to: 40, at: 5, clip: false }, c).track;
  },
  'two springs on one track': (l) => {
    const c = ctx(l, '/transform/rotation');
    const first = springTrack({ k: 0 }, { ...SPRING, from: 0, to: 90, at: 0, clip: false }, c);
    l.transform.rotation = springTrack(first.track, { ...SPRING, stiffness: 300, from: 90, to: 0, at: first.settle + 10, clip: false }, c).track;
  },
  'two springs end to end, sharing a key': (l) => {
    const c = ctx(l, '/transform/rotation');
    const first = springTrack({ k: 0 }, { ...SPRING, from: 0, to: 90, at: 0, clip: false }, c);
    l.transform.rotation = springTrack(first.track, { ...SPRING, from: 90, to: 10, at: first.settle, clip: false }, c).track;
  },
  'spring eases on three keys': (l) => { l.transform.rotation = keysFromList([{ t: 0, v: 0 }, { t: 10, v: 90 }, { t: 40, v: 0 }], spring(SPRING), ctx(l, '/transform/rotation')); },
  'an elastic ease': (l) => { l.transform.rotation = keysFromList([{ t: 0, v: 0 }, { t: 30, v: 90 }], ease.outElastic, ctx(l, '/transform/rotation')); },
  'a bounce over three keys': (l) => { l.transform.rotation = keysFromList([{ t: 0, v: 0 }, { t: 30, v: 90 }, { t: 45, v: 0 }], ease.outBounce, ctx(l, '/transform/rotation')); },
  'two bakes of different kinds beside a cubic': (l) => {
    l.transform.rotation = keysFromList([{ t: 0, v: 0, ease: ease.outBounce }, { t: 10, v: 9, ease: ease.outCubic }, { t: 20, v: 18, ease: ease.inElastic }, { t: 30, v: 27 }], undefined, ctx(l, '/transform/rotation'));
  },
  'a key written past a bake': (l) => {
    const c = ctx(l, '/transform/rotation');
    l.transform.rotation = insertKey(keysFromList([{ t: 0, v: 0 }, { t: 20, v: 9 }], ease.inOutBounce, c), 40, 30, ease.outCubic, c);
  },
  'an overshoot (Anchor, the handles go in the record)': (l) => { l.transform.anchor = keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 20, v: [9, 3] }], ease.outBack, ctx(l, '/transform/anchor')); },
  'overshoots on two segments, a cubic between': (l) => {
    l.transform.anchor = keysFromList<Vec2>([{ t: 0, v: [0, 0], ease: ease.inBack }, { t: 10, v: [9, 3], ease: ease.outCubic }, { t: 20, v: [1, 1], ease: ease.outBack }, { t: 40, v: [0, 7] }], undefined, ctx(l, '/transform/anchor'));
  },
  'handle.bake()': (l) => {
    const c = ctx(l, '/transform/rotation');
    l.transform.rotation = bakeTrack(keysFromList([{ t: 0, v: 0, ease: ease.inOutCubic }, { t: 10, v: 90, ease: ease.hold }, { t: 20, v: 30 }, { t: 30, v: 60 }], undefined, c), {}, c);
  },
  'bake every 2': (l) => {
    const c = ctx(l, '/transform/rotation');
    l.transform.rotation = bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 11, v: 90 }], ease.inOutCubic, c), { every: 2 }, c);
  },
  'bake every 2, smooth': (l) => {
    const c = ctx(l, '/transform/rotation');
    l.transform.rotation = bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 12, v: 90 }], ease.inOutCubic, c), { every: 2, smooth: true }, c);
  },
  'a spring baked again every 2, smooth': (l) => {
    const c = ctx(l, '/transform/scale');
    l.transform.scale = bakeTrack(springTrack<Vec2>({ k: [100, 100] }, { ...SPRING, from: [80, 80], to: [100, 100], at: 0, clip: false }, c).track, { every: 2, smooth: true }, c);
  },
  'a bake over ae keys': (l) => {
    const c = ctx(l, '/transform/rotation');
    l.transform.rotation = bakeTrack(keysFromList([{ t: 0, v: 0, ease: ease.ae(3, 40, 2, 60) }, { t: 10, v: 9, ease: ease.outCubic }, { t: 20, v: 18 }], undefined, c), {}, c);
  },
  'ae between two bakes': (l) => {
    l.transform.rotation = keysFromList([{ t: 0, v: 0, ease: ease.outBounce }, { t: 10, v: 9, ease: ease.ae(3, 40, 2, 60) }, { t: 20, v: 18, ease: ease.outElastic }, { t: 30, v: 27 }], undefined, ctx(l, '/transform/rotation'));
  },
  'ae beside a bake': (l) => {
    l.transform.rotation = keysFromList([{ t: 0, v: 0, ease: ease.ae(3, 40, 2, 60) }, { t: 10, v: 9, ease: ease.outElastic }, { t: 30, v: 27, ease: ease.ae(1, 50, 2, 50) }, { t: 40, v: 40 }], undefined, ctx(l, '/transform/rotation'));
  },
};

function rigged(name: string): AeirProject {
  const layer = shapeLayer('a', [group('g', [rect('r', [10, 10], [0, 0]), fill('f')])]);
  (RIGS[name] as Rig)(layer);
  // the overshoot rigs are only baked by the overshoot step, as in a real run
  return bakeOvershoot(project([comp('main', [layer], { durationFrames: 300 })]), { noSeparate: false });
}

function tracksOf(d: AeirProject): KeyedTrack<unknown>[] {
  const out: KeyedTrack<unknown>[] = [];
  const t = (d.comps[0]?.layers[0] as Layer).transform;
  for (const a of [t.rotation, t.anchor, t.scale, t.position]) if (isKeyed(a as Animated<unknown>)) out.push(a as KeyedTrack<unknown>);
  return out;
}

const bakedOf = (d: AeirProject): KeyedTrack<unknown> => {
  const hit = tracksOf(d).filter((t) => t.baked || t.unbaked);
  assert.equal(hit.length, 1, 'one baked track in a rig');
  return hit[0] as KeyedTrack<unknown>;
};

function bareKeys(track: KeyedTrack<unknown>): unknown[] {
  return track.keys.map((k) => ({ t: k.t, v: k.v, easeOut: k.easeOut, easeIn: k.easeIn, hold: k.hold, ae: k.ae }));
}

for (const name of Object.keys(RIGS)) {
  test(`unbake, then bake, gives the same track back: ${name}`, () => {
    const baked = rigged(name);
    const before = bakedOf(baked);
    assert.ok(before.baked, 'the rig baked');
    const restored = unbake(baked);
    const anchors = bakedOf(restored);
    assert.equal(anchors.baked, undefined);
    assert.ok(anchors.unbaked);
    assert.deepEqual(anchors.authored, before.authored, '`authored` stays');
    assert.ok(anchors.keys.length <= before.keys.length);
    assert.deepEqual(validate(restored), []);
    const again = bake(restored);
    const after = bakedOf(again);
    assert.deepEqual(bareKeys(after), bareKeys(before), 'key for key');
    assert.deepEqual(after.baked, before.baked);
    assert.deepEqual(after.authored, before.authored);
    assert.equal(after.unbaked, undefined, 'the note went with the bake');
    assert.deepEqual(validate(again), []);
  });

  test(`the same through the compile, which writes ae blocks on both: ${name}`, () => {
    const compiled = compileKeys(rigged(name));
    const once = compileKeys(bake(unbake(compiled)));
    assert.deepEqual(once.comps, compiled.comps);
  });
}

test('a plain spring unbakes to the two end keys of P2-24, and `authored` still has the numbers', () => {
  const d = rigged('a spring');
  const before = bakedOf(d);
  const out = bakedOf(unbake(d));
  const end = before.baked?.to as number;
  assert.deepEqual(out.keys.map((k) => [k.t, k.v]), [[10, 0], [end, 90]]);
  assert.deepEqual(out.unbaked, before.baked);
  assert.equal(before.baked?.source, undefined, 'two ends and `authored` are enough, so nothing else is stored');
  assert.equal(out.owner, 'motion');
});

test('neighbouring keys keep their shape through an unbake, and so do the end keys\' outer sides', () => {
  const out = bakedOf(unbake(rigged('a spring after keys and before keys')));
  assert.deepEqual(out.keys.map((k) => k.t), [0, 5, (rigged('a spring after keys and before keys') && bakedOf(rigged('a spring after keys and before keys')).baked?.to) as number, 200, 210]);
  assert.deepEqual(out.keys[0]?.easeOut, { x: [0.33], y: [1] });
  assert.deepEqual(out.keys[1]?.easeIn, { x: [0.68], y: [1] }, 'the segment arriving at the spring is the outer side of its first key');
  assert.deepEqual(out.keys[3]?.easeOut, { x: [0.32], y: [0] });
});

test('an overshoot unbakes to its handles, so the ease is back on the keys; bake takes it from there', () => {
  const out = bakedOf(unbake(rigged('an overshoot (Anchor, the handles go in the record)')));
  assert.deepEqual(out.keys.map((k) => k.t), [0, 20]);
  assert.deepEqual(out.keys[0]?.easeOut, { x: 0.34, y: 1.56 });
  assert.deepEqual(out.keys[1]?.easeIn, { x: 0.64, y: 1 });
  assert.deepEqual(out.authored, { kind: 'penner', name: 'outBack' });
});

test('several runs unbake to every authored key, on the frames they were written', () => {
  assert.deepEqual(bakedOf(unbake(rigged('spring eases on three keys'))).keys.map((k) => [k.t, k.v]).slice(0, 2), [[0, 0], [10, 90]]);
  assert.deepEqual(bakedOf(unbake(rigged('a bounce over three keys'))).keys.map((k) => k.t), [0, 30, 45]);
  const two = bakedOf(rigged('two springs on one track'));
  const firstEnd = two.baked?.source?.runs[0]?.to as number;
  const unbaked = bakedOf(unbake(rigged('two springs on one track')));
  assert.equal(unbaked.keys.length, 4);
  assert.deepEqual(unbaked.keys.slice(0, 2).map((k) => [k.t, k.v]), [[0, 0], [firstEnd, 90]]);
  assert.deepEqual(two.baked?.source?.runs.map((r) => r.authored?.kind), ['spring', 'spring']);
  assert.equal((two.baked?.source?.runs[1]?.authored as { stiffness: number }).stiffness, 300, 'each run has its own spring');
});

test('a key written away from an unbaked spring leaves the recipe, and one that crosses it takes it (L-24)', () => {
  const d = unbake(rigged('a spring'));
  const layer = d.comps[0]?.layers[0] as Layer;
  const report: ReportItem[] = [];
  const c = ctx(layer, '/transform/rotation', report);
  layer.transform.rotation = insertSegment(layer.transform.rotation, 90, 1, 200, 10, ease.outCubic, c);
  assert.ok((layer.transform.rotation as KeyedTrack<number>).unbaked, 'nothing crossed it');
  assert.equal((layer.transform.rotation as KeyedTrack<number>).authored?.kind, 'spring');
  assert.ok((bake(d).comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>).keys.length > 4, 'the spring comes back, not its two end keys');
  layer.transform.rotation = insertSegment(layer.transform.rotation, 0, 1, 15, 5, ease.outCubic, c);
  assert.equal((layer.transform.rotation as KeyedTrack<number>).unbaked, undefined);
  assert.equal(report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE' && i.level === 'warn').length, 1);
});

test('foreign-dense has no provenance: the keys stay and the report says why', () => {
  const layer = shapeLayer('a', []);
  layer.transform.rotation = { keys: [{ t: 0, v: 0, easeOut: { x: [0], y: [0] } }, { t: 1, v: 1, easeIn: { x: [1], y: [1] } }], baked: { kind: 'foreign-dense', from: 0, to: 1, everyFrame: 1, smooth: false } };
  const d = project([comp('main', [layer])]);
  const out = unbake(d);
  assert.deepEqual(out.comps[0]?.layers[0]?.transform.rotation, layer.transform.rotation);
  assert.deepEqual(out.report.map((i) => [i.code, i.level]), [['UNBAKE_NO_PROVENANCE', 'warn']]);
});

test('a bake with no `authored` and no record of its keys has nothing to rebuild from, and a mismatched record is not trusted', () => {
  const layer = shapeLayer('a', []);
  layer.transform.rotation = { keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }, { t: 2, v: 4 }], baked: { kind: 'spring', from: 0, to: 2, everyFrame: 1, smooth: false } };
  assert.deepEqual(unbake(project([comp('main', [layer])])).report.map((i) => i.code), ['UNBAKE_NO_PROVENANCE']);
  const off = shapeLayer('b', []);
  off.transform.rotation = { keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }], baked: { kind: 'elastic', from: 0, to: 9, everyFrame: 1, smooth: false }, authored: { kind: 'penner', name: 'outElastic' } };
  assert.deepEqual(unbake(project([comp('main', [off])])).report.map((i) => i.code), ['UNBAKE_NO_PROVENANCE']);
});

test('the Figma importer\'s springs unbake and rebake too: a named preset and a custom spring over its full span', () => {
  const dense = (authored: KeyedTrack<number>['authored'], sample: (f: number) => number): KeyedTrack<number> => {
    const keys: Keyframe<number>[] = [];
    for (let f = 0; f <= 20; f += 1) keys.push({ t: f, v: sample(f) });
    return { keys, authored: authored as never, baked: { kind: 'spring', from: 0, to: 20, everyFrame: 1, smooth: false, settled: 'clipped' } };
  };
  const layer = shapeLayer('a', []);
  layer.transform.rotation = dense({ kind: 'figmaSpring', preset: 'CUSTOM', bounce: 0.45, calibrated: true }, (f) => (f * f) / 40);
  const out = unbake(project([comp('main', [layer])]));
  const t = out.comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>;
  assert.deepEqual(t.keys.map((k) => [k.t, k.v]), [[0, 0], [20, 10]]);
  assert.equal(t.authored?.kind, 'figmaSpring');
  const again = bake(out).comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>;
  assert.equal(again.keys.length, 21);
  assert.equal(again.keys[20]?.v, 10);
  assert.equal(again.keys[0]?.v, 0);
  // the record cannot say what span the comp end cut, so this one stays
  layer.transform.rotation = { ...dense({ kind: 'figmaSpring', preset: 'CUSTOM', bounce: 0.2, calibrated: false }, (f) => f), baked: { kind: 'spring', from: 0, to: 20, everyFrame: 1, smooth: false, settled: 'compEnd' } };
  assert.deepEqual(unbake(project([comp('main', [layer])])).report.map((i) => i.code), ['UNBAKE_NO_PROVENANCE']);
  const preset = shapeLayer('b', []);
  preset.transform.rotation = dense({ kind: 'figmaSpring', preset: 'BOUNCY', calibrated: false }, (f) => f);
  const p = bake(unbake(project([comp('main', [preset])]))).comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>;
  assert.equal(p.keys.length, 21);
  assert.equal(p.keys[20]?.v, 20);
});

test('bake with no record reads `authored`: a spring, and an elastic ease over each segment', () => {
  const layer = shapeLayer('a', []);
  layer.transform.rotation = {
    keys: [{ t: 0, v: 0 }, { t: 12, v: 90 }],
    authored: { kind: 'spring', ...SPRING, from: 0, to: 90, at: 0, settleFrame: 12 },
  };
  const t = bake(project([comp('main', [layer])])).comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>;
  assert.equal(t.keys.length, 13);
  assert.deepEqual([t.baked?.kind, t.baked?.from, t.baked?.to], ['spring', 0, 12]);
  const b = shapeLayer('b', []);
  b.transform.rotation = { keys: [{ t: 0, v: 0 }, { t: 5, v: 9 }, { t: 10, v: 0 }], authored: { kind: 'penner', name: 'outBounce' } };
  const e = bake(project([comp('main', [b])])).comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>;
  assert.equal(e.keys.length, 11);
  assert.equal(e.baked?.kind, 'bounce');
  const gone = shapeLayer('c', []);
  gone.transform.rotation = { keys: [{ t: 0, v: 0 }, { t: 12, v: 90 }], authored: { kind: 'spring', ...SPRING, from: 0, to: 90, at: 3, settleFrame: 9 } };
  const left = bake(project([comp('main', [gone])])).comps[0]?.layers[0]?.transform.rotation as KeyedTrack<number>;
  assert.equal(left.keys.length, 2, 'keys that are not the record\'s frames are not guessed at');
});

test('bake and unbake leave everything else alone: tracks with a plain ease, an already baked track, the input', () => {
  const layer = shapeLayer('a', []);
  const c = ctx(layer, '/transform/rotation');
  layer.transform.rotation = keysFromList([{ t: 0, v: 0 }, { t: 9, v: 1 }], ease.outCubic, c);
  layer.transform.scale = springTrack<Vec2>({ k: [100, 100] }, { ...SPRING, from: [90, 90], to: [100, 100], at: 0, clip: false }, ctx(layer, '/transform/scale')).track;
  const d = project([comp('main', [layer])]);
  const before = JSON.stringify(d);
  assert.deepEqual(bake(d).comps, d.comps, 'nothing here is waiting to be baked');
  assert.equal(JSON.stringify(d), before);
  unbake(d);
  assert.equal(JSON.stringify(d), before);
  assert.deepEqual(unbake(unbake(d)).comps, unbake(d).comps);
  const twice = bake(bake(unbake(d)));
  assert.deepEqual(twice.comps, d.comps);
});

test('Position separated after a bake: each axis has its own numbers and unbakes alone', () => {
  const layer = shapeLayer('a', []);
  layer.ae.dimensionsSeparated = true;
  layer.transform.position = springTrack<Vec2>({ k: [0, 0] }, { ...SPRING, from: [0, 0], to: [90, 30], at: 0, clip: false }, ctx(layer, '/transform/position')).track;
  const d = compileKeys(project([comp('main', [layer])]));
  const pos = d.comps[0]?.layers[0]?.transform.position;
  assert.ok(pos && 'separated' in pos);
  if (!pos || !('separated' in pos)) return;
  assert.deepEqual([(pos.x as KeyedTrack<number>).authored && ((pos.x as KeyedTrack<number>).authored as { to: number }).to, ((pos.y as KeyedTrack<number>).authored as { to: number }).to], [90, 30]);
  const out = unbake(d).comps[0]?.layers[0]?.transform.position;
  assert.ok(out && 'separated' in out);
  if (!out || !('separated' in out)) return;
  assert.deepEqual((out.x as KeyedTrack<number>).keys.map((k) => k.v), [0, 90]);
  assert.deepEqual((out.y as KeyedTrack<number>).keys.map((k) => k.v), [0, 30]);
  const back = compileKeys(bake(unbake(d)));
  assert.deepEqual(back.comps, d.comps);
});

test('several runs on a Position that separates afterwards: the record splits by axis with the keys', () => {
  const layer = shapeLayer('a', []);
  const c = ctx(layer, '/transform/position');
  layer.ae.dimensionsSeparated = true;
  const first = springTrack<Vec2>({ k: [0, 0] }, { ...SPRING, from: [0, 0], to: [90, 30], at: 0, clip: false }, c);
  layer.transform.position = springTrack<Vec2>(first.track, { ...SPRING, from: [90, 30], to: [0, 60], at: first.settle + 5, clip: false }, c).track;
  const d = compileKeys(project([comp('main', [layer], { durationFrames: 300 })]));
  const pos = d.comps[0]?.layers[0]?.transform.position;
  assert.ok(pos && 'separated' in pos);
  if (!pos || !('separated' in pos)) return;
  assert.ok((pos.y as KeyedTrack<number>).baked?.source?.keys.every((k) => typeof k.v === 'number'));
  const run = (pos.y as KeyedTrack<number>).baked?.source?.runs[1]?.authored as { from: number; to: number };
  assert.deepEqual([run.from, run.to], [30, 60]);
  assert.deepEqual(compileKeys(bake(unbake(d))).comps, d.comps);
});

test('a baked sample past the AE range would stop the build (IR_VALUE_RANGE): it stops at the range, and the report says how many', () => {
  const g = group('g', [rect('r', [10, 10], [0, 0]), fill('f')]) as ShapeGroup;
  const layer = shapeLayer('a', [g]) as ShapeLayer;
  layer.opacity = springTrack({ k: 0 }, { mass: 1, stiffness: 300, damping: 6, velocity: 0, from: 0, to: 100, at: 0, clip: false }, ctx(layer, '/opacity')).track;
  const r = g.items[0] as Extract<ShapeItem, { kind: 'rect' }>;
  r.size = keysFromList<Vec2>([{ t: 0, v: [40, 40] }, { t: 30, v: [0, 0] }], ease.outElastic, ctx(layer, '/contents/0/items/0/size'));
  const d = project([comp('main', [layer])]);
  const report: ReportItem[] = [];
  clampBaked(d, report);
  const o = (layer.opacity as KeyedTrack<number>).keys.map((k) => k.v);
  assert.equal(Math.max(...o), 100);
  assert.equal(Math.min(...o), 0);
  assert.ok((r.size as KeyedTrack<Vec2>).keys.every((k) => k.v[0] >= 0 && k.v[1] >= 0));
  assert.deepEqual(report.map((i) => i.code).sort(), ['BAKE_VALUE_CLAMPED', 'BAKE_VALUE_CLAMPED']);
  assert.deepEqual(lint(d, 'ae').filter((i) => i.level === 'error'), []);
  // the same through unbake and bake, so a re-bake cannot bring the value back
  const again = bake(unbake(d)).comps[0]?.layers[0] as ShapeLayer;
  assert.equal(Math.max(...(again.opacity as KeyedTrack<number>).keys.map((k) => k.v)), 100);
});

test('a scaled effect track clamps in IR units: Drop Shadow opacity is 0..1 here and 0..255 in AE', () => {
  const layer = shapeLayer('a', []);
  const shadow = { kind: 'dropShadow', name: 'Drop Shadow', color: { k: [0, 0, 0] }, opacity: { k: 0 }, direction: { k: 0 }, distance: { k: 0 }, softness: { k: 0 } } as unknown as Effect;
  layer.effects = [shadow];
  (shadow as unknown as { opacity: Animated<number> }).opacity = keysFromList([{ t: 0, v: 0 }, { t: 30, v: 1 }], ease.outElastic, ctx(layer, '/effects/0/opacity'));
  const report: ReportItem[] = [];
  clampBaked(project([comp('main', [layer])]), report);
  const k = (shadow as unknown as { opacity: KeyedTrack<number> }).opacity.keys;
  assert.equal(Math.max(...k.map((x) => x.v)), 1);
  assert.equal(report.length, 1);
});
