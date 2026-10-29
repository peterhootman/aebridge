// The Figma-to-preview half of the Phase 1 exit, on the captured MCP frames (test/fixtures/figma/mcp/) through the CLI:
// import, validate (0 errors: every Figma-sourced layer's box within 0.5 px or explained by AABB_NODE_BOX), then a render
// at 2x compared with Figma's own 2x export (test/fixtures/figma/screens/). Every main-comp layer must pass the 12.7
// per-layer gate, every drawn leaf the geometric check, and the 16 px window gate must pass once the text is masked (text
// rasterizes differently in Figma: sub-pixel glyph placement, heavier stems, a different Inter build), except where the
// difference has a reported cause. UI Card "Button Glow" (6:56) passes since probe P10 measured effects.blurMultiplier
// (1.53 on 26.5-mac; it failed the geometry at the AEUX default 4).
// The UI Card export covers the card's drop shadow margin (424 x 584 at 1x, the frame at 32, 20): the compare crops it
// from meta.source.renderBounds (COMPARE_REFERENCE_CROPPED). The card's rounded corners are clipped once by the `▨ UI Card corners` Stencil Alpha layer (FRAME_CORNERS_STENCIL), projected
// as a precomp with a mask.
// The Motion frame is compared at its last frame (Figma exports the resting state, the animation starts from an offset).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../../src/cli/test-util.ts';
import { compareRects, compBackground, prepare, referenceFit } from '../../src/cli/render.ts';
import type { AeirProject, CompareResult } from '../../src/ir/index.ts';
import * as render from '../../src/render/index.ts';

const MCP = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp');
const SCREENS = path.join(ROOT, 'test', 'fixtures', 'figma', 'screens');

function cropPng(file: string, out: string, x: number, y: number, w: number, h: number): void {
  const src = render.decodePng(new Uint8Array(readFileSync(file)));
  const data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) data.set(src.data.subarray(((y + j) * src.width + x) * 4, ((y + j) * src.width + x + w) * 4), j * w * 4);
  writeFileSync(out, render.encodePng({ width: w, height: h, data }));
}

async function importAndValidate(dir: string, frame: string): Promise<AeirProject> {
  const imp = await run(['import', 'figma', path.join(MCP, frame), '--source', 'mcp', '-o', `${frame}.aeir.json`], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const val = await run(['validate', `${frame}.aeir.json`, '--json'], dir);
  assert.equal(val.code, 0, `${frame}: ${val.stdout.slice(0, 2000)}`);
  const doc = JSON.parse(readFileSync(path.join(dir, `${frame}.aeir.json`), 'utf8')) as AeirProject;
  // the dump folder stays untouched: images are decoded into the IR's assets folder
  assert.ok(doc.assets.every((a) => !a.path.includes('fixtures')), JSON.stringify(doc.assets.map((a) => a.path)));
  return doc;
}

/**
 * The skip reason when a font of the frame is not installed on this machine, or null. The preview then draws the
 * vendored face and masks the text as FONT_SUBSTITUTED (so the window gate passes), which is right for a user but
 * removes exactly what these tests measure: the text geometry of the installed Inter against Figma's. CI runners
 * have no Inter installed.
 */
function fontsMissing(doc: AeirProject): string | null {
  const missing = doc.fonts.filter((f) => !f.resolved || f.resolved.stage === 'unresolved').map((f) => `${f.family} ${f.style}`);
  return missing.length ? `${missing.join(', ')} not installed on this machine (the preview masks the vendored fallback as FONT_SUBSTITUTED; the text gates measured here need the installed face)` : null;
}

function failing(res: CompareResult): string[] {
  return res.layers.filter((l) => l.pass === false).map((l) => l.id);
}

function geometryFailing(res: CompareResult): string[] {
  return (res.geometry ?? []).filter((g) => g.pass === false).map((g) => g.id);
}

/**
 * Text layers that fail their D1 geometry. On the preview the only expected cause is the font version: Inter 4.1 is wider
 * than Figma's Inter, so a failing text starts where Figma's does (left and top ink edges equal) and differs only in width.
 */
function textFailingOnWidthOnly(res: CompareResult): string[] {
  const fail = (res.text?.layers ?? []).filter((t) => t.pass === false);
  for (const t of fail) {
    assert.ok(t.bbox && t.bbox[0] === 0 && Math.abs(t.bbox[1]) <= 1 && Math.abs(t.bbox[3]) <= 1 && t.lines && t.lines[0] === t.lines[1], `text ${t.id} fails on more than its width: ${JSON.stringify(t)}`);
  }
  return fail.map((t) => t.id);
}

/** The window gate at scale k with every text leaf masked (grown by 2 px for the font version) plus `extra` leaf ids. */
async function windowWithTextMasked(doc: AeirProject, irFile: string, dir: string, refFile: string, k: number, extra: string[]): Promise<CompareResult> {
  const prepared = await prepare(doc, irFile, dir, { glyphs: true, stage: 'render' });
  let ref = new Uint8Array(readFileSync(refFile));
  const fit = referenceFit(ref, doc, prepared.lottie.w, prepared.lottie.h);
  if (fit.crop) {
    cropPng(refFile, path.join(dir, 'ref-crop.png'), fit.crop.x, fit.crop.y, fit.crop.width, fit.crop.height);
    ref = new Uint8Array(readFileSync(path.join(dir, 'ref-crop.png')));
  }
  const frames = await render.collectFrames(render.renderFrames(prepared.lottie, { frames: [0], scale: k, fonts: prepared.fonts, assets: prepared.assets, backend: 'canvaskit', fidelity: prepared.fidelity }));
  const { layers, masked, leaves } = await compareRects(doc, { substituted: prepared.substituted, report: prepared.report });
  const grow = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x - 2, y: r.y - 2, width: r.width + 4, height: r.height + 4 });
  const more = leaves.filter((l) => l.text || extra.includes(l.id)).map((l) => ({ rect: grow(l.rect), code: l.text ? 'TEXT' : 'CALIBRATION_DEFAULT', layer: l.id }));
  return render.compare(ref, frames[0]?.png as Uint8Array, layers, [...masked, ...more], { threshold: 0.1, scale: k, background: compBackground(doc) });
}

