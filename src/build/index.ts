// The build module (ARCHITECTURE.md section 4, build row): IR to the .jsx bundle of section 6.1.
// Contract: buildAe, jsString, slug, astGate, genFfx, fingerprint, toBuildDoc, chunk, expectedExport, updatePlan.
export { buildAe } from './build.ts';
export { jsString } from './escape.ts';
export { slug } from './slug.ts';
export { astGate } from './ast-gate.ts';
export { genFfx } from './ffx.ts';
export { fingerprint } from './fingerprint.ts';
export { toBuildDoc } from './build-doc.ts';
export { chunk } from './chunk.ts';
export { expectedExport } from './expected.ts';
export { updatePlan } from './update.ts';

// Helpers other modules need (the launcher's include resolution, the fake AE's reassembly and path lint, the CLI's
// options and refusals); the section 4 names above are the contract.
export { BuildError } from './errors.ts';
export { resolveIncludes, gateKind } from './ast-gate.ts';
export { unchunk } from './chunk.ts';
export { lintPath, bundleName } from './slug.ts';
export { presetSha } from './ffx.ts';
export type { BuildOptions, Planner } from './build.ts';
export { compBuildOrder, cropMask, figmaSource, springMarkers, unreachableComps } from './build-doc.ts';
export { keyIssues } from './expected.ts';
export { PLAN_KINDS, planOver } from './features.ts';
export type { GateResult, GateIssue, AstGateOptions, GateKind } from './ast-gate.ts';
export type { ChunkFile, ChunkOptions } from './chunk.ts';
export type { FingerprintProp, FingerprintKey } from './fingerprint.ts';
export type { PaintKind } from './ffx.ts';
export type { ToBuildDocOptions } from './build-doc.ts';
export type { ExpectedOptions } from './expected.ts';
