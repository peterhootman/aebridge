// What runs after the script's callback returns (section 5.2 step 2), owner motion-compile:
//   bakeOvershoot, compileKeys, planIsolation(stage 'motion') + applyPlan, compileKeys again (a promotion can add tracks),
//   then validate and lint, whose findings join the report. A lint error is a MotionError (MOTION_LINT_FAILED).
import { lint, validate } from '../ir/index.ts';
import type { AeirProject, PlanOptions, ReportItem } from '../ir/types.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';
import { clampBaked, rebakeUnbaked } from './bake.ts';
import { bakeOvershoot, compileKeys } from './compile.ts';
import { MotionError, motionItem } from './errors.ts';
import type { FinishOptions } from './types.ts';

const MOTION_STAGE: PlanOptions = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'motion' };

/** The compile moves a Position to separated dimensions by itself: an animator opening the layer should have been told why. */
function reportSeparated(before: AeirProject, after: AeirProject, report: ReportItem[]): void {
  after.comps.forEach((comp, c) => {
    comp.layers.forEach((layer, l) => {
      const was = before.comps[c]?.layers[l];
      if (was === undefined || 'separated' in was.transform.position || !('separated' in layer.transform.position)) return;
      report.push(motionItem('info', 'POSITION_SEPARATED', `"${layer.figmaName ?? layer.name}": an ease with y outside 0..1, or a different ease per dimension, cannot stay on a joint Position, so X and Y are separate dimensions now`, layer.id));
    });
  });
}

export function finishMotion(doc: AeirProject, report: ReportItem[], o: FinishOptions): AeirProject {
  const baked = bakeOvershoot(rebakeUnbaked(doc), { noSeparate: o.noSeparate, report });
  clampBaked(baked, report);
  const compiled = compileKeys(baked);
  reportSeparated(baked, compiled, report);
  const planned = applyPlan(compiled, planIsolation(compiled, MOTION_STAGE));
  // applyPlan reports into the document; the run's report is the one that reaches report.md (promoted groups, 5.2 step 2)
  report.push(...planned.report.slice(compiled.report.length));
  const out = compileKeys(planned);
  const found = [...validate(out, 'motion'), ...lint(out, 'ae')];
  report.push(...found);
  const errors = found.filter((i) => i.level === 'error');
  const first = errors[0];
  if (first) throw new MotionError('MOTION_LINT_FAILED', `${errors.length} error(s) in the finished document; first ${first.code} at ${first.at ?? '/'}: ${first.message}`, { items: report });
  return out;
}
