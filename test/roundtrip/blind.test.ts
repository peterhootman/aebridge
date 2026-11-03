// Blind flips (P3-43) on each `npm test`: test/roundtrip/blind.ts walks every scalar of an export knowing nothing of the code, blind-rules.ts holds its literal tables and the exempt list with a reason
// each, and this runs the first flip of every field of every entry and every STRIDE-th after it. The run of every flip is test/roundtrip/blind-full.ts, the gate a phase runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXPORT_DEFAULTS } from '../../src/ae/export-defaults.ts';
import { runBlind, type BlindResult } from './blind.ts';
import { BLIND_ENTRIES, blindEntries, EXEMPT, exemptOf, RULES } from './blind-rules.ts';

const STRIDE = 60;

const seen = new Map<string, number>();
const results: [string, BlindResult][] = blindEntries().map((e) => [
  e.name,
  runBlind(e, RULES, exemptOf, 1, 0, (f) => {
    const n = seen.get(f.field) ?? 0;
    seen.set(f.field, n + 1);
    return n % STRIDE === 0;
  }),
]);

test('every flip of a field the ingest owes an account for is accounted on its own layer, on every blind entry', () => {
  assert.deepEqual(results.flatMap(([name, r]) => [...r.misses, ...r.threw].map((m) => ({ name, ...m }))).slice(0, 10), []);
  assert.deepEqual(results.map(([name]) => name), BLIND_ENTRIES);
  assert.ok(results.reduce((n, [, r]) => n + r.accounted, 0) > 400, `${results.reduce((n, [, r]) => n + r.accounted, 0)} accounted`);
});

test('the off table is every field of export-defaults.ts, each set off its default', () => {
  for (const [table, of] of [['layer', 'layer'], ['comp', 'comp'], ['marker', 'marker'], ['mask', 'mask'], ['document', 'text'], ['run', 'run']] as const) {
    const off = RULES.off[table], defaults = EXPORT_DEFAULTS[of] as Record<string, unknown>;
    assert.deepEqual(Object.keys(off).sort(), Object.keys(defaults).sort(), table);
    for (const [k, v] of Object.entries(off)) assert.notDeepEqual(v, defaults[k], `${table}.${k}`);
  }
});

test('every exemption says why in one line', () => {
  for (const [field, why] of Object.entries(EXEMPT)) assert.ok(why.length > 12 && !why.includes('\n'), field);
});
