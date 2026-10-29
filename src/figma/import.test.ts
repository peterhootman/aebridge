// importFigma on the REST fixtures (schema-valid, lint-clean apart from the documented AABB modelling gaps of src/ir/lint.ts,
// a golden snapshot of the smallest fixture), placements under nested rotated groups with every rotation-by-flip case,
// skew baking, the AABB retry, hidden nodes, images, effects, booleans, text placement and fonts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint, validate } from '../ir/index.ts';
import type { AeirProject, FootageLayer, Layer, ShapeItem, ShapeLayer, TextLayer, Vec2 } from '../ir/types.ts';
import { apply, invert, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { FigmaError } from './errors.ts';
import { importFigma } from './import.ts';
import { normalize } from './normalize.ts';
import { ABS, compMatrix, finishScene, FIXTURES, maxDist, node, realPlan, REST_FIXTURES, rot, solid, stubDeps } from './test-util.ts';
import type { FNode } from './types.ts';

const CREATED = '2026-10-28T00:00:00.000Z';
const ASSETS = mkdtempSync(path.join(os.tmpdir(), 'aeb-import-assets-'));

function layers(doc: AeirProject): Layer[] {
  return doc.comps.flatMap((c) => c.layers);
}

function byNode(doc: AeirProject, nodeId: string): Layer {
  const l = layers(doc).find((x) => x.id === `fig:${nodeId}`);
  if (!l) throw new Error(`no layer for ${nodeId}`);
  return l;
}

function compOf(doc: AeirProject, layer: Layer): string {
  return (doc.comps.find((c) => c.layers.includes(layer)) as { id: string }).id;
}

/** Lint AABB errors src/ir/lint.ts reports for geometry its static check does not model (documented in the requests file). */
function explainedAabb(layer: Layer, doc: AeirProject): string | null {
  if (layer.kind === 'text' && (layer.place?.predicted.boxSafetyPx ?? 0) > 0) return 'text box safety extension counted as box height';
  const type = layer.origin?.figma?.type;
  if (type === 'STAR' || type === 'REGULAR_POLYGON') return 'polystar path extents are inside the node box';
  const json = JSON.stringify(layer);
  if (json.includes('ellipse"')) return 'elliptical gradient group: lint unions the AABB of a rotated group';
  if (layer.kind === 'shape' && layer.origin?.figma?.arcData) return 'arc path extents are inside the node box';
  if (doc.report.some((i) => i.code === 'STROKE_BAKED' && i.at === layer.id)) return 'baked stroke outline extends past the node box';
  if (layer.kind === 'shape') {
    const rotation = 'k' in layer.transform.rotation ? layer.transform.rotation.k : 0;
    const skewBaked = rotation === 0 && JSON.stringify(layer.transform.anchor) !== JSON.stringify(layer.transform.position) && (layer.origin?.figma?.cornerRadii ?? []).some((r) => r > 0);
    if ((rotation % 90 !== 0 || skewBaked) && (layer.origin?.figma?.cornerRadii ?? []).some((r) => r > 0)) return 'rotated rounded path: the corners sit inside the rotated size box';
  }
  return null;
}

for (const f of REST_FIXTURES) {
  test(`import ${f} without plan: schema-valid, no importer AABB mismatch, lint errors only the documented AABB gaps`, async () => {
    const scene = normalize(path.join(FIXTURES, f), { fileKey: 'FIXTURE0001' });
    const doc = await importFigma(scene, { created: CREATED, assetDir: ASSETS }, stubDeps());
    assert.deepEqual(validate(doc), []);
    assert.ok(!doc.report.some((i) => i.code === 'AABB_MISMATCH' && i.stage === 'import'), JSON.stringify(doc.report.filter((i) => i.code === 'AABB_MISMATCH').slice(0, 3)));
    assert.ok(doc.report.some((i) => i.code === 'PLAN_SKIPPED'));
    checkLint(doc);
  });
}

function checkLint(doc: AeirProject): void {
  const unexplained: string[] = [];
  for (const it of lint(doc)) {
    if (it.level !== 'error') continue;
    if (it.code === 'AABB_MISMATCH') {
      const m = /comps\/(\d+)\/layers\/(\d+)/.exec(it.at ?? '');
      const layer = m ? doc.comps[Number(m[1])]?.layers[Number(m[2])] : undefined;
      if (layer && explainedAabb(layer, doc) !== null) continue;
      unexplained.push(`${it.at} ${layer?.name} ${JSON.stringify(it.data)}`);
      continue;
    }
    unexplained.push(`${it.code} ${it.at} ${it.message}`);
  }
  assert.deepEqual(unexplained, []);
}

test('every REST fixture imports through the real planner (when src/plan loads) to a schema-valid document', async (t) => {
  const plan = await realPlan();
  if (!plan) {
    t.skip('src/plan is not available');
    return;
  }
  for (const f of REST_FIXTURES) {
    const scene = normalize(path.join(FIXTURES, f), { fileKey: 'FIXTURE0001' });
    const doc = await importFigma(scene, { created: CREATED, assetDir: ASSETS }, stubDeps(plan));
    assert.deepEqual(validate(doc), [], f);
    assert.ok(!doc.report.some((i) => i.code === 'PLAN_FAILED'), `${f}: ${JSON.stringify(doc.report.find((i) => i.code === 'PLAN_FAILED'))}`);
    assert.ok(doc.plan.length > 0, `${f}: no decision applied`);
  }
});

// -------------------------------------------------------------------------------------------------------------- golden

test('golden: fluid_canvas imports byte-identically (stub dependencies, no plan)', async () => {
  const scene = normalize(path.join(FIXTURES, 'fluid_canvas.json'), { fileKey: 'FIXTURE0001' });
  const doc = await importFigma(scene, { created: CREATED, assetDir: ASSETS }, stubDeps());
  // calibration.json belongs to another module: its digest is masked so a calibration edit does not break this golden
  doc.calibration.sha256 = '<calibration.json sha256>';
  const text = JSON.stringify(doc, null, 1) + '\n';
  const golden = fileURLToPath(new URL('./testdata/fluid_canvas.golden.aeir.json', import.meta.url));
  if (process.env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(path.dirname(golden), { recursive: true });
    writeFileSync(golden, text);
  }
  // a deleted golden fails instead of being re-created (UPDATE_GOLDEN=1 writes it on purpose)
  assert.ok(existsSync(golden), `${golden} is missing; run with UPDATE_GOLDEN=1 to create it`);
  assert.equal(text, readFileSync(golden, 'utf8'));
});

test('a re-import produces the same document (deterministic ids)', async () => {
  const scene = normalize(path.join(FIXTURES, 'vlc_nesting2.json'), { fileKey: 'FIXTURE0001' });
  const a = await importFigma(scene, { created: CREATED }, stubDeps());
  const b = await importFigma(scene, { created: CREATED }, stubDeps());
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

// ---------------------------------------------------------------------------------------------------------- transforms

function corners(w: number, h: number): Vec2[] {
  return [[0, 0], [w, 0], [0, h], [w, h]];
}

async function placementCases(pixelScale: 1 | 2): Promise<void> {
  // FRAME root > GROUP (rot 17) > GROUP (rot -30, flipped) > FRAME (rot 5) > 144 rectangles, every rotation x flip
  const rects: FNode[] = [];
  let k = 0;
  for (let deg = -175; deg <= 180; deg += 10) {
    for (const [fx, fy] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      rects.push(node('RECTANGLE', `r${k++}`, 20, 10, rot(deg, (k % 12) * 30, Math.floor(k / 12) * 25, fx, fy), { fills: [solid(1, 0, 0)] }));
    }
  }
  assert.equal(rects.length, 144);
  const frame = node('FRAME', 'inner', 400, 400, rot(5, 10, 20), { children: rects, clipsContent: false });
  const g2 = node('GROUP', 'g2', 400, 400, rot(-30, 40, 30, true, false), { children: [frame] });
  const g1 = node('GROUP', 'g1', 400, 400, rot(17, 100, 50), { children: [g2] });
  const root = node('FRAME', 'Root', 900, 700, rot(0), { children: [g1], fills: [solid(1, 1, 1)] });
  const scene = finishScene(root, [[1, 0, 1000], [0, 1, -200]]);
  const doc = await importFigma(scene, { created: CREATED, pixelScale }, stubDeps());
  assert.ok(!doc.report.some((i) => i.code === 'AABB_MISMATCH'));
  const rootInv = invert(ABS.get(root.id) as Mat2x3);
  const s = pixelScale;
  let worst = 0;
  for (const r of rects) {
    const layer = byNode(doc, r.id);
    const m = compMatrix(doc, compOf(doc, layer), layer);
    const want = multiply([[s, 0, 0], [0, s, 0]], multiply(rootInv, ABS.get(r.id) as Mat2x3));
    const got = corners(20 * s, 10 * s).map((p) => apply(m, p));
    const exp = corners(20, 10).map((p) => apply(want, p));
    worst = Math.max(worst, maxDist(got, exp));
    const sc = (layer.transform.scale as { k: Vec2 }).k;
    assert.ok(Math.abs(Math.abs(sc[0]) - 100) < 1e-6 && Math.abs(Math.abs(sc[1]) - 100) < 1e-6, `scale magnitude ${sc}`);
  }
  assert.ok(worst < 1e-4, `worst corner distance ${worst}`);
}

test('144 rotation-by-flip rectangles under nested rotated and flipped groups land exactly (pixelScale 1)', () => placementCases(1));
test('the same 144 cases at pixelScale 2', () => placementCases(2));

test('a skewed matrix is baked into the vertices (SKEW_BAKED) and still lands exactly', async () => {
  const skew: Mat2x3 = [[1, 0.25, 30], [0.1, 1, 40]];
  const r = node('RECTANGLE', 'skewed', 50, 20, skew, { fills: [solid(0, 0, 1)], cornerRadius: 4, fillGeometry: [{ path: 'M0 4C0 1.79086 1.79086 0 4 0L46 0C48.2091 0 50 1.79086 50 4L50 16C50 18.2091 48.2091 20 46 20L4 20C1.79086 20 0 18.2091 0 16L0 4Z', windingRule: 'NONZERO' }] });
  const root = node('FRAME', 'Root', 200, 200, rot(0), { children: [r] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  assert.ok(doc.report.some((i) => i.code === 'SKEW_BAKED'));
  const layer = byNode(doc, r.id) as ShapeLayer;
  const m = compMatrix(doc, compOf(doc, layer), layer);
  const path0 = ((layer.contents[0] as { items: ShapeItem[] }).items.find((i) => i.kind === 'path') as { path: { k: { v: Vec2[] } } }).path.k.v;
  const want = [[0, 4], [4, 0], [46, 0], [50, 4]].map((p) => apply(skew, p as Vec2));
  const got = path0.slice(0, 4).map((p) => apply(m, p));
  assert.ok(maxDist(got, want) < 1e-4, JSON.stringify({ got, want }));
});

test('the AABB check retries with the container rule on REST and keeps the rule that matches', async () => {
  // a REST payload whose matrices follow the Plugin API's container rule (children of groups relative to the frame)
  const child = node('RECTANGLE', 'c', 10, 10, rot(0, 50, 60), { fills: [solid(0, 1, 0)] });
  const g = node('GROUP', 'g', 100, 100, rot(0, 200, 100), { children: [child] });
  const root = node('FRAME', 'Root', 400, 400, rot(0), { children: [g] });
  const scene = finishScene(root);
  // rewrite the child's box as if its matrix were relative to the frame (container rule)
  child.absoluteBoundingBox = { x: 50, y: 60, width: 10, height: 10 };
  const doc = await importFigma(scene, { created: CREATED }, stubDeps());
  assert.ok(doc.report.some((i) => i.code === 'AABB_RETRY'));
  assert.equal(doc.meta.source.kind === 'figma' && doc.meta.source.transformSpace, 'container');
  assert.ok(!doc.report.some((i) => i.code === 'AABB_MISMATCH' && i.level === 'error'));
  // under the container rule the child sits at (50, 60) in comp space
  const layer = byNode(doc, child.id);
  const m = compMatrix(doc, compOf(doc, layer), layer);
  assert.ok(maxDist([apply(m, [0, 0])], [[50, 60]]) < 1e-6);
});

test('--strict refuses an AABB mismatch above 0.5 px', async () => {
  const child = node('RECTANGLE', 'c', 10, 10, rot(0, 50, 60), { fills: [solid(0, 1, 0)] });
  const root = node('FRAME', 'Root', 400, 400, rot(0), { children: [child] });
  const scene = finishScene(root);
  child.absoluteBoundingBox = { x: 52, y: 60, width: 10, height: 10 };
  await assert.rejects(importFigma(scene, { created: CREATED, strict: true }, stubDeps()), (e: unknown) => e instanceof FigmaError && e.code === 'AABB_MISMATCH');
  const doc = await importFigma(scene, { created: CREATED }, stubDeps());
  const layer = byNode(doc, child.id);
  assert.ok(layer.markers.some((m) => m.comment.startsWith('needs-human: AABB_MISMATCH')));
});

// --------------------------------------------------------------------------------------------------- the planner input

test('containers are role group layers holding their frame geometry and paints; the main frame paints sit on the ■ BG holder', async () => {
  const kid = node('RECTANGLE', 'kid', 10, 10, rot(0, 5, 5), { fills: [solid(0, 0, 0)] });
  const card = node('FRAME', 'Card', 100, 60, rot(0, 20, 20), { children: [kid], fills: [solid(1, 1, 1)], strokes: [solid(0, 0, 0)], strokeWeight: 2, cornerRadius: 8, clipsContent: true });
  const root = node('FRAME', 'Root', 300, 200, rot(0), { children: [card], fills: [solid(0.9, 0.9, 0.9)], strokes: [solid(1, 0, 0)] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const comp = doc.comps[0] as AeirProject['comps'][number];
  const holder = comp.layers[comp.layers.length - 1] as ShapeLayer;
  assert.equal(holder.role, 'bg');
  assert.equal(holder.name, '■ BG');
  assert.equal(holder.origin?.figma?.nodeId, root.id);
  assert.ok(holder.ae.locked);
  const c = byNode(doc, card.id) as ShapeLayer;
  assert.equal(c.role, 'group');
  assert.equal(c.ae.guide, false);
  const items = (c.contents[0] as { items: ShapeItem[] }).items.map((i) => i.kind);
  assert.deepEqual(items, ['rect', 'stroke', 'fill']);
  assert.equal(c.origin?.figma?.clipsContent, true);
  assert.equal(byNode(doc, kid.id).parent, c.id);
  assert.deepEqual(comp.bgColor, [0.9, 0.9, 0.9]);
});

test('hidden nodes are disabled, shy, label 16 with HIDDEN_NODE; --skip-hidden drops them', async () => {
  const kid = node('RECTANGLE', 'kid', 10, 10, rot(0, 5, 5), { fills: [solid(0, 0, 0)] });
  const g = node('GROUP', 'g', 10, 10, rot(0, 5, 5), { children: [kid], visible: false });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [g] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const gl = byNode(doc, g.id);
  const kl = byNode(doc, kid.id);
  assert.equal(gl.ae.enabled, false);
  assert.equal(gl.ae.shy, true);
  assert.equal(gl.ae.label, 16);
  assert.equal(kl.ae.enabled, false);
  assert.ok(doc.report.some((i) => i.code === 'HIDDEN_NODE' && i.at === gl.id));
  const skipped = await importFigma(finishScene(root), { created: CREATED, skipHidden: true }, stubDeps());
  assert.ok(!layers(skipped).some((l) => l.id === gl.id || l.id === kl.id));
});

test('naming: collisions inside a comp get (2), (3); unknown node types are reported', async () => {
  const a = node('RECTANGLE', 'Box', 10, 10, rot(0), { fills: [solid(0, 0, 0)] });
  const b = node('RECTANGLE', 'Box', 10, 10, rot(0, 20, 0), { fills: [solid(0, 0, 0)] });
  const c = node('RECTANGLE', 'Box', 10, 10, rot(0, 40, 0), { fills: [solid(0, 0, 0)] });
  const sticky = node('STICKY', 'note', 10, 10, rot(0, 60, 0));
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [a, b, c, sticky] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  assert.deepEqual([c, b, a].map((x) => byNode(doc, x.id).name), ['Box', 'Box (2)', 'Box (3)']);
  assert.ok(doc.report.some((i) => i.code === 'UNKNOWN_NODE_TYPE'));
});

test('labels by role: shapes 8, text 2, containers 5, BG 16', async () => {
  const r = node('RECTANGLE', 'r', 10, 10, rot(0), { fills: [solid(0, 0, 0)] });
  const t = node('TEXT', 't', 40, 14, rot(0, 0, 20), { characters: 'Hi', fills: [solid(0, 0, 0)], style: { fontFamily: 'Inter', fontStyle: 'Regular', fontWeight: 400, fontSize: 12, lineHeightPx: 14.52, lineHeightUnit: 'INTRINSIC_%', textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP' } });
  const g = node('GROUP', 'g', 40, 40, rot(0), { children: [r, t] });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [g], fills: [solid(1, 1, 1)] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  assert.equal(byNode(doc, r.id).ae.label, 8);
  assert.equal(byNode(doc, t.id).ae.label, 2);
  assert.equal(byNode(doc, g.id).ae.label, 5);
  assert.equal((doc.comps[0]?.layers.find((l) => l.role === 'bg') as Layer).ae.label, 16);
  assert.ok(doc.report.some((i) => i.code === 'FONT_SUBSTITUTED'), 'fonts unavailable: every face is reported substituted');
});

test('origin.figma carries the node facts and parks unknown fields verbatim', async () => {
  const r = node('RECTANGLE', 'r', 10, 10, rot(0), { fills: [solid(0, 0, 0)], constraints: { vertical: 'TOP', horizontal: 'LEFT' }, exportSettings: [] } as Partial<FNode>);
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [r] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const o = byNode(doc, r.id).origin?.figma;
  assert.equal(o?.nodeId, r.id);
  assert.equal(o?.type, 'RECTANGLE');
  assert.deepEqual(o?.unknownFields?.['constraints'], { vertical: 'TOP', horizontal: 'LEFT' });
  assert.ok(o?.url?.includes('node-id='));
  assert.ok(!(byNode(doc, r.id).ae.comment ?? '').startsWith('aeb:'), 'identity tokens are emitter-only');
});

// ----------------------------------------------------------------------------------------------------------- geometry

test('rectangles: equal radii stay parametric; unequal radii bake fillGeometry with a squircle block (SQUIRCLE_BAKED)', async () => {
  const eq = node('RECTANGLE', 'eq', 40, 20, rot(0), { fills: [solid(0, 0, 0)], cornerRadius: 5 });
  const uneq = node('RECTANGLE', 'uneq', 40, 20, rot(0, 50, 0), {
    fills: [solid(0, 0, 0)],
    rectangleCornerRadii: [0, 5, 5, 0],
    fillGeometry: [{ path: 'M0 0L35 0C37.7614 0 40 2.23858 40 5L40 15C40 17.7614 37.7614 20 35 20L0 20L0 0Z', windingRule: 'NONZERO' }],
  });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [eq, uneq] });
  const doc = await importFigma(finishScene(root), { created: CREATED, pixelScale: 2 }, stubDeps());
  const e = (byNode(doc, eq.id) as ShapeLayer).contents[0] as { items: ShapeItem[] };
  const rect = e.items[0] as Extract<ShapeItem, { kind: 'rect' }>;
  assert.equal(rect.kind, 'rect');
  assert.deepEqual(rect.size, { k: [80, 40] });
  assert.deepEqual(rect.roundness, { k: 10 });
  const u = (byNode(doc, uneq.id) as ShapeLayer).contents[0] as { items: ShapeItem[] };
  const p = u.items[0] as Extract<ShapeItem, { kind: 'path' }>;
  assert.equal(p.kind, 'path');
  assert.deepEqual(p.squircle?.cornerRadii, [0, 10, 10, 0]);
  assert.ok(doc.report.some((i) => i.code === 'SQUIRCLE_BAKED'));
  assert.ok(!doc.report.some((i) => i.code === 'SQUIRCLE_MISMATCH'), JSON.stringify(doc.report.filter((i) => i.code === 'SQUIRCLE_MISMATCH')));
});

test('the saturated squircle golden (waha3 0:1355) matches shared.squirclePath', async () => {
  const scene = normalize(path.join(FIXTURES, 'waha3_nodes.json'), { fileKey: 'FIXTURE0001' });
  const doc = await importFigma(scene, { created: CREATED }, stubDeps());
  const layer = byNode(doc, '0:1355');
  assert.ok(doc.report.some((i) => i.code === 'SQUIRCLE_BAKED' && i.at === layer.id));
  assert.ok(!doc.report.some((i) => i.code === 'SQUIRCLE_MISMATCH' && i.at === layer.id));
});

test('booleans: operands with children[0] first, the Merge item last, flattenedPath kept', async () => {
  const a = node('RECTANGLE', 'a', 20, 20, rot(0), { fills: [solid(0, 0, 0)], fillGeometry: [{ path: 'M0 0L20 0L20 20L0 20L0 0Z' }] });
  const b = node('ELLIPSE', 'b', 10, 10, rot(0, 5, 5), { fills: [solid(0, 0, 0)], fillGeometry: [{ path: 'M10 5C10 7.76 7.76 10 5 10C2.24 10 0 7.76 0 5C0 2.24 2.24 0 5 0C7.76 0 10 2.24 10 5Z' }] });
  const bool = node('BOOLEAN_OPERATION', 'cut', 20, 20, rot(0, 10, 10), { booleanOperation: 'SUBTRACT', children: [a, b], fills: [solid(1, 0, 0)], fillGeometry: [{ path: 'M0 0L20 0L20 20L0 20L0 0ZM10 5C7 5 5 7 5 10C5 13 7 15 10 15C13 15 15 13 15 10C15 7 13 5 10 5Z', windingRule: 'EVENODD' }] });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [bool] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const layer = byNode(doc, bool.id) as ShapeLayer;
  const items = (layer.contents[0] as { items: ShapeItem[] }).items;
  assert.deepEqual(items.map((i) => i.kind), ['path', 'path', 'merge', 'fill']);
  assert.equal((items[0] as { name: string }).name, 'a');
  assert.equal((items[2] as { mode: number }).mode, 3);
  assert.ok((layer.origin?.figma?.flattenedPath ?? []).length === 2);
  assert.ok(!layers(doc).some((l) => l.id === `fig:${a.id}`), 'operands are not layers');
});

test('ellipse arcs bake (ARC_BAKED), stars bake (POLYSTAR_BAKED), lines are open paths', async () => {
  const arc = node('ELLIPSE', 'arc', 20, 20, rot(0), { fills: [solid(0, 0, 0)], arcData: { startingAngle: 0, endingAngle: 3.14159, innerRadius: 0.5 }, fillGeometry: [{ path: 'M20 10C20 15.5 15.5 20 10 20L10 15C12.8 15 15 12.8 15 10L20 10Z' }] });
  const star = node('STAR', 'star', 20, 20, rot(0, 30, 0), { fills: [solid(0, 0, 0)], fillGeometry: [{ path: 'M10 0L13 7L20 7L14 12L16 20L10 15L4 20L6 12L0 7L7 7L10 0Z' }] });
  const line = node('LINE', 'line', 50, 0, rot(0, 0, 40), { strokes: [solid(0, 0, 0)], strokeWeight: 2, strokeAlign: 'CENTER' });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [arc, star, line] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  assert.ok(doc.report.some((i) => i.code === 'ARC_BAKED'));
  assert.ok(doc.report.some((i) => i.code === 'POLYSTAR_BAKED'));
  const l = byNode(doc, line.id) as ShapeLayer;
  const p = (l.contents[0] as { items: ShapeItem[] }).items[0] as Extract<ShapeItem, { kind: 'path' }>;
  assert.equal((p.path as { k: { closed: boolean } }).k.closed, false);
});

// --------------------------------------------------------------------------------------------------------------- paints

test('gradients: linear handles times size; an elliptical radial becomes a rotated, scaled group with an inverse path copy', async () => {
  const lin = node('RECTANGLE', 'lin', 100, 50, rot(0), { fills: [{ type: 'GRADIENT_LINEAR', gradientHandlePositions: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }] }] });
  const rad = node('RECTANGLE', 'rad', 100, 50, rot(0, 0, 60), { fills: [{ type: 'GRADIENT_RADIAL', gradientHandlePositions: [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }], gradientStops: [{ position: 0, color: { r: 1, g: 1, b: 1, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } }] }] });
  const root = node('FRAME', 'Root', 200, 200, rot(0), { children: [lin, rad] });
  const doc = await importFigma(finishScene(root), { created: CREATED, pixelScale: 2 }, stubDeps());
  const g = ((byNode(doc, lin.id) as ShapeLayer).contents[0] as { items: ShapeItem[] }).items.find((i) => i.kind === 'gradientFill') as Extract<ShapeItem, { kind: 'gradientFill' }>;
  assert.deepEqual(g.start, { k: [0, 50] });
  assert.deepEqual(g.end, { k: [200, 50] });
  assert.deepEqual(g.stops.alpha.map((s) => s.a), [1, 0.5]);
  const items = ((byNode(doc, rad.id) as ShapeLayer).contents[0] as { items: ShapeItem[] }).items;
  const eg = items.find((i) => i.kind === 'group') as Extract<ShapeItem, { kind: 'group' }>;
  assert.ok(eg, 'the elliptical gradient group');
  assert.deepEqual(eg.transform.scale, { k: [100, 50] });
  assert.deepEqual(eg.transform.anchor, { k: [100, 50] });
});

test('angular gradients on a leaf are fill items carrying the raw paint for the planner rasterize decision', async () => {
  const ang = node('RECTANGLE', 'ang', 40, 40, rot(0), { fills: [{ type: 'GRADIENT_ANGULAR', gradientHandlePositions: [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 1, b: 0, a: 1 } }] }] });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [ang] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const fill = ((byNode(doc, ang.id) as ShapeLayer).contents[0] as { items: ShapeItem[] }).items.find((i) => i.kind === 'fill') as ShapeItem;
  assert.equal((fill.origin?.figma?.paint as { type: string }).type, 'GRADIENT_ANGULAR');
  assert.deepEqual((fill as { color: { k: number[] } }).color.k, [1, 0, 0]);
});

test('an image-only rectangle is a footage layer placed by FILL (cover, centred) with a crop matte for rounded corners', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-img-'));
  // 4x2 PNG header (the importer reads only the IHDR)
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000004000000020806000000', 'hex');
  writeFileSync(path.join(dir, 'ref.png'), Buffer.concat([png, Buffer.alloc(16)]));
  const im = node('RECTANGLE', 'photo', 100, 100, rot(0, 10, 10), { fills: [{ type: 'IMAGE', imageRef: 'ref', scaleMode: 'FILL' }], cornerRadius: 12, fillGeometry: [{ path: 'M0 12C0 5.37 5.37 0 12 0L88 0C94.63 0 100 5.37 100 12L100 88C100 94.63 94.63 100 88 100L12 100C5.37 100 0 94.63 0 88L0 12Z' }] });
  const root = node('FRAME', 'Root', 200, 200, rot(0), { children: [im] });
  const scene = finishScene(root);
  scene.images = { ref: path.join(dir, 'ref.png') };
  const doc = await importFigma(scene, { created: CREATED }, stubDeps());
  const f = byNode(doc, im.id) as FootageLayer;
  assert.equal(f.kind, 'footage');
  assert.equal(f.crop?.mode, 'FILL');
  assert.equal(f.crop?.by, 'matte');
  const matte = layers(doc).find((l) => l.id === f.crop?.matteLayer) as ShapeLayer;
  assert.equal(matte.role, 'crop');
  assert.equal(matte.helperOf, f.id);
  assert.equal(matte.parent, f.parent);
  assert.deepEqual(f.matte, { source: matte.id, type: 'ALPHA' });
  // a 4x2 image covering a 100x100 node: scale 50, centred, the left and right quarters cropped
  const m = compMatrix(doc, compOf(doc, f), f);
  const tl = apply(m, [0, 0]);
  const br = apply(m, [4, 2]);
  assert.ok(maxDist([tl, br], [[10 - 50, 10], [10 + 150, 110]]) < 1e-6, JSON.stringify([tl, br]));
  assert.equal(doc.footage.find((x) => x.id === f.footage)?.source.kind, 'file');
});

test('effects: drop shadow direction, distance and softness; layer blur and inner shadow at the measured 26.5 multipliers', async () => {
  const r = node('RECTANGLE', 'r', 10, 10, rot(0), {
    fills: [solid(0, 0, 0)],
    effects: [
      { type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 0 },
      { type: 'LAYER_BLUR', visible: true, radius: 3 },
      { type: 'INNER_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 2, y: 2 }, radius: 4, spread: 1 },
      { type: 'NOISE', visible: true },
    ],
  });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [r] });
  const doc = await importFigma(finishScene(root), { created: CREATED, pixelScale: 2 }, stubDeps());
  const l = byNode(doc, r.id);
  const ds = l.effects.find((e) => e.kind === 'dropShadow') as Extract<AeirProject['comps'][number]['layers'][number]['effects'][number], { kind: 'dropShadow' }>;
  assert.deepEqual(ds.direction, { k: 180 });
  assert.deepEqual(ds.distance, { k: 8 });
  // P10 (p13): softness 2.15 x radius, layer blur 1.53 x radius, inner-shadow style size 1 x radius, at pixel scale 2
  assert.deepEqual(ds.softness, { k: 34.4 });
  assert.deepEqual(ds.opacity, { k: 0.25 });
  const blur = l.effects.find((e) => e.kind === 'gaussianBlur') as { blurriness: { k: number } };
  assert.equal(blur.blurriness.k, 9.18);
  assert.equal(l.styles[0]?.kind, 'innerShadow');
  assert.equal((l.styles[0] as { size: number }).size, 8);
  assert.deepEqual(doc.calibration.assumed, []);
  assert.ok(!doc.report.some((i) => i.code === 'CALIBRATION_DEFAULT'));
  assert.ok(doc.report.some((i) => i.code === 'EFFECT_DROPPED'));
});

test('effects: a drop shadow with a positive spread becomes the Drop Shadow layer style; a negative spread is a loss', async () => {
  const r = node('RECTANGLE', 'r', 10, 10, rot(0), {
    fills: [solid(0, 0, 0)],
    effects: [{ type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 0, y: 8 }, radius: 8, spread: 6 }],
  });
  const e = node('RECTANGLE', 'e', 10, 10, rot(0), {
    fills: [solid(0, 0, 0)],
    effects: [{ type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 0, y: 8 }, radius: 8, spread: -2 }],
  });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [r, e] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const l = byNode(doc, r.id);
  assert.equal(l.effects.length, 0);
  // p13: size = 8 x 0.99 + 6 = 13.92, spread = 6 / 13.92 = 43.1%, angle 90 (light from the top casts (0, +8))
  assert.deepEqual(l.styles, [{ kind: 'dropShadow', color: [0, 0, 0], opacity: 0.5, angle: 90, distance: 8, size: 13.92, spread: 43.103448 }]);
  assert.ok(doc.report.some((i) => i.code === 'SHADOW_SPREAD_STYLE' && i.at === l.id));
  const m = byNode(doc, e.id);
  assert.equal(m.effects[0]?.kind, 'dropShadow');
  assert.ok(doc.report.some((i) => i.code === 'SHADOW_SPREAD_DROPPED' && i.at === m.id));
});

