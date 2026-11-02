// Keyframe state and the arithmetic AE reports back (probe p04).
//
// - Keys made by setValuesAtTimes are LINEAR on both sides, temporal continuous and auto-bezier false; spatial
//   keys come with zero tangents, spatial continuous true and spatial auto-bezier false (measured).
// - A LINEAR side reads the segment's average speed with AE's default influence, 16.666666666999998 (Opacity 0->100 over 1 s
//   reads 100; spatial speeds are path length per second; COLOR is 255 x the RGBA delta norm per second; SHAPE reads 1 per
//   segment regardless of duration); the first key's in and the last key's out read speed 0 (measured p04, p17 b_values). A
//   LINEAR in side after a HOLD out reads speed 0 (measured p16 c, p17 j).
// - A HOLD side reads speed 0 at the default influence whatever ease the key holds, and the ease comes back when the side
//   goes BEZIER again (measured p16 c, p17 j).
// - A side made BEZIER by setInterpolationTypeAtKey without an ease reads speed 0, influence 0 (measured
//   bezier_default on Position and SHAPE); with temporal auto-bezier on, see autoEase.
// - The side past the first or last key reads speed 0 whatever was written, on every value family; its influence stands, and
//   the written speed is still there if the key stops being an end key (measured p16 j, p19).
// - A LINEAR side of a roving key reads the whole run's average (measured p17 h_roving: 200 px over 4 s reads 50 both sides).
// - TEXT_DOCUMENT keys are HOLD and read [0, 0] eases (measured sourceText).
// - Speeds and influences are doubles. AE holds an influence, and a speed on a percent property (Scale, Opacity), as a fraction:
//   x * 0.01 going in and * 100 coming out, which moves 19 of 120 influences and 20 of 120 Scale speeds by one ulp and
//   nothing else (measured p17 b_stored, percentTrip). Key values and spatial tangents are float32; key times follow storedKeyTime in host.ts (p33)
//   (measured p17 b_values, p18).
import type { Ease } from './values.ts';
import type { Interp } from './enums.ts';

export interface Key {
  t: number;
  v: unknown;
  inType: Interp;
  outType: Interp;
  /** Eases the key carries (set by setTemporalEaseAtKey or by AE when it switched the side to BEZIER). */
  inEase: Ease[] | null;
  outEase: Ease[] | null;
  tCont: boolean;
  tAuto: boolean;
  sCont: boolean;
  sAuto: boolean;
  inTan: number[] | null;
  outTan: number[] | null;
  roving: boolean;
  selected: boolean;
  label: number;
  /** setTemporalEaseAtKey ran on this key (a later LINEAR re-assert is a violation, section 6.5 step 6). */
  eased: boolean;
}

export type ValueKind = 'scalar' | 'vector' | 'spatial' | 'color' | 'shape' | 'text' | 'marker' | 'none';

/** What a LINEAR or HOLD side reads (measured p17 b_values, exact digits; p04 printed it rounded to 16.667). */
export const DEFAULT_INFLUENCE = 16.666666666999998;

/** What AE does to a number it keeps as a fraction: fits every count and example of p17 b_stored and p16 b. */
export const percentTrip = (x: number): number => x * 0.01 * 100;

export function newKey(t: number, v: unknown, spatialDims: number, hold: boolean): Key {
  return {
    t,
    v,
    inType: hold ? 'HOLD' : 'LINEAR',
    outType: hold ? 'HOLD' : 'LINEAR',
    inEase: null,
    outEase: null,
    tCont: false,
    tAuto: false,
    sCont: spatialDims > 0,
    sAuto: false,
    inTan: spatialDims > 0 ? new Array<number>(spatialDims).fill(0) : null,
    outTan: spatialDims > 0 ? new Array<number>(spatialDims).fill(0) : null,
    roving: false,
    selected: false,
    label: 0,
    eased: false,
  };
}

export function cloneKey(k: Key): Key {
  return {
    ...k,
    v: cloneValue(k.v),
    inEase: k.inEase ? k.inEase.map((e) => ({ ...e })) : null,
    outEase: k.outEase ? k.outEase.map((e) => ({ ...e })) : null,
    inTan: k.inTan ? [...k.inTan] : null,
    outTan: k.outTan ? [...k.outTan] : null,
  };
}

export function cloneValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => cloneValue(x));
  if (v && typeof v === 'object' && typeof (v as { _clone?: unknown })._clone === 'function') return (v as { _clone(): unknown })._clone();
  if (v && typeof v === 'object') return structuredClone(v);
  return v;
}