test('UI Card: imports, validates and matches Figma at 2x on every layer and every shape leaf (the glow at the P10 blurMultiplier)', async () => {
  const dir = tempDir('aeb-preview-');
  const doc = await importAndValidate(dir, 'ui-card');
  // the raw export (render bounds, 848 x 1168 at 2x) is cropped to the frame by the compare itself
  const r = await run(['render', 'ui-card.aeir.json', '-o', 'r2', '--frames', '0', '--compare', path.join(SCREENS, 'ui-card@2x.png'), '--json'], dir);
  // the window gate fails on Figma's text rasterization and the uncalibrated glow (below), so the command exits 1
  // with COMPARE_FAILED: a failed gate is never an exit-0 'ok'
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /aeb render: failed/);
  const res = JSON.parse(readFileSync(path.join(dir, 'r2', 'compare.json'), 'utf8')) as CompareResult;
  assert.equal(res.scale, 2, 'a 2x reference is compared against a 2x re-render, not a resample');
  assert.equal(res.resampled, false);
  assert.ok(r.stdout.includes('COMPARE_REFERENCE_CROPPED') || readFileSync(path.join(dir, 'r2', 'report.json'), 'utf8').includes('COMPARE_REFERENCE_CROPPED'));
  // not vacuous: all 24 main-comp layers were scanned and every drawn leaf was measured
  assert.equal(res.layers.length, 24);
  assert.ok((res.geometry ?? []).length + (res.text?.layers ?? []).length >= 30, `${(res.geometry ?? []).length} shape and ${(res.text?.layers ?? []).length} text leaves`);
  // D1: text is judged on its geometry; most UI Card text passes and leaves the pixel scores, and a failing one differs
  // from Figma only in width (the font version). Without Inter installed (every CI runner) the honest outcome is the
  // opposite: every text leaf is masked as FONT_SUBSTITUTED and measured as nothing, never passed.
  const fontsGone = fontsMissing(doc);
  if (fontsGone) {
    assert.ok((res.text?.layers ?? []).every((t) => t.pass === null), JSON.stringify(res.text));
    assert.ok(res.masked.some((m) => /FONT_SUBSTITUTED/.test(m.code)), JSON.stringify(res.masked));
  } else {
    assert.ok((res.text?.layers ?? []).filter((t) => t.pass === true).length >= 10, JSON.stringify(res.text));
    assert.ok(textFailingOnWidthOnly(res).length <= 2, JSON.stringify(res.text));
  }
  assert.ok(res.global < 0.01, `global ${res.global}`);
  assert.deepEqual(failing(res), [], JSON.stringify(res.layers.filter((l) => !l.pass)));
  // the subtitle's collapsed runs and the glass chip's background blur are BACKEND_CANNOT_SHOW, masked and listed
  const maskedLayers = res.masked.filter((m) => m.code === 'BACKEND_CANNOT_SHOW').map((m) => m.layer);
  if (!fontsGone) assert.ok(maskedLayers.includes('fig:6:20'), JSON.stringify(res.masked));
  // the glow 6:56 passes since P10 measured effects.blurMultiplier (1.53; it failed at the AEUX default 4)
  assert.deepEqual(geometryFailing(res), [], JSON.stringify((res.geometry ?? []).filter((g) => !g.pass)));
  // the window gate with every text leaf masked: the card's rounded corners (FRAME_CORNERS_STENCIL), the glow and every
  // shape are within the gate
  const irFile = path.join(dir, 'ui-card.aeir.json');
  const textOnly = await windowWithTextMasked(doc, irFile, dir, path.join(SCREENS, 'ui-card@2x.png'), 2, []);
  assert.ok(textOnly.windowDiff <= textOnly.maxWindowDiff, `window ${textOnly.windowDiff}/${textOnly.maxWindowDiff}`);
  // the top-left corner outside the 24 px radius is the comp background in the render, not the banner
  const png = render.decodePng(new Uint8Array(readFileSync(path.join(dir, 'r2', 'compare-frame-0000@2x.png'))));
  assert.ok((png.data[(2 * png.width + 2) * 4 + 3] as number) < 16, 'the corner pixel is transparent');
});

