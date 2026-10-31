// importSvg over the Figma SVG dialect samples (test/fixtures/svg/figma), the dialect recognizers (gradients, masks,
// filters, text, images), naming, placement, isolation, and a hostile SVG.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AeirProject, Comp, Effect, GradientFillItem, Layer, ShapeGroup, ShapeItem, ShapeLayer, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { get as calibrationGet } from '../calibration.ts';
import { buildIndex, vendoredIndex } from '../fonts/index.ts';
import { fromTransform } from '../shared/matrix.ts';
import { backgroundBlurMargin } from '../shared/bgblur.ts';
import { importSvgDetailed, SvgImportError, SVG_LIMITS, type SvgImportOptions } from './index.ts';

const FIXTURES = fileURLToPath(new URL('../../test/fixtures/svg/figma/', import.meta.url));
const fixtureNames = readdirSync(FIXTURES).filter((n) => n.endsWith('.svg')).sort();
const VENDORED = vendoredIndex(); // Inter and Roboto only: results do not depend on this machine's fonts
const EMPTY = buildIndex({ dirs: [], cacheFile: null, platform: 'linux', registry: false });

function load(name: string, opts: Partial<SvgImportOptions> = {}): ReturnType<typeof importSvgDetailed> {
  return importSvgDetailed(readFileSync(FIXTURES + name, 'utf8'), { file: name, created: '2026-10-28T00:00:00.000Z', fontIndex: VENDORED, ...opts });
}

