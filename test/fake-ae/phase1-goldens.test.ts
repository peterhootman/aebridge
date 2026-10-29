// The Phase 1 fake-AE goldens of ARCHITECTURE 12.2: small Figma scenes imported with the real planner, built with the
// real runtime (runtime/dist), run in the fake at 26.5x89 and pinned by their call log. Each case also asserts the planner
// decision it exists for and that the export equals expected.export.json.
//   overflow-rounded-clip   an overflowing child in a rounded clipping frame (the clip precomp carries the corner mask)
//   group-opacity           the p05 geometry: two overlapping paints at 50% (isolation precomp) and a lone shape (inline)
//   shared-matte            one mask matting two non-adjacent consumers (one track matte, shared)
//   faded-panned-crop       a faded, panned CROP image under rounded corners (10.14)
//   frame-paints-split      a non-clipping frame with a fill and a stroke above children (FRAME_PAINTS_SPLIT)
//   ring-outside            a ring (arc with an inner radius) with an OUTSIDE stroke
//   centre-text             centre-justified point and box text (the anchor at the justification point, 10.13)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { pngBytes } from '../../src/build/fixture-phase1.ts';
import { importFigma } from '../../src/figma/import.ts';
import { finishScene, node, realPlan, rot, solid, stubDeps } from '../../src/figma/test-util.ts';
import type { FNode, FPaint } from '../../src/figma/types.ts';
import type { AeirProject, FigmaScene } from '../../src/ir/types.ts';
import { applyPlan, planIsolation } from '../../src/plan/index.ts';
import { compareExports, runBundle } from './index.ts';
import { callDigest, golden } from './test-helpers.ts';
import type { ExportDoc } from './types.ts';

const BUILD_ID = '01JBPH1G0LDEN000000000000A';
const CREATED = '2026-10-28T00:00:00.000Z';

async function run(name: string, scene: FigmaScene, edit?: (doc: AeirProject) => void): Promise<{ doc: AeirProject; built: AeirProject; exp: ExportDoc }> {
  const plan = await realPlan();
  assert.ok(plan, 'src/plan loads');
  const base = mkdtempSync(path.join(tmpdir(), `aeb-golden-${name}-`));
  const doc = await importFigma(scene, { created: CREATED, assetDir: path.join(base, 'work', `${name}.assets`) }, stubDeps(plan));
  if (edit) edit(doc);
  const out = path.join(base, 'handoff', `${name}-01`);
  const r = buildAe(doc, { out, stateDir: path.join(base, '.aeb'), buildId: BUILD_ID, aeTarget: '26.5', assetRoot: base, planner: { planIsolation: planIsolation as never, applyPlan: applyPlan as never } });
  const fr = runBundle(out, { appVersion: '26.5x89' });
  assert.deepEqual(Object.entries(fr.run.layers).filter(([, l]) => l.failed).map(([t]) => t), [], `${name}: failed layers`);
  assert.deepEqual(fr.calls.violations, [], `${name}: violations`);
  const exp = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
  assert.deepEqual(compareExports(fr.export, exp), [], `${name}: export diffs`);
  golden(`p1-${name}-26.5.calls`, callDigest(fr.calls));
  const snap = JSON.parse(readFileSync(r.snapshot, 'utf8')) as { doc: AeirProject };
  return { doc, built: snap.doc, exp };
}

const codes = (d: AeirProject): string[] => d.report.map((i) => i.code);
const frame = (name: string, w: number, h: number, children: FNode[], extra: Partial<FNode> = {}): FNode => node('FRAME', name, w, h, rot(0), { fills: [solid(1, 1, 1)], children, ...extra } as Partial<FNode>);

test('golden overflow-rounded-clip: the clip precomp carries the rounded corner mask', async () => {
  const over = node('RECTANGLE', 'Over', 160, 60, rot(0, -10, -10), { fills: [solid(0.9, 0.2, 0.2)] });
  const clip = node('FRAME', 'Clip', 120, 80, rot(0, 20, 20), { fills: [solid(0.2, 0.2, 0.9)], clipsContent: true, cornerRadius: 16, rectangleCornerRadii: [16, 16, 16, 16], children: [over] } as Partial<FNode>);
  const { doc } = await run('overflow-rounded-clip', finishScene(frame('Card', 200, 120, [clip])));
  assert.ok(codes(doc).includes('CLIP_PRECOMP'));
  const pl = doc.comps[0]!.layers.find((l) => l.kind === 'precomp' && l.masks.some((m) => m.derivedFrom === 'clip'));
  assert.ok(pl, 'the clip precomp layer has its corner mask');
});

