// Renders docs/commands.md from the definitions in commands.ts (the CI rule of ARCHITECTURE.md section 4,
// docs row: "CI asserts it matches parseArgs definitions"). check-docs.ts compares the rendering with the
// committed file; the tests also parse the committed table back into flag sets.
import { COMMANDS, GLOBAL_FLAGS, type CommandSpec, type FlagSpec } from './commands.ts';

export const COMMANDS_DOC_PATH = 'docs/commands.md';

export const PREAMBLE =
  'Generated from the parseArgs definitions in `src/cli/commands.ts` by `src/cli/check-docs.ts` ' +
  '(`node --experimental-strip-types src/cli/check-docs.ts --write` regenerates it; without `--write` it exits non-zero when this file drifts). ' +
  'The rows follow docs/ARCHITECTURE.md section 5.4. ' +
  'Every command writes report.json and report.md beside its primary output (or beside the input when it writes nothing else; `aeb doctor` and `aeb probe` write into `.aeb/doctor/` and `.aeb/probe/`, and an `aeb figma fetch` that failed or ran with `--dry-run` into `.aeb/fetch/`, which holds the last fetch that stopped short; `aeb ls`, `aeb validate`, `aeb diff`, `aeb ae clear-lock`, `aeb ae pin`, `aeb figma mcp` without `--next` or `--record` or with `--next` on a folder that does not exist yet, and the not built command `aeb import figma-motion` have no output and write no report, they print what they found), ' +
  'merging with an existing report.json by stage (a build bundle keeps its own REPORT.md, so there the CLI writes aeb-report.md; a command on an IR names it on the third line of `report.md`, `aeb build ae` in the bundle and on a refusal beside the IR, an import reports beside the IR it would write on every path, a refused `aeb motion run`, `bake` or `unbake` names the document it read, `aeb ae ingest -o` and `aeb merge` name the IR they would write and `aeb motion verify -o` to a folder outside its bundle names that bundle; a command on another document and a finished import start both files fresh, and a finished motion command does unless the report still names the document it was made from; a command with no document of its own, one on a bundle or a dump, `aeb figma`, `aeb doctor` or `aeb probe`, leaves the line where it stands). It prints a one-line degradation banner on stderr and accepts --json. ' +
  'A row marked not built refuses the command, so its `--json` column gives the error envelope. A flag marked not built either warns and changes nothing (`aeb import figma --rasters`, `--outline-missing` and `--hard-wrap`, `aeb figma fetch --rasters`, `aeb render --tint-substituted`) or refuses the command (`aeb build ae --update`, `--single-file`, `--allow-raw` and `--keyed`, and `aeb merge --keyed`). ' +
  '`-h` or `--help` prints a command\'s flags. ' +
  'Exit status: 0 when no error-level item was reported, 1 when one was, 2 for a usage error, a command this build does not implement yet, or a failure before the command could report; ' +
  'under --json such a failure prints `{ error: { code, message }, report: ReportItem[] }` instead of the payload.';

/** Escapes `|` for a markdown table cell (inside or outside backtick spans). */
export function escapeCell(s: string): string {
  return s.replace(/\\\|/g, '|').replace(/\|/g, '\\|');
}

export function renderFlag(f: FlagSpec): string {
  const name = f.docShort && f.short ? `-${f.short}` : `--${f.name}`;
  const code = '`' + escapeCell(f.hint ? `${name} ${f.hint}` : name) + '`';
  return f.note ? `${code} ${f.note}` : code;
}

function flagsCell(flags: readonly FlagSpec[]): string {
  return flags.length === 0 ? 'none' : flags.map(renderFlag).join(', ');
}

function positionalCell(doc: string): string {
  return doc === '' ? 'none' : '`' + escapeCell(doc) + '`';
}

interface DocRow {
  command: string;
  positional: string;
  flags: string;
  writes: string;
  json: string;
}

function singleRow(spec: CommandSpec): DocRow {
  return {
    command: '`aeb ' + spec.words.join(' ') + '`',
    positional: positionalCell(spec.positional.doc),
    flags: flagsCell(spec.flags),
    writes: spec.writes,
    json: spec.json,
  };
}

/** Commands sharing a docRow (probe run and probe ingest) become one row: `aeb probe run` / `ingest`. */
function groupRow(specs: CommandSpec[]): DocRow {
  const first = specs[0] as CommandSpec;
  const seen = new Set<string>();
  const flags: FlagSpec[] = [];
  for (const s of specs) {
    for (const f of s.flags) {
      if (seen.has(f.name)) continue;
      seen.add(f.name);
      flags.push(f);
    }
  }
  const jsons: string[] = [];
  for (const s of specs) if (!jsons.includes(s.json)) jsons.push(s.json);
  return {
    command: ['`aeb ' + first.words.join(' ') + '`', ...specs.slice(1).map((s) => '`' + s.words.slice(first.words.length - 1).join(' ') + '`')].join(' / '),
    positional: specs.map((s) => positionalCell(s.positional.doc)).join(' / '),
    flags: flagsCell(flags),
    writes: specs.map((s) => s.writes).join(' / '),
    json: jsons.join(' / '),
  };
}

export function docRows(commands: readonly CommandSpec[] = COMMANDS): string[] {
  const rows: string[] = [];
  const done = new Set<string>();
  for (const spec of commands) {
    let row: DocRow;
    if (spec.docRow) {
      if (done.has(spec.docRow)) continue;
      done.add(spec.docRow);
      row = groupRow(commands.filter((s) => s.docRow === spec.docRow));
    } else {
      row = singleRow(spec);
    }
    rows.push(`| ${row.command} | ${row.positional} | ${row.flags} | ${row.writes} | ${row.json} |`);
  }
  return rows;
}

export const TABLE_HEADER = ['| Command | Positional | Flags | Writes | `--json` |', '|---|---|---|---|---|'];

export function renderCommandsDoc(commands: readonly CommandSpec[] = COMMANDS): string {
  return ['# aeb commands', '', PREAMBLE, '', ...TABLE_HEADER, ...docRows(commands), ''].join('\n');
}

/** The table rows of a commands.md text (every line that starts with `| \`aeb `). */
export function tableRows(markdown: string): string[] {
  return markdown.split(/\r?\n/).filter((l) => l.startsWith('| `aeb '));
}

/** Splits a markdown table row into cells, honoring `\|` escapes. */
export function splitRow(row: string): string[] {
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < row.length; i++) {
    const ch = row[i] as string;
    if (ch === '\\' && row[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim() !== '') cells.push(cur.trim());
  // the leading pipe produces an empty first cell
  return cells[0] === '' ? cells.slice(1) : cells;
}

/** Every flag token (`--name` or `-o`) named at the start of a backtick span in a flags cell. */
export function flagTokens(cell: string): string[] {
  const out: string[] = [];
  const re = /`(--?[a-z][a-z0-9-]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cell)) !== null) out.push(m[1] as string);
  return out;
}

/** The tokens a spec's flags render as (`-o` for docShort flags). */
export function specFlagTokens(flags: readonly FlagSpec[]): string[] {
  return flags.map((f) => (f.docShort && f.short ? `-${f.short}` : `--${f.name}`));
}

export { COMMANDS, GLOBAL_FLAGS };
