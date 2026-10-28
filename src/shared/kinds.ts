// Which ease family and arity an IR track has, from its layer-relative JSON pointer and a sample
// value. The table mirrors the measured value types of probes/results/26.5-mac/matchname-tables.md
// (layer Position and Anchor Point ThreeD_SPATIAL, layer Scale ThreeD, shape-group Position and
// Anchor TwoD_SPATIAL, shape Scale and Rect Size TwoD, Mask Feather TwoD, colors COLOR, paths SHAPE,
// text documents hold-only). compileAe accepts an override so matchnames.ts can supply the live
// table once it exists.
import type { EaseKind } from './types.ts';

export interface TrackInfo {
  kind: EaseKind | 'hold';   // 'hold': the property accepts no ease (TEXT_DOCUMENT, index values)
  arity: number;             // KeyframeEase entries per side
  tanDims?: number;          // spatial tangent length (2 or 3) for kind 'spatial'
}

const ONE_D: TrackInfo = { kind: 'oneD', arity: 1 };
const HOLD: TrackInfo = { kind: 'hold', arity: 0 };
const COLOR: TrackInfo = { kind: 'color', arity: 1 };
const SHAPE: TrackInfo = { kind: 'shape', arity: 1 };

function spatial(dims: number): TrackInfo { return { kind: 'spatial', arity: 1, tanDims: dims }; }
function multi(arity: number): TrackInfo { return { kind: 'multiD', arity }; }

function fromSample(sample: unknown): TrackInfo {
  if (typeof sample === 'number') return ONE_D;
  if (Array.isArray(sample)) {
    if (sample.length === 4) return COLOR;
    if (sample.length === 3 || sample.length === 2) return multi(sample.length);
    return ONE_D;
  }
  if (sample && typeof sample === 'object' && 'v' in sample && 'i' in sample && 'o' in sample) return SHAPE;
  if (sample && typeof sample === 'object' && 'text' in sample && 'font' in sample) return HOLD;
  return ONE_D;
}

// RawProperty.type (section 3.2) to the ease family.
export function rawTypeInfo(type: string): TrackInfo {
  switch (type) {
    case 'OneD': return ONE_D;
    case 'TwoD': return multi(2);
    case 'ThreeD': return multi(3);
    case 'TwoDSpatial': return spatial(2);
    case 'ThreeDSpatial': return spatial(3);
    case 'Color': return COLOR;
    case 'Shape': return SHAPE;
    default: return HOLD;   // TextDocument, LayerIndex, MaskIndex, Custom, NoValue
  }
}

export function trackKind(pointer: string, sample: unknown): TrackInfo {
  const segs = pointer.split('/').slice(1);
  const last = segs[segs.length - 1] ?? '';
  const prev = segs[segs.length - 2] ?? '';
  const root = segs[0] ?? '';
  if (last === 'doc') return HOLD;
  if (last === 'path') return SHAPE;
  if (root === 'transform') {
    if (segs.length === 2) {
      if (last === 'position' || last === 'anchor') return spatial(3);
      if (last === 'scale') return multi(3);
      return ONE_D;
    }
    return ONE_D;   // separated position x and y
  }
  if (root === 'opacity' || root === 'timeRemap') return ONE_D;
  if (root === 'contents') {
    if (prev === 'transform') {
      if (last === 'position' || last === 'anchor') return spatial(2);
      if (last === 'scale') return multi(2);
      return ONE_D;
    }
    if (last === 'color') return COLOR;
    if (last === 'size') return multi(2);
    if (last === 'position' || last === 'start' || last === 'end') return Array.isArray(sample) ? spatial(2) : ONE_D;
    return ONE_D;
  }
  if (root === 'masks') {
    if (last === 'feather') return multi(2);
    return ONE_D;
  }
  if (root === 'effects') {
    if (last === 'color' || last === 'black' || last === 'white') return COLOR;
    if (last === 'tileCenter') return spatial(2);
    if (last === 'value') return fromSample(sample);
    return ONE_D;
  }
  if (root === 'animators') {
    if (prev === 'props') {
      if (last === 'position') return spatial(3);
      if (last === 'scale') return multi(3);
      if (last === 'fillColor') return COLOR;
      if (last === 'lineSpacing') return multi(2);
      return ONE_D;
    }
    return ONE_D;
  }
  return fromSample(sample);
}
