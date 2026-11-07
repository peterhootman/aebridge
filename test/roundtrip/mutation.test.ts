// The mutation of the read side on real exports (P3-30, P3-43, contract section 4): test/roundtrip/mutate.ts holds the moves, the measured literals and the limits, and mutation-rules.ts what they
// are held to. This runs every move of the kitchen fixture, which holds every kind and every cause the second read leaves, and on the other entries each stratum's first move and every
// STRIDE-th after it. A stratum is a move's kind, the leaf it names (its whole path where the IR has no field for it), whether it stands in a second item, and its place: the layer's stretch,
// size and sign, the comp's rate and the kind of layer, or a comp shown by a layer apart from one none shows. So every kind, family, leaf, second item, stretch, rate and kind of layer the
// corpus holds moves on each `npm test`: about 9,200 moves in about 16 s. A run of all of them is test/roundtrip/harness-gate.ts, the gate a phase runs (66,329 layer moves and the document's
// at the audit's count): what it adds is each stratum's moves past its first, the same kind on the same leaf at the same place, which differ only in the value they start from and the item
// or key they stand in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corpus } from './corpus.ts';
import type { CorpusEntry } from './corpus.ts';
import { mutateEntry, TYPED_GROUPS, verdictOf, type Tallies } from './mutate.ts';
import { KINDS, NOT_HELD, UNHELD } from './mutation-rules.ts';

const STRIDE = 40;

const tallies: Tallies = new Map();
const second: Record<string, number> = {};
const covered = new Set<string>();
const strata = new Map<string, number>();
const entries: CorpusEntry[] = corpus();
// the kitchen holds every kind and every cause by design, so it runs whole, and the rest at the stride
for (const e of entries) mutateEntry(e, tallies, { second, covered, strata, stride: e.name === 'live-kitchen' ? 1 : STRIDE });
const v = verdictOf(tallies);

test('every move is named, exactly', () => {
  assert.deepEqual(v.wrong, []);
  assert.ok(v.moves > 8000, `${v.moves} moves`);
});

test('the same moves with no record of AE\'s ids read the same', () => {
  assert.deepEqual(v.unrecorded, []);
});

test('the document holds every move, through the build, by a measure of its own', () => {
  assert.deepEqual(v.lost, []);
  assert.ok(v.held > 7000, `${v.held} held`);
});

test('every move leaves a document that validates and lints clean: no error, and no INGEST_LINT', () => {
  assert.deepEqual(v.invalid, []);
});

test('a move inside the measured noise is named by nothing', () => {
  assert.deepEqual(v.falseRows, []);
  assert.ok([...tallies.values()].reduce((n, t) => n + t.inside, 0) > 1000);
});

test('the second read leaves what the IR truly cannot hold, all of it and nothing else', () => {
  assert.deepEqual(Object.keys(second).filter((cause) => !NOT_HELD.has(cause)), [], 'a cause nobody named');
  assert.deepEqual([...NOT_HELD].filter((cause) => second[cause] === undefined), [], 'a known cause did not read: a filter dropped it, or its move went');
});

test('every kind of move ran, and a kind held to its row alone says why', () => {
  assert.deepEqual(KINDS.filter((k) => (tallies.get(k)?.moves ?? 0) === 0), []);
  assert.deepEqual([...tallies].filter(([kind, t]) => t.unheld > 0 && !UNHELD.has(kind)).map(([kind]) => kind), []);
  // a roving key's time and a LINEAR side, which AE works out (P3-5), and collapse on a shape or text layer, which reads true whatever is written
  assert.ok((tallies.get('key t')?.limited ?? 0) > 0);
  assert.ok((tallies.get('flag collapse')?.limited ?? 0) > 0);
});

test('every kind typed-map types has a move: a group or effect that went from the corpus fails here', () => {
  assert.deepEqual(TYPED_GROUPS.filter((g) => !covered.has(g)), []);
});

test('the reorder of every list is required, the second item of each moved', () => {
  for (const list of ['ADBE Root Vectors Group', 'ADBE Vectors Group', 'ADBE Effect Parade', 'ADBE Mask Parade', 'ADBE Text Animators', 'ADBE Text Selectors']) {
    for (const kind of ['delete', 'insert', 'insert keyed', 'reorder']) assert.ok((tallies.get(`${kind} ${list}`)?.moves ?? 0) > 0, `${kind} ${list}`);
  }
  for (const seg of ['ADBE Mask Shape', 'ADBE Drop Shadow-0004', 'ADBE Text Percent End', 'ADBE Text Opacity']) assert.ok(covered.has(seg), seg);
  assert.ok([...strata.keys()].some((k) => /\|ADBE Mask Shape\|2\|/.test(k)), 'a leaf of a second mask');
  assert.ok([...strata.keys()].some((k) => /\|ADBE Text Opacity\|2\|/.test(k)), 'a leaf of a second animator');
  assert.ok([...strata.keys()].some((k) => /\|-\d+\|\d[\d.]*\|[a-z]+$/.test(k)), 'a move on a layer that runs backwards');
});

test('every stretch, every rate and every kind of layer the corpus holds moves its leaves, its keys and their times on each npm test (loosen audit, mutation.test.ts:11)', () => {
  // the places, by the corpus's own layers as AE exported them (133 reads 133.000004291534): a stretch with its size, a comp's rate and the kind of layer, of each layer a build wrote
  const places = new Set<string>();
  const keyed = new Set<string>();
  for (const e of entries) {
    for (const c of e.export.comps) {
      const built = new Set(e.expected.comps.find((x) => x.id === c.id)?.layers.map((l) => l.identity.token) ?? []);
      for (const l of c.layers.filter((x) => built.has(x.identity.token))) {
        const place = `${l.flags.stretch}|${e.expected.comps.find((x) => x.id === c.id)?.settings.fps}|${l.source?.kind ?? 'none'}`;
        places.add(place);
        if (JSON.stringify(l.props).includes('"keys":[{')) keyed.add(place);
      }
    }
  }
  const ran = new Set([...strata.keys()].map((k) => k.split('|').slice(3).join('|')));
  assert.deepEqual([...places].filter((p) => !ran.has(p)), [], 'a place no move ran at');
  // a key's time is a rule of each stretch (L-47) and of each rate: each place that holds keys moved one, where before a sign stood for every stretch of it
  const timed = new Set([...strata.keys()].filter((k) => k.startsWith('key t|')).map((k) => k.split('|').slice(3).join('|')));
  assert.deepEqual([...keyed].filter((p) => !timed.has(p)), [], 'a place with keys whose key times did not move');
  for (const stretch of [-200, -100, 50, 75, 133, 150, 200, 730]) assert.ok([...timed].some((p) => Math.round(Number(p.split('|')[0])) === stretch), `key t at stretch ${stretch}`);
  for (const fps of [24, 30]) assert.ok([...ran].some((p) => p.split('|')[1] === String(fps)), `a move at ${fps} fps`);
});
