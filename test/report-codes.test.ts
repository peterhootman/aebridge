// Section 3.4: every code the source emits has a row in docs/report-codes.md, and every row has its level, stage and
// meaning filled in. The scan reads the code literals at the places a ReportItem code is born:
//   - a call whose first two arguments are a level and an UPPER_SNAKE code: item('warn', 'CODE', ...), report(...),
//     probeItem(...), and the like;
//   - an object literal `code: 'CODE'`;
//   - the error classes whose codes the CLI reports: new BuildError('CODE'), new LaunchError('CODE'), RifxError
//     codes (their *ErrorCode unions), code unions on error fields, `export const CODE = 'CODE'` constants and the
//     CLI_CODES table;
//   - the runtime's run.json warnings: AEB.warn(ctx, '<type>', 'CODE', ...) in runtime/src and runtime/lib, and its fatal
//     codes, AEB.error('CODE', ...), which prefix the palette and run.json failure messages.
// Levels: a code emitted at a literal level must list that level in its row, every runtime warning's ingest level
// (src/ae/evidence.ts RUNTIME_WARNING_LEVELS) must be one its row lists, and no table row may have an empty Level cell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '..');
const LEVEL = "'(?:info|warn|loss|needs-human|conflict|error)'";
const CODE = "'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'";

function files(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  const stack = [path.join(REPO, dir)];
  while (stack.length) {
    const d = stack.pop() as string;
    let names: string[] = [];
    try {
      names = readdirSync(d);
    } catch {
      continue;
    }
    for (const n of names) {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) {
        if (n !== 'node_modules' && n !== 'dist') stack.push(p);
      } else if (ext.test(n) && !/\.test\.ts$/.test(n) && !/test-(util|rifx)\.ts$/.test(n)) out.push(p);
    }
  }
  return out.sort();
}

/** Every emitted code with the files it appears in. */
export function emittedCodes(): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const add = (code: string, file: string): void => {
    if (!found.has(code)) found.set(code, new Set());
    (found.get(code) as Set<string>).add(path.relative(REPO, file));
  };
  const patterns = [
    new RegExp(`\\b[A-Za-z_.]+\\(\\s*${LEVEL}\\s*,\\s*${CODE}`, 'g'),
    // report(ctx, level, code, ...) and reportOnce(ctx, key, level, code, ...): up to two arguments before the level
    new RegExp(`\\b[A-Za-z_.]+\\(\\s*(?:[^,()'"]+,\\s*){1,2}${LEVEL}\\s*,\\s*${CODE}`, 'g'),
    new RegExp(`\\bcode:\\s*${CODE}`, 'g'),
    new RegExp(`new (?:BuildError|LaunchError|RifxError)\\(\\s*${CODE}`, 'g'),
  ];
  for (const f of files('src', /\.ts$/)) {
    const text = readFileSync(f, 'utf8');
    for (const re of patterns) for (const m of text.matchAll(re)) add(m[1] as string, f);
    for (const u of text.matchAll(/type \w*ErrorCode\s*=([^;]+);/g)) for (const m of (u[1] as string).matchAll(/'([A-Z][A-Z0-9_]+)'/g)) add(m[1] as string, f);
    // a code union on an error class field (`code: 'A' | 'B'`) and a code constant (`export const CODE = 'CODE'`)
    for (const u of text.matchAll(/\bcode:\s*((?:'[A-Z][A-Z0-9_]+'\s*\|\s*)+'[A-Z][A-Z0-9_]+')/g)) for (const m of (u[1] as string).matchAll(/'([A-Z][A-Z0-9_]+)'/g)) add(m[1] as string, f);
    for (const m of text.matchAll(/export const ([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+) = '\1'/g)) add(m[1] as string, f);
    const cli = /export const CLI_CODES = \{([^}]+)\}/.exec(text);
    if (cli) for (const m of (cli[1] as string).matchAll(/:\s*'([A-Z][A-Z0-9_]+)'/g)) add(m[1] as string, f);
  }
  for (const f of [...files('runtime/src', /\.jsx$/), ...files('runtime/lib', /\.jsx$/)]) {
    const text = readFileSync(f, 'latin1');
    for (const m of text.matchAll(new RegExp(`AEB\\.warn\\(\\s*ctx\\s*,\\s*'[a-z]+'\\s*,\\s*${CODE}`, 'g'))) add(m[1] as string, f);
    for (const m of text.matchAll(new RegExp(`AEB\\.error\\(\\s*${CODE}`, 'g'))) add(m[1] as string, f);
    // an update's refusals before its first write, which reach run.json's warnings through AEB.warn (97-update.jsx)
    for (const m of text.matchAll(new RegExp(`AEB\\.updRefuse\\(\\s*ctx\\s*,\\s*${CODE}`, 'g'))) add(m[1] as string, f);
  }
  return found;
}

