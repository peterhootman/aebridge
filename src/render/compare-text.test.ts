// Decision D1 on synthetic text: a text leaf is gated on its geometry (ink bbox 1 px at 1x, registered whole-text shift
// 0.75 px, decision R1b, equal line count), its ink leaves the pixel scores once that passes, and a failure is COMPARE_FAILED
// with the reason. The "glyphs" are anti-aliased stems and bars drawn with exact box coverage, so sub-pixel shifts render as a
// rasterizer would draw them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, compareReport, fontAllowance, TEXT_GATES } from './compare.ts';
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
  // px the line grows by, spread evenly over the glyph advances (the last glyph moves this far): a wider face's setting
  stretch?: number;
  // the glyph pitch (default 8); a fractional pitch puts the glyphs at varied sub-pixel phases, as real text sets them
  pitch?: number;
}

/** A text-like block at (30, 20) comp px: lines of 12 glyphs (a stem, a bar and a short stem), 9 px tall, 14 px leading. */
function textScene(o: TextOpts = {}): Bitmap {
  const k = o.scale ?? 1;
  const b = blank(W * k, H * k, [255, 255, 255, 255]);
  const ink: [number, number, number] = [30, 30, 40];
  for (let line = 0; line < (o.lines ?? 1); line++) {
    for (let g = 0; g < 12; g++) {
      const heavy = g >= 6 ? (o.heavierRun ?? 0) : 0;
      const x = 30 + g * (o.pitch ?? 8) + ((o.stretch ?? 0) * g) / 11 + (o.dx ?? 0);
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
  assert.match(t.note ?? '', /the ink moved 2, 0 px as a whole/);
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

test('a heavier run beside a lighter one moves the ink mass but not the gated shift', () => {
  // stems and bars 0.2 px heavier in the second half of the line (as AE draws a Regular run beside a Bold one heavier
  // than Figma does): the mass centroid reads a move, the registered shift stays inside its gate
  const r = run(textScene({ heavierRun: 0.2 }));
  const t = verdict(r);
  assert.ok(Math.abs(t.massCentroid![0]) > TEXT_GATES.shift, JSON.stringify(t));
  assert.ok(Math.abs(t.shift![0]) <= TEXT_GATES.shift, JSON.stringify(t));
  assert.equal(t.pass, true, JSON.stringify(t));
});

/**
 * Stems set on whole pixels with a fringe of coverage 0.13, just under the ink threshold; `over` lifts the fringe of one
 * stem of glyph 10 to 0.17, just over it. Nothing moves and the ink barely changes, but the footprint gains that column.
 */
function fringeScene(over: boolean): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  const ink: [number, number, number] = [30, 30, 40];
  for (let g = 0; g < 12; g++) {
    const x = 30 + g * 8;
    paint(b, x, 20, x + 1 + (over && g === 10 ? 0.17 : 0.13), 29, ink);
    paint(b, x + 4, 20, x + 5.13, 29, ink);
  }
  return b;
}

test('decision R1b: a footprint centroid reading of 1.4 px with shift 0 passes, and the reading stays in the result', () => {
  const r = run(fringeScene(true), { ref: fringeScene(false) });
  const t = verdict(r);
  assert.ok(Math.abs(t.centroid![0]) >= 1.4, JSON.stringify(t));
  assert.ok(Math.abs(t.massCentroid![0]) < 0.1, JSON.stringify(t));
  assert.deepEqual(t.shift, [0, 0]);
  assert.deepEqual(t.bbox, [0, 0, 0, 0]);
  assert.equal(t.pass, true, JSON.stringify(t));
  assert.equal(r.pass, true);
  assert.deepEqual(Object.keys(TEXT_GATES).sort(), ['bbox', 'color', 'colorOff', 'inkRatio', 'localInk', 'shift', 'strayInk']);
  assert.equal(r.text?.gates.shift, TEXT_GATES.shift);
  assert.ok(!('centroid' in (r.text?.gates ?? {})), 'no centroid gate in the result');
});

test('the text gates are in comp pixels: a 1.4 frame px shift passes at 2x and fails at 1x', () => {
  const at2 = run(textScene({ dx: 0.7, scale: 2 }), { scale: 2 });
  assert.equal(verdict(at2).pass, true, JSON.stringify(verdict(at2)));
  const at1 = run(textScene({ dx: 1.4 }));
  assert.equal(verdict(at1).pass, false, JSON.stringify(verdict(at1)));
  assert.match(verdict(at1).note ?? '', /the ink moved 1\.\d+, 0 px as a whole/);
});

test('a real 1 px move of a whole text passes the bbox gate and fails on the shift, for every candidate', () => {
  // the bbox gate allows 1 px and a passing text leaves the pixel scores, so nothing but the registered shift sees this move
  const r = run(textScene({ dx: 1 }));
  const t = verdict(r);
  assert.equal(t.pass, false, JSON.stringify(t));
  assert.deepEqual(t.bbox, [1, 0, 1, 0]);
  assert.deepEqual(t.centroid, [1, 0]);
  assert.deepEqual(t.shift, [1, 0]);
  assert.equal(t.note, 'the ink moved 1, 0 px as a whole (gate 0.75 px)');
  assert.equal(t.excluded, 0);
  // decision R1b: the shift is gated on a preview candidate too; the other identity gates are absent there
  const preview = compare(encodePng(textScene()), encodePng(textScene({ dx: 1 })), layers, [], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect: RECT, text: true }], textIdentity: false });
  assert.equal(verdict(preview).pass, false, JSON.stringify(verdict(preview)));
  assert.equal(verdict(preview).note, 'the ink moved 1, 0 px as a whole (gate 0.75 px)');
  assert.equal(preview.pass, false);
  assert.equal(preview.text?.gates.shift, TEXT_GATES.shift);
  assert.equal(preview.text?.gates.localInk, undefined);
  // and down
  const down = run(textScene({ dy: 1 }));
  assert.equal(verdict(down).note, 'the ink moved 0, 1 px as a whole (gate 0.75 px)');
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

test('the line bands count strong ink, not the faint rows between tight lines', () => {
  const r = compare(encodePng(textScene({ lines: 3 })), encodePng(textScene({ lines: 3 })), layers, [], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect: { x: 28, y: 18, width: 100, height: 50 }, text: true }] });
  assert.deepEqual(verdict(r).lines, [3, 3]);
});

