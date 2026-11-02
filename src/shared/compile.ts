// compileAe: write an exact `ae` block on every keyframe that lacks one, from its cubic handles.
// Keys that already carry an `ae` block are authoritative and left alone (zero-delta segments among
// them: their speed cannot be recovered from handles). The joint-spatial versus separated-dimensions
// rule is applied to layer Position first: the joint ThreeD_SPATIAL property carries one scalar ease
// per side and only 0 <= y <= 1, so per-dimension or overshooting handles move the track to
// `{ separated: true, x, y }` with `ae.dimensionsSeparated = true` and two OneD tracks.
import type { AeEase, AeKeyData, AeirProject, Animated, Authored, BakeInfo, Handle, Keyframe, Layer } from '../ir/types.ts';
import { defaultEase, handleAt, handlesToAe, isDiagonal } from './ease.ts';
import { rawTypeInfo, trackKind, type TrackInfo } from './kinds.ts';
import type { HandleSegment } from './types.ts';

export interface CompileOptions {
  // Override the track table (matchnames.ts can supply the live arity); return undefined to fall back.
  kindOf?: ((pointer: string, layer: Layer, sample: unknown) => TrackInfo | undefined) | undefined;
}

type KeyedTrack = { keys: Keyframe<unknown>[]; type?: string; mn?: string };

const SKIP_SUBTREES = new Set(['origin', 'createdBy', 'authored', 'baked', 'ae']);

function isTrack(o: unknown): o is KeyedTrack {
  return !!o && typeof o === 'object' && !Array.isArray(o) && Array.isArray((o as { keys?: unknown }).keys);
}

// Visit every keyed track under a layer with its layer-relative JSON pointer.
export function walkTracks(layer: Layer, visit: (track: KeyedTrack, pointer: string) => void): void {
  const stack: { node: unknown; pointer: string }[] = [{ node: layer, pointer: '' }];
  while (stack.length) {
    const { node, pointer } = stack.pop() as { node: unknown; pointer: string };
    if (!node || typeof node !== 'object') continue;
    if (isTrack(node)) { visit(node, pointer); continue; }
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) stack.push({ node: node[i], pointer: pointer + '/' + i });
      continue;
    }
    for (const key of Object.keys(node).reverse()) {
      if (pointer === '' && SKIP_SUBTREES.has(key)) continue;
      if (key === 'origin' || key === 'authored' || key === 'baked' || key === 'createdBy') continue;
      stack.push({ node: (node as Record<string, unknown>)[key], pointer: pointer + '/' + key });
    }
  }
}

/** Whether any layer of any comp holds a key. */
export function holdsKeys(doc: { comps: { layers: Layer[] }[] }): boolean {
  let keyed = false;
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      walkTracks(layer, (track) => {
        if (track.keys.length > 0) keyed = true;
      });
    }
  }
  return keyed;
}

function hasYOutside01(h: Handle | undefined): boolean {
  if (!h) return false;
  const ys = Array.isArray(h.y) ? h.y : [h.y];
  return ys.some((y) => y < 0 || y > 1);
}

function sharesOneEase(h: Handle | undefined): boolean {
  if (!h) return true;
  const xs = Array.isArray(h.x) ? h.x : [h.x];
  const ys = Array.isArray(h.y) ? h.y : [h.y];
  return xs.every((x) => Math.abs(x - (xs[0] ?? 0)) < 1e-9) && ys.every((y) => Math.abs(y - (ys[0] ?? 0)) < 1e-9);
}

function axisHandle(h: Handle | undefined, k: number): Handle | undefined {
  if (!h) return undefined;
  const c = handleAt(h, k);
  return { x: [c.x], y: [c.y] };
}

// Whether one side of a joint Position cannot stay on the joint property: per-dimension handles, or y outside [0, 1].
export function sideSeparates(h: Handle | undefined): boolean {
  return !sharesOneEase(h) || hasYOutside01(h);
}

function axisKey(key: Keyframe<unknown>, k: number): Keyframe<number> {
  const out: Keyframe<number> = { t: key.t, v: (key.v as number[])[k] ?? 0 };
  const eo = axisHandle(key.easeOut, k), ei = axisHandle(key.easeIn, k);
  if (eo) out.easeOut = eo;
  if (ei) out.easeIn = ei;
  if (key.hold) out.hold = true;
  return out;
}