test('Feature Grid: imports, validates and matches Figma at 2x on every layer', async (t) => {
  const dir = tempDir('aeb-preview-');
  const imported = await importAndValidate(dir, 'feature-grid');
  const missing = fontsMissing(imported);
  if (missing) {
    t.skip(missing);
    return;
  }
  const r = await run(['render', 'feature-grid.aeir.json', '-o', 'r2', '--frames', '0', '--compare', path.join(SCREENS, 'feature-grid@2x.png')], dir);
  // only the window gate fails (Figma's text rasterization, docs/dev-notes/phase1-requests-fix-round1.md item 5)
  assert.equal(r.code, 1, r.stderr);
  const report = JSON.parse(readFileSync(path.join(dir, 'r2', 'report.json'), 'utf8')) as { code: string; data?: { layers?: string[]; leaves?: string[] } }[];
  const failed = report.find((i) => i.code === 'COMPARE_FAILED');
  assert.deepEqual([failed?.data?.layers, failed?.data?.leaves], [[], []], 'no layer ratio and no shape geometry fails');
  const res = JSON.parse(readFileSync(path.join(dir, 'r2', 'compare.json'), 'utf8')) as CompareResult;
  assert.equal(res.scale, 2);
  assert.equal(res.layers.length, 5);
  assert.ok(res.global < 0.01, `global ${res.global}`);
  assert.deepEqual(failing(res), [], JSON.stringify(res.layers.filter((l) => !l.pass)));
  // the tile body 7:23 keeps one line in the preview (the box is widened for Skottie, TEXT_REFLOW_RISK info)
  assert.deepEqual(geometryFailing(res), [], JSON.stringify((res.geometry ?? []).filter((g) => !g.pass)));
  // D1: the text that fails differs from Figma only in width (Inter 4.1 is wider than Figma's Inter)
  assert.ok(textFailingOnWidthOnly(res).length <= 1, JSON.stringify(res.text));
  const fidelityMd = readFileSync(path.join(dir, 'r2', 'fidelity.md'), 'utf8');
  assert.match(fidelityMd, /TEXT_REFLOW_RISK.*fig:7:23/);
  const doc = JSON.parse(readFileSync(path.join(dir, 'feature-grid.aeir.json'), 'utf8')) as AeirProject;
  const win = await windowWithTextMasked(doc, path.join(dir, 'feature-grid.aeir.json'), dir, path.join(SCREENS, 'feature-grid@2x.png'), 2, []);
  assert.ok(win.windowDiff <= win.maxWindowDiff, `window ${win.windowDiff}/${win.maxWindowDiff}`);
});

