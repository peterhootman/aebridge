// Decision R3 (ARCHITECTURE 10.13, section 20): at import, every text node with an installed face is laid out with fontkit
// and its predicted ink width compared with Figma's own (absoluteRenderBounds); over 0.5 px the importer reports
// FONT_METRICS_DIFFER (warn, stage figma) with the numbers, the face's file and version string, and stores the signed delta
// on TextPlacement.predicted.fontWidthDeltaPx, which the compare's D1 bbox gate then allows on the edge away from the
// justification point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../ir/index.ts';
import type { AeirProject, TextLayer } from '../ir/types.ts';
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
}

async function importText(c: Case): Promise<{ doc: AeirProject; layer: TextLayer; calls: InkRuns[] }> {
  const chars = c.chars ?? 'Your weekly summary is ready.';
  const text = node('TEXT', 'Card Body', 190, 16, c.rotate ? rot(90, 20, 46) : rot(0, 20, 46), {
    characters: chars,
    style: { fontFamily: 'Inter', fontStyle: 'Regular', fontSize: 13, lineHeightPx: 16, textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: c.align ?? 'LEFT', textAlignVertical: 'TOP' },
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
    figmaBaselines: (() => ({ L: 16, firstBaseline: 13, lines: 1 })) as never,
    lineInk: (runs) => {
      calls.push(runs);
      return c.ink(runs);
    },
    fontVersion: (f) => `Version 4.001;${f.psName}`,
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
