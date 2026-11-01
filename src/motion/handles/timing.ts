// comp.fps and comp.duration (section 7.2 Comp timing, ruling P2-31).
import { trackInfoOf } from '../../ae/track-info.ts';
import type { AeirProject, Animated, Authored, BakeInfo, Comp, Keyframe, Layer, Marker } from '../../ir/types.ts';
import { holdsKeys, walkTracks } from '../../shared/compile.ts';
import { aeToHandles } from '../../shared/index.ts';
import { trackKind } from '../../shared/kinds.ts';
import { mapAnimated } from '../../plan/util.ts';
import { MotionError, motionItem } from '../errors.ts';
import type { MotionState } from '../types.ts';

type KeyedTrack = { keys: Keyframe<unknown>[]; baked?: BakeInfo; unbaked?: BakeInfo; authored?: Authored };

/** Handles from an `ae` block before it is dropped (3.2), or a key that held only the block would read KEY_NO_EASE (P2-31). */
function handlesFromAe(keys: Keyframe<unknown>[], pointer: string, layer: Layer, fps: number): void {
  const info = trackInfoOf(pointer, layer) ?? trackKind(pointer, keys[0]?.v);
  for (let j = 0; j + 1 < keys.length; j++) {
    const a = keys[j] as Keyframe<unknown>;
    const b = keys[j + 1] as Keyframe<unknown>;
    if (a.ae === undefined || b.ae === undefined) continue;
    if (info.kind === 'hold') {
      a.hold = true;
      continue;
    }
    if (a.easeOut !== undefined && b.easeIn !== undefined) continue;
    const h = aeToHandles({
      from: a.v, to: b.v, dur: (b.t - a.t) / fps, kind: info.kind, interpOut: a.ae.interpOut, interpIn: b.ae.interpIn,
      easeOut: a.ae.easeOut, easeIn: b.ae.easeIn, tanOut: a.ae.tanOut, tanIn: b.ae.tanIn,
    });
    if (h.hold) a.hold = true;
    else {
      a.easeOut ??= h.out;
      b.easeIn ??= h.in;
    }
  }
  if (info.kind === 'hold' && keys.length > 0) (keys[keys.length - 1] as Keyframe<unknown>).hold = true;
  for (const k of keys) delete k.ae;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether a key is one of a bake's samples, where a lower rate is meant to thin the keys out. */
function inBake(track: KeyedTrack, t: number): boolean {
  const b = track.baked;
  return b !== undefined && t >= b.from && t <= b.to;
}

function rescaleKeys(state: MotionState, track: KeyedTrack, comp: Comp, layer: Layer, pointer: string, factor: number): void {
  handlesFromAe(track.keys, pointer, layer, comp.fps);
  const out: Keyframe<unknown>[] = [];
  track.keys.forEach((key, i) => {
    const exact = key.t * factor;
    const t = Math.round(exact);
    const at = `${layer.id}${pointer}/keys/${i}`;
    if (Math.abs(t - exact) > 1e-9) state.report.push(motionItem('info', 'TIME_ROUNDED', `"${layer.name}" ${pointer}: key at frame ${key.t} lands on ${exact} at the new rate, rounded to ${t}`, at));
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.t === t) {
      // a step of one frame keeps a frame between its keys while one is free, or the track ramps from the earlier key to the next
      const before = out[out.length - 2];
      if (!same(prev.v, key.v) && !inBake(track, key.t) && t > 0 && (before === undefined || before.t < t - 1)) {
        prev.t = t - 1;
        out.push({ ...key, t });
        return;
      }
      // two keys on one frame: dense keys at a lower rate. The track's last key keeps its value, so it ends where it ended
      const lost = !same(prev.v, key.v) && !inBake(track, key.t);
      state.report.push(motionItem(lost ? 'warn' : 'info', 'TIME_ROUNDED', `"${layer.name}" ${pointer}: two keys landed on frame ${t}, one was dropped`, at));
      if (i === track.keys.length - 1) out[out.length - 1] = { ...key, t };
      return;
    }
    out.push({ ...key, t });
  });
  track.keys = out;
  if (track.baked !== undefined) rescaleBake(track.baked, factor);
  if (track.unbaked !== undefined) rescaleBake(track.unbaked, factor);
  rescaleAuthored(track.authored, factor);
}

