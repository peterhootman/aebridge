// The played tier of `aeb motion verify` (ruling L-39, docs/dev-notes/phase2-contracts.md section 4). Every other tier compares what AE
// stored with numbers from the same build, and AE stores what it is given, so a wrong assumption about units agrees with itself: L-38
// drew a curve 24.7 px off a 78 px move with every tier passing. This one compares what AE plays, read with valueAtTime inside each
// segment, with the curve the IR asks for at that comp time.
//
// So nothing here may come from a speed the build worked out, from `expected`, or from a compiled ae block's speeds, and nothing does:
// the shape of a segment is the IR's normalized handles, and its ends are AE's own key values, so progress is a fraction of what AE
// itself holds and no unit of the build's enters. A literal `ease.ae` has no handles because its speeds are the author's intent: those
// numbers, as the IR holds them and before anything the build divides them by, define the cubic, in the IR's units over the IR's
// delta. An auto-Bezier key has a speed nobody wrote, so its side comes from the key values and the measured rule of L-8. Off the frame
// grid AE's key times come in as well (L-47): AE's segment has its own length, and those times are AE's numbers, not the build's. Only a
// key AE can hold off the grid gets that (L-53).
import type { AeEase, Handle, Keyframe, PlayedReadings } from '../ir/types.ts';
import { handleAt, isDiagonal, segmentDelta, spatialLength } from '../shared/ease.ts';
import type { EaseKind, TrackInfo } from '../shared/index.ts';

/** The handle compileAe actually compiled: x clamped to [0.01, 0.99]. The round trip compares against this, not the authored x (P2-29). */
export function clampHandle(h: Handle): Handle {
  const c = (x: number): number => (x < 0.01 ? 0.01 : x > 0.99 ? 0.99 : x);
  return { x: Array.isArray(h.x) ? h.x.map(c) : c(h.x), y: h.y };
}

interface Point {
  x: number;
  y: number;
}

interface Shape {
  closed?: boolean;
  v: number[][];
  i: number[][];
  o: number[][];
}

/** y of the cubic (0,0) (x1,y1) (x2,y2) (1,1) at x, to 1e-12 of x. x(u) is monotone for x1 and x2 in [0, 1], so bisection always lands. */
export function cubicAt(p1: Point, p2: Point, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bez = (a: number, b: number, u: number): number => {
    const v = 1 - u;
    return 3 * v * v * u * a + 3 * v * u * u * b + u * u * u;
  };
  let lo = 0, hi = 1;
  for (let i = 0; i < 60 && hi - lo > 1e-13; i += 1) {
    const u = (lo + hi) / 2;
    if (bez(p1.x, p2.x, u) < x) lo = u;
    else hi = u;
  }
  return bez(p1.y, p2.y, (lo + hi) / 2);
}

/** Arc lengths along a spatial cubic, which AE moves along at the eased distance: index i is the path at u = i / STEPS. */
const STEPS = 2048;

interface Path {
  p0: number[];
  p1: number[];
  p2: number[];
  p3: number[];
  lengths: Float64Array;
}

function pathPoint(c: Path, u: number): number[] {
  const v = 1 - u;
  return c.p0.map((a, d) => v * v * v * a + 3 * v * v * u * (c.p1[d] ?? 0) + 3 * v * u * u * (c.p2[d] ?? 0) + u * u * u * (c.p3[d] ?? 0));
}

function pathOf(p0: number[], p1: number[], p2: number[], p3: number[]): Path {
  const c: Path = { p0, p1, p2, p3, lengths: new Float64Array(STEPS + 1) };
  let last = p0;
  for (let i = 1; i <= STEPS; i += 1) {
    const p = pathPoint(c, i / STEPS);
    c.lengths[i] = (c.lengths[i - 1] as number) + Math.hypot(...p.map((x, d) => x - (last[d] ?? 0)));
    last = p;
  }
  return c;
}

/** The point at fraction y of the path's length. */
function pointAlong(c: Path, y: number): number[] {
  const total = c.lengths[STEPS] as number;
  const s = y * total;
  if (s <= 0) return pathPoint(c, 0);
  if (s >= total) return pathPoint(c, 1);
  let lo = 0, hi = STEPS;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if ((c.lengths[m] as number) <= s) lo = m;
    else hi = m;
  }
  const a = c.lengths[lo] as number, b = c.lengths[hi] as number;
  return pathPoint(c, (lo + (b > a ? (s - a) / (b - a) : 0)) / STEPS);
}

