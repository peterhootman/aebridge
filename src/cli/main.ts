// The dispatcher: argv to a command definition (commands.ts), node:util parseArgs over its flags, the handler
// (handlers.ts), then the uniform contract of ARCHITECTURE.md section 3.4: report.json and report.md beside the
// output, the payload on stdout under --json, one degradation banner line on stderr.
import { NODE_TOO_OLD, nodeTooOldForFigma, reexecWithSystemCa, systemCaPlan } from './system-ca.ts';
import { parseArgs } from 'node:util';
import { COMMANDS, GLOBAL_FLAGS, commandName, findCommand, groups, type CommandSpec, type FlagSpec } from './commands.ts';
import type { CommandContext, CommandResult, FlagValues, Io } from './context.ts';
import { REGISTRY } from './handlers.ts';
import { CLI_CODES, CliError, banner, dropStage, exitCodeFor, writeReport } from './report.ts';
import { display, packageVersion } from './paths.ts';
import type { ReportItem } from '../ir/index.ts';
import { printable } from '../shared/lines.ts';

export const defaultIo = (): Io => ({
  stdout: (s) => {
    process.stdout.write(s);
  },
  stderr: (s) => {
    process.stderr.write(s);
  },
  cwd: process.cwd(),
  env: process.env,
});

type ParseOption = { type: 'string' | 'boolean'; short?: string };

export function parseOptions(spec: CommandSpec): Record<string, ParseOption> {
  const options: Record<string, ParseOption> = {};
  for (const f of [...spec.flags, ...GLOBAL_FLAGS]) {
    const o: ParseOption = { type: f.type };
    if (f.short) o.short = f.short;
    options[f.name] = o;
  }
  return options;
}

/** `--mcp` with no value (end of argv or another flag next) becomes `--mcp=` so parseArgs accepts it. */
export function normalizeArgv(spec: CommandSpec, args: readonly string[]): string[] {
  const optional = new Set(spec.flags.filter((f) => f.optionalValue).map((f) => `--${f.name}`));
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--') {
      out.push(...args.slice(i));
      break;
    }
    const next = args[i + 1];
    if (optional.has(a) && (next === undefined || next.startsWith('-'))) out.push(`${a}=`);
    else out.push(a);
  }
  return out;
}

