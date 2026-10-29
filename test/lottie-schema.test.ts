// Section 12.1: schema validation of every projection. lottie.project() output for the Phase 0 IR and the four captured
// Figma frames validates against the vendored Lottie specification schema (test/fixtures/lottie-spec), and a broken
// projection does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { FIXTURE, ROOT, run, tempDir } from '../src/cli/test-util.ts';
import type { AeirProject } from '../src/ir/index.ts';
import { project } from '../src/lottie/index.ts';

const schema = JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixtures', 'lottie-spec', 'lottie.schema.json'), 'utf8'));
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
const problems = (v: unknown): string[] => (validate(v) ? [] : (validate.errors ?? []).slice(0, 8).map((e) => `${e.instancePath} ${e.message}`));

test('the Phase 0 projection validates against the Lottie schema; a broken one does not', () => {
  const doc = JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
  const lottie = project(doc, {}).lottie as unknown as Record<string, unknown>;
  assert.deepEqual(problems(lottie), []);
  const broken = structuredClone(lottie);
  broken['fr'] = 0;
  broken['op'] = 'end';
  assert.ok(problems(broken).length > 0, 'the schema is not vacuous');
});

for (const frame of ['root', 'ui-card', 'feature-grid', 'motion']) {
  test(`${frame}: the projection of the imported frame validates against the Lottie schema`, async () => {
    const dir = tempDir('aeb-lschema-');
    const r = await run(['import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', frame), '--source', 'mcp', '-o', 'x.aeir.json'], dir);
    assert.equal(r.code, 0, r.stderr);
    const doc = JSON.parse(readFileSync(path.join(dir, 'x.aeir.json'), 'utf8')) as AeirProject;
    assert.deepEqual(problems(project(doc, {}).lottie), []);
  });
}
