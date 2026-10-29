// The isolation planner (ARCHITECTURE.md sections 3.2, 10.7 to 10.11, 10.14, 10.21 to 10.24, the CT rule of section 2):
// one hand-built pre-plan IR per rule, every output checked with src/ir validate and lint.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, FootageLayer, Layer, Mask, PlanDecision, PlanOptions, PrecompLayer, ShapeGroup, ShapeLayer } from '../ir/types.ts';
import { applyPlan, planIsolation, PlanError } from './index.ts';
import { apply as applyMat, fromTransform, type Mat } from './geometry.ts';
import {
  assertValid,
  BLUE,
  compOfLayer,
  containerNode,
  fillItem,
  footageNode,
  GREY,
  ids,
  layerById,
  makeDoc,
  rectNode,
  RED,
  rootHolder,
  square,
  strokeItem,
  textNode,
  vectorNode,
  type Box4,
  type NodeSpec,
} from './test-util.ts';

const OPTS: PlanOptions = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'import' };

function plan(doc: AeirProject, opts: Partial<PlanOptions> & Record<string, unknown> = {}): { decisions: PlanDecision[]; out: AeirProject } {
  const decisions = planIsolation(doc, { ...OPTS, ...opts });
  const out = applyPlan(doc, decisions);
  assertValid(out, 'planned document');
  return { decisions, out };
}

const bg = (): ShapeLayer => rootHolder('1:1', 400, 300, [fillItem('fig:1:1#fill', [1, 1, 1])]);
const child = (node: string, name: string, box: Box4, parent?: NodeSpec): NodeSpec => (parent === undefined ? { node, name, box } : { node, name, box, parent: { node: parent.node, box: parent.box } });
const kinds = (ds: PlanDecision[]): string[] => ds.map((d) => `${d.kind}:${d.target}`);

// ---------------------------------------------------------------------------------------------------------------- 10.8

test('clip precomp: exactly the frame size, anchor at the centre, position at the frame centre, CT off, rounded clip mask', () => {
  const F: NodeSpec = { node: '2:1', name: 'Card', box: [50, 40, 200, 100], figma: { clipsContent: true, cornerRadii: [12, 12, 12, 12] } };
  const doc = makeDoc([
    containerNode(F, 'FRAME', [fillItem('fig:2:1#fill', GREY)]),
    rectNode(child('2:3', 'B', [220, 60, 80, 40], F), [fillItem('fig:2:3#fill', BLUE)]),
    rectNode(child('2:2', 'A', [60, 50, 50, 50], F), [fillItem('fig:2:2#fill', RED)]),
    bg(),
  ]);
  assertValid(doc, 'input');
  const { decisions, out } = plan(doc);
  const clip = decisions.find((d) => d.kind === 'clipPrecomp');
  assert.ok(clip && clip.kind === 'clipPrecomp');
  assert.deepEqual(clip.params.size, [200, 100]);
  assert.deepEqual(clip.params.anchor, [100, 50]);
  assert.deepEqual(clip.params.position, [150, 90]);
  assert.equal(clip.params.derivedFrom, 'clip');
  assert.ok(clip.params.maskPath, 'rounded corners get a clip mask');

  const pl = layerById(out, 'fig:2:1') as PrecompLayer;
  assert.equal(pl.kind, 'precomp');
  assert.notEqual(pl.ae.collapse, true, 'clip precomps are CT off');
  assert.deepEqual(pl.transform.anchor, { k: [100, 50] });
  assert.deepEqual(pl.transform.position, { k: [150, 90] });
  assert.equal(pl.masks.length, 1);
  assert.equal(pl.masks[0]?.derivedFrom, 'clip');
  assert.equal(pl.masks[0]?.mode, 'ADD');
  const nested = out.comps.find((c) => c.id === pl.comp);
  assert.ok(nested);
  assert.equal(nested.width, 200);
  assert.equal(nested.height, 100);
  // children keep their positions (the precomp space is the frame's own space), the frame fill is a bottom bg layer
  assert.deepEqual(layerById(out, 'fig:2:2').transform.position, { k: [35, 35] });
  assert.deepEqual(
    nested.layers.map((l) => l.role),
    ['content', 'content', 'bg'],
  );
  assert.equal(nested.origin?.figma?.absoluteBoundingBox?.x, 50);
  assert.ok(out.report.some((i) => i.code === 'CLIP_PRECOMP' && i.at === 'fig:2:1'));
  // the main comp holds the precomp layer above the background
  assert.deepEqual(ids(out), ['fig:2:1', 'cl:01JBG7QZ7V3M2X9K4N5P6R8SBG']);
});

test('clip precomp of a fractional frame: whole-pixel comp, exact anchor, no mask without corner radii', () => {
  const F: NodeSpec = { node: '2:1', name: 'Hug', box: [10, 10, 120.5, 40.25], figma: { clipsContent: true } };
  const doc = makeDoc([containerNode(F, 'FRAME'), rectNode(child('2:2', 'A', [20, 20, 30, 20], F), [fillItem('fig:2:2#fill', RED)]), bg()]);
  const { out } = plan(doc);
  const pl = layerById(out, 'fig:2:1') as PrecompLayer;
  const nested = out.comps.find((c) => c.id === pl.comp);
  assert.equal(nested?.width, 121);
  assert.equal(nested?.height, 41);
  assert.deepEqual(pl.transform.anchor, { k: [60.25, 20.125] });
  assert.equal(pl.masks.length, 0);
});

