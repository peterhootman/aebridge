// The easings.net table (ruling P2-7). Numbers: src/easings.yml of easings.net, docs/research/research-digest.md line 375,
// verified. 24 rows are one cubic and stay keyframes with handles; 6 have no cubic-bezier (css: 'no') and bake.
import type { PennerName } from '../ir/types.ts';

export type Cubic = readonly [x1: number, y1: number, x2: number, y2: number];

export const PENNER_CUBIC: Readonly<Partial<Record<PennerName, Cubic>>> = {
  inSine: [0.12, 0, 0.39, 0], outSine: [0.61, 1, 0.88, 1], inOutSine: [0.37, 0, 0.63, 1],
  inQuad: [0.11, 0, 0.5, 0], outQuad: [0.5, 1, 0.89, 1], inOutQuad: [0.45, 0, 0.55, 1],
  inCubic: [0.32, 0, 0.67, 0], outCubic: [0.33, 1, 0.68, 1], inOutCubic: [0.65, 0, 0.35, 1],
  inQuart: [0.5, 0, 0.75, 0], outQuart: [0.25, 1, 0.5, 1], inOutQuart: [0.76, 0, 0.24, 1],
  inQuint: [0.64, 0, 0.78, 0], outQuint: [0.22, 1, 0.36, 1], inOutQuint: [0.83, 0, 0.17, 1],
  inExpo: [0.7, 0, 0.84, 0], outExpo: [0.16, 1, 0.3, 1], inOutExpo: [0.87, 0, 0.13, 1],
  inCirc: [0.55, 0, 1, 0.45], outCirc: [0, 0.55, 0.45, 1], inOutCirc: [0.85, 0, 0.15, 1],
  inBack: [0.36, 0, 0.66, -0.56], outBack: [0.34, 1.56, 0.64, 1], inOutBack: [0.68, -0.6, 0.32, 1.6],
};

/** No single cubic: per-frame LINEAR keys, BakeInfo kind 'elastic' or 'bounce' (7.2). */
export const PENNER_BAKED: readonly PennerName[] = ['inElastic', 'outElastic', 'inOutElastic', 'inBounce', 'outBounce', 'inOutBounce'];

/** y outside [0, 1]: overshoot, which separates on a joint Position and bakes where nothing can separate (P2-8). */
export const PENNER_OVERSHOOT: readonly PennerName[] = ['inBack', 'outBack', 'inOutBack'];

export const PENNER_NAMES: readonly PennerName[] = [...(Object.keys(PENNER_CUBIC) as PennerName[]), ...PENNER_BAKED];
