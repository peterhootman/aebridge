// Types shared by the dispatcher and the command handlers.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import type { ReportItem } from '../ir/index.ts';
import type { CommandSpec } from './commands.ts';
import { CLI_CODES, CliError, type ReportDocument } from './report.ts';

export interface Io {
  stdout(s: string): void;
  stderr(s: string): void;
  cwd: string;
  env: Record<string, string | undefined>;
}

export type FlagValues = Record<string, string | boolean | undefined>;

export interface CommandContext {
  spec: CommandSpec;
  /** 'figma fetch', 'validate', ... */
  name: string;
  values: FlagValues;
  positionals: string[];
  json: boolean;
  io: Io;
}

export interface CommandResult {
  items: ReportItem[];
  /** The --json payload (the last column of the command table). */
  payload: unknown;
  /** Human-readable stdout when --json is off. */
  text?: string;
  /** Folder for report.json and report.md; null writes none. */
  reportDir: string | null;
  /** The document this report is about, when the folder may hold others: a report on another one starts fresh. */
  document?: ReportDocument;
  /** A refusal's, a dry run's or a bake's: the stages it got to, its own among them where it did, so the rows of the others stay (mergeReport). */
  reached?: readonly string[];
  /** A finished run's that reports in a folder of its own: the folder a refusal of it reported in, which loses that stage's rows (dropStage). */
  settles?: string;
  /** Steps this run could not perform; they go into the banner. */
  degraded?: string[];
  /** Overrides the exit status derived from the items. */
  exitCode?: number;
}

export type Handler = (ctx: CommandContext) => Promise<CommandResult> | CommandResult;

export function resolvePath(ctx: CommandContext, p: string): string {
  return path.resolve(ctx.io.cwd, p);
}

export function str(ctx: CommandContext, name: string): string | undefined {
  const v = ctx.values[name];
  return typeof v === 'string' ? v : undefined;
}

/** A string flag that takes one of a few words; throws CLI_USAGE on any other. */
export function oneOf<T extends string>(ctx: CommandContext, name: string, allowed: readonly T[]): T | undefined {
  const v = str(ctx, name);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new CliError(CLI_CODES.usage, `--${name} expects ${allowed.join(', ')}, got ${JSON.stringify(v)}`);
  return v as T;
}

export function flag(ctx: CommandContext, name: string): boolean {
  return ctx.values[name] === true;
}

/** Reads and parses a JSON file, or throws INPUT_UNREADABLE naming the file and the reason. */
export function readJson(file: string, stage: string): unknown {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    throw new CliError(CLI_CODES.inputUnreadable, `cannot read ${file}: ${(err as Error).message}`, {
      items: [{ level: 'error', code: CLI_CODES.inputUnreadable, stage, message: `cannot read ${file}` }],
    });
  }
  try {
    return JSON.parse(text.replace(/^\ufeff/, '')) as unknown;
  } catch (err) {
    throw new CliError(CLI_CODES.inputUnreadable, `${file} is not JSON: ${(err as Error).message}`, {
      items: [{ level: 'error', code: CLI_CODES.inputUnreadable, stage, message: `${file} is not JSON` }],
    });
  }
}

/** Positive number flag ('30', '0.5'); throws CLI_USAGE on anything else. */
export function numberFlag(ctx: CommandContext, name: string, fallback: number): number {
  const v = str(ctx, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new CliError(CLI_CODES.usage, `--${name} expects a non-negative number, got ${JSON.stringify(v)}`);
  return n;
}
