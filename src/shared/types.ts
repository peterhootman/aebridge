// Types the shared module defines itself. Everything the IR defines (Vec2, Keyframe, Handle,
// AeEase, Animated, AeirProject, ...) is imported from ../ir/types.ts; this file only adds the
// shapes section 3.2 of the spec leaves to this module: the 2x3 matrix, the rectangle, the
// ease-segment descriptors, the decomposition result and the spring parameters.
import type { Vec2 } from '../ir/types.ts';
import type { AeEase, Handle } from '../ir/types.ts';

// Row-major 2x3 affine matrix in Figma's relativeTransform layout:
//   x' = m[0][0] * x + m[0][1] * y + m[0][2]
//   y' = m[1][0] * x + m[1][1] * y + m[1][2]
export type Mat2x3 = [[number, number, number], [number, number, number]];

// Axis-aligned rectangle, the REST absoluteBoundingBox shape, in the space the caller asked for.
export interface Rect { x: number; y: number; width: number; height: number }

// Result of decompose(): AE units (position in the parent's space, rotation in degrees
// clockwise-positive, scale in percent with the flip sign, skew in degrees). `bake` is true when
// the matrix holds skew or non-unit axes and must be baked into vertices instead of P/R/S.
export interface Decomposition { position: Vec2; rotation: number; scale: Vec2; skew: number; bake: boolean }

// The property families the ease math distinguishes. 'oneD' and 'multiD' carry one ease per
// dimension (OneD, TwoD, ThreeD); 'color' one ease on the 255 x RGBA delta norm; 'shape' one ease
// at the Bodymovin average speed of 1 per segment; 'spatial' one ease along the cubic length.
export type EaseKind = 'oneD' | 'multiD' | 'color' | 'shape' | 'spatial';

// Value of a keyframe as the ease math sees it: a number, a vector, a color or (for 'shape') any
// object whose length is irrelevant (the delta of a SHAPE segment is always 1).
export type EaseValue = number | number[] | unknown;

// One segment between two keyframes, seen from the handle side (Lottie o and i).
export interface HandleSegment {
  from: EaseValue; to: EaseValue;
  dur: number;                       // seconds between the two keys
  easeOut?: Handle | undefined;      // the first key's outgoing handle (Lottie o)
  easeIn?: Handle | undefined;       // the second key's incoming handle (Lottie i)
  tanOut?: number[] | undefined;     // spatial tangents relative to the vertices (kind 'spatial')
  tanIn?: number[] | undefined;
}

// Which side of the segment handlesToAe should compile.
export interface HandleSegmentSide extends HandleSegment { side: 'out' | 'in' }

// One segment between two keyframes, seen from the AE side (raw speed and influence).
export interface AeSegment {
  from: EaseValue; to: EaseValue;
  dur: number;
  kind: EaseKind;
  interpOut: 'LINEAR' | 'BEZIER' | 'HOLD';   // the first key's out interpolation
  interpIn: 'LINEAR' | 'BEZIER' | 'HOLD';    // the second key's in interpolation
  easeOut: AeEase[];                         // the first key's out eases (arity entries)
  easeIn: AeEase[];                          // the second key's in eases
  tanOut?: number[] | undefined;
  tanIn?: number[] | undefined;
}

export interface SpringParams {
  mass?: number | undefined;         // default 1
  stiffness: number;
  damping: number;
  velocity?: number | number[] | undefined;   // initial velocity in value units per second, default 0
  from: number | number[];
  to: number | number[];
}

export interface SettleResult { frame: number; settled: 'threshold' | 'compEnd' }

export interface BoundsOptions { space: 'layer' | 'parent' | 'comp'; at?: number | undefined; effects?: boolean | undefined }

export interface SquircleOptions {
  preserveSmoothing?: boolean | undefined;
  keepDegenerate?: boolean | undefined;
  cornerBudget?: 'figma-squircle' | 'martinrgb' | undefined;
}

export interface SquircleCorner { corner: 'tl' | 'tr' | 'br' | 'bl'; p: number; s: number; a: number; b: number; c: number; d: number; L: number }

export interface SquirclePath { closed: true; v: Vec2[]; i: Vec2[]; o: Vec2[]; corners: SquircleCorner[] }
