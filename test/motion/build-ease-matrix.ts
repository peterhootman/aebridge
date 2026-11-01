// Generates test/fixtures/ir/ease-matrix.aeir.json, the ease matrix of docs/dev-notes/phase2-contracts.md section 4.
//
//   node --experimental-strip-types --no-warnings test/motion/build-ease-matrix.ts          writes the file
//   node --experimental-strip-types --no-warnings test/motion/build-ease-matrix.ts --check  fails when it differs
//
// One layer per cell, named `<row> <column>`. The IR keys are written directly from PENNER_CUBIC and shared, so this needs
// neither the motion API nor a Figma scene; compileKeys then gives every key its ae block and separates the overshooting
// Position, so the fixture is what `aeb motion run` writes, and `aeb validate` passes on it.
// Cell routes: H BEZIER with handles, L LINEAR, O HOLD, A a literal ae block with no handles, S the track separates, B baked to
// dense LINEAR keys (the contract's `n` cells have no layer). Every Penner row runs on the two 1D rows; the other rows run the
// contract's 8-row spread, all three Back rows, and one Elastic and one Bounce. A short row runs one of each family instead: it
// proves one more property takes every route, and the curves are the long rows' to prove, which is what keeps the matrix under 800
// layers. Every key kind the API can write has a row; the contract's section 4 lists what has none, and why.
// Transform rows sit on null layers because a null exports the smallest tree: the live folder channel carries 200 characters a
// folder (P2-26).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lint, validate } from '../../src/ir/index.ts';
import type { AeEase, AeKeyData, AeirProject, Animated, Authored, BakeInfo, BezierPath, Effect, GradientStops, Handle, Keyframe, Layer, LayerBase, PennerName, RGB, ShapeGroup, ShapeItem, StrokeItem, TextDocument, TextLayer, Vec2 } from '../../src/ir/types.ts';
import { compileKeys } from '../../src/motion/compile.ts';
import { PENNER_BAKED, PENNER_CUBIC, PENNER_OVERSHOOT } from '../../src/motion/penner.ts';
import { derivedId } from '../../src/plan/util.ts';
import { springSample, springSettle } from '../../src/shared/index.ts';

export const MATRIX_PATH = path.resolve(import.meta.dirname, '..', 'fixtures', 'ir', 'ease-matrix.aeir.json');
export const MATRIX_NAME = 'Ease Matrix';

const REPO = path.resolve(import.meta.dirname, '..', '..');
const CREATED = '2026-10-31T00:00:00.000Z';
const FPS = 30;
const SEG = 30; // the two-key segment runs over 30 frames
const COMP_FRAMES = 150; // the settle of the slowest spring and the 4 s roving row fit
const NESTED_FRAMES = 90;
const FONT = 'font:helvetica';

type Route = 'H' | 'L' | 'O' | 'A' | 'S' | 'B';
type V = number | number[] | BezierPath;
type Cubic = readonly [number, number, number, number];

const SPREAD: PennerName[] = ['inSine', 'outQuint', 'inOutCubic', 'inExpo', 'outExpo', 'inCirc', 'outCirc', 'inOutQuart'];
const BAKED_SPREAD: PennerName[] = ['outElastic', 'outBounce'];
const SHORT_CUBIC: PennerName[] = ['inOutCubic'];
const SHORT_BAKED: PennerName[] = ['outBounce'];
const SHORT_BACK: PennerName[] = ['outBack'];
const CUSTOM: Cubic = [0.42, 0.13, 0.58, 0.87];
const AE_LITERAL = { speedIn: 7.25, influenceIn: 33.33, speedOut: 12.5, influenceOut: 75 };
const EASY_EASE = { speedIn: 0, influenceIn: 33.33, speedOut: 0, influenceOut: 33.33 };
const SPRING = { mass: 1, stiffness: 180, damping: 14, velocity: 0 };

// ---- the easings.net formulas of the six rows with no cubic (ruling P2-7); kept here so the matrix does not wait on src/motion/ease

const C4 = (2 * Math.PI) / 3;
const C5 = (2 * Math.PI) / 4.5;

function outBounce(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

const BAKERS: Partial<Record<PennerName, (x: number) => number>> = {
  inElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : -(2 ** (10 * x - 10)) * Math.sin((x * 10 - 10.75) * C4)),
  outElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * C4) + 1),
  inOutElastic: (x) => {
    if (x === 0 || x === 1) return x;
    const s = Math.sin((20 * x - 11.125) * C5);
    return x < 0.5 ? -(2 ** (20 * x - 10) * s) / 2 : (2 ** (-20 * x + 10) * s) / 2 + 1;
  },
  inBounce: (x) => 1 - outBounce(1 - x),
  outBounce,
  inOutBounce: (x) => (x < 0.5 ? (1 - outBounce(1 - 2 * x)) / 2 : (1 + outBounce(2 * x - 1)) / 2),
};

