// The Phase 2 scene and the committed example (docs/dev-notes/phase2-contracts.md section 5): the fixture is what its generator
// produces, passes validate and lint, holds what every line of the section 7 example addresses, and the motion-stage planner
// promotes its two faded guide handles exactly once. Nothing here needs src/motion to exist yet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { lint, validate } from '../../src/ir/index.ts';
import type { AeirProject, BezierPath, Layer, PathItem, PrecompLayer, ShapeGroup, ShapeLayer } from '../../src/ir/types.ts';
import { applyPlan, planIsolation } from '../../src/plan/index.ts';
import { bounds, compileAe, toComp } from '../../src/shared/index.ts';
import { buildMotionExample, FIXTURE_PATH, sameFixture } from '../fixtures/ir/build-motion-example.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
const doc = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as AeirProject;
const home = doc.comps[0] as AeirProject['comps'][number];
const byName = (name: string): Layer => {
  const hit = home.layers.filter((l) => (l.figmaName ?? l.name) === name);
  assert.equal(hit.length, 1, `${name}: ${hit.length} matches`);
  return hit[0] as Layer;
};
const childrenOf = (id: string): Layer[] => home.layers.filter((l) => l.parent === id && l.helperOf === undefined);
const pathOf = (name: string): BezierPath => {
  const item = ((byName(name) as ShapeLayer).contents[0] as ShapeGroup).items.find((i) => i.kind === 'path') as PathItem;
  return (item.path as { k: BezierPath }).k;
};
const signedArea = (p: BezierPath): number => p.v.reduce((s, a, i) => {
  const b = p.v[(i + 1) % p.v.length] as [number, number];
  return s + a[0] * b[1] - b[0] * a[1];
}, 0);

test('the committed fixture is what the generator produces, calibration hash aside', async () => {
  assert.ok(sameFixture(doc, await buildMotionExample()), 'run test/fixtures/ir/build-motion-example.ts');
});

test('the fixture passes the schema and lint with no errors', () => {
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(lint(doc, 'ae').filter((i) => i.level === 'error'), []);
});

test('the example is section 7 verbatim, and the .js copy is the same bytes', () => {
  const spec = readFileSync(path.join(REPO, 'docs', 'ARCHITECTURE.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const start = spec.indexOf('```ts', spec.indexOf('## 7. The Claude authoring API'));
  const block = spec.slice(start + 1, spec.indexOf('```', start + 1)).join('\n') + '\n';
  const read = (f: string): string => readFileSync(path.join(REPO, 'test', 'motion', f), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(read('example.ts'), block);
  assert.equal(read('example.js'), block);
});

test('comp Home is 30 fps and longer than the example, so comp.duration cuts it', () => {
  assert.equal(home.name, 'Home');
  assert.equal(home.fps, 30);
  assert.ok(home.durationFrames > 60);
});

test('Card is a guide with bg and stroke helpers, two text layers and a four-item List in Figma child order', () => {
  const card = byName('Card');
  assert.equal(card.ae.guide, true);
  const helpers = home.layers.filter((l) => l.helperOf === card.id);
  assert.deepEqual(helpers.map((l) => l.role).sort(), ['bg', 'framestroke']);
  const list = byName('List');
  assert.equal(list.parent, card.id);
  // Figma child order is the AE stack bottom-up
  assert.deepEqual(childrenOf(list.id).reverse().map((l) => l.name), ['Item 1', 'Item 2', 'Item 3', 'Item 4']);
  assert.deepEqual(childrenOf(card.id).filter((l) => l.kind === 'text').map((l) => l.name).sort(), ['Card price', 'Card title']);
});

test('the Spinner dot is keyed once round the ring, so the example\'s time remap shows on a frame, and rests where the design has it', () => {
  const spinner = doc.comps.find((c) => c.name === 'Spinner') as AeirProject['comps'][number];
  const dot = spinner.layers.find((l) => l.name === 'Spinner dot') as Layer;
  const rotation = dot.transform.rotation as { keys: { t: number; v: number }[] };
  assert.deepEqual(rotation.keys.map((k) => [k.t, k.v]), [[0, 0], [30, 360]], 'the range timeRemap.keys([[0, 0], [60, 30]]) plays');
  assert.deepEqual((dot.transform.position as { k: number[] }).k, [20, 20], 'it turns on the ring\'s center');
  assert.deepEqual(toComp(doc, spinner.id, dot.id, (dot.transform.position as { k: [number, number] }).k), [20, 20]);
  const b = bounds(doc, spinner.id, dot.id, { space: 'comp', at: 0 });
  assert.deepEqual([b.x, b.y, b.width, b.height], [16, 2, 8, 8], 'the node of the Figma tree, at rest');
});

test('the Figma id, the ellipse, the spinner precomp with its nested comp and the two-layer Header are there', () => {
  assert.equal(byName('Hero').id, 'fig:12:50');
  assert.equal(byName('Fab').kind, 'shape');
  const spinner = byName('Spinner') as PrecompLayer;
  assert.equal(spinner.kind, 'precomp');
  assert.ok((doc.comps.find((c) => c.id === spinner.comp)?.layers.length ?? 0) >= 2);
  const header = byName('Header');
  assert.equal(header.ae.guide, true);
  assert.ok(childrenOf(header.id).length >= 2);
});

test('Menu and Close are one closed contour each, 12 and 8 vertices, wound the same way, Close hidden', () => {
  const menu = pathOf('Menu');
  const close = pathOf('Close');
  assert.equal(menu.v.length, 12);
  assert.equal(close.v.length, 8);
  assert.ok(menu.closed && close.closed);
  assert.ok(Math.sign(signedArea(menu)) === Math.sign(signedArea(close)) && signedArea(menu) !== 0);
  assert.equal(byName('Close').ae.enabled, false);
});

test('the motion-stage planner promotes the faded Card and Header once and a second pass finds nothing', () => {
  const faded = structuredClone(doc);
  const comp = faded.comps[0] as AeirProject['comps'][number];
  const opacity = { keys: [{ t: 0, v: 100 }, { t: 30, v: 0 }], owner: 'motion' as const };
  for (const n of ['Card', 'Header']) (comp.layers.find((l) => l.figmaName === n) as Layer).opacity = structuredClone(opacity);
  const opts = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'motion' } as const;
  const decisions = planIsolation(faded, opts);
  assert.deepEqual(decisions.map((d) => [d.kind, d.target, d.reason]).sort(), [['precomp', 'fig:12:10', 'ISOLATE_AUTO'], ['precomp', 'fig:12:30', 'ISOLATE_AUTO']]);
  const after = applyPlan(faded, decisions);
  assert.deepEqual(lint(compileAe(after), 'ae').filter((i) => i.level === 'error'), []);
  assert.deepEqual(planIsolation(after, opts), []);
});