const plain = (md: string): string => md.replace(/`/g, '').replace(/\\\|/g, '|');

function flagLabel(f: FlagSpec): string {
  const names = f.short ? `-${f.short}, --${f.name}` : `--${f.name}`;
  if (f.type === 'boolean') return names;
  const hint = f.hint ? f.hint : 'value';
  return f.optionalValue ? `${names} ${hint}` : `${names} ${hint.includes('<') || hint.startsWith('[') ? hint : `<${hint}>`}`;
}

export function commandUsage(spec: CommandSpec): string {
  const pos = spec.positional.doc ? ` ${spec.positional.doc}` : '';
  return `aeb ${commandName(spec)}${pos}${spec.flags.length > 0 ? ' [flags]' : ''}`;
}

export function commandHelp(spec: CommandSpec): string {
  const reg = REGISTRY[commandName(spec)];
  const flags = [...spec.flags, ...GLOBAL_FLAGS];
  const labels = flags.map(flagLabel);
  const width = Math.min(44, Math.max(...labels.map((l) => l.length)) + 2);
  const lines = [`usage: ${commandUsage(spec)}`, '', spec.summary + '.', '', 'flags:'];
  flags.forEach((f, i) => {
    const label = labels[i] as string;
    const extra = f.note ? ` ${f.note.replace(/^\((.*)\)$/, '[$1]')}` : '';
    const pad = label.length >= width ? `\n${' '.repeat(width + 2)}` : ' '.repeat(width - label.length);
    lines.push(`  ${label}${pad}${f.help}${plain(extra)}`);
  });
  lines.push('', `writes: ${plain(spec.writes)}`, `--json: ${plain(spec.json)}`, `status: ${reg ? (reg.available() || reg.status.startsWith('not implemented') ? reg.status : `not in this build yet: ${reg.status}`) : 'unregistered'}`);
  return lines.join('\n') + '\n';
}

export function globalHelp(): string {
  const lines = [`aeb ${packageVersion()}: plugin-free bridge between Figma and Adobe After Effects`, '', 'usage: aeb <command> [arguments] [flags]    aeb <command> --help for its flags', '', 'commands:'];
  const usages = COMMANDS.map(commandUsage);
  const width = Math.max(...usages.map((u) => u.length)) + 2;
  COMMANDS.forEach((spec, i) => {
    const reg = REGISTRY[commandName(spec)];
    const tag = reg && !reg.available() ? ' [not in this build]' : '';
    lines.push(`  ${(usages[i] as string).padEnd(width)}${spec.summary}${tag}`);
  });
  lines.push(
    '',
    'every command accepts --json and -h/--help, writes report.json and report.md beside its output (aeb ls, aeb validate, aeb diff, aeb ae clear-lock, aeb ae pin, aeb figma mcp without --next or --record or with --next on a folder that does not exist yet, and the not built aeb import figma-motion have none, so they write no report), and prints one banner line on stderr.',
    'docs/commands.md lists every flag; docs/report-codes.md explains every report code.',
  );
  return lines.join('\n') + '\n';
}

function groupHelp(group: string, specs: CommandSpec[]): string {
  const usages = specs.map(commandUsage);
  const width = Math.max(...usages.map((u) => u.length)) + 2;
  return [`aeb ${group}: choose a subcommand`, '', ...specs.map((s, i) => `  ${(usages[i] as string).padEnd(width)}${s.summary}`), ''].join('\n');
}

function envelope(code: string, message: string, report: readonly ReportItem[]): string {
  return JSON.stringify({ error: { code, message }, report }, null, 2) + '\n';
}

function oneLine(s: string): string {
  return s.replace(/\s*[\r\n]+\s*/g, ' ');
}

/**
 * Runs one aeb invocation. Returns the exit status: 0 without error-level items, 1 with one, 2 for a usage
 * error, an unimplemented command or a failure before the command could report.
 */
export async function main(argv: readonly string[], ioIn?: Io): Promise<number> {
  const raw = ioIn ?? defaultIo();
  // what aeb prints for a person, a handler's own lines included, passes through printable, so no name, message or path in it moves the
  // cursor or drives the terminal; --json goes out as JSON.stringify wrote it, through raw
  const io: Io = { ...raw, stdout: (s) => raw.stdout(printable(s)), stderr: (s) => raw.stderr(printable(s)) };
  const args = [...argv];
  // only the real process (bin/aeb.js passes no Io) re-executes itself; tests and library callers never do
  if (ioIn === undefined && systemCaPlan(args, io.env, process.execArgv, process.allowedNodeEnvironmentFlags) === 'reexec') {
    const code = reexecWithSystemCa(args);
    if (code !== null) return code;
  }
  if (args.length === 0 || args[0] === '-h' || args[0] === '--help' || args[0] === 'help') {
    io.stdout(globalHelp());
    return args.length === 0 ? 2 : 0;
  }
  if (args[0] === '--version' || args[0] === '-v') {
    io.stdout(`${packageVersion()}\n`);
    return 0;
  }
  // help never reaches api.figma.com, so `aeb figma fetch --help` prints on any Node the CLI supports
  const wantsHelpOnly = args.includes('-h') || args.includes('--help');
  const tooOld = wantsHelpOnly ? null : nodeTooOldForFigma(args, io.env['AEB_NODE_VERSION'] ?? process.versions.node);
  if (tooOld) {
    io.stderr(`aeb: ${NODE_TOO_OLD}: ${tooOld}\n`);
    return 2;
  }
  const found = findCommand(args);
  const json = args.includes('--json');
  if (!found) {
    const group = groups().get(args[0] as string);
    const wantsHelp = args.includes('-h') || args.includes('--help');
    if (group) {
      io.stdout(groupHelp(args[0] as string, group));
      if (wantsHelp) return 0;
      io.stderr(`aeb ${args[0]}: ${args[1] === undefined ? 'missing subcommand' : `unknown subcommand ${JSON.stringify(args[1])}`}\n`);
      return 2;
    }
    const message = `unknown command ${JSON.stringify(args[0])}; aeb --help lists the commands`;
    if (json) raw.stdout(envelope(CLI_CODES.usage, message, []));
    io.stderr(`aeb: ${message}\n`);
    return 2;
  }
  const { spec, rest } = found;
  const name = commandName(spec);
  const reg = REGISTRY[name];
  if (rest.includes('-h') || rest.includes('--help')) {
    io.stdout(commandHelp(spec));
    return 0;
  }

  const fail = (err: CliError): number => {
    const items = err.items.length > 0 ? err.items : [{ level: 'error' as const, code: err.code, stage: spec.stage, message: err.message }];
    if (json) raw.stdout(envelope(err.code, err.message, items));
    const hint = err.code === CLI_CODES.usage ? ` (usage: ${commandUsage(spec)}; aeb ${name} --help)` : '';
    io.stderr(`aeb ${name}: failed | ${err.code}: ${oneLine(err.message)}${hint}\n`);
    return err.exitCode;
  };

  let values: FlagValues;
  let positionals: string[];
  try {
    const parsed = parseArgs({ args: normalizeArgv(spec, rest), options: parseOptions(spec), allowPositionals: true, strict: true });
    values = parsed.values as FlagValues;
    positionals = parsed.positionals;
  } catch (err) {
    return fail(new CliError(CLI_CODES.usage, (err as Error).message));
  }
  const { min, max } = spec.positional;
  if (positionals.length < min || positionals.length > max) {
    const want = min === max ? `${min}` : max === Number.POSITIVE_INFINITY ? `at least ${min}` : `${min} to ${max}`;
    return fail(new CliError(CLI_CODES.usage, `expects ${want} positional argument${want === '1' ? '' : 's'} (${spec.positional.doc || 'none'}), got ${positionals.length}`));
  }
  if (!reg) return fail(new CliError(CLI_CODES.notImplemented, `aeb ${name} has no handler`));

  const ctx: CommandContext = { spec, name, values, positionals, json: values.json === true, io };
  let result: CommandResult;
  try {
    result = await reg.handler(ctx);
  } catch (err) {
    if (err instanceof CliError) return fail(err);
    const e = err as Error;
    if (io.env.AEB_DEBUG && e && e.stack) io.stderr(`${e.stack}\n`);
    return fail(new CliError(CLI_CODES.failed, e && e.message ? e.message : String(err)));
  }

  let reportShown: string | null = null;
  if (result.reportDir !== null) {
    try {
      const written = writeReport(result.reportDir, spec.stage, result.items, result.document, result.reached);
      reportShown = display(written.md, io.cwd);
      if (result.settles !== undefined && result.document !== undefined) dropStage(result.settles, spec.stage, result.document.file);
    } catch (err) {
      io.stderr(`aeb ${name}: could not write report.json beside the output: ${oneLine((err as Error).message)}\n`);
    }
  }
  if (ctx.json) {
    if (result.payload === null) {
      const first = result.items.find((i) => i.level === 'error');
      raw.stdout(envelope(first ? first.code : CLI_CODES.failed, first ? first.message : 'no payload', result.items));
    } else {
      raw.stdout(JSON.stringify(result.payload, null, 2) + '\n');
    }
  } else if (result.text !== undefined && result.text.length > 0) {
    io.stdout(result.text.endsWith('\n') ? result.text : `${result.text}\n`);
  }
  io.stderr(banner({ command: name, items: result.items, degraded: result.degraded ?? [], report: reportShown }) + '\n');
  return result.exitCode ?? exitCodeFor(result.items);
}
