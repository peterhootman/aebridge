// Figma's baseline model against the live measurement of followup-3 (docs/research/research-digest.md; the raw
// observations are the `obs` table of the research tool figma_fit.mjs: node height, box top, the ink box of an
// 'H' whose bottom is the baseline). Inter and Roboto use the vendored files; Open Sans, Playfair Display and
// Pacifico are not vendored, so their hhea numbers (px at 100 px, from the same research) are given directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { figmaBaselines, hardLines, predictLines, roundHalfUp } from './baseline.ts';
import type { FigmaTextLike } from './baseline.ts';
import { buildIndex } from './scan.ts';
import { match } from './match.ts';
import { openResolved } from './metrics.ts';
import type { ResolvedFont } from './metrics.ts';
import { vendorFontDir } from './vendor.ts';

const VENDOR = vendorFontDir() as string;
const vendor = buildIndex({ dirs: [VENDOR], cacheFile: null, registry: false });
const inter = match({ family: 'Inter', style: 'Regular', postScriptName: 'Inter-Regular' }, vendor);
const interBold = match({ family: 'Inter', style: 'Bold', postScriptName: 'Inter-Bold' }, vendor);
const roboto = match({ family: 'Roboto', style: 'Regular', postScriptName: 'Roboto-Regular' }, vendor);
const px100 = (asc: number, desc: number): Pick<ResolvedFont, 'metrics'> => ({ metrics: { upm: 100, asc, desc, lineGap: 0, capHeight: 0, xHeight: 0 } });

const FONTS: Record<string, Pick<ResolvedFont, 'metrics'>> = {
  Inter: inter,
  Roboto: roboto,
  'Open Sans': px100(106.885, 29.297),
  'Playfair Display': px100(108.2, 25.1),
  Pacifico: px100(130.3, 45.3),
};

// [family, tag, nodeHeight, boxTop, inkY, inkH, L requested (null = AUTO), H yMin correction]
const OBS: [string, string, number, number, number, number, number | null, number][] = [
  ['Inter', 'auto', 121, 100, 124.2727279663086, 72.7272720336914, null, 0],
  ['Inter', '200px', 200, 620, 683.272705078125, 72.727294921875, 200, 0],
  ['Inter', '100px', 100, 1140, 1153.272705078125, 72.727294921875, 100, 0],
  ['Inter', '150%', 150, 1660, 1698.272705078125, 72.727294921875, 150, 0],
  ['Roboto', 'auto', 117, 100, 121.90625, 71.09375, null, 0],
  ['Roboto', '200px', 200, 620, 682.90625, 71.09375, 200, 0],
  ['Roboto', '100px', 100, 1140, 1152.90625, 71.09375, 100, 0],
  ['Roboto', '150%', 150, 1660, 1697.90625, 71.09375, 150, 0],
  ['Open Sans', 'auto', 136, 100, 135.61328125, 71.38671875, null, 0],
  ['Open Sans', '200px', 200, 620, 687.61328125, 71.38671875, 200, 0],
  ['Open Sans', '100px', 100, 1140, 1157.61328125, 71.38671875, 100, 0],
  ['Open Sans', '150%', 150, 1660, 1702.61328125, 71.38671875, 150, 0],
  ['Playfair Display', 'auto', 133, 100, 137.1999969482422, 70.80000305175781, null, 0],
  ['Playfair Display', '200px', 200, 620, 691.2000122070312, 70.79998779296875, 200, 0],
  ['Playfair Display', '100px', 100, 1140, 1161.199951171875, 70.800048828125, 100, 0],
  ['Playfair Display', '150%', 150, 1660, 1706.199951171875, 70.800048828125, 150, 0],
  ['Pacifico', 'auto', 176, 100, 143.29998779296875, 88.40000915527344, null, -0.7],
  ['Pacifico', '200px', 200, 620, 675.2999877929688, 88.4000244140625, 200, -0.7],
  ['Pacifico', '100px', 100, 1140, 1145.300048828125, 88.39990234375, 100, -0.7],
  ['Pacifico', '150%', 150, 1660, 1690.300048828125, 88.39990234375, 150, -0.7],
];

// the digest's fitted table, in the same order
const EXPECTED = [97, 136, 86, 111, 93, 134, 84, 109, 107, 139, 89, 114, 108, 142, 92, 117, 131, 143, 93, 118];

function node(fontSize: number, tag: string, L: number | null, extra: Partial<NonNullable<FigmaTextLike['style']>> = {}, height?: number): FigmaTextLike {
  const style: NonNullable<FigmaTextLike['style']> = { fontSize, textAlignVertical: 'TOP', textAutoResize: 'HEIGHT', ...extra };
  if (L === null) style.lineHeightUnit = 'INTRINSIC_%';
  else if (tag.endsWith('%')) {
    style.lineHeightUnit = 'FONT_SIZE_%';
    style.lineHeightPercentFontSize = (L / fontSize) * 100;
    style.lineHeightPx = L;
  } else {
    style.lineHeightUnit = 'PIXELS';
    style.lineHeightPx = L;
  }
  const out: FigmaTextLike = { characters: 'H', style };
  if (height !== undefined) out.size = { x: 400, y: height };
  return out;
}

