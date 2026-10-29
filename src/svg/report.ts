// Report items and the thrown error of the SVG importer (section 3.4). Every item carries stage 'svg' (the module name, the
// convention for library callers); `aeb import svg` writes them into report.json beside the IR.
import type { ReportItem } from '../ir/types.ts';

export const STAGE = 'svg';

// Codes thrown as SvgImportError (the import produced no document).
export type SvgErrorCode = 'SVG_PARSE_ERROR' | 'SVG_NOT_SVG' | 'SVG_TOO_LARGE' | 'SVG_TOO_COMPLEX';

export class SvgImportError extends Error {
  readonly code: SvgErrorCode;
  readonly report: ReportItem[];
  constructor(code: SvgErrorCode, message: string, report: ReportItem[] = []) {
    super(message);
    this.name = 'SvgImportError';
    this.code = code;
    this.report = report;
  }
}

/** Collects report items; the same message for the same code and pointer is kept once. */
export class Reporter {
  readonly items: ReportItem[] = [];
  private readonly seen = new Set<string>();

  add(level: ReportItem['level'], code: string, message: string, at?: string, data?: unknown): void {
    const key = `${code}|${at ?? ''}|${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const entry: ReportItem = { level, code, stage: STAGE, message };
    if (at !== undefined) entry.at = at;
    if (data !== undefined) entry.data = data;
    this.items.push(entry);
  }
}

/** A report item outside a Reporter (thrown errors). */
export function item(level: ReportItem['level'], code: string, message: string, at?: string): ReportItem {
  const entry: ReportItem = { level, code, stage: STAGE, message };
  if (at !== undefined) entry.at = at;
  return entry;
}
