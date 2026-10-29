// Unit tests of the SVG pipeline's parts: path normalization, primitives, compound mask modes, the CTM split, gradient
// mapping, the filter recognizer, colors, sanitation, and the smaller lowering rules (runs, images, mattes, strokes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import type { AeirProject, Comp, Layer, ShapeItem, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { vendoredIndex } from '../fonts/index.ts';
import { compoundModes, ellipsePath, parsePathData, pathsExtent, rectPath } from './geometry.ts';
import { mapGradient, type GradientDef } from './paint.ts';
import { recognizeFilter } from './filters.ts';
import { parseColor, parseLength, parsePaint, parseStyleAttr } from './style.ts';
import { sanitizeText } from './sanitize.ts';
import { splitPlacement, viewBoxMatrix, parseTransform } from './transform.ts';
import { dedupeFigmaId, NameTable } from './names.ts';
import { Reporter } from './report.ts';
import { importSvg, importSvgDetailed } from './index.ts';

const near = (a: number, b: number, eps = 1e-6, what = ''): void => assert.ok(Math.abs(a - b) <= eps, `${what} expected ${b}, got ${a}`);
const k = <T>(a: unknown): T => (a as { k: T }).k;
const VENDORED = vendoredIndex();

function svg(body: string, attrs = 'width="200" height="100" viewBox="0 0 200 100"'): AeirProject {
  const { doc } = importSvgDetailed(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" fill="none" ${attrs}>${body}</svg>`, { created: 'x', fontIndex: VENDORED });
  assert.deepEqual(validate(doc), [], 'schema');
  assert.deepEqual(lint(doc, 'ae').filter((r) => r.level === 'error'), [], 'lint');
  return doc;
}
const main = (doc: AeirProject): Comp => doc.comps[0] as Comp;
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

// ---------------------------------------------------------------------------------------------------------------------
// geometry

test('path data: relative commands, H/V, S, Q, arcs and Z become cubic subpaths with tangents relative to vertices', () => {
  const [p] = parsePathData('m10 10 h20 v20 h-20 z');
  assert.ok(p);
  assert.equal(p.closed, true);
  assert.deepEqual(p.v, [[10, 10], [30, 10], [30, 30], [10, 30]], 'the closing L to the start is folded into Z');
  const [c] = parsePathData('M0 0 C 10 0 20 10 20 20');
  assert.ok(c);
  assert.deepEqual(c.o[0], [10, 0], 'out tangent relative to the vertex');
  assert.deepEqual(c.i[1], [0, -10], 'in tangent relative to the vertex');
  const [q] = parsePathData('M0 0 Q 10 10 20 0 T 40 0');
  assert.ok(q);
  assert.equal(q.v.length, 3);
  near((q.o[0] as Vec2)[0], 20 / 3, 1e-9, 'quadratic to cubic: 2/3 of the control');
  const [a] = parsePathData('M0 50 A 50 50 0 0 1 100 50');
  assert.ok(a);
  const e = pathsExtent([a]);
  assert.ok(e);
  near(e.min[1], 0, 0.05, 'the arc reaches y 0');
  const two = parsePathData('M0 0 L10 0 L10 10 Z M20 20 L30 20 L30 30 Z L 5 5');
  assert.equal(two.length, 3, 'a command after Z starts a new subpath at the last start point');
  assert.deepEqual((two[2] as { v: Vec2[] }).v[0], [20, 20]);
  assert.throws(() => parsePathData('M0 0 L 1e12 0'), /exceeds/);
  assert.throws(() => parsePathData('M0 0 L x'), /does not parse/);
});

test('primitives: rounded rects start on the top edge clockwise; ellipses are four cubics; extents are exact', () => {
  const r = rectPath(0, 0, 100, 50, 10, 10);
  assert.equal(r.v.length, 8);
  assert.deepEqual(r.v[0], [10, 0]);
  const e = pathsExtent([ellipsePath(50, 50, 40, 20)]);
  assert.ok(e);
  assert.deepEqual([e.min, e.max].map((p) => p.map((x) => Math.round(x * 1e6) / 1e6)), [[10, 30], [90, 70]]);
  // control points beyond the curve do not grow the extent
  const [c] = parsePathData('M0 0 C 0 100 100 100 100 0');
  const ce = pathsExtent([c as never]);
  near((ce as { max: Vec2 }).max[1], 75, 1e-9, 'cubic extremum');
});

test('compound modes: EVENODD by containment depth, NONZERO by winding (opposed inner subpath is a hole)', () => {
  const outer = 'M0 0 H100 V100 H0 Z';
  const innerSame = 'M25 25 H75 V75 H25 Z';
  const innerOpposed = 'M25 25 V75 H75 V25 Z';
  const island = 'M40 40 H60 V60 H40 Z';
  assert.deepEqual(compoundModes(parsePathData(`${outer} ${innerSame} ${island}`), 'evenodd').map((m) => m.mode), ['ADD', 'SUBTRACT', 'ADD']);
  assert.deepEqual(compoundModes(parsePathData(`${outer} ${innerSame}`), 'nonzero').map((m) => m.mode), ['ADD', 'ADD']);
  assert.deepEqual(compoundModes(parsePathData(`${outer} ${innerOpposed}`), 'nonzero').map((m) => m.mode), ['ADD', 'SUBTRACT']);
  const sorted = compoundModes(parsePathData(`${innerSame} ${outer}`), 'evenodd');
  assert.equal(sorted[0]?.index, 1, 'outermost first');
});

// ---------------------------------------------------------------------------------------------------------------------
// transforms

test('CTM split: similarity keeps rotation (and flip for text and footage), everything else is baked', () => {
  const rot = splitPlacement(parseTransform('translate(5 6) rotate(30) scale(2)') as never, false);
  assert.ok(rot.similarity);
  near(rot.rotation, 30, 1e-9);
  near(rot.scale, 2, 1e-12);
  const flipText = splitPlacement(parseTransform('scale(-1 1)') as never, true);
  assert.deepEqual(flipText.flip, [1, -1]);
  near(Math.abs(flipText.rotation), 180, 1e-9, 'a horizontal flip is a half turn with a vertical flip');
  const flipShape = splitPlacement(parseTransform('scale(-1 1)') as never, false);
  assert.deepEqual(flipShape.flip, [1, 1], 'shapes bake the flip');
  const skew = splitPlacement(parseTransform('skewX(20)') as never, false);
  assert.equal(skew.similarity, false);
  assert.equal(skew.rotation, 0);
  assert.equal(parseTransform('rotate(oops)'), null);
  const m = viewBoxMatrix([0, 0, 125, 124], 512, 512, null);
  near(m[0][0], 4.096, 1e-12, 'meet scale');
  near(m[1][2], (512 - 124 * 4.096) / 2, 1e-9, 'xMidYMid centers the short axis');
});

// ---------------------------------------------------------------------------------------------------------------------
// paints

const grad = (over: Partial<GradientDef>): GradientDef => ({
  id: 'g', type: 'linear', units: 'userSpaceOnUse', transform: [[1, 0, 0], [0, 1, 0]], coords: { x1: 0, y1: 0, x2: 10, y2: 0 }, spread: 'pad',
  stops: [{ offset: 0, rgb: [1, 0, 0], alpha: 1 }, { offset: 1, rgb: [0, 0, 1], alpha: 1 }], ...over,
});

test('gradient mapping: skewed linear gradients keep exact isolines; circles stay radial; degenerate ones paint the last stop', () => {
  const rep = new Reporter();
  const id: [[number, number, number], [number, number, number]] = [[1, 0, 0], [0, 1, 0]];
  const skewed = mapGradient(grad({ transform: [[1, 1, 0], [0, 1, 0]] }), id, { x: 0, y: 0, w: 1, h: 1 }, rep);
  assert.equal(skewed.kind, 'linear');
  if (skewed.kind === 'linear') {
    // under skewX(45) the isolines x - y = c tilt: the AE gradient direction is their normal (1, -1)/2 per unit
    near(skewed.end[0] - skewed.start[0], 5, 1e-9);
    near(skewed.end[1] - skewed.start[1], -5, 1e-9);
  }
  const obb = mapGradient(grad({ units: 'objectBoundingBox', coords: { x1: 0, y1: 0, x2: 1, y2: 0 } }), id, { x: 10, y: 20, w: 100, h: 50 }, rep);
  assert.deepEqual(obb.kind === 'linear' ? [obb.start, obb.end] : null, [[10, 20], [110, 20]]);
  const circle = mapGradient(grad({ type: 'radial', coords: { cx: 5, cy: 5, r: 3, fx: 5, fy: 5 } }), id, { x: 0, y: 0, w: 1, h: 1 }, rep);
  assert.deepEqual(circle.kind === 'radial' ? [circle.start, circle.end] : null, [[5, 5], [8, 5]]);
  const flat = mapGradient(grad({ coords: { x1: 3, y1: 3, x2: 3, y2: 3 } }), id, { x: 0, y: 0, w: 1, h: 1 }, rep);
  assert.deepEqual(flat, { kind: 'solid', rgb: [0, 0, 1], alpha: 1 });
});

test('colors and styles: hex, rgb(), hsl(), names, currentColor, url() fallbacks, style declarations win', () => {
  assert.deepEqual(parseColor('#f00'), { rgb: [1, 0, 0], alpha: 1 });
  assert.deepEqual(parseColor('#00ff0080')?.alpha, Math.round((128 / 255) * 1e6) / 1e6);
  assert.deepEqual(parseColor('rgb(255, 0, 0, 0.5)'), { rgb: [1, 0, 0], alpha: 0.5 });
  assert.deepEqual(parseColor('hsl(120, 100%, 50%)')?.rgb, [0, 1, 0]);
  assert.deepEqual(parseColor('rebeccapurple')?.rgb.map((x) => Math.round(x * 255)), [102, 51, 153]);
  assert.equal(parseColor('nonsense'), null);
  assert.deepEqual(parsePaint('url(#p) red'), { kind: 'url', id: 'p', fallback: { kind: 'color', rgb: [1, 0, 0], alpha: 1 } });
  assert.deepEqual(parseLength('12pt'), { value: 16, unit: 'px' });
  assert.deepEqual([...parseStyleAttr('fill: url(data:a;b) ; opacity:0.5')], [['fill', 'url(data:a;b)'], ['opacity', '0.5']]);
  const doc = svg('<g color="#00f"><rect width="10" height="10" fill="currentColor" style="fill-opacity: 0.25"/></g>');
  const fill = items(main(doc).layers[0] as Layer).find((i) => i.kind === 'fill');
  assert.ok(fill && fill.kind === 'fill');
  assert.deepEqual(k(fill.color), [0, 0, 1]);
  assert.equal(k(fill.opacity), 25);
});

// ---------------------------------------------------------------------------------------------------------------------
// filters

function filterOf(xml: string): Element {
  const doc = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${xml}</svg>`, 'image/svg+xml');
  return doc.documentElement?.firstChild as unknown as Element;
}
type Element = import('@xmldom/xmldom').Element;

test('filter recognizer: the four Figma signatures, combinations, Inkscape blurs and unknown primitives', () => {
  const d = recognizeFilter(filterOf(`<filter id="filter0_d_1_2"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/><feMorphology radius="2" operator="dilate" in="SourceAlpha"/><feOffset dx="1" dy="2"/><feGaussianBlur stdDeviation="3"/><feComposite in2="hardAlpha" operator="out"/><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 0.5 0 0 0 0 0 0 0 0 0.4 0"/><feBlend mode="normal" in2="BackgroundImageFix"/><feBlend mode="normal" in="SourceGraphic" in2="effect1" result="shape"/></filter>`));
  assert.equal(d.dropShadows.length, 1);
  assert.deepEqual(d.dropShadows[0], { dx: 1, dy: 2, sigma: 3, spread: 2, rgb: [1, 0.5, 0], alpha: 0.4, blend: 'normal', knockout: true });
  assert.deepEqual(d.unsupported, []);
  const bd = recognizeFilter(filterOf(`<filter id="filter2_bd"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feGaussianBlur in="BackgroundImage" stdDeviation="4"/><feComposite in2="SourceAlpha" operator="in" result="effect1_backgroundBlur"/><feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0"/><feOffset dx="3" dy="3"/><feGaussianBlur stdDeviation="2"/><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.28 0"/><feBlend mode="normal" in2="effect1_backgroundBlur" result="effect2_dropShadow"/><feBlend mode="normal" in="SourceGraphic" in2="effect2_dropShadow" result="shape"/></filter>`));
  assert.equal(bd.backgroundBlur, 4);
  assert.equal(bd.dropShadows.length, 1);
  assert.equal(bd.letters, 'bd');
  assert.deepEqual(bd.unsupported, []);
  const inky = recognizeFilter(filterOf('<filter id="filter5371"><feGaussianBlur stdDeviation="19.68"/></filter>'));
  assert.equal(inky.layerBlur, 19.68);
  const odd = recognizeFilter(filterOf('<filter id="f"><feTurbulence baseFrequency="0.1"/></filter>'));
  assert.deepEqual(odd.unsupported, ['<feTurbulence>']);
  const wrong = recognizeFilter(filterOf('<filter id="filter0_i_1"><feGaussianBlur stdDeviation="2"/></filter>'));
  assert.ok(wrong.unsupported.some((u) => /signature "i"/.test(u)), 'id letters that disagree with the primitives are reported');
});

