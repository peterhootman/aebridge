// The ease family and arity of a track from the matchnames row behind its pointer, the one table the build and the motion
// compile share (section 4: build never carries a second table). undefined falls back to shared's built-in kinds.
import { lookup } from './matchnames.ts';
import { qualifyPointer, toMatchPath } from './typed-map.ts';
import type { AeirProject, AeKeyData, Layer } from '../ir/types.ts';
import type { TrackInfo } from '../shared/index.ts';

/** The matchName a track's value lives under. A raw effect's param names its own, which typed-map has no row for. */
export function matchNameOf(pointer: string, layer: Layer): string {
  const raw = /^\/effects\/(\d+)\/params\/(\d+)\/value$/.exec(pointer);
  const fx = raw === null ? undefined : layer.effects[Number(raw[1])];
  const param = fx?.kind === 'raw' ? fx.params[Number((raw as RegExpExecArray)[2])] : undefined;
  if (param !== undefined) return param.matchName;
  const mp = toMatchPath(qualifyPointer(layer as never, pointer));
  return (mp[mp.length - 1] as string).replace(/:\d+$/, '');
}

export function trackInfoOf(pointer: string, layer: Layer): TrackInfo | undefined {
  try {
    const row = lookup(matchNameOf(pointer, layer));
    switch (row?.type) {
      case 'OneD':
        return { kind: 'oneD', arity: 1 };
      case 'TwoD':
        return { kind: 'multiD', arity: 2 };
      case 'ThreeD':
        return { kind: 'multiD', arity: 3 };
      case 'TwoDSpatial':
        return { kind: 'spatial', arity: 1, tanDims: 2 };
      case 'ThreeDSpatial':
        return { kind: 'spatial', arity: 1, tanDims: 3 };
      case 'Color':
        return { kind: 'color', arity: 1 };
      case 'Shape':
        return { kind: 'shape', arity: 1 };
      case undefined:
      case null:
        return undefined;
      default:
        return { kind: 'hold', arity: 0 };
    }
  } catch {
    return undefined;
  }
}

/** The height a comp has in After Effects: `40-project.jsx` builds it whole and at least 4 px, and the IR may hold a fraction. */
export function builtHeight(height: number): number {
  return Math.max(4, Math.round(height));
}

/**
 * What a speed on this track is measured in, against the px per second the IR holds. An effect's Point param on a layer with no source
 * of its own, a shape or a text layer, reads comp heights per second (L-38, p37): 300 in a 500x300 comp, 500 in a 300x500, whatever the
 * layer's scale, and 1 on a solid or a precomp. AE draws a BEZIER speed in that unit too, so 78 px/s written as 78 is a different curve.
 * A footage layer has a source and is taken as 1. A 3D point reads the same on all four (p40), though no row of matchnames.json has one yet.
 */
export function pointSpeedUnit(pointer: string, layer: Layer, compHeight: number): number {
  if ((layer.kind !== 'shape' && layer.kind !== 'text') || !pointer.startsWith('/effects/')) return 1;
  return trackInfoOf(pointer, layer)?.kind === 'spatial' ? builtHeight(compHeight) : 1;
}

/**
 * What a speed on this track is measured in, against the IR's units per composition second. AE keeps a key's speed per second of the
 * layer's own time (L-40): stretch 200 reads a LINEAR 40 per second as 80, and a written speed plays the same, so on a stretched layer
 * every eased segment with a speed drew another curve. SHAPE's speed is 1 per segment, in no time at all. The stretch is signed where AE holds a sign
 * (P3-25, p43): at -200 a comp speed is the stored one x -0.5, and the sides and the order of the keys go with it, which `flipKeys` does. A spatial or COLOR
 * speed is a magnitude, which AE clamps at 0 (p16 d, p17 j), so those tracks take the unit's size alone (P3-33).
 */
export function trackSpeedUnit(pointer: string, layer: Layer, compHeight: number): number {
  const stretch = layer.stretch ?? 100;
  const kind = trackInfoOf(pointer, layer)?.kind;
  const timed = stretch !== 0 && stretch !== 100 && kind !== 'shape';
  const unit = timed ? 100 / stretch : 1;
  return pointSpeedUnit(pointer, layer, compHeight) * (kind === 'spatial' || kind === 'color' ? Math.abs(unit) : unit);
}

/** Whether AE holds this layer's keys in the other order from the comp's: key order follows layer time, and a negative stretch runs it backwards (p43). */
export function keysReversed(stretch: number | undefined): boolean {
  return (stretch ?? 100) < 0;
}

function flipSides(ae: AeKeyData): AeKeyData {
  const out: AeKeyData = { ...ae, interpIn: ae.interpOut, interpOut: ae.interpIn, easeIn: ae.easeOut, easeOut: ae.easeIn };
  delete out.tanIn;
  delete out.tanOut;
  if (ae.tanOut !== undefined) out.tanIn = ae.tanOut;
  if (ae.tanIn !== undefined) out.tanOut = ae.tanIn;
  return out;
}

/**
 * A key list between the comp's order and AE's on a negative stretch, the same call either way (P3-25, p43): key 1 is the comp's last and a
 * layer side is the other comp side, so the comp's out speed at its first key is the in side of the higher index. Only Rotation was read,
 * and Position's tangents go with their sides on that reading.
 */
export function flipKeys<K extends { ae?: AeKeyData }>(keys: readonly K[]): K[] {
  return [...keys].reverse().map((k) => (k.ae ? { ...k, ae: flipSides(k.ae) } : k));
}

/**
 * The height a written speed trips through on this track: AE keeps an effect Point param's speed as a fraction of the source's height,
 * x / h in and * h out, so 31 to 46 of 400 written speeds read back one ulp away, and x / h * h reproduces all 400 where the width gives
 * 326 (p37). null where no trip happens, and where the source's height is not known, so the bit tier stays equal doubles there. A layer with
 * no source reads its speed back untouched: 400 of 400 on shape and text (`pointSpeedUnit` holds what that layer draws it in).
 */
export function pointSpeedTrip(pointer: string, layer: Layer, doc: Pick<AeirProject, 'comps' | 'footage'>): number | null {
  if (!pointer.startsWith('/effects/') || trackInfoOf(pointer, layer)?.kind !== 'spatial' || trackInfoOf(pointer, layer)?.tanDims !== 2) return null;
  if (layer.kind === 'precomp') {
    const nested = doc.comps.find((c) => c.id === layer.comp);
    return nested === undefined ? null : builtHeight(nested.height);
  }
  if (layer.kind !== 'solid' && layer.kind !== 'footage' && layer.kind !== 'adjustment') return null;
  return doc.footage.find((f) => f.id === layer.footage)?.source.height ?? null;
}
