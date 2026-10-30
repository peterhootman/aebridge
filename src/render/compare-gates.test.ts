// The geometric gates and the unmeasured state of compare() (12.7, fix round 2): a 1 px shift fails, anti-aliasing
// jitter under half a pixel passes, a symmetric grow or shrink by 1.5 px fails on the ink span, text leaves use the
// D1 text gates in CompareResult.text, unmeasured leaves and fully masked layers are pass null (never a silent pass) and listed by
// COMPARE_UNCHECKED, a mask keeps its holes scored, a matted frame is unmatted, and an ungated leaf never fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, compareReport, GEOMETRY_GATES } from './compare.ts';
import { blank, encodePng, type Bitmap } from './pixels.ts';

const W = 120;
const H = 80;

/** A white frame with a dark rect drawn with exact box coverage (so fractional edges anti-alias). */
function rectScene(x0: number, y0: number, x1: number, y1: number, color: [number, number, number] = [20, 20, 20]): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  for (let y = 0; y < H; y++) {
    const cy = Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
    for (let x = 0; x < W; x++) {
      const cx = Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0));
      const c = cx * cy;
      if (c <= 0) continue;
      const o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) b.data[o + k] = Math.round(255 * (1 - c) + (color[k] as number) * c);
    }
  }
  return b;
}

const leaf = (text = false) => [{ id: 'box', rect: { x: 30, y: 20, width: 40, height: 30 }, text }];
const run = (cand: Bitmap, opts: { text?: boolean; masked?: { rect: { x: number; y: number; width: number; height: number }; code: string; holes?: { x: number; y: number; width: number; height: number }[] }[] } = {}) =>
  compare(encodePng(rectScene(30, 20, 70, 50)), encodePng(cand), [{ id: 'box', rect: { x: 30, y: 20, width: 40, height: 30 } }], opts.masked ?? [], { threshold: 0.1, scale: 1, leaves: leaf(opts.text) });
const geo = (r: ReturnType<typeof compare>) => (r.geometry ?? [])[0]!;

test('a 1 px shift of a shape fails the geometry gate', () => {
  const g = geo(run(rectScene(31, 20, 71, 50)));
  assert.equal(g.pass, false);
  assert.deepEqual(g.centroid, [1, 0]);
});

test('anti-aliasing jitter of 0.4 px passes', () => {
  const g = geo(run(rectScene(30.4, 20.4, 70.4, 50.4)));
  assert.equal(g.pass, true, JSON.stringify(g));
  assert.ok(Math.abs(g.centroid![0]) < GEOMETRY_GATES.shape.centroid);
});

test('a symmetric grow or shrink by 1.5 px fails on the ink span, though the centroid does not move', () => {
  const grown = geo(run(rectScene(28.5, 18.5, 71.5, 51.5)));
  assert.equal(grown.pass, false, JSON.stringify(grown));
  assert.ok(Math.abs(grown.centroid![0]) < 1e-9 && Math.abs(grown.centroid![1]) < 1e-9);
  assert.match(grown.note ?? '', /ink span changed/);
  const shrunk = geo(run(rectScene(31.5, 21.5, 68.5, 48.5)));
  assert.equal(shrunk.pass, false, JSON.stringify(shrunk));
  // and a 2 px grow per side, which the per-edge gate alone (2 px at 1x) let through
  assert.equal(geo(run(rectScene(28, 18, 72, 52))).pass, false);
});

/** Six glyph-like stems 1.5 px wide inside the leaf's rect (text ink is thin: a solid block reads as its own backdrop). */
function stemScene(dx: number): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  for (let i = 0; i < 6; i++) {
    const s = rectScene(32 + 6 * i + dx, 24, 33.5 + 6 * i + dx, 44);
    for (let p = 0; p < b.data.length; p += 4) if ((s.data[p] as number) < 255) for (let k = 0; k < 3; k++) b.data[p + k] = s.data[p + k] as number;
  }
  return b;
}

test('a text leaf is judged in CompareResult.text with the D1 gates, not in geometry: 0.6 px passes for text and fails for a shape', () => {
  const moved = stemScene(0.6);
  const t = compare(encodePng(stemScene(0)), encodePng(moved), [{ id: 'box', rect: { x: 30, y: 20, width: 40, height: 30 } }], [], { threshold: 0.1, scale: 1, leaves: leaf(true) });
  assert.equal((t.geometry ?? []).length, 0);
  assert.equal(t.text?.layers[0]?.pass, true, JSON.stringify(t.text));
  // the same 0.6 px on a shape leaf (the solid block) fails the shape gate
  assert.equal(geo(run(rectScene(30.6, 20, 70.6, 50))).pass, false);
});

