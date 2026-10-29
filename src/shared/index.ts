// The shared module: pure math every stage uses (ARCHITECTURE.md section 4, shared row).
export { handlesToAe, aeToHandles, round3 } from './ease.ts';
export { compileAe } from './compile.ts';
export { cubicLength } from './cubic.ts';
export { decompose } from './matrix.ts';
export { springSample, springSettle } from './spring.ts';
export { bounds, toComp, fromComp, layerMatrix } from './bounds.ts';
export { squirclePath } from './squircle.ts';
export type {
  Mat2x3, Rect, Decomposition, EaseKind, EaseValue, HandleSegment, HandleSegmentSide, AeSegment,
  SpringParams, SettleResult, BoundsOptions, SquircleOptions, SquircleCorner, SquirclePath,
} from './types.ts';
export type { TrackInfo } from './kinds.ts';
export type { CompileOptions } from './compile.ts';
export { aebHome } from './home.ts';
export { mergePathShapes, mergePathShapesDetail, MERGE_MAX_POINTS, type MergeResult } from './merge-paths.ts';
export { backgroundBlurEffect, backgroundBlurMargin, legacyBlurSigma, LEGACY_GAUSSIAN_BLUR } from './bgblur.ts';