// ---- the backdrop under text (a gradient, stripes), the colour condition and neighbouring text

type RGB = [number, number, number];

/** A backdrop painted per pixel, then glyphs (the textScene shapes) in `ink` (or per glyph from `inkAt`). */
function scene(o: { back: (x: number, y: number) => RGB; ink?: RGB; inkAt?: (g: number) => RGB; glyphs?: boolean; dx?: number; top?: number }): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = o.back(x, y);
      b.data.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
    }
  }
  if (o.glyphs === false) return b;
  for (let g = 0; g < 12; g++) {
    const ink = o.inkAt ? o.inkAt(g) : (o.ink ?? [255, 255, 255]);
    const x = 30 + g * 8 + (o.dx ?? 0);
    const y = o.top ?? 20;
    paint(b, x, y, x + 1.4, y + 9, ink);
    paint(b, x, y + 4, x + 4.5, y + 5.3, ink);
    paint(b, x + 3.6, y + 3, x + 4.9, y + 9, ink);
  }
  return b;
}
const gradient = (x: number): RGB => [Math.round(60 + x * 0.6), Math.round(40 + x * 0.3), Math.round(200 - x * 0.4)];
const WHITE: RGB = [255, 255, 255];
const textRun = (ref: Bitmap, cand: Bitmap, fills: RGB[] = [WHITE], rect = RECT) =>
  compare(encodePng(ref), encodePng(cand), layers, [], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect, text: true, fills: fills.map((c) => c.map((v) => v / 255) as RGB) }] });

