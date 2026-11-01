// The identity gates of a text leaf (12.7): what was drawn, beyond the outer box and one mean. The "glyphs" are stems and
// bars with exact box coverage, as in compare-text.test.ts, so a sub-pixel move renders as a rasterizer would draw it. The
// frames of the real Phase 1 text and the defects that set these gates are in docs/dev-notes/phase1-closeout-ae.md section 10.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, compareReport, TEXT_GATES } from './compare.ts';
import { blank, encodePng, type Bitmap } from './pixels.ts';

const W = 200;
const H = 110;
type RGB = [number, number, number];
const INK: RGB = [30, 30, 40];

function paint(b: Bitmap, x0: number, y0: number, x1: number, y1: number, color: RGB): void {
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

interface Scene {
  /** extra stem and bar weight, px */
  weight?: number;
  /** per glyph: another shape in place of glyph g */
  other?: number[];
  /** per line: glyph count (default 14) and x offset */
  lines?: { n?: number; dx?: number }[];
  /** the colour of a glyph */
  color?: (g: number) => RGB;
  /** a bar under the text, at this y */
  underline?: number;
  /** a stem past the box */
  past?: number;
  dx?: number;
}

/** Lines of glyphs at (30, 20): a stem, a bar and a short stem, pitch 8.3 so the glyphs sit at varied sub-pixel phases. */
function scene(o: Scene = {}): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  const w = o.weight ?? 0;
  (o.lines ?? [{}]).forEach((ln, line) => {
    for (let g = 0; g < (ln.n ?? 14); g++) {
      const x = 30 + g * 8.3 + (ln.dx ?? 0) + (o.dx ?? 0);
      const y = 20 + line * 14;
      const c = o.color?.(g) ?? INK;
      if (o.other?.includes(g)) {
        paint(b, x, y, x + 5, y + 1.6 + w, c);
        paint(b, x, y + 7.4, x + 5, y + 9, c);
        continue;
      }
      paint(b, x, y, x + 1.4 + w, y + 9, c);
      paint(b, x, y + 4, x + 4.5, y + 5.3 + w, c);
      paint(b, x + 3.6, y + 3, x + 4.9 + w, y + 9, c);
    }
    if (o.underline !== undefined) paint(b, 30, 20 + line * 14 + o.underline, 30 + (ln.n ?? 14) * 8.3, 21 + line * 14 + o.underline, INK);
  });
  if (o.past !== undefined) paint(b, 30 + 14 * 8.3 + o.past, 20, 32 + 14 * 8.3 + o.past, 29, INK);
  return b;
}

const verdict = (ref: Bitmap, cand: Bitmap, fills?: RGB[], rect = { x: 28, y: 18, width: 122, height: 14 }, extra: Record<string, unknown> = {}) => {
  const r = compare(encodePng(ref), encodePng(cand), [{ id: 'card', rect: { x: 10, y: 10, width: 180, height: 90 } }], [], {
    threshold: 0.1,
    scale: 1,
    leaves: [{ id: 't', rect, text: true, em: 10, ...(fills ? { fills: fills.map((c) => c.map((v) => v / 255) as RGB) } : {}), ...extra }],
  });
  return { r, t: r.text?.layers[0] as NonNullable<typeof r.text>['layers'][number] };
};

test('the same text reads as the same ink: no move, ratio 1, nothing local', () => {
  const { t } = verdict(scene(), scene());
  assert.equal(t.pass, true);
  assert.deepEqual(t.shift, [0, 0]);
  assert.equal(t.inkRatio, 1);
  assert.equal(t.localInk, 0);
  assert.equal(t.colorOff, 0);
  assert.equal(t.strayInk, 0);
});

test('whole-text shift: the registration reads the move, within 0.1 px, and 0.75 px is the gate', () => {
  for (const dx of [0.3, 0.5, 0.7]) {
    const { t } = verdict(scene(), scene({ dx }));
    assert.ok(Math.abs((t.shift as number[])[0]! - dx) <= 0.1, JSON.stringify(t));
    assert.equal(t.pass, true, JSON.stringify(t));
  }
  const { t, r } = verdict(scene(), scene({ dx: 1 }));
  assert.equal(t.pass, false);
  assert.match(t.note ?? '', /the ink moved 1, 0 px as a whole/);
  assert.equal(r.text?.gates.shift, TEXT_GATES.shift);
});

test('another glyph inside the same outer box fails the local ink, with the bbox and the shift unmoved', () => {
  const { t } = verdict(scene(), scene({ other: [7] }));
  assert.deepEqual(t.bbox, [0, 0, 0, 0]);
  assert.ok(Math.abs((t.shift as number[])[0]!) < TEXT_GATES.shift, JSON.stringify(t));
  assert.equal(t.pass, false);
  assert.ok((t.localInk as number) > TEXT_GATES.localInk, JSON.stringify(t));
  assert.match(t.note ?? '', /the ink differs by .* in its worst em window/);
});

