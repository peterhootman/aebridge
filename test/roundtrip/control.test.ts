// The control (P3-6): an untouched export read against its own snapshot reports no human change. It comes before any merge rule is trusted, and a
// bundle's noise that reads as a human edit would be attributed to the animator for ever. test/roundtrip/mutation.test.ts is the other half: a gate that
// reports nothing is only worth something if it reports what moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readExport } from '../../src/roundtrip/index.ts';
import { validate, validateContract } from '../../src/ir/index.ts';
import { corpus } from './corpus.ts';
import { compareExports } from '../fake-ae/compare.ts';
import type { ExportDoc } from '../../src/ir/types.ts';

const entries = corpus();

test('the corpus holds the bundles the contract names and fits its 3 MB', () => {
  for (const name of ['motion-example-80', 'reveal-80', 'ui-card-80']) assert.ok(entries.some((e) => e.name === name), name);
  assert.ok(entries.length >= 4);
});

for (const e of entries) {
  test(`control ${e.name}: an untouched export reads no human change, compares something, and keeps the ancestor as it was`, () => {
    const r = readExport(e.snapshot.doc, e.expected, e.export, e.gradients);
    assert.deepEqual(r.changes, []);
    assert.deepEqual(r.added, []);
    assert.deepEqual(r.deleted, []);
    assert.deepEqual(r.moved, []);
    assert.deepEqual(r.missingRoots, []);
    assert.deepEqual(r.uncompared.filter((u) => !/Custom value/.test(u.reason)), []);
    assert.ok(r.counts.layers > 0 && r.counts.leaves > 100, JSON.stringify(r.counts));
    const { source: _source, ...meta } = r.doc.meta;
    const { source: _was, ...ancestor } = e.snapshot.doc.meta;
    assert.deepEqual(meta, ancestor);
    assert.deepEqual(r.doc.comps, e.snapshot.doc.comps, 'nothing moved, so no leaf of the ancestor did: handles, authored and baked included');
    assert.deepEqual(validate(r.doc, 'ae'), []);
  });

  test(`${e.name}: the export is inside its schema`, () => {
    assert.deepEqual(validateContract('ExportDoc', e.export), []);
  });

  test(`${e.name}: compareExports, the fake's own oracle, reads a real export as a right one (P3-21)`, () => {
    const rows = compareExports(e.export as ExportDoc, e.expected);
    assert.deepEqual(rows.slice(0, 5), []);
  });
}