test('white text on a gradient: only the glyphs leave the scores, so a tinted backdrop inside the text box fails', () => {
  const back = (x: number): RGB => gradient(x);
  const ok = textRun(scene({ back }), scene({ back, dx: 0.3 }));
  const t = verdict(ok);
  assert.equal(t.pass, true, JSON.stringify(t));
  assert.equal(ok.pass, true, JSON.stringify({ w: ok.windowDiff }));
  // the glyph pixels only: the 104 x 38 grown box is far from fully excluded
  assert.ok(t.excluded > 0 && t.excluded < 0.6 * 104 * 38, `excluded ${t.excluded}`);
  // a backdrop rect inside the text box blended 20 percent toward white (toward the text's own fill, so it reads as faint
  // ink) or 30 percent toward a green (off the backdrop-to-fill segment, so it stays scored as backdrop)
  for (const [toward, f] of [[WHITE, 0.2], [[0, 160, 0], 0.3]] as [RGB, number][]) {
    const tinted = (x: number, y: number): RGB => {
      const c = gradient(x);
      return x >= 34 && x < 120 && y >= 18 && y < 32 ? (c.map((v, k) => Math.round(v * (1 - f) + (toward[k] as number) * f)) as RGB) : c;
    };
    const bad = textRun(scene({ back }), scene({ back: tinted }));
    assert.equal(bad.pass, false, `tinted toward ${toward}: ${JSON.stringify({ w: bad.windowDiff, t: verdict(bad), l: bad.layers[0] })}`);
  }
});

test('text missing over a striped backdrop fails (the stripes are backdrop, not ink)', () => {
  const back = (x: number): RGB => (Math.floor(x / 8) % 2 ? [60, 60, 60] : [200, 200, 200]);
  const r = textRun(scene({ back, ink: [0, 0, 200] }), scene({ back, glyphs: false }), [[0, 0, 200]]);
  assert.equal(verdict(r).pass, false, JSON.stringify(verdict(r)));
  assert.equal(r.pass, false);
  // the same text present in both passes
  const same = textRun(scene({ back, ink: [0, 0, 200] }), scene({ back, ink: [0, 0, 200], dx: 0.25 }), [[0, 0, 200]]);
  assert.equal(verdict(same).pass, true, JSON.stringify(verdict(same)));
});

test('the colour condition: a recoloured text and a lost run colour fail with COMPARE_TEXT_COLOR', () => {
  const back = (): RGB => [255, 255, 255];
  const dark: RGB = [22, 19, 31];
  const red = textRun(scene({ back, ink: dark }), scene({ back, ink: [200, 30, 30] }), [dark]);
  const t = verdict(red);
  assert.equal(t.pass, false, JSON.stringify(t));
  assert.equal(t.colorFail, true);
  assert.ok(compareReport(red).some((i) => i.code === 'COMPARE_TEXT_COLOR' && i.at === 'label'));
  // two runs (the first six glyphs purple, the rest gray); the candidate draws the purple run gray
  const purple: RGB = [109, 74, 255];
  const gray: RGB = [107, 104, 128];
  const runs = (g: number): RGB => (g < 6 ? purple : gray);
  const lost = textRun(scene({ back, inkAt: runs }), scene({ back, ink: gray }), [purple, gray]);
  assert.equal(verdict(lost).pass, false, JSON.stringify(verdict(lost)));
  assert.match(verdict(lost).note ?? '', /no ink in fill #6d4aff/);
  // the right colours pass, with each fill's core measured
  const right = textRun(scene({ back, inkAt: runs }), scene({ back, inkAt: runs, dx: 0.2 }), [purple, gray]);
  assert.equal(verdict(right).pass, true, JSON.stringify(verdict(right)));
  assert.deepEqual(verdict(right).colors?.map((c) => c.diff !== null && c.diff <= TEXT_GATES.color), [true, true]);
});

test('a neighbouring text whose glyphs reach into this leaf\'s box is not counted as a second line', () => {
  // glyphs at y 20..29 (this leaf, rect 18..33) and a second text at y 31..40 (rect 30..44): the overlap rows 30..33 hold
  // the neighbour's glyph tops
  const back = (): RGB => [255, 255, 255];
  const both = (dx: number): Bitmap => {
    const b = scene({ back, ink: [30, 30, 40], dx });
    const n = scene({ back, ink: [30, 30, 40], dx, top: 31 });
    for (let y = 30; y < H; y++) b.data.set(n.data.subarray(y * W * 4, (y + 1) * W * 4), y * W * 4);
    return b;
  };
  const r = compare(encodePng(both(0)), encodePng(both(0.3)), layers, [], {
    threshold: 0.1,
    scale: 1,
    leaves: [
      { id: 'top', rect: { x: 28, y: 18, width: 100, height: 16 }, text: true },
      { id: 'below', rect: { x: 28, y: 30, width: 100, height: 14 }, text: true },
    ],
  });
  for (const t of r.text?.layers ?? []) assert.deepEqual(t.lines, [1, 1], JSON.stringify(t));
});

// Decision R3: a width the importer predicted before After Effects ran (FONT_METRICS_DIFFER, TextPlacement.predicted
// .fontWidthDeltaPx) is allowed on the edge away from the justification point, exactly that much plus the 1 px gate, and
// nowhere else; without a prediction the gate stays strict. The glyphs sit at a fractional pitch, at varied sub-pixel phases
// as real text sets them.
const P = 8.13;
const sceneP = (o: TextOpts = {}): Bitmap => textScene({ pitch: P, ...o });
const runFont = (cand: Bitmap, leafExtra: { fontDelta?: number; justify?: number }) =>
  compare(encodePng(sceneP()), encodePng(cand), layers, [], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect: RECT, text: true, ...leafExtra }] });

