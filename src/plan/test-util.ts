// Builders for the plan tests: hand-made pre-plan documents in the importer's shape (docs/dev-notes/phase1-requests-plan.md).
// Coordinates are given as absolute Figma boxes [x, y, w, h] (pixelScale 1, the main frame at the origin) and converted to
// the IR conventions: anchor [w/2, h/2], position = the box centre in the parent's space, origin.figma.absoluteBoundingBox =
// the box, so lint's AABB cross-check verifies every move the planner makes.

import assert from 'node:assert/strict';
import { lint, validate } from '../ir/index.ts';
import type {
  AeirProject,
  Animated,
  BezierPath,
  Effect,
  FillItem,
  FootageLayer,
  ImageCrop,
  Layer,
  LayerBase,
  Origin,
  RGB,
  ShapeGroup,
  ShapeItem,
  ShapeLayer,
  StrokeItem,
  TextLayer,
  Vec2,
} from '../ir/types.ts';

export type Box4 = [number, number, number, number];
type Figma = NonNullable<Origin['figma']>;

export interface NodeSpec {
  node: string; // Figma node id, e.g. '1:2'
  name?: string;
  type?: string;
  box: Box4; // absolute Figma box
  parent?: { node: string; box: Box4 }; // the parent container (positions are relative to its top-left)
  opacity?: Animated<number>;
  blend?: string;
  effects?: Effect[];
  figma?: Partial<Figma>;
  enabled?: boolean;
}

export function figmaOrigin(spec: NodeSpec, type: string): Origin {
  const [x, y, width, height] = spec.box;
  return {
    figma: {
      fileKey: 'PLANTEST',
      nodeId: spec.node,
      version: '1',
      type,
      absoluteBoundingBox: { x, y, width, height },
      visible: spec.enabled !== false,
      ...spec.figma,
    },
  };
}

export function base(spec: NodeSpec, role: LayerBase['role'], label: number, type: string): LayerBase {
  const [x, y, w, h] = spec.box;
  const px = spec.parent?.box[0] ?? 0;
  const py = spec.parent?.box[1] ?? 0;
  const b: LayerBase = {
    id: `fig:${spec.node}`,
    name: spec.name ?? spec.node,
    role,
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label, shy: false, guide: false, locked: false, enabled: spec.enabled !== false },
    blend: spec.blend ?? 'NORMAL',
    transform: { anchor: { k: [w / 2, h / 2] }, position: { k: [x - px + w / 2, y - py + h / 2] }, scale: { k: [100, 100] }, rotation: { k: 0 } },
    opacity: spec.opacity ?? { k: 100 },
    masks: [],
    effects: spec.effects ?? [],
    styles: [],
    markers: [],
    origin: figmaOrigin(spec, type),
  };
  if (spec.parent !== undefined) b.parent = `fig:${spec.parent.node}`;
  return b;
}

export function grp(id: string, items: ShapeItem[], opacity = 100): ShapeGroup {
  return {
    kind: 'group',
    id,
    name: 'Group',
    enabled: true,
    transform: {
      anchor: { k: [0, 0] },
      position: { k: [0, 0] },
      scale: { k: [100, 100] },
      rotation: { k: 0 },
      skew: { k: 0 },
      skewAxis: { k: 0 },
      opacity: { k: opacity },
    },
    items,
  };
}

export function rectItem(id: string, w: number, h: number, roundness = 0): ShapeItem {
  return { kind: 'rect', id, name: 'Rectangle Path 1', enabled: true, size: { k: [w, h] }, position: { k: [w / 2, h / 2] }, roundness: { k: roundness }, direction: 1 };
}

export function pathItem(id: string, path: BezierPath): ShapeItem {
  return { kind: 'path', id, name: 'Path', enabled: true, path: { k: path }, direction: 1 };
}

export function fillItem(id: string, rgb: RGB, opacity = 100, fillRule: 1 | 2 = 1): FillItem {
  return { kind: 'fill', id, name: 'Fill 1', enabled: true, color: { k: rgb }, opacity: { k: opacity }, fillRule };
}

