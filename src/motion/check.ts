// The exit harness of Phase 2 (docs/dev-notes/phase2-contracts.md section 4): one comparison for the fake AE in CI and for live
// AE. It compares an ExportDoc with the build that produced it; nothing here knows how the ExportDoc arrived.
//
// The tiers: 'exact' is equality, 'readback' the 11.3 tolerances (what AE derives or stores with rounding), 'bit' the number
// rules below for what the bridge wrote literally (rulings L-1 and L-2), 'handle' 1e-3 absolute on the cubic handles the forward
// formulas recover from the exported speed and influence. A field left out is listed in `skipped` with the rule that says so; a
// whole keyed track left out is `uncompared`, and fails the gate, since a gate that did not look must not read as passed (L-19).
import { lookup } from '../ae/matchnames.ts';
import { flipKeys, keysReversed, matchNameOf, pointSpeedTrip, trackInfoOf, trackSpeedUnit } from '../ae/track-info.ts';
import { qualifyPointer, toMatchPath } from '../ae/typed-map.ts';
import type { AeEase, AeKeyData, Comp, ExportDoc, ExportLayer, Handle, Keyframe, Layer, PlayedReadings, PropertyGroup, RawProperty, ReportItem, RunJson, Snapshot } from '../ir/types.ts';
import { walkTracks } from '../shared/compile.ts';
import { aeToHandles, handleAt, isDiagonal, segmentDelta, spatialLength } from '../shared/ease.ts';
import type { EaseKind, TrackInfo } from '../shared/index.ts';
import { rawTypeInfo, trackKind } from '../shared/kinds.ts';
import { asksHold, clampHandle, flatten, type KeyPlace, PLAYED_AT, playedEvery, type PlayedInput, playedSlack, PlayedTrack, READING_SLACK, segmentOffGrid, timeSlack } from './played.ts';

export { clampHandle };

export type EaseCheckTier = 'bit' | 'handle' | 'readback' | 'exact' | 'played';

export interface EaseCheckRow {
  comp: string;
  token: string; // the layer's identity token
  pointer: string; // layer-relative plain pointer
  key: number;
  field: string; // t, v, interpIn, speedOut[0], influenceIn[0], handleOut.x[0], tanOut[1], roving, ...
  tier: EaseCheckTier;
  expected: unknown;
  actual: unknown;
}

export interface EaseCheckResult {
  tracks: number;
  keys: number;
  compared: number; // field comparisons made
  byTier: Record<EaseCheckTier, number>;
  failures: EaseCheckRow[];
  // what was deliberately not compared, with the rule that says so (section 4): zero-delta dimensions, roving times, TEXT_DOCUMENT eases
  skipped: { pointer: string; key: number; field: string; reason: string }[];
  // keyed tracks nothing could look at: none of their keys were compared, so `pass` is false while any is here
  uncompared: { comp: string; layer: string; pointer: string; reason: string }[];
  // the played tier in numbers (L-39): a pass that compared little is not a pass, so these are printed beside it
  played: PlayedCounts;
  pass: boolean;
  items?: ReportItem[]; // the report items of aeb motion verify, on its --json payload only: that is where EASE_READINGS_MISSING reaches a script
}

export interface PlayedCounts {
  segments: number; // segments the IR asks to play: every segment of a keyed track but those that hold and TEXT_DOCUMENT's
  judged: number; // of those, segments whose row yielded readings to compare
  readings: number; // valueAtTime readings compared
  skipped: number; // of `segments`, those not judged: each is a row in `skipped`, field played, with the reason
  unread: number; // of `segments`, those whose track holds no readings at all: every one of them is a failure, and an exporter older than L-39 leaves nothing else
}

/** One reading against the IR's curve, for whoever measures the tier's noise (L-39). */
export interface PlayedSample {
  comp: string;
  layer: string;
  pointer: string;
  key: number;
  at: number;
  kind: EaseKind | 'hold';
  frame: number;
  want: number[];
  got: number[];
  from: number[];
  to: number[];
  curve: (frame: number) => number[]; // the IR's curve in AE's units, at any frame
}

export interface EaseCheckInput {
  snapshot: Snapshot; // .aeb/builds/<buildId>/snapshot.json: doc holds handles, authored and ae, after compile and plan
  expected: ExportDoc; // .aeb/builds/<buildId>/expected.export.json
  actual: ExportDoc; // through the folder channel (EVIDENCE/export-<nn>.aep) or the fake's runBundle
  run?: RunJson; // run.json of the same build: roving keys are then checked against rovingTimes
  observe?: (sample: PlayedSample) => void; // every reading the played tier compares
}

/**
 * A number as ExtendScript's String(number) writes it, measured over 1.23e-9 to 9.9e22 (p17 a_forms): 15 significant digits from 1
 * up, 14 decimals below 1 down to 1e-6 (0.33333333333333, 0.00000123456789), 15 significant digits again below that
 * (3.33333333333333e-7). Idempotent. toPrecision(17) and every other native formatter stop at the same digits.
 */
function channelNumber(x: number): number {
  const a = Math.abs(x);
  return a >= 1 || (a > 0 && a < 1e-6) ? Number(x.toPrecision(15)) : Number(x.toFixed(14));
}

