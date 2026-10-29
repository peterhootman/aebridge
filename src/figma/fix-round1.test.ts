// Phase 1 fix round 1: the corner matte of a rounded clipping root, the depth guard, the layer budget warn, and an import
// whose plan fails never leaving a buildable document behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lint, validate } from '../ir/index.ts';
import type { FigmaScene } from '../ir/types.ts';
import { run, tempDir } from '../cli/test-util.ts';
import { FigmaError } from './errors.ts';
import { importFigma, MAX_FIGMA_DEPTH } from './import.ts';
import { finishScene, node, realPlan, rot, solid, stubDeps } from './test-util.ts';
import type { FNode } from './types.ts';

test('a clipping root with rounded corners: one shared corner matte clips every main-comp layer it should', async () => {
  const plan = await realPlan();
  assert.ok(plan, 'src/plan loads');
  const banner = node('RECTANGLE', 'Banner', 300, 80, rot(0, -20, -10), { fills: [solid(0.2, 0.4, 0.9)] });
  const dot = node('ELLIPSE', 'Dot', 40, 40, rot(0, 250, 150), { fills: [solid(1, 0, 0)] });
  const card = node('FRAME', 'Card', 280, 200, rot(0), { fills: [solid(1, 1, 1)], clipsContent: true, cornerRadius: 24, rectangleCornerRadii: [24, 24, 24, 24], children: [banner, dot] } as Partial<FNode>);
  const doc = await importFigma(finishScene(card), {}, stubDeps(plan));
  assert.deepEqual(validate(doc, 'import'), []);
  assert.deepEqual(lint(doc, 'ae', { stage: 'validate' }).filter((i) => i.level === 'error'), []);
  const main = doc.comps[0]!;
  const matte = main.layers.find((l) => l.origin?.figma?.cornerClip === true);
  assert.ok(matte && matte.role === 'matte' && matte.name.startsWith('▨ '), JSON.stringify(main.layers.map((l) => [l.name, l.role])));
  for (const l of main.layers) {
    if (l === matte) continue;
    if (l.role === 'bg' || l.ae.guide) assert.equal(l.matte, undefined, `${l.name} keeps no matte`);
    else assert.equal(l.matte?.source, matte.id, `${l.name} is clipped by the corners`);
  }
  // the matte sits above every consumer
  const mi = main.layers.indexOf(matte);
  for (const l of main.layers) if (l.matte?.source === matte.id) assert.ok(main.layers.indexOf(l) > mi);
  assert.ok(doc.report.some((r) => r.code === 'FRAME_CORNERS_MATTE'));
  assert.ok(!doc.report.some((r) => r.code === 'FRAME_CORNERS_UNCLIPPED'));
});

test('a scene nested deeper than MAX_FIGMA_DEPTH is refused with FIGMA_TOO_DEEP instead of overflowing the stack', async () => {
  let inner: FNode = node('RECTANGLE', 'Leaf', 10, 10, rot(0), { fills: [solid(0, 0, 0)] });
  for (let i = 0; i < MAX_FIGMA_DEPTH + 5; i++) inner = node('GROUP', `G${i}`, 10, 10, rot(0), { children: [inner] } as Partial<FNode>);
  const root = node('FRAME', 'Deep', 100, 100, rot(0), { children: [inner] } as Partial<FNode>);
  const scene: FigmaScene = { aebScene: 1, fileKey: 'TESTFILE0001', version: '1', access: 'rest', transformSpace: 'parent', nodes: [root] as unknown as FigmaScene['nodes'], images: {} };
  await assert.rejects(importFigma(scene, {}, stubDeps()), (e: unknown) => e instanceof FigmaError && e.code === 'FIGMA_TOO_DEEP');
});

function flatFrame(n: number): FNode {
  const kids = Array.from({ length: n }, (_, i) => node('RECTANGLE', `R${i}`, 4, 4, rot(0, (i % 40) * 5, Math.floor(i / 40) * 5), { fills: [solid(0.1, 0.2, 0.3)] }));
  return node('FRAME', 'Many', 200, 200, rot(0), { fills: [solid(1, 1, 1)], children: kids } as Partial<FNode>);
}

