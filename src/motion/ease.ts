// The `ease` namespace of section 7 and what an Ease means when a segment is written. The namespace is data; resolveEase turns one
// entry into what keys.ts has to do with a segment. The table decides what is one cubic (P2-7): 24 rows stay keyframes, Elastic
// and Bounce bake. Overshoot is not decided here, it depends on the property (P2-8, compile.ts).
import type { Ease, PennerName } from '../ir/types.ts';
import { bezierEasing } from '../shared/cubic.ts';
import { MAX_INFLUENCE, MIN_INFLUENCE } from '../shared/ease.ts';
import { MotionError } from './errors.ts';
import { PENNER_CUBIC, PENNER_NAMES } from './penner.ts';
import type { ResolvedEase } from './types.ts';

export type EaseNamespace = Readonly<Record<PennerName, Ease>> & {
  readonly cubic: (x1: number, y1: number, x2: number, y2: number) => Ease;
  /** Exactly what an animator types in Keyframe Velocity (P2-10): In lands on the segment's second key, Out on its first. */
  readonly ae: (speedIn: number, influenceIn: number, speedOut: number, influenceOut: number) => Ease;
  readonly aeEasyEase: Ease;
  readonly linear: Ease;
  readonly hold: Ease;
};

const penner = Object.fromEntries(PENNER_NAMES.map((name) => [name, { kind: 'penner', name } satisfies Ease])) as Record<PennerName, Ease>;

// A script is stripped, never type-checked, and `ease: undefined` means linear (P2-10), so a misspelt name would be a silent
// straight line. The namespace refuses it instead.
export const ease: EaseNamespace = new Proxy(
  {
    ...penner,
    cubic: (x1: number, y1: number, x2: number, y2: number): Ease => ({ kind: 'cubic', x1, y1, x2, y2 }),
    ae: (speedIn: number, influenceIn: number, speedOut: number, influenceOut: number): Ease => ({ kind: 'ae', speedIn, influenceIn, speedOut, influenceOut }),
    aeEasyEase: { kind: 'ae', speedIn: 0, influenceIn: 33.33, speedOut: 0, influenceOut: 33.33 } as Ease,
    linear: { kind: 'linear' } as Ease,
    hold: { kind: 'hold' } as Ease,
  },
  {
    get(target, name, receiver) {
      if (typeof name === 'string' && !(name in target) && name !== 'then' && name !== 'toJSON') throw new MotionError('MOTION_EASE_UNKNOWN', `ease.${name} does not exist; the names are ${[...PENNER_NAMES, 'cubic', 'ae', 'aeEasyEase', 'linear', 'hold'].join(', ')}`);
      return Reflect.get(target, name, receiver) as unknown;
    },
  },
);

function finite(what: string, values: number[]): void {
  if (values.some((v) => !Number.isFinite(v))) throw new MotionError('IR_NAN', `${what}(${values.join(', ')}): every argument must be a finite number`);
}

