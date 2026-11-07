// Randomness is seeded (docs/dev-notes/phase3-contracts.md section 6): in the motion sandbox Math.random is a generator seeded from the script's file name, which P3-32 keeps
// stable, or from motion(name, fn, { seed }), and Date is frozen, so a rerun of one script over one scene writes the same document and the merge reads no change of Claude's.
// The seed stands in meta.source where the script drew from it or gave one, and nowhere else, so a script with no randomness writes what it wrote before.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import type { AeirProject, SourceInfo } from '../../src/ir/types.ts';
import { EXAMPLE_JS, fixture } from './api-util.ts';

const HEADER = `import { motion } from 'aeb/motion';\n`;
const root = mkdtempSync(path.join(os.tmpdir(), 'aeb-seeded-'));
/** A script file at `dir/name`, so two folders can hold one name. */
function file(name: string, body: string, dir = 'a'): string {
  const d = path.join(root, dir);
  mkdirSync(d, { recursive: true });
  const f = path.join(d, name);
  writeFileSync(f, HEADER + body);
  return f;
}
const run = (f: string): AeirProject => runScript(f, fixture());
const motionSource = (d: AeirProject): Extract<SourceInfo, { kind: 'motion' }> => d.meta.source as Extract<SourceInfo, { kind: 'motion' }>;
/** What the script logged, its console lines. */
const logged = (d: AeirProject): string[] => d.report.filter((i) => i.code === 'MOTION_CONSOLE').map((i) => i.message);
/** Two draws of Math.random keyed onto Fab's opacity, and both logged. */
const TWO_DRAWS = `export default motion('Home', ({ sel }) => {
  const a = Math.random(), b = Math.random();
  console.log(String(a), String(b));
  sel('Fab').opacity.keys([[0, Math.round(a * 100)], [10, Math.round(b * 100)]]);
});
`;

test('a script that draws from Math.random twice writes a byte-identical document on every run, the draws in [0, 1) and apart, and the seed in its source', () => {
  const f = file('random-twice.js', TWO_DRAWS);
  const first = JSON.stringify(run(f));
  const second = run(f);
  assert.equal(JSON.stringify(second), first);
  const [a, b] = (logged(second)[0] as string).split(' ').map(Number) as [number, number];
  assert.ok(a >= 0 && a < 1 && b >= 0 && b < 1 && a !== b, `${a} ${b}`);
  assert.equal(motionSource(second).seed, 'random-twice', 'seeded from the file name, as a cl: id is (P3-32)');
});

test('the seed follows the script\'s name: the same name in another folder, or as .ts, draws the same, and another name draws otherwise', () => {
  const here = logged(run(file('named.js', TWO_DRAWS)));
  assert.deepEqual(logged(run(file('named.js', TWO_DRAWS, 'b'))), here);
  assert.deepEqual(logged(run(file('named.ts', TWO_DRAWS, 'c'))), here, 'a .ts and a .js copy mint the same ids, and draw the same');
  assert.notDeepEqual(logged(run(file('renamed.js', TWO_DRAWS))), here);
});

test('motion(name, fn, { seed }) seeds the callback, a string or a number, recorded as given, and a seed of another kind is refused', () => {
  const seeded = (seed: string, name: string): string => file(name, TWO_DRAWS.replace(`});\n`, `}, { seed: ${seed} });\n`));
  const s1 = run(seeded(`'lucky'`, 'one.js'));
  assert.equal(motionSource(s1).seed, 'lucky');
  assert.deepEqual(logged(run(seeded(`'lucky'`, 'two.js'))), logged(s1), 'the seed, not the file name, says what is drawn');
  assert.notDeepEqual(logged(run(seeded(`'other'`, 'one.js'))), logged(s1));
  assert.equal(motionSource(run(seeded('7', 'three.js'))).seed, '7');
  for (const bad of ['{}', 'NaN', `''`, 'null']) {
    assert.throws(() => run(seeded(bad, 'bad.js')), (e: unknown) => e instanceof MotionError && e.code === 'MOTION_SCRIPT_INVALID' && /seed/.test(e.message), bad);
  }
});

test('Date is frozen: new Date(), Date() and Date.now() read one instant on every run, and a date the script names is that date', () => {
  const f = file('dates.js', `export default motion('Home', () => {
  console.log(String(Date.now()), String(new Date().getTime()), typeof Date(), String(new Date(86400000).getTime()), String(new Date(2020, 0, 2).getFullYear()), String(new Date() instanceof Date));
});
`);
  const [now, made, called, named, year, isDate] = (logged(run(f))[0] as string).split(' ');
  assert.equal(now, made);
  assert.deepEqual([called, named, year, isDate], ['string', '86400000', '2020', 'true']);
  assert.deepEqual(logged(run(f)), logged(run(f)));
});

test('the Phase 2 identity: a script that draws nothing writes no seed, and the committed example writes what it wrote', () => {
  const doc = run(EXAMPLE_JS);
  assert.ok(!('seed' in motionSource(doc)), 'no draw, no seed');
  assert.equal(JSON.stringify(run(EXAMPLE_JS)), JSON.stringify(doc));
});