test('effects: an AE layer has one Drop Shadow style and one Inner Shadow style; the other shadows are reported, not overwritten', async () => {
  const sh = (y: number, radius: number, spread: number) => ({ type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.3 }, offset: { x: 0, y }, radius, spread });
  const inner = (radius: number) => ({ type: 'INNER_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.2 }, offset: { x: 0, y: 2 }, radius, spread: 0 });
  const card = node('RECTANGLE', 'Card', 100, 60, rot(0, 20, 20), { fills: [solid(1, 1, 1)], effects: [sh(1, 2, 1), sh(8, 16, 4), inner(4), inner(8)] } as never);
  const root = node('FRAME', 'Root', 200, 200, rot(0), { children: [card] } as never);
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const l = byNode(doc, card.id);
  // the larger spread (4) takes the style; the other is the Drop Shadow effect, its spread reported as dropped
  assert.deepEqual(l.styles.map((st) => st.kind), ['dropShadow', 'innerShadow']);
  assert.equal((l.styles[0] as { size: number }).size, Math.round((16 * 0.99 + 4) * 1e6) / 1e6);
  assert.equal((l.styles[1] as { size: number }).size, 4);
  assert.equal(l.effects.filter((e) => e.kind === 'dropShadow').length, 1);
  const dropped = doc.report.find((i) => i.code === 'SHADOW_SPREAD_DROPPED' && i.at === l.id);
  assert.ok(dropped && /one Drop Shadow style/.test(dropped.message), JSON.stringify(dropped));
  assert.deepEqual((dropped.data as { styleTakenBy: number }).styleTakenBy, 2);
  assert.ok(doc.report.some((i) => i.code === 'EFFECT_DROPPED' && i.at === l.id && /one Inner Shadow style/.test(i.message)));
});

// ----------------------------------------------------------------------------------------------------------------- text

test('text: box text anchors on the first baseline at the justification point; point text keeps anchor [0, 0]', async () => {
  const style = { fontFamily: 'Inter', fontStyle: 'Regular', fontWeight: 400, fontSize: 100, lineHeightPx: 121, lineHeightUnit: 'INTRINSIC_%', textAlignVertical: 'TOP' };
  const box = node('TEXT', 'box', 300, 121, rot(0, 10, 20), { characters: 'H', fills: [solid(0, 0, 0)], style: { ...style, textAutoResize: 'HEIGHT', textAlignHorizontal: 'CENTER' } });
  const pt = node('TEXT', 'pt', 80, 121, rot(0, 10, 200), { characters: 'H', fills: [solid(0, 0, 0)], style: { ...style, textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: 'LEFT' } });
  const root = node('FRAME', 'Root', 400, 400, rot(0), { children: [box, pt] });
  const doc = await importFigma(finishScene(root), { created: CREATED, noBoxSafety: true }, stubDeps());
  const b = byNode(doc, box.id) as TextLayer;
  // Inter hhea (followup-3): first baseline = roundHalfUp((121 - (96.875 + 24.121)) / 2 + 96.875) = 97 (measured 124.27 + 72.73 - 100)
  assert.equal(b.place?.predicted.firstBaselineFromTop, 97);
  assert.deepEqual(b.place?.target.baseline, [10 + 150, 20 + 97]);
  assert.deepEqual((b.transform.position as { k: Vec2 }).k, [160, 117]);
  assert.deepEqual((b.transform.anchor as { k: Vec2 }).k, [0, -60.5 + 97]);
  const doc0 = 'k' in b.doc ? b.doc.k : null;
  assert.equal(doc0?.justification, 2);
  assert.deepEqual(doc0?.box?.size, [300, 121]);
  const p = byNode(doc, pt.id) as TextLayer;
  assert.deepEqual((p.transform.anchor as { k: Vec2 }).k, [0, 0]);
  assert.deepEqual((p.transform.position as { k: Vec2 }).k, [10, 297]);
  assert.equal('k' in p.doc ? p.doc.k.box : 'keyed', undefined);
});

// The 20 measured first baselines of research followup-3 (figma_fit.mjs): [family, tag, nodeHeight, boxTop, inkY, inkH, L].
const MEASURED: [string, string, number, number, number, number, number | null][] = [
  ['Inter', 'auto', 121, 100, 124.2727279663086, 72.7272720336914, null], ['Inter', '200px', 200, 620, 683.272705078125, 72.727294921875, 200], ['Inter', '100px', 100, 1140, 1153.272705078125, 72.727294921875, 100], ['Inter', '150%', 150, 1660, 1698.272705078125, 72.727294921875, 150],
  ['Roboto', 'auto', 117, 100, 121.90625, 71.09375, null], ['Roboto', '200px', 200, 620, 682.90625, 71.09375, 200], ['Roboto', '100px', 100, 1140, 1152.90625, 71.09375, 100], ['Roboto', '150%', 150, 1660, 1697.90625, 71.09375, 150],
  ['Open Sans', 'auto', 136, 100, 135.61328125, 71.38671875, null], ['Open Sans', '200px', 200, 620, 687.61328125, 71.38671875, 200], ['Open Sans', '100px', 100, 1140, 1157.61328125, 71.38671875, 100], ['Open Sans', '150%', 150, 1660, 1702.61328125, 71.38671875, 150],
  ['Playfair Display', 'auto', 133, 100, 137.1999969482422, 70.80000305175781, null], ['Playfair Display', '200px', 200, 620, 691.2000122070312, 70.79998779296875, 200], ['Playfair Display', '100px', 100, 1140, 1161.199951171875, 70.800048828125, 100], ['Playfair Display', '150%', 150, 1660, 1706.199951171875, 70.800048828125, 150],
  ['Pacifico', 'auto', 176, 100, 143.29998779296875, 88.40000915527344, null], ['Pacifico', '200px', 200, 620, 675.2999877929688, 88.4000244140625, 200], ['Pacifico', '100px', 100, 1140, 1145.300048828125, 88.39990234375, 100], ['Pacifico', '150%', 150, 1660, 1690.300048828125, 88.39990234375, 150],
];
// hhea per 100 px and the 'H' yMin correction (figma_fit.mjs)
const METRICS: Record<string, { asc: number; desc: number; hymin: number }> = {
  Inter: { asc: 96.875, desc: 24.121, hymin: 0 },
  Roboto: { asc: 92.773, desc: 24.414, hymin: 0 },
  'Open Sans': { asc: 106.885, desc: 29.297, hymin: 0 },
  'Playfair Display': { asc: 108.2, desc: 25.1, hymin: 0 },
  Pacifico: { asc: 130.3, desc: 45.3, hymin: -0.7 },
};

function measuredNode(row: (typeof MEASURED)[number]): FNode {
  const [family, tag, h, , , , L] = row;
  const style: Record<string, unknown> = { fontFamily: family, fontStyle: 'Regular', fontWeight: 400, fontSize: 100, textAutoResize: 'HEIGHT', textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP' };
  if (tag === 'auto') {
    style['lineHeightUnit'] = 'INTRINSIC_%';
    style['lineHeightPx'] = h;
  } else if (tag.endsWith('%')) {
    style['lineHeightUnit'] = 'FONT_SIZE_%';
    style['lineHeightPercentFontSize'] = 150;
    style['lineHeightPx'] = L;
  } else {
    style['lineHeightUnit'] = 'PIXELS';
    style['lineHeightPx'] = L;
  }
  return node('TEXT', `${family} ${tag}`, 300, h, rot(0), { characters: 'H', fills: [solid(0, 0, 0)], style });
}

test('the 20 measured Figma first baselines (followup-3) are reproduced by the half-leading model the importer applies', async () => {
  const misses: string[] = [];
  for (const row of MEASURED) {
    const [family, tag, , top, y, hh] = row;
    const m = METRICS[family] as { asc: number; desc: number; hymin: number };
    const observed = y + hh - top + m.hymin;
    const n = measuredNode(row);
    const root = node('FRAME', 'Root', 400, 400, rot(0), { children: [n] });
    // the fonts module is injected with the measured hhea metrics of the family (what figmaBaselines reads from the file)
    const deps = stubDeps({
      match: () => ({ file: `${family}.ttf`, faceIndex: 0, psName: family.replace(/\s/g, '') + '-Regular', stage: 'ps', candidates: [], metrics: { upm: 100, asc: m.asc, desc: m.desc, lineGap: 0, capHeight: 70, xHeight: 50 } }),
      figmaBaselines: (nd, font) => {
        const L = Math.floor((nd.style?.lineHeightPx ?? 0) + 0.5);
        const asc = font?.metrics.asc ?? 0;
        const desc = font?.metrics.desc ?? 0;
        return { L, firstBaseline: Math.floor((L - (asc + desc)) / 2 + asc + 0.5), lines: 1 };
      },
    });
    const doc = await importFigma(finishScene(root), { created: CREATED, noBoxSafety: true }, deps);
    const t = byNode(doc, n.id) as TextLayer;
    const got = t.place?.predicted.firstBaselineFromTop as number;
    if (Math.abs(got - observed) > 0.05) misses.push(`${family} ${tag}: ${got} vs ${observed.toFixed(3)}`);
  }
  assert.deepEqual(misses, []);
});

test('the Inter and Roboto rows through the real fonts.figmaBaselines (vendored fallback faces), when src/fonts loads', async (t) => {
  let fonts: Record<string, unknown>;
  try {
    fonts = (await import(new URL('../fonts/index.ts', import.meta.url).href)) as Record<string, unknown>;
  } catch {
    t.skip('src/fonts is not available');
    return;
  }
  const figmaBaselines = fonts['figmaBaselines'] as NonNullable<Parameters<typeof stubDeps>[0]>['figmaBaselines'];
  const fallback = fonts['fallback'] as NonNullable<Parameters<typeof stubDeps>[0]>['fallback'];
  const misses: string[] = [];
  for (const row of MEASURED.filter((r) => r[0] === 'Inter' || r[0] === 'Roboto')) {
    const [family, tag, , top, y, hh] = row;
    const observed = y + hh - top;
    const n = measuredNode(row);
    const root = node('FRAME', 'Root', 400, 400, rot(0), { children: [n] });
    const deps = stubDeps({ ...(figmaBaselines ? { figmaBaselines } : {}), ...(fallback ? { fallback } : {}) });
    const doc = await importFigma(finishScene(root), { created: CREATED, noBoxSafety: true }, deps);
    const got = (byNode(doc, n.id) as TextLayer).place?.predicted.firstBaselineFromTop as number;
    if (Math.abs(got - observed) > 0.05) misses.push(`${family} ${tag}: ${got} vs ${observed.toFixed(3)}`);
  }
  assert.deepEqual(misses, []);
});

test('text strings: paragraphs to \\r, soft breaks to U+0003, LOWER applied, UPPER as caps, astral replaced, runs re-indexed', async () => {
  const style = { fontFamily: 'Inter', fontStyle: 'Regular', fontWeight: 400, fontSize: 10, lineHeightPx: 12, lineHeightUnit: 'PIXELS', textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP', textCase: 'UPPER' };
  const n = node('TEXT', 't', 100, 36, rot(0), {
    characters: 'ab\ncd e\u{1F600}fg',
    fills: [solid(0, 0, 0)],
    style,
    characterStyleOverrides: [0, 0, 0, 1, 1, 0, 0, 0, 0, 2, 2],
    styleOverrideTable: { '1': { textCase: 'LOWER', fontWeight: 700, fontStyle: 'Bold' }, '2': { fills: [solid(1, 0, 0)] } },
  });
  const root = node('FRAME', 'Root', 200, 200, rot(0), { children: [n] });
  const doc = await importFigma(finishScene(root), { created: CREATED }, stubDeps());
  const d = (byNode(doc, n.id) as TextLayer).doc;
  const td = 'k' in d ? d.k : null;
  assert.equal(td?.text, 'ab\rcd\u0003e�fg');
  assert.equal(td?.caps, 'ALL');
  assert.ok(doc.report.some((i) => i.code === 'TEXT_ASTRAL_REPLACED'));
  const bold = td?.runs.find((r) => r.font !== undefined);
  assert.deepEqual([bold?.start, bold?.end], [3, 5]);
  const red = td?.runs.find((r) => r.fill !== undefined);
  assert.deepEqual([red?.start, red?.end], [8, 10]);
  assert.equal(doc.fonts.length, 2);
});

// ----------------------------------------------------------------------------------------------- the committed MCP dumps

test('the research MCP dump (test/fixtures/figma/mcp/root) imports exactly: every layer lands on its absoluteTransform', async (t) => {
  const dir = fileURLToPath(new URL('../../test/fixtures/figma/mcp/root/', import.meta.url));
  if (!existsSync(path.join(dir, 'nodes-1.json'))) return t.skip('the root dump is not committed');
  const scene = normalize(dir, { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-mcp-img-')) });
  for (const pixelScale of [1, 2] as const) {
    const doc = await importFigma(scene, { created: CREATED, pixelScale }, stubDeps());
    assert.deepEqual(validate(doc), []);
    checkLint(doc);
    const nodes = new Map<string, FNode>();
    const visit = (n: FNode): void => {
      nodes.set(n.id, n);
      for (const c of n.children ?? []) visit(c);
    };
    for (const r of scene.nodes as unknown as FNode[]) visit(r);
    const root = (scene.nodes as unknown as FNode[])[0] as FNode;
    const rootInv = invert(root.absoluteTransform as Mat2x3);
    let worst = 0;
    let checked = 0;
    for (const l of layers(doc)) {
      const n = nodes.get((l.origin?.figma?.nodeId ?? '') as string);
      if (!n || l.id !== `fig:${n.id}` || l.kind !== 'shape' || !n.size || n.id === root.id) continue;
      const m = compMatrix(doc, compOf(doc, l), l);
      const want = multiply([[pixelScale, 0, 0], [0, pixelScale, 0]], multiply(rootInv, n.absoluteTransform as Mat2x3));
      worst = Math.max(worst, maxDist(corners(n.size.x * pixelScale, n.size.y * pixelScale).map((p) => apply(m, p)), corners(n.size.x, n.size.y).map((p) => apply(want, p))));
      checked++;
    }
    assert.ok(checked >= 10, `checked ${checked}`);
    assert.ok(worst < 1e-3, `worst ${worst} at scale ${pixelScale}`);
  }
});

test('the two-phase rasterize protocol: an angular gradient becomes a local raster plate with exportScale (real plan and raster)', async (t) => {
  const plan = await realPlan();
  let rasterizePaint: NonNullable<Parameters<typeof stubDeps>[0]>['rasterizePaint'];
  try {
    const m = (await import(new URL('../raster/index.ts', import.meta.url).href)) as Record<string, unknown>;
    rasterizePaint = m['rasterizePaint'] as typeof rasterizePaint;
  } catch {
    rasterizePaint = undefined;
  }
  if (!plan || !rasterizePaint) return t.skip('src/plan or src/raster is not available');
  const ang = node('RECTANGLE', 'ang', 40, 20, rot(0, 10, 10), { fills: [{ type: 'GRADIENT_ANGULAR', gradientHandlePositions: [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] }], cornerRadius: 4 });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [ang], fills: [solid(1, 1, 1)] });
  const assetDir = mkdtempSync(path.join(os.tmpdir(), 'aeb-raster-'));
  const doc = await importFigma(finishScene(root), { created: CREATED, pixelScale: 2, assetDir }, stubDeps({ ...plan, rasterizePaint }));
  assert.deepEqual(validate(doc), []);
  assert.ok(doc.plan.some((d) => d.kind === 'rasterize' && d.target === `fig:${ang.id}` && d.params.assetId !== undefined), JSON.stringify(doc.plan.map((d) => d.kind)));
  const asset = doc.assets.find((a) => a.mime === 'image/png') as AeirProject['assets'][number];
  assert.ok(asset && existsSync(asset.path), 'the PNG is on disk');
  assert.equal(asset.exportScale, 4);
  assert.ok(layers(doc).some((l) => l.kind === 'footage'), 'a footage plate replaced or joined the shape');
});
