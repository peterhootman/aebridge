// The motion module's refusal. A MotionError is what the CLI turns into a report item and exit 1; `code` is a
// docs/report-codes.md code, `items` the report so far.
import type { ReportItem } from '../ir/types.ts';

export class MotionError extends Error {
  readonly code: string;
  readonly at: string | undefined;
  readonly items: ReportItem[];

  constructor(code: string, message: string, opts: { at?: string; items?: ReportItem[] } = {}) {
    super(`${code}: ${message}`);
    this.name = 'MotionError';
    this.code = code;
    this.at = opts.at;
    this.items = opts.items ?? [];
  }
}

export function motionItem(level: ReportItem['level'], code: string, message: string, at?: string, data?: unknown): ReportItem {
  const r: ReportItem = { level, code, stage: 'motion', message };
  if (at !== undefined) r.at = at;
  if (data !== undefined) r.data = data;
  return r;
}

/** Phase 2 skeletons: the seam exists and type-checks, the body belongs to `owner` (docs/dev-notes/phase2-contracts.md section 6). */
export function notBuilt(owner: string, fn: string): never {
  throw new Error(`${fn} is not built yet: owner ${owner} (docs/dev-notes/phase2-contracts.md)`);
}
