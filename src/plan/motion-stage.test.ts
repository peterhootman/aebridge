// The motion stage of the planner (7.2 guards, 10 rules 7 to 11, 3.2 stages and idempotence, the CT rule of section 2, 5.2 step
// 2): one hand-built IR per rule. A promotion is judged by what it must not change: compPoint walks a local point up through
// parent chains and precomp layers, and every promoted document has to put the same points in the same comp-space places, on
// every frame, as the document the script left. Every output goes through validate and lint.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AeirProject, Animated, Comp, FootageLayer, Keyframe, Layer, PlanDecision, PlanOptions, PrecompLayer, ShapeGroup, ShapeLayer, TextLayer, Vec2 } from '../ir/types.ts';
import { run as cli, tempDir } from '../cli/test-util.ts';
import { lint } from '../ir/index.ts';
import { compileAe } from '../shared/index.ts';
import { compareExports, runBundle } from '../../test/fake-ae/index.ts';
import { apply as applyMat } from './geometry.ts';
import { applyPlan, planIsolation } from './index.ts';
import { chainTo } from './model.ts';
import {
  assertValid,
  BLUE,
  compOfLayer,
  containerNode,
  fillItem,
  footageNode,
  ids,
  layerById,
  makeDoc,
  rectNode,
  RED,
  rootHolder,
  strokeItem,
  textNode,
  type Box4,
  type NodeSpec,
} from './test-util.ts';

const OPTS: PlanOptions = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'import' };
const MOTION: PlanOptions = { ...OPTS, stage: 'motion' };
const FOOTAGE = 'cl:01JBG7QZ7V3M2X9K4N5P6R8FT1';

const bg = (): ShapeLayer => rootHolder('1:1', 400, 300, [fillItem('fig:1:1#fill', [1, 1, 1])]);
const child = (node: string, name: string, box: Box4, parent?: NodeSpec): NodeSpec => (parent === undefined ? { node, name, box } : { node, name, box, parent: { node: parent.node, box: parent.box } });
const kinds = (ds: PlanDecision[]): string[] => ds.map((d) => `${d.kind}:${d.target}`);
const imported = (doc: AeirProject): AeirProject => {
  const out = applyPlan(doc, planIsolation(doc, OPTS));
  assertValid(out, 'imported');
  return out;
};

/** Two keys with an ease, the shape every motion track takes before compile. */
function keyed<T>(a: T, b: T, from = 0, to = 20): Animated<T> {
  const first: Keyframe<T> = { t: from, v: a, easeOut: { x: 0.3, y: 0 } };
  const last: Keyframe<T> = { t: to, v: b, easeIn: { x: 0.7, y: 1 } };
  return { keys: [first, last], owner: 'motion' };
}

/** Plans at stage motion, applies, asserts the output is valid and that a second plan finds nothing. */
function promote(doc: AeirProject): { ds: PlanDecision[]; out: AeirProject } {
  const ds = planIsolation(doc, MOTION);
  const out = applyPlan(doc, ds);
  assertValid(out, 'motion output');
  assertValid(compileAe(out), 'motion output after compile');
  assert.deepEqual(planIsolation(out, MOTION), [], 'planning twice is planning once');
  assert.deepEqual(applyPlan(out, ds), out, 'a replayed list changes nothing');
  return { ds, out };
}

function holderOf(doc: AeirProject, compId: string): { comp: Comp; layer: Layer } | null {
  for (const comp of doc.comps) for (const layer of comp.layers) if (layer.kind === 'precomp' && layer.comp === compId) return { comp, layer };
  return null;
}

/** A point of a layer's local space in the main comp at a frame, through parents and precomp layers. */
function compPoint(doc: AeirProject, id: string, p: Vec2, frame: number): Vec2 {
  let comp = compOfLayer(doc, id);
  let layer = layerById(doc, id);
  let at = p;
  for (;;) {
    const m = chainTo(comp, layer, undefined, frame);
    assert.ok(m !== null, `no chain from ${layer.id}`);
    at = applyMat(m, at);
    const up = holderOf(doc, comp.id);
    if (up === null) return at;
    comp = up.comp;
    layer = up.layer;
  }
}

function assertSamePlace(before: AeirProject, after: AeirProject, id: string, p: Vec2, frames: number[], label: string): void {
  for (const f of frames) {
    const a = compPoint(before, id, p, f);
    const b = compPoint(after, id, p, f);
    assert.ok(Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6, `${label} at frame ${f}: ${JSON.stringify(a)} moved to ${JSON.stringify(b)}`);
  }
}

const keysOf = <T>(a: Animated<T>): Keyframe<T>[] => {
  assert.ok('keys' in a, 'a keyed track');
  return a.keys;
};
const precompLayer = (doc: AeirProject, comp = 0): PrecompLayer => (doc.comps[comp] as Comp).layers.find((l) => l.kind === 'precomp') as PrecompLayer;
const statics = (a: Animated<unknown>): boolean => 'k' in a;
const FRAMES = [0, 3, 7, 10, 15, 20, 30];

// ---------------------------------------------------------------------------------------------- group handles (10.8, 10.9)

const G: NodeSpec = { node: '70:1', name: 'Pair', box: [10, 10, 100, 40] };
function pair(): AeirProject {
  return imported(
    makeDoc([
      containerNode(G, 'GROUP'),
      rectNode(child('70:3', 'R', [60, 10, 50, 40], G), [fillItem('fig:70:3#fill', RED)]),
      rectNode(child('70:2', 'L', [10, 10, 50, 40], G), [fillItem('fig:70:2#fill', BLUE)]),
      bg(),
    ]),
  );
}

test('opacity on a multi-layer group handle: an isolation precomp with CT off, the fade on the precomp layer, reported ISOLATE_AUTO', () => {
  const doc = pair();
  const moved = structuredClone(doc);
  const handle = layerById(moved, 'fig:70:1');
  handle.opacity = keyed(100, 0);
  handle.isolate = 'auto';
  const { ds, out } = promote(moved);
  assert.deepEqual(kinds(ds), ['precomp:fig:70:1']);
  assert.equal(ds[0]?.reason, 'ISOLATE_AUTO');
  const pl = layerById(out, 'fig:70:1') as PrecompLayer;
  assert.equal(pl.kind, 'precomp');
  assert.equal(pl.ae.collapse, undefined, 'CT off');
  assert.equal(pl.isolate, undefined, 'the hint is consumed');
  assert.deepEqual(keysOf(pl.opacity).map((k) => k.v), [100, 0]);
  assert.equal(compOfLayer(out, 'fig:70:2').id, pl.comp, 'the children moved in');
  assert.ok(out.report.some((i) => i.code === 'ISOLATE_AUTO' && i.at === 'fig:70:1'));
});

test('a child keyed inside a promoted group keeps its layer and its comp-space path, its keys re-based by the precomp offset', () => {
  const doc = pair();
  const moved = structuredClone(doc);
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  // the child leaves the group's frame to the left and above, so the precomp's offset is not zero
  const left = layerById(moved, 'fig:70:2');
  left.transform.position = keyed<Vec2>([25, 20], [-40, -30]);
  const { ds, out } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  assert.ok(d.params.offset[0] < 0 && d.params.offset[1] < 0, `offset ${JSON.stringify(d.params.offset)}`);
  const inside = layerById(out, 'fig:70:2');
  assert.deepEqual(keysOf(inside.transform.position as Animated<Vec2>).map((k) => k.v), [
    [25 - d.params.offset[0], 20 - d.params.offset[1]],
    [-40 - d.params.offset[0], -30 - d.params.offset[1]],
  ]);
  assertSamePlace(moved, out, 'fig:70:2', [0, 0], FRAMES, 'the keyed child');
  assertSamePlace(moved, out, 'fig:70:3', [10, 10], FRAMES, 'the still child');
});

test('the ae block of a re-based key stays: a translation changes no speed and no relative tangent', () => {
  const doc = pair();
  const moved = structuredClone(doc);
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  const left = layerById(moved, 'fig:70:2');
  left.transform.position = keyed<Vec2>([25, 20], [-40, -30]);
  const compiled = compileAe(moved);
  const before = keysOf(layerById(compiled, 'fig:70:2').transform.position as Animated<Vec2>);
  const { out } = promote(compiled);
  const after = keysOf(layerById(out, 'fig:70:2').transform.position as Animated<Vec2>);
  assert.deepEqual(after.map((k) => k.ae), before.map((k) => k.ae));
});

