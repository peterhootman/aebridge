// Contact sheet, GIF, MP4, preview.html and the static server, on frames rendered from the minimal fixture.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { collectFrames, gif, mp4, previewHtml, renderFrames, serve, sheet } from './index.ts';
import { CELL_H, drawText, textWidth } from './font5x7.ts';
import { blank, decodePng } from './pixels.ts';
import { findFfmpeg } from './mp4.ts';
import { anyFont, decodeGif, minimalJson, near, px } from './test-util.ts';
import { importOptional, findBrowser, resolveOptional } from './optional.ts';
import type { RenderedFrame } from './types.ts';

let frames: RenderedFrame[] = [];

before(async () => {
  frames = await collectFrames(renderFrames(minimalJson(), { frames: [0, 15, 30], scale: 1, fonts: [], assets: {}, backend: 'canvaskit' }));
});

test('contact sheet: tile size, grid, header and the stamped frame labels', () => {
  const res = sheet(frames, { fps: 30, title: 'Minimal', backend: 'canvaskit', fidelityCount: 2, fallbackTextLayers: 1 });
  assert.equal(res.tileWidth, 320);
  assert.equal(res.tileHeight, 240);
  assert.equal(res.columns, 2);
  assert.equal(res.rows, 2);
  const img = decodePng(res.png);
  assert.equal(img.width, res.width);
  assert.equal(img.height, res.height);
  assert.equal(res.width, 2 * 320 + 2);
  assert.equal(res.height, res.headerHeight + 2 + 2 * 240 + 2);
  // three header lines: title and badge, stats, the fallback-font count
  assert.equal(res.headerHeight, 3 * (CELL_H * 2 + 4) + 8);
  assert.deepEqual(px(img, 1, 1), [32, 32, 36, 255]);
  assert.deepEqual(res.tiles.map((t) => [t.frame, t.x, t.y]), [
    [0, 0, res.headerHeight + 2],
    [15, 322, res.headerHeight + 2],
    [30, 0, res.headerHeight + 2 + 242],
  ]);
  // each label reads exactly "<frame>  <seconds>S": glyph pixels white, the rest of the box dark
  for (const t of res.tiles) {
    const label = `${t.frame}  ${(t.frame / 30).toFixed(2)}s`;
    const lw = textWidth(label, 1);
    const mask = blank(lw, 7);
    drawText(mask, 0, 0, label, [255, 255, 255, 255], 1);
    const ox = t.x + 3;
    const oy = t.y + res.tileHeight - (CELL_H + 2);
    let on = 0;
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < lw; x++) {
        const glyph = (mask.data[(y * lw + x) * 4 + 3] as number) > 0;
        const p = px(img, ox + x, oy + y);
        if (glyph) {
          on++;
          assert.deepEqual(p, [255, 255, 255, 255], `frame ${t.frame} label pixel ${x},${y}`);
        } else {
          assert.ok(p[0] < 160, `frame ${t.frame} label background ${x},${y} is ${p.join(',')}`);
        }
      }
    }
    assert.ok(on > 20);
  }
  // the scene itself is in the tile, scaled by 0.8: the ellipse center of frame 0 at (80, 120)
  assert.ok(near(px(img, 80, res.headerHeight + 2 + 120), [230, 77, 51, 255], 6));
  // transparent pixels show the checkerboard, not black
  const bg = px(img, 310, res.headerHeight + 2 + 5);
  assert.ok(bg[0] >= 230 && bg[3] === 255);
});

test('gif: decodes to the rendered frames at 10 fps, looping, transparent areas on white', () => {
  const bytes = gif(frames);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), 'GIF89a');
  const g = decodeGif(bytes);
  assert.equal(g.width, 400);
  assert.equal(g.height, 300);
  assert.equal(g.loop, 0);
  assert.equal(g.frames.length, 3);
  for (const f of g.frames) assert.equal(f.delayMs, 100);
  const at = (i: number, x: number, y: number): number[] => Array.from(g.frames[i]!.rgba.subarray((y * 400 + x) * 4, (y * 400 + x) * 4 + 4));
  assert.ok(near(at(0, 100, 150), [230, 77, 51, 255], 10), at(0, 100, 150).join(','));
  assert.ok(near(at(2, 100, 150), [255, 255, 255, 255], 10), at(2, 100, 150).join(','));
  assert.ok(near(at(1, 40, 240), [40, 90, 230, 255], 10));
  const small = decodeGif(gif(frames, { maxSize: 200, fps: 5 }));
  assert.equal(small.width, 200);
  assert.equal(small.height, 150);
  assert.equal(small.frames[0]!.delayMs, 200);
});

