// Errors and report items of the render module. Codes are documented in docs/report-codes.md (rows requested in
// docs/dev-notes/phase1-codes-render.md until the wiring step merges them).
import type { ReportItem } from '../ir/types.ts';

export class RenderError extends Error {
  code: 'RENDER_LOTTIE_INVALID' | 'RENDER_BACKEND_FAILED' | 'RENDER_FRAME_INVALID';
  details: Record<string, unknown>;
  constructor(code: 'RENDER_LOTTIE_INVALID' | 'RENDER_BACKEND_FAILED' | 'RENDER_FRAME_INVALID', message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'RenderError';
    this.code = code;
    this.details = details;
  }
}

export class CompareError extends Error {
  code: 'COMPARE_SIZE_MISMATCH' | 'COMPARE_DECODE_FAILED' | 'COMPARE_ENGINE_UNAVAILABLE';
  details: Record<string, unknown>;
  constructor(code: 'COMPARE_SIZE_MISMATCH' | 'COMPARE_DECODE_FAILED' | 'COMPARE_ENGINE_UNAVAILABLE', message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'CompareError';
    this.code = code;
    this.details = details;
  }
}

/** Builds a ReportItem; the (level, code) argument order is what test/report-codes.test.ts scans for. */
export function item(level: ReportItem['level'], code: string, stage: string, message: string, extra: Partial<ReportItem> = {}): ReportItem {
  return { level, code, stage, message, ...extra };
}

/** The ReportItem for a thrown RenderError or CompareError (what the CLI writes into report.json). */
export function errorItem(err: RenderError | CompareError, stage = 'render'): ReportItem {
  return { level: 'error', code: err.code, stage, message: err.message, data: err.details };
}
