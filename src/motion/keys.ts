// The key math (owner motion-compile): every way a handle writes a track, as pure functions from a track to a new track.
// Addressing, guards, value coercion and fan-out are the handles' (api.ts); nothing here knows a layer. Every function sets
// owner 'motion' on the track it returns and drops the `ae` block of any key whose t or v it edited (3.2).
//
// A track is edited as a Plan: its anchors (the keys as authored) plus its runs (the stretches that are dense on the track).
// decode reads a track into a Plan, the verbs edit the anchors, encode samples the runs again and writes the record, so bake,
// unbake and a key write on a baked track are one mechanism (P2-24). A bake nobody can rebuild (foreign-dense, or a track someone
// else baked) decodes as plain keys and keeps its record until those keys are touched.
import { get as calibrationGet } from '../calibration.ts';
import { DEFAULT_MOTION_MAP, figmaSpring } from '../figma/motion.ts';
import type { AeEase, Animated, Authored, BakeInfo, BakeRun, BezierPath, Ease, Handle, Keyframe, PennerName, ReportItem, Vec2 } from '../ir/types.ts';
import { compileTrack } from '../shared/compile.ts';
import { bezierEasing, cubicPoint } from '../shared/cubic.ts';
import { DEFAULT_INFLUENCE, MAX_HANDLE_X, MIN_HANDLE_X, aeToHandles, averageSpeed, handleAt, isDiagonal } from '../shared/ease.ts';
import { springSample, springScalar, springSettle } from '../shared/spring.ts';
import { squirclePath } from '../shared/squircle.ts';
import { pennerValue, resolveEase } from './ease.ts';
import { MotionError, motionItem } from './errors.ts';
import { PENNER_BAKED } from './penner.ts';
import type { BakeOptions, KeyContext, KeyRequest, ResolvedEase, ResolvedSpring, SpringResult } from './types.ts';

export type KeyedTrack<T> = Extract<Animated<T>, { keys: Keyframe<T>[] }>;
type Spring = Extract<Authored, { kind: 'spring' }>;

/** The `ae` numbers a key takes literally on a side: an authored ae ease, or a smooth bake (auto). */
interface Literal {
  out?: AeEase[];
  in?: AeEase[];
  auto?: boolean;
}

interface Plan<T> {
  rest?: { v: T }; // the static value, on a track with no keys yet
  keys: Keyframe<T>[]; // the anchors, ascending
  runs: BakeRun[]; // ascending and disjoint, each from one anchor to another
  every: 1 | 2;
  smooth: boolean;
  // runs `aeb motion unbake` took off and nothing has crossed since: only their end keys are on the track (L-24)
  pending: BakeRun[];
  unbaked?: BakeInfo; // the record they came from
  authored?: Authored;
  opaque?: BakeInfo; // the record of a bake this module cannot rebuild: its dense keys are plain anchors here
  literal: Map<Keyframe<T>, Literal>;
  expression?: string;
}

export function isKeyed<T>(track: Animated<T>): track is KeyedTrack<T> {
  return Array.isArray((track as { keys?: unknown }).keys);
}

function blank<T>(): Plan<T> {
  return { keys: [], runs: [], every: 1, smooth: false, pending: [], literal: new Map() };
}

function note(level: ReportItem['level'], code: string, ctx: KeyContext, message: string, data?: unknown): void {
  const at = `${ctx.layerId}${ctx.pointer}`;
  if (ctx.report.some((i) => i.code === code && i.at === at && i.message === message)) return;
  ctx.report.push(motionItem(level, code, message, at, data));
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function isPath(v: unknown): v is BezierPath {
  return !!v && typeof v === 'object' && 'v' in v && 'i' in v && 'o' in v;
}

function isNumeric(v: unknown): v is number | number[] {
  return typeof v === 'number' || (Array.isArray(v) && v.every((x) => typeof x === 'number'));
}

function roundValue<T>(v: T): T {
  if (typeof v === 'number') return round6(v) as T;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? round6(x) : x)) as T;
  if (isPath(v)) {
    const pts = (list: Vec2[]): Vec2[] => list.map((p) => [round6(p[0]), round6(p[1])]);
    return { closed: v.closed, v: pts(v.v), i: pts(v.i), o: pts(v.o) } as T;
  }
  return v;
}

/** a + (b - a) p on numbers and vectors, per vertex and tangent on paths; anything else steps at the end of the segment. */
function mix<T>(a: T, b: T, p: number): T {
  if (typeof a === 'number' && typeof b === 'number') return (a + (b - a) * p) as T;
  if (Array.isArray(a) && Array.isArray(b)) return a.map((x: number, k) => x + (((b[k] as number | undefined) ?? x) - x) * p) as T;
  if (isPath(a) && isPath(b)) {
    if (a.v.length !== b.v.length) throw new MotionError('IR_PATH_VERTEX_COUNT', `a path segment runs between ${a.v.length} and ${b.v.length} vertices; equalize them with morphTo`);
    const pts = (x: Vec2[], y: Vec2[]): Vec2[] => x.map((q, n) => mix(q, y[n] as Vec2, p));
    return { closed: a.closed, v: pts(a.v, b.v), i: pts(a.i, b.i), o: pts(a.o, b.o) } as T;
  }
  return p < 1 ? a : b;
}

function integerFrame(t: number, what: string): void {
  if (!Number.isInteger(t)) throw new MotionError('MOTION_FRAME_NOT_INTEGER', `${what}: frame ${t} is not an integer`);
}

// ------------------------------------------------------------------------------------------------------------- handles

function scalarHandles(ctx: KeyContext): boolean {
  return ctx.info.kind === 'spatial' || ctx.info.kind === 'shape';
}

function makeHandle(x: number, y: number, ctx: KeyContext): Handle {
  if (scalarHandles(ctx)) return { x, y };
  const n = Math.max(1, ctx.info.arity);
  return { x: new Array<number>(n).fill(x), y: new Array<number>(n).fill(y) };
}

const linearOut = (ctx: KeyContext): Handle => makeHandle(0, 0, ctx);
const linearIn = (ctx: KeyContext): Handle => makeHandle(1, 1, ctx);

/** One side of a cubic ease as the track stores it. x stays what was authored inside [0, 1]: the compile clamps it, not the preview. */
function storedHandle(h: Handle, ctx: KeyContext): Handle {
  const x = h.x as number, y = h.y as number;
  const kept = x < 0 ? 0 : x > 1 ? 1 : x;
  if (x !== kept) note('warn', 'EASE_HANDLE_CLAMPED', ctx, `cubic handle x ${x} is outside [0, 1]; stored as ${kept}`, { x });
  else if (x < MIN_HANDLE_X || x > MAX_HANDLE_X) note('info', 'EASE_HANDLE_CLAMPED', ctx, `cubic handle x ${x} compiles as ${x < MIN_HANDLE_X ? MIN_HANDLE_X : MAX_HANDLE_X}: influence stays inside AE's range, and the preview keeps ${x}`, { x });
  return makeHandle(kept, y, ctx);
}

/** Whether dimension k of a segment changes value. A path always counts, its speed being 1 whatever the vertices do. */
function dimensionMoves(a: unknown, b: unknown, k: number, arity: number): boolean {
  if (isPath(a) || isPath(b)) return true;
  if (arity > 1 && Array.isArray(a) && Array.isArray(b)) return a[k] !== b[k];
  return !same(a, b);
}

/**
 * One side of ease.ae as the block holds it (P2-10, ruling L-13). The speed goes to every dimension, with three exceptions: a
 * negative speed on a family AE stores as 0, a dimension that does not move (the preview holds it, and AE would be told to leave
 * the value and come back), and a flipped axis of a scale handle, whose values are magnitudes.
 */