function svg(body: string, attrs = 'width="200" height="100" viewBox="0 0 200 100"', opts: Partial<SvgImportOptions> = {}): AeirProject {
  return importSvgDetailed(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" fill="none" ${attrs}>${body}</svg>`, { created: 'x', fontIndex: VENDORED, ...opts }).doc;
}

const main = (doc: AeirProject): Comp => doc.comps[0] as Comp;
const codes = (doc: AeirProject): string[] => doc.report.map((r) => r.code);
const byName = (comp: Comp, name: string): Layer => {
  const l = comp.layers.find((x) => x.name === name);
  assert.ok(l, `no layer "${name}" in ${comp.layers.map((x) => x.name).join(', ')}`);
  return l;
};

function items(layer: Layer): ShapeItem[] {
  if (layer.kind !== 'shape') return [];
  const out: ShapeItem[] = [];
  const visit = (list: ShapeItem[]): void => {
    for (const it of list) {
      out.push(it);
      if (it.kind === 'group') visit(it.items);
    }
  };
  visit(layer.contents);
  return out;
}

const k = <T>(a: unknown): T => (a as { k: T }).k;

/** Layer-local point to comp space through the layer's static transform (unparented layers). */
function toComp(layer: Layer, p: Vec2): Vec2 {
  const m = fromTransform({ anchor: k(layer.transform.anchor), position: k(layer.transform.position), scale: k(layer.transform.scale), rotation: k(layer.transform.rotation) });
  return [m[0][0] * p[0] + m[0][1] * p[1] + m[0][2], m[1][0] * p[0] + m[1][1] * p[1] + m[1][2]];
}

const near = (a: number, b: number, eps = 1e-3, what = ''): void => assert.ok(Math.abs(a - b) <= eps, `${what} expected ${b}, got ${a}`);
const nearVec = (a: Vec2, b: Vec2, eps = 1e-3, what = ''): void => {
  near(a[0], b[0], eps, `${what}[0]`);
  near(a[1], b[1], eps, `${what}[1]`);
};

// ---------------------------------------------------------------------------------------------------------------------
// every fixture

for (const name of fixtureNames) {
  test(`fixture ${name}: imports to an IR that validates and lints, deterministically`, () => {
    const { doc } = load(name);
    assert.deepEqual(validate(doc), [], 'schema');
    const lintErrors = lint(doc, 'ae').filter((r) => r.level === 'error');
    assert.deepEqual(lintErrors, [], 'lint');
    assert.deepEqual(doc.report.filter((r) => r.level === 'error'), [], 'import report errors');
    assert.equal(doc.meta.source.kind, 'svg');
    assert.ok(main(doc).layers.length > 0, 'the main comp has layers');
    for (const c of doc.comps) {
      assert.ok(Number.isInteger(c.width) && Number.isInteger(c.height) && c.width >= 1 && c.height >= 1, `comp ${c.name} size`);
      const names = c.layers.map((l) => l.name);
      assert.equal(new Set(names).size, names.length, `layer names unique in ${c.name}`);
      for (const l of c.layers) assert.match(l.id, /^svg:[0-9a-f-]{36}$/, `svg: id on ${l.name}`);
    }
    for (const r of doc.report) assert.equal(r.stage === 'svg' || r.stage === 'plan' || r.stage === 'import', true, `stage of ${r.code}: ${r.stage}`);
    const again = load(name).doc;
    assert.deepEqual(again, doc, 'the same input gives the same document');
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// gradients

test('lineargrad: a userSpaceOnUse linear gradient lands in layer space with its stops', () => {
  const doc = load('lineargrad.svg').doc;
  const layer = main(doc).layers[0] as ShapeLayer;
  const g = items(layer).find((i) => i.kind === 'gradientFill') as GradientFillItem;
  assert.equal(g.type, 'linear');
  assert.equal(g.fillRule, 2, 'fill-rule evenodd');
  nearVec(toComp(layer, k(g.start)), [23.4407, 8.7998], 1e-4, 'start');
  nearVec(toComp(layer, k(g.end)), [44.5, 46.5], 1e-4, 'end');
  assert.deepEqual(g.stops.color.map((s) => s.pos), [0, 1]);
  nearVec(g.stops.color[0]?.rgb.slice(0, 2) as Vec2, [229 / 255, 53 / 255], 1e-4, 'E535AB');
  assert.deepEqual(g.stops.alpha.map((s) => s.a), [1, 1]);
});

test('retrom: elliptical radials become the nested group of section 10.12 (rotation, [100, 100 ry/rx])', () => {
  const doc = load('retrom.svg').doc;
  assert.ok(codes(doc).includes('SVG_FILLS_MERGED'), 'three rects with one geometry merge into one layer');
  const layer = main(doc).layers.find((l) => items(l).some((i) => i.kind === 'group' && i.name.startsWith('Elliptical'))) as ShapeLayer;
  const groups = items(layer).filter((i): i is ShapeGroup => i.kind === 'group' && i.name.startsWith('Elliptical'));
  assert.equal(groups.length, 2);
  const byRot = new Map(groups.map((g) => [k<number>(g.transform.rotation), g]));
  // paint0: translate(892 1784) scale(2490 2723.29): the major axis is vertical
  const g90 = byRot.get(90) as ShapeGroup;
  near(k<Vec2>(g90.transform.scale)[1], (100 * 2490) / 2723.29, 1e-2, 'paint0 y scale');
  // paint1: translate(892 1784) rotate(90) scale(533 1582): major axis horizontal
  const g0 = byRot.get(0) as ShapeGroup;
  near(k<Vec2>(g0.transform.scale)[1], (100 * 533) / 1582, 1e-2, 'paint1 y scale');
  for (const g of [g0, g90]) {
    nearVec(toComp(layer, k(g.transform.anchor)), [892, 1784], 1e-3, 'ellipse center');
    const fill = g.items.find((i) => i.kind === 'gradientFill') as GradientFillItem;
    assert.equal(fill.type, 'radial');
    nearVec(k(fill.start), k(g.transform.anchor), 1e-6, 'radial start at the group center');
    assert.equal(k(fill.opacity), 50, 'fill-opacity 0.5');
    assert.equal(fill.stops.alpha[1]?.a, 0, 'stop-opacity 0');
  }
});

test('innershadow: gradient strokes and multi-stop gradients', () => {
  const doc = load('innershadow.svg').doc;
  const all = main(doc).layers.flatMap(items);
  const gs = all.find((i) => i.kind === 'gradientStroke');
  assert.ok(gs && gs.kind === 'gradientStroke');
  near(k<number>(gs.width), 0.762, 1e-3, 'stroke width');
  const three = all.find((i) => i.kind === 'gradientFill' && i.stops.color.length === 3) as GradientFillItem;
  assert.deepEqual(three.stops.color.map((s) => s.pos), [0.177885, 0.370192, 0.6875]);
});

// ---------------------------------------------------------------------------------------------------------------------
// masks and clips

test("gas: Figma's inside-stroke mask becomes construction (a): same-layer ADD and SUBTRACT masks from the fill geometry", () => {
  const doc = load('gas.svg').doc;
  assert.ok(codes(doc).includes('SVG_STROKE_ALIGN_RECOVERED'));
  const layer = main(doc).layers[0] as ShapeLayer;
  assert.equal(main(doc).layers.length, 1, 'no matte layer');
  assert.deepEqual(layer.masks.map((m) => [m.mode, m.inverted, m.derivedFrom]), [['ADD', false, 'fillGeometry'], ['SUBTRACT', false, 'fillGeometry']]);
  const stroke = items(layer).find((i) => i.kind === 'stroke');
  assert.ok(stroke && stroke.kind === 'stroke');
  assert.equal(k(stroke.width), 4, 'the doubled weight stays (clipped to the inside half)');
});

test('layerblur: one alpha mask is one matte shared by every consumer, above the first', () => {
  const doc = load('layerblur.svg').doc;
  const comp = main(doc);
  const mattes = comp.layers.filter((l) => l.role === 'matte');
  assert.equal(mattes.length, 1);
  const matte = mattes[0] as Layer;
  const consumers = comp.layers.filter((l) => l.matte?.source === matte.id);
  assert.equal(consumers.length, 14);
  assert.ok(consumers.every((c) => c.matte?.type === 'ALPHA'));
  assert.ok(comp.layers.indexOf(matte) < comp.layers.indexOf(consumers[0] as Layer));
  assert.equal(matte.helperOf, undefined, 'a shared matte belongs to no single layer');
  assert.ok(matte.ae.shy && matte.ae.label === 3 && matte.name.startsWith('▨ '));
});

test('n8n: an alpha mask with gradient content is a matte; the frame clip is dropped', () => {
  const doc = load('n8n.svg').doc;
  assert.ok(codes(doc).includes('SVG_MASK_MATTE'));
  assert.ok(codes(doc).includes('SVG_CLIP_DROPPED'));
  const comp = main(doc);
  const matte = comp.layers.find((l) => l.role === 'matte') as ShapeLayer;
  assert.ok(items(matte).some((i) => i.kind === 'gradientFill'), 'the alpha matte keeps the mask paint');
  const consumer = comp.layers.find((l) => l.matte?.source === matte.id) as Layer;
  assert.equal(consumer.matte?.type, 'ALPHA');
  assert.equal(consumer.blend, 'MULTIPLY', 'mix-blend-mode multiply on the masked group');
  assert.equal(matte.parent, consumer.parent, 'the matte sits beside its consumer under the same guide');
});

test('lummask and ignite002: opaque rectangle masks that cover the frame or the content mask nothing', () => {
  const lum = load('lummask.svg').doc;
  assert.ok(main(lum).layers.every((l) => l.matte === undefined && l.role !== 'matte'));
  const ig = load('ignite002.svg').doc;
  assert.ok(codes(ig).includes('SVG_CLIP_DROPPED'));
  const bg = main(ig).layers[main(ig).layers.length - 1] as Layer;
  assert.equal(bg.role, 'bg', 'the full-frame rectangle at the bottom is the frame background');
  assert.equal(bg.name, '■ BG');
  assert.ok(bg.ae.locked);
});

test('a clip path on one layer becomes same-layer masks; on a group, one shared alpha matte', () => {
  const one = svg('<defs><clipPath id="c"><circle cx="50" cy="50" r="30"/></clipPath></defs><rect x="10" y="10" width="80" height="80" fill="red" clip-path="url(#c)"/>');
  const layer = main(one).layers[0] as ShapeLayer;
  assert.equal(layer.masks.length, 1);
  assert.equal(layer.masks[0]?.derivedFrom, 'clip');
  assert.equal(layer.masks[0]?.mode, 'ADD');
  const group = svg('<defs><clipPath id="c"><rect x="20" y="20" width="40" height="40"/></clipPath></defs><g clip-path="url(#c)"><rect x="10" y="10" width="30" height="30" fill="red"/><rect x="30" y="30" width="40" height="40" fill="blue"/></g>');
  const comp = main(group);
  const matte = comp.layers[0] as Layer;
  assert.equal(matte.role, 'matte');
  assert.deepEqual(comp.layers.slice(1).map((l) => l.matte?.source), [matte.id, matte.id]);
  // a hole in an evenodd clip is a SUBTRACT mask
  const ring = svg('<defs><clipPath id="c"><path clip-rule="evenodd" d="M0 0H100V100H0Z M25 25H75V75H25Z"/></clipPath></defs><rect width="200" height="100" fill="red" clip-path="url(#c)"/>');
  assert.deepEqual((main(ring).layers[0] as Layer).masks.map((m) => m.mode), ['ADD', 'SUBTRACT']);
});

// ---------------------------------------------------------------------------------------------------------------------
// filters

test('dropshadow: Figma drop shadows map to ADBE Drop Shadow (direction 90 + atan2, distance, softness = 2 sigma)', () => {
  const doc = load('dropshadow.svg').doc;
  const soft = calibrationGet('effects.shadowSoftnessMultiplier', '26.5', 'mac').value as number;
  const shadows = main(doc).layers.flatMap((l) => l.effects).filter((e): e is Extract<Effect, { kind: 'dropShadow' }> => e.kind === 'dropShadow');
  assert.equal(shadows.length, 2);
  const a = shadows.find((s) => k(s.direction) === 180) as Extract<Effect, { kind: 'dropShadow' }>;
  near(k(a.distance), 4);
  near(k(a.softness), 4 * soft);
  near(k(a.opacity), 0.25);
  assert.deepEqual(k(a.color), [0, 0, 0]);
  const b = shadows.find((s) => k(s.direction) !== 180) as Extract<Effect, { kind: 'dropShadow' }>;
  near(k(b.direction), 90 + (Math.atan2(7, -3) * 180) / Math.PI, 1e-3, 'dx -3 dy 7');
  near(k(b.distance), Math.hypot(3, 7));
  near(k(b.softness), 15 * soft);
  near(k(b.opacity), 0.3);
  // the 26.5-mac multipliers are measured (P10): nothing is recorded as assumed and no CALIBRATION_DEFAULT is reported
  assert.deepEqual(doc.calibration.assumed, []);
  assert.ok(!codes(doc).includes('CALIBRATION_DEFAULT'));
  assert.deepEqual(load('bgblur.svg').doc.calibration.assumed, []);
  assert.ok(codes(doc).includes('SVG_CLIP_DROPPED'), "Figma's frame clip");
});

test('innershadow: an inner shadow is the innerShadow layer style (Photoshop angle, size = 2 sigma)', () => {
  const doc = load('innershadow.svg').doc;
  const styles = main(doc).layers.flatMap((l) => l.styles);
  assert.equal(styles.length, 1);
  const s = styles[0] as Extract<(typeof styles)[number], { kind: 'innerShadow' }>;
  assert.equal(s.kind, 'innerShadow');
  near(s.angle, -90, 1e-6, 'dy -3: light from below');
  near(s.distance, 3);
  near(s.size, 6.25);
  near(s.opacity, 0.1);
});

test('n8n: layer blur with the calibration multiplier, two inner shadows keep the first', () => {
  const doc = load('n8n.svg').doc;
  const blurMul = calibrationGet('effects.blurMultiplier', '26.5', 'mac').value as number;
  const blur = main(doc).layers.flatMap((l) => l.effects).find((e) => e.kind === 'gaussianBlur');
  assert.ok(blur && blur.kind === 'gaussianBlur');
  near(k(blur.blurriness), 2 * 18.5 * blurMul);
  const inner = main(doc).layers.flatMap((l) => l.styles);
  assert.equal(inner.length, 1);
  const s = inner[0] as Extract<(typeof inner)[number], { kind: 'innerShadow' }>;
  assert.deepEqual(s.color, [1, 1, 1], 'the white the color matrix produces from source alpha');
  near(s.angle, 90);
  assert.ok(doc.report.some((r) => r.code === 'FRAME_EFFECT_APPROX' && r.level === 'loss'), 'the second inner shadow is reported');
});

test('bgblur: background blurs become parented adjustment plates; _bd filters keep their drop shadow', () => {
  const doc = load('bgblur.svg').doc;
  const comp = main(doc);
  const plates = comp.layers.filter((l) => l.kind === 'adjustment');
  assert.equal(plates.length, 5);
  for (const p of plates) {
    assert.equal(p.role, 'bgblur');
    assert.ok(p.parent, 'parented to its node');
    const host = comp.layers.find((l) => l.id === p.parent) as Layer;
    assert.ok(comp.layers.indexOf(p) > comp.layers.indexOf(host), 'below its node');
    assert.ok(p.masks.length > 0, 'masked by the node geometry');
    // Gaussian Blur (Legacy) as a raw effect (shared/bgblur.ts, measured p14 and p15), the solid grown by its margin
    const fx = p.effects.find((e) => e.kind === 'raw' && e.matchName === 'ADBE Gaussian Blur') as Extract<Effect, { kind: 'raw' }> | undefined;
    assert.ok(fx, 'the legacy Gaussian Blur');
    const b = (fx.params[0]?.value as { k: number }).k;
    const solid = doc.footage.find((f) => f.id === (p as Extract<Layer, { kind: 'adjustment' }>).footage);
    assert.ok(solid && solid.source.kind === 'solid');
    const m = backgroundBlurMargin(b);
    assert.ok(m > 0 && solid.source.width > 2 * m, `the solid ${solid.source.width} reaches ${m} px past the node`);
  }
  const withShadow = comp.layers.filter((l) => l.kind === 'precomp' && l.effects.some((e) => e.kind === 'dropShadow'));
  assert.equal(withShadow.length, 2, 'the two _bd filters on two-layer groups shadow an isolation precomp');
  assert.ok(withShadow.every((l) => l.ae.collapse === false));
});

// ---------------------------------------------------------------------------------------------------------------------
// text

test('text: Figma <text> stays editable point text pinned at its first baseline', () => {
  const { doc } = load('text.svg', { fontIndex: VENDORED });
  const comp = main(doc);
  const title = byName(comp, 'Native ESM based dev server') as TextLayer;
  assert.equal(title.kind, 'text');
  assert.equal(title.pivot, 'firstBaseline');
  const d = k<TextDocument>(title.doc);
  assert.equal(d.size, 80);
  nearVec(d.fill as unknown as Vec2, [1, 170 / 255], 1e-4, 'fill FFAA3E');
  nearVec(k(title.transform.position), [45, 129.344], 1e-6, 'position');
  assert.deepEqual(title.place?.target.baseline, k(title.transform.position));
  assert.deepEqual(k(title.transform.anchor), [0, 0]);
  const font = doc.fonts.find((f) => f.id === d.font);
  assert.equal(font?.family, 'Inter', "no font-family: Figma's default");
  assert.ok(doc.report.some((r) => r.code === 'FONT_SUBSTITUTED' && /names no font-family/.test(r.message)));
  // two Figma lines with one x: one layer, a paragraph break after "Dynamic import&#10;", the line gap as leading
  const dyn = comp.layers.find((l) => l.kind === 'text' && k<{ text: string }>(l.doc).text.startsWith('Dynamic')) as TextLayer;
  const dd = k<{ text: string; leading: number }>(dyn.doc);
  assert.equal(dd.text, 'Dynamic import\r(code split point)');
  near(dd.leading, 45);
  // letter-spacing 0.33em, weight 600
  const dots = comp.layers.find((l) => l.kind === 'text' && k<{ text: string }>(l.doc).text === '···') as TextLayer;
  const dot = k<{ tracking: number; font: string }>(dots.doc);
  assert.equal(dot.tracking, 330);
  assert.equal(doc.fonts.find((f) => f.id === dot.font)?.weight, 600);
  // lines that start at different x are separate layers
  assert.ok(codes(doc).includes('SVG_TEXT_LINES_SPLIT'));
  assert.ok(comp.layers.some((l) => l.kind === 'text' && k<{ text: string }>(l.doc).text === 'Server'));
  assert.ok(comp.layers.some((l) => l.kind === 'text' && k<{ text: string }>(l.doc).text === 'ready'));
});

test('text: a font that is not installed is reported as FONT_SUBSTITUTED, never silently', () => {
  const { doc } = load('text.svg', { fontIndex: EMPTY });
  assert.ok(doc.report.some((r) => r.code === 'FONT_SUBSTITUTED' && /not installed/.test(r.message)));
  assert.ok(doc.fonts.every((f) => f.resolved?.stage === 'unresolved'));
  const storm = load('storm-bolt.svg').doc;
  assert.ok(storm.report.some((r) => r.code === 'FONT_SUBSTITUTED' && /"Sans/.test(r.message)));
});

test('storm-bolt: text under a rotated, scaled group keeps the rotation and folds the scale into the size', () => {
  const doc = load('storm-bolt.svg').doc;
  const texts = doc.comps.flatMap((c) => c.layers).filter((l): l is TextLayer => l.kind === 'text');
  assert.equal(texts.length, 9);
  const rotated = texts.filter((t) => Math.abs(k<number>(t.transform.rotation) - 12.502) < 0.01);
  assert.equal(rotated.length, 3);
  for (const t of rotated) {
    near(k<{ size: number }>(t.doc).size, 20.1988945 * Math.hypot(0.82331292, 0.18255007), 1e-3, 'size');
    assert.deepEqual(k(t.transform.scale), [100, 100]);
  }
  assert.ok(texts.every((t) => t.name === 'Tuple' || /^Tuple \(\d+\)$/.test(t.name)), 'generated ids do not name layers');
});

// ---------------------------------------------------------------------------------------------------------------------
// images

test('pattern and bt-logo: Figma image patterns are footage under a crop matte, bytes decoded once', () => {
  const { doc, files } = load('pattern.svg');
  const comp = main(doc);
  const footage = comp.layers.filter((l) => l.kind === 'footage');
  assert.equal(footage.length, 2);
  assert.equal(doc.assets.length, 1, 'one image used twice is one asset');
  assert.equal(files.size, 1);
  const asset = doc.assets[0];
  assert.equal(asset?.mime, 'image/png');
  assert.match(asset?.path ?? '', /pattern\.assets\/img_[0-9a-f]{16}\.png$/);
  for (const f of footage) {
    assert.ok(f.kind === 'footage' && f.crop?.by === 'matte' && f.crop.mode === 'FILL');
    const crop = comp.layers.find((l) => l.id === f.matte?.source) as Layer;
    assert.equal(crop.role, 'crop');
    assert.equal(crop.helperOf, f.id);
    assert.equal(comp.layers.indexOf(crop) + 1, comp.layers.indexOf(f), 'the crop matte directly above its image');
    // 512 px image into a 50 px box
    nearVec(k(f.transform.scale), [9.7656, 9.7656], 1e-3, 'scale');
  }
  const logo = load('bt-logo.svg').doc;
  const img = main(logo).layers.find((l) => l.kind === 'footage') as Layer;
  nearVec(toComp(img, [0, 0]), [0, 0], 1e-3, 'image origin');
  nearVec(toComp(img, [262, 262]), [262, 262], 1e-2, 'image corner');
});

// ---------------------------------------------------------------------------------------------------------------------
// placement, naming, isolation

test('placement: a rotated rectangle keeps its rotation; scale is baked; skew is baked and reported', () => {
  const doc = svg('<rect id="R" x="10" y="20" width="40" height="20" transform="rotate(30 30 30)" fill="red" stroke="blue" stroke-width="2"/><g transform="scale(2)"><rect id="S" x="5" y="5" width="10" height="5" rx="1" fill="red" stroke="black"/></g><rect id="K" x="0" y="0" width="10" height="10" transform="skewX(20)" fill="red"/>');
  const comp = main(doc);
  const r = byName(comp, 'R') as ShapeLayer;
  near(k(r.transform.rotation), 30, 1e-9);
  const rect = items(r).find((i) => i.kind === 'rect');
  assert.ok(rect && rect.kind === 'rect');
  assert.deepEqual(k(rect.size), [40, 20]);
  const a = (30 * Math.PI) / 180;
  const expect = (x: number, y: number): Vec2 => [30 + Math.cos(a) * (x - 30) - Math.sin(a) * (y - 30), 30 + Math.sin(a) * (x - 30) + Math.cos(a) * (y - 30)];
  nearVec(toComp(r, [0, 0]), expect(10, 20), 1e-4, 'top-left');
  nearVec(toComp(r, [40, 20]), expect(50, 40), 1e-4, 'bottom-right');
  const s = byName(comp, 'S') as ShapeLayer;
  const sr = items(s).find((i) => i.kind === 'rect');
  assert.ok(sr && sr.kind === 'rect');
  assert.deepEqual(k(sr.size), [20, 10]);
  assert.equal(k(sr.roundness), 2);
  const st = items(s).find((i) => i.kind === 'stroke');
  assert.equal(st && st.kind === 'stroke' ? k(st.width) : null, 2, 'stroke width scales with the CTM');
  const kk = byName(comp, 'K') as ShapeLayer;
  assert.equal(k(kk.transform.rotation), 0);
  assert.ok(items(kk).some((i) => i.kind === 'path'));
  assert.ok(codes(doc).includes('SKEW_BAKED'));
});

test('pixelScale 2 doubles the comp and every placement', () => {
  const one = svg('<rect id="R" x="10" y="20" width="40" height="20" fill="red"/>');
  const two = svg('<rect id="R" x="10" y="20" width="40" height="20" fill="red"/>', undefined, { pixelScale: 2 });
  assert.deepEqual([main(two).width, main(two).height], [400, 200]);
  const a = byName(main(one), 'R'), b = byName(main(two), 'R');
  nearVec(k(b.transform.position), [k<Vec2>(a.transform.position)[0] * 2, k<Vec2>(a.transform.position)[1] * 2]);
});

test("names: Figma's _2 dedupe is stripped, collisions get (2); a named group of several layers gets a guide", () => {
  const doc = svg('<g id="Frame 1"><path id="Vector" d="M0 0H10V10Z" fill="red"/><path id="Vector_2" d="M20 0H30V10Z" fill="red"/><path id="Vector_3" d="M40 0H50V10Z" fill="red"/></g><path id="Logo_2" d="M60 0H70V10Z" fill="red"/>');
  const comp = main(doc);
  assert.deepEqual(comp.layers.map((l) => l.name), ['Logo_2', '▽ Frame 1', 'Vector (3)', 'Vector (2)', 'Vector']);
  const guide = comp.layers[1] as Layer;
  assert.equal(guide.role, 'group');
  assert.ok(guide.ae.guide && guide.ae.shy && !guide.ae.enabled);
  assert.ok(comp.layers.slice(2).every((l) => l.parent === guide.id));
  const flat = svg('<g id="Frame 1"><path d="M0 0H10V10Z" fill="red"/><path d="M20 0H30V10Z" fill="red"/></g>', undefined, { flattenPlainGroups: true });
  assert.ok(main(flat).layers.every((l) => l.role !== 'group'));
});

test('opacity: one layer takes it on its root group; several layers are isolated in a precomp with CT off', () => {
  const one = svg('<g opacity="0.5"><rect width="10" height="10" fill="red"/></g>');
  const l = main(one).layers[0] as ShapeLayer;
  assert.equal(k(l.opacity), 100);
  assert.equal(k((l.contents[0] as ShapeGroup).transform.opacity), 50);
  const two = svg('<g id="G" opacity="0.5"><rect width="10" height="10" fill="red"/><rect x="5" y="5" width="10" height="10" fill="blue"/></g>');
  const p = main(two).layers[0] as Layer;
  assert.equal(p.kind, 'precomp');
  assert.equal(k(p.opacity), 50);
  assert.equal(p.ae.collapse, false);
  const nested = two.comps.find((c) => c.id === (p as Extract<Layer, { kind: 'precomp' }>).comp) as Comp;
  assert.equal(nested.layers.length, 2);
  assert.ok(codes(two).includes('GROUP_OPACITY_PRECOMP'));
  // the precomp is placed so the art does not move
  const inner = nested.layers[1] as Layer;
  nearVec([k<Vec2>(inner.transform.position)[0] - k<Vec2>(inner.transform.anchor)[0] + k<Vec2>(p.transform.position)[0] - k<Vec2>(p.transform.anchor)[0], 0], [0, 0], 1e-6, 'x origin');
});

test('<use> is inlined with its own transform and style; cycles are skipped', () => {
  const doc = svg('<defs><path id="p" d="M0 0H10V10Z"/></defs><use href="#p" x="20" fill="red"/><use xlink:href="#p" x="40" fill="blue"/><use id="self" href="#self"/>');
  const comp = main(doc);
  assert.equal(comp.layers.length, 2);
  const fills = comp.layers.map((l) => items(l).find((i) => i.kind === 'fill')).map((f) => (f && f.kind === 'fill' ? k(f.color) : null));
  assert.deepEqual(fills, [[0, 0, 1], [1, 0, 0]]);
  nearVec(toComp(comp.layers[1] as Layer, [0, 0]), [20, 0], 1e-9, 'first use at x 20');
  assert.ok(codes(doc).includes('SVG_USE_SKIPPED'));
});

// ---------------------------------------------------------------------------------------------------------------------
// hostile input

const HOSTILE = `<?xml version="1.0"?>
<?xml-stylesheet href="http://evil.example/x.css"?>
<!DOCTYPE svg [ <!ENTITY a "aaaaaaaaaa"> <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"> <!ENTITY ext SYSTEM "file:///etc/passwd"> ]>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1e9" height="400000" viewBox="0 0 100 100" onload="alert(1)">
  <script>alert('x')</script>
  <style>@import url(http://evil.example/a.css);</style>
  <foreignObject width="10" height="10"><iframe xmlns="http://www.w3.org/1999/xhtml" src="http://evil.example/f"/></foreignObject>
  <a xlink:href="javascript:alert(1)"><rect id="Card" x="10" y="10" width="50" height="50" fill="#ff0000" onclick="alert(2)" style="fill: url(http://evil.example/p.svg#x)"/></a>
  <image id="Remote" width="10" height="10" xlink:href="http://evil.example/tracker.png"/>
  <image id="SvgData" width="10" height="10" href="data:image/svg+xml;base64,PHN2Zy8+"/>
  <use xlink:href="http://evil.example/sprite.svg#icon"/>
  <use id="loop" xlink:href="#loop"/>
  <text x="5" y="90" font-size="8" font-family="Inter">a&#3;b&#x1;c&ext;</text>
  <animate attributeName="x" to="100"/>
  <rect width="1e300" height="5" fill="blue"/>
  <path d="M0 0 L 1e12 0 L 5 5 Z" fill="red"/>
</svg>`;

test('hostile SVG: scripts, event attributes, external hrefs, entities, control characters and huge sizes are sanitized', () => {
  const { doc, files } = importSvgDetailed(HOSTILE, { created: 'x', fontIndex: VENDORED });
  const json = JSON.stringify(doc);
  for (const bad of ['evil.example', 'alert', 'javascript', 'passwd', '\\u0003', '\\u0001']) assert.ok(!json.includes(bad), `"${bad}" must not reach the IR`);
  assert.equal(files.size, 0, 'no remote or SVG image is decoded');
  assert.equal(main(doc).width, 100, 'absurd width and height fall back to the viewBox');
  assert.equal(main(doc).height, 100);
  const c = codes(doc);
  for (const code of ['SVG_SANITIZED', 'SVG_SIZE_CLAMPED', 'SVG_USE_SKIPPED', 'SVG_GEOMETRY_INVALID', 'SVG_UNSUPPORTED']) assert.ok(c.includes(code), code);
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(lint(doc, 'ae').filter((r) => r.level === 'error'), []);
  const text = main(doc).layers.find((l) => l.kind === 'text') as TextLayer;
  assert.equal(k<{ text: string }>(text.doc).text, 'abc&ext;', 'control characters removed, external entity never expanded');
  const card = byName(main(doc), 'Card');
  const fill = items(card).find((i) => i.kind === 'fill');
  assert.deepEqual(fill && fill.kind === 'fill' ? k(fill.color) : null, [1, 0, 0], 'the external paint is dropped, the attribute paint stays');
});

test('hostile SVG: oversized, malformed, deep, non-SVG and use-bomb inputs fail loudly with a code', () => {
  const code = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      assert.ok(e instanceof SvgImportError, String(e));
      return e.code;
    }
    return 'no error';
  };
  assert.equal(code(() => importSvgDetailed('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>')), 'SVG_PARSE_ERROR');
  assert.equal(code(() => importSvgDetailed('<html><body/></html>')), 'SVG_NOT_SVG');
  const deep = '<g>'.repeat(300) + '<rect width="1" height="1" fill="red"/>' + '</g>'.repeat(300);
  assert.equal(code(() => importSvgDetailed(`<svg xmlns="http://www.w3.org/2000/svg">${deep}</svg>`)), 'SVG_TOO_COMPLEX');
  const saved = SVG_LIMITS.maxBytes;
  SVG_LIMITS.maxBytes = 1000;
  try {
    assert.equal(code(() => importSvgDetailed(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(2000)}</svg>`)), 'SVG_TOO_LARGE');
  } finally {
    SVG_LIMITS.maxBytes = saved;
  }
  // a use bomb: 10^6 rectangles on paper; the clone budget stops the walk and the layer budget refuses the rest
  let bomb = '<defs><rect id="l0" width="1" height="1" fill="red"/>';
  for (let i = 1; i <= 6; i += 1) bomb += `<g id="l${i}">${Array.from({ length: 10 }, (_, j) => `<use href="#l${i - 1}" x="${j}"/>`).join('')}</g>`;
  bomb += '</defs><use href="#l6"/>';
  const cpu0 = process.cpuUsage();
  let outcome = '';
  try {
    const { doc } = importSvgDetailed(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">${bomb}</svg>`, { fontIndex: EMPTY });
    assert.ok(codes(doc).includes('SVG_USE_SKIPPED'), 'the clone budget stopped the expansion');
    assert.ok(doc.comps.every((c) => c.layers.length <= 1000), 'the layer budget holds (the planner combines above 400)');
    outcome = 'imported';
  } catch (e) {
    assert.ok(e instanceof SvgImportError && e.code === 'SVG_TOO_COMPLEX', String(e));
    assert.ok(e.report.some((r) => r.code === 'SVG_USE_SKIPPED'), 'the clone budget is reported with the refusal');
    outcome = 'refused';
  }
  assert.ok(outcome, 'the bomb either imports within the budgets or is refused');
  // CPU time, not wall time: the budget is the importer's, and a loaded machine stretched this 6 s test past 600 s of wall time
  const cpu = process.cpuUsage(cpu0);
  assert.ok((cpu.user + cpu.system) / 1e6 < 30, 'bounded CPU time');
  // above the refuse budget without --force the import refuses
  const many = Array.from({ length: 1100 }, (_, i) => `<rect x="${i % 100}" y="${Math.floor(i / 100)}" width="1" height="1" fill="red"/>`).join('');
  assert.equal(code(() => importSvgDetailed(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20">${many}</svg>`, { fontIndex: EMPTY })), 'SVG_TOO_COMPLEX');
});

test('invalid negative lengths are ignored as SVG says: stroke-width and rx never reach AE negative', () => {
  const doc = svg('<rect x="10" y="10" width="50" height="40" rx="-4" fill="#ff0000" stroke="#000000" stroke-width="-5"/>', 'width="100" height="100"');
  const text = JSON.stringify(doc);
  assert.ok(!/"width":\{"k":-5\}/.test(text), 'no negative stroke width');
  assert.ok(!/-4/.test(JSON.stringify(doc.comps.flatMap((c) => c.layers.map((l) => (l as ShapeLayer).contents ?? [])))), 'no negative roundness');
});
