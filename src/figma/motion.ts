// importMotion (section 4, figma row; section 5.3 "Figma Motion keyframes"; decisions rows Figma Motion data and Figma spring
// presets; section 7.3): Figma Motion tracks from the MCP dump to keyframes on the imported layers.
//
// Track shapes: @figma/plugin-typings 1.142.0 (Beta) and the committed readback test/fixtures/figma/motion/plugin-keyframes.json
// (2026-10-28). `manualKeyframeTracks[PROPERTY]` = { id, baseValue, keyframes: [{ id, timelinePosition (seconds), easing, value
// }] }; `animations[PROPERTY]` repeats the manual tracks as { baseValue, timelineDuration, tracks: [{ keyframeOperation,
// keyframes }] } (an applied animation style appears in neither), so manual tracks win and `animations` is read only for a
// property the manual tracks lack. What the fixture settles, and the default map below therefore records as verified:
//   - a keyframe's easing shapes the segment that ARRIVES at it (the first keyframe's easing is unused): easingSide 'in';
//   - every easing reads back with its bezier in easingFunctionCubicBezier (EASE_OUT = 0, 0, 0.58, 1; a keyframe written
//     without easing reads CUSTOM_CUBIC_BEZIER 0.5, 0, 0.5, 1), which is used as it comes; the preset table only fills in
//     when a dump lacks it;
//   - TRANSLATION values are offsets from the node's resting position (the manual baseValue is 0; the `animations` baseValue
//     is the resting coordinate itself), OPACITY is absolute 0..1, SCALE_XY takes VECTOR values;
//   - CUSTOM_SPRING is a duration-normalized spring over its segment: get_motion_context renders bounce 0.45 over a 0.8 s
//     segment as 1 - exp(-7.4137 u) (cos(11.2576 u) + 0.6586 sin(11.2576 u)) for u in [0, 1], i.e. damping ratio
//     1 - bounce and an envelope exp(-7.4137 u); the same envelope is assumed for other bounce values
//     (SPRING_PRESET_UNVERIFIED unless bounce is 0.45).
// Not in the fixture, imported with MOTION_MAPPING_UNVERIFIED: ROTATION (degrees, Figma counter-clockwise, so the sign
// flips), the named spring presets (GENTLE, QUICK, BOUNCY, SLOW: calibration.json placeholders sampled as physical springs and
// clipped at the next key, SPRING_PRESET_UNVERIFIED). Rejected with MOTION_IMPORT_REJECTED naming the field: size, corner,
// layout and paint tracks, variable-bound easings, value types other than FLOAT and VECTOR.
//
// Keys: frames = round(timelinePosition * fps) (TIME_ROUNDED above a quarter frame); cubic easings become Lottie-convention
// handles (easeOut on the segment's first key, easeIn on its second); HOLD a hold key; springs dense LINEAR keys with BakeInfo
// and Authored figmaSpring (section 7.3). Timeline durations (seconds) set the comp duration.
import { get as calibrationGet } from '../calibration.ts';
import type { AebMotion, AeirProject, Animated, Authored, BakeInfo, Comp, FigmaMotionMap, Keyframe, Layer, MotionTarget, ReportItem, ShapeLayer, Vec2 } from '../ir/types.ts';
import motionMapJson from '../../docs/figma-motion-map.json' with { type: 'json' };
import { springSample, springSettle } from '../shared/spring.ts';
import { item } from './errors.ts';

export type { FigmaMotionMap, MotionTarget } from '../ir/types.ts';

/**
 * The map importMotion reads: docs/figma-motion-map.json (section 5.3). The code copy below is the test oracle that
 * src/figma/motion.test.ts holds the JSON file to; the JSON wins at run time.
 */
export const DEFAULT_MOTION_MAP: FigmaMotionMap = motionMapJson as unknown as FigmaMotionMap;

