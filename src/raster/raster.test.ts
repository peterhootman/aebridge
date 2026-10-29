// rasterizePaint: the angular hue sweep (clockwise from handle 1), the diamond's L1 geometry, clipping by the
// path with transparency outside, the paint stack order, image TILE and FILL, and the placeholder reports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rasterizePaint, rectPath, sampleStops } from './index.ts';
import { blank, decodePng, encodePng, fillRect } from '../render/pixels.ts';
import { hue, near, px } from '../render/test-util.ts';
import type { BezierPath, ReportItem } from '../ir/types.ts';

const RGB_WHEEL = [
  { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { position: 1 / 3, color: { r: 0, g: 1, b: 0, a: 1 } },
  { position: 2 / 3, color: { r: 0, g: 0, b: 1, a: 1 } },
  { position: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
];
const CENTERED = [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }];

function circle(cx: number, cy: number, r: number): BezierPath {
  const k = 0.5522847498 * r;
  return {
    closed: true,
    v: [[cx + r, cy], [cx, cy + r], [cx - r, cy], [cx, cy - r]],
    i: [[0, -k], [k, 0], [0, k], [-k, 0]],
    o: [[0, k], [-k, 0], [0, -k], [k, 0]],
  };
}

/** The hue an R -> G -> B -> R wheel interpolated linearly in RGB gives at fraction t. */
function wheelHue(t: number): number {
  const c = sampleStops(RGB_WHEEL.map((s) => ({ t: s.position, c: [s.color.r, s.color.g, s.color.b, 1] as [number, number, number, number] })), t);
  return hue(c[0] * 255, c[1] * 255, c[2] * 255);
}

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

test('angular gradient: hue sweeps clockwise from handle 1 (screen space, y down)', async () => {
  const png = await rasterizePaint({ type: 'GRADIENT_ANGULAR', blendMode: 'NORMAL', gradientHandlePositions: CENTERED, gradientStops: RGB_WHEEL }, rectPath([100, 100]), [100, 100], 2);
  const img = decodePng(png);
  assert.equal(img.width, 200);
  assert.equal(img.height, 200);
  let prev = -1;
  let wraps = 0;
  for (let deg = 10; deg < 360; deg += 20) {
    const a = (deg * Math.PI) / 180;
    // clockwise on screen: +x is 0 degrees, +y (down) is 90
    const x = Math.round(100 + 70 * Math.cos(a));
    const y = Math.round(100 + 70 * Math.sin(a));
    const [r, g, b, al] = px(img, x, y);
    assert.equal(al, 255);
    const h = hue(r, g, b);
    const want = wheelHue(deg / 360);
    assert.ok(hueDist(h, want) <= 6, `at ${deg} deg: hue ${h.toFixed(1)}, expected ${want.toFixed(1)}`);
    if (prev >= 0 && h < prev) wraps++;
    prev = h;
  }
  assert.ok(wraps <= 1, 'hue increases monotonically around the circle (one wrap at most)');
  // the discriminating point: straight down is a quarter turn, between red and green (hue near 100), not blue
  const [r, g, b] = px(img, 100, 180);
  assert.ok(g > r && g > b, `down is green-ish, got ${r},${g},${b}`);
  // straight up is three quarters, between blue and red (hue near 270)
  const up = px(img, 100, 20);
  assert.ok(up[2] > up[1] && up[0] > up[1], `up is purple-ish, got ${up.join(',')}`);
});

test('angular gradient follows its handles: handle 1 pointing down starts the sweep downward', async () => {
  const handles = [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }];
  const img = decodePng(await rasterizePaint({ type: 'GRADIENT_ANGULAR', blendMode: 'NORMAL', gradientHandlePositions: handles, gradientStops: RGB_WHEEL }, rectPath([100, 100]), [100, 100], 1));
  // t = 0.25 now sits a quarter turn clockwise from down, which is left
  const left = px(img, 15, 50);
  assert.ok(hueDist(hue(left[0], left[1], left[2]), wheelHue(0.25)) <= 6, left.join(','));
  const right = px(img, 85, 50);
  assert.ok(hueDist(hue(right[0], right[1], right[2]), wheelHue(0.75)) <= 6, right.join(','));
});