test('an unmeasurable leaf and a fully masked layer are pass null, listed by COMPARE_UNCHECKED, and never fail', () => {
  const cand = rectScene(36, 20, 76, 50); // a 6 px move, hidden by the mask
  const r = run(cand, { masked: [{ rect: { x: 0, y: 0, width: W, height: H }, code: 'FONT_SUBSTITUTED' }] });
  assert.equal(geo(r).pass, null);
  assert.equal(geo(r).note, 'mostly masked');
  assert.equal(r.layers[0]!.pass, null);
  assert.equal(r.layers[0]!.note, 'every pixel is masked');
  assert.deepEqual(r.checked, { layers: 0, leaves: 0 });
  const items = compareReport(r);
  const un = items.find((i) => i.code === 'COMPARE_UNCHECKED');
  assert.ok(un, JSON.stringify(items));
  assert.match(un.message, /0 of 1 layer\(s\) and 0 of 1 leaf geometries were checked/);
  // a leaf that covers most of the frame is unmeasured too, not a pass
  const big = compare(encodePng(rectScene(5, 5, 115, 75)), encodePng(rectScene(11, 5, 121, 75)), [], [], { threshold: 0.1, scale: 1, leaves: [{ id: 'plate', rect: { x: 5, y: 5, width: 110, height: 70 }, text: false }] });
  assert.equal((big.geometry ?? [])[0]!.pass, null);
  assert.equal((big.geometry ?? [])[0]!.note, 'covers most of the frame');
  assert.equal(big.pass, false, 'the window gate still sees the 6 px move');
});

test('a mask keeps its holes scored', () => {
  const cand = rectScene(36, 20, 76, 50);
  const masked = [{ rect: { x: 0, y: 0, width: W, height: H }, code: 'BACKEND_CANNOT_SHOW', holes: [{ x: 20, y: 10, width: 70, height: 50 }] }];
  const r = run(cand, { masked });
  assert.equal(r.pass, false, 'the move inside the hole is scored');
  assert.equal(r.layers[0]!.pass, false);
  assert.deepEqual(r.masked[0]!.holes, [[20, 10, 70, 50]]);
});

test('a frame matted against the comp background is unmatted before the compare', () => {
  // straight colour (200, 40, 40) at alpha 128 over a transparent field, as the preview writes it
  const straight = blank(W, H, [0, 0, 0, 0]);
  const matted = blank(W, H, [247, 246, 251, 0]);
  const bg = [247, 246, 251];
  for (let i = 0; i < W * H * 4; i += 4) {
    if (((i / 4) % W) < 60) continue;
    straight.data.set([200, 40, 40, 128], i);
    const a = 128 / 255;
    matted.data.set([Math.round(200 * a + (bg[0] as number) * (1 - a)), Math.round(40 * a + (bg[1] as number) * (1 - a)), Math.round(40 * a + (bg[2] as number) * (1 - a)), 128], i);
  }
  const layers = [{ id: 'half', rect: { x: 60, y: 0, width: 60, height: H } }];
  // read as straight alpha, the matted frame gets the background twice: every partly transparent pixel differs
  const wrong = compare(encodePng(matted), encodePng(straight), layers, [], { threshold: 0.05, scale: 1, background: '#000000' });
  assert.ok(wrong.global > 0.4, `global ${wrong.global}`);
  const right = compare(encodePng(matted), encodePng(straight), layers, [], { threshold: 0.05, scale: 1, background: '#000000', matte: { reference: '#f7f6fb' } });
  assert.equal(right.global, 0);
  assert.equal(right.pass, true);
});

test('an ungated leaf or layer is measured and reported but never fails the compare', () => {
  const ref = encodePng(rectScene(30, 20, 70, 50));
  const cand = encodePng(rectScene(31, 20, 71, 50));
  const r = compare(ref, cand, [{ id: 'box', rect: { x: 30, y: 20, width: 40, height: 30 }, gate: false }], [], { threshold: 0.1, scale: 1, maxWindowDiff: 1000, leaves: [{ id: 'box', rect: { x: 30, y: 20, width: 40, height: 30 }, text: false, gate: false }] });
  assert.equal(geo(r).pass, null);
  assert.match(geo(r).note ?? '', /not gated.*would fail/);
  assert.equal(r.layers[0]!.pass, null);
  assert.ok(r.layers[0]!.ratio > 0);
  assert.equal(r.pass, true);
  assert.ok(!compareReport(r).some((i) => i.code === 'COMPARE_FAILED'));
});