test('golden group-opacity: overlapping paints at 50% are isolated, a lone shape keeps inline opacity', async () => {
  const a = node('RECTANGLE', 'A', 60, 60, rot(0, 0, 0), { fills: [solid(1, 0, 0)] });
  const b = node('RECTANGLE', 'B', 60, 60, rot(0, 30, 30), { fills: [solid(0, 0, 1)] });
  const g = node('GROUP', 'Overlap', 90, 90, rot(0, 10, 10), { opacity: 0.5, children: [a, b] } as Partial<FNode>);
  const lone = node('RECTANGLE', 'Lone', 40, 40, rot(0, 140, 20), { fills: [solid(0, 0.6, 0)], opacity: 0.5 });
  const { doc } = await run('group-opacity', finishScene(frame('P05', 200, 120, [g, lone])));
  assert.ok(codes(doc).includes('GROUP_OPACITY_PRECOMP'), JSON.stringify(codes(doc)));
  assert.ok(codes(doc).includes('GROUP_OPACITY_INLINE'), JSON.stringify(codes(doc)));
});

test('golden shared-matte: one mask is the shared track matte of non-adjacent consumers', async () => {
  const mask = node('ELLIPSE', 'Mask', 100, 100, rot(0, 10, 10), { fills: [solid(0, 0, 0)], isMask: true } as Partial<FNode>);
  const c1 = node('RECTANGLE', 'C1', 120, 40, rot(0, 0, 0), { fills: [solid(1, 0.5, 0)] });
  const gap = node('RECTANGLE', 'Gap', 120, 20, rot(0, 0, 45), { fills: [solid(0.5, 0.5, 0.5)] });
  const c2 = node('RECTANGLE', 'C2', 120, 40, rot(0, 0, 70), { fills: [solid(0, 0.5, 1)] });
  const grp = node('GROUP', 'Masked', 120, 110, rot(0, 20, 5), { children: [mask, c1, gap, c2] } as Partial<FNode>);
  const { doc } = await run('shared-matte', finishScene(frame('Matte', 200, 130, [grp])));
  const consumers = doc.comps.flatMap((c) => c.layers).filter((l) => l.matte !== undefined);
  assert.ok(consumers.length >= 2, JSON.stringify(doc.comps.map((c) => c.layers.map((l) => [l.name, l.matte?.source]))));
  assert.equal(new Set(consumers.map((l) => l.matte?.source)).size, 1, 'one shared matte');
});

test('golden faded-panned-crop: a faded, panned STRETCH (Plugin API CROP) image under rounded corners', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-golden-img-'));
  const img = path.join(dir, 'photo.png');
  writeFileSync(img, pngBytes(64, 48, 180));
  // the REST name: normalize turns the Plugin API's CROP into STRETCH before importFigma, and placement() maps CROP too
  const paint = { type: 'IMAGE', blendMode: 'NORMAL', scaleMode: 'STRETCH', imageRef: 'photo0001', imageTransform: [[0.6, 0, 0.25], [0, 0.6, 0.1]], opacity: 1 } as unknown as FPaint;
  const pic = node('RECTANGLE', 'Photo', 120, 80, rot(0, 20, 20), { fills: [paint], opacity: 0.7, cornerRadius: 12, rectangleCornerRadii: [12, 12, 12, 12] } as Partial<FNode>);
  const scene = finishScene(frame('Crop', 160, 120, [pic]));
  scene.images = { photo0001: img };
  let imageId = '';
  // panned: the image moves 30 px over two seconds while its crop stays put
  const { doc, built } = await run('faded-panned-crop', scene, (d) => {
    const im = d.comps.flatMap((c) => c.layers).find((l) => l.kind === 'footage');
    assert.ok(im, 'an image layer');
    imageId = im.id;
    const p0 = (im.transform.position as { k: [number, number] }).k;
    im.transform.position = { keys: [{ t: 0, v: p0 }, { t: 60, v: [p0[0] + 30, p0[1]] }] } as never;
  });
  assert.ok(doc.footage.length >= 1 && doc.assets.length >= 1);
  const layers = built.comps.flatMap((c) => c.layers);
  const foot = layers.find((l) => l.id === imageId) as unknown as { crop?: { mode: string; by: string; placement: number[]; matteLayer?: string }; matte?: { source: string } } | undefined;
  assert.ok(foot?.crop, JSON.stringify(layers.map((l) => [l.name, l.kind, l.role])));
  assert.equal(foot.crop.mode, 'STRETCH', 'the crop path, not the cover (FILL) branch');
  // node px from image px: inverse(imageTransform) between the unit squares, 120 x 80 node, 64 x 48 image
  const want = [120 / 0.6 / 64, 0, (-0.25 / 0.6) * 120, 0, 80 / 0.6 / 48, (-0.1 / 0.6) * 80];
  foot.crop.placement.forEach((v, k) => assert.ok(Math.abs(v - (want[k] as number)) < 1e-4, `placement ${JSON.stringify(foot.crop?.placement)} against ${JSON.stringify(want)}`));
  const matte = layers.find((l) => l.id === foot.crop?.matteLayer || l.id === foot.matte?.source);
  assert.ok(matte, 'the crop matte exists');
  assert.notEqual(matte.parent, imageId, 'the matte is never parented to the image it crops, so the image pans under it');
  assert.ok(!('keys' in matte.opacity), 'the matte carries no opacity keys');
  assert.ok(!('keys' in matte.transform.position), 'the matte stays put');
});

