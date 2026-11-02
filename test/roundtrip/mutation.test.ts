// Mutation of the gate on real exports (contract section 4): every leaf of every corpus export, moved past tolerance, is named as exactly that pointer,
// and moved inside it is named by nothing. test/roundtrip/mutate.ts holds the moves and the limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corpus } from './corpus.ts';
import { mutateEntry, type Tallies } from './mutate.ts';

const tallies: Tallies = new Map();
for (const e of corpus()) mutateEntry(e, tallies);

test('every leaf moved past its tolerance is named, exactly', () => {
  const missed = [...tallies].flatMap(([kind, t]) => t.wrong.slice(0, 3).map((w) => ({ kind, ...w })));
  assert.deepEqual(missed, []);
  const past = [...tallies.values()].reduce((n, t) => n + t.past, 0);
  assert.ok(past > 40000, `${past} leaves`);
});

test('every leaf moved inside its tolerance is named by nothing', () => {
  const rows = [...tallies].flatMap(([kind, t]) => t.falseRows.slice(0, 3).map((w) => ({ kind, ...w })));
  assert.deepEqual(rows, []);
  assert.ok([...tallies.values()].reduce((n, t) => n + t.inside, 0) > 15000);
});

test('the kinds the moves cover, and the limits they state', () => {
  for (const kind of ['static', 'static path', 'static text', 'key t', 'key v', 'key v path', 'key interp', 'key flag', 'key speed literal', 'key influence literal', 'key tangent', 'expression', 'group name', 'group enabled', 'identity name', 'identity comment', 'flag parent', 'flag matte', 'flag inPoint', 'flag blend', 'slide', 'source', 'stops', 'human marker', 'own marker', 'untyped', 'comp size', 'comp background']) {
    assert.ok((tallies.get(kind)?.past ?? 0) > 0, kind);
  }
  // a LINEAR or HOLD side and a roving key's time, which AE works out (P3-5), and collapse on a shape or text layer, which reads true whatever is written
  assert.ok((tallies.get('key t')?.limited ?? 0) > 0);
  assert.ok((tallies.get('flag collapse')?.limited ?? 0) > 0);
});