test('R3: a predicted 2 px wider face passes with a 2 px wider right edge, explained by FONT_METRICS_DIFFER, and fails at 4 px', () => {
  const r = runFont(sceneP({ stretch: 2 }), { fontDelta: 2, justify: 0 });
  const t = verdict(r);
  assert.equal(t.pass, true, JSON.stringify(t));
  assert.deepEqual(t.bbox, [0, 0, 2, 0]);
  assert.equal(t.fontDelta, 2);
  assert.equal(t.explained, true);
  assert.equal(t.note, 'explained by FONT_METRICS_DIFFER (delta 2 px)');
  assert.ok(t.excluded > 0);
  assert.equal(r.pass, true, JSON.stringify({ window: r.windowDiff, layers: r.layers }));
  // the window gate leaves out only the glyphs and the predicted strip: the backdrop elsewhere in the box stays scored
  assert.ok(r.layers[0]!.maskedRatio < 0.2, String(r.layers[0]!.maskedRatio));
  // 4 px is past the predicted 2 plus the 1 px gate
  const t4 = verdict(runFont(sceneP({ stretch: 4 }), { fontDelta: 2, justify: 0 }));
  assert.equal(t4.pass, false);
  assert.match(t4.note ?? '', /ink bbox moved 0, 0, 4, 0 px .*plus the predicted 2 px of FONT_METRICS_DIFFER on the right edge/);
  assert.equal(t4.excluded, 0, 'a failing text keeps its pixels');
});

test('R3: the same 2 px on the anchor edge fails, and so does a text that only moved', () => {
  // grown to the left: the left (anchor) edge of a left-aligned text is never relaxed
  const left = verdict(runFont(sceneP({ stretch: 2, dx: -2 }), { fontDelta: 2, justify: 0 }));
  assert.equal(left.pass, false, JSON.stringify(left));
  assert.match(left.note ?? '', /ink bbox moved -2, 0, 0, 0 px/);
  // moved 2 px right (not wider): the left edge moved
  const moved = verdict(runFont(sceneP({ dx: 2 }), { fontDelta: 2, justify: 0 }));
  assert.equal(moved.pass, false);
  // right-aligned: the left edge is the free one, the right edge the anchor
  const rightAligned = verdict(runFont(sceneP({ stretch: 2, dx: -2 }), { fontDelta: 2, justify: 1 }));
  assert.equal(rightAligned.pass, true, JSON.stringify(rightAligned));
  assert.equal(verdict(runFont(sceneP({ stretch: 2 }), { fontDelta: 2, justify: 1 })).pass, false);
  // centred: half on each side; the shift gets no allowance (a centred text that grows does not move its centre)
  const centred = verdict(runFont(sceneP({ stretch: 2, dx: -1 }), { fontDelta: 2, justify: 2 }));
  assert.equal(centred.pass, true, JSON.stringify(centred));
  assert.equal(verdict(runFont(sceneP({ stretch: 2 }), { fontDelta: 2, justify: 2 })).pass, false, 'all of it on one side of a centred text');
  // a narrower face: the right edge may come in by the predicted amount
  const narrower = verdict(runFont(sceneP({ stretch: -2 }), { fontDelta: -2, justify: 0 }));
  assert.equal(narrower.pass, true, JSON.stringify(narrower));
  assert.equal(verdict(runFont(sceneP({ stretch: 2 }), { fontDelta: -2, justify: 0 })).pass, false, 'a narrower prediction does not allow a wider text');
});

