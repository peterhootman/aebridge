// One sabotage, committed (contract [9]): a copy of the read side whose overlay compares every leaf and writes none of them, which the harness must fail. The copy is the tree's own src and
// test/roundtrip with one line taken out, and it runs one entry's moves at a stride, so the cost stays a few seconds. A harness that passes this copy is the 51,983-of-51,983 failure again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const WRITE = 'held.parent[held.key] = this.animated(row, a, held.value, pointer as string, w, e);';

test('an overlay that does not write fails the harness, on the document and not on the rows', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-sabotage-'));
  try {
    cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
    cpSync(path.join(ROOT, 'test', 'roundtrip'), path.join(dir, 'test', 'roundtrip'), { recursive: true });
    for (const x of ['node_modules', 'calibration.json', 'package.json', 'probes', 'fonts', 'runtime']) symlinkSync(path.join(ROOT, x), path.join(dir, x));
    symlinkSync(path.join(ROOT, 'test', 'fixtures'), path.join(dir, 'test', 'fixtures'));
    const overlay = path.join(dir, 'src', 'roundtrip', 'overlay.ts');
    const text = readFileSync(overlay, 'utf8');
    assert.equal(text.split(WRITE).length, 2, 'the one write of a leaf stands where this test takes it out');
    writeFileSync(overlay, text.replace(WRITE, 'void held;'));
    const probe = path.join(dir, 'probe.ts');
    writeFileSync(probe, `import { readEntry, CORPUS_DIR } from './test/roundtrip/corpus.ts';
import { mutateEntry, verdictOf } from './test/roundtrip/mutate.ts';
const tallies = new Map();
mutateEntry(readEntry(CORPUS_DIR + '/live-kitchen.json.gz'), tallies, { second: {}, covered: new Set(), stride: 25 });
const v = verdictOf(tallies);
console.log(JSON.stringify({ moves: v.moves, wrong: v.wrong.length, lost: v.lost.length }));
`);
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', probe], { encoding: 'utf8', cwd: dir });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const v = JSON.parse(run.stdout.trim().split('\n').at(-1) as string) as { moves: number; wrong: number; lost: number };
    assert.ok(v.moves > 100, `${v.moves} moves`);
    assert.ok(v.lost > 20, `${v.lost} moves the document does not hold`);
    assert.ok(v.wrong * 10 < v.lost, `${v.wrong} rows wrong against ${v.lost} lost: the rows still name nearly every move, so a read of the rows alone would pass this copy`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
