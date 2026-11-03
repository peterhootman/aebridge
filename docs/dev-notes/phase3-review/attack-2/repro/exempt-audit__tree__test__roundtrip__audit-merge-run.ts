// Audit driver: every NOT_HELD kind of move on the named entries, each notHeld row followed by a merge whose next changes that property.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { mutateEntry, type Tallies } from './mutate-merge.ts';
import { OUTCOMES, FAMILIES } from './audit-probe.ts';

const names = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['live-kitchen'];
const tallies: Tallies = new Map();
const second: Record<string, number> = {};
const t0 = Date.now();
for (const n of names) mutateEntry(readEntry(path.join(CORPUS_DIR, `${n}.json.gz`)), tallies, { second, covered: new Set(), strata: new Map(), stride: 1 });
console.log(`entries ${names.join(', ')}; ${Math.round((Date.now() - t0) / 1000)} s; causes ${Object.keys(second).length}`);
for (const [cause, o] of [...OUTCOMES].sort()) {
  console.log(`${cause}  (n=${o.n})`);
  for (const [v, k] of Object.entries(o.verdicts)) console.log(`    ${String(k).padStart(4)} ${v}\n         e.g. ${o.ex[v]?.slice(0, 330)}`);
}

console.log('OVERWRITE families:');
for (const [f, n] of [...FAMILIES].sort()) console.log(`  ${String(n).padStart(4)} ${f}`);
