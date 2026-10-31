// The Figma-to-preview half of the Phase 1 exit, on the captured MCP frames (test/fixtures/figma/mcp/) through the CLI:
// import, validate (0 errors: every Figma-sourced layer's box within 0.5 px or explained by AABB_NODE_BOX), then a render
// at 2x compared with Figma's own 2x export (test/fixtures/figma/screens/). Every main-comp layer must pass the 12.7
// per-layer gate, every drawn shape leaf the geometric check, and the text the D1 gates (geometry and ink colour; text whose
// installed face differs from Figma's may fail on its width only, and then keeps the window scored). Without Inter
// installed (every CI runner) the text is masked as FONT_SUBSTITUTED and only the text assertions are skipped. UI Card "Button Glow" (6:56) passes since probe P10 measured effects.blurMultiplier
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
import { buildMismatch, fontVersion } from '../../src/fonts/index.ts';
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

/** True when every resolved face is the build Figma uses (Inter 3.19 installed), so the importer predicts no width. */
function figmaBuildInstalled(doc: AeirProject): boolean {
  return doc.fonts.every((f) => !f.resolved || !buildMismatch(f.family, fontVersion(f.resolved)));
}

/**
 * The CLI exit status follows the compare: 0 when every gate passes; otherwise 1 with one COMPARE_FAILED that names no
 * failing layer ratio and no failing shape leaf (only text whose face differs from Figma's, and the window it keeps scored).
 */
function assertExitFollowsGates(r: { code: number; stderr: string }, dir: string, out: string, res: CompareResult, heldByText: string[] = []): void {
  if (res.pass) {
    assert.equal(r.code, 0, r.stderr);
    return;
  }
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /failed/);
  const report = JSON.parse(readFileSync(path.join(dir, out, 'report.json'), 'utf8')) as { code: string; data?: { layers?: string[]; leaves?: string[]; text?: { id: string }[] } }[];
  const failed = report.find((i) => i.code === 'COMPARE_FAILED');
  assert.ok(failed, 'a failed gate is COMPARE_FAILED');
  assert.deepEqual([failed.data?.layers, failed.data?.leaves], [heldByText, []], `only text (and the window and any layer it keeps scored) may fail: ${JSON.stringify(failed.data)}`);
  assert.ok((failed.data?.text ?? []).length > 0, 'a failing window here comes with the failing text that keeps it scored');
}

function failing(res: CompareResult): string[] {
  return res.layers.filter((l) => l.pass === false).map((l) => l.id);
}

/**
 * The layers a failing text keeps scored. The badge's tracked "NEW" (6:10) used to set about 1.5 px narrow, because Skottie in
 * CanvasKit 0.42 ignored a text document's `tr`; src/render/backends/canvaskit.ts now writes a tracking animator, so this returns
 * [] and stays for a font build whose badge does fail: its glyphs stay scored and its rotated precomp 6:9 goes just past the 2
 * percent layer ratio.
 */
function heldByBadge(res: CompareResult): string[] {
  return (res.text?.layers ?? []).some((t) => t.id === 'fig:6:10' && t.pass === false) ? ['fig:6:9'] : [];
}

function geometryFailing(res: CompareResult): string[] {
  return (res.geometry ?? []).filter((g) => g.pass === false).map((g) => g.id);
}

/**
 * Text layers that fail their D1 geometry. On the preview the expected cause is the line setting (Skia against Figma, with
 * Inter 3.19, Figma's own build) or, with another Inter installed, the font build: either way a failing text starts where
 * Figma's does (left and top ink edges equal) and differs only in width or in how its glyphs are spaced.
 */
function textFailingOnWidthOnly(res: CompareResult): string[] {
  // (decision R1b gates the registered shift on a preview candidate too: Motion 9:6 sets its glyphs after the first about
  // 1 px right of Figma's with no ink edge moved; such a text still starts where Figma's does, so it is counted here with
  // the width-only failures)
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
  const res = JSON.parse(readFileSync(path.join(dir, 'r2', 'compare.json'), 'utf8')) as CompareResult;
  // the exit status follows the gates: 0 when the compare passes, else 1 with COMPARE_FAILED naming the cause, which may
  // only be text (the installed face against Figma's, or Skia's setting of the badge) or what those failing texts keep scored
  assertExitFollowsGates(r, dir, 'r2', res, heldByBadge(res));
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
    // with Figma's build no UI Card text fails the D1 gates in the preview; another Inter build may fail up to three on width
    const widthOnly = textFailingOnWidthOnly(res);
    if (figmaBuildInstalled(doc)) assert.deepEqual(widthOnly, [], JSON.stringify(res.text));
    else assert.ok(widthOnly.length <= 3, JSON.stringify(res.text));
  }
  assert.ok(res.global < 0.01, `global ${res.global}`);
  assert.deepEqual(failing(res), heldByBadge(res), JSON.stringify(res.layers.filter((l) => !l.pass)));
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

