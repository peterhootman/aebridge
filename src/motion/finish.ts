// What runs after the script's callback returns (section 5.2 step 2), owner motion-compile:
//   bakeOvershoot, compileKeys, planIsolation(stage 'motion') + applyPlan, compileKeys again (a promotion can add tracks),
//   then validate and lint, whose findings join the report. A lint error is a MotionError (MOTION_LINT_FAILED).
import { lint, validate } from '../ir/index.ts';
import type { AeirProject, PlanOptions, ReportItem } from '../ir/types.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';
import { clampBaked } from './bake.ts';
import { bakeOvershoot, compileKeys } from './compile.ts';
import { MotionError } from './errors.ts';
import type { FinishOptions } from './types.ts';

const MOTION_STAGE: PlanOptions = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'motion' };

export function finishMotion(doc: AeirProject, report: ReportItem[], o: FinishOptions): AeirProject {
  const baked = bakeOvershoot(doc, { noSeparate: o.noSeparate, report });
  clampBaked(baked, report);
  const compiled = compileKeys(baked);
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