test('20/20 measured first baselines at 100 px (hhea, rounded L, half-leading, whole-pixel baseline)', () => {
  OBS.forEach(([family, tag, h, top, y, ih, L, ymin], i) => {
    const observed = y + ih - top + ymin;
    const expected = EXPECTED[i] as number;
    assert.ok(Math.abs(observed - expected) < 0.05, `${family} ${tag}: the raw observation ${observed} is the table's ${expected}`);
    const font = FONTS[family] as Pick<ResolvedFont, 'metrics'>;
    const b = figmaBaselines(node(100, tag, L, {}, h), font);
    assert.equal(b.firstBaseline, expected, `${family} ${tag}`);
    assert.equal(b.L, L ?? h, `${family} ${tag}: L`);
    assert.equal(b.lineCount, 1);
    assert.equal(b.contentHeight, h);
  });
});

test('AUTO line heights: hhea, rounded half up (Inter 13/15/17 -> 16/18/21, Roboto 14 -> 16, Inter 100 -> 121)', () => {
  const L = (font: ResolvedFont, size: number): number => figmaBaselines({ characters: 'H', style: { fontSize: size } }, font).L;
  assert.equal(L(inter, 13), 16);
  assert.equal(L(inter, 15), 18);
  assert.equal(L(inter, 17), 21);
  assert.equal(L(roboto, 14), 16);
  assert.equal(L(inter, 100), 121);
  assert.equal(L(roboto, 100), 117);
  // 22.5 px rounds up to 23
  assert.equal(figmaBaselines({ characters: 'H', style: { fontSize: 15, lineHeightUnit: 'PIXELS', lineHeightPx: 22.5 } }, inter).L, 23);
  assert.equal(roundHalfUp(22.499999999999996), 23);
  assert.equal(roundHalfUp(22.49), 22);
});

test('no resolved font: the vendored fallback for the node style supplies the metrics', () => {
  const b = figmaBaselines({ characters: 'H', size: { x: 100, y: 121 }, style: { fontFamily: 'Unknown Grotesk', fontStyle: 'Regular', fontSize: 100, textAutoResize: 'HEIGHT' } }, undefined);
  assert.deepEqual([b.L, b.firstBaseline], [121, 97]);
  const r = figmaBaselines({ characters: 'H', size: { x: 100, y: 117 }, style: { fontFamily: 'Roboto Slab', fontStyle: 'Bold', fontWeight: 700, fontSize: 100, textAutoResize: 'HEIGHT' } }, undefined);
  assert.deepEqual([r.L, r.firstBaseline], [117, 93]);
});

test('multi-line nodes: height = lines x rounded L (Roboto 14 AUTO 2 lines = 32, Inter 15 AUTO 3 lines = 54)', () => {
  const r = figmaBaselines({ characters: 'two wrapped lines', size: { x: 60, y: 32 }, style: { fontSize: 14, textAutoResize: 'HEIGHT' } }, roboto);
  assert.equal(r.lineCount, 2);
  assert.equal(r.contentHeight, 32);
  assert.equal(r.baselines[1] as number, (r.baselines[0] as number) + 16);
  assert.equal(r.lines, 2, 'lines is the count (the figma module reads it)');
  const i = figmaBaselines({ characters: 'a\nb\nc', size: { x: 60, y: 54 }, style: { fontSize: 15, textAutoResize: 'WIDTH_AND_HEIGHT' } }, inter);
  assert.equal(i.lineCount, 3);
  assert.equal(i.contentHeight, 54);
  assert.equal(i.linesEstimated, false);
});

test('vertical alignment in a fixed box: Inter 100 px in 400 px, TOP 97, CENTER 236, BOTTOM 376; two 200 px lines CENTER 136', () => {
  const fixed = (vAlign: string, chars = 'H', L: number | null = null): number =>
    figmaBaselines({ characters: chars, size: { x: 400, y: 400 }, style: { fontSize: 100, textAlignVertical: vAlign, textAutoResize: 'NONE', ...(L === null ? { lineHeightUnit: 'INTRINSIC_%', lineHeightPx: 120.99609375 } : { lineHeightUnit: 'PIXELS', lineHeightPx: L }) } }, inter).firstBaseline;
  assert.equal(fixed('TOP'), 97);
  assert.equal(fixed('CENTER'), 236);
  assert.equal(fixed('BOTTOM'), 376);
  assert.equal(fixed('CENTER', 'H H', 200), 136);
  // the TOP offset does not depend on the box height
  assert.equal(figmaBaselines({ characters: 'H', size: { x: 100, y: 121 }, style: { fontSize: 100, textAutoResize: 'HEIGHT' } }, inter).firstBaseline, 97);
});