// ---------------------------------------------------------------------------------------------------------------------
// sanitation and names

test('sanitizeText: DOCTYPE, processing instructions and control characters', () => {
  const rep = new Reporter();
  const out = sanitizeText('\ufeff<?xml version="1.0"?><?xml-stylesheet href="x"?><!DOCTYPE svg [<!ENTITY a "b">]><svg>&#3;&#x1F600;\u0007</svg>', rep);
  assert.equal(out, '<?xml version="1.0"?><svg>&#x1F600;</svg>');
  assert.equal(rep.items.filter((r) => r.code === 'SVG_SANITIZED').length, 3);
});

test("names: Figma's _N suffix is stripped only when the base name exists; collisions number in order", () => {
  const counts = new Map([['Vector', 1], ['Vector_2', 1], ['Logo_2', 1], ['Icon_2', 1], ['Icon_3', 1]]);
  assert.equal(dedupeFigmaId('Vector_2', counts), 'Vector');
  assert.equal(dedupeFigmaId('Logo_2', counts), 'Logo_2');
  assert.equal(dedupeFigmaId('Icon_3', counts), 'Icon');
  const t = new NameTable();
  assert.deepEqual(['A', 'A', 'A (2)', 'A'].map((n) => t.unique(n)), ['A', 'A (2)', 'A (2) (2)', 'A (3)']);
});

