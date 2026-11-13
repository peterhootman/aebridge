// Each rule of the merge has a test that fails without it (section 4 of docs/dev-notes/phase3-contracts.md): this breaks src/roundtrip/merge.ts, one way at
// a time, in a copy of the source, and runs test/roundtrip/merge-rules.test.ts on it. A mutant that passes is a rule nothing holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const MERGE = path.join('src', 'roundtrip', 'merge.ts');

interface Mutant {
  name: string;
  edits: [string, string][];
  file?: string; // what it breaks, from the root, where a rule of the merge stands in another file (matchPath moved to typed-map.ts with the update plan); merge.ts by default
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
  // group E of attack-2 (docs/dev-notes/phase3-review/attack-2/sabotages.json), each of which passed every test before its row in merge-rules.test.ts, and the near variants triage named
  { name: 'E-align-spare-zero: a key moved to its neighbour\'s value reads as a deletion', edits: [['    if (spare > 0 && next !== undefined', '    if (spare >= 0 && next !== undefined']] },
  { name: 'E-align-spare-zero, near: a deletion of one key is never read', edits: [['    if (spare > 0 && next !== undefined', '    if (spare > 1 && next !== undefined']] },
  { name: 'E-align-spare-zero, near: a key that holds its own value reads as a deletion', edits: [['!sameIr((ancestor[i] as Key).v, got.v) && ', '']] },
  { name: 'E-baked-ancestor-not-atom: a bake on the ancestor alone is merged per key', edits: [['const merged = baked(c.a) || baked(c.h) || baked(c.n) ? null', 'const merged = baked(c.h) || baked(c.n) ? null']] },
  { name: 'E-raw-effect-path-index: a raw effect\'s live path one effect up', file: path.join('src', 'ae', 'typed-map.ts'), edits: [['`${fx.matchName}:${Number((raw as RegExpExecArray)[1]) + 1}`', '`${fx.matchName}:${Number((raw as RegExpExecArray)[1])}`']] },
  { name: 'E-separated-guard-one-way: a human\'s separated keys meet only next\'s separation', edits: [['    if (isSeparated(c.h) !== isSeparated(c.n)) {', '    if (!isSeparated(c.h) && isSeparated(c.n)) {']] },
  { name: 'E-separated-guard-one-way, mirror: next\'s separation goes unsaid', edits: [['    if (isSeparated(c.h) !== isSeparated(c.n)) {', '    if (isSeparated(c.h) && !isSeparated(c.n)) {']] },
  { name: 'E-comp-fields-no-fps: a rate change is no comp setting', edits: [["const COMP_FIELDS = ['name', 'folder', 'width', 'height', 'fps', 'durationFrames',", "const COMP_FIELDS = ['name', 'folder', 'width', 'height', 'durationFrames',"]] },
  { name: 'alsoFound 3: a comp\'s folder is no comp setting', edits: [["const COMP_FIELDS = ['name', 'folder', 'width',", "const COMP_FIELDS = ['name', 'width',"]] },
  { name: 'E-markers-added-twice: a marker both sides added is added again', edits: [['    const added = n.filter((m) => !aSet.has(key(m, pn)) && !hSet.has(key(m, pn)));', '    const added = n.filter((m) => !aSet.has(key(m, pn)));']] },
  { name: 'E-markers-added-twice, near: a marker the human deleted comes back from next', edits: [['    const added = n.filter((m) => !aSet.has(key(m, pn)) && !hSet.has(key(m, pn)));', '    const added = n.filter((m) => !hSet.has(key(m, pn)));']] },
  { name: 'E-carried-speed-inverted: next\'s speeds on a stretched layer scaled the wrong way', edits: [['    if (k.ae !== undefined && f !== 1) out.ae = scaledAe(k.ae, f);', '    if (k.ae !== undefined && f !== 1) out.ae = scaledAe(k.ae, 1 / f);']] },
  { name: 'E-unparent-no-op: taking a parent off writes nothing', edits: [["if (ap === '/parent') return value === undefined || ", "if (ap === '/parent') return "]] },
  // the rules this stage added (P3-30, P3-41, section 6)
  { name: 'alsoFound 1: both sides separated over a joint ancestor are one static', edits: [['    if (isSeparated(c.h) && isSeparated(c.n)) {\n      this.axes(c);\n      return;\n    }\n', '']] },
  { name: 'a notHeld row on a text document locks it whole, whatever it names', edits: [['if (lock === null || !this.membersApart(c, lock)) this.heldInAe(c);', 'this.heldInAe(c);']] },
  { name: 'Auto Leading locks nothing', edits: [["if (m === 'autoLeading') locked.add('leading');", "if (m === 'autoLeading') continue;"]] },
  { name: '--prefer and --resolve never flip what the document cannot hold', edits: [["    if (this.preferAt(c) === 'next') {\n      const other = c.h;\n      put(c.holder, c.key, this.fromNext(c));\n      this.conflict(c, 'next', other, 'MERGE_CONFLICT', `\"${c.t.h.layer.name}\" ${c.ap}: a human changed this in a way", "    if (false) {\n      const other = c.h;\n      put(c.holder, c.key, this.fromNext(c));\n      this.conflict(c, 'next', other, 'MERGE_CONFLICT', `\"${c.t.h.layer.name}\" ${c.ap}: a human changed this in a way"]] },
  { name: '--resolve answers nothing', edits: [['    const answer = this.opts.resolve?.[at];\n    if (answer === undefined) return this.opts.prefer;', '    const answer = undefined as \'ae\' | \'next\' | undefined;\n    if (answer === undefined) return this.opts.prefer;']] },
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
      const file = mutant.file ?? MERGE;
      let text = readFileSync(path.join(ROOT, file), 'utf8');
      for (const [from, to] of mutant.edits) {
        assert.ok(text.includes(from), `the mutant no longer applies: ${from}`);
        text = text.replace(from, to);
      }
      writeFileSync(path.join(dir, file), text);
      const r = run(dir);
      assert.equal(r.failed, true, 'every rule test passed on a broken merge');
      assert.doesNotMatch(r.out, /SyntaxError|ERR_MODULE_NOT_FOUND|TypeScript/, 'it failed on a rule, not on loading');
      assert.match(r.out, /✖/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