test('diamond gradient: t = |x| + |y| in handle space', async () => {
  const stops = [
    { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
    { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
  ];
  const img = decodePng(await rasterizePaint({ type: 'GRADIENT_DIAMOND', blendMode: 'NORMAL', gradientHandlePositions: CENTERED, gradientStops: stops }, rectPath([100, 100]), [100, 100], 1));
  const blueAt = (x: number, y: number): number => px(img, x, y)[2] / 255;
  // center red, the edge midpoints and the diagonal points at |u| + |v| = 1 blue, halfway points half
  assert.ok(near(px(img, 50, 50), [255, 0, 0, 255], 8));
  assert.ok(Math.abs(blueAt(75, 50) - 0.51) < 0.03, `(75,50) ${px(img, 75, 50)}`);
  assert.ok(Math.abs(blueAt(50, 25) - 0.49) < 0.03);
  assert.ok(Math.abs(blueAt(62, 62) - 0.49) < 0.03, 'diagonal: same t as the axis at half the distance per axis');
  assert.ok(near(px(img, 75, 75), [0, 0, 255, 255], 8));
  assert.ok(near(px(img, 2, 2), [0, 0, 255, 255], 2), 'corners clamp to the last stop');
  // isolines are diamonds, not circles: (85, 50) and (68, 68) are equally far by L2-ish but differ in t
  assert.ok(blueAt(85, 50) < blueAt(68, 68));
});

test('the path clips with anti-aliasing and leaves the outside transparent; evenodd punches holes', async () => {
  const solid = { type: 'SOLID', blendMode: 'NORMAL', color: { r: 0, g: 0.5, b: 1, a: 1 } };
  const img = decodePng(await rasterizePaint(solid, circle(50, 50, 40), [100, 100], 1));
  assert.ok(near(px(img, 50, 50), [0, 128, 255, 255], 1));
  assert.deepEqual(px(img, 5, 5), [0, 0, 0, 0]);
  let partial = 0;
  for (let i = 3; i < img.data.length; i += 4) if ((img.data[i] as number) > 0 && (img.data[i] as number) < 255) partial++;
  assert.ok(partial > 40, `anti-aliased edge pixels: ${partial}`);
  const ring = [circle(50, 50, 40), circle(50, 50, 20)];
  const nz = decodePng(await rasterizePaint(solid, ring, [100, 100], 1));
  assert.equal(px(nz, 50, 50)[3], 255, 'nonzero with same winding fills the inner circle');
  const eo = decodePng(await rasterizePaint(solid, ring, [100, 100], 1, { fillRule: 'evenodd' }));
  assert.equal(px(eo, 50, 50)[3], 0, 'evenodd leaves the hole');
  assert.equal(px(eo, 50, 20)[3], 255);
});

test('a paint stack draws bottom first; opacity and hidden paints apply', async () => {
  const bottom = { type: 'SOLID', blendMode: 'NORMAL', color: { r: 1, g: 0, b: 0, a: 1 } };
  const top = { type: 'SOLID', blendMode: 'NORMAL', color: { r: 0, g: 0, b: 1, a: 1 }, opacity: 0.5 };
  const hidden = { type: 'SOLID', blendMode: 'NORMAL', color: { r: 0, g: 1, b: 0, a: 1 }, visible: false };
  const img = decodePng(await rasterizePaint([bottom, top, hidden], rectPath([10, 10]), [10, 10], 1));
  const [r, g, b, a] = px(img, 5, 5);
  assert.ok(Math.abs(r - 128) <= 2 && g === 0 && Math.abs(b - 128) <= 2 && a === 255, `${r},${g},${b},${a}`);
});

test('image paints: TILE repeats at scalingFactor, FILL covers; missing bytes draw a placeholder and report', async () => {
  const tile = blank(2, 2);
  fillRect(tile, 0, 0, 1, 1, [255, 0, 0, 255]);
  fillRect(tile, 1, 0, 1, 1, [0, 255, 0, 255]);
  fillRect(tile, 0, 1, 1, 1, [0, 0, 255, 255]);
  fillRect(tile, 1, 1, 1, 1, [255, 255, 0, 255]);
  const images = { abc: encodePng(tile) };
  const tiled = decodePng(await rasterizePaint({ type: 'IMAGE', blendMode: 'NORMAL', scaleMode: 'TILE', imageRef: 'abc', scalingFactor: 5 }, rectPath([40, 40]), [40, 40], 1, { images }));
  // each source pixel is 5 x 5; the 10 x 10 tile repeats
  assert.ok(near(px(tiled, 2, 2), [255, 0, 0, 255], 2));
  assert.ok(near(px(tiled, 7, 2), [0, 255, 0, 255], 2));
  assert.ok(near(px(tiled, 2, 7), [0, 0, 255, 255], 2));
  assert.ok(near(px(tiled, 12, 2), [255, 0, 0, 255], 2), 'repeats horizontally');
  assert.ok(near(px(tiled, 37, 37), [255, 255, 0, 255], 2), 'repeats in both directions');
  const quad = blank(4, 4);
  fillRect(quad, 0, 0, 2, 2, [255, 0, 0, 255]);
  fillRect(quad, 2, 0, 2, 2, [0, 255, 0, 255]);
  fillRect(quad, 0, 2, 2, 2, [0, 0, 255, 255]);
  fillRect(quad, 2, 2, 2, 2, [255, 255, 0, 255]);
  const q = { quad: encodePng(quad) };
  const fill = decodePng(await rasterizePaint({ type: 'IMAGE', blendMode: 'NORMAL', scaleMode: 'FILL', imageRef: 'quad' }, rectPath([40, 20]), [40, 20], 1, { images: q }));
  // a 4x4 image covering 40x20 scales by 10 to 40x40, centered, so 10 px are cropped top and bottom
  assert.ok(near(px(fill, 10, 2), [255, 0, 0, 255], 2), px(fill, 10, 2).join(','));
  assert.ok(near(px(fill, 30, 17), [255, 255, 0, 255], 2), px(fill, 30, 17).join(','));
  assert.equal(px(fill, 0, 0)[3], 255, 'FILL covers the corners: no faded image edge');
  const fit = decodePng(await rasterizePaint({ type: 'IMAGE', blendMode: 'NORMAL', scaleMode: 'FIT', imageRef: 'quad' }, rectPath([40, 20]), [40, 20], 1, { images: q }));
  // FIT scales by 5 to 20x20, centered horizontally: transparent bars left and right
  assert.equal(px(fit, 5, 10)[3], 0);
  assert.equal(px(fit, 35, 10)[3], 0);
  assert.ok(near(px(fit, 15, 5), [255, 0, 0, 255], 2), px(fit, 15, 5).join(','));
  assert.ok(near(px(fit, 25, 15), [255, 255, 0, 255], 2));
  const report: ReportItem[] = [];
  const ph = decodePng(await rasterizePaint({ type: 'IMAGE', blendMode: 'NORMAL', scaleMode: 'FILL', imageRef: 'nope' }, rectPath([20, 20]), [20, 20], 1, { report }));
  assert.equal(px(ph, 10, 10)[3], 255);
  assert.equal(report[0]?.code, 'RASTER_IMAGE_MISSING');
  const report2: ReportItem[] = [];
  await rasterizePaint({ type: 'PATTERN', blendMode: 'NORMAL', sourceNodeId: '1:2' }, rectPath([20, 20]), [20, 20], 1, { report: report2 });
  assert.equal(report2[0]?.code, 'RASTER_PATTERN_PLACEHOLDER');
});

test('a PATTERN paint tiles the supplied source rendering', async () => {
  const src = blank(4, 4, [0, 0, 0, 0]);
  fillRect(src, 0, 0, 2, 2, [255, 0, 255, 255]);
  const img = decodePng(
    await rasterizePaint(
      { type: 'PATTERN', blendMode: 'NORMAL', sourceNodeId: '9:9', tileType: 'RECTANGULAR', scalingFactor: 1, spacing: { x: 0, y: 0 }, horizontalAlignment: 'START', verticalAlignment: 'START' },
      rectPath([16, 16]),
      [16, 16],
      1,
      { patternTiles: { '9:9': { png: encodePng(src), size: [4, 4] } } },
    ),
  );
  assert.ok(near(px(img, 0, 0), [255, 0, 255, 255], 2));
  assert.equal(px(img, 3, 3)[3], 0);
  assert.ok(near(px(img, 4, 0), [255, 0, 255, 255], 2));
  assert.ok(near(px(img, 12, 12), [255, 0, 255, 255], 2));
});

test('invalid input is refused', async () => {
  await assert.rejects(rasterizePaint({ type: 'SOLID' }, rectPath([1, 1]), [0, 10], 1), { code: 'RASTER_INVALID_INPUT' });
  await assert.rejects(rasterizePaint({ type: 'SOLID' }, rectPath([1, 1]), [10, 10], 0), { code: 'RASTER_INVALID_INPUT' });
  await assert.rejects(rasterizePaint({ type: 'SOLID' }, { closed: true, v: [[0, 0]], i: [], o: [] }, [10, 10], 1), { code: 'RASTER_INVALID_INPUT' });
  const report: ReportItem[] = [];
  await rasterizePaint({ type: 'EMOJI' }, rectPath([4, 4]), [4, 4], 1, { report });
  assert.equal(report[0]?.code, 'RASTER_PAINT_UNSUPPORTED');
});