// The Back rows, baked per frame where a track cannot hold y outside [0, 1] (P2-8).
const C1 = 1.70158;
const BACKS: Partial<Record<PennerName, (x: number) => number>> = {
  inBack: (x) => (C1 + 1) * x * x * x - C1 * x * x,
  outBack: (x) => 1 + (C1 + 1) * (x - 1) ** 3 + C1 * (x - 1) ** 2,
  inOutBack: (x) => {
    const c2 = C1 * 1.525;
    return x < 0.5 ? ((2 * x) ** 2 * ((c2 + 1) * 2 * x - c2)) / 2 : ((2 * x - 2) ** 2 * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2;
  },
};

// ---- values

function lerp(a: V, b: V, u: number): V {
  if (typeof a === 'number') return a + ((b as number) - a) * u;
  if (Array.isArray(a)) return a.map((x, i) => x + (((b as number[])[i] as number) - x) * u);
  const p = b as BezierPath;
  const mix = (x: Vec2[], y: Vec2[]): Vec2[] => x.map((c, i) => c.map((n, d) => n + ((y[i] as Vec2)[d] as number - n) * u) as Vec2);
  return { closed: a.closed, v: mix(a.v, p.v), i: mix(a.i, p.i), o: mix(a.o, p.o) };
}

/** Handles for a row: x and y scalars on spatial and shape keys, per-dimension otherwise (3.2 Handle). */
type HandleShape = (x: number, y: number) => Handle;
const scalarHandle: HandleShape = (x, y) => ({ x, y });
const dimHandle = (n: number): HandleShape => (x, y) => ({ x: new Array<number>(n).fill(x), y: new Array<number>(n).fill(y) });

// ---- rows

interface Row {
  name: string;
  from: V;
  to: V;
  handle: HandleShape;
  tangents?: { out: Vec2; in: Vec2 }; // spatial tangents on the two keys of every cell
  aeDims: number; // ease arity of the track, for literal ae blocks
  tanDims?: number; // spatial tangent length of literal ae blocks
  back: 'H' | 'S' | 'B';
  penner: readonly PennerName[]; // the Penner cubic rows this row runs
  baked: readonly PennerName[];
  backs?: readonly PennerName[]; // the Back rows this row runs, all three unless it says
  dotSpring: boolean; // false: the contract's n on SHAPE
  place: (id: string, name: string, track: Animated<never>) => Layer;
}

function base(id: string, name: string): LayerBase {
  return {
    id, name, role: 'content', inPoint: 0, outPoint: COMP_FRAMES, startTime: 0,
    ae: { label: 0, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [200, 200] } },
    opacity: { k: 100 }, masks: [], effects: [], styles: [], markers: [],
  };
}

function nullLayer(id: string, name: string, set: (l: Layer) => void): Layer {
  const l: Layer = { ...base(id, name), kind: 'null' };
  set(l);
  return l;
}

function groupItem(id: string, items: ShapeItem[], position: Animated<Vec2> = { k: [0, 0] }): ShapeGroup {
  return {
    kind: 'group', id: derivedId('matrix-item', id, 'group'), name: 'Group 1', enabled: true, items,
    transform: { anchor: { k: [0, 0] }, position, scale: { k: [100, 100] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: 100 } },
  };
}

const rectItem = (id: string, size: Animated<Vec2>): ShapeItem => ({ kind: 'rect', id: derivedId('matrix-item', id, 'rect'), name: 'Rectangle Path 1', enabled: true, size, position: { k: [0, 0] }, roundness: { k: 0 }, direction: 1 });
const fillItem = (id: string, color: Animated<RGB>): ShapeItem => ({ kind: 'fill', id: derivedId('matrix-item', id, 'fill'), name: 'Fill 1', enabled: true, color, opacity: { k: 100 }, fillRule: 1 });
const pathItem = (id: string, p: Animated<BezierPath>): ShapeItem => ({ kind: 'path', id: derivedId('matrix-item', id, 'path'), name: 'Path 1', enabled: true, path: p, direction: 1 });

const strokeItem = (id: string, over: Partial<StrokeItem>): ShapeItem => ({ kind: 'stroke', id: derivedId('matrix-item', id, 'stroke'), name: 'Stroke 1', enabled: true, color: { k: [1, 1, 1] }, opacity: { k: 100 }, width: { k: 4 }, cap: 1, join: 1, miterLimit: 4, ...over });

const STOPS: GradientStops = { color: [{ pos: 0, mid: 0.5, rgb: [1, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }] };

type GradientField = 'start' | 'end' | 'opacity';

const gradientFill = (id: string, field: GradientField, track: Animated<never>): ShapeItem => ({
  kind: 'gradientFill', id: derivedId('matrix-item', id, 'gfill'), name: 'Gradient Fill 1', enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [100, 0] }, stops: STOPS, opacity: { k: 100 }, fillRule: 1, [field]: track,
});

const gradientStroke = (id: string, field: GradientField, track: Animated<never>): ShapeItem => ({
  kind: 'gradientStroke', id: derivedId('matrix-item', id, 'gstroke'), name: 'Gradient Stroke 1', enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [100, 0] }, stops: STOPS, opacity: { k: 100 }, width: { k: 4 }, cap: 1, join: 1, miterLimit: 4, [field]: track,
});

const shapeLayer = (id: string, name: string, contents: ShapeItem[]): Layer => ({ ...base(id, name), kind: 'shape', contents });

/** One path to paint: a gradient, a stroke, a trim or a Round Corners has nothing to do with no path before it. */
const paintLayer = (id: string, name: string, paint: ShapeItem[]): Layer => shapeLayer(id, name, [groupItem(id, [rectItem(id, { k: [40, 30] }), ...paint])]);

function effectLayer(id: string, name: string, effect: Effect): Layer {
  const l = shapeLayer(id, name, []);
  l.effects = [effect];
  return l;
}

const dropShadow = (track: Partial<Extract<Effect, { kind: 'dropShadow' }>>): Effect => ({ kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity: { k: 0.5 }, direction: { k: 135 }, distance: { k: 5 }, softness: { k: 5 }, ...track });
const motionTile = (track: Partial<Extract<Effect, { kind: 'motionTile' }>>): Effect => ({ kind: 'motionTile', outputWidth: { k: 100 }, outputHeight: { k: 100 }, tileCenter: { k: [200, 200] }, tileWidth: { k: 100 }, tileHeight: { k: 100 }, ...track });
const tint = (track: Partial<Extract<Effect, { kind: 'tint' }>>): Effect => ({ kind: 'tint', black: { k: [0, 0, 0] }, white: { k: [1, 1, 1] }, amount: { k: 100 }, ...track });
const rawEffect = (matchName: string, param: string, track: Animated<never>): Effect => ({ kind: 'raw', matchName, params: [{ matchName: param, value: track }] });