test('UI Card imported at --scale 2: the 2x render-bounds export is cropped to the frame and compared at the comp size (D4)', async () => {
  const dir = tempDir('aeb-preview-');
  const imp = await run(['import', 'figma', path.join(MCP, 'ui-card'), '--source', 'mcp', '--scale', '2', '-o', 'uc2.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const doc = JSON.parse(readFileSync(path.join(dir, 'uc2.aeir.json'), 'utf8')) as AeirProject;
  assert.equal(doc.meta.pixelScale, 2);
  // the export is 848 x 1168 (render bounds 424 x 584 at 2x); the comp 720 x 1040 holds the frame at 2 comp px per Figma px
  const fit = referenceFit(new Uint8Array(readFileSync(path.join(SCREENS, 'ui-card@2x.png'))), doc, 720, 1040);
  assert.deepEqual(fit, { k: 1, crop: { x: 64, y: 40, width: 720, height: 1040 } });
  // a 1x export against the 2x comp is no fit (the reference is smaller than the comp): COMPARE_SIZE_MISMATCH, not a crop
  assert.deepEqual(referenceFit(new Uint8Array(readFileSync(path.join(SCREENS, 'ui-card@1x.png'))), doc, 720, 1040), { k: 1 });
  const r = await run(['render', 'uc2.aeir.json', '-o', 'r', '--frames', '0', '--compare', path.join(SCREENS, 'ui-card@2x.png')], dir);
  const res = JSON.parse(readFileSync(path.join(dir, 'r', 'compare.json'), 'utf8')) as CompareResult;
  assert.equal(res.scale, 1, 'the comp is already at the export scale: no re-render');
  assert.equal(res.maxWindowDiff, 56, '28 x pixelScale');
  assert.ok(readFileSync(path.join(dir, 'r', 'report.json'), 'utf8').includes('COMPARE_REFERENCE_CROPPED'));
  assert.deepEqual(failing(res), heldByBadge(res), JSON.stringify(res.layers.filter((l) => !l.pass)));
  assert.deepEqual(geometryFailing(res), [], JSON.stringify((res.geometry ?? []).filter((g) => g.pass === false)));
  assertExitFollowsGates(r, dir, 'r', res, heldByBadge(res));
});

test('Feature Grid: imports, validates and matches Figma at 2x on every layer', async (t) => {
  const dir = tempDir('aeb-preview-');
  const imported = await importAndValidate(dir, 'feature-grid');
  // without Inter installed (every CI runner) the text is masked as FONT_SUBSTITUTED: the layer, shape and window gates
  // are still measured, only the text assertions are skipped
  const missing = fontsMissing(imported);
  if (missing) t.diagnostic(`text assertions skipped: ${missing}`);
  const r = await run(['render', 'feature-grid.aeir.json', '-o', 'r2', '--frames', '0', '--compare', path.join(SCREENS, 'feature-grid@2x.png')], dir);
  const res = JSON.parse(readFileSync(path.join(dir, 'r2', 'compare.json'), 'utf8')) as CompareResult;
  // a text that fails D1 in the preview keeps the window scored; no layer ratio and no shape leaf fails
  assertExitFollowsGates(r, dir, 'r2', res);
  assert.equal(res.scale, 2);
  assert.equal(res.layers.length, 5);
  assert.ok(res.global < 0.01, `global ${res.global}`);
  assert.deepEqual(failing(res), [], JSON.stringify(res.layers.filter((l) => !l.pass)));
  // the tile body 7:23 keeps one line in the preview (TEXT_REFLOW_RISK info: its box grows by a line in AE)
  assert.deepEqual(geometryFailing(res), [], JSON.stringify((res.geometry ?? []).filter((g) => !g.pass)));
  if (!missing) {
    // D1: with Inter 3.19, Figma's build, the importer predicts no width (no FONT_METRICS_DIFFER) and every text passes the
    // preview's gates (the largest shift is 7:16 at +0.425 px); another Inter build may fail up to two on width
    const fgDoc = JSON.parse(readFileSync(path.join(dir, 'feature-grid.aeir.json'), 'utf8')) as AeirProject;
    assert.ok(textFailingOnWidthOnly(res).length <= (figmaBuildInstalled(fgDoc) ? 0 : 2), JSON.stringify(res.text));
    assert.ok((res.text?.layers ?? []).filter((x) => x.pass === true).length >= 6, JSON.stringify(res.text));
    const fidelityMd = readFileSync(path.join(dir, 'r2', 'fidelity.md'), 'utf8');
    assert.match(fidelityMd, /TEXT_REFLOW_RISK.*fig:7:23/);
  } else assert.ok((res.text?.layers ?? []).every((x) => x.pass === null), JSON.stringify(res.text));
  const doc = JSON.parse(readFileSync(path.join(dir, 'feature-grid.aeir.json'), 'utf8')) as AeirProject;
  const win = await windowWithTextMasked(doc, path.join(dir, 'feature-grid.aeir.json'), dir, path.join(SCREENS, 'feature-grid@2x.png'), 2, []);
  assert.ok(win.windowDiff <= win.maxWindowDiff, `window ${win.windowDiff}/${win.maxWindowDiff}`);
});

test('Motion: the card fades with its texts, and the resting frame matches Figma at 2x', async (t) => {
  const dir = tempDir('aeb-preview-');
  const doc = await importAndValidate(dir, 'motion');
  const missing = fontsMissing(doc);
  if (missing) t.diagnostic(`text assertions skipped: ${missing}`);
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
  // the CLI does the same with --compare-frame last, with the rects on the card at rest (they sat on its shadow when they
  // were taken at frame 0). No layer ratio and no shape leaf fails (the card bg's r24 shadow included). With Inter 3.19,
  // Figma's build, fontkit lays the body text 9:7 out at Figma's absoluteRenderBounds (188.36 px); Inter 4.001 was 1.56 px wider
  // pinned on CanvasKit: the readings below are raster, and the native Skia build differs by 0.025 px
  const cli = await run(['render', 'motion.aeir.json', '-o', 'rl', '--frames', '0', '--compare', path.join(SCREENS, 'motion@2x.png'), '--compare-frame', 'last', '--backend', 'canvaskit'], dir);
  const cres = JSON.parse(readFileSync(path.join(dir, 'rl', 'compare.json'), 'utf8')) as CompareResult;
  if (missing) {
    // with the text masked as whole rects (no Inter), the card bg's shadow centroid sits at the 0.5 px gate (-0.52 here):
    // Skottie's Drop Shadow is softer than AE's (the open fidelity item of docs/dev-notes/phase1-closeout-ae.md), so only
    // that leaf may fail, and nothing on a layer ratio
    const cardBg = doc.comps.find((c) => c.name === 'Motion Card')?.layers.find((l) => l.role === 'bg')?.id;
    assert.ok(geometryFailing(cres).every((id) => id === cardBg), JSON.stringify((cres.geometry ?? []).filter((g) => g.pass === false)));
  } else {
    assert.deepEqual(geometryFailing(cres), [], `${cli.stderr} ${JSON.stringify((cres.geometry ?? []).filter((g) => g.pass === false))}`);
    assertExitFollowsGates(cli, dir, 'rl', cres);
    // text is judged in CompareResult.text (D1): the body starts where Figma's does; only its width differs
    const body = (cres.text?.layers ?? []).find((g) => g.id === 'fig:9:7');
    assert.ok(body?.bbox && body.bbox[0] === 0 && body.bbox[1] === 0 && body.bbox[3] === 0, `the body text starts where Figma's does; only its width differs: ${JSON.stringify(body)}`);
    assert.ok(textFailingOnWidthOnly(cres).every((id) => id === 'fig:9:7' || id === 'fig:9:6'), JSON.stringify(cres.text));
    if (figmaBuildInstalled(doc)) {
      // decision R1b gates the shift on a preview candidate and Skia's honest text fails it here; the gate is not loosened, the
      // readings are pinned so a change to either shows. They are the preview's own line setting, a real move and not raster
      // noise: in 9:6 the first glyph is in place and the rest of the line sits about 1 px right (both words register at
      // +0.875 px, and the shift reads 0.925 since the rect holds the last glyph, it read 0.8 with the k cut at the estimate),
      // in 9:7 all five words register at +1 to +1.25 px and the line ends 1.5 px wider than Figma's
      const moved = Object.fromEntries((cres.text?.layers ?? []).filter((x) => x.pass === false).map((x) => [x.id, { shift: x.shift, bbox: x.bbox, note: x.note }]));
      assert.deepEqual(moved, {
        'fig:9:6': { shift: [0.925, -0.025], bbox: [0, -0.5, 1, 0], note: 'the ink moved 0.925, -0.025 px as a whole (gate 0.75 px)' },
        'fig:9:7': { shift: [1.175, 0], bbox: [0, 0, 1.5, 0], note: 'ink bbox moved 0, 0, 1.5, 0 px (left, top, right, bottom; gate 1 px); the ink moved 1.175, 0 px as a whole (gate 0.75 px)' },
      });
    }
    const differ = doc.report.filter((i) => i.code === 'FONT_METRICS_DIFFER' && (i.data as { node: string }).node === '9:7');
    if (figmaBuildInstalled(doc)) {
      assert.deepEqual(differ, [], 'Figma\'s own build needs no prediction');
      assert.equal(body.fontDelta, undefined);
    } else assert.equal(body.fontDelta, Math.round((differ[0]?.data as { deltaPx: number }).deltaPx * 1000) / 1000, 'the compare carries the importer\'s prediction for 9:7');
  }
  assert.deepEqual(failing(cres), []);
  assert.match(cli.stdout, new RegExp(`compare frame ${last}:`));
  // frame 0 differs (the card and its texts are transparent, the badge is hidden): the compare is not vacuous
  const first = render.compare(ref, frames.find((f) => f.frame === 0)?.png as Uint8Array, rest, masked, { threshold: 0.1, scale: 2, maxWindowDiff: 56 });
  assert.ok(first.global > 2 * res.global, `frame 0 global ${first.global}, resting ${res.global}`);
});

/**
 * Figma's own @2x export of the UI Card frame box-filtered to 1x, with nothing else in the frame touched; `move2x` moves the
 * subtitle's row (6:20, or `box`, x y w h in 2x px of the frame) by that many 2x pixels first, so a whole number renders without
 * any resampling softness; a half pixel is the mean of its two neighbours.
 */
function figmaDown2x(move2x = 0, box: [number, number, number, number] = [184, 386, 440, 46]): Uint8Array {
  const src = render.decodePng(new Uint8Array(readFileSync(path.join(SCREENS, 'ui-card@2x.png'))));
  const [x0, y0, w, h] = [32, 20, 360, 520]; // the frame inside the render bounds (D4)
  const moved = new Uint8Array(src.data);
  const [lo, hi] = [Math.floor(move2x), Math.ceil(move2x)];
  for (let j = box[1]; j < box[1] + box[3]; j++) {
    for (let k = box[0]; k < box[0] + box[2]; k++) {
      const to = ((j + 2 * y0) * src.width + k + 2 * x0) * 4;
      for (let c = 0; c < 4; c++) moved[to + c] = Math.round(((src.data[to - lo * 4 + c] as number) + (src.data[to - hi * 4 + c] as number)) / 2);
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) sum += moved[(((y + y0) * 2 + dy) * src.width + (x + x0) * 2 + dx) * 4 + c] as number;
        data[(y * w + x) * 4 + c] = Math.round(sum / 4);
      }
    }
  }
  return render.encodePng({ width: w, height: h, data });
}

