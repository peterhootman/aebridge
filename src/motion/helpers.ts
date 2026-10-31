// The script-side helpers that need the comp's fps or a parser (rulings P2-6, P2-10), owner motion-api. `bindHelpers` makes them
// for one run: the loader passes them to the script as arguments, so `t` and `stagger` read the bound comp.
import type { BezierPath, Comp, RGB } from '../ir/types.ts';
import { GeometryError, parsePathData } from '../svg/geometry.ts';
import { MotionError } from './errors.ts';
import { bezier, checkOptions, invalid, isFiniteNumber, show } from './handles/values.ts';

export interface MotionHelpers {
  /** Frames from '500ms', '0.5s' or a number. TIME_ROUNDED above a quarter frame. Throws before the comp is bound. */
  t(x: number | string): number;
  /** The frame of element i of a stagger: start + i * step. */
  stagger(i: number, step: number | string, o?: { start?: number | string }): number;
  /** sRGB floats from '#rgb', '#rrggbb' or a float triple. */
  color(c: string | RGB): RGB;
  /** One closed or open contour from SVG path data. Throws MORPH_SUBPATH_MISMATCH on a second contour (P2-11). */
  path(d: string): BezierPath;
}

const TIME = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(ms|s)\s*$/;
const QUARTER_FRAME = 0.25;

function notAFrame(x: unknown): MotionError {
  return new MotionError('MOTION_FRAME_NOT_INTEGER', `${show(x)} is not a frame: use an integer, or a time string such as '500ms' or '0.5s'`);
}

/** The exact frame a time string names, before rounding. */
function exactFrames(x: string, fps: number): number {
  const m = TIME.exec(x);
  if (m === null) throw notAFrame(x);
  const seconds = Number(m[1]) * (m[2] === 'ms' ? 1e-3 : 1);
  return seconds * fps;
}

function rounded(exact: number, source: string, report: (code: string, message: string) => void): number {
  const frame = Math.round(exact);
  if (Math.abs(frame - exact) > QUARTER_FRAME) report('TIME_ROUNDED', `${source} is frame ${exact}, rounded to ${frame}`);
  return Object.is(frame, -0) ? 0 : frame;
}

/** An integer frame from a number or a time string at fps. */
export function toFrames(x: unknown, fps: number, report: (code: string, message: string) => void): number {
  if (typeof x === 'string') return rounded(exactFrames(x, fps), `'${x}'`, report);
  if (!isFiniteNumber(x) || !Number.isInteger(x)) throw notAFrame(x);
  return x;
}

export function parseColor(c: unknown): RGB {
  if (typeof c === 'string') {
    const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(c);
    if (m !== null) {
      const hex = m[1] as string;
      const full = hex.length === 3 ? [...hex].map((h) => h + h).join('') : hex;
      return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255];
    }
  } else if (Array.isArray(c) && c.length === 3 && c.every((x) => isFiniteNumber(x) && x >= 0 && x <= 1)) {
    return [c[0], c[1], c[2]] as RGB;
  }
  throw new MotionError('MOTION_COLOR_INVALID', `${show(c)} is not a color: use '#rgb', '#rrggbb' or three sRGB floats in 0..1`);
}

function parseContour(d: unknown): BezierPath {
  if (typeof d !== 'string') throw invalid(`path() takes SVG path data, got ${show(d)}`);
  let contours: BezierPath[];
  try {
    contours = parsePathData(d);
  } catch (e) {
    if (e instanceof GeometryError) throw invalid(`path(): ${e.message}`);
    throw e;
  }
  if (contours.length > 1) {
    throw new MotionError('MORPH_SUBPATH_MISMATCH', `path() got ${contours.length} contours and takes one: a multi-contour icon is one morphTo per PathItem (P2-11)`);
  }
  const only = contours[0];
  if (only === undefined) throw invalid(`path(): ${show(d)} holds no contour of two or more points`);
  return bezier(only, 'path()');
}

export function bindHelpers(comp: () => Comp | null, report: (code: string, message: string) => void): MotionHelpers {
  const fps = (what: string): number => {
    const bound = comp();
    if (bound === null) throw invalid(`${what} needs the comp's frame rate: call it inside the motion() callback, not at the top level of the script`);
    return bound.fps;
  };
  return {
    t: (x) => toFrames(x, fps('t()'), report),
    stagger: (i, step, o) => {
      if (!isFiniteNumber(i)) throw invalid(`stagger(i, ...): i must be a number, got ${show(i)}`);
      checkOptions(o, ['start'], 'stagger()');
      const text = typeof step === 'string' || typeof o?.start === 'string';
      // a time string needs the rate; the product is rounded once, so '50ms' at 30 fps staggers 0, 2, 3, 5 and never drifts
      const frames = (x: number | string | undefined): number => {
        if (typeof x === 'string') return exactFrames(x, fps('stagger() with a time string'));
        if (x === undefined) return 0;
        if (!isFiniteNumber(x)) throw notAFrame(x);
        return x;
      };
      const exact = frames(o?.start) + i * frames(step);
      return text ? rounded(exact, `stagger(${i}, ${show(step)})`, report) : exact;
    },
    color: parseColor,
    path: parseContour,
  };
}
