// The verbs of a PropertyHandle (section 7.2, rulings P2-5, P2-10, P2-23): coerce frames and values, guard, build the KeyContext,
// call keys.ts, store the track. A handle never edits keys itself: every write goes through keys.ts. A Target says where one
// property lives and what its values mean; layer.ts makes one per property, and it is resolved at verb time, so a handle that
// cannot be keyed (timeRemap on a shape, a missing index) throws at the verb that tries, and an unused handle costs nothing.
import { trackInfoOf } from '../../ae/track-info.ts';
import type { Animated, Comp, Ease, FromChain, KeyOpts, Layer, PropertyHandle, SpringCall } from '../../ir/types.ts';
import type { TrackInfo } from '../../shared/index.ts';
import { trackKind } from '../../shared/kinds.ts';
import { MotionError, motionItem } from '../errors.ts';
import { toFrames } from '../helpers.ts';
import { bakeTrack, insertHold, insertKey, insertSegment, keysFromList, springTrack, valueAt } from '../keys.ts';
import type { KeyContext, KeyRequest, MotionState } from '../types.ts';
import { labelApi } from './boundary.ts';
import { invalid, notAnimatable, num, required, show } from './values.ts';

export interface Target<T> {
  comp: Comp;
  layer: Layer;
  /** Layer-relative plain pointer of the track. */
  pointer: string;
  /** For messages: `"Card" opacity`. */
  label: string;
  /** What a value is: `relative` works on number and vector, and doc takes hold keys only. */
  family: 'number' | 'vector' | 'color' | 'path' | 'doc';
  /** True on a layer's joint Position (P2-8). */
  separable?: boolean;
  /** Overrides the matchnames row (the three squircle parameters have none). */
  info?: TrackInfo;
  read(): Animated<T>;
  write(track: Animated<T>): void;
  coerce(v: unknown): T;
  /** A comp-space value to the track's space, for `.to(v, { space: 'comp' })`. */
  fromComp?(v: T): T;
  /** The track whose owner decides HUMAN_TRACK, when it is not read()'s. */
  guarded?(): Animated<unknown> | undefined;
  /** Runs once per verb, after the guards, before the write: warnings and isolate hints. */
  touched?(): void;
}

export function reportOnce(state: MotionState, level: 'info' | 'warn', code: string, at: string, message: string): void {
  if (!state.report.some((i) => i.code === code && i.at === at)) state.report.push(motionItem(level, code, message, at));
}

function sampleOf<T>(track: Animated<T>): unknown {
  return 'k' in track ? track.k : track.keys[0]?.v;
}

export function keyContext<T>(state: MotionState, t: Target<T>, track: Animated<T>): KeyContext {
  const info = t.info ?? trackInfoOf(t.pointer, t.layer) ?? trackKind(t.pointer, sampleOf(track));
  return { fps: t.comp.fps, compEnd: t.comp.durationFrames, layerId: t.layer.id, pointer: t.pointer, info, separable: t.separable === true, report: state.report };
}

function humanGuard<T>(t: Target<T>, track: Animated<T>, force: boolean | undefined): void {
  const owner = (t.guarded?.() ?? track) as { owner?: string };
  if (owner.owner === 'human' && force !== true) {
    throw new MotionError('HUMAN_TRACK', `${t.label}: an animator edited these keys (owner human); pass { force: true } to rewrite them`, { at: `${t.layer.id}${t.pointer}` });
  }
}

function isSpring(e: Ease | undefined): e is Extract<Ease, { kind: 'spring' }> {
  return e !== undefined && e.kind === 'spring';
}

function holdOnly(t: Target<unknown>, verb: string): MotionError {
  return notAnimatable(`${t.label}: a text document takes hold keys only, so ${verb} cannot apply; use text.doc.hold(frame, doc)`);
}

export interface VerbOptions<T> {
  /** The scale handle's abs(): the same property with flips off. */
  abs?: () => PropertyHandle<T>;
}

