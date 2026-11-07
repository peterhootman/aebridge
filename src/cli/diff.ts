// aeb diff <ir> <ir>: ir.diff as a list of RFC 6901 pointers (ARCHITECTURE.md section 4, ir row). Readback
// tolerance tags (11.3) are kept on numeric changes; the human listing shows them.
import path from 'node:path';
import { diff, type Change } from '../ir/index.ts';
import { type CommandContext, type CommandResult, readJson, resolvePath } from './context.ts';
import { oneLine } from '../shared/lines.ts';

function short(v: unknown): string {
  if (v === undefined) return '';
  const s = JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}

export function formatChanges(changes: readonly Change[]): string {
  if (changes.length === 0) return 'no changes';
  const sign = { added: '+', removed: '-', changed: '~' } as const;
  return changes
    .map((c) => {
      const tol = c.tolerance ? ` [${c.tolerance}]` : '';
      if (c.kind === 'added') return `${sign.added} ${oneLine(c.pointer)}: ${short(c.after)}`;
      if (c.kind === 'removed') return `${sign.removed} ${oneLine(c.pointer)}: ${short(c.before)}`;
      return `${sign.changed} ${oneLine(c.pointer)}: ${short(c.before)} -> ${short(c.after)}${tol}`;
    })
    .join('\n');
}

export function runDiff(ctx: CommandContext): CommandResult {
  const a = resolvePath(ctx, ctx.positionals[0] as string);
  const b = resolvePath(ctx, ctx.positionals[1] as string);
  const changes = diff(readJson(a, 'diff'), readJson(b, 'diff'));
  // a compare of two inputs has no output folder, and report.* beside the first one would litter it (as aeb ls, section 21 item 44)
  return { items: [], payload: changes, text: formatChanges(changes), reportDir: null };
}