test('Control (decision R1b): Figma\'s @2x box-filtered to 1x passes against Figma\'s @1x with 6:20 at the footprint R1 failed, and a real move fails', async () => {
  const dir = tempDir('aeb-preview-');
  await importAndValidate(dir, 'ui-card');
  const judge = async (name: string, png: Uint8Array) => {
    writeFileSync(path.join(dir, `${name}.png`), png);
    const r = await run(['verify', 'ui-card.aeir.json', '--against', 'figma', path.join(SCREENS, 'ui-card@1x.png'), '--candidate', `${name}.png`, '-o', name], dir);
    const res = JSON.parse(readFileSync(path.join(dir, name, 'compare.json'), 'utf8')) as CompareResult;
    const row = (res.text?.layers ?? []).find((t) => t.id === 'fig:6:20');
    assert.ok(row, 'the subtitle 6:20 is measured');
    return { r, res, row };
  };
  // the same file at two scales, no After Effects and no Skia: the footprint reads what AE's frame reads (-1.404 px)
  const self = await judge('self', figmaDown2x());
  assert.equal(self.r.code, 0, self.r.stderr);
  assert.equal(self.res.pass, true, JSON.stringify(self.res.text));
  assert.equal(self.row.pass, true, JSON.stringify(self.row));
  assert.deepEqual(self.row.bbox, [-1, 0, 0, 0]);
  assert.equal(self.row.centroid?.[0], -1.265);
  assert.equal(self.row.massCentroid?.[0], -0.058);
  assert.deepEqual(self.row.shift, [0, 0]);
  assert.ok((self.res.text?.layers ?? []).every((t) => t.pass === true), JSON.stringify(self.res.text));
  // a real move, whole 2x pixels before the box filter: 0.5 px passes where the footprint reads -1.91 px, the wrong sign, and
  // 1 px fails where the footprint reads -0.265 px
  const half = await judge('half', figmaDown2x(1));
  assert.equal(half.row.pass, true, JSON.stringify(half.row));
  assert.equal(half.row.centroid?.[0], -1.91);
  assert.deepEqual(half.row.shift, [0.5, 0]);
  const whole = await judge('whole', figmaDown2x(2));
  assert.equal(whole.r.code, 1);
  assert.equal(whole.row.pass, false, JSON.stringify(whole.row));
  assert.equal(whole.row.centroid?.[0], -0.265);
  assert.deepEqual(whole.row.shift, [1, 0]);
  assert.equal(whole.row.note, 'the ink moved 1, 0 px as a whole (gate 0.75 px)');
});