type Numbers = number | number[] | Shape;

const numbers = (v: unknown): number[] => (typeof v === 'number' ? [v] : Array.isArray(v) ? (v as number[]) : []);
const isShape = (v: unknown): v is Shape => !!v && typeof v === 'object' && Array.isArray((v as Shape).v);

function lerpShape(a: Shape, b: Shape, y: number): Shape {
  const mix = (p: number[][], q: number[][]): number[][] => p.map((pt, j) => pt.map((x, d) => x + ((q[j]?.[d] ?? x) - x) * y));
  return { closed: a.closed === true, v: mix(a.v, b.v), i: mix(a.i, b.i), o: mix(a.o, b.o) };
}

/** Every coordinate of a value in one list, the order `lerpShape` keeps, so two values compare entry by entry. */
export function flatten(v: unknown): number[] {
  if (isShape(v)) return [...v.v.flat(), ...v.i.flat(), ...v.o.flat()];
  return numbers(v);
}

export type PlayedRead = { key: number; at: number; want: number[]; got: number[]; line: number[]; noise: number; kind: EaseKind | 'hold' };

/** Where a layer holds its keys: the comp's rate, and the layer's stretch and its start in comp frames. */
export interface KeyPlace {
  fps: number;
  stretch?: number | undefined;
  startTime?: number | undefined;
}

export interface PlayedInput extends KeyPlace {
  ir: Keyframe<unknown>[];
  got: { t: number; v: unknown }[]; // AE's keys as exported: t in seconds, v AE-native
  readings: PlayedReadings | undefined;
  info: TrackInfo;
  range?: readonly (number | null)[] | null | undefined; // the property's range, in AE's units: AE plays a curve that leaves it at its edge
  timeRule?: number; // how far a key may sit from the IR's time, timeSlack of the layer's stretch
}

type Literalish = { easeIn?: AeEase[]; easeOut?: AeEase[]; temporalAutoBezier?: boolean; roving?: boolean; interpIn?: string; interpOut?: string; tanIn?: number[]; tanOut?: number[] };
const blockOf = (k: Keyframe<unknown> | undefined): Literalish | undefined => k?.ae as Literalish | undefined;

/** A key that holds nothing is not asked to play anything: the same reading of a hold as the handle tier's, from the IR's own fields. */
export function asksHold(a: Keyframe<unknown>): boolean {
  return a.hold === true || (a.easeOut === undefined && a.ae?.interpOut === 'HOLD');
}

/**
 * How far a reading may sit from the curve on a correct build (L-39), coordinate n of a value. Two float32 ulps of the larger end, the
 * unit AE holds key values in (L-4), with a floor for a value at 0. `reach` is how far the segment's handles stand from its ends in shares
 * of its delta, which multiplies the one ulp AE's delta sits from the IR's: L-32's noise, 17 ulps on a settling spring, nothing on a plain
 * ease. A spatial value is walked along its path by AE's own table: 0.013 px off on a short move, and it grows with the path, so it gets
 * 0.02 px and 1e-4 of the length. A path plays in steps of 2^-16 whatever the size of the coordinate, so it gets two of them on top.
 */
export const SPATIAL_SLACK = 0.02;
export const SPATIAL_SHARE = 1e-4;
export const SHAPE_SLACK = 2 ** -15;
/**
 * A key further than this from the IR's time sits off the frame grid, as a stretched layer's do: AE's segment then has its own length, and
 * the readings fall at fractions of that (L-47). Past 1e-9 s, because the channel's digits and a double's own noise stop well short of it.
 */
export const OFF_GRID = 1e-9;
/** The coarsest tick p33 read, 23976 a second: one of them is the grain of a key's time in the layer's own time, whatever the rate (L-47). */
export const KEY_TICK = 1 / 23976;
/** AE's key ticks a second at each comp rate p33 read (L-28). A rate with no row here was never read, so nothing is said about its ticks. */
const KEY_SCALE: ReadonlyMap<number, number> = new Map([[24, 24576], [25, 25600], [30, 30720], [60, 30720], [23.976, 23976], [29.97, 23976], [59.94, 23976]]);

/**
 * Whether AE can hold a key written for `seconds` of comp time anywhere but there (L-53). The key is written at its layer time and AE keeps
 * that as `round(fround(t) * S) / S`, L-28's formula, which moves a time between two ticks and any time past 512 s, where float32 is coarser
 * than half a tick. So a stretch that is not 100 can, a start between ticks can, and a key on a plain layer can only by that formula. A rate
 * p33 did not read keeps L-47's rule, since its ticks are not known.
 */
