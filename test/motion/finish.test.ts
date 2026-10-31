// finishMotion: the end of a run. The document here is the section 7 fixture with the keys the example asks for, written through
// keys.ts by hand because the handles are another module's; the planner, the compile, validate and lint are the real ones.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { newId, validate } from '../../src/ir/index.ts';
import type { AeirProject, Animated, BezierPath, Keyframe, Layer, PathItem, ReportItem, ShapeGroup, ShapeItem, ShapeLayer, Vec2 } from '../../src/ir/types.ts';
import { walkTracks } from '../../src/shared/compile.ts';
import { comp, fill, group, project, rect, shapeLayer } from '../../src/shared/test-helpers.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { ease } from '../../src/motion/ease.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { finishMotion } from '../../src/motion/finish.ts';
import { bakeTrack, insertHold, insertKey, insertSegment, keysFromList, springTrack } from '../../src/motion/keys.ts';
import { morphPaths } from '../../src/motion/morph.ts';
import { spring } from '../../src/motion/spring.ts';
import type { KeyContext } from '../../src/motion/types.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { FIXTURE_PATH } from '../fixtures/ir/build-motion-example.ts';

const fixture = (): AeirProject => JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as AeirProject;
const home = (d: AeirProject): AeirProject['comps'][number] => d.comps[0] as AeirProject['comps'][number];
const named = (d: AeirProject, name: string): Layer => home(d).layers.find((l) => (l.figmaName ?? l.name) === name) as Layer;

function ctx(d: AeirProject, layer: Layer, pointer: string, report: ReportItem[]): KeyContext {
  const info = trackInfoOf(pointer, layer);
  assert.ok(info, pointer);
  const c = home(d);
  return { fps: c.fps, compEnd: c.durationFrames, layerId: layer.id, pointer, info, separable: pointer === '/transform/position', report };
}

/** The keys of the section 7 example that do not need a handle to reach them. */
function written(report: ReportItem[]): AeirProject {
  const d = fixture();
  const card = named(d, 'Card');
  const pos = card.transform.position as { k: Vec2 };
  card.transform.position = insertSegment<Vec2>(pos, [pos.k[0], pos.k[1] + 40], pos.k, 0, 18, ease.outQuint, ctx(d, card, '/transform/position', report));
  card.opacity = keysFromList([{ t: 0, v: 0 }, { t: 18, v: 100 }], ease.outCubic, ctx(d, card, '/opacity', report));
  const items = home(d).layers.filter((l) => /^Item /.test(l.figmaName ?? l.name));
  assert.equal(items.length, 4);
  items.forEach((it, i) => {
    it.transform.scale = springTrack<Vec2>(it.transform.scale, { from: [80, 80], to: [100, 100], at: 3 * i, clip: false, mass: 1, stiffness: 180, damping: 14, velocity: 0 }, ctx(d, it, '/transform/scale', report)).track;
  });
  const fab = named(d, 'Fab');
  const start = (fab.transform.position as { k: Vec2 }).k;
  const settled = springTrack<Vec2>(fab.transform.position as Animated<Vec2>, { from: start, to: [320, 640], at: 12, clip: false, mass: 1, stiffness: 220, damping: 18, velocity: 0 }, ctx(d, fab, '/transform/position', report));
  fab.transform.position = settled.track;
  fab.opacity = keysFromList([{ t: settled.settle, v: 100 }, { t: settled.settle + 10, v: 0 }], undefined, ctx(d, fab, '/opacity', report));
  const menu = named(d, 'Menu') as ShapeLayer;
  const close = named(d, 'Close') as ShapeLayer;
  const itemOf = (l: ShapeLayer): PathItem => (l.contents[0] as ShapeGroup).items.find((i) => i.kind === 'path') as PathItem;
  const { from, to } = morphPaths((itemOf(menu).path as { k: BezierPath }).k, (itemOf(close).path as { k: BezierPath }).k, { correspondence: 'arclength' });
  const pathPointer = `/contents/0/items/${(menu.contents[0] as ShapeGroup).items.indexOf(itemOf(menu))}/path`;
  itemOf(menu).path = insertSegment(itemOf(menu).path, from, to, 0, 12, ease.inOutCubic, ctx(d, menu, pathPointer, report));
  const hero = home(d).layers.find((l) => l.id === 'fig:12:50') as Layer;
  hero.transform.rotation = keysFromList([{ t: 0, v: -6 }, { t: 24, v: 0 }], ease.ae(0, 33.33, 0, 75), ctx(d, hero, '/transform/rotation', report));
  hero.transform.scale = keysFromList<Vec2>([{ t: 0, v: [108, 108] }, { t: 60, v: [100, 100] }], ease.linear, ctx(d, hero, '/transform/scale', report));
  const header = named(d, 'Header');
  header.opacity = keysFromList([{ t: 0, v: 100 }, { t: 30, v: 0 }], undefined, ctx(d, header, '/opacity', report));
  return d;
}