function literalSide<T>(e: AeEase, ctx: KeyContext, a: T, b: T): AeEase[] {
  const { kind } = ctx.info;
  let speed = e.speed;
  if ((kind === 'spatial' || kind === 'color' || kind === 'shape') && speed < 0) {
    note('warn', 'EASE_HANDLE_CLAMPED', ctx, `ae speed ${speed} on a ${kind} property: AE stores a negative ${kind} speed as 0 (measured p04, p17), so 0 is written`, { speed });
    speed = 0;
  }
  const n = Math.max(1, ctx.info.arity);
  const authored = Array.isArray(a) ? a.length : 1;
  return new Array<null>(n).fill(null).map((_, k) => {
    if (dimensionMoves(a, b, k, n)) return { speed: speed * (ctx.flip?.[k] ?? 1), influence: e.influence };
    // a Scale key has no z in the IR: nobody typed a speed for it
    if (speed !== 0 && k < authored) note('warn', 'EASE_AE_FLAT_DIMENSION', ctx, `ae speed ${speed} on a dimension that does not move: 0 is written, or After Effects would leave the value and come back while the preview holds it`, { speed, dimension: k });
    return { speed: 0, influence: e.influence };
  });
}

/** The handles of the segment a to b: stored ones first, else what the ae blocks stand for, else nothing (linear). */
function segmentOf<T>(a: Keyframe<T>, b: Keyframe<T>, ctx: KeyContext): { out?: Handle; in?: Handle; hold: boolean } {
  const hold = a.hold === true || a.ae?.interpOut === 'HOLD';
  const r: { out?: Handle; in?: Handle; hold: boolean } = { hold };
  if (a.easeOut) r.out = a.easeOut;
  if (b.easeIn) r.in = b.easeIn;
  if ((r.out && r.in) || hold || ctx.info.kind === 'hold' || !(a.ae || b.ae)) return r;
  const h = aeToHandles({
    from: a.v, to: b.v, dur: (b.t - a.t) / ctx.fps, kind: ctx.info.kind,
    interpOut: a.ae?.interpOut ?? 'BEZIER', interpIn: b.ae?.interpIn ?? 'BEZIER',
    easeOut: a.ae?.easeOut ?? [], easeIn: b.ae?.easeIn ?? [], tanOut: a.to, tanIn: b.ti,
  });
  r.out ??= h.out;
  r.in ??= h.in;
  return r;
}

function setLiteral<T>(p: Pick<Plan<T>, 'literal'>, key: Keyframe<T>, lit: Literal): void {
  p.literal.set(key, { ...p.literal.get(key), ...lit });
}

/**
 * A segment of `key` changed, so its ae block goes (3.2). The handles of that side are kept, derived if the block was all there
 * was. The other side did not change, so a literal number on it stays literal.
 */
function release<T>(p: Plan<T>, keys: Keyframe<T>[], j: number, changed: 'in' | 'out', ctx: KeyContext): void {
  const key = keys[j] as Keyframe<T>;
  const ae = key.ae;
  if (!ae) return;
  const prev = keys[j - 1], next = keys[j + 1];
  if (ctx.info.kind !== 'hold') {
    if (changed === 'out') {
      if (next) {
        const s = segmentOf(key, next, ctx);
        if (s.hold) key.hold = true;
        else if (s.out) key.easeOut = s.out;
      }
      if (prev && !key.easeIn && ae.interpIn === 'BEZIER') setLiteral(p, key, { in: ae.easeIn });
    } else {
      if (prev) {
        const s = segmentOf(prev, key, ctx);
        if (s.in) key.easeIn = s.in;
      }
      if (next && !key.easeOut && ae.interpOut === 'BEZIER') setLiteral(p, key, { out: ae.easeOut });
      if (ae.interpOut === 'HOLD') key.hold = true;
    }
  }
  delete key.ae;
}

// ------------------------------------------------------------------------------------------------------------ sampling

function binaryIndex<T>(keys: Keyframe<T>[], f: number): number {
  let lo = 0, hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((keys[mid] as Keyframe<T>).t <= f) lo = mid;
    else hi = mid;
  }
  return lo;
}

function progress(o: Handle | undefined, i: Handle | undefined, k: number, u: number): number {
  if (isDiagonal(o) && isDiagonal(i)) return u;
  const co = o ? handleAt(o, k) : { x: 1 / 6, y: 1 / 6 };
  const ci = i ? handleAt(i, k) : { x: 5 / 6, y: 5 / 6 };
  return bezierEasing(co.x, co.y, ci.x, ci.y, u);
}

// lottie-web's reading of a spatial segment: the eased fraction is a distance along the cubic
function alongCubic(a: Vec2, b: Vec2, to: Vec2, ti: Vec2, p: number): Vec2 {
  const p1: Vec2 = [a[0] + to[0], a[1] + to[1]], p2: Vec2 = [b[0] + ti[0], b[1] + ti[1]];
  const N = 200;
  const points: Vec2[] = [a];
  const length: number[] = [0];
  for (let n = 1; n <= N; n += 1) {
    const q = cubicPoint(a, p1, p2, b, n / N), last = points[n - 1] as Vec2;
    points.push(q);
    length.push((length[n - 1] as number) + Math.hypot(q[0] - last[0], q[1] - last[1]));
  }
  const want = p * (length[N] as number);
  let n = 1;
  while (n < N && (length[n] as number) < want) n += 1;
  const l0 = length[n - 1] as number, l1 = length[n] as number;
  return mix(points[n - 1] as Vec2, points[n] as Vec2, l1 > l0 ? (want - l0) / (l1 - l0) : 0);
}

function evalKeys<T>(keys: Keyframe<T>[], f: number, ctx: KeyContext): T {
  const first = keys[0] as Keyframe<T>, last = keys[keys.length - 1] as Keyframe<T>;
  if (f <= first.t) return first.v;
  if (f >= last.t) return last.v;
  const j = binaryIndex(keys, f);
  const a = keys[j] as Keyframe<T>, b = keys[j + 1] as Keyframe<T>;
  if (f === a.t) return a.v;
  if (ctx.info.kind === 'hold') return a.v;
  const s = segmentOf(a, b, ctx);
  if (s.hold) return a.v;
  const u = (f - a.t) / (b.t - a.t);
  const perDimension = Array.isArray(a.v) && (ctx.info.kind !== 'spatial' || Array.isArray(s.out?.x));
  if (!perDimension) {
    const p = progress(s.out, s.in, 0, u);
    if ((a.to || b.ti) && p >= 0 && p <= 1) return alongCubic(a.v as Vec2, b.v as Vec2, a.to ?? [0, 0], b.ti ?? [0, 0], p) as T;
    return mix(a.v, b.v, p);
  }
  const to = b.v as number[];
  return (a.v as number[]).map((x, k) => x + ((to[k] ?? x) - x) * progress(s.out, s.in, k, u)) as T;
}

/** The track's value at a frame: static value, key value, hold or the eased segment. The `from` default of 7.3 is valueAt(at). */
export function valueAt<T>(track: Animated<T>, frame: number, ctx: KeyContext): T {
  if (!isKeyed(track)) return track.k;
  if (track.keys.length === 0) throw new MotionError('IR_KEY_ORDER', `${ctx.layerId}${ctx.pointer}: a keyed track without keys has no value`);
  return evalKeys(track.keys, frame, ctx);
}

/**
 * The frame a segment with no target ends on (L-41): `at + dur`, or where a spring with no `dur` settles. What it settles on cannot
 * enter, since that is the question: a spring's settle frame does not depend on its size, so a unit step gives it. An initial velocity
 * does depend on the size, and it moves this frame by little enough to read as the same place on the track.
 */
export function segmentEnd(at: number, dur: number | undefined, e: Ease | undefined, ctx: KeyContext): number {
  if (dur !== undefined || e?.kind !== 'spring') return at + (dur ?? 0);
  const r = resolveEase(e) as Extract<ResolvedEase, { mode: 'spring' }>;
  return at + springSettle({ mass: r.mass, stiffness: r.stiffness, damping: r.damping, velocity: 0, from: 0, to: 1 }, ctx.fps, Math.max(0, ctx.compEnd - at)).frame;
}

function springParams<T>(s: { from: T; to: T; mass: number; stiffness: number; damping: number; velocity: number }): { mass: number; stiffness: number; damping: number; velocity: number; from: number | number[]; to: number | number[] } {
  const { mass, stiffness, damping, velocity } = s;
  // a value with no components (a path) springs through its progress, 0 to 1
  if (isNumeric(s.from) && isNumeric(s.to)) return { mass, stiffness, damping, velocity, from: s.from, to: s.to };
  return { mass, stiffness, damping, velocity: 0, from: 0, to: 1 };
}

