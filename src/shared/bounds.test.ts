import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeKeyData, AeirProject, Layer, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
import { bounds, fromComp, sampleTrack, toComp } from './bounds.ts';
import { comp, fill, group, k, layerBase, nullLayer, project, rect, shapeLayer, stroke, textDoc, textLayer } from './test-helpers.ts';

function near(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }, eps: number = 1e-6): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(a[key] - b[key]) < eps, `${key}: ${a[key]} vs ${b[key]} (${JSON.stringify(a)})`);
}

function buildDoc(): AeirProject {
  const n = nullLayer('n', { transform: { anchor: k<Vec2>([0, 0]), scale: k<Vec2>([100, 100]), rotation: k(0), position: k<Vec2>([10, 20]) } });
  const s = shapeLayer('s', [group('g', [rect('r', [100, 50], [50, 25]), stroke('st', 10), fill('f')])], {
    parent: 'n',
    transform: { anchor: k<Vec2>([50, 25]), scale: k<Vec2>([100, 100]), rotation: k(0), position: k<Vec2>([200, 100]) },
  });
  const rotated = shapeLayer('rot', [group('g', [rect('r', [100, 50], [50, 25]), stroke('st', 10), fill('f')])], {
    transform: { anchor: k<Vec2>([50, 25]), scale: k<Vec2>([100, 100]), rotation: k(90), position: k<Vec2>([200, 100]) },
  });
  const moving = shapeLayer('mov', [group('g', [rect('r', [100, 50], [50, 25]), fill('f')])], {
    transform: { anchor: k<Vec2>([50, 25]), scale: k<Vec2>([100, 100]), rotation: k(0), position: { keys: [{ t: 0, v: [200, 100] }, { t: 30, v: [300, 100] }] } },
    effects: [
      { kind: 'dropShadow', color: k([0, 0, 0]), opacity: k(0.5), direction: k(135), distance: k(5), softness: k(3) },
      { kind: 'gaussianBlur', blurriness: k(4), dimensions: 1, repeatEdge: false },
    ],
  });
  const animatedNull = nullLayer('an', { transform: { anchor: k<Vec2>([0, 0]), scale: k<Vec2>([100, 100]), rotation: k(0), position: { keys: [{ t: 0, v: [0, 0] }, { t: 30, v: [50, 0] }] } } });
  const child = shapeLayer('child', [group('g', [rect('r', [10, 10], [5, 5]), fill('f')])], { parent: 'an' });
  const box = textLayer('box', textDoc({ box: { size: [120, 40], vAlign: 'TOP' } }), {
    transform: { anchor: k<Vec2>([-60, -20 + 15]), scale: k<Vec2>([100, 100]), rotation: k(0), position: k<Vec2>([30, 40]) },
  });
  const point = textLayer('pt', textDoc({ text: 'Hello' }));
  const curve = shapeLayer('curve', [{
    kind: 'path', id: 'p', name: 'p', enabled: true, direction: 1,
    path: k({ closed: false, v: [[0, 0], [100, 0]], i: [[0, 0], [0, -100]], o: [[0, -100], [0, 0]] }),
  }, fill('f')]);
  const foot: Layer = { ...layerBase('foot'), kind: 'footage', footage: 'img', crop: { mode: 'FILL', placement: [0.5, 0, 10, 0, 0.5, 20], by: 'matte' } };
  const plain: Layer = { ...layerBase('plain'), kind: 'footage', footage: 'img' };
  const pre: Layer = { ...layerBase('pre'), kind: 'precomp', comp: 'nested' };
  const main = comp('main', [n, s, rotated, moving, animatedNull, child, box, point, curve, foot, plain, pre]);
  const nested = comp('nested', [], { width: 300, height: 200 });
  return project([main, nested], [{ id: 'img', name: 'img', source: { kind: 'file', asset: 'a1', width: 200, height: 100, alpha: 'STRAIGHT' } }]);
}

