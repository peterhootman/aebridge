// The feature fixtures of the section 8 preview contract: one small animated scene per feature, built here and committed as
// test/backends/<name>/scene.aeir.json so `aeb render` reaches the same scene. Regenerate with
//   node --experimental-strip-types --no-warnings test/backends/fixtures.ts
// and the contract test fails when a committed scene is not what this file builds.
//
// `explained` names the docs/fidelity.json rows a backend may differ by. A difference between two backends passes only when
// such a row was produced by the fidelity scan for this scene (section 8); a row a fixture lists must also really appear.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AeirProject, Animated, BezierPath, Comp, Handle, Keyframe, Layer, LayerBase, PrecompLayer, RGB, ShapeItem, ShapeLayer, TextDocument, TextLayer, Vec2 } from '../../src/ir/types.ts';

export const HERE = import.meta.dirname;
const PHASE0 = path.resolve(HERE, '..', 'fixtures', 'ir', 'phase0.aeir.json');

type Backend = 'canvaskit' | 'skottie-native' | 'browser';

export interface BackendFixture {
  name: string;
  /** Rows of docs/fidelity.json this scene may differ by, per backend. */
  explained?: Partial<Record<Backend, string[]>>;
  /** Text in the vendored Inter: the harness serves the face and builds chars[]. */
  text?: boolean;
  /** A wider window gate than 28 for scenes whose edges are all moving text or curves: glyph edges differ between SVG and Skia. */
  maxWindowDiff?: number;
  build(): AeirProject;
}

let serial = 0;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A fixed id of the 26-character cl: grammar, the same on every regeneration. */
function nextId(): string {
  serial += 1;
  let n = serial;
  let tail = '';
  for (let i = 0; i < 4; i++) {
    tail = (ALPHABET[n % 32] as string) + tail;
    n = Math.floor(n / 32);
  }
  return `cl:01JBG7QZ7V3M2X9K4N5P6R${tail}`;
}

function layerBase(name: string): LayerBase {
  return {
    id: nextId(), name, role: 'content', inPoint: 0, outPoint: 31, startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true }, blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } }, opacity: { k: 100 },
    masks: [], effects: [], styles: [], markers: [],
  };
}

function groupOf(name: string, items: ShapeItem[], opacity: Animated<number> = { k: 100 }): ShapeItem {
  return {
    kind: 'group', id: nextId(), name, enabled: true,
    transform: { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity },
    items,
  };
}
const rectItem = (x: number, y: number, w: number, h: number): ShapeItem => ({ kind: 'rect', id: nextId(), name: 'rect', enabled: true, size: { k: [w, h] }, position: { k: [x + w / 2, y + h / 2] }, roundness: { k: 0 }, direction: 1 });
const fillItem = (color: Animated<RGB> | RGB): ShapeItem => ({ kind: 'fill', id: nextId(), name: 'fill', enabled: true, color: Array.isArray(color) ? { k: color } : color, opacity: { k: 100 }, fillRule: 1 });
const rectLayer = (name: string, x: number, y: number, w: number, h: number, color: RGB): ShapeLayer => ({ ...layerBase(name), kind: 'shape', contents: [groupOf('g', [rectItem(x, y, w, h), fillItem(color)])] });
const white = (): ShapeLayer => rectLayer('white', 0, 0, 200, 200, [1, 1, 1]);

function docOf(name: string, layers: Layer[], extraComps: Comp[] = [], fps = 30): AeirProject {
  const doc = JSON.parse(readFileSync(PHASE0, 'utf8')) as AeirProject;
  doc.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8S2C';
  doc.meta.name = name;
  doc.meta.generator = 'test/backends/fixtures.ts';
  const comp = doc.comps[0] as Comp;
  Object.assign(comp, { name, width: 200, height: 200, fps, durationFrames: 31, layers, markers: [], bgColor: [1, 1, 1], workArea: [0, 31] });
  doc.comps.push(...extraComps);
  doc.fonts = [{ id: 'font:inter', family: 'Inter', style: 'Regular', weight: 400, italic: false, postScriptName: 'Inter-Regular' }];
  doc.plan = [];
  doc.report = [];
  return doc;
}

const handle = (x: number, y: number): Handle => ({ x, y });
const IN_OUT = { out: handle(0.65, 0), in: handle(0.35, 1) };
function eased<T>(from: T, to: T, dur = 30): Animated<T> {
  const keys: Keyframe<T>[] = [{ t: 0, v: from, easeOut: IN_OUT.out }, { t: dur, v: to, easeIn: IN_OUT.in }];
  return { keys };
}

