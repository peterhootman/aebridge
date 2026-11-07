// The Phase 2 runtime fixture: one document holding a key on every track the IR can carry, written as the motion stage
// leaves them (handles, not `ae` blocks), so src/shared's compileAe writes the blocks the runtime receives in a real
// build. Every track has the same three keys: an eased segment, then a hold, then the key after the hold, so one track
// exercises BEZIER, one-sided HOLD (BEZIER in, HOLD out) and the key after it (HOLD in, LINEAR out).
import { phase1Fixture } from './phase1-fixture.ts';

type AnyRec = Record<string, any>;

const k = <T>(v: T): { k: T } => ({ k: v });

const OUT = { x: 0.3, y: 0 };
const IN = { x: 0.7, y: 1 };

export function track<T>(a: T, b: T, c: T, tan?: { to: number[]; ti: number[] }): AnyRec {
  return { owner: 'motion', keys: [
    { t: 0, v: a, easeOut: OUT, ...(tan ? { to: tan.to } : {}) },
    { t: 15, v: b, easeIn: IN, hold: true, ...(tan ? { ti: tan.ti } : {}) },
    { t: 30, v: c },
  ] };
}

const one = (a: number, b: number, c: number): AnyRec => track(a, b, c);
const two = (a: number, b: number): AnyRec => track([a, a], [b, a], [b, b]);
const spatial2 = (a: number, b: number): AnyRec => track([a, a], [b, a], [b, b], { to: [1, 2], ti: [-1, -2] });
const rgb = (): AnyRec => track([1, 0, 0], [0, 1, 0], [0, 0, 1]);
const zeros = (n: number): number[][] => Array.from({ length: n }, () => [0, 0]);
const box = (w: number): AnyRec => ({ closed: true, v: [[0, 0], [w, 0], [w, w], [0, w]], i: zeros(4), o: zeros(4) });
const path = (): AnyRec => track(box(10), box(20), box(30));

function layer(id: string, kind: string, name: string, extra: AnyRec = {}): AnyRec {
  return {
    id, kind, name, role: 'content', inPoint: 0, outPoint: 60, startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true }, blend: 'NORMAL',
    transform: { anchor: k([0, 0]), position: k([100, 100]), scale: k([100, 100]), rotation: k(0) },
    opacity: k(100), masks: [], effects: [], styles: [], markers: [], ...extra,
  };
}