const NESTED_ID = derivedId('matrix', 'comp', 'nested');

function textDoc(text: string): TextDocument {
  return { text, font: FONT, size: 36, fill: [1, 1, 1], tracking: 0, leading: 43.2, justification: 0, runs: [] };
}

function textLayer(id: string, name: string, doc: Animated<TextDocument>, animators: TextLayer['animators']): Layer {
  const l = base(id, name);
  return {
    ...l, kind: 'text', doc, animators, pivot: 'firstBaseline',
    place: { target: { baseline: [200, 200] }, predicted: { firstBaselineFromTop: 25.884, lineCount: 1, aeFirstBaselineFromTop: 25.884, lineHeightPx: 43.2, contentHeight: 43.2, boxSafetyPx: 0 }, hardWrapped: false },
  };
}

function animator(prop: 'tracking' | 'position' | 'scale' | 'fillColor' | 'opacity' | 'rotation', track: Animated<never>): TextLayer['animators'] {
  return [{ name: 'aeb', selectors: [{ start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 }], props: { [prop]: track } }];
}

/** The reveal's shape: the animator's opacity static at 0, so a keyed Start, End or Offset is all that moves. */
function revealAnimator(field: 'start' | 'end' | 'offset', track: Animated<never>): TextLayer['animators'] {
  const selector = { start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1 as const, basedOn: 1 as const, shape: 1 as const, mode: 1 as const };
  return [{ name: 'aeb', selectors: [{ ...selector, [field]: track }], props: { opacity: { k: 0 } } }];
}

const trimItem = (id: string, track: Partial<Extract<ShapeItem, { kind: 'trim' }>>): ShapeItem => ({ kind: 'trim', id: derivedId('matrix-item', id, 'trim'), name: 'Trim Paths 1', enabled: true, start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, multiple: 1, ...track });

const PATH_A: BezierPath = { closed: true, v: [[0, 0], [40, 0], [40, 30], [0, 30]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] };
const PATH_B: BezierPath = { closed: true, v: [[10, 5], [60, 0], [50, 40], [0, 45]], i: [[0, 0], [-5, 0], [0, 5], [5, 0]], o: [[5, 0], [0, 5], [-5, 0], [0, -5]] };

const ONE_D = Object.keys(PENNER_CUBIC).filter((n) => !(PENNER_OVERSHOOT as readonly string[]).includes(n)) as PennerName[];

const SPATIAL_2D = { back: 'B', handle: scalarHandle, tanDims: 2 } as const;

/** A row of one of each family. `over` is the spatial or colour shape; the default is a plain number, per-dimension handles of arity 1. */
function short(name: string, from: V, to: V, place: Row['place'], over: Partial<Pick<Row, 'back' | 'handle' | 'tanDims'>> = {}): Row {
  return { name, from, to, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SHORT_CUBIC, baked: SHORT_BAKED, backs: SHORT_BACK, dotSpring: true, place, ...over };
}