test('isolation precomp: union of children and render bounds, offset by its top-left, pivot kept at the former centre', () => {
  const G: NodeSpec = { node: '3:1', name: 'Group', box: [100, 100, 150, 80], opacity: { k: 50 } };
  const shadow = { kind: 'dropShadow' as const, color: { k: [0, 0, 0] as [number, number, number] }, opacity: { k: 0.5 }, direction: { k: 135 }, distance: { k: 10 }, softness: { k: 5 } };
  const doc = makeDoc([
    containerNode(G, 'GROUP'),
    rectNode(child('3:3', 'C2', [180, 120, 70, 50], G), [fillItem('fig:3:3#fill', BLUE)]),
    rectNode({ ...child('3:2', 'C1', [100, 100, 100, 80], G), effects: [shadow] }, [fillItem('fig:3:2#fill', RED)]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  const pc = decisions.find((d) => d.kind === 'precomp');
  assert.ok(pc && pc.kind === 'precomp');
  assert.equal(pc.reason, 'GROUP_OPACITY_PRECOMP');
  assert.equal(pc.params.ct, false);
  assert.deepEqual(pc.params.offset, [-15, -15], 'the shadow (distance 10 + softness 5) widens the union');
  assert.deepEqual(pc.params.size, [165, 110]);
  assert.deepEqual(pc.params.anchor, [90, 55], 'anchor = the group centre in precomp space');
  const pl = layerById(out, 'fig:3:1') as PrecompLayer;
  assert.equal(pl.kind, 'precomp');
  assert.deepEqual(pl.opacity, { k: 50 }, 'the group opacity is on the precomp layer');
  assert.notEqual(pl.ae.collapse, true);
  assert.deepEqual(pl.transform.position, { k: [175, 140] }, 'the precomp layer sits where the group handle was');
  assert.deepEqual(layerById(out, 'fig:3:2').transform.position, { k: [65, 55] }, 'children are re-based by the offset');
  assert.deepEqual(layerById(out, 'fig:3:2').opacity, { k: 100 });
  assert.ok(out.report.some((i) => i.code === 'GROUP_OPACITY_PRECOMP'));
});

// ---------------------------------------------------------------------------------------------------------------- 10.9

test('group opacity: one shape layer puts node opacity on its root group; text keeps layer opacity; a stroked bundle precomps', () => {
  const doc = makeDoc([
    textNode({ node: '4:3', name: 'Label', box: [10, 200, 100, 30], opacity: { k: 60 } }, 'Hello'),
    rectNode({ node: '4:2', name: 'Faded', box: [10, 10, 100, 50], opacity: { keys: [{ t: 0, v: 0, easeOut: { x: 0.3, y: 0 } }, { t: 10, v: 100, easeIn: { x: 0.7, y: 1 } }] } }, [
      fillItem('fig:4:2#fill', RED),
    ]),
    rectNode({ node: '4:4', name: 'Ring', box: [200, 10, 100, 100], opacity: { k: 40 }, figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:4:4#stroke', BLUE, 4), fillItem('fig:4:4#fill', RED, 50)]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  const faded = layerById(out, 'fig:4:2') as ShapeLayer;
  assert.deepEqual(faded.opacity, { k: 100 });
  const root = faded.contents[0] as ShapeGroup;
  assert.equal(root.kind, 'group');
  assert.ok('keys' in root.transform.opacity && root.transform.opacity.keys.length === 2, 'keys moved to ADBE Vector Group Opacity');
  assert.deepEqual(layerById(out, 'fig:4:3').opacity, { k: 60 }, 'a single non-shape layer keeps layer opacity');
  // the OUTSIDE stroke on a translucent fill made a helper, so the 40 percent node is several layers: an isolation precomp
  const pc = decisions.find((d) => d.kind === 'precomp' && d.target === 'fig:4:4');
  assert.ok(pc && pc.kind === 'precomp' && pc.reason === 'GROUP_OPACITY_PRECOMP');
  const ring = layerById(out, 'fig:4:4');
  assert.deepEqual(ring.opacity, { k: 100 });
  const holder = out.comps[0]?.layers.find((l) => l.kind === 'precomp') as PrecompLayer;
  assert.deepEqual(holder.opacity, { k: 40 });
  assert.equal(compOfLayer(out, 'fig:4:4').id, holder.comp);
  assert.ok(out.report.some((i) => i.code === 'GROUP_OPACITY_INLINE' && i.at === 'fig:4:2'));
});

// ---------------------------------------------------------------------------------------------------------------- 10.10

test('one shared matte serves every consumer in its sibling set, adjacent or not', () => {
  // Figma order (bottom up): M (mask), A, B (OUTSIDE stroke helper), C; AE stack is the reverse
  const doc = makeDoc([
    rectNode({ node: '5:4', name: 'C', box: [10, 10, 50, 50] }, [fillItem('fig:5:4#fill', RED)]),
    rectNode({ node: '5:3', name: 'B', box: [70, 10, 50, 50], figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:5:3#stroke', BLUE, 2), fillItem('fig:5:3#fill', RED, 50)]),
    rectNode({ node: '5:2', name: 'A', box: [130, 10, 50, 50] }, [fillItem('fig:5:2#fill', RED)]),
    rectNode({ node: '5:1', name: 'M', box: [0, 0, 200, 40], figma: { isMask: true, maskType: 'ALPHA' } }, [fillItem('fig:5:1#fill', [0, 0, 0])]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  const mattes = decisions.filter((d) => d.kind === 'matte');
  assert.equal(mattes.length, 1, 'one matte decision');
  const m = mattes[0];
  assert.ok(m && m.kind === 'matte');
  const helper = out.comps[0]?.layers.find((l) => l.helperOf === 'fig:5:3' && l.role === 'stroke');
  assert.ok(helper, 'B has a stroke helper');
  assert.deepEqual([...m.params.consumers].sort(), ['fig:5:2', 'fig:5:3', 'fig:5:4', helper.id].sort());
  const layers = out.comps[0]?.layers as Layer[];
  const mi = layers.findIndex((l) => l.id === 'fig:5:1');
  assert.equal(layers.filter((l) => l.role === 'matte').length, 1, 'no duplicated matte');
  assert.equal(layers[mi]?.name, '▨ M');
  assert.equal(layers[mi]?.ae.shy, true);
  assert.equal(mi, 0, 'directly above its first (top-most) consumer');
  for (const id of m.params.consumers) {
    const c = layerById(out, id);
    assert.deepEqual(c.matte, { source: 'fig:5:1', type: 'ALPHA' });
  }
  const ai = layers.findIndex((l) => l.id === 'fig:5:2');
  assert.ok(ai - mi > 1, 'A is a non-adjacent consumer');
});

test('mask sets: hidden masks mask nothing, LUMINANCE becomes LUMA, a missing maskType is ALPHA with a report line', () => {
  // Figma order: M1 (luminance), A, M2 (hidden), B, M3 (no maskType), C
  const doc = makeDoc([
    rectNode({ node: '6:6', name: 'C', box: [10, 200, 40, 40] }, [fillItem('fig:6:6#fill', RED)]),
    rectNode({ node: '6:5', name: 'M3', box: [0, 190, 80, 60], figma: { isMask: true } }, [fillItem('fig:6:5#fill', [0, 0, 0])]),
    rectNode({ node: '6:4', name: 'B', box: [10, 100, 40, 40] }, [fillItem('fig:6:4#fill', RED)]),
    rectNode({ node: '6:3', name: 'M2', box: [0, 90, 80, 60], enabled: false, figma: { isMask: true, maskType: 'ALPHA' } }, [fillItem('fig:6:3#fill', [0, 0, 0])]),
    rectNode({ node: '6:2', name: 'A', box: [10, 10, 40, 40] }, [fillItem('fig:6:2#fill', RED)]),
    rectNode({ node: '6:1', name: 'M1', box: [0, 0, 80, 60], figma: { isMask: true, maskType: 'LUMINANCE' } }, [fillItem('fig:6:1#fill', [1, 1, 1])]),
    bg(),
  ]);
  const { out } = plan(doc);
  assert.deepEqual(layerById(out, 'fig:6:2').matte, { source: 'fig:6:1', type: 'LUMA' });
  assert.equal(layerById(out, 'fig:6:4').matte, undefined, 'B sits above a hidden mask: unmasked');
  assert.throws(() => layerById(out, 'fig:6:3'), 'the hidden mask produces no layer');
  assert.deepEqual(layerById(out, 'fig:6:6').matte, { source: 'fig:6:5', type: 'ALPHA' });
  assert.ok(out.report.some((i) => i.code === 'MASK_HIDDEN' && i.at === 'fig:6:3'));
  assert.ok(out.report.some((i) => i.code === 'MASK_TYPE_ASSUMED' && i.at === 'fig:6:5'));
});

test('a container consumer and a consumer with its own crop matte are precomposed so one track matte applies (MATTE_PRECOMP)', () => {
  const G: NodeSpec = { node: '7:3', name: 'Icons', box: [10, 10, 100, 60] };
  const doc = makeDoc([
    footageNode({ node: '7:5', name: 'Photo', box: [150, 10, 100, 80] }, 'cl:01JBG7QZ7V3M2X9K4N5P6R8FT1', { mode: 'FILL', placement: [0.25, 0, 0, 0.25, 0, 0], by: 'matte' }),
    containerNode(G, 'GROUP'),
    rectNode(child('7:4', 'Dot', [10, 10, 40, 40], G), [fillItem('fig:7:4#fill', RED)]),
    rectNode(child('7:6', 'Dot 2', [60, 20, 50, 50], G), [fillItem('fig:7:6#fill', RED)]),
    vectorNode({ node: '7:1', name: 'Blob', box: [0, 0, 300, 100], figma: { isMask: true, maskType: 'VECTOR' } }, [square(0, 0, 100)], [fillItem('fig:7:1#fill', RED, 30)]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  const mp = decisions.filter((d) => d.kind === 'mattePrecomp').map((d) => d.target);
  assert.deepEqual(mp.sort(), ['fig:7:3', 'fig:7:5']);
  const group = layerById(out, 'fig:7:3') as PrecompLayer;
  assert.equal(group.kind, 'precomp');
  assert.deepEqual(group.matte, { source: 'fig:7:1', type: 'ALPHA' });
  const photoHolder = out.comps[0]?.layers.find((l) => l.kind === 'precomp' && l.id !== 'fig:7:3') as PrecompLayer;
  assert.deepEqual(photoHolder.matte, { source: 'fig:7:1', type: 'ALPHA' });
  // the photo keeps its crop matte inside its precomp
  const photo = layerById(out, 'fig:7:5') as FootageLayer;
  assert.equal(photo.matte?.type, 'ALPHA');
  assert.notEqual(photo.matte?.source, 'fig:7:1');
  // VECTOR mask: opaque paints, opacity dropped
  const blob = layerById(out, 'fig:7:1') as ShapeLayer;
  const fill = (blob.contents[0] as ShapeGroup).items.find((i) => i.kind === 'fill');
  assert.ok(fill && fill.kind === 'fill');
  assert.deepEqual(fill.opacity, { k: 100 });
});

// ---------------------------------------------------------------------------------------------------------------- 10.11

const stroked = (node: string, align: 'INSIDE' | 'OUTSIDE', paths: ReturnType<typeof square>[], fills: ReturnType<typeof fillItem>[], extra: Partial<NodeSpec> = {}): ShapeLayer =>
  vectorNode({ node, name: `V${node}`, box: [20, 20, 100, 100], figma: { strokeAlign: align }, ...extra }, paths, [strokeItem(`fig:${node}#stroke`, BLUE, 4), ...fills]);

function strokeWidth(layer: Layer): number {
  const s = JSON.stringify(layer);
  const m = /"kind":"stroke".*?"width":\{"k":([0-9.]+)\}/.exec(s);
  return m ? Number(m[1]) : NaN;
}

test('INSIDE strokes: a 2x stroke clipped by a same-layer mask set synthesized from the compound fill geometry', () => {
  const doc = makeDoc([
    stroked('8:1', 'INSIDE', [square(0, 0, 100)], [fillItem('fig:8:1#fill', RED)]),
    // ring, NONZERO with opposite windings: outer ADD, hole SUBTRACT
    stroked('8:2', 'INSIDE', [square(0, 0, 100), square(25, 25, 50, true)], [fillItem('fig:8:2#fill', RED)]),
    // same direction nested under NONZERO: winding 2 inside, the inner subpath is a redundant ADD
    stroked('8:3', 'INSIDE', [square(0, 0, 100), square(25, 25, 50)], [fillItem('fig:8:3#fill', RED)]),
    // EVENODD ignores direction: the inner subpath is a hole
    stroked('8:4', 'INSIDE', [square(0, 0, 100), square(25, 25, 50)], [fillItem('fig:8:4#fill', RED, 100, 2)]),
    // outer, hole, island, listed island first: sorted outermost first, ADD SUBTRACT ADD
    stroked('8:5', 'INSIDE', [square(40, 40, 20), square(0, 0, 100), square(20, 20, 60, true)], [fillItem('fig:8:5#fill', RED)]),
    // two crossing squares: ambiguous containment, duplicated fill as an alpha matte
    stroked('8:6', 'INSIDE', [square(0, 0, 60), square(40, 40, 60)], [fillItem('fig:8:6#fill', RED)]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  const modes = (id: string): string[] => (layerById(out, id).masks as Mask[]).map((m) => `${m.mode}${m.inverted ? '-inv' : ''}`);
  const v = (id: string): number[][] => {
    const p = layerById(out, id).masks[0]?.path;
    return p && 'k' in p ? p.k.v : [];
  };
  assert.deepEqual(modes('fig:8:1'), ['ADD']);
  assert.deepEqual(v('fig:8:1'), square(0, 0, 100).v, 'the mask has the identical vertex list (shape space, measured p12)');
  assert.equal(strokeWidth(layerById(out, 'fig:8:1')), 8, '2x stroke');
  assert.equal(layerById(out, 'fig:8:1').origin?.figma?.strokeTrick, 'mask');
  assert.deepEqual(modes('fig:8:2'), ['ADD', 'SUBTRACT']);
  assert.deepEqual(modes('fig:8:3'), ['ADD', 'ADD']);
  assert.deepEqual(modes('fig:8:4'), ['ADD', 'SUBTRACT']);
  assert.deepEqual(modes('fig:8:5'), ['ADD', 'SUBTRACT', 'ADD']);
  assert.deepEqual(v('fig:8:5'), square(0, 0, 100).v, 'outermost first');
  for (const m of layerById(out, 'fig:8:2').masks) assert.equal(m.derivedFrom, 'fillGeometry');
  // ambiguous: no masks, a duplicated fill matte above the layer
  const amb = layerById(out, 'fig:8:6');
  assert.equal(amb.masks.length, 0);
  assert.equal(amb.matte?.type, 'ALPHA');
  const matte = layerById(out, amb.matte?.source as string);
  assert.equal(matte.role, 'matte');
  assert.equal(matte.helperOf, 'fig:8:6');
  assert.equal(strokeWidth(amb), 8);
  assert.equal(decisions.find((d) => d.target === 'fig:8:6')?.reason, 'STROKE_MASK_COMPOUND');
});

test('OUTSIDE strokes: fill above a 2x stroke when opaque, else a stroke-only helper with the complement mask set', () => {
  const doc = makeDoc([
    stroked('9:1', 'OUTSIDE', [square(0, 0, 100)], [fillItem('fig:9:1#fill', RED)]),
    // translucent fill, ring: outer ADD inverted plus the hole ADD on a helper
    stroked('9:2', 'OUTSIDE', [square(0, 0, 100), square(25, 25, 50, true)], [fillItem('fig:9:2#fill', RED, 50)]),
    // stroke-only: the complement goes on the layer itself
    stroked('9:3', 'OUTSIDE', [square(0, 0, 100)], []),
    // two disjoint outer subpaths have no ADD-only complement: duplicated fill as an inverted matte
    stroked('9:4', 'OUTSIDE', [square(0, 0, 40), square(60, 60, 40)], [fillItem('fig:9:4#fill', RED, 50)]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  const cover = layerById(out, 'fig:9:1') as ShapeLayer;
  const kindsInGroup = (cover.contents[0] as ShapeGroup).items.map((i) => i.kind);
  assert.deepEqual(kindsInGroup, ['path', 'fill', 'stroke'], 'the fill is listed first, so it draws above the stroke');
  assert.equal(strokeWidth(cover), 8);
  assert.equal(cover.origin?.figma?.strokeTrick, 'coverInner');
  assert.equal(decisions.find((d) => d.target === 'fig:9:1')?.reason, 'STROKE_COVER_TRICK');

  const ring = layerById(out, 'fig:9:2') as ShapeLayer;
  assert.equal(JSON.stringify(ring.contents).includes('"stroke"'), false, 'the primary keeps only its fill');
  const helper = out.comps[0]?.layers.find((l) => l.helperOf === 'fig:9:2') as ShapeLayer;
  assert.ok(helper);
  assert.equal(helper.role, 'stroke');
  assert.equal(helper.parent, 'fig:9:2');
  assert.equal(helper.origin?.figma?.strokeTrick, 'helper');
  assert.deepEqual(
    helper.masks.map((m) => `${m.mode}${m.inverted ? '-inv' : ''}`),
    ['ADD-inv', 'ADD'],
  );
  assert.equal(JSON.stringify(helper.contents).includes('"fill"'), false);
  assert.equal(strokeWidth(helper), 8);
  const layers = out.comps[0]?.layers as Layer[];
  assert.equal(
    layers.findIndex((l) => l.id === helper.id) + 1,
    layers.findIndex((l) => l.id === 'fig:9:2'),
    'directly above its primary',
  );

  const only = layerById(out, 'fig:9:3');
  assert.deepEqual(
    only.masks.map((m) => `${m.mode}${m.inverted ? '-inv' : ''}`),
    ['ADD-inv'],
  );
  assert.equal(only.origin?.figma?.strokeTrick, 'helper');

  const two = out.comps[0]?.layers.find((l) => l.helperOf === 'fig:9:4' && l.role === 'stroke');
  assert.ok(two);
  assert.equal(two.matte?.type, 'ALPHA_INVERTED');
  assert.equal(decisions.find((d) => d.target === 'fig:9:4' && d.kind === 'stroke')?.reason, 'STROKE_MASK_COMPOUND');
});

test('open paths centre the stroke; per-side weights become a border helper; a frame stroke is a top helper with construction (a)', () => {
  const open = { closed: false, v: [[0, 0], [100, 50]] as [number, number][], i: [[0, 0], [0, 0]] as [number, number][], o: [[0, 0], [0, 0]] as [number, number][] };
  const F: NodeSpec = { node: '10:3', name: 'Panel', box: [200, 20, 150, 100], figma: { strokeAlign: 'INSIDE' } };
  const doc = makeDoc([
    containerNode(F, 'FRAME', [strokeItem('fig:10:3#stroke', BLUE, 2), fillItem('fig:10:3#fill', GREY)]),
    rectNode(child('10:4', 'Inner', [210, 30, 50, 50], F), [fillItem('fig:10:4#fill', RED)]),
    vectorNode({ node: '10:1', name: 'Line', box: [10, 10, 100, 50], figma: { strokeAlign: 'INSIDE' } }, [open], [strokeItem('fig:10:1#stroke', BLUE, 4)]),
    rectNode({ node: '10:2', name: 'Card', box: [10, 150, 120, 80], figma: { strokeAlign: 'INSIDE', individualStrokeWeights: { top: 0, right: 0, bottom: 4, left: 1 } } }, [
      strokeItem('fig:10:2#stroke', BLUE, 1),
      fillItem('fig:10:2#fill', GREY),
    ]),
    bg(),
  ]);
  const { decisions, out } = plan(doc);
  assert.equal(decisions.find((d) => d.target === 'fig:10:1')?.reason, 'STROKE_ALIGN_CENTERED');
  assert.equal(strokeWidth(layerById(out, 'fig:10:1')), 4, 'a centred stroke keeps its width');
  const border = out.comps[0]?.layers.find((l) => l.helperOf === 'fig:10:2') as ShapeLayer;
  assert.ok(border && border.name === '» Card border');
  const bands = (border.contents[0] as ShapeGroup).items.filter((i) => i.kind === 'rect');
  assert.equal(bands.length, 2, 'bottom and left bands');
  assert.deepEqual(
    border.masks.map((m) => m.mode),
    ['ADD'],
  );
  assert.equal(JSON.stringify((layerById(out, 'fig:10:2') as ShapeLayer).contents).includes('"stroke"'), false);
  // frame stroke: a top framestroke helper inside the frame's range, INSIDE by construction (a)
  const fs = out.comps[0]?.layers.find((l) => l.role === 'framestroke') as ShapeLayer;
  assert.ok(fs);
  assert.equal(fs.helperOf, 'fig:10:3');
  assert.equal(strokeWidth(fs), 4);
  assert.deepEqual(
    fs.masks.map((m) => m.mode),
    ['ADD'],
  );
  const layers = ids(out);
  assert.ok(layers.indexOf(fs.id) < layers.indexOf('fig:10:4'), 'the frame stroke is above the frame children');
  assert.ok(out.report.some((i) => i.code === 'FRAME_PAINTS_SPLIT' && i.at === 'fig:10:3'));
});

// ---------------------------------------------------------------------------------------------------------------- 10.14

test('image crop by matte: a "» name crop" matte beside the image, parented like it, static, never faded', () => {
  const G: NodeSpec = { node: '11:1', name: 'Hero', box: [0, 0, 400, 300] };
  const pan = { keys: [{ t: 0, v: [150, 120] as [number, number], easeOut: { x: 0.3, y: 0 } }, { t: 30, v: [170, 120] as [number, number], easeIn: { x: 0.7, y: 1 } }] };
  const img = footageNode({ ...child('11:2', 'Photo', [50, 40, 200, 160], G), opacity: { k: 50 }, figma: { cornerRadii: [16, 16, 16, 16] } }, 'cl:01JBG7QZ7V3M2X9K4N5P6R8FT1', {
    mode: 'FILL',
    placement: [0.5, 0, 0, 0.5, 0, 0],
    by: 'matte',
    maskPath: square(0, 0, 400),
  });
  img.transform.position = pan;
  const doc = makeDoc([containerNode(G, 'GROUP'), img, bg()]);
  const { decisions, out } = plan(doc);
  const crop = decisions.find((d) => d.kind === 'crop');
  assert.ok(crop && crop.kind === 'crop' && crop.params.by === 'matte');
  const photo = layerById(out, 'fig:11:2') as FootageLayer;
  const matte = layerById(out, photo.crop?.matteLayer as string) as ShapeLayer;
  assert.equal(matte.name, '» Photo crop');
  assert.equal(matte.role, 'crop');
  assert.equal(matte.helperOf, 'fig:11:2');
  assert.equal(matte.parent, photo.parent, "the crop's parent is the image's parent, never the image");
  assert.deepEqual(photo.matte, { source: matte.id, type: 'ALPHA' });
  assert.equal(JSON.stringify(matte.transform).includes('"keys"'), false, 'the crop does not pan with the image');
  assert.deepEqual(matte.opacity, { k: 100 }, 'the crop is never faded');
  assert.deepEqual(photo.opacity, { k: 50 }, 'the image keeps its opacity (one non-matte layer)');
  assert.equal(decisions.filter((d) => d.kind === 'precomp' && d.target === 'fig:11:2').length, 0);
  const layers = compOfLayer(out, 'fig:11:2').layers;
  assert.equal(
    layers.findIndex((l) => l.id === matte.id) + 1,
    layers.findIndex((l) => l.id === 'fig:11:2'),
  );
  // the matte shares the image's frame-0 transform, so its path is the crop region in image pixels (crop.maskPath), and
  // it lands exactly where the image's own pixels are at frame 0
  const path = (matte.contents[0] as ShapeGroup).items.find((i) => i.kind === 'path');
  assert.ok(path && path.kind === 'path' && 'k' in path.path);
  assert.deepEqual(path.path.k.v[2], [400, 400]);
  for (const corner of [[0, 0], [400, 400], [400, 0]] as [number, number][]) {
    const a = mainPoint(out, matte.id, corner);
    const b = mainPoint(out, 'fig:11:2', corner);
    assert.ok(Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9, `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  }
});

test('image crop by mask on a keyed image reports CROP_MOVES_WITH_LAYER', () => {
  const img = footageNode({ node: '12:1', name: 'Pic', box: [10, 10, 100, 100] }, 'cl:01JBG7QZ7V3M2X9K4N5P6R8FT1', { mode: 'FILL', placement: [0.25, 0, 0, 0.25, 0, 0], by: 'mask' });
  img.transform.rotation = { keys: [{ t: 0, v: 0, easeOut: { x: 0.3, y: 0 } }, { t: 10, v: 20, easeIn: { x: 0.7, y: 1 } }] };
  const { out } = plan(makeDoc([img, bg()]));
  const pic = layerById(out, 'fig:12:1') as FootageLayer;
  assert.equal(pic.crop?.by, 'mask');
  assert.ok(pic.crop?.maskPath, 'the mask path is filled in footage pixels');
  assert.ok(out.report.some((i) => i.code === 'CROP_MOVES_WITH_LAYER' && i.level === 'warn'));
});

// ---------------------------------------------------------------------------------------------------------------- 10.21

test('no-paint rule: unpainted leaves and all-empty groups are skipped; masks, opacity 0, kept and boolean nodes stay', () => {
  const G: NodeSpec = { node: '13:3', name: 'Spacer group', box: [10, 10, 50, 50] };
  const F: NodeSpec = { node: '13:8', name: 'Layout', box: [100, 100, 200, 100] };
  // Figma order bottom up: everything else, then the bare mask and its one consumer at the top of the frame
  const doc = makeDoc([
    rectNode({ node: '13:10', name: 'Consumer', box: [0, 200, 30, 30] }, [fillItem('fig:13:10#fill', RED)]),
    rectNode({ node: '13:2', name: 'Bare mask', box: [0, 190, 50, 50], figma: { isMask: true, maskType: 'ALPHA' } }, []),
    rectNode({ node: '13:1', name: 'Layout rect', box: [0, 0, 10, 10] }, []),
    containerNode(G, 'GROUP'),
    rectNode(child('13:4', 'Empty a', [10, 10, 10, 10], G), []),
    rectNode(child('13:5', 'Empty b', [20, 20, 10, 10], G), []),
    rectNode({ node: '13:6', name: 'Invisible', box: [0, 0, 10, 10], opacity: { k: 0 } }, [fillItem('fig:13:6#fill', RED)]),
    rectNode({ node: '13:7', name: 'Keep me', box: [0, 0, 10, 10] }, []),
    containerNode(F, 'FRAME'),
    rectNode(child('13:9', 'Content', [110, 110, 20, 20], F), [fillItem('fig:13:9#fill', RED)]),
    rootHolder('1:1', 400, 300, []),
  ]);
  const { decisions, out } = plan(doc, { keep: ['Keep me'] });
  const skipped = decisions.filter((d) => d.kind === 'skip').map((d) => d.target);
  assert.deepEqual(skipped.sort(), ['cl:01JBG7QZ7V3M2X9K4N5P6R8SBG', 'fig:13:1', 'fig:13:3', 'fig:13:4', 'fig:13:5'].sort());
  assert.equal(out.report.filter((i) => i.code === 'EMPTY_NODE_SKIPPED').length, 4, 'one line per node');
  assert.ok(out.report.some((i) => i.code === 'FRAME_BG_OMITTED' && i.at === 'cl:01JBG7QZ7V3M2X9K4N5P6R8SBG'), 'the unpainted main frame gets no ■ BG');
  assert.ok(out.report.some((i) => i.code === 'FRAME_BG_OMITTED' && i.at === 'fig:13:8'), 'a fill-less frame gets no bg layer');
  const inv = layerById(out, 'fig:13:6') as ShapeLayer;
  assert.deepEqual((inv.contents[0] as ShapeGroup).transform.opacity, { k: 0 }, 'opacity 0 stays 0, never 100');
  assert.ok(layerById(out, 'fig:13:7'));
  assert.equal(layerById(out, 'fig:13:2').role, 'matte', 'an unpainted mask source is still a matte');
  const g = layerById(out, 'fig:13:8') as ShapeLayer;
  assert.equal(g.name, '▽ Layout');
  assert.equal(g.ae.guide, true);
  // --keep-empty disables the rule
  const keepAll = planIsolation(doc, { ...OPTS, keepEmpty: true } as PlanOptions);
  assert.equal(keepAll.filter((d) => d.kind === 'skip' && d.reason === 'EMPTY_NODE_SKIPPED').length, 0);
});

// ---------------------------------------------------------------------------------------------------------------- 10.22

test('image-filled frame: a bottom footage layer cropped by the frame, non-image fills above it, two-phase asset or placeholder', () => {
  const F: NodeSpec = { node: '14:1', name: 'Banner', box: [20, 20, 200, 100], figma: { cornerRadii: [8, 8, 8, 8], strokeAlign: 'INSIDE' } };
  const image = fillItem('fig:14:1#image', [1, 1, 1]);
  image.origin = { figma: { fileKey: 'PLANTEST', nodeId: '14:1', version: '1', type: 'FRAME', paint: { type: 'IMAGE', imageRef: 'abc', scaleMode: 'FILL' } } };
  const doc = makeDoc([
    containerNode(F, 'FRAME', [strokeItem('fig:14:1#stroke', BLUE, 2), fillItem('fig:14:1#overlay', [0, 0, 0], 30), image]),
    textNode(child('14:2', 'Title', [30, 30, 100, 30], F), 'Sale'),
    bg(),
  ]);
  const decisions = planIsolation(doc, OPTS);
  const ff = decisions.find((d) => d.kind === 'frameFootage');
  assert.ok(ff && ff.kind === 'frameFootage');
  assert.equal(ff.params.asset, undefined, 'phase one: no asset yet');
  assert.ok(ff.params.bgLayer, 'the overlay fill sits above the image');
  // without an asset (the caller's raster failed) the frame still gets its structure on placeholder footage, with a loss line
  const unfilled = applyPlan(doc, decisions);
  assertValid(unfilled, 'frame footage placeholder');
  const ph = unfilled.footage.find((f) => f.name === 'Banner bg');
  assert.equal(ph?.source.kind, 'placeholder');
  assert.ok(unfilled.report.some((i) => i.code === 'IMAGE_RASTERIZED' && i.level === 'loss'));
  // phase two: the caller rasterizes the frame's image fill and records the asset
  const withAsset = structuredClone(doc);
  withAsset.assets.push({ id: 'asset:banner', kind: 'image', path: 'assets/banner.png', sha256: '1'.repeat(64), mime: 'image/png', w: 400, h: 200, exportScale: 2 });
  const filled = decisions.map((d) => (d.kind === 'frameFootage' ? { ...d, params: { ...d.params, asset: 'asset:banner' } } : d));
  const out = applyPlan(withAsset, filled);
  assertValid(out, 'image-filled frame');
  const layers = out.comps[0]?.layers as Layer[];
  const names = layers.map((l) => l.name);
  const footage = layers.find((l) => l.kind === 'footage') as FootageLayer;
  assert.equal(footage.name, '» Banner bg');
  assert.equal(footage.role, 'bg');
  assert.deepEqual(footage.crop?.placement, [0.5, 0, 0, 0.5, 0, 0], 'asset px to frame px');
  // the footage layer's own space is the image's pixel grid; Scale = 100 * pixelScale / exportScale = 50
  assert.deepEqual(footage.transform.scale, { k: [50, 50] });
  assert.deepEqual(footage.transform.anchor, { k: [200, 100] });
  const tl = mainPoint(out, footage.id, [0, 0]);
  const br = mainPoint(out, footage.id, [400, 200]);
  assert.deepEqual([tl, br].map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)), [[20, 20], [220, 120]], 'the raster covers the frame box exactly');
  const item = out.footage.find((f) => f.id === footage.footage);
  assert.equal(item?.source.kind, 'file');
  const matte = layerById(out, footage.crop?.matteLayer as string);
  assert.equal(matte.role, 'crop');
  // order inside the frame's range (top first): stroke, title, overlay fill, crop matte, image
  const at = (n: string): number => names.indexOf(n);
  assert.ok(at('» Banner stroke') < at('Title'));
  assert.ok(at('Title') < at('» Banner fill'));
  assert.ok(at('» Banner fill') < at('» Banner crop'));
  assert.equal(at('» Banner crop') + 1, at('» Banner bg'));
  assert.ok(out.report.some((i) => i.code === 'IMAGE_RASTERIZED' && i.at === 'fig:14:1'));
});

test('image-filled frame with a solid fill below the image rasterizes every fill (no separate bg layer)', () => {
  const F: NodeSpec = { node: '15:1', name: 'Tile', box: [20, 20, 100, 100] };
  const image = fillItem('fig:15:1#image', [1, 1, 1]);
  image.origin = { figma: { fileKey: 'PLANTEST', nodeId: '15:1', version: '1', type: 'FRAME', paint: { type: 'IMAGE', imageRef: 'def', scaleMode: 'FIT' } } };
  const doc = makeDoc([containerNode(F, 'FRAME', [image, fillItem('fig:15:1#under', GREY)]), bg()]);
  const ff = planIsolation(doc, OPTS).find((d) => d.kind === 'frameFootage');
  assert.ok(ff && ff.kind === 'frameFootage');
  assert.equal(ff.params.bgLayer, undefined);
});

// ---------------------------------------------------------------------------------------------------------------- ordering

test('ordering: frame bg at the bottom and frame stroke at the top of the range, children untouched, also when reversed', () => {
  const make = (reversed: boolean): AeirProject => {
    const F: NodeSpec = { node: '16:1', name: 'Row', box: [0, 0, 300, 100], figma: { layoutMode: 'HORIZONTAL', strokeAlign: 'INSIDE', unknownFields: { itemReverseZIndex: reversed } } };
    const kids = ['16:2', '16:3', '16:4'].map((n, k) => rectNode(child(n, `c${k}`, [k * 100, 0, 100, 100], F), [fillItem(`fig:${n}#fill`, RED)]));
    // the importer stacks Figma children[0] at the bottom, or at the top in a reversed frame (10.23)
    const stack = reversed ? kids : [...kids].reverse();
    return makeDoc([containerNode(F, 'FRAME', [strokeItem('fig:16:1#stroke', BLUE, 2), fillItem('fig:16:1#fill', GREY)]), ...stack, bg()]);
  };
  for (const reversed of [false, true]) {
    const { out } = plan(make(reversed));
    const roles = out.comps[0]?.layers.map((l) => `${l.role}:${l.name}`);
    const kids = reversed ? ['content:c0', 'content:c1', 'content:c2'] : ['content:c2', 'content:c1', 'content:c0'];
    assert.deepEqual(roles, ['group:▽ Row', 'framestroke:» Row stroke', ...kids, 'bg:» Row bg', 'bg:■ BG'], `reversed ${reversed}`);
  }
  // a clip precomp keeps its members' stack order
  const F: NodeSpec = { node: '17:1', name: 'Clip', box: [0, 0, 300, 100], figma: { clipsContent: true } };
  const kids = ['17:2', '17:3', '17:4'].map((n, k) => rectNode(child(n, `k${k}`, [k * 100, 0, 100, 100], F), [fillItem(`fig:${n}#fill`, RED)]));
  const { out } = plan(makeDoc([containerNode(F, 'FRAME'), ...kids.reverse(), bg()]));
  const nested = compOfLayer(out, 'fig:17:2');
  assert.deepEqual(
    nested.layers.map((l) => l.name),
    ['k2', 'k1', 'k0'],
  );
});

// ---------------------------------------------------------------------------------------------------------------- 3.2 contract

function richDoc(): AeirProject {
  const F: NodeSpec = { node: '20:1', name: 'Card', box: [20, 20, 200, 120], figma: { clipsContent: true, cornerRadii: [10, 10, 10, 10] } };
  const G: NodeSpec = { node: '20:5', name: 'Badge', box: [240, 20, 100, 60], opacity: { k: 70 } };
  const I: NodeSpec = { node: '20:8', name: 'Button', type: 'INSTANCE', box: [240, 200, 100, 40], figma: { componentId: '9:1' } };
  const J: NodeSpec = { node: '20:10', name: 'Button 2', type: 'INSTANCE', box: [240, 250, 100, 40], figma: { componentId: '9:1' } };
  return makeDoc([
    containerNode(J, 'INSTANCE', [fillItem('fig:20:10#fill', BLUE)]),
    rectNode(child('20:11', 'Label bg', [250, 255, 80, 30], J), [fillItem('fig:20:11#fill', RED)]),
    containerNode(I, 'INSTANCE', [fillItem('fig:20:8#fill', BLUE)]),
    rectNode(child('20:9', 'Label bg', [250, 205, 80, 30], I), [fillItem('fig:20:9#fill', RED)]),
    containerNode(G, 'GROUP'),
    rectNode(child('20:7', 'Star', [290, 30, 40, 40], G), [fillItem('fig:20:7#fill', RED)]),
    rectNode({ ...child('20:6', 'Pill', [240, 20, 100, 60], G), figma: { strokeAlign: 'INSIDE' } }, [strokeItem('fig:20:6#stroke', BLUE, 3), fillItem('fig:20:6#fill', GREY)]),
    containerNode(F, 'FRAME', [strokeItem('fig:20:1#stroke', BLUE, 1), fillItem('fig:20:1#fill', GREY)]),
    rectNode({ ...child('20:4', 'Ring', [30, 30, 80, 80], F), figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:20:4#stroke', BLUE, 2), fillItem('fig:20:4#fill', RED, 50)]),
    rectNode(child('20:3', 'Inside', [120, 30, 50, 50], F), [fillItem('fig:20:3#fill', RED)]),
    rectNode({ ...child('20:2', 'Mask', [20, 20, 150, 80], F), figma: { isMask: true, maskType: 'ALPHA' } }, [fillItem('fig:20:2#fill', RED)]),
    rectNode({ node: '20:12', name: 'Spacer', box: [0, 0, 5, 5] }, []),
    bg(),
  ]);
}

test('idempotence: planning a planned document returns nothing, replaying a plan changes nothing, planning is deterministic', () => {
  const doc = richDoc();
  assertValid(doc, 'rich input');
  const before = JSON.stringify(doc);
  const first = planIsolation(doc, OPTS);
  assert.equal(JSON.stringify(doc), before, 'planIsolation does not change its input');
  assert.deepEqual(planIsolation(doc, OPTS), first, 'deterministic');
  const once = applyPlan(doc, first);
  assertValid(once, 'rich planned');
  assert.equal(once.plan.length, first.length);
  assert.deepEqual(planIsolation(once, OPTS), [], 'plan twice equals plan once');
  assert.deepEqual(applyPlan(once, first), once, 'decisions already in doc.plan are skipped');
  // every stage on the planned document is a no-op
  assert.deepEqual(planIsolation(once, { ...OPTS, stage: 'motion' }), []);
  assert.deepEqual(planIsolation(once, { ...OPTS, stage: 'build' }), []);
  // the decision ids are sha256(kind + target + params)
  for (const d of first) assert.match(d.id, /^[0-9a-f]{64}$/);
  assert.equal(new Set(first.map((d) => d.id)).size, first.length);
});

test('components: identical instances share one CT-on precomp, a differing one gets its own, --components inline keeps guides', () => {
  const doc = richDoc();
  const { decisions, out } = plan(doc);
  const comps = decisions.filter((d) => d.kind === 'precomp' && (d.target === 'fig:20:8' || d.target === 'fig:20:10'));
  assert.deepEqual(
    comps.map((d) => d.reason),
    ['COMPONENT_PRECOMP', 'COMPONENT_PRECOMP'],
  );
  const a = layerById(out, 'fig:20:8') as PrecompLayer;
  const b = layerById(out, 'fig:20:10') as PrecompLayer;
  assert.equal(a.comp, b.comp, 'one shared comp');
  assert.equal(a.ae.collapse, true, 'CT on: nothing forces it off');
  assert.equal(out.comps.filter((c) => c.id === a.comp).length, 1);
  assert.equal(out.comps.find((c) => c.id === a.comp)?.layers.length, 2);
  // a differing instance
  const diff = richDoc();
  const lbl = diff.comps[0]?.layers.find((l) => l.id === 'fig:20:11') as ShapeLayer;
  ((lbl.contents[0] as ShapeGroup).items[1] as { color: { k: number[] } }).color.k = [0, 1, 0];
  const r2 = plan(diff);
  const reasons = r2.decisions.filter((d) => d.kind === 'precomp' && (d.target === 'fig:20:8' || d.target === 'fig:20:10')).map((d) => d.reason);
  assert.deepEqual(reasons.sort(), ['COMPONENT_NOT_SHARED', 'COMPONENT_PRECOMP'], 'the first instance defines the shared comp, the differing one gets its own');
  assert.notEqual((layerById(r2.out, 'fig:20:8') as PrecompLayer).comp, (layerById(r2.out, 'fig:20:10') as PrecompLayer).comp);
  // inline
  const r3 = plan(richDoc(), { components: 'inline' });
  assert.equal(layerById(r3.out, 'fig:20:8').kind, 'shape');
  assert.equal(layerById(r3.out, 'fig:20:8').ae.guide, true);
});

test('stages: build applies only the CT rule on the final IR; motion only isolates, bundles and moves opacity', () => {
  // the Phase 0 fixture is already final: nothing to do at build time
  const planned = applyPlan(richDoc(), planIsolation(richDoc(), OPTS));
  // a motion pass fades the CT-on component precomp: the build forces CT off
  const faded = structuredClone(planned);
  const inst = layerById(faded, 'fig:20:8');
  inst.opacity = { keys: [{ t: 0, v: 100, easeOut: { x: 0.3, y: 0 } }, { t: 20, v: 0, easeIn: { x: 0.7, y: 1 } }] };
  const atBuild = planIsolation(faded, { ...OPTS, stage: 'build' });
  assert.deepEqual(kinds(atBuild), ['ctOff:fig:20:8']);
  assert.equal(atBuild[0]?.reason, 'CT_FORCED_OFF');
  const built = applyPlan(faded, atBuild);
  assert.notEqual(layerById(built, 'fig:20:8').ae.collapse, true);
  assertValid(built, 'after ctOff');
  // motion: an unplanned document only gets the motion kinds
  const raw = richDoc();
  const guide = raw.comps[0]?.layers.find((l) => l.id === 'fig:20:5') as Layer;
  guide.isolate = 'auto';
  const atMotion = planIsolation(raw, { ...OPTS, stage: 'motion' });
  assert.ok(atMotion.every((d) => d.kind === 'precomp' || d.kind === 'ctOff' || d.kind === 'helperBundle' || d.kind === 'groupOpacity'), kinds(atMotion).join(', '));
  assert.ok(atMotion.some((d) => d.kind === 'precomp' && d.target === 'fig:20:5' && d.reason === 'ISOLATE_AUTO'));
  assert.equal(atMotion.filter((d) => d.kind === 'precomp' && d.target === 'fig:20:1').length, 0, 'clip precomps are import-only');
});

test('motion stage: a guide handle faded by a motion script is promoted to a visible isolation precomp', () => {
  // a GROUP that stayed a guide at import
  const G: NodeSpec = { node: '50:1', name: 'Pair', box: [10, 10, 100, 40] };
  const doc = makeDoc([
    containerNode(G, 'GROUP'),
    rectNode(child('50:3', 'R', [60, 10, 50, 40], G), [fillItem('fig:50:3#fill', RED)]),
    rectNode(child('50:2', 'L', [10, 10, 50, 40], G), [fillItem('fig:50:2#fill', BLUE)]),
    bg(),
  ]);
  const imported = applyPlan(doc, planIsolation(doc, OPTS));
  assert.equal(layerById(imported, 'fig:50:1').ae.guide, true);
  const moved = structuredClone(imported);
  layerById(moved, 'fig:50:1').opacity = { keys: [{ t: 0, v: 0, easeOut: { x: 0.3, y: 0 } }, { t: 15, v: 100, easeIn: { x: 0.7, y: 1 } }] };
  const ds = planIsolation(moved, { ...OPTS, stage: 'motion' });
  assert.deepEqual(kinds(ds), ['precomp:fig:50:1']);
  assert.equal(ds[0]?.reason, 'ISOLATE_AUTO');
  const out = applyPlan(moved, ds);
  assertValid(out, 'motion promotion');
  const pl = layerById(out, 'fig:50:1') as PrecompLayer;
  assert.equal(pl.kind, 'precomp');
  assert.equal(pl.ae.enabled, true);
  assert.equal(pl.name, 'Pair');
  assert.ok('keys' in pl.opacity, 'the fade is on the precomp layer');
  assert.deepEqual(planIsolation(out, { ...OPTS, stage: 'motion' }), []);
});

test('stage build on the Phase 0 fixture plans nothing', async () => {
  const { loadPhase0 } = await import('../ir/test-util.ts');
  assert.deepEqual(planIsolation(loadPhase0(), { ...OPTS, stage: 'build' }), []);
  // and at import its keyed card opacity moves to the root group
  const ds = planIsolation(loadPhase0(), OPTS);
  assert.deepEqual(kinds(ds), ['groupOpacity:fig:1:3']);
  assertValid(applyPlan(loadPhase0(), ds), 'phase0 planned');
});

// ---------------------------------------------------------------------------------------------------------------- 10.7 policies

test('`+` combines a vector-only group into one shape layer; `*` rasterizes a node through the two-phase protocol', () => {
  const G: NodeSpec = { node: '30:1', name: '+Icon', box: [10, 10, 60, 60] };
  const H: NodeSpec = { node: '30:4', name: '*Logo', box: [100, 10, 80, 40] };
  const doc = makeDoc([
    containerNode(H, 'GROUP'),
    rectNode(child('30:5', 'L1', [100, 10, 80, 40], H), [fillItem('fig:30:5#fill', RED)]),
    containerNode(G, 'GROUP'),
    rectNode({ ...child('30:3', 'Dot', [40, 40, 30, 30], G), figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:30:3#stroke', BLUE, 2), fillItem('fig:30:3#fill', RED)]),
    rectNode(child('30:2', 'Base', [10, 10, 60, 60], G), [fillItem('fig:30:2#fill', GREY)]),
    bg(),
  ]);
  const decisions = planIsolation(doc, OPTS);
  const raster = decisions.find((d) => d.kind === 'rasterize');
  assert.ok(raster && raster.kind === 'rasterize' && raster.target === 'fig:30:4');
  assert.throws(
    () => applyPlan(doc, decisions),
    (e: unknown) => e instanceof PlanError && e.code === 'PLAN_ASSET_MISSING',
  );
  const withAsset = structuredClone(doc);
  withAsset.assets.push({ id: 'asset:logo', kind: 'image', path: 'assets/logo.png', sha256: '2'.repeat(64), mime: 'image/png', w: 160, h: 80, exportScale: 2 });
  const out = applyPlan(
    withAsset,
    decisions.map((d) => (d.kind === 'rasterize' ? { ...d, params: { ...d.params, assetId: 'asset:logo' } } : d)),
  );
  assertValid(out, 'combined and rasterized');
  const icon = layerById(out, 'fig:30:1') as ShapeLayer;
  assert.equal(icon.kind, 'shape');
  assert.equal(icon.role, 'content');
  assert.throws(() => layerById(out, 'fig:30:2'));
  assert.ok(JSON.stringify(icon.contents).includes('fig:30:3#combined'));
  const logo = layerById(out, 'fig:30:4') as FootageLayer;
  assert.equal(logo.kind, 'footage');
  assert.deepEqual(logo.crop?.placement, [0.5, 0, 0, 0.5, 0, 0]);
  assert.deepEqual(logo.transform.scale, { k: [50, 50] }, 'a 2x export sits at 50 percent');
  assert.deepEqual(mainPoint(out, 'fig:30:4', [160, 80]).map((v) => Math.round(v * 1e6) / 1e6), [180, 50], 'the export covers the node box');
  assert.throws(() => layerById(out, 'fig:30:5'));
});

test('`+` refuses a group whose member has an INSIDE stroke (STROKE_NEEDS_OWN_LAYER); --flatten-plain-groups re-parents children', () => {
  const G: NodeSpec = { node: '31:1', name: '+Box', box: [10, 10, 60, 60] };
  const P: NodeSpec = { node: '31:3', name: 'Plain', box: [100, 100, 50, 50] };
  const doc = makeDoc([
    containerNode(P, 'GROUP'),
    rectNode(child('31:4', 'In plain', [110, 110, 20, 20], P), [fillItem('fig:31:4#fill', RED)]),
    containerNode(G, 'GROUP'),
    rectNode({ ...child('31:2', 'Inner', [10, 10, 60, 60], G), figma: { strokeAlign: 'INSIDE' } }, [strokeItem('fig:31:2#stroke', BLUE, 2), fillItem('fig:31:2#fill', RED)]),
    bg(),
  ]);
  const { decisions, out } = plan(doc, { flattenPlainGroups: true });
  assert.ok(decisions.some((d) => d.kind === 'combine' && d.reason === 'STROKE_NEEDS_OWN_LAYER'));
  assert.equal(layerById(out, 'fig:31:1').ae.guide, true, 'a refused combine stays a guide group');
  assert.ok(out.report.some((i) => i.code === 'STROKE_NEEDS_OWN_LAYER' && i.level === 'warn'));
  assert.ok(decisions.some((d) => d.kind === 'flatten' && d.target === 'fig:31:3'));
  const inPlain = layerById(out, 'fig:31:4');
  assert.equal(inPlain.parent, undefined);
  assert.deepEqual(inPlain.transform.position, { k: [120, 120] });
});

test('an angular gradient fill is rasterized and matted by the fill geometry', () => {
  const g = fillItem('fig:32:1#fill', RED);
  g.origin = { figma: { fileKey: 'PLANTEST', nodeId: '32:1', version: '1', type: 'RECTANGLE', paint: { type: 'GRADIENT_ANGULAR' } } };
  const doc = makeDoc([rectNode({ node: '32:1', name: 'Dial', box: [10, 10, 100, 100] }, [g]), bg()]);
  const decisions = planIsolation(doc, OPTS);
  const r = decisions.find((d) => d.kind === 'rasterize');
  assert.ok(r && r.kind === 'rasterize' && r.reason === 'GRADIENT_RASTERIZED');
  assert.equal(r.params.path.length, 1);
  const withAsset = structuredClone(doc);
  withAsset.assets.push({ id: 'asset:dial', kind: 'image', path: 'assets/dial.png', sha256: '3'.repeat(64), mime: 'image/png', w: 200, h: 200, exportScale: 2 });
  const out = applyPlan(
    withAsset,
    decisions.map((d) => (d.kind === 'rasterize' ? { ...d, params: { ...d.params, assetId: 'asset:dial' } } : d)),
  );
  assertValid(out, 'raster');
  const dial = layerById(out, 'fig:32:1') as FootageLayer;
  assert.equal(dial.kind, 'footage');
  assert.deepEqual(dial.transform.scale, { k: [50, 50] });
  assert.deepEqual(mainPoint(out, 'fig:32:1', [0, 0]), [10, 10]);
  assert.equal(dial.matte?.type, 'ALPHA');
  assert.equal(layerById(out, dial.matte?.source as string).role, 'crop');
});

test('the layer budget refuses above the refuse threshold without force', () => {
  const layers: Layer[] = [];
  for (let k = 0; k < 12; k++) layers.push(rectNode({ node: `40:${k + 1}`, name: `R${k}`, box: [k, k, 5, 5] }, [fillItem(`fig:40:${k + 1}#fill`, RED)]));
  layers.push(bg());
  assert.throws(
    () => planIsolation(makeDoc(layers), { ...OPTS, layerBudget: { warn: 5, combine: 8, refuse: 10 } }),
    (e: unknown) => e instanceof PlanError && e.code === 'LAYER_BUDGET_REFUSED',
  );
  assert.ok(Array.isArray(planIsolation(makeDoc(layers), { ...OPTS, layerBudget: { warn: 5, combine: 8, refuse: 10 }, force: true })));
});

// ---------------------------------------------------------------------------------------------------------------- rebasing

/** A point of a layer's local space in main-comp space, through every precomp layer that holds its comp. */
function mainPoint(doc: AeirProject, id: string, p: [number, number]): [number, number] {
  let comp = compOfLayer(doc, id);
  let layer: Layer | undefined = layerById(doc, id);
  let q = p;
  for (;;) {
    while (layer !== undefined) {
      const t = layer.transform;
      const k = <T,>(a: { k: T } | { keys: { v: T }[] }): T => ('k' in a ? a.k : (a.keys[0] as { v: T }).v);
      const pos = 'separated' in t.position ? ([k(t.position.x), k(t.position.y)] as [number, number]) : k(t.position);
      const m: Mat = fromTransform({ anchor: k(t.anchor), position: pos, scale: k(t.scale), rotation: k(t.rotation) });
      q = applyMat(m, q);
      const pid: string | undefined = layer.parent;
      layer = pid === undefined ? undefined : comp.layers.find((l) => l.id === pid);
    }
    if (comp === doc.comps[0]) return q;
    const holder = doc.comps.flatMap((c) => c.layers).find((l) => l.kind === 'precomp' && l.comp === comp.id);
    assert.ok(holder, `a precomp layer shows ${comp.id}`);
    comp = compOfLayer(doc, holder.id);
    layer = holder;
  }
}

test('rebasing keeps every child where it was in comp space, through rotated clip and isolation precomps', () => {
  const F: NodeSpec = { node: '60:1', name: 'Tilted', box: [100, 50, 120, 80], figma: { clipsContent: true } };
  const G: NodeSpec = { node: '60:4', name: 'Fade', box: [10, 10, 40, 30], opacity: { k: 40 }, parent: { node: '60:1', box: F.box } };
  const frame = containerNode(F, 'FRAME', [fillItem('fig:60:1#fill', GREY)]);
  frame.transform.rotation = { k: 30 };
  const inner = containerNode({ ...G, box: [110, 60, 40, 30] }, 'GROUP');
  inner.transform.rotation = { k: -15 };
  inner.transform.scale = { k: [150, 80] };
  const doc = makeDoc([
    frame,
    rectNode(child('60:2', 'A', [105, 55, 30, 20], F), [fillItem('fig:60:2#fill', RED)]),
    inner,
    rectNode(child('60:5', 'B', [112, 62, 20, 10], { node: '60:4', box: [110, 60, 40, 30] }), [fillItem('fig:60:5#fill', BLUE)]),
    rectNode(child('60:6', 'C', [130, 70, 15, 15], { node: '60:4', box: [110, 60, 40, 30] }), [fillItem('fig:60:6#fill', BLUE)]),
    bg(),
  ]);
  // the frame is rotated, so Figma's boxes are not the chain's; drop them so lint compares nothing it cannot
  for (const l of (doc.comps[0] as AeirProject['comps'][number]).layers) if (l.origin?.figma) l.origin.figma.absoluteBoundingBox = null;
  const probes: [string, [number, number]][] = [
    ['fig:60:2', [0, 0]],
    ['fig:60:2', [30, 20]],
    ['fig:60:5', [0, 0]],
    ['fig:60:5', [20, 10]],
    ['fig:60:6', [15, 15]],
  ];
  const before = probes.map(([id, p]) => mainPoint(doc, id, p));
  const { decisions, out } = plan(doc);
  assert.deepEqual(
    decisions.filter((d) => d.kind === 'precomp' || d.kind === 'clipPrecomp').map((d) => `${d.kind}:${d.target}`),
    ['precomp:fig:60:4', 'clipPrecomp:fig:60:1'],
  );
  const after = probes.map(([id, p]) => mainPoint(out, id, p));
  after.forEach((q, n) => {
    const b = before[n] as [number, number];
    assert.ok(Math.abs(q[0] - b[0]) < 1e-6 && Math.abs(q[1] - b[1]) < 1e-6, `${probes[n]?.[0]}: ${JSON.stringify(b)} -> ${JSON.stringify(q)}`);
  });
});

test('SECTION nodes are fills plus children like a non-clipping frame, never a comp (10.24)', () => {
  const S: NodeSpec = { node: '61:1', name: 'Section', box: [0, 0, 300, 200], figma: { clipsContent: true } };
  const doc = makeDoc([containerNode(S, 'SECTION', [fillItem('fig:61:1#fill', GREY)]), rectNode(child('61:2', 'Inside', [10, 10, 50, 50], S), [fillItem('fig:61:2#fill', RED)]), bg()]);
  const { decisions, out } = plan(doc);
  assert.deepEqual(kinds(decisions.filter((d) => d.kind !== 'helperBundle')), ['framePaints:fig:61:1', 'guide:fig:61:1']);
  assert.equal(out.comps.length, 1);
  assert.equal(layerById(out, 'fig:61:1').name, '▽ Section');
});

test('a background-blur plate stays beside a bundle precomp, re-hung where it rendered (an adjustment layer blurs only its own comp)', () => {
  const node = rectNode({ node: '62:1', name: 'Glass', box: [40, 30, 100, 60], opacity: { k: 50 }, figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:62:1#stroke', BLUE, 2), fillItem('fig:62:1#fill', [1, 1, 1], 40)]);
  node.transform.rotation = { k: 10 };
  if (node.origin?.figma) node.origin.figma.absoluteBoundingBox = null; // rotated: Figma's box is not the unrotated one
  const plate: Layer = {
    kind: 'adjustment',
    id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8PL1',
    name: '» Glass blur',
    role: 'bgblur',
    parent: 'fig:62:1',
    helperOf: 'fig:62:1',
    footage: 'cl:01JBG7QZ7V3M2X9K4N5P6R8SL1',
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label: 6, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [50, 30] }, position: { k: [50, 30] }, scale: { k: [100, 100] }, rotation: { k: 0 } },
    opacity: { k: 100 },
    masks: [],
    effects: [{ kind: 'gaussianBlur', blurriness: { k: 20 }, dimensions: 1, repeatEdge: true }],
    styles: [],
    markers: [],
  };
  const doc = makeDoc([node, plate, bg()]);
  doc.footage.push({ id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8SL1', name: 'blur solid', source: { kind: 'solid', color: [1, 1, 1], width: 100, height: 60 } });
  const { decisions, out } = plan(doc);
  const pc = decisions.find((d) => d.kind === 'precomp' && d.target === 'fig:62:1');
  assert.ok(pc && pc.kind === 'precomp' && pc.reason === 'GROUP_OPACITY_PRECOMP', kinds(decisions).join(', '));
  assert.ok(!pc.params.members.includes(plate.id), 'the plate is not a member');
  const p = layerById(out, plate.id);
  assert.equal(compOfLayer(out, plate.id).id, 'fig:1:1', 'the plate stays in the main comp');
  assert.equal(p.parent, undefined);
  assert.equal(p.helperOf, (out.comps[0]?.layers.find((l) => l.kind === 'precomp') as Layer).id);
  const rot = 'k' in p.transform.rotation ? p.transform.rotation.k : NaN;
  assert.ok(Math.abs(rot - 10) < 1e-9, 'the plate keeps the rotation it rendered at');
  const pos = 'separated' in p.transform.position ? null : 'k' in p.transform.position ? p.transform.position.k : null;
  assert.ok(pos && Math.abs(pos[0] - 90) < 1e-9 && Math.abs(pos[1] - 60) < 1e-9, JSON.stringify(pos));
});

test("a container's own background-blur plate stays in the parent comp when the container is precomposed", () => {
  const F: NodeSpec = { node: '63:1', name: 'Sheet', box: [50, 50, 200, 120], opacity: { k: 80 } };
  const plate: Layer = {
    kind: 'adjustment',
    id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8PL2',
    name: '» Sheet bg blur',
    role: 'bgblur',
    parent: 'fig:63:1',
    helperOf: 'fig:63:1',
    footage: 'cl:01JBG7QZ7V3M2X9K4N5P6R8SL2',
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label: 6, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [100, 60] }, position: { k: [100, 60] }, scale: { k: [100, 100] }, rotation: { k: 0 } },
    opacity: { k: 100 },
    masks: [],
    effects: [{ kind: 'gaussianBlur', blurriness: { k: 30 }, dimensions: 1, repeatEdge: true }],
    styles: [],
    markers: [],
  };
  const doc = makeDoc([
    containerNode(F, 'FRAME', [fillItem('fig:63:1#fill', [1, 1, 1], 60)]),
    rectNode(child('63:2', 'Overflow', [30, 60, 40, 40], F), [fillItem('fig:63:2#fill', RED)]),
    plate,
    bg(),
  ]);
  doc.footage.push({ id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8SL2', name: 'blur solid', source: { kind: 'solid', color: [1, 1, 1], width: 200, height: 120 } });
  const before = mainPoint(doc, plate.id, [0, 0]);
  const { decisions, out } = plan(doc);
  const pc = decisions.find((d) => d.kind === 'precomp' && d.target === 'fig:63:1');
  assert.ok(pc && pc.kind === 'precomp');
  assert.deepEqual(pc.params.offset, [-20, 0], 'the overflowing child widens the precomp');
  assert.equal(compOfLayer(out, plate.id).id, 'fig:1:1');
  const p = layerById(out, plate.id);
  assert.equal(p.parent, 'fig:63:1');
  const after = mainPoint(out, plate.id, [0, 0]);
  assert.ok(Math.abs(after[0] - before[0]) < 1e-9 && Math.abs(after[1] - before[1]) < 1e-9, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  const layers = ids(out);
  assert.ok(layers.indexOf(plate.id) > layers.indexOf('fig:63:1'), 'the plate stays below the precomp layer');
});

test('motion stage: isolating a masked bundle hands its track matte to the precomp layer', () => {
  const doc = makeDoc([
    rectNode({ node: '64:2', name: 'Masked', box: [10, 10, 80, 80], figma: { strokeAlign: 'OUTSIDE' } }, [strokeItem('fig:64:2#stroke', BLUE, 2), fillItem('fig:64:2#fill', RED, 50)]),
    rectNode({ node: '64:1', name: 'Mask', box: [0, 0, 60, 60], figma: { isMask: true, maskType: 'ALPHA' } }, [fillItem('fig:64:1#fill', [0, 0, 0])]),
    bg(),
  ]);
  const imported = applyPlan(doc, planIsolation(doc, OPTS));
  assert.deepEqual(layerById(imported, 'fig:64:2').matte, { source: 'fig:64:1', type: 'ALPHA' });
  const moved = structuredClone(imported);
  const primary = layerById(moved, 'fig:64:2');
  primary.isolate = 'auto';
  primary.opacity = { keys: [{ t: 0, v: 100, easeOut: { x: 0.3, y: 0 } }, { t: 10, v: 0, easeIn: { x: 0.7, y: 1 } }] };
  const ds = planIsolation(moved, { ...OPTS, stage: 'motion' });
  assert.deepEqual(kinds(ds), ['precomp:fig:64:2']);
  const out = applyPlan(moved, ds);
  assertValid(out, 'masked bundle isolated');
  const holder = out.comps[0]?.layers.find((l) => l.kind === 'precomp') as PrecompLayer;
  assert.deepEqual(holder.matte, { source: 'fig:64:1', type: 'ALPHA' }, 'the precomp layer is matted');
  assert.ok('keys' in holder.opacity);
  assert.equal(layerById(out, 'fig:64:2').matte, undefined);
  assert.ok(!out.report.some((i) => i.code === 'MATTE_PRECOMP' && i.level === 'warn'), 'nothing was lost');
});

test('a faded shape with a drop shadow keeps its opacity on the layer (the shadow is not cast from the faded fill)', async () => {
  const { shadowsOwnFill } = await import('./planner.ts');
  const base = { styles: [], effects: [] } as unknown as Parameters<typeof shadowsOwnFill>[0];
  assert.equal(shadowsOwnFill(base), false);
  assert.equal(shadowsOwnFill({ ...base, effects: [{ kind: 'gaussianBlur' }] } as never), false, 'a lone blur is linear');
  assert.equal(shadowsOwnFill({ ...base, effects: [{ kind: 'dropShadow' }] } as never), true);
  assert.equal(shadowsOwnFill({ ...base, styles: [{ group: 'dropShadow/enabled' }] } as never), true);
});

// ---------------------------------------------------------------------------------------------------------------- 10.2

/** A main comp for a clipping top-level frame with rounded corners: radius and smoothing on the comp's origin. */
function roundedRoot(layers: Layer[], radii: [number, number, number, number], smoothing?: number): AeirProject {
  const doc = makeDoc(layers);
  const figma = doc.comps[0]!.origin!.figma!;
  figma.cornerRadii = radii;
  if (smoothing !== undefined) figma.cornerSmoothing = smoothing;
  return doc;
}

test('rootCorners (D2): a rounded clipping root gets one top STENCIL_ALPHA corners layer and a plain ■ BG, idempotently', () => {
  const F: NodeSpec = { node: '30:1', name: 'Inner', box: [50, 40, 200, 100], figma: { clipsContent: true, cornerRadii: [12, 12, 12, 12] } };
  const holder = rootHolder('1:1', 400, 300, [fillItem('fig:1:1#fill', [1, 1, 1])]);
  (holder.contents[0] as ShapeGroup).items[0] = { ...(holder.contents[0] as ShapeGroup).items[0], roundness: { k: 20 } } as ShapeGroup['items'][number];
  const doc = roundedRoot([
    containerNode(F, 'FRAME', [fillItem('fig:30:1#fill', GREY)]),
    rectNode(child('30:2', 'A', [60, 50, 50, 50], F), [fillItem('fig:30:2#fill', RED)]),
    rectNode(child('30:3', 'Banner', [0, 0, 400, 80]), [fillItem('fig:30:3#fill', BLUE)]),
    holder,
  ], [20, 20, 20, 20]);
  const { decisions, out } = plan(doc);
  const rc = decisions.filter((d) => d.kind === 'rootCorners');
  assert.equal(rc.length, 1, kinds(decisions).join(' '));
  const d = rc[0]!;
  assert.ok(d.kind === 'rootCorners');
  assert.equal(d.target, 'fig:1:1');
  assert.equal(d.reason, 'FRAME_CORNERS_STENCIL');
  assert.equal(d.params.bg, holder.id);
  // the outline is the holder's own rounded rectangle, in comp pixels
  const xs = d.params.path.v.map((p) => p[0]);
  const ys = d.params.path.v.map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], [0, 0, 400, 300]);
  assert.ok(!d.params.path.v.some((p) => p[0] === 0 && p[1] === 0), 'no vertex in the corner');

  const main = out.comps[0]!;
  const corners = main.layers[0] as ShapeLayer;
  assert.equal(corners.name, '▨ PlanTest corners');
  assert.equal(corners.blend, 'STENCIL_ALPHA');
  assert.equal(corners.role, 'matte');
  assert.equal(corners.origin?.figma?.cornerClip, true);
  assert.deepEqual([corners.ae.shy, corners.ae.locked, corners.ae.label, corners.ae.guide, corners.ae.enabled], [true, true, 3, false, true]);
  assert.deepEqual(corners.transform.anchor, { k: [200, 150] });
  assert.deepEqual(corners.transform.position, { k: [200, 150] });
  assert.ok(main.layers.every((l) => l.matte === undefined), 'no track mattes');
  // ■ BG keeps its fill, its rectangle loses the rounding, and it stays at the bottom
  const bgOut = main.layers[main.layers.length - 1] as ShapeLayer;
  assert.equal(bgOut.id, holder.id);
  const rect = (bgOut.contents[0] as ShapeGroup).items[0] as { kind: string; roundness?: { k: number } };
  assert.equal(rect.kind, 'rect');
  assert.deepEqual(rect.roundness, { k: 0 });
  assert.ok((bgOut.contents[0] as ShapeGroup).items.some((it) => it.kind === 'fill'));
  // the nested clipping frame keeps its precomp-with-mask construction (10.8) and gets no stencil of its own
  const pl = layerById(out, 'fig:30:1') as PrecompLayer;
  assert.equal(pl.kind, 'precomp');
  assert.equal(pl.masks[0]?.derivedFrom, 'clip');
  const nested = out.comps.find((c) => c.id === pl.comp)!;
  assert.ok(nested.layers.every((l) => l.blend !== 'STENCIL_ALPHA'));
  assert.equal(out.comps.flatMap((c) => c.layers).filter((l) => l.blend === 'STENCIL_ALPHA').length, 1);
  // idempotence: nothing more to plan, and replaying the list changes nothing
  assert.deepEqual(planIsolation(out, OPTS), []);
  assert.deepEqual(applyPlan(out, decisions), out);
  assert.equal(out.report.filter((r) => r.code === 'FRAME_CORNERS_STENCIL').length, 1);
});

test('rootCorners: without a shape ■ BG the outline is shared.squirclePath of the origin radii and smoothing', async () => {
  const { squirclePath } = await import('../shared/squircle.ts');
  const doc = roundedRoot([rectNode(child('31:2', 'Banner', [0, 0, 400, 80]), [fillItem('fig:31:2#fill', BLUE)])], [24, 24, 24, 24], 0.6);
  const { decisions, out } = plan(doc);
  const d = decisions.find((x) => x.kind === 'rootCorners');
  assert.ok(d && d.kind === 'rootCorners');
  assert.equal(d.params.bg, undefined);
  const sq = squirclePath(400, 300, [24, 24, 24, 24], 0.6);
  assert.equal(d.params.path.v.length, sq.v.length);
  d.params.path.v.forEach((p, k) => assert.ok(Math.hypot(p[0] - sq.v[k]![0], p[1] - sq.v[k]![1]) < 1e-5));
  assert.equal(out.comps[0]!.layers[0]!.blend, 'STENCIL_ALPHA');
  assert.deepEqual(planIsolation(out, OPTS), []);
});

test('rootCorners: square or non-clipping roots, and the motion and build stages, get no stencil', () => {
  const content = (): Layer[] => [rectNode(child('32:2', 'Banner', [0, 0, 400, 80]), [fillItem('fig:32:2#fill', BLUE)]), bg()];
  // radius 0
  assert.ok(!plan(roundedRoot(content(), [0, 0, 0, 0], 0.6)).decisions.some((d) => d.kind === 'rootCorners'));
  // not clipping
  const open = roundedRoot(content(), [16, 16, 16, 16]);
  open.comps[0]!.origin!.figma!.clipsContent = false;
  assert.ok(!plan(open).decisions.some((d) => d.kind === 'rootCorners'));
  // motion and build stages never emit it
  const r = roundedRoot(content(), [16, 16, 16, 16]);
  assert.ok(!planIsolation(r, { ...OPTS, stage: 'motion' }).some((d) => d.kind === 'rootCorners'));
  assert.ok(!planIsolation(r, { ...OPTS, stage: 'build' }).some((d) => d.kind === 'rootCorners'));
});