export function keyCanDrift(seconds: number, place: KeyPlace): boolean {
  const scale = KEY_SCALE.get(place.fps);
  if ((place.stretch ?? 100) !== 100 || scale === undefined) return true;
  const start = (place.startTime ?? 0) / place.fps;
  const moves = (t: number): boolean => Math.abs(Math.round(Math.fround(t) * scale) / scale - t) > OFF_GRID;
  return moves(start) || moves(seconds - start);
}

/**
 * Whether a segment sits off the IR's time, `a` and `b` where the IR puts its ends and `x` and `y` where AE holds them, in seconds. Inside
 * OFF_GRID it is on the grid, past `rule` a key is late, not off the grid, and on a layer that cannot put a key there the key was moved.
 */
export function segmentOffGrid(a: number, b: number, x: number, y: number, rule: number, place: KeyPlace): boolean {
  const off = Math.max(Math.abs(x - a), Math.abs(y - b));
  return off > OFF_GRID && off <= rule && (keyCanDrift(a, place) || keyCanDrift(b, place));
}

/** The points of a segment the exporter reads, and how many rows it keeps on a track: `AEB.X.PLAYED_AT` and `AEB.X.PLAYED_ROWS` in 40-keys.jsx. */
export const PLAYED_AT: readonly number[] = [0.25, 0.5, 0.75];
export const PLAYED_ROWS = 3000;

/** How many segments apart the exporter reads a track of this many keys: the smallest step that keeps `rows` at or under PLAYED_ROWS. */
export const playedEvery = (keys: number): number => Math.ceil((keys - 1) / PLAYED_ROWS);

/** How far a reading off the grid may sit from the time it was asked for, at any stretch: AE reads 3.3e-5 s at worst, at 730 too (L-47, L-50). */
export const READING_SLACK = 1e-4;

/**
 * How far a key's time may sit from where the IR puts it (11.3's 1e-4 s). AE keeps a key in ticks of the layer's own time, so a stretch
 * spreads that grain in comp seconds: stretch 730 reads a key 1.233e-4 s off on AE, and from about stretch 240 one tick is past 1e-4 s
 * (L-47). Below that the number is 1e-4 s, as it always was. A negative stretch moves the keys it finds early by 0.01 frame x |S| / 100,
 * 3.3e-4 s at -100 and 30 fps (p43), and a build writes its keys before the stretch, so that is on top where the rate is known.
 */
export function timeSlack(stretch = 100, fps?: number): number {
  const grain = Math.max(1e-4, (Math.abs(stretch) / 100) * KEY_TICK);
  return stretch < 0 && fps !== undefined ? grain + (0.01 * Math.abs(stretch)) / 100 / fps : grain;
}

export function playedSlack(kind: EaseKind, from: number[], to: number[], n: number, reach = 0, length = 0): number {
  if (kind === 'spatial') return SPATIAL_SLACK + SPATIAL_SHARE * length;
  // a tangent at 17.7 on a path at 1035 plays in steps of that path's vertices, 2^-12, so a path takes the ulp of its largest coordinate
  const peak = Math.max(...(kind === 'shape' ? [...from, ...to].map(Math.abs) : [Math.abs(from[n] ?? 0), Math.abs(to[n] ?? 0)]), 1e-6);
  return (2 + reach) * 2 ** (Math.floor(Math.log2(peak)) - 23) + (kind === 'shape' ? SHAPE_SLACK : 0);
}

export class PlayedTrack {
  readonly input: PlayedInput;
  readonly kind: EaseKind;
  private readonly segs = new Map<number, Segment>();

  constructor(input: PlayedInput) {
    this.input = input;
    this.kind = input.info.kind as EaseKind;
  }

  /** The IR's value at a frame, in AE's native units: the key the frame falls in, the fraction the IR's cubic gives, AE's own key values. */
  valueAt(frame: number): Numbers {
    return this.clamped(this.unclamped(frame));
  }

  private clamped(v: Numbers): Numbers {
    const range = this.input.range;
    if (!range || isShape(v)) return v;
    const lo = range[0] ?? -Infinity, hi = range[1] ?? Infinity;
    const clamp = (x: number): number => (x < lo ? lo : x > hi ? hi : x);
    return typeof v === 'number' ? clamp(v) : v.map(clamp);
  }