// In-range on purpose: the fake refuses a value outside the property's range (value-range, likely), so what a baked Elastic or
// spring overshoots to stays inside it. An opacity of 30 to 70 reaches 15 and 85.
const ROWS: Row[] = [
  {
    name: '1D Rotation', from: -20, to: 40, handle: dimHandle(1), aeDims: 1, back: 'H', penner: ONE_D, baked: PENNER_BAKED, dotSpring: true,
    place: (id, name, t) => nullLayer(id, name, (l) => { l.transform.rotation = t; }),
  },
  {
    name: '1D Opacity', from: 30, to: 70, handle: dimHandle(1), aeDims: 1, back: 'H', penner: ONE_D, baked: PENNER_BAKED, dotSpring: true,
    place: (id, name, t) => {
      // a shape, not a null: a null draws nothing, so its opacity is OPACITY_INERT
      const l = shapeLayer(id, name, []);
      l.opacity = t;
      return l;
    },
  },
  {
    name: '2D Rect Size', from: [40, 30], to: [80, 60], handle: dimHandle(2), aeDims: 2, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => shapeLayer(id, name, [groupItem(id, [rectItem(id, t), fillItem(id, { k: [1, 0, 0] })])]),
  },
  {
    name: 'Spatial Position', from: [100, 200], to: [300, 260], handle: scalarHandle, tangents: { out: [40, -30], in: [-40, 30] }, aeDims: 1, tanDims: 3, back: 'S', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => nullLayer(id, name, (l) => { l.transform.position = t; }),
  },
  {
    name: 'Spatial Anchor', from: [10, 20], to: [60, 80], handle: scalarHandle, aeDims: 1, tanDims: 3, back: 'B', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => nullLayer(id, name, (l) => { l.transform.anchor = t; }),
  },
  {
    name: 'Spatial Group Position', from: [0, 0], to: [50, 70], handle: scalarHandle, aeDims: 1, tanDims: 2, back: 'B', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => shapeLayer(id, name, [groupItem(id, [rectItem(id, { k: [20, 20] }), fillItem(id, { k: [1, 0, 0] })], t)]),
  },
  {
    name: 'Separated Position', from: 100, to: 300, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => nullLayer(id, name, (l) => {
      l.ae.dimensionsSeparated = true;
      // y runs the same keys shifted, so both followers carry a non-zero delta
      const y = structuredClone(t) as unknown as { keys: Keyframe<number>[] };
      for (const k of y.keys) k.v += 50;
      l.transform.position = { separated: true, x: t, y: y as Animated<number> };
    }),
  },
  {
    name: 'Scale', from: [50, 60], to: [100, 90], handle: dimHandle(2), aeDims: 3, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => nullLayer(id, name, (l) => { l.transform.scale = t; }),
  },
  {
    name: 'COLOR Fill', from: [0.3, 0.35, 0.4], to: [0.7, 0.5, 0.6], handle: dimHandle(1), aeDims: 1, back: 'B', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => shapeLayer(id, name, [groupItem(id, [rectItem(id, { k: [20, 20] }), fillItem(id, t)])]),
  },
  {
    name: 'SHAPE Path', from: PATH_A, to: PATH_B, handle: scalarHandle, aeDims: 1, back: 'B', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: false,
    place: (id, name, t) => shapeLayer(id, name, [groupItem(id, [pathItem(id, t), fillItem(id, { k: [1, 0, 0] })])]),
  },
  {
    name: 'Time Remap', from: 20, to: 50, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => ({ ...base(id, name), kind: 'precomp', comp: NESTED_ID, timeRemap: t }),
  },
  {
    name: 'Effect Shadow Opacity', from: 0.3, to: 0.7, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => {
      const l = shapeLayer(id, name, []);
      l.effects = [{ kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity: t, direction: { k: 135 }, distance: { k: 5 }, softness: { k: 5 } }];
      return l;
    },
  },
  {
    name: 'Animator Tracking', from: 200, to: 20, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, animator('tracking', t)),
  },
  {
    name: 'Animator Position', from: [0, 40], to: [30, 0], handle: scalarHandle, aeDims: 1, tanDims: 3, back: 'B', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, animator('position', t)),
  },
  {
    name: 'Animator Scale', from: [80, 90], to: [120, 110], handle: dimHandle(2), aeDims: 3, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, animator('scale', t)),
  },
  {
    name: 'Animator Fill', from: [0.3, 0.35, 0.4], to: [0.7, 0.5, 0.6], handle: dimHandle(1), aeDims: 1, back: 'B', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, animator('fillColor', t)),
  },
  // the range is [-100, 100], so a baked overshoot has to stay inside it: 30 to 70 reaches 15 and 85, as on opacity
  {
    name: 'Selector Start', from: 30, to: 70, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, revealAnimator('start', t)),
  },
  {
    name: 'Selector End', from: 70, to: 30, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, revealAnimator('end', t)),
  },
  {
    name: 'Selector Offset', from: -40, to: 40, handle: dimHandle(1), aeDims: 1, back: 'H', penner: SPREAD, baked: BAKED_SPREAD, dotSpring: true,
    place: (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, revealAnimator('offset', t)),
  },
  // stroke(n), fill(n).opacity, the keyed dashes (p16 k), gradient(n) (p16 m), rect(n).roundness, trim, shape opacity: one more property on a family above
  short('Stroke Width', 2, 10, (id, name, t) => paintLayer(id, name, [strokeItem(id, { width: t })])),
  short('COLOR Stroke', [0.3, 0.35, 0.4], [0.7, 0.5, 0.6], (id, name, t) => paintLayer(id, name, [strokeItem(id, { color: t })]), { back: 'B' }),
  short('Dash Offset', 0, 30, (id, name, t) => paintLayer(id, name, [strokeItem(id, { dashes: [{ dash: { k: 8 }, gap: { k: 4 } }], dashOffset: t })])),
  short('Dash 1', 8, 20, (id, name, t) => paintLayer(id, name, [strokeItem(id, { dashes: [{ dash: t, gap: { k: 4 } }], dashOffset: { k: 0 } })])),
  short('Gap 1', 4, 16, (id, name, t) => paintLayer(id, name, [strokeItem(id, { dashes: [{ dash: { k: 8 }, gap: t }], dashOffset: { k: 0 } })])),
  short('Fill Opacity', 30, 70, (id, name, t) => paintLayer(id, name, [{ ...(fillItem(id, { k: [1, 0, 0] }) as Extract<ShapeItem, { kind: 'fill' }>), opacity: t }])),
  short('Gradient Start', [0, 0], [30, 40], (id, name, t) => paintLayer(id, name, [gradientFill(id, 'start', t)]), SPATIAL_2D),
  short('Gradient End', [100, 0], [60, 40], (id, name, t) => paintLayer(id, name, [gradientFill(id, 'end', t)]), SPATIAL_2D),
  short('Gradient Opacity', 30, 70, (id, name, t) => paintLayer(id, name, [gradientFill(id, 'opacity', t)])),
  short('Gradient Stroke Start', [0, 0], [30, 40], (id, name, t) => paintLayer(id, name, [gradientStroke(id, 'start', t)]), SPATIAL_2D),
  short('Gradient Stroke End', [100, 0], [60, 40], (id, name, t) => paintLayer(id, name, [gradientStroke(id, 'end', t)]), SPATIAL_2D),
  short('Gradient Stroke Opacity', 30, 70, (id, name, t) => paintLayer(id, name, [gradientStroke(id, 'opacity', t)])),
  short('Rect Roundness', 2, 14, (id, name, t) => shapeLayer(id, name, [groupItem(id, [{ ...(rectItem(id, { k: [40, 30] }) as Extract<ShapeItem, { kind: 'rect' }>), roundness: t }, fillItem(id, { k: [1, 0, 0] })])])),
  short('Trim Start', 10, 40, (id, name, t) => paintLayer(id, name, [trimItem(id, { start: t }), strokeItem(id, {})])),
  short('Trim End', 90, 60, (id, name, t) => paintLayer(id, name, [trimItem(id, { end: t }), strokeItem(id, {})])),
  short('Trim Offset', -40, 40, (id, name, t) => paintLayer(id, name, [trimItem(id, { offset: t }), strokeItem(id, {})])),
  short('Group Opacity', 30, 70, (id, name, t) => {
    // where a shape layer's opacity lands (P2-28): the handle writes the layer, the plan moves it to the root group
    const group = groupItem(id, [rectItem(id, { k: [40, 30] }), fillItem(id, { k: [1, 0, 0] })]);
    group.transform.opacity = t;
    return shapeLayer(id, name, [group]);
  }),
  // the animator's other two handles
  short('Animator Opacity', 30, 70, (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, animator('opacity', t))),
  short('Animator Rotation', -20, 40, (id, name, t) => textLayer(id, name, { k: textDoc('Aa') }, animator('rotation', t))),
  // every field EFFECT_FIELDS lets a script key, past the shadow's opacity above, which holds the one scale that is not 1 (P2-30)
  short('Shadow Color', [0.3, 0.35, 0.4], [0.7, 0.5, 0.6], (id, name, t) => effectLayer(id, name, dropShadow({ color: t })), { back: 'B' }),
  short('Shadow Direction', 45, 135, (id, name, t) => effectLayer(id, name, dropShadow({ direction: t }))),
  short('Shadow Distance', 5, 20, (id, name, t) => effectLayer(id, name, dropShadow({ distance: t }))),
  short('Shadow Softness', 5, 20, (id, name, t) => effectLayer(id, name, dropShadow({ softness: t }))),
  short('Blur Blurriness', 5, 20, (id, name, t) => effectLayer(id, name, { kind: 'gaussianBlur', blurriness: t, dimensions: 1, repeatEdge: false })),
  short('Effect Fill Color', [0.3, 0.35, 0.4], [0.7, 0.5, 0.6], (id, name, t) => effectLayer(id, name, { kind: 'fill', color: t, opacity: { k: 1 } }), { back: 'B' }),
  short('Effect Fill Opacity', 0.3, 0.7, (id, name, t) => effectLayer(id, name, { kind: 'fill', color: { k: [1, 0, 0] }, opacity: t })),
  short('Tint Black', [0.1, 0.15, 0.2], [0.4, 0.3, 0.2], (id, name, t) => effectLayer(id, name, tint({ black: t })), { back: 'B' }),
  short('Tint White', [0.6, 0.7, 0.8], [0.9, 0.8, 0.8], (id, name, t) => effectLayer(id, name, tint({ white: t })), { back: 'B' }),
  short('Tint Amount', 30, 70, (id, name, t) => effectLayer(id, name, tint({ amount: t }))),
  short('Tile Center', [100, 100], [150, 160], (id, name, t) => effectLayer(id, name, motionTile({ tileCenter: t })), SPATIAL_2D),
  short('Tile Width', 30, 70, (id, name, t) => effectLayer(id, name, motionTile({ tileWidth: t }))),
  short('Tile Height', 30, 70, (id, name, t) => effectLayer(id, name, motionTile({ tileHeight: t }))),
  short('Tile Output Width', 110, 150, (id, name, t) => effectLayer(id, name, motionTile({ outputWidth: t }))),
  short('Tile Output Height', 110, 150, (id, name, t) => effectLayer(id, name, motionTile({ outputHeight: t }))),
  // a raw effect's params are compared by their own matchNames (L-19), so their type comes from the row, not the pointer
  short('Raw Scalar', 5, 20, (id, name, t) => effectLayer(id, name, rawEffect('ADBE Gaussian Blur 2', 'ADBE Gaussian Blur 2-0001', t))),
  short('Raw Point', [100, 100], [150, 160], (id, name, t) => effectLayer(id, name, rawEffect('ADBE Tile', 'ADBE Tile-0001', t)), SPATIAL_2D),
  // RGBA, the form a raw effect's colour reads back in; the build's expected export keeps a triple as a triple (requests, "From polish")
  short('Raw Color', [0.3, 0.35, 0.4, 1], [0.7, 0.5, 0.6, 1], (id, name, t) => effectLayer(id, name, rawEffect('ADBE Fill', 'ADBE Fill-0002', t)), { back: 'B' }),
];

