// The exit harness of Phase 2 (docs/dev-notes/phase2-contracts.md section 4): one comparison for the fake AE in CI and for live
// AE. It compares an ExportDoc with the build that produced it; nothing here knows how the ExportDoc arrived.
//
// The tiers: 'exact' is equality, 'readback' the 11.3 tolerances (what AE derives or stores with rounding), 'bit' the number
// rule below for what the bridge wrote literally, 'handle' 1e-3 absolute on the cubic handles the forward formulas recover
// from the exported speed and influence. Everything left out is listed in `skipped` with the rule that says so.
import { lookup } from '../ae/matchnames.ts';
import { trackInfoOf } from '../ae/track-info.ts';
import { qualifyPointer, toMatchPath } from '../ae/typed-map.ts';
import type { AeEase, AeKeyData, ExportDoc, ExportLayer, Handle, Keyframe, Layer, PropertyGroup, RawProperty, RunJson, Snapshot } from '../ir/types.ts';
import { walkTracks } from '../shared/compile.ts';
import { aeToHandles, handleAt, isDiagonal, segmentDelta, spatialLength } from '../shared/ease.ts';
import type { EaseKind, TrackInfo } from '../shared/index.ts';
import { rawTypeInfo, trackKind } from '../shared/kinds.ts';

export type EaseCheckTier = 'bit' | 'handle' | 'readback' | 'exact';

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
  pass: boolean;
}

export interface EaseCheckInput {
  snapshot: Snapshot; // .aeb/builds/<buildId>/snapshot.json: doc holds handles, authored and ae, after compile and plan
  expected: ExportDoc; // .aeb/builds/<buildId>/expected.export.json
  actual: ExportDoc; // through the folder channel (EVIDENCE/export-<nn>.aep) or the fake's runBundle
  run?: RunJson; // run.json of the same build: roving keys are then checked against rovingTimes
}

/**
 * A number as the live channel carries it. ExtendScript's String(number) writes at most 15 significant digits and at most 14
 * decimals: probe output printed by String(v) reads 29.9700012207031 and 667.334000667334, but 0.03336670003337, 0.01666666666667
 * and 0.00004170837508, which are 13 and 10 significant digits (p04 drift, evidence.jsx prints numbers with String). P2-3 names
 * only the first limit; below 1 the second one is the one that bites, so it is applied here too. Idempotent.
 */
function channelNumber(x: number): number {
  return Math.abs(x) >= 1 ? Number(x.toPrecision(15)) : Number(x.toFixed(14));
}

/** The tier 'bit' equality: equal after both are cut to what ExtendScript's String(number) writes (P2-3). */
export function eq15(a: number, b: number): boolean {
  return channelNumber(a) === channelNumber(b);
}

/** Every number in an ExportDoc cut to what live AE's channel carries, which the fake's Node String() does not do. */
export function channelPrecision(doc: ExportDoc): ExportDoc {
  return JSON.parse(JSON.stringify(doc), (_k, v: unknown) => (typeof v === 'number' ? channelNumber(v) : v)) as ExportDoc;
}

