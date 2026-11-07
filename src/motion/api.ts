// motion(name, fn) and the MotionApi a script's callback receives (section 3.2, 7.1 step 5), owner motion-api.
import type {
  AeirProject, LayerHandle, LayerSet, MotionApi, MotionScript, ReportItem,
} from '../ir/types.ts';
import { bounds } from '../shared/index.ts';
import { boundOf, layerHandle, type Bound } from './handles/layer.ts';
import { checkOptions, invalid, show } from './handles/values.ts';
import { MotionError, motionItem } from './errors.ts';
import { toFrames } from './helpers.ts';
import { compHandle } from './layers.ts';
import { ambiguousError, noMatchError, selectHits, selectorName, type SelectHit, type SelectOptions } from './selectors.ts';
import type { MotionState } from './types.ts';

export type {
  ColorValue, CompHandle, Ease, FromChain, KeyOpts, LayerHandle, LayerSet, MotionApi, MotionScript, PathHandle, PennerName, PlaceOpts,
  PropertyHandle, SpringCall,
} from '../ir/types.ts';

const SCRIPTS = new WeakSet<object>();

/** True for what motion() returned, and only that: a look-alike object is not a script (7.1 step 4). */
export function isMotionScript(v: unknown): v is MotionScript {
  return typeof v === 'object' && v !== null && SCRIPTS.has(v);
}

/**
 * `name` is the comp the script animates (P2-4). `opts.seed`, a string or a finite number, seeds Math.random for the callback in place of the script's file name (section 6 of
 * docs/dev-notes/phase3-contracts.md), and the document's source records it.
 */
export function motion(name: string, fn: (api: MotionApi) => void, opts?: { seed?: string | number }): MotionScript {
  if (typeof name !== 'string' || name === '') throw new MotionError('MOTION_SCRIPT_INVALID', `motion(name, fn): name is the comp's name, got ${show(name)}`);
  if (typeof fn !== 'function') throw new MotionError('MOTION_SCRIPT_INVALID', `motion(name, fn): fn is the script's callback, got ${show(fn)}`);
  checkOptions(opts, ['seed'], 'motion(name, fn, opts)');
  const seed = opts?.seed;
  if (seed !== undefined && !((typeof seed === 'string' && seed !== '') || (typeof seed === 'number' && Number.isFinite(seed)))) {
    throw new MotionError('MOTION_SCRIPT_INVALID', `motion(name, fn, { seed }): a seed is a string that is not empty or a finite number, got ${show(seed)}`);
  }
  const script: MotionScript = {
    ...(seed !== undefined ? { seed: String(seed) } : {}),
    name,
    apply(doc: AeirProject, api: MotionApi): { doc: AeirProject; report: ReportItem[] } {
      fn(api);
      return { doc, report: [] };
    },
  };
  SCRIPTS.add(script);
  return script;
}

const NAMES = new Intl.Collator('en', { numeric: true });

function layerSet(state: MotionState, bound: Bound[]): LayerSet {
  return {
    length: bound.length,
    each(fn) {
      if (typeof fn !== 'function') throw invalid(`each(fn): fn is a function, got ${show(fn)}`);
      bound.forEach((b, i) => fn(layerHandle(state, b), i));
    },
    sort(by) {
      const left = (b: Bound, axis: 'x' | 'y'): number => bounds(state.doc, b.comp.id, b.layer.id, { space: 'comp', at: 0 })[axis];
      const order = (): ((a: Bound, b: Bound) => number) => {
        switch (by) {
          case 'x':
          case 'y':
            return (a, b) => left(a, by) - left(b, by);
          case 'name':
            return (a, b) => NAMES.compare(selectorName(a.layer), selectorName(b.layer));
          case 'stack':
            // top of the AE stack first; the default order is bottom-up
            return (a, b) => a.comp.layers.indexOf(a.layer) - b.comp.layers.indexOf(b.layer);
          default:
            throw invalid(`sort(by): by is 'x', 'y', 'name' or 'stack', got ${show(by)}`);
        }
      };
      return layerSet(state, [...bound].sort(order()));
    },
    reverse: () => layerSet(state, [...bound].reverse()),
  };
}

/** The MotionApi bound to one run's state. */
export function createApi(state: MotionState): MotionApi {
  state.scene ??= structuredClone(state.doc);
  state.added ??= new Map();
  const options = (opts: { within?: LayerHandle } | undefined): SelectOptions => {
    checkOptions(opts, ['within'], 'sel() and selAll()');
    const out: SelectOptions = { comp: state.comp };
    if (opts?.within !== undefined) out.within = boundOf(opts.within, 'within').layer;
    return out;
  };
  const toBound = (h: SelectHit): Bound => ({ comp: h.comp, layer: h.layer });
  return {
    comp: compHandle(state),
    sel(query, opts) {
      const hits = selectHits(state.doc, query, options(opts));
      if (hits.length === 0) throw noMatchError(state.doc, state.comp, query);
      if (hits.length > 1) throw ambiguousError(query, hits);
      return layerHandle(state, toBound(hits[0] as SelectHit));
    },
    selAll(query, opts) {
      const hits = selectHits(state.doc, query, options(opts));
      if (hits.length === 0) {
        // an empty set is legal, but a typo must not pass in silence
        state.report.push(motionItem('warn', 'SELECTOR_NO_MATCH', noMatchError(state.doc, state.comp, query).message.replace(/^SELECTOR_NO_MATCH: /, ''), state.comp.id));
      }
      return layerSet(state, hits.map(toBound));
    },
    cue(name, at, dur) {
      if (typeof name !== 'string' || name === '') throw invalid(`cue(name, at, dur?): name is a string, got ${show(name)}`);
      const report = (code: string, message: string): void => void state.report.push(motionItem('info', code, `cue ${name}: ${message}`, state.comp.id));
      const marker: AeirProject['comps'][number]['markers'][number] = { t: toFrames(at, state.comp.fps, report), comment: name };
      if (dur !== undefined) marker.duration = toFrames(dur, state.comp.fps, report);
      state.comp.markers.push(marker);
      state.comp.markers.sort((a, b) => a.t - b.t);
    },
  };
}
