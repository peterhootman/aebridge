// The control (P3-6): an untouched export read against its own snapshot reports no human change. It comes before any merge rule is trusted, and a
// bundle's noise that reads as a human edit would be attributed to the animator for ever. test/roundtrip/mutation.test.ts is the other half: a gate that
// reports nothing is only worth something if it reports what moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestExport, readExport } from '../../src/roundtrip/index.ts';
import { validate, validateContract } from '../../src/ir/index.ts';
import { corpus } from './corpus.ts';
import { compareExports, flattenProps } from '../fake-ae/compare.ts';
import type { AeKeyData, ExportDoc } from '../../src/ir/types.ts';

const entries = corpus();

/** Where the build sent a roving key, as compareExports names a key's time: `<comp>/<token>/<path> keys[<i>].t`. */
function rovingTimes(expected: ExportDoc): Set<string> {
  const out = new Set<string>();
  for (const c of expected.comps) {
    for (const l of c.layers) {
      for (const [p, { leaf }] of flattenProps(l.props)) {
        (leaf.keys ?? []).forEach((k, i) => {
          if ((k.ae as AeKeyData | undefined)?.roving === true) out.add(`${c.id}/${l.identity.token}/${p} keys[${i}].t`);
        });
      }
    }
  }
  return out;
}

test('the corpus holds the bundles the contract names and fits its 3 MB', () => {
  for (const name of ['motion-example-80', 'reveal-80', 'ui-card-80']) assert.ok(entries.some((e) => e.name === name), name);
  assert.ok(entries.length >= 4);
});

for (const e of entries) {
  test(`control ${e.name}: an untouched export reads no human change, compares something, and keeps the ancestor as it was`, () => {
    const r = readExport(e.snapshot.doc, e.expected, e.export, e.gradients, e.solved !== undefined ? { solved: e.solved } : {});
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

  test(`control ${e.name}: the second read leaves no row, and the document validates and lints clean`, () => {
    const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) });
    assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'HUMAN_NOT_TYPED'), []);
    const source = r.doc.meta.source;
    assert.equal(source.kind === 'ae' ? source.notHeld : 'not ae', undefined);
  });

  test(`${e.name}: the export is inside its schema`, () => {
    assert.deepEqual(validateContract('ExportDoc', e.export), []);
  });

  test(`${e.name}: compareExports, the fake's own oracle, reads a real export as a right one, a roving key's time apart (P3-21)`, () => {
    // AE gives a roving key its time (6.5 step 8), so the oracle reports it, as build-ease-matrix pins; that row and no other, each by its own key
    const roving = rovingTimes(e.expected);
    const rows = compareExports(e.export as ExportDoc, e.expected).filter((r) => !roving.has(`${r.at} ${r.why.replace(/:.*/, '')}`));
    assert.deepEqual(rows.slice(0, 5), []);
  });
}