/** The map as derived from the committed fixture; docs/figma-motion-map.json must equal it (motion.test.ts). */
export const MOTION_MAP_ORACLE: FigmaMotionMap = {
  verified: true,
  source: 'test/fixtures/figma/motion/plugin-keyframes.json and motion-context.json (Figma Plugin API readback, 2026-10-28)',
  easingSide: 'in',
  timeUnit: 'seconds',
  cubic: {
    LINEAR: [0, 0, 1, 1],
    EASE_OUT: [0, 0, 0.58, 1],
    EASE_IN: [0.42, 0, 1, 1],
    EASE_IN_AND_OUT: [0.42, 0, 0.58, 1],
    EASE_IN_BACK: [0.36, 0, 0.66, -0.56],
    EASE_OUT_BACK: [0.34, 1.56, 0.64, 1],
    EASE_IN_AND_OUT_BACK: [0.68, -0.6, 0.32, 1.6],
    CUSTOM_CUBIC_BEZIER: [0.5, 0, 0.5, 1],
  },
  springs: { GENTLE: 'springs.GENTLE', QUICK: 'springs.QUICK', BOUNCY: 'springs.BOUNCY', SLOW: 'springs.SLOW' },
  springEnvelope: 7.4137,
  properties: {
    TRANSLATION_X: { target: 'position.x', unit: 'px', sign: 1, verified: true },
    TRANSLATION_Y: { target: 'position.y', unit: 'px', sign: 1, verified: true },
    TRANSLATION_XY: { target: 'position', unit: 'px', sign: 1, verified: true },
    OPACITY: { target: 'opacity', unit: 'fraction', sign: 1, verified: true },
    SCALE_XY: { target: 'scale', unit: 'factor', sign: 1, verified: true },
    SCALE_X: { target: 'scale.x', unit: 'factor', sign: 1, verified: true },
    SCALE_Y: { target: 'scale.y', unit: 'factor', sign: 1, verified: true },
    ROTATION: { target: 'rotation', unit: 'deg', sign: -1, verified: false },
  },
};