/** Equal after both are cut to what String(number) writes: what the exporter's plain numbers can be held to. */
export function eq15(a: number, b: number): boolean {
  return channelNumber(a) === channelNumber(b);
}

/** Every number in an ExportDoc as live AE's channel carries it. Speeds and influences go out exact (AEB.exact, ruling L-1). */
export function channelPrecision(doc: ExportDoc): ExportDoc {
  return JSON.parse(JSON.stringify(doc), (k, v: unknown) => (typeof v === 'number' && k !== 'speed' && k !== 'influence' ? channelNumber(v) : v)) as ExportDoc;
}

/**
 * The tier 'bit' on a speed or an influence (ruling L-1). AE keeps both as doubles, the exporter carries them whole, so this is
 * equality of doubles, no tolerance. One thing moves them: AE holds an influence, and a speed on a percent property, as a
 * fraction, x * 0.01 in and * 100 out, measured to shift 19 of 120 influences and 20 of 120 Scale speeds by one ulp
 * (p17 b_stored, and that expression reproduces each count). So the number AE would hand back counts too.
 */
export function eqAeNumber(actual: number, expected: number): boolean {
  return actual === expected || actual === expected * 0.01 * 100;
}

/** The tier 'bit' on a spatial tangent (ruling L-2): AE keeps those as float32 (p17 b_values: 1/3 reads 0.3333333432674408). */
export function eqTangent(actual: number, expected: number): boolean {
  return eq15(Math.fround(actual), Math.fround(expected));
}

interface Leaves {
  byPath: Map<string, RawProperty>;
}

/** Leaves by matchName path; children of indexed groups carry ':<propertyIndex>', the form toMatchPath writes. */
function leavesOf(root: PropertyGroup): Leaves {
  const byPath = new Map<string, RawProperty>();
  const stack: { g: PropertyGroup; path: string[] }[] = [{ g: root, path: [] }];
  while (stack.length > 0) {
    const { g, path } = stack.pop() as { g: PropertyGroup; path: string[] };
    const indexed = lookup(g.mn)?.indexed ?? false;
    g.children.forEach((c, i) => {
      const p = [...path, indexed ? `${c.mn}:${i + 1}` : c.mn];
      if (Array.isArray((c as PropertyGroup).children)) stack.push({ g: c as PropertyGroup, path: p });
      else byPath.set(p.join('/'), c as RawProperty);
    });
  }
  return { byPath };
}

const readback = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b));

const numbersOf = (v: unknown): number[] => (typeof v === 'number' ? [v] : Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : []);

/**
 * Ruling L-4: how far a speed AE derives can sit from the same speed worked out in doubles. AE keeps key values as float32 (p17
 * b_values), a LINEAR side reads their difference over the segment, and on dense keys that difference is a few ulps: at 300 px one
 * ulp is 3.1e-5, over one frame at 30 fps 9.2e-4 px/s, which is the whole of the 11.3 tolerance on a slow segment. The bound is one
 * ulp of the larger end per segment (each end rounds by half), over the shortest segment beside the key, scaled to speed units
 * (the norm of the components on spatial, 255 x that on COLOR). 0 on SHAPE, whose speed is 1 whatever the values.
 */
export function derivedNoise(kind: EaseKind | 'hold', keys: { t: number; v: unknown }[], k: number): number {
  if (kind === 'shape' || kind === 'hold') return 0;
  let noise = 0;
  for (const j of [k - 1, k]) {
    const a = keys[j];
    const b = keys[j + 1];
    if (!a || !b || b.t <= a.t) continue;
    const values = [...numbersOf(a.v), ...numbersOf(b.v)];
    const peak = Math.max(1e-30, ...values.map(Math.abs));
    const ulp = 2 ** (Math.floor(Math.log2(peak)) - 23);
    const parts = numbersOf(a.v).length;
    const norm = kind === 'spatial' ? Math.sqrt(parts) : kind === 'color' ? 255 * Math.sqrt(parts) : 1;
    noise = Math.max(noise, (ulp * norm) / (b.t - a.t));
  }
  return noise;
}

/**
 * Ruling L-47: how far off the grid moves a speed AE derives. AE reads a LINEAR side as the delta over its own segment, to 4e-7 on
 * handoff/played-stretch-02, and a key off the frame grid gives that segment its own length, so the speed moves by the two lengths' share
 * of each other: 4e-5 s on a 1-frame segment is 1.2e-3 of the speed, past the 11.3 tolerance on a right build.
 * Only keys between OFF_GRID and the time rule from where `expected` puts them count, on a layer that can put them there (L-53): 0 on the grid,
 * past the rule `t` fails the key and its speed gets nothing for it, and neither does a key its layer cannot put off the grid. A roving key's
 * time is AE's to give. An auto-Bezier side averages both segments beside it, so it takes the worse.
 */