export function strokeItem(id: string, rgb: RGB, width: number, opacity = 100): StrokeItem {
  return { kind: 'stroke', id, name: 'Stroke 1', enabled: true, color: { k: rgb }, opacity: { k: opacity }, width: { k: width }, cap: 1, join: 1, miterLimit: 4 };
}

/** A closed polygon path (straight edges) from points. */
export function poly(points: Vec2[]): BezierPath {
  return { closed: true, v: points.map((p) => [p[0], p[1]] as Vec2), i: points.map(() => [0, 0] as Vec2), o: points.map(() => [0, 0] as Vec2) };
}

/** A square path, clockwise (y down) unless ccw. */
export function square(x: number, y: number, s: number, ccw = false): BezierPath {
  const pts: Vec2[] = [
    [x, y],
    [x + s, y],
    [x + s, y + s],
    [x, y + s],
  ];
  return poly(ccw ? pts.reverse() : pts);
}

/** A RECTANGLE-like shape node: a rect at [0, 0, w, h] with the given paints. */
export function rectNode(spec: NodeSpec, paints: ShapeItem[], extra: ShapeItem[] = []): ShapeLayer {
  const [, , w, h] = spec.box;
  const id = `fig:${spec.node}`;
  return { ...base(spec, 'content', 8, spec.type ?? 'RECTANGLE'), kind: 'shape', contents: [grp(`${id}#group`, [rectItem(`${id}#rect`, w, h), ...extra, ...paints])] };
}

/** A VECTOR-like shape node from explicit subpaths (layer space). */
export function vectorNode(spec: NodeSpec, paths: BezierPath[], paints: ShapeItem[]): ShapeLayer {
  const id = `fig:${spec.node}`;
  return { ...base(spec, 'content', 8, spec.type ?? 'VECTOR'), kind: 'shape', contents: [grp(`${id}#group`, [...paths.map((p, n) => pathItem(`${id}#path-${n + 1}`, p)), ...paints])] };
}

/** A container (GROUP, FRAME, INSTANCE, ...): role group, its own paints in contents (geometry kept for frames). */
export function containerNode(spec: NodeSpec, type: string, paints: ShapeItem[] = []): ShapeLayer {
  const [, , w, h] = spec.box;
  const id = `fig:${spec.node}`;
  const contents: ShapeItem[] = type === 'GROUP' ? [] : [grp(`${id}#group`, [rectItem(`${id}#rect`, w, h, spec.figma?.cornerRadii?.[0] ?? 0), ...paints])];
  return { ...base({ ...spec, type }, 'group', 5, type), kind: 'shape', contents };
}

/** The main frame's background holder (`■ BG`). */
export function rootHolder(node: string, w: number, h: number, paints: ShapeItem[]): ShapeLayer {
  const spec: NodeSpec = { node, name: '■ BG', box: [0, 0, w, h] };
  const b = base(spec, 'bg', 16, 'FRAME');
  b.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8SBG';
  b.ae.locked = true;
  return { ...b, kind: 'shape', contents: [grp(`fig:${node}#group`, [rectItem(`fig:${node}#rect`, w, h), ...paints])] };
}

