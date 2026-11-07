// Two sabotages, committed (contract [9]): copies of the read side whose overlay compares every leaf and writes none of them, or none of a static's, which the harness must fail on the
// document. A copy is the tree's own src and test/roundtrip with those lines taken out, and it runs one entry's moves at a stride, so each costs a few seconds. A harness that passes such a
// copy is the 51,983-of-51,983 failure again. The counts are each kind's own, uncapped: verdictOf keeps three of each for a message, which is no count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

/** Every write of a leaf the overlay reads into the document: a compared leaf, a static text document's members and its expression, a separated or joined Position, a precomp's remap no build wrote, and a human layer's transform. */
const EVERY_LEAF: [string, string][] = [
  ['held.parent[held.key] = this.animated(row, a, held.value, pointer as string, w, e);', 'void held;'],
  ['if (fields.length > 0) held.value.k = textFromNative(a.value as Record<string, unknown>, this.ctx(w.fps), held.value.k as TextDocument, fields);', 'void fields;'],
  ['if (a.expression !== undefined) held.value.expression = a.expression;\n      else if (e.expression !== undefined) delete held.value.expression;', ''],
  ["if (a.flags.dimensionsSeparated) t.position = { separated: true, x: value(axis('ADBE Position_0'), '/transform/position/x'), y: value(axis('ADBE Position_1'), '/transform/position/y') };\n    else t.position = value(axis('ADBE Position'), '/transform/position');", 'void t; void value;'],
  ["(w.layer as { timeRemap?: unknown }).timeRemap = this.animated(lookup(a.mn) as MatchRow, a, undefined, '/timeRemap', w);", ''],
  ['held.parent[held.key] = { k: fromNative(row, inComp(c.keys, layer.stretch ?? 100)[0]?.v, this.ctx(fps), [0, 0]) };', ''],
  ['sep[row.ir.slice(-1)] = this.animated(row, c, undefined, row.ir, w);', ''],
  ['} else held.parent[held.key] = this.animated(row, c, held.value, row.ir, w);', '}'],
];

/** The narrower one the audit asked about: a static keeps the ancestor's value, and nothing else changes. */
const STATICS: [string, string][] = [
  ["const sample = isAnimated(was) ? ('k' in was ? was.k : (was.keys[0]?.v)) : was;", "if (a.keys === undefined && was !== undefined) return was;\n    const sample = isAnimated(was) ? ('k' in was ? was.k : (was.keys[0]?.v)) : was;"],
];

type Counts = Record<string, { moves: number; held: number; lost: number; wrong: number }>;

function sabotaged(edits: [string, string][]): Counts {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-sabotage-'));
  try {
    cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
    cpSync(path.join(ROOT, 'test', 'roundtrip'), path.join(dir, 'test', 'roundtrip'), { recursive: true });
    for (const x of ['node_modules', 'calibration.json', 'package.json', 'probes', 'fonts', 'runtime']) symlinkSync(path.join(ROOT, x), path.join(dir, x));
    symlinkSync(path.join(ROOT, 'test', 'fixtures'), path.join(dir, 'test', 'fixtures'));
    const overlay = path.join(dir, 'src', 'roundtrip', 'overlay.ts');
    let text = readFileSync(overlay, 'utf8');
    for (const [was, now] of edits) {
      assert.equal(text.split(was).length, 2, `the write this test takes out stands once: ${was.slice(0, 80)}`);
      text = text.replace(was, now);
    }
    writeFileSync(overlay, text);
    const probe = path.join(dir, 'probe.ts');
    writeFileSync(probe, `import { readEntry, CORPUS_DIR } from './test/roundtrip/corpus.ts';
import { mutateEntry } from './test/roundtrip/mutate.ts';
const tallies = new Map();
mutateEntry(readEntry(CORPUS_DIR + '/live-kitchen.json.gz'), tallies, { second: {}, covered: new Set(), stride: 25 });
console.log(JSON.stringify(Object.fromEntries([...tallies].map(([k, t]) => [k, { moves: t.moves, held: t.held, lost: t.lost.length, wrong: t.wrong.length }]))));
`);
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', probe], { encoding: 'utf8', cwd: dir, maxBuffer: 1 << 26 });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    return JSON.parse(run.stdout.trim().split('\n').at(-1) as string) as Counts;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sum = (c: Counts, f: (k: string) => boolean, n: 'moves' | 'held' | 'lost' | 'wrong'): number => Object.entries(c).filter(([k]) => f(k)).reduce((s, [, t]) => s + t[n], 0);

/**
 * The kinds that move a leaf: a static, a key, a track made static or keyed, an expression, a Position split or joined, a human's layer with its leaves. Less the one a notHeld row holds where no
 * build does, whatever the overlay writes: a text's anchor on a box a build places (NOT_HELD "static plain, box anchor").
 */
const LEAF_KIND = /^(static|key |keyed to static|expression|dimensions separated|layer added)/;
const ROW_HELD = new Set(['static plain, box anchor']);

test('an overlay that writes none of the leaves it compares fails the harness on every move of a leaf, on the document and not on the rows', () => {
  const c = sabotaged(EVERY_LEAF);
  const leafKinds = Object.keys(c).filter((k) => LEAF_KIND.test(k) && !ROW_HELD.has(k) && c[k]?.moves !== 0);
  // every family of a leaf ran, so no family passes here by running nothing
  for (const family of ['static', 'static path', 'static plain', 'static remap', 'static choice', 'static size', 'key v', 'key v path', 'key t', 'key tangent', 'key speed literal', 'key influence literal', 'key interp', 'keyed to static', 'static to keyed', 'expression added', 'dimensions separated', 'layer added']) {
    assert.ok((c[family]?.moves ?? 0) > 0, `${family} ran`);
  }
  assert.deepEqual(leafKinds.filter((k) => c[k]?.held !== 0).map((k) => `${k}: ${c[k]?.held} of ${c[k]?.moves} held`), [], 'a leaf no write took reads as held');
  const lost = sum(c, (k) => LEAF_KIND.test(k), 'lost');
  const wrong = sum(c, () => true, 'wrong');
  assert.ok(lost > 500, `${lost} moves the document does not hold`);
  assert.ok(wrong * 10 < lost, `${wrong} rows wrong against ${lost} lost: the rows still name nearly every move, so a read of the rows alone would pass this copy`);
});

test('an overlay that keeps the ancestor\'s value on every static fails the harness on every static move, by a measure the move clears', () => {
  const c = sabotaged(STATICS);
  // the statics a build writes from what `animated` reads: each one a number or a path the move moved by ten times AE's noise, under LEAF
  for (const family of ['static', 'static path', 'static plain', 'static remap', 'static choice']) {
    const t = c[family];
    assert.ok(t !== undefined && t.moves > 0, `${family} ran`);
    assert.equal(t.held, 0, `${family}: ${t.held} of ${t.moves} read as held`);
    assert.equal(t.lost, t.moves, `${family}: ${t.lost} of ${t.moves} lost`);
  }
  // a key goes on as it was: this copy takes statics alone
  assert.ok((c['key v']?.held ?? 0) > 0 && c['key v']?.lost === 0, 'a key is still written');
});