export function lengthShare(want: NativeKey[], got: NativeKey[], segments: number[], place: KeyPlace, timeRule = timeSlack(place.stretch, place.fps)): number {
  let share = 0;
  for (const j of segments) {
    const a = want[j], b = want[j + 1], x = got[j], y = got[j + 1];
    if (!a || !b || !x || !y || a.ae?.roving === true || b.ae?.roving === true) continue;
    if (!segmentOffGrid(a.t, b.t, x.t, y.t, timeRule, place)) continue;
    const held = y.t - x.t;
    if (held > 0) share = Math.max(share, Math.abs(held - (b.t - a.t)) / held);
  }
  return share;
}

/**
 * Ruling L-32: how far a handle's y can sit from the same y worked out in doubles. y divides by the segment's delta, and AE's values are
 * float32, so a delta of a few hundred ulps moves y by its own share of one ulp: 0.0022 at 99.3 is 288 ulps, and the 17.28 of a
 * settling spring read 17.29. `rise` is the part of y that came through that division, on the Out side y and on the In side 1 - y.
 * The bound is one ulp of the larger end over the delta (the norm of the components on spatial, 255 x that on COLOR, as L-4), and 0
 * on SHAPE. On a plain segment, 0 to 100, it is 7.6e-6 of a unit on y of 1, so only a near-flat segment gets anything from it.
 */
export function handleNoise(kind: EaseKind | 'hold', seg: { from: unknown; to: unknown }, rise: number, delta: number): number {
  if (kind === 'shape' || kind === 'hold' || delta === 0) return 0;
  const values = [...numbersOf(seg.from), ...numbersOf(seg.to)];
  const peak = Math.max(1e-30, ...values.map(Math.abs));
  const ulp = 2 ** (Math.floor(Math.log2(peak)) - 23);
  const parts = numbersOf(seg.from).length;
  const norm = kind === 'spatial' ? Math.sqrt(parts) : kind === 'color' ? 255 * Math.sqrt(parts) : 1;
  return (Math.abs(rise) * ulp * norm) / Math.abs(delta);
}