const asVec = (v: unknown): number[] => (Array.isArray(v) ? (v as number[]) : [Number(v)]);

/** Length of the spatial cubic from a to b with tangents (relative), 200 samples. */
export function spatialLength(a: number[], outTan: number[] | null, inTan: number[] | null, b: number[]): number {
  const n = Math.max(a.length, b.length);
  const p1 = a.map((x, i) => x + (outTan?.[i] ?? 0));
  const p2 = b.map((x, i) => x + (inTan?.[i] ?? 0));
  let len = 0;
  let prev = a;
  for (let s = 1; s <= 200; s++) {
    const u = s / 200;
    const cur: number[] = [];
    for (let i = 0; i < n; i++) {
      const v0 = a[i] ?? 0;
      const v1 = p1[i] ?? 0;
      const v2 = p2[i] ?? 0;
      const v3 = b[i] ?? 0;
      cur.push((1 - u) ** 3 * v0 + 3 * (1 - u) ** 2 * u * v1 + 3 * (1 - u) * u * u * v2 + u ** 3 * v3);
    }
    len += Math.hypot(...cur.map((x, i) => x - (prev[i] ?? 0)));
    prev = cur;
  }
  return len;
}

/** Average speed of the segment k -> k+1 per dimension as AE reports it on LINEAR keys. */
export function segmentSpeed(kind: ValueKind, a: Key, b: Key, arity: number): number[] {
  const dt = b.t - a.t; // negative on a reversed layer, whose key 1 is the comp's last (p43)
  if (dt === 0) return new Array<number>(arity).fill(0);
  if (kind === 'shape') return [1];
  if (kind === 'spatial') return [spatialLength(asVec(a.v), a.outTan, b.inTan, asVec(b.v)) / dt];
  if (kind === 'color') {
    const va = asVec(a.v);
    const vb = asVec(b.v);
    return [(255 * Math.hypot(...vb.map((x, i) => x - (va[i] ?? 0)))) / dt];
  }
  if (kind === 'scalar') return [(Number(b.v) - Number(a.v)) / dt];
  if (kind === 'vector') {
    const va = asVec(a.v);
    const vb = asVec(b.v);
    const out: number[] = [];
    for (let i = 0; i < arity; i++) out.push(((vb[i] ?? 0) - (va[i] ?? 0)) / dt);
    return out;
  }
  return new Array<number>(arity).fill(0);
}

const zeroSide = (n: number): Ease[] => new Array(n).fill(0).map(() => ({ speed: 0, influence: DEFAULT_INFLUENCE }));

/**
 * An auto-Bezier key (measured p17 f_auto on OneD, ThreeD, spatial, COLOR and SHAPE, keys at 0, 1, 3 and 4 s): one speed through
 * both sides, the two segments' average speeds weighted by their durations, which is (next - prev) / dt on a plain value
 * but the sum of the two lengths on spatial and COLOR, and 1 on SHAPE. An end key has only its one segment on the side that
 * faces it, and its outer side reads speed 0.
 */
function autoEase(kind: ValueKind, keys: Key[], i: number, side: 'in' | 'out', n: number): Ease[] {
  const k = keys[i] as Key;
  const prev = keys[i - 1];
  const next = keys[i + 1];
  if ((side === 'in' && !prev) || (side === 'out' && !next)) return zeroSide(n);
  const before = prev ? segmentSpeed(kind, prev, k, n) : null;
  const after = next ? segmentSpeed(kind, k, next, n) : null;
  if (!before || !after) return (before ?? after ?? new Array<number>(n).fill(0)).map((s) => ({ speed: s, influence: DEFAULT_INFLUENCE }));
  const da = k.t - (prev as Key).t;
  const db = (next as Key).t - k.t;
  return before.map((s, d) => ({ speed: (s * da + (after[d] ?? 0) * db) / (da + db), influence: DEFAULT_INFLUENCE }));
}

/**
 * The eases keyInTemporalEase / keyOutTemporalEase return for key index i (0-based). `unit` is what a speed AE derives is divided by on
 * this property: an effect's Point param on a shape or text layer reads comp heights per second (measured p37, L-38). A written speed
 * reads as written.
 */