test('bounds: a stroked shape in layer, parent and comp space', () => {
  const doc = buildDoc();
  near(bounds(doc, 'main', 's', { space: 'layer' }), { x: -5, y: -5, width: 110, height: 60 });
  near(bounds(doc, 'main', 's', { space: 'parent' }), { x: 145, y: 70, width: 110, height: 60 });
  near(bounds(doc, 'main', 's', { space: 'comp' }), { x: 155, y: 90, width: 110, height: 60 });
  near(bounds(doc, 'main', 'rot', { space: 'parent' }), { x: 170, y: 45, width: 60, height: 110 });
  near(bounds(doc, 'main', 'curve', { space: 'layer' }), { x: 0, y: -75, width: 100, height: 75 });
});

test('bounds: text box and point text with the pivot at the baseline', () => {
  const doc = buildDoc();
  near(bounds(doc, 'main', 'box', { space: 'layer' }), { x: -60, y: -20, width: 120, height: 40 });
  // parent space: the anchor (-60, -5) lands on position (30, 40), so the box top-left is at (30, 25)
  near(bounds(doc, 'main', 'box', { space: 'parent' }), { x: 30, y: 25, width: 120, height: 40 });
  const pt = bounds(doc, 'main', 'pt', { space: 'layer' });
  assert.equal(pt.x, 0);
  assert.ok(Math.abs(pt.y + 15) < 1e-9);
  assert.ok(pt.width > 40 && pt.width < 80, `estimated width ${pt.width}`);
  assert.ok(Math.abs(pt.height - 20) < 1e-9);
});

test('bounds: point text from a Figma node holds the node box and its ink, and is never narrower than the estimate', () => {
  const doc = buildDoc();
  const pt = doc.comps[0]?.layers.find((l) => l.id === 'pt') as TextLayer;
  const text = pt.doc as { k: TextDocument };
  const estimate = bounds(doc, 'main', 'pt', { space: 'layer' });
  const predicted = { firstBaselineFromTop: 15, lineCount: 1, aeFirstBaselineFromTop: 11, lineHeightPx: 20, contentHeight: 20, boxSafetyPx: 0 };
  pt.place = { target: { baseline: [0, 0] }, predicted, hardWrapped: false };
  const figma = (box: { width: number; height: number }, ink?: { x: number; y: number; width: number; height: number }): void => {
    pt.origin = { figma: { fileKey: 'k', nodeId: '1:1', version: 'v', type: 'TEXT', url: '', absoluteBoundingBox: { x: 100, y: 200, ...box }, ...(ink ? { absoluteRenderBounds: { x: 100 + ink.x, y: 200 + ink.y, width: ink.width, height: ink.height } } : {}) } } as never;
  };
  // no prediction is lost: a node narrower than the estimate keeps the estimate (a motion script lengthened the string)
  figma({ width: estimate.width - 10, height: 20 });
  near(bounds(doc, 'main', 'pt', { space: 'layer' }), estimate);
  // wider than the estimate: the node's box
  figma({ width: estimate.width + 10, height: 20 });
  near(bounds(doc, 'main', 'pt', { space: 'layer' }), { ...estimate, width: estimate.width + 10 });
  // ink past the box on every side (an italic's overhang, a tall mark) is held; the top is measured from the first baseline
  figma({ width: estimate.width + 10, height: 20 }, { x: -2, y: -1, width: estimate.width + 16, height: 24 });
  near(bounds(doc, 'main', 'pt', { space: 'layer' }), { x: -2, y: -16, width: estimate.width + 16, height: 24 });
  // the justification point stays where it is
  figma({ width: estimate.width + 10, height: 20 });
  text.k = { ...text.k, justification: 2 };
  near(bounds(doc, 'main', 'pt', { space: 'layer' }), { ...estimate, x: -(estimate.width + 10) / 2, width: estimate.width + 10 });
  text.k = { ...text.k, justification: 1 };
  near(bounds(doc, 'main', 'pt', { space: 'layer' }), { ...estimate, x: -(estimate.width + 10), width: estimate.width + 10 });
  text.k = { ...text.k, justification: 0 };
  // a turn on the layer or any ancestor makes the box axis-aligned in page space: its width is read back, both sides of 45 degrees
  const w = estimate.width + 30;
  for (const deg of [15, 40, 60, 90]) {
    const [c, s] = [Math.abs(Math.cos(deg * Math.PI / 180)), Math.abs(Math.sin(deg * Math.PI / 180))];
    figma({ width: w * c + 20 * s, height: w * s + 20 * c });
    assert.ok(Math.abs(bounds(doc, 'main', 'pt', { space: 'layer' }).width - w) < 1e-6, `${deg} degrees`);
  }
  // pixelScale: the Figma box is in Figma px, the rect in comp px
  doc.meta.pixelScale = 2;
  predicted.contentHeight = 40;
  figma({ width: estimate.width + 10, height: 20 });
  assert.ok(Math.abs(bounds(doc, 'main', 'pt', { space: 'layer' }).width - 2 * (estimate.width + 10)) < 1e-9);
});

