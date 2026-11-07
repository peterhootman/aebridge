// aeb validate <ir> [--lottie-safe] [--target-ae 24.0]: the schema (src/ir/schema.json through ajv), the lint
// rules of ARCHITECTURE.md section 3.5, the Lottie loss scan under --lottie-safe, and under --target-ae the
// matchNames the document would emit whose minimum AE version (src/ae/matchnames.json) is above the target.
import path from 'node:path';
import { aboveVersion, qualifyPointer, toMatchPath } from '../ae/index.ts';
import { lint, validate, escapePointer, type AeirProject, type Layer, type ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, readJson, resolvePath, flag, str } from './context.ts';
import { shellArg } from '../shared/shell.ts';
import { display } from './paths.ts';
import { CLI_CODES, CliError, namingIr } from './report.ts';
import { oneLine } from '../shared/lines.ts';

export const AE_VERSION_ABOVE_TARGET = 'AE_VERSION_ABOVE_TARGET';

function isAnimatedLike(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return 'k' in v || 'keys' in v;
}

/**
 * Every matchName a layer would emit, from its typed leaves (through typed-map) and its raw `extra` trees. Leaves
 * the table does not map are skipped: validate reports versions, it does not police the typed map.
 */
export function layerMatchNames(layer: Layer): Set<string> {
  const names = new Set<string>();
  const add = (mn: string): void => {
    names.add(mn.replace(/:\d+$/, ''));
  };
  const stack: { v: unknown; ptr: string }[] = [];
  for (const key of Object.keys(layer)) {
    if (key === 'origin' || key === 'ae' || key === 'createdBy' || key === 'markers') continue;
    stack.push({ v: (layer as unknown as Record<string, unknown>)[key], ptr: '/' + escapePointer(key) });
  }
  while (stack.length > 0) {
    const { v, ptr } = stack.pop() as { v: unknown; ptr: string };
    if (ptr.startsWith('/extra')) {
      if (v && typeof v === 'object') {
        const mn = (v as { matchName?: unknown }).matchName;
        if (typeof mn === 'string') add(mn);
        for (const [k, child] of Object.entries(v as Record<string, unknown>)) stack.push({ v: child, ptr: `${ptr}/${escapePointer(k)}` });
      }
      continue;
    }
    if (isAnimatedLike(v)) {
      try {
        for (const mn of toMatchPath(qualifyPointer(layer as never, ptr))) add(mn);
      } catch {
        // not a typed AE property (or one the table leaves unmapped); nothing to version-check
      }
      continue;
    }
    if (v && typeof v === 'object') {
      if (Array.isArray(v)) v.forEach((child, i) => stack.push({ v: child, ptr: `${ptr}/${i}` }));
      else for (const [k, child] of Object.entries(v as Record<string, unknown>)) stack.push({ v: child, ptr: `${ptr}/${escapePointer(k)}` });
    }
  }
  return names;
}

/** AE_VERSION_ABOVE_TARGET warnings: one per layer and matchName whose minVersion is above the target. */
export function targetVersionItems(doc: AeirProject, target: string, stage = 'validate'): ReportItem[] {
  const above = new Map(aboveVersion(target).map((r) => [r.mn, r] as const));
  const items: ReportItem[] = [];
  if (above.size === 0) return items;
  doc.comps.forEach((comp, ci) => {
    comp.layers.forEach((layer, li) => {
      for (const mn of [...layerMatchNames(layer)].sort()) {
        const row = above.get(mn);
        if (!row) continue;
        items.push({
          level: 'warn',
          code: AE_VERSION_ABOVE_TARGET,
          stage,
          at: `/comps/${ci}/layers/${li}`,
          message: `${layer.name}: ${mn} needs After Effects ${row.minVersion} or newer; the target is ${target} (${row.versionEvidence})`,
          evidence: row.evidence,
          data: { matchName: mn, minVersion: row.minVersion, target, layer: layer.id },
        });
      }
    });
  });
  return items;
}

export function runValidate(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readJson(file, 'validate');
  const items: ReportItem[] = validate(doc, 'validate');
  const degraded: string[] = [];
  const shown = shellArg(display(file, ctx.io.cwd));
  const schemaOk = !items.some((i) => i.level === 'error');
  if (schemaOk) {
    items.push(...namingIr(lint(doc as AeirProject, flag(ctx, 'lottie-safe') ? 'lottie-safe' : 'ae', { stage: 'validate' }), shown));
    const target = str(ctx, 'target-ae');
    if (target !== undefined) {
      if (!/^\d+(\.\d+)?$/.test(target)) throw new CliError(CLI_CODES.usage, `--target-ae expects a version like 24.0, got ${JSON.stringify(target)}`);
      items.push(...targetVersionItems(doc as AeirProject, target));
    }
  } else {
    degraded.push('lint (the document does not match the schema)');
  }
  const lines = items.map((i) => `${i.level.padEnd(11)} ${i.code}${i.at !== undefined ? ` ${oneLine(i.at)}` : ''}: ${oneLine(i.message)}`);
  return {
    items,
    payload: items,
    text: lines.length > 0 ? lines.join('\n') : `${path.basename(file)}: valid`,
    // read-only with no -o: every finding is on stdout above, and the IR's folder may be a committed one
    reportDir: null,
    degraded,
  };
}
