// Shared state of one importFigma run and the small factories every import stage uses: layers with the defaults of section
// 10 (timing, labels by role, unique names), shape groups, Origin.figma with unknownFields, colors and blend modes.
import enums from '../ir/enums.json' with { type: 'json' };
import type {
  Asset,
  BlendMode,
  Comp,
  FigmaScene,
  Folder,
  FontRef,
  Footage,
  Layer,
  LayerBase,
  Origin,
  ReportItem,
  RGB,
  ShapeGroup,
  ShapeItem,
  Vec2,
} from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';
import type { Chain } from './aabb.ts';
import { item, type Level } from './errors.ts';
import { figmaUrl } from './ids.ts';
import type { FColor, FigmaDeps, FigmaImportOptions, FNode } from './types.ts';

// section 10.4
export const LABEL = { shape: 8, text: 2, footage: 4, group: 5, precomp: 15, matte: 3, helper: 6, bg: 16, reference: 16, hidden: 16, removed: 1 } as const;

export interface ImportCtx {
  scene: FigmaScene;
  opts: FigmaImportOptions;
  deps: FigmaDeps;
  /** comp px per Figma px (meta.pixelScale) */
  s: number;
  report: ReportItem[];
  chain: Chain;
  folders: Folder[];
  footage: Footage[];
  assets: Asset[];
  fonts: Map<string, FontRef>;
  comps: Comp[];
  assumed: Set<string>;
  once: Set<string>;
  assetByPath: Map<string, Asset>;
  footageByAsset: Map<string, Footage>;
  compNames: Map<string, number>;
}

export interface CompCtx {
  comp: Comp;
  folder: string;
  footageFolder: string;
  solidsFolder: string;
  names: Map<string, number>;
  /** layer id -> the Figma name a collision suffixed (the planner re-derives names after precomps move layers) */
  requested?: Map<string, string>;
}

/** Report through the context; `at` is a layer id or a JSON pointer. */
export function report(ctx: ImportCtx, level: Level, code: string, message: string, at?: string, data?: unknown): void {
  ctx.report.push(item(level, code, message, at, data, 'import'));
}

/** Report a code once per document (CALIBRATION_DEFAULT and the like). */
export function reportOnce(ctx: ImportCtx, key: string, level: Level, code: string, message: string, data?: unknown): void {
  if (ctx.once.has(key)) return;
  ctx.once.add(key);
  report(ctx, level, code, message, undefined, data);
}

/** A layer name unique within its comp: the Figma name verbatim, ' (2)', ' (3)' on collisions (10.3). */
export function uniqueName(cc: CompCtx, name: string): string {
  const base = name === '' ? 'Layer' : name;
  const n = cc.names.get(base) ?? 0;
  cc.names.set(base, n + 1);
  if (n === 0) return base;
  let candidate = `${base} (${n + 1})`;
  let k = n + 1;
  while (cc.names.has(candidate)) candidate = `${base} (${++k})`;
  cc.names.set(candidate, 1);
  return candidate;
}

export function round6(x: number): number {
  const v = Math.round(x * 1e6) / 1e6;
  return Object.is(v, -0) ? 0 : v;
}

export function r6v(p: Vec2): Vec2 {
  return [round6(p[0]), round6(p[1])];
}

export function newLayerBase(cc: CompCtx, id: string, name: string, role: LayerBase['role'], label: number): LayerBase {
  const unique = uniqueName(cc, name);
  if (unique !== name && name !== '') (cc.requested ??= new Map()).set(id, name);
  return {
    id,
    name: unique,
    role,
    inPoint: 0,
    outPoint: cc.comp.durationFrames,
    startTime: 0,
    ae: { label, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } },
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
  };
}

export function setTransform(layer: LayerBase, t: { anchor: Vec2; position: Vec2; scale: Vec2; rotation: number }): void {
  layer.transform = {
    anchor: { k: r6v(t.anchor) },
    scale: { k: r6v(t.scale) },
    rotation: { k: round6(t.rotation) },
    position: { k: r6v(t.position) },
  };
}

export function group(id: string, name: string, items: ShapeItem[], opacity = 100): ShapeGroup {
  return {
    kind: 'group',
    id,
    name,
    enabled: true,
    items,
    transform: {
      anchor: { k: [0, 0] },
      position: { k: [0, 0] },
      scale: { k: [100, 100] },
      rotation: { k: 0 },
      skew: { k: 0 },
      skewAxis: { k: 0 },
      opacity: { k: round6(opacity) },
    },
  };
}

export function rgb(c: FColor | undefined): RGB {
  if (!c) return [0, 0, 0];
  const f = (x: number): number => round6(Math.max(0, Math.min(1, x)));
  return [f(c.r), f(c.g), f(c.b)];
}

const BLEND = new Map<string, string>((enums as { blend: { figma: string; ae: string }[] }).blend.map((b) => [b.figma, b.ae]));

/**
 * Figma blend mode name to the AE BlendingMode name (enums.json `blend`); PASS_THROUGH maps to NORMAL. A name outside the
 * table (a newer Figma mode, a REST and Plugin API spelling difference) also maps to NORMAL, and with `ctx` it is reported
 * (BLEND_UNKNOWN, once per name) instead of being flattened without a trace.
 */
