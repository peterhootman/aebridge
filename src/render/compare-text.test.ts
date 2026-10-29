// Decision D1 on synthetic text: a text leaf is gated on its geometry (ink bbox 1 px at 1x, ink footprint centroid
// 0.75 px, equal line count), its ink leaves the pixel scores once that passes, and a failure is COMPARE_FAILED with the
// reason. The "glyphs" are anti-aliased stems and bars drawn with exact box coverage, so sub-pixel shifts render as a
// rasterizer would draw them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, compareReport, inkLines, TEXT_GATES } from './compare.ts';
import { blank, encodePng, type Bitmap } from './pixels.ts';

const W = 160;
const H = 90;

/** Paints a rect with exact box coverage over what is there (colour over the existing pixel at the covered fraction). */
function paint(b: Bitmap, x0: number, y0: number, x1: number, y1: number, color: [number, number, number]): void {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(b.height, Math.ceil(y1)); y++) {
    const cy = Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(b.width, Math.ceil(x1)); x++) {
      const c = cy * Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0));
      if (c <= 0) continue;
      const o = (y * b.width + x) * 4;
      for (let k = 0; k < 3; k++) b.data[o + k] = Math.round((b.data[o + k] as number) * (1 - c) + (color[k] as number) * c);
    }
  }
}

interface TextOpts {
  dx?: number;
  dy?: number;
  lines?: number;
  // extra stem width of the second half of each line (a heavier run beside a lighter one)
  heavierRun?: number;
  scale?: number;
}

/** A text-like block at (30, 20) comp px: lines of 12 glyphs (a stem, a bar and a short stem), 9 px tall, 14 px leading. */
function textScene(o: TextOpts = {}): Bitmap {
  const k = o.scale ?? 1;
  const b = blank(W * k, H * k, [255, 255, 255, 255]);
  const ink: [number, number, number] = [30, 30, 40];
  for (let line = 0; line < (o.lines ?? 1); line++) {
    for (let g = 0; g < 12; g++) {
      const heavy = g >= 6 ? (o.heavierRun ?? 0) : 0;
      const x = 30 + g * 8 + (o.dx ?? 0);
      const y = 20 + line * 14 + (o.dy ?? 0);
      paint(b, x * k, y * k, (x + 1.4 + heavy) * k, (y + 9) * k, ink);
      paint(b, x * k, (y + 4) * k, (x + 4.5) * k, (y + 5.3 + heavy) * k, ink);
      paint(b, (x + 3.6) * k, (y + 3) * k, (x + 4.9 + heavy) * k, (y + 9) * k, ink);
    }
  }
  return b;
}

const RECT = { x: 28, y: 18, width: 100, height: 34 };
const layers = [{ id: 'card', rect: { x: 10, y: 10, width: 140, height: 70 } }];
const run = (cand: Bitmap, o: { ref?: Bitmap; scale?: number; textPixels?: boolean } = {}) =>
  compare(encodePng(o.ref ?? textScene({ scale: o.scale ?? 1 })), encodePng(cand), layers, [], {
    threshold: 0.1,
    scale: o.scale ?? 1,
    leaves: [{ id: 'label', rect: RECT, text: true }],
    ...(o.textPixels ? { textPixels: true } : {}),
  });
const verdict = (r: ReturnType<typeof compare>) => r.text?.layers[0] as NonNullable<ReturnType<typeof compare>['text']>['layers'][number];

test('a text-like glyph run shifted 0.5 px passes on geometry and leaves the pixel scores', () => {
  const r = run(textScene({ dx: 0.5, dy: 0.5 }));
  const t = verdict(r);
  assert.equal(t.pass, true, JSON.stringify(t));
  assert.deepEqual(t.lines, [1, 1]);
  assert.ok(t.bbox!.every((d) => Math.abs(d) <= TEXT_GATES.bbox), JSON.stringify(t.bbox));
  assert.ok(Math.abs(t.centroid![0] - 0.5) < 0.2 && Math.abs(t.centroid![1] - 0.5) < 0.2, JSON.stringify(t.centroid));
  assert.ok(t.excluded > 0);
  assert.equal(r.pass, true, JSON.stringify({ window: r.windowDiff, layers: r.layers }));
  assert.equal(r.windowDiff, 0, 'the glyph ink is excluded from the window gate');
  assert.equal(r.layers[0]!.diffPixels, 0, 'and from the per-layer ratio');
  assert.deepEqual(r.checked, { layers: 1, leaves: 0, text: 1 });
  const items = compareReport(r);
  assert.ok(!items.some((i) => i.code === 'COMPARE_FAILED'));
  assert.match(items.find((i) => i.code === 'COMPARE_TEXT_GEOMETRY')?.message ?? '', /1 of 1 text layer\(s\) pass on geometry/);
  // --text-pixels keeps the same ink in the scores: the verdict is unchanged, the differing glyph edges are scored
  const kept = run(textScene({ dx: 0.5, dy: 0.5 }), { textPixels: true });
  assert.equal(verdict(kept).pass, true);
  assert.equal(kept.text?.gates.pixelsScored, true);
  assert.ok(kept.layers[0]!.diffPixels > 0 && kept.windowDiff > r.windowDiff, `kept window ${kept.windowDiff}`);
});

