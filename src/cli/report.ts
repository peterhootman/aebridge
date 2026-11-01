// The uniform report contract (ARCHITECTURE.md sections 1 item 4 and 3.4): every command writes report.json
// (an array of ReportItem) and report.md beside its primary output, prints one degradation banner line, and
// under --json prints its payload on stdout.
//
// Several commands write beside the same input (aeb validate and aeb fonts doctor both write beside the IR,
// section 5.1 step 4, "each under its own stage"), so the writer merges: it keeps the items of other stages
// already in report.json and replaces those of the stages this run owns (the command's stage, the library
// stages it calls, and every stage among the new items). Every document lands in work/, so a command on a document says
// which one, report.md carries it, and a report on another document starts fresh instead of keeping that one's rows.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ReportItem } from '../ir/index.ts';

export type Level = ReportItem['level'];

/** Severity order used for sorting, counting and the banner. */
export const LEVELS: readonly Level[] = ['error', 'conflict', 'needs-human', 'loss', 'warn', 'info'];

/** Codes the CLI itself emits (rows requested for docs/report-codes.md, see scratch/deps-requests.md). */
export const CLI_CODES = {
  usage: 'CLI_USAGE',
  notImplemented: 'NOT_IMPLEMENTED',
  moduleUnavailable: 'MODULE_UNAVAILABLE',
  inputUnreadable: 'INPUT_UNREADABLE',
  failed: 'COMMAND_FAILED',
} as const;

/** Library stages a command calls into; their old items are replaced when the command reruns. */
export const OWNED_STAGES: Readonly<Record<string, readonly string[]>> = {
  import: ['figma', 'svg', 'lottie', 'plan', 'fonts'],
  build: ['plan', 'project'],
  render: ['lottie', 'project'],
  ae: ['launch', 'export'],
  evidence: ['launch'],
  merge: ['export'],
  motion: ['plan', 'validate'],
};

/** A failure the CLI reports without a payload: exit status 2 and the --json error envelope. */
export class CliError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly items: ReportItem[];
  constructor(code: string, message: string, opts: { exitCode?: number; items?: ReportItem[] } = {}) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    this.exitCode = opts.exitCode ?? 2;
    this.items = opts.items ?? [];
  }
}

export function item(level: Level, code: string, stage: string, message: string, extra: Partial<ReportItem> = {}): ReportItem {
  return { level, code, stage, message, ...extra };
}

export function countLevels(items: readonly ReportItem[]): Record<Level, number> {
  const c = { error: 0, conflict: 0, 'needs-human': 0, loss: 0, warn: 0, info: 0 } as Record<Level, number>;
  for (const it of items) if (it.level in c) c[it.level]++;
  return c;
}

function isReportItem(v: unknown): v is ReportItem {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.level === 'string' && typeof o.code === 'string' && typeof o.stage === 'string' && typeof o.message === 'string';
}

export const REPORT_MD_HEADER = '# aeb report';

/** What a report is about: `file`, and the document it was made from, whose rows still belong here. */
export interface ReportDocument {
  file: string;
  from?: string;
}

const DOCUMENT_LINE = /^Document: `(.+)`$/;

/** The document a report.md names on its third line, or null: another owner's file, a missing one, or one from before the line. */
function documentOf(md: string): string | null {
  try {
    return DOCUMENT_LINE.exec(readFileSync(md, 'utf8').split('\n')[2] ?? '')?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * The file in dir that a case-insensitive file system would open for `name` (REPORT.md for report.md on macOS
 * and Windows), or null. A build bundle holds the build module's own REPORT.md (section 6.1), which the CLI
 * report must never overwrite.
 */
function caseVariant(dir: string, name: string): string | null {
  if (!existsSync(dir)) return null;
  const hit = readdirSync(dir).find((e) => e.toLowerCase() === name.toLowerCase());
  return hit === undefined ? null : path.join(dir, hit);
}

function isOurs(file: string, kind: 'json' | 'md'): boolean {
  try {
    const text = readFileSync(file, 'utf8');
    if (kind === 'md') return text.startsWith(REPORT_MD_HEADER);
    return Array.isArray(JSON.parse(text));
  } catch {
    return false;
  }
}

/** report.json or report.md in dir, or aeb-report.* when a file of another owner already takes that name. */
export function reportPaths(dir: string): { json: string; md: string } {
  const pick = (name: string, kind: 'json' | 'md'): string => {
    const existing = caseVariant(dir, name);
    return existing === null || isOurs(existing, kind) ? path.join(dir, name) : path.join(dir, `aeb-${name}`);
  };
  return { json: pick('report.json', 'json'), md: pick('report.md', 'md') };
}

/** Reads an existing report.json; anything unreadable counts as empty (it is regenerated, never trusted). */
export function readReport(file: string): ReportItem[] {
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isReportItem) : [];
  } catch {
    return [];
  }
}

