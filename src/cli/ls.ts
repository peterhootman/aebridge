// aeb ls <ir> [--contents] [--keys] [--comp id]: the command handler. The rows, the selector paths and the listing live in
// src/motion/ls.ts (ARCHITECTURE.md section 4: the motion module's ls() owns the selector grammar); LsRow is the --json shape.
import type { AeirProject } from '../ir/index.ts';
import { formatLs, lsRows, type LsOptions } from '../motion/ls.ts';
import { type CommandContext, type CommandResult, flag, readJson, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError } from './report.ts';

export { formatLs, lsRows } from '../motion/ls.ts';
export type { LsContentRow, LsKeyRow, LsOptions, LsRow } from '../motion/ls.ts';

export function runLs(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readJson(file, 'ls') as AeirProject;
  if (!doc || typeof doc !== 'object' || !Array.isArray((doc as { comps?: unknown }).comps)) {
    throw new CliError(CLI_CODES.inputUnreadable, `${file} is not an aeir document (no comps array); run aeb validate on it`);
  }
  const opts: LsOptions = { contents: flag(ctx, 'contents'), keys: flag(ctx, 'keys') };
  const comp = str(ctx, 'comp');
  if (comp !== undefined) {
    if (!doc.comps.some((c) => c.id === comp)) throw new CliError(CLI_CODES.usage, `--comp ${comp}: no comp with that id (comps: ${doc.comps.map((c) => c.id).join(', ')})`);
    opts.comp = comp;
  }
  const layers = lsRows(doc, opts);
  // read-only with no -o: it has no output folder, and the IR's folder may be a committed one
  return { items: [], payload: { layers }, text: formatLs(doc, layers), reportDir: null };
}