  /** The IR's value at fraction x of AE's segment k: a reading off the grid is taken there, and `keyTime` holds where the segment sits (L-47). */
  valueIn(k: number, x: number): Numbers {
    return this.clamped(this.segment(k).at(x));
  }

  private unclamped(frame: number): Numbers {
    const { ir, got } = this.input;
    const n = ir.length;
    if (frame <= (ir[0] as Keyframe<unknown>).t) return (got[0] as { v: Numbers }).v;
    if (frame >= (ir[n - 1] as Keyframe<unknown>).t) return (got[n - 1] as { v: Numbers }).v;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if ((ir[m] as Keyframe<unknown>).t <= frame) lo = m;
      else hi = m;
    }
    const a = ir[lo] as Keyframe<unknown>, b = ir[lo + 1] as Keyframe<unknown>;
    if (asksHold(a)) return (got[lo] as { v: Numbers }).v;
    if (blockOf(a)?.roving === true || blockOf(b)?.roving === true) return this.rovingAt(lo, frame);
    return this.segment(lo).at((frame - a.t) / (b.t - a.t));
  }

  /**
   * A roving key has no time of its own: AE treats the run between two fixed keys as one ease over the summed arc length (p04, p16 h), so
   * the ends' numbers shape the whole run and the path is walked to that distance. A reading here needs no time of a roving key, which
   * is AE's to assign.
   */
  private rovingAt(k: number, frame: number): number[] {
    const { ir, got, fps } = this.input;
    let i = k, j = k + 1;
    while (i > 0 && blockOf(ir[i])?.roving === true) i -= 1;
    while (j < ir.length - 1 && blockOf(ir[j])?.roving === true) j += 1;
    const a = ir[i] as Keyframe<unknown>, b = ir[j] as Keyframe<unknown>;
    const lengths: number[] = [];
    for (let m = i; m < j; m += 1) lengths.push(this.segment(m).length());
    const total = lengths.reduce((x, y) => x + y, 0);
    const dur = (b.t - a.t) / fps;
    const out = blockOf(a)?.easeOut?.[0] ?? { speed: 0, influence: 100 / 6 }, inn = blockOf(b)?.easeIn?.[0] ?? { speed: 0, influence: 100 / 6 };
    const y = cubicAt(easePoint(out, 'out', dur, total, 'spatial'), easePoint(inn, 'in', dur, total, 'spatial'), (frame - a.t) / (b.t - a.t));
    let s = y * total;
    for (let m = i; m < j; m += 1) {
      const len = lengths[m - i] as number;
      if (s <= len || m === j - 1) return this.segment(m).along(len > 0 ? s / len : 0);
      s -= len;
    }
    return numbers((got[j] as { v: Numbers }).v);
  }

  /**
   * Whether a key of segment k sits off the IR's time, within what `keyTime` allows. A roving key has no time of its own, so it is not off
   * anything. A key past the rule is late, not off the grid: `keyTime` fails it, and its readings stay at their comp time so they fail too,
   * since those two are the tier's independent ways of seeing a late key (L-39's one-frame shift, 452 reading rows on the section 7 example).
   * A key on a layer that cannot put it off the grid was moved, so it stays at its comp time as well (L-53).
   */
  offGrid(k: number): boolean {
    const { ir, got, fps } = this.input;
    const a = ir[k] as Keyframe<unknown>, b = ir[k + 1] as Keyframe<unknown>;
    if (blockOf(a)?.roving === true || blockOf(b)?.roving === true) return false;
    return segmentOffGrid(a.t / fps, b.t / fps, (got[k] as { t: number }).t, (got[k + 1] as { t: number }).t, this.input.timeRule ?? timeSlack(this.input.stretch, this.input.fps), this.input);
  }

  /** The length of segment k in seconds, the one a speed plays over: AE's own off the grid, the IR's on it, so nothing on the grid moves. */
  secondsOf(k: number): number {
    const { ir, got, fps } = this.input;
    if (this.offGrid(k)) return (got[k + 1] as { t: number }).t - (got[k] as { t: number }).t;
    return ((ir[k + 1] as Keyframe<unknown>).t - (ir[k] as Keyframe<unknown>).t) / fps;
  }

  /** How far the handles of segment k stand, dimension n: see `playedSlack`. */
  reachOf(k: number, n: number): number {
    return this.kind === 'oneD' || this.kind === 'multiD' || this.kind === 'color' ? this.segment(k).reach(this.kind === 'multiD' ? n : 0) : 0;
  }

  /** The length of segment k's path, on spatial: see `playedSlack`. */
  lengthOf(k: number): number {
    return this.kind === 'spatial' ? this.segment(k).length() : 0;
  }

  segment(k: number): Segment {
    let s = this.segs.get(k);
    if (s === undefined) {
      s = new Segment(this, k);
      this.segs.set(k, s);
    }
    return s;
  }

  /** The speed of an auto-Bezier key, worked out from the key values: the rule L-8 measured, in the IR's units. */
  autoSpeed(k: number, n: number): number {
    const { ir } = this.input;
    const key = ir[k] as Keyframe<unknown>;
    // an end key has one segment: the side past it reads 0 and is never played, so what is asked for here is the side facing the track
    const before = ir[k - 1] ?? key, after = ir[k + 1] ?? key;
    const a = { from: before.v, to: key.v, dur: k > 0 ? this.secondsOf(k - 1) : 0 };
    const b = { from: key.v, to: after.v, dur: k + 1 < ir.length ? this.secondsOf(k) : 0 };
    const dur = a.dur + b.dur;
    if (dur <= 0) return 0;
    const delta = (s: { from: unknown; to: unknown }): number => (this.kind === 'spatial' ? spatialLength(s as never) : this.kind === 'shape' ? 0 : segmentDelta(s as never, this.kind, n));
    return this.kind === 'shape' ? 1 : (delta(a) + delta(b)) / dur;
  }
}

