// Audit: a human widens a text box (a notHeld /doc row), and next changes only the text's content; with and without --prefer next.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { merge } from '../../src/roundtrip/merge.ts';
import type { PropertyGroup, RawProperty, Layer, TextLayer } from '../../src/ir/types.ts';
const e = readEntry(path.join(CORPUS_DIR, 'live-kitchen.json.gz'));
const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
const which = process.argv[2] ?? 'box';
const name = which === 'leading' ? 'Stroked' : 'Box top';
const l = e.export.comps.flatMap((c) => c.layers).find((x) => x.identity.name === name)!;
const id = l.identity.token.slice(4);
const tp = l.props.children.find((x) => x.mn === 'ADBE Text Properties') as PropertyGroup;
const doc = (tp.children.find((x) => x.mn === 'ADBE Text Document') as RawProperty).value as { box?: { size: number[] }; ae: Record<string, unknown>; text: string };
if (which === 'leading') doc.ae.autoLeading = true;
else doc.box!.size = [(doc.box!.size[0] as number) + 40, doc.box!.size[1] as number];
const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
console.log('notHeld on', name, JSON.stringify(((read.doc.meta.source as { notHeld?: { id: string; pointer: string }[] }).notHeld ?? []).filter((r) => r.id === id)));
const next = structuredClone(e.snapshot.doc);
const nl = next.comps.flatMap((c) => c.layers).find((x) => x.id === id) as TextLayer;
const k = (nl.doc as { k: { text: string } }).k;
k.text = k.text + ' (new copy)';
for (const prefer of [undefined, 'next'] as const) {
  const m = merge(e.snapshot.doc, read.doc, next, prefer ? { prefer } : {});
  console.log('prefer', prefer ?? '(default)', 'changed /doc:', JSON.stringify(m.doc.merge?.changed[`${id}/doc`]), m.items.filter((i) => i.at === `${id}/doc` && i.level === 'conflict').map((i) => i.code));
}
