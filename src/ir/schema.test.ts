import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTRACT_SCHEMAS, generateContractSchema, generateSchema, SCHEMA_PATH } from './gen-schema.ts';
import { validate, validateContract, isAeirProject } from './validate.ts';
import { lint } from './lint.ts';
import { loadPhase0 } from './test-util.ts';

test('schema.json is up to date with types.ts (run: node --experimental-strip-types src/ir/gen-schema.ts)', () => {
  const committed = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as unknown;
  assert.deepEqual(committed, generateSchema());
});

test('schema.json is a 2020-12 schema with the BlendMode enum injected', () => {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as { $schema: string; $defs: Record<string, { enum?: string[] }> };
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.ok(schema.$defs.BlendMode?.enum?.includes('NORMAL'));
  assert.ok(schema.$defs.BlendMode?.enum?.includes('SILHOUETE_ALPHA'));
  assert.equal(JSON.stringify(schema).includes('#/definitions/'), false);
});

test('the Phase 0 fixture validates and lints clean', () => {
  const doc = loadPhase0();
  assert.deepEqual(validate(doc), []);
  assert.ok(isAeirProject(doc));
  const items = lint(doc);
  const problems = items.filter((item) => item.level !== 'info');
  assert.deepEqual(problems, []);
  // The two static layers are checked against their Figma boxes; the keyed card is reported unchecked.
  assert.deepEqual(
    items.map((item) => [item.code, item.at]),
    [
      ['AABB_UNCHECKED', '/comps/0/layers/0'],
      ['AABB_UNCHECKED', '/comps/0/layers/1'],
    ],
  );
});

test('validate reports a bad document with the failing path', () => {
  const doc = loadPhase0() as unknown as { comps: { layers: { opacity: unknown; blend: string }[] }[] };
  const layer = doc.comps[0]!.layers[1]!;
  layer.opacity = { keys: [{ t: 0, v: 'loud' }] };
  layer.blend = 'SOFT';
  const items = validate(doc);
  assert.ok(items.every((item) => item.code === 'SCHEMA_INVALID' && item.level === 'error'));
  assert.deepEqual(
    items.map((item) => item.at).sort(),
    ['/comps/0/layers/1/blend', '/comps/0/layers/1/opacity/keys/0/v'],
  );
});

test('validate rejects a wrong layer kind, an unknown property and a missing required field', () => {
  const doc = loadPhase0() as unknown as Record<string, unknown>;
  const comps = doc.comps as { layers: Record<string, unknown>[] }[];
  comps[0]!.layers[0]!.kind = 'camera';
  comps[0]!.layers[2]!.bogus = true;
  delete doc.fonts;
  const at = validate(doc).map((item) => item.at);
  assert.ok(at.includes('/comps/0/layers/0'));
  assert.ok(at.includes('/comps/0/layers/2'));
  assert.ok(at.includes('/'));
});

test('the contract schemas (ExportDoc, RunJson, FigmaScene, AebDump) are committed and current', () => {
  assert.deepEqual(CONTRACT_SCHEMAS.map((c) => c.type), ['ExportDoc', 'RunJson', 'FigmaScene', 'AebDump']);
  for (const c of CONTRACT_SCHEMAS) {
    assert.deepEqual(JSON.parse(readFileSync(c.path, 'utf8')), generateContractSchema(c.type, c.id, c.description), `${c.path} (run: node --experimental-strip-types src/ir/gen-schema.ts)`);
  }
});

test('validateContract: closed RunJson and ExportDoc objects', () => {
  assert.ok(validateContract('RunJson', { nope: 1 }).length > 0);
  assert.ok(validateContract('ExportDoc', { aebExport: 1 }).length > 0);
  assert.match(validateContract('ExportDoc', { aebExport: 1, app: { version: '', os: '', engine: '' }, buildId: null, scope: 'full', channel: 'folders', comps: [], extra: 1 }).join('\n'), /unexpected property "extra"/);
});
