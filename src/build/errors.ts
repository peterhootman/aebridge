import type { ReportItem } from '../ir/types.ts';

/** A build refusal: nothing was written (or the partial output was removed). `report` says why. */
export class BuildError extends Error {
  readonly code: string;
  readonly report: ReportItem[];
  constructor(code: string, message: string, report: ReportItem[] = []) {
    super(message);
    this.name = 'BuildError';
    this.code = code;
    this.report = report;
  }
}
