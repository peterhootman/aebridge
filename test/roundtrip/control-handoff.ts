// The control over every export on this machine (P3-6): handoff/ and .aeb/ are gitignored, so this is a script and not a test. From the repo root:
//   node --experimental-strip-types test/roundtrip/control-handoff.ts [bundle ...]
// Every export of every bundle goes through `aeb ae ingest` itself, in this process, with the schema check and the run's records as the CLI reads them (P3-44), and what the CLI
// says is what is reported: its exit, its report's rows by cause, and the name of every export that is not clean. An untouched export reads none; an export a scripted edit made reads
// what the edit did. Older bundles carry known defects, so a row needs a reason from one; the bundles of the last exit have none.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultIo, main } from '../../src/cli/main.ts';
import type { ReportItem } from '../../src/ir/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HANDOFF = path.join(ROOT, 'handoff');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'aeb-control-'));

interface Row {
  name: string;
  exit: number;
  changes: number;
  notHeld: number;
  causes: Record<string, number>;
  refused?: string;
}

async function readOne(bundle: string, file: string): Promise<Row> {
  const name = `${bundle}/${file}`;
  const out = path.join(TMP, `${bundle}-${file}`, 'x.ae.aeir.json');
  const exit = await main(['ae', 'ingest', path.join('handoff', bundle, 'EVIDENCE', file), '-o', out], { ...defaultIo(), cwd: ROOT, stdout: () => undefined, stderr: () => undefined });
  const report = path.join(path.dirname(out), 'report.json');
  const items = existsSync(report) ? (JSON.parse(readFileSync(report, 'utf8')) as ReportItem[]) : [];
  const human = items.find((i) => i.code === 'HUMAN_CHANGES')?.data as { changes?: string[] } | undefined;
  const causes: Record<string, number> = {};
  const note = (key: string): void => void (causes[key] = (causes[key] ?? 0) + 1);
  for (const c of human?.changes ?? []) note(c.replace(/^(fig|cl|ae|svg|lt):[^/]*/, '').replace(/\/\d+/g, '/n') || 'identity');
  const rows = items.filter((i) => i.code === 'HUMAN_NOT_TYPED');
  for (const i of rows) note(`not typed ${(i.at ?? '').replace(/^\S+ /, '').replace(/\/\d+/g, '/n')}`);
  const refusals = items.filter((i) => i.level === 'error');
  return { name, exit, changes: human?.changes?.length ?? 0, notHeld: rows.length, causes, ...(exit !== 0 ? { refused: refusals.map((i) => `${i.code}: ${i.message}`).join('; ').slice(0, 200) || `exit ${exit}` } : {}) };
}

async function readBundle(bundle: string): Promise<Row[]> {
  const evidence = path.join(HANDOFF, bundle, 'EVIDENCE');
  if (!existsSync(evidence)) return [];
  const files = [...new Set(readdirSync(evidence).filter((f) => /^export-\d+(\.1)?\.aep$/.test(f)).map((f) => f.replace(/\.1\.aep$/, '.aep')))].sort();
  const out: Row[] = [];
  for (const f of files) out.push(await readOne(bundle, f));
  return out;
}

const names = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(HANDOFF).sort();
const rows: Row[] = [];
for (const b of names) rows.push(...(await readBundle(b)));
rmSync(TMP, { recursive: true, force: true });
for (const r of rows) if (r.changes > 0 || r.notHeld > 0 || r.refused !== undefined) console.log(`${r.name}: exit ${r.exit}: ${r.refused ?? `${r.changes} row(s), ${r.notHeld} not typed ${JSON.stringify(r.causes)}`}`);
console.log(`${rows.length} exports through aeb ae ingest: ${rows.filter((r) => r.exit === 0 && r.changes === 0 && r.notHeld === 0).length} clean, ${rows.filter((r) => r.exit === 0 && (r.changes > 0 || r.notHeld > 0)).length} read a change, ${rows.filter((r) => r.exit !== 0).length} refused`);
