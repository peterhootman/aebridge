// The motion module's contract (ARCHITECTURE.md section 4).
export { motion, createApi } from './api.ts';
export type {
  ColorValue, CompHandle, Ease, FromChain, KeyOpts, LayerHandle, LayerSet, MotionApi, MotionScript, PathHandle, PennerName, PlaceOpts,
  PropertyHandle, SpringCall,
} from './api.ts';
export { ease } from './ease.ts';
export { spring } from './spring.ts';
export { runScript } from './run.ts';
export { select, selectorPath } from './selectors.ts';
export { ls } from './ls.ts';
export { compileKeys } from './compile.ts';
export { bake, unbake } from './bake.ts';
export { checkEases, eq15, channelPrecision, clampHandle } from './check.ts';
export type { EaseCheckInput, EaseCheckResult, EaseCheckRow, EaseCheckTier } from './check.ts';
export { MotionError } from './errors.ts';
export type { RunOptions } from './types.ts';
