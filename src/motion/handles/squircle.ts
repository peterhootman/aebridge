// rect(n).size, .radii and .smoothing on a squircle PathItem (section 7.2, ruling P2-35). AE has no such parameters, so each one is
// keyed as a track of its own, kept here for the run, and every write regenerates the path track through keys.ts.
import type { Animated, BezierPath, PathItem } from '../../ir/types.ts';
import { squircleContext, squircleTrack, type SquircleTracks } from '../keys.ts';
import type { MotionState } from '../types.ts';
import { keyContext, type Target } from './property.ts';
import { num, radii, vec2 } from './values.ts';

const PARAMS = new WeakMap<PathItem, SquircleTracks>();

function tracksOf(item: PathItem): SquircleTracks {
  let tracks = PARAMS.get(item);
  if (tracks === undefined) {
    const s = item.squircle as NonNullable<PathItem['squircle']>;
    tracks = { size: { k: s.size }, radii: { k: s.cornerRadii }, smoothing: { k: s.smoothing }, rest: s.size };
    PARAMS.set(item, tracks);
  }
  return tracks;
}

type Param = Exclude<keyof SquircleTracks, 'rest'>;

export function squircleTarget<T>(state: MotionState, base: Target<BezierPath>, item: PathItem, name: Param, touched: () => void): Target<T> {
  const tracks = tracksOf(item);
  const ctx = (): ReturnType<typeof keyContext> => keyContext(state, base, item.path);
  const coerce: Record<Param, (v: unknown) => unknown> = {
    size: (v) => vec2(v, `${base.label} size`),
    radii: (v) => radii(v, `${base.label} radii`),
    smoothing: (v) => num(v, `${base.label} smoothing`),
  };
  return {
    comp: base.comp,
    layer: base.layer,
    pointer: base.pointer,
    label: `${base.label} ${name}`,
    family: name === 'smoothing' ? 'number' : 'vector',
    info: squircleContext(ctx(), name).info,
    read: () => tracks[name] as Animated<T>,
    write(track: Animated<T>) {
      (tracks as unknown as Record<string, unknown>)[name] = track;
      item.path = squircleTrack(tracks, ctx());
    },
    coerce: coerce[name] as (v: unknown) => T,
    guarded: () => item.path,
    touched,
  };
}
