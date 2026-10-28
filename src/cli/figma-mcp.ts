// aeb figma mcp <dump-dir>: prints the paste text for the Figma MCP use_figma tool, one line
// `var AEB_ARGS = {...};` followed by the committed src/figma/extract.plugin.js (ARCHITECTURE.md section 9.2).
// Claude never edits the script. The extractor is built in Phase 1; until the file exists the command says so.
// `--next` (reading the dump directory to choose the next op) belongs to the figma module and is Phase 1 too;
// the explicit form (--op with its ids or hash) works as soon as the extractor is committed.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type CommandContext, type CommandResult, flag, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError } from './report.ts';
import { display, repoRoot } from './paths.ts';

export const EXTRACTOR_REL = path.join('src', 'figma', 'extract.plugin.js');
export const EXTRACTOR_ID = 'aeb-extract 2.0';

export interface AebArgs {
  op: 'plan' | 'nodes' | 'image';
  fileKey: string;
  roots: string[];
  ids: string[];
  hash: string;
  planHash: string;
  maxChars: number;
  imageMaxBytes: number;
  rasterIds: string[];
  rasterScale: number;
  includeHidden: boolean;
  measureText: boolean;
  variables: boolean;
  extractor: string;
}

const list = (s: string | undefined): string[] => (s ? s.split(',').map((x) => x.trim()).filter((x) => x.length > 0) : []);

/** ASCII JSON: every code point above 0x7E as \uXXXX, so the banner survives any paste path. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function bannerLine(args: AebArgs): string {
  return `var AEB_ARGS = ${asciiJson(args)};`;
}

function intFlag(ctx: CommandContext, name: string, fallback: number, allowed?: number[]): number {
  const v = str(ctx, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || (allowed && !allowed.includes(n))) {
    throw new CliError(CLI_CODES.usage, `--${name} expects ${allowed ? allowed.join(', ') : 'a positive integer'}, got ${JSON.stringify(v)}`);
  }
  return n;
}

/** Builds AEB_ARGS from the flags, taking planHash and fileKey from <dump-dir>/plan.json when present. */
export function argsFromFlags(ctx: CommandContext, dumpDir: string): AebArgs {
  const op = str(ctx, 'op') ?? 'plan';
  if (op !== 'plan' && op !== 'nodes' && op !== 'image') throw new CliError(CLI_CODES.usage, `--op expects plan, nodes or image, got ${JSON.stringify(op)}`);
  let planHash = '';
  let planFileKey = '';
  const planFile = path.join(dumpDir, 'plan.json');
  if (op !== 'plan' && existsSync(planFile)) {
    try {
      const plan = JSON.parse(readFileSync(planFile, 'utf8')) as { planHash?: unknown; fileKey?: unknown; args?: { fileKey?: unknown } };
      if (typeof plan.planHash === 'string') planHash = plan.planHash;
      if (typeof plan.fileKey === 'string') planFileKey = plan.fileKey;
      else if (plan.args && typeof plan.args.fileKey === 'string') planFileKey = plan.args.fileKey;
    } catch {
      throw new CliError(CLI_CODES.inputUnreadable, `${planFile} is not JSON; save the plan reply verbatim`);
    }
  }
  const fileKey = str(ctx, 'file-key') ?? planFileKey;
  if (!fileKey) throw new CliError(CLI_CODES.usage, '--file-key is required (figma.fileKey is not readable inside use_figma)');
  const args: AebArgs = {
    op,
    fileKey,
    roots: list(str(ctx, 'roots')),
    ids: list(str(ctx, 'ids')),
    hash: str(ctx, 'hash') ?? '',
    planHash,
    maxChars: intFlag(ctx, 'max-chars', 500000),
    imageMaxBytes: intFlag(ctx, 'image-max-bytes', 2000000),
    rasterIds: list(str(ctx, 'raster-ids')),
    rasterScale: intFlag(ctx, 'raster-scale', 2, [1, 2, 3, 4]),
    includeHidden: flag(ctx, 'include-hidden'),
    measureText: !flag(ctx, 'no-measure-text'),
    variables: flag(ctx, 'variables'),
    extractor: EXTRACTOR_ID,
  };
  if (op === 'plan' && args.roots.length === 0) throw new CliError(CLI_CODES.usage, '--op plan needs --roots (the frame ids from get_metadata)');
  if (op === 'nodes' && args.ids.length === 0) throw new CliError(CLI_CODES.usage, '--op nodes needs --ids');
  if (op === 'image' && !args.hash) throw new CliError(CLI_CODES.usage, '--op image needs --hash');
  if (op !== 'plan' && !planHash) throw new CliError(CLI_CODES.usage, `--op ${op} needs ${display(planFile, ctx.io.cwd)} (save the plan reply there first)`);
  return args;
}

function saveName(args: AebArgs, dumpDir: string): string {
  if (args.op === 'plan') return path.join(dumpDir, 'plan.json');
  if (args.op === 'image') return path.join(dumpDir, `image-${args.hash}.json`);
  return path.join(dumpDir, 'nodes-<k>.json');
}

function extractorPath(): string | null {
  const root = repoRoot();
  return root ? path.join(root, EXTRACTOR_REL) : null;
}

/** True when the committed extractor exists (Phase 1 builds it). */
export function extractorPresent(): boolean {
  const p = extractorPath();
  return p !== null && existsSync(p);
}

export function runFigmaMcp(ctx: CommandContext): CommandResult {
  const extractor = extractorPath();
  if (!extractor || !existsSync(extractor)) {
    throw new CliError(
      CLI_CODES.notImplemented,
      'aeb figma mcp is not available in this build: src/figma/extract.plugin.js (the Plugin-API extractor of ARCHITECTURE.md section 9.2) is built in Phase 1. ' +
        'Until then use a REST fetch (aeb figma fetch, Phase 1) or a manual SVG or PNG export (aeb import svg / png, Phase 1).',
    );
  }
  if (flag(ctx, 'next')) {
    throw new CliError(CLI_CODES.notImplemented, 'aeb figma mcp --next reads the dump directory through the figma module (src/figma, Phase 1), which is not in this build; pass --op with its ids or hash instead');
  }
  const dumpDir = resolvePath(ctx, ctx.positionals[0] as string);
  const args = argsFromFlags(ctx, dumpDir);
  const script = readFileSync(extractor, 'utf8');
  const text = `${bannerLine(args)}\n${script.replace(/\s+$/, '')}\n`;
  const save = saveName(args, dumpDir);
  ctx.io.stderr(`paste the text below into use_figma, save the JSON reply verbatim as ${display(save, ctx.io.cwd)}, then run aeb figma ledger --mcp +1\n`);
  const payload = { op: args.op, ids: args.op === 'nodes' ? args.ids : undefined, hash: args.op === 'image' ? args.hash : undefined, text, chars: text.length, remaining: { nodes: [] as string[], images: [] as string[] } };
  return { items: [], payload, text, reportDir: dumpDir };
}
