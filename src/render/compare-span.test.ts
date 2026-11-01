// Rulings L-26 and L-27, the readings the first real frames of a keyed comp took apart. The span gate stands at 1 comp px and the
// line count stays equal: what changed is which cells can fail the one, and what a fading text's rows and neighbours count for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, GEOMETRY_GATES, leafGeometry } from './compare.ts';
import { blank, encodePng, type Bitmap } from './pixels.ts';

const W = 120;
const H = 80;

function shade(b: Bitmap, x0: number, y0: number, x1: number, y1: number, ink: number): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) b.data[o + k] = Math.round(255 * (1 - ink));
    }
  }
}

/** A dark 20 px square at 40, 30 on white, and a faint strip two columns wide against its right edge. */
function dot(strip: number): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  shade(b, 40, 30, 60, 50, 0.9);
  if (strip > 0) shade(b, 60, 30, 62, 50, strip);
  return b;
}

const LEAF = { id: 'dot', rect: { x: 40, y: 30, width: 20, height: 20 }, text: false };
const read = (ref: Bitmap, cand: Bitmap): ReturnType<typeof leafGeometry> => leafGeometry(ref, cand, new Uint8Array(W * H), LEAF, 1);

test('two faint cells that straddle INK move the span past the gate, and the images differ there by less than ink: it passes, and says so', () => {
  const g = read(dot(0.07), dot(0.16));
  assert.equal(g.pass, true);
  assert.match(g.note ?? '', /ink span moved 1\.178, 0 px on cells the two images differ in/);
});

test('the same cells with real ink one side fail: a difference over INK is ink one image drew alone', () => {
  const g = read(dot(0.07), dot(0.5));
  assert.equal(g.pass, false);
  assert.match(g.note ?? '', /ink span changed by/);
});

function plate(x0: number, x1: number, y0: number, y1: number, ink: number): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  for (let y = 0; y < H; y++) {
    const cy = Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
    for (let x = 0; x < W; x++) {
      const c = cy * Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0));
      if (c <= 0) continue;
      const o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) b.data[o + k] = Math.round(255 * (1 - c * ink));
    }
  }
  return b;
}

test('a real grow is still a failure at any contrast the leaf can be read at: 1.5 px on a plate of 0.9, 0.5 and 0.25', () => {
  for (const ink of [0.9, 0.5, 0.25]) {
    const g = read(plate(40, 60, 30, 50, ink), plate(39.25, 60.75, 29.25, 50.75, ink));
    assert.equal(g.pass, false, `contrast ${ink}`);
  }
});

/** One line of fading text at 30, 20: 20 px wide, strong rows above and below one thin row. */
function textLine(top: number, thin: number): Bitmap {
  const b = blank(W, H, [255, 255, 255, 255]);
  shade(b, 30, 20, 50, 24, top);
  shade(b, 30, 24, 50, 25, thin);
  shade(b, 30, 25, 50, 29, top);
  return b;
}

const textLeaf = (id: string, rect: { x: number; y: number; width: number; height: number }) => ({ id, rect, text: true, fills: [[0, 0, 0]] as [number, number, number][] });

test('a text at a quarter strength reads its rows at a share of its own ink: a thin row inside a line does not split it', () => {
  const r = compare(encodePng(textLine(0.3, 0.16)), encodePng(textLine(0.26, 0.14)), [], [], { threshold: 0.1, scale: 1, leaves: [textLeaf('t', { x: 30, y: 20, width: 20, height: 9 })] });
  assert.deepEqual(r.text?.layers[0]?.lines, [1, 1]);
});

test('two real lines of a fading text stay two: the gap between them has no ink', () => {
  const two = (): Bitmap => {
    const b = blank(W, H, [255, 255, 255, 255]);
    shade(b, 30, 20, 50, 24, 0.3);
    shade(b, 30, 30, 50, 34, 0.3);
    return b;
  };
  const r = compare(encodePng(two()), encodePng(textLine(0.3, 0.3)), [], [], { threshold: 0.1, scale: 1, leaves: [textLeaf('t', { x: 30, y: 20, width: 20, height: 14 })] });
  assert.deepEqual(r.text?.layers[0]?.lines, [2, 1]);
  assert.equal(r.text?.layers[0]?.pass, false);
});

