// Update plans (ARCHITECTURE.md section 11.4). Phase 3: a stub that plans nothing.
//
// TODO(Phase 3): walk merged.merge (MergeInfo) against base.doc per property with the 11.3 tolerances and emit, in
// order: setStatic / setKeys (KEYS_REPLACED, KEYS_MERGED) / clearKeys / setPath / setText / resolveText per changed
// property, addLayer relative to matched neighbors, disableLayer and relabel for layers gone from the source (never
// removed; merge.deletedLayers never re-added), HUMAN_KEYS_KEPT for human-owned tracks, KEYED_NOT_UPDATED for
// keyed-versus-static conflicts, EXPRESSION_OVERRIDES_KEYS where a rewritten keyed track carries an expression, and
// setBuildId last. Ops address layers by identity token and properties by typed-map match paths, values in AE units.
import type { AeirProject, Snapshot, UpdateOps } from '../ir/types.ts';

/** The ops that turn the base build into the merged document. Phase 0 to 2: always an empty plan. */
export function updatePlan(base: Snapshot, merged: AeirProject): UpdateOps {
  return {
    buildId: base.buildId,
    newBuildId: merged.meta.buildId ?? '',
    ops: [],
    report: [
      {
        level: 'info',
        code: 'UPDATE_PLAN_STUB',
        stage: 'build',
        message: 'Update plans arrive in Phase 3 (section 11.4); this plan has no ops, so nothing in the base build changes.',
      },
    ],
  };
}
