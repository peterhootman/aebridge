// aeb figma mcp, aeb figma fetch and aeb figma ledger (ARCHITECTURE.md sections 5.1 and 9).
//
// aeb figma mcp <dump-dir> prints the paste text for the Figma MCP use_figma tool: the `var AEB_ARGS = {...};`
// banner followed by the committed src/figma/extract.plugin.js, built by src/figma/mcp.ts mcpScript. `--next` runs
// the stateless state machine nextStep over the dump directory (plan, then one nodes op per pending top-level or
// split child, then one image op per hash), and `--record reply.json` validates and saves one reply under its
// protocol name (recordReply) before printing the next step. The explicit form (`--op plan|nodes|image` with its
// roots, ids or hash) prints one paste text without reading the directory beyond plan.json.
//
// aeb figma fetch is the REST client (src/figma fetch) with its ledger; aeb figma ledger shows or updates the
// monthly REST and MCP ledger at ~/.aeb/figma-ledger.json.
//
// The figma module is loaded lazily so commands that never touch Figma do not pay for ajv and the dump schema.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchOptions, ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, readJson, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display, repoRoot } from './paths.ts';
import { aebHome } from '../shared/home.ts';
import { flagArg, shellArg } from '../shared/shell.ts';
import { oneLine } from '../shared/lines.ts';

type McpModule = typeof import('../figma/mcp.ts');
type FigmaModule = typeof import('../figma/index.ts');

export const EXTRACTOR_REL = path.join('src', 'figma', 'extract.plugin.js');

const list = (s: string | undefined): string[] => (s ? s.split(',').map((x) => x.trim()).filter((x) => x.length > 0) : []);

function extractorPath(): string | null {
  const root = repoRoot();
  if (root && existsSync(path.join(root, EXTRACTOR_REL))) return path.join(root, EXTRACTOR_REL);
  // a dist/ copied outside a clone: scripts/build-dist.mjs puts the extractor beside dist/aeb.cjs
  const here = typeof __dirname === 'string' && __dirname ? __dirname : null;
  if (here && existsSync(path.join(here, 'extract.plugin.js'))) return path.join(here, 'extract.plugin.js');
  return root ? path.join(root, EXTRACTOR_REL) : null;
}

/** True when the committed extractor exists. */
export function extractorPresent(): boolean {
  const p = extractorPath();
  return p !== null && existsSync(p);
}

/** The home folder the ledger and token live under (shared aebHome: AEB_HOME, else the OS home). */
export function homeDir(ctx: CommandContext): string {
  return aebHome(ctx.io.env);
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

/** A thrown McpError or FigmaError as error report items (null for anything else). */
function moduleErrorItems(err: unknown, stage: string): ReportItem[] | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { name?: string; code?: unknown; message?: string; items?: unknown; data?: unknown };
  if ((e.name !== 'McpError' && e.name !== 'FigmaError') || typeof e.code !== 'string') return null;
  const own = Array.isArray(e.items) ? (e.items as ReportItem[]).map((i) => ({ ...i, stage: i.stage === 'figma' ? stage : i.stage })) : [];
  if (own.some((i) => i.level === 'error')) return own;
  return [...own, item('error', e.code, stage, e.message ?? String(e.code), e.data === undefined ? {} : { data: e.data })];
}

function failed(items: ReportItem[], reportDir: string | null, extra: Partial<CommandResult> = {}): CommandResult {
  const first = items.find((i) => i.level === 'error');
  return { items, payload: null, text: first ? `${first.code}: ${oneLine(first.message)}` : '', reportDir, exitCode: 1, ...extra };
}

/** Where a fetch that wrote no cache file reports. It has no document, and a working folder can be one's: its row is not about that (L-69). */
const fetchReportDir = (ctx: CommandContext): string => path.join(ctx.io.cwd, '.aeb', 'fetch');

