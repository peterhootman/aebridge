// dist/THIRD_PARTY_LICENSES.txt travels with a clone, so it has to name every package dist/aeb.cjs holds, the transitive ones too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const DIST = path.resolve(import.meta.dirname, '..', 'dist');

test('every package the bundle holds has its license text in the roll-up', () => {
  const bundle = readFileSync(path.join(DIST, 'aeb.cjs'), 'utf8');
  const rollup = readFileSync(path.join(DIST, 'THIRD_PARTY_LICENSES.txt'), 'utf8');
  const held = new Set([...bundle.matchAll(/^\/\/ node_modules\/((?:@[^/\n]+\/)?[^/\n]+)/gm)].map((m) => m[1] as string));
  assert.ok(held.size > 20, `${held.size} packages`);
  const listed = new Set([...rollup.matchAll(/^==== ((?:@[^/]+\/)?[^@]+)@/gm)].map((m) => m[1] as string));
  assert.deepEqual([...held].filter((p) => !listed.has(p)), []);
  assert.doesNotMatch(rollup, /license file not found/);
  assert.match(rollup.slice(rollup.indexOf('==== fontkit@')), /^==== fontkit@[^\n]*\nMIT License[^\n]*\n\nCopyright \(c\) Devon Govett/);
});