test('the example\'s end state finishes clean: compiled keys, promoted groups, the report holds them, and the input is untouched', () => {
  const report: ReportItem[] = [];
  const work = written(report);
  const before = JSON.stringify(work);
  const out = finishMotion(work, report, { noSeparate: false });
  assert.equal(JSON.stringify(work), before);
  assert.deepEqual(validate(out), []);
  assert.deepEqual(report.filter((i) => i.level === 'error'), []);
  const codes = new Set(report.map((i) => i.code));
  assert.ok(codes.has('ISOLATE_AUTO'), 'the two faded guides are promoted at this stage (P2-15)');
  assert.ok(codes.has('SPRING_SETTLED'));
  let keys = 0;
  for (const comp of out.comps) {
    for (const layer of comp.layers) {
      walkTracks(layer, (track) => {
        for (const k of track.keys) {
          keys += 1;
          assert.ok(k.ae, 'every key has its ae block');
        }
      });
    }
  }
  assert.ok(keys > 100, `${keys} keys`);
});

test('finishing a finished document changes nothing: the plan and the compile are idempotent on their own output', () => {
  const report: ReportItem[] = [];
  const once = finishMotion(written(report), report, { noSeparate: false });
  const again: ReportItem[] = [];
  const twice = finishMotion(once, again, { noSeparate: false });
  assert.deepEqual(twice.comps, once.comps);
  assert.equal(again.filter((i) => i.code === 'ISOLATE_AUTO').length, 0);
});

test('an overshoot the compile refuses is baked before it, and --no-separate reaches the bake', () => {
  const d = fixture();
  const fab = named(d, 'Fab');
  const report: ReportItem[] = [];
  const start = (fab.transform.position as { k: Vec2 }).k;
  fab.transform.position = keysFromList<Vec2>([{ t: 0, v: start }, { t: 20, v: [start[0] + 50, start[1]] }], ease.outBack, ctx(d, fab, '/transform/position', report));
  const separated = finishMotion(d, report, { noSeparate: false });
  assert.ok('separated' in (named(separated, 'Fab').transform.position as object));
  const bakedReport: ReportItem[] = [];
  const baked = finishMotion(d, bakedReport, { noSeparate: true });
  const pos = named(baked, 'Fab').transform.position as { keys: Keyframe<Vec2>[]; baked: { kind: string } };
  assert.equal(pos.baked.kind, 'overshoot');
  assert.equal(pos.keys.length, 21);
  assert.ok(bakedReport.some((i) => i.code === 'EASE_BAKED'));
});

test('a spring on opacity past 100 finishes inside AE\'s range', () => {
  const d = fixture();
  const fab = named(d, 'Fab');
  const report: ReportItem[] = [];
  fab.opacity = keysFromList([{ t: 0, v: 0 }, { t: 40, v: 100 }], spring({ stiffness: 300, damping: 6 }), ctx(d, fab, '/opacity', report));
  const out = finishMotion(d, report, { noSeparate: false });
  const found: number[] = [];
  walkTracks(named(out, 'Fab'), (track, pointer) => {
    if (/opacity$/.test(pointer) && track.keys.length > 1) found.push(...track.keys.map((k) => k.v as number));
  });
  assert.ok(found.length > 2);
  assert.ok(Math.max(...found) <= 100);
  assert.ok(report.some((i) => i.code === 'BAKE_VALUE_CLAMPED'));
});

