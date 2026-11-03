// Audit: the flips the blind run counts before applying them, applied: does the ingest's document or rows move at all?
import { flipsOf, accounted } from './blind.ts';
import { blindEntries, exemptOf, RULES } from './blind-rules.ts';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import type { ExportComp, ExportLayer } from '../../src/ir/types.ts';
const only = process.argv[2];
for (const entry of blindEntries().filter((e) => e.name.startsWith('edited/') && (only === undefined || e.name === only))) {
  const opts = { ...(entry.records !== undefined ? { records: entry.records } : {}), ...(entry.solved !== undefined ? { solved: entry.solved } : {}) };
  const before = ingestExport(entry.snapshot.doc, entry.expected, entry.export, entry.gradients, opts);
  const sig = (r: typeof before): string => JSON.stringify([r.doc.comps, r.items.map((i) => [i.code, i.at, i.message]), (r.doc.meta.source as { notHeld?: unknown }).notHeld ?? null]);
  const base = sig(before);
  const idOf = new Map(Object.entries(before.identity.ids.layers).map(([id, layerId]) => [layerId, id]));
  const compOf = new Map(Object.entries(before.identity.ids.comps).map(([id, itemId]) => [itemId, id]));
  const added = new Set(before.added.map((a) => a.id));
  const ownerOf = (l: ExportLayer) => { const id = idOf.get(l.identity.layerId) ?? l.identity.token.slice(4); return { id, mine: added.has(id) }; };
  const compId = (c: ExportComp): string => (c.itemId !== undefined ? compOf.get(c.itemId) : undefined) ?? c.id;
  const flips = flipsOf(entry.export, RULES, ownerOf, compId);
  let tried = 0, still = 0;
  const ex: string[] = [];
  const byField = new Map<string, number>();
  for (const f of flips) {
    if (exemptOf(f) !== undefined || !accounted(before, f)) continue;
    if (f.owner !== null && (added.has(f.owner) || before.deleted.includes(f.owner))) continue;
    tried++;
    f.apply();
    try {
      if (sig(ingestExport(entry.snapshot.doc, entry.expected, entry.export, entry.gradients, opts)) === base) {
        still++;
        byField.set(f.field, (byField.get(f.field) ?? 0) + 1);
        if (!/settings\.|off\.comp\./.test(f.field)) ex.push(`${f.where.slice(0, 170)} owner=${f.owner}`);
      }
    } catch (err) { ex.push(`THREW ${f.where.slice(0, 80)} ${(err as Error).message.slice(0, 80)}`); }
    finally { f.undo(); }
  }
  console.log(`${entry.name}: ${tried} pre-accounted flips applied, ${still} moved neither the document nor a row`);
  for (const [k, n] of [...byField].sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(5)} ${k}`);
  for (const e of ex) console.log(`    e.g. ${e}`);
}
