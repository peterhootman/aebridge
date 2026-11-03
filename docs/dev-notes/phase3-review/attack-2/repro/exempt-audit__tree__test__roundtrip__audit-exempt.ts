// Audit helper (review agent): tally every exempt flip by field and reason, and for each, whether the ingest sees it anyway.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { writeFileSync } from 'node:fs';
import { flipsOf, accounted } from './blind.ts';
import { BLIND_ENTRIES, blindEntries, exemptOf, RULES } from './blind-rules.ts';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import type { ExportComp, ExportLayer } from '../../src/ir/types.ts';

const arg = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const only = arg('--entry');
const self = import.meta.filename;

interface Row { field: string; reason: string; n: number; seen: number; anyRow: number; threw: number; ex: string[] }

if (only !== undefined) {
  const of = Number(arg('--of')), part = Number(arg('--part'));
  const entry = blindEntries().find((e) => e.name === only)!;
  const doc = entry.export;
  const records = entry.records;
  const opts = { ...(records !== undefined ? { records } : {}), ...(entry.solved !== undefined ? { solved: entry.solved } : {}) };
  const before = ingestExport(entry.snapshot.doc, entry.expected, doc, entry.gradients, opts);
  const idOf = new Map(Object.entries(before.identity.ids.layers).map(([id, layerId]) => [layerId, id]));
  const compOf = new Map(Object.entries(before.identity.ids.comps).map(([id, itemId]) => [itemId, id]));
  const added = new Set(before.added.map((a) => a.id));
  const ownerOf = (l: ExportLayer) => {
    const id = idOf.get(l.identity.layerId) ?? l.identity.token.slice(4);
    return { id, mine: added.has(id) };
  };
  const compId = (c: ExportComp): string => (c.itemId !== undefined ? compOf.get(c.itemId) : undefined) ?? c.id;
  const flips = flipsOf(doc, RULES, ownerOf, compId);
  const rows = new Map<string, Row>();
  let total = 0;
  flips.forEach((flip, n) => {
    if (n % of !== part) return;
    total++;
    const reason = exemptOf(flip);
    if (reason === undefined) return;
    const k = flip.field + '\u0000' + reason;
    const r = rows.get(k) ?? { field: flip.field, reason, n: 0, seen: 0, anyRow: 0, threw: 0, ex: [] };
    rows.set(k, r);
    r.n++;
    if (process.argv.includes('--probe')) {
      if (accounted(before, flip)) { r.seen++; return; }
      flip.apply();
      try {
        const after = ingestExport(entry.snapshot.doc, entry.expected, doc, entry.gradients, opts);
        if (accounted(after, flip)) r.seen++;
        else {
          const nb = before.changes.length + before.items.length + before.added.length + before.deleted.length;
          const na = after.changes.length + after.items.length + after.added.length + after.deleted.length;
          if (na !== nb || JSON.stringify(after.changes) !== JSON.stringify(before.changes)) r.anyRow++;
          else if (r.ex.length < 3) r.ex.push(flip.where.slice(0, 160));
        }
      } catch (e) { r.threw++; if (r.ex.length < 3) r.ex.push('THREW ' + (e as Error).message.slice(0, 100)); }
      finally { flip.undo(); }
    } else if (r.ex.length < 2) r.ex.push(flip.where.slice(0, 160));
  });
  process.stdout.write(JSON.stringify({ total, rows: [...rows.values()] }));
} else {
  const cores = Math.max(1, os.availableParallelism() - 1);
  const probe = process.argv.includes('--probe');
  const jobs = BLIND_ENTRIES.flatMap((name) => Array.from({ length: cores }, (_, part) => ({ name, part })));
  const run = async ({ name, part }: { name: string; part: number }) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const p = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', self, '--entry', name, '--part', String(part), '--of', String(cores), ...(probe ? ['--probe'] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (b: Buffer) => out.push(b));
    p.stderr.on('data', (b: Buffer) => err.push(b));
    const code = await new Promise<number | null>((done) => p.on('close', done));
    if (code !== 0) throw new Error(`${name} ${part}: ${Buffer.concat(err).toString().slice(-800)}`);
    return { name, ...(JSON.parse(Buffer.concat(out).toString()) as { total: number; rows: Row[] }) };
  };
  const parts: { name: string; total: number; rows: Row[] }[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: cores }, async () => { for (let j = jobs[next++]; j !== undefined; j = jobs[next++]) parts.push(await run(j)); }));
  const agg = new Map<string, Row & { entries: Set<string> }>();
  for (const p of parts) for (const r of p.rows) {
    const k = r.field + '\u0000' + r.reason;
    const a = agg.get(k) ?? { ...r, n: 0, seen: 0, anyRow: 0, threw: 0, ex: [], entries: new Set() };
    agg.set(k, a);
    a.n += r.n; a.seen += r.seen; a.anyRow += r.anyRow; a.threw += r.threw; a.entries.add(p.name);
    for (const e of r.ex) if (a.ex.length < 3) a.ex.push(p.name + ': ' + e);
  }
  const total = parts.reduce((n, p) => n + p.total, 0);
  const ex = [...agg.values()].reduce((n, r) => n + r.n, 0);
  const lines = [`total ${total} exempt ${ex}`];
  for (const r of [...agg.values()].sort((a, b) => b.n - a.n)) lines.push(`${String(r.n).padStart(6)} seen=${r.seen} anyRow=${r.anyRow} threw=${r.threw} | ${r.field} | ${r.reason.slice(0, 90)} | ${r.ex.join(' || ')}`);
  writeFileSync(arg('--out') ?? '/dev/stdout', lines.join('\n') + '\n');
}