test('golden frame-paints-split: a non-clipping frame keeps its fill below and its stroke above the children', async () => {
  const kid = node('RECTANGLE', 'Kid', 60, 30, rot(0, 10, 10), { fills: [solid(0.2, 0.7, 0.3)] });
  const panel = node('FRAME', 'Panel', 100, 60, rot(0, 20, 20), { fills: [solid(0.95, 0.95, 0.8)], strokes: [solid(0.1, 0.1, 0.1)], strokeWeight: 2, strokeAlign: 'INSIDE', clipsContent: false, children: [kid] } as Partial<FNode>);
  const { doc } = await run('frame-paints-split', finishScene(frame('Split', 160, 100, [panel])));
  assert.ok(codes(doc).includes('FRAME_PAINTS_SPLIT'), JSON.stringify(codes(doc)));
});

test('golden ring-outside: a ring with an OUTSIDE stroke', async () => {
  const ring = node('ELLIPSE', 'Ring', 80, 80, rot(0, 40, 20), { fills: [solid(0.9, 0.6, 0.1)], strokes: [solid(0.2, 0.2, 0.2)], strokeWeight: 4, strokeAlign: 'OUTSIDE', arcData: { startingAngle: 0, endingAngle: 2 * Math.PI, innerRadius: 0.5 } } as Partial<FNode>);
  const { doc, built } = await run('ring-outside', finishScene(frame('RingCase', 160, 120, [ring])));
  assert.ok(codes(doc).includes('ARC_BAKED'), JSON.stringify(codes(doc)));
  // the OUTSIDE stroke of a baked arc is drawn by the ring's own geometry: one shape layer, no helper, no mask, no matte
  const main = built.comps[0]!.layers;
  assert.deepEqual(main.map((l) => [l.role, l.kind]), [['content', 'shape'], ['bg', 'shape']]);
  const ringLayer = main[0]!;
  assert.deepEqual([ringLayer.masks.length, ringLayer.matte], [0, undefined]);
  assert.ok(!built.comps.flatMap((c) => c.layers).some((l) => l.helperOf === ringLayer.id), 'no stroke helper');
});

test('golden centre-text: centre-justified point and box text are anchored at the justification point', async () => {
  const style = (resize: string) => ({ fontFamily: 'Inter', fontPostScriptName: 'Inter-Regular', fontWeight: 400, fontSize: 14, textAlignHorizontal: 'CENTER', textAlignVertical: 'TOP', letterSpacing: 0, lineHeightPx: 17, lineHeightUnit: 'PIXELS', textAutoResize: resize });
  const point = node('TEXT', 'Point', 60, 17, rot(0, 50, 10), { fills: [solid(0, 0, 0)], characters: 'Centre', style: style('WIDTH_AND_HEIGHT') } as Partial<FNode>);
  const box = node('TEXT', 'Box', 120, 40, rot(0, 20, 40), { fills: [solid(0, 0, 0)], characters: 'Centred box', style: style('NONE') } as Partial<FNode>);
  const { built } = await run('centre-text', finishScene(frame('Texts', 160, 100, [point, box])));
  const texts = built.comps.flatMap((c) => c.layers).filter((l) => l.kind === 'text');
  assert.equal(texts.length, 2);
  for (const t of texts) {
    const d = (t as { doc: { k: { justification: number } } }).doc.k;
    assert.equal(d.justification, 2, `${t.name} is centre-justified`);
    // the anchor sits at the justification point: x 0 for centre (point text and box text alike), so the layer's
    // position is the node's horizontal centre (80 in the frame) and its y the comp-space first baseline
    const tr = t.transform as unknown as { anchor: { k: [number, number] }; position: { k: [number, number] } };
    const place = (t as unknown as { place: { target: { baseline: [number, number] } } }).place;
    assert.equal(tr.anchor.k[0], 0, `${t.name}: anchor x at the justification point`);
    assert.equal(tr.position.k[0], 80, `${t.name}: position x at the node's centre`);
    assert.deepEqual(tr.position.k, place.target.baseline, `${t.name}: position on the comp-space baseline`);
  }
});
