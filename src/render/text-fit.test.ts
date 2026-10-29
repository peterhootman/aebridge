// fitBoxText's line count (docs/dev-notes/phase1-triage.md): an empty paragraph draws no ink, so counting ink bands
// undercounted a text with blank lines and a wrap could go unnoticed. The count now comes from where the first and last
// bands sit at the probe's leading, plus leading and trailing blank paragraphs read from the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../cli/test-util.ts';
import { prepareWith } from '../cli/render.ts';
import type { AeirProject, TextLayer } from '../ir/types.ts';
import * as fontsMod from '../fonts/index.ts';
import * as lottieMod from '../lottie/index.ts';
import { composedLines, fitBoxText } from './text-fit.ts';

type Rec = Record<string, unknown>;

test('composedLines: blank paragraphs count, a glyph split into two bands does not', () => {
  const lh = 48;
  assert.equal(composedLines([20], lh, 'One line'), 1);
  assert.equal(composedLines([20, 68], lh, 'Two\rlines'), 2);
  // "Alpha", an empty paragraph, "Beta": two bands two pitches apart are three lines
  assert.equal(composedLines([20, 116], lh, 'Alpha\r\rBeta'), 3);
  // an accent drawn as its own band just above its capital stays one line
  assert.equal(composedLines([14, 21], lh, 'Été'), 1);
  // leading and trailing blank paragraphs draw nothing and are read from the text
  assert.equal(composedLines([20], lh, '\rMiddle\r\r'), 4);
  assert.equal(composedLines([], lh, '\r'), 2);
});

test('fitBoxText sees the wrap of a text with an empty paragraph (it counted ink bands before)', async () => {
  const dir = tempDir('aeb-fit-blank-');
  const imp = await run(['import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'feature-grid'), '--source', 'mcp', '-o', 'fg.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const irFile = path.join(dir, 'fg.aeir.json');
  const doc = JSON.parse(readFileSync(irFile, 'utf8')) as AeirProject;
  const body = doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:7:23') as TextLayer;
  assert.ok(body?.place, 'the tile body is placed box text');
  const docOf = (): Rec => {
    const p = prepareWith({ fonts: fontsMod, lottie: lottieMod }, doc, irFile, dir, { glyphs: true, stage: 'render' });
    const all = p.lottie as unknown as Rec;
    const layers: Rec[] = [];
    for (const list of [all['layers'], ...((all['assets'] as Rec[] | undefined) ?? []).map((a) => a['layers'])]) if (Array.isArray(list)) layers.push(...(list as Rec[]));
    const layer = layers.find((l) => l['ln'] === body.id) as Rec;
    const s = ((layer['t'] as Rec)['d'] as { k: { s: Rec }[] }).k[0]!.s;
    // a wide box: nothing wraps, so the lines are exactly the paragraphs
    (s['sz'] as number[])[0] = 600;
    s['t'] = 'Every version\r\rkept safe.';
    return { p, s } as unknown as Rec;
  };
  // three composed lines (one blank): a prediction of three is kept, a prediction of two is a reflow risk
  const three = docOf() as unknown as { p: ReturnType<typeof prepareWith>; s: Rec };
  assert.deepEqual(await fitBoxText(three.p.lottie, new Map([[body.id, 3]]), three.p.fonts, three.p.assets), []);
  const two = docOf() as unknown as { p: ReturnType<typeof prepareWith>; s: Rec };
  const items = await fitBoxText(two.p.lottie, new Map([[body.id, 2]]), two.p.fonts, two.p.assets);
  const warn = items.find((i) => i.code === 'TEXT_REFLOW_RISK' && i.level === 'warn');
  assert.ok(warn, JSON.stringify(items));
  assert.equal((warn.data as { lines: number }).lines, 3, 'the blank line is counted');
});