test('R3: the allowance widens the shift by half the predicted delta, away from the anchor, and nothing more', () => {
  assert.equal(fontAllowance({ fontDelta: 2, justify: 0 })?.shiftX, 1);
  assert.equal(fontAllowance({ fontDelta: -2, justify: 0 })?.shiftX, -1);
  assert.equal(fontAllowance({ fontDelta: 2, justify: 1 })?.shiftX, -1);
  assert.equal(fontAllowance({ fontDelta: 2, justify: 2 })?.shiftX, 0);
  assert.equal(fontAllowance({ fontDelta: 2, justify: 3 })?.shiftX, 1);
  assert.equal(fontAllowance({}), null);
  const leftAligned = { fontDelta: 2, justify: 0 };
  // wider by 2 px and moved 0.5 px: the shift is past the strict gate, inside 1 + 0.75, and only the allowance passes it
  const inside = verdict(runFont(sceneP({ stretch: 2, dx: 0.5 }), leftAligned));
  assert.ok(inside.shift![0] > TEXT_GATES.shift && inside.shift![0] <= 1.75, JSON.stringify(inside));
  assert.equal(inside.pass, true, JSON.stringify(inside));
  assert.equal(inside.explained, true);
  // moved 1 px: the bbox gate still holds every edge, the shift is past 1 + 0.75
  const past = verdict(runFont(sceneP({ stretch: 2, dx: 1 }), leftAligned));
  assert.ok(past.bbox!.every((d, k) => Math.abs(d) <= TEXT_GATES.bbox + (k === 2 ? 2 : 0)), JSON.stringify(past));
  assert.equal(past.pass, false, JSON.stringify(past));
  assert.equal(past.note, 'the ink moved 1.8, 0 px as a whole (gate 0.75 px, plus 1 px across for FONT_METRICS_DIFFER)');
  // toward the anchor there is no allowance, and none down
  const back = verdict(runFont(sceneP({ dx: -1 }), leftAligned));
  assert.equal(back.note, 'the ink moved -1, 0 px as a whole (gate 0.75 px, plus 1 px across for FONT_METRICS_DIFFER)');
  const down = verdict(runFont(sceneP({ dy: 1 }), leftAligned));
  assert.equal(down.note, 'the ink moved 0, 1 px as a whole (gate 0.75 px, plus 1 px across for FONT_METRICS_DIFFER)');
  // the same text on the strict gate: a move within the strict shift gate is not explained
  const strict = verdict(runFont(sceneP({ dx: 0.5 }), leftAligned));
  assert.equal(strict.pass, true, JSON.stringify(strict));
  assert.equal(strict.explained, undefined);
});

test('R3: without a prediction the bbox gate stays strict', () => {
  const t = verdict(runFont(sceneP({ stretch: 2 }), {}));
  assert.equal(t.pass, false);
  assert.equal(t.fontDelta, undefined);
  assert.match(t.note ?? '', /ink bbox moved 0, 0, 2, 0 px \(left, top, right, bottom; gate 1 px\)/);
  assert.equal(verdict(runFont(sceneP({ stretch: 2 }), { fontDelta: 0 })).pass, false);
});

test('R3: a wrong tracking still fails, and the prediction never relaxes the line count or the colour', () => {
  // tracking off by 0.5 px per glyph spreads 11 advances by 5.5 px: past the predicted 2 plus 1
  const t = verdict(runFont(sceneP({ stretch: 5.5 }), { fontDelta: 2, justify: 0 }));
  assert.equal(t.pass, false);
  assert.match(t.note ?? '', /ink bbox moved/);
  // an extra line under a prediction
  const lines = verdict(runFont(sceneP({ stretch: 2, lines: 2 }), { fontDelta: 2, justify: 0 }));
  assert.equal(lines.pass, false);
  assert.match(lines.note ?? '', /2 line\(s\) drawn where the reference has 1/);
  // a recoloured text under a prediction
  const recol = sceneP({ stretch: 2 });
  for (let i = 0; i < recol.data.length; i += 4) if ((recol.data[i] as number) < 250) recol.data[i] = Math.min(255, (recol.data[i] as number) + 90);
  const colour = verdict(compare(encodePng(sceneP()), encodePng(recol), layers, [], { threshold: 0.1, scale: 1, leaves: [{ id: 'label', rect: RECT, text: true, fills: [[30 / 255, 30 / 255, 40 / 255]], fontDelta: 2, justify: 0 }] }));
  assert.equal(colour.pass, false);
  assert.equal(colour.colorFail, true);
});