/** The handle compileAe actually compiled: x clamped to [0.01, 0.99]. The round trip compares against this, not the authored x (P2-29). */
export function clampHandle(h: Handle): Handle {
  const c = (x: number): number => (x < 0.01 ? 0.01 : x > 0.99 ? 0.99 : x);
  return { x: Array.isArray(h.x) ? h.x.map(c) : c(h.x), y: h.y };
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

/** 11.3: scalars 1e-3 x max(1, abs), colors 1/255, paths 1e-3 per vertex, text exact. A TextDocument is compared in full but for runs. */
function sameValue(kind: EaseKind | 'hold', a: unknown, b: unknown): boolean {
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

function tokenOf(layer: { ae: { comment?: string } }): string {
  return (layer.ae.comment ?? '').split(/\r\n|\r|\n/)[0] as string;
}

export function checkEases(input: EaseCheckInput): EaseCheckResult {
  const { snapshot, expected, actual, run } = input;
  const result: EaseCheckResult = { tracks: 0, keys: 0, compared: 0, byTier: { bit: 0, handle: 0, readback: 0, exact: 0 }, failures: [], skipped: [], pass: false };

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
      walkTracks(layer, (track, pointer) => {
        if (track.keys.length === 0) return;
        if (!expComp) {
          result.skipped.push({ pointer, key: -1, field: 'track', reason: `comp ${comp.id} is not reached from comps[0], so the build never exports it back` });
          return;
        }
        expLeaves ??= leaves(expComp);
        actLeaves ??= leaves(actComp);
        const row = (key: number, field: string, tier: EaseCheckTier, want: unknown, got: unknown, ok: boolean): void => {
          result.compared++;
          result.byTier[tier]++;
          if (!ok) result.failures.push({ comp: comp.id, token, pointer, key, field, tier, expected: want, actual: got });
        };
        let matchPath: string[];
        try {
          matchPath = toMatchPath(qualifyPointer(layer as never, pointer));
        } catch {
          result.skipped.push({ pointer, key: -1, field: 'track', reason: 'the pointer has no matchName path (a raw effect or an extra tree): typed-map does not name it' });
          return;
        }
        result.tracks++;
        result.keys += track.keys.length;
        const path = matchPath.join('/');
        const want = expLeaves?.byPath.get(path);
        const got = actLeaves?.byPath.get(path);
        if (!want?.keys) {
          row(-1, 'expected', 'exact', path, undefined, false);
          return;
        }
        if (!got?.keys) {
          row(-1, 'keys', 'exact', track.keys.length, got ? 0 : 'leaf missing', false);
          return;
        }
        compareTrack(track.keys, want.keys, got.keys, infoOf(pointer, layer, track), pointer, row, result, roving(run, token, path));
      });
    }
  }
  result.pass = result.tracks > 0 && result.failures.length === 0;
  return result;
}

function roving(run: RunJson | undefined, token: string, path: string): number[] | undefined {
  return run?.layers[token]?.rovingTimes?.[path];
}

type Row = (key: number, field: string, tier: EaseCheckTier, want: unknown, got: unknown, ok: boolean) => void;

function compareTrack(ir: Keyframe<unknown>[], want: NativeKey[], got: NativeKey[], info: TrackInfo, pointer: string, row: Row, result: EaseCheckResult, rovingTimes: number[] | undefined): void {
  row(-1, 'keys', 'exact', ir.length, got.length, ir.length === got.length && want.length === got.length);
  if (ir.length !== got.length || want.length !== got.length) return;
  const skip = (key: number, field: string, reason: string): void => {
    result.skipped.push({ pointer, key, field, reason });
  };
  let nextRoving = 0;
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
    } else row(k, 't', 'readback', w.t, g.t, Math.abs(g.t - w.t) <= 1e-4);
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
        if ((want[side === 'In' ? k - 1 : k + 1]?.ae as AeKeyData | undefined)?.roving === true) {
          skip(k, `ease${side}`, 'the side facing a roving key is AE\'s (p04 roving_firstKey reads an influence nobody set, p16 h)');
          continue;
        }
        // AE derives the speed of an auto-Bezier key from its neighbours, nobody's literal number survives (p04 flags_set_true, p16 g)
        const literal = interp === 'BEZIER' && wa.temporalAutoBezier !== true;
        for (let n = 0; n < info.arity; n++) {
          const e = hasEase(wl, n) ?? hasEase(wl, 0);
          const a = hasEase(gl, n);
          for (const f of ['speed', 'influence'] as const) {
            const we = e?.[f] as number;
            const ge = a?.[f];
            const ok = typeof ge === 'number' && (literal ? eq15(ge, we) : readback(ge, we));
            row(k, `${f}${side}[${n}]`, literal ? 'bit' : 'readback', we, ge, ok);
          }
        }
      }
    }
    for (const field of ['tanIn', 'tanOut'] as const) {
      const wt = wa[field];
      if (!wt) continue;
      const gt = ga?.[field];
      wt.forEach((x, n) => row(k, `${field}[${n}]`, 'bit', x, gt?.[n], typeof gt?.[n] === 'number' && eq15(gt[n] as number, x)));
    }
    for (const flag of ['temporalContinuous', 'temporalAutoBezier', 'spatialContinuous', 'spatialAutoBezier', 'roving'] as const) {
      if (wa[flag] === undefined) continue;
      row(k, flag, 'exact', wa[flag], ga?.[flag], ga?.[flag] === wa[flag]);
    }
  }
  if (info.kind !== 'hold') compareHandles(ir, want, got, info, skip, row);
}

