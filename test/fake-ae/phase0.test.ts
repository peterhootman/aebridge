// The Phase 0 integration of ARCHITECTURE 12.2 and 13: the hand-written IR fixture
// (test/fixtures/ir/phase0.aeir.json) built by src/build into a handoff bundle, run in the fake at the four AE
// versions with the runtime's own aeb-export.jsx --full, and the export compared with the build's
// expected.export.json through the matchName paths of src/ae/typed-map.ts (compare.ts). run.json must validate
// as RunJson and the call log must match its golden. Skipped, with the reason, while src/build is absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareExports } from './compare.ts';
import { runBundle } from './index.ts';
import { callDigest, golden, REPO, validatorFor } from './test-helpers.ts';
import type { ExportDoc } from './types.ts';

const BUILD = path.join(REPO, 'src', 'build', 'index.ts');
const FIXTURE = path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json');
const skip = existsSync(BUILD) ? false : 'src/build is not in this checkout yet: the Phase 0 bundle cannot be built (the tiny bundle tests cover the fake meanwhile)';

for (const version of ['24.0', '24.6', '25.1', '26.5'] as const) {
  test(`Phase 0 fixture built for ${version} runs clean in the fake and exports what the build expects`, { skip }, async () => {
    const { buildAe } = (await import(pathToFileURL(BUILD).href)) as {
      buildAe(doc: unknown, opts: Record<string, unknown>): { dir: string; expected: string };
    };
    const doc = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>;
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-phase0-'));
    try {
      const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'phase0-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBPHASE0FAKEAE0000000000', aeTarget: version });
      const r = runBundle(res.dir, { appVersion: version });
      assert.deepEqual([r.calls.violations, r.calls.internalErrors, r.calls.uncaught], [[], [], []]);
      const expected = JSON.parse(readFileSync(res.expected, 'utf8')) as ExportDoc;
      assert.deepEqual(compareExports(r.export, expected), []);
      // run.json and the export conform to the committed contract schemas, closed objects (src/ir/run.schema.json,
      // src/ir/export.schema.json): a field the runtime writes and the type does not declare fails here
      const runOk = validatorFor('RunJson');
      assert.ok(runOk(r.run), JSON.stringify(runOk.errors, null, 1));
      const expOk = validatorFor('ExportDoc');
      assert.ok(expOk(r.export), JSON.stringify(expOk.errors, null, 1));
      assert.equal(r.run.buildId, '01JBPHASE0FAKEAE0000000000');
      if (version === '26.5') golden('phase0-26.5.calls', callDigest(r.calls));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
}