test('bounds: the node size tells a turned text; a leadingTrim box shorter than its layout keeps its ink', () => {
  const doc = buildDoc();
  const pt = doc.comps[0]?.layers.find((l) => l.id === 'pt') as TextLayer;
  const text = pt.doc as { k: TextDocument };
  // the Italianno Z of zashari_home.json: leadingTrim CAP_HEIGHT, node 34 x 43, laid out 94 high, ink 60.5 wide reaching 57.4
  text.k = { ...text.k, text: 'Z', size: 75, tracking: 0, justification: 0 };
  const estimate = bounds(doc, 'main', 'pt', { space: 'layer' });
  pt.place = { target: { baseline: [0, 0] }, predicted: { firstBaselineFromTop: 43, lineCount: 1, aeFirstBaselineFromTop: 56, lineHeightPx: 94, contentHeight: 94, boxSafetyPx: 0 }, hardWrapped: false };
  const figma = (box: { x: number; y: number; width: number; height: number }, size?: { x: number; y: number }): void => {
    const ink = { x: box.x - 3.1, y: box.y + 2, width: 60.5, height: 41 };
    pt.origin = { figma: { fileKey: 'k', nodeId: '1:1', version: 'v', type: 'TEXT', url: '', absoluteBoundingBox: box, absoluteRenderBounds: ink, ...(size ? { size } : {}) } } as never;
  };
  const box = { x: 100, y: 200, width: 34, height: 43 };
  figma(box, { x: 34, y: 43 });
  const held = bounds(doc, 'main', 'pt', { space: 'layer' });
  assert.ok(Math.abs(held.x + 3.1) < 1e-9 && Math.abs(held.x + held.width - 57.4) < 1e-9, `the ink is held: ${JSON.stringify(held)}`);
  assert.ok(estimate.width < 57.4, 'the estimate alone would cut the Z');
  // a snapshot with no size falls back to the laid-out height, reads the trimmed box as turned and keeps the box and the estimate
  figma(box);
  assert.ok(bounds(doc, 'main', 'pt', { space: 'layer' }).width < 50);
  // a node with the same box turned by 90 degrees: the size says so, the width is the node's, the ink is not read
  figma({ x: 100, y: 200, width: 43, height: 34 }, { x: 34, y: 43 });
  near(bounds(doc, 'main', 'pt', { space: 'layer' }), { ...estimate, width: Math.max(estimate.width, 34), height: 94 });
});

test('bounds: cropped footage, plain footage and a precomp layer', () => {
  const doc = buildDoc();
  // the layer's own space is the image's pixel grid: crop.placement lives in the layer transform (runtime/70-footage,
  // src/figma image.ts, src/plan applyRasterize), so bounds does not apply it again
  near(bounds(doc, 'main', 'foot', { space: 'layer' }), { x: 0, y: 0, width: 200, height: 100 });
  near(bounds(doc, 'main', 'plain', { space: 'layer' }), { x: 0, y: 0, width: 200, height: 100 });
  near(bounds(doc, 'main', 'pre', { space: 'layer' }), { x: 0, y: 0, width: 300, height: 200 });
  near(bounds(doc, 'main', 'n', { space: 'comp' }), { x: 10, y: 20, width: 0, height: 0 });
});