function springSampler<T>(s: { from: T; to: T; at: number; mass: number; stiffness: number; damping: number; velocity: number }, ctx: KeyContext): (f: number) => T {
  const params = springParams(s);
  if (isNumeric(s.from) && isNumeric(s.to)) return (f) => springSample(params, (f - s.at) / ctx.fps) as T;
  return (f) => mix(s.from, s.to, springScalar(s.mass, s.stiffness, s.damping, 0, 1, 0, (f - s.at) / ctx.fps));
}

/** Whether a spring sits within the settle rule's distance of its target at a time. */
function onTarget(params: ReturnType<typeof springParams>, seconds: number): boolean {
  const list = (v: number | number[]): number[] => (Array.isArray(v) ? v : [v]);
  const at = list(springSample(params, seconds)), to = list(params.to), from = list(params.from);
  const span = Math.max(...to.map((x, k) => Math.abs(x - (from[k] as number))));
  return at.every((x, k) => Math.abs(x - (to[k] as number)) <= 0.001 * span);
}

/** The sampler of one run. A run with no ease of its own reads the anchors' handles. */
function samplerOf<T>(run: BakeRun, anchors: Keyframe<T>[], ctx: KeyContext): (f: number) => T {
  const a = anchors[0] as Keyframe<T>, b = anchors[anchors.length - 1] as Keyframe<T>;
  const au = run.authored;
  if (au?.kind === 'spring') return springSampler({ ...au, from: au.from as T, to: au.to as T }, ctx);
  if (au?.kind === 'penner' && PENNER_BAKED.includes(au.name as PennerName)) {
    const name = au.name as PennerName;
    return (f) => mix(a.v, b.v, pennerValue(name, (f - a.t) / (b.t - a.t)));
  }
  if (au?.kind === 'figmaSpring') {
    if (au.preset === 'CUSTOM') {
      const bounce = au.bounce ?? 0;
      return (f) => mix(a.v, b.v, figmaSpring((f - a.t) / (b.t - a.t), bounce, DEFAULT_MOTION_MAP.springEnvelope));
    }
    const v = calibrationGet(`springs.${au.preset}`, '26.5', 'mac').value as { mass?: number; stiffness: number; damping: number };
    return springSampler({ from: a.v, to: b.v, at: a.t, mass: v.mass ?? 1, stiffness: v.stiffness, damping: v.damping, velocity: 0 }, ctx);
  }
  return (f) => evalKeys(anchors, f, ctx);
}

function hasSampler(au: Authored | undefined): au is Authored {
  if (au === undefined) return false;
  if (au.kind === 'penner') return PENNER_BAKED.includes(au.name as PennerName);
  return au.kind === 'spring' || au.kind === 'figmaSpring';
}

// --------------------------------------------------------------------------------------------------------- decode, encode

/** Whether the track's bake can be taken off: an unknown sampler stays on the track as plain dense keys. */
export function restorable<T>(track: KeyedTrack<T>): boolean {
  const b = track.baked;
  if (!b || b.kind === 'foreign-dense') return false;
  if (!track.keys.some((k) => k.t === b.from) || !track.keys.some((k) => k.t === b.to)) return false;
  if (b.source) return true;
  const au = track.authored;
  if (!hasSampler(au)) return false;
  // the importer normalized this one by a span the comp end cut, and the record keeps only the cut
  return !(au.kind === 'figmaSpring' && au.preset === 'CUSTOM' && b.settled === 'compEnd');
}

/** The runs an unbake record stands for: its own list, or the one run the track's `authored` rebuilds. */
function unbakedRuns<T>(track: KeyedTrack<T>): BakeRun[] {
  const was = track.unbaked;
  if (!was) return [];
  if (was.source) return structuredClone(was.source.runs);
  const au = track.authored;
  if (!hasSampler(au)) return [];
  const run: BakeRun = { kind: was.kind, from: was.from, to: was.to, authored: structuredClone(au) };
  if (was.settled) run.settled = was.settled;
  return [run];
}

function decode<T>(track: Animated<T>, ctx: KeyContext): Plan<T> {
  const p = blank<T>();
  if (typeof track.expression === 'string') p.expression = track.expression;
  if (!isKeyed(track)) {
    p.rest = { v: track.k };
    return p;
  }
  if (track.authored) p.authored = structuredClone(track.authored);
  if (track.unbaked) {
    p.unbaked = structuredClone(track.unbaked);
    p.pending = unbakedRuns(track);
  }
  const keys = structuredClone(track.keys);
  const b = track.baked;
  if (!b) {
    p.keys = keys;
    return p;
  }
  p.every = b.everyFrame;
  p.smooth = b.smooth;
  if (!restorable(track)) {
    p.keys = keys;
    p.opaque = structuredClone(b);
    return p;
  }
  const lo = keys.findIndex((k) => k.t === b.from), hi = keys.findIndex((k) => k.t === b.to);
  release(p, keys, lo, 'out', ctx);
  if (hi !== lo) release(p, keys, hi, 'in', ctx);
  const start = keys[lo] as Keyframe<T>, end = keys[hi] as Keyframe<T>;
  let mid: Keyframe<T>[];
  if (b.source) {
    mid = structuredClone(b.source.keys) as Keyframe<T>[];
    p.runs = structuredClone(b.source.runs);
  } else {
    const run: BakeRun = { kind: b.kind, from: b.from, to: b.to };
    if (b.settled) run.settled = b.settled;
    if (track.authored) run.authored = structuredClone(track.authored);
    p.runs = [run];
    const au = track.authored;
    const v0 = (au?.kind === 'spring' ? au.from : start.v) as T, v1 = (au?.kind === 'spring' ? au.to : end.v) as T;
    if (hi === lo) mid = [{ t: b.from, v: v1 }];
    else mid = [{ t: b.from, v: v0, easeOut: linearOut(ctx) }, { t: b.to, v: v1, easeIn: linearIn(ctx) }];
  }
  // the outer sides belong to the neighbours: they are whatever the track says now
  const head = mid[0] as Keyframe<T>, tail = mid[mid.length - 1] as Keyframe<T>;
  delete head.easeIn;
  delete head.ti;
  if (start.easeIn) head.easeIn = start.easeIn;
  if (start.ti) head.ti = start.ti;
  delete tail.easeOut;
  delete tail.to;
  delete tail.hold;
  if (end.easeOut && hi !== lo) tail.easeOut = end.easeOut;
  if (end.to) tail.to = end.to;
  if (end.hold) tail.hold = true;
  const lit = p.literal.get(start), litEnd = p.literal.get(end);
  if (lit?.in) setLiteral(p, head, { in: lit.in });
  if (litEnd?.out) setLiteral(p, tail, { out: litEnd.out });
  p.keys = [...keys.slice(0, lo), ...mid, ...keys.slice(hi + 1)];
  return p;
}

function bakeRecord<T>(p: Plan<T>, ctx: KeyContext): BakeInfo | undefined {
  const first = p.runs[0];
  if (!first) return p.opaque;
  if (p.opaque) note('info', 'UNBAKE_NO_PROVENANCE', ctx, `one bake record per track: the new bake takes the place of the ${p.opaque.kind} record on frames ${p.opaque.from} to ${p.opaque.to}, whose keys stay`);
  const last = p.runs[p.runs.length - 1] as BakeRun;
  const info: BakeInfo = { kind: first.kind, from: first.from, to: last.to, everyFrame: first.every ?? p.every, smooth: first.smooth ?? p.smooth };
  if (last.settled) info.settled = last.settled;
  const inside = (k: Keyframe<T>): boolean => k.t >= info.from && k.t <= info.to;
  // a morph is authored 'morph' after this returns (api.ts), so a baked SHAPE segment cannot lean on the track's `authored`
  const plain = p.runs.length === 1 && p.keys.filter(inside).length <= 2 && hasSampler(first.authored) && ctx.info.kind !== 'shape';
  if (plain) return info;
  // the anchors as they would stand with no bake at all, literal numbers sealed in
  const sealed = p.keys.map((k) => ({ ...k }));
  const literal = new Map<Keyframe<T>, Literal>();
  p.keys.forEach((k, j) => {
    const lit = p.literal.get(k);
    if (lit) literal.set(sealed[j] as Keyframe<T>, lit);
  });
  sealLiterals(sealed, literal, ctx);
  const keys = structuredClone(sealed.filter(inside)) as Keyframe<unknown>[];
  // a block with handles behind it is recompiled; one without is the only copy of literal numbers
  keys.forEach((k, j) => {
    if ((j === 0 || k.easeIn) && (j === keys.length - 1 || k.easeOut)) delete k.ae;
  });
  // one run's spacing that differs from the record's has to be written down, and then every run says its own
  const spaced = p.runs.some((run) => run.every !== undefined || run.smooth !== undefined);
  info.source = { keys, runs: structuredClone(spaced ? p.runs.map((run) => ({ ...run, every: run.every ?? p.every, smooth: run.smooth ?? p.smooth })) : p.runs) };
  return info;
}

