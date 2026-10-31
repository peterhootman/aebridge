// Report codes the plan module writes into doc.report when applyPlan materializes a decision (stage 'plan'), and the errors
// it throws. Every row here has a filled row in docs/dev-notes/phase1-codes-plan.md (merged into docs/report-codes.md by
// the wiring step). The `code: '...'` literals are what test/report-codes.test.ts scans.

import type { PlanDecision, ReportItem } from '../ir/types.ts';

type Level = ReportItem['level'];

export interface CodeRow {
  code: string;
  level: Level;
  print: boolean; // false: the decision is recorded in doc.plan only (one line per group would drown the report)
}

export const CODES: CodeRow[] = [
  { code: 'CLIP_PRECOMP', level: 'info', print: true },
  { code: 'CLIP_PRECOMP_MIN_SIZE', level: 'loss', print: true },
  { code: 'GROUP_OPACITY_PRECOMP', level: 'info', print: true },
  { code: 'GROUP_OPACITY_INLINE', level: 'info', print: true },
  { code: 'ISOLATION_PRECOMP', level: 'info', print: true },
  { code: 'ISOLATE_AUTO', level: 'info', print: true },
  { code: 'ISOLATE_INTERLEAVED', level: 'warn', print: true },
  { code: 'COMPONENT_PRECOMP', level: 'info', print: true },
  { code: 'COMPONENT_NOT_SHARED', level: 'info', print: true },
  { code: 'MATTE_PRECOMP', level: 'info', print: true },
  { code: 'MASK_MATTE', level: 'info', print: true },
  { code: 'MASK_HIDDEN', level: 'info', print: true },
  { code: 'MASK_UNUSED', level: 'info', print: true },
  { code: 'MASK_TYPE_ASSUMED', level: 'info', print: true },
  { code: 'FRAME_CORNERS_STENCIL', level: 'info', print: true },
  { code: 'GROUP_GUIDE', level: 'info', print: false },
  { code: 'HELPER_BUNDLE', level: 'info', print: false },
  { code: 'GROUP_FLATTENED', level: 'info', print: true },
  { code: 'GROUP_COMBINED', level: 'info', print: true },
  { code: 'COMBINE_REFUSED', level: 'warn', print: true },
  { code: 'LAYER_BUDGET_COMBINE', level: 'info', print: true },
  { code: 'STROKE_INSIDE_MASK', level: 'info', print: true },
  { code: 'STROKE_OUTSIDE_HELPER', level: 'info', print: true },
  { code: 'STROKE_COVER_TRICK', level: 'info', print: true },
  { code: 'STROKE_ALIGN_CENTERED', level: 'info', print: true },
  { code: 'STROKE_MASK_COMPOUND', level: 'warn', print: true },
  { code: 'STROKE_MASK_STATIC', level: 'warn', print: true },
  { code: 'STROKE_PER_SIDE', level: 'info', print: true },
  { code: 'STROKE_NEEDS_OWN_LAYER', level: 'warn', print: true },
  { code: 'FRAME_PAINTS_SPLIT', level: 'info', print: true },
  { code: 'FRAME_BG_OMITTED', level: 'info', print: true },
  { code: 'FRAME_EFFECT_APPROX', level: 'warn', print: true },
  { code: 'IMAGE_RASTERIZED', level: 'info', print: true },
  { code: 'GRADIENT_RASTERIZED', level: 'info', print: true },
  { code: 'IMAGE_CROP', level: 'info', print: true },
  { code: 'CROP_MOVES_WITH_LAYER', level: 'warn', print: true },
  { code: 'EMPTY_NODE_SKIPPED', level: 'info', print: true },
  { code: 'CT_FORCED_OFF', level: 'info', print: true },
  { code: 'PASS_THROUGH_AS_NORMAL', level: 'info', print: true },
];

const BY_CODE = new Map(CODES.map((row) => [row.code, row]));

export function codeRow(code: string): CodeRow {
  return BY_CODE.get(code) ?? { code, level: 'info', print: true };
}

/** The report line for an applied decision. */
export function decisionItem(d: PlanDecision, message: string, data?: unknown): ReportItem | null {
  const row = codeRow(d.reason);
  if (!row.print) return null;
  const item: ReportItem = { level: row.level, code: d.reason, stage: 'plan', at: d.target, message };
  if (data !== undefined) item.data = data;
  return item;
}

export function planItem(level: Level, code: string, at: string, message: string, data?: unknown): ReportItem {
  const item: ReportItem = { level, code, stage: 'plan', at, message };
  if (data !== undefined) item.data = data;
  return item;
}

export type PlanErrorCode = 'PLAN_ASSET_MISSING' | 'PLAN_TARGET_MISSING' | 'PLAN_INVALID_DECISION' | 'LAYER_BUDGET_REFUSED';

/** Thrown by applyPlan on a decision it cannot materialize, and by planIsolation above the refuse budget without force. */
export class PlanError extends Error {
  readonly code: 'PLAN_ASSET_MISSING' | 'PLAN_TARGET_MISSING' | 'PLAN_INVALID_DECISION' | 'LAYER_BUDGET_REFUSED';
  constructor(code: PlanErrorCode, message: string) {
    super(message);
    this.name = 'PlanError';
    this.code = code;
  }
}
