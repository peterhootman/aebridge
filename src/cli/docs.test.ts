// docs/commands.md against the parseArgs definitions: the generated rows equal the committed rows, every flag a
// row names is a parseArgs option of that command and the reverse, and every definition parses.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseArgs } from 'node:util';
import { COMMANDS, type CommandSpec } from './commands.ts';
import { checkDocs, compareDocs, runCheckDocs } from './check-docs.ts';
import { docRows, flagTokens, renderCommandsDoc, specFlagTokens, splitRow, tableRows } from './docs.ts';
import { REGISTRY } from './handlers.ts';
import { commandHelp, normalizeArgv, parseOptions } from './main.ts';
import { ROOT, tempDir } from './test-util.ts';

const committed = readFileSync(path.join(ROOT, 'docs', 'commands.md'), 'utf8');

test('the generated rows equal the committed docs/commands.md rows byte for byte', () => {
  const rows = tableRows(committed);
  const generated = docRows();
  assert.equal(generated.length, rows.length);
  generated.forEach((row, i) => assert.equal(row, rows[i], `row ${i + 1}`));
});

test('the table of ARCHITECTURE.md section 5.4 is those rows byte for byte, so what is not built reads so in the spec too', () => {
  const spec = readFileSync(path.join(ROOT, 'docs', 'ARCHITECTURE.md'), 'utf8');
  const section = spec.slice(spec.indexOf('### 5.4 Command table'), spec.indexOf('## 6. The generated'));
  const rows = tableRows(section);
  const generated = docRows();
  assert.equal(rows.length, generated.length);
  generated.forEach((row, i) => assert.equal(rows[i], row, `row ${i + 1}`));
  assert.ok(section.includes('`--rasters` (not built)'));
});

test('every committed row names exactly the flags and positionals its parseArgs definitions declare', () => {
  const byRow = new Map<string, CommandSpec[]>();
  for (const spec of COMMANDS) {
    const key = spec.docRow ?? spec.words.join(' ');
    byRow.set(key, [...(byRow.get(key) ?? []), spec]);
  }
  const rows = tableRows(committed);
  assert.equal(rows.length, byRow.size);
  const specs = [...byRow.values()];
  rows.forEach((row, i) => {
    const cells = splitRow(row);
    assert.equal(cells.length, 5, row);
    const group = specs[i] as CommandSpec[];
    const first = group[0] as CommandSpec;
    assert.ok((cells[0] as string).startsWith('`aeb ' + first.words.join(' ') + '`'), `${cells[0]} vs ${first.words.join(' ')}`);
    const fromDoc = new Set(flagTokens(cells[2] as string));
    const fromSpec = new Set(group.flatMap((s) => specFlagTokens(s.flags)));
    assert.deepEqual([...fromDoc].sort(), [...fromSpec].sort(), `flags of ${cells[0]}`);
    if (group.length === 1) {
      const pos = cells[1] === 'none' ? '' : (cells[1] as string).replace(/^`|`$/g, '');
      assert.equal(pos, first.positional.doc, `positional of ${cells[0]}`);
      assert.equal(cells[3], first.writes.replace(/\\\|/g, '|'));
      assert.equal(cells[4], first.json.replace(/\\\|/g, '|'));
    }
  });
});

test('what does nothing in this build says so in the table, the help and the handler that answers it', () => {
  const rows = tableRows(committed);
  const row = (name: string): string => rows.find((r) => r.startsWith(`| \`aeb ${name}\``)) as string;
  for (const name of ['import figma-motion']) {
    assert.match(row(name), /not built: exit 2 with `NOT_IMPLEMENTED`, nothing written \| the error envelope of `NOT_IMPLEMENTED` \|$/, name);
    assert.equal(REGISTRY[name]?.available(), false, `${name} has a handler now: take the mark off`);
  }
  for (const [name, flags] of [['build ae', ['--single-file', '--allow-raw', '--keyed add', '--update <build-dir>']], ['merge', ['--keyed add']], ['render', ['--tint-substituted']], ['import figma', ['--rasters', '--outline-missing', '--hard-wrap']], ['figma fetch', ['--rasters']]] as const) {
    for (const f of flags) assert.ok(row(name).includes(`\`${f}\` (not built)`), `${name} ${f}`);
  }
  assert.match(commandHelp(COMMANDS.find((c) => c.words.join(' ') === 'build ae') as CommandSpec), /--single-file\s+inline every chunk into one \.jsx \[not built\]/);
});