test('paragraph spacing follows a newline, not a line separator (2 x 121 + 30 = 272; second baseline 248)', () => {
  const para = figmaBaselines({ characters: 'H\nH', size: { x: 200, y: 272 }, style: { fontSize: 100, paragraphSpacing: 30, textAutoResize: 'HEIGHT' } }, inter);
  assert.equal(para.lineCount, 2);
  assert.deepEqual(para.baselines, [97, 248]);
  assert.equal(para.contentHeight, 272);
  const sep = figmaBaselines({ characters: 'H H', size: { x: 200, y: 242 }, style: { fontSize: 100, paragraphSpacing: 30, textAutoResize: 'HEIGHT' } }, inter);
  assert.deepEqual(sep.baselines, [97, 218]);
  assert.equal(sep.contentHeight, 242);
  assert.deepEqual(hardLines('a\nb c'), [false, true, false]);
});

test('a REST fixture node: Inter Bold 24 in a fixed box, Figma AUTO lineHeightPx agrees with the vendored hhea', () => {
  const rest = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', '..', 'test', 'fixtures', 'figma', 'rest', 'unespgo.json'), 'utf8')) as unknown;
  let text: (FigmaTextLike & { absoluteRenderBounds: { y: number }; absoluteBoundingBox: { y: number } }) | null = null;
  const walk = (x: unknown): void => {
    if (text || !x || typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    if (o.type === 'TEXT' && (o.style as Record<string, unknown>)?.fontPostScriptName === 'Inter-Bold') text = o as never;
    for (const v of Object.values(o)) walk(v);
  };
  walk(rest);
  assert.ok(text, 'an Inter-Bold TEXT node');
  const t = text as FigmaTextLike & { characters: string; absoluteRenderBounds: { y: number }; absoluteBoundingBox: { y: number } };
  const b = figmaBaselines(t, interBold);
  assert.equal(b.L, 29);
  assert.equal(b.metricsAgree, true);
  assert.equal(b.lineHeightSource, 'node');
  assert.equal(b.linesEstimated, true, 'a fixed box: the line count is a hard-break estimate');
  // the research's cross-check: predicted ink top of line 1 = baseline - max glyph yMax, against absoluteRenderBounds
  const f = openResolved(interBold);
  const maxY = Math.max(...[...t.characters].map((c) => f.glyphForCodePoint(c.codePointAt(0) as number).bbox.maxY));
  const inkTop = b.firstBaseline - (maxY * 24) / f.unitsPerEm;
  const figmaInkTop = t.absoluteRenderBounds.y - t.absoluteBoundingBox.y;
  assert.ok(Math.abs(inkTop - figmaInkTop) < 0.15, `ink top ${inkTop} vs Figma ${figmaInkTop}`);
});

test('the line-wrap prediction: greedy on spaces, paragraphs marked, overlong words split per character', () => {
  const one = predictLines('Hello world', inter, 24, { width: 1000 });
  assert.deepEqual(one.lines, ['Hello world']);
  const two = predictLines('Hello world', inter, 24, { width: 80 });
  assert.deepEqual(two.lines, ['Hello ', 'world']);
  assert.deepEqual(two.lineStarts, [false, false]);
  const paras = predictLines('One\nTwo Three', inter, 24, { width: 1000 });
  assert.deepEqual(paras.lines, ['One', 'Two', 'Three']);
  assert.deepEqual(paras.lineStarts, [false, true, false]);
  const long = predictLines('Supercalifragilistic', inter, 24, { width: 100 });
  assert.ok(long.lines.length > 1 && long.lines.join('') === 'Supercalifragilistic');
  for (const w of long.widths) assert.ok(w <= 100 + 1e-6);
  // the prediction feeds figmaBaselines for a fixed box
  const b = figmaBaselines({ characters: 'Hello world', size: { x: 80, y: 100 }, style: { fontSize: 24, textAutoResize: 'NONE' } }, inter, { lineStarts: two.lineStarts });
  assert.equal(b.lineCount, 2);
  assert.equal(b.linesEstimated, false);
  assert.equal((b.baselines[1] as number) - (b.baselines[0] as number), b.L);
  // or the dump's measured content height gives the count of a fixed box
  const m = figmaBaselines({ characters: 'Hello world', size: { x: 80, y: 100 }, style: { fontSize: 24, textAutoResize: 'NONE' }, aebMeasured: { firstBaselineFromTop: 23, aeAscent: 17.5, lineHeightPx: 29, contentHeight: 58 } }, inter);
  assert.deepEqual([m.lines, m.linesEstimated], [2, false]);
});
