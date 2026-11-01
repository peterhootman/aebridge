// renderFrames over the minimal Lottie fixture (test/fixtures/lottie/minimal.json): frames 0, 15 and 30 written to
// PNGs and probed on a grid against a geometric model of the scene (the eased precomp ellipse, the rotating
// rounded rectangle with its centered stroke, the scaled image), plus fonts, fallbacks and the other backends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backendAvailability, collectFrames, parseLottie, pickBackend, planFonts, renderFrames, renderManifest, sampleFrames } from './index.ts';
import { decodePng, type Bitmap } from './pixels.ts';
import { anyFont, inkIn, minimalJson, near, px } from './test-util.ts';
import type { LottieDoc } from './types.ts';

const ELLIPSE = [230, 77, 51, 255];
const FILL = [242, 217, 51, 255];
const STROKE = [26, 51, 204, 255];
const IMAGE = [40, 90, 230, 255];
const EMPTY = [0, 0, 0, 0];

/** The fixture's ease: cubic bezier (0.333, 0) (0.667, 1) over frames 0..59. */
function ease(frame: number): number {
  const t = Math.min(1, Math.max(0, frame / 59));
  const bx = (s: number): number => 3 * (1 - s) * (1 - s) * s * 0.333 + 3 * (1 - s) * s * s * 0.667 + s * s * s;
  const by = (s: number): number => 3 * (1 - s) * s * s + s * s * s;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < t) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) / 2);
}

type Kind = 'ellipse' | 'fill' | 'stroke' | 'image' | 'empty' | null;

/** What the scene shows at a pixel center, or null within 1.5 px of any edge (anti-aliasing). */
function model(frame: number, x: number, y: number): Kind {
  const e = ease(frame);
  const margin = 1.5;
  // image: 4x4 at 1000 percent, anchor 2,2, position 40,240 -> [20, 60] x [220, 260]
  const di = Math.max(20 - x, x - 60, 220 - y, y - 260);
  if (di < -margin) return 'image';
  if (Math.abs(di) <= margin) return null;
  // ellipse: radius 60 around (100 + 200 e, 150)
  const de = Math.hypot(x - (100 + 200 * e), y - 150) - 60;
  if (de < -margin) return 'ellipse';
  if (Math.abs(de) <= margin) return null;
  // rect: 160 x 90, radius 12, centered at 200,150, rotated 90 e degrees clockwise; stroke 6 centered on the edge
  const a = (-90 * e * Math.PI) / 180;
  const dx = x - 200;
  const dy = y - 150;
  const lx = Math.abs(dx * Math.cos(a) - dy * Math.sin(a));
  const ly = Math.abs(dx * Math.sin(a) + dy * Math.cos(a));
  const qx = lx - (80 - 12);
  const qy = ly - (45 - 12);
  const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 12;
  if (Math.abs(d) < 3 - margin) return 'stroke';
  if (d < -3 - margin) return 'fill';
  if (d > 3 + margin) return 'empty';
  return null;
}

const COLOR: Record<Exclude<Kind, null>, number[]> = { ellipse: ELLIPSE, fill: FILL, stroke: STROKE, image: IMAGE, empty: EMPTY };

function probe(bmp: Bitmap, frame: number, skip?: (x: number, y: number) => boolean): { checked: Record<string, number>; bad: string[] } {
  const checked: Record<string, number> = {};
  const bad: string[] = [];
  for (let y = 2; y < 300; y += 6) {
    for (let x = 2; x < 400; x += 6) {
      if (skip?.(x, y)) continue;
      const k = model(frame, x + 0.5, y + 0.5);
      if (!k) continue;
      checked[k] = (checked[k] ?? 0) + 1;
      const got = px(bmp, x, y);
      const want = COLOR[k];
      const ok = k === 'empty' ? got[3] === 0 : near(got, want, 4);
      if (!ok) bad.push(`frame ${frame} (${x},${y}) ${k}: got ${got.join(',')}`);
    }
  }
  return { checked, bad };
}

const textBox = (x: number, y: number): boolean => x >= 100 && x <= 300 && y <= 118;