// ---- tracks

function cubicHandles(row: Row, c: Cubic): { out: Handle; in: Handle } {
  return { out: row.handle(c[0], c[1]), in: row.handle(c[2], c[3]) };
}

function twoKeys(row: Row, extra0: Partial<Keyframe<V>>, extra1: Partial<Keyframe<V>>): Keyframe<V>[] {
  const a: Keyframe<V> = { t: 0, v: row.from, ...extra0 };
  const b: Keyframe<V> = { t: SEG, v: row.to, ...extra1 };
  if (row.tangents) {
    a.to = row.tangents.out;
    a.ti = [0, 0];
    b.ti = row.tangents.in;
    b.to = [0, 0];
  }
  return [a, b];
}

function literalBlock(row: Row, inE: AeEase, outE: AeEase, more: Partial<AeKeyData> = {}): AeKeyData {
  const rep = (e: AeEase): AeEase[] => new Array(row.aeDims).fill(0).map(() => ({ ...e }));
  const block: AeKeyData = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: rep(inE), easeOut: rep(outE), temporalContinuous: false, temporalAutoBezier: false };
  if (row.tanDims) {
    block.tanIn = new Array<number>(row.tanDims).fill(0);
    block.tanOut = new Array<number>(row.tanDims).fill(0);
    block.spatialContinuous = false;
    block.spatialAutoBezier = false;
  }
  return { ...block, ...more };
}

function aeTrack(row: Row, n: { speedIn: number; influenceIn: number; speedOut: number; influenceOut: number }): Animated<V> {
  const keep: AeEase = { speed: 0, influence: 100 / 6 };
  const k0: Keyframe<V> = { t: 0, v: row.from, ae: literalBlock(row, keep, { speed: n.speedOut, influence: n.influenceOut }) };
  const k1: Keyframe<V> = { t: SEG, v: row.to, ae: literalBlock(row, { speed: n.speedIn, influence: n.influenceIn }, keep) };
  return { keys: [k0, k1], authored: { kind: 'ae', ...n } };
}

function bakedTrack(row: Row, fn: (u: number) => number, kind: BakeInfo['kind'], authored: Authored): Animated<V> {
  const keys: Keyframe<V>[] = [];
  for (let f = 0; f <= SEG; f++) keys.push({ t: f, v: lerp(row.from, row.to, fn(f / SEG)) });
  return { keys, authored, baked: { kind, from: 0, to: SEG, everyFrame: 1, smooth: false } };
}

