// The harness at full stride, the gate a phase runs and `npm run check` does not: every move of every corpus entry, one child process to an entry. From the repo root:
//   node --experimental-strip-types --no-warnings test/roundtrip/harness-gate.ts
// `--entry <name>` is one entry's child, which prints its findings as JSON. It fails on anything the sampled test would fail on, what test/roundtrip/mutation.test.ts requires of the kinds, the causes
// and the typed groups included, since those are read here from every move.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { CORPUS_DIR, readEntry } from './corpus.ts';
import { UNHELD, findings, KINDS, NOT_HELD, type Findings } from './mutation-rules.ts';
import { mutateEntry, type Tallies } from './mutate.ts';

const self = import.meta.filename;

async function child(name: string): Promise<Findings> {
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  const p = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', self, '--entry', name], { stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (b: Buffer) => out.push(b));
  p.stderr.on('data', (b: Buffer) => err.push(b));
  const code = await new Promise<number | null>((done) => p.on('close', done));
  if (code !== 0) throw new Error(`${name}: exit ${code}: ${Buffer.concat(err).toString().slice(-600)}`);
  return JSON.parse(Buffer.concat(out).toString()) as Findings;
}

const at = process.argv.indexOf('--entry');
if (at >= 0) {
  const tallies: Tallies = new Map();
  const second: Record<string, number> = {};
  const covered = new Set<string>();
  mutateEntry(readEntry(`${CORPUS_DIR}/${process.argv[at + 1] as string}.json.gz`), tallies, { second, covered });
  process.stdout.write(JSON.stringify(findings(tallies, second, covered)));
} else {
  const names = readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.json.gz')).map((f) => f.replace(/\.json\.gz$/, '')).sort();
  const t0 = Date.now();
  const all = await Promise.all(names.map(child));
  const moves = all.reduce((n, f) => n + f.moves, 0), held = all.reduce((n, f) => n + f.held, 0);
  const misses = all.flatMap((f) => f.misses);
  const kinds = new Map<string, { moves: number; unheld: number }>();
  for (const f of all) for (const [k, v] of Object.entries(f.kinds)) kinds.set(k, { moves: (kinds.get(k)?.moves ?? 0) + v.moves, unheld: (kinds.get(k)?.unheld ?? 0) + v.unheld });
  const causes = new Set(all.flatMap((f) => f.causes));
  const covered = new Set(all.flatMap((f) => f.covered));
  const missing = KINDS.filter((k) => !kinds.has(k)).map((k) => `no move of kind ${k}`);
  const unknown = [...causes].filter((c) => !NOT_HELD.has(c)).map((c) => `not held and not known: ${c}`);
  const absent = [...NOT_HELD].filter((c) => !causes.has(c)).map((c) => `a known cause did not read: ${c}`);
  const groups = all[0]?.groups.filter((g) => !covered.has(g)).map((g) => `no move reached ${g}`) ?? [];
  const silent = [...kinds].filter(([k, v]) => v.unheld > 0 && !UNHELD.has(k)).map(([k, v]) => `${v.unheld} moves of ${k} are held to their row alone, and nothing says why`);
  const fails = [...misses, ...missing, ...unknown, ...absent, ...groups, ...silent];
  console.log(`${names.length} entries, ${moves} moves, ${held} held to the document, ${kinds.size} kinds, ${causes.size} causes of the second read, ${fails.length} failures, ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const f of fails.slice(0, 40)) console.log(String(typeof f === 'string' ? f : JSON.stringify(f)).slice(0, 400));
  process.exitCode = fails.length === 0 ? 0 : 1;
}