/**
 * What an unbake left, as it stands now. Untouched, the record as it was: nothing about a track nobody wrote moves. With a run gone,
 * or with `authored` now saying something else, the record lists its runs, each with its own ease.
 */
function unbakedRecord<T>(p: Plan<T>, authored: Authored | undefined): BakeInfo | undefined {
  const first = p.pending[0], was = p.unbaked;
  if (!first || !was) return undefined;
  const last = p.pending[p.pending.length - 1] as BakeRun;
  if (was.source === undefined ? same(authored, first.authored) : was.source.runs.length === p.pending.length) return was;
  const info: BakeInfo = { kind: first.kind, from: first.from, to: last.to, everyFrame: was.everyFrame, smooth: was.smooth };
  if (last.settled) info.settled = last.settled;
  const inside = (k: Keyframe<T>): boolean => k.t >= info.from && k.t <= info.to;
  info.source = { keys: structuredClone(p.keys.filter(inside)) as Keyframe<unknown>[], runs: structuredClone(p.pending) };
  return info;
}

/**
 * The speed AE reads on an auto-Bezier key, in the speed units of the track (measured p17 f_auto on OneD, ThreeD, spatial, COLOR
 * and SHAPE): the two segments' average speeds weighted by their durations. On a plain value that is the Catmull-Rom slope
 * (next - prev) / dt; on spatial and COLOR the two lengths add up, so it is not the chord's speed; SHAPE reads 1. An end key has one
 * segment, and `before` or `after` is the key itself.
 */
function slope<T>(before: Keyframe<T>, key: Keyframe<T>, after: Keyframe<T>, ctx: KeyContext): AeEase[] {
  const kind = ctx.info.kind === 'hold' ? 'oneD' : ctx.info.kind;
  const a = { from: before.v, to: key.v, dur: (key.t - before.t) / ctx.fps };
  const b = { from: key.v, to: after.v, dur: (after.t - key.t) / ctx.fps };
  const dur = a.dur + b.dur;
  const out: AeEase[] = [];
  for (let k = 0; k < Math.max(1, ctx.info.arity); k += 1) {
    const speed = dur > 0 ? (averageSpeed(a, kind, k) * a.dur + averageSpeed(b, kind, k) * b.dur) / dur : 0;
    out.push({ speed, influence: DEFAULT_INFLUENCE });
  }
  return out;
}

/**
 * A sample past the range After Effects accepts stops at it. Here and not after the fact: a smooth bake seals its speeds from these
 * values, and AE derives an auto-Bezier key's speed from the values it holds, so a speed read off the unclamped sample never comes back.
 */
function clampSample<T>(v: T, range: [number, number] | undefined, moved: { n: number }): T {
  if (range === undefined) return v;
  const [lo, hi] = range;
  const clamp = (x: number): number => (x < lo ? lo : x > hi ? hi : x);
  if (typeof v === 'number') {
    const c = clamp(v);
    if (c !== v) moved.n += 1;
    return c as T;
  }
  if (Array.isArray(v) && v.every((x) => typeof x === 'number')) {
    const c = (v as number[]).map(clamp);
    if (c.some((x, i) => x !== (v as number[])[i])) moved.n += 1;
    return c as T;
  }
  return v;
}

function denseRun<T>(anchors: Keyframe<T>[], run: BakeRun, p: Plan<T>, outer: { before: boolean; after: boolean }, ctx: KeyContext): Keyframe<T>[] {
  const a = anchors[0] as Keyframe<T>, b = anchors[anchors.length - 1] as Keyframe<T>;
  if (a === b) return [a];
  const every = run.every ?? p.every;
  const smooth = run.smooth ?? p.smooth;
  const sample = samplerOf(run, anchors, ctx);
  const dense: Keyframe<T>[] = [a];
  const moved = { n: 0 };
  for (let f = a.t + every; f < b.t; f += every) dense.push({ t: f, v: clampSample(roundValue(sample(f)), ctx.range, moved), easeIn: linearIn(ctx), easeOut: linearOut(ctx) });
  dense.push(b);
  if (moved.n > 0) note('info', 'BAKE_VALUE_CLAMPED', ctx, `${moved.n} baked key(s) of this ${run.kind} overshoot the AE range [${ctx.range?.join(', ')}] and were clamped to it`, { moved: moved.n, range: ctx.range });
  // only now: the sampler reads these two. Their inner side is the run's, the outer one stays as it was
  if (a.ae) {
    if (!a.easeIn && a.ae.interpIn === 'BEZIER') setLiteral(p, a, { in: a.ae.easeIn });
    delete a.ae;
  }
  if (b.ae) {
    if (!b.easeOut && b.ae.interpOut === 'BEZIER') setLiteral(p, b, { out: b.ae.easeOut });
    if (b.ae.interpOut === 'HOLD') b.hold = true;
    delete b.ae;
  }
  a.easeOut = linearOut(ctx);
  b.easeIn = linearIn(ctx);
  delete a.hold;
  delete a.to;
  delete b.ti;
  if (smooth) {
    const m = dense.length;
    dense.forEach((key, q) => {
      const speeds = slope(dense[Math.max(q - 1, 0)] as Keyframe<T>, key, dense[Math.min(q + 1, m - 1)] as Keyframe<T>, ctx);
      // auto-bezier makes a key continuous, one speed through both sides (p04): a side that faces a neighbour's segment is the
      // neighbour's, so the end of a run stays plain unless nothing is there. The side past the track's first or last key reads
      // speed 0, not the slope (measured p17 f_auto).
      const inner = q > 0 && q < m - 1;
      const lit: Literal = {};
      const none = speeds.map((e) => ({ ...e, speed: 0 }));
      if (inner || q === m - 1 || !outer.before) {
        lit.in = q === 0 ? none : speeds;
        delete key.easeIn;
      }
      if (inner || q === 0 || !outer.after) {
        lit.out = q === m - 1 ? none : speeds;
        delete key.easeOut;
      }
      if (lit.in && lit.out) lit.auto = true;
      setLiteral(p, key, lit);
    });
  }
  return dense;
}

function expand<T>(p: Plan<T>, ctx: KeyContext): Keyframe<T>[] {
  const out: Keyframe<T>[] = [];
  const push = (key: Keyframe<T>): void => {
    if (out[out.length - 1] !== key) out.push(key);
  };
  const keys = p.keys;
  let k = 0;
  for (const run of p.runs) {
    while ((keys[k] as Keyframe<T>).t < run.from) push(keys[k++] as Keyframe<T>);
    const start = k;
    while ((keys[k] as Keyframe<T>).t < run.to) k += 1;
    const outer = { before: start > 0, after: k < keys.length - 1 };
    for (const key of denseRun(keys.slice(start, k + 1), run, p, outer, ctx)) push(key);
  }
  for (; k < keys.length; k += 1) push(keys[k] as Keyframe<T>);
  return out;
}