const unit = { from: 0, to: 1 };

function springEaseTrack(row: Row): Animated<V> {
  const keys: Keyframe<V>[] = [];
  for (let f = 0; f <= SEG; f++) keys.push({ t: f, v: lerp(row.from, row.to, springSample({ ...SPRING, ...unit }, f / FPS) as number) });
  return {
    keys,
    authored: { kind: 'spring', ...SPRING, from: row.from, to: row.to, at: 0, settleFrame: SEG, clipped: true },
    baked: { kind: 'spring', from: 0, to: SEG, everyFrame: 1, smooth: false, settled: 'clipped' },
  };
}

function dotSpringTrack(row: Row): Animated<V> {
  const params = { ...SPRING, from: row.from as number | number[], to: row.to as number | number[] };
  const settle = springSettle(params, FPS, COMP_FRAMES);
  const keys: Keyframe<V>[] = [];
  for (let f = 0; f <= settle.frame; f++) keys.push({ t: f, v: springSample(params, f / FPS) });
  (keys[keys.length - 1] as Keyframe<V>).v = row.to;
  return {
    keys,
    authored: { kind: 'spring', ...SPRING, from: row.from, to: row.to, at: 0, settleFrame: settle.frame },
    baked: { kind: 'spring', from: 0, to: settle.frame, everyFrame: 1, smooth: false, settled: settle.settled },
  };
}

// ---- the cell list

interface CellSpec {
  row: string;
  column: string;
  route: Route;
  make: () => Layer;
}

function cell(row: Row, column: string, route: Route, track: () => Animated<V>): CellSpec {
  return {
    row: row.name, column, route,
    make: () => {
      const name = `${row.name} ${column}`;
      return row.place(derivedId('matrix', row.name, column), name, track() as Animated<never>);
    },
  };
}

function rowCells(row: Row): CellSpec[] {
  const out: CellSpec[] = [];
  out.push(cell(row, 'linear', 'L', () => ({ keys: twoKeys(row, {}, {}) })));
  out.push(cell(row, 'hold', 'O', () => ({ keys: twoKeys(row, { hold: true }, {}) })));
  const cubicTrack = (name: string, c: Cubic): Animated<V> => {
    const h = cubicHandles(row, c);
    return { keys: twoKeys(row, { easeOut: h.out }, { easeIn: h.in }), authored: { kind: 'penner', name } };
  };
  for (const name of row.penner) out.push(cell(row, `cubic ${name}`, 'H', () => cubicTrack(name, PENNER_CUBIC[name] as Cubic)));
  for (const name of row.backs ?? PENNER_OVERSHOOT) {
    const c = PENNER_CUBIC[name] as Cubic;
    if (row.back === 'B') out.push(cell(row, `back ${name}`, 'B', () => bakedTrack(row, BACKS[name] as (u: number) => number, 'overshoot', { kind: 'penner', name })));
    else out.push(cell(row, `back ${name}`, row.back, () => cubicTrack(name, c)));
  }
  for (const name of row.baked) {
    const kind = name.endsWith('Bounce') ? 'bounce' : 'elastic';
    out.push(cell(row, name, 'B', () => bakedTrack(row, BAKERS[name] as (u: number) => number, kind, { kind: 'penner', name })));
  }
  out.push(cell(row, 'custom', 'H', () => {
    const h = cubicHandles(row, CUSTOM);
    return { keys: twoKeys(row, { easeOut: h.out }, { easeIn: h.in }), authored: { kind: 'cubic', x1: CUSTOM[0], y1: CUSTOM[1], x2: CUSTOM[2], y2: CUSTOM[3] } };
  }));
  out.push(cell(row, 'ae', 'A', () => aeTrack(row, AE_LITERAL)));
  out.push(cell(row, 'aeEasyEase', 'A', () => aeTrack(row, EASY_EASE)));
  out.push(cell(row, 'spring ease', 'B', () => springEaseTrack(row)));
  if (row.dotSpring) out.push(cell(row, '.spring', 'B', () => dotSpringTrack(row)));
  return out;
}

const textKeys = (): Animated<TextDocument> => ({ keys: [{ t: 0, v: textDoc('One'), hold: true }, { t: SEG, v: textDoc('Two'), hold: true }] });

function extra(rowName: string, route: Route, build: (id: string, name: string) => Layer): CellSpec {
  return { row: rowName, column: 'extra', route, make: () => build(derivedId('matrix', rowName, 'extra'), `${rowName} extra`) };
}

const h1 = (x: number, y: number): Handle => ({ x: [x], y: [y] });

const ROTATION = (keys: Keyframe<number>[]): ((id: string, name: string) => Layer) => (id, name) => nullLayer(id, name, (l) => { l.transform.rotation = { keys }; });

/** The middle key of the p04 roving run: the same numbers, so the fake's re-time is the measured 2 s to 0.7 s. */
function rovingKeys(): Keyframe<Vec2>[] {
  const row = ROWS.find((r) => r.name === 'Spatial Anchor') as Row;
  return [
    { t: 0, v: [0, 0], ae: literalBlock(row, { speed: 0, influence: 50 }, { speed: 300, influence: 100 }) },
    { t: 60, v: [100, 0], ae: literalBlock(row, { speed: 300, influence: 100 }, { speed: 0, influence: 50 }, { roving: true }) },
    { t: 120, v: [100, 100], ae: literalBlock(row, { speed: 0, influence: 50 }, { speed: 0, influence: 100 / 6 }) },
  ];
}

