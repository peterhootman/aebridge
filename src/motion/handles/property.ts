// The verbs of a PropertyHandle (section 7.2, rulings P2-5, P2-10, P2-23): coerce frames and values, guard, build the KeyContext,
// call keys.ts, store the track. A handle never edits keys itself: every write goes through keys.ts. A Target says where one
// property lives and what its values mean; layer.ts makes one per property, and it is resolved at verb time, so a handle that
// cannot be keyed (timeRemap on a shape, a missing index) throws at the verb that tries, and an unused handle costs nothing.
import { lookup } from '../../ae/matchnames.ts';
import { trackInfoOf } from '../../ae/track-info.ts';
import { qualifyPointer, toMatchPath } from '../../ae/typed-map.ts';
import type { Animated, BakeInfo, Comp, Ease, FromChain, KeyOpts, Layer, PropertyHandle, SpringCall, TextPropertyHandle } from '../../ir/types.ts';
import type { TrackInfo } from '../../shared/index.ts';
import { trackKind } from '../../shared/kinds.ts';
import { isGuide } from '../../plan/model.ts';
import { MotionError, motionItem } from '../errors.ts';
import { toFrames } from '../helpers.ts';
import { rangeOf as trackRange } from '../compile.ts';
import { bakeTrack, insertHold, insertKey, insertSegment, keysFromList, segmentEnd, springTrack, valueAt } from '../keys.ts';
import { callerLine } from '../loader.ts';
import type { KeyContext, KeyRequest, MotionState } from '../types.ts';
import { labelApi } from './boundary.ts';
import { checkOptions, invalid, notAnimatable, num, required, show } from './values.ts';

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
  /**
   * A number with ends: where a relative step lands, refused in step words past one (L-64). `goal` reads where the segment ends, and only
   * a refusal calls it (L-67). Without it the sum goes through `coerce`.
   */
  step?(rest: number, by: number, goal: () => number): number;
  /** A comp-space value to the track's space, for `.to(v, { space: 'comp' })`. */
  fromComp?(v: T): T;
  /** A scale handle's signs: its values are magnitudes, so a literal speed flips with the axis (7.2). */
  flip?(): number[];
  /** The track whose owner decides HUMAN_TRACK, when it is not read()'s. */
  guarded?(): Animated<unknown> | undefined;
  /** Runs once per verb, after the guards, before the write: warnings and isolate hints. */
  touched?(): void;
}

export function reportOnce(state: MotionState, level: 'info' | 'warn', code: string, at: string, message: string): void {
  if (!state.report.some((i) => i.code === code && i.at === at)) state.report.push(motionItem(level, code, message, at));
}

/** Remembers the script line of a verb on this track: MOTION_KEY_PAST_END runs at the end of the script and names it. */
export function noteLine<T>(state: MotionState, t: Target<T>): void {
  if (state.keyLines === undefined) return;
  const line = callerLine(state.keyLines.file);
  if (line !== null) state.keyLines.lines.set(`${t.layer.id}${t.pointer}`, line);
}

/**
 * A comp two precomp layers show is one comp, in After Effects too, while `sel('Card B/Card Title')` reads like that card's own title: the
 * last write lands on every instance with every verb ok (L-46). The comp the script is bound to says what it edits, so that one is quiet.
 */
export function noteShared<T>(state: MotionState, t: Target<T>): void {
  if (t.comp === state.comp) return;
  const shown = state.doc.comps.flatMap((c) => c.layers.filter((l) => l.kind === 'precomp' && l.comp === t.comp.id));
  if (shown.length < 2) return;
  reportOnce(state, 'warn', 'PRECOMP_SHARED', t.comp.id, `${t.label}: comp ${t.comp.name} is one comp shown by ${shown.length} layers (${shown.map((l) => l.figmaName ?? l.name).join(', ')}), so this write shows on all of them, as a shared comp does in After Effects. To tell them apart, add what differs as a layer above each one`);
}

function sampleOf<T>(track: Animated<T>): unknown {
  return 'k' in track ? track.k : track.keys[0]?.v;
}