/** Writes the ae block of every key with a literal side. The rest of the block is what the compile would write (P2-10). */
function sealLiterals<T>(keys: Keyframe<T>[], literal: Map<Keyframe<T>, Literal>, ctx: KeyContext): void {
  if (literal.size === 0) return;
  const compiled = {
    keys: keys.map((k) => {
      const c: Keyframe<unknown> = { ...k };
      delete c.ae;
      return c;
    }),
  };
  compileTrack(compiled, ctx.info, ctx.fps);
  keys.forEach((key, j) => {
    const lit = literal.get(key);
    if (!lit) return;
    const ae = (compiled.keys[j] as Keyframe<unknown>).ae;
    if (!ae) return;
    if (lit.out) {
      ae.easeOut = lit.out;
      ae.interpOut = 'BEZIER';
      delete key.easeOut;
    }
    if (lit.in) {
      ae.easeIn = lit.in;
      ae.interpIn = 'BEZIER';
      delete key.easeIn;
    }
    // the compile's own rule (6.5 step 6): one eased side makes the other BEZIER too
    if (ae.interpIn === 'LINEAR') ae.interpIn = 'BEZIER';
    if (ae.interpOut === 'LINEAR') ae.interpOut = 'BEZIER';
    ae.temporalContinuous = lit.auto === true;
    ae.temporalAutoBezier = lit.auto === true;
    key.ae = ae;
  });
}

/** A segment nothing shaped is linear (P2-10). */
function fillLinear<T>(keys: Keyframe<T>[], ctx: KeyContext): void {
  for (let j = 0; j + 1 < keys.length; j += 1) {
    const a = keys[j] as Keyframe<T>, b = keys[j + 1] as Keyframe<T>;
    if (a.hold || a.ae || b.ae || a.easeOut || b.easeIn) continue;
    a.easeOut = linearOut(ctx);
    b.easeIn = linearIn(ctx);
  }
}

function encode<T>(p: Plan<T>, ctx: KeyContext): KeyedTrack<T> {
  const holdOnly = ctx.info.kind === 'hold';
  if (!holdOnly) fillLinear(p.keys, ctx);
  const baked = bakeRecord(p, ctx);
  const keys = expand(p, ctx);
  if (holdOnly) {
    for (const k of keys) {
      k.hold = true;
      delete k.easeIn;
      delete k.easeOut;
    }
  } else {
    sealLiterals(keys, p.literal, ctx);
  }
  const out: KeyedTrack<T> = { keys };
  const authored = p.runs[0]?.authored ?? p.authored;
  if (authored) out.authored = authored;
  if (baked) out.baked = baked;
  const unbaked = unbakedRecord(p, authored);
  if (unbaked) out.unbaked = unbaked;
  if (p.expression !== undefined) out.expression = p.expression;
  return out;
}

/** A script wrote it (rule of the seam: every track write sets owner 'motion'). */
function written<T>(p: Plan<T>, ctx: KeyContext): KeyedTrack<T> {
  return { ...encode(p, ctx), owner: 'motion' };
}

/** Nothing was asked of this track, its keys only changed form: the owner stays. */
function reformed<T>(p: Plan<T>, track: KeyedTrack<T>, ctx: KeyContext): KeyedTrack<T> {
  const out = encode(p, ctx);
  if (track.owner) out.owner = track.owner;
  return out;
}

function edit<T>(track: Animated<T>, ctx: KeyContext, fn: (p: Plan<T>) => void): KeyedTrack<T> {
  const p = decode(track, ctx);
  fn(p);
  return written(p, ctx);
}

/** A verb's `every` and `smooth` reach the runs it adds and no others (L-16), which is how a track comes to hold two spacings. */
function addRun<T>(p: Plan<T>, run: BakeRun, ctx?: KeyContext): void {
  const spacing = ctx?.spacing;
  if (spacing) {
    if (spacing.every !== undefined) run.every = spacing.every;
    if (spacing.smooth !== undefined) run.smooth = spacing.smooth;
    spacing.used = true;
  }
  p.runs.push(run);
  p.runs.sort((x, y) => x.from - y.from);
}

// ---------------------------------------------------------------------------------------------------------------- edits

function anchorAt<T>(p: Plan<T>, t: number): Keyframe<T> | undefined {
  return p.keys.find((k) => k.t === t);
}

/** Writes a run out as plain keys: part of it is about to go, and what stays must not change (P2-5: "the rest stay"). */
function flatten<T>(p: Plan<T>, run: BakeRun, ctx: KeyContext): void {
  const start = p.keys.findIndex((k) => k.t === run.from), end = p.keys.findIndex((k) => k.t === run.to);
  const dense = denseRun(p.keys.slice(start, end + 1), { ...run, smooth: false }, p, { before: true, after: true }, ctx);
  p.keys.splice(start, end - start + 1, ...dense);
  p.runs.splice(p.runs.indexOf(run), 1);
  note('info', 'UNBAKE_NO_PROVENANCE', ctx, `a key write crossed the ${run.kind} bake at frames ${run.from} to ${run.to}: its keys stay, and unbake can no longer restore them`, { from: run.from, to: run.to });
}

/** Keys inside [lo, hi] go, `fresh` takes their place, and the segments that were cut keep their handles on both new pieces. */
function replaceRange<T>(p: Plan<T>, lo: number, hi: number, fresh: Keyframe<T>[], ctx: KeyContext, retune = false): void {
  const head = fresh[0] as Keyframe<T>, tail = fresh[fresh.length - 1] as Keyframe<T>;
  if (p.opaque && p.opaque.from <= hi && p.opaque.to >= lo) {
    note('info', 'UNBAKE_NO_PROVENANCE', ctx, `a key write crossed the ${p.opaque.kind} bake at frames ${p.opaque.from} to ${p.opaque.to}: its record is gone`, { from: p.opaque.from, to: p.opaque.to });
    delete p.opaque;
    delete p.authored;
  }
  for (const run of [...p.runs]) {
    if (run.from > hi || run.to < lo) continue;
    // starting on the frame a run ends, at the value it ends with, changes nothing about the run
    if (run.to === lo && run.from < lo && same(anchorAt(p, lo)?.v, head.v)) continue;
    if (run.from === hi && run.to > hi && same(anchorAt(p, hi)?.v, tail.v)) continue;
    flatten(p, run, ctx);
    if (p.runs.length === 0) delete p.authored;
  }
  // a run unbake left has only its end keys here, so nothing is written out: a write that crosses it replaces it, and says so
  for (const run of [...p.pending]) {
    if (run.from > hi || run.to < lo) continue;
    if (run.to === lo && run.from < lo && same(anchorAt(p, lo)?.v, head.v)) continue;
    if (run.from === hi && run.to > hi && same(anchorAt(p, hi)?.v, tail.v)) continue;
    p.pending.splice(p.pending.indexOf(run), 1);
    // a spring over the run it was tuned from is the re-tune of 5.2 step 4: the run is replaced, and nothing is lost
    if (retune && run.kind === 'spring' && run.from === lo) note('info', 'UNBAKE_NO_PROVENANCE', ctx, `the spring at frame ${lo} replaced the unbaked spring on frames ${run.from} to ${run.to}`, { from: run.from, to: run.to, replaced: true });
    else note('warn', 'UNBAKE_NO_PROVENANCE', ctx, `a key write crossed the unbaked ${run.kind} on frames ${run.from} to ${run.to}: nothing can bake it back, and its keys are what this write left`, { from: run.from, to: run.to });
    if (p.pending.length === 0 && p.runs.length === 0) delete p.authored;
  }
  const keys = p.keys;
  let first = keys.findIndex((k) => k.t >= lo);
  if (first < 0) first = keys.length;
  let last = first;
  while (last < keys.length && (keys[last] as Keyframe<T>).t <= hi) last += 1;
  const prev = keys[first - 1], next = keys[last];
  const removed = keys.slice(first, last);
  const before = prev && (removed[0] ?? next) ? segmentOf(prev, (removed[0] ?? next) as Keyframe<T>, ctx) : undefined;
  const after = next && (removed[removed.length - 1] ?? prev) ? segmentOf((removed[removed.length - 1] ?? prev) as Keyframe<T>, next, ctx) : undefined;
  if (prev) release(p, keys, first - 1, 'out', ctx);
  if (next) release(p, keys, last, 'in', ctx);
  if (prev && before) {
    if (before.out) prev.easeOut = before.out;
    if (before.in && !head.easeIn) head.easeIn = structuredClone(before.in);
  }
  if (next && after) {
    if (after.in) next.easeIn = after.in;
    if (after.hold) tail.hold = true;
    else if (after.out && !tail.easeOut && !tail.hold) tail.easeOut = structuredClone(after.out);
  }
  const replaced = removed[0], ending = removed[removed.length - 1];
  if (replaced?.ti) head.ti = replaced.ti;
  if (ending?.to) tail.to = ending.to;
  keys.splice(first, last - first, ...fresh);
}