const STOPS = { color: [{ pos: 0, mid: 0.5, rgb: [1, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }] };

function contents(): AnyRec[] {
  const base = (kind: string, id: string): AnyRec => ({ kind, id, name: `${kind} ${id}`, enabled: true });
  return [{
    ...base('group', 'g1'),
    transform: { anchor: spatial2(0, 1), position: spatial2(0, 10), scale: two(100, 50), rotation: one(0, 45, 90), skew: one(0, 5, 10), skewAxis: one(0, 15, 30), opacity: one(100, 50, 0) },
    items: [
      { ...base('path', 'p1'), direction: 1, path: path() },
      { ...base('rect', 'r1'), direction: 1, size: two(10, 20), position: spatial2(0, 5), roundness: one(0, 2, 4) },
      { ...base('ellipse', 'e1'), direction: 1, size: two(10, 20), position: spatial2(0, 5) },
      { ...base('polystar', 's1'), star: true, points: one(5, 6, 7), position: spatial2(0, 5), rotation: one(0, 10, 20), outerRadius: one(30, 40, 50), innerRadius: one(10, 12, 14), outerRoundness: one(0, 5, 10), innerRoundness: one(0, 5, 10) },
      { ...base('trim', 't1'), start: one(0, 10, 20), end: one(100, 80, 60), offset: one(0, 45, 90), multiple: 1 },
      { ...base('roundCorners', 'rc1'), radius: one(0, 4, 8) },
      { ...base('offset', 'o1'), amount: one(0, 2, 4), join: 1, miterLimit: 4 },
      { ...base('repeater', 'rp1'), copies: one(2, 3, 4), offset: one(0, 1, 2), composite: 1, transform: { anchor: spatial2(0, 1), position: spatial2(10, 20), scale: two(100, 80), rotation: one(0, 10, 20), skew: k(0), skewAxis: k(0), opacity: k(100), startOpacity: one(100, 90, 80), endOpacity: one(100, 50, 0) } },
      { ...base('stroke', 'st1'), color: rgb(), opacity: one(100, 50, 0), width: one(1, 2, 3), cap: 1, join: 1, miterLimit: 4,
        dashes: [{ dash: one(4, 5, 6), gap: one(2, 3, 4) }, { dash: one(7, 8, 9), gap: one(3, 4, 5) }, { dash: one(1, 2, 3), gap: one(1, 2, 3) }], dashOffset: one(0, 3, 6) },
      { ...base('fill', 'f1'), color: rgb(), opacity: one(100, 50, 0), fillRule: 1 },
      { ...base('gradientFill', 'gf1'), type: 'linear', start: spatial2(0, 5), end: spatial2(50, 60), highlightLength: one(0, 10, 20), highlightAngle: one(0, 15, 30), stops: STOPS, opacity: one(100, 50, 0), fillRule: 1 },
      { ...base('gradientStroke', 'gs1'), type: 'radial', start: spatial2(0, 5), end: spatial2(50, 60), highlightLength: one(0, 10, 20), highlightAngle: one(0, 15, 30), stops: STOPS, opacity: one(100, 50, 0), width: one(1, 2, 3), cap: 1, join: 1, miterLimit: 4 },
    ],
  }];
}

const docKey = (text: string): AnyRec => ({ text, font: 'font:inter', size: 24, fill: [0, 0, 0], tracking: 0, leading: 30, justification: 0, runs: [] });

export function selector(overrides: AnyRec = {}): AnyRec {
  return { start: k(0), end: k(100), offset: k(0), units: 1, basedOn: 1, shape: 1, mode: 1, ...overrides };
}

export function everyTrack(): AnyRec {
  const doc = phase1Fixture();
  const shapes = layer('fig:2:1', 'shape', 'Every shape track', {
    transform: { anchor: track([0, 0], [5, 5], [10, 10], { to: [1, 1], ti: [-1, -1] }), position: track([0, 0], [50, 0], [50, 50], { to: [10, 0], ti: [-10, 0] }), scale: two(100, 50), rotation: one(0, 45, 90) },
    opacity: one(0, 50, 100),
    contents: contents(),
    masks: [{ id: 'm1', name: 'Mask 1', mode: 'ADD', inverted: false, path: path(), opacity: one(100, 50, 0), feather: two(0, 4), expansion: one(0, 1, 2) }],
    effects: [
      { kind: 'dropShadow', color: rgb(), opacity: one(0.25, 0.5, 0.75), direction: one(135, 150, 180), distance: one(4, 8, 12), softness: one(8, 16, 24) },
      { kind: 'gaussianBlur', blurriness: one(0, 8, 16), dimensions: 1, repeatEdge: false },
      { kind: 'fill', color: rgb(), opacity: one(0, 0.5, 1) },
      { kind: 'tint', black: rgb(), white: rgb(), amount: one(0, 50, 100) },
      { kind: 'motionTile', outputWidth: one(100, 150, 200), outputHeight: one(100, 150, 200), tileCenter: spatial2(50, 100), tileWidth: one(100, 50, 25), tileHeight: one(100, 50, 25) },
    ],
  });
  const separated = layer('fig:2:2', 'shape', 'Separated', {
    transform: { anchor: track([0, 0], [1, 1], [2, 2]), position: { separated: true, x: one(0, 50, 100), y: one(0, 25, 50) }, scale: k([100, 100]), rotation: k(0) },
    contents: [{ kind: 'group', id: 'g2', name: 'Group', enabled: true, items: [], transform: { anchor: k([0, 0]), position: k([0, 0]), scale: k([100, 100]), rotation: k(0), skew: k(0), skewAxis: k(0), opacity: k(100) } }],
  });
  const text = layer('fig:2:3', 'text', 'Animated text', {
    ae: { label: 2, shy: false, guide: false, locked: false, enabled: true },
    doc: { keys: [{ t: 0, v: docKey('one') }, { t: 15, v: docKey('two') }, { t: 30, v: docKey('three') }] },
    pivot: 'firstBaseline',
    animators: [
      {
        name: 'aeb',
        selectors: [selector({ start: one(0, 25, 50), end: one(100, 90, 80), offset: one(0, 5, 10) })],
        props: {
          position: track([0, 0, 0], [10, 0, 0], [10, 10, 0], { to: [1, 0], ti: [-1, 0] }), scale: track([100, 100, 100], [80, 80, 100], [50, 50, 100]), rotation: one(0, 10, 20), opacity: one(0, 50, 100),
          fillColor: rgb(), strokeWidth: one(0, 1, 2), tracking: one(200, 100, 0), lineSpacing: two(0, 4),
        },
      },
      { name: 'by index', selectors: [selector({ start: one(0, 1, 2), end: one(3, 4, 5), offset: one(0, 1, 2), units: 2, basedOn: 3, shape: 2, mode: 2 })], props: { opacity: one(100, 50, 0) } },
    ],
  });
  const precomp = layer('fig:2:4', 'precomp', 'Remapped', { comp: 'fig:2:9', timeRemap: one(0, 15, 45) });
  const inner = layer('fig:2:10', 'shape', 'Inner', { contents: [] });
  doc['comps'] = [
    { id: 'fig:2:0', name: 'Every track', folder: 'fold:frame', width: 400, height: 300, fps: 30, durationFrames: 60, bgColor: [1, 1, 1], hideShyLayers: true,
      markers: [{ t: 12, comment: 'intro', duration: 18, label: 3 }], layers: [text, shapes, separated, precomp] },
    { id: 'fig:2:9', name: 'Inner', folder: 'fold:pre', width: 100, height: 100, fps: 30, durationFrames: 60, bgColor: [0, 0, 0], hideShyLayers: true, markers: [], layers: [inner] },
  ];
  doc['assets'] = [];
  doc['footage'] = [];
  return doc;
}

/**
 * Spatial keys whose flags stand apart, as AE allows and the corpus never holds (every spatial key of it reads temporal and spatial continuity alike): a key continuous in time and
 * not in space, and the reverse, on a layer's Position and a shape group's, each with the block a read of AE writes, so the build writes the flags as they stand (F-spatial-continuous-from-temporal).
 */
export function flaggedSpatial(): AnyRec {
  const doc = everyTrack();
  const ease = [{ speed: 0, influence: 33.33 }];
  // a layer's Position holds three tangent elements and a group's two, as AE reports them (p04)
  const key = (t: number, v: number[], dims: number, flags: AnyRec): AnyRec => ({ t, v, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease, easeOut: ease, tanIn: new Array(dims).fill(0), tanOut: new Array(dims).fill(0), temporalAutoBezier: false, spatialAutoBezier: false, ...flags } });
  const keys = (dims: number): AnyRec => ({ owner: 'human', keys: [
    key(0, [0, 0], dims, { temporalContinuous: false, spatialContinuous: false }),
    key(15, [50, 0], dims, { temporalContinuous: true, spatialContinuous: false }),
    key(30, [50, 50], dims, { temporalContinuous: false, spatialContinuous: true }),
    key(45, [0, 50], dims, { temporalContinuous: false, spatialContinuous: false }),
  ] });
  const flagged = layer('fig:2:5', 'shape', 'Flagged', {
    transform: { anchor: k([0, 0]), position: keys(3), scale: k([100, 100]), rotation: k(0) },
    contents: [{ kind: 'group', id: 'g5', name: 'Group', enabled: true, items: [], transform: { anchor: k([0, 0]), position: keys(2), scale: k([100, 100]), rotation: k(0), skew: k(0), skewAxis: k(0), opacity: k(100) } }],
  });
  (doc['comps'][0]['layers'] as AnyRec[]).push(flagged);
  return doc;
}