test('a spring on a re-based child: unbake restores values in the new space, so authored from and to move with the keys', () => {
  const doc = pair();
  const moved = structuredClone(doc);
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  const left = layerById(moved, 'fig:70:2');
  left.transform.position = {
    keys: [{ t: 0, v: [-40, 20] }, { t: 1, v: [0, 20] }, { t: 2, v: [25, 20] }],
    owner: 'motion',
    authored: { kind: 'spring', mass: 1, stiffness: 100, damping: 10, velocity: 0, from: [-40, 20], to: [25, 20], at: 0, settleFrame: 2 },
    baked: { kind: 'spring', from: 0, to: 2, everyFrame: 1, smooth: false, settled: 'threshold' },
  };
  for (const key of keysOf(left.transform.position as Animated<Vec2>)) key.ae = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.667 }], easeOut: [{ speed: 0, influence: 16.667 }] };
  const { ds, out } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  const track = layerById(out, 'fig:70:2').transform.position as Extract<Animated<Vec2>, { keys: unknown }>;
  assert.equal(track.authored?.kind, 'spring');
  if (track.authored?.kind !== 'spring') return;
  assert.deepEqual(track.authored.from, [-40 - d.params.offset[0], 20 - d.params.offset[1]]);
  assert.deepEqual(track.authored.to, [25 - d.params.offset[0], 20 - d.params.offset[1]]);
  assert.equal(track.baked?.to, 2);
});

test('keys on the handle itself stay on the same id, and a scale on it pivots where it did: anchor keys are re-based, not dropped', () => {
  const doc = pair();
  const moved = structuredClone(doc);
  const handle = layerById(moved, 'fig:70:1');
  handle.opacity = keyed(0, 100);
  handle.transform.scale = keyed<Vec2>([80, 80], [120, 120]);
  handle.transform.rotation = keyed(0, 45);
  handle.transform.anchor = keyed<Vec2>([50, 20], [10, 10]);
  layerById(moved, 'fig:70:2').transform.position = keyed<Vec2>([25, 20], [-40, -30]);
  const { ds, out } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  const pl = layerById(out, 'fig:70:1');
  assert.deepEqual(keysOf(pl.transform.anchor).map((k) => k.v), [
    [50 - d.params.offset[0], 20 - d.params.offset[1]],
    [10 - d.params.offset[0], 10 - d.params.offset[1]],
  ]);
  assert.deepEqual(keysOf(pl.transform.scale).map((k) => k.v), [[80, 80], [120, 120]]);
  assertSamePlace(moved, out, 'fig:70:2', [0, 0], FRAMES, 'under a keyed handle');
  assertSamePlace(moved, out, 'fig:70:3', [50, 40], FRAMES, 'under a keyed handle');
});

test('a guide helper the API fanned the fade out to is reset: left alone it would fade twice', () => {
  const F: NodeSpec = { node: '71:1', name: 'Panel', box: [20, 20, 200, 100] };
  const doc = imported(
    makeDoc([
      containerNode(F, 'FRAME', [fillItem('fig:71:1#fill', BLUE)]),
      rectNode(child('71:2', 'Dot', [30, 30, 20, 20], F), [fillItem('fig:71:2#fill', RED)]),
      bg(),
    ]),
  );
  const moved = structuredClone(doc);
  const handle = layerById(moved, 'fig:71:1');
  const helper = moved.comps[0]?.layers.find((l) => l.helperOf === 'fig:71:1') as Layer;
  handle.opacity = keyed(100, 0);
  helper.opacity = keyed(100, 0);
  const { out } = promote(moved);
  assert.deepEqual(layerById(out, helper.id).opacity, { k: 100 });
  assert.equal(keysOf(layerById(out, 'fig:71:1').opacity).length, 2);
});

test('a child with the same keys as its group is no fan-out: only helpers follow, a child\'s own fade stays its own', () => {
  const moved = pair();
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  layerById(moved, 'fig:70:2').opacity = keyed(100, 0);
  const { ds, out } = promote(moved);
  assert.ok(ds.some((d) => d.kind === 'precomp'));
  const left = layerById(out, 'fig:70:2') as ShapeLayer;
  assert.ok('keys' in left.opacity || 'keys' in (left.contents[0] as ShapeGroup).transform.opacity, 'the child keeps its fade');
});

test('a guide with isolate(false) stays a guide, and lint says its fade shows nothing', () => {
  const moved = pair();
  const handle = layerById(moved, 'fig:70:1');
  handle.opacity = keyed(100, 0);
  handle.isolate = false;
  const { ds, out } = promote(moved);
  assert.deepEqual(ds, []);
  assert.equal(layerById(out, 'fig:70:1').ae.guide, true);
  assert.ok(lint(out, 'ae').some((i) => i.code === 'OPACITY_INERT' && i.level === 'warn'));
});

test('a faded guide with nothing left under it stays a guide: an empty comp would fade nothing either', () => {
  const doc = imported(makeDoc([rectNode({ node: '72:2', name: 'Solo', box: [0, 0, 40, 40] }, [fillItem('fig:72:2#fill', RED)]), bg()]));
  const moved = structuredClone(doc);
  const guide = structuredClone(layerById(moved, 'fig:72:2')) as ShapeLayer;
  guide.id = 'fig:72:9';
  guide.name = '▽ Empty';
  guide.role = 'group';
  guide.ae.guide = true;
  guide.opacity = keyed(100, 0);
  delete guide.origin;
  moved.comps[0]?.layers.unshift(guide);
  const { ds } = promote(moved);
  assert.deepEqual(ds, []);
});

// --------------------------------------------------------------------------------------- time: comp frames stay comp frames

test('a promoted handle sits at time 0 unstretched and spans its members, so nested keys stay composition frames (3.1)', () => {
  const moved = pair();
  const handle = layerById(moved, 'fig:70:1');
  handle.opacity = keyed(100, 0);
  handle.startTime = 12;
  handle.stretch = 200;
  handle.inPoint = 12;
  handle.outPoint = 30;
  const { out } = promote(moved);
  const pl = layerById(out, 'fig:70:1');
  assert.equal(pl.startTime, 0);
  assert.equal(pl.stretch, undefined);
  assert.deepEqual([pl.inPoint, pl.outPoint], [0, 60], 'the children run 0 to 60, the handle only 12 to 30');
});

// ----------------------------------------------------------------------------------------------------- the CT rule (section 2)

function withPrecomp(): AeirProject {
  const I: NodeSpec = { node: '73:1', name: 'Button', type: 'INSTANCE', box: [20, 20, 120, 40], figma: { componentId: '73:0' } };
  const doc = imported(makeDoc([containerNode(I, 'INSTANCE'), rectNode(child('73:2', 'Face', [20, 20, 120, 40], I), [fillItem('fig:73:2#fill', RED)]), bg()]));
  assert.equal(layerById(doc, 'fig:73:1').ae.collapse, true, 'a component precomp starts with CT on');
  return doc;
}

test('opacity on a CT-on :precomp handle: no second precomp, CT forced off on the final IR, reported, the hint consumed', () => {
  const moved = withPrecomp();
  const pl = layerById(moved, 'fig:73:1');
  pl.opacity = keyed(100, 0);
  pl.isolate = 'auto';
  const { ds, out } = promote(moved);
  assert.deepEqual(ds.map((d) => [d.kind, d.reason]), [['ctOff', 'CT_FORCED_OFF']]);
  assert.deepEqual((ds[0] as Extract<PlanDecision, { kind: 'ctOff' }>).params, { reason: 'opacity' });
  const after = layerById(out, 'fig:73:1');
  assert.equal(after.ae.collapse, undefined);
  assert.equal(after.isolate, undefined);
});

test('CT on stays on when nothing on the precomp layer calls for it off, and the build agrees', () => {
  const moved = withPrecomp();
  layerById(moved, 'fig:73:1').transform.position = keyed<Vec2>([80, 40], [120, 40]);
  const { ds, out } = promote(moved);
  assert.deepEqual(ds, []);
  assert.equal(layerById(out, 'fig:73:1').ae.collapse, true);
  assert.deepEqual(planIsolation(out, { ...OPTS, stage: 'build' }), []);
});