// ---------------------------------------------------------------------------------------------------------------------
// smaller lowering rules

test('text runs: styled tspans become runs; a stroke paints the text outline; text-anchor sets the justification', () => {
  const doc = svg('<text x="100" y="50" font-family="Inter" font-size="20" fill="#000" text-anchor="middle" stroke="#f00" stroke-width="2"><tspan>Hello </tspan><tspan font-weight="700" fill="#00f">world</tspan></text>');
  const t = main(doc).layers[0] as TextLayer;
  const d = k<TextDocument>(t.doc);
  assert.equal(d.text, 'Hello world');
  assert.equal(d.justification, 2);
  assert.deepEqual(d.stroke, { color: [1, 0, 0], width: 2, overFill: true });
  assert.equal(d.runs.length, 1);
  const run = d.runs[0] as TextDocument['runs'][number];
  assert.deepEqual([run.start, run.end, run.fill], [6, 11, [0, 0, 1]]);
  assert.ok(run.font && doc.fonts.find((f) => f.id === run.font)?.weight === 700);
  assert.deepEqual(k(t.transform.position), [100, 50]);
});

test('images: an <image> element is footage placed by x, y, width, height; slice crops through a matte', () => {
  const png = readFileSync(new URL('../../test/fixtures/svg/figma/bt-logo.svg', import.meta.url), 'utf8').match(/data:image\/png;base64,[A-Za-z0-9+/=]+/)?.[0] as string;
  const doc = svg(`<image id="Photo" x="10" y="20" width="131" height="131" href="${png}"/><image id="Sliced" x="0" y="0" width="100" height="50" preserveAspectRatio="xMidYMid slice" href="${png}"/>`);
  const comp = main(doc);
  const photo = comp.layers.find((l) => l.name === 'Photo') as Layer;
  assert.equal(photo.kind, 'footage');
  assert.deepEqual(k(photo.transform.scale), [50, 50], '262 px into 131');
  assert.deepEqual(k(photo.transform.position), [10 + 131 / 2, 20 + 131 / 2]);
  const sliced = comp.layers.find((l) => l.name === 'Sliced') as Layer;
  assert.ok(sliced.matte, 'slice is cropped by a matte');
  assert.equal(doc.assets.length, 1);
});