/** Unequal speeds on a continuous key: whether the flag alone keeps them is unmeasured, so the literal ease must go on after it. */
function flagKeys(): Keyframe<Vec2>[] {
  const row = ROWS.find((r) => r.name === 'Spatial Anchor') as Row;
  const flags: Partial<AeKeyData> = { temporalContinuous: true, spatialContinuous: true };
  return [
    // speed 0 past either end, which is all AE reads there (p19); the unequal speeds a continuous key must keep sit in the middle
    { t: 0, v: [0, 0], ae: literalBlock(row, { speed: 0, influence: 40 }, { speed: 25, influence: 60 }, flags) },
    { t: SEG, v: [100, 50], ae: literalBlock(row, { speed: 10, influence: 40 }, { speed: 20, influence: 60 }, flags) },
    { t: 2 * SEG, v: [200, 80], ae: literalBlock(row, { speed: 30, influence: 60 }, { speed: 0, influence: 40 }, flags) },
  ];
}

/** The example's Fab spring (section 7): 2D, from the ellipse's center, starting at frame 12. */
function fabSpring(): Animated<Vec2> {
  const from: Vec2 = [348, 748];
  const to: Vec2 = [320, 640];
  const params = { mass: 1, stiffness: 220, damping: 18, velocity: 0, from, to };
  const at = 12;
  const settle = springSettle(params, FPS, COMP_FRAMES - at);
  const keys: Keyframe<Vec2>[] = [];
  for (let f = 0; f <= settle.frame; f++) keys.push({ t: at + f, v: springSample(params, f / FPS) as Vec2 });
  (keys[keys.length - 1] as Keyframe<Vec2>).v = to;
  return {
    keys,
    authored: { kind: 'spring', mass: 1, stiffness: 220, damping: 18, velocity: 0, from, to, at, settleFrame: at + settle.frame },
    baked: { kind: 'spring', from: at, to: at + settle.frame, everyFrame: 1, smooth: false, settled: settle.settled },
  };
}

/** `every: 2, smooth: true` (P2-24): BEZIER auto-Bezier keys, the Catmull-Rom slope at influence 16.667, 0 past either end (p17 f_auto). */
function smoothKeys(): Keyframe<number>[] {
  const fn = BAKERS.outElastic as (u: number) => number;
  const frames: number[] = [];
  for (let f = 0; f <= SEG; f += 2) frames.push(f);
  const val = frames.map((f) => -20 + 60 * fn(f / SEG));
  const keys: Keyframe<number>[] = [];
  frames.forEach((f, i) => {
    const lo = Math.max(0, i - 1);
    const hi = Math.min(frames.length - 1, i + 1);
    const slope = (((val[hi] as number) - (val[lo] as number)) / ((frames[hi] as number) - (frames[lo] as number))) * FPS;
    const ease: AeEase = { speed: slope, influence: 100 / 6 };
    const outer: AeEase = { speed: 0, influence: 100 / 6 };
    const block = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [i === 0 ? outer : { ...ease }], easeOut: [i === frames.length - 1 ? outer : { ...ease }], temporalContinuous: true, temporalAutoBezier: true } as const;
    keys.push({ t: f, v: val[i] as number, ae: { ...block, easeIn: [...block.easeIn], easeOut: [...block.easeOut] } });
  });
  return keys;
}

/** A morph is a two-key SHAPE track with equal vertex counts (7.4): a 12-vertex comb into a 12-vertex star, one contour each (P2-11). */
function morphTrack(): Animated<BezierPath> {
  const zero = (n: number): Vec2[] => new Array(n).fill(0).map((): Vec2 => [0, 0]);
  const comb: Vec2[] = [[0, 0], [24, 0], [24, 3], [2, 3], [2, 8], [24, 8], [24, 11], [2, 11], [2, 15], [24, 15], [24, 18], [0, 18]];
  const star: Vec2[] = [[12, 9], [3, 0], [12, 7], [21, 0], [24, 3], [16, 9], [24, 15], [21, 18], [12, 11], [3, 18], [0, 15], [8, 9]];
  const h = PENNER_CUBIC.inOutCubic as Cubic;
  return {
    keys: [
      { t: 0, v: { closed: true, v: comb, i: zero(12), o: zero(12) }, easeOut: scalarHandle(h[0], h[1]) },
      { t: 12, v: { closed: true, v: star, i: zero(12), o: zero(12) }, easeIn: scalarHandle(h[2], h[3]) },
    ],
    authored: { kind: 'morph', from: 'path', to: 'path', correspondence: 'arclength' },
  };
}

/** A keyed selector Start under Units 1 or 2 (the Index triple, P2-25): what the example's full-range selector never keys. */
function selectorAnimator(units: 1 | 2, from: number, to: number): TextLayer['animators'] {
  const start: Animated<number> = { keys: [{ t: 0, v: from, easeOut: h1(0.3, 0.1) }, { t: SEG, v: to, easeIn: h1(0.7, 0.9) }] };
  return [{ name: 'aeb', selectors: [{ start, end: { k: units === 2 ? 2 : 100 }, offset: { k: 0 }, units, basedOn: 1, shape: 1, mode: 1 }], props: { opacity: { k: 0 } } }];
}

