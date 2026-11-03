import { readEntry, CORPUS_DIR } from './test/roundtrip/corpus.ts';
import { mutateEntry } from './test/roundtrip/mutate.ts';
import { NOT_HELD } from './test/roundtrip/mutation-rules.ts';
const stride = Number(process.argv[2] ?? 25);
const tallies = new Map();
const second: Record<string, number> = {};
mutateEntry(readEntry(CORPUS_DIR + '/live-kitchen.json.gz'), tallies, { second, covered: new Set(), stride });
for (const k of ['static', 'static path', 'static plain', 'static remap', 'key v', 'key tangent', 'key t', 'static choice']) {
  const t = (tallies as Map<string, any>).get(k);
  if (t) console.log(k, 'moves', t.moves, 'named', t.named, 'held', t.held, 'lost', t.lost.length, 'unheld', t.unheld, 'wrong', t.wrong.length);
}
const unknown = Object.keys(second).filter((c) => !NOT_HELD.has(c));
console.log('second causes', Object.keys(second).length, 'unknown to NOT_HELD', unknown.length, unknown.slice(0, 12).join(' || '));