/** Ease to ResolvedEase; undefined is linear (P2-10). */
export function resolveEase(e: Ease | undefined): ResolvedEase {
  if (e === undefined) return { mode: 'linear' };
  switch (e.kind) {
    case 'linear':
      return { mode: 'linear' };
    case 'hold':
      return { mode: 'hold' };
    case 'cubic':
      finite('ease.cubic', [e.x1, e.y1, e.x2, e.y2]);
      return { mode: 'cubic', out: { x: e.x1, y: e.y1 }, in: { x: e.x2, y: e.y2 }, authored: { kind: 'cubic', x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 } };
    case 'penner': {
      const name = e.name;
      const c = PENNER_CUBIC[name];
      if (c) return { mode: 'cubic', out: { x: c[0], y: c[1] }, in: { x: c[2], y: c[3] }, authored: { kind: 'penner', name } };
      if (FORMULA[name] === undefined) throw new MotionError('MOTION_EASE_UNKNOWN', `penner ease "${String(name)}" is not in the easings.net table`);
      return { mode: 'bake', fn: (u) => pennerValue(name, u), kind: name.endsWith('Elastic') ? 'elastic' : 'bounce', authored: { kind: 'penner', name } };
    }
    case 'ae': {
      finite('ease.ae', [e.speedIn, e.influenceIn, e.speedOut, e.influenceOut]);
      for (const influence of [e.influenceIn, e.influenceOut]) {
        // the literal numbers go in the ae block, so nothing clamps them: AE's KeyframeEase would throw (0, 0.01 and 101, measured p04)
        if (influence < MIN_INFLUENCE || influence > MAX_INFLUENCE) throw new MotionError('IR_INFLUENCE_RANGE', `ease.ae: influence ${influence} is outside [${MIN_INFLUENCE}, ${MAX_INFLUENCE}]`);
      }
      return {
        mode: 'ae',
        out: { speed: e.speedOut, influence: e.influenceOut },
        in: { speed: e.speedIn, influence: e.influenceIn },
        authored: { kind: 'ae', speedIn: e.speedIn, influenceIn: e.influenceIn, speedOut: e.speedOut, influenceOut: e.influenceOut },
      };
    }
    case 'spring': {
      finite('spring', [e.mass, e.stiffness, e.damping, e.velocity]);
      if (!(e.mass > 0) || !(e.stiffness > 0) || e.damping < 0) {
        throw new MotionError('MOTION_SPRING_INVALID', `spring: mass and stiffness must be above 0 and damping 0 or above, got mass ${e.mass}, stiffness ${e.stiffness}, damping ${e.damping}`);
      }
      const r: ResolvedEase = { mode: 'spring', mass: e.mass, stiffness: e.stiffness, damping: e.damping, velocity: e.velocity };
      if (e.unverified !== undefined) r.unverified = e.unverified;
      return r;
    }
    default:
      throw new MotionError('MOTION_EASE_UNKNOWN', `not an ease: ${JSON.stringify(e)}`);
  }
}

const C4 = (2 * Math.PI) / 3;
const C5 = (2 * Math.PI) / 4.5;

function outBounce(u: number): number {
  const n1 = 7.5625, d1 = 2.75;
  if (u < 1 / d1) return n1 * u * u;
  if (u < 2 / d1) return n1 * (u -= 1.5 / d1) * u + 0.75;
  if (u < 2.5 / d1) return n1 * (u -= 2.25 / d1) * u + 0.9375;
  return n1 * (u -= 2.625 / d1) * u + 0.984375;
}

// easings.net, the six rows with no cubic-bezier
const FORMULA: Partial<Record<PennerName, (u: number) => number>> = {
  inElastic: (u) => -Math.pow(2, 10 * u - 10) * Math.sin((u * 10 - 10.75) * C4),
  outElastic: (u) => Math.pow(2, -10 * u) * Math.sin((u * 10 - 0.75) * C4) + 1,
  inOutElastic: (u) => (u < 0.5 ? -(Math.pow(2, 20 * u - 10) * Math.sin((20 * u - 11.125) * C5)) / 2 : (Math.pow(2, -20 * u + 10) * Math.sin((20 * u - 11.125) * C5)) / 2 + 1),
  inBounce: (u) => 1 - outBounce(1 - u),
  outBounce,
  inOutBounce: (u) => (u < 0.5 ? (1 - outBounce(1 - 2 * u)) / 2 : (1 + outBounce(2 * u - 1)) / 2),
};

/** The easings.net progress of a row at u in [0, 1]: the formula of an Elastic or Bounce row, the cubic of any other. */
export function pennerValue(name: PennerName, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const f = FORMULA[name];
  if (f) return f(u);
  const c = PENNER_CUBIC[name];
  if (!c) throw new MotionError('MOTION_EASE_UNKNOWN', `penner ease "${String(name)}" is not in the easings.net table`);
  return bezierEasing(c[0], c[1], c[2], c[3], u);
}