const CELL_SPECS: CellSpec[] = [
  ...ROWS.flatMap(rowCells),
  { row: 'TEXT_DOCUMENT', column: 'hold', route: 'O', make: () => textLayer(derivedId('matrix', 'TEXT_DOCUMENT', 'hold'), 'TEXT_DOCUMENT hold', textKeys(), []) },
  extra('Roving', 'A', (id, name) => nullLayer(id, name, (l) => { l.transform.position = { keys: rovingKeys() }; })),
  extra('Hold both sides', 'O', ROTATION([{ t: 0, v: -20 }, { t: 15, v: 10, hold: true }, { t: 30, v: 40 }])),
  extra('Hold one side, BEZIER in', 'H', ROTATION([{ t: 0, v: -20, easeOut: h1(0.3, 0.1) }, { t: 15, v: 10, easeIn: h1(0.7, 0.9), hold: true }, { t: 30, v: 40 }])),
  extra('Hold one side, BEZIER out', 'H', ROTATION([{ t: 0, v: -20, hold: true }, { t: 15, v: 10, easeOut: h1(0.3, 0.1) }, { t: 30, v: 40, easeIn: h1(0.7, 0.9) }])),
  extra('LINEAR in BEZIER out', 'H', ROTATION([{ t: 0, v: -20 }, { t: 15, v: 10, easeOut: h1(0.3, 0.1) }, { t: 30, v: 40, easeIn: h1(0.7, 0.9) }])),
  extra('Asymmetric flags', 'A', (id, name) => nullLayer(id, name, (l) => { l.transform.position = { keys: flagKeys() }; })),
  extra('Zero-delta dimension', 'H', (id, name) => nullLayer(id, name, (l) => {
    l.transform.scale = { keys: [{ t: 0, v: [100, 50], easeOut: { x: [0.3, 0.3], y: [0.1, 0.1] } }, { t: SEG, v: [100, 100], easeIn: { x: [0.7, 0.7], y: [0.9, 0.9] } }] };
  })),
  extra('Morph', 'H', (id, name) => shapeLayer(id, name, [groupItem(id, [pathItem(id, morphTrack()), fillItem(id, { k: [1, 0, 0] })])])),
  extra('Selector Percent Start', 'H', (id, name) => textLayer(id, name, { k: textDoc('Aa') }, selectorAnimator(1, 0, 100))),
  extra('Selector Index Start', 'H', (id, name) => textLayer(id, name, { k: textDoc('Aa') }, selectorAnimator(2, 0, 2))),
  extra('Selector Words', 'L', (id, name) => {
    // what a reveal holds with no key, off its defaults: no other cell writes a Based On or an End
    const animators = revealAnimator('start', { keys: [{ t: 0, v: 0 }, { t: SEG, v: 100 }] } as Animated<never>);
    const selector = animators[0]?.selectors[0] as TextLayer['animators'][number]['selectors'][number];
    selector.basedOn = 3;
    selector.end = { k: 80 };
    return textLayer(id, name, { k: textDoc('Aa Bb') }, animators);
  }),
  extra('Baked spring', 'B', (id, name) => nullLayer(id, name, (l) => { l.transform.position = fabSpring(); })),
  extra('Smooth bake', 'B', (id, name) => nullLayer(id, name, (l) => {
    l.transform.rotation = { keys: smoothKeys(), authored: { kind: 'penner', name: 'outElastic' }, baked: { kind: 'elastic', from: 0, to: SEG, everyFrame: 2, smooth: true } };
  })),
];

export const MATRIX_CELLS: { row: string; column: string; route: Route }[] = CELL_SPECS.map(({ row, column, route }) => ({ row, column, route }));

/** The rows that run one of each family. */
export const MATRIX_SHORT_ROWS: readonly string[] = ROWS.filter((r) => r.backs !== undefined).map((r) => r.name);

export function buildEaseMatrix(): AeirProject {
  const calibration = readFileSync(path.join(REPO, 'calibration.json'));
  return compileKeys({
    aeir: 1,
    id: derivedId('matrix', 'project'),
    meta: {
      name: MATRIX_NAME, generator: 'test/motion/build-ease-matrix.ts', created: CREATED, pixelScale: 1,
      source: { kind: 'motion', script: 'test/motion/build-ease-matrix.ts', base: 'none' }, aeTarget: '26.5',
    },
    folders: [], footage: [],
    comps: [
      {
        id: derivedId('matrix', 'comp', 'main'), name: MATRIX_NAME, width: 400, height: 400, fps: FPS, durationFrames: COMP_FRAMES, bgColor: [0, 0, 0], workArea: [0, COMP_FRAMES],
        hideShyLayers: false, markers: [], layers: CELL_SPECS.map((c) => c.make()),
      },
      {
        id: NESTED_ID, name: 'Matrix Nested', width: 100, height: 100, fps: FPS, durationFrames: NESTED_FRAMES, bgColor: [0, 0, 0], workArea: [0, NESTED_FRAMES], hideShyLayers: false, markers: [],
        layers: [{ ...nullLayer(derivedId('matrix', 'nested', 'null'), 'Nested null', () => undefined), outPoint: NESTED_FRAMES }],
      },
    ],
    fonts: [{ id: FONT, family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica' }],
    assets: [],
    calibration: { file: 'calibration.json', sha256: createHash('sha256').update(calibration).digest('hex'), assumed: [] },
    plan: [],
    report: [],
  });
}

/** Equal apart from the hash of calibration.json, which moves whenever anything in that file does. */
function sameDoc(committed: AeirProject, built: AeirProject): boolean {
  const c = structuredClone(committed);
  c.calibration.sha256 = built.calibration.sha256;
  return JSON.stringify(c) === JSON.stringify(built);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const doc = buildEaseMatrix();
  const problems = [...validate(doc), ...lint(doc, 'ae', { stage: 'build' })].filter((r) => r.level === 'error');
  if (problems.length) {
    process.stderr.write(`${problems.slice(0, 20).map((p) => `${p.code} ${p.at ?? ''}: ${p.message}`).join('\n')}\n`);
    process.exit(1);
  }
  if (process.argv.includes('--check')) {
    const committed = JSON.parse(readFileSync(MATRIX_PATH, 'utf8')) as AeirProject;
    if (!sameDoc(committed, doc)) {
      process.stderr.write('test/fixtures/ir/ease-matrix.aeir.json differs from the generator; regenerate it\n');
      process.exit(1);
    }
    process.stdout.write(`ease matrix ok: ${MATRIX_CELLS.length} cells\n`);
  } else {
    writeFileSync(MATRIX_PATH, `${JSON.stringify(doc)}\n`);
    process.stdout.write(`wrote ${MATRIX_PATH}: ${MATRIX_CELLS.length} cells\n`);
  }
}
