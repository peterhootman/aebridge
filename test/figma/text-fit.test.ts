// render.fitBoxText on Feature Grid's tile body 7:23, one line in Figma. Its text sets 138.95 px kerned and 139.77 px unkerned in a 139 px
// box, so the box only breaks where kerning is missing: fitBoxText reads the kerned advances of chars[], as both engines do, and
// leaves that box alone. Drawn unkerned, as the projection did before chars[] carried kerning, the box breaks at its width and keeps
// whole a fraction of a pixel wider: it is widened by the smallest 0.25 px step that keeps the predicted lines, and the box position
// moves by the justification (left keeps its left edge, right its right edge, centre its centre).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../../src/cli/test-util.ts';
import { prepareWith } from '../../src/cli/render.ts';
import type { AeirProject, TextLayer } from '../../src/ir/index.ts';
import * as fontsMod from '../../src/fonts/index.ts';
import * as lottieMod from '../../src/lottie/index.ts';
import { backendAvailability, collectFrames, decodePng, fitBoxText, lottieWebLines, renderFrames, TEXT_FIT_STEP, type LottieDoc } from '../../src/render/index.ts';
import { CI_LAUNCH_MS } from '../backends/harness.ts';

type Rec = Record<string, unknown>;

/** Feature Grid projected, the text document of the tile body 7:23, and what it takes to read it unkerned. */
async function tileBody(dir: string): Promise<{ doc: AeirProject; irFile: string; body: TextLayer; predicted: Map<string, number>; open: () => Opened }> {
  const imp = await run(['import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'feature-grid'), '--source', 'mcp', '-o', 'fg.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const irFile = path.join(dir, 'fg.aeir.json');
  const doc = JSON.parse(readFileSync(irFile, 'utf8')) as AeirProject;
  const body = doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:7:23') as TextLayer;
  assert.ok(body?.place, 'the tile body is placed box text');
  const predicted = new Map([[body.id, body.place.predicted.lineCount]]);
  const open = (): Opened => {
    const p = prepareWith({ fonts: fontsMod, lottie: lottieMod }, doc, irFile, dir, { glyphs: true, stage: 'render' });
    const layers: Rec[] = [];
    const all = p.lottie as unknown as Rec;
    for (const list of [all['layers'], ...((all['assets'] as Rec[] | undefined) ?? []).map((a) => a['layers'])]) if (Array.isArray(list)) layers.push(...(list as Rec[]));
    const layer = layers.find((l) => l['ln'] === body.id) as Rec;
    const s = ((layer['t'] as Rec)['d'] as { k: { s: Rec }[] }).k[0]!.s;
    const of = new Map(((p.lottie.chars ?? []) as { ch: string; of?: string }[]).flatMap((c) => (c.of === undefined ? [] : [[c.ch, c.of] as const])));
    return { p, s, plain: Array.from(s['t'] as string, (ch) => of.get(ch) ?? ch).join('') };
  };
  return { doc, irFile, body, predicted, open };
}

interface Opened {
  p: ReturnType<typeof prepareWith>;
  s: Rec;
  /** The document's string with every kerned glyph back as what it draws. */
  plain: string;
}

test('a box that only breaks without kerning is left alone: the text sets kerned in its 139 px, and fitBoxText reads what the engines read', async () => {
  const { predicted, open } = await tileBody(tempDir('aeb-fit-'));
  const { p, s, plain } = open();
  assert.notEqual(s['t'], plain, 'the tile body has kerned glyphs');
  assert.equal(plain, 'Every version, kept safe.');
  assert.deepEqual(s['sz'], [139, 29.625]);
  assert.deepEqual(await fitBoxText(p.lottie, predicted, p.fonts, p.assets), []);
  assert.deepEqual(s['sz'], [139, 29.625], 'the box keeps its width');
  assert.equal(lottieWebLines(p.lottie, s, 139), 1);
  assert.equal(lottieWebLines(p.lottie, { ...s, t: plain }, 139), 2, 'the same text unkerned does not fit');
});

test('fitBoxText widens a box Skottie breaks by the smallest step, moving it by the justification', async () => {
  const { predicted, open } = await tileBody(tempDir('aeb-fit-'));
  const results: { j: number; sz0: number; ps0: number; sz: number; ps: number }[] = [];
  for (const j of [0, 1, 2]) {
    const { p, s, plain } = open();
    s['t'] = plain;
    s['j'] = j;
    const sz0 = (s['sz'] as number[])[0] as number;
    const ps0 = (s['ps'] as number[])[0] as number;
    const items = await fitBoxText(p.lottie, predicted, p.fonts, p.assets);
    const widened = items.find((i) => i.code === 'TEXT_REFLOW_RISK' && i.level === 'info');
    assert.ok(widened, `j ${j}: ${JSON.stringify(items)}`);
    assert.match(widened.message, /Skottie broke 2 lines in the 139 px box/);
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

test('the kerned widths are the ones the engines break on: lottieWebLines against the page and Skottie at the widths around the break', async (t) => {
  const { predicted, open } = await tileBody(tempDir('aeb-fit-'));
  assert.equal(predicted.get('fig:7:23'), 1);
  const { p, s, plain } = open();
  const avail = backendAvailability();
  const backends = (['browser', 'skottie-native'] as const).filter((b) => avail[b]);
  if (backends.length === 0) {
    t.skip('skipped: neither the browser nor the native Skottie backend is here');
    return;
  }
  const page = (text: string, width: number): LottieDoc => ({
    ...p.lottie, fr: 30, ip: 0, op: 1, w: 400, h: 300,
    layers: [{
      ty: 5, ind: 1, nm: 'T', sr: 1, ao: 0, ip: 0, op: 1, st: 0, bm: 0,
      ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [10, 10, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
      t: { d: { k: [{ t: 0, s: { ...s, t: text, lh: 40, fc: [0, 0, 0], sz: [width, 280], ps: [0, 0] } }] }, p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [] },
    }],
  } as unknown as LottieDoc);
  // 138.95 px kerned, 139.77 px unkerned, so 138.75 and 139 are the widths around the kerned break, and 139 and 140 around the plain one
  const cases: { text: string; width: number; lines: number }[] = [
    { text: s['t'] as string, width: 139, lines: 1 },
    { text: s['t'] as string, width: 138.75, lines: 2 },
    { text: plain, width: 139, lines: 2 },
    { text: plain, width: 140, lines: 1 },
  ];
  for (const backend of backends) {
    for (const { text, width, lines } of cases) {
      const d = page(text, width);
      assert.equal(lottieWebLines(d, { ...s, t: text }, width), lines, `predicted at ${width}: ${text === plain ? 'unkerned' : 'kerned'}`);
      const stream = renderFrames(d, { frames: [0], scale: 1, fonts: p.fonts, assets: p.assets, backend, launchTimeoutMs: CI_LAUNCH_MS });
      const [f] = await collectFrames(stream);
      assert.equal(stream.choice?.backend, backend, JSON.stringify(stream.report));
      const b = decodePng((f as { png: Uint8Array }).png);
      // a band of rows with ink, gaps up to 3 rows joined: the top of the f sits a row above the rest of its line
      let bands = 0;
      let last = -100;
      for (let y = 0; y < b.height; y++) {
        let ink = false;
        for (let x = 0; x < b.width && !ink; x++) ink = (b.data[(y * b.width + x) * 4 + 3] as number) > 128;
        if (!ink) continue;
        if (y - last > 4) bands++;
        last = y;
      }
      assert.equal(bands, lines, `${backend} at ${width}: ${text === plain ? 'unkerned' : 'kerned'}`);
    }
  }
});