const flat = (v: Vec2[]): Vec2[] => v.map((): Vec2 => [0, 0]);
const polygon = (v: Vec2[]): BezierPath => ({ closed: true, v, i: flat(v), o: flat(v) });

function textLayer(name: string, text: string, size: number, at: Vec2, extra: Partial<TextDocument> = {}): TextLayer {
  const d: TextDocument = { text, font: 'font:inter', size, fill: [0, 0, 0], tracking: 0, leading: size * 1.2, justification: 0, runs: [], ...extra };
  const out: TextLayer = { ...layerBase(name), kind: 'text', doc: { k: d }, animators: [], pivot: 'firstBaseline' };
  out.transform.position = { k: at };
  return out;
}
const fullRange = { start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1 as const, basedOn: 1 as const, shape: 1 as const, mode: 1 as const };

export const FIXTURES: BackendFixture[] = [
  {
    // p05 case A with the group's opacity keyed: two overlapping paints in one group fade as one, over a white layer
    name: 'group-opacity',
    build() {
      const node: ShapeLayer = {
        ...layerBase('node'), kind: 'shape',
        contents: [groupOf('node', [groupOf('red', [rectItem(10, 50, 120, 100), fillItem([1, 0, 0])]), groupOf('blue', [rectItem(70, 50, 120, 100), fillItem([0, 0, 1])])], eased(100, 25))],
      };
      return docOf('group-opacity', [node, white()]);
    },
  },
  {
    name: 'morph',
    build() {
      const from = polygon([[50, 50], [100, 50], [150, 50], [150, 100], [150, 150], [100, 150], [50, 150], [50, 100]]);
      const to = polygon([[85, 85], [100, 20], [115, 85], [180, 100], [115, 115], [100, 180], [85, 115], [20, 100]]);
      const shape: ShapeLayer = { ...layerBase('morph'), kind: 'shape', contents: [groupOf('g', [{ kind: 'path', id: nextId(), name: 'path', enabled: true, path: eased(from, to), direction: 1 }, fillItem([0.1, 0.2, 0.9])])] };
      return docOf('morph', [shape]);
    },
  },
  {
    name: 'time-remap',
    build() {
      const mover = rectLayer('mover', 0, 75, 50, 50, [1, 0, 0]);
      mover.transform.position = { keys: [{ t: 0, v: [0, 0] }, { t: 30, v: [150, 0] }] };
      const nested: Comp = { id: 'cl:01JBG7QZ7V3M2X9K4N5P6RNEST', name: 'nested', width: 200, height: 200, fps: 30, durationFrames: 31, bgColor: [0, 0, 0], hideShyLayers: false, layers: [mover], markers: [] };
      const pre: PrecompLayer = { ...layerBase('pre'), kind: 'precomp', comp: nested.id, timeRemap: { keys: [{ t: 0, v: 30 }, { t: 30, v: 0 }] } };
      return docOf('time-remap', [pre], [nested]);
    },
  },
  {
    name: 'text-animator',
    text: true,
    build() {
      const t = textLayer('Title', 'HIXOHIXO', 24, [20, 110]);
      t.animators = [{ name: 'aeb', selectors: [{ ...fullRange, end: eased(0, 100) }], props: { position: { k: [0, -40] } } }];
      const tracked = textLayer('Tracked', 'HIXO', 24, [20, 160]);
      tracked.animators = [{ name: 'aeb', selectors: [fullRange], props: { tracking: eased(20, 0) } }];
      return docOf('text-animator', [t, tracked, white()]);
    },
  },
  {
    name: 'text-tracking',
    text: true,
    build() {
      const a = textLayer('Tracked', 'HIXOHI', 24, [20, 80], { tracking: 300 });
      const b = textLayer('Keyed', 'HIXO', 24, [20, 140]);
      b.doc = { keys: [{ t: 0, v: { ...(b.doc as { k: TextDocument }).k, tracking: 500 }, hold: true }, { t: 15, v: { ...(b.doc as { k: TextDocument }).k, text: 'OXIH', tracking: 100 }, hold: true }] };
      return docOf('text-tracking', [a, b, white()]);
    },
  },
  {
    name: 'trim',
    build() {
      const line: BezierPath = { closed: false, v: [[20, 100], [180, 100]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
      const shape: ShapeLayer = {
        ...layerBase('line'), kind: 'shape',
        contents: [groupOf('g', [
          { kind: 'path', id: nextId(), name: 'path', enabled: true, path: { k: line }, direction: 1 },
          { kind: 'trim', id: nextId(), name: 'trim', enabled: true, start: { k: 0 }, end: eased(0, 100), offset: { k: 0 }, multiple: 1 },
          { kind: 'stroke', id: nextId(), name: 'stroke', enabled: true, color: { k: [0, 0.5, 0.2] }, opacity: { k: 100 }, width: { k: 12 }, cap: 1, join: 1, miterLimit: 4 },
        ])],
      };
      return docOf('trim', [shape, white()]);
    },
  },
  {
    name: 'spatial-position',
    build() {
      const dot = rectLayer('dot', -15, -15, 30, 30, [0.9, 0.2, 0.1]);
      dot.transform.position = { keys: [{ t: 0, v: [30, 160], easeOut: handle(0.3, 0), to: [40, -120] }, { t: 30, v: [170, 160], easeIn: handle(0.7, 1), ti: [-40, -120] }] };
      const sep = rectLayer('sep', -10, -10, 20, 20, [0.1, 0.3, 0.9]);
      sep.transform.position = { separated: true, x: eased(20, 180), y: { keys: [{ t: 0, v: 180, easeOut: handle(0.2, 0.7) }, { t: 30, v: 30, easeIn: handle(0.8, 0.3) }] } };
      return docOf('spatial-position', [dot, sep, white()]);
    },
  },
  {
    name: 'baked-spring',
    build() {
      const keys: Keyframe<Vec2>[] = [];
      for (let t = 0; t <= 30; t++) {
        const s = 1 - Math.exp(-t / 6) * Math.cos(t / 2);
        keys.push({ t, v: [20 + 140 * s, 100] });
      }
      const dot = rectLayer('dot', -15, -15, 30, 30, [0.2, 0.6, 0.3]);
      dot.transform.position = { keys, baked: { kind: 'spring', from: 0, to: 30, everyFrame: 1, smooth: false } };
      return docOf('baked-spring', [dot, white()]);
    },
  },
  {
    name: 'effect-keys',
    explained: { canvaskit: ['effect-drop-shadow'], 'skottie-native': ['effect-drop-shadow'], browser: ['effect-drop-shadow'] },
    build() {
      const blur = rectLayer('blur', 30, 30, 60, 60, [0.9, 0.1, 0.1]);
      blur.effects = [{ kind: 'gaussianBlur', blurriness: eased(0, 16), dimensions: 1, repeatEdge: false }];
      const tint = rectLayer('tint', 110, 30, 60, 60, [1, 1, 1]);
      tint.effects = [{ kind: 'tint', black: { k: [0, 0, 0] }, white: eased<RGB>([1, 0, 0], [0, 0, 1]), amount: { k: 100 } }];
      const shadow = rectLayer('shadow', 60, 110, 60, 60, [0.2, 0.7, 0.3]);
      shadow.effects = [{ kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity: { k: 0.8 }, direction: { k: 135 }, distance: eased(0, 16), softness: { k: 8 } }];
      return docOf('effect-keys', [blur, tint, shadow, white()]);
    },
  },
  {
    // merge paths draw on Skottie and not in lottie-web: the difference exists, and the fidelity scan explains it
    name: 'merge-paths',
    explained: { browser: ['merge-paths'] },
    build() {
      const shape: ShapeLayer = {
        ...layerBase('merged'), kind: 'shape',
        contents: [groupOf('g', [rectItem(30, 50, 90, 100), rectItem(80, 50, 90, 100), { kind: 'merge', id: nextId(), name: 'merge', enabled: true, mode: 4 }, fillItem([0.8, 0.1, 0.4])])],
      };
      return docOf('merge-paths', [shape, white()]);
    },
  },
];

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

/** The scene file of a fixture. */
export const sceneFile = (name: string): string => path.join(HERE, name, 'scene.aeir.json');

/** Every fixture's scene as JSON text; serial ids make it the same on every run. */
export function buildScenes(): Map<string, string> {
  serial = 0;
  return new Map(FIXTURES.map((f) => [f.name, `${JSON.stringify(f.build(), null, 1)}\n`]));
}

if (isMain) {
  for (const [name, text] of buildScenes()) {
    mkdirSync(path.join(HERE, name), { recursive: true });
    writeFileSync(sceneFile(name), text);
  }
  process.stdout.write(`wrote ${FIXTURES.length} scenes\n`);
}
