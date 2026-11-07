// aeb fonts doctor <ir> [--run run.json]: src/fonts doctor (ARCHITECTURE.md section 5.1 step 4). Every face of the
// document resolved against this machine's font folders (advisory: After Effects runs its own font cascade), and
// with --run reconciled against what an AE run reported. Writes report.json / report.md beside the IR at stage fonts;
// the worst level the doctor emits is warn, so the command exits 0 unless the IR cannot be read.
import path from 'node:path';
import type { ReportItem, RunJson } from '../ir/index.ts';
import { shellArg } from '../shared/shell.ts';
import { type CommandContext, type CommandResult, readJson, resolvePath, str } from './context.ts';
import { readIr } from './files.ts';
import { CLI_CODES, CliError } from './report.ts';
import { oneLine } from '../shared/lines.ts';

export async function runFontsDoctor(ctx: CommandContext): Promise<CommandResult> {
  const fonts = await import('../fonts/index.ts');
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(file, ctx.spec.stage);
  if (!Array.isArray(doc.fonts)) throw new CliError(CLI_CODES.inputUnreadable, `${file} has no fonts list; run aeb validate ${shellArg(file)}`);
  let run: RunJson | undefined;
  const runArg = str(ctx, 'run');
  if (runArg !== undefined) {
    const parsed = readJson(resolvePath(ctx, runArg), ctx.spec.stage) as RunJson;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CliError(CLI_CODES.inputUnreadable, `${runArg} is not a run.json object`);
    run = parsed;
  }
  const items: ReportItem[] = fonts.doctor(doc, run);
  const lines = items.filter((i) => i.code !== 'FONT_RESOLVED' || items.length <= 12).map((i) => `${i.level.padEnd(5)} ${i.code}${i.at ? ` ${oneLine(i.at)}` : ''}: ${oneLine(i.message)}`);
  const resolved = items.filter((i) => i.code === 'FONT_RESOLVED').length;
  if (lines.length < items.length) lines.unshift(`${resolved} font(s) resolved (listed in report.md)`);
  return { items, payload: items, text: lines.length > 0 ? lines.join('\n') : `${path.basename(file)}: no fonts`, reportDir: path.dirname(file), document: { file } };
}
