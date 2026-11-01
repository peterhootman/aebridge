// fitBoxText's line count (docs/dev-notes/phase1-triage.md): an empty paragraph draws no ink, so counting ink bands
// undercounted a text with blank lines and a wrap could go unnoticed. The count now comes from where the first and last
// bands sit at the probe's leading, plus leading and trailing blank paragraphs read from the text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../cli/test-util.ts';
import { fidelityRows, prepareWith } from '../cli/render.ts';
import type { AeirProject, TextLayer } from '../ir/types.ts';
import * as fontsMod from '../fonts/index.ts';
import * as lottieMod from '../lottie/index.ts';
import { composedLines, fitBoxText, lottieWebLines } from './text-fit.ts';
import { canvasKitDocument } from './backends/canvaskit.ts';
import type { LottieDoc } from './types.ts';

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

const webDoc = (widths: Record<string, number>): LottieDoc => ({
  fr: 30, ip: 0, op: 1, w: 200, h: 200, layers: [],
  fonts: { list: [{ fName: 'F', fFamily: 'Fam', fStyle: 'Regular' }] },
  chars: Object.entries(widths).map(([ch, w]) => ({ ch, fFamily: 'Fam', style: 'Regular', w, size: 100 })),
});

test('a box text CanvasKit keeps on one line where the import predicts two is said, once and at info: the other engines break it', async () => {
  const dir = tempDir('aeb-fit-whole-');
  const imp = await run(['import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'feature-grid'), '--source', 'mcp', '-o', 'fg.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const irFile = path.join(dir, 'fg.aeir.json');
  const doc = JSON.parse(readFileSync(irFile, 'utf8')) as AeirProject;
  const texts = doc.comps.flatMap((c) => c.layers).filter((l): l is TextLayer => l.kind === 'text' && l.place !== undefined);
  const body = texts.find((l) => 'k' in l.doc && l.doc.k.text === 'See what grows each week.') as TextLayer;
  assert.equal(body.place?.predicted.lineCount, 2);
  const p = prepareWith({ fonts: fontsMod, lottie: lottieMod }, doc, irFile, dir, { glyphs: true, stage: 'render' });
  const items = await fitBoxText(p.lottie, new Map(texts.flatMap((l) => (l.place ? [[l.id, l.place.predicted.lineCount] as [string, number]] : []))), p.fonts, p.assets);
  const rows = items.filter((i) => i.code === 'TEXT_REFLOW_RISK' && /CanvasKit keeps 1 line/.test(i.message));
  assert.equal(rows.length, 1, JSON.stringify(items.map((i) => i.message)));
  assert.equal(rows[0]?.level, 'info');
  assert.equal(rows[0]?.at, body.id);
  assert.deepEqual(fidelityRows([], rows, 'canvaskit'), rows, 'fidelity.md says it on the engine it is true of');
  assert.deepEqual(fidelityRows([], rows, 'skottie-native'), [], 'and only there');
});

test('lottieWebLines is lottie-web\'s own break loop: at the last space, mid-word without one, hard breaks, tracking, caps', () => {
  const doc = webDoc({ a: 50, A: 60, b: 50, ' ': 25 });
  const lines = (t: string, width: number, extra: Rec = {}): number | null => lottieWebLines(doc, { f: 'F', s: 20, t, ...extra }, width);
  assert.equal(lines('aa aa', 50), 1, '10 + 10 + 5 + 10 + 10 = 45 px');
  assert.equal(lines('aa aa', 35), 2, 'breaks at the space');
  assert.equal(lines('aaaa', 25), 2, 'no space: mid-word');
  assert.equal(lines('aa\raa', 100), 2);
  assert.equal(lines('aa\u0003aa', 100), 2);
  assert.equal(lines('aaaa', 45, { tr: 100 }), 2, 'tracking 2 px per glyph pushes the fourth glyph out');
  assert.equal(lines('aaaa', 40, { ca: 1 }), 1, 'lottie-web reads no ca: a string draws as it stands, so the projection upper-cases it');
  assert.equal(lines('aaaa', 40), 1);
  assert.equal(lines('zz', 100), null, 'a character with no chars[] entry: the page measures it, so no prediction');
  assert.equal(lottieWebLines(doc, { f: 'Other', s: 20, t: 'a' }, 100), null, 'a face not in fonts.list');
});

test('lottieWebLines agrees with lottie-web in the page at the widths around a break', async (t) => {
  const { backendAvailability, collectFrames, renderFrames } = await import('./index.ts');
  if (!backendAvailability().browser) {
    t.skip('skipped: the browser backend needs puppeteer-core and a Chrome or Edge, and this machine lacks one');
    return;
  }
  const { probeContext, CI_LAUNCH_MS } = await import('../../test/backends/harness.ts');
  const { decodePng } = await import('./pixels.ts');
  const ctx = probeContext();
  const chars = ctx.chars as unknown as NonNullable<LottieDoc['chars']>;
  const doc = (width: number): LottieDoc => ({
    v: '5.12.2', fr: 30, ip: 0, op: 1, w: 400, h: 300, assets: [], chars,
    fonts: { list: [{ fName: 'Probe-Regular', fFamily: 'Probe', fStyle: 'Regular', ascent: 75, origin: 0 }] },
    layers: [{
      ty: 5, ind: 1, nm: 'T', sr: 1, ao: 0, ip: 0, op: 1, st: 0, bm: 0,
      ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [10, 10, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
      t: { d: { k: [{ t: 0, s: { s: 20, f: 'Probe-Regular', t: 'HI HI HI HI', j: 0, tr: 0, lh: 40, ls: 0, fc: [0, 0, 0], sz: [width, 280], ps: [0, 0] } }] }, p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [] },
    }],
  });
  for (const width of [60, 80, 100, 120, 160, 300]) {
    const d = doc(width);
    const stream = renderFrames(d, { frames: [0], scale: 1, fonts: [], assets: {}, backend: 'browser', launchTimeoutMs: CI_LAUNCH_MS });
    const [f] = await collectFrames(stream);
    // a launch past the guard falls through to CanvasKit, which draws this document blank: that is not a line count
    assert.equal(stream.choice?.backend, 'browser', JSON.stringify(stream.report));
    const b = decodePng((f as { png: Uint8Array }).png);
    let bands = 0;
    let inside = false;
    for (let y = 0; y < b.height; y++) {
      let ink = false;
      for (let x = 0; x < b.width && !ink; x++) ink = (b.data[(y * b.width + x) * 4 + 3] as number) > 128;
      if (ink && !inside) bands++;
      inside = ink;
    }
    const s = (((d.layers[0] as { t: { d: { k: { s: Rec }[] } } }).t.d.k[0] as { s: Rec }).s);
    assert.equal(lottieWebLines(d, s, width), bands, `width ${width}`);
  }
});

test('canvasKitDocument writes document tracking as a full-range animator, in px, keyed documents as hold keys, and copies', () => {
  const textLayer = (keys: { t: number; tr: number; s: number }[]): LottieDoc['layers'][number] => ({
    ty: 5, nm: 't', t: { d: { k: keys.map((k) => ({ t: k.t, s: { s: k.s, tr: k.tr, t: 'x', f: 'F' } })) }, a: [] },
  });
  const plain: LottieDoc = { fr: 30, ip: 0, op: 10, w: 10, h: 10, layers: [textLayer([{ t: 0, tr: 0, s: 20 }])] };
  assert.equal(canvasKitDocument(plain), plain, 'nothing to rewrite: the same object');
  const one: LottieDoc = { ...plain, layers: [textLayer([{ t: 0, tr: 250, s: 40 }])] };
  const out = canvasKitDocument(one);
  assert.notEqual(out, one);
  const an = (out.layers[0]?.t?.a as Rec[])[0] as { a: { t: { a: number; k: number } }; s: Rec };
  assert.deepEqual(an.a.t, { a: 0, k: 10 });
  assert.equal(((out.layers[0]?.t?.d as { k: { s: Rec }[] }).k[0] as { s: Rec }).s['tr'], 0);
  assert.equal(((one.layers[0]?.t?.d as { k: { s: Rec }[] }).k[0] as { s: Rec }).s['tr'], 250, 'the input is not touched');
  const keyed = canvasKitDocument({ ...plain, layers: [textLayer([{ t: 0, tr: 500, s: 20 }, { t: 15, tr: 0, s: 20 }])] });
  assert.deepEqual(((keyed.layers[0]?.t?.a as Rec[])[0] as { a: { t: unknown } }).a.t, { a: 1, k: [{ t: 0, s: [10], h: 1 }, { t: 15, s: [0] }] });
  const nested = canvasKitDocument({ ...plain, assets: [{ id: 'c', layers: [textLayer([{ t: 0, tr: 100, s: 10 }])] }] });
  assert.equal((nested.assets?.[0]?.layers?.[0]?.t?.a as Rec[]).length, 1, 'precomp assets too');
});
