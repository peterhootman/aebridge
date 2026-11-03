// Audit: a human moves the boundary between two style runs (one more character bold), text unchanged, and the runs stay a partition.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import type { PropertyGroup, RawProperty } from '../../src/ir/types.ts';

for (const [entry, name] of [['live-ui-card', 'Subtitle Two Runs'], ['live-kitchen', 'Two runs']] as const) {
  for (const shift of [1, -1, 3]) {
    const e = readEntry(path.join(CORPUS_DIR, `${entry}.json.gz`));
    const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
    const l = e.export.comps.flatMap((c) => c.layers).find((x) => x.identity.name === name)!;
    const id = l.identity.token.slice(4);
    const tp = l.props.children.find((x) => x.mn === 'ADBE Text Properties') as PropertyGroup;
    const doc = (tp.children.find((x) => x.mn === 'ADBE Text Document') as RawProperty).value as { runs: { start: number; end: number }[] };
    const r0 = doc.runs[0]!, r1 = doc.runs[1]!;
    if (r0.end + shift <= r0.start || r1.start + shift >= r1.end) continue;
    r0.end += shift;
    r1.start += shift;
    const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
    const mine = read.changes.filter((c) => c.id === id).map((c) => `${c.kind} ${c.pointer}`);
    const rows = read.items.filter((i) => i.at?.startsWith(id)).map((i) => `${i.level} ${i.code} ${i.at}`);
    console.log(`${entry} "${name}" boundary ${shift > 0 ? '+' : ''}${shift}: changes ${JSON.stringify(mine)} rows ${JSON.stringify(rows)}`);
  }
}