/** `authored` is the ease of the whole track, so it stays only while one ease covers it (P2-10). */
function cover<T>(p: Plan<T>, authored: Authored | undefined, firstWrite: boolean): void {
  if (p.runs.length || p.pending.length) return;
  if (firstWrite && authored) p.authored = authored;
  else if (!same(p.authored, authored)) delete p.authored;
}

function reportSpring(run: BakeRun, unverified: string | undefined, ctx: KeyContext): void {
  const data = { from: run.from, to: run.to, settled: run.settled };
  if (run.settled === 'threshold') note('info', 'SPRING_SETTLED', ctx, `spring baked from frame ${run.from} to ${run.to}: it settled`, data);
  else note('info', 'SPRING_CLIPPED', ctx, `spring baked from frame ${run.from} to ${run.to}: stopped by ${run.settled === 'clipped' ? 'its end' : 'the comp end'} before it settled, and the last key snaps to the target`, data);
  if (unverified !== undefined) note('warn', 'SPRING_PRESET_UNVERIFIED', ctx, unverified);
}

/** A spring ease on a segment: it runs from a toward b and stops at b at the latest (P2-23). */
function springSegment<T>(p: Plan<T>, a: Keyframe<T>, b: Keyframe<T>, r: Extract<ResolvedEase, { mode: 'spring' }>, ctx: KeyContext): void {
  a.easeOut = linearOut(ctx);
  b.easeIn = linearIn(ctx);
  const span = b.t - a.t;
  const limit = Math.min(span, Math.max(0, ctx.compEnd - a.t));
  if (same(a.v, b.v) || limit < 1) return;
  const s = { mass: r.mass, stiffness: r.stiffness, damping: r.damping, velocity: r.velocity, from: a.v, to: b.v };
  const settle = springSettle(springParams(s), ctx.fps, limit);
  const stop = a.t + settle.frame;
  const settled = settle.settled === 'threshold' ? 'threshold' : limit === span ? 'clipped' : 'compEnd';
  if (stop < b.t) {
    const end: Keyframe<T> = { t: stop, v: b.v, easeIn: linearIn(ctx), easeOut: linearOut(ctx) };
    p.keys.splice(p.keys.indexOf(b), 0, end);
  }
  const authored: Spring = { kind: 'spring', ...s, at: a.t, settleFrame: stop };
  if (settled === 'clipped') authored.clipped = true;
  const run: BakeRun = { kind: 'spring', from: a.t, to: stop, settled, authored };
  addRun(p, run, ctx);
  reportSpring(run, r.unverified, ctx);
}

/** Writes one ease on the segment a to b, the two consecutive anchors. */
function shape<T>(p: Plan<T>, a: Keyframe<T>, b: Keyframe<T>, r: ResolvedEase, ctx: KeyContext): void {
  delete a.hold;
  switch (r.mode) {
    case 'linear':
      a.easeOut = linearOut(ctx);
      b.easeIn = linearIn(ctx);
      return;
    case 'hold':
      a.hold = true;
      delete a.easeOut;
      delete b.easeIn;
      return;
    case 'cubic':
      a.easeOut = storedHandle(r.out, ctx);
      b.easeIn = storedHandle(r.in, ctx);
      return;
    case 'ae':
      delete a.easeOut;
      delete b.easeIn;
      setLiteral(p, a, { out: literalSide(r.out, ctx, a.v, b.v) });
      setLiteral(p, b, { in: literalSide(r.in, ctx, a.v, b.v) });
      return;
    case 'bake': {
      a.easeOut = linearOut(ctx);
      b.easeIn = linearIn(ctx);
      addRun(p, { kind: r.kind, from: a.t, to: b.t, authored: r.authored }, ctx);
      note('info', 'EASE_BAKED', ctx, `${r.kind} ease baked to LINEAR keys from frame ${a.t} to ${b.t}: no single cubic holds it`, { kind: r.kind, from: a.t, to: b.t });
      return;
    }
    case 'spring':
      springSegment(p, a, b, r, ctx);
      return;
  }
}

function authoredOf(r: ResolvedEase): Authored | undefined {
  return r.mode === 'cubic' || r.mode === 'ae' || r.mode === 'bake' ? r.authored : undefined;
}

function ignored(e: Ease | undefined, why: string, ctx: KeyContext): void {
  if (e !== undefined) note('warn', 'MOTION_EASE_IGNORED', ctx, `${e.kind} ease ignored: ${why}`);
}

// ----------------------------------------------------------------------------------------------------------- the verbs

/** handle.keys(): replaces the whole track. `fallback` is KeyOpts.ease, for requests that carry none. */
export function keysFromList<T>(requests: KeyRequest<T>[], fallback: Ease | undefined, ctx: KeyContext): Animated<T> {
  if (requests.length === 0) throw new MotionError('IR_KEY_ORDER', `${ctx.layerId}${ctx.pointer}: keys() needs at least one key`);
  requests.forEach((r, j) => {
    integerFrame(r.t, 'keys()');
    const previous = requests[j - 1];
    if (previous && !(r.t > previous.t)) throw new MotionError('IR_KEY_ORDER', `${ctx.layerId}${ctx.pointer}: key ${j} at frame ${r.t} does not follow key ${j - 1} at frame ${previous.t}; keys are never sorted for you, and two keys never share a frame`);
  });
  const p = blank<T>();
  p.keys = requests.map((r) => ({ t: r.t, v: r.v }));
  const n = requests.length;
  const lastEase = (requests[n - 1] as KeyRequest<T>).ease;
  if (lastEase !== undefined) ignored(lastEase, 'it shapes the segment leaving a key, and the last key has none', ctx);
  else if (n === 1) ignored(fallback, 'one key has no segment', ctx);
  if (ctx.info.kind === 'hold') {
    for (const r of requests) {
      const e = r.ease ?? fallback;
      if (e?.kind !== 'hold') ignored(e, 'this property takes hold keys only', ctx);
    }
    return written(p, ctx);
  }
  const resolved = requests.slice(0, n - 1).map((r) => resolveEase(r.ease ?? fallback));
  const anchors = p.keys.slice();
  resolved.forEach((r, j) => shape(p, anchors[j] as Keyframe<T>, anchors[j + 1] as Keyframe<T>, r, ctx));
  const one = resolved[0] ? authoredOf(resolved[0]) : undefined;
  if (one && resolved.every((r) => same(authoredOf(r), one))) p.authored = one;
  return written(p, ctx);
}

/** .from(a).to(b, { at, dur, ease }): removes the keys inside [at, at + dur], writes the two keys of the segment. */
export function insertSegment<T>(track: Animated<T>, from: T, to: T, at: number, dur: number, e: Ease | undefined, ctx: KeyContext): Animated<T> {
  integerFrame(at, 'to()');
  integerFrame(at + dur, 'to()');
  if (!(dur > 0)) throw new MotionError('MOTION_DUR_REQUIRED', `${ctx.layerId}${ctx.pointer}: dur ${dur} would put two keys on frame ${at}; use hold() for a step`);
  const r = resolveEase(e);
  if (r.mode === 'spring') return springTrack(track, { ...r, from, to, at, dur, clip: true }, ctx).track;
  return edit(track, ctx, (p) => {
    const firstWrite = p.rest !== undefined;
    const a: Keyframe<T> = { t: at, v: from }, b: Keyframe<T> = { t: at + dur, v: to };
    replaceRange(p, at, at + dur, [a, b], ctx);
    if (ctx.info.kind === 'hold') ignored(e?.kind === 'hold' ? undefined : e, 'this property takes hold keys only', ctx);
    else shape(p, a, b, r, ctx);
    cover(p, authoredOf(r), firstWrite);
  });
}

