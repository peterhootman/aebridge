// The figma module (ARCHITECTURE.md section 4, figma row): the REST client with its ledger and cache, normalize (a REST nodes
// or file response, or an AebDump reply set, to one FigmaScene), importFigma (FigmaScene to AeirProject, the AABB check with
// its one container-rule retry, then plan.planIsolation, the two-phase raster protocol and plan.applyPlan) and importMotion
// (Figma Motion tracks to keys). The MCP extractor and its driver (src/figma/extract/, src/figma/mcp.ts) are separate.
//
// Contract: fetch, normalize, importFigma, importMotion. Extra exports for the CLI (`aeb figma fetch`, `aeb figma ledger`,
// `aeb import figma --dry-run`) and for tests: sceneReport, FigmaError, the ledger functions, the id helpers, the AABB check,
// the default motion map and the importer's option and dependency types.
export { figmaFetch as fetch, readToken, batchIds, nodesCacheName, cacheDir, type RestDeps } from './rest/client.ts';
export { ledgerPath, loadLedger, ledgerStatus, mcpAdd, mcpCheck, parsePlanInfo, restCap, mcpCap, type Ledger, type PlanInfo } from './rest/ledger.ts';
export { normalize, sceneReport, type NormalizeOptions } from './normalize.ts';
export { importFigma, topLevelNodes, DEFAULT_IMPORT_OPTIONS } from './import.ts';
export { importMotion, DEFAULT_MOTION_MAP, type FigmaMotionMap, type MotionTarget } from './motion.ts';
export { chainScene, checkAabb, boxOf, AABB_WARN_PX, AABB_ERROR_PX, type Chain, type AabbResult } from './aabb.ts';
export { FigmaError, type FigmaErrorCode } from './errors.ts';
export { normalizeNodeId, normalizeNodeIds, parseFigmaRef, figmaUrl, parseInstanceId, instanceChildId, swappedChildren, isNodeId } from './ids.ts';
export { handlesFromTransform } from './gradient-handles.ts';
export { parsePath } from './geometry.ts';
export type { FigmaImportOptions, FigmaDeps, FNode, FPaint } from './types.ts';
