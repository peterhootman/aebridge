// compileKeys (section 4: a thin wrapper over shared.compileAe) and the overshoot rule (P2-8), owner motion-compile.
import { lookup } from '../ae/matchnames.ts';
import { matchNameOf, trackInfoOf } from '../ae/track-info.ts';
import { get as calibrationGet } from '../calibration.ts';
import type { AeirProject, Comp, Keyframe, Layer, ReportItem } from '../ir/types.ts';
import { compileAe } from '../shared/index.ts';
import { sideSeparates, walkTracks } from '../shared/compile.ts';
import { trackKind } from '../shared/kinds.ts';
import { bakeSegments, segmentOvershoots, type KeyedTrack } from './keys.ts';
import type { KeyContext } from './types.ts';

/** Every key gets its ae block, with the same track table the build uses. Complete: nothing more belongs here. */
export function compileKeys(doc: AeirProject): AeirProject {
  return compileAe(doc, { kindOf: (pointer, layer) => trackInfoOf(pointer, layer) });
}

/**
 * The AE range of a property in IR units, when matchnames.json gives one (the build refuses values past it, IR_VALUE_RANGE). A time
 * remap has no row to read it from: AE holds it to the nested comp's length, in that comp's frames (L-37).
 */
export function rangeOf(pointer: string, layer: Layer, comps: readonly Comp[]): [number, number] | null {
  if (pointer === '/timeRemap' && layer.kind === 'precomp') {
    const nested = comps.find((c) => c.id === layer.comp);
    return nested === undefined ? null : [0, nested.durationFrames];
  }
  try {
    const row = lookup(matchNameOf(pointer, layer));
    if (!row?.range) return null;
    const cal = row.calibration;
    // a raw effect's param holds AE's own units: no emitter scales it
    const raw = pointer.includes('/params/');
    const scale = !raw && cal && cal.appliedBy === 'emitter' && !cal.key.startsWith('commands.') ? (calibrationGet(cal.key, '26.5', 'mac').value as number) : 1;
    return [(row.range[0] ?? -Infinity) / scale, (row.range[1] ?? Infinity) / scale];
  } catch {
    return null;
  }
}

/** The KeyContext of a track reached through a document walk: the form the compile would read it in. */
export function trackContext(doc: AeirProject, comp: Comp, layer: Layer, pointer: string, track: { keys: Keyframe<unknown>[] }, report: ReportItem[]): KeyContext {
  const range = rangeOf(pointer, layer, doc.comps);
  return {
    ...(range === null ? {} : { range }),
    fps: comp.fps > 0 ? comp.fps : 30,
    compEnd: comp.durationFrames,
    layerId: layer.id,
    pointer,
    info: trackInfoOf(pointer, layer) ?? trackKind(pointer, track.keys[0]?.v),
    separable: pointer === '/transform/position',
    report,
  };
}

/** A walked track takes on a rewritten form in place; fields only a raw effect track has (type, mn) stay. */
export function replaceTrack(track: object, next: KeyedTrack<unknown>): void {
  const t = track as Record<string, unknown>;
  for (const field of ['keys', 'authored', 'baked', 'unbaked', 'expression', 'owner']) delete t[field];
  Object.assign(t, next);
}

/**
 * Bakes (BakeInfo kind 'overshoot') what cannot hold y outside [0, 1]: see P2-8 and ruling L-3. Runs before compileKeys. These
 * handles do not survive the compile: AE stores a negative speed as 0 on spatial, COLOR and SHAPE properties (measured p04, p16 d,
 * p17 j), and a speed past the segment comes back from aeToHandles with its influence cut on spatial and SHAPE tracks, so the
 * overshoot would go silently. OneD, TwoD and ThreeD keep a negative speed and stay keys. A joint layer Position has
 * a way out, separating (shared.applySeparatedRule), unless --no-separate closes it or an ae block already pins the joint
 * property. `report` defaults to the returned document's own report.
 */
export function bakeOvershoot(doc: AeirProject, o: { noSeparate: boolean; report?: ReportItem[] }): AeirProject {
  const out = structuredClone(doc);
  const report = o.report ?? out.report;
  for (const comp of out.comps) {
    for (const layer of comp.layers) {
      walkTracks(layer, (track, pointer) => {
        if (track.keys.length < 2) return;
        const ctx = trackContext(out, comp, layer, pointer, track, report);
        if (ctx.info.kind !== 'spatial' && ctx.info.kind !== 'shape' && ctx.info.kind !== 'color') return;
        const curved = track.keys.some((k) => k.to !== undefined || k.ti !== undefined);
        if (ctx.separable && !o.noSeparate && !curved && !track.keys.some((k) => k.ae !== undefined)) return;
        const bakes = ctx.separable && (o.noSeparate || curved)
          ? (a: Keyframe<unknown>, b: Keyframe<unknown>): boolean => sideSeparates(a.easeOut) || sideSeparates(b.easeIn)
          : segmentOvershoots;
        const next = bakeSegments(track as KeyedTrack<unknown>, bakes, ctx);
        if (next) replaceTrack(track, next);
      });
    }
  }
  return out;
}
