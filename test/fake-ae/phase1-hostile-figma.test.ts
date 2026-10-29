// Section 12.2: the hostile-name corpus through the Figma path (normalize, importFigma, the real planner, build, the
// gates and the fake AE), and the Phase 1 bundles at every 12.2 After Effects version. The captured UI Card dump is
// copied and every node name is replaced from the corpus (quotes and script, path climbing, U+2028 and U+2029, a
// 40 KB name, a lone surrogate, an astral pair); the frame itself gets the line separator. The fake must build every
// layer and export exactly what expected.export.json predicts (names with U+2028 come back as U+FFFD in every field:
// comps, layers, shape groups, footage), and folder names follow 10.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run as cli, tempDir } from '../../src/cli/test-util.ts';
import { runJsonProblems } from '../../src/ae/evidence.ts';
import type { AeirProject } from '../../src/ir/types.ts';
import { compareExports, runBundle } from './index.ts';
import { REPO } from './test-helpers.ts';
import type { ExportDoc } from './types.ts';

const MCP = path.join(REPO, 'test', 'fixtures', 'figma', 'mcp');
const CORPUS = ['"); alert(1); //', '../../x', 'line\u2028sep\u2029par', 'n'.repeat(40 * 1024), 'lone \ud800 surrogate', 'astral \u{1F680} pair', '*/ </script> JSON.parse(x)', 'C:\\Users\\J\u00fcrgen\\x'];

test('hostile Figma names go through import, plan, build and the fake AE byte for byte', async () => {
  const dir = tempDir('aeb-hostile-figma-');
  const dump = path.join(dir, 'dump');
  cpSync(path.join(MCP, 'ui-card'), dump, { recursive: true });
  let i = 0;
  for (const f of readdirSync(dump).filter((n) => /^nodes-\d+\.json$/.test(n))) {
    const file = path.join(dump, f);
    const reply = JSON.parse(readFileSync(file, 'utf8')) as { nodes: { id: string; name: string }[] };
    for (const n of reply.nodes ?? []) n.name = n.id === '6:5' ? 'UI\u2028Card "frame"' : `${CORPUS[i++ % CORPUS.length]} ${n.id}`;
    writeFileSync(file, JSON.stringify(reply));
  }
  const imp = await cli(['import', 'figma', dump, '--source', 'mcp', '-o', 'work/hostile.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const doc = JSON.parse(readFileSync(path.join(dir, 'work', 'hostile.aeir.json'), 'utf8')) as AeirProject;
  assert.equal(doc.comps[0]?.name, 'UI\u2028Card "frame"', 'the IR keeps the name as Figma has it');
  assert.ok(doc.comps.flatMap((c) => c.layers).some((l) => l.name.includes('\ud800')), 'a lone surrogate survives into the IR');
  // 10.1: folder names are never a path
  for (const f of doc.folders ?? []) assert.ok(!/[\\/]/.test(f.name) || !f.name.includes('..'), `folder ${JSON.stringify(f.name)}`);
  const b = await cli(['build', 'ae', 'work/hostile.aeir.json', '-o', 'handoff/hostile-01', '--ae-version', '26.5'], dir);
  assert.equal(b.code, 0, `${b.stdout}${b.stderr}`);
  const bundle = path.join(dir, 'handoff', 'hostile-01');
  for (const f of readdirSync(bundle).filter((n) => n.endsWith('.jsx'))) {
    const text = readFileSync(path.join(bundle, f), 'latin1');
    assert.ok(!/[\u0080-\uffff]/.test(text), `${f} is pure ASCII`);
  }
  const r = runBundle(bundle, { appVersion: '26.5x89' });
  assert.deepEqual(r.calls.violations, []);
  assert.deepEqual(Object.entries(r.run.layers).filter(([, l]) => l.failed).map(([t]) => t), []);
  const expected = JSON.parse(readFileSync(path.join(bundle, 'expected.export.json'), 'utf8')) as ExportDoc;
  assert.deepEqual(compareExports(r.export, expected).slice(0, 10), []);
  assert.equal(r.export.comps[0]?.name, 'UI\ufffdCard "frame"', 'U+2028 comes back as U+FFFD, and expected.export.json predicts it');
  const groups = JSON.stringify(r.export).match(/sep\ufffdpar/g) ?? [];
  assert.ok(groups.length > 1, 'line separators inside nested names (layers, shape groups) are predicted too');
});

// 12.2: the fake runs every bundle at 24.0, 24.6, 25.1 and 26.5. A lower version takes the version-gated paths: no
// styled text runs before 24.3 (TEXT_RUNS_SKIPPED) and conservative mode where no probe results exist.
for (const [app, gated] of [['24.0x46', ['TEXT_RUNS_SKIPPED']], ['24.6x60', []], ['25.1x40', []], ['26.5x89', []]] as const) {
  test(`the UI Card bundle runs at ${app} with valid RunJson, no violation and no failed layer`, async () => {
    const dir = tempDir('aeb-versions-');
    assert.equal((await cli(['import', 'figma', path.join(MCP, 'ui-card'), '--source', 'mcp', '-o', 'ui-card.aeir.json'], dir)).code, 0);
    const b = await cli(['build', 'ae', 'ui-card.aeir.json', '-o', 'handoff/ui-card-01', '--ae-version', '26.5'], dir);
    assert.equal(b.code, 0, b.stderr);
    const r = runBundle(path.join(dir, 'handoff', 'ui-card-01'), { appVersion: app });
    assert.deepEqual(runJsonProblems(r.run), [], `${app}: RunJson`);
    assert.deepEqual(r.calls.violations, [], `${app}: violations`);
    assert.deepEqual(r.calls.internalErrors, [], `${app}: the fake threw`);
    assert.deepEqual(Object.entries(r.run.layers).filter(([, l]) => l.failed).map(([t, l]) => `${t} ${l.failed?.error}`), [], `${app}: failed layers`);
    const codes = new Set(r.run.warnings.map((w) => w.code));
    for (const c of gated) assert.ok(codes.has(c), `${app}: expected ${c}, got ${[...codes].join(', ')}`);
    if (app === '26.5x89') assert.ok(!codes.has('TEXT_RUNS_SKIPPED'), '26.5 builds styled runs');
  });
}
