// Each rule of the merge has a test that fails without it (section 4 of docs/dev-notes/phase3-contracts.md): this breaks src/roundtrip/merge.ts, one way at
// a time, in a copy of the source, and runs test/roundtrip/merge-rules.test.ts on it. A mutant that passes is a rule nothing holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SOURCE = readFileSync(path.join(ROOT, 'src', 'roundtrip', 'merge.ts'), 'utf8');

interface Mutant {
  name: string;
  edits: [string, string][];
}

const MUTANTS: Mutant[] = [
  {
    name: 'always ae: nothing of next is taken',
    edits: [
      ['    if (!changedNext) {\n      this.entry(t, ap, mp, { ae: true, next: false, result: \'ae\' });', '    if (true) {\n      this.entry(t, ap, mp, { ae: true, next: false, result: \'ae\' });'],
      ['    if (!changedNext) {\n      this.entry(t, ap, mp, { ae: true, next: false, result: \'ae\', ...named });', '    if (true) {\n      this.entry(t, ap, mp, { ae: true, next: false, result: \'ae\', ...named });'],
    ],
  },
  {
    name: 'always next: next wins whatever the human did',
    edits: [
      ['    if (!changedAe) {\n      put(c.holder, c.key, c.n);', '    if (true) {\n      put(c.holder, c.key, c.n);'],
      ['    if (!changedAe) {\n      put(c.holder, c.key, this.fromNext(c));', '    if (true) {\n      put(c.holder, c.key, this.fromNext(c));'],
      ['    if (!changedNext) {\n      this.entry(t, ap, mp, { ae: true, next: false, result: \'ae\', ...named });\n      return;\n    }', '    if (!changedNext) put(c.holder, c.key, this.fromNext(c));'],
    ],
  },
  {
    name: 'keys paired by time, not by ordinal',
    edits: [
      [
        '  const slot: (number | null)[] = [];\n  let j = 0;\n  let spare = ancestor.length - side.length;',
        '  const byTime = ancestor.map((k) => { const at = side.findIndex((s) => s.t === k.t); return at < 0 ? null : at; });\n  if (ancestor.length >= 0) return { slot: byTime, added: side.flatMap((_, at) => (byTime.includes(at) ? [] : [at])) };\n  const slot: (number | null)[] = [];\n  let j = 0;\n  let spare = ancestor.length - side.length;',
      ],
    ],
  },
  {
    name: 'no owner mark on a track whose ae keys differ',
    edits: [['    if (changedAe && keysOf(hv) !== null && keysOf(final) !== null) (final as { owner?: string }).owner = \'human\';\n', '']],
  },
  {
    name: 'a deleted layer re-added: next\'s copy reads as new',
    edits: [['        if (this.byA.has(nl.id) || this.byH.has(nl.id)) return;', '        if (this.byH.has(nl.id)) return;']],
  },
  {
    name: 'a dropped conflict marker',
    edits: [['    layer.markers.push({ t: layer.inPoint, comment: `aeb conflict: ${at}`, params: { kept: result, other: short(other) } });\n', '']],
  },
];

/** A copy of what the rules test imports, with its own src/roundtrip/merge.ts. */
function tree(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-mutant-'));
  cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  mkdirSync(path.join(dir, 'test', 'roundtrip'), { recursive: true });
  mkdirSync(path.join(dir, 'test', 'fixtures', 'ir'), { recursive: true });
  cpSync(path.join(ROOT, 'test', 'roundtrip', 'merge-rules.test.ts'), path.join(dir, 'test', 'roundtrip', 'merge-rules.test.ts'));
  cpSync(path.join(ROOT, 'test', 'fixtures', 'ir', 'phase0.aeir.json'), path.join(dir, 'test', 'fixtures', 'ir', 'phase0.aeir.json'));
  for (const file of ['package.json', 'calibration.json']) cpSync(path.join(ROOT, file), path.join(dir, file));
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
  return dir;
}

function run(dir: string): { failed: boolean; out: string } {
  // a runner under a runner reports to its parent and runs nothing of its own, so the child must not know it has one
  const { NODE_TEST_CONTEXT: _parent, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--test', '--test-reporter=spec', 'test/roundtrip/merge-rules.test.ts'], { cwd: dir, encoding: 'utf8', env });
  return { failed: r.status !== 0, out: `${r.stdout}${r.stderr}` };
}

test('the rules on an unbroken copy pass, or the rest of this file says nothing', { timeout: 300000 }, () => {
  const dir = tree();
  try {
    const r = run(dir);
    assert.equal(r.failed, false, r.out.slice(-2000));
    assert.match(r.out, /tests [1-9]\d/, 'and it ran them');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const mutant of MUTANTS) {
  test(`mutant: ${mutant.name}`, { timeout: 300000 }, () => {
    const dir = tree();
    try {
      let text = SOURCE;
      for (const [from, to] of mutant.edits) {
        assert.ok(text.includes(from), `the mutant no longer applies: ${from}`);
        text = text.replace(from, to);
      }
      writeFileSync(path.join(dir, 'src', 'roundtrip', 'merge.ts'), text);
      const r = run(dir);
      assert.equal(r.failed, true, 'every rule test passed on a broken merge');
      assert.doesNotMatch(r.out, /SyntaxError|ERR_MODULE_NOT_FOUND|TypeScript/, 'it failed on a rule, not on loading');
      assert.match(r.out, /✖/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