/**
 * The control point an ease puts on the (0,0) to (1,1) square: `delta` is what its speed is a share of, the segment's delta or path
 * length in the IR's units, and SHAPE's speed is 1 per segment. A spatial or SHAPE handle that would reach past the end is shortened
 * in time until it reaches it, speed kept: 300 px/s at 100 percent over a 100 px, 2 s segment reads 46.448, 50 and 53.553 px (p04).
 */
function easePoint(ease: AeEase, side: 'out' | 'in', dur: number, delta: number, kind: EaseKind): Point {
  let fx = ease.influence / 100;
  const reach = kind === 'shape' ? 1 : delta / dur;
  if ((kind === 'spatial' || kind === 'shape') && ease.speed > 0 && ease.speed * fx > reach) fx = reach / ease.speed;
  const fy = kind === 'shape' ? ease.speed * fx : delta === 0 ? fx : (ease.speed * fx * dur) / delta;
  return side === 'out' ? { x: fx, y: fy } : { x: 1 - fx, y: 1 - fy };
}

/** One segment's curve: for each dimension two handles, or none where it runs straight. */
class Segment {
  private readonly track: PlayedTrack;
  private readonly k: number;
  private readonly straight: boolean;
  private readonly sides = new Map<string, Point>();
  private path: Path | null | undefined;

  constructor(track: PlayedTrack, k: number) {
    this.track = track;
    this.k = k;
    const { ir } = track.input;
    const a = ir[k] as Keyframe<unknown>, b = ir[k + 1] as Keyframe<unknown>;
    const out = blockOf(a), inn = blockOf(b);
    const authored = (a.easeOut === undefined && out?.interpOut === 'BEZIER') || (b.easeIn === undefined && inn?.interpIn === 'BEZIER');
    this.straight = !authored && isDiagonal(a.easeOut) && isDiagonal(b.easeIn);
  }

  /** The IR's value at fraction x of this segment's time. */
  at(x: number): Numbers {
    const { got } = this.track.input;
    const from = (got[this.k] as { v: Numbers }).v, to = (got[this.k + 1] as { v: Numbers }).v;
    const kind = this.track.kind;
    if (kind === 'shape') return lerpShape(from as Shape, to as Shape, this.progress(0, x));
    const a = numbers(from), b = numbers(to);
    if (kind === 'spatial') return this.along(this.progress(0, x));
    if (kind === 'color') {
      const y = this.progress(0, x);
      return a.map((p, d) => p + ((b[d] ?? p) - p) * y);
    }
    const out = a.map((p, d) => p + ((b[d] ?? p) - p) * this.progress(d, x));
    return typeof from === 'number' ? (out[0] as number) : out;
  }

  private progress(n: number, x: number): number {
    if (this.straight) return x;
    return cubicAt(this.side('out', n), this.side('in', n), x);
  }

  /** The control point one side of the segment puts on the (0,0) to (1,1) square, for dimension n. */
  private side(side: 'out' | 'in', n: number): Point {
    const id = `${side}${n}`;
    let p = this.sides.get(id);
    if (p === undefined) {
      p = this.sideOf(side, n);
      this.sides.set(id, p);
    }
    return p;
  }

