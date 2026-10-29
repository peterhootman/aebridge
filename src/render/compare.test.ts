// compare() per section 12.7: identical, shifted and partially different images, per-layer ratios and boxes,
// masks, the windowed global gate, size mismatch and the opt-in resample, odd-offset buffers, and the outputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compare, compareReport, maxWindowCount } from './compare.ts';
import { blank, decodePng, encodePng, fillRect, type Bitmap } from './pixels.ts';

const W = 200;
const H = 100;

/** A white frame with a red 40x40 square at (x, y) and a blue 30x30 square at (140, 40). */
function scene(redX: number, redY: number, blueColor: [number, number, number, number] = [30, 60, 220, 255]): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  fillRect(b, redX, redY, 40, 40, [220, 30, 30, 255]);
  fillRect(b, 140, 40, 30, 30, blueColor);
  return b;
}

const layers = [
  { id: 'red', rect: { x: 20, y: 20, width: 40, height: 40 } },
  { id: 'blue', rect: { x: 140, y: 40, width: 30, height: 30 } },
];

test('identical images pass with zero diff everywhere', () => {
  const png = encodePng(scene(20, 20));
  const r = compare(png, png, layers, [], { threshold: 0.1, scale: 1 });
  assert.equal(r.pass, true);
  assert.equal(r.global, 0);
  assert.equal(r.windowDiff, 0);
  assert.equal(r.engine, 'pixelmatch');
  assert.equal(r.version, '8.0.0');
  assert.equal(r.maxWindowDiff, 28);
  assert.equal(r.windowSize, 16);
  assert.equal(r.resampled, false);
  for (const l of r.layers) {
    assert.equal(l.diffPixels, 0);
    assert.equal(l.ratio, 0);
    assert.equal(l.diffBBox, null);
    assert.equal(l.pass, true);
  }
  assert.deepEqual(r.worst, []);
  assert.deepEqual(compareReport(r), []);
});

test('a 4 px shift fails the moved layer only, with its ratio and diff box', () => {
  const ref = encodePng(scene(20, 20));
  const cand = encodePng(scene(24, 20));
  const r = compare(ref, cand, layers, [], { threshold: 0.1, scale: 1 });
  const red = r.layers.find((l) => l.id === 'red')!;
  const blue = r.layers.find((l) => l.id === 'blue')!;
  // inside the red rect [20, 60) the candidate lost columns 20..23: 4 x 40 = 160 of 1600 pixels
  assert.equal(red.diffPixels, 160);
  assert.equal(red.ratio, 0.1);
  assert.equal(red.mismatch, red.ratio);
  assert.deepEqual(red.diffBBox, [20, 20, 4, 40]);
  assert.equal(red.pass, false);
  assert.equal(blue.diffPixels, 0);
  assert.equal(blue.pass, true);
  assert.equal(r.layers[0]!.id, 'red', 'sorted by ratio, worst first');
  assert.deepEqual(r.worst, ['red']);
  // 160 pixels left plus 160 gained right of the rect, out of 20000
  assert.equal(r.global, 320 / (W * H));
  assert.ok(r.windowDiff > 28, `windowDiff ${r.windowDiff}`);
  assert.equal(r.pass, false);
  const items = compareReport(r, 'verify');
  assert.deepEqual(items.map((i) => i.code), ['COMPARE_FAILED', 'COMPARE_SUMMARY', 'COMPARE_WINDOW_DIFF', 'COMPARE_LAYER_DIFF']);
  assert.equal(items[0]!.level, 'error', 'a failed gate is an error, so the command exits 1');
  assert.equal(items[3]!.at, 'red');
  assert.deepEqual((items[1]!.data as { worst: { id: string }[] }).worst.map((w) => w.id), ['red'], 'the worst layers lead report.md');
  assert.equal(items[1]!.stage, 'verify');
});