test('one weight heavier fails the ink ratio even where the box holds', () => {
  const { t } = verdict(scene(), scene({ weight: 0.25 }));
  assert.ok((t.inkRatio as number) > 1 + TEXT_GATES.inkRatio, JSON.stringify(t));
  assert.equal(t.pass, false);
  assert.match(t.note ?? '', /of the reference's ink/);
  const light = verdict(scene({ weight: 0.25 }), scene());
  assert.ok((light.t.inkRatio as number) < 1 - TEXT_GATES.inkRatio + 0.02, JSON.stringify(light.t));
  assert.equal(light.t.pass, false);
});

test('a line moved inside a paragraph fails, its share of the whole box and shift being small', () => {
  const rect = { x: 28, y: 18, width: 122, height: 56 };
  const para = (lines: NonNullable<Scene['lines']>) => scene({ lines });
  const ref = para([{}, { n: 9 }, { n: 11 }, { n: 8 }]);
  for (const moved of [[{}, { n: 9, dx: 3 }, { n: 11 }, { n: 8 }], [{}, { n: 9 }, { n: 11 }, { n: 8, dx: 4 }], [{}, { n: 11 }, { n: 9 }, { n: 8 }]] as NonNullable<Scene['lines']>[]) {
    const { t } = verdict(ref, para(moved), undefined, rect);
    assert.deepEqual(t.lines, [4, 4]);
    assert.ok(Math.abs((t.shift as number[])[0]!) < TEXT_GATES.shift, JSON.stringify(t));
    assert.equal(t.pass, false, JSON.stringify(t));
    assert.ok((t.localInk as number) > TEXT_GATES.localInk);
  }
});

test('a strikethrough or an underline lost or added fails', () => {
  for (const [ref, cand] of [[scene(), scene({ underline: 4 })], [scene({ underline: 4 }), scene()], [scene(), scene({ underline: 10.5 })], [scene({ underline: 10.5 }), scene()]] as [Bitmap, Bitmap][]) {
    assert.equal(verdict(ref, cand).t.pass, false);
  }
});

test('colour position: swapped runs and a recoloured word fail with the core colours in tolerance', () => {
  const A: RGB = [109, 74, 255];
  const B: RGB = [107, 104, 128];
  const runs = (flip: boolean) => scene({ color: (g) => ((g < 7) !== flip ? A : B) });
  const swapped = verdict(runs(false), runs(true), [A, B]);
  assert.deepEqual(swapped.t.bbox, [0, 0, 0, 0]);
  assert.ok((swapped.t.colors ?? []).every((c) => (c.diff as number) <= TEXT_GATES.color), JSON.stringify(swapped.t.colors));
  assert.equal(swapped.t.colorOff, 1);
  assert.equal(swapped.t.pass, false);
  assert.equal(swapped.t.colorFail, true);
  assert.ok(compareReport(swapped.r).some((i) => i.code === 'COMPARE_TEXT_COLOR' && /another colour than the reference/.test(i.message)));
  const late = verdict(runs(false), scene({ color: (g) => (g < 9 ? A : B) }), [A, B]);
  assert.equal(late.t.pass, false, JSON.stringify(late.t));
  const word = verdict(scene(), scene({ color: (g) => (g === 6 || g === 7 ? [235, 40, 40] : INK) }), [INK]);
  assert.ok((word.t.colorOff as number) > TEXT_GATES.colorOff, JSON.stringify(word.t));
  assert.equal(word.t.pass, false);
});

test('ink just outside the text box fails: the box hides what the region cannot reach', () => {
  const { t } = verdict(scene(), scene({ past: 8 }));
  assert.ok((t.strayInk as number) > TEXT_GATES.strayInk, JSON.stringify(t));
  assert.deepEqual(t.bbox, [0, 0, 0, 0], 'the region ends before it');
  assert.equal(t.pass, false);
  assert.match(t.note ?? '', /of ink just outside the text's box/);
  const gone = verdict(scene({ past: 8 }), scene());
  assert.equal(gone.t.pass, false, 'and the other way round');
});

test('a neighbouring text is not stray ink, and a stray pixel or two is not a defect', () => {
  const ref = scene({ lines: [{}, {}] });
  const cand = scene({ lines: [{}, { dx: 3 }] });
  const leaves = [{ id: 'a', rect: { x: 28, y: 18, width: 122, height: 12 }, text: true, em: 10 }, { id: 'b', rect: { x: 28, y: 32, width: 122, height: 12 }, text: true, em: 10 }];
  const r = compare(encodePng(ref), encodePng(cand), [], [], { threshold: 0.1, scale: 1, leaves });
  assert.equal(r.text?.layers[0]?.pass, true, JSON.stringify(r.text?.layers[0]));
  assert.equal(r.text?.layers[1]?.pass, false);
});

test('a preview candidate only reads the identity gates; the D1 gates and the shift stay', () => {
  const ref = scene();
  const cand = scene({ other: [7], weight: 0.25 });
  const r = compare(encodePng(ref), encodePng(cand), [], [], { threshold: 0.1, scale: 1, textIdentity: false, leaves: [{ id: 't', rect: { x: 28, y: 18, width: 122, height: 14 }, text: true, em: 10 }] });
  const t = r.text?.layers[0];
  assert.equal(t?.pass, true, JSON.stringify(t));
  assert.ok((t?.localInk as number) > TEXT_GATES.localInk);
  assert.equal(r.text?.gates.inkRatio, undefined);
  assert.equal(r.text?.gates.shift, TEXT_GATES.shift);
  assert.equal(compare(encodePng(ref), encodePng(scene({ dx: 2 })), [], [], { threshold: 0.1, scale: 1, textIdentity: false, leaves: [{ id: 't', rect: { x: 28, y: 18, width: 122, height: 14 }, text: true, em: 10 }] }).pass, false);
});

test('with a prediction the outlines differ by design: weight and glyphs are read, not gated; the colour and the move stay gated', () => {
  const extra = { fontDelta: 2, justify: 0 };
  const glyphs = verdict(scene(), scene({ other: [7] }), undefined, undefined, extra);
  assert.equal(glyphs.t.pass, true, JSON.stringify(glyphs.t));
  assert.ok((glyphs.t.localInk as number) > TEXT_GATES.localInk);
  assert.equal(verdict(scene(), scene({ dx: -1.5 }), undefined, undefined, extra).t.pass, false, 'moved against the allowance');
  const word = verdict(scene(), scene({ color: (g) => (g === 6 || g === 7 ? [235, 40, 40] : INK) }), [INK], undefined, extra);
  assert.equal(word.t.pass, false, 'R3 never relaxes the colour');
});

test('the gates are in source px: the same text at --scale 2 reads the same', () => {
  const big = (o: Scene): Bitmap => {
    const s = scene(o);
    const b = blank(W * 2, H * 2, [255, 255, 255, 255]);
    for (let y = 0; y < H * 2; y++) for (let x = 0; x < W * 2; x++) b.data.set(s.data.subarray((Math.floor(y / 2) * W + Math.floor(x / 2)) * 4, (Math.floor(y / 2) * W + Math.floor(x / 2)) * 4 + 4), (y * W * 2 + x) * 4);
    return b;
  };
  const leaves = [{ id: 't', rect: { x: 56, y: 36, width: 244, height: 28 }, text: true, em: 20 }];
  const ok = compare(encodePng(big({})), encodePng(big({ dx: 0.5 })), [], [], { threshold: 0.1, scale: 1, pixelScale: 2, leaves });
  assert.equal(ok.text?.layers[0]?.pass, true, JSON.stringify(ok.text?.layers[0]));
  const bad = compare(encodePng(big({})), encodePng(big({ other: [7] })), [], [], { threshold: 0.1, scale: 1, pixelScale: 2, leaves });
  assert.equal(bad.text?.layers[0]?.pass, false, JSON.stringify(bad.text?.layers[0]));
});

// L-33: the identity gates are off for a preview, and a faint text has the same outline and no ink core, so nothing read how strong it is
function faint(strength: number): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  const full = scene();
  for (let i = 0; i < b.data.length; i += 4) {
    for (let k = 0; k < 3; k++) b.data[i + k] = Math.round(255 + ((full.data[i + k] as number) - 255) * strength);
  }
  return b;
}

const LEAF = { id: 't', rect: { x: 28, y: 18, width: 122, height: 14 }, text: true, em: 10, fills: [[30 / 255, 30 / 255, 40 / 255]] as [number, number, number][] };
const preview = (ref: Bitmap, cand: Bitmap, strength: boolean): ReturnType<typeof compare> => compare(encodePng(ref), encodePng(cand), [], [], { threshold: 0.1, scale: 1, textIdentity: false, textStrength: strength, leaves: [LEAF] });

test('a text the reference draws at 20 percent and the preview at 100 fails against After Effects: the band reads what no other gate does', () => {
  const r = preview(faint(0.2), scene(), true);
  const t = r.text?.layers[0];
  assert.equal(t?.pass, false, JSON.stringify(t));
  assert.match(t?.note ?? '', /of the reference's ink \(gate 0\.4 to 2\.5/);
  assert.deepEqual(r.text?.gates.inkBand, [0.4, 2.5]);
  // and it stays out of a compare with no After Effects reference: a Figma frame against a preview reads as it did
  assert.equal(preview(faint(0.2), scene(), false).text?.layers[0]?.pass, true, 'the hole this closes: a 5x ink difference passed');
  assert.equal(preview(faint(0.2), scene(), false).text?.gates.inkBand, undefined);
});

test('the other way round fails too, and a fade within the band stays a pass: the preview is not held to the identity gate', () => {
  assert.equal(preview(scene(), faint(0.2), true).text?.layers[0]?.pass, false);
  const near = preview(faint(0.2), faint(0.4), true).text?.layers[0];
  assert.equal(near?.pass, true, `${JSON.stringify(near)}: twice the ink is outside the 10 percent an AE candidate gets, and inside this band`);
  assert.equal(preview(faint(0.5), faint(0.5), true).text?.layers[0]?.pass, true);
});
