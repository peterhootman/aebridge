// Audit: a human adds a dash to a stroke that had none: what AE adds reads at its defaults.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { lookup } from '../../src/ae/matchnames.ts';
import type { PropertyGroup, RawProperty } from '../../src/ir/types.ts';
const name = process.argv[2] ?? 'live-kitchen';
const e = readEntry(path.join(CORPUS_DIR, `${name}.json.gz`));
const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);
const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
let dashes: PropertyGroup | undefined, who = '';
const seen: string[] = [];
const walk = (g: PropertyGroup, lname: string): void => {
  for (const c of g.children) if (isGroup(c)) {
    if (c.mn === 'ADBE Vector Stroke Dashes') { seen.push(`${lname}: ${c.children.map((x) => `${x.mn}=${JSON.stringify((x as RawProperty).value)}`).join(', ') || '(empty)'}`); if (!dashes && c.children.length === 0) { dashes = c; who = lname; } }
    walk(c, lname);
  }
};
for (const c of e.export.comps) for (const l of c.layers) walk(l.props, l.identity.name);
console.log(seen.slice(0, 8).join('\n'));
console.log('defaults: dash', JSON.stringify(lookup('ADBE Vector Stroke Dash 1')?.default), 'gap', JSON.stringify(lookup('ADBE Vector Stroke Gap 1')?.default), 'offset', JSON.stringify(lookup('ADBE Vector Stroke Offset')?.default));
if (!dashes) process.exit(0);
// what the + button adds, at AE's own values (a Dash and the Offset)
dashes.children.push({ mn: 'ADBE Vector Stroke Dash 1', type: 'OneD', value: lookup('ADBE Vector Stroke Dash 1')?.default } as RawProperty, { mn: 'ADBE Vector Stroke Offset', type: 'OneD', value: 0 } as RawProperty);
const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
console.log('stroke on', who, ': changes', read.changes.length, read.changes.map((c) => `${c.id} ${c.pointer}`), 'rows', read.items.filter((i) => i.level !== 'info').map((i) => i.code));
