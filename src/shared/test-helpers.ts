// Hand-built IR documents for the shared module's tests (no fixture files: the IR fixtures live in test/).
import type { AeirProject, Animated, Comp, Footage, Layer, LayerBase, ShapeItem, TextDocument, Vec2 } from '../ir/types.ts';

export function k<T>(v: T): Animated<T> { return { k: v }; }

export function layerBase(id: string, over: Partial<LayerBase> = {}): LayerBase {
  return {
    id, name: id, role: 'content', inPoint: 0, outPoint: 150, startTime: 0,
    ae: { label: 0, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: k<Vec2>([0, 0]), scale: k<Vec2>([100, 100]), rotation: k(0), position: k<Vec2>([0, 0]) },
    opacity: k(100), masks: [], effects: [], styles: [], markers: [],
    ...over,
  };
}

export function shapeLayer(id: string, contents: ShapeItem[], over: Partial<LayerBase> = {}): Layer {
  return { ...layerBase(id, over), kind: 'shape', contents };
}

export function textLayer(id: string, doc: TextDocument, over: Partial<LayerBase> = {}): Layer {
  return { ...layerBase(id, over), kind: 'text', doc: k(doc), animators: [], pivot: 'firstBaseline' };
}

export function nullLayer(id: string, over: Partial<LayerBase> = {}): Layer {
  return { ...layerBase(id, over), kind: 'null' };
}

export function textDoc(over: Partial<TextDocument> = {}): TextDocument {
  return { text: 'Hello', font: 'f1', size: 20, tracking: 0, leading: 24, justification: 0, runs: [], ...over };
}

export function group(id: string, items: ShapeItem[], over: Partial<Extract<ShapeItem, { kind: 'group' }>['transform']> = {}): ShapeItem {
  return {
    kind: 'group', id, name: id, enabled: true, items,
    transform: { anchor: k<Vec2>([0, 0]), position: k<Vec2>([0, 0]), scale: k<Vec2>([100, 100]), rotation: k(0), skew: k(0), skewAxis: k(0), opacity: k(100), ...over },
  };
}

export function rect(id: string, size: Vec2, position: Vec2): ShapeItem {
  return { kind: 'rect', id, name: id, enabled: true, size: k(size), position: k(position), roundness: k(0), direction: 1 };
}

export function fill(id: string): ShapeItem {
  return { kind: 'fill', id, name: id, enabled: true, color: k([1, 0, 0]), opacity: k(100), fillRule: 1 };
}

export function stroke(id: string, width: number): ShapeItem {
  return { kind: 'stroke', id, name: id, enabled: true, color: k([0, 0, 0]), opacity: k(100), width: k(width), cap: 1, join: 1, miterLimit: 4 };
}

export function comp(id: string, layers: Layer[], over: Partial<Comp> = {}): Comp {
  return { id, name: id, width: 400, height: 300, fps: 30, durationFrames: 150, bgColor: [1, 1, 1], hideShyLayers: false, layers, markers: [], ...over };
}

export function project(comps: Comp[], footage: Footage[] = []): AeirProject {
  return {
    aeir: 1, id: 'p1',
    meta: { name: 'test', generator: 'test', created: '2026-10-28T00:00:00Z', pixelScale: 1, source: { kind: 'svg', file: 'x.svg', sha256: '0' } },
    folders: [], footage, comps, fonts: [], assets: [], calibration: { file: 'calibration.json', sha256: '0', assumed: [] }, plan: [], report: [],
  };
}