test('mattes: a non-white luminance mask is a LUMA matte; a clip plus a filter on one layer uses a matte, not masks', () => {
  const luma = svg('<defs><mask id="m"><rect width="100" height="100" fill="#808080"/></mask></defs><rect width="200" height="100" fill="red" mask="url(#m)"/>');
  const consumer = main(luma).layers.find((l) => l.matte) as Layer;
  assert.equal(consumer.matte?.type, 'LUMA');
  const both = svg('<defs><clipPath id="c"><circle cx="50" cy="50" r="30"/></clipPath><filter id="filter0_f_1"><feGaussianBlur stdDeviation="2"/></filter></defs><rect x="10" y="10" width="80" height="80" fill="red" clip-path="url(#c)" filter="url(#filter0_f_1)"/>');
  const layer = main(both).layers.find((l) => l.effects.length) as Layer;
  assert.equal(layer.masks.length, 0, 'AE applies masks before effects; SVG clips after the filter');
  assert.ok(layer.matte);
});

test("strokes: Figma's outside-stroke mask becomes an inverted mask set; hidden elements are built switched off", () => {
  const d = 'M10 10H90V90H10Z';
  const doc = svg(`<mask id="path-1-outside-1_1_2" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" fill="black"><rect fill="white" width="100" height="100"/><path d="${d}"/></mask><path d="${d}" fill="#0f0"/><path d="${d}" stroke="#00f" stroke-width="8" mask="url(#path-1-outside-1_1_2)"/><rect x="0" y="0" width="5" height="5" fill="red" visibility="hidden"/>`);
  const comp = main(doc);
  const stroke = comp.layers.find((l) => l.masks.length) as Layer;
  assert.deepEqual(stroke.masks.map((m) => [m.mode, m.inverted]), [['ADD', true]]);
  assert.ok(doc.report.some((r) => r.code === 'SVG_STROKE_ALIGN_RECOVERED' && /OUTSIDE/.test(r.message)));
  const hidden = comp.layers.find((l) => !l.ae.enabled) as Layer;
  assert.ok(hidden && hidden.ae.shy && hidden.ae.label === 16);
  assert.ok(doc.report.some((r) => r.code === 'HIDDEN_NODE'));
});

