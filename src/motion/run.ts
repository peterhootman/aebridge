// runScript (section 4 motion row, 7.1 step 5), owner motion-api: load, bind the comp named by motion(name), refuse a scene that fails its
// own box check, run the callback in the script's context, finishMotion, record meta.source. The input document is never mutated.
import path from 'node:path';
import { lint } from '../ir/index.ts';
import type { AeirProject, Comp, Layer, ReportItem, SourceInfo } from '../ir/types.ts';
import { isGuide } from '../plan/model.ts';
import { walkTracks } from '../shared/compile.ts';
import { createApi } from './api.ts';
import { MotionError, motionItem } from './errors.ts';
import { finishMotion } from './finish.ts';
import { bindHelpers } from './helpers.ts';
import { loadScript, type LoadOptions } from './loader.ts';
import type { MotionState, RunOptions } from './types.ts';

/** The line of the verb that wrote a track. Separated dimensions come from one verb, and a helper's keys from its primary's. */
function verbLine(lines: Map<string, number>, layer: Layer, pointer: string): number | undefined {
  const plain = pointer.replace(/\/(x|y)$/, '');
  return lines.get(`${layer.id}${plain}`) ?? (layer.helperOf === undefined ? undefined : lines.get(`${layer.helperOf}${plain}`));
}

/**
 * P2-21: a key at the comp's end is allowed, one past it is reported. Read at the end, so comp.duration anywhere in the script
 * counts, which is why the line comes from what the verbs noted and not from a stack here.
 */
function keysPastEnd(doc: AeirProject, bound: Comp, report: ReportItem[], lines: Map<string, number>): void {
  for (const comp of doc.comps) {
    const remedy = comp === bound ? 'lengthen it with comp.duration' : `lengthen the comp that nests it with comp.duration, which takes ${comp.name} along when both end together`;
    for (const layer of comp.layers) {
      walkTracks(layer, (track, pointer) => {
        const last = track.keys[track.keys.length - 1];
        if ((track as { owner?: string }).owner !== 'motion' || last === undefined || last.t <= comp.durationFrames) return;
        const line = verbLine(lines, layer, pointer);
        const where = line === undefined ? '' : ` (line ${line})`;
        const message = `"${layer.name}" ${pointer}: a key at frame ${last.t} is past the end of comp ${comp.name}: the comp ends at frame ${comp.durationFrames}, ${remedy} or end the keys there${where}`;
        report.push(motionItem('warn', 'MOTION_KEY_PAST_END', message, `${layer.id}${pointer}`, { frame: last.t, end: comp.durationFrames, ...(line === undefined ? {} : { line }) }));
      });
    }
  }
}

/** The guides a verb took out of shy and the plan left as guides: a promoted one is a precomp now, which draws. */
function reportGuides(doc: AeirProject, ids: Set<string>, report: ReportItem[]): void {
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      if (!ids.has(layer.id) || !isGuide(layer)) continue;
      report.push(motionItem('info', 'GUIDE_SHOWN', `"${layer.figmaName ?? layer.name}": a guide holds keys now, so its row is no longer shy; the timeline shows it, and it still draws nothing`, layer.id));
    }
  }
}

/** A scene that is already this script's output: the script runs over its own keys, which is never what iterating on it means. */
function rerun(doc: AeirProject, script: string): ReportItem | null {
  const name = path.parse(script).name;
  for (let s: SourceInfo | undefined = doc.meta.source; s !== undefined; s = s.kind === 'motion' || s.kind === 'ae' ? s.from : undefined) {
    if (s.kind === 'motion' && path.parse(s.script).name === name) {
      return motionItem('warn', 'MOTION_SCENE_RERUN', `--scene already holds what ${path.basename(s.script)} wrote, so this run stacks on it: the layers it adds double and a relative move starts from the keyed value. Run a script from the imported scene each time`);
    }
  }
  return null;
}

/** A box the scene already fails is no box a script could be held to: it refuses here, before any line can hide it from the check (L-89). `<ir>` is the CLI's to fill in. */
function refuseWrongBox(scene: AeirProject, report: ReportItem[]): void {
  const wrong = lint(scene, 'ae').filter((i) => i.code === 'AABB_MISMATCH' && i.level === 'error');
  const first = wrong[0];
  if (first === undefined) return;
  report.push(...wrong);
  throw new MotionError('MOTION_LINT_FAILED', `${wrong.length} error(s) in the scene, before the script ran; first AABB_MISMATCH at ${first.at ?? '/'}: ${first.message}: run aeb validate <ir>`, { items: report });
}

/** `load` is for tests: the timeout and the strip seam of the loader. */
export function runScript(file: string, doc: AeirProject, opts: RunOptions = {}, load: LoadOptions = {}): AeirProject {
  const work = structuredClone(doc);
  const report: ReportItem[] = [];
  let bound: Comp | null = null;
  const helpers = bindHelpers(() => bound, (code, message) => void report.push(motionItem('info', code, message)));
  const script = opts.script ?? file;
  try {
    // the seed follows the script's name without its extension, as a cl: id does (P3-32): a .ts and a .js copy draw the same
    const loaded = loadScript(file, helpers, { seed: path.parse(script).name, ...load });
    const comp = work.comps.find((c) => c.name === loaded.script.name);
    if (comp === undefined) {
      throw new MotionError('MOTION_COMP_NOT_FOUND', `${path.basename(file)} animates comp ${JSON.stringify(loaded.script.name)}, and this document holds ${work.comps.map((c) => JSON.stringify(c.name)).join(', ')}`);
    }
    bound = comp;
    refuseWrongBox(doc, report);
    const lines = new Map<string, number>();
    const again = rerun(doc, script);
    if (again !== null) report.push(again);
    const afterScript: (() => void)[] = [];
    const shownGuides = new Set<string>();
    const rebased = new Set<string>();
    const state: MotionState = { doc: work, comp, report, options: opts, script, keyLines: { file, lines }, afterScript, scene: doc, added: new Map(), shownGuides, rebased, atFrames: new Map(), landed: new Map() };
    const api = createApi(state);
    try {
      loaded.runInContext(() => loaded.script.apply(work, api));
    } finally {
      for (const line of loaded.console) report.push(motionItem('info', 'MOTION_CONSOLE', line));
    }
    for (const check of afterScript) check();
    keysPastEnd(work, comp, report, lines);
    const finished = finishMotion(work, report, { noSeparate: opts.noSeparate === true, rebased, scene: doc });
    reportGuides(finished, shownGuides, report);
    finished.meta.source = { kind: 'motion', script, base: doc.id, from: doc.meta.source };
    // written only where it says something, so a script that draws nothing writes the document it wrote before (the Phase 2 identity)
    if (loaded.random.drawn() > 0 || loaded.script.seed !== undefined) finished.meta.source.seed = loaded.random.seed;
    // what a caller gets for report.json: the scene's own report, then this run's, which already holds what the planner said
    finished.report = [...doc.report, ...report];
    return finished;
  } catch (e) {
    // finishMotion's refusal already carries this very list
    if (e instanceof MotionError && e.items !== report) e.items.push(...report);
    throw e;
  }
}