export function aeBlend(figma: string | undefined, ctx?: ImportCtx, at?: string): BlendMode {
  if (!figma) return 'NORMAL';
  const ae = BLEND.get(figma);
  if (ae !== undefined) return ae;
  if (ctx && figma !== 'PASS_THROUGH' && figma !== 'NORMAL' && !ctx.once.has(`blend:${figma}`)) {
    ctx.once.add(`blend:${figma}`);
    report(ctx, 'warn', 'BLEND_UNKNOWN', `blend mode ${JSON.stringify(figma)} is not in the blend table (src/ir/enums.json); it was built as NORMAL`, at, { blendMode: figma });
  }
  return 'NORMAL';
}

// REST and dump fields the importer reads; anything else on a node is parked in origin.figma.unknownFields verbatim
// (itemReverseZIndex and layoutPositioning stay there on purpose: the planner reads the reversed stack order from them)
const KNOWN = new Set([
  'id', 'name', 'type', 'visible', 'locked', 'children', 'relativeTransform', 'absoluteTransform', 'size', 'absoluteBoundingBox', 'absoluteRenderBounds',
  'opacity', 'blendMode', 'isMask', 'maskType', 'clipsContent', 'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeCap', 'strokeJoin',
  'strokeMiterAngle', 'strokeDashes', 'individualStrokeWeights', 'fillGeometry', 'strokeGeometry', 'cornerRadius', 'rectangleCornerRadii',
  'cornerSmoothing', 'arcData', 'booleanOperation', 'effects', 'layoutMode', 'componentId', 'componentSetId',
  'overrides', 'characters', 'style', 'characterStyleOverrides', 'styleOverrideTable', 'lineTypes', 'lineIndentations', 'rotation',
  'aebVectorPaths', 'aebMeasured', 'aebExportPng', 'aebGeometryError', 'aebMaskedBy', 'aebPointCount', 'aebInnerRadius', 'aebUnknown', 'aebWarnings',
  // read for the frame background only
  'background', 'backgroundColor',
]);

export function origin(ctx: ImportCtx, node: FNode, extra: Partial<NonNullable<Origin['figma']>> = {}): Origin {
  const f: NonNullable<Origin['figma']> = {
    fileKey: ctx.scene.fileKey,
    nodeId: node.id,
    version: ctx.scene.version,
    type: node.type,
    url: figmaUrl(ctx.scene.fileKey, node.id),
  };
  if (typeof node.componentId === 'string') f.componentId = node.componentId;
  if (typeof node.componentSetId === 'string') f.componentSetId = node.componentSetId;
  if (node.absoluteBoundingBox !== undefined) f.absoluteBoundingBox = node.absoluteBoundingBox ? { ...node.absoluteBoundingBox } : null;
  if (node.absoluteRenderBounds !== undefined) f.absoluteRenderBounds = node.absoluteRenderBounds ? { ...node.absoluteRenderBounds } : null;
  if (typeof node.clipsContent === 'boolean') f.clipsContent = node.clipsContent;
  if (typeof node.blendMode === 'string') f.blendMode = node.blendMode;
  f.opacity = typeof node.opacity === 'number' ? node.opacity : 1;
  if (node.strokeAlign === 'INSIDE' || node.strokeAlign === 'OUTSIDE' || node.strokeAlign === 'CENTER') f.strokeAlign = node.strokeAlign;
  if (typeof node.cornerSmoothing === 'number') f.cornerSmoothing = Math.round(node.cornerSmoothing * 1e4) / 1e4;
  const radii = cornerRadii(node);
  if (radii && radii.some((r) => r > 0)) f.cornerRadii = radii;
  if (typeof node.layoutMode === 'string') f.layoutMode = node.layoutMode;
  if (node.isMask === true) f.isMask = true;
  if (node.maskType === 'ALPHA' || node.maskType === 'VECTOR' || node.maskType === 'LUMINANCE') f.maskType = node.maskType;
  f.visible = node.visible !== false;
  if (node.individualStrokeWeights) f.individualStrokeWeights = { ...node.individualStrokeWeights };
  if (node.arcData) f.arcData = { ...node.arcData };
  if (node.overrides !== undefined) f.overrides = node.overrides;
  const unknown: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (!KNOWN.has(k) && v !== undefined) unknown[k] = v;
  if (node.aebUnknown) Object.assign(unknown, node.aebUnknown);
  if (Object.keys(unknown).length > 0) f.unknownFields = unknown;
  Object.assign(f, extra);
  return { figma: f };
}

/** [tl, tr, br, bl] in Figma px, or null when the node carries no radius. */
export function cornerRadii(node: FNode): [number, number, number, number] | null {
  if (Array.isArray(node.rectangleCornerRadii) && node.rectangleCornerRadii.length === 4) return [...node.rectangleCornerRadii] as [number, number, number, number];
  if (typeof node.cornerRadius === 'number') return [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius];
  return null;
}

export function layerAt(layer: Layer): string {
  return layer.id;
}

export function linearOf(m: Mat2x3): Mat2x3 {
  return [[m[0][0], m[0][1], 0], [m[1][0], m[1][1], 0]];
}
