// Report items and the one error class of the figma module. Every code here is documented in docs/report-codes.md (the
// rows for codes this module added are in docs/dev-notes/phase1-codes-figma.md until the wiring step merges them).
import type { ReportItem } from '../ir/types.ts';

export type Level = ReportItem['level'];

/** One ReportItem; `stage` defaults to the module name ('figma') for library callers (section 3.4). */
export function item(level: Level, code: string, message: string, at?: string, data?: unknown, stage = 'figma'): ReportItem {
  const out: ReportItem = { level, code, stage, message };
  if (at !== undefined) out.at = at;
  if (data !== undefined) out.data = data;
  return out;
}

// The codes a FigmaError can carry (the report-codes test reads this union).
export type FigmaErrorCode =
  | 'MCP_DUMP_UNKNOWN'
  | 'LEDGER_WRITE_FAILED'
  | 'MCP_DUMP_STALE'
  | 'MCP_DUMP_INCOMPLETE'
  | 'FIGMA_SCENE_INVALID'
  | 'FIGMA_NODE_ID_INVALID'
  | 'FIGMA_FILE_KEY_INVALID'
  | 'FIGMA_TOKEN'
  | 'FIGMA_HTTP_ERROR'
  | 'BUDGET_BLOCKED'
  | 'BUDGET_SPLIT_REQUIRED'
  | 'PROXY_AUTH_UNSUPPORTED'
  | 'PROXY_AUTH_REQUIRED'
  | 'AABB_MISMATCH'
  | 'RATE_LIMITED'
  | 'MCP_CALL_BUDGET'
  | 'INPUT_UNREADABLE'
  | 'FIGMA_UNSAFE_NAME'
  | 'PROXY_CONFIG_INVALID'
  | 'FIGMA_TLS_UNTRUSTED'
  | 'FIGMA_TOO_DEEP';

/** A fatal condition of normalize, importFigma or fetch; `items` holds the report lines that explain it. */
export class FigmaError extends Error {
  readonly code: FigmaErrorCode;
  readonly items: ReportItem[];
  constructor(code: FigmaErrorCode, message: string, items: ReportItem[] = []) {
    super(message);
    this.name = 'FigmaError';
    this.code = code;
    this.items = items.length ? items : [item('error', code, message)];
  }
}