function documented(): Map<string, string[]> {
  const rows = new Map<string, string[]>();
  for (const line of readFileSync(path.join(REPO, 'docs', 'report-codes.md'), 'utf8').split('\n')) {
    const m = /^\| `([A-Z][A-Z0-9_]+)` \|(.*)\|\s*$/.exec(line);
    if (m) rows.set(m[1] as string, (m[2] as string).split('|').map((c) => c.trim()));
  }
  return rows;
}

test('every report code the source emits has a row in docs/report-codes.md', () => {
  const rows = documented();
  const emitted = emittedCodes();
  assert.ok(emitted.size > 100, `the scan found only ${emitted.size} codes`);
  const missing = [...emitted].filter(([c]) => !rows.has(c)).map(([c, where]) => `${c} (${[...where].join(', ')})`);
  assert.deepEqual(missing, [], `undocumented codes:\n${missing.join('\n')}`);
});

test('every row of an emitted code has its level, stage and meaning filled in', () => {
  const rows = documented();
  const blank = [...emittedCodes().keys()].filter((c) => {
    const cells = rows.get(c);
    return !cells || !cells[0] || !cells[1] || !cells[2];
  });
  assert.deepEqual(blank, [], `rows with a blank Level, Stage or Meaning:\n${blank.join('\n')}`);
});

test('every documented row names only real levels and keeps merge notes out of its cells', () => {
  const allowed = new Set(['info', 'warn', 'loss', 'needs-human', 'conflict', 'error']);
  const bad: string[] = [];
  const rows = documented();
  for (const code of emittedCodes().keys()) {
    const cells = rows.get(code) ?? [];
    const levels = (cells[0] ?? '').split(/,|\bor\b/).map((l) => l.trim()).filter((l) => l.length > 0);
    if (levels.length === 0 || levels.some((l) => !allowed.has(l))) bad.push(`${code}: level cell ${JSON.stringify(cells[0])}`);
    if (/add to the existing row|\(and plan\)|level becomes/.test(cells[1] ?? '')) bad.push(`${code}: stage cell holds a merge note`);
  }
  assert.deepEqual(bad, []);
});

/** Every (level, code) pair emitted with a literal level in src/. */
function emittedLevels(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const res = [new RegExp(`\\b[A-Za-z_.]+\\(\\s*'(info|warn|loss|needs-human|conflict|error)'\\s*,\\s*${CODE}`, 'g'), new RegExp(`\\b[A-Za-z_.]+\\(\\s*(?:[^,()'"]+,\\s*){1,2}'(info|warn|loss|needs-human|conflict|error)'\\s*,\\s*${CODE}`, 'g')];
  for (const f of files('src', /\.ts$/)) {
    const text = readFileSync(f, 'utf8');
    for (const re of res) for (const m of text.matchAll(re)) {
      const code = m[2] as string;
      if (!out.has(code)) out.set(code, new Set());
      (out.get(code) as Set<string>).add(m[1] as string);
    }
  }
  return out;
}

const levelsOf = (cell: string | undefined): string[] => (cell ?? '').split(/,|\bor\b/).map((l) => l.trim()).filter((l) => l.length > 0);

