// Audit: a human sets a selector's Index Start (units Index), Claude's next keys text.range.start: where the op would write.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { merge } from '../../src/roundtrip/merge.ts';
import type { PropertyGroup, RawProperty, Layer } from '../../src/ir/types.ts';
const e = readEntry(path.join(CORPUS_DIR, 'live-kitchen.json.gz'));
const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
const l = e.export.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Animated')!;
const id = l.identity.token.slice(4);
const find = (g: PropertyGroup, mn: string): PropertyGroup | RawProperty | undefined => { for (const c of g.children) { if (c.mn === mn) return c; if (Array.isArray((c as PropertyGroup).children)) { const r = find(c as PropertyGroup, mn); if (r) return r; } } return undefined; };
const units = find(l.props, 'ADBE Text Range Units') as RawProperty | undefined;
const idxStart = find(l.props, 'ADBE Text Index Start') as RawProperty;
console.log('units', units?.value, 'index start', idxStart.value, 'percent start keyed', (find(l.props, 'ADBE Text Percent Start') as RawProperty).keys?.length);
if (units) units.value = 2; // Index
idxStart.value = 3;
const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
console.log('changes', JSON.stringify(read.changes.filter((c) => c.id === id).map((c) => `${c.kind} ${c.pointer}`)), 'rows', JSON.stringify(read.items.filter((i) => i.at?.startsWith(id) && i.level !== 'info').map((i) => `${i.code} ${i.at}`)));
const next = structuredClone(e.snapshot.doc);
const nl = next.comps.flatMap((c) => c.layers).find((x) => x.id === id) as Layer & { animators: { selectors: { start: { keys?: { t: number; v: number }[] } }[] }[] };
const s = nl.animators[0]!.selectors[0]!;
if (s.start.keys) s.start.keys = s.start.keys.map((k) => ({ ...k, t: k.t + 5 }));
const m = merge(e.snapshot.doc, read.doc, next);
console.log('merge start', JSON.stringify(m.doc.merge?.changed[`${id}/animators/0/selectors/0/start`]), JSON.stringify(m.items.filter((i) => i.at?.startsWith(`${id}/animators`) && i.level !== 'info').map((i) => `${i.level} ${i.code} ${i.at}`)));
