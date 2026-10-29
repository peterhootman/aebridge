// The plan module (ARCHITECTURE.md section 4, plan row): the isolation planner shared by the importers, the motion pass and
// the build. Contract: planIsolation(doc, opts) returns PlanDecision[] (idempotent through doc.plan, limited by opts.stage)
// and applyPlan(doc, decisions) materializes them into a new document (appending each to doc.plan, throwing on a rasterize
// without assetId). Also exported for the importers and tests: the planner options the import flags add, the stage table,
// the CT rule, PlanError with its codes, and decisionId.

export { planIsolation, ctViolation, STAGE_KINDS, type PlannerOptions } from './planner.ts';
export { applyPlan } from './apply.ts';
export { PlanError, CODES as PLAN_CODES, type PlanErrorCode } from './codes.ts';
// the decision-id formula (sha256 of kind, target and canonical params) for importers that record decisions they made themselves
export { decisionId } from './util.ts';