/** The banner fields shared by the explicit ops and a fresh plan (the flags of section 5.4). */
function bannerFlags(ctx: CommandContext, mcp: McpModule): Omit<import('../figma/mcp.ts').AebArgs, 'op' | 'fileKey' | 'planHash' | 'ids' | 'hash' | 'roots'> {
  if (flag(ctx, 'include-hidden') && flag(ctx, 'skip-hidden')) throw new CliError(CLI_CODES.usage, '--include-hidden and --skip-hidden contradict each other');
  return {
    maxChars: intFlag(ctx, 'max-chars', mcp.DEFAULT_ARGS.maxChars),
    imageMaxBytes: intFlag(ctx, 'image-max-bytes', mcp.DEFAULT_ARGS.imageMaxBytes),
    rasterIds: list(str(ctx, 'raster-ids')),
    rasterScale: intFlag(ctx, 'raster-scale', mcp.DEFAULT_ARGS.rasterScale, [1, 2, 3, 4]),
    includeHidden: !flag(ctx, 'skip-hidden'),
    measureText: !flag(ctx, 'no-measure-text'),
    variables: flag(ctx, 'variables'),
    extractor: mcp.EXTRACTOR_ID,
  };
}

/** The plan.json of a dump directory, read loosely (only planHash and fileKey are needed for an explicit op). */
function planFields(planFile: string): { planHash: string; fileKey: string } {
  if (!existsSync(planFile)) return { planHash: '', fileKey: '' };
  try {
    const plan = JSON.parse(readFileSync(planFile, 'utf8')) as { planHash?: unknown; fileKey?: unknown };
    return { planHash: typeof plan.planHash === 'string' ? plan.planHash : '', fileKey: typeof plan.fileKey === 'string' ? plan.fileKey : '' };
  } catch {
    throw new CliError(CLI_CODES.inputUnreadable, `${planFile} is not JSON; save the plan reply verbatim`);
  }
}

interface McpPayload {
  op: 'plan' | 'nodes' | 'image' | 'svg' | 'complete';
  ids?: string[];
  hash?: string;
  save?: string;
  text?: string;
  chars?: number;
  lost?: string[];
  remaining: { nodes: string[]; images: string[]; svgs?: string[] };
  recorded?: { saved: string; kind: string; duplicate: boolean; cachedImage?: string };
}

function stepText(ctx: CommandContext, p: McpPayload, dumpDir: string): { text: string; note: string } {
  const rel = (f: string): string => display(f, ctx.io.cwd);
  // a walk holds these in its flags and nowhere on disk, so a step printed without them asks for another dump (L-98)
  const fallback = str(ctx, 'fallback') === 'svg' ? ' --fallback svg' : '';
  if (p.op === 'complete') {
    const lost = p.lost && p.lost.length > 0 ? ` (${p.lost.length} node(s) too large to dump: ${p.lost.join(', ')}; MCP_DUMP_SPLIT in the import report)` : '';
    return { text: `complete${lost}\nnext: aeb import figma ${shellArg(rel(dumpDir))} --source mcp -o work/<name>.aeir.json${fallback}`, note: '' };
  }
  const planInfo = str(ctx, 'plan-info');
  const walk = `${fallback}${flag(ctx, 'variables') ? ' --variables' : ''}${planInfo === undefined ? '' : ` ${flagArg('plan-info', planInfo)}`}`;
  const left = `${p.remaining.nodes.length} node request(s) and ${p.remaining.images.length} image(s) still to go, this one included`;
  const note = `paste the text on stdout into use_figma, save the JSON reply verbatim as ${rel(p.save as string)} (or pass it to aeb figma mcp ${shellArg(rel(dumpDir))} --record <reply.json>${walk}), run aeb figma ledger --mcp +1, then aeb figma mcp ${shellArg(rel(dumpDir))} --next${walk}; ${left}`;
  return { text: p.text as string, note };
}