/** One keyframe as read: seconds, one or two components (VECTOR), the raw easing. */
interface RawKey {
  t: number;
  value: number[];
  easing: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function keyValue(v: unknown): number[] | null {
  if (typeof v === 'number') return [v];
  if (!isRecord(v)) return null;
  if (v['type'] === 'FLOAT' && typeof v['value'] === 'number') return [v['value'] as number];
  if (v['type'] === 'VECTOR' && isRecord(v['value']) && typeof v['value']['x'] === 'number' && typeof v['value']['y'] === 'number') {
    return [v['value']['x'] as number, v['value']['y'] as number];
  }
  return null;
}

function findLayer(doc: AeirProject, nodeId: string): { comp: Comp; layer: Layer } | null {
  for (const comp of doc.comps) for (const layer of comp.layers) if (layer.id === `fig:${nodeId}`) return { comp, layer };
  return null;
}

function staticOf<T>(a: Animated<T>): T | undefined {
  return 'k' in a ? a.k : undefined;
}

type Rejection = { field: string; why: string };

/** Keys of one property from a ManualKeyframeBinding or a KeyframeBinding, or a rejection naming the field. */
function rawKeys(prop: string, binding: unknown, kind: 'manual' | 'animation'): RawKey[] | Rejection {
  const where = `${kind === 'manual' ? 'manualKeyframeTracks' : 'animations'}.${prop}`;
  if (!isRecord(binding)) return { field: where, why: 'not an object' };
  let frames: unknown[];
  if (kind === 'manual') {
    if (!Array.isArray(binding['keyframes'])) return { field: `${where}.keyframes`, why: 'missing' };
    frames = binding['keyframes'] as unknown[];
  } else {
    const tracks = binding['tracks'];
    if (!Array.isArray(tracks) || tracks.length !== 1) return { field: `${where}.tracks`, why: 'only a single track is mapped' };
    const t = tracks[0] as Record<string, unknown>;
    if (t['keyframeOperation'] !== 'SET') return { field: `${where}.tracks[0].keyframeOperation`, why: `${String(t['keyframeOperation'])} is not in the fixture (SET only)` };
    if (!Array.isArray(t['keyframes'])) return { field: `${where}.tracks[0].keyframes`, why: 'missing' };
    frames = t['keyframes'] as unknown[];
  }
  const keys: RawKey[] = [];
  for (const [i, k] of frames.entries()) {
    if (!isRecord(k) || typeof k['timelinePosition'] !== 'number') return { field: `${where}.keyframes[${i}].timelinePosition`, why: 'missing' };
    const v = keyValue(k['value']);
    if (v === null) return { field: `${where}.keyframes[${i}].value`, why: `value type ${isRecord(k['value']) ? String(k['value']['type']) : typeof k['value']} is not mapped (FLOAT and VECTOR only)` };
    keys.push({ t: k['timelinePosition'] as number, value: v, easing: k['easing'] });
  }
  keys.sort((a, b) => a.t - b.t);
  return keys;
}

interface Easing {
  kind: 'cubic' | 'hold' | 'figmaSpring' | 'physicalSpring';
  cubic?: [number, number, number, number];
  bounce?: number;
  physical?: { mass: number; stiffness: number; damping: number; preset: 'GENTLE' | 'QUICK' | 'BOUNCY' | 'SLOW' };
}

function easingOf(e: unknown, map: FigmaMotionMap, field: string): Easing | Rejection {
  if (e === undefined || e === null) return { kind: 'cubic', cubic: map.cubic['CUSTOM_CUBIC_BEZIER'] ?? [0.5, 0, 0.5, 1] };
  if (!isRecord(e)) return { field, why: 'not an easing object' };
  if (e['type'] === 'VARIABLE_ALIAS' || (typeof e['id'] === 'string' && e['type'] === undefined) || (typeof e['id'] === 'string' && String(e['id']).startsWith('VariableID'))) {
    return { field, why: 'a variable-bound easing (VariableAlias) is not resolved' };
  }
  const type = String(e['type']);
  if (type === 'HOLD') return { kind: 'hold' };
  if (type === 'CUSTOM_SPRING' || (isRecord(e['easingFunctionSpring']) && typeof (e['easingFunctionSpring'] as Record<string, unknown>)['bounce'] === 'number')) {
    const s = e['easingFunctionSpring'];
    const bounce = isRecord(s) && typeof s['bounce'] === 'number' ? (s['bounce'] as number) : 0;
    return { kind: 'figmaSpring', bounce: Math.max(0, Math.min(0.95, bounce)) };
  }
  const b = e['easingFunctionCubicBezier'];
  if (isRecord(b)) {
    const v = [b['x1'], b['y1'], b['x2'], b['y2']];
    if (!v.every((x) => typeof x === 'number')) return { field: `${field}.easingFunctionCubicBezier`, why: 'not four numbers' };
    return { kind: 'cubic', cubic: v as [number, number, number, number] };
  }
  if (map.cubic[type]) return { kind: 'cubic', cubic: map.cubic[type] as [number, number, number, number] };
  const key = map.springs[type];
  if (key) {
    const r = calibrationGet(key, '26.5', 'mac');
    const v = r.value as { mass?: number; stiffness?: number; damping?: number } | null;
    if (!v || typeof v.stiffness !== 'number' || typeof v.damping !== 'number') return { field, why: `${key} has no spring parameters in calibration.json` };
    return { kind: 'physicalSpring', physical: { mass: v.mass ?? 1, stiffness: v.stiffness, damping: v.damping, preset: type as 'GENTLE' } };
  }
  return { field, why: `easing ${type} is not in the motion map` };
}

/** Figma's duration-normalized spring at u in [0, 1] (0 to 1 progress), envelope exp(-a u), damping ratio 1 - bounce. */
export function figmaSpring(u: number, bounce: number, a: number): number {
  const zeta = 1 - bounce;
  if (zeta >= 1 - 1e-9) return 1 - Math.exp(-a * u) * (1 + a * u);
  const b = (a * Math.sqrt(1 - zeta * zeta)) / zeta;
  return 1 - Math.exp(-a * u) * (Math.cos(b * u) + (a / b) * Math.sin(b * u));
}

interface Built {
  keys: Keyframe<number[]>[];
  baked?: BakeInfo;
  authored?: Authored;
}

function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

/** Keys of one track in IR units (frames; comp px, degrees, percent), components kept together. */
function buildKeys(raw: RawKey[], toIr: (v: number[]) => number[], fps: number, compEnd: number, map: FigmaMotionMap, field: string, report: ReportItem[], at: string): Built | Rejection {
  const out: Built = { keys: [] };
  let rounded = 0;
  const frames = raw.map((k) => {
    const f = k.t * fps;
    const r = Math.round(f);
    if (Math.abs(f - r) > 0.25) rounded++;
    return r;
  });
  // the easing of each segment: the arriving key's (easingSide 'in', verified) or the leaving key's
  const keys: Keyframe<number[]>[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = frames[i] as number;
    const v = toIr((raw[i] as RawKey).value).map(round6);
    if (keys.length > 0 && (keys[keys.length - 1] as Keyframe<number[]>).t >= t) {
      keys.pop();
      rounded++;
    }
    keys.push({ t, v });
  }
  const final: Keyframe<number[]>[] = [];
  const handle = (x: number, y: number, n: number): { x: number | number[]; y: number | number[] } => (n === 1 ? { x, y } : { x: new Array(n).fill(x), y: new Array(n).fill(y) });
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i] as Keyframe<number[]>;
    final.push(k);
    if (i === keys.length - 1) break;
    const next = keys[i + 1] as Keyframe<number[]>;
    const n = k.v.length;
    const srcIndex = map.easingSide === 'in' ? i + 1 : i;
    const e = easingOf((raw[srcIndex] as RawKey | undefined)?.easing, map, `${field}.keyframes[${srcIndex}].easing`);
    if ('field' in e) return e;
    if (e.kind === 'hold') {
      k.hold = true;
      next.easeIn = handle(1, 1, n);
      continue;
    }
    if (e.kind === 'cubic') {
      const c = e.cubic as [number, number, number, number];
      k.easeOut = handle(c[0], c[1], n);
      next.easeIn = handle(c[2], c[3], n);
      continue;
    }
    // springs: dense LINEAR keys over the segment
    const span = next.t - k.t;
    if (span <= 1) {
      k.easeOut = handle(0, 0, n);
      next.easeIn = handle(1, 1, n);
      continue;
    }
    let end = next.t;
    let settled: BakeInfo['settled'] = 'threshold';
    let sample: (f: number) => number[];
    if (e.kind === 'figmaSpring') {
      const bounce = e.bounce as number;
      sample = (f) => {
        const p = figmaSpring((f - k.t) / span, bounce, map.springEnvelope);
        return k.v.map((a, d) => a + ((next.v[d] as number) - a) * p);
      };
      out.authored ??= { kind: 'figmaSpring', preset: 'CUSTOM', bounce, calibrated: Math.abs(bounce - 0.45) < 1e-3 };
      if (Math.abs(bounce - 0.45) >= 1e-3) report.push(item('warn', 'SPRING_PRESET_UNVERIFIED', `${field}: CUSTOM_SPRING bounce ${round6(bounce)}: the duration-normalized form is verified at bounce 0.45 only`, at, { bounce }, 'import'));
    } else {
      const ph = e.physical as NonNullable<Easing['physical']>;
      const params = { mass: ph.mass, stiffness: ph.stiffness, damping: ph.damping, from: k.v, to: next.v };
      const s = springSettle(params, fps, span + 1000);
      if (k.t + s.frame < end) end = k.t + s.frame;
      else settled = 'clipped';
      sample = (f) => springSample(params, (f - k.t) / fps) as number[];
      out.authored ??= { kind: 'figmaSpring', preset: ph.preset, calibrated: false };
      report.push(item('warn', 'SPRING_PRESET_UNVERIFIED', `${field}: Figma spring preset ${ph.preset} sampled with placeholder parameters (stiffness ${ph.stiffness}, damping ${ph.damping}); Figma publishes none`, at, undefined, 'import'));
    }
    if (end > compEnd) {
      end = compEnd;
      settled = 'compEnd';
    }
    k.easeOut = handle(0, 0, n);
    for (let f = k.t + 1; f < end; f++) final.push({ t: f, v: sample(f).map(round6), easeIn: handle(1, 1, n), easeOut: handle(0, 0, n) });
    if (end < next.t) final.push({ t: end, v: next.v, easeIn: handle(1, 1, n), easeOut: handle(0, 0, n) });
    next.easeIn = handle(1, 1, n);
    out.baked ??= { kind: 'spring', from: k.t, to: end, everyFrame: 1, smooth: false, settled };
    report.push(item('info', settled === 'threshold' ? 'SPRING_SETTLED' : 'SPRING_CLIPPED', `${field}: spring baked from frame ${k.t} to ${end} (${settled})`, at, { from: k.t, to: end, settled }, 'import'));
  }
  // a baked segment ending on the next key's frame leaves two keys there: keep one
  for (const k of final) {
    const prev = out.keys[out.keys.length - 1];
    if (prev && prev.t === k.t) {
      out.keys[out.keys.length - 1] = { ...prev, ...k };
      continue;
    }
    if (k.easeIn === undefined) delete k.easeIn;
    out.keys.push(k);
  }
  if (rounded > 0) report.push(item('info', 'TIME_ROUNDED', `${field}: ${rounded} keyframe time(s) moved more than a quarter frame to land on a frame at ${fps} fps`, at, { rounded }, 'import'));
  return out;
}

