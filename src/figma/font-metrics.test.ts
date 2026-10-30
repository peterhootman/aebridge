// Decision R3 (ARCHITECTURE 10.13, section 20): at import, every text node with an installed face is laid out with fontkit
// and its predicted ink width compared with Figma's own (absoluteRenderBounds); over 0.5 px the importer reports
// FONT_METRICS_DIFFER (warn, stage figma) with the numbers, the face's file and version string, and stores the signed delta
// on TextPlacement.predicted.fontWidthDeltaPx, which the compare's D1 bbox gate then allows on the edge away from the
// justification point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../ir/index.ts';
import type { AeirProject, TextLayer } from '../ir/types.ts';
import { buildMismatch, isFigmaBuild } from '../fonts/known-builds.ts';
import { importFigma } from './import.ts';
import { FONT_METRICS_TOLERANCE_PX } from './text.ts';
import { finishScene, node, rot, solid, stubDeps } from './test-util.ts';
import type { FigmaDeps, FNode, FTypeStyle } from './types.ts';

const resolved = (ps: string) => ({ file: `/fonts/${ps}.ttf`, faceIndex: 0, psName: ps, stage: 'family-style', candidates: [ps], metrics: { upm: 2048, asc: 1984, desc: 494, lineGap: 0, capHeight: 1490, xHeight: 1118 } });

type InkRuns = Parameters<NonNullable<FigmaDeps['lineInk']>>[0];

interface Case {
  chars?: string;
  align?: string;
  /** Figma's ink width (absoluteRenderBounds), its left edge at 0.33 px from the node box */
  figmaInk: number;
  /** the stubbed installed-face ink of each line */
  ink: (runs: InkRuns) => { left: number | null; right: number | null; advance: number };
  match?: FigmaDeps['match'];
  overrides?: { characterStyleOverrides: number[]; styleOverrideTable: Record<string, FTypeStyle> };
  rotate?: boolean;
  pixelScale?: 1 | 2;
  /** the stubbed name ID 5 string of a face (default: an Inter 4.001 build), and the real known-builds check on top */
  version?: (f: { psName: string }) => string | null;
  knownBuilds?: boolean;
  /** the node's family (default Inter) */
  family?: string;
  /** Figma's line count and the fixed box's wrap (default one line of point text) */
  lines?: number;
  autoResize?: string;
  predictLines?: FigmaDeps['predictLines'];
  /** more of the node's style */
  style?: Partial<FTypeStyle>;
}

async function importText(c: Case): Promise<{ doc: AeirProject; layer: TextLayer; calls: InkRuns[] }> {
  const chars = c.chars ?? 'Your weekly summary is ready.';
  const text = node('TEXT', 'Card Body', 190, 16, c.rotate ? rot(90, 20, 46) : rot(0, 20, 46), {
    characters: chars,
    style: { fontFamily: c.family ?? 'Inter', fontStyle: 'Regular', fontSize: 13, lineHeightPx: 16, textAutoResize: c.autoResize ?? 'WIDTH_AND_HEIGHT', textAlignHorizontal: c.align ?? 'LEFT', textAlignVertical: 'TOP', ...(c.style ?? {}) },
    fills: [solid(0.42, 0.41, 0.5)],
    ...(c.overrides ?? {}),
  } as Partial<FNode>);
  const root = node('FRAME', 'Card', 240, 120, rot(0), { children: [text], fills: [solid(1, 1, 1)] });
  const scene = finishScene(root);
  const bb = text.absoluteBoundingBox as { x: number; y: number; width: number; height: number };
  text.absoluteRenderBounds = { x: bb.x + 0.33, y: bb.y + 3.25, width: c.figmaInk, height: 12.4 };
  const calls: InkRuns[] = [];
  const deps = stubDeps({
    match: c.match ?? ((q: { fontStyle: string }) => resolved(q.fontStyle === 'Bold' ? 'Inter-Bold' : 'Inter-Regular')) as never,
    figmaBaselines: (() => ({ L: 16, firstBaseline: 13, lines: c.lines ?? 1 })) as never,
    ...(c.predictLines ? { predictLines: c.predictLines } : {}),
    lineInk: (runs) => {
      calls.push(runs);
      return c.ink(runs);
    },
    fontVersion: c.version ?? ((f) => `Version 4.001;${f.psName}`),
    ...(c.knownBuilds ? { buildMismatch, isFigmaBuild } : {}),
  });
  const doc = await importFigma(scene, { created: '2026-10-28T00:00:00.000Z', ...(c.pixelScale ? { pixelScale: c.pixelScale } : {}) }, deps);
  const layer = doc.comps.flatMap((k) => k.layers).find((l) => l.kind === 'text') as TextLayer;
  assert.ok(layer, 'a text layer');
  return { doc, layer, calls };
}