function axisAuthored(a: Authored, k: number): Authored {
  if (a.kind !== 'spring') return a;
  return { ...a, from: (a.from as number[])[k] ?? 0, to: (a.to as number[])[k] ?? 0 };
}

// What a bake recorded in Position values, as one axis of them: unbake runs on the separated tracks.
function axisBake(b: BakeInfo, k: number): BakeInfo {
  if (!b.source) return b;
  const runs = b.source.runs.map((run) => (run.authored ? { ...run, authored: axisAuthored(run.authored, k) } : run));
  return { ...b, source: { keys: b.source.keys.map((key) => axisKey(key, k)), runs } };
}

// The joint-spatial versus separated-dimensions rule for a layer's Position.
export function applySeparatedRule(layer: Layer): void {
  const pos = layer.transform.position;
  if ('separated' in pos) return;
  const flagged = layer.ae.dimensionsSeparated === true;
  if (!('keys' in pos)) {
    if (flagged) {
      const v = pos.k;
      layer.transform.position = { separated: true, x: { k: v[0] }, y: { k: v[1] } };
    }
    return;
  }
  const keys = pos.keys;
  if (keys.some((k) => k.ae !== undefined)) return;   // ae blocks were written for the joint property
  const needs = flagged || keys.some((k) => sideSeparates(k.easeOut) || sideSeparates(k.easeIn));
  if (!needs) return;
  const axis = (k: number): Animated<number> => {
    const track: Animated<number> = { keys: keys.map((key) => axisKey(key, k)) };
    if (pos.authored) track.authored = axisAuthored(pos.authored, k);
    if (pos.baked) track.baked = axisBake(pos.baked, k);
    if (pos.owner) track.owner = pos.owner;
    if (pos.expression !== undefined) track.expression = pos.expression;
    return track;
  };
  layer.transform.position = { separated: true, x: axis(0), y: axis(1) };
  layer.ae.dimensionsSeparated = true;
}

/**
 * The layers a compile separated while their Position held tangents, which a OneD track cannot hold: a curve straightened on every
 * segment. A motion run bakes such a segment first, so this is a document that reached a build straight from an import.
 */
export function curvesLost(before: AeirProject, after: AeirProject): Layer[] {
  const lost: Layer[] = [];
  after.comps.forEach((comp, c) => {
    comp.layers.forEach((layer, l) => {
      const was = before.comps[c]?.layers[l]?.transform.position;
      if (was === undefined || 'separated' in was || !('keys' in was) || !('separated' in layer.transform.position)) return;
      if (was.keys.some((k) => k.to !== undefined || k.ti !== undefined)) lost.push(layer);
    });
  });
  return lost;
}

/**
 * The expressions a compile left behind, as pointers: the rule above turns a static Position flagged separated into two axes, and they
 * take no text. Written for one joint property, an expression there would return an array on a 1D axis, which is an error on After Effects
 * that nothing here has read, so the rule does not carry it as it does on a keyed track. An empty text is no expression (L-58).
 */
export function expressionsLost(before: AeirProject, after: AeirProject): string[] {
  const lost: string[] = [];
  after.comps.forEach((comp, c) => {
    comp.layers.forEach((layer, l) => {
      const was = before.comps[c]?.layers[l]?.transform.position;
      if (was === undefined || 'separated' in was || 'keys' in was || !was.expression || !('separated' in layer.transform.position)) return;
      lost.push(`/comps/${c}/layers/${l}/transform/position/expression`);
    });
  });
  return lost;
}

function pad(v: number[] | undefined, dims: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < dims; i += 1) out.push(v?.[i] ?? 0);
  return out;
}

function segment(keys: Keyframe<unknown>[], j: number, fps: number): HandleSegment {
  const a = keys[j] as Keyframe<unknown>, b = keys[j + 1] as Keyframe<unknown>;
  const seg: HandleSegment = { from: a.v, to: b.v, dur: (b.t - a.t) / fps };
  if (a.easeOut) seg.easeOut = a.easeOut;
  if (b.easeIn) seg.easeIn = b.easeIn;
  if (a.to) seg.tanOut = a.to;
  if (b.ti) seg.tanIn = b.ti;
  return seg;
}