export function textNode(spec: NodeSpec, text: string): TextLayer {
  const [x, y] = spec.box;
  const px = spec.parent?.box[0] ?? 0;
  const py = spec.parent?.box[1] ?? 0;
  const b = base(spec, 'content', 2, 'TEXT');
  const baseline: Vec2 = [x - px, y - py + 20];
  b.transform = { anchor: { k: [0, 0] }, position: { k: baseline }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  if (b.origin?.figma) b.origin.figma.absoluteBoundingBox = null;
  return {
    ...b,
    kind: 'text',
    pivot: 'firstBaseline',
    animators: [],
    doc: { k: { text, font: 'font:helvetica', size: 24, fill: [0, 0, 0], tracking: 0, leading: 28.8, justification: 0, runs: [] } },
    place: {
      target: { baseline },
      predicted: { firstBaselineFromTop: 20, lineCount: 1, aeFirstBaselineFromTop: 20, lineHeightPx: 28.8, contentHeight: 28.8, boxSafetyPx: 0 },
      hardWrapped: false,
    },
  };
}

/**
 * An image node in the runtime's footage convention: the layer's own space is the image's pixel grid (anchor at the image
 * centre in image pixels), and the transform carries crop.placement (image px to node px) on top of the node's place.
 */
export function footageNode(spec: NodeSpec, footage: string, crop: ImageCrop, imageSize: Vec2 = [400, 300]): FootageLayer {
  const b = base(spec, 'content', 4, 'RECTANGLE');
  const [x, y] = spec.box;
  const px = spec.parent?.box[0] ?? 0;
  const py = spec.parent?.box[1] ?? 0;
  const [a, bb, c, d, e, f] = crop.placement;
  const center: Vec2 = [imageSize[0] / 2, imageSize[1] / 2];
  const inNode: Vec2 = [a * center[0] + c * center[1] + e, bb * center[0] + d * center[1] + f];
  b.transform = { anchor: { k: center }, position: { k: [x - px + inNode[0], y - py + inNode[1]] }, scale: { k: [Math.hypot(a, bb) * 100, Math.hypot(c, d) * 100] }, rotation: { k: 0 } };
  return { ...b, kind: 'footage', footage, crop };
}

export function makeDoc(layers: Layer[], opts: { w?: number; h?: number; extraComps?: AeirProject['comps'] } = {}): AeirProject {
  const w = opts.w ?? 400;
  const h = opts.h ?? 300;
  return {
    aeir: 1,
    id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S2C',
    meta: {
      name: 'PlanTest',
      generator: 'plan tests',
      created: '2026-10-28T00:00:00.000Z',
      pixelScale: 1,
      source: { kind: 'figma', fileKey: 'PLANTEST', version: '1', nodeIds: ['1:1'], access: 'mcp', transformSpace: 'parent' },
    },
    folders: [{ id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S0T', name: 'PlanTest' }],
    footage: [{ id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8FT1', name: 'photo.png', source: { kind: 'file', asset: 'asset:photo', width: 400, height: 300, alpha: 'STRAIGHT' } }],
    comps: [
      {
        id: 'fig:1:1',
        name: 'PlanTest',
        folder: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S0T',
        width: w,
        height: h,
        fps: 30,
        durationFrames: 60,
        bgColor: [1, 1, 1],
        hideShyLayers: true,
        layers,
        markers: [],
        origin: { figma: { fileKey: 'PLANTEST', nodeId: '1:1', version: '1', type: 'FRAME', absoluteBoundingBox: { x: 0, y: 0, width: w, height: h }, clipsContent: true } },
      },
      ...(opts.extraComps ?? []),
    ],
    fonts: [{ id: 'font:helvetica', family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica' }],
    assets: [{ id: 'asset:photo', kind: 'image', path: 'assets/photo.png', sha256: '0'.repeat(64), mime: 'image/png', w: 400, h: 300, exportScale: 1 }],
    calibration: { file: 'calibration.json', sha256: '0'.repeat(64), assumed: [] },
    plan: [],
    report: [],
  };
}

/** Schema validation and lint: no error-level item (lint's info and warn lines are allowed). */
export function assertValid(doc: AeirProject, label = 'document'): void {
  const schema = validate(doc);
  assert.deepEqual(schema, [], `${label}: schema errors\n${JSON.stringify(schema.slice(0, 5), null, 1)}`);
  const errors = lint(doc, 'ae').filter((i) => i.level === 'error');
  assert.deepEqual(errors, [], `${label}: lint errors\n${JSON.stringify(errors.slice(0, 5), null, 1)}`);
}

export function layerById(doc: AeirProject, id: string): Layer {
  for (const comp of doc.comps) {
    const l = comp.layers.find((x) => x.id === id);
    if (l !== undefined) return l;
  }
  throw new Error(`no layer ${id}`);
}

export function compOfLayer(doc: AeirProject, id: string): AeirProject['comps'][number] {
  const c = doc.comps.find((comp) => comp.layers.some((l) => l.id === id));
  if (c === undefined) throw new Error(`no comp holds ${id}`);
  return c;
}

export function ids(doc: AeirProject, compIndex = 0): string[] {
  return (doc.comps[compIndex] as AeirProject['comps'][number]).layers.map((l) => l.id);
}

export const RED: RGB = [1, 0, 0];
export const BLUE: RGB = [0, 0, 1];
export const GREY: RGB = [0.5, 0.5, 0.5];