test('a piece of a fading glyph where two rects overlap goes to the rect whose middle it is nearer: a label is not the value above it', () => {
  const scene = (piece: boolean): Bitmap => {
    const b = blank(W, H, [255, 255, 255, 255]);
    shade(b, 30, 20, 50, 30, 0.3); // the value, in the rect at 16 to 36
    shade(b, 30, 40, 50, 48, 0.3); // the label, in the rect at 34 to 50
    if (piece) shade(b, 34, 34, 38, 36, 0.3); // the top of a label's letter, cut off from the rest by the fade
    return b;
  };
  const leaves = [textLeaf('value', { x: 30, y: 16, width: 20, height: 20 }), textLeaf('label', { x: 30, y: 34, width: 20, height: 16 })];
  const r = compare(encodePng(scene(false)), encodePng(scene(true)), [], [], { threshold: 0.1, scale: 1, leaves });
  assert.deepEqual(r.text?.layers.find((t) => t.id === 'value')?.bbox, [0, 0, 0, 0], 'the value does not take the label\'s ink, 6 px under its own');
});

// L-26 runs only with the centroid and the edges passing: a leaf that moved and changed span is no question of what counts as ink
test('a span the agreed cells would pass still fails when the centroid fails too: the second reading is for a leaf that stayed put', () => {
  const cand = plate(40, 60, 30.7, 50.7, 0.9);
  shade(cand, 60, 30, 62, 50, 0.16);
  const g = read(dot(0.07), cand);
  assert.equal(g.pass, false, JSON.stringify(g));
  assert.ok(Math.abs((g.centroid as [number, number])[1]) > GEOMETRY_GATES.shape.centroid, JSON.stringify(g));
  assert.match(g.note ?? '', /ink span changed by/);
});

test('a span the agreed cells would pass still fails when an edge fails too', () => {
  const ref = blank(W, H, [255, 255, 255, 255]);
  shade(ref, 40, 30, 60, 50, 0.9);
  shade(ref, 60, 30, 63, 50, 0.07);
  const cand = blank(W, H, [255, 255, 255, 255]);
  shade(cand, 40, 30, 60, 50, 0.9);
  shade(cand, 60, 30, 63, 50, 0.16);
  const g = leafGeometry(ref, cand, new Uint8Array(W * H), { id: 'dot', rect: { x: 35, y: 25, width: 35, height: 30 }, text: false }, 1);
  assert.equal(g.pass, false, JSON.stringify(g));
  assert.ok((g.edges as number[]).some((d) => Math.abs(d) > 2), JSON.stringify(g));
});

test('a tie the own rect is nearer stays with the leaf: the piece is its own ink, not the neighbour\'s', () => {
  const scene = (piece: boolean): Bitmap => {
    const b = blank(W, H, [255, 255, 255, 255]);
    shade(b, 30, 20, 50, 30, 0.3); // the value, in the rect at 16 to 36
    shade(b, 30, 40, 50, 48, 0.3); // the label, in the rect at 34 to 50
    if (piece) shade(b, 34, 34, 38, 36, 0.3); // the foot of a value's letter, in the overlap of the two rects
    return b;
  };
  const leaves = [textLeaf('value', { x: 30, y: 16, width: 20, height: 22 }), textLeaf('label', { x: 30, y: 34, width: 20, height: 26 })];
  const r = compare(encodePng(scene(false)), encodePng(scene(true)), [], [], { threshold: 0.1, scale: 1, leaves });
  assert.ok(((r.text?.layers.find((t) => t.id === 'value')?.bbox as number[])[3] as number) > 0, 'the bottom edge took the piece');
  assert.deepEqual(r.text?.layers.find((t) => t.id === 'label')?.bbox, [0, 0, 0, 0], 'the label is not asked to own it');
});