test('a partially different layer: a recolored half of the blue square gives ratio 0.5; a masked region is excluded', () => {
  const ref = scene(20, 20);
  const cand = scene(20, 20);
  fillRect(cand, 140, 40, 15, 30, [30, 200, 60, 255]);
  const a = encodePng(ref);
  const b = encodePng(cand);
  const r = compare(a, b, layers, [], { threshold: 0.1, scale: 1 });
  const blue = r.layers.find((l) => l.id === 'blue')!;
  assert.equal(blue.diffPixels, 450);
  assert.equal(blue.ratio, 0.5);
  assert.deepEqual(blue.diffBBox, [140, 40, 15, 30]);
  assert.equal(r.layers.find((l) => l.id === 'red')!.ratio, 0);
  // mask the left third of the blue square: 10 of its 15 changed columns are skipped
  const masked = [{ rect: { x: 140, y: 40, width: 10, height: 30 }, code: 'FONT_SUBSTITUTED', layer: 'blue' }];
  const m = compare(a, b, layers, masked, { threshold: 0.1, scale: 1 });
  const mb = m.layers.find((l) => l.id === 'blue')!;
  assert.equal(mb.diffPixels, 150);
  assert.equal(mb.ratio, 150 / 600);
  assert.equal(mb.maskedRatio, 300 / 900);
  assert.deepEqual(m.masked, [{ rect: [140, 40, 10, 30], code: 'FONT_SUBSTITUTED', layer: 'blue' }]);
  // a small change under the layer ratio passes that layer
  const tiny = scene(20, 20);
  fillRect(tiny, 140, 40, 4, 4, [30, 200, 60, 255]);
  const t = compare(a, encodePng(tiny), layers, [], { threshold: 0.1, scale: 1 });
  const tb = t.layers.find((l) => l.id === 'blue')!;
  assert.equal(tb.ratio, 16 / 900);
  assert.equal(tb.pass, true);
  assert.equal(t.windowDiff, 16);
  assert.equal(t.pass, true);
});

test('scale maps comp-pixel rects onto a 2x frame', () => {
  const big = (x: number): Bitmap => {
    const b = blank(W * 2, H * 2, [255, 255, 255, 255]);
    fillRect(b, x * 2, 40, 80, 80, [220, 30, 30, 255]);
    return b;
  };
  const r = compare(encodePng(big(20)), encodePng(big(22)), [{ id: 'red', rect: { x: 20, y: 20, width: 40, height: 40 } }], [], { threshold: 0.1, scale: 2 });
  assert.equal(r.scale, 2);
  assert.equal(r.maxWindowDiff, 56);
  const red = r.layers[0]!;
  assert.equal(red.diffPixels, 4 * 80);
  assert.equal(red.ratio, (4 * 80) / (80 * 80));
  assert.deepEqual(red.rect, [20, 20, 40, 40]);
});

test('alpha is composited over the background before comparing', () => {
  const opaque = blank(W, H, [255, 255, 255, 255]);
  const clear = blank(W, H, [0, 0, 0, 0]);
  const r = compare(encodePng(opaque), encodePng(clear), layers, [], { threshold: 0.1, scale: 1 });
  assert.equal(r.global, 0);
  // over a black comp background the transparent frame reads black, so every pixel differs from the white one
  const dark = compare(encodePng(opaque), encodePng(clear), layers, [], { threshold: 0.1, scale: 1, background: '#000000' });
  assert.equal(dark.global, 1);
});

test('different sizes throw COMPARE_SIZE_MISMATCH unless resample is asked for', () => {
  const ref = encodePng(scene(20, 20));
  const half = blank(W / 2, H / 2, [255, 255, 255, 255]);
  fillRect(half, 10, 10, 20, 20, [220, 30, 30, 255]);
  fillRect(half, 70, 20, 15, 15, [30, 60, 220, 255]);
  assert.throws(() => compare(ref, encodePng(half), layers, [], { threshold: 0.1, scale: 1 }), (err: Error & { code?: string; details?: unknown }) => {
    assert.equal(err.code, 'COMPARE_SIZE_MISMATCH');
    assert.match(err.message, /200x100.*100x50/);
    return true;
  });
  const r = compare(ref, encodePng(half), layers, [], { threshold: 0.1, scale: 1, resample: true });
  assert.equal(r.resampled, true);
  assert.equal(r.layers.find((l) => l.id === 'red')!.ratio, 0);
  assert.ok(compareReport(r).some((i) => i.code === 'COMPARE_RESAMPLED'));
  assert.throws(() => compare(new Uint8Array([1, 2, 3]), ref, layers, [], { threshold: 0.1, scale: 1 }), { code: 'COMPARE_DECODE_FAILED' });
});