/** 11.3: scalars 1e-3 x max(1, abs), colors 1/255, paths 1e-3 per vertex, text exact. A TextDocument is compared in full but for runs. */
export function sameValue(kind: EaseKind | 'hold', a: unknown, b: unknown): boolean {
  if (kind === 'shape') {
    const pa = a as { closed?: unknown; v?: number[][]; i?: number[][]; o?: number[][] } | null;
    const pb = b as typeof pa;
    if (!pa || !pb || pa.closed !== pb.closed) return false;
    return (['v', 'i', 'o'] as const).every((f) => {
      const x = pa[f];
      const y = pb[f];
      if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
      return y.every((p, n) => p.every((c, d) => Math.abs((x[n]?.[d] ?? NaN) - c) <= 1e-3));
    });
  }
  if (typeof b === 'number') return typeof a === 'number' && readback(a, b);
  if (Array.isArray(b)) {
    if (!Array.isArray(a) || a.length !== b.length) return false;
    return b.every((y, n) => {
      if (typeof y === 'number' && kind === 'color') return Math.abs((a[n] as number) - y) <= 1 / 255 + 1e-12;
      return sameValue(kind, a[n], y);
    });
  }
  if (b !== null && typeof b === 'object') {
    if (a === null || typeof a !== 'object') return false;
    return Object.keys(b).every((k) => k === 'runs' || sameValue(kind, (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

function hasEase(list: AeEase[] | undefined, n: number): AeEase | undefined {
  return Array.isArray(list) ? list[n] : undefined;
}

type NativeKey = Keyframe<unknown>;

function infoOf(pointer: string, layer: Layer, track: { keys: Keyframe<unknown>[]; type?: string; mn?: string }): TrackInfo {
  const known = trackInfoOf(pointer, layer);
  if (known) return known;
  if (typeof track.type === 'string' && typeof track.mn === 'string') return rawTypeInfo(track.type);
  return trackKind(pointer, track.keys[0]?.v);
}

const ZERO_DELTA = 1e-7;

/** A track's path in the export. A raw effect names its own matchNames, which typed-map has no row for. null: the export holds no such leaf. */
function matchPathOf(layer: Layer, pointer: string): string[] | null {
  const raw = /^\/effects\/(\d+)\/params\/(\d+)\/value$/.exec(pointer);
  if (raw !== null) {
    const fx = layer.effects[Number(raw[1])];
    const param = fx?.kind === 'raw' ? fx.params[Number(raw[2])] : undefined;
    if (fx?.kind === 'raw' && param !== undefined) return ['ADBE Effect Parade', `${fx.matchName}:${Number(raw[1]) + 1}`, param.matchName];
  }
  try {
    return toMatchPath(qualifyPointer(layer as never, pointer));
  } catch {
    return null;
  }
}

function tokenOf(layer: { ae: { comment?: string } }): string {
  return (layer.ae.comment ?? '').split(/\r\n|\r|\n/)[0] as string;
}

export function checkEases(input: EaseCheckInput): EaseCheckResult {
  const { snapshot, expected, actual, run } = input;
  const result: EaseCheckResult = { tracks: 0, keys: 0, compared: 0, byTier: { bit: 0, handle: 0, readback: 0, exact: 0, played: 0 }, failures: [], skipped: [], uncompared: [], played: { segments: 0, judged: 0, readings: 0, skipped: 0, unread: 0 }, pass: false };

  for (const comp of snapshot.doc.comps) {
    const built = snapshot.build.comps.find((c) => c.id === comp.id);
    const expComp = expected.comps.find((c) => c.id === comp.id);
    const actComp = actual.comps.find((c) => c.id === comp.id);
    for (const layer of comp.layers) {
      const builtLayer = built?.layers.find((l) => l.id === layer.id);
      const token = builtLayer ? tokenOf(builtLayer) : '';
      let expLeaves: Leaves | null | undefined;
      let actLeaves: Leaves | null | undefined;
      const leaves = (doc: { layers: ExportLayer[] } | undefined): Leaves | null => {
        const l = doc?.layers.find((x) => x.identity.token === token);
        return l ? leavesOf(l.props) : null;
      };
      const walked = new Set<string>();
      const place: KeyPlace = { fps: comp.fps, stretch: layer.stretch, startTime: layer.startTime };
      walkTracks(layer, (track, pointer) => {
        if (track.keys.length === 0) return;
        if (!expComp) {
          result.uncompared.push({ comp: comp.id, layer: layer.name, pointer, reason: `comp ${comp.name} is not reached from comps[0], so the build never exports it back` });
          return;
        }
        expLeaves ??= leaves(expComp);
        actLeaves ??= leaves(actComp);
        const row = (key: number, field: string, tier: EaseCheckTier, want: unknown, got: unknown, ok: boolean): void => {
          result.compared++;
          result.byTier[tier]++;
          if (!ok) result.failures.push({ comp: comp.id, token, pointer, key, field, tier, expected: want, actual: got });
        };
        const matchPath = matchPathOf(layer, pointer);
        if (matchPath === null) {
          result.uncompared.push({ comp: comp.id, layer: layer.name, pointer, reason: 'the pointer has no matchName path (an extra tree): nothing says where AE holds it' });
          return;
        }
        result.tracks++;
        result.keys += track.keys.length;
        const path = matchPath.join('/');
        walked.add(path);
        const want = inCompOrder(expLeaves?.byPath.get(path), layer.stretch);
        const got = inCompOrder(actLeaves?.byPath.get(path), layer.stretch);
        if (!want?.keys) {
          row(-1, 'expected', 'exact', path, undefined, false);
          return;
        }
        if (!got?.keys) {
          row(-1, 'keys', 'exact', track.keys.length, got ? 0 : 'leaf missing', false);
          return;
        }
        const info = infoOf(pointer, layer, track);
        compareTrack(track.keys, want.keys, got.keys, info, pointer, row, result, roving(run, token, path), trackSpeedUnit(pointer, layer, comp.height), pointSpeedTrip(pointer, layer, snapshot.doc), place);
        if (track.keys.length === got.keys.length) comparePlayed({ ...place, ir: track.keys, got: got.keys, readings: got.played, info, range: rangeOf(pointer, layer, snapshot.doc.comps), timeRule: timeSlack(layer.stretch, comp.fps) }, pointer, row, result, input.observe === undefined ? undefined : (s) => (input.observe as (x: PlayedSample) => void)({ ...s, comp: comp.id, layer: layer.name, pointer }));
      });
      if (token === '' || !expComp) continue;
      // the walk above starts from the IR, so a property AE holds keys on and the build never wrote would pass unseen
      expLeaves ??= leaves(expComp);
      actLeaves ??= leaves(actComp);
      compareAnimatorStatics(layer, comp.id, token, expLeaves, actLeaves, result);
      compareExpressions(comp.id, token, expLeaves, actLeaves, result);
      for (const [path, leaf] of actLeaves?.byPath ?? []) {
        if (!leaf.keys || leaf.keys.length === 0 || walked.has(path) || expLeaves?.byPath.get(path)?.keys) continue;
        // AE holds no static Time Remapping: a build leaves one key at the value it wrote (AEB.writeTimeRemap), and that is the static value (kitchen fixture, real AE)
        if (leaf.mn === 'ADBE Time Remapping' && leaf.keys.length === 1 && sameValue('oneD', leaf.keys[0]?.v, expLeaves?.byPath.get(path)?.value)) continue;
        result.compared++;
        result.byTier.exact++;
        result.failures.push({ comp: comp.id, token, pointer: path, key: -1, field: 'unbuilt keys', tier: 'exact', expected: 'no keys', actual: leaf.keys.length });
      }
    }
  }
  result.pass = result.tracks > 0 && result.failures.length === 0 && result.uncompared.length === 0 && (result.played.segments === 0 || result.played.judged > 0);
  return result;
}

/**
 * What a text animator holds with no key (L-22). A reveal's picture is an opacity of 0 under a keyed Start, so a selector whose Based
 * On never arrived, or an opacity that stayed at 100, would leave every key equal and the text wrong. Read from `expected`, so it
 * holds what the build wrote: a keyed field is the track walk's, and a default the runtime leaves alone (6.6) reads the same.
 */
function compareAnimatorStatics(layer: Layer, comp: string, token: string, want: Leaves | null, got: Leaves | null, result: EaseCheckResult): void {
  if (layer.kind !== 'text' || want === null) return;
  const row = (pointer: string, ok: boolean, expected: unknown, actual: unknown): void => {
    result.compared++;
    result.byTier.readback++;
    if (!ok) result.failures.push({ comp, token, pointer, key: -1, field: 'static', tier: 'readback', expected, actual });
  };
  const fields: string[] = [];
  layer.animators.forEach((a, i) => {
    for (const prop of Object.keys(a.props)) fields.push(`/animators/${i}/props/${prop}`);
    a.selectors.forEach((sel, j) => {
      for (const f of ['start', 'end', 'offset', 'units', 'basedOn', 'mode', 'shape'] as const) fields.push(`/animators/${i}/selectors/${j}/${f}`);
    });
  });
  for (const pointer of fields) {
    const path = matchPathOf(layer, pointer)?.join('/');
    const w = path === undefined ? undefined : want.byPath.get(path);
    if (w === undefined || w.keys || w.value === undefined) continue;
    const a = got?.byPath.get(path as string);
    row(pointer, a !== undefined && sameValue(infoOf(pointer, layer, { keys: [{ t: 0, v: w.value }] }).kind, a.value, w.value), w.value, a === undefined ? 'leaf missing' : a.value);
  }
}

/**
 * The author's expression is held by its text, one exact row per leaf on either side, keyed or static (L-51). The played tier reads the keys
 * before any expression (L-49) and a static leaf has no reading at all, so nothing else here sees one that is stray, changed or gone. What it
 * computes is the author's. The exporter reports an expression only while it is enabled, so one AE holds disabled reads as gone, and fails.
 */
function compareExpressions(comp: string, token: string, want: Leaves | null, got: Leaves | null, result: EaseCheckResult): void {
  for (const path of new Set([...(want?.byPath.keys() ?? []), ...(got?.byPath.keys() ?? [])])) {
    const expected = want?.byPath.get(path)?.expression ?? null, actual = got?.byPath.get(path)?.expression ?? null;
    result.compared++;
    result.byTier.exact++;
    if (expected !== actual) result.failures.push({ comp, token, pointer: path, key: -1, field: 'expression', tier: 'exact', expected, actual });
  }
}

/** A leaf's keys and readings as the IR lists them: AE's own order runs the other way on a negative stretch (P3-25), and the tiers below all walk the comp's. */
export function inCompOrder(leaf: RawProperty | undefined, stretch: number | undefined): RawProperty | undefined {
  if (leaf?.keys === undefined || !keysReversed(stretch)) return leaf;
  const last = leaf.keys.length - 2;
  const out: RawProperty = { ...leaf, keys: flipKeys(leaf.keys) };
  if (leaf.played) out.played = { ...leaf.played, rows: leaf.played.rows.map((r) => [last - (r[0] as number), ...r.slice(1).reverse()]) };
  return out;
}

/** The range of a track's property, in AE's units, or null where matchnames.json has none. A time remap holds 0 to the nested comp's length (L-37). */
function rangeOf(pointer: string, layer: Layer, comps: readonly Comp[]): readonly (number | null)[] | null {
  if (pointer === '/timeRemap' && layer.kind === 'precomp') {
    const nested = comps.find((c) => c.id === layer.comp);
    return nested === undefined ? null : [0, nested.durationFrames / nested.fps];
  }
  try {
    return lookup(matchNameOf(pointer, layer))?.range ?? null;
  } catch {
    return null;
  }
}

function roving(run: RunJson | undefined, token: string, path: string): number[] | undefined {
  return run?.layers[token]?.rovingTimes?.[path];
}

type Row = (key: number, field: string, tier: EaseCheckTier, want: unknown, got: unknown, ok: boolean) => void;

function compareTrack(ir: Keyframe<unknown>[], want: NativeKey[], got: NativeKey[], info: TrackInfo, pointer: string, row: Row, result: EaseCheckResult, rovingTimes: number[] | undefined, speedUnit: number, speedTrip: number | null, place: KeyPlace): void {
  row(-1, 'keys', 'exact', ir.length, got.length, ir.length === got.length && want.length === got.length);
  if (ir.length !== got.length || want.length !== got.length) return;
  const timeRule = timeSlack(place.stretch, place.fps);
  const skip = (key: number, field: string, reason: string): void => {
    result.skipped.push({ pointer, key, field, reason });
  };
  let nextRoving = 0;
  const valueScale = scaleBetween(ir, want);
  for (let k = 0; k < ir.length; k++) {
    const w = want[k] as NativeKey;
    const g = got[k] as NativeKey;
    const wa = w.ae as AeKeyData;
    const ga = g.ae;
    const isRoving = wa.roving === true;
    if (isRoving) {
      skip(k, 't', 'AE assigns a roving key its time (6.5 step 8)');
      if (rovingTimes) {
        const rt = rovingTimes[nextRoving++] as number;
        row(k, 'rovingTime', 'readback', rt, g.t, typeof rt === 'number' && Math.abs(g.t - rt) <= 1e-4);
      }
    } else row(k, 't', 'readback', w.t, g.t, Math.abs(g.t - w.t) <= timeRule);
    row(k, 'v', 'readback', w.v, g.v, sameValue(info.kind, g.v, w.v));
    row(k, 'interpIn', 'exact', wa.interpIn, ga?.interpIn, ga?.interpIn === wa.interpIn);
    row(k, 'interpOut', 'exact', wa.interpOut, ga?.interpOut, ga?.interpOut === wa.interpOut);
    if ((ir[k] as Keyframe<unknown>).hold === true) row(k, 'hold', 'exact', 'HOLD', ga?.interpOut, ga?.interpOut === 'HOLD');
    if (info.kind === 'hold') {
      skip(k, 'eases', 'TEXT_DOCUMENT keys take no ease (measured p04)');
      continue;
    }
    if (isRoving) skip(k, 'eases', 'AE assigns the eases of a roving key with its time (p16 h)');
    else {
      for (const side of ['In', 'Out'] as const) {
        const interp = side === 'In' ? wa.interpIn : wa.interpOut;
        const wl = side === 'In' ? wa.easeIn : wa.easeOut;
        const gl = side === 'In' ? ga?.easeIn : ga?.easeOut;
        row(k, `ease${side}.length`, 'exact', info.arity, gl?.length, gl?.length === info.arity);
        // roving on leaves a neighbour's written ease alone (p16 h: only turning it off again rewrites them, and nothing here
        // does), but a LINEAR side reads the segment's average, and the segment moved with the key
        if (interp !== 'BEZIER' && (want[side === 'In' ? k - 1 : k + 1]?.ae as AeKeyData | undefined)?.roving === true) {
          skip(k, `ease${side}`, 'a LINEAR side facing a roving key reads a segment AE re-timed (p16 h)');
          continue;
        }
        // AE derives the speed of an auto-Bezier key from its neighbours, nobody's literal number survives (p04 flags_set_true, p16 g)
        const literal = interp === 'BEZIER' && wa.temporalAutoBezier !== true;
        const slack = literal ? 0 : derivedNoise(info.kind, want, k) / Math.abs(speedUnit);
        const moved = literal ? 0 : lengthShare(want, got, interp === 'BEZIER' ? [k - 1, k] : [side === 'In' ? k - 1 : k], place, timeRule);
        // past the first or last key AE reads speed 0 whatever was written, on every family, and keeps the influence (p19)
        const outer = side === 'In' ? k === 0 : k === ir.length - 1;
        for (let n = 0; n < info.arity; n++) {
          const e = hasEase(wl, n) ?? hasEase(wl, 0);
          const a = hasEase(gl, n);
          for (const f of ['speed', 'influence'] as const) {
            const we = f === 'speed' && outer ? 0 : (e?.[f] as number);
            const ge = a?.[f];
            const derived = (x: number): boolean => readback(x, we) || (f === 'speed' && Math.abs(x - we) <= 1e-3 * Math.max(1, Math.abs(we)) + slack + moved * Math.abs(we));
            const ok = typeof ge === 'number' && (literal ? eqAeNumber(ge, we) || (f === 'speed' && speedTrip !== null && ge === (we / speedTrip) * speedTrip) : derived(ge));
            row(k, `${f}${side}[${n}]`, literal ? 'bit' : 'readback', we, ge, ok);
            // `expected` comes from the same build, so only the IR can say a speed was taken to AE's unit, and a literal ae key has no handle
            // for the handle tier to catch it with (L-19's reason, L-38)
            const written = f === 'speed' && literal && !outer && speedUnit !== 1 ? (side === 'In' ? ir[k]?.ae?.easeIn : ir[k]?.ae?.easeOut)?.[n]?.speed : undefined;
            if (written !== undefined) {
              // a track the emitter also scales holds the IR's speed times that scale, which the two documents' values give
              const held = (written * valueScale) / speedUnit;
              row(k, `speedUnit${side}[${n}]`, 'bit', held, we, valueScale === 1 ? we === held : Math.abs(we - held) <= 1e-12 * Math.abs(held));
            }
          }
        }
      }
    }
    for (const field of ['tanIn', 'tanOut'] as const) {
      const wt = wa[field];
      if (!wt) continue;
      const gt = ga?.[field];
      wt.forEach((x, n) => row(k, `${field}[${n}]`, 'bit', x, gt?.[n], typeof gt?.[n] === 'number' && eqTangent(gt[n] as number, x)));
    }
    for (const flag of ['temporalContinuous', 'temporalAutoBezier', 'spatialContinuous', 'spatialAutoBezier', 'roving'] as const) {
      if (wa[flag] === undefined) continue;
      row(k, flag, 'exact', wa[flag], ga?.[flag], ga?.[flag] === wa[flag]);
    }
  }
  if (info.kind !== 'hold') compareHandles(ir, want, got, info, skip, row, speedUnit);
}

/** What the emitter multiplies this track's values by: a time remap's 1 / fps, a calibrated effect's scale. 1 on anything that is not a plain number. */
function scaleBetween(ir: Keyframe<unknown>[], native: NativeKey[]): number {
  const k = ir.findIndex((key, i) => typeof key.v === 'number' && i + 1 < ir.length && ir[i + 1]?.v !== key.v);
  if (k < 0) return 1;
  const scale = ((native[k + 1]?.v as number) - (native[k]?.v as number)) / ((ir[k + 1]?.v as number) - (ir[k]?.v as number));
  return Number.isFinite(scale) && Math.abs(scale - 1) > 1e-9 ? scale : 1;
}

/** Per BEZIER segment and dimension: clampHandle of the IR handle against aeToHandles of the exported pair, absolute 1e-3 (P2-29). */
function compareHandles(ir: Keyframe<unknown>[], want: NativeKey[], got: NativeKey[], info: TrackInfo, skip: (key: number, field: string, reason: string) => void, row: Row, speedUnit: number): void {
  const kind = info.kind as EaseKind;
  // a handle comes from a speed in the units of its values per composition second, so a speed AE reads in comp heights or per layer
  // second goes back first: this is what makes the tier fail a build that wrote the IR's number, which every speed compare passes,
  // since AE stores what it is given (L-38, L-40)
  const inValues = (list: AeEase[]): AeEase[] => (speedUnit === 1 ? list : list.map((e) => ({ ...e, speed: e.speed * speedUnit })));
  for (let k = 0; k + 1 < ir.length; k++) {
    const a = ir[k] as Keyframe<unknown>;
    const b = ir[k + 1] as Keyframe<unknown>;
    const wa = (want[k] as NativeKey).ae as AeKeyData;
    const wb = (want[k + 1] as NativeKey).ae as AeKeyData;
    const bezierOut = wa.interpOut === 'BEZIER', bezierIn = wb.interpIn === 'BEZIER';
    if (!bezierOut || !bezierIn) {
      // interp and speeds are judged against `expected`, which comes from the same compile, and so does `ae` in the snapshot: only
      // the IR's own fields can say an ease went missing, so a hold is one the key asks for, not one the build reads
      const held = a.hold === true || (a.easeOut === undefined && a.ae?.interpOut === 'HOLD') || (b.easeIn === undefined && b.ae?.interpIn === 'HOLD');
      const eased = (a.easeOut !== undefined && !isDiagonal(a.easeOut)) || (b.easeIn !== undefined && !isDiagonal(b.easeIn));
      const hold = wa.interpOut === 'HOLD' || wb.interpIn === 'HOLD';
      if ((eased || hold) && !held) row(k, 'handle', 'exact', 'BEZIER', `${wa.interpOut} then ${wb.interpIn}`, false);
      // a straight segment with one side BEZIER (6.5 step 6) goes on to the diagonal below, that side alone
      if (eased || hold || held || (!bezierOut && !bezierIn)) continue;
    }
    if (wa.roving === true || wb.roving === true) {
      skip(k, 'handle', 'a roving key has no handle of its own (p16 h)');
      continue;
    }
    if (a.easeOut === undefined && b.easeIn === undefined) {
      skip(k, 'handle', 'no handles: an authored ae key, the bit tier covers it');
      continue;
    }
    if (wa.temporalAutoBezier === true || wb.temporalAutoBezier === true) {
      skip(k, 'handle', 'an auto-Bezier key: AE derives its speed, so the handle is not the IR one (p16 g)');
      continue;
    }
    const ga = (got[k] as NativeKey).ae;
    const gb = (got[k + 1] as NativeKey).ae;
    // a key with no eases to read: compareTrack has failed its rows, and a hand-edited export must not take the command down
    if (!Array.isArray(ga?.easeOut) || !Array.isArray(gb?.easeIn)) continue;
    const from = (got[k] as NativeKey).v;
    const to = (got[k + 1] as NativeKey).v;
    const seg = { from, to, tanOut: ga.tanOut, tanIn: gb.tanIn };
    // the length `expected` holds, the IR's: a written speed is what this tier reads, and the build worked it out for that length. A key off
    // the frame grid gives AE's segment its own, which `t` holds and the played tier reads (L-47)
    const pair = aeToHandles({ ...seg, dur: (want[k + 1] as NativeKey).t - (want[k] as NativeKey).t, kind, interpOut: ga.interpOut, interpIn: gb.interpIn, easeOut: inValues(ga.easeOut), easeIn: inValues(gb.easeIn) });
    const refOut = clampHandle(a.easeOut ?? { x: 1 / 6, y: 1 / 6 });
    const refIn = clampHandle(b.easeIn ?? { x: 5 / 6, y: 5 / 6 });
    // a straight segment named BEZIER (the rule of 6.5 step 6, an eased side on the far side of a key) has no handle to match, and
    // a recovered one anywhere but on the diagonal is a segment that does not run straight, whatever speed `expected` holds
    const straight = isDiagonal(a.easeOut) && isDiagonal(b.easeIn);
    for (let n = 0; n < info.arity; n++) {
      const size = kind === 'spatial' ? spatialLength(seg) : kind === 'shape' ? 1 : segmentDelta({ from, to }, kind, n);
      if (Math.abs(size) < ZERO_DELTA) {
        skip(k, `handle[${n}]`, 'a zero-delta dimension: its y is unrecoverable (11.1), the bit tier covers it');
        continue;
      }
      const sides: ['Out' | 'In', Handle, Handle][] = [['Out', refOut, pair.out], ['In', refIn, pair.in]];
      for (const [side, ref, back] of sides) {
        if (side === 'Out' ? !bezierOut : !bezierIn) continue;
        const r = handleAt(ref, n);
        const q = handleAt(back, n);
        const slack = handleNoise(kind, { from, to }, q.y - (side === 'In' ? 1 : 0), size);
        if (straight) {
          row(k, `handle${side}.diagonal[${n}]`, 'handle', q.x, q.y, Math.abs(q.y - q.x) <= 1e-3 + slack);
          continue;
        }
        row(k, `handle${side}.x[${n}]`, 'handle', r.x, q.x, Math.abs(q.x - r.x) <= 1e-3);
        row(k, `handle${side}.y[${n}]`, 'handle', r.y, q.y, Math.abs(q.y - r.y) <= 1e-3 + slack);
      }
    }
  }
}

/** The played tier of one track (L-39): each reading against the IR's curve at the comp time it was read at. */
function comparePlayed(input: PlayedInput & { got: NativeKey[]; timeRule: number }, pointer: string, row: Row, result: EaseCheckResult, observe: ((s: Omit<PlayedSample, 'comp' | 'layer' | 'pointer'>) => void) | undefined): void {
  const { ir, got, info } = input;
  if (info.kind === 'hold' || ir.length < 2) return;
  const counts = result.played;
  const track = new PlayedTrack(input);
  const fps = input.fps;
  // an export can hold anything, and this block says how much of the track was looked at, so it is held to what the exporter writes and
  // `every` is the exporter's rule, never the block's: an inflated one would turn segments nobody read into skips (L-52)
  const readings = input.readings as Partial<PlayedReadings> | null | undefined;
  const every = playedEvery(ir.length);
  const rows = new Map<number, unknown[]>();
  if (readings !== undefined) {
    const at = readings?.at;
    const threePoints = Array.isArray(at) && at.length === PLAYED_AT.length && at.every((x, j) => x === PLAYED_AT[j]);
    if (!threePoints) row(-1, 'played.at', 'played', PLAYED_AT, at, false);
    if (readings?.every !== every) row(-1, 'played.every', 'played', every, readings?.every, false);
    if (threePoints && Array.isArray(readings?.rows)) for (const r of readings.rows) if (Array.isArray(r)) rows.set(r[0] as number, r);
  }
  // the `t` row reads `expected`, from the same build, and a hold has no reading a late key would show in: only the IR can place a key
  ir.forEach((key, k) => {
    if (key.ae?.roving === true) return;
    const seconds = key.t / fps;
    const t = (got[k] as NativeKey).t;
    row(k, 'keyTime', 'played', seconds, t, Math.abs(t - seconds) <= input.timeRule);
  });
  for (let k = 0; k + 1 < ir.length; k++) {
    const a = ir[k] as Keyframe<unknown>;
    const b = ir[k + 1] as Keyframe<unknown>;
    if (asksHold(a)) continue;
    counts.segments++;
    const skip = (reason: string): void => {
      counts.skipped++;
      result.skipped.push({ pointer, key: k, field: 'played', reason });
    };
    const r = rows.get(k);
    if (r === undefined) {
      if (readings !== undefined && every > 1 && k % every !== 0) skip(`a track past 3,000 segments is read every ${every} segments`);
      else {
        if (readings === undefined) counts.unread++;
        row(k, 'played', 'played', 'readings', 'none', false);
      }
      continue;
    }
    const held = r.slice(1).filter((x) => flatten(x).length > 0).length;
    if (r.length !== PLAYED_AT.length + 1 || held !== PLAYED_AT.length) {
      row(k, 'played', 'played', PLAYED_AT.length, held, false);
      continue;
    }
    counts.judged++;
    const ta = (got[k] as NativeKey).t, tb = (got[k + 1] as NativeKey).t;
    const offGrid = track.offGrid(k);
    // on the grid a reading falls where the IR's own time says, so a late key shows here. Off it, within the time rule, the reading is a
    // fraction of AE's segment, `keyTime` holds where that segment sits, and what is left is what the reading itself does (L-47)
    const reach = READING_SLACK / (tb - ta);
    PLAYED_AT.forEach((f, j) => {
      const frame = (ta + (tb - ta) * f) * fps;
      const want = flatten(offGrid ? track.valueIn(k, f) : track.valueAt(frame));
      const reading = flatten(r[j + 1]);
      counts.readings++;
      const from = flatten((got[k] as NativeKey).v), to = flatten((got[k + 1] as NativeKey).v);
      observe?.({ key: k, at: f, kind: info.kind, frame, want, got: reading, from, to, curve: (f2) => flatten(track.valueAt(f2)) });
      const early = offGrid ? flatten(track.valueIn(k, f - reach)) : null;
      const late = offGrid ? flatten(track.valueIn(k, f + reach)) : null;
      const inTime = (n: number): number => (early !== null && late !== null ? Math.abs((late[n] as number) - (early[n] as number)) / 2 : 0);
      const bad = want.length !== reading.length ? 0 : want.findIndex((w, n) => !(Math.abs((reading[n] as number) - w) <= playedSlack(info.kind as EaseKind, from, to, n, track.reachOf(k, n), track.lengthOf(k)) + inTime(n)));
      row(k, `played[${f}]`, 'played', bad < 0 ? want : want[bad], bad < 0 ? reading : reading[bad], bad < 0);
    });
  }
}
