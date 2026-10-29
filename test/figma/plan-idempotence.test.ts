// 3.2 idempotence on the four captured MCP frames: planning an imported (planned) document again returns nothing at the
// import, motion and build stages, so Phase 2's motion run cannot add decisions to a real frame. The UI Card's glass
// chip used to get a second helperBundle: its clip precomp had moved the bg and stroke helpers out of the comp, and the
// recomputed helper set (the background blur alone) hashed to a new decision id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../../src/cli/test-util.ts';
import type { AeirProject, PlanOptions } from '../../src/ir/index.ts';
import { applyPlan, planIsolation } from '../../src/plan/index.ts';

const MCP = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp');
const IMPORT_OPTS = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'import', keepEmpty: false, keep: [], rasterScale: 2 } as unknown as PlanOptions;

for (const frame of ['root', 'ui-card', 'feature-grid', 'motion']) {
  test(`${frame}: planning the imported document again is a no-op at every stage`, async () => {
    const dir = tempDir('aeb-idem-');
    const imp = await run(['import', 'figma', path.join(MCP, frame), '--source', 'mcp', '-o', 'x.aeir.json'], dir);
    assert.equal(imp.code, 0, imp.stderr);
    const doc = JSON.parse(readFileSync(path.join(dir, 'x.aeir.json'), 'utf8')) as AeirProject;
    assert.ok(doc.plan.length > 0, 'the import planned');
    for (const stage of ['import', 'motion', 'build'] as const) {
      const again = planIsolation(doc, { ...IMPORT_OPTS, stage });
      assert.deepEqual(again.map((d) => `${d.kind} ${d.target} ${d.reason}`), [], `${frame} at ${stage}`);
    }
    assert.deepEqual(applyPlan(doc, doc.plan), doc, 'replaying the recorded plan changes nothing');
  });
}
