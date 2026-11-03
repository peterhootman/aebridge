// Audit: a human switches a fitted box from one auto-fit policy to another, which AE sizes differently.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import type { PropertyGroup, RawProperty } from '../../src/ir/types.ts';
const e = readEntry(path.join(CORPUS_DIR, 'live-kitchen.json.gz'));
const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
const l = e.export.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Box fit')!;
const tp = l.props.children.find((x) => x.mn === 'ADBE Text Properties') as PropertyGroup;
const doc = (tp.children.find((x) => x.mn === 'ADBE Text Document') as RawProperty).value as { box: { size: number[]; vAlign: string; autoFit: string }; ae: Record<string, unknown> };
console.log('Box fit as AE holds it:', JSON.stringify(doc.box), doc.ae.boxAutoFitPolicy, doc.ae.boxVerticalAlignment);
doc.ae.boxAutoFitPolicy = 'HEIGHT_PRECISE_BOUNDS';
doc.box.size = [doc.box.size[0] as number, (doc.box.size[1] as number) - 7];

const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
console.log('changes on Box fit:', read.changes.filter((c) => c.id === l.identity.token.slice(4)).map((c) => `${c.pointer} ${c.kind}`));
