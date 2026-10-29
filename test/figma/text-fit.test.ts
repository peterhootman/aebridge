// render.fitBoxText on a box Skottie breaks at its width and keeps whole a fraction of a pixel wider (Feature Grid's
// tile body 7:23, measured: one line in Figma, two in Skottie at Figma's width): the box is widened by the smallest
// 0.25 px step that keeps the predicted lines, and the box position moves by the justification (left keeps its left
// edge, right its right edge, centre its centre).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../../src/cli/test-util.ts';
import { prepareWith } from '../../src/cli/render.ts';
import type { AeirProject, TextLayer } from '../../src/ir/index.ts';
import * as fontsMod from '../../src/fonts/index.ts';
import * as lottieMod from '../../src/lottie/index.ts';
import { fitBoxText, TEXT_FIT_STEP } from '../../src/render/index.ts';

type Rec = Record<string, unknown>;

test('fitBoxText widens a box Skottie breaks by the smallest step, moving it by the justification', async () => {
  const dir = tempDir('aeb-fit-');
  const imp = await run(['import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'feature-grid'), '--source', 'mcp', '-o', 'fg.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const irFile = path.join(dir, 'fg.aeir.json');
  const doc = JSON.parse(readFileSync(irFile, 'utf8')) as AeirProject;
  const body = doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:7:23') as TextLayer;
  assert.ok(body?.place, 'the tile body is placed box text');
  const predicted = new Map([[body.id, body.place.predicted.lineCount]]);
  const results: { j: number; sz0: number; ps0: number; sz: number; ps: number }[] = [];
  for (const j of [0, 1, 2]) {
    const p = prepareWith({ fonts: fontsMod, lottie: lottieMod }, doc, irFile, dir, { glyphs: true, stage: 'render' });
    const layers: Rec[] = [];
    const all = p.lottie as unknown as Rec;
    for (const list of [all['layers'], ...((all['assets'] as Rec[] | undefined) ?? []).map((a) => a['layers'])]) if (Array.isArray(list)) layers.push(...(list as Rec[]));
    const layer = layers.find((l) => l['ln'] === body.id) as Rec;
    const s = ((layer['t'] as Rec)['d'] as { k: { s: Rec }[] }).k[0]!.s;
    s['j'] = j;
    const sz0 = (s['sz'] as number[])[0] as number;
    const ps0 = (s['ps'] as number[])[0] as number;
    const items = await fitBoxText(p.lottie, predicted, p.fonts, p.assets);
    const widened = items.find((i) => i.code === 'TEXT_REFLOW_RISK' && i.level === 'info');
    assert.ok(widened, `j ${j}: ${JSON.stringify(items)}`);
    results.push({ j, sz0, ps0, sz: (s['sz'] as number[])[0] as number, ps: (s['ps'] as number[])[0] as number });
  }
  for (const r of results) {
    const fit = Math.round((r.sz - r.sz0) * 1000) / 1000;
    assert.ok(fit > 0 && fit <= 2 && Math.abs(fit / TEXT_FIT_STEP - Math.round(fit / TEXT_FIT_STEP)) < 1e-6, `j ${r.j}: widened by ${fit}`);
    const want = r.j === 1 ? r.ps0 - fit : r.j === 2 ? r.ps0 - fit / 2 : r.ps0;
    assert.ok(Math.abs(r.ps - want) < 1e-6, `j ${r.j}: ps ${r.ps}, expected ${want}`);
  }
  // the same widening whatever the justification: it is the line break that decides it
  assert.equal(new Set(results.map((r) => Math.round((r.sz - r.sz0) * 1000))).size, 1);
});
