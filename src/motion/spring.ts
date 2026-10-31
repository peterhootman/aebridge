// spring() of section 7.3 as an Ease, with its two Figma entry points. Both Figma forms are guesses Figma publishes nothing to
// check against, so they carry `unverified`, which keys.ts reports as SPRING_PRESET_UNVERIFIED when the spring is written.
import { get as calibrationGet } from '../calibration.ts';
import type { Ease } from '../ir/types.ts';
import { MotionError } from './errors.ts';
import { checkOptions } from './handles/values.ts';

export interface SpringOptions {
  mass?: number;
  stiffness: number;
  damping: number;
  velocity?: number;
}

export interface SpringFn {
  (o: SpringOptions): Ease;
  /** Figma custom spring: zeta = 1 - b, stiffness 100, mass 1 (unverified, SPRING_PRESET_UNVERIFIED). */
  bounce(b: number): Ease;
  /** Figma preset: placeholders from calibration.json (SPRING_PRESET_UNVERIFIED). */
  figma(preset: 'GENTLE' | 'QUICK' | 'BOUNCY' | 'SLOW'): Ease;
}

const PRESETS = ['GENTLE', 'QUICK', 'BOUNCY', 'SLOW'];

export const spring: SpringFn = Object.assign(
  (o: SpringOptions): Ease => {
    checkOptions(o, ['mass', 'stiffness', 'damping', 'velocity'], 'spring()');
    return { kind: 'spring', mass: o.mass ?? 1, stiffness: o.stiffness, damping: o.damping, velocity: o.velocity ?? 0 };
  },
  {
    bounce: (b: number): Ease => {
      if (!(b >= 0 && b <= 1)) throw new MotionError('MOTION_SPRING_INVALID', `spring.bounce(${b}): bounce must be within [0, 1]`);
      const mass = 1, stiffness = 100, zeta = 1 - b;
      return {
        kind: 'spring', mass, stiffness, damping: 2 * zeta * Math.sqrt(stiffness * mass), velocity: 0,
        unverified: `spring.bounce(${b}) maps to zeta ${zeta}, stiffness ${stiffness}, mass ${mass}, a mapping no Figma export has confirmed`,
      };
    },
    figma: (preset: 'GENTLE' | 'QUICK' | 'BOUNCY' | 'SLOW'): Ease => {
      if (!PRESETS.includes(preset)) throw new MotionError('MOTION_SPRING_INVALID', `spring.figma("${String(preset)}"): the presets are ${PRESETS.join(', ')}`);
      const v = calibrationGet(`springs.${preset}`, '26.5', 'mac').value as { mass?: number; stiffness: number; damping: number; velocity?: number };
      return {
        kind: 'spring', mass: v.mass ?? 1, stiffness: v.stiffness, damping: v.damping, velocity: v.velocity ?? 0,
        unverified: `spring.figma('${preset}') uses calibration.json placeholders (stiffness ${v.stiffness}, damping ${v.damping}); Figma publishes none`,
      };
    },
  },
);