function sideType(seg: HandleSegment, holdOut: boolean): 'LINEAR' | 'BEZIER' | 'HOLD' {
  if (holdOut) return 'HOLD';
  return isDiagonal(seg.easeOut) && isDiagonal(seg.easeIn) ? 'LINEAR' : 'BEZIER';
}

// Compile one track in place. Keys are assumed ascending in t (lint enforces it).
export function compileTrack(track: KeyedTrack, info: TrackInfo, fps: number): void {
  const keys = track.keys;
  const n = keys.length;
  for (let j = 0; j < n; j += 1) {
    const key = keys[j] as Keyframe<unknown>;
    if (key.ae) continue;
    if (info.kind === 'hold') {
      key.ae = { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] };
      continue;
    }
    const kind = info.kind;
    const arity = info.arity;
    const segOut = j < n - 1 ? segment(keys, j, fps) : undefined;
    const segIn = j > 0 ? segment(keys, j - 1, fps) : undefined;
    const prevHold = j > 0 && (keys[j - 1] as Keyframe<unknown>).hold === true;
    let interpOut: AeKeyData['interpOut'];
    let interpIn: AeKeyData['interpIn'];
    let easeOut: AeEase[];
    let easeIn: AeEase[];
    if (segOut) {
      interpOut = sideType(segOut, key.hold === true);
      easeOut = interpOut === 'HOLD' ? defaultEase(arity) : handlesToAe({ ...segOut, side: 'out' }, arity, kind);
    } else {
      interpOut = key.hold === true ? 'HOLD' : 'LINEAR';
      easeOut = defaultEase(arity);
    }
    if (segIn) {
      interpIn = prevHold ? 'HOLD' : sideType(segIn, false);
      easeIn = interpIn === 'HOLD' ? defaultEase(arity) : handlesToAe({ ...segIn, side: 'in' }, arity, kind);
    } else {
      interpIn = interpOut === 'HOLD' ? 'HOLD' : interpOut;
      easeIn = defaultEase(arity);
    }
    if (!segOut && segIn && interpOut !== 'HOLD') interpOut = interpIn === 'HOLD' ? 'LINEAR' : interpIn;
    // A key cannot stay LINEAR on one side and BEZIER on the other once eased: setTemporalEaseAtKey turns both sides
    // BEZIER, and a LINEAR re-assert discards the ease (section 6.5 steps 5 and 6, measured p04). The linear side's ease
    // is already the segment's average speed at influence 100 / 6, which is what AE reports, so naming it BEZIER makes
    // the IR equal the readback.
    if (interpIn === 'LINEAR' && interpOut === 'BEZIER') interpIn = 'BEZIER';
    if (interpOut === 'LINEAR' && interpIn === 'BEZIER') interpOut = 'BEZIER';
    const ae: AeKeyData = { interpIn, interpOut, easeIn, easeOut };
    if (interpIn === 'BEZIER' || interpOut === 'BEZIER') {
      ae.temporalContinuous = false;
      ae.temporalAutoBezier = false;
    }
    if (kind === 'spatial') {
      const dims = info.tanDims ?? 2;
      ae.tanIn = pad(key.ti, dims);
      ae.tanOut = pad(key.to, dims);
      ae.spatialContinuous = false;
      ae.spatialAutoBezier = false;
    }
    key.ae = ae;
  }
}

function sampleOf(track: KeyedTrack): unknown { return track.keys[0]?.v; }

export function compileAe(doc: AeirProject, opts: CompileOptions = {}): AeirProject {
  const out = structuredClone(doc);
  for (const comp of out.comps) {
    const fps = comp.fps > 0 ? comp.fps : 30;
    for (const layer of comp.layers) {
      applySeparatedRule(layer);
      walkTracks(layer, (track, pointer) => {
        if (track.keys.length === 0) return;
        const sample = sampleOf(track);
        let info = opts.kindOf?.(pointer, layer, sample);
        if (!info && typeof track.type === 'string' && typeof track.mn === 'string') info = rawTypeInfo(track.type);
        if (!info) info = trackKind(pointer, sample);
        compileTrack(track, info, fps);
      });
    }
  }
  return out;
}