/** aeb figma mcp <dump-dir> [--op ...|--next|--record reply.json] ... */
export async function runFigmaMcp(ctx: CommandContext): Promise<CommandResult> {
  const scriptPath = extractorPath();
  if (!scriptPath || !existsSync(scriptPath)) {
    throw new CliError(
      CLI_CODES.notImplemented,
      'aeb figma mcp needs src/figma/extract.plugin.js (the Plugin-API extractor of ARCHITECTURE.md section 9.2), which is not in this build: run node scripts/build-extract.mjs, or use aeb figma fetch or a manual SVG or PNG export (aeb import svg / png)',
    );
  }
  const mcp = (await import('../figma/mcp.ts')) as McpModule;
  const dumpDir = resolvePath(ctx, ctx.positionals[0] as string);
  const stage = ctx.spec.stage;
  const op = str(ctx, 'op');
  const record = str(ctx, 'record');
  const next = flag(ctx, 'next') || record !== undefined;
  if (op !== undefined && next) throw new CliError(CLI_CODES.usage, '--op prints one explicit paste text; --next and --record walk the dump directory: pass one or the other');
  if (op !== undefined && op !== 'plan' && op !== 'nodes' && op !== 'image') throw new CliError(CLI_CODES.usage, `--op expects plan, nodes or image, got ${JSON.stringify(op)}`);
  const items: ReportItem[] = [];
  let payload: McpPayload;
  try {
    if (next) {
      let recorded: McpPayload['recorded'];
      if (record !== undefined) {
        const replyFile = resolvePath(ctx, record);
        let replyText: string;
        try {
          replyText = readFileSync(replyFile, 'utf8');
        } catch (err) {
          throw new CliError(CLI_CODES.inputUnreadable, `cannot read ${replyFile}: ${(err as Error).message}`);
        }
        const r = mcp.recordReply(dumpDir, replyText);
        items.push(...r.items.map((i) => ({ ...i, stage })));
        items.push(item('info', 'MCP_REPLY_SAVED', stage, `${r.kind} reply ${r.duplicate ? 'already saved as' : 'saved as'} ${display(r.saved, ctx.io.cwd)}${r.cachedImage ? ` (image cached at ${display(r.cachedImage, ctx.io.cwd)})` : ''}`, { data: { saved: r.saved, kind: r.kind, duplicate: r.duplicate } }));
        recorded = { saved: r.saved, kind: r.kind, duplicate: r.duplicate, ...(r.cachedImage ? { cachedImage: r.cachedImage } : {}) };
      }
      const fileKey = str(ctx, 'file-key');
      const roots = list(str(ctx, 'roots'));
      const fb = str(ctx, 'fallback');
      if (fb !== undefined && fb !== 'svg') throw new CliError(CLI_CODES.usage, `--fallback expects svg, got ${JSON.stringify(fb)}`);
      const opts: import('../figma/mcp.ts').NextOptions = { scriptPath, variables: flag(ctx, 'variables'), svgFallback: fb === 'svg' };
      if (!existsSync(path.join(dumpDir, 'plan.json')) && fileKey && roots.length > 0) {
        opts.plan = { ...bannerFlags(ctx, mcp), fileKey, roots };
      }
      const step = mcp.nextStep(dumpDir, opts);
      for (const h of step.remaining.unsafe ?? []) items.push(item('error', 'FIGMA_UNSAFE_NAME', stage, `a saved node reply names image hash ${JSON.stringify(h.slice(0, 80))}, which is not a plain hash: it is not requested and never becomes a file name (re-dump that node)`, { data: { hash: h.slice(0, 200) } }));
      if (step.op === 'complete') payload = { op: 'complete', lost: step.lost, remaining: step.remaining };
      else {
        payload = { op: step.op, save: step.save, text: step.text, chars: step.chars, remaining: step.remaining };
        if (step.op === 'nodes' || step.op === 'svg') payload.ids = step.ids;
        if (step.op === 'image') payload.hash = step.hash;
      }
      if (recorded) payload.recorded = recorded;
    } else {
      const o = (op ?? 'plan') as 'plan' | 'nodes' | 'image';
      const planFile = path.join(dumpDir, 'plan.json');
      const plan = o === 'plan' ? { planHash: '', fileKey: '' } : planFields(planFile);
      const fileKey = str(ctx, 'file-key') ?? plan.fileKey;
      if (!fileKey) throw new CliError(CLI_CODES.usage, '--file-key is required (figma.fileKey is not readable inside use_figma)');
      const args = { ...bannerFlags(ctx, mcp), op: o, fileKey, roots: list(str(ctx, 'roots')), ids: list(str(ctx, 'ids')), hash: str(ctx, 'hash') ?? '', planHash: plan.planHash };
      if (o === 'plan' && args.roots.length === 0) throw new CliError(CLI_CODES.usage, '--op plan needs --roots (the frame ids from get_metadata)');
      if (o === 'nodes' && args.ids.length === 0) throw new CliError(CLI_CODES.usage, '--op nodes needs --ids');
      if (o === 'image' && !args.hash) throw new CliError(CLI_CODES.usage, '--op image needs --hash');
      if (o !== 'plan' && !plan.planHash) throw new CliError(CLI_CODES.usage, `--op ${o} needs ${display(planFile, ctx.io.cwd)} (save the plan reply there first)`);
      const text = mcp.mcpScript(args, { scriptPath });
      const save = o === 'plan' ? planFile : o === 'image' ? path.join(dumpDir, `image-${args.hash}.json`) : path.join(dumpDir, 'nodes-<k>.json');
      payload = { op: o, save, text, chars: text.length, remaining: { nodes: [], images: [] } };
      if (o === 'nodes') payload.ids = args.ids;
      if (o === 'image') payload.hash = args.hash;
    }
  } catch (err) {
    if (err instanceof CliError) throw err;
    const errs = moduleErrorItems(err, stage);
    if (!errs) throw err;
    // a dump folder that is not there has no report: the working directory is nobody's dump, and the error prints either way
    return failed([...items, ...errs], next && existsSync(dumpDir) ? dumpDir : null);
  }
  // section 9.1: the remaining calls of this dump against the seat's MCP budget, before any paste text is printed
  if (next && payload.op !== 'complete') {
    const budget = await mcpBudget(ctx, payload.remaining.nodes.length + payload.remaining.images.length + (payload.remaining.svgs?.length ?? 0));
    items.push(...budget.items);
    if (budget.refused) return failed(items, existsSync(dumpDir) ? dumpDir : null);
  }
  if (payload.chars !== undefined && payload.chars > mcp.SCRIPT_WARN) {
    items.push(item('warn', 'MCP_SCRIPT_LONG', stage, `the paste text is ${payload.chars} characters, close to the use_figma limit of ${mcp.SCRIPT_LIMIT}`, { data: { chars: payload.chars } }));
  }
  const { text, note } = stepText(ctx, payload, dumpDir);
  if (note) ctx.io.stderr(`${note}\n`);
  // only a walk of the folder has anything to report on it: an explicit op prints a paste text and reads nothing there
  return { items, payload, text, reportDir: next && existsSync(dumpDir) ? dumpDir : null };
}

