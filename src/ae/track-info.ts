// The ease family and arity of a track from the matchnames row behind its pointer, the one table the build and the motion
// compile share (section 4: build never carries a second table). undefined falls back to shared's built-in kinds.
import { lookup } from './matchnames.ts';
import { qualifyPointer, toMatchPath } from './typed-map.ts';
import type { Layer } from '../ir/types.ts';
import type { TrackInfo } from '../shared/index.ts';

export function trackInfoOf(pointer: string, layer: Layer): TrackInfo | undefined {
  try {
    const mp = toMatchPath(qualifyPointer(layer as never, pointer));
    const row = lookup((mp[mp.length - 1] as string).replace(/:\d+$/, ''));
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