test('isolate(\'precomp\') on a CT-on precomp turns CT off without an opacity to point at', () => {
  const moved = withPrecomp();
  layerById(moved, 'fig:73:1').isolate = 'precomp';
  const { ds } = promote(moved);
  assert.deepEqual((ds[0] as Extract<PlanDecision, { kind: 'ctOff' }>).params, { reason: 'isolate' });
});

test('a CT-on precomp layer that a motion pass moved under an isolated group is judged in the comp it ended up in', () => {
  const F: NodeSpec = { node: '74:1', name: 'Host', box: [0, 0, 200, 100] };
  const I: NodeSpec = { ...child('74:2', 'Button', [10, 10, 80, 40], F), type: 'INSTANCE', figma: { componentId: '74:0' } };
  const doc = imported(makeDoc([containerNode(F, 'GROUP'), containerNode(I, 'INSTANCE'), rectNode(child('74:3', 'Face', [10, 10, 80, 40], I), [fillItem('fig:74:3#fill', RED)]), rectNode(child('74:4', 'Other', [100, 10, 80, 40], F), [fillItem('fig:74:4#fill', BLUE)]), bg()]));
  const moved = structuredClone(doc);
  layerById(moved, 'fig:74:1').opacity = keyed(100, 0);
  const button = layerById(moved, 'fig:74:2');
  button.opacity = keyed(0, 100);
  const { ds, out } = promote(moved);
  assert.deepEqual(kinds(ds).sort(), ['ctOff:fig:74:2', 'precomp:fig:74:1']);
  assert.equal(compOfLayer(out, 'fig:74:2').id, (layerById(out, 'fig:74:1') as PrecompLayer).comp);
  assert.equal(layerById(out, 'fig:74:2').ae.collapse, undefined);
});

// ----------------------------------------------------------------------------- a matte-cropped primary (7.2 guards, 10.14)

/** A 400 x 300 image at 2x (scale 50) cropped by a matte to a [40, 40, 120, 90] node box: the runtime's footage convention. */
function cropped(): AeirProject {
  return imported(makeDoc([footageNode({ node: '75:1', name: 'Photo', box: [40, 40, 200, 150] }, FOOTAGE, { mode: 'FILL', placement: [0.5, 0, 0, 0.5, 0, 0], by: 'matte' }), bg()]));
}
const matteOf = (doc: AeirProject): Layer => (doc.comps[0] as Comp).layers.find((l) => l.role === 'crop') as Layer;

test('scale on a primary whose crop is a matte promotes the bundle: the keys go to the precomp layer and the matte turns with the image', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1') as FootageLayer;
  const matte = matteOf(moved);
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  const { ds, out } = promote(moved);
  assert.deepEqual(kinds(ds), ['precomp:fig:75:1']);
  assert.equal(ds[0]?.reason, 'ISOLATE_AUTO');
  assert.equal((ds[0] as Extract<PlanDecision, { kind: 'precomp' }>).params.lift, true);
  const pl = precompLayer(out);
  assert.deepEqual(keysOf(pl.transform.scale).map((k) => k.v), [[40, 40], [60, 60]], 'the keys carry the values the script wrote');
  const inside = layerById(out, 'fig:75:1') as FootageLayer;
  const nested = compOfLayer(out, inside.id);
  assert.equal(nested.id, pl.comp);
  for (const t of Object.values(inside.transform)) assert.ok(statics(t as Animated<unknown>), 'nothing keyed is left on the primary');
  assert.deepEqual(inside.transform.scale, { k: [100, 100] });
  assert.equal(inside.isolate, undefined);
  assert.deepEqual(inside.matte, { source: matte.id, type: 'ALPHA' });
  assert.equal(compOfLayer(out, matte.id).id, nested.id, 'the matte moved in with it');
  // the image is where the script put it, and the matte is where the image is: at the rest scale they coincide
  assertSamePlace(moved, out, 'fig:75:1', [200, 150], FRAMES, 'the image centre');
  assertSamePlace(moved, out, 'fig:75:1', [0, 0], FRAMES, 'the image corner');
  for (const f of FRAMES) {
    const image = compPoint(out, 'fig:75:1', [0, 0], f);
    const crop = compPoint(out, matte.id, [0, 0], f);
    assert.ok(Math.abs(image[0] - crop[0]) < 1e-6 && Math.abs(image[1] - crop[1]) < 1e-6, `frame ${f}: the matte stayed behind`);
  }
});

test('rotation on a matte-cropped primary lifts it too, and the frame is the image in its own space: nothing clips however it turns', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  photo.transform.rotation = keyed(0, 90);
  photo.isolate = 'auto';
  const { ds, out } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  assert.deepEqual(d.params.offset, [0, 0]);
  assert.deepEqual(d.params.size, [400, 300], 'the nested comp holds the image at its own pixels, never a smaller copy');
  assert.deepEqual(keysOf(precompLayer(out).transform.rotation).map((k) => k.v), [0, 90]);
  assertSamePlace(moved, out, 'fig:75:1', [400, 0], FRAMES, 'the image corner');
});

test('position keys alone leave a matte-cropped primary in place: it pans under its crop', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  photo.transform.position = keyed<Vec2>([140, 115], [100, 115]);
  photo.isolate = 'auto';
  const before = structuredClone(photo.transform);
  const { ds, out } = promote(moved);
  assert.deepEqual(ds, []);
  assert.deepEqual(layerById(out, 'fig:75:1').transform, before);
});

test('anchor keys alone are a pan as well: the image slides under the crop either way', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  photo.transform.anchor = keyed<Vec2>([200, 150], [240, 150]);
  photo.isolate = 'auto';
  assert.deepEqual(promote(moved).ds, []);
});

test('a matte with keys of its own keeps them: the bundle is not lifted, and both tracks arrive re-based', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  const matte = matteOf(moved);
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  const rest = firstValueOf(matte.transform.position as Animated<Vec2>);
  matte.transform.position = keyed<Vec2>(rest, [rest[0] + 30, rest[1]]);
  const { ds, out } = promote(moved);
  assert.equal((ds[0] as Extract<PlanDecision, { kind: 'precomp' }>).params.lift, undefined);
  assert.equal(keysOf(layerById(out, matte.id).transform.position as Animated<Vec2>).length, 2);
  assert.equal(keysOf(layerById(out, 'fig:75:1').transform.scale).length, 2);
  assertSamePlace(moved, out, matte.id, [0, 0], FRAMES, 'the keyed matte');
  assertSamePlace(moved, out, 'fig:75:1', [0, 0], FRAMES, 'the image');
});

test('a fill matte is no crop: position keys on its primary would leave it behind, so they promote it', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  matteOf(moved).role = 'matte';
  photo.transform.position = keyed<Vec2>([140, 115], [100, 115]);
  photo.isolate = 'auto';
  const { ds } = promote(moved);
  assert.equal((ds[0] as Extract<PlanDecision, { kind: 'precomp' }>).params.lift, true);
});

test('a matte that hangs under its primary follows it already: scale keys alone promote nothing', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  matteOf(moved).parent = photo.id;
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  assert.deepEqual(planIsolation(moved, MOTION), []);
});

test('a crop by mask is not a matte bundle: nothing to promote, CROP_MOVES_WITH_LAYER stays the API\'s line', () => {
  const doc = imported(makeDoc([footageNode({ node: '75:2', name: 'Photo', box: [40, 40, 200, 150] }, FOOTAGE, { mode: 'FILL', placement: [0.5, 0, 0, 0.5, 0, 0], by: 'mask' }), bg()]));
  const moved = structuredClone(doc);
  const photo = layerById(moved, 'fig:75:2');
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  assert.deepEqual(promote(moved).ds, []);
});

test('a primary already promoted: the keyed precomp layer stays, the nested primary is not promoted again', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  const { out } = promote(moved);
  layerById(out, 'fig:75:1').isolate = 'auto';
  assert.deepEqual(planIsolation(out, MOTION), []);
});

test('a lifted bundle keeps its markers on the layer that owns the keys', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  photo.markers = [{ t: 4, comment: 'beat' }];
  const { out } = promote(moved);
  assert.deepEqual(precompLayer(out).markers, [{ t: 4, comment: 'beat' }]);
  assert.deepEqual(layerById(out, 'fig:75:1').markers, []);
});

