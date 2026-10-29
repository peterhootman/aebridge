// Stroke constructions (construction (a) of section 2, rule 10.11). The importer writes strokes at the Figma weight with
// origin.figma.strokeAlign; the planner builds the construction. These tests run the import through the real planner (skipped
// when src/plan does not load) and check what reaches the IR, plus the importer's own mask-set synthesis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, BezierPath, Layer, ShapeItem, ShapeLayer } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { parsePath } from './geometry.ts';
import { importFigma } from './import.ts';
import { insideMasks, outsideMasks } from './stroke.ts';
import { finishScene, node, realPlan, rot, solid, stubDeps } from './test-util.ts';
import type { FNode } from './types.ts';

const CREATED = '2026-10-28T00:00:00.000Z';
const RING = 'M0 20C0 8.954 8.954 0 20 0C31.046 0 40 8.954 40 20C40 31.046 31.046 40 20 40C8.954 40 0 31.046 0 20ZM10 20C10 25.523 14.477 30 20 30C25.523 30 30 25.523 30 20C30 14.477 25.523 10 20 10C14.477 10 10 14.477 10 20Z';

function strokeWidths(items: ShapeItem[]): number[] {
  const out: number[] = [];
  for (const it of items) {
    if (it.kind === 'group') out.push(...strokeWidths(it.items));
    else if (it.kind === 'stroke' || it.kind === 'gradientStroke') out.push((it.width as { k: number }).k);
  }
  return out;
}

function kinds(items: ShapeItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.kind === 'group') out.push(...kinds(it.items));
    else out.push(it.kind);
  }
  return out;
}

async function imported(children: FNode[], withPlan: boolean, pixelScale: 1 | 2 = 1): Promise<AeirProject | null> {
  const plan = withPlan ? await realPlan() : null;
  if (withPlan && !plan) return null;
  const root = node('FRAME', 'Root', 300, 300, rot(0), { children, fills: [solid(1, 1, 1)] });
  return importFigma(finishScene(root), { created: CREATED, pixelScale }, stubDeps(plan ?? {}));
}

function layer(doc: AeirProject, id: string): Layer {
  return doc.comps.flatMap((c) => c.layers).find((l) => l.id === `fig:${id}`) as Layer;
}

test('importer output: strokes at the Figma weight (times pixelScale), strokeAlign in origin, strokes listed above fills', async () => {
  const r = node('RECTANGLE', 'r', 40, 20, rot(0, 10, 10), { fills: [solid(0, 0, 1)], strokes: [solid(0, 0, 0)], strokeWeight: 3, strokeAlign: 'INSIDE', strokeCap: 'ROUND', strokeJoin: 'BEVEL', strokeDashes: [4, 2] });
  const doc = (await imported([r], false, 2)) as AeirProject;
  const l = layer(doc, r.id) as ShapeLayer;
  assert.equal(l.origin?.figma?.strokeAlign, 'INSIDE');
  assert.deepEqual(kinds(l.contents), ['rect', 'stroke', 'fill']);
  const s = (l.contents[0] as { items: ShapeItem[] }).items[1] as Extract<ShapeItem, { kind: 'stroke' }>;
  assert.deepEqual(s.width, { k: 6 });
  assert.equal(s.cap, 2);
  assert.equal(s.join, 3);
  assert.deepEqual(s.dashes, [{ dash: { k: 8 }, gap: { k: 4 } }]);
  assert.ok(Math.abs(s.miterLimit - 4) < 0.01, `miter ${s.miterLimit}`);
});

test('INSIDE: a 2x stroke clipped by a same-layer mask set from the fill geometry', async (t) => {
  const r = node('RECTANGLE', 'r', 40, 20, rot(0, 10, 10), { fills: [solid(0, 0, 1)], strokes: [solid(0, 0, 0)], strokeWeight: 3, strokeAlign: 'INSIDE' });
  const doc = await imported([r], true);
  if (!doc) return t.skip('src/plan is not available');
  const l = layer(doc, r.id) as ShapeLayer;
  assert.equal(l.origin?.figma?.strokeTrick, 'mask');
  assert.deepEqual(strokeWidths(l.contents), [6]);
  assert.ok(l.masks.length >= 1 && l.masks.every((m) => m.derivedFrom === 'fillGeometry'));
  assert.equal(l.masks[0]?.mode, 'ADD');
  assert.deepEqual(validate(doc), []);
  assert.ok(!lint(doc).some((i) => i.code === 'IR_MASK_MODES'));
});

test('OUTSIDE on an opaque NORMAL fill: fill above a 2x stroke (coverInner)', async (t) => {
  const r = node('RECTANGLE', 'r', 40, 20, rot(0, 10, 10), { fills: [solid(0, 0, 1)], strokes: [solid(0, 0, 0)], strokeWeight: 2, strokeAlign: 'OUTSIDE' });
  const doc = await imported([r], true);
  if (!doc) return t.skip('src/plan is not available');
  const l = layer(doc, r.id) as ShapeLayer;
  assert.equal(l.origin?.figma?.strokeTrick, 'coverInner');
  assert.deepEqual(kinds(l.contents), ['rect', 'fill', 'stroke']);
  assert.deepEqual(strokeWidths(l.contents), [4]);
});

