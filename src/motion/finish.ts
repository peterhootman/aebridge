// What runs after the script's callback returns (section 5.2 step 2), owner motion-compile:
//   bakeOvershoot, compileKeys, planIsolation(stage 'motion') + applyPlan, compileKeys again (a promotion can add tracks),
//   then validate and lint, whose findings join the report. A lint error is a MotionError (MOTION_LINT_FAILED). A layer that parentTo
//   carried away from the design with the layer it hangs from is freed from its Figma box where the box check would refuse it (L-68).
//   A box the scene already fails never gets here: runScript refuses it before the script runs (L-89).
import { lint, validate, figmaHolders } from '../ir/index.ts';
import type { AeirProject, Comp, Layer, PlanOptions, ReportItem } from '../ir/types.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';
import { clampBaked, rebakeUnbaked } from './bake.ts';
import { bakeOvershoot, compileKeys } from './compile.ts';
import { expressionsLost } from '../shared/compile.ts';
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

/**
 * Whether a layer is one of `moved` or hangs from one: up its parents, then from the one precomp layer that holds its comp, as the box check
 * reads it, a duplicate of that layer counting for nothing (L-90). A comp the scene gave a Figma box of its own is where anchorChain stops, so
 * what holds that comp cannot change the number the check prints. A comp this run's plan made is no such stop: it took the group's box as
 * the group stands, so a move of the holder is in it.
 */
function hangsFrom(doc: AeirProject, comp: Comp, layer: Layer, moved: ReadonlySet<string>, planned: ReadonlySet<string>, comps = new Set<string>()): boolean {
  if (comps.has(comp.id)) return false;
  comps.add(comp.id);
  const seen = new Set<string>();
  let at: Layer | undefined = layer;
  while (at !== undefined && !seen.has(at.id)) {
    if (moved.has(at.id)) return true;
    seen.add(at.id);
    const parent: string | undefined = at.parent;
    at = comp.layers.find((l) => l.id === parent);
  }
  const box = comp.origin?.figma?.absoluteBoundingBox;
  if (box !== undefined && box !== null && !planned.has(comp.id)) return false;
  const holders = figmaHolders(doc, comp.id);
  const holder = holders[0];
  return holder !== undefined && holders.length === 1 && hangsFrom(doc, holder.comp, holder.layer, moved, planned, comps);
}

/**
 * The layers a refusal of the box check is wrong about: each hangs from a layer parentTo moved, so it sits where that rebase put it, and
 * its Figma box says where it was (L-10). Only those go free: a document that passes takes no new field, and a box that is wrong for
 * another reason still refuses. Says whether any did.
 */
function freeCarried(doc: AeirProject, found: readonly ReportItem[], moved: ReadonlySet<string>, scene: AeirProject | undefined): boolean {
  const planned = new Set(scene === undefined ? [] : doc.comps.filter((c) => !scene.comps.some((s) => s.id === c.id)).map((c) => c.id));
  let freed = false;
  for (const row of found) {
    if (row.code !== 'AABB_MISMATCH' || row.level !== 'error') continue;
    const [, c, l] = /^\/comps\/(\d+)\/layers\/(\d+)$/.exec(row.at ?? '') ?? [];
    const comp = doc.comps[Number(c)];
    const layer = comp?.layers[Number(l)];
    if (comp === undefined || layer?.origin?.figma === undefined || !hangsFrom(doc, comp, layer, moved, planned)) continue;
    layer.origin.figma.boxRebased = true;
    freed = true;
  }
  return freed;
}

export function finishMotion(doc: AeirProject, report: ReportItem[], o: FinishOptions): AeirProject {
  const baked = bakeOvershoot(rebakeUnbaked(doc), { noSeparate: o.noSeparate, report });
  clampBaked(baked, report);
  const compiled = compileKeys(baked);
  reportSeparated(baked, compiled, report);
  for (const at of expressionsLost(baked, compiled)) report.push(motionItem('warn', 'EXPRESSION_DROPPED', 'a static Position flagged separated compiles to two 1D axes, and an expression written for one joint property does not go onto them; the scene keeps it, the document this run writes does not', at));
  const planned = applyPlan(compiled, planIsolation(compiled, MOTION_STAGE));
  // applyPlan reports into the document; the run's report is the one that reaches report.md (promoted groups, 5.2 step 2)
  report.push(...planned.report.slice(compiled.report.length));
  const out = compileKeys(planned);
  const check = (): ReportItem[] => [...validate(out, 'motion'), ...lint(out, 'ae')];
  const read = check();
  const found = o.rebased !== undefined && freeCarried(out, read, o.rebased, o.scene) ? check() : read;
  report.push(...found);
  const errors = found.filter((i) => i.level === 'error');
  const first = errors[0];
  if (first) throw new MotionError('MOTION_LINT_FAILED', `${errors.length} error(s) in the finished document; first ${first.code} at ${first.at ?? '/'}: ${first.message}`, { items: report });
  return out;
}
