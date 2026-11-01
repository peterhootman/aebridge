// L-52: a played block says how much of a track was looked at, so it is held to what the exporter writes. No exporter here writes any of these,
// so each is a hand-edited or foreign export, and each passed with exit 0: `judged` counted a row before anyone looked at `at`, and `every` was
// taken on trust, so 151 segments judged on 0 readings read as a pass, and 133 segments nobody read read as skips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, ExportDoc, PlayedReadings, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, type EaseCheckResult } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, REPO, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const doc = (): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => {
    sel('Hero').rotation.keys([[0, 0], [10, 90], [20, 30], [30, 200]], { ease: ease.inOutCubic });
    sel('Hero').opacity.keys([[0, 0], [30, 100]], { ease: ease.outExpo });
  });
`), fixture(), { script: 'motion/test.js' });

let built: BuiltRun | undefined;
const build = (): BuiltRun => (built ??= buildAndRun(doc()));
process.on('exit', () => built?.cleanup());

const check = (actual?: ExportDoc): EaseCheckResult => checkEases({ snapshot: build().snapshot, expected: build().expected, actual: actual ?? channelPrecision(build().run.export) });

function eachLeaf(g: PropertyGroup, f: (leaf: RawProperty) => void): void {
  for (const c of g.children) {
    if (Array.isArray((c as PropertyGroup).children)) eachLeaf(c as PropertyGroup, f);
    else f(c as RawProperty);
  }
}

/** Every played block of the export, rewritten. */
function edited(edit: (block: PlayedReadings) => unknown): ExportDoc {
  const out = channelPrecision(structuredClone(build().run.export));
  for (const layer of out.comps.flatMap((c) => c.layers)) {
    eachLeaf(layer.props, (leaf) => {
      if (leaf.played) leaf.played = edit(leaf.played) as PlayedReadings;
    });
  }
  return out;
}

const fields = (r: EaseCheckResult): string[] => [...new Set(r.failures.map((f) => f.field))].sort();
const keepK = (rows: unknown[][]): unknown[][] => rows.map((r) => [r[0]]);

test('the block as the exporter writes it passes, and every segment is judged on three readings', () => {
  const r = check();
  assert.deepEqual(r.failures.slice(0, 3), []);
  assert.equal(r.pass, true);
  assert.equal(r.played.judged, r.played.segments);
  assert.equal(r.played.readings, r.played.judged * 3);
});

test('a block with an empty `at` fails, and a row with nothing in it judges nothing', () => {
  const r = check(edited((b) => ({ ...b, at: [], rows: keepK(b.rows) })));
  assert.equal(r.pass, false);
  assert.equal(r.played.judged, 0);
  assert.equal(r.played.readings, 0);
  assert.deepEqual(fields(r), ['played', 'played.at']);
});

test('a block with no `at` fails', () => {
  const r = check(edited((b) => {
    const { at: _at, ...rest } = b;
    return { ...rest, rows: keepK(b.rows) };
  }));
  assert.equal(r.pass, false);
  assert.equal(r.played.judged, 0);
  assert.deepEqual(fields(r), ['played', 'played.at']);
});

test('an `at` that is not the exporter\'s three points fails, however well its rows read', () => {
  const r = check(edited((b) => ({ ...b, at: [0.5], rows: b.rows.map((x) => [x[0], x[2]]) })));
  assert.equal(r.pass, false);
  assert.equal(r.played.judged, 0);
  assert.deepEqual(fields(r), ['played', 'played.at']);
  // the same three numbers in another order put each reading at the wrong point of the segment
  assert.deepEqual(fields(check(edited((b) => ({ ...b, at: [0.75, 0.5, 0.25] })))), ['played', 'played.at']);
});

test('a row that is not one reading per point fails, longer or shorter', () => {
  const long = check(edited((b) => ({ ...b, rows: b.rows.map((x) => [...x, 0]) })));
  assert.equal(long.pass, false);
  assert.equal(long.played.judged, 0);
  assert.deepEqual(fields(long), ['played']);
  const short = check(edited((b) => ({ ...b, rows: b.rows.map((x) => x.slice(0, 3)) })));
  assert.equal(short.pass, false);
  assert.equal(short.played.judged, 0);
  assert.deepEqual(fields(short), ['played']);
});

test('a row of nulls is no reading, so it is not judged', () => {
  const r = check(edited((b) => ({ ...b, rows: b.rows.map((x) => [x[0], null, null, null]) })));
  assert.equal(r.pass, false);
  assert.equal(r.played.judged, 0);
  assert.equal(r.played.readings, 0);
});

test('an `every` that is not the exporter\'s rule fails, and the segments it left out are failures, not skips', () => {
  const r = check(edited((b) => ({ ...b, every: 1000000, rows: b.rows.slice(0, 1) })));
  assert.equal(r.pass, false);
  assert.equal(r.played.skipped, 0, 'nobody read them');
  assert.ok(r.played.judged > 0 && r.played.judged < r.played.segments, JSON.stringify(r.played));
  assert.deepEqual(fields(r), ['played', 'played.every']);
  assert.deepEqual(fields(check(edited((b) => ({ ...b, every: 2 })))), ['played.every'], 'a wrong one fails with every row in place too');
});

test('a block that is no block answers with rows, not a TypeError', () => {
  for (const bad of [null, {}, { rows: 5 }, { at: [0.25, 0.5, 0.75], every: 1, rows: [null, 7, 'x'] }]) {
    const r = check(edited(() => bad));
    assert.equal(r.pass, false, JSON.stringify(bad));
    assert.equal(r.played.judged, 0, JSON.stringify(bad));
  }
});

test('the gate\'s numbers are the exporter\'s', async () => {
  const played = await import('../../src/motion/played.ts') as unknown as { PLAYED_AT: number[]; PLAYED_ROWS: number; playedEvery: (keys: number) => number };
  const source = readFileSync(path.join(REPO, 'runtime', 'src', 'export', '40-keys.jsx'), 'latin1');
  assert.ok(source.includes(`AEB.X.PLAYED_AT = [${played.PLAYED_AT.join(', ')}];`));
  assert.ok(source.includes(`AEB.X.PLAYED_ROWS = ${played.PLAYED_ROWS};`));
  assert.ok(source.includes('every = Math.ceil((n - 1) / AEB.X.PLAYED_ROWS);'));
  assert.equal(played.playedEvery(2), 1);
  assert.equal(played.playedEvery(3001), 1);
  assert.equal(played.playedEvery(3002), 2);
  assert.equal(played.playedEvery(9002), 4);
});