export function reportedEase(kind: ValueKind, keys: Key[], i: number, side: 'in' | 'out', arity: number, unit = 1): Ease[] {
  const derived = (list: Ease[]): Ease[] => (unit === 1 ? list : list.map((e) => ({ ...e, speed: e.speed / unit })));
  const k = keys[i] as Key;
  const n = Math.max(1, arity);
  if (kind === 'text') return [{ speed: 0, influence: 0 }];
  const type = side === 'in' ? k.inType : k.outType;
  const stored = side === 'in' ? k.inEase : k.outEase;
  if (type === 'BEZIER') {
    if (k.tAuto) return derived(autoEase(kind, keys, i, side, n));
    const outer = (side === 'in' && i === 0) || (side === 'out' && i === keys.length - 1);
    if (stored) return stored.map((e) => (outer ? { speed: 0, influence: e.influence } : { ...e }));
    return new Array(n).fill(0).map(() => ({ speed: 0, influence: 0 }));
  }
  if (type === 'HOLD') return zeroSide(n);
  // LINEAR: the adjacent segment's average speed; 0 at the ends and after a HOLD
  const other = side === 'in' ? keys[i - 1] : keys[i + 1];
  if (!other || (side === 'in' && other.outType === 'HOLD')) return zeroSide(n);
  if (k.roving) {
    let a = i - 1;
    while (a > 0 && (keys[a] as Key).roving) a--;
    let b = i + 1;
    while (b < keys.length - 1 && (keys[b] as Key).roving) b++;
    let len = 0;
    for (let m = a; m < b; m++) len += spatialLength(asVec((keys[m] as Key).v), (keys[m] as Key).outTan, (keys[m + 1] as Key).inTan, asVec((keys[m + 1] as Key).v));
    return derived([{ speed: len / ((keys[b] as Key).t - (keys[a] as Key).t), influence: DEFAULT_INFLUENCE }]);
  }
  const sp = side === 'in' ? segmentSpeed(kind, other, k, n) : segmentSpeed(kind, k, other, n);
  return derived(sp.map((s) => ({ speed: s, influence: DEFAULT_INFLUENCE })));
}

function cubic(p0: number, p1: number, p2: number, p3: number, u: number): number {
  const m = 1 - u;
  return m * m * m * p0 + 3 * m * m * u * p1 + 3 * m * u * u * p2 + u * u * u * p3;
}

