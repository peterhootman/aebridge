// Audit: a human's blend mode on a typed layer style the build left unwritten, then a next that sets the style's IR blend.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { merge } from '../../src/roundtrip/merge.ts';
import type { PropertyGroup, RawProperty, Layer, LayerStyle } from '../../src/ir/types.ts';
const e = readEntry(path.join(CORPUS_DIR, 'live-kitchen.json.gz'));
const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);
const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
const l = e.export.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Styled')!;
const id = l.identity.token.slice(4);
const styles = l.props.children.find((x) => x.mn === 'ADBE Layer Styles') as PropertyGroup;
const ds = styles.children.find((x) => x.mn === 'dropShadow/enabled') as PropertyGroup;
const mode = ds.children.find((x) => x.mn === 'dropShadow/mode2') as RawProperty;
console.log('Styled', id, 'drop shadow mode2 in AE', mode.value, 'IR styles', JSON.stringify(e.snapshot.doc.comps.flatMap((c) => c.layers).find((x) => x.id === id)!.styles.map((s) => s.kind)));
mode.value = 2; // the human picks another blend mode for the style
const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
console.log('rows', read.items.filter((i) => i.at?.startsWith(id)).map((i) => `${i.code} ${i.at}`));
console.log('notHeld', JSON.stringify((read.doc.meta.source as { notHeld?: unknown[] }).notHeld));
const next = structuredClone(e.snapshot.doc);
const layer = next.comps.flatMap((c) => c.layers).find((x) => x.id === id) as Layer;
const at = layer.styles.findIndex((s) => s.kind === 'dropShadow');
(layer.styles[at] as Extract<LayerStyle, { kind: 'dropShadow' }>).blend = 'MULTIPLY';
const m = merge(e.snapshot.doc, read.doc, next);
console.log('changed', `${id}/styles/${at}/blend`, JSON.stringify(m.doc.merge?.changed[`${id}/styles/${at}/blend`]));
console.log('conflict/needs-human rows', m.items.filter((i) => i.at?.startsWith(id) && (i.level === 'conflict' || i.level === 'needs-human')).map((i) => `${i.code} ${i.at}`));
