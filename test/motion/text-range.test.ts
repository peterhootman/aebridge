// text.range and text.*.set (ruling L-22): the selector of the aeb animator reached from a script, and a static animator value. P2-25
// stays true for a script that asks for neither. test/motion/text-reveal.js runs through the CLI to the gate in the fake, so what
// the handles write is what the bundle builds, the exporter carries and checkEases judges.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run, tempDir } from '../../src/cli/test-util.ts';
import type { AeirProject, Animated, ExportDoc, PropertyGroup, RangeSelector, RawProperty, ReportItem, TextLayer } from '../../src/ir/types.ts';
import { ease } from '../../src/motion/ease.ts';
import type { EaseCheckResult } from '../../src/motion/check.ts';
import { decodePng } from '../../src/render/pixels.ts';
import { bounds } from '../../src/shared/index.ts';
import { runBundle } from '../fake-ae/index.ts';
import { FIXTURE, script, session, type Session } from './api-util.ts';

const REVEAL = path.resolve(import.meta.dirname, 'text-reveal.js');

const dirs: string[] = [];
const scratch = (): string => {
  const d = tempDir('aeb-range-');
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const title = (s: Session): TextLayer => s.layer('Card title') as TextLayer;
const handle = (s: Session): ReturnType<Session['api']['sel']> => s.api.sel('Card title');
const selector = (s: Session): RangeSelector => title(s).animators[0]?.selectors[0] as RangeSelector;
const frames = (t: Animated<number>): number[] => ('keys' in t ? t.keys.map((k) => k.t) : []);
const values = (t: Animated<number>): number[] => ('keys' in t ? t.keys.map((k) => k.v) : []);

const FULL = { start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 };

test('P2-25 for what does not ask: one animator named aeb, one selector, the full range', () => {
  const s = session();
  handle(s).text.tracking.keys([[0, 8], [20, 0]]);
  handle(s).text.opacity.keys([[0, 0], [20, 100]]);
  assert.equal(title(s).animators.length, 1);
  assert.equal(title(s).animators[0]?.name, 'aeb');
  assert.deepEqual(title(s).animators[0]?.selectors, [FULL]);
});

test('start, end and offset key on that one selector, with the verbs and eases of every other handle', () => {
  const s = session();
  const h = handle(s);
  h.text.opacity.set(0);
  h.text.range.start.keys([[0, 0], [30, 100]], { ease: ease.outCubic });
  h.text.range.end.from(0).to(100, { at: 2, dur: 20, ease: ease.inOutSine });
  h.text.range.offset.to(50, { at: 4, dur: 10 });
  h.text.tracking.keys([[0, 8], [20, 0]]);
  assert.equal(title(s).animators.length, 1);
  const sel = selector(s);
  assert.equal(title(s).animators[0]?.selectors.length, 1);
  assert.deepEqual([frames(sel.start), values(sel.start)], [[0, 30], [0, 100]]);
  assert.deepEqual([frames(sel.end), values(sel.end)], [[2, 22], [0, 100]]);
  assert.deepEqual([frames(sel.offset), values(sel.offset)], [[4, 14], [0, 50]]);
  assert.equal((sel.start as { owner?: string }).owner, 'motion');
  assert.deepEqual((sel.start as { authored?: unknown }).authored, { kind: 'penner', name: 'outCubic' });
  h.text.range.end.hold(40, 60);
  assert.equal('keys' in sel.end && sel.end.keys.at(-1)?.hold, true);
  const settled = h.text.range.start.spring({ to: 80, at: 40, stiffness: 180, damping: 14 });
  assert.ok(settled > 40);
  assert.ok('keys' in sel.start && sel.start.baked?.kind === 'spring');
});

test('set writes a static value: no key, from() reads it, keys() replaces it, and keys are never thrown away by it', () => {
  const s = session();
  const h = handle(s);
  h.text.opacity.set(0);
  assert.deepEqual(title(s).animators[0]?.props.opacity, { k: 0 });
  h.text.position.set([0, 12]);
  assert.deepEqual(title(s).animators[0]?.props.position, { k: [0, 12] });
  h.text.range.end.set(60);
  assert.deepEqual(selector(s).end, { k: 60 });
  assert.deepEqual(selector(s).start, { k: 0 });
  h.text.opacity.from(50).to({ at: 0, dur: 10 });
  assert.deepEqual(values(title(s).animators[0]?.props.opacity as Animated<number>), [50, 0], 'the rest value is what set wrote');
  assert.throws(() => h.text.opacity.set(100), (e: Error & { code?: string }) => e.code === 'MOTION_SCRIPT_INVALID' && /2 key\(s\); keys\(\) replaces them/.test(e.message));
  assert.deepEqual(values(title(s).animators[0]?.props.opacity as Animated<number>), [50, 0]);
});

test('a selector key is a key like any other to the comp: comp.fps rescales it', () => {
  const s = session();
  handle(s).text.opacity.set(0);
  handle(s).text.range.start.keys([[0, 0], [30, 100]]);
  s.api.comp.fps(60);
  assert.deepEqual(frames(selector(s).start), [0, 60]);
});

test('set refuses what After Effects would: a value past the range throws at that line, not at the run', () => {
  const s = session();
  const h = handle(s);
  const refused = (fn: () => void, what: RegExp): void => assert.throws(fn, (e: Error & { code?: string }) => e.code === 'MOTION_SCRIPT_INVALID' && what.test(e.message));
  refused(() => h.text.range.start.set(101), /outside After Effects' range \[-100, 100\]/);
  refused(() => h.text.opacity.set(120), /outside After Effects' range/);
  refused(() => h.text.opacity.set(Number.NaN), /must be a finite number/);
  refused(() => h.text.position.set(3 as never), /two-number array/);
});

test('basedOn is a choice like isolate(): the four of AE, and anything else refuses', () => {
  const s = session();
  const h = handle(s);
  const want = { characters: 1, charactersExcludingSpaces: 2, words: 3, lines: 4 } as const;
  for (const [unit, n] of Object.entries(want)) {
    h.text.range.basedOn(unit as keyof typeof want);
    assert.equal(selector(s).basedOn, n);
  }
  for (const bad of ['word', 'toString', 3]) assert.throws(() => h.text.range.basedOn(bad as never), (e: Error & { code?: string }) => e.code === 'MOTION_SCRIPT_INVALID' && /takes 'characters'/.test(e.message));
  assert.equal(selector(s).basedOn, 4);
});

test('text.range refuses a layer it cannot act on: not a text, or a selector in Index units', () => {
  const s = session();
  const code = (e: Error & { code?: string }): boolean => e.code === 'PROPERTY_NOT_ANIMATABLE';
  assert.throws(() => s.api.sel('Fab').text.range.start.keys([[0, 0], [10, 100]]), code);
  assert.throws(() => s.api.sel('Fab').text.range.basedOn('words'), code);
  assert.throws(() => s.api.sel('Fab').text.opacity.set(0), code);
  title(s).animators = [{ name: 'aeb', selectors: [{ ...structuredClone(FULL), units: 2 } as RangeSelector], props: {} }];
  assert.throws(() => handle(s).text.range.start.keys([[0, 0], [10, 3]]), (e: Error & { code?: string }) => code(e) && /Index units/.test(e.message));
});

async function runInline(body: string): Promise<{ code: number; stdout: string; stderr: string; items: ReportItem[]; doc: AeirProject | null }> {
  const d = scratch();
  copyFileSync(FIXTURE, path.join(d, 'scene.aeir.json'));
  const file = script(`import { motion, ease } from 'aeb/motion';\nexport default motion('Home', ({ comp, sel, selAll }) => {\n  const tx = sel('Card title');\n${body}\n});\n`);
  const r = await run(['motion', 'run', file, '--scene', 'scene.aeir.json', '-o', 'out.aeir.json'], d);
  const items = JSON.parse(readFileSync(path.join(d, 'report.json'), 'utf8')) as ReportItem[];
  let doc: AeirProject | null = null;
  try {
    doc = JSON.parse(readFileSync(path.join(d, 'out.aeir.json'), 'utf8')) as AeirProject;
  } catch {
    // a refused script writes nothing
  }
  return { ...r, items, doc };
}

test('through a real script: a misspelt name throws with the closest one, and an assignment throws, so no choice is lost in silence', async () => {
  const typo = await runInline(`  tx.text.range.strat.keys([[0, 0], [30, 100]]);`);
  assert.equal(typo.code, 1);
  assert.match(typo.stderr + typo.stdout, /text\.range has no "strat"\. Did you mean start\?/);
  const missing = await runInline(`  tx.text.opacity.sett(0);`);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr + missing.stdout, /no "sett"\. Did you mean set\?/);
  const assigned = await runInline(`  tx.text.range.basedOn = 'words';`);
  assert.equal(assigned.code, 1, assigned.stdout);
  assert.equal(assigned.doc, null);
});

test('a key past the range is the same refusal at the end of the script: lint reads keys, set reads the value', async () => {
  const r = await runInline(`  tx.text.opacity.set(0);\n  tx.text.range.start.keys([[0, 0], [30, 120]]);`);
  assert.equal(r.code, 1);
  assert.match(r.stdout + r.stderr, /IR_VALUE_RANGE|outside After Effects' range/);
  assert.equal(r.doc, null);
});

test('TEXT_RANGE_INERT: a range with nothing under it warns, by the end of the script, whichever line came first', async () => {
  const bare = await runInline(`  tx.text.range.start.keys([[0, 0], [30, 100]]);`);
  assert.equal(bare.code, 0, bare.stderr);
  assert.deepEqual(bare.items.filter((i) => i.code === 'TEXT_RANGE_INERT').map((i) => i.level), ['warn']);
  assert.match(bare.stdout, /TEXT_RANGE_INERT/);
  const neutral = await runInline(`  tx.text.opacity.set(100);\n  tx.text.range.end.set(50);\n  tx.text.range.basedOn('words');`);
  assert.equal(neutral.items.filter((i) => i.code === 'TEXT_RANGE_INERT').length, 1, 'one row a layer, and a value that changes nothing counts as none');
  for (const body of [
    `  tx.text.range.start.keys([[0, 0], [30, 100]]);\n  tx.text.opacity.set(0);`,
    `  tx.text.opacity.set(0);\n  tx.text.range.start.keys([[0, 0], [30, 100]]);`,
    `  tx.text.range.offset.keys([[0, -100], [30, 100]]);\n  tx.text.opacity.keys([[0, 40], [30, 60]]);`,
    `  tx.text.tracking.keys([[0, 8], [20, 0]]);`,
  ]) {
    const r = await runInline(body);
    assert.deepEqual(r.items.filter((i) => i.code === 'TEXT_RANGE_INERT'), [], body);
  }
});

test('every static a script can write builds, runs in the fake and passes the gate, a Vec2 on a 3D property and Based On words among them', async () => {
  const d = scratch();
  copyFileSync(FIXTURE, path.join(d, 'scene.aeir.json'));
  const file = script(`import { motion } from 'aeb/motion';
export default motion('Home', ({ sel }) => {
  const tx = sel('Card title');
  tx.text.opacity.set(40);
  tx.text.position.set([0, 12]);
  tx.text.scale.set([80, 90]);
  tx.text.rotation.set(5);
  tx.text.tracking.set(2);
  tx.text.range.basedOn('words');
  tx.text.range.end.set(80);
  tx.text.range.offset.set(-10);
  tx.text.range.start.keys([[0, 0], [30, 60]]);
});
`);
  assert.equal((await run(['motion', 'run', file, '--scene', 'scene.aeir.json', '-o', 'out.aeir.json'], d)).code, 0);
  const b = await run(['build', 'ae', 'out.aeir.json', '-o', 'handoff/s-01'], d);
  assert.equal(b.code, 0, b.stderr);
  const dir = path.join(d, 'handoff/s-01');
  runBundle(dir, { appVersion: '26.5', outDir: dir });
  const v = await run(['motion', 'verify', 'handoff/s-01', '--json'], d);
  assert.equal(v.code, 0, v.stdout + v.stderr);
  assert.equal((JSON.parse(v.stdout) as EaseCheckResult).pass, true);
});

/** The sum of how far each pixel of a rect is from the card's white, in a saved frame. */
function ink(file: string, rect: { x: number; y: number; width: number; height: number }): number {
  const png = decodePng(new Uint8Array(readFileSync(file)));
  let sum = 0;
  for (let y = Math.floor(rect.y); y < rect.y + rect.height; y++) {
    for (let x = Math.floor(rect.x); x < rect.x + rect.width; x++) sum += 255 - (png.data[(y * png.width + x) * 4] as number);
  }
  return sum;
}

function leafOf(doc: ExportDoc, layer: string, mn: string): RawProperty {
  for (const comp of doc.comps) {
    const l = comp.layers.find((x) => x.identity.name === layer);
    if (!l) continue;
    const stack: PropertyGroup[] = [l.props];
    while (stack.length > 0) {
      for (const c of (stack.pop() as PropertyGroup).children) {
        if (c.mn === mn) return c as RawProperty;
        if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
      }
    }
  }
  throw new Error(`no ${mn} on ${layer}`);
}

test('test/motion/text-reveal.js through the CLI: the preview reveals left to right, the bundle builds, and the gate compares the selector', async () => {
  const d = scratch();
  mkdirSync(path.join(d, 'work'));
  copyFileSync(FIXTURE, path.join(d, 'work', 'scene.aeir.json'));
  copyFileSync(REVEAL, path.join(d, 'text-reveal.js'));
  const r = await run(['motion', 'run', 'text-reveal.js', '--scene', 'work/scene.aeir.json', '-o', 'work/reveal.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!/TEXT_RANGE_INERT/.test(r.stdout), r.stdout);
  const doc = JSON.parse(readFileSync(path.join(d, 'work/reveal.aeir.json'), 'utf8')) as AeirProject;
  const comp = doc.comps[0]!;
  const texts = comp.layers.filter((l): l is TextLayer => l.kind === 'text' && l.animators.length > 0);
  assert.deepEqual(texts.map((l) => [l.name, l.animators[0]?.props.opacity]).sort(), [['Card price', { k: 0 }], ['Card title', { k: 0 }]]);
  assert.deepEqual(texts.map((l) => frames(l.animators[0]?.selectors[0]?.start as Animated<number>)).sort(), [[0, 30], [8, 38]]);

  const sheet = await run(['render', 'work/reveal.aeir.json', '-o', 'preview', '--frames', '0,10,59', '--sheet'], d);
  assert.equal(sheet.code, 0, sheet.stderr);
  const frameFile = (f: number): string => path.join(d, 'preview', 'frames', readdirSync(path.join(d, 'preview', 'frames')).find((x) => Number(/(\d+)/.exec(x)?.[1]) === f) as string);
  const titleLayer = texts.find((l) => l.name === 'Card title') as TextLayer;
  const rect = bounds(doc, comp.id, titleLayer.id, { space: 'comp', at: 0 });
  const left = { ...rect, width: rect.width / 2 };
  const right = { ...rect, x: rect.x + rect.width / 2, width: rect.width / 2 };
  assert.equal(ink(frameFile(0), rect), 0, 'frame 0 holds no text');
  assert.ok(ink(frameFile(10), left) > ink(frameFile(10), right), 'the first half of the word comes first');
  assert.ok(ink(frameFile(10), rect) > 0 && ink(frameFile(10), rect) < ink(frameFile(59), rect));

  const b = await run(['build', 'ae', 'work/reveal.aeir.json', '-o', 'handoff/reveal-01'], d);
  assert.equal(b.code, 0, b.stderr);
  runBundle(path.join(d, 'handoff/reveal-01'), { appVersion: '26.5', outDir: path.join(d, 'handoff/reveal-01') });
  const v = await run(['motion', 'verify', 'handoff/reveal-01', '--json'], d);
  assert.equal(v.code, 0, v.stderr);
  const result = JSON.parse(v.stdout) as EaseCheckResult;
  assert.equal(result.pass, true);
  assert.ok(result.tracks >= 3, `${result.tracks} tracks: the two selectors and the spinner's dot`);

  const ingest = await run(['ae', 'ingest', path.join('handoff/reveal-01/EVIDENCE', readdirSync(path.join(d, 'handoff/reveal-01/EVIDENCE')).find((f) => /^export-01(\.1)?\.aep$/.test(f)) as string), '-o', 'tamper/out.aeir.json'], d);
  assert.equal(ingest.code, 1, 'typing the export into an IR is Phase 3');
  const name = readdirSync(path.join(d, 'tamper')).find((f) => f.endsWith('.export.json')) as string;
  const verdict = async (edit: (e: ExportDoc) => void): Promise<[string, string][]> => {
    const e = JSON.parse(readFileSync(path.join(d, 'tamper', name), 'utf8')) as ExportDoc;
    edit(e);
    writeFileSync(path.join(d, 'tamper/edited.json'), JSON.stringify(e));
    const t = await run(['motion', 'verify', 'handoff/reveal-01', '--export', 'tamper/edited.json', '-o', 'tamper/check'], d);
    assert.equal(t.code, 1);
    return (JSON.parse(readFileSync(path.join(d, 'tamper/check/ease-check.json'), 'utf8')) as EaseCheckResult).failures.map((f) => [f.pointer, f.field]);
  };
  assert.deepEqual((await verdict((e) => {
    (leafOf(e, 'Card title', 'ADBE Text Percent Start').keys as { v: number }[])[1]!.v = 90;
  })).slice(0, 1), [['/animators/0/selectors/0/start', 'v']]);
  assert.deepEqual(await verdict((e) => {
    leafOf(e, 'Card price', 'ADBE Text Opacity').value = 100;
  }), [['/animators/0/props/opacity', 'static']]);
  // the selector's fields no key carries: Units, Mode and Shape each say what a range means, and each fails alone
  for (const [mn, field] of [['ADBE Text Range Units', 'units'], ['ADBE Text Selector Mode', 'mode'], ['ADBE Text Range Shape', 'shape']] as const) {
    assert.deepEqual(await verdict((e) => {
      leafOf(e, 'Card price', mn).value = 3;
    }), [[`/animators/0/selectors/0/${field}`, 'static']], mn);
  }
});