/** .to(v, { at }) with no dur: one key at `at`; `e` shapes the segment that arrives at it (P2-5). */
export function insertKey<T>(track: Animated<T>, at: number, v: T, e: Ease | undefined, ctx: KeyContext): Animated<T> {
  integerFrame(at, 'to()');
  const r = resolveEase(e);
  if (r.mode === 'spring') return springTrack(track, { ...r, from: valueAt(track, at, ctx), to: v, at, clip: false }, ctx).track;
  return edit(track, ctx, (p) => {
    const firstWrite = p.rest !== undefined;
    if (p.rest && at > 0) p.keys.push({ t: 0, v: p.rest.v });
    const key: Keyframe<T> = { t: at, v };
    replaceRange(p, at, at, [key], ctx);
    const prev = p.keys[p.keys.indexOf(key) - 1];
    if (ctx.info.kind === 'hold') ignored(e?.kind === 'hold' ? undefined : e, 'this property takes hold keys only', ctx);
    else if (!prev) ignored(e, 'no segment arrives at this key', ctx);
    else if (e !== undefined || !prev.hold) shape(p, prev, key, r, ctx);
    cover(p, authoredOf(r), firstWrite);
  });
}

/** .hold(frame, v) (P2-5). */
export function insertHold<T>(track: Animated<T>, frame: number, v: T, ctx: KeyContext): Animated<T> {
  integerFrame(frame, 'hold()');
  return edit(track, ctx, (p) => {
    if (p.rest) {
      if (frame > 0 && !same(p.rest.v, v)) p.keys.push({ t: 0, v: p.rest.v, hold: true });
      p.keys.push({ t: frame, v, hold: true });
      return;
    }
    replaceRange(p, frame, frame, [{ t: frame, v, hold: true }], ctx);
    cover(p, undefined, false);
  });
}

/** handle.spring() and a spring ease: the settle rule of 7.3, dense LINEAR keys, BakeInfo, Authored. */
export function springTrack<T>(track: Animated<T>, call: ResolvedSpring<T>, ctx: KeyContext): SpringResult<T> {
  const { from, to, at, dur, clip, mass, stiffness, damping, velocity, unverified } = call;
  integerFrame(at, 'spring()');
  if (dur !== undefined && !clip) throw new MotionError('MOTION_SPRING_DUR', `${ctx.layerId}${ctx.pointer}: spring() ran with dur ${dur}, which cuts it short: pass clip: true, or leave dur out to run it to the settle frame`);
  if (dur !== undefined && !(Number.isInteger(dur) && dur > 0)) throw new MotionError('MOTION_SPRING_DUR', `${ctx.layerId}${ctx.pointer}: spring() dur ${dur} is not a positive whole number of frames`);
  resolveEase({ kind: 'spring', mass, stiffness, damping, velocity }); // the same checks as the ease form
  const room = Math.max(0, ctx.compEnd - at);
  const limit = dur === undefined ? room : Math.min(dur, room);
  const s = { mass, stiffness, damping, velocity, from, to };
  const settle = springSettle(springParams(s), ctx.fps, limit);
  const stop = at + settle.frame;
  const settled = settle.settled === 'threshold' ? 'threshold' : dur !== undefined && limit === dur ? 'clipped' : 'compEnd';
  const authored: Spring = { kind: 'spring', ...s, at, settleFrame: stop };
  if (settled === 'clipped') authored.clipped = true;
  const run: BakeRun = { kind: 'spring', from: at, to: stop, settled, authored };
  const out = edit(track, ctx, (p) => {
    const fresh: Keyframe<T>[] = stop === at ? [{ t: at, v: to, hold: true }] : [{ t: at, v: from }, { t: stop, v: to }];
    replaceRange(p, at, Math.max(stop, at + (dur ?? 0)), fresh, ctx, true);
    addRun(p, run, ctx);
  });
  reportSpring(run, unverified, ctx);
  if (same(from, to) && velocity !== 0) note('info', 'SPRING_SETTLED', ctx, `spring from equals to at frame ${at}: one hold key, and the velocity ${velocity} is ignored (7.3)`);
  return { track: out, settle: stop };
}

/** handle.bake(): samples the current keys per frame (or every second frame with auto-bezier handles). */
export function bakeTrack<T>(track: Animated<T>, o: BakeOptions, ctx: KeyContext): Animated<T> {
  if (!isKeyed(track) || track.keys.length < 2 || ctx.info.kind === 'hold') return track;
  return edit(track, ctx, (p) => {
    p.every = o.every ?? 1;
    p.smooth = o.smooth ?? false;
    // this one spaces the whole track, and what an unbake left is on it
    for (const run of p.runs) {
      delete run.every;
      delete run.smooth;
    }
    for (const run of p.pending) addRun(p, run);
    p.pending = [];
    delete p.unbaked;
    const covered = (a: number, b: number): boolean => p.runs.some((run) => run.from <= a && run.to >= b);
    // the stretches no run covers, cut at holds: a sample cannot hold a step
    let start: number | undefined;
    p.keys.forEach((a, j) => {
      const b = p.keys[j + 1];
      const gap = b !== undefined && !a.hold && a.ae?.interpOut !== 'HOLD' && !covered(a.t, b.t);
      if (gap && start === undefined) start = a.t;
      if (!gap && start !== undefined) {
        addRun(p, { kind: 'manual', from: start, to: a.t });
        start = undefined;
      }
    });
    if (p.runs.length) note('info', 'EASE_BAKED', ctx, `baked to ${p.smooth ? 'auto-bezier' : 'LINEAR'} keys every ${p.every === 1 ? 'frame' : 'second frame'}`, { every: p.every, smooth: p.smooth });
  });
}

// ------------------------------------------------------------------------------------------ whole-track forms for bake.ts

/** unbake of one track (P2-24), or null when nothing here can rebuild it. A track still holding an earlier unbake adds this one's runs. */
export function unbakeTrack<T>(track: KeyedTrack<T>, ctx: KeyContext): KeyedTrack<T> | null {
  if (!restorable(track)) return null;
  const p = decode(track, ctx);
  if (p.unbaked === undefined) {
    const out = reformed({ ...p, runs: [] }, track, ctx);
    out.unbaked = structuredClone(track.baked as BakeInfo);
    return out;
  }
  const runs = [...p.pending, ...p.runs].sort((x, y) => x.from - y.from);
  return reformed({ ...p, runs: [], pending: runs, unbaked: { ...p.unbaked, source: { keys: [], runs: [] } } }, track, ctx);
}

/**
 * A spring that settled, with parameters that now run past its last key, runs on to its own settle frame (L-31): sampled inside the
 * old window a softer spring stops mid swing and snaps, with the record still saying it settled. The end key moves, up to the frame
 * before the next key; one that is the next run's first key stays. A stiffer spring only gains a flat tail, and a run a `dur` or the
 * comp's end cut stays cut, so neither moves anything.
 */
function runToSettle<T>(p: Plan<T>, runs: BakeRun[], ctx: KeyContext): void {
  for (const run of runs) {
    const au = run.authored;
    if (run.kind !== 'spring' || run.settled !== 'threshold' || au?.kind !== 'spring') continue;
    const j = p.keys.findIndex((k) => k.t === run.to);
    const end = p.keys[j], next = p.keys[j + 1];
    if (end === undefined) continue;
    const shared = p.runs.some((r) => r.from === run.to);
    const room = (shared ? run.to : next !== undefined ? next.t - 1 : Math.max(ctx.compEnd, run.to)) - au.at;
    const params = springParams({ ...au, from: au.from as T, to: au.to as T });
    const settle = springSettle(params, ctx.fps, room);
    if (settle.settled === 'threshold' && au.at + settle.frame <= run.to) continue;
    // the settle rule counts three frames, so a lower rate can run out of room a frame or two short with the spring already on its target:
    // nothing snaps there, and it is the same spring (comp.fps then bake)
    if (settle.settled !== 'threshold' && onTarget(params, (run.to - au.at) / ctx.fps)) continue;
    const stop = settle.settled === 'threshold' ? au.at + settle.frame : au.at + room;
    if (stop > run.to) {
      release(p, p.keys, j, 'out', ctx);
      if (next) release(p, p.keys, j + 1, 'in', ctx);
      end.t = stop;
      run.to = stop;
      au.settleFrame = stop;
    }
    if (settle.settled !== 'threshold') {
      run.settled = next !== undefined ? 'clipped' : 'compEnd';
      if (next !== undefined) au.clipped = true;
      note('warn', 'SPRING_CLIPPED', ctx, `this spring's parameters run past frame ${stop}, where ${next === undefined ? 'the comp ends' : `the key at frame ${next.t} stops it`}: the last key snaps to the target there. Move that key, or stiffen the spring`, { from: run.from, to: run.to, settled: run.settled });
    } else {
      reportSpring(run, undefined, ctx);
    }
  }
}

