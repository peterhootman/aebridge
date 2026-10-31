// The geometric gates and the unmeasured state of compare() (12.7, fix round 2): a 1 px shift fails, anti-aliasing
// jitter under half a pixel passes, a symmetric grow or shrink by 1.5 px fails on the ink span, text leaves use the
// D1 text gates in CompareResult.text, unmeasured leaves and fully masked layers are pass null (never a silent pass) and listed by
// COMPARE_UNCHECKED, a mask keeps its holes scored, a matted frame is unmatted, and an ungated leaf never fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, compareReport, GEOMETRY_GATES, leafGeometry } from './compare.ts';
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

// A plate cut by the frame on three sides, as the section 7 example's Header bar: the colour around its rect is its own, so its
// ink is only what is drawn on it and the two rows of backdrop under it.
const PLATE: [number, number, number] = [40, 44, 60];
const BACK: [number, number, number] = [100, 100, 100];
const plateRect = { x: 0, y: 0, width: W, height: 30 };
const iconRect = { x: 8, y: 8, width: 14, height: 14 };

function plateScene(o: { dx?: number; dy?: number; iconInk?: (x: number) => number; notch?: [number, number, number, number]; noIcon?: boolean } = {}): Bitmap {
  const b = blank(W, H, [BACK[0], BACK[1], BACK[2], 255]);
  const put = (x: number, y: number, c: number[]): void => {
    const p = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) b.data[p + k] = c[k] as number;
  };
  for (let y = 0; y < 30 + (o.dy ?? 0); y++) for (let x = o.dx ?? 0; x < W; x++) put(x, y, PLATE);
  if (o.notch) {
    const [nx, ny, nw, nh] = o.notch;
    for (let y = ny; y < ny + nh; y++) for (let x = nx; x < nx + nw; x++) put(x, y, BACK);
  }
  // the icon's ink is white over the plate; `iconInk` is its coverage per column, a rasterizer's edge
  for (let y = 8; y < 22 && !o.noIcon; y++) {
    for (let x = 8; x < 22; x++) {
      const a = o.iconInk ? o.iconInk(x) : 1;
      put(x, y, PLATE.map((v) => Math.round(v + a * (255 - v))));
    }
  }
  return b;
}

const lighter = (x: number): number => (x < 15 ? 0.9 : 1);
const plateLeaf = { id: 'plate', rect: plateRect, text: false };
const iconLeaf = { id: 'icon', rect: iconRect, text: false };

function plateRun(cand: Bitmap, leaves: { id: string; rect: typeof plateRect; text: boolean; gate?: boolean }[] = [iconLeaf, plateLeaf]): ReturnType<typeof compare> {
  return compare(encodePng(plateScene()), encodePng(cand), [], [], { threshold: 0.1, scale: 1, leaves });
}
const rowOf = (r: ReturnType<typeof compare>, id: string) => (r.geometry ?? []).find((g) => g.id === id)!;

test('a plate whose centroid only reads the layer drawn on it passes, read without that layer', () => {
  const cand = plateScene({ iconInk: lighter });
  const raw = leafGeometry(plateScene(), cand, new Uint8Array(W * H), plateLeaf, 1);
  assert.equal(raw.pass, false, JSON.stringify(raw));
  assert.deepEqual(raw.edges, [0, 0, 0, 0]);
  const r = plateRun(cand);
  const g = rowOf(r, 'plate');
  assert.equal(g.pass, true, JSON.stringify(g));
  assert.deepEqual(g.centroid, raw.centroid, 'the row keeps what the centroid read');
  assert.match(g.note ?? '', /drawn above this layer.*alone it reads 0, 0/);
  assert.equal(rowOf(r, 'icon').pass, true, 'the icon is held by its own gates');
  assert.equal(r.pass, true);
});

test('a plate that really moved still fails, with the same icon on it', () => {
  const icon = { iconInk: lighter };
  for (const move of [{ dy: 1 }, { dy: 3 }, { dy: -1 }, { dy: -3 }, { dx: 1 }, { dx: 3 }]) {
    const r = plateRun(plateScene({ ...icon, ...move }));
    const g = rowOf(r, 'plate');
    assert.equal(g.pass, false, `moved ${JSON.stringify(move)}: ${JSON.stringify(g)}`);
    assert.equal(r.pass, false);
    assert.doesNotMatch(g.note ?? '', /drawn above this layer/);
  }
});

test('a defect of the plate itself, outside what is drawn on it, still fails', () => {
  const g = rowOf(plateRun(plateScene({ iconInk: lighter, notch: [90, 6, 12, 12] })), 'plate');
  assert.equal(g.pass, false, JSON.stringify(g));
});

test('a defect under the icon is the icon\'s own failure: the plate may pass, the compare may not', () => {
  const cand = plateScene({ iconInk: lighter });
  // half of the icon's ink is gone: only the plate's centroid can be excused for it
  for (let y = 8; y < 22; y++) {
    for (let x = 8; x < 15; x++) {
      const p = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) cand.data[p + k] = PLATE[k] as number;
    }
  }
  const r = plateRun(cand);
  assert.equal(rowOf(r, 'icon').pass, false, JSON.stringify(rowOf(r, 'icon')));
  assert.equal(r.pass, false);
});

test('only a leaf above the plate that has a verdict answers for its rect', () => {
  const cand = plateScene({ iconInk: lighter });
  // listed after the plate, the icon is under it
  assert.equal(rowOf(plateRun(cand, [plateLeaf, iconLeaf]), 'plate').pass, false);
  // an ungated leaf is judged by nothing
  assert.equal(rowOf(plateRun(cand, [{ ...iconLeaf, gate: false }, plateLeaf]), 'plate').pass, false);
});

test('the ink of a fading text is the text\'s own: it stays out of the plate\'s second reading', () => {
  // stems at 20 percent coverage toward white, under TEXT_CORE: the core mask holds none of them
  const scene = (shift: number, weight: number): Bitmap => {
    const b = plateScene({ noIcon: true });
    for (let i = 0; i < 6; i++) {
      for (let y = 10; y < 20; y++) {
        for (let x = 92 + i * 4 + shift; x < 94 + i * 4 + shift; x++) {
          const p = (y * W + x) * 4;
          for (let k = 0; k < 3; k++) b.data[p + k] = Math.round((PLATE[k] as number) + weight * (255 - (PLATE[k] as number)));
        }
      }
    }
    return b;
  };
  const textLeaf = { id: 'label', rect: { x: 90, y: 8, width: 26, height: 14 }, text: true, fills: [[1, 1, 1]] as [number, number, number][], em: 12 };
  const r = compare(encodePng(scene(0, 0.2)), encodePng(scene(0, 0.185)), [], [], { threshold: 0.1, scale: 1, leaves: [textLeaf, plateLeaf] });
  assert.equal(r.text?.layers[0]?.excluded, 0, 'no core pixel: the glyph mask is empty');
  assert.equal(rowOf(r, 'plate').pass, true, JSON.stringify(rowOf(r, 'plate')));
  assert.equal(leafGeometry(scene(0, 0.2), scene(0, 0.185), new Uint8Array(W * H), plateLeaf, 1).pass, false, 'read with the text in it, the plate fails');
});
