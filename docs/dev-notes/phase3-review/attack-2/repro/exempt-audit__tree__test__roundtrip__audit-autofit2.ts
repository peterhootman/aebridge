// Audit: a human switches a fitted box's auto-fit policy (HEIGHT_CURSOR to each other HEIGHT_* policy), and Claude's next changes the text.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { merge } from '../../src/roundtrip/merge.ts';
import type { PropertyGroup, RawProperty, Layer } from '../../src/ir/types.ts';
for (const policy of ['HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']) {
  const e = readEntry(path.join(CORPUS_DIR, 'live-kitchen.json.gz'));
  const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
  const l = e.export.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Box fit')!;
  const id = l.identity.token.slice(4);
  const tp = l.props.children.find((x) => x.mn === 'ADBE Text Properties') as PropertyGroup;
  const doc = (tp.children.find((x) => x.mn === 'ADBE Text Document') as RawProperty).value as { ae: Record<string, unknown> };
  doc.ae.boxAutoFitPolicy = policy; // the policy alone: what a size change follows is exempt anyway
  const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
  const next = structuredClone(e.snapshot.doc);
  const nl = next.comps.flatMap((c) => c.layers).find((x) => x.id === id) as Layer & { doc: { k: { text: string } } };
  nl.doc.k.text = `${nl.doc.k.text} (next)`;
  const m = merge(e.snapshot.doc, read.doc, next);
  console.log(policy, '| changes', JSON.stringify(read.changes.filter((c) => c.id === id).map((c) => c.pointer)), '| rows', JSON.stringify(read.items.filter((i) => i.at?.startsWith(id) && i.level !== 'info').map((i) => i.code)), '| merge /doc', JSON.stringify(m.doc.merge?.changed[`${id}/doc`]), JSON.stringify(m.items.filter((i) => i.at === `${id}/doc` && i.level !== 'info').map((i) => `${i.level} ${i.code}`)));
}