function scalarKeys(b: Built, d: number): Keyframe<number>[] {
  return b.keys.map((k) => {
    const out: Keyframe<number> = { t: k.t, v: k.v[d] as number };
    if (k.hold) out.hold = true;
    if (k.easeOut) out.easeOut = { x: Array.isArray(k.easeOut.x) ? (k.easeOut.x[0] as number) : k.easeOut.x, y: Array.isArray(k.easeOut.y) ? (k.easeOut.y[0] as number) : k.easeOut.y };
    if (k.easeIn) out.easeIn = { x: Array.isArray(k.easeIn.x) ? (k.easeIn.x[0] as number) : k.easeIn.x, y: Array.isArray(k.easeIn.y) ? (k.easeIn.y[0] as number) : k.easeIn.y };
    return out;
  });
}

function animated<T>(keys: Keyframe<T>[], b: Built): Animated<T> {
  const a: Animated<T> = { keys, owner: 'import' };
  if (b.baked) a.baked = b.baked;
  if (b.authored) a.authored = b.authored;
  return a;
}

/** Map a document's Figma Motion tracks onto its layers. Returns a new document; report lines are appended to doc.report. */
export function importMotion(motion: AebMotion, docIn: AeirProject, map: FigmaMotionMap = DEFAULT_MOTION_MAP): AeirProject {
  const doc = structuredClone(docIn);
  const report = doc.report;
  const s = doc.meta.pixelScale;
  for (const tl of motion.timelines ?? []) {
    const comp = doc.comps.find((c) => c.id === `fig:${tl.id}`);
    if (!comp || !(tl.duration > 0)) continue;
    const frames = Math.max(1, Math.round(tl.duration * comp.fps));
    comp.durationFrames = frames;
    comp.workArea = [0, frames];
    for (const l of comp.layers) l.outPoint = frames;
    report.push(item('info', 'MOTION_TIMELINE', `comp "${comp.name}": Figma Motion timeline ${tl.duration} s sets the duration to ${frames} frames`, comp.id, { timeline: tl.id }, 'import'));
  }
  for (const track of motion.tracks ?? []) {
    const at = `fig:${track.nodeId}`;
    const reject = (field: string, why: string): void => {
      report.push(item('warn', 'MOTION_IMPORT_REJECTED', `node ${track.nodeId}: ${field} not imported (${why})`, at, { field }, 'import'));
    };
    const sources: [string, unknown, 'manual' | 'animation'][] = [];
    const manual = isRecord(track.manualKeyframeTracks) ? track.manualKeyframeTracks : {};
    for (const [k, v] of Object.entries(manual)) sources.push([k, v, 'manual']);
    if (isRecord(track.animations)) for (const [k, v] of Object.entries(track.animations)) if (!(k in manual)) sources.push([k, v, 'animation']);
    if (sources.length === 0) continue;
    if (!map.verified) {
      for (const [k, , kind] of sources) reject(`${kind === 'manual' ? 'manualKeyframeTracks' : 'animations'}.${k}`, `the motion map (${map.source}) is not derived from a committed Figma Motion fixture`);
      continue;
    }
    const found = findLayer(doc, track.nodeId);
    if (!found) {
      for (const [k, , kind] of sources) reject(`${kind === 'manual' ? 'manualKeyframeTracks' : 'animations'}.${k}`, 'the node built no layer');
      continue;
    }
    const { comp, layer } = found;
    const pos: { x?: Built; y?: Built } = {};
    const t = layer.transform;
    for (const [prop, binding, kind] of sources) {
      const field = `${kind === 'manual' ? 'manualKeyframeTracks' : 'animations'}.${prop}`;
      if (prop === 'fills' || prop === 'strokes' || prop === 'effects') {
        reject(field, 'paint and effect tracks are not mapped in v1');
        continue;
      }
      const m = map.properties[prop];
      if (!m) {
        reject(field, `property ${prop} is not mapped (size, corner and layout tracks need regenerated geometry)`);
        continue;
      }
      const raw = rawKeys(prop, binding, kind);
      if (!Array.isArray(raw)) {
        reject(raw.field, raw.why);
        continue;
      }
      if (raw.length === 0) continue;
      if (!m.verified) report.push(item('warn', 'MOTION_MAPPING_UNVERIFIED', `${field}: no Figma Motion fixture covers ${prop}; imported as ${m.target} with sign ${m.sign}`, at, { prop }, 'import'));
      const staticPos = 'separated' in t.position ? undefined : staticOf(t.position);
      const staticScale = staticOf(t.scale);
      const staticRot = staticOf(t.rotation);
      let toIr: (v: number[]) => number[];
      if (m.target === 'position.x' || m.target === 'position.y' || m.target === 'position') {
        if (!staticPos) {
          reject(field, 'the layer position is already keyed or separated');
          continue;
        }
        // translations are offsets from the resting position (manual baseValue 0, verified)
        if (m.target === 'position') toIr = (v) => [(staticPos[0] as number) + m.sign * (v[0] ?? 0) * s, (staticPos[1] as number) + m.sign * (v[1] ?? 0) * s];
        else {
          const axis = m.target === 'position.x' ? 0 : 1;
          toIr = (v) => [(staticPos[axis] as number) + m.sign * (v[0] ?? 0) * s];
        }
      } else if (m.target === 'rotation') {
        if (staticRot === undefined) {
          reject(field, 'the layer rotation is already keyed');
          continue;
        }
        toIr = (v) => [staticRot + m.sign * (v[0] ?? 0)];
      } else if (m.target === 'opacity') {
        toIr = (v) => [Math.max(0, Math.min(100, (v[0] ?? 1) * 100))];
      } else {
        if (!staticScale) {
          reject(field, 'the layer scale is already keyed');
          continue;
        }
        const sx = Math.sign(staticScale[0]) || 1;
        const sy = Math.sign(staticScale[1]) || 1;
        if (m.target === 'scale') toIr = (v) => [sx * (v[0] ?? 1) * 100, sy * (v[1] ?? v[0] ?? 1) * 100];
        else if (m.target === 'scale.x') toIr = (v) => [sx * (v[0] ?? 1) * 100, staticScale[1]];
        else toIr = (v) => [staticScale[0], sy * (v[0] ?? 1) * 100];
      }
      const built = buildKeys(raw, toIr, comp.fps, comp.durationFrames, map, field, report, at);
      if ('field' in built) {
        reject(built.field, built.why);
        continue;
      }
      if (m.target === 'position.x') pos.x = built;
      else if (m.target === 'position.y') pos.y = built;
      else if (m.target === 'position') {
        t.position = animated(built.keys.map((k) => ({ ...k, v: [k.v[0], k.v[1]] as Vec2, ...(k.easeOut ? { easeOut: { x: (k.easeOut.x as number[])[0] as number, y: (k.easeOut.y as number[])[0] as number } } : {}), ...(k.easeIn ? { easeIn: { x: (k.easeIn.x as number[])[0] as number, y: (k.easeIn.y as number[])[0] as number } } : {}) })) as Keyframe<Vec2>[], built);
      } else if (m.target === 'rotation') t.rotation = animated(scalarKeys(built, 0), built);
      else if (m.target === 'opacity') {
        const keys = scalarKeys(built, 0);
        // a leaf that is one shape group carries its opacity on the group (10.7 group opacity); a container (role 'group',
        // a frame whose paints the planner splits into a bg layer and a precomp of its children) keeps it on the layer, so the
        // fade reaches the children and not only the frame's own paint
        if (layer.role !== 'group' && layer.kind === 'shape' && (layer as ShapeLayer).contents.length === 1 && (layer as ShapeLayer).contents[0]?.kind === 'group') {
          const g = (layer as ShapeLayer).contents[0] as Extract<ShapeLayer['contents'][number], { kind: 'group' }>;
          g.transform.opacity = animated(keys, built);
          // the OPACITY track is the node opacity itself, so the static node opacity on the layer must not multiply it
          layer.opacity = { k: 100 };
        } else layer.opacity = animated(keys, built);
      } else {
        t.scale = animated(built.keys.map((k) => ({ ...k, v: [k.v[0], k.v[1]] as Vec2 })) as Keyframe<Vec2>[], built);
      }
    }
    if (pos.x || pos.y) {
      const sp = 'separated' in t.position ? undefined : staticOf(t.position);
      if (!sp) continue;
      const tx = pos.x?.keys.map((k) => k.t).join(',');
      const ty = pos.y?.keys.map((k) => k.t).join(',');
      if (pos.x && pos.y && tx !== ty) {
        t.position = { separated: true, x: animated(scalarKeys(pos.x, 0), pos.x), y: animated(scalarKeys(pos.y, 0), pos.y) };
        layer.ae.dimensionsSeparated = true;
      } else {
        const lead = (pos.x ?? pos.y) as Built;
        const xs = pos.x ? scalarKeys(pos.x, 0) : null;
        const ys = pos.y ? scalarKeys(pos.y, 0) : null;
        const keys: Keyframe<Vec2>[] = scalarKeys(lead, 0).map((k, i) => {
          const v: Vec2 = [xs ? ((xs[i] as Keyframe<number>).v) : sp[0], ys ? ((ys[i] as Keyframe<number>).v) : sp[1]];
          const out: Keyframe<Vec2> = { t: k.t, v };
          if (k.hold) out.hold = true;
          if (k.easeOut) out.easeOut = k.easeOut;
          if (k.easeIn) out.easeIn = k.easeIn;
          return out;
        });
        t.position = animated(keys, lead);
      }
    }
  }
  return doc;
}
