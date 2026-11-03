// Audit: a stroke with dashes whose Offset no build wrote; the human sets it in AE, and Claude's next sets stroke(n).dashOffset. What the merge decides.
import { corpus } from './corpus.ts';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { merge } from '../../src/roundtrip/merge.ts';
import { fromMatchPath, plainPointer } from '../../src/ae/typed-map.ts';
import type { PropertyGroup, RawProperty, Layer } from '../../src/ir/types.ts';

const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);
let found = 0;
for (const e of corpus()) {
  const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
  for (const c of e.export.comps) for (const l of c.layers) {
    const el = e.expected.comps.flatMap((x) => x.layers).find((x) => x.identity.token === l.identity.token);
    if (el === undefined || l.source?.kind !== 'shape') continue;
    // every Stroke Dashes group in AE, with its live path, and the same path in expected
    const walk = (g: PropertyGroup, eg: PropertyGroup | undefined, path: string[]): void => {
      const kids = g.children.filter((x) => x.mn !== 'ADBE Marker' && x.mn !== 'ADBE Vector Materials Group');
      kids.forEach((k, i) => {
        const seg = ['ADBE Root Vectors Group', 'ADBE Vectors Group'].includes(g.mn) ? `${k.mn}:${i + 1}` : k.mn;
        const ek = eg?.children.filter((x) => x.mn !== 'ADBE Marker').find((x, j) => x.mn === k.mn && (seg.includes(':') ? j === i : true));
        if (isGroup(k)) return walk(k, ek !== undefined && isGroup(ek) ? ek : undefined, [...path, seg]);
        if (k.mn !== 'ADBE Vector Stroke Offset' || ek !== undefined || found >= 4) return;
        const p = [...path, seg];
        const pointer = plainPointer(fromMatchPath(p));
        const id = l.identity.token.slice(4);
        found++;
        const was = k.value as number;
        k.value = 33; // the human's offset
        const read = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
        k.value = was;
        const next = structuredClone(e.snapshot.doc);
        const layer = next.comps.flatMap((x) => x.layers).find((x) => x.id === id) as Layer;
        const segs = pointer.split('/').slice(1);
        let holder: Record<string, unknown> = layer as unknown as Record<string, unknown>;
        for (const s of segs.slice(0, -1)) holder = holder[s] as Record<string, unknown>;
        holder[segs.at(-1) as string] = { k: 12 }; // stroke(n).dashOffset.set(12)
        const m = merge(e.snapshot.doc, read.doc, next);
        const at = `${id}${pointer}`;
        console.log(`${e.name} "${l.identity.name}" ${p.join('/')}\n  ingest rows: ${JSON.stringify(read.items.filter((i) => i.at?.startsWith(id) && i.level !== 'info').map((i) => `${i.code} ${i.at}`))}\n  notHeld: ${JSON.stringify(((read.doc.meta.source as { notHeld?: { id: string; pointer: string }[] }).notHeld ?? []).filter((r) => r.id === id))}\n  merge.changed[${pointer}]: ${JSON.stringify(m.doc.merge?.changed[at])}\n  merge rows at it: ${JSON.stringify(m.items.filter((i) => i.at === at).map((i) => `${i.level} ${i.code}`))}`);
      });
    };
    walk(l.props, el.props, []);
  }
}
console.log(`found ${found}`);
