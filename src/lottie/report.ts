// ReportItem construction for the lottie module. Codes are documented in docs/report-codes.md (rows for new codes wait in
// docs/dev-notes/phase1-codes-lottie.md until the wiring step merges them).
import type { ReportItem } from '../ir/types.ts';

export const BACKEND_CANNOT_SHOW = 'BACKEND_CANNOT_SHOW';

/** One report item. `stage` is 'import' for importLottie, 'project' for project() and glyphs(), 'render' for fidelity(). */
export function item(
  level: ReportItem['level'],
  code: string,
  stage: string,
  message: string,
  at?: string,
  data?: unknown,
): ReportItem {
  const out: ReportItem = { level, code, stage, message };
  if (at !== undefined) out.at = at;
  if (data !== undefined) out.data = data;
  return out;
}

/** Thrown by importLottie for input that is not a Lottie animation at all. */
export type LottieErrorCode = 'LOTTIE_INVALID';

export class LottieError extends Error {
  readonly code: LottieErrorCode;
  readonly report: ReportItem[];
  constructor(code: LottieErrorCode, message: string, report: ReportItem[] = []) {
    super(message);
    this.name = 'LottieError';
    this.code = code;
    this.report = report;
  }
}