/** bake of one track: what unbake took off, or what `authored` says when nothing was taken off. null: nothing to bake. */
export function rebakeTrack<T>(track: KeyedTrack<T>, ctx: KeyContext): KeyedTrack<T> | null {
  const was = track.unbaked;
  if (track.baked && !was) return null;
  const p = decode(track, ctx);
  const au = track.authored;
  if (was) {
    if (track.baked) {
      // the track has a spacing of its own by now, so a run that wants another says so
      for (const run of p.pending) {
        if (was.everyFrame !== p.every) run.every = was.everyFrame;
        if (was.smooth !== p.smooth) run.smooth = was.smooth;
      }
    } else {
      p.every = was.everyFrame;
      p.smooth = was.smooth;
    }
    const left = p.pending;
    p.runs = [...p.runs, ...left].sort((x, y) => x.from - y.from);
    p.pending = [];
    delete p.unbaked;
    runToSettle(p, left, ctx);
  } else if (au?.kind === 'spring') {
    p.runs = [{ kind: 'spring', from: au.at, to: au.settleFrame, settled: au.clipped ? 'clipped' : 'threshold', authored: au }];
  } else if (hasSampler(au) && au.kind === 'penner') {
    const kind = au.name.endsWith('Elastic') ? 'elastic' : 'bounce';
    p.runs = p.keys.slice(0, -1).filter((a) => !a.hold).map((a) => ({ kind, from: a.t, to: (p.keys[p.keys.indexOf(a) + 1] as Keyframe<T>).t, authored: au }));
  }
  if (p.runs.length === 0) return null;
  // a run must start and end on a key: without them this is not the track the record was taken from
  if (p.runs.some((run) => !anchorAt(p, run.from) || !anchorAt(p, run.to))) return null;
  return reformed(p, track, ctx);
}

function overshoots(h: Handle | undefined): boolean {
  if (!h) return false;
  const ys = Array.isArray(h.y) ? h.y : [h.y];
  return ys.some((y) => y < 0 || y > 1);
}

/**
 * bakeOvershoot of one track (P2-8): every segment `bakes` picks goes dense; the keys keep their handles in the record, so unbake
 * gets them back. null: no segment needs it.
 */
export function bakeSegments<T>(track: KeyedTrack<T>, bakes: (a: Keyframe<T>, b: Keyframe<T>) => boolean, ctx: KeyContext): KeyedTrack<T> | null {
  const p = decode(track, ctx);
  const covered = (a: number, b: number): boolean => p.runs.some((run) => run.from <= a && run.to >= b);
  const fresh: BakeRun[] = [];
  p.keys.forEach((a, j) => {
    const b = p.keys[j + 1];
    if (b && !a.hold && !covered(a.t, b.t) && bakes(a, b)) fresh.push({ kind: 'overshoot', from: a.t, to: b.t });
  });
  if (fresh.length === 0) return null;
  for (const run of fresh) addRun(p, run);
  note('info', 'EASE_BAKED', ctx, `overshoot baked to LINEAR keys on ${fresh.map((run) => `frames ${run.from} to ${run.to}`).join(', ')}: this property cannot hold y outside [0, 1]`, { kind: 'overshoot', runs: fresh.length });
  return reformed(p, track, ctx);
}

/** The P2-8 test on one segment. */
export function segmentOvershoots<T>(a: Keyframe<T>, b: Keyframe<T>): boolean {
  return overshoots(a.easeOut) || overshoots(b.easeIn);
}

// ------------------------------------------------------------------------------------------------- squircle regeneration

export type SquircleRadii = [number, number, number, number];

/** The three parameters of a squircle PathItem (P2-35), as tracks of their own: api.ts keeps them per item during a run. */
export interface SquircleTracks {
  size: Animated<Vec2>;
  radii: Animated<SquircleRadii>;
  smoothing: Animated<number>;
  /** The size the path sits at with no keys: `squirclePath` runs from 0 to w, and the shape grows around the middle of this one. */
  rest: Vec2;
}

/** The KeyContext a parameter track is written with: the verbs above take it, and nothing below AE ever sees these tracks. */
export function squircleContext(ctx: KeyContext, param: 'size' | 'radii' | 'smoothing'): KeyContext {
  const arity = param === 'size' ? 2 : param === 'radii' ? 4 : 1;
  return { ...ctx, info: { kind: arity === 1 ? 'oneD' : 'multiD', arity }, separable: false };
}

/**
 * rect(n).size, .radii and .smoothing on a squircle (P2-35): the path track of the three parameters. Keys sit on the union of
 * their frames, every path comes from squirclePath at that frame's values with the 16 vertices kept, and the parameter that
 * keyed a frame shapes the segment leaving it (size first, then radii, then smoothing). The path stays centred on where it rests (L-42):
 * a parametric rect grows around its position, and a shape that grew from its top left under the same handle name draws somewhere else.
 */
export function squircleTrack(tracks: SquircleTracks, ctx: KeyContext): Animated<BezierPath> {
  const size = squircleContext(ctx, 'size'), radii = squircleContext(ctx, 'radii'), smoothing = squircleContext(ctx, 'smoothing');
  const pathAt = (f: number): BezierPath => {
    const [w, h] = valueAt(tracks.size, f, size);
    const width = Math.max(0, w), height = Math.max(0, h);
    const s = squirclePath(width, height, valueAt(tracks.radii, f, radii), valueAt(tracks.smoothing, f, smoothing), { keepDegenerate: true });
    const dx = (tracks.rest[0] - width) / 2, dy = (tracks.rest[1] - height) / 2;
    return { closed: true, v: dx === 0 && dy === 0 ? s.v : s.v.map((q): Vec2 => [q[0] + dx, q[1] + dy]), i: s.i, o: s.o };
  };
  const params: { track: Animated<unknown>; ctx: KeyContext }[] = [
    { track: tracks.size, ctx: size },
    { track: tracks.radii, ctx: radii },
    { track: tracks.smoothing, ctx: smoothing },
  ];
  const frames = new Set<number>();
  for (const { track } of params) if (isKeyed(track)) for (const k of track.keys) frames.add(k.t);
  if (frames.size === 0) return { k: pathAt(0) };
  note('info', 'SQUIRCLE_REGEN', ctx, 'the squircle was regenerated at every keyed frame of size, radii and smoothing, 16 vertices kept');
  const p = blank<BezierPath>();
  p.keys = [...frames].sort((x, y) => x - y).map((t) => ({ t, v: pathAt(t) }));
  const scalar = (h: Handle): Handle => {
    const c = handleAt(h, 0);
    return { x: c.x, y: c.y };
  };
  for (let j = 0; j + 1 < p.keys.length; j += 1) {
    const a = p.keys[j] as Keyframe<BezierPath>, b = p.keys[j + 1] as Keyframe<BezierPath>;
    for (const { track, ctx: c } of params) {
      if (!isKeyed(track)) continue;
      const q = track.keys.findIndex((k) => k.t === a.t);
      const key = track.keys[q], next = track.keys[q + 1];
      if (!key || !next) continue;
      const s = segmentOf(key, next, c);
      if (s.hold) a.hold = true;
      else if (s.out && s.in) {
        a.easeOut = scalar(s.out);
        b.easeIn = scalar(s.in);
      }
      break;
    }
  }
  return written(p, ctx);
}