test('bounds: effects pad the rect, `at` samples animated transforms, animated ancestors throw', () => {
  const doc = buildDoc();
  near(bounds(doc, 'main', 'mov', { space: 'layer' }), { x: 0, y: 0, width: 100, height: 50 });
  near(bounds(doc, 'main', 'mov', { space: 'layer', effects: true }), { x: -12, y: -12, width: 124, height: 74 });
  near(bounds(doc, 'main', 'mov', { space: 'parent' }), { x: 150, y: 75, width: 100, height: 50 });
  near(bounds(doc, 'main', 'mov', { space: 'parent', at: 15 }), { x: 200, y: 75, width: 100, height: 50 });
  near(bounds(doc, 'main', 'mov', { space: 'parent', at: 60 }), { x: 250, y: 75, width: 100, height: 50 });
  assert.throws(() => bounds(doc, 'main', 'child', { space: 'comp' }), /animated/);
  near(bounds(doc, 'main', 'child', { space: 'parent' }), { x: 0, y: 0, width: 10, height: 10 });
  assert.throws(() => bounds(doc, 'main', 'nope', { space: 'layer' }), /not found/);
});

test('toComp and fromComp walk the static parent chain and are inverse', () => {
  const doc = buildDoc();
  assert.deepEqual(toComp(doc, 'main', 's', [200, 100]), [210, 120]);
  assert.deepEqual(fromComp(doc, 'main', 's', [210, 120]), [200, 100]);
  assert.deepEqual(toComp(doc, 'main', 'n', [1, 2]), [1, 2]);
  assert.throws(() => toComp(doc, 'main', 'child', [0, 0]), /animated/);
  assert.deepEqual(toComp(doc, 'main', 'child', [0, 0], 15), [25, 0]);
  assert.deepEqual(fromComp(doc, 'main', 'child', [25, 0], 15), [0, 0]);
});

test('sampleTrack reads a key that only has an ae block: its HOLD, and a spatial speed along the path, not per dimension', () => {
  const ae = (interpIn: 'BEZIER' | 'HOLD', interpOut: 'BEZIER' | 'HOLD', speed = 0, influence = 75): AeKeyData => ({ interpIn, interpOut, easeIn: [{ speed, influence }], easeOut: [{ speed, influence }] });
  assert.equal(sampleTrack({ keys: [{ t: 0, v: 10, ae: ae('BEZIER', 'HOLD') }, { t: 10, v: 20, ae: ae('HOLD', 'BEZIER') }] }, 5), 10, 'interpOut HOLD with no hold flag');
  // speed 0 and influence 75 on both sides of a straight move is a symmetric ease: half way at the middle, and the same on both axes
  const moved = sampleTrack<number[]>({ keys: [{ t: 0, v: [0, 0], ae: ae('BEZIER', 'BEZIER') }, { t: 30, v: [30, 40], ae: ae('BEZIER', 'BEZIER') }] }, 15, 30, true);
  assert.ok(Math.abs((moved[0] as number) - 15) < 1e-6 && Math.abs((moved[1] as number) - 20) < 1e-6, String(moved));
  // a literal speed of the straight-line average is the identity on a spatial track; read per dimension it was not
  const steady = sampleTrack<number[]>({ keys: [{ t: 0, v: [0, 0], ae: ae('BEZIER', 'BEZIER', 50, 33.333) }, { t: 30, v: [30, 40], ae: ae('BEZIER', 'BEZIER', 50, 33.333) }] }, 6, 30, true);
  assert.ok(Math.abs((steady[0] as number) - 6) < 1e-3, String(steady));
});

test('sampleTrack eases between keys, holds hold keys and clamps outside the key range', () => {
  const track = { keys: [{ t: 0, v: 0, easeOut: { x: [1 / 3], y: [0] } }, { t: 30, v: 100, easeIn: { x: [2 / 3], y: [1] } }, { t: 60, v: 100, hold: true }, { t: 90, v: 0 }] };
  assert.equal(sampleTrack(track, -5), 0);
  assert.equal(sampleTrack(track, 15), 50);     // symmetric ease: the midpoint is half way
  assert.ok(sampleTrack(track, 5) < 100 / 6);   // slower than linear at the start
  assert.equal(sampleTrack(track, 75), 100);    // held
  assert.equal(sampleTrack(track, 200), 0);
  assert.deepEqual(sampleTrack({ keys: [{ t: 0, v: [0, 10] }, { t: 10, v: [10, 0] }] }, 5), [5, 5]);
  assert.equal(sampleTrack({ k: 7 }, 3), 7);
});