test('an emitted level is one the code\'s row lists', () => {
  const rows = documented();
  const bad: string[] = [];
  for (const [code, levels] of emittedLevels()) {
    const cell = levelsOf(rows.get(code)?.[0]);
    for (const l of levels) if (!cell.includes(l)) bad.push(`${code}: emitted at ${l}, the row lists ${cell.join(', ') || 'nothing'}`);
  }
  assert.deepEqual(bad, []);
});

test('evidence ingest reports every runtime warning at a level its row lists', async () => {
  const { RUNTIME_WARNING_LEVELS } = await import('../src/ae/evidence.ts');
  const rows = documented();
  const runtimeCodes = new Set<string>();
  for (const f of [...files('runtime/src', /\.jsx$/), ...files('runtime/lib', /\.jsx$/)]) {
    for (const m of readFileSync(f, 'latin1').matchAll(new RegExp(`AEB\\.warn\\(\\s*ctx\\s*,\\s*'[a-z]+'\\s*,\\s*${CODE}`, 'g'))) runtimeCodes.add(m[1] as string);
    for (const m of readFileSync(f, 'latin1').matchAll(new RegExp(`AEB\\.updRefuse\\(\\s*ctx\\s*,\\s*${CODE}`, 'g'))) runtimeCodes.add(m[1] as string);
  }
  const bad: string[] = [];
  for (const c of runtimeCodes) {
    const level = RUNTIME_WARNING_LEVELS[c];
    if (!level) bad.push(`${c}: no entry in RUNTIME_WARNING_LEVELS`);
    else if (!levelsOf(rows.get(c)?.[0]).includes(level)) bad.push(`${c}: ingested at ${level}, the row lists ${rows.get(c)?.[0]}`);
  }
  assert.deepEqual(bad, []);
});

test('a code the motion API raises lists stage motion in its row', () => {
  const rows = documented();
  const bad: string[] = [];
  const res = [new RegExp(`new MotionError\\(\\s*${CODE}`, 'g'), new RegExp(`\\bmotionItem\\(\\s*${LEVEL}\\s*,\\s*${CODE}`, 'g')];
  for (const f of files('src/motion', /\.ts$/)) {
    const text = readFileSync(f, 'utf8');
    for (const re of res) for (const m of text.matchAll(re)) {
      const code = m[1] as string;
      if (!(rows.get(code)?.[1] ?? '').split(/,\s*/).some((s) => s.trim() === 'motion')) bad.push(`${code} (${path.relative(REPO, f)}): the row lists ${rows.get(code)?.[1]}`);
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});

test('no table row has an empty Level cell (later-phase codes live in the Reserved list)', () => {
  const empty = [...documented()].filter(([, cells]) => !cells[0]).map(([c]) => c);
  assert.deepEqual(empty, []);
});

test('what a row tells a person to do can be done: a verb that exists, on the command that takes it', () => {
  const table = readFileSync(path.join(REPO, 'docs', 'report-codes.md'), 'utf8');
  const todo = (code: string): string => {
    const row = table.split('\n').find((l) => l.startsWith(`| \`${code}\``)) as string;
    return row.split(' | ').at(-1) as string;
  };
  assert.doesNotMatch(todo('STYLE_ANIM_REJECTED'), /effect\(/, 'no verb adds an effect');
  assert.match(todo('STYLE_ANIM_REJECTED'), /by hand in After Effects/);
  assert.match(todo('SNAPSHOT_MISSING'), /`aeb ae ingest`: pass `--build <dir>`/);
  assert.match(todo('SNAPSHOT_MISSING'), /neither takes `--build`/);
  assert.doesNotMatch(todo('EASE_ROUNDTRIP_FAILED'), /traps\.json/);
  assert.match(todo('EASE_ROUNDTRIP_FAILED'), /`aeb build ae`/);
  assert.doesNotMatch(todo('COMPARE_FAILED'), /request file/);
  assert.match(todo('COMPARE_FAILED'), /--compare-frame last/);
  assert.doesNotMatch(table, /keeps the frame 0 place/, 'L-54: frame 0 keeps the design');
});
