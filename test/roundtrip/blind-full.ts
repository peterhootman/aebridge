// The blind flips at full stride, the gate a phase runs and `npm run check` does not: every scalar of every entry of BLIND_ENTRIES, on as many processes as there are cores. From the repo root:
//   node --experimental-strip-types --no-warnings test/roundtrip/blind-full.ts
// `--entry <name> --part <k> --of <n>` is one child, which prints its findings as JSON.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { runBlind } from './blind.ts';
import { BLIND_ENTRIES, blindEntries, exemptOf, RULES } from './blind-rules.ts';

interface Part {
  flips: number;
  exempt: number;
  accounted: number;
  misses: { where: string; field: string; owner: string | null }[];
  threw: { where: string; field: string; error: string }[];
}

const arg = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};

const self = import.meta.filename;
const only = arg('--entry');

if (only !== undefined) {
  const r = runBlind(blindEntries().find((e) => e.name === only) as (ReturnType<typeof blindEntries>)[number], RULES, exemptOf, Number(arg('--of')), Number(arg('--part')));
  process.stdout.write(JSON.stringify({ flips: r.flips, exempt: r.exempt, accounted: r.accounted, misses: r.misses, threw: r.threw } satisfies Part));
} else {
  const t0 = Date.now();
  const cores = Math.max(1, os.availableParallelism() - 1);
  const jobs = BLIND_ENTRIES.flatMap((name) => Array.from({ length: cores }, (_, part) => ({ name, part })));
  const run = async ({ name, part }: { name: string; part: number }): Promise<Part> => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const p = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', self, '--entry', name, '--part', String(part), '--of', String(cores)], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (b: Buffer) => out.push(b));
    p.stderr.on('data', (b: Buffer) => err.push(b));
    const code = await new Promise<number | null>((done) => p.on('close', done));
    if (code !== 0) throw new Error(`${name} part ${part}: exit ${code}: ${Buffer.concat(err).toString().slice(-600)}`);
    return JSON.parse(Buffer.concat(out).toString()) as Part;
  };
  const parts: Part[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: cores }, async () => {
    for (let j = jobs[next++]; j !== undefined; j = jobs[next++]) parts.push(await run(j));
  }));
  const sum = (f: (p: Part) => number): number => parts.reduce((n, p) => n + f(p), 0);
  const misses = parts.flatMap((p) => p.misses), threw = parts.flatMap((p) => p.threw);
  const by = new Map<string, number>();
  for (const m of [...misses, ...threw]) by.set(m.field, (by.get(m.field) ?? 0) + 1);
  console.log(`${BLIND_ENTRIES.length} entries, ${sum((p) => p.flips)} flips, ${sum((p) => p.exempt)} exempt, ${sum((p) => p.accounted)} accounted, ${misses.length} missed, ${threw.length} threw, ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const [field, n] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 80)) console.log(`${String(n).padStart(6)} ${field}   e.g. ${[...misses, ...threw].find((m) => m.field === field)?.where.slice(0, 130)}`);
  process.exitCode = misses.length + threw.length === 0 ? 0 : 1;
}