test('a lint error is a MotionError with the report in it, and nothing half-finished comes back', () => {
  const d = fixture();
  const menu = named(d, 'Menu') as ShapeLayer;
  const item = (menu.contents[0] as ShapeGroup).items.find((i: ShapeItem) => i.kind === 'path') as PathItem;
  const p = (item.path as { k: BezierPath }).k;
  const report: ReportItem[] = [];
  const shorter: BezierPath = { closed: p.closed, v: p.v.slice(0, 4), i: p.i.slice(0, 4), o: p.o.slice(0, 4) };
  item.path = { keys: [{ t: 0, v: p, easeOut: { x: 0, y: 0 } }, { t: 10, v: shorter, easeIn: { x: 1, y: 1 } }] };
  assert.throws(() => finishMotion(d, report, { noSeparate: false }), (e: unknown) => {
    assert.ok(e instanceof MotionError);
    assert.equal(e.code, 'MOTION_LINT_FAILED');
    assert.match(e.message, /IR_PATH_VERTEX_COUNT/);
    assert.ok(e.items.some((i) => i.code === 'IR_PATH_VERTEX_COUNT'));
    return true;
  });
});

test('a schema failure stops a run the same way', () => {
  const d = fixture();
  const fab = named(d, 'Fab');
  (fab as unknown as { kind: string }).kind = 'nonsense';
  assert.throws(() => finishMotion(d, [], { noSeparate: false }), (e: unknown) => e instanceof Error);
});

test('a hold on a static width reaches the end as the two hold keys of P2-5', () => {
  const d = fixture();
  const card = named(d, 'Card');
  const stroke = home(d).layers.find((l) => l.helperOf === card.id && l.role === 'framestroke') as ShapeLayer;
  const report: ReportItem[] = [];
  let hit = '';
  const visit = (items: ShapeItem[], at: string): void => {
    items.forEach((it, i) => {
      if (it.kind === 'stroke') {
        hit = `${at}/${i}/width`;
        it.width = insertHold(it.width, 10, 4, ctx(d, stroke, hit, report));
      }
      if (it.kind === 'group') visit(it.items, `${at}/${i}/items`);
    });
  };
  visit(stroke.contents, '/contents');
  assert.ok(hit);
  const out = finishMotion(d, report, { noSeparate: false });
  const seen: [number, string | undefined][] = [];
  const helper = home(out).layers.find((l) => l.helperOf === card.id && l.role === 'framestroke') as Layer;
  walkTracks(helper, (track) => {
    for (const k of track.keys) seen.push([k.t, k.ae?.interpOut]);
  });
  assert.deepEqual(seen, [[0, 'HOLD'], [10, 'HOLD']]);
});