test('PNG bytes at an odd byte offset still compare (aligned copies for pixelmatch)', () => {
  const png = encodePng(scene(20, 20));
  const backing = new Uint8Array(png.length + 3);
  backing.set(png, 3);
  const odd = backing.subarray(3);
  assert.equal(odd.byteOffset % 4, 3);
  const r = compare(odd, png, layers, [], { threshold: 0.1, scale: 1 });
  assert.equal(r.global, 0);
});

test('outDir receives diff.png, compare.json and one crop per failing layer', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-compare-'));
  try {
    const r = compare(encodePng(scene(20, 20)), encodePng(scene(26, 20)), [...layers, { id: 'cl:01/weird name', rect: { x: 20, y: 20, width: 40, height: 40 } }], [], { threshold: 0.1, scale: 1, outDir: dir });
    const diff = decodePng(readFileSync(path.join(dir, 'diff.png')));
    assert.equal(diff.width, W);
    // a pixel the candidate lost (lighter in the candidate) is red; one it gained (darker) is magenta
    assert.deepEqual(Array.from(diff.data.subarray((30 * W + 21) * 4, (30 * W + 21) * 4 + 3)), [255, 0, 0]);
    assert.deepEqual(Array.from(diff.data.subarray((30 * W + 62) * 4, (30 * W + 62) * 4 + 3)), [255, 0, 255]);
    const json = JSON.parse(readFileSync(path.join(dir, 'compare.json'), 'utf8'));
    assert.equal(json.engine, 'pixelmatch');
    assert.equal(json.layers.length, 3);
    assert.equal(Object.keys(json.crops).length, 2);
    assert.equal(json.crops.red, path.join('crops', 'red.png'));
    assert.equal(json.crops['cl:01/weird name'], path.join('crops', 'cl_01_weird_name.png'));
    const crop = decodePng(readFileSync(path.join(dir, json.crops.red)));
    assert.equal(crop.width, 40 * 3 + 8);
    assert.equal(crop.height, 40);
    assert.ok(!existsSync(path.join(dir, 'crops', 'blue.png')));
    assert.deepEqual(r.crops, json.crops);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('maxWindowCount matches pixelmatch windowed counts', () => {
  const mask = new Uint8Array(50 * 40);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 9; x++) mask[y * 50 + x] = 1;
  mask[30 * 50 + 45] = 1;
  assert.equal(maxWindowCount(mask, 50, 40, 16), 40);
  assert.equal(maxWindowCount(mask, 50, 40, 2), 4);
});

test('odiff engine gives the same per-layer answer when installed', (t) => {
  const ref = encodePng(scene(20, 20));
  const cand = encodePng(scene(24, 20));
  let r;
  try {
    r = compare(ref, cand, layers, [], { threshold: 0.1, scale: 1, engine: 'odiff' });
  } catch (err) {
    if ((err as { code?: string }).code === 'COMPARE_ENGINE_UNAVAILABLE') {
      t.skip('odiff-bin is not installed or cannot run here');
      return;
    }
    throw err;
  }
  assert.equal(r.engine, 'odiff');
  assert.equal(r.version, '4.5.0');
  const red = r.layers.find((l) => l.id === 'red')!;
  assert.equal(red.diffPixels, 160);
  assert.equal(r.layers.find((l) => l.id === 'blue')!.diffPixels, 0);
  assert.ok(r.windowDiff > 28);
});
