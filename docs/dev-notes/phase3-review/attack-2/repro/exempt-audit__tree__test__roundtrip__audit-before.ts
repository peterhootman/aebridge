// Audit: how many non-exempt flips the blind run counts as accounted before applying them, because a row of the untouched read already covers the leaf by prefix.
import { flipsOf, accounted } from './blind.ts';
import { blindEntries, exemptOf, RULES } from './blind-rules.ts';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import type { ExportComp, ExportLayer } from '../../src/ir/types.ts';
for (const entry of blindEntries()) {
  const opts = { ...(entry.records !== undefined ? { records: entry.records } : {}), ...(entry.solved !== undefined ? { solved: entry.solved } : {}) };
  const before = ingestExport(entry.snapshot.doc, entry.expected, entry.export, entry.gradients, opts);
  const idOf = new Map(Object.entries(before.identity.ids.layers).map(([id, layerId]) => [layerId, id]));
  const compOf = new Map(Object.entries(before.identity.ids.comps).map(([id, itemId]) => [itemId, id]));
  const added = new Set(before.added.map((a) => a.id));
  const ownerOf = (l: ExportLayer) => { const id = idOf.get(l.identity.layerId) ?? l.identity.token.slice(4); return { id, mine: added.has(id) }; };
  const compId = (c: ExportComp): string => (c.itemId !== undefined ? compOf.get(c.itemId) : undefined) ?? c.id;
  const flips = flipsOf(entry.export, RULES, ownerOf, compId);
  let live = 0, pre = 0, preNotAdded = 0;
  const byWhy = new Map<string, number>();
  for (const f of flips) {
    if (exemptOf(f) !== undefined) continue;
    live++;
    if (!accounted(before, f)) continue;
    pre++;
    if (f.owner !== null && (added.has(f.owner) || before.deleted.includes(f.owner))) continue;
    preNotAdded++;
    const key = f.field.replace(/\[\d+\]/g, '');
    byWhy.set(key, (byWhy.get(key) ?? 0) + 1);
  }
  console.log(`${entry.name}: ${flips.length} flips, ${live} owe an account, ${pre} counted before any flip (${preNotAdded} not on a human's or deleted layer); changes ${before.changes.length}, items ${before.items.length}`);
  for (const [k, n] of [...byWhy].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`    ${String(n).padStart(5)} ${k}`);
}