test('a comp above the warn budget reports LAYER_BUDGET_WARN with the predicted build time', async () => {
  const plan = await realPlan();
  assert.ok(plan);
  const doc = await importFigma(finishScene(flatFrame(170)), {}, stubDeps(plan));
  const w = doc.report.find((r) => r.code === 'LAYER_BUDGET_WARN');
  assert.ok(w && w.level === 'warn' && /s to build/.test(w.message), JSON.stringify(doc.report.map((r) => r.code)));
});

test('an import whose plan fails (LAYER_BUDGET_REFUSED) writes no IR at -o, and build refuses the .failed document', async () => {
  const dir = tempDir('aeb-planfail-');
  const scene = finishScene(flatFrame(1100));
  writeFileSync(path.join(dir, 'scene.json'), JSON.stringify({ name: 'f', lastModified: '', version: '1', nodes: { [scene.nodes[0]!.id]: { document: scene.nodes[0] } } }));
  const imp = await run(['import', 'figma', 'scene.json', '--source', 'rest', '-o', 'work/many.aeir.json'], dir);
  assert.equal(imp.code, 1, imp.stdout + imp.stderr);
  assert.match(imp.stdout + imp.stderr, /PLAN_FAILED/);
  assert.equal(existsSync(path.join(dir, 'work', 'many.aeir.json')), false);
  assert.ok(existsSync(path.join(dir, 'work', 'many.failed.aeir.json')));
  const b = await run(['build', 'ae', 'work/many.failed.aeir.json', '-o', 'handoff/many-01', '--json'], dir);
  assert.notEqual(b.code, 0);
  assert.match(b.stdout, /BUILD_UNPLANNED/);
  assert.match(readFileSync(path.join(dir, 'work', 'report.json'), 'utf8'), /PLAN_FAILED/);
});

test('rotated fixed-size text: the line count and first baseline do not change with the rotation', async () => {
  const { multiply, apply } = await import('../shared/matrix.ts');
  const { boxOf } = await import('./aabb.ts');
  const out: number[][] = [];
  for (const deg of [0, 30, 60, 90]) {
    const t = node('TEXT', 'T', 120, 60, rot(deg, 150, 100), {
      fills: [solid(0, 0, 0)],
      characters: 'Hi',
      style: { fontFamily: 'Inter', fontPostScriptName: 'Inter-Regular', fontWeight: 400, fontSize: 16, textAlignHorizontal: 'CENTER', textAlignVertical: 'CENTER', letterSpacing: 0, lineHeightPx: 19.36, lineHeightUnit: 'INTRINSIC_%', textAutoResize: 'NONE' },
    } as Partial<FNode>);
    const frame = node('FRAME', 'F', 300, 200, rot(0), { clipsContent: true, children: [t] } as Partial<FNode>);
    const scene = finishScene(frame);
    // one centred line of ink (96 x 12) rotated with the node: the axis-aligned render bounds grow with the angle
    const abs = multiply([[1, 0, 0], [0, 1, 0]], t.relativeTransform as never) as never;
    const ink = ([[12, 24], [108, 24], [108, 36], [12, 36]] as [number, number][]).map((p) => apply(abs, p));
    const xs = ink.map((p) => p[0]);
    const ys = ink.map((p) => p[1]);
    t.absoluteRenderBounds = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    t.absoluteBoundingBox = boxOf(abs, 120, 60);
    const doc = await importFigma(scene, {}, stubDeps());
    const layer = doc.comps.flatMap((c) => c.layers).find((l) => l.kind === 'text') as { place: { predicted: { lineCount: number; firstBaselineFromTop: number } } };
    out.push([layer.place.predicted.lineCount, layer.place.predicted.firstBaselineFromTop]);
  }
  for (const o of out) assert.deepEqual(o, out[0], JSON.stringify(out));
  assert.equal(out[0]?.[0], 1);
});

