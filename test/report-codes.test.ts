// Section 3.4: every code the source emits has a row in docs/report-codes.md, and every row has its level, stage and
// meaning filled in. The scan reads the code literals at the places a ReportItem code is born:
//   - a call whose first two arguments are a level and an UPPER_SNAKE code: item('warn', 'CODE', ...), report(...),
//     probeItem(...), and the like;
//   - an object literal `code: 'CODE'`;
//   - the error classes whose codes the CLI reports: new BuildError('CODE'), new LaunchError('CODE'), RifxError
//     codes (their *ErrorCode unions), code unions on error fields, `export const CODE = 'CODE'` constants and the
//     CLI_CODES table;
//   - the runtime's run.json warnings: AEB.warn(ctx, '<type>', 'CODE', ...) in runtime/src and runtime/lib.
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