const wide = () => ({ left: 0.33, right: 190.25, advance: 191.27 });

test('a face that sets the text 1.56 px wider than Figma: FONT_METRICS_DIFFER (warn, stage figma) and the delta on the placement', async () => {
  const { doc, layer, calls } = await importText({ figmaInk: 188.36, ink: wide });
  const items = doc.report.filter((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.equal(items.length, 1, JSON.stringify(doc.report.map((i) => i.code)));
  const it = items[0]!;
  assert.equal(it.level, 'warn');
  assert.equal(it.stage, 'figma');
  assert.equal(it.at, layer.id);
  const d = it.data as { layer: string; figmaInkPx: number; predictedInkPx: number; deltaPx: number; file: string; version: string; lines: number };
  assert.equal(d.layer, layer.id);
  assert.equal(d.figmaInkPx, 188.36);
  assert.equal(d.predictedInkPx, 189.92);
  assert.ok(Math.abs(d.deltaPx - 1.56) < 1e-6, String(d.deltaPx));
  assert.equal(d.file, '/fonts/Inter-Regular.ttf');
  assert.equal(d.version, 'Version 4.001;Inter-Regular');
  assert.equal(d.lines, 1);
  assert.match(it.message, /188\.36 px.*\+1\.56 px at 1x.*right edge/);
  assert.ok(Math.abs((layer.place?.predicted.fontWidthDeltaPx as number) - 1.56) < 1e-6);
  // the stub saw one line, one run, at the node's size and tracking
  assert.deepEqual(calls.map((r) => r.map((x) => [x.text, x.font.psName, x.size, x.letterSpacing])), [[['Your weekly summary is ready.', 'Inter-Regular', 13, 0]]]);
  assert.deepEqual(validate(doc), [], 'the schema takes the new field');
});

test('within 0.5 px nothing is reported and the placement carries no prediction (the compare stays strict)', async () => {
  const { doc, layer } = await importText({ figmaInk: 189.92 - FONT_METRICS_TOLERANCE_PX + 0.01, ink: wide });
  assert.ok(!doc.report.some((i) => i.code === 'FONT_METRICS_DIFFER'));
  assert.equal(layer.place?.predicted.fontWidthDeltaPx, undefined);
});

test('a narrower face gives a negative delta; at --scale 2 the stored delta is in comp px', async () => {
  const { layer } = await importText({ figmaInk: 192, ink: wide, pixelScale: 2 });
  assert.ok(Math.abs((layer.place?.predicted.fontWidthDeltaPx as number) - 2 * (189.92 - 192)) < 1e-6, String(layer.place?.predicted.fontWidthDeltaPx));
});

test('no prediction without an installed face, or for a rotated node', async () => {
  const unresolved = await importText({ figmaInk: 188.36, ink: wide, match: (() => undefined) as never });
  assert.ok(!unresolved.doc.report.some((i) => i.code === 'FONT_METRICS_DIFFER'));
  assert.equal(unresolved.calls.length, 0);
  const turned = await importText({ figmaInk: 188.36, ink: wide, rotate: true });
  assert.ok(!turned.doc.report.some((i) => i.code === 'FONT_METRICS_DIFFER'));
});

test('a two-run text is laid out run by run with each run\'s face, and a centred text reports both edges', async () => {
  const { doc, calls } = await importText({
    chars: 'Product Designer at Northwind',
    align: 'CENTER',
    figmaInk: 192.99,
    ink: () => ({ left: 0.4, right: 191.9, advance: 192.5 }),
    overrides: { characterStyleOverrides: [...new Array<number>(16).fill(1)], styleOverrideTable: { '1': { fontFamily: 'Inter', fontStyle: 'Bold', fontWeight: 700 } } },
  });
  assert.deepEqual(calls[0]!.map((r) => [r.text, r.font.psName]), [['Product Designer', 'Inter-Bold'], [' at Northwind', 'Inter-Regular']]);
  const it = doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.ok(it);
  assert.match(it.message, /Inter-Regular.*and Inter-Bold|Inter-Bold.*and Inter-Regular/);
  assert.match(it.message, /both edges \(half each\)/);
  assert.equal((it.data as { justification: number }).justification, 2);
});

const FIX = /Figma's Inter is 3\.19, install it from rsms\/inter v3\.19 \(https:\/\/github\.com\/rsms\/inter\/releases\/tag\/v3\.19\)/;

test('family Inter on a 4.x face: the message and the fallback name the fix, and data.knownBuild holds it', async () => {
  const { doc, layer } = await importText({ figmaInk: 188.36, ink: wide, knownBuilds: true });
  const it = doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.ok(it);
  assert.equal(it.level, 'warn');
  assert.match(it.message, FIX);
  assert.match(it.message, /\+1\.56 px at 1x/, 'the measurement stays in the message');
  assert.match(it.fallback ?? '', FIX);
  assert.match(it.fallback ?? '', /restart After Effects and import again/);
  assert.deepEqual((it.data as { knownBuild: unknown }).knownBuild, { build: '3.19', release: 'rsms/inter v3.19', releaseUrl: 'https://github.com/rsms/inter/releases/tag/v3.19', installed: '4.001' });
  assert.ok(Math.abs((layer.place?.predicted.fontWidthDeltaPx as number) - 1.56) < 1e-6, 'the prediction is unchanged: R3 still allows the width');
  assert.deepEqual(validate(doc), [], 'the report item validates');
});

test('family Inter on Figma\'s own build: reported with no fix to name, and no allowance, since no build difference exists', async () => {
  const { doc, layer } = await importText({ figmaInk: 188.36, ink: wide, knownBuilds: true, version: () => 'Version 3.019;git-0a5106e0b' });
  const it = doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.ok(it);
  assert.doesNotMatch(it.message, /install it from/);
  assert.match(it.message, /Figma's own build, so no font explains it and the compare allows nothing/);
  assert.equal(it.fallback, undefined);
  assert.equal((it.data as { knownBuild?: unknown; allowed: boolean }).knownBuild, undefined);
  assert.equal((it.data as { allowed: boolean }).allowed, false);
  assert.equal(layer.place?.predicted.fontWidthDeltaPx, undefined);
});

test('an unreadable version or a family outside the table names no fix', async () => {
  const none = await importText({ figmaInk: 188.36, ink: wide, knownBuilds: true, version: () => null });
  assert.equal(none.doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER')?.fallback, undefined);
  const other = await importText({
    figmaInk: 188.36,
    ink: wide,
    knownBuilds: true,
    match: (() => resolved('Brand-Regular')) as never,
    family: 'Brand Sans',
  });
  const it = other.doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.ok(it, JSON.stringify(other.doc.report.map((i) => i.code)));
  assert.equal(it.fallback, undefined);
});

test('the fix is named when any run of the text is the other build', async () => {
  const { doc } = await importText({
    chars: 'Product Designer at Northwind',
    figmaInk: 192.99,
    ink: () => ({ left: 0.4, right: 191.9, advance: 192.5 }),
    knownBuilds: true,
    version: (f) => (f.psName === 'Inter-Bold' ? 'Version 4.001;git' : 'Version 3.019;git'),
    overrides: { characterStyleOverrides: [...new Array<number>(16).fill(1)], styleOverrideTable: { '1': { fontFamily: 'Inter', fontStyle: 'Bold', fontWeight: 700 } } },
  });
  const it = doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.ok(it);
  assert.match(it.fallback ?? '', FIX);
  assert.equal((it.data as { knownBuild: { installed: string } }).knownBuild.installed, '4.001');
});

const hasPrediction = (l: TextLayer): boolean => l.place?.predicted.fontWidthDeltaPx !== undefined;

test('a nearest weight or italic is no prediction: FONT_MATCH_APPROXIMATE at import and a strict compare', async () => {
  const nearest = (() => ({ ...resolved('Inter-Bold'), stage: 'weight', approximate: { weight: 700, italic: false, remainder: '' } })) as never;
  const { doc, layer } = await importText({ figmaInk: 188.36, ink: wide, match: nearest });
  assert.equal(hasPrediction(layer), false);
  assert.ok(!doc.report.some((i) => i.code === 'FONT_METRICS_DIFFER'));
  const it = doc.report.find((i) => i.code === 'FONT_MATCH_APPROXIMATE');
  assert.ok(it);
  assert.equal(it.level, 'warn');
  assert.match(it.message, /the nearest one is Inter-Bold \(weight 700\)/);
  // an exact face at the same stage is not approximate
  const exact = await importText({ figmaInk: 188.36, ink: wide, match: (() => ({ ...resolved('Inter-Regular'), stage: 'weight' })) as never });
  assert.equal(hasPrediction(exact.layer), true);
});

test('a run in a nearest face is no prediction either', async () => {
  const { layer } = await importText({
    chars: 'Product Designer at Northwind',
    figmaInk: 190,
    ink: () => ({ left: 0.4, right: 192, advance: 192.5 }),
    match: ((q: { fontStyle: string }) => (q.fontStyle === 'Bold' ? { ...resolved('Inter-Black'), stage: 'weight', approximate: { weight: 900, italic: false, remainder: '' } } : resolved('Inter-Regular'))) as never,
    overrides: { characterStyleOverrides: new Array<number>(16).fill(1), styleOverrideTable: { '1': { fontFamily: 'Inter', fontStyle: 'Bold', fontWeight: 700 } } },
  });
  assert.equal(hasPrediction(layer), false);
});

test('another line count than Figma\'s is no prediction: a width of another wrap says nothing about a build', async () => {
  const { layer } = await importText({ chars: 'First line\nSecond line', figmaInk: 188.36, ink: wide, lines: 3 });
  assert.equal(hasPrediction(layer), false);
  const same = await importText({ chars: 'First line\nSecond line', figmaInk: 188.36, ink: wide, lines: 2 });
  assert.equal(hasPrediction(same.layer), true);
});

test('a wrap through runs of other metrics is no prediction: predictLines wraps with the base face alone', async () => {
  const box = { autoResize: 'HEIGHT', predictLines: (() => ({ lines: ['Product Designer ', 'at Northwind'] })) as never };
  const bold = { characterStyleOverrides: new Array<number>(16).fill(1), styleOverrideTable: { '1': { fontFamily: 'Inter', fontStyle: 'Bold', fontWeight: 700 } } };
  const mixed = await importText({ chars: 'Product Designer at Northwind', figmaInk: 188.36, ink: wide, lines: 2, overrides: bold, ...box });
  assert.equal(hasPrediction(mixed.layer), false);
  // a run that only recolours keeps the metrics, so the wrap holds
  const coloured = { characterStyleOverrides: new Array<number>(16).fill(1), styleOverrideTable: { '1': { fills: [solid(1, 0, 0)] } } };
  const tinted = await importText({ chars: 'Product Designer at Northwind', figmaInk: 188.36, ink: wide, lines: 2, overrides: coloured, ...box });
  assert.equal(hasPrediction(tinted.layer), true);
});

test('OpenType tags reach fontkit in lower case, and a text that sets them reports the loss', async () => {
  const { doc, calls } = await importText({ figmaInk: 188.36, ink: wide, style: { opentypeFlags: { TNUM: 1, LIGA: 0 } } });
  assert.deepEqual(calls[0]![0]!.features, { tnum: true, liga: false });
  const it = doc.report.find((i) => i.code === 'TEXT_OPENTYPE_DROPPED');
  assert.ok(it);
  assert.equal(it.level, 'loss');
  assert.deepEqual((it.data as { features: string[] }).features, ['LIGA', 'TNUM']);
});

test('a paragraph indent is no prediction, and is reported as lost', async () => {
  const { doc, layer } = await importText({ figmaInk: 188.36, ink: wide, style: { paragraphIndent: 24 } });
  assert.equal(hasPrediction(layer), false);
  assert.equal(doc.report.find((i) => i.code === 'TEXT_INDENT_DROPPED')?.level, 'loss');
});

test('a glyph the face does not have, or a replaced astral character, is no prediction', async () => {
  const missing = await importText({ chars: '\u4e2d\u6587', figmaInk: 40, ink: () => ({ left: 0.3, right: 44, advance: 45, notdef: 2 }) });
  assert.equal(hasPrediction(missing.layer), false);
  const astral = await importText({ chars: 'Launch \u{1F680}', figmaInk: 40, ink: () => ({ left: 0.3, right: 44, advance: 45 }) });
  assert.equal(hasPrediction(astral.layer), false);
});

test('a delta past the ceiling is reported with no allowance; the ceiling grows with a long line', async () => {
  const far = await importText({ figmaInk: 120, ink: () => ({ left: 0.3, right: 124, advance: 125 }) });
  assert.equal(hasPrediction(far.layer), false);
  const it = far.doc.report.find((i) => i.code === 'FONT_METRICS_DIFFER');
  assert.ok(it, 'still reported');
  assert.match(it.message, /past what a font build explains \(3 px\), so the compare allows nothing/);
  assert.equal((it.data as { allowed: boolean }).allowed, false);
  const atCeiling = await importText({ figmaInk: 120, ink: () => ({ left: 0.3, right: 123.2, advance: 124 }) });
  assert.equal(hasPrediction(atCeiling.layer), true);
  const long = await importText({ figmaInk: 400, ink: () => ({ left: 0.3, right: 407, advance: 408 }) });
  assert.equal(hasPrediction(long.layer), true, '2 percent of 400 px is 8 px');
});

test('a decoration is reported as lost at import', async () => {
  const { doc } = await importText({ figmaInk: 188.36, ink: wide, style: { textDecoration: 'STRIKETHROUGH' } });
  assert.equal(doc.report.find((i) => i.code === 'TEXT_DECORATION_DROPPED')?.level, 'loss');
});