test('importSvg writes the decoded images under assetDir; --reference adds a 50% guide plate', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-svg-'));
  try {
    const text = readFileSync(new URL('../../test/fixtures/svg/figma/bt-logo.svg', import.meta.url), 'utf8');
    const png = Buffer.from((text.match(/base64,([A-Za-z0-9+/=]+)/) as RegExpMatchArray)[1] as string, 'base64');
    const ref = path.join(dir, 'ref.png');
    writeFileSync(ref, png);
    const doc = importSvg(text, { created: 'x', fontIndex: VENDORED, assetDir: path.join(dir, 'assets'), reference: ref });
    const asset = doc.assets[0];
    assert.ok(asset && existsSync(asset.path), 'the image file was written');
    const plate = main(doc).layers[main(doc).layers.length - 1] as Layer;
    assert.equal(plate.role, 'reference');
    assert.equal(k(plate.opacity), 50);
    assert.ok(plate.ae.guide);
    assert.deepEqual(validate(doc), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mask reused by two consumers gives each its own matte layer with its own id', () => {
  const doc = svg('<defs><mask id="m"><circle cx="20" cy="20" r="10" fill="#888"/></mask></defs><rect width="40" height="40" fill="red" mask="url(#m)"/><g transform="translate(50 0)"><rect width="40" height="40" fill="blue" mask="url(#m)"/></g>');
  const mattes = main(doc).layers.filter((l) => l.role === 'matte');
  assert.equal(mattes.length, 2);
  assert.notEqual(mattes[0]?.id, mattes[1]?.id);
});