test('mp4: written through ffmpeg when present, else skipped with a notice', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-mp4-'));
  try {
    const out = path.join(dir, 'motion.mp4');
    const res = await mp4(frames, { out, fps: 30 });
    if (!findFfmpeg() && !resolveOptional('h264-mp4-encoder')) {
      assert.equal(res.written, false);
      assert.equal(res.encoder, 'none');
      assert.equal(res.report[0]!.code, 'RENDER_MP4_SKIPPED');
      t.diagnostic('no encoder: skip path checked');
      return;
    }
    assert.equal(res.written, true, JSON.stringify(res.report));
    const head = readFileSync(out).subarray(4, 8).toString('latin1');
    assert.equal(head, 'ftyp');
    if (resolveOptional('h264-mp4-encoder')) {
      const out2 = path.join(dir, 'wasm.mp4');
      const r2 = await mp4(frames, { out: out2, fps: 30, encoder: 'h264-mp4-encoder' });
      assert.equal(r2.encoder, 'h264-mp4-encoder');
      assert.equal(readFileSync(out2).subarray(4, 8).toString('latin1'), 'ftyp');
    }
    const none = await mp4(frames, { out: path.join(dir, 'x.mp4'), fps: 30, encoder: 'ffmpeg', ffmpegPath: path.join(dir, 'no-such-ffmpeg') });
    assert.equal(none.written, false);
    assert.deepEqual(none.report.map((r) => r.code), ['RENDER_MP4_FAILED', 'RENDER_MP4_SKIPPED']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function hostileDoc(): string {
  const doc = JSON.parse(minimalJson());
  doc.nm = 'Title </script><script>alert(1)</script> & "quotes"';
  doc.layers[0].nm = '</SCRIPT><!-- \u2028 line sep \u2029 para';
  return JSON.stringify(doc);
}

function scriptBodies(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) out.push(m[1] as string);
  return out;
}

test('previewHtml: self-contained, escaped, no stray </script, payload round-trips', () => {
  const html = previewHtml(hostileDoc(), { title: 'A <b>title</b>' });
  assert.ok(html.startsWith('<!doctype html>'));
  const opens = (html.match(/<script\b/gi) ?? []).length;
  const closes = (html.match(/<\/script/gi) ?? []).length;
  assert.equal(opens, 3);
  assert.equal(closes, 3, 'every </script in the page closes one of the three script elements');
  for (const tag of ['html', 'head', 'body']) {
    assert.equal((html.match(new RegExp(`<${tag}\\b`, 'g')) ?? []).length, 1, `one <${tag}>`);
    assert.equal((html.match(new RegExp(`</${tag}>`, 'g')) ?? []).length, 1, `one </${tag}>`);
  }
  assert.ok(!/<b>title<\/b>/.test(html));
  assert.ok(html.includes('A &lt;b&gt;title&lt;/b&gt;'));
  assert.ok(!html.includes('\u2028') && !html.includes('\u2029'));
  // nothing is fetched: no external script, stylesheet or image references
  assert.ok(!/<script[^>]+\bsrc=/i.test(html));
  assert.ok(!/<link\b/i.test(html));
  assert.ok(!/<img\b/i.test(html));
  const bodies = scriptBodies(html);
  assert.equal(bodies.length, 3);
  assert.ok(bodies[0]!.includes('lottie'), 'lottie-web is inlined');
  const payload = JSON.parse(bodies[1]!);
  assert.equal(payload.doc.layers[0].nm, '</SCRIPT><!-- \u2028 line sep \u2029 para');
  assert.equal(payload.layers.length, 5, 'four top-level layers plus the precomp child');
  assert.deepEqual(payload.layers[3].path, [2, 0]);
  assert.deepEqual(payload.missingFaces, ['Helvetica-Regular']);
  // images stay data URLs; a map-backed image is inlined as one
  const doc = JSON.parse(minimalJson());
  const bytes = Buffer.from(doc.assets[0].p.split(',')[1], 'base64');
  doc.assets[0].p = 'img_0.png';
  doc.assets[0].e = 0;
  const html2 = previewHtml(doc, { assets: { 'img_0.png': new Uint8Array(bytes) } });
  const p2 = JSON.parse(scriptBodies(html2)[1]!);
  assert.match(p2.doc.assets[0].p, /^data:image\/png;base64,/);
  assert.equal(p2.doc.assets[0].e, 1);
});

test('previewHtml registers supplied faces under unique families', () => {
  const font = anyFont('Helvetica-Regular') ?? { id: 'Helvetica-Regular', family: 'Fake', style: 'Regular', bytes: new Uint8Array([0, 1, 0, 0, 1, 2, 3]) };
  const payload = JSON.parse(scriptBodies(previewHtml(minimalJson(), { fonts: [font] }))[1]!);
  assert.equal(payload.fonts.length, 1);
  assert.equal(payload.fonts[0].family, 'aeb-font-0');
  assert.deepEqual(payload.fonts[0].faces, ['Helvetica-Regular']);
  assert.equal(payload.doc.fonts.list[0].fFamily, 'aeb-font-0');
  assert.deepEqual(payload.missingFaces, []);
});

interface Page {
  setContent(html: string, o: { waitUntil: string }): Promise<void>;
  waitForSelector(sel: string, o: { timeout: number }): Promise<unknown>;
  evaluate<T>(fn: string): Promise<T>;
  on(ev: string, cb: (e: Error) => void): void;
  click(sel: string): Promise<void>;
}

test('preview.html opens in the system browser: loads, lists layers, toggles one, no page errors', async (t) => {
  const exe = findBrowser();
  const pptr = await importOptional<{ default?: { launch(o: unknown): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }> } }>('puppeteer-core');
  if (!exe || !pptr?.default) {
    t.skip('puppeteer-core or Chrome is not available');
    return;
  }
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'aeb-preview-'));
  const browser = await pptr.default.launch({ executablePath: exe, headless: true, pipe: true, userDataDir, args: ['--no-first-run', '--disable-gpu'], timeout: 30000 });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const font = anyFont('Helvetica-Regular');
    await page.setContent(previewHtml(hostileDoc(), font ? { fonts: [font] } : {}), { waitUntil: 'load' });
    await page.waitForSelector('body[data-ready="true"]', { timeout: 15000 });
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate<number>('document.querySelectorAll("#layers li").length'), 5);
    assert.equal(await page.evaluate<number>('Math.round(window.aebAnimation.totalFrames)'), 60);
    assert.equal(await page.evaluate<string>('document.title'), 'Title </script><script>alert(1)</script> & "quotes"');
    if (font) assert.equal(await page.evaluate<string | null>('document.body.getAttribute("data-font-error")'), null);
    else assert.equal(await page.evaluate<string | null>('document.body.getAttribute("data-font-error")'), 'true');
    // hide the rect layer (top-level index 3) and check its SVG group is hidden
    await page.evaluate('document.querySelectorAll("#layers input")[4].click()');
    const vis = await page.evaluate<string>('(function(){var e=window.aebAnimation.renderer.elements[3];return (e.baseElement||e.layerElement).style.visibility})()');
    assert.equal(vis, 'hidden');
    await page.evaluate('document.getElementById("scrub").value = "30"; document.getElementById("scrub").dispatchEvent(new Event("input"))');
    assert.equal(await page.evaluate<number>('Math.round(window.aebAnimation.currentFrame)'), 30);
  } finally {
    await browser.close();
    // Chrome's helpers on Windows hold the profile for a moment after close()
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

function get(port: number, p: string): Promise<{ status: number; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('serve: 127.0.0.1 only, preview.html at /, MIME types, no path escapes', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'aeb-serve-'));
  const outside = path.join(path.dirname(root), `${path.basename(root)}-secret.txt`);
  writeFileSync(outside, 'secret');
  writeFileSync(path.join(root, 'preview.html'), '<!doctype html><title>x</title>');
  writeFileSync(path.join(root, 'manifest.json'), '{"a":1}');
  const s = await serve(root, 0);
  try {
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const addr = s.server.address();
    assert.equal(typeof addr === 'object' && addr ? addr.address : '', '127.0.0.1');
    const index = await get(s.port, '/');
    assert.equal(index.status, 200);
    assert.match(index.type, /^text\/html/);
    const json = await get(s.port, '/manifest.json');
    assert.match(json.type, /^application\/json/);
    assert.equal(json.body, '{"a":1}');
    assert.equal((await get(s.port, '/missing.png')).status, 404);
    for (const evil of [`/../${path.basename(outside)}`, `/%2e%2e/${path.basename(outside)}`, `/..%2f${path.basename(outside)}`]) {
      const r = await get(s.port, evil);
      assert.notEqual(r.body, 'secret', evil);
      assert.ok(r.status === 403 || r.status === 404, `${evil} -> ${r.status}`);
    }
  } finally {
    await s.close();
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
  assert.ok(!existsSync(root));
});