// ------------------------------------------------------------------------------------------------ ledger

/** The MCP_CALL_BUDGET pre-check of section 9.1: `planned` calls against what the ledger says is left for this user. */
async function mcpBudget(ctx: CommandContext, planned: number): Promise<{ items: ReportItem[]; refused: boolean }> {
  const fig = (await import('../figma/index.ts')) as FigmaModule;
  const stage = ctx.spec.stage;
  const home = homeDir(ctx);
  const items: ReportItem[] = [];
  const info = planInfoFrom(ctx, fig);
  const user = ledgerUser(ctx, fig, home, []);
  try {
    const left = fig.mcpCheck(home, user, planned, info, new Date());
    items.push(item('info', 'MCP_CALLS_PLANNED', stage, `this dump needs ${planned} more use_figma call(s); ${left === 'unknown' ? `the seat's MCP budget is unknown (pass --plan-info whoami.json)` : `${left} remain`}`, { data: { planned, left } }));
    return { items, refused: false };
  } catch (err) {
    const errs = moduleErrorItems(err, stage);
    if (!errs) throw err;
    return { items: [...items, ...errs], refused: true };
  }
}

function planInfoFrom(ctx: CommandContext, fig: FigmaModule): import('../figma/index.ts').PlanInfo {
  const file = str(ctx, 'plan-info');
  if (file === undefined) return { source: 'default' };
  return fig.parsePlanInfo(readJson(resolvePath(ctx, file), ctx.spec.stage));
}

/** The ledger user: the one the Figma token maps to, else the only user the ledger knows, else 'unknown'. */
function ledgerUser(ctx: CommandContext, fig: FigmaModule, home: string, report: ReportItem[]): string {
  const ledger = fig.loadLedger(home);
  const token = fig.readToken(ctx.io.env as NodeJS.ProcessEnv, home, report);
  if (token) {
    const key = createHash('sha256').update(token).digest('hex').slice(0, 16);
    const id = ledger.users[key]?.id;
    if (id) return id;
  }
  const ids = [...new Set(Object.values(ledger.users).map((u) => u.id))];
  return ids.length === 1 ? (ids[0] as string) : 'unknown';
}

function monthDate(ctx: CommandContext): Date {
  const m = str(ctx, 'month');
  if (m === undefined) return new Date();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new CliError(CLI_CODES.usage, `--month expects YYYY-MM, got ${JSON.stringify(m)}`);
  return new Date(`${m}-15T12:00:00.000Z`);
}

/** aeb figma ledger [--mcp [+n]] [--plan-info whoami.json] [--month YYYY-MM]. */
export async function runFigmaLedger(ctx: CommandContext): Promise<CommandResult> {
  const fig = (await import('../figma/index.ts')) as FigmaModule;
  const stage = ctx.spec.stage;
  const home = homeDir(ctx);
  const items: ReportItem[] = [];
  const info = planInfoFrom(ctx, fig);
  const when = monthDate(ctx);
  const user = ledgerUser(ctx, fig, home, items);
  const mcpArg = str(ctx, 'mcp');
  if (mcpArg !== undefined && mcpArg !== '') {
    const m = /^\+?(\d+)$/.exec(mcpArg.trim());
    if (!m || Number(m[1]) < 1) throw new CliError(CLI_CODES.usage, `--mcp expects +n (n MCP calls to record), got ${JSON.stringify(mcpArg)}`);
    if (str(ctx, 'month') !== undefined) throw new CliError(CLI_CODES.usage, '--mcp +n records calls now; it cannot be combined with --month');
    const e = fig.mcpAdd(home, user, Number(m[1]), info, new Date());
    items.push(item('info', 'LEDGER_MCP_RECORDED', stage, `recorded ${m[1]} MCP call(s): ${e.calls} this month${e.cap !== null ? ` of ${e.cap}` : ''}`, { data: { calls: e.calls, cap: e.cap } }));
  }
  const dumpArg = str(ctx, 'dump');
  if (dumpArg !== undefined) {
    const mcp = (await import('../figma/mcp.ts')) as McpModule;
    const dir = resolvePath(ctx, dumpArg);
    const cov = mcp.coverage(mcp.readDump(dir));
    const planned = existsSync(path.join(dir, 'plan.json')) ? cov.pending.length + cov.images.length : 1;
    const budget = await mcpBudget(ctx, planned);
    items.push(...budget.items);
    if (budget.refused) return failed(items, path.dirname(fig.ledgerPath(home)));
  }
  let status: ReturnType<FigmaModule['ledgerStatus']>;
  try {
    status = fig.ledgerStatus(home, user, info, when);
  } catch (err) {
    const errs = moduleErrorItems(err, stage);
    if (!errs) throw err;
    return failed(errs, path.dirname(fig.ledgerPath(home)));
  }
  const left = (spent: number, cap: number | null): string => (cap === null ? `${spent} spent, no monthly cap known` : `${spent} of ${cap} spent, ${Math.max(0, cap - spent)} left`);
  const restLine = `REST Tier 1: ${left(status.rest.spent, status.rest.cap)}`;
  const mcpLine = `MCP: ${left(status.mcp.spent, status.mcp.cap)}${status.mcp.dailyCap !== null ? `, ${status.mcp.today} of ${status.mcp.dailyCap} today` : ''}`;
  for (const [spent, cap, what] of [
    [status.rest.spent, status.rest.cap, 'REST Tier 1'],
    [status.mcp.spent, status.mcp.cap, 'MCP'],
  ] as const) {
    if (cap !== null && spent >= cap) items.push(item('warn', 'BUDGET_BLOCKED', stage, `the monthly ${what} budget is spent (${spent} of ${cap})`));
  }
  const payload = { month: when.toISOString().slice(0, 7), user, plan: info, ledger: fig.ledgerPath(home), rest: status.rest, mcp: status.mcp };
  const text = [`${payload.month} (${info.source === 'default' ? 'plan unknown: pass --plan-info whoami.json' : `${info.plan ?? '?'} plan, ${info.seat ?? '?'} seat`})`, restLine, mcpLine].join('\n');
  return { items, payload, text, reportDir: path.dirname(fig.ledgerPath(home)) };
}

// ------------------------------------------------------------------------------------------------ fetch

function oneOf<T extends string>(ctx: CommandContext, name: string, allowed: readonly T[]): T | undefined {
  const v = str(ctx, name);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new CliError(CLI_CODES.usage, `--${name} expects ${allowed.join(', ')}, got ${JSON.stringify(v)}`);
  return v as T;
}

/** The FetchOptions of the flags (shared by aeb figma fetch and aeb import figma --fetch). */
export function fetchOptions(ctx: CommandContext, ref: string, nodeIds: string[], fetchAllowed: boolean): FetchOptions {
  const opts: FetchOptions = { fileKey: ref, nodeIds, dryRun: flag(ctx, 'dry-run'), fetch: fetchAllowed, rasters: flag(ctx, 'rasters') };
  const version = str(ctx, 'version');
  if (version !== undefined) opts.version = version;
  const planInfo = str(ctx, 'plan-info');
  if (planInfo !== undefined) opts.planInfo = resolvePath(ctx, planInfo);
  const seat = oneOf(ctx, 'seat', ['dev', 'full'] as const);
  if (seat !== undefined) opts.seat = seat;
  const plan = oneOf(ctx, 'plan', ['pro', 'org', 'enterprise'] as const);
  if (plan !== undefined) opts.plan = plan;
  if (str(ctx, 'ids-per-request') !== undefined) opts.idsPerRequest = intFlag(ctx, 'ids-per-request', 100);
  const ca = str(ctx, 'ca-file');
  if (ca !== undefined) opts.caFile = resolvePath(ctx, ca);
  return opts;
}

/** aeb figma fetch <fileKey|url> --nodes ids ... */
export async function runFigmaFetch(ctx: CommandContext): Promise<CommandResult> {
  const fig = (await import('../figma/index.ts')) as FigmaModule;
  const stage = ctx.spec.stage;
  const items: ReportItem[] = [];
  const opts = fetchOptions(ctx, ctx.positionals[0] as string, list(str(ctx, 'nodes')), true);
  const env = ctx.io.env as NodeJS.ProcessEnv;
  let result: Awaited<ReturnType<FigmaModule['fetch']>>;
  try {
    result = await fig.fetch(opts, { home: homeDir(ctx), cwd: ctx.io.cwd, env, report: items });
  } catch (err) {
    const errs = moduleErrorItems(err, stage);
    if (!errs) throw err;
    return failed([...items.map((i) => ({ ...i, stage })), ...errs], fetchReportDir(ctx));
  }
  const rel = (p: string): string => display(p, ctx.io.cwd);
  const lines = [
    `${opts.dryRun ? 'would write' : 'nodes'} ${rel(result.nodesPath)} (version ${result.version})`,
    `spent: tier 1 ${result.spent.tier1}, tier 2 ${result.spent.tier2}, tier 3 ${result.spent.tier3}; Tier 1 left this month: ${result.remaining}`,
  ];
  if (!opts.dryRun) lines.push(`next: aeb import figma ${shellArg(rel(result.nodesPath))} --source rest -o work/<name>.aeir.json`);
  const reportDir = opts.dryRun ? fetchReportDir(ctx) : path.dirname(result.nodesPath);
  return { items: items.map((i) => ({ ...i, stage })), payload: result, text: lines.join('\n'), reportDir };
}