test('what the verbs write survives the runtime and the exporter: the degenerate tracks, through the fake, inside the exit tiers', () => {
  // the fake is not AE: this says the keys are what the emitter, the measured call order and the export agree on, no more
  const report: ReportItem[] = [];
  const layers: Layer[] = [];
  const add = (name: string): Layer => {
    const l = shapeLayer(newId('cl'), [group('g', [rect('r', [10, 10], [0, 0]), fill('f')])]);
    l.name = name;
    layers.push(l);
    return l;
  };
  const c = (l: Layer, pointer: string): KeyContext => {
    const info = trackInfoOf(pointer, l);
    assert.ok(info, pointer);
    return { fps: 30, compEnd: 300, layerId: l.id, pointer, info, separable: pointer === '/transform/position', report };
  };
  const SPRUNG = { clip: false, mass: 1, stiffness: 180, damping: 14, velocity: 0 };
  let l = add('smooth');
  l.transform.rotation = bakeTrack(keysFromList([{ t: 0, v: 0 }, { t: 12, v: 90 }], ease.inOutCubic, c(l, '/transform/rotation')), { every: 2, smooth: true }, c(l, '/transform/rotation'));
  l = add('smooth spring');
  l.transform.scale = bakeTrack(springTrack<Vec2>({ k: [100, 100] }, { ...SPRUNG, from: [80, 80], to: [100, 100], at: 0 }, c(l, '/transform/scale')).track, { every: 2, smooth: true }, c(l, '/transform/scale'));
  l = add('ae and bake');
  l.transform.rotation = keysFromList([{ t: 0, v: 0, ease: ease.ae(3, 40, 2, 60) }, { t: 10, v: 9, ease: ease.outElastic }, { t: 30, v: 27, ease: ease.ae(1, 50, 2, 50) }, { t: 40, v: 40 }], undefined, c(l, '/transform/rotation'));
  l = add('ae beside a hold');
  l.transform.rotation = keysFromList([{ t: 0, v: 0, ease: ease.hold }, { t: 10, v: 9, ease: ease.ae(3, 40, 2, 60) }, { t: 30, v: 27, ease: ease.linear }, { t: 40, v: 40 }], undefined, c(l, '/transform/rotation'));
  l = add('hold after a cubic');
  l.transform.rotation = insertKey(keysFromList([{ t: 0, v: 0, ease: ease.inOutSine }, { t: 10, v: 9, ease: ease.hold }, { t: 20, v: 27, ease: ease.outCirc }, { t: 30, v: 5 }], undefined, c(l, '/transform/rotation')), 50, 2, ease.inCirc, c(l, '/transform/rotation'));
  l = add('position overshoot');
  l.transform.position = keysFromList<Vec2>([{ t: 0, v: [0, 0] }, { t: 30, v: [100, 50] }], ease.inOutBack, c(l, '/transform/position'));
  l = add('anchor overshoot');
  l.transform.anchor = keysFromList<Vec2>([{ t: 0, v: [0, 0], ease: ease.inBack }, { t: 30, v: [100, 50], ease: ease.outCubic }, { t: 50, v: [5, 5], ease: ease.outBack }, { t: 70, v: [50, 50] }], undefined, c(l, '/transform/anchor'));
  l = add('opacity spring');
  l.opacity = keysFromList([{ t: 0, v: 0 }, { t: 40, v: 100 }], spring({ stiffness: 300, damping: 6 }), c(l, '/opacity'));
  l = add('two springs');
  const first = springTrack({ k: 0 }, { ...SPRUNG, from: 0, to: 90, at: 0 }, c(l, '/transform/rotation'));
  l.transform.rotation = springTrack(first.track, { ...SPRUNG, from: 90, to: 10, at: first.settle }, c(l, '/transform/rotation')).track;
  l = add('one key');
  l.transform.rotation = keysFromList([{ t: 12, v: 3 }], undefined, c(l, '/transform/rotation'));
  l = add('a spring to its own value');
  l.transform.rotation = springTrack({ k: 0 }, { ...SPRUNG, from: 7, to: 7, at: 10 }, c(l, '/transform/rotation')).track;
  l = add('a two-frame cubic with a flat axis');
  l.transform.scale = keysFromList<Vec2>([{ t: 0, v: [100, 50] }, { t: 2, v: [100, 100] }], ease.outExpo, c(l, '/transform/scale'));
  const scene = fixture();
  const d = project([comp((scene.comps[0] as AeirProject['comps'][number]).id, layers, { durationFrames: 300 })]);
  d.calibration = scene.calibration;
  for (const noSeparate of [false, true]) {
    const built = buildAndRun(finishMotion(d, [], { noSeparate }));
    try {
      assert.deepEqual(Object.values(built.run.run.layers).filter((x) => x.failed), []);
      const check = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run });
      assert.deepEqual(check.failures, []);
      assert.ok(check.pass);
      assert.ok(check.byTier.bit > 300, `tier bit ${check.byTier.bit}`);
      assert.ok(check.byTier.handle > 10, `tier handle ${check.byTier.handle}`);
    } finally {
      built.cleanup();
    }
  }
});