test('a text-like glyph run shifted 2 px fails its geometry, keeps its pixels and fails the compare with the reason', () => {
  const r = run(textScene({ dx: 2 }));
  const t = verdict(r);
  assert.equal(t.pass, false);
  assert.deepEqual(t.bbox, [2, 0, 2, 0]);
  assert.match(t.note ?? '', /ink bbox moved 2, 0, 2, 0 px/);
  assert.match(t.note ?? '', /ink centroid moved 2/);
  assert.equal(t.excluded, 0);
  assert.equal(r.pass, false);
  assert.ok(r.layers[0]!.diffPixels > 0, 'a failing text stays in the pixel scores');
  const failed = compareReport(r).find((i) => i.code === 'COMPARE_FAILED');
  assert.ok(failed, 'COMPARE_FAILED');
  assert.match(failed.message, /1 text layer\(s\) failed their geometry: label \(ink bbox moved/);
  assert.deepEqual((failed.data as { text: { id: string }[] }).text.map((x) => x.id), ['label']);
  assert.ok(compareReport(r).some((i) => i.code === 'COMPARE_GEOMETRY' && i.at === 'label'));
});

test('an extra line fails the line count', () => {
  const r = run(textScene({ lines: 2 }));
  const t = verdict(r);
  assert.equal(t.pass, false);
  assert.deepEqual(t.lines, [1, 2]);
  assert.match(t.note ?? '', /2 line\(s\) drawn where the reference has 1/);
  assert.equal(r.pass, false);
  // two lines against two lines is equal
  assert.deepEqual(verdict(run(textScene({ lines: 2, dx: 0.3 }), { ref: textScene({ lines: 2 }) })).lines, [2, 2]);
});

test('a heavier run beside a lighter one moves the ink mass but not the gated footprint centroid', () => {
  // stems and bars 0.2 px heavier in the second half of the line (as AE draws a Regular run beside a Bold one heavier
  // than Figma does): the mass centroid moves past the gate, the footprint's stays well inside it
  const r = run(textScene({ heavierRun: 0.2 }));
  const t = verdict(r);
  assert.ok(Math.abs(t.massCentroid![0]) > TEXT_GATES.centroid, JSON.stringify(t));
  assert.ok(Math.abs(t.centroid![0]) <= TEXT_GATES.centroid, JSON.stringify(t));
  assert.equal(t.pass, true, JSON.stringify(t));
});

test('the text gates are in comp pixels: a 1.2 frame px shift passes at 2x and fails at 1x', () => {
  const at2 = run(textScene({ dx: 0.6, scale: 2 }), { scale: 2 });
  assert.equal(verdict(at2).pass, true, JSON.stringify(verdict(at2)));
  const at1 = run(textScene({ dx: 1.2 }));
  assert.equal(verdict(at1).pass, false, JSON.stringify(verdict(at1)));
  assert.match(verdict(at1).note ?? '', /ink centroid moved 1\.\d+/);
});

test('a masked or empty text leaf is not measured and never fails', () => {
  const masked = compare(encodePng(textScene()), encodePng(textScene({ dx: 3 })), layers, [{ rect: RECT, code: 'FONT_SUBSTITUTED' }], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect: RECT, text: true }] });
  assert.equal(verdict(masked).pass, null);
  assert.equal(verdict(masked).note, 'mostly masked');
  const empty = compare(encodePng(blank(W, H, [255, 255, 255, 255])), encodePng(blank(W, H, [255, 255, 255, 255])), layers, [], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect: RECT, text: true }] });
  assert.equal(verdict(empty).pass, null);
  assert.equal(verdict(empty).note, 'no ink in either image');
  assert.match(compareReport(empty).find((i) => i.code === 'COMPARE_UNCHECKED')?.message ?? '', /0 of 1 text layer\(s\)/);
});

test('inkLines counts bands of strong ink, not the faint rows between tight lines', () => {
  const b = textScene({ lines: 3 });
  assert.equal(inkLines(b, new Uint8Array(W * H), [255, 255, 255], 28, 18, 100, 50), 3);
});
