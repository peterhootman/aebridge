// Phase 1 closeout triage (docs/dev-notes/phase1-triage.md): the open, stroke-only subpaths an MCP dump parks in
// unknown.vectorPathsNone come back into the VECTOR reconciliation, and a shared component comp takes the main
// component's name from a REST components map when the COMPONENT node is not in the scene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { FigmaScene, Layer, PrecompLayer, ShapeItem } from '../ir/types.ts';
import { importFigma } from './import.ts';
import { normalize } from './normalize.ts';
import { finishScene, node, realPlan, rot, solid, stubDeps } from './test-util.ts';
import type { FNode } from './types.ts';

const MCP = path.join(import.meta.dirname, '..', '..', 'test', 'fixtures', 'figma', 'mcp');

function sceneNode(scene: FigmaScene, id: string): FNode | undefined {
  let hit: FNode | undefined;
  const walk = (n: FNode): void => {
    if (n.id === id) hit = n;
    for (const c of (n.children ?? []) as FNode[]) walk(c);
  };
  for (const r of scene.nodes as unknown as FNode[]) walk(r);
  return hit;
}

function kinds(items: ShapeItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    out.push(it.kind);
    if (it.kind === 'group') out.push(...kinds(it.items));
  }
  return out;
}

test('vectorPaths NONE: the parked open subpaths return with winding NONE and the arrow imports as an editable stroke', async () => {
  const scene = normalize(path.join(MCP, 'ui-card'));
  const arrow = sceneNode(scene, '6:8');
  assert.ok(arrow, 'the Back Arrow (6:8) is in the scene');
  assert.deepEqual(
    (arrow.aebVectorPaths as { path: string; windingRule?: string }[]).map((g) => g.windingRule),
    ['NONE'],
    'the open subpath the extractor parked in unknown.vectorPathsNone',
  );
  const doc = await importFigma(scene, {}, stubDeps((await realPlan()) ?? {}));
  const layer = doc.comps.flatMap((c) => c.layers).find((l: Layer) => l.origin?.figma?.nodeId === '6:8');
  assert.ok(layer && layer.kind === 'shape', 'the arrow is a shape layer');
  const k = kinds(layer.contents);
  assert.ok(k.includes('stroke') && !k.includes('fill'), `a stroked open path, not the baked outline: ${k.join(', ')}`);
  assert.equal(layer.origin?.figma?.geometryBaked, undefined, 'no strokeGeometry bake');
  assert.ok(!doc.report.some((i) => i.code === 'STROKE_BAKED' && i.at === layer.id), 'no STROKE_BAKED line for the arrow');
});

test('shared component comps take the main component name from the REST components map', async () => {
  const instance = (x: number): FNode =>
    node('INSTANCE', 'Chip Instance', 40, 20, rot(0, x, 10), {
      componentId: '5:1',
      clipsContent: false,
      opacity: 1,
      children: [node('RECTANGLE', 'Chip Bg', 40, 20, rot(0), { fills: [solid(0.2, 0.4, 0.8)] })],
    } as Partial<FNode>);
  const frame = node('FRAME', 'Card', 200, 60, rot(0), { fills: [solid(1, 1, 1)], clipsContent: true, children: [instance(10), instance(100)] } as Partial<FNode>);
  finishScene(frame);
  const payload = { name: 'f', nodes: { [frame.id]: { document: frame, components: { '5:1': { key: 'abc', name: 'Chip / Default', description: '' } } } } };
  const scene = normalize(payload, { fileKey: 'TRIAGE' });
  const doc = await importFigma(scene, {}, stubDeps((await realPlan()) ?? {}));
  const holders = doc.comps.flatMap((c) => c.layers).filter((l): l is PrecompLayer => l.kind === 'precomp' && l.origin?.figma?.componentId === '5:1');
  assert.equal(holders.length, 2, 'both instances are precomp layers');
  assert.equal(holders[0]?.comp, holders[1]?.comp, 'identical instances share one comp');
  const shared = doc.comps.find((c) => c.id === holders[0]?.comp);
  assert.equal(shared?.name, 'Chip / Default', 'named after the main component, not the first instance');
});
