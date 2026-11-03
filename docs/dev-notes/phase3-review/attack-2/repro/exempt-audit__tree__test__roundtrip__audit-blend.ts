// Audit: a human's blend mode on a shape item the build did not write (an unwritten leaf), then a next that sets the same IR field.
import { readEntry, CORPUS_DIR } from './corpus.ts';
import path from 'node:path';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { merge } from '../../src/roundtrip/merge.ts';
import type { PropertyGroup, RawProperty, Layer } from '../../src/ir/types.ts';

const which = process.argv[2] ?? 'fill';
const e = readEntry(path.join(CORPUS_DIR, 'live-kitchen.json.gz'));
const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);
const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };

// find the first shape layer whose root group's first item is a Vector Group with a Fill whose Blend Mode stands in AE and not in expected
let target: { layer: string; leaf: RawProperty; irPointer: string } | undefined;
for (const c of e.export.comps) for (const l of c.layers) {
  if (target || l.source?.kind !== 'shape') continue;
  const el = e.expected.comps.flatMap((x) => x.layers).find((x) => x.identity.token === l.identity.token);
  const eroot = el?.props.children.find((x) => x.mn === 'ADBE Root Vectors Group') as PropertyGroup | undefined;
  const root = l.props.children.find((x) => x.mn === 'ADBE Root Vectors Group') as PropertyGroup | undefined;
  if (!root) continue;
  const groups = root.children.filter(isGroup);
  groups.forEach((g, gi) => {
    if (target || g.mn !== 'ADBE Vector Group') return;
    if (which === 'group') {
      const bm = g.children.find((x) => x.mn === 'ADBE Vector Blend Mode') as RawProperty | undefined;
      const eg = eroot?.children.filter(isGroup)[gi];
      if (eg?.children.some((x) => x.mn === 'ADBE Vector Blend Mode')) return;
      if (bm) target = { layer: l.identity.token.slice(4), leaf: bm, irPointer: `/contents/${gi}/blend` };
      return;
    }
    const vg = g.children.find((x) => x.mn === 'ADBE Vectors Group') as PropertyGroup | undefined;
    vg?.children.filter(isGroup).forEach((it, ii) => {
      if (target || it.mn !== 'ADBE Vector Graphic - Fill') return;
      const bm = it.children.find((x) => x.mn === 'ADBE Vector Blend Mode') as RawProperty | undefined;
      const eg = eroot?.children.filter(isGroup)[gi];
      const evg = eg?.children.find((x) => x.mn === 'ADBE Vectors Group') as PropertyGroup | undefined;
      const eit = evg?.children.filter(isGroup)[ii];
      if (eit === undefined || eit.children.some((x) => x.mn === 'ADBE Vector Blend Mode')) return;
      if (bm) target = { layer: l.identity.token.slice(4), leaf: bm, irPointer: `/contents/${gi}/items/${ii}/blend` };
    });
  });
}
if (!target) throw new Error('no target');
console.log('target', target.layer, target.irPointer, 'AE value', target.leaf.value);

const before = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
console.log('untouched: changes', before.changes.length, 'notHeld', (before.doc.meta.source as { notHeld?: unknown[] }).notHeld?.length ?? 0);

target.leaf.value = 4; // the human picks another blend mode for this fill in AE
const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
const src = read.doc.meta.source as { notHeld?: { id: string; pointer: string }[] };
console.log('ingest rows for the layer:', read.items.filter((i) => i.at?.startsWith(target!.layer)).map((i) => `${i.code} ${i.at}`));
console.log('notHeld:', src.notHeld?.filter((r) => r.id === target!.layer));

// next: the same IR field set, as a Figma re-import or a script would
const next = structuredClone(e.snapshot.doc);
const layer = next.comps.flatMap((c) => c.layers).find((l) => l.id === target!.layer) as Layer;
const segs = target.irPointer.split('/').slice(1);
let cur: Record<string, unknown> = layer as unknown as Record<string, unknown>;
for (const s of segs.slice(0, -1)) cur = cur[s] as Record<string, unknown>;
cur[segs.at(-1) as string] = 'MULTIPLY';
const m = merge(e.snapshot.doc, read.doc, next);
const key = `${target.layer}${target.irPointer}`;
console.log('merge.changed at', key, '=>', JSON.stringify(m.doc.merge?.changed[key]));
console.log('conflicts on the layer:', m.items.filter((i) => i.at?.startsWith(target!.layer) && (i.level === 'conflict' || i.level === 'needs-human')).map((i) => `${i.level} ${i.code} ${i.at}`));
console.log('merged document value:', JSON.stringify(cur[segs.at(-1) as string]), '->', JSON.stringify((() => { let c: unknown = m.doc.comps.flatMap((x) => x.layers).find((l) => l.id === target!.layer); for (const s of segs) c = (c as Record<string, unknown>)[s]; return c; })()));
