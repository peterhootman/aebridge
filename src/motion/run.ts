// runScript (section 4 motion row, 7.1 step 5), owner motion-api: load, bind the comp named by motion(name), run the callback
// in the script's context, finishMotion, record meta.source. The input document is never mutated.
import path from 'node:path';
import type { AeirProject, Comp, ReportItem } from '../ir/types.ts';
import { walkTracks } from '../shared/compile.ts';
import { createApi } from './api.ts';
import { MotionError, motionItem } from './errors.ts';
import { finishMotion } from './finish.ts';
import { bindHelpers } from './helpers.ts';
import { loadScript, type LoadOptions } from './loader.ts';
import type { MotionState, RunOptions } from './types.ts';

/** P2-21: a key at the comp's end is allowed, one past it is reported. Read at the end, so comp.duration anywhere in the script counts. */
function keysPastEnd(doc: AeirProject, report: ReportItem[]): void {
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      walkTracks(layer, (track, pointer) => {
        const last = track.keys[track.keys.length - 1];
        if ((track as { owner?: string }).owner !== 'motion' || last === undefined || last.t <= comp.durationFrames) return;
        report.push(motionItem('warn', 'MOTION_KEY_PAST_END', `"${layer.name}" ${pointer}: a key at frame ${last.t} is past the end of comp ${comp.name} (${comp.durationFrames} frames)`, `${layer.id}${pointer}`));
      });
    }
  }
}

/** `load` is for tests: the timeout and the strip seam of the loader. */
export function runScript(file: string, doc: AeirProject, opts: RunOptions = {}, load: LoadOptions = {}): AeirProject {
  const work = structuredClone(doc);
  const report: ReportItem[] = [];
  let bound: Comp | null = null;
  const helpers = bindHelpers(() => bound, (code, message) => void report.push(motionItem('info', code, message)));
  const script = opts.script ?? file;
  try {
    const loaded = loadScript(file, helpers, load);
    const comp = work.comps.find((c) => c.name === loaded.script.name);
    if (comp === undefined) {
      throw new MotionError('MOTION_COMP_NOT_FOUND', `${path.basename(file)} animates comp ${JSON.stringify(loaded.script.name)}, and this document holds ${work.comps.map((c) => JSON.stringify(c.name)).join(', ')}`);
    }
    bound = comp;
    const state: MotionState = { doc: work, comp, report, options: opts, script };
    const api = createApi(state);
    try {
      loaded.runInContext(() => loaded.script.apply(work, api));
    } finally {
      for (const line of loaded.console) report.push(motionItem('info', 'MOTION_CONSOLE', line));
    }
    keysPastEnd(work, report);
    const finished = finishMotion(work, report, { noSeparate: opts.noSeparate === true });
    finished.meta.source = { kind: 'motion', script, base: doc.id, from: doc.meta.source };
    // what a caller gets for report.json: the scene's own report, then this run's, which already holds what the planner said
    finished.report = [...doc.report, ...report];
    return finished;
  } catch (e) {
    // finishMotion's refusal already carries this very list
    if (e instanceof MotionError && e.items !== report) e.items.push(...report);
    throw e;
  }
}