/** Per BEZIER segment and dimension: clampHandle of the IR handle against aeToHandles of the exported pair, absolute 1e-3 (P2-29). */
function compareHandles(ir: Keyframe<unknown>[], want: NativeKey[], got: NativeKey[], info: TrackInfo, skip: (key: number, field: string, reason: string) => void, row: Row): void {
  const kind = info.kind as EaseKind;
  for (let k = 0; k + 1 < ir.length; k++) {
    const a = ir[k] as Keyframe<unknown>;
    const b = ir[k + 1] as Keyframe<unknown>;
    const wa = (want[k] as NativeKey).ae as AeKeyData;
    const wb = (want[k + 1] as NativeKey).ae as AeKeyData;
    if (wa.interpOut !== 'BEZIER' || wb.interpIn !== 'BEZIER') continue;
    if (wa.roving === true || wb.roving === true) {
      skip(k, 'handle', 'a roving key has no handle of its own (p16 h)');
      continue;
    }
    if (a.easeOut === undefined && b.easeIn === undefined) {
      skip(k, 'handle', 'no handles: an authored ae key, the bit tier covers it');
      continue;
    }
    if (isDiagonal(a.easeOut) && isDiagonal(b.easeIn)) {
      skip(k, 'handle', 'a diagonal handle compiles to LINEAR and is compared as LINEAR (P2-29)');
      continue;
    }
    if (wa.temporalAutoBezier === true || wb.temporalAutoBezier === true) {
      skip(k, 'handle', 'an auto-Bezier key: AE derives its speed, so the handle is not the IR one (p16 g)');
      continue;
    }
    const ga = (got[k] as NativeKey).ae as AeKeyData;
    const gb = (got[k + 1] as NativeKey).ae as AeKeyData;
    const from = (got[k] as NativeKey).v;
    const to = (got[k + 1] as NativeKey).v;
    const seg = { from, to, tanOut: ga.tanOut, tanIn: gb.tanIn };
    const pair = aeToHandles({ ...seg, dur: (got[k + 1] as NativeKey).t - (got[k] as NativeKey).t, kind, interpOut: ga.interpOut, interpIn: gb.interpIn, easeOut: ga.easeOut, easeIn: gb.easeIn });
    const refOut = clampHandle(a.easeOut ?? { x: 1 / 6, y: 1 / 6 });
    const refIn = clampHandle(b.easeIn ?? { x: 5 / 6, y: 5 / 6 });
    for (let n = 0; n < info.arity; n++) {
      const size = kind === 'spatial' ? spatialLength(seg) : kind === 'shape' ? 1 : segmentDelta({ from, to }, kind, n);
      if (Math.abs(size) < ZERO_DELTA) {
        skip(k, `handle[${n}]`, 'a zero-delta dimension: its y is unrecoverable (11.1), the bit tier covers it');
        continue;
      }
      const sides: ['Out' | 'In', Handle, Handle][] = [['Out', refOut, pair.out], ['In', refIn, pair.in]];
      for (const [side, ref, back] of sides) {
        const r = handleAt(ref, n);
        const q = handleAt(back, n);
        row(k, `handle${side}.x[${n}]`, 'handle', r.x, q.x, Math.abs(q.x - r.x) <= 1e-3);
        row(k, `handle${side}.y[${n}]`, 'handle', r.y, q.y, Math.abs(q.y - r.y) <= 1e-3);
      }
    }
  }
}