test('a lifted bundle matted from outside hands that matte to the precomp layer, which moves under it as the primary did', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  const mask = structuredClone(tag) as ShapeLayer;
  mask.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8MSK';
  mask.name = 'Mask';
  delete mask.origin;
  mask.role = 'matte';
  (moved.comps[0] as Comp).layers.unshift(mask);
  tag.matte = { source: mask.id, type: 'ALPHA' };
  tag.transform.position = keyed<Vec2>([90, 80], [200, 80]);
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  const { out } = promote(moved);
  const pl = precompLayer(out);
  assert.deepEqual(pl.matte, { source: mask.id, type: 'ALPHA' });
  assert.equal(layerById(out, 'fig:76:1').matte, undefined);
  assert.equal(compOfLayer(out, mask.id).id, out.comps[0]?.id, 'the outside matte stays outside');
  assert.ok('keys' in (pl.transform.position as Animated<Vec2>));
});

// -------------------------------------------------------------------------------------------------- bundles of several layers

/** A rect with an OUTSIDE stroke on a translucent fill: a primary and a stroke helper parented to it (10.11). */
function stroked(): AeirProject {
  const doc = imported(makeDoc([rectNode({ node: '76:1', name: 'Tag', box: [50, 60, 80, 40], figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:76:1#stroke', BLUE, 4), fillItem('fig:76:1#fill', RED, 50)]), bg()]));
  assert.ok(doc.comps[0]?.layers.some((l) => l.helperOf === 'fig:76:1' && l.role === 'stroke'));
  return doc;
}
const helperId = (doc: AeirProject): string => ((doc.comps[0] as Comp).layers.find((l) => l.helperOf === 'fig:76:1' && l.role === 'stroke') as Layer).id;

test('opacity on a keyed bundle: the keys leave the primary for the precomp layer, the helper still follows, the fan-out cannot fade twice', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  const stroke = layerById(moved, helperId(moved));
  tag.transform.position = keyed<Vec2>([90, 80], [300, 200]);
  tag.transform.rotation = keyed(0, 30);
  tag.opacity = keyed(100, 0);
  stroke.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  const { out } = promote(moved);
  const pl = precompLayer(out);
  assert.deepEqual(keysOf(pl.transform.position as Animated<Vec2>).map((k) => k.v), [[90, 80], [300, 200]]);
  assert.deepEqual(keysOf(pl.opacity).map((k) => k.v), [100, 0]);
  const inside = layerById(out, 'fig:76:1');
  assert.deepEqual(inside.opacity, { k: 100 });
  assert.deepEqual(layerById(out, stroke.id).opacity, { k: 100 }, 'the fan-out copy is gone');
  assert.ok(statics(inside.transform.position as Animated<unknown>) && statics(inside.transform.rotation));
  assertSamePlace(moved, out, 'fig:76:1', [0, 0], FRAMES, 'the primary');
  assertSamePlace(moved, out, stroke.id, [80, 40], FRAMES, 'the helper');
  const nested = compOfLayer(out, 'fig:76:1');
  assert.ok(nested.width < 100 && nested.height < 60, `the nested comp is the bundle, not its whole journey: ${nested.width} x ${nested.height}`);
});

test('what a script parented to a primary is sized in with it, in both kinds of bundle', () => {
  const place = (lifted: boolean): Extract<PlanDecision, { kind: 'precomp' }> => {
    const moved = stroked();
    const tag = layerById(moved, 'fig:76:1');
    const badge = structuredClone(tag) as ShapeLayer;
    badge.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8BDG';
    badge.name = 'Badge';
    badge.parent = tag.id;
    delete badge.origin;
    badge.transform.position = { k: [300, 20] };
    (moved.comps[0] as Comp).layers.unshift(badge);
    tag.opacity = keyed(100, 0);
    tag.isolate = 'auto';
    if (lifted) tag.transform.position = keyed<Vec2>([90, 80], [100, 80]);
    return planIsolation(moved, MOTION)[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  };
  assert.ok(place(true).params.size[0] > 300, `lifted: ${place(true).params.size[0]}`);
  assert.ok(place(false).params.size[0] > 300, `still: ${place(false).params.size[0]}`);
});

test('a helper whose own opacity differs from the primary\'s is not a fan-out, and stays', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  const stroke = layerById(moved, helperId(moved));
  tag.opacity = keyed(100, 0);
  stroke.opacity = { k: 40 };
  tag.isolate = 'auto';
  const { out } = promote(moved);
  assert.deepEqual(layerById(out, stroke.id).opacity, { k: 40 });
});

test('a still bundle keeps its pivot: the precomp layer pivots where the primary did, so a later scale means the same', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  // a helper that reaches out to one side, so the bundle's centre is not the primary's pivot
  layerById(moved, helperId(moved)).transform.position = { k: [100, 20] };
  const { out } = promote(moved);
  assert.deepEqual(precompLayer(out).transform.position, tag.transform.position);
  assertSamePlace(moved, out, 'fig:76:1', [0, 0], FRAMES, 'the primary');
});

test('a blend fanned out with the fade is undone on the helper as well: the precomp layer blends once', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  const stroke = layerById(moved, helperId(moved));
  tag.opacity = keyed(100, 0);
  tag.blend = 'MULTIPLY';
  stroke.blend = 'MULTIPLY';
  tag.isolate = 'auto';
  const { out } = promote(moved);
  assert.equal(precompLayer(out).blend, 'MULTIPLY');
  assert.equal(layerById(out, stroke.id).blend, 'NORMAL');
  assert.equal(layerById(out, 'fig:76:1').blend, 'NORMAL');
});

test('a bundle that stays keyed inside its precomp is sized over its whole segment, not at its keys', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  const stroke = layerById(moved, helperId(moved));
  delete stroke.parent; // beside the primary: this bundle is not lifted
  stroke.transform = { anchor: { k: [40, 20] }, position: { k: [90, 80] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  tag.transform.rotation = keyed(0, 180);
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  const d = planIsolation(moved, MOTION)[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  assert.equal(d.params.lift, undefined);
  // an 80 x 40 rect turning a half circle sweeps its diagonal, which neither end key shows
  assert.ok(d.params.size[1] > 60, `height ${d.params.size[1]}`);
});

test('isolate(\'auto\') on one layer does nothing, isolate(\'precomp\') makes the precomp it asks for', () => {
  const single = (): AeirProject => imported(makeDoc([rectNode({ node: '76:2', name: 'One', box: [10, 10, 40, 40] }, [fillItem('fig:76:2#fill', RED)]), bg()]));
  const auto = single();
  layerById(auto, 'fig:76:2').isolate = 'auto';
  assert.deepEqual(promote(auto).ds, []);
  const forced = single();
  layerById(forced, 'fig:76:2').isolate = 'precomp';
  const { ds, out } = promote(forced);
  assert.deepEqual(kinds(ds), ['precomp:fig:76:2']);
  assertSamePlace(forced, out, 'fig:76:2', [0, 0], FRAMES, 'the layer');
});

test('a null takes no precomp whatever the hint says', () => {
  const doc = imported(makeDoc([rectNode({ node: '76:3', name: 'One', box: [10, 10, 40, 40] }, [fillItem('fig:76:3#fill', RED)]), bg()]));
  const ctrl = structuredClone(layerById(doc, 'fig:76:3')) as unknown as Record<string, unknown>;
  delete ctrl.contents;
  delete ctrl.origin;
  const nullLayer = { ...ctrl, id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8NUL', name: 'ctrl', kind: 'null', isolate: 'precomp' } as unknown as Layer;
  doc.comps[0]?.layers.unshift(nullLayer);
  assert.deepEqual(promote(doc).ds, []);
});

test('a second image fill sits beside the primary and never followed it, so that bundle keeps its keys on the primary, re-based', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  const stroke = layerById(moved, helperId(moved));
  delete stroke.parent; // beside the primary, in the comp's space
  stroke.transform = { anchor: { k: [40, 20] }, position: { k: [90, 80] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  tag.transform.position = keyed<Vec2>([90, 80], [130, 80]);
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  const { ds, out } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  assert.equal(d.params.lift, undefined);
  assert.ok(d.params.size[0] >= 120, 'the nested comp covers the whole journey');
  assert.deepEqual(keysOf(layerById(out, 'fig:76:1').transform.position as Animated<Vec2>).map((k) => k.v), [
    [90 - d.params.offset[0], 80 - d.params.offset[1]],
    [130 - d.params.offset[0], 80 - d.params.offset[1]],
  ]);
  assertSamePlace(moved, out, 'fig:76:1', [0, 0], FRAMES, 'the primary');
  assertSamePlace(moved, out, stroke.id, [0, 0], FRAMES, 'the helper');
});

test('a matte and a stroke helper on a panning primary: the pan stays on the primary, under the crop, inside the precomp', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  const matte = matteOf(moved);
  const extra = structuredClone(layerById(moved, matte.id)) as ShapeLayer;
  extra.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8EXT';
  extra.name = '» Photo stroke';
  extra.role = 'stroke';
  extra.ae.shy = false;
  extra.parent = photo.id;
  delete extra.origin;
  (moved.comps[0] as Comp).layers.unshift(extra);
  const pan = keyed<Vec2>([140, 115], [100, 115]);
  photo.transform.position = pan;
  photo.opacity = keyed(100, 0);
  photo.isolate = 'auto';
  const { ds, out } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  assert.equal(d.params.lift, undefined);
  const inside = layerById(out, 'fig:75:1');
  assert.deepEqual(keysOf(inside.transform.position as Animated<Vec2>).map((k) => k.v), [
    [140 - d.params.offset[0], 115 - d.params.offset[1]],
    [100 - d.params.offset[0], 115 - d.params.offset[1]],
  ]);
  assert.ok(statics(layerById(out, matte.id).transform.position as Animated<unknown>), 'the crop does not move with the pan');
  assertSamePlace(moved, out, 'fig:75:1', [0, 0], FRAMES, 'the image');
  assertSamePlace(moved, out, matte.id, [0, 0], FRAMES, 'the crop');
});

test('text with a helper: a lifted primary keeps its placement target beside its new position', () => {
  const T: NodeSpec = { node: '77:1', name: 'Label', box: [40, 40, 100, 30] };
  const text = textNode(T, 'Hello');
  const doc = makeDoc([text, bg()]);
  const moved = imported(doc);
  const label = layerById(moved, 'fig:77:1') as TextLayer;
  const underline: ShapeLayer = { ...structuredClone(layerById(moved, moved.comps[0]?.layers.at(-1)?.id as string)), id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8UND', name: '» Label underline', role: 'helper', parent: label.id, helperOf: label.id, ae: { label: 6, shy: false, guide: false, locked: false, enabled: true } } as ShapeLayer;
  delete underline.origin;
  underline.transform = { anchor: { k: [0, 0] }, position: { k: [0, 4] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  (moved.comps[0] as Comp).layers.unshift(underline);
  label.transform.position = keyed<Vec2>([40, 60], [80, 60]);
  label.opacity = keyed(100, 0);
  label.isolate = 'auto';
  const { out } = promote(moved);
  const inside = layerById(out, 'fig:77:1') as TextLayer;
  assert.deepEqual(inside.place?.target.baseline, (inside.transform.position as { k: Vec2 }).k);
  assertSamePlace(moved, out, 'fig:77:1', [5, -5], FRAMES, 'the text');
  assertSamePlace(moved, out, underline.id, [5, 5], FRAMES, 'the underline');
});

// ------------------------------------------------------------------------------------------- sizing: nothing clips (10.8)

test('the precomp holds what a segment does between its keys: an overshoot past both end keys and a turn', () => {
  const moved = pair();
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  const left = layerById(moved, 'fig:70:2');
  left.transform.position = {
    keys: [{ t: 0, v: [25, 20], easeOut: { x: 0.3, y: 2.5 } }, { t: 20, v: [25, 20.5], easeIn: { x: 0.7, y: -1.5 } }],
    owner: 'motion',
  };
  const right = layerById(moved, 'fig:70:3');
  right.transform.rotation = keyed(0, 180);
  const { ds } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  // a 50 x 40 child turning about its centre sweeps its diagonal: more than the frame's 40 px height
  assert.ok(d.params.size[1] > 44, `height ${d.params.size[1]}`);
  assert.ok(d.params.offset[1] < -1, `offset ${d.params.offset[1]}`);
});

test('the precomp holds a path, a rect or a stroke that grows with no transform key at all', () => {
  const moved = pair();
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  const shape = layerById(moved, 'fig:70:2') as ShapeLayer;
  const group = shape.contents[0] as ShapeGroup;
  const rect = group.items.find((i) => i.kind === 'rect');
  assert.ok(rect && rect.kind === 'rect');
  rect.size = keyed<Vec2>([50, 40], [300, 200]);
  const { ds } = promote(moved);
  const d = ds[0] as Extract<PlanDecision, { kind: 'precomp' }>;
  assert.ok(d.params.size[0] >= 300 && d.params.size[1] >= 200, JSON.stringify(d.params.size));
});

test('the precomp makes room for text animators, which the document\'s own extent does not show', () => {
  const T: NodeSpec = child('78:2', 'Copy', [20, 20, 80, 30], { node: '78:1', box: [10, 10, 100, 40] } as NodeSpec);
  const Gt: NodeSpec = { node: '78:1', name: 'Block', box: [10, 10, 100, 40] };
  const doc = imported(makeDoc([containerNode(Gt, 'GROUP'), textNode(T, 'Hello'), bg()]));
  const measure = (reach: number): number => {
    const moved = structuredClone(doc);
    layerById(moved, 'fig:78:1').opacity = keyed(100, 0);
    const t = layerById(moved, 'fig:78:2') as TextLayer;
    if (reach > 0) {
      t.animators = [{ name: 'aeb', selectors: [], props: { position: keyed<number[]>([0, reach], [0, 0]) } }];
    }
    return (planIsolation(moved, MOTION)[0] as Extract<PlanDecision, { kind: 'precomp' }>).params.size[1];
  };
  assert.ok(measure(60) >= measure(0) + 100, `${measure(60)} against ${measure(0)}`);
});

test('tracking widens the precomp along the line only: it never pushes a glyph up or down', () => {
  const Gt: NodeSpec = { node: '78:5', name: 'Block', box: [10, 10, 100, 40] };
  const doc = imported(makeDoc([containerNode(Gt, 'GROUP'), textNode(child('78:6', 'Copy', [20, 20, 80, 30], Gt), 'Hello'), bg()]));
  const size = (tracking: number): Vec2 => {
    const moved = structuredClone(doc);
    layerById(moved, 'fig:78:5').opacity = keyed(100, 0);
    if (tracking > 0) (layerById(moved, 'fig:78:6') as TextLayer).animators = [{ name: 'aeb', selectors: [], props: { tracking: keyed<number>(tracking, 0) } }];
    return (planIsolation(moved, MOTION)[0] as Extract<PlanDecision, { kind: 'precomp' }>).params.size;
  };
  const [w0, h0] = size(0);
  const [w1, h1] = size(20);
  assert.equal(h1, h0);
  assert.ok(w1 >= w0 + 100, `${w1} against ${w0}`);
});

// ------------------------------------------------------------------------------------------ the stack (P2-16)

function interleaved(): AeirProject {
  const F: NodeSpec = { node: '79:1', name: 'Card', box: [20, 20, 200, 120] };
  const doc = imported(
    makeDoc([
      containerNode(F, 'FRAME', [fillItem('fig:79:1#fill', [0.9, 0.9, 0.9])]),
      rectNode(child('79:2', 'Title', [30, 30, 100, 20], F), [fillItem('fig:79:2#fill', BLUE)]),
      rectNode(child('79:3', 'Item', [30, 60, 100, 20], F), [fillItem('fig:79:3#fill', RED)]),
      bg(),
    ]),
  );
  const moved = structuredClone(doc);
  // as parentTo leaves it: out of the card, in the card's stack place, in the same spot
  const item = layerById(moved, 'fig:79:3');
  delete item.parent;
  item.transform.position = { k: [80, 70] };
  layerById(moved, 'fig:79:1').opacity = keyed(0, 100);
  return moved;
}

test('a member stack with a non-member between: the precomp takes the bottom member\'s place, with ISOLATE_INTERLEAVED naming what is above it', () => {
  const moved = interleaved();
  const order = ids(moved);
  assert.ok(order.indexOf('fig:79:3') > order.indexOf('fig:79:2'), 'the item sits between the title and the bg');
  const { out } = promote(moved);
  const after = ids(out);
  assert.ok(after.indexOf('fig:79:3') < after.indexOf('fig:79:1'), 'the card precomp stays under the item its bg was under');
  const warn = out.report.filter((i) => i.code === 'ISOLATE_INTERLEAVED');
  assert.equal(warn.length, 1);
  assert.equal(warn[0]?.level, 'warn');
  assert.deepEqual((warn[0]?.data as { layers: string[] }).layers, ['fig:79:3']);
  assert.ok(warn[0]?.message.includes('Item'));
  assertSamePlace(moved, out, 'fig:79:3', [0, 0], FRAMES, 'the item that left');
  assertSamePlace(moved, out, 'fig:79:2', [0, 0], FRAMES, 'the title inside');
});

test('a layer right under a guide handle sits above the whole group, so it is not interleaved, and it stays above', () => {
  const moved = pair();
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  const dim = structuredClone(layerById(moved, 'fig:70:2')) as ShapeLayer;
  dim.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8DIM';
  dim.name = 'Dim';
  delete dim.parent;
  delete dim.origin;
  const layers = (moved.comps[0] as Comp).layers;
  layers.splice(layers.findIndex((l) => l.id === 'fig:70:1') + 1, 0, dim);
  const { out } = promote(moved);
  assert.ok(!out.report.some((i) => i.code === 'ISOLATE_INTERLEAVED'));
  assert.ok(ids(out).indexOf(dim.id) < ids(out).indexOf('fig:70:1'));
});

test('members that sit together land where they were, with no warning', () => {
  const moved = pair();
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  const before = ids(moved).filter((id) => !id.startsWith('fig:70:2') && !id.startsWith('fig:70:3'));
  const { out } = promote(moved);
  assert.deepEqual(ids(out), before);
  assert.ok(!out.report.some((i) => i.code === 'ISOLATE_INTERLEAVED'));
});

test('an interleaved bundle takes the bottom place as well', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  const stroke = helperId(moved);
  const between = structuredClone(layerById(moved, 'fig:76:1')) as ShapeLayer;
  between.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8BTW';
  between.name = 'Between';
  between.opacity = { k: 100 };
  delete between.isolate;
  delete between.origin;
  const layers = (moved.comps[0] as Comp).layers;
  layers.splice(layers.findIndex((l) => l.id === stroke) + 1, 0, between);
  const { out } = promote(moved);
  const after = ids(out);
  assert.ok(after.indexOf(between.id) < after.indexOf(precompLayer(out).id));
  assert.ok(out.report.some((i) => i.code === 'ISOLATE_INTERLEAVED'));
});

// ---------------------------------------------------------------------- references across the new boundary (no dangling id)

test('a primary a script parented away leaves its crop matte under the promoted group: the matte stays with the image', () => {
  const F: NodeSpec = { node: '80:1', name: 'Card', box: [20, 20, 200, 120] };
  const doc = imported(
    makeDoc([
      containerNode(F, 'GROUP'),
      footageNode({ ...child('80:2', 'Photo', [30, 30, 100, 75], F) }, FOOTAGE, { mode: 'FILL', placement: [0.25, 0, 0, 0.25, 0, 0], by: 'matte' }),
      rectNode(child('80:3', 'Face', [120, 30, 60, 40], F), [fillItem('fig:80:3#fill', RED)]),
      bg(),
    ]),
  );
  const moved = structuredClone(doc);
  layerById(moved, 'fig:80:1').opacity = keyed(100, 0);
  const photo = layerById(moved, 'fig:80:2') as FootageLayer;
  const matte = matteOf(moved);
  const at = compPoint(moved, photo.id, [0, 0], 0);
  delete photo.parent;
  (photo.transform.position as { k: Vec2 }).k = [(photo.transform.position as { k: Vec2 }).k[0] + 20, (photo.transform.position as { k: Vec2 }).k[1] + 20];
  assert.deepEqual(compPoint(moved, photo.id, [0, 0], 0).map(Math.round), at.map(Math.round));
  const { out } = promote(moved);
  assert.equal(compOfLayer(out, photo.id).id, out.comps[0]?.id, 'the photo left the card');
  assert.equal(compOfLayer(out, matte.id).id, out.comps[0]?.id, 'and its matte with it');
  assert.equal(layerById(out, photo.id).matte?.source, matte.id);
  assertSamePlace(moved, out, matte.id, [0, 0], [0], 'the matte');
});

test('a primary re-parented away from its matte: the bundle still promotes, the matte re-expressed in the primary\'s space', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  const matte = matteOf(moved);
  const ctrl: Layer = { ...structuredClone(photo), id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8CTL', name: 'ctrl', kind: 'null' } as unknown as Layer;
  for (const k of ['footage', 'crop', 'origin', 'matte']) delete (ctrl as unknown as Record<string, unknown>)[k];
  ctrl.transform = { anchor: { k: [0, 0] }, position: { k: [10, 20] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  (moved.comps[0] as Comp).layers.unshift(ctrl);
  photo.parent = ctrl.id;
  const p = photo.transform.position as { k: Vec2 };
  p.k = [p.k[0] - 10, p.k[1] - 20];
  const stroke = structuredClone(layerById(moved, matte.id)) as ShapeLayer;
  stroke.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8EXT';
  stroke.name = '» Photo stroke';
  stroke.role = 'stroke';
  stroke.parent = photo.id;
  delete stroke.origin;
  (moved.comps[0] as Comp).layers.unshift(stroke);
  photo.opacity = keyed(100, 0);
  photo.isolate = 'auto';
  const { out } = promote(moved);
  assertSamePlace(moved, out, 'fig:75:1', [0, 0], FRAMES, 'the image');
  assertSamePlace(moved, out, matte.id, [0, 0], FRAMES, 'the matte');
  assert.equal(precompLayer(out).parent, ctrl.id);
});

test('a layer outside a promoted group that a member matted loses the matte with a report line, not to a dangling id', () => {
  const moved = interleaved();
  const title = layerById(moved, 'fig:79:2');
  layerById(moved, 'fig:79:3').matte = { source: title.id, type: 'ALPHA' };
  const { out } = promote(moved);
  assert.equal(layerById(out, 'fig:79:3').matte, undefined);
  assert.ok(out.report.some((i) => i.code === 'MATTE_PRECOMP' && i.level === 'warn' && i.at === 'fig:79:3'));
});

test('a promoted primary that mattes a layer below hands the matte on to its precomp layer, and stays above that layer', () => {
  const moved = stroked();
  const tag = layerById(moved, 'fig:76:1');
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  const consumer = structuredClone(tag) as ShapeLayer;
  consumer.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8CNS';
  consumer.name = 'Consumer';
  consumer.opacity = { k: 100 };
  delete consumer.isolate;
  delete consumer.origin;
  consumer.matte = { source: tag.id, type: 'ALPHA' };
  // the helper is below the consumer, so the bottom member's place alone would put the precomp under the layer it mattes
  const layers = (moved.comps[0] as Comp).layers;
  const stroke = layers.find((l) => l.id === helperId(moved)) as Layer;
  layers.splice(layers.indexOf(stroke), 1);
  layers.splice(layers.findIndex((l) => l.id === tag.id) + 1, 0, consumer);
  layers.splice(layers.indexOf(consumer) + 1, 0, stroke);
  const { out } = promote(moved);
  const pl = precompLayer(out);
  assert.equal(layerById(out, consumer.id).matte?.source, pl.id);
  assert.ok(ids(out).indexOf(pl.id) < ids(out).indexOf(consumer.id));
});

// ------------------------------------------------------------------------------- planning twice, and a script run twice (3.2)

test('opacity on one shape layer: re-running a script replaces what the last pass put on the root group, it does not fade twice', () => {
  const doc = imported(makeDoc([rectNode({ node: '81:1', name: 'Fab', box: [10, 10, 40, 40] }, [fillItem('fig:81:1#fill', RED)]), bg()]));
  const moved = structuredClone(doc);
  layerById(moved, 'fig:81:1').opacity = keyed(100, 0, 40, 50);
  const first = promote(moved);
  assert.deepEqual(kinds(first.ds), ['groupOpacity:fig:81:1']);
  const root = (): ShapeGroup => ((first.out.comps[0] as Comp).layers.find((l) => l.id === 'fig:81:1') as ShapeLayer).contents[0] as ShapeGroup;
  assert.equal(keysOf(root().transform.opacity).length, 2);
  // the script runs again on its own output: the handle writes /opacity again, the same keys
  const again = structuredClone(first.out);
  layerById(again, 'fig:81:1').opacity = keyed(100, 0, 40, 50);
  const second = promote(again);
  assert.deepEqual(kinds(second.ds), ['groupOpacity:fig:81:1'], 'the same plan');
  const shape = layerById(second.out, 'fig:81:1') as ShapeLayer;
  assert.deepEqual(shape.opacity, { k: 100 });
  assert.equal(shape.contents.length, 1);
  const group = shape.contents[0] as ShapeGroup;
  assert.deepEqual(keysOf(group.transform.opacity).map((k) => k.v), [100, 0]);
  assert.ok(!group.items.some((i) => i.kind === 'group' && 'keys' in i.transform.opacity), 'no second keyed group inside');
});

test('a node with its own opacity keeps it under a script\'s fade: a static value on the root group is the design, not an earlier pass', () => {
  const doc = imported(makeDoc([rectNode({ node: '81:2', name: 'Soft', box: [10, 10, 40, 40], opacity: { k: 50 } }, [fillItem('fig:81:2#fill', RED)]), bg()]));
  const moved = structuredClone(doc);
  layerById(moved, 'fig:81:2').opacity = keyed(100, 0);
  const { out } = promote(moved);
  const outer = (layerById(out, 'fig:81:2') as ShapeLayer).contents[0] as ShapeGroup;
  assert.equal(keysOf(outer.transform.opacity).length, 2);
  const inner = outer.items[0] as ShapeGroup;
  assert.deepEqual(inner.transform.opacity, { k: 50 });
});

test('a group script run again on its own output plans nothing new and changes no structure', () => {
  const moved = pair();
  const write = (doc: AeirProject): void => {
    layerById(doc, 'fig:70:1').opacity = keyed(100, 0);
    layerById(doc, 'fig:70:2').transform.scale = keyed<Vec2>([80, 80], [100, 100]);
  };
  write(moved);
  const first = promote(moved);
  const rerun = structuredClone(first.out);
  write(rerun);
  const second = promote(rerun);
  assert.deepEqual(second.ds, []);
  assert.deepEqual(second.out, rerun);
});

test('a lifted bundle run again on its own output: the handle finds the precomp layer, the same values land there, nothing moves', () => {
  const moved = cropped();
  const photo = layerById(moved, 'fig:75:1');
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.isolate = 'auto';
  const first = promote(moved);
  const rerun = structuredClone(first.out);
  const pl = precompLayer(rerun);
  pl.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  const second = promote(rerun);
  assert.deepEqual(second.ds, []);
  assertSamePlace(moved, second.out, 'fig:75:1', [0, 0], FRAMES, 'after a re-run');
});

// ------------------------------------------------------------------------------------- the section 7 example (P2-1, P2-15, 5.2)

/** What the section 7 example leaves in the scene before finishMotion plans it, written by hand: the API is not needed here. */
function exampleEndState(scene: AeirProject): AeirProject {
  const doc = structuredClone(scene);
  const home = doc.comps[0] as Comp;
  const named = (name: string): Layer => home.layers.find((l) => (l.figmaName ?? l.name) === name) as Layer;
  home.durationFrames = 60;
  home.workArea = [0, 60];
  for (const l of home.layers) l.outPoint = Math.min(l.outPoint, 60);
  const card = named('Card');
  const rest = firstValueOf(card.transform.position as Animated<Vec2>);
  card.transform.position = keyed<Vec2>([rest[0], rest[1] + 40], rest, 0, 18);
  card.opacity = keyed(0, 100, 0, 18);
  card.isolate = 'auto';
  const items = ['Item 1', 'Item 2', 'Item 3', 'Item 4'].map(named);
  items.forEach((it, i) => {
    it.transform.scale = keyed<Vec2>([80, 80], [100, 100], i * 3, i * 3 + 12);
  });
  const hero = named('Hero');
  hero.transform.scale = keyed<Vec2>([108, 108], [100, 100], 0, 60);
  hero.transform.rotation = keyed(-6, 0, 0, 24);
  const fab = named('Fab');
  fab.transform.position = keyed<Vec2>(firstValueOf(fab.transform.position as Animated<Vec2>), [320, 640], 12, 40);
  fab.opacity = keyed(100, 0, 40, 50);
  (named('Spinner') as PrecompLayer).timeRemap = keyed(0, 30, 0, 60);
  const header = named('Header');
  header.opacity = keyed(100, 0, 0, 30);
  header.isolate = 'auto';
  const list = named('List');
  const ctrl = { ...structuredClone(list), id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8CTL', name: 'List ctrl', kind: 'null', role: 'content', transform: { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 } } } as unknown as Layer;
  for (const k of ['contents', 'origin', 'parent', 'figmaName']) delete (ctrl as unknown as Record<string, unknown>)[k];
  ctrl.ae = { ...ctrl.ae, guide: false, enabled: true };
  home.layers.splice(home.layers.indexOf(items[0] as Layer), 0, ctrl);
  for (const it of items) {
    const at = compPoint(doc, it.id, firstValueOf(it.transform.anchor), 0);
    it.parent = ctrl.id;
    it.transform.position = { k: at };
  }
  return doc;
}

function firstValueOf<T>(a: Animated<T>): T {
  return 'k' in a ? a.k : (a.keys[0] as Keyframe<T>).v;
}

async function exampleScene(): Promise<AeirProject> {
  const { readFile } = await import('node:fs/promises');
  return JSON.parse(await readFile(new URL('../../test/fixtures/ir/motion-example.aeir.json', import.meta.url), 'utf8')) as AeirProject;
}

test('the example\'s end state: Card and Header promote once, Fab\'s fade reaches its root group, the items stay out and visible', async () => {
  const end = compileAe(exampleEndState(await exampleScene()));
  const { ds, out } = promote(end);
  assert.deepEqual(ds.filter((d) => d.kind === 'precomp').map((d) => [d.target, d.reason]).sort(), [['fig:12:10', 'ISOLATE_AUTO'], ['fig:12:30', 'ISOLATE_AUTO']]);
  assert.deepEqual(ds.filter((d) => d.kind === 'groupOpacity').map((d) => d.target), ['fig:12:40']);
  assert.deepEqual(kinds(ds).filter((k) => k.startsWith('ctOff')), [], 'the spinner keeps CT on, it only remaps time');
  const home = out.comps[0] as Comp;
  const order = home.layers.map((l) => l.id);
  for (const n of ['fig:12:34', 'fig:12:35', 'fig:12:36', 'fig:12:37']) {
    assert.equal(compOfLayer(out, n).id, home.id, `${n} left Card for List ctrl`);
    assert.ok(order.indexOf(n) < order.indexOf('fig:12:30'), `${n} must not end up under Card's opaque bg`);
    assertSamePlace(end, out, n, [0, 0], [0, 6, 12, 30], n);
  }
  const warn = out.report.filter((i) => i.code === 'ISOLATE_INTERLEAVED');
  assert.equal(warn.length, 1);
  assert.deepEqual([...(warn[0]?.data as { layers: string[] }).layers].sort(), ['fig:12:34', 'fig:12:35', 'fig:12:36', 'fig:12:37']);
  assertSamePlace(end, out, 'fig:12:31', [0, 0], [0, 9, 18], 'the card title');
  assert.equal(lint(out, 'ae').filter((i) => i.level === 'error').length, 0);
});

test('the example\'s end state written again on its output plans only Fab\'s fade again and moves no layer', async () => {
  const first = promote(compileAe(exampleEndState(await exampleScene()))).out;
  const rerun = structuredClone(first);
  const fab = rerun.comps[0]?.layers.find((l) => l.id === 'fig:12:40') as Layer;
  fab.opacity = keyed(100, 0, 40, 50);
  const header = layerById(rerun, 'fig:12:10');
  header.opacity = keyed(100, 0, 0, 30);
  layerById(rerun, 'fig:12:30').opacity = keyed(0, 100, 0, 18);
  const { ds, out } = promote(compileAe(rerun));
  assert.deepEqual(ds.map((d) => `${d.kind}:${d.target}`), ['groupOpacity:fig:12:40']);
  assert.deepEqual(ids(out), ids(first));
  assert.deepEqual(out.comps.map((c) => c.id), first.comps.map((c) => c.id));
});

/** runScript, or a skip while src/motion is still being built. */
async function runReal(t: TestContext, script: string, doc: AeirProject): Promise<AeirProject | null> {
  const { runScript } = await import('../motion/run.ts');
  try {
    return runScript(script, doc);
  } catch (e) {
    if (!/not built yet/.test(String(e))) throw e;
    t.skip(`src/motion is not finished: ${(e as Error).message}`);
    return null;
  }
}

test('the real example script: Card and Header promote, the items stay above Card, and a second plan finds nothing', async (t) => {
  const out = await runReal(t, fileURLToPath(new URL('../../test/motion/example.js', import.meta.url)), await exampleScene());
  if (out === null) return;
  assertValid(out, 'the example');
  assert.deepEqual(planIsolation(out, MOTION), []);
  assert.deepEqual(out.plan.filter((d) => d.kind === 'precomp' && d.reason === 'ISOLATE_AUTO').map((d) => d.target).sort(), ['fig:12:10', 'fig:12:30']);
  const home = out.comps[0] as Comp;
  const order = home.layers.map((l) => l.id);
  for (const n of ['fig:12:34', 'fig:12:35', 'fig:12:36', 'fig:12:37']) assert.ok(order.indexOf(n) < order.indexOf('fig:12:30'), `${n} must not end up under Card's opaque bg`);
  const card = layerById(out, 'fig:12:30') as PrecompLayer;
  assert.equal(card.kind, 'precomp');
  assert.ok('keys' in (card.transform.position as Animated<Vec2>) && 'keys' in card.opacity, 'the keys stayed on the handle');
  assert.deepEqual(lint(out, 'ae').filter((i) => i.level === 'error'), []);
});

// the section 7 example itself cannot run on its own output: it re-parents the items, so its own 'Card/List/Item 1' no longer
// resolves, and that is the script's doing, not the plan's. This one covers every kind of promotion and can.
const RERUNNABLE = `import { motion, ease } from 'aeb/motion';
export default motion('Home', ({ sel, selAll }) => {
  sel('Header').opacity.keys([[0, 100], [30, 0]]);
  sel('Card').opacity.keys([[0, 0], [18, 100]], { ease: ease.outCubic });
  sel('Card').position.keys([[0, [200, 400]], [18, [200, 380]]], { ease: ease.outQuint });
  selAll('Card/List/Item *').each((it, i) => it.scale.keys([[i, [80, 80]], [i + 12, [100, 100]]]));
  sel('Spinner:precomp').opacity.keys([[0, 0], [12, 100]]);
  sel('Fab').opacity.keys([[40, 100], [50, 0]]);
  sel('Hero').rotation.keys([[0, -6], [24, 0]]);
});
`;

test('a real script run again on its own output plans the same: no new precomp, the same tracks, one root group fade', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-plan-'));
  try {
    const script = path.join(dir, 'rerun.js');
    writeFileSync(script, RERUNNABLE);
    const once = await runReal(t, script, await exampleScene());
    if (once === null) return;
    assertValid(once, 'first run');
    assert.deepEqual(planIsolation(once, MOTION), []);
    const twice = await runReal(t, script, once);
    if (twice === null) return;
    assertValid(twice, 'second run');
    assert.deepEqual(planIsolation(twice, MOTION), []);
    const promoted = (doc: AeirProject): string[] => doc.plan.filter((d) => d.kind === 'precomp' && d.reason === 'ISOLATE_AUTO').map((d) => d.target).sort();
    assert.deepEqual(promoted(twice), promoted(once));
    assert.deepEqual(twice.comps.map((c) => [c.id, c.layers.map((l) => l.id)]), once.comps.map((c) => [c.id, c.layers.map((l) => l.id)]), 'no layer moved');
    const opacityOf = (doc: AeirProject): unknown => ((layerById(doc, 'fig:12:40') as ShapeLayer).contents[0] as ShapeGroup).transform.opacity;
    assert.deepEqual(opacityOf(twice), opacityOf(once), 'one fade on the root group, not one per run');
    assert.deepEqual(layerById(twice, 'fig:12:40').opacity, { k: 100 });
    for (const id of ['fig:12:10', 'fig:12:30', 'fig:12:60', 'fig:12:50']) {
      const stripEases = (l: Layer): unknown => [l.opacity, l.transform];
      assert.deepEqual(stripEases(layerById(twice, id)), stripEases(layerById(once, id)), id);
    }
    assert.equal(layerById(twice, 'fig:12:60').ae.collapse, undefined, 'the faded spinner is CT off on both runs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('promoted groups and lifted bundles go through the build and the fake AE: no failed layer, nothing the export would not predict', async () => {
  const doc = makeDoc([
    footageNode({ node: '83:1', name: 'Photo', box: [40, 40, 200, 150] }, FOOTAGE, { mode: 'FILL', placement: [0.5, 0, 0, 0.5, 0, 0], by: 'matte' }),
    rectNode({ node: '83:2', name: 'Tag', box: [50, 60, 80, 40], figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:83:2#stroke', BLUE, 4), fillItem('fig:83:2#fill', RED, 50)]),
    containerNode(G, 'GROUP'),
    rectNode(child('70:3', 'R', [60, 10, 50, 40], G), [fillItem('fig:70:3#fill', RED)]),
    rectNode(child('70:2', 'L', [10, 10, 50, 40], G), [fillItem('fig:70:2#fill', BLUE)]),
    bg(),
  ]);
  (doc.footage[0] as AeirProject['footage'][number]).source = { kind: 'placeholder', width: 400, height: 300 };
  doc.assets = [];
  const moved = imported(doc);
  const photo = layerById(moved, 'fig:83:1');
  photo.transform.scale = keyed<Vec2>([40, 40], [60, 60]);
  photo.transform.rotation = keyed(0, 30);
  photo.isolate = 'auto';
  const tag = layerById(moved, 'fig:83:2');
  tag.transform.position = keyed<Vec2>([90, 80], [300, 200]);
  tag.opacity = keyed(100, 0);
  tag.isolate = 'auto';
  layerById(moved, 'fig:70:1').opacity = keyed(100, 0);
  layerById(moved, 'fig:70:2').transform.position = keyed<Vec2>([25, 20], [-40, -30]);
  const compiled = compileAe(moved);
  const out = compileAe(promote(compiled).out);
  const dir = tempDir('aeb-plan-motion-');
  mkdirSync(path.join(dir, 'work'));
  writeFileSync(path.join(dir, 'work', 'lift.aeir.json'), JSON.stringify(out));
  const built = await cli(['build', 'ae', 'work/lift.aeir.json', '-o', 'handoff/lift-01', '--ae-version', '26.5'], dir);
  assert.equal(built.code, 0, built.stdout + built.stderr);
  const bundle = path.join(dir, 'handoff', 'lift-01');
  const run = runBundle(bundle, { appVersion: '26.5x89' });
  assert.deepEqual(run.calls.violations, []);
  assert.deepEqual(Object.entries(run.run.layers).filter(([, l]) => l.failed).map(([token]) => token), []);
  const expected = JSON.parse(readFileSync(path.join(bundle, 'expected.export.json'), 'utf8')) as Parameters<typeof compareExports>[1];
  assert.deepEqual(compareExports(run.export, expected).slice(0, 10), []);
});

test('stage rule: the motion stage emits only its four kinds whatever the document holds', () => {
  const F: NodeSpec = { node: '82:1', name: 'Clip', box: [20, 20, 120, 80], figma: { clipsContent: true } };
  const raw = makeDoc([containerNode(F, 'FRAME', [fillItem('fig:82:1#fill', BLUE)]), rectNode(child('82:2', 'In', [30, 30, 40, 40], F), [fillItem('fig:82:2#fill', RED)]), bg()]);
  layerById(raw, 'fig:82:1').isolate = 'auto';
  const ds = planIsolation(raw, MOTION);
  assert.ok(ds.every((d) => ['precomp', 'ctOff', 'helperBundle', 'groupOpacity'].includes(d.kind)), kinds(ds).join(' '));
});