/** Solves the time cubic for u given t (bisection; the time control points are monotone after clamping). */
function solveU(t0: number, t1: number, t2: number, t3: number, t: number): number {
  let lo = 0;
  let hi = 1;
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2;
    if (cubic(t0, t1, t2, t3, mid) < t) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The time and arc-length control points of a spatial ease segment. A handle whose value reach
 * (speed x influence x duration) exceeds the arc length is shortened in time until it reaches exactly the arc
 * length, speed kept: this reproduces the measured p04 numbers (300 px/s at 100 % both ends over a 100 px, 2 s
 * segment reads 46.448 / 50 / 53.553 px at 0.5 / 1 / 1.5 s) and the roving re-time below (2 s -> 0.7 s).
 */
export function distanceCurve(t0: number, dt: number, len: number, eo: Ease, ei: Ease): { t: [number, number, number, number]; s: [number, number, number, number] } {
  let fo = Math.max(0, eo.influence / 100);
  let fi = Math.max(0, ei.influence / 100);
  if (eo.speed > 0 && eo.speed * fo * dt > len) fo = len / (eo.speed * dt);
  if (ei.speed > 0 && ei.speed * fi * dt > len) fi = len / (ei.speed * dt);
  return {
    t: [t0, t0 + fo * dt, t0 + dt - fi * dt, t0 + dt],
    s: [0, Math.max(0, eo.speed) * fo * dt, len - Math.max(0, ei.speed) * fi * dt, len],
  };
}

/** de Casteljau split of one cubic coordinate list at u. */
function split(p: [number, number, number, number], u: number): { left: [number, number, number, number]; right: [number, number, number, number] } {
  const [p0, p1, p2, p3] = p;
  const a1 = p0 + (p1 - p0) * u;
  const b1 = p1 + (p2 - p1) * u;
  const c1 = p2 + (p3 - p2) * u;
  const a2 = a1 + (b1 - a1) * u;
  const b2 = b1 + (c1 - b1) * u;
  const a3 = a2 + (b2 - a2) * u;
  return { left: [p0, a1, a2, a3], right: [a3, b2, c1, p3] };
}

function solveMonotone(p: [number, number, number, number], target: number): number {
  let lo = 0;
  let hi = 1;
  for (let it = 0; it < 80; it++) {
    const mid = (lo + hi) / 2;
    if (cubic(p[0], p[1], p[2], p[3], mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Roving keys: AE treats the run between two non-roving keys as one ease segment over the summed arc length
 * and places every roving key where that curve reaches its own arc length (measured p04: the middle key of
 * [0,0] @ 0 s, [100,0] @ 2 s, [100,100] @ 4 s with 300 px/s at 100 % out of the first key moved to 0.7 s).
 */
export function retimeRovingRun(kind: ValueKind, keys: Key[], i: number, j: number): void {
  const lens: number[] = [];
  for (let m = i; m < j; m++) {
    const a = keys[m] as Key;
    const b = keys[m + 1] as Key;
    lens.push(spatialLength(asVec(a.v), a.outTan, b.inTan, asVec(b.v)));
  }
  const total = lens.reduce((x, y) => x + y, 0);
  const ki = keys[i] as Key;
  const kj = keys[j] as Key;
  const eo = reportedEase(kind, keys, i, 'out', 1)[0] as Ease;
  const ei = reportedEase(kind, keys, j, 'in', 1)[0] as Ease;
  const c = distanceCurve(ki.t, kj.t - ki.t, total, eo, ei);
  let acc = 0;
  for (let m = i + 1; m < j; m++) {
    acc += lens[m - i - 1] as number;
    (keys[m] as Key).t = cubic(c.t[0], c.t[1], c.t[2], c.t[3], solveMonotone(c.s, acc));
  }
}

/**
 * Turning roving off keeps the AE-assigned time and gives the key the eases of the combined curve split there
 * (measured p04 roving_off: 83.352 px/s at influences 44.523 in and 36.36 out; the first key's out influence
 * became 19.637).
 */
export function freezeRovingKey(kind: ValueKind, keys: Key[], i: number, m: number, j: number): void {
  const lens: number[] = [];
  for (let x = i; x < j; x++) {
    const a = keys[x] as Key;
    const b = keys[x + 1] as Key;
    lens.push(spatialLength(asVec(a.v), a.outTan, b.inTan, asVec(b.v)));
  }
  const total = lens.reduce((x, y) => x + y, 0);
  let acc = 0;
  for (let x = i; x < m; x++) acc += lens[x - i] as number;
  const ki = keys[i] as Key;
  const kj = keys[j] as Key;
  const km = keys[m] as Key;
  const eo = reportedEase(kind, keys, i, 'out', 1)[0] as Ease;
  const ei = reportedEase(kind, keys, j, 'in', 1)[0] as Ease;
  const c = distanceCurve(ki.t, kj.t - ki.t, total, eo, ei);
  const u = solveMonotone(c.s, acc);
  const ts = split(c.t, u);
  const dsdu = 3 * ((1 - u) ** 2 * (c.s[1] - c.s[0]) + 2 * (1 - u) * u * (c.s[2] - c.s[1]) + u * u * (c.s[3] - c.s[2]));
  const dtdu = 3 * ((1 - u) ** 2 * (c.t[1] - c.t[0]) + 2 * (1 - u) * u * (c.t[2] - c.t[1]) + u * u * (c.t[3] - c.t[2]));
  const speed = dtdu > 0 ? dsdu / dtdu : 0;
  const r3 = (x: number): number => Math.round(x * 1000) / 1000;
  const leftDur = km.t - ki.t;
  const rightDur = kj.t - km.t;
  km.inType = 'BEZIER';
  km.outType = 'BEZIER';
  km.inEase = [{ speed: r3(speed), influence: r3(leftDur > 0 ? ((ts.left[3] - ts.left[2]) / leftDur) * 100 : DEFAULT_INFLUENCE) }];
  km.outEase = [{ speed: r3(speed), influence: r3(rightDur > 0 ? ((ts.right[1] - ts.right[0]) / rightDur) * 100 : DEFAULT_INFLUENCE) }];
  if (ki.outType === 'BEZIER' && leftDur > 0) ki.outEase = [{ speed: eo.speed, influence: r3(((ts.left[1] - ts.left[0]) / leftDur) * 100) }];
  if (kj.inType === 'BEZIER' && rightDur > 0) kj.inEase = [{ speed: ei.speed, influence: r3(((ts.right[3] - ts.right[2]) / rightDur) * 100) }];
}

/**
 * Interpolates between keys a and b at time t. LINEAR and HOLD are exact; BEZIER uses AE's temporal model per
 * dimension (time control points t0 + inf_out x dt and t1 - inf_in x dt, value control points v0 + speed_out x
 * inf_out x dt and v1 - speed_in x inf_in x dt); spatial properties ease the arc length the same way along the
 * spatial cubic. The fake needs this only for valueAtTime and addKey; the bridge never reads it back.
 */
export function interpolate(kind: ValueKind, keys: Key[], i: number, t: number, arity: number, unit = 1): unknown {
  const a = keys[i] as Key;
  const b = keys[i + 1] as Key;
  if (a.outType === 'HOLD' || kind === 'text' || kind === 'marker' || kind === 'none') return cloneValue(a.v);
  const dt = b.t - a.t;
  const frac = dt > 0 ? (t - a.t) / dt : 0;
  const linear = a.outType === 'LINEAR' && b.inType === 'LINEAR';
  // the curve runs on speeds in the units of the values, so a speed in comp heights goes back to px here (p37)
  const inValues = (list: Ease[]): Ease[] => (unit === 1 ? list : list.map((e) => ({ ...e, speed: e.speed * unit })));
  const easeOut = inValues(reportedEase(kind, keys, i, 'out', arity, unit));
  const easeIn = inValues(reportedEase(kind, keys, i + 1, 'in', arity, unit));
  // per: how a speed maps onto the value axis. 'value' (default): value units per second. 'color': COLOR speeds are
  // 255 x the RGBA delta norm per second (measured p04), so on the 0..1 progress axis the speed is divided by
  // 255 x norm. 'shape': SHAPE speeds are 1 per segment whatever its duration (the Bodymovin convention AE reports),
  // so the progress control point is speed x influence, without dt.
  const progress = (dim: number, v0: number, v1: number, per: { mode: 'value' | 'color' | 'shape'; norm?: number } = { mode: 'value' }): number => {
    if (linear) return v0 + (v1 - v0) * frac;
    // a dimension that does not move plays flat, whatever speed it holds: Scale's z keeps 100 under a speed of 12.5 (handoff/ease-matrix-50)
    if (per.mode === 'value' && v0 === v1) return v0;
    const eo = easeOut[Math.min(dim, easeOut.length - 1)] as Ease;
    const ei = easeIn[Math.min(dim, easeIn.length - 1)] as Ease;
    let fo = Math.min(1, eo.influence / 100);
    let fi = Math.min(1, ei.influence / 100);
    // a SHAPE side that reaches past the end is shortened in time, as a spatial one is (handoff/ease-matrix-50, SHAPE Path ae, speed 12.5 at 75 percent)
    if (per.mode === 'shape' && eo.speed * fo > 1) fo = 1 / eo.speed;
    if (per.mode === 'shape' && ei.speed * fi > 1) fi = 1 / ei.speed;
    const u = solveU(0, fo * dt, dt - fi * dt, dt, t - a.t);
    if (per.mode === 'shape') return cubic(v0, v0 + eo.speed * fo, v1 - ei.speed * fi, v1, u);
    const k = per.mode === 'color' ? (per.norm && per.norm > 0 ? 1 / (255 * per.norm) : 0) : 1;
    return cubic(v0, v0 + eo.speed * k * fo * dt, v1 - ei.speed * k * fi * dt, v1, u);
  };
  if (kind === 'shape') {
    const sa = a.v as { _vertices: number[][]; _inTangents: number[][]; _outTangents: number[][] };
    const sb = b.v as typeof sa;
    const f = progress(0, 0, 1, { mode: 'shape' });
    // a path plays in steps of 2^-16 whatever the size of the coordinate: 0.70796203613281 is 46397 of them (handoff/ease-matrix-50)
    const mix = (pa: number[][], pb: number[][]): number[][] => pa.map((p, j) => p.map((x, d) => Math.round((x + ((pb[j]?.[d] ?? x) - x) * f) * 65536) / 65536));
    const out = cloneValue(a.v) as typeof sa;
    out._vertices = mix(sa._vertices, sb._vertices);
    out._inTangents = mix(sa._inTangents, sb._inTangents);
    out._outTangents = mix(sa._outTangents, sb._outTangents);
    return out;
  }
  if (kind === 'spatial' && (a.roving || b.roving)) return rovingValue(kind, keys, i, t);
  if (kind === 'spatial') {
    const va = asVec(a.v);
    const vb = asVec(b.v);
    const len = spatialLength(va, a.outTan, b.inTan, vb);
    let s: number;
    if (linear) s = len * frac;
    else {
      const c = distanceCurve(0, dt, len, easeOut[0] as Ease, easeIn[0] as Ease);
      s = cubic(c.s[0], c.s[1], c.s[2], c.s[3], solveU(c.t[0], c.t[1], c.t[2], c.t[3], t - a.t));
    }
    // walk the spatial cubic to arc length s
    const p1 = va.map((x, d) => x + (a.outTan?.[d] ?? 0));
    const p2 = vb.map((x, d) => x + (b.inTan?.[d] ?? 0));
    let acc = 0;
    let prev = va;
    for (let st = 1; st <= 400; st++) {
      const u = st / 400;
      const cur = va.map((x, d) => cubic(x, p1[d] ?? 0, p2[d] ?? 0, vb[d] ?? 0, u));
      const seg = Math.hypot(...cur.map((x, d) => x - (prev[d] ?? 0)));
      if (acc + seg >= s && seg > 0) {
        const r = (s - acc) / seg;
        return prev.map((x, d) => x + ((cur[d] ?? 0) - x) * r);
      }
      acc += seg;
      prev = cur;
    }
    return s <= 0 ? [...va] : [...vb];
  }
  if (kind === 'scalar') return progress(0, Number(a.v), Number(b.v));
  const va = asVec(a.v);
  const vb = asVec(b.v);
  if (kind === 'color') {
    const norm = Math.hypot(...va.map((x, d) => (vb[d] ?? x) - x));
    const f = progress(0, 0, 1, { mode: 'color', norm });
    return va.map((x, d) => x + ((vb[d] ?? x) - x) * f);
  }
  return va.map((x, d) => progress(d, x, vb[d] ?? x));
}

/**
 * A run of roving keys plays as one ease over the summed arc length, the curve retimeRovingRun places its keys on, along the path (reading
 * [100, 69.8445] on the matrix's Roving row of handoff/ease-matrix-50, where that curve gives 69.853). Chords only: no matrix row roves along a curve.
 */
function rovingValue(kind: ValueKind, keys: Key[], k: number, t: number): number[] {
  let i = k;
  let j = k + 1;
  while (i > 0 && (keys[i] as Key).roving) i--;
  while (j < keys.length - 1 && (keys[j] as Key).roving) j++;
  const lens: number[] = [];
  for (let m = i; m < j; m++) lens.push(spatialLength(asVec((keys[m] as Key).v), (keys[m] as Key).outTan, (keys[m + 1] as Key).inTan, asVec((keys[m + 1] as Key).v)));
  const total = lens.reduce((x, y) => x + y, 0);
  const c = distanceCurve((keys[i] as Key).t, (keys[j] as Key).t - (keys[i] as Key).t, total, reportedEase(kind, keys, i, 'out', 1)[0] as Ease, reportedEase(kind, keys, j, 'in', 1)[0] as Ease);
  let s = cubic(c.s[0], c.s[1], c.s[2], c.s[3], solveMonotone(c.t, t));
  for (let m = i; m < j; m++) {
    const len = lens[m - i] as number;
    if (s <= len || m === j - 1) {
      const va = asVec((keys[m] as Key).v);
      const vb = asVec((keys[m + 1] as Key).v);
      return va.map((x, d) => x + ((vb[d] ?? x) - x) * (len > 0 ? s / len : 0));
    }
    s -= len;
  }
  return asVec((keys[j] as Key).v);
}

/** Value of a keyed track at time t (seconds). */
/** The keys in the comp's order: key order follows layer time, so on a negative stretch key 1 is the comp's last and a layer side is the other comp side (measured p43). */
function inCompTime(keys: Key[]): Key[] {
  if (keys.length < 2 || (keys[0] as Key).t <= (keys[keys.length - 1] as Key).t) return keys;
  return [...keys].reverse().map((k) => ({ ...k, inType: k.outType, outType: k.inType, inEase: k.outEase, outEase: k.inEase, inTan: k.outTan, outTan: k.inTan }));
}

export function valueAtTime(kind: ValueKind, list: Key[], t: number, arity: number, unit = 1): unknown {
  const keys = inCompTime(list);
  const first = keys[0] as Key;
  const last = keys[keys.length - 1] as Key;
  if (t <= first.t) return cloneValue(first.v);
  if (t >= last.t) return cloneValue(last.v);
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= (keys[i] as Key).t && t < (keys[i + 1] as Key).t) return interpolate(kind, keys, i, t, arity, unit);
  }
  return cloneValue(last.v);
}
