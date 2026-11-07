// align() alone (P3-9, P3-29, P3-42): what holds of a pairing for any lists and any distances, on seeded cases, and the cases a defect of its passes was found on. Items are as a build
// and AE hold them: a kind is named on both sides (a shape item, an effect, a mask), or has no name a build gives and a name AE gives (a selector). No build makes a list that mixes
// named and unnamed items of one matchName, so the cases do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { align, type Named } from '../../src/roundtrip/align.ts';

const RUNS = 4000;
const rng = (seed: number) => (): number => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const table = (rows: number[][]) => (i: number, j: number): number => (rows[i] as number[])[j] as number;

interface Case {
  expected: Named[];
  actual: Named[];
  d: number[][];
}

function caseOf(seed: number): Case {
  const r = rng(seed * 7919);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const item = (side: 'e' | 'a') => (): Named => {
    const mn = pick(['F', 'F', 'G', 'U']);
    if (mn === 'U' && side === 'e') return { mn };
    return { mn, name: pick(['A', 'B', 'C', 'F 1']) };
  };
  const expected = Array.from({ length: 1 + Math.floor(r() * 4) }, item('e'));
  const actual = Array.from({ length: 1 + Math.floor(r() * 4) }, item('a'));
  // small integers, so ties are common
  return { expected, actual, d: expected.map(() => actual.map(() => Math.floor(r() * 3))) };
}

/** Every property a pairing holds, as the reasons it fails. */
function broken({ expected, actual, d }: Case): string[] {
  const apart = table(d);
  const out = align(expected, actual, apart);
  const why: string[] = [];
  const is = out.pairs.map(([i]) => i), js = out.pairs.map(([, j]) => j);
  // (1) a matching: each index once, added and removed exactly the rest, one matchName to a pair
  if (new Set(is).size !== is.length || new Set(js).size !== js.length) why.push('an index paired twice');
  if (out.removed.some((i) => is.includes(i)) || is.length + out.removed.length !== expected.length) why.push('removed is not the rest of expected');
  if (out.added.some((j) => js.includes(j)) || js.length + out.added.length !== actual.length) why.push('added is not the rest of actual');
  if (out.pairs.some(([i, j]) => expected[i]?.mn !== actual[j]?.mn)) why.push('a pair of two matchNames');
  // (2) pairs in expected order
  if (is.some((i, k) => k > 0 && i < (is[k - 1] as number))) why.push('pairs out of expected order');
  // (3) two pairs of one matchName and one expected name cross only where crossing costs strictly less than the two in order: the swap pass's fixed point, whatever order it met them in
  for (const [i1, j1] of out.pairs) {
    for (const [i2, j2] of out.pairs) {
      if (!(i1 < i2 && j1 > j2) || expected[i1]?.mn !== expected[i2]?.mn || expected[i1]?.name !== expected[i2]?.name) continue;
      if (apart(i1, j2) + apart(i2, j1) <= apart(i1, j1) + apart(i2, j2)) why.push(`[${i1},${j1}] and [${i2},${j2}] cross, and in order they cost no more`);
    }
  }
  // (4) a name exactly one item of its matchName holds on each side pairs those two, whatever the distances
  for (const [i, e] of expected.entries()) {
    if (e.name === undefined || expected.filter((x) => x.mn === e.mn && x.name === e.name).length !== 1) continue;
    const theirs = actual.flatMap((a, j) => (a.mn === e.mn && a.name === e.name ? [j] : []));
    if (theirs.length === 1 && !out.pairs.some(([x, y]) => x === i && y === theirs[0])) why.push(`"${e.name}" at ${i} is not paired with the one "${e.name}" AE holds, at ${theirs[0]}`);
  }
  return why;
}

test(`align holds its four properties on ${RUNS} seeded cases of 1 to 4 items a side, with ties common`, () => {
  const bad: string[] = [];
  let named = 0;
  let crossed = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const c = caseOf(seed);
    const why = broken(c);
    if (why.length > 0) bad.push(`seed ${seed} ${JSON.stringify(c)}: ${why.join('; ')}`);
    if (c.expected.some((e) => e.name !== undefined && c.actual.filter((a) => a.mn === e.mn && a.name === e.name).length === 1)) named++;
    const out = align(c.expected, c.actual, table(c.d));
    if (out.pairs.some(([i1, j1]) => out.pairs.some(([i2, j2]) => i1 < i2 && j1 > j2))) crossed++;
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} of ${RUNS} broken`);
  // the cases reach what they test: names held on both sides, and pairings that cross (a reorder)
  assert.ok(named > 1000, `${named} cases with a name held on both sides`);
  assert.ok(crossed > 100, `${crossed} cases that read a reorder`);
});

test('align: two like unnamed items AE named, the second nearer its own: no reorder is read where the pairs in order cost no more (A-align-unsorted-swap)', () => {
  // the pass assigns (1,1) at 0 first, then (0,0) at 2: a crossing check that took the pairs in that order would swap them into a crossing
  assert.deepEqual(align([{ mn: 'F' }, { mn: 'F' }], [{ mn: 'F', name: 'F 1' }, { mn: 'F', name: 'F 2' }], table([[2, 1], [1, 0]])).pairs, [[0, 0], [1, 1]]);
  assert.deepEqual(align([{ mn: 'E' }, { mn: 'E' }], [{ mn: 'E' }, { mn: 'E' }], table([[2, 1], [1, 0]])).pairs, [[0, 0], [1, 1]], 'and two effects with no name on either side');
  assert.deepEqual(align([{ mn: 'F' }, { mn: 'F' }, { mn: 'F' }], [{ mn: 'F', name: 'a' }, { mn: 'F', name: 'b' }, { mn: 'F', name: 'c' }], table([[3, 9, 9], [9, 2, 9], [9, 9, 0]])).pairs, [[0, 0], [1, 1], [2, 2]], 'and three');
});

test('align: two like items reordered by a human keep their names, whatever the distances say of a swap back (A-align-swap-any-name)', () => {
  const ab = [{ mn: 'F', name: 'A' }, { mn: 'F', name: 'B' }], ba = [{ mn: 'F', name: 'B' }, { mn: 'F', name: 'A' }];
  assert.deepEqual(align(ab, ba, () => 0).pairs, [[0, 1], [1, 0]], 'at no cost either way');
  assert.deepEqual(align(ab, ba, table([[1, 2], [2, 3]])).pairs, [[0, 1], [1, 0]], 'at the same cost both ways, which differ by their names alone');
  assert.deepEqual(align(ab, ba, table([[0, 5], [5, 0]])).pairs, [[0, 1], [1, 0]], 'where the swap back is far cheaper');
  assert.deepEqual(align(ab, ba).pairs, [[0, 1], [1, 0]], 'and with no distances');
});
