// bake and unbake over a whole document (section 4 motion row, ruling P2-24), owner motion-compile. The track math is in keys.ts;
// here are the walk and the one thing a track cannot know: the range After Effects accepts for its property.
import type { AeirProject, Keyframe, Layer, ReportItem } from '../ir/types.ts';
import { walkTracks } from '../shared/compile.ts';
import { bakeOvershoot, rangeOf, replaceTrack, trackContext } from './compile.ts';
import { motionItem } from './errors.ts';
import { rebakeTrack, unbakeTrack, type KeyedTrack } from './keys.ts';

function eachTrack(doc: AeirProject, visit: (track: KeyedTrack<unknown>, pointer: string, layer: Layer, comp: AeirProject['comps'][number]) => void): void {
  for (const comp of doc.comps) {
    for (const layer of comp.layers) walkTracks(layer, (track, pointer) => visit(track as KeyedTrack<unknown>, pointer, layer, comp));
  }
}

/**
 * A baked overshoot is a value, not a handle: a spring into opacity 100 keys 103, which After Effects refuses, and the build with
 * it. keys.ts stops a sample at the range as it writes it, before a smooth bake seals its speeds from those values. This is for what
 * arrived baked, a Figma Motion import or a document from an older run: the samples stop at the range, as the render would.
 */
export function clampBaked(doc: AeirProject, report: ReportItem[]): void {
  eachTrack(doc, (track, pointer, layer) => {
    const b = track.baked;
    if (!b) return;
    const range = rangeOf(pointer, layer, doc.comps);
    if (!range) return;
    const [lo, hi] = range;
    const clamp = (x: number): number => (x < lo ? lo : x > hi ? hi : x);
    let moved = 0;
    const inside = (k: Keyframe<unknown>): boolean => k.t > b.from && k.t < b.to;
    for (const k of track.keys) {
      if (!inside(k)) continue;
      if (typeof k.v === 'number') {
        const c = clamp(k.v);
        if (c !== k.v) moved += 1;
        k.v = c;
      } else if (Array.isArray(k.v) && k.v.every((x) => typeof x === 'number')) {
        const c = (k.v as number[]).map(clamp);
        if (c.some((x, i) => x !== (k.v as number[])[i])) moved += 1;
        k.v = c;
      }
    }
    if (moved) report.push(motionItem('info', 'BAKE_VALUE_CLAMPED', `${moved} baked key(s) of this ${b.kind} overshoot the AE range [${lo}, ${hi}] and were clamped to it`, `${layer.id}${pointer}`, { moved, range }));
  });
}

/**
 * What `aeb motion unbake` left and no write has crossed goes back to its bake, on the way out of `aeb motion run`: its end keys
 * alone would ship a spring as a straight line (5.2 step 4). A write elsewhere on the track leaves a run in place (L-24).
 */
export function rebakeUnbaked(doc: AeirProject): AeirProject {
  const out = structuredClone(doc);
  eachTrack(out, (track, pointer, layer, comp) => {
    if (!track.unbaked) return;
    const next = rebakeTrack(track, trackContext(out, comp, layer, pointer, track, out.report));
    if (next) replaceTrack(track, next);
  });
  return out;
}

/** Bakes every track with `authored` and no `baked` (what unbake left), and every overshoot the compile rule refuses. */
export function bake(doc: AeirProject): AeirProject {
  const base = structuredClone(doc);
  eachTrack(base, (track, pointer, layer, comp) => {
    if ((track.baked && !track.unbaked) || (!track.authored && !track.unbaked)) return;
    const next = rebakeTrack(track, trackContext(base, comp, layer, pointer, track, base.report));
    if (next) replaceTrack(track, next);
  });
  const out = bakeOvershoot(base, { noSeparate: false });
  clampBaked(out, out.report);
  return out;
}

/** aeb motion unbake: every track with `baked` and `authored` back to its authored end keys; `baked` removed, `authored` kept. */
export function unbake(doc: AeirProject): AeirProject {
  const out = structuredClone(doc);
  eachTrack(out, (track, pointer, layer, comp) => {
    if (!track.baked) return;
    const next = unbakeTrack(track, trackContext(out, comp, layer, pointer, track, out.report));
    if (next) replaceTrack(track, next);
    else out.report.push(motionItem('warn', 'UNBAKE_NO_PROVENANCE', `the ${track.baked.kind} bake on frames ${track.baked.from} to ${track.baked.to} records no ease to rebuild it from; its keys stay as they are`, `${layer.id}${pointer}`, { kind: track.baked.kind }));
  });
  return out;
}