/** The verbs over a target resolved at verb time. */
export function propertyHandle<T>(state: MotionState, get: () => Target<T>, o: VerbOptions<T> = {}): PropertyHandle<T> {
  const frame = (t: Target<T>, x: unknown): number =>
    toFrames(x, t.comp.fps, (code, message) => state.report.push(motionItem('info', code, `${t.label}: ${message}`, `${t.layer.id}${t.pointer}`)));

  const begin = (force: boolean | undefined): { t: Target<T>; track: Animated<T>; ctx: KeyContext } => {
    const t = get();
    const track = t.read();
    humanGuard(t, track, force);
    return { t, track, ctx: keyContext(state, t, track) };
  };

  const commit = (t: Target<T>, track: Animated<T>): void => {
    t.touched?.();
    t.write(track);
  };

  /** A spring between two values from `at`: to settle without dur, clipped at at + dur with it (P2-23). */
  const springFrom = (t: Target<T>, track: Animated<T>, ctx: KeyContext, from: T, to: T, at: number, dur: number | undefined, e: Extract<Ease, { kind: 'spring' }>): number => {
    const r = springTrack(track, { from, to, at, dur, clip: dur !== undefined, mass: e.mass, stiffness: e.stiffness, damping: e.damping, velocity: e.velocity, unverified: e.unverified }, ctx);
    commit(t, r.track);
    return r.settle;
  };

  const needDur = (t: Target<T>, dur: number | undefined, label: string): number => {
    if (dur === undefined) throw new MotionError('MOTION_DUR_REQUIRED', `${t.label}: ${label} needs dur (only a spring ease ends by itself)`);
    if (dur <= 0) throw new MotionError('MOTION_DUR_REQUIRED', `${t.label}: dur must be at least one frame, got ${dur}`);
    return dur;
  };

  const add = (t: Target<T>, rest: T, by: unknown): T => {
    if (t.family === 'number') return ((rest as number) + (t.coerce(by) as number)) as T;
    if (t.family === 'vector') {
      const d = t.coerce(by) as number[];
      return (rest as number[]).map((x, i) => x + (d[i] ?? 0)) as T;
    }
    throw new MotionError('MOTION_RELATIVE_UNSUPPORTED', `${t.label}: { relative: true } works on numbers and vectors, not on a ${t.family}`);
  };

  const handle: PropertyHandle<T> = {
    keys(ks, opts) {
      const { t, track, ctx } = begin(opts?.force);
      if (!Array.isArray(ks) || ks.length === 0) throw invalid(`${t.label}: keys() takes a list of [frame, value, ease?], got ${show(ks)}`);
      const hold: Ease = { kind: 'hold' };
      const fallback = t.family === 'doc' ? hold : opts?.ease;
      if (t.family === 'doc' && opts?.ease !== undefined && opts.ease.kind !== 'hold') throw holdOnly(t, 'an ease');
      const requests: KeyRequest<T>[] = ks.map((entry, i) => {
        if (!Array.isArray(entry) || entry.length < 2 || entry.length > 3) throw invalid(`${t.label}: key ${i} must be [frame, value, ease?], got ${show(entry)}`);
        const ease = entry[2];
        if (t.family === 'doc' && ease !== undefined && ease.kind !== 'hold') throw holdOnly(t, 'an ease');
        return { t: frame(t, entry[0]), v: t.coerce(entry[1]), ease };
      });
      const next = keysFromList(requests, fallback, ctx);
      // the other verbs edit the track in place and keep its expression; a list replaces the keys, not what drives them
      const { expression } = track as { expression?: string };
      commit(t, expression === undefined ? next : { ...next, expression });
    },

    from(v, opts) {
      const to = (a: unknown, b?: unknown): void => {
        const target = b === undefined ? undefined : { v: a };
        const options = (b === undefined ? a : b) as (KeyOpts & { at: number | string; dur?: number | string }) | undefined;
        if (options === null || typeof options !== 'object') throw invalid(`from().to() takes { at, dur?, ease? }, got ${show(options)}`);
        const { t, track, ctx } = begin(options.force);
        if (t.family === 'doc') throw holdOnly(t, 'from()');
        const at = frame(t, required(options.at, 'at', `${t.label}: from().to()`));
        const dur = options.dur === undefined ? undefined : frame(t, options.dur);
        const rest = valueAt(track, at, ctx);
        const start = opts?.relative === true ? add(t, rest, v) : t.coerce(v);
        const end = target === undefined ? rest : t.coerce(target.v);
        if (isSpring(options.ease)) {
          springFrom(t, track, ctx, start, end, at, dur, options.ease);
          return;
        }
        commit(t, insertSegment(track, start, end, at, needDur(t, dur, 'from().to()'), options.ease, ctx));
      };
      return { to } as FromChain<T>;
    },

    to(v, opts) {
      if (opts === undefined || opts === null || typeof opts !== 'object') throw invalid(`to() takes (value, { at, dur?, ease? }), got ${show(opts)}`);
      const { t, track, ctx } = begin(opts.force);
      if (t.family === 'doc') throw holdOnly(t, 'to()');
      const at = frame(t, required(opts.at, 'at', `${t.label}: to()`));
      const dur = opts.dur === undefined ? undefined : frame(t, opts.dur);
      let target = t.coerce(v);
      if (opts.space === 'comp') {
        if (t.fromComp === undefined) throw invalid(`${t.label}: space: 'comp' applies to a layer's position only`);
        target = t.fromComp(target);
      } else if (opts.space !== undefined && opts.space !== 'parent') {
        throw invalid(`${t.label}: space is 'comp' or 'parent', got ${show(opts.space)}`);
      }
      if (isSpring(opts.ease)) {
        springFrom(t, track, ctx, valueAt(track, at, ctx), target, at, dur, opts.ease);
        return;
      }
      if (dur !== undefined) {
        commit(t, insertSegment(track, valueAt(track, at, ctx), target, at, needDur(t, dur, 'to()'), opts.ease, ctx));
        return;
      }
      commit(t, insertKey(track, at, target, opts.ease, ctx));
    },

    hold(f, v, opts) {
      const { t, track, ctx } = begin(opts?.force);
      commit(t, insertHold(track, frame(t, f), t.coerce(v), ctx));
    },

    spring(call: SpringCall<T>) {
      if (call === undefined || call === null || typeof call !== 'object') throw invalid(`spring() takes { to, at, stiffness, damping, ... }, got ${show(call)}`);
      const { t, track, ctx } = begin(call.force);
      if (t.family === 'doc') throw holdOnly(t, 'spring()');
      if (t.family === 'path') throw notAnimatable(`${t.label}: a path has no spring() call: it cannot settle on one value; use morphTo, or a spring ease on keys`);
      const at = frame(t, required(call.at, 'at', `${t.label}: spring()`));
      const dur = call.dur === undefined ? undefined : frame(t, call.dur);
      if (dur !== undefined && call.clip !== true) {
        throw new MotionError('MOTION_SPRING_DUR', `${t.label}: spring() ends at its settle frame; dur needs { clip: true } to cut it short`);
      }
      const from = call.from === undefined ? valueAt(track, at, ctx) : t.coerce(call.from);
      const r = springTrack(track, {
        from, to: t.coerce(call.to), at, dur, clip: call.clip === true,
        mass: call.mass === undefined ? 1 : num(call.mass, `${t.label} spring mass`),
        stiffness: num(call.stiffness, `${t.label} spring stiffness`),
        damping: num(call.damping, `${t.label} spring damping`),
        velocity: call.velocity === undefined ? 0 : num(call.velocity, `${t.label} spring velocity`),
      }, ctx);
      commit(t, r.track);
      return r.settle;
    },

    bake(opts) {
      const { t, track, ctx } = begin(opts?.force);
      if (t.family === 'doc') throw holdOnly(t, 'bake()');
      const bake: { every?: 1 | 2; smooth?: boolean } = {};
      if (opts?.every !== undefined) bake.every = opts.every;
      if (opts?.smooth !== undefined) bake.smooth = opts.smooth;
      commit(t, bakeTrack(track, bake, ctx));
    },

    abs() {
      return o.abs === undefined ? handle : o.abs();
    },
  };
  labelApi(handle, { name: 'this property handle', code: 'MOTION_SCRIPT_INVALID' });
  return handle;
}

/** A handle whose every verb throws one error: gradient colors and layer styles (7.2 guards). */
export function refusedHandle<T>(error: () => MotionError): PropertyHandle<T> {
  const refuse = (): never => {
    throw error();
  };
  const handle: PropertyHandle<T> = { keys: refuse, from: refuse, to: refuse, hold: refuse, spring: refuse, bake: refuse, abs: () => handle };
  return handle;
}