  private sideOf(side: 'out' | 'in', n: number): Point {
    const { ir, fps } = this.track.input;
    const key = (side === 'out' ? ir[this.k] : ir[this.k + 1]) as Keyframe<unknown>;
    const a = ir[this.k] as Keyframe<unknown>, b = ir[this.k + 1] as Keyframe<unknown>;
    const block = blockOf(key);
    const dur = this.track.secondsOf(this.k);
    let ease: AeEase | undefined;
    if (block?.temporalAutoBezier === true) ease = { speed: this.track.autoSpeed(side === 'out' ? this.k : this.k + 1, n), influence: 100 / 6 };
    else {
      const handle = side === 'out' ? key.easeOut : key.easeIn;
      if (handle !== undefined) {
        const h = handleAt(clampHandle(handle), n);
        const planned = (b.t - a.t) / fps;
        // the build wrote this handle's speed for the IR's length and AE plays it over its own, so y moves by their share of each other,
        // and a spatial side past the end is shortened as any other is. SHAPE's speed takes no time, so nothing moves on it
        if (dur === planned || this.track.kind === 'shape') return h;
        const fx = side === 'out' ? h.x : 1 - h.x, fy = side === 'out' ? h.y : 1 - h.y;
        const delta = this.irDelta(n);
        return easePoint({ speed: (fy / fx) * (delta / planned), influence: fx * 100 }, side, dur, delta, this.track.kind);
      }
      const list = side === 'out' ? block?.easeOut : block?.easeIn;
      ease = list?.[n] ?? list?.[0];
    }
    if (ease === undefined) return side === 'out' ? { x: 1 / 6, y: 1 / 6 } : { x: 5 / 6, y: 5 / 6 };
    return easePoint(ease, side, dur, this.irDelta(n), this.track.kind);
  }

  /** The larger share of the delta a handle stands from its end of the segment. */
  reach(n: number): number {
    if (this.straight) return 0;
    return Math.max(Math.abs(this.side('out', n).y), Math.abs(1 - this.side('in', n).y));
  }

  /** The length of this segment's path in AE's values. */
  length(): number {
    const { got } = this.track.input;
    const a = numbers((got[this.k] as { v: Numbers }).v), b = numbers((got[this.k + 1] as { v: Numbers }).v);
    const c = this.spatialPath(a, b);
    return c === null ? Math.hypot(...a.map((p, d) => p - (b[d] ?? p))) : (c.lengths[STEPS] as number);
  }

  /** The point at fraction y of this segment's path. */
  along(y: number): number[] {
    const { got } = this.track.input;
    const a = numbers((got[this.k] as { v: Numbers }).v), b = numbers((got[this.k + 1] as { v: Numbers }).v);
    const c = this.spatialPath(a, b);
    return c === null ? a.map((p, d) => p + ((b[d] ?? p) - p) * y) : pointAlong(c, y);
  }

  /** What a speed in the IR's units is a share of: the IR's delta, or its path length on spatial. */
  private irDelta(n: number): number {
    const { ir } = this.track.input;
    const a = ir[this.k] as Keyframe<unknown>, b = ir[this.k + 1] as Keyframe<unknown>;
    if (this.track.kind === 'spatial') {
      const out = blockOf(a), inn = blockOf(b);
      return spatialLength({ from: a.v as number[], to: b.v as number[], tanOut: a.to ?? out?.tanOut, tanIn: b.ti ?? inn?.tanIn });
    }
    return segmentDelta({ from: a.v as number[], to: b.v as number[] }, this.track.kind, n);
  }

  /** The spatial cubic of this segment, tangents from the IR, ends from AE. null: it has no tangents and runs along the chord. */
  private spatialPath(a: number[], b: number[]): Path | null {
    if (this.path !== undefined) return this.path;
    const { ir } = this.track.input;
    const ka = ir[this.k] as Keyframe<unknown>, kb = ir[this.k + 1] as Keyframe<unknown>;
    const to = ka.to ?? blockOf(ka)?.tanOut ?? [];
    const ti = kb.ti ?? blockOf(kb)?.tanIn ?? [];
    const curved = to.some((x) => x !== 0) || ti.some((x) => x !== 0);
    this.path = curved ? pathOf(a, a.map((p, d) => p + (to[d] ?? 0)), b.map((p, d) => p + (ti[d] ?? 0)), b) : null;
    return this.path;
  }
}