test('canvaskit renders frames 0, 15 and 30 of the minimal fixture to PNGs matching the scene model', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-render-'));
  try {
    const stream = renderFrames(minimalJson(), { frames: [0, 15, 30], scale: 1, fonts: [], assets: {}, backend: 'canvaskit' });
    const frames = await collectFrames(stream);
    assert.equal(stream.choice?.backend, 'canvaskit');
    assert.match(stream.engine, /canvaskit/);
    assert.deepEqual(frames.map((f) => f.frame), [0, 15, 30]);
    for (const f of frames) {
      const file = path.join(dir, `frame-${f.frame}.png`);
      writeFileSync(file, f.png);
      const bmp = decodePng(readFileSync(file));
      assert.equal(bmp.width, 400);
      assert.equal(bmp.height, 300);
      const { checked, bad } = probe(bmp, f.frame);
      assert.deepEqual(bad, [], bad.slice(0, 10).join('\n'));
      for (const k of ['ellipse', 'fill', 'stroke', 'image', 'empty']) assert.ok((checked[k] ?? 0) >= 4, `frame ${f.frame}: only ${checked[k] ?? 0} probes of ${k}`);
      // no fonts were supplied, so CanvasKit draws no text at all
      assert.equal(inkIn(bmp, 120, 20, 280, 40), 0);
    }
    // the precomp moved and the rect turned: the ellipse center at frame 0 is empty by frame 30
    const f0 = decodePng(frames[0]!.png);
    const f30 = decodePng(frames[2]!.png);
    assert.ok(near(px(f0, 100, 150), ELLIPSE));
    assert.deepEqual(px(f30, 100, 150), [0, 0, 0, 0]);
    assert.ok(stream.report.some((r) => r.code === 'RENDER_TEXT_NO_FONT'));
    assert.ok(stream.report.some((r) => r.code === 'FONT_SUBSTITUTED' && /Helvetica-Regular/.test(r.message)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scale 2 re-renders at twice the size (no resampling)', async () => {
  const [f] = await collectFrames(renderFrames(minimalJson(), { frames: [0], scale: 2, fonts: [], assets: {}, backend: 'canvaskit' }));
  const bmp = decodePng(f!.png);
  assert.equal(bmp.width, 800);
  assert.equal(bmp.height, 600);
  assert.ok(near(px(bmp, 200, 300), ELLIPSE));
  assert.ok(near(px(bmp, 80, 480), IMAGE));
});

test('a supplied face renders text ink; a missing face falls back to the first font with FONT_SUBSTITUTED', async (t) => {
  const font = anyFont('SomeOtherFace');
  if (!font) {
    t.skip('no font file on this machine');
    return;
  }
  const stream = renderFrames(minimalJson(), { frames: [0], scale: 1, fonts: [font], assets: {}, backend: 'canvaskit' });
  const [f] = await collectFrames(stream);
  const bmp = decodePng(f!.png);
  assert.ok(inkIn(bmp, 120, 20, 280, 100) > 200, 'text ink expected in the title box');
  const sub = stream.report.filter((r) => r.code === 'FONT_SUBSTITUTED');
  assert.equal(sub.length, 1);
  assert.match(sub[0]!.message, /fallback/);
  assert.equal(planFonts(parseLottie(minimalJson()), [font]).fallbackTextLayers, 1);
  // exact match by id: no substitution
  const exact = planFonts(parseLottie(minimalJson()), [{ ...font, id: 'Helvetica-Regular' }]);
  assert.equal(exact.report.length, 0);
  assert.equal(exact.fallbackTextLayers, 0);
});

test('image assets keyed by p replace data URLs; a missing one is reported', async () => {
  const doc = JSON.parse(minimalJson()) as LottieDoc;
  const img = doc.assets!.find((a) => a.id === 'img_0')!;
  const bytes = new Uint8Array(Buffer.from((img.p as string).split(',')[1]!, 'base64'));
  img.p = 'img_0.png';
  img.e = 0;
  const ok = renderFrames(doc, { frames: [0], scale: 1, fonts: [], assets: { 'img_0.png': bytes }, backend: 'canvaskit' });
  const [f] = await collectFrames(ok);
  assert.ok(near(px(decodePng(f!.png), 40, 240), IMAGE));
  assert.ok(!ok.report.some((r) => r.code === 'RENDER_ASSET_MISSING'));
  const missing = renderFrames(doc, { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'canvaskit' });
  const [g] = await collectFrames(missing);
  assert.deepEqual(px(decodePng(g!.png), 40, 240), [0, 0, 0, 0]);
  assert.ok(missing.report.some((r) => r.code === 'RENDER_ASSET_MISSING' && r.at === 'img_0'));
});

test('invalid input is refused with a RenderError code', () => {
  assert.throws(() => renderFrames('{not json', { frames: [0], scale: 1, fonts: [], assets: {} }), { code: 'RENDER_LOTTIE_INVALID' });
  assert.throws(() => renderFrames({ w: 10 } as unknown as LottieDoc, { frames: [0], scale: 1, fonts: [], assets: {} }), { code: 'RENDER_LOTTIE_INVALID' });
  assert.throws(() => renderFrames(minimalJson(), { frames: [0], scale: 0, fonts: [], assets: {} }), { code: 'RENDER_FRAME_INVALID' });
});

test('pickBackend: skottie-native promoted when installed, else canvaskit, browser for expressions when available, fallback items otherwise', () => {
  const doc = parseLottie(minimalJson());
  const all = { canvaskit: true, 'skottie-native': true, browser: true };
  const none = { canvaskit: true, 'skottie-native': false, browser: false };
  const plain = pickBackend(doc, 'auto', { availability: all });
  assert.equal(plain.backend, 'skottie-native');
  assert.deepEqual(plain.losses, []);
  assert.equal(pickBackend(doc, 'auto', { availability: none }).backend, 'canvaskit');
  const expr = structuredClone(doc);
  (expr.layers[3]!.ks as { r: Record<string, unknown> }).r.x = 'time * 10';
  const viaBrowser = pickBackend(expr, 'auto', { availability: all });
  assert.equal(viaBrowser.backend, 'browser');
  const noBrowser = pickBackend(expr, 'auto', { availability: none });
  assert.equal(noBrowser.backend, 'canvaskit');
  assert.ok(noBrowser.losses.some((l) => l.code === 'BACKEND_FALLBACK'));
  assert.ok(noBrowser.losses.some((l) => l.code === 'BACKEND_CANNOT_SHOW' && /expressions/.test(l.message)));
  const asked = pickBackend(doc, 'skottie-native', { availability: none });
  assert.equal(asked.backend, 'canvaskit');
  assert.ok(asked.losses.some((l) => l.code === 'BACKEND_FALLBACK'));
  // the lottie module's fidelity() is used when passed
  const custom = pickBackend(doc, 'canvaskit', { availability: all, fidelity: (_d, b) => [{ level: 'loss', code: 'BACKEND_CANNOT_SHOW', stage: 'render', message: `x on ${b}` }] });
  assert.equal(custom.losses[0]!.message, 'x on canvaskit');
});

test('manifest and frame sampling', async () => {
  const doc = parseLottie(minimalJson());
  assert.deepEqual(sampleFrames(doc, { count: 4 }), [0, 20, 39, 59]);
  assert.deepEqual(sampleFrames(doc, { every: 20 }), [0, 20, 40]);
  assert.deepEqual(sampleFrames(doc, { every: 20, last: true }), [0, 20, 40, 59]);
  assert.deepEqual(sampleFrames({ ip: 0, op: 61 }, { every: 20, last: true }), [0, 20, 40, 60]);
  assert.deepEqual(sampleFrames({ ip: 0, op: 12, fr: 30 }, { fps: 10 }), [0, 3, 6, 9]);
  assert.deepEqual(sampleFrames({ ip: 0, op: 12, fr: 29.97 }, { fps: 10 }), [0, 3, 6, 9]);
  assert.deepEqual(sampleFrames({ ip: 0, op: 12, fr: 12.5 }, { fps: 10 }), [0, 1, 3, 4, 5, 6, 8, 9, 10, 11]);
  assert.equal(sampleFrames(doc).length, 16);
  const stream = renderFrames(doc, { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'canvaskit' });
  await collectFrames(stream);
  const m = renderManifest(stream, doc, [0], 1);
  assert.equal(m.backend, 'canvaskit');
  assert.deepEqual(m.size, [400, 300]);
  assert.equal(m.fps, 30);
  assert.ok(m.report.some((r) => r.code === 'FONT_SUBSTITUTED'));
});

// A cold Chrome on a CI runner (Windows above all, a fresh profile per launch) can take longer than the 5 s product
// default to start; these tests check the backend's pixels, not its start-up time, so this is only a hang guard.
const CI_LAUNCH_MS = 300_000;

for (const backend of ['skottie-native', 'browser'] as const) {
  test(`${backend} backend agrees with the scene model outside the text box`, async (t) => {
    const avail = backendAvailability();
    if (!avail[backend]) {
      t.skip(`skipped: ${backend} is not available here (an optional package or a browser is missing)`);
      return;
    }
    const font = anyFont('Helvetica-Regular');
    const stream = renderFrames(minimalJson(), { frames: [0, 30], scale: 1, fonts: font ? [font] : [], assets: {}, backend, launchTimeoutMs: CI_LAUNCH_MS });
    const frames = await collectFrames(stream);
    assert.equal(stream.choice?.backend, backend, JSON.stringify(stream.report));
    for (const f of frames) {
      const bmp = decodePng(f.png);
      const { bad } = probe(bmp, f.frame, textBox);
      // lottie-web and Skottie antialias the same edges differently; allow a handful of edge probes
      assert.ok(bad.length <= 3, bad.slice(0, 10).join('\n'));
    }
    if (font) assert.ok(inkIn(decodePng(frames[0]!.png), 120, 20, 280, 100) > 200, 'text ink expected');
  });
}

test('browser and canvaskit frames agree through compare() at scale 2 (text box masked)', async (t) => {
  if (!backendAvailability().browser) {
    t.skip('skipped: the browser backend needs puppeteer-core and a Chrome or Edge, and this machine lacks one');
    return;
  }
  const opts = { frames: [30], scale: 2, fonts: [], assets: {} };
  const browser = renderFrames(minimalJson(), { ...opts, backend: 'browser', launchTimeoutMs: CI_LAUNCH_MS });
  const [b] = await collectFrames(browser);
  const [c] = await collectFrames(renderFrames(minimalJson(), { ...opts, backend: 'canvaskit' }));
  assert.equal(browser.choice?.backend, 'browser');
  assert.equal(decodePng(b!.png).width, 800);
  const { compare } = await import('./compare.ts');
  const r = compare(c!.png, b!.png, [{ id: 'rect', rect: { x: 110, y: 60, width: 180, height: 180 } }, { id: 'image', rect: { x: 20, y: 220, width: 40, height: 40 } }], [{ rect: { x: 100, y: 0, width: 200, height: 118 }, code: 'FONT_SUBSTITUTED' }], { threshold: 0.1, scale: 2 });
  assert.ok(r.pass, JSON.stringify({ windowDiff: r.windowDiff, layers: r.layers }));
});

test('a browser that cannot start falls through to canvaskit with BACKEND_FALLBACK naming the policies', async (t) => {
  const missing = renderFrames(minimalJson(), { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'browser', browserPath: '/no/such/chrome' });
  await collectFrames(missing);
  assert.equal(missing.choice?.backend, 'canvaskit');
  assert.ok(missing.choice?.losses.some((l) => l.code === 'BACKEND_FALLBACK'));
  if (process.platform === 'win32' || !backendAvailability('/bin/echo').browser) {
    t.diagnostic('puppeteer-core missing: launch-failure path not exercised');
    return;
  }
  const broken = renderFrames(minimalJson(), { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'browser', browserPath: '/bin/echo', launchTimeoutMs: 3000 });
  const [f] = await collectFrames(broken);
  assert.equal(broken.choice?.backend, 'canvaskit');
  assert.ok(near(px(decodePng(f!.png), 100, 150), ELLIPSE));
  const fb = broken.report.find((r) => r.code === 'BACKEND_FALLBACK');
  assert.ok(fb, JSON.stringify(broken.report));
  assert.match(fb!.message, /RemoteDebuggingAllowed/);
});

test('pickBackend auto with the measured table: Skottie unless the browser shows strictly more of the scene, native over wasm', () => {
  const doc = parseLottie(minimalJson());
  const all = { canvaskit: true, 'skottie-native': true, browser: true };
  const noNative = { ...all, 'skottie-native': false };
  const loss = (n: number) => Array.from({ length: n }, (_, k) => ({ level: 'loss' as const, code: 'BACKEND_CANNOT_SHOW', stage: 'render', message: `gap ${k}` }));
  // a Figma scene with tp mattes and a blur: both measured on Skottie, merge paths missing on the browser
  const figmaLike = pickBackend(doc, 'auto', { availability: all, fidelity: (_d, b) => (b === 'browser' ? loss(1) : []) });
  assert.equal(figmaLike.backend, 'skottie-native');
  assert.match(figmaLike.reason, /@napi-rs\/canvas/);
  assert.equal(pickBackend(doc, 'auto', { availability: noNative, fidelity: (_d, b) => (b === 'browser' ? loss(1) : []) }).backend, 'canvaskit');
  const foreign = pickBackend(doc, 'auto', { availability: all, fidelity: (_d, b) => (b === 'browser' ? [] : loss(2)) });
  assert.equal(foreign.backend, 'browser');
  assert.match(foreign.reason, /2 fewer loss/);
  const tie = pickBackend(doc, 'auto', { availability: all, fidelity: () => loss(1) });
  assert.equal(tie.backend, 'skottie-native', 'a tie stays on Skottie');
  assert.equal(tie.losses.length, 1, 'the losses listed are the chosen backend\'s');
  const noBrowser = pickBackend(doc, 'auto', { availability: { ...all, browser: false }, fidelity: (_d, b) => (b === 'browser' ? [] : loss(2)) });
  assert.equal(noBrowser.backend, 'skottie-native');
  assert.match(noBrowser.reason, /no browser backend/);
  // the wasm build wins only when the table gives it fewer losses
  const wasmBetter = pickBackend(doc, 'auto', { availability: all, fidelity: (_d, b) => (b === 'skottie-native' ? loss(2) : b === 'canvaskit' ? loss(1) : loss(3)) });
  assert.equal(wasmBetter.backend, 'canvaskit');
});

test('the choice is recorded: BACKEND_CHOSEN in the report and the reason in the manifest', async () => {
  const doc = parseLottie(minimalJson());
  const stream = renderFrames(doc, { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'canvaskit' });
  await collectFrames(stream);
  const chosen = stream.report.find((r) => r.code === 'BACKEND_CHOSEN');
  assert.ok(chosen, JSON.stringify(stream.report));
  assert.equal(chosen.level, 'info');
  assert.deepEqual((chosen.data as { backend: string }).backend, 'canvaskit');
  assert.match(renderManifest(stream, doc, [0], 1).reason, /requested: --backend canvaskit/);
});

test('backend selection on the measured table: what each scene gets and what the choice lists', async () => {
  const { fidelity } = await import('../lottie/index.ts');
  const table = (doc: LottieDoc, b: 'canvaskit' | 'skottie-native' | 'browser'): ReturnType<typeof fidelity> => fidelity(doc as never, b);
  const all = { canvaskit: true, 'skottie-native': true, browser: true };
  const wasmOnly = { canvaskit: true, 'skottie-native': false, browser: false };
  const sp = (k: unknown): { a: 0; k: unknown } => ({ a: 0, k });
  const layer = (extra: Record<string, unknown>): LottieDoc['layers'][number] => ({ ty: 4, nm: 'L', ln: 'cl:x', ks: {}, ip: 0, op: 10, st: 0, shapes: [], ...extra });
  const scene = (extra: Record<string, unknown>): LottieDoc => ({ fr: 30, ip: 0, op: 10, w: 10, h: 10, layers: [layer(extra)] });
  const pick = (doc: LottieDoc, availability = all): ReturnType<typeof pickBackend> => pickBackend(doc, 'auto', { availability, fidelity: table });
  const features = (c: ReturnType<typeof pickBackend>): string[] => c.losses.map((l) => (l.data as { feature: string }).feature);

  // a plain scene stays on Skottie, and on the wasm build when the native one is not installed
  assert.equal(pick(scene({})).backend, 'skottie-native');
  assert.equal(pick(scene({}), wasmOnly).backend, 'canvaskit');
  // what Skottie cannot draw and lottie-web can sends the scene to the browser, with the loss in the reason
  const expr = pick(scene({ ks: { o: { a: 0, k: 100, x: 'value' } } }));
  assert.equal(expr.backend, 'browser');
  assert.match(expr.reason, /lottie-web 1 fewer/);
  const mask = pick(scene({ masksProperties: [{ mode: 'a', inv: false, pt: sp({}), o: sp(100), x: sp(-5) }] }));
  assert.equal(mask.backend, 'browser', 'mask expansion');
  // merge paths and blend Add stay on Skottie: the browser has the loss there
  const merge = pick(scene({ shapes: [{ ty: 'gr', it: [{ ty: 'mm', mm: 1 }, { ty: 'tr' }] }] }));
  assert.equal(merge.backend, 'skottie-native');
  assert.deepEqual(features(merge), []);
  // a scene with one loss on each side stays on Skottie, and lists Skottie's loss
  const both = pick(scene({ shapes: [{ ty: 'gr', it: [{ ty: 'mm', mm: 1 }, { ty: 'tr' }] }], masksProperties: [{ mode: 'a', inv: false, pt: sp({}), o: sp(100), x: sp(-5) }] }));
  assert.equal(both.backend, 'skottie-native');
  assert.deepEqual(features(both), ['mask-expansion']);
  // text animators are measured on Skottie now: they stay there, and what shows differently is listed at warn
  const selector = { t: 0, xe: sp(0), ne: sp(0), a: sp(100), b: 1, rn: 0, sh: 5, r: 1, sm: sp(100), s: sp(0), e: sp(50), o: sp(0) };
  const text = pick(scene({ ty: 5, t: { d: { k: [] }, a: [{ nm: 'a', s: selector, a: { t: sp(10), p: sp([0, 1, 0]) } }] } }));
  assert.equal(text.backend, 'skottie-native');
  assert.deepEqual(text.losses.map((l) => [l.level, (l.data as { feature: string }).feature]).sort(), [], 'Skottie draws what AE draws for both (handoff/textcases-01)');
  // a text range: Skottie draws what AE draws, which the browser does not on opacity and tracking, and a reveal is the same everywhere
  const ranged = (a: Record<string, unknown>, sel: Record<string, unknown>, d: Record<string, unknown> = {}): LottieDoc => scene({ ty: 5, t: { d: { k: [{ s: { t: 'HI', ...d }, t: 0 }] }, a: [{ nm: 'a', s: { ...selector, sh: 1, e: sp(100), ...sel }, a }] } });
  const moving = { s: { a: 1, k: [{ t: 0, s: [0], e: [100] }, { t: 30, s: [100] }] } };
  const rows = (p: ReturnType<typeof pick>): string[] => p.losses.map((l) => `${l.level} ${(l.data as { feature: string }).feature}`).filter((r) => r.includes('text-range'));
  for (const [s, want] of [
    [ranged({ o: sp(0) }, moving), []],
    [ranged({ o: sp(50) }, moving), []],
    [ranged({ p: sp([0, 10, 0]) }, moving), []],
    [ranged({ t: sp(10) }, moving), []],
    [ranged({ o: sp(0) }, moving, { t: 'HI\rHI' }), []],
    [ranged({ o: sp(0) }, { ...moving, b: 3 }, { t: 'HI\rHI' }), []],
    [ranged({ o: sp(0) }, {}), []],
  ] as [LottieDoc, string[]][]) {
    const chosen = pick(s);
    assert.equal(chosen.backend, 'skottie-native');
    assert.deepEqual(rows(chosen), want);
  }
  const forced = pickBackend(ranged({ o: sp(50) }, moving), 'browser', { availability: all, fidelity: table });
  assert.deepEqual(rows(forced), ['warn text-range-opacity'], 'asked for by name, it says what it draws differently');
  // an unavailable browser: Skottie, its losses still listed, nothing silent
  const noBrowser = pick(scene({ ks: { o: { a: 0, k: 100, x: 'value' } } }), { ...all, browser: false });
  assert.equal(noBrowser.backend, 'skottie-native');
  assert.deepEqual(noBrowser.losses.map((l) => l.code), ['BACKEND_FALLBACK', 'BACKEND_CANNOT_SHOW'], 'the banner, then the gap');
  assert.equal((noBrowser.losses[1]?.data as { feature: string }).feature, 'expressions');
  // an explicit backend is taken as asked, with its own list
  const asked = pickBackend(scene({ shapes: [{ ty: 'gr', it: [{ ty: 'mm', mm: 1 }, { ty: 'tr' }] }] }), 'browser', { availability: all, fidelity: table });
  assert.equal(asked.backend, 'browser');
  assert.deepEqual(features(asked), ['merge-paths']);
});

test('the render stream reports BACKEND_CANNOT_SHOW for what the chosen backend cannot show', async () => {
  const { fidelity } = await import('../lottie/index.ts');
  const doc = parseLottie(minimalJson());
  (doc.layers[3] as { masksProperties?: unknown[] }).masksProperties = [{ mode: 'a', inv: false, pt: { a: 0, k: { c: true, v: [[0, 0], [400, 0], [400, 300]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] } }, o: { a: 0, k: 100 }, x: { a: 0, k: -4 } }];
  const stream = renderFrames(doc, { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'canvaskit', fidelity: (d, b) => fidelity(d as never, b) });
  await collectFrames(stream);
  const manifest = renderManifest(stream, doc, [0], 1);
  assert.ok(manifest.fidelity.some((l) => l.code === 'BACKEND_CANNOT_SHOW' && l.level === 'loss' && (l.data as { feature: string }).feature === 'mask-expansion'), JSON.stringify(manifest.fidelity));
});