/** The merged list: items of stages this run does not own stay, in their order, then the new items. */
export function mergeReport(existing: readonly ReportItem[], stage: string, items: readonly ReportItem[]): ReportItem[] {
  const owned = new Set<string>([stage, ...(OWNED_STAGES[stage] ?? []), ...items.map((i) => i.stage)]);
  return [...existing.filter((i) => !owned.has(i.stage)), ...items];
}

function mdCell(s: string): string {
  return s.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function code(s: string): string {
  return '`' + s.replace(/`/g, "'") + '`';
}

/** report.md: the document, a count table per stage, then one table per stage, most severe first. */
export function renderReportMd(items: readonly ReportItem[], document: string | null = null): string {
  const lines: string[] = [REPORT_MD_HEADER, ''];
  if (document !== null) lines.push(`Document: \`${document}\``, '');
  if (items.length === 0) {
    lines.push('No findings. report.json holds the same (empty) list.', '');
    return lines.join('\n');
  }
  const stages: string[] = [];
  for (const it of items) if (!stages.includes(it.stage)) stages.push(it.stage);
  // section 8: when a compare ran, the five worst layers come first (COMPARE_SUMMARY carries CompareResult.worst)
  const summaries = items.filter((i) => i.code === 'COMPARE_SUMMARY');
  if (summaries.length > 0) {
    lines.push('## Worst layers', '', '| Compare | Layer | Diff ratio | Diff box |', '|---|---|---:|---|');
    for (const sm of summaries) {
      const d = (sm.data ?? {}) as { label?: string; worst?: { id: string; ratio: number; diffBBox: number[] | null }[] };
      for (const w of (d.worst ?? []).slice(0, 5)) lines.push(`| ${mdCell(d.label ?? sm.stage)} | ${code(w.id)} | ${(w.ratio * 100).toFixed(2)}% | ${w.diffBBox ? w.diffBBox.join(', ') : ''} |`);
    }
    lines.push('');
  }
  lines.push('report.json holds the same items with their full `data`. Codes are explained in docs/report-codes.md.', '');
  lines.push('| Stage | ' + LEVELS.join(' | ') + ' |', '|---|' + LEVELS.map(() => '---:').join('|') + '|');
  for (const st of stages) {
    const c = countLevels(items.filter((i) => i.stage === st));
    lines.push(`| ${mdCell(st)} | ` + LEVELS.map((l) => String(c[l])).join(' | ') + ' |');
  }
  for (const st of stages) {
    const list = items
      .map((it, idx) => ({ it, idx }))
      .filter((x) => x.it.stage === st)
      .sort((a, b) => LEVELS.indexOf(a.it.level) - LEVELS.indexOf(b.it.level) || a.idx - b.idx)
      .map((x) => x.it);
    lines.push('', `## ${st}`, '', '| Level | Code | At | Message |', '|---|---|---|---|');
    for (const it of list) {
      let msg = it.message;
      if (it.fallback) msg += ` (fallback: ${it.fallback})`;
      if (it.evidence) msg += ` [evidence: ${it.evidence}]`;
      if (it.calibration) msg += ` [calibration: ${it.calibration}]`;
      lines.push(`| ${it.level} | ${code(it.code)} | ${it.at !== undefined ? code(it.at) : ''} | ${mdCell(msg)} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export interface WrittenReport {
  json: string;
  md: string;
  items: ReportItem[];
}

/**
 * Writes report.json and report.md in dir (created when missing), merged by stage with what is there. When the
 * folder already holds a file of another owner under one of those names in any letter case (the REPORT.md of a
 * build bundle), the CLI's copy is written as aeb-report.json or aeb-report.md instead of overwriting it. With a
 * `document`, rows the folder holds for another document go: the file name stays the same, and what it reports is this one.
 */
export function writeReport(dir: string, stage: string, items: readonly ReportItem[], document?: ReportDocument): WrittenReport {
  mkdirSync(dir, { recursive: true });
  const { json, md } = reportPaths(dir);
  const relative = (file: string): string => path.relative(dir, file).split(path.sep).join('/');
  const held = documentOf(md);
  const ours = document === undefined || held === null || [document.file, document.from].some((f) => f !== undefined && relative(f) === held);
  const merged = mergeReport(ours ? readReport(json) : [], stage, items);
  writeFileSync(json, JSON.stringify(merged, null, 2) + '\n');
  writeFileSync(md, renderReportMd(merged, document === undefined ? held : relative(document.file)));
  return { json, md, items: merged };
}

export interface BannerInput {
  command: string;
  items: readonly ReportItem[];
  /** What this run could not do (a missing module, a skipped step). */
  degraded?: readonly string[];
  /** The report.md path as displayed, or null when no report was written. */
  report?: string | null;
}

/**
 * The one-line degradation banner: status (ok, degraded, failed), the counts by level, the fallbacks in use,
 * conservative mode, what was not run, and where the report is. Always a single line.
 */
export function banner(b: BannerInput): string {
  const c = countLevels(b.items);
  const degradedNotes = [...(b.degraded ?? [])];
  const fallbacks: string[] = [];
  for (const it of b.items) if (it.fallback && !fallbacks.includes(it.fallback)) fallbacks.push(it.fallback);
  // conservative mode (6.7) is a target without a measured calibration entry (the build's or the run's own item, which
  // carries no `key`); a default for single keys on a measured target is named as such
  const calItems = b.items.filter((i) => i.code === 'CALIBRATION_DEFAULT');
  const keysOf = (i: ReportItem): string[] => {
    const d = (i.data ?? {}) as { key?: unknown; assumed?: unknown };
    return [...(typeof d.key === 'string' ? [d.key] : []), ...(Array.isArray(d.assumed) ? d.assumed.filter((k): k is string => typeof k === 'string') : [])];
  };
  const conservative = calItems.some((i) => keysOf(i).length === 0);
  const defaultKeys = new Set(calItems.flatMap(keysOf));
  const status = c.error > 0 ? 'failed' : c.conflict + c['needs-human'] + c.loss > 0 || degradedNotes.length > 0 || fallbacks.length > 0 || conservative || defaultKeys.size > 0 ? 'degraded' : 'ok';
  const counts = LEVELS.filter((l) => c[l] > 0).map((l) => `${c[l]} ${l}`);
  const parts = [`aeb ${b.command}: ${status}`, counts.length > 0 ? counts.join(', ') : 'no findings'];
  if (conservative) parts.push('conservative mode (default calibration)');
  else if (defaultKeys.size > 0) parts.push(`default calibration for ${defaultKeys.size} key(s)`);
  if (fallbacks.length > 0) parts.push(`fallback: ${fallbacks.slice(0, 3).join(', ')}${fallbacks.length > 3 ? `, +${fallbacks.length - 3} more` : ''}`);
  if (degradedNotes.length > 0) parts.push(`not run: ${degradedNotes.join('; ')}`);
  if (b.report) parts.push(`report: ${b.report}`);
  return parts.join(' | ').replace(/\s*[\r\n]+\s*/g, ' ');
}

/** Exit status from the items: 1 when any error-level item exists. */
export function exitCodeFor(items: readonly ReportItem[]): number {
  return items.some((i) => i.level === 'error') ? 1 : 0;
}