test('OUTSIDE on a translucent fill: a stroke-only helper with the complement masks; a ring keeps both edges', async (t) => {
  const ring = node('VECTOR', 'ring', 40, 40, rot(0, 50, 50), { fills: [solid(0, 0, 1, 0.5)], strokes: [solid(0, 0, 0)], strokeWeight: 2, strokeAlign: 'OUTSIDE', fillGeometry: [{ path: RING, windingRule: 'EVENODD' }] });
  const doc = await imported([ring], true);
  if (!doc) return t.skip('src/plan is not available');
  const all = doc.comps.flatMap((c) => c.layers);
  const helper = all.find((l) => l.helperOf === `fig:${ring.id}` && l.role === 'stroke') as ShapeLayer;
  assert.ok(helper, 'the stroke helper');
  assert.equal(helper.origin?.figma?.strokeTrick, 'helper');
  assert.deepEqual(helper.masks.map((m) => [m.mode, m.inverted]), [['ADD', true], ['ADD', false]]);
  assert.deepEqual(strokeWidths(helper.contents), [4]);
  assert.ok(!lint(doc).some((i) => i.code === 'IR_MASK_MODES'));
});

test('CENTER stays plain; an INSIDE stroke on an open path is drawn centred', async (t) => {
  const c = node('RECTANGLE', 'c', 40, 20, rot(0), { fills: [solid(0, 0, 1)], strokes: [solid(0, 0, 0)], strokeWeight: 2, strokeAlign: 'CENTER' });
  const line = node('VECTOR', 'open', 40, 0, rot(0, 0, 100), { strokes: [solid(0, 0, 0)], strokeWeight: 2, strokeAlign: 'INSIDE', fillGeometry: [], aebVectorPaths: [{ path: 'M0 0L40 0', windingRule: 'NONE' }] });
  const doc = await imported([c, line], true);
  if (!doc) return t.skip('src/plan is not available');
  assert.deepEqual(strokeWidths((layer(doc, c.id) as ShapeLayer).contents), [2]);
  assert.deepEqual(strokeWidths((layer(doc, line.id) as ShapeLayer).contents), [2]);
  assert.equal((layer(doc, line.id) as ShapeLayer).masks.length, 0);
});

test('per-side stroke weights become a border helper of filled bands', async (t) => {
  const r = node('RECTANGLE', 'r', 40, 20, rot(0), { fills: [solid(1, 1, 1)], strokes: [solid(0, 0, 0)], strokeWeight: 1, strokeAlign: 'INSIDE', individualStrokeWeights: { top: 1, right: 0, bottom: 4, left: 0 } });
  const doc = await imported([r], true);
  if (!doc) return t.skip('src/plan is not available');
  const helper = doc.comps.flatMap((c) => c.layers).find((l) => l.helperOf === `fig:${r.id}` && l.role === 'stroke') as ShapeLayer;
  assert.ok(helper, 'the border helper');
  assert.equal(layer(doc, r.id).origin?.figma?.strokeTrick, 'perSide');
});

test('a frame stroke becomes a top framestroke helper above the frame children', async (t) => {
  const kid = node('RECTANGLE', 'kid', 10, 10, rot(0, 5, 5), { fills: [solid(0, 0, 0)] });
  const card = node('FRAME', 'Card', 100, 60, rot(0, 20, 20), { children: [kid], fills: [solid(1, 1, 1)], strokes: [solid(1, 0, 0)], strokeWeight: 2, strokeAlign: 'INSIDE' });
  const doc = await imported([card], true);
  if (!doc) return t.skip('src/plan is not available');
  const comp = doc.comps.find((c) => c.layers.some((l) => l.role === 'framestroke')) as AeirProject['comps'][number];
  assert.ok(comp, 'a framestroke layer exists');
  const idx = (pred: (l: Layer) => boolean): number => comp.layers.findIndex(pred);
  assert.ok(idx((l) => l.role === 'framestroke') < idx((l) => l.id === `fig:${kid.id}`), 'the frame stroke is above the child');
});

// ----------------------------------------------------------------------------------------------- mask synthesis (importer)

test('insideMasks: EVENODD ring is outer ADD then hole SUBTRACT; ambiguous overlap returns null', () => {
  const ring = parsePath(RING);
  const m = insideMasks('L', ring, 2, 'clip') as NonNullable<ReturnType<typeof insideMasks>>;
  assert.deepEqual(m.map((x) => x.mode), ['ADD', 'SUBTRACT']);
  assert.ok(m.every((x) => x.derivedFrom === 'fillGeometry'));
  // the mask paths are the identical vertex lists of the shape (masks live in the shape's own space, measured p12)
  assert.deepEqual((m[0]?.path as { k: BezierPath }).k.v, (ring[0] as BezierPath).v);
  const overlap = [...parsePath('M0 0L20 0L20 20L0 20Z'), ...parsePath('M10 10L30 10L30 30L10 30Z')];
  assert.equal(insideMasks('L', overlap, 1, 'clip'), null);
});

test('insideMasks NONZERO: a hole wound against its container is SUBTRACT, one wound with it is ADD', () => {
  const outer = parsePath('M0 0L40 0L40 40L0 40Z');
  const against = parsePath('M10 10L10 30L30 30L30 10Z');
  const along = parsePath('M10 10L30 10L30 30L10 30Z');
  assert.deepEqual(insideMasks('L', [...outer, ...against], 1, 'c')?.map((x) => x.mode), ['ADD', 'SUBTRACT']);
  assert.deepEqual(insideMasks('L', [...outer, ...along], 1, 'c')?.map((x) => x.mode), ['ADD', 'ADD']);
});

test('outsideMasks: outermost ADD inverted, holes ADD', () => {
  assert.deepEqual(outsideMasks('L', parsePath(RING), 'c').map((x) => [x.mode, x.inverted]), [['ADD', true], ['ADD', false]]);
});