test('every definition is a valid parseArgs option set and parses a full invocation', () => {
  for (const spec of COMMANDS) {
    const args: string[] = [];
    for (const f of spec.flags) {
      if (f.type === 'boolean') args.push(`--${f.name}`);
      else args.push(`--${f.name}`, f.optionalValue ? '+1' : 'x');
    }
    for (let i = 0; i < Math.max(spec.positional.min, 1) && spec.positional.max > 0; i++) args.push(`p${i}`);
    args.push('--json');
    const parsed = parseArgs({ args: normalizeArgv(spec, args), options: parseOptions(spec), allowPositionals: true, strict: true });
    for (const f of spec.flags) assert.notEqual(parsed.values[f.name], undefined, `${spec.words.join(' ')} --${f.name}`);
    assert.equal(parsed.values.json, true);
    const short = spec.flags.find((f) => f.short);
    if (short) {
      const p2 = parseArgs({ args: [`-${short.short}`, 'out.json'], options: parseOptions(spec), allowPositionals: true, strict: true });
      assert.equal(p2.values[short.name], 'out.json');
    }
  }
});

test('flag names are unique per command and never shadow the global flags', () => {
  for (const spec of COMMANDS) {
    const names = spec.flags.map((f) => f.name);
    assert.equal(new Set(names).size, names.length, spec.words.join(' '));
    assert.ok(!names.includes('json') && !names.includes('help'), spec.words.join(' '));
  }
});

test('an optional-value flag parses bare and with a value', () => {
  const ledger = COMMANDS.find((s) => s.words.join(' ') === 'figma ledger') as CommandSpec;
  const bare = parseArgs({ args: normalizeArgv(ledger, ['--mcp']), options: parseOptions(ledger), allowPositionals: true, strict: true });
  assert.equal(bare.values.mcp, '');
  const before = parseArgs({ args: normalizeArgv(ledger, ['--mcp', '--month', '2026-10']), options: parseOptions(ledger), allowPositionals: true, strict: true });
  assert.equal(before.values.mcp, '');
  assert.equal(before.values.month, '2026-10');
  const plus = parseArgs({ args: normalizeArgv(ledger, ['--mcp', '+1']), options: parseOptions(ledger), allowPositionals: true, strict: true });
  assert.equal(plus.values.mcp, '+1');
});

test('the committed file differs from the rendering at most in the preamble, and the checker says where', () => {
  const r = checkDocs(ROOT);
  assert.ok(r.ok || r.line === 3, `unexpected drift at line ${r.line}: ${r.actual}`);
  const generated = renderCommandsDoc();
  assert.equal(compareDocs(generated, generated, 'x').ok, true);
  const drift = compareDocs(generated.replace('`--keys`', '`--kees`'), generated, 'x');
  assert.equal(drift.ok, false);
  assert.ok((drift.actual as string).includes('--kees'));
});

test('check-docs --out writes the rendering; the rendering has no em dash and ends with a newline', () => {
  const out = path.join(tempDir(), 'commands.md');
  const messages: string[] = [];
  assert.equal(runCheckDocs(['--out', out], (s) => messages.push(s)), 0);
  const text = readFileSync(out, 'utf8');
  assert.equal(text, renderCommandsDoc());
  assert.ok(!text.includes('\u2014'));
  assert.ok(text.endsWith('|\n'));
  assert.ok(text.startsWith('# aeb commands\n'));
});