function rescaleAuthored(authored: Authored | undefined, factor: number): void {
  if (authored === undefined || authored.kind !== 'spring') return;
  authored.at = Math.round(authored.at * factor);
  authored.settleFrame = Math.round(authored.settleFrame * factor);
}

/** The frames a bake record names, so unbake still finds its keys at the new rate. */
function rescaleBake(info: BakeInfo, factor: number): void {
  info.from = Math.round(info.from * factor);
  info.to = Math.round(info.to * factor);
  if (info.source === undefined) return;
  for (const key of info.source.keys) key.t = Math.round(key.t * factor);
  for (const run of info.source.runs) {
    run.from = Math.round(run.from * factor);
    run.to = Math.round(run.to * factor);
    rescaleAuthored(run.authored, factor);
  }
}

function rescaleMarkers(markers: Marker[], factor: number): void {
  for (const m of markers) {
    m.t = Math.round(m.t * factor);
    if (m.duration !== undefined) m.duration = Math.round(m.duration * factor);
  }
}

/**
 * Time remap values are frames of the nested comp, so they follow that comp's own change of rate, and so do the speeds of an `ae`
 * block, in frames per second (P2-30): handlesFromAe reads the two together, and the host's rate may not be changing at all.
 */
function rescaleRemap(track: Animated<number>, factor: number): Animated<number> {
  return factor === 1 ? track : mapAnimated(track, (v) => v * factor, factor);
}

export function setFps(state: MotionState, fps: number): void {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) throw new MotionError('MOTION_SCRIPT_INVALID', `comp.fps(n): n must be a positive number, got ${String(fps)}`);
  const doc = state.doc;
  if (doc.comps.every((c) => c.fps === fps)) return;
  if (state.options.noRescale === true && holdsKeys(doc)) {
    throw new MotionError('MOTION_RESCALE_REFUSED', `comp.fps(${fps}) would rescale the keys of this document, and --no-rescale forbids it`);
  }
  const factors = new Map(doc.comps.map((c) => [c.id, fps / c.fps] as const));
  for (const comp of doc.comps) {
    const factor = factors.get(comp.id) as number;
    for (const layer of comp.layers) {
      if (layer.kind === 'precomp' && layer.timeRemap !== undefined) layer.timeRemap = rescaleRemap(layer.timeRemap, factors.get(layer.comp) ?? 1);
      if (factor === 1) continue;
      walkTracks(layer, (track, pointer) => rescaleKeys(state, track as KeyedTrack, comp, layer, pointer, factor));
      layer.inPoint = Math.round(layer.inPoint * factor);
      layer.outPoint = Math.round(layer.outPoint * factor);
      layer.startTime = Math.round(layer.startTime * factor);
      rescaleMarkers(layer.markers, factor);
    }
    if (factor === 1) continue;
    comp.durationFrames = Math.max(1, Math.round(comp.durationFrames * factor));
    if (comp.workArea !== undefined) comp.workArea = [Math.round(comp.workArea[0] * factor), Math.round(comp.workArea[1] * factor)];
    rescaleMarkers(comp.markers, factor);
    comp.fps = fps;
  }
}

/** One comp to a new length: every outPoint and the work area follow. Returns the layers it cut. */
function resize(comp: Comp, frames: number): Layer[] {
  const old = comp.durationFrames;
  const cut: Layer[] = [];
  for (const layer of comp.layers) {
    if (layer.outPoint > frames) {
      // a layer that only starts past the end keeps its in point: an out point before it would mean nothing
      layer.outPoint = Math.max(layer.inPoint, frames);
      cut.push(layer);
    } else if (frames > old && layer.outPoint === old) {
      layer.outPoint = frames;
    }
  }
  if (comp.workArea !== undefined) {
    const [a, b] = comp.workArea;
    const end = b > frames || (frames > old && b === old) ? frames : b;
    const start = Math.min(a, end);
    comp.workArea = start < end ? [start, end] : [0, frames];
  }
  comp.durationFrames = frames;
  return cut;
}

/**
 * What a lengthened comp nests has to last as long, or everything inside a precomp goes blank at the old end while the main comp
 * runs on (ruling L-15). A precomp layer that ran to the old end, over a comp that ended there too, takes that comp along, all the
 * way down, by what the layer's stretch plays of it (L-25). A time remap decides its own frames, a reversed layer plays its comp
 * from the end, and a comp that ended elsewhere was cut that way on purpose.
 */