test('--fallback svg: a node of an unbuildable type is requested as an svg op and built from its SVG export', async () => {
  const { cpSync, readdirSync, mkdtempSync } = await import('node:fs');
  const os = await import('node:os');
  const { nextStep, recordReply } = await import('./mcp.ts');
  const { normalize } = await import('./normalize.ts');
  const { importSvg, SVG_DEFAULTS } = await import('../svg/index.ts');
  const root = path.resolve(import.meta.dirname, '..', '..', 'test', 'fixtures', 'figma', 'mcp', 'root');
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), 'aeb-svgfb-')), 'root');
  cpSync(root, dir, { recursive: true });
  // pretend the plain vector 1:4 is a FigJam STICKY the importer cannot build
  const file = readdirSync(dir).find((f) => f.startsWith('nodes-') && readFileSync(path.join(dir, f), 'utf8').includes('"1:4"')) as string;
  const reply = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  for (const n of reply.nodes) if (n.id === '1:4') n.type = 'STICKY';
  writeFileSync(path.join(dir, file), JSON.stringify(reply));
  const without = nextStep(dir, { imageCacheDir: null });
  assert.equal(without.op, 'complete', 'without --fallback svg nothing more is asked');
  const step = nextStep(dir, { imageCacheDir: null, svgFallback: true });
  assert.equal(step.op, 'svg');
  assert.deepEqual(step.op === 'svg' ? step.ids : [], ['1:4']);
  const planHash = JSON.parse(readFileSync(path.join(dir, 'plan.json'), 'utf8')).planHash;
  const svg = '<svg width="40" height="20" viewBox="0 0 40 20" fill="none" xmlns="http://www.w3.org/2000/svg"><rect id="sticky" width="40" height="20" fill="#FFCC00"/></svg>';
  recordReply(dir, { aebDump: 1, extractor: reply.extractor, fileKey: reply.fileKey, planHash, warnings: [], op: 'svg', ids: ['1:4'], svgs: [{ id: '1:4', svg }] });
  assert.equal(nextStep(dir, { imageCacheDir: null, svgFallback: true }).op, 'complete');
  const scene = normalize(dir, { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) });
  assert.equal(scene.svgs?.['1:4'], svg);
  const plain = await importFigma(scene, {}, stubDeps());
  assert.ok(plain.report.some((r) => r.code === 'UNKNOWN_NODE_TYPE' && r.at === 'fig:1:4'));
  const doc = await importFigma(scene, { fallback: 'svg' }, stubDeps({ importSvg: (t, o) => importSvg(t, { ...SVG_DEFAULTS, ...(o.name ? { name: o.name } : {}) }) }));
  assert.ok(doc.report.some((r) => r.code === 'SVG_IMPORT_FALLBACK' && r.at === 'fig:1:4'), JSON.stringify(doc.report.map((r) => r.code)));
  const holder = doc.comps[0]!.layers.find((l) => l.id === 'fig:1:4');
  assert.ok(holder && holder.role === 'group');
  const kids = doc.comps[0]!.layers.filter((l) => l.parent === 'fig:1:4');
  assert.ok(kids.length >= 1 && kids.every((k) => k.id.startsWith('svg:')), JSON.stringify(kids.map((k) => k.id)));
  assert.deepEqual(validate(doc, 'import'), []);
});

test('radialAxes: conjugate handles of a rotated radial gradient on a 300 x 100 node give the true principal axes', async () => {
  const { radialAxes } = await import('./paint.ts');
  // normalized handles of a circle-in-the-unit-square gradient rotated 30 degrees, scaled by the node size
  const r = (30 * Math.PI) / 180;
  const u: [number, number] = [0.5 * Math.cos(r) * 300, 0.5 * Math.sin(r) * 100];
  const v: [number, number] = [-0.5 * Math.sin(r) * 300, 0.5 * Math.cos(r) * 100];
  const { rx, ry, theta } = radialAxes(u, v);
  // every point c + M (cos phi, sin phi) of Figma's ellipse has value 1 in the group's frame: |diag(1/rx, 1/ry) R(-theta) p| = 1
  for (let k = 0; k < 12; k++) {
    const phi = (k * Math.PI) / 6;
    const p = [u[0] * Math.cos(phi) + v[0] * Math.sin(phi), u[1] * Math.cos(phi) + v[1] * Math.sin(phi)];
    const x = Math.cos(-theta) * p[0]! - Math.sin(-theta) * p[1]!;
    const y = Math.sin(-theta) * p[0]! + Math.cos(-theta) * p[1]!;
    assert.ok(Math.abs(Math.hypot(x / rx, y / ry) - 1) < 1e-9, `phi ${phi}`);
  }
  // perpendicular handles keep their lengths
  const p = radialAxes([100, 0], [0, 40]);
  assert.ok(Math.abs(p.rx - 100) < 1e-9 && Math.abs(p.ry - 40) < 1e-9 && Math.abs(p.theta) < 1e-9);
});