test('Motion: the card fades with its texts, and the resting frame matches Figma at 2x', async (t) => {
  const dir = tempDir('aeb-preview-');
  const doc = await importAndValidate(dir, 'motion');
  const missing = fontsMissing(doc);
  if (missing) {
    t.skip(missing);
    return;
  }
  const card = doc.comps[0]?.layers.find((l) => l.id === 'fig:9:5');
  assert.ok(card && 'keys' in card.opacity, 'the OPACITY track is on the card precomp, so its texts fade with it');
  const prepared = await prepare(doc, path.join(dir, 'motion.aeir.json'), dir, { glyphs: true, stage: 'render' });
  const last = Math.round(prepared.lottie.op - prepared.lottie.ip) - 1;
  const frames = await render.collectFrames(render.renderFrames(prepared.lottie, { frames: [0, last], scale: 2, fonts: prepared.fonts, assets: prepared.assets, backend: 'canvaskit', fidelity: prepared.fidelity }));
  const ref = new Uint8Array(readFileSync(path.join(SCREENS, 'motion@2x.png')));
  // the rects are taken at the compared frame: at rest the card is centred on y 133 and the badge is its full 44 x 44
  const { layers, masked } = await compareRects(doc, prepared, undefined, last);
  assert.ok(layers.length >= 4);
  const cardRect = layers.find((l) => l.id === 'fig:9:5')?.rect;
  assert.ok(cardRect && Math.abs(cardRect.y + cardRect.height / 2 - 133) < 2, `card ${JSON.stringify(cardRect)}`);
  const badge = layers.find((l) => l.id === 'fig:9:8')?.rect;
  assert.ok(badge && Math.abs(badge.width - 44) < 0.5 && Math.abs(badge.height - 44) < 0.5, `badge ${JSON.stringify(badge)}`);
  const atZero = (await compareRects(doc, prepared, undefined, 0)).layers.find((l) => l.id === 'fig:9:8')?.rect;
  assert.ok(atZero && atZero.width < 10, `frame 0 badge ${JSON.stringify(atZero)}`);
  const rest = layers;
  const res = render.compare(ref, frames.find((f) => f.frame === last)?.png as Uint8Array, rest, masked, { threshold: 0.1, scale: 2, maxWindowDiff: 56 });
  assert.deepEqual(failing(res), [], JSON.stringify(res.layers.filter((l) => !l.pass)));
  // the CLI does the same with --compare-frame last. With the rects on the card at rest (they sat on its shadow when
  // they were taken at frame 0), two real differences are measured: the body text is 3 px wider in the preview (Inter
  // 4.1 against Figma's Inter build, the font-version difference) and the card bg's shadow centroid sits 0.5 px off
  // (its blur is the CALIBRATION_DEFAULT multiplier). Nothing else fails.
  const cli = await run(['render', 'motion.aeir.json', '-o', 'rl', '--frames', '0', '--compare', path.join(SCREENS, 'motion@2x.png'), '--compare-frame', 'last'], dir);
  const cres = JSON.parse(readFileSync(path.join(dir, 'rl', 'compare.json'), 'utf8')) as CompareResult;
  const cardBg = doc.comps.find((c) => c.name === 'Motion Card')?.layers.find((l) => l.role === 'bg')?.id;
  const known = new Set(['fig:9:7', cardBg]);
  assert.ok(geometryFailing(cres).every((id) => known.has(id)), `${cli.stderr} ${JSON.stringify((cres.geometry ?? []).filter((g) => g.pass === false))}`);
  // text is judged in CompareResult.text (D1): the body is the font-version case, its left, top and bottom edges on Figma's
  const body = (cres.text?.layers ?? []).find((g) => g.id === 'fig:9:7');
  assert.ok(body?.bbox && body.bbox[0] === 0 && body.bbox[1] === 0 && body.bbox[3] === 0, `the body text starts where Figma's does; only its width differs: ${JSON.stringify(body)}`);
  assert.ok(textFailingOnWidthOnly(cres).every((id) => known.has(id)), JSON.stringify(cres.text));
  assert.deepEqual(failing(cres), []);
  assert.match(cli.stdout, new RegExp(`compare frame ${last}:`));
  // frame 0 differs (the card and its texts are transparent, the badge is hidden): the compare is not vacuous
  const first = render.compare(ref, frames.find((f) => f.frame === 0)?.png as Uint8Array, rest, masked, { threshold: 0.1, scale: 2, maxWindowDiff: 56 });
  assert.ok(first.global > 2 * res.global, `frame 0 global ${first.global}, resting ${res.global}`);
});

test('Root (research dump): imports and validates with every layer on its Figma box', async () => {
  const dir = tempDir('aeb-preview-');
  const doc = await importAndValidate(dir, 'root');
  assert.ok(doc.comps[0] && doc.comps[0].layers.length > 10);
});

test('compare masks: substituted text nested in precomps is masked at its main-comp rect', async () => {
  const dir = tempDir('aeb-preview-');
  const doc = await importAndValidate(dir, 'ui-card');
  const { masked } = await compareRects(doc, { substituted: new Set(doc.fonts.map((f) => f.id)) });
  const ids = masked.filter((m) => m.code === 'FONT_SUBSTITUTED').map((m) => m.layer);
  // the name (6:19) lives in the Name Stack clip precomp inside the Header precomp; the badge label (6:10) in a rotated one
  for (const id of ['fig:6:19', 'fig:6:20', 'fig:6:13', 'fig:6:10', 'fig:6:52']) assert.ok(ids.includes(id), `${id} masked: ${ids.join(', ')}`);
  const name = masked.find((m) => m.layer === 'fig:6:19')?.rect;
  // Figma: the name's box is at x 98, y 171 in the card (absoluteBoundingBox 298, 371 minus the frame's 200, 200)
  assert.ok(name && Math.abs(name.x - 98) < 1 && Math.abs(name.y - 171) < 2, JSON.stringify(name));
});