test('A true move of a text past the 0.55 em estimate reads what it is: "248" moved 1 px reads 1 and fails, and 0.5, 1.25 and 1.5 px read exactly', async () => {
  const dir = tempDir('aeb-preview-');
  const doc = await importAndValidate(dir, 'ui-card');
  const { leaves } = await compareRects(doc, null);
  const rect = leaves.find((l) => l.id === 'fig:6:23')?.rect;
  // 3 x 0.55 em of 18 px is 29.7 px; the ink ends at 34.3 px, so the 8 was cut and a true +1 px read 0.5 (and strayInk fired)
  assert.ok(rect && rect.width >= 36, JSON.stringify(rect));
  const box: [number, number, number, number] = [2 * Math.floor(rect.x) - 8, 2 * Math.floor(rect.y) - 8, 2 * Math.ceil(rect.width) + 16, 2 * Math.ceil(rect.height) + 16];
  const judge = async (name: string, png: Uint8Array): Promise<{ code: number; row: NonNullable<CompareResult['text']>['layers'][number] }> => {
    writeFileSync(path.join(dir, `${name}.png`), png);
    const r = await run(['verify', 'ui-card.aeir.json', '--against', 'figma', path.join(SCREENS, 'ui-card@1x.png'), '--candidate', `${name}.png`, '-o', name], dir);
    const res = JSON.parse(readFileSync(path.join(dir, name, 'compare.json'), 'utf8')) as CompareResult;
    const row = (res.text?.layers ?? []).find((t) => t.id === 'fig:6:23');
    assert.ok(row, 'the text is measured');
    return { code: r.code, row };
  };
  const one = await judge('one', figmaDown2x(2, box));
  assert.equal(one.code, 1);
  assert.deepEqual(one.row.shift, [1, 0]);
  assert.equal(one.row.pass, false, JSON.stringify(one.row));
  assert.match(one.row.note ?? '', /the ink moved 1, 0 px as a whole \(gate 0\.75 px\)/);
  for (const [px, pass] of [[0.5, true], [1.25, false], [1.5, false]] as const) {
    const { row } = await judge(`m${px}`, figmaDown2x(px * 2, box));
    assert.deepEqual(row.shift, [px, 0], JSON.stringify(row));
    assert.equal(row.pass, pass, JSON.stringify(row));
  }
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
  // Figma: the name's box is at x 98, y 171 in the card (absoluteBoundingBox 298, 371 minus the frame's 200, 200) and 124 wide
  // (the 0.55 em estimate is 121); the mask is that box grown by 2 px (a substituted face's glyphs overshoot the line box)
  assert.ok(name && Math.abs(name.x + 2 - 98) < 1 && Math.abs(name.y + 2 - 171) < 2 && Math.abs(name.width - 4 - 124) < 1, JSON.stringify(name));
});