function lengthenNested(doc: AeirProject, comp: Comp, old: number, seen: Set<Comp>, grown: Comp[]): void {
  for (const layer of comp.layers) {
    const stretch = (layer.kind === 'precomp' ? layer.stretch ?? 100 : 100) / 100;
    if (layer.kind !== 'precomp' || layer.timeRemap !== undefined || stretch <= 0 || layer.outPoint !== comp.durationFrames) continue;
    const nested = doc.comps.find((c) => c.id === layer.comp);
    if (nested === undefined || seen.has(nested)) continue;
    // nested frames a host frame plays: its rate over the host's, and a stretch of 200 plays half as many
    const rate = nested.fps / comp.fps / stretch;
    const ended = Math.round((old - layer.startTime) * rate);
    // up, or a low nested rate ends short of the host and its last frames are blank; less the float noise of the division
    const needs = Math.ceil((comp.durationFrames - layer.startTime) * rate - 1e-9);
    if (nested.durationFrames !== ended || needs <= ended) continue;
    seen.add(nested);
    resize(nested, needs);
    grown.push(nested);
    lengthenNested(doc, nested, ended, seen, grown);
  }
}

/**
 * A spring the old end stopped still stops there, snapping to its target at a frame that is no longer the end of anything. The script
 * asked for this order, so the keys stand, and the warning says what writing the lines the other way round would give.
 */
function warnCutSprings(state: MotionState, comp: Comp, end: number): void {
  for (const layer of comp.layers) {
    walkTracks(layer, (track, pointer) => {
      const { baked } = track as KeyedTrack;
      const runs = baked === undefined ? [] : baked.source?.runs ?? [baked];
      for (const run of runs) {
        if (run.kind !== 'spring' || run.settled !== 'compEnd' || run.to !== end) continue;
        state.report.push(motionItem('warn', 'SPRING_CLIPPED', `"${layer.name}" ${pointer}: the spring from frame ${run.from} was stopped at frame ${end} by the comp end, and comp ${comp.name} now runs on to frame ${comp.durationFrames}, so it still snaps to its target at frame ${end}. Write comp.duration above the spring`, `${layer.id}${pointer}`, { from: run.from, to: run.to, end: comp.durationFrames }));
      }
    });
  }
}

/**
 * Shorter: the bound comp's outPoints and work area clamp, and COMP_CUT names what was cut. Longer: a layer or work area that ran to
 * the old end runs to the new one, or the design would vanish at the old end, and so does what the comp nests (L-15). A longer
 * comp's nested comps are the only others this touches: a shorter one leaves them as they were, since nothing shows past its end.
 */
export function setDuration(state: MotionState, frames: number): void {
  const comp = state.comp;
  if (frames <= 0) throw new MotionError('MOTION_SCRIPT_INVALID', `comp.duration: a comp lasts at least one frame, got ${frames}`);
  const old = comp.durationFrames;
  if (frames === old) return;
  const ends = new Map(state.doc.comps.map((c) => [c, c.durationFrames] as const));
  const cut = resize(comp, frames);
  if (frames > old) {
    const grown: Comp[] = [];
    lengthenNested(state.doc, comp, old, new Set([comp]), grown);
    for (const c of [comp, ...grown]) warnCutSprings(state, c, ends.get(c) as number);
    if (grown.length > 0) {
      const shown = grown.slice(0, 8).map((c) => `${c.name} (${c.durationFrames})`).join(', ');
      state.report.push(motionItem('info', 'COMP_NESTED_LENGTHENED', `comp ${comp.name} went from ${old} to ${frames} frames, and ${grown.length} comp(s) it nests went with it: ${shown}${grown.length > 8 ? `, and ${grown.length - 8} more` : ''}`, comp.id, { comps: grown.map((c) => c.id) }));
    }
  }
  if (cut.length > 0) {
    const names = cut.slice(0, 8).map((l) => l.name).join(', ');
    const more = cut.length > 8 ? `, and ${cut.length - 8} more` : '';
    state.report.push(motionItem('info', 'COMP_CUT', `comp ${comp.name} went from ${old} to ${frames} frames and cut ${cut.length} layer(s): ${names}${more}`, comp.id, { layers: cut.map((l) => l.id) }));
  }
}