export function keyContext<T>(state: MotionState, t: Target<T>, track: Animated<T>): KeyContext {
  const info = t.info ?? trackInfoOf(t.pointer, t.layer) ?? trackKind(t.pointer, sampleOf(track));
  const ctx: KeyContext = { fps: t.comp.fps, compEnd: t.comp.durationFrames, layerId: t.layer.id, pointer: t.pointer, info, separable: t.separable === true, report: state.report };
  if (t.flip !== undefined) ctx.flip = t.flip();
  const range = t.info === undefined ? trackRange(t.pointer, t.layer, state.doc.comps) : null;
  if (range !== null) ctx.range = range;
  return ctx;
}

/**
 * A guide row is shy, and every comp hides shy layers, so keys written on one would move the picture from a row the animator cannot
 * see. A keyed guide and the guides above it come back to the timeline; the eyeball stays off, the row still draws nothing.
 */
function surfaceGuide(state: MotionState, comp: Comp, layer: Layer): void {
  for (let row: Layer | undefined = layer; row !== undefined && isGuide(row); row = comp.layers.find((l) => l.id === row?.parent)) {
    if (row.ae.shy !== true) continue;
    row.ae.shy = false;
    // said once the plan has run: a keyed group may be promoted to a precomp, which is no guide and draws
    state.shownGuides?.add(row.id);
  }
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

/** Two values no eye can tell apart, whatever shape a track holds: a start copied from a printed value is that value. */
export function holds(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-3;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => holds(v, b[i]));
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => holds((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** A value for a message: three decimals say what a sampled curve holds, and the eleven the sample came with say nothing. */
export function brief(v: unknown): string {
  return show(JSON.parse(JSON.stringify(v, (_, x: unknown) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x))));
}

function holdOnly(t: Target<unknown>, verb: string): MotionError {
  return notAnimatable(`${t.label}: a text document takes hold keys only, so ${verb} cannot apply; use text.doc.hold(frame, doc)`);
}

const BAKE_OPTIONS = ['every', 'smooth'] as const;
const KEY_OPTIONS = ['ease', 'force', ...BAKE_OPTIONS];
const SEGMENT_OPTIONS = ['at', 'dur', ...KEY_OPTIONS];
const SPRING_OPTIONS = ['to', 'from', 'at', 'dur', 'clip', 'mass', 'stiffness', 'damping', 'velocity', 'force', ...BAKE_OPTIONS];

/** every is 1 or 2 and smooth a boolean: what a bake reads, wherever it is written. */
function checkBake(o: { every?: unknown; smooth?: unknown } | undefined, label: string): void {
  if (o?.every !== undefined && o.every !== 1 && o.every !== 2) throw invalid(`${label}: every is 1 or 2, got ${show(o.every)}`);
  if (o?.smooth !== undefined && typeof o.smooth !== 'boolean') throw invalid(`${label}: smooth is true or false, got ${show(o.smooth)}`);
}

/** Whether `.to(v, { space: 'comp' })` takes this track: a script asked for comp space, on a position whose chain stands still. */
function convertible<T>(t: Target<T>, space: unknown): boolean {
  if (space !== 'comp' || t.fromComp === undefined) return false;
  try {
    t.fromComp(sampleOf(t.read()) as T);
    return true;
  } catch {
    return false;
  }
}

export interface VerbOptions<T> {
  /** The scale handle's abs(): the same property with flips off. */
  abs?: () => PropertyHandle<T>;
}

/** The verbs over a target resolved at verb time. */
export function propertyHandle<T>(state: MotionState, get: () => Target<T>, o: VerbOptions<T> = {}): PropertyHandle<T> {
  const frame = (t: Target<T>, x: unknown): number =>
    toFrames(x, t.comp.fps, (code, message) => state.report.push(motionItem('info', code, `${t.label}: ${message}`, `${t.layer.id}${t.pointer}`)));

  const begin = (force: boolean | undefined, o?: { every?: 1 | 2; smooth?: boolean }): { t: Target<T>; track: Animated<T>; ctx: KeyContext } => {
    const t = get();
    const track = t.read();
    humanGuard(t, track, force);
    const ctx = keyContext(state, t, track);
    // `every` and `smooth` on the verb itself (7.2, 7.3): the runs it adds take them, and nothing else on the track moves (L-16)
    if (o?.every !== undefined || o?.smooth !== undefined) ctx.spacing = { ...(o.every === undefined ? {} : { every: o.every }), ...(o.smooth === undefined ? {} : { smooth: o.smooth }) };
    return { t, track, ctx };
  };

  const commit = (t: Target<T>, track: Animated<T>): void => {
    t.touched?.();
    t.write(track);
    noteShared(state, t);
    surfaceGuide(state, t.comp, t.layer);
    noteLine(state, t);
  };

  /** A verb that baked nothing has nothing for `every` and `smooth` to shape. */
  const spaced = (t: Target<T>, ctx: KeyContext): void => {
    if (ctx.spacing !== undefined && ctx.spacing.used !== true) reportOnce(state, 'warn', 'MOTION_EASE_IGNORED', `${t.layer.id}${t.pointer}`, `${t.label}: every and smooth shape a bake, and this verb baked nothing`);
  };

  /** A spring between two values from `at`: to settle without dur, clipped at at + dur with it (P2-23). */
  const springFrom = (t: Target<T>, track: Animated<T>, ctx: KeyContext, from: T, to: T, at: number, dur: number | undefined, e: Extract<Ease, { kind: 'spring' }>): number => {
    const r = springTrack(track, { from, to, at, dur, clip: dur !== undefined, mass: e.mass, stiffness: e.stiffness, damping: e.damping, velocity: e.velocity, unverified: e.unverified }, ctx);
    commit(t, r.track);
    return r.settle;
  };

  /**
   * A start the track does not hold, with keys in front of it that stay: `from(0).to({ at: 20, dur: 18 })` on an entrance 0:0 18:100 writes
   * 0:0 18:100 20:0 38:100, the entrance twice, and every gate reads what was written (L-55). Where the key in front holds the start there
   * is nothing to see: the segment replaced what came after that key, and a re-timed entrance is written just so. And the track has to be
   * at rest to jump (L-59): a start inside a moving segment, or on a key the segment replaces, bends that segment into the start with no
   * break in it. A wanted pulse has the shape of a delayed entrance, so it warns too. The row says how long the move is. Read before the write.
   */
  const noteJump = (t: Target<T>, track: Animated<T>, ctx: KeyContext, start: T, at: number, verb: string): void => {
    if (!('keys' in track)) return;
    const before = track.keys.filter((k) => k.t < at).at(-1);
    if (before === undefined) return;
    const held = valueAt(track, at, ctx);
    if (holds(start, held) || holds(start, before.v) || !holds(held, before.v)) return;
    const line = state.keyLines === undefined ? null : callerLine(state.keyLines.file);
    const where = line === null ? '' : ` (line ${line})`;
    const gap = at - before.t;
    const arrives = before.hold === true || before.ae?.interpOut === 'HOLD' ? `jumps to ${brief(start)}` : `moves to ${brief(start)} in ${brief(gap)} frame${gap === 1 ? '' : 's'}`;
    const message = `${t.label}: ${verb} starts on ${brief(start)} at frame ${at}, where the track holds ${brief(held)}, and the keys before it stay, the last one ${brief(before.v)} at frame ${before.t}, so the track plays them and then ${arrives}. To re-time this track use .keys(), which replaces it${where}`;
    state.report.push(motionItem('warn', 'MOTION_FROM_JUMPS', message, `${t.layer.id}${t.pointer}`, { at, start, held, before: before.t, ...(line === null ? {} : { line }) }));
  };

  const needDur = (t: Target<T>, dur: number | undefined, label: string): number => {
    if (dur === undefined) throw new MotionError('MOTION_DUR_REQUIRED', `${t.label}: ${label} needs dur (only a spring ease ends by itself)`);
    if (dur <= 0) throw new MotionError('MOTION_DUR_REQUIRED', `${t.label}: dur must be at least one frame, got ${dur}`);
    return dur;
  };

  const add = (t: Target<T>, rest: T, by: unknown, goal: () => T): T => {
    // a step is not a value: what the property has to take is where it lands, so a step down on an effect's 0 to 1 passes, and one past the end does not
    if (t.family === 'number') return (t.step === undefined ? t.coerce((rest as number) + num(by, t.label)) : t.step(rest as number, num(by, t.label), goal as () => number)) as T;
    if (t.family === 'vector') {
      const d = t.coerce(by) as number[];
      return (rest as number[]).map((x, i) => x + (d[i] ?? 0)) as T;
    }
    throw new MotionError('MOTION_RELATIVE_UNSUPPORTED', `${t.label}: { relative: true } works on numbers and vectors, not on a ${t.family}`);
  };

  const handle: PropertyHandle<T> = {
    keys(ks, opts) {
      const { t, track, ctx } = begin(opts?.force, opts);
      checkOptions(opts, KEY_OPTIONS, `${t.label} keys()`);
      checkBake(opts, `${t.label} keys()`);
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
      // a list replaces the whole track, so what an unbake left on it goes with no write to cross it
      const { expression, unbaked } = track as { expression?: string; unbaked?: BakeInfo };
      if (unbaked !== undefined) state.report.push(motionItem('warn', 'UNBAKE_NO_PROVENANCE', `${t.label}: keys() replaced the unbaked ${unbaked.kind} on frames ${unbaked.from} to ${unbaked.to}, so nothing can bake it back`, `${t.layer.id}${t.pointer}`, { from: unbaked.from, to: unbaked.to }));
      // the other verbs edit the track in place and keep its expression; a list replaces the keys, not what drives them
      commit(t, expression === undefined ? next : { ...next, expression });
      spaced(t, ctx);
    },

    from(v, opts) {
      checkOptions(opts, ['relative'], 'from()');
      // a from() that never reaches .to() writes nothing, and the verbs beside it refuse rather than do nothing (L-93)
      const line = state.keyLines === undefined ? null : callerLine(state.keyLines.file);
      let reached = false;
      state.afterScript?.push(() => {
        if (!reached) throw invalid(`${get().label}: from() never reached .to(), so it writes nothing: finish it with .to({ at, dur })${line === null ? '' : ` (line ${line})`}`);
      });
      const to = (a: unknown, b?: unknown): void => {
        reached = true;
        const target = b === undefined ? undefined : { v: a };
        const options = (b === undefined ? a : b) as (KeyOpts & { at: number | string; dur?: number | string }) | undefined;
        if (options === null || typeof options !== 'object' || Array.isArray(options)) throw invalid(`from().to() takes { at, dur?, ease? }, got ${show(options)}`);
        const { t, track, ctx } = begin(options.force, options);
        // the start value is in the track's space, so a target in another would be half a conversion: refused, and never ignored
        if ('space' in options) throw invalid(`${t.label}: from().to() takes no space: both values are in the layer's parent space${convertible(t, options.space) ? ". Convert with .to(v, { at, dur, space: 'comp' }), which starts from where the layer is" : ''}`);
        checkOptions(options, SEGMENT_OPTIONS, `${t.label} from().to()`);
        checkBake(options, `${t.label} from().to()`);
        if (t.family === 'doc') throw holdOnly(t, 'from()');
        const at = frame(t, required(options.at, 'at', `${t.label}: from().to()`));
        const dur = options.dur === undefined ? undefined : frame(t, options.dur);
        // with no target the layer ends where it rests, and on a keyed track that is where the segment ends (L-41): a key at `at` may be
        // the start of an imported entrance, and landing there would throw the entrance's own landing away
        const here = valueAt(track, at, ctx);
        const end = segmentEnd(at, dur, options.ease, ctx);
        const rest = target === undefined ? valueAt(track, end, ctx) : here;
        if (JSON.stringify(rest) !== JSON.stringify(here)) {
          state.report.push(motionItem('info', 'MOTION_TARGET_KEYED', `${t.label}: from().to() names no target and this track moves, so the segment ends on what the track holds at frame ${end}, ${show(rest)}, not on the ${show(here)} of frame ${at}`, `${t.layer.id}${t.pointer}`, { at, end }));
        }
        const ends = (): T => (target === undefined ? rest : t.coerce(target.v));
        const start = opts?.relative === true ? add(t, rest, v, ends) : t.coerce(v);
        const goal = ends();
        noteJump(t, track, ctx, start, at, 'from()');
        if (isSpring(options.ease)) springFrom(t, track, ctx, start, goal, at, dur, options.ease);
        else commit(t, insertSegment(track, start, goal, at, needDur(t, dur, 'from().to()'), options.ease, ctx));
        spaced(t, ctx);
      };
      return { to } as FromChain<T>;
    },

    to(v, opts) {
      if (opts === undefined || opts === null || typeof opts !== 'object') throw invalid(`to() takes (value, { at, dur?, ease? }), got ${show(opts)}`);
      const { t, track, ctx } = begin(opts.force, opts);
      checkOptions(opts, [...SEGMENT_OPTIONS, 'space'], `${t.label} to()`);
      checkBake(opts, `${t.label} to()`);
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
      if (isSpring(opts.ease)) springFrom(t, track, ctx, valueAt(track, at, ctx), target, at, dur, opts.ease);
      else if (dur !== undefined) commit(t, insertSegment(track, valueAt(track, at, ctx), target, at, needDur(t, dur, 'to()'), opts.ease, ctx));
      else commit(t, insertKey(track, at, target, opts.ease, ctx));
      spaced(t, ctx);
    },

    hold(f, v, opts) {
      const { t, track, ctx } = begin(opts?.force);
      checkOptions(opts, ['force'], `${t.label} hold()`);
      commit(t, insertHold(track, frame(t, f), t.coerce(v), ctx));
    },

    spring(call: SpringCall<T>) {
      if (call === undefined || call === null || typeof call !== 'object') throw invalid(`spring() takes { to, at, stiffness, damping, ... }, got ${show(call)}`);
      const { t, track, ctx } = begin(call.force, call);
      checkOptions(call, SPRING_OPTIONS, `${t.label} spring()`);
      checkBake(call, `${t.label} spring()`);
      if (t.family === 'doc') throw holdOnly(t, 'spring()');
      if (t.family === 'path') throw notAnimatable(`${t.label}: a path has no spring() call: it cannot settle on one value; use morphTo, or a spring ease on keys`);
      const at = frame(t, required(call.at, 'at', `${t.label}: spring()`));
      const dur = call.dur === undefined ? undefined : frame(t, call.dur);
      if (dur !== undefined && call.clip !== true) {
        throw new MotionError('MOTION_SPRING_DUR', `${t.label}: spring() ends at its settle frame; dur needs { clip: true } to cut it short`);
      }
      const from = call.from === undefined ? valueAt(track, at, ctx) : t.coerce(call.from);
      noteJump(t, track, ctx, from, at, 'spring()');
      const r = springTrack(track, {
        from, to: t.coerce(call.to), at, dur, clip: call.clip === true,
        mass: call.mass === undefined ? 1 : num(call.mass, `${t.label} spring mass`),
        stiffness: num(call.stiffness, `${t.label} spring stiffness`),
        damping: num(call.damping, `${t.label} spring damping`),
        velocity: call.velocity === undefined ? 0 : num(call.velocity, `${t.label} spring velocity`),
      }, ctx);
      commit(t, r.track);
      spaced(t, ctx);
      return r.settle;
    },

    bake(opts) {
      const { t, track, ctx } = begin(opts?.force);
      checkOptions(opts, [...BAKE_OPTIONS, 'force'], `${t.label} bake()`);
      checkBake(opts, `${t.label} bake()`);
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

/** The range of the AE property behind a pointer, from the matchnames row. Lint reads it for keys; a static value has only this. */
function rangeOf(t: Target<unknown>): [number | null, number | null] | null {
  try {
    const path = toMatchPath(qualifyPointer(t.layer as never, t.pointer));
    return lookup((path[path.length - 1] as string).replace(/:\d+$/, ''))?.range ?? null;
  } catch {
    return null;
  }
}

/**
 * propertyHandle plus `set`, on what a text animator holds (L-22): the value with no key. A key would do on the picture, but the
 * classic reveal is an opacity of 0 with the stopwatch off and only the selector moving, which is what an animator expects to find.
 * A track with keys refuses, because a static value on it would throw an animator's keys away with no sign of it.
 */
export function settableHandle<T>(state: MotionState, get: () => Target<T>): TextPropertyHandle<T> {
  const handle: TextPropertyHandle<T> = {
    ...propertyHandle(state, get),
    set(v) {
      const t = get();
      const track = t.read();
      if ('keys' in track && track.keys.length > 0) {
        throw invalid(`${t.label}: set() writes one static value and this track holds ${track.keys.length} key(s); keys() replaces them`);
      }
      const value = t.coerce(v);
      const range = rangeOf(t as Target<unknown>);
      const [lo, hi] = range ?? [null, null];
      for (const x of (Array.isArray(value) ? value : [value]) as number[]) {
        if ((lo !== null && x < lo) || (hi !== null && x > hi)) throw invalid(`${t.label}: set(${show(v)}) is outside After Effects' range [${lo ?? '-inf'}, ${hi ?? 'inf'}]`);
      }
      t.touched?.();
      t.write(('keys' in track ? { k: value } : { ...track, k: value }) as Animated<T>);
      noteShared(state, t);
    },
    abs: () => handle,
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
