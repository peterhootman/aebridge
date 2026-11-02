// importFigma (section 4, figma row; section 5.1 step 3; the animator's contract of section 10): one FigmaScene to an
// AeirProject. The AABB cross-check runs first and owns the one container-rule retry on the REST path (section 9.2). Then one
// comp per top-level frame (size times pixelScale, fps, duration, bgColor from the frame fill, the `■ BG` holder), one
// project folder per frame with Precomps, Footage, Solids and Reference, every node a layer with its Figma name, its role
// label and its Origin.figma (unknownFields included), transforms from the det-based decomposition of the parent-relative
// matrix (shared.decompose; skew baked into vertices, SKEW_BAKED), geometry from fillGeometry (squircles, arcs, polystars,
// booleans with flattenedPath), paints (solid, linear, radial with the elliptical group of 10.12), strokes at the Figma
// weight, text with resolved fonts and predicted baselines, image footage with crops, effects with calibrated multipliers,
// hidden nodes disabled and shy. planIsolation then decides guides, frame paint splits, stroke constructions, mattes, skips,
// group opacity, clip, component and isolation precomps and CT (src/plan), the two-phase rasterize protocol runs here, and
// applyPlan materializes the decisions.
//
// importFigma is asynchronous because rasterizePaint is (the section 4 table lists a synchronous signature; the CLI awaits it).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildRates, calibrationRef } from '../calibration.ts';
import { predict } from '../build/report.ts';
import type {
  AeirProject,
  Asset,
  BezierPath,
  Comp,
  FigmaScene,
  FootageLayer,
  Layer,
  MergeItem,
  PlanDecision,
  ReportItem,
  ShapeItem,
  ShapeLayer,
  Vec2,
} from '../ir/types.ts';
import { apply, decompose, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { chainScene, checkAabb, type Chain } from './aabb.ts';
import { loadDeps } from './deps.ts';
import { planEffects } from './effects.ts';
import { FigmaError } from './errors.ts';
import { cleanPath, parsePath, rectPath, transformPath } from './geometry.ts';
import { detClId, sha256Hex } from './ids.ts';
import { uuid5 } from '../ir/ids.ts';
import { imageLayers, imageSource, rasterLayer } from './image.ts';
import { imageSize } from './image-info.ts';
import { aeBlend, cornerRadii, group, LABEL, linearOf, newLayerBase, origin, report, rgb, round6, r6v, setTransform, uniqueName, type CompCtx, type ImportCtx } from './import-ctx.ts';
import { importMotion, DEFAULT_MOTION_MAP } from './motion.ts';
import { normalize, sceneReport } from './normalize.ts';
import { buildFills, buildStrokes, firstStop, strokeStyle, unsupportedCap, visiblePaints } from './paint.ts';
import { nodeGeometry, type NodeGeometry } from './shape.ts';
import { textLayer } from './text.ts';
import type { FigmaDeps, FigmaImportOptions, FNode, FPaint } from './types.ts';

export const GENERATOR = 'aebridge/0.1.0 figma import';

const CONTAINERS = new Set(['GROUP', 'FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION', 'TRANSFORM_GROUP']);
const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION']);
const SHAPES = new Set(['RECTANGLE', 'ELLIPSE', 'VECTOR', 'STAR', 'REGULAR_POLYGON', 'LINE']);
const KNOWN_TYPES = new Set([...CONTAINERS, ...SHAPES, 'BOOLEAN_OPERATION', 'TEXT', 'SLICE', 'DOCUMENT', 'CANVAS']);
const IDENTITY: Mat2x3 = [[1, 0, 0], [0, 1, 0]];

export const DEFAULT_IMPORT_OPTIONS: FigmaImportOptions = {
  pixelScale: 1,
  fps: 30,
  durationFrames: 150,
  components: 'shared',
  flattenPlainGroups: false,
  skipHidden: false,
  rasters: false,
  outlineMissing: false,
  hardWrap: false,
  strict: false,
  layerBudget: { warn: 150, combine: 400, refuse: 1000 },
  force: false,
  stage: 'import',
};

interface Built {
  block: Layer[];
  primary: Layer | null;
}

function sanitizeFolder(name: string): string {
  return name.replace(/[/\\:]/g, '-');
}

function scaleM(m: Mat2x3, s: number): Mat2x3 {
  return [[m[0][0] * s, m[0][1] * s, m[0][2] * s], [m[1][0] * s, m[1][1] * s, m[1][2] * s]];
}

/** The top-level nodes of the scene: frames on the canvases of a file response, else the requested nodes themselves. */
export function topLevelNodes(roots: FNode[]): FNode[] {
  const out: FNode[] = [];
  for (const r of roots) {
    if (r.type === 'DOCUMENT') for (const c of r.children ?? []) out.push(...(c.type === 'CANVAS' ? (c.children ?? []) : [c]));
    else if (r.type === 'CANVAS') out.push(...(r.children ?? []));
    else out.push(r);
  }
  return out.filter((n) => n.type !== 'SLICE');
}

export async function importFigma(sceneIn: FigmaScene, optsIn: Partial<FigmaImportOptions> = {}, injected?: FigmaDeps): Promise<AeirProject> {
  const opts: FigmaImportOptions = { ...DEFAULT_IMPORT_OPTIONS, ...optsIn } as FigmaImportOptions;
  if (!sceneIn || sceneIn.aebScene !== 1 || !Array.isArray(sceneIn.nodes)) throw new FigmaError('FIGMA_SCENE_INVALID', 'importFigma: the input is not a FigmaScene (aebScene 1)');
  if (sceneIn.transformSpace !== 'parent' && sceneIn.transformSpace !== 'container') {
    throw new FigmaError('FIGMA_SCENE_INVALID', `importFigma: transformSpace ${String(sceneIn.transformSpace)} is neither 'parent' nor 'container' (normalize the payload first)`);
  }
  // the node walk below recurses once per level: refuse a pathological nesting with a coded error instead of a stack
  // overflow (the SVG importer's SVG_TOO_COMPLEX plays the same role)
  const depth = maxDepth(sceneIn.nodes as unknown as { children?: unknown[] }[]);
  if (depth > MAX_FIGMA_DEPTH) throw new FigmaError('FIGMA_TOO_DEEP', `importFigma: the scene nests ${depth} levels deep, above the ${MAX_FIGMA_DEPTH} the importer accepts; import a deeper frame on its own or flatten the groups in Figma`);
  const reportList: ReportItem[] = [...sceneReport(sceneIn)];
  const deps = injected ?? (await loadDeps());
  for (const m of deps.missing ?? []) {
    reportList.push({ level: 'warn', code: 'MODULE_UNAVAILABLE', stage: 'import', message: `src/${m} could not be loaded; ${m === 'plan' ? 'the document is left unplanned' : m === 'fonts' ? 'fonts are unresolved and baselines use default metrics' : 'angular and diamond gradients fall back to their first stop'}` });
  }

  // AABB cross-check with the one container-rule retry (REST only)
  let scene = sceneIn;
  let roots = scene.nodes as unknown as FNode[];
  let chain: Chain = chainScene(roots, scene.transformSpace);
  let check = checkAabb(chain);
  if (scene.access === 'rest' && check.errors > 0) {
    const alt = normalize(scene, { chaining: scene.transformSpace === 'parent' ? 'container' : 'parent' });
    const altRoots = alt.nodes as unknown as FNode[];
    const altChain = chainScene(altRoots, alt.transformSpace);
    const altCheck = checkAabb(altChain);
    reportList.push({ level: 'info', code: 'AABB_RETRY', stage: 'import', message: `${check.errors} node(s) failed the AABB check under the ${scene.transformSpace} rule; the ${alt.transformSpace} rule fails ${altCheck.errors}; ${altCheck.errors < check.errors ? `the ${alt.transformSpace} rule is used` : `the ${scene.transformSpace} rule is kept`}` });
    if (altCheck.errors < check.errors) {
      scene = alt;
      roots = altRoots;
      chain = altChain;
      check = altCheck;
    }
  }
  reportList.push(...check.items);
  const aabbErrors = new Set(check.items.filter((i) => i.level === 'error' && i.code === 'AABB_MISMATCH').map((i) => (i.at ?? '').replace(/^fig:/, '')));
  if (opts.strict && aabbErrors.size > 0) throw new FigmaError('AABB_MISMATCH', `${aabbErrors.size} node(s) differ from absoluteBoundingBox by more than 0.5 px (--strict)`, check.items.filter((i) => i.level === 'error'));

  const ctx: ImportCtx = {
    scene,
    opts,
    deps,
    s: opts.pixelScale,
    report: reportList,
    chain,
    folders: [],
    footage: [],
    assets: [],
    fonts: new Map(),
    comps: [],
    assumed: new Set(),
    once: new Set(),
    assetByPath: new Map(),
    footageByAsset: new Map(),
    compNames: new Map(),
  };
  if (scene.access === 'rest') report(ctx, 'info', 'COLOR_PROFILE_ASSUMED', 'REST carries no color profile; colors are treated as sRGB');
  else if (scene.colorProfile === 'DISPLAY_P3') report(ctx, 'warn', 'COLOR_PROFILE_P3', 'the document is Display P3; colors pass through unconverted and will look different in an sRGB comp');
  else if (scene.colorProfile !== 'SRGB') report(ctx, 'info', 'COLOR_PROFILE_ASSUMED', `the document's color profile is ${scene.colorProfile ?? 'not recorded'}${scene.colorProfile === 'LEGACY' ? ' (made before Figma color management)' : ''}; colors are treated as sRGB`, undefined, { profile: scene.colorProfile ?? null });

  const tops = topLevelNodes(roots).filter((n) => !(opts.skipHidden && n.visible === false));
  if (tops.length === 0) report(ctx, 'error', 'FIGMA_NODE_MISSING', 'the scene holds no top-level node to import');
  tops.forEach((t, i) => buildComp(ctx, t, i === 0));

  // needs-human markers for nodes the AABB check failed above 0.5 px
  for (const comp of ctx.comps) {
    for (const layer of comp.layers) {
      const nid = layer.origin?.figma?.nodeId;
      if (nid && aabbErrors.has(nid) && layer.id === `fig:${nid}`) layer.markers.push({ t: 0, comment: 'needs-human: AABB_MISMATCH (the chained transform and absoluteBoundingBox differ by more than 0.5 px)' });
    }
  }

  const ids = tops.map((t) => t.id);
  let doc: AeirProject = {
    aeir: 1,
    id: detClId(`${scene.fileKey}|${scene.version}|${ids.join(',')}`),
    meta: {
      name: opts.name ?? tops[0]?.name ?? 'figma',
      generator: GENERATOR,
      created: opts.created ?? new Date().toISOString(),
      pixelScale: opts.pixelScale,
      source: { kind: 'figma', fileKey: scene.fileKey, version: scene.version, nodeIds: ids, access: scene.access, transformSpace: scene.transformSpace, ...renderBoundsOf(tops[0]) },
    },
    folders: ctx.folders,
    footage: ctx.footage,
    comps: ctx.comps,
    fonts: [...ctx.fonts.values()],
    assets: ctx.assets,
    calibration: calibrationRef([...ctx.assumed]),
    plan: [],
    report: [],
  };
  if (scene.colorProfile && doc.meta.source.kind === 'figma') doc.meta.source.colorProfile = scene.colorProfile;
  if (scene.fileKey !== 'local' && ids[0] && doc.meta.source.kind === 'figma') doc.meta.source.url = `https://www.figma.com/design/${scene.fileKey}?node-id=${ids[0].replace(/:/g, '-')}`;

  if (scene.motion) {
    doc = importMotion(scene.motion, doc, opts.motionMap ?? DEFAULT_MOTION_MAP);
    ctx.report.push(...doc.report);
    doc.report = [];
  }

  doc = await runPlan(ctx, doc);
  // the planner appends its own lines (stage plan) to doc.report; the importer's come first
  doc.report = [...ctx.report, ...doc.report];
  return doc;
}

// --------------------------------------------------------------------------------------------------------------- comps
//
// The importer writes the planner's input (src/plan/model.ts): the flat AE stack per comp, every Figma container a role
// 'group' shape layer whose contents hold its frame geometry and its own paints, children parented to it in its local
// space; the main frame's paints on a role 'bg' `■ BG` holder at the bottom; every leaf one role 'content' layer with the
// node opacity on the layer and strokes at the Figma weight as plain strokes (origin.figma.strokeAlign names the alignment);
// image and angular or diamond fills of containers and the holder as fill items carrying the raw paint in
// origin.figma.paint. planIsolation then decides the guides, clip, component and isolation precomps, frame paint splits,
// stroke constructions, mattes, no-paint skips, group opacity and rasters, and applyPlan materializes them.

function buildComp(ctx: ImportCtx, top: FNode, isMain: boolean): void {
  const s = ctx.s;
  const w = top.size?.x ?? top.absoluteBoundingBox?.width ?? 0;
  const h = top.size?.y ?? top.absoluteBoundingBox?.height ?? 0;
  const folderId = `folder:${top.id}`;
  ctx.folders.push({ id: folderId, name: sanitizeFolder(top.name) });
  const sub = (n: string): string => {
    const id = `${folderId}/${n}`;
    ctx.folders.push({ id, name: n, parent: folderId });
    return id;
  };
  sub('Precomps');
  const footageFolder = sub('Footage');
  const solidsFolder = sub('Solids');
  const referenceFolder = sub('Reference');
  const fills = visiblePaints(top.fills);
  const solid = [...fills].reverse().find((p) => p.type === 'SOLID');
  const n = ctx.compNames.get(top.name) ?? 0;
  ctx.compNames.set(top.name, n + 1);
  const comp: Comp = {
    id: `fig:${top.id}`,
    name: n === 0 ? top.name : `${top.name} (${n + 1})`,
    folder: folderId,
    width: Math.max(1, Math.round(w * s)),
    height: Math.max(1, Math.round(h * s)),
    fps: ctx.opts.fps,
    durationFrames: ctx.opts.durationFrames,
    bgColor: solid ? rgb(solid.color) : [1, 1, 1],
    workArea: [0, ctx.opts.durationFrames],
    hideShyLayers: true,
    layers: [],
    markers: [],
    origin: origin(ctx, top),
  };
  if (Math.abs(w * s - Math.round(w * s)) > 1e-6 || Math.abs(h * s - Math.round(h * s)) > 1e-6) {
    report(ctx, 'info', 'COMP_SIZE_ROUNDED', `frame ${top.id} "${top.name}": ${w}x${h} at scale ${s} rounded to ${comp.width}x${comp.height} whole pixels`, comp.id);
  }
  const cc: CompCtx = { comp, folder: folderId, footageFolder, solidsFolder, names: new Map() };
  ctx.comps.push(comp);
  const topVisible = top.visible !== false;
  const layers: Layer[] = [];
  if (!CONTAINERS.has(top.type)) {
    // a loose leaf, boolean or text on the canvas: the comp is its box and the node its only layer block
    layers.push(...buildNode(ctx, cc, top, null, IDENTITY, !topVisible).block);
  } else {
    layers.push(...buildChildren(ctx, cc, top, null, IDENTITY, !topVisible));
    if (FRAME_LIKE.has(top.type)) layers.push(rootHolder(ctx, cc, top));
    reportTopEffects(ctx, top, comp.id, w, h);
    // a clipping top-level frame with rounded corners: the main comp is the frame's rectangle and no precomp layer can carry
    // the corner mask (10.8 is for nested frames). The comp's origin carries clipsContent, cornerRadii and cornerSmoothing
    // and `■ BG` keeps Figma's outline; the planner's rootCorners decision (10.2) turns that into one `▨ <frame> corners`
    // STENCIL_ALPHA layer over the composite and makes `■ BG` a plain rectangle under it.
    if (typeof top.opacity === 'number' && top.opacity < 1) {
      report(ctx, 'loss', 'FRAME_EFFECT_APPROX', `frame ${top.id} "${top.name}": the top-level frame's opacity ${top.opacity} is not applied to its comp (the comp renders at full opacity; set the opacity on the comp's precomp layer where it is used)`, comp.id, { opacity: top.opacity });
    }
  }
  // reference plate (10.19): --reference for the main comp, else the dump's exportPng of the frame; '' omits it
  const ref = isMain && ctx.opts.reference ? { file: ctx.opts.reference, scale: ctx.s } : top.aebExportPng ? { file: top.aebExportPng.path, scale: top.aebExportPng.scale } : null;
  if (ref && ctx.opts.reference !== '') {
    const src = imageSource(ctx, { ...cc, footageFolder: referenceFolder }, ref.file, [comp.width, comp.height], `${top.name} reference`, ref.scale);
    if (src.asset) {
      const id = detClId(`${ctx.scene.fileKey}|${top.id}|reference`);
      const plate = rasterLayer(ctx, cc, top, id, `⌧ ${top.name}`, 'reference', [comp.width / 2, comp.height / 2], src.footage, ref.scale);
      plate.ae.guide = true;
      plate.ae.locked = true;
      plate.ae.label = LABEL.reference;
      plate.opacity = { k: 50 };
      layers.push(plate);
    }
  }
  comp.layers = layers;
  // a name a collision suffixed keeps its Figma name in origin, so the planner can drop the suffix once precomps separate
  // the layers that collided (10.3: only collisions inside one comp get ' (2)')
  for (const l of layers) {
    const want = cc.requested?.get(l.id);
    if (want !== undefined && l.origin?.figma) l.origin.figma.name = want;
  }
}

/** The main frame's background holder (`■ BG`, role 'bg', 10.2): the frame geometry with its fills and strokes. */
/**
 * The --fallback svg path (9.2): a node of a type the importer cannot build, drawn from Figma's own SVG_STRING export through
 * importSvg. The node becomes a 'group' container at its place (a Bounds path, no paints), and the SVG's layers sit inside
 * it in the node's local pixel space, renamed uniquely and re-identified per node (svg ids are derived from the xpath, so
 * two exports would collide). An SVG holding images or nested comps is not merged (the node stays unbuilt).
 */
function buildSvgFallback(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, M: Mat2x3, svgText: string): Built | null {
  const id = `fig:${node.id}`;
  let sdoc: AeirProject;
  try {
    sdoc = (ctx.deps.importSvg as NonNullable<FigmaDeps['importSvg']>)(svgText, { name: node.name, pixelScale: ctx.s as 1 | 2 | 3 });
  } catch (err) {
    report(ctx, 'loss', 'SVG_IMPORT_FALLBACK', `node ${node.id} "${node.name}" (${node.type}): its SVG export did not import (${(err as Error).message}); the node is not built`, id);
    return null;
  }
  const main = sdoc.comps[0];
  if (!main || sdoc.comps.length !== 1 || sdoc.footage.length > 0 || sdoc.assets.length > 0) {
    report(ctx, 'loss', 'SVG_IMPORT_FALLBACK', `node ${node.id} "${node.name}" (${node.type}): its SVG export holds images or nested groups the fallback does not merge; the node is not built`, id);
    return null;
  }
  const p = place(ctx, node, M, id);
  const w = node.size?.x ?? 0;
  const h = node.size?.y ?? 0;
  const contents: ShapeItem[] = [{ kind: 'path', id: `${id}#path0`, name: 'Bounds', enabled: true, path: { k: cleanPath(transformPath(rectPath(0, 0, w, h), p.G)) }, direction: 1 }];
  const holder: ShapeLayer = { ...newLayerBase(cc, id, node.name, 'group', LABEL.group), kind: 'shape', contents: [group(`${id}#group`, node.name, contents)] };
  if (parent) holder.parent = parent.id;
  setTransform(holder, p);
  holder.opacity = { k: round6((node.opacity ?? 1) * 100) };
  holder.origin = origin(ctx, node);
  const idMap = new Map<string, string>();
  for (const l of main.layers) idMap.set(l.id, `svg:${uuid5(`${ctx.scene.fileKey}|${node.id}|${l.id}`)}`);
  const block: Layer[] = [holder];
  for (const src of main.layers) {
    const l = JSON.parse(JSON.stringify(src)) as Layer;
    l.id = idMap.get(src.id) as string;
    l.name = uniqueName(cc, src.name);
    l.parent = src.parent !== undefined ? (idMap.get(src.parent) ?? holder.id) : holder.id;
    if (l.matte) l.matte = { ...l.matte, source: idMap.get(l.matte.source) ?? l.matte.source };
    if (l.helperOf !== undefined) l.helperOf = idMap.get(l.helperOf) ?? l.helperOf;
    block.push(l);
  }
  for (const f of sdoc.fonts) if (!ctx.fonts.has(f.id)) ctx.fonts.set(f.id, f);
  const sizeNote = Math.abs(main.width - w * ctx.s) > 0.5 || Math.abs(main.height - h * ctx.s) > 0.5 ? `; the export is ${main.width} x ${main.height}, the node ${w * ctx.s} x ${h * ctx.s}, placed at the node's top-left` : '';
  report(ctx, 'warn', 'SVG_IMPORT_FALLBACK', `node ${node.id} "${node.name}" has the type ${node.type}, which the importer cannot build; it was built from Figma's SVG export (${main.layers.length} layer(s))${sizeNote}`, id, { type: node.type, layers: main.layers.length });
  return { block, primary: holder };
}

function rootHolder(ctx: ImportCtx, cc: CompCtx, top: FNode): ShapeLayer {
  const id = detClId(`${ctx.scene.fileKey}|${top.id}|bg`);
  const contents = frameContents(ctx, top, id, IDENTITY);
  const holder: ShapeLayer = { ...newLayerBase(cc, id, '■ BG', 'bg', LABEL.bg), kind: 'shape', contents: [group(`${id}#group`, top.name, contents)] };
  holder.ae.locked = true;
  const w = top.size?.x ?? 0;
  const h = top.size?.y ?? 0;
  const a: Vec2 = [(w * ctx.s) / 2, (h * ctx.s) / 2];
  holder.transform = { anchor: { k: r6v(a) }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: r6v(a) } };
  holder.origin = origin(ctx, top);
  return holder;
}

// ------------------------------------------------------------------------------------------------------- the node walk

function strokesVisible(node: FNode): boolean {
  return visiblePaints(node.strokes).length > 0 && ((node.strokeWeight ?? 0) > 0 || node.individualStrokeWeights !== undefined);
}

/** The node's placement relative to its parent layer: M is the node's matrix in the parent layer's space (Figma px). */
function place(ctx: ImportCtx, node: FNode, M: Mat2x3, layerId: string): { L: Mat2x3; G: Mat2x3; anchor: Vec2; position: Vec2; rotation: number; scale: Vec2 } {
  const s = ctx.s;
  const w = node.size?.x ?? 0;
  const h = node.size?.y ?? 0;
  const d = decompose(M);
  const c = apply(M, [w / 2, h / 2]);
  const position: Vec2 = [c[0] * s, c[1] * s];
  if (!d.bake) {
    return { L: IDENTITY, G: scaleM(IDENTITY, s), anchor: [(w * s) / 2, (h * s) / 2], position, rotation: d.rotation, scale: d.scale };
  }
  const L = linearOf(M);
  report(ctx, 'info', 'SKEW_BAKED', `node ${node.id} "${node.name}": the matrix holds skew or non-unit axes (skew ${d.skew.toFixed(3)} deg); its linear part is baked into the vertices and the layer transform is identity`, layerId, { matrix: M });
  const a = apply(L, [w / 2, h / 2]);
  return { L, G: scaleM(L, s), anchor: [a[0] * s, a[1] * s], position, rotation: 0, scale: [100, 100] };
}

function markHidden(ctx: ImportCtx, node: FNode, block: Layer[], primary: Layer | null, reportIt: boolean): void {
  for (const l of block) {
    l.ae.enabled = false;
    l.ae.shy = true;
  }
  if (primary) {
    primary.ae.label = LABEL.hidden;
    if (reportIt) report(ctx, 'info', 'HIDDEN_NODE', `node ${node.id} "${node.name}" is hidden in Figma: built disabled and shy (label 16)`, primary.id);
  }
}

function buildNode(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, M: Mat2x3, hiddenAncestor: boolean): Built {
  const hidden = hiddenAncestor || node.visible === false;
  if (hidden && ctx.opts.skipHidden) return { block: [], primary: null };
  if (node.type === 'SLICE') return { block: [], primary: null };
  let built: Built;
  const svgText = !KNOWN_TYPES.has(node.type) && ctx.opts.fallback === 'svg' ? ctx.scene.svgs?.[node.id] : undefined;
  const viaSvg = svgText !== undefined && ctx.deps.importSvg ? buildSvgFallback(ctx, cc, node, parent, M, svgText) : null;
  if (viaSvg) built = viaSvg;
  else if (!KNOWN_TYPES.has(node.type)) {
    report(ctx, 'loss', 'UNKNOWN_NODE_TYPE', `node ${node.id} "${node.name}" has the unknown type ${node.type}; ${node.children?.length ? 'built as a group' : node.fillGeometry?.length ? 'built from its geometry' : 'skipped'}`, `fig:${node.id}`, { type: node.type });
    if (node.children?.length) built = buildContainer(ctx, cc, { ...node, type: 'GROUP' }, parent, M, hidden);
    else if (node.fillGeometry?.length) built = buildShape(ctx, cc, node, parent, M);
    else return { block: [], primary: null };
  } else if (CONTAINERS.has(node.type)) built = buildContainer(ctx, cc, node, parent, M, hidden);
  else if (node.type === 'BOOLEAN_OPERATION') built = buildBoolean(ctx, cc, node, parent, M);
  else if (node.type === 'TEXT') built = buildText(ctx, cc, node, parent, M);
  else built = buildShape(ctx, cc, node, parent, M);
  if (node.aebGeometryError && built.primary) report(ctx, 'loss', 'FIGMA_PLATFORM_ERROR', `node ${node.id} "${node.name}": the extractor could not read part of it (${node.aebGeometryError})`, built.primary.id);
  if (hidden && built.block.length > 0) markHidden(ctx, node, built.block, node.visible === false ? built.primary : null, node.visible === false);
  return built;
}

function childOrder(node: FNode): FNode[] {
  const kids = node.children ?? [];
  // AE order is top first: Figma's last child is on top, unless an auto-layout frame reverses the z order (10.23)
  return node.itemReverseZIndex === true ? [...kids] : [...kids].reverse();
}

/** Every child's block, stacked in AE order (the planner forms the mask sibling sets of 10.10 from this order). */
function buildChildren(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, L: Mat2x3, hidden: boolean): Layer[] {
  const out: Layer[] = [];
  for (const child of childOrder(node)) {
    const e = ctx.chain.get(child.id);
    const rel = e ? e.rel : (child.relativeTransform ?? IDENTITY);
    out.push(...buildNode(ctx, cc, child, parent, multiply(L, rel), hidden).block);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------- containers

/**
 * A container's own contents: its frame geometry (always, so the planner can build clip masks and guides), then its strokes
 * and fills. IMAGE fills and paints only a raster can draw stay fill items whose origin.figma.paint is the raw paint.
 */
function frameContents(ctx: ImportCtx, node: FNode, id: string, L: Mat2x3): ShapeItem[] {
  const geo = nodeGeometry(ctx, node, id, scaleM(L, ctx.s), L, { forFrame: true });
  const toLayer = (q: Vec2): Vec2 => apply(scaleM(L, ctx.s), q);
  const items: ShapeItem[] = [...geo.items];
  if (strokesVisible(node)) items.push(...buildStrokes(ctx, node, id, visiblePaints(node.strokes), strokeStyle(node, ctx.s, 1), toLayer));
  items.push(...paintItems(ctx, node, id, visiblePaints(node.fills), geo, toLayer, true));
  return items;
}

/**
 * Fill items for a node: buildFills for what AE can draw, and for IMAGE paints (on containers) and paints the local raster
 * replaces (angular, diamond, over 16 stops) a fill item carrying the raw paint in origin.figma.paint, in the paint's
 * place in the stack, for the planner's frameFootage and rasterize decisions.
 */
function paintItems(ctx: ImportCtx, node: FNode, id: string, fills: FPaint[], geo: NodeGeometry, toLayer: (q: Vec2) => Vec2, container: boolean): ShapeItem[] {
  const paints = buildFills(ctx, node, id, fills, geo.paths, geo.fillRule, toLayer);
  const byIndex = new Map<number, ShapeItem>();
  // buildFills lists drawable fills top first; recover their Figma index from the item id (`#fill<index>`)
  for (const it of paints.fills) {
    const m = /#fill(\d+)/.exec(it.id);
    if (m) byIndex.set(Number(m[1]), it);
  }
  const raw = [...paints.rasters, ...(container ? paints.images : [])];
  for (const r of raw) {
    const item: ShapeItem = {
      kind: 'fill',
      id: `${id}#fill${r.index}`,
      name: `Fill ${fills.length - r.index}`,
      enabled: true,
      color: { k: r.paint.type === 'IMAGE' ? [0.5, 0.5, 0.5] : firstStop(r.paint) },
      opacity: { k: round6((typeof r.paint.opacity === 'number' ? r.paint.opacity : 1) * 100) },
      fillRule: geo.fillRule,
      origin: { figma: { fileKey: ctx.scene.fileKey, nodeId: node.id, version: ctx.scene.version, type: node.type, paint: r.paint } },
    };
    byIndex.set(r.index, item);
    if (r.paint.type !== 'IMAGE' && container) {
      report(ctx, 'loss', 'GRADIENT_RASTERIZED', `${node.type} ${node.id} "${node.name}": a ${r.paint.type} fill on a container is drawn with its first stop (the planner rasterizes leaf paints only)`, id);
    }
  }
  return [...byIndex.keys()].sort((a, b) => b - a).map((k) => byIndex.get(k) as ShapeItem);
}

function buildContainer(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, M: Mat2x3, hidden: boolean): Built {
  const id = `fig:${node.id}`;
  const p = place(ctx, node, M, id);
  const frame = FRAME_LIKE.has(node.type);
  let contents: ShapeItem[];
  if (frame) contents = frameContents(ctx, node, id, p.L);
  else {
    const w = node.size?.x ?? 0;
    const h = node.size?.y ?? 0;
    contents = [{ kind: 'path', id: `${id}#path0`, name: 'Bounds', enabled: true, path: { k: cleanPath(transformPath(rectPath(0, 0, w, h), p.G)) }, direction: 1 }];
  }
  const layer: ShapeLayer = { ...newLayerBase(cc, id, node.name, 'group', LABEL.group), kind: 'shape', contents: [group(`${id}#group`, node.name, contents)] };
  if (parent) layer.parent = parent.id;
  setTransform(layer, p);
  layer.blend = aeBlend(node.blendMode, ctx, node.id);
  layer.opacity = { k: round6((node.opacity ?? 1) * 100) };
  layer.origin = origin(ctx, node);
  const children = buildChildren(ctx, cc, node, layer, p.L, hidden);
  const below: Layer[] = [];
  if ((node.effects ?? []).some((e) => e && e.visible !== false)) {
    const geo = frame ? nodeGeometry(ctx, node, id, p.G, p.L, { forFrame: true }) : null;
    const fx = planEffects(ctx, cc, node, id, geo?.paths ?? [], geo?.fillRule ?? 1, p.anchor);
    layer.effects = fx.effects;
    layer.styles = fx.styles;
    below.push(...fx.below);
  }
  return { block: [layer, ...children, ...below], primary: layer };
}

// -------------------------------------------------------------------------------------------------------------- shapes

function buildShape(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, M: Mat2x3): Built {
  const id = `fig:${node.id}`;
  const fills = visiblePaints(node.fills);
  const stroked = strokesVisible(node);
  const p = place(ctx, node, M, id);
  const geo = nodeGeometry(ctx, node, id, p.G, p.L);
  if (geo.empty) return { block: [], primary: null };
  const toLayer = (q: Vec2): Vec2 => apply(p.G, q);
  const opacity = round6((node.opacity ?? 1) * 100);

  // strokeGeometry baked as a filled path (no fill or vector geometry at all): the stroke paints become fills
  if (geo.baked === 'strokeGeometry') {
    report(ctx, 'info', 'STROKE_BAKED', `node ${node.id} "${node.name}": no fill or vector geometry; the centred strokeGeometry is baked as a filled path`, id);
    const paints = buildFills(ctx, node, id, visiblePaints(node.strokes), geo.paths, geo.fillRule, toLayer);
    const layer: ShapeLayer = { ...newLayerBase(cc, id, node.name, 'content', LABEL.shape), kind: 'shape', contents: [group(`${id}#group`, node.name, [...geo.items, ...paints.fills])] };
    finishShape(ctx, node, layer, parent, p, opacity);
    // the outline is the stroke, not the node: lint checks the node box instead (AABB_NODE_BOX)
    if (layer.origin?.figma) {
      layer.origin.figma.geometryBaked = 'strokeGeometry';
      if (typeof node.strokeWeight === 'number') layer.origin.figma.strokeWeight = node.strokeWeight;
    }
    const fx = planEffects(ctx, cc, node, id, geo.paths, geo.fillRule, p.anchor);
    layer.effects = fx.effects;
    layer.styles = fx.styles;
    return { block: [layer, ...fx.below], primary: layer };
  }

  const imageFills = fills.filter((f) => f.type === 'IMAGE');
  const otherFills = fills.filter((f) => f.type !== 'IMAGE');
  const plainRect = geo.items.length === 1 && geo.items[0]?.kind === 'rect' && (cornerRadii(node) ?? [0, 0, 0, 0]).every((r) => r === 0);

  // an image-only node: the footage layer is the primary (cropped by the node geometry, 10.14)
  if (imageFills.length > 0 && otherFills.length === 0 && !stroked) {
    const first = imageFills[0] as FPaint;
    const crop = imageLayers(ctx, cc, node, first, {
      id,
      name: node.name,
      role: 'content',
      ...(parent ? { parent: parent.id, cropParent: parent.id } : {}),
      M,
      nodeTransform: p,
      cropItems: geo.items,
      plainRect,
    });
    const primary = crop[crop.length - 1] as FootageLayer;
    const paintOpacity = 'k' in primary.opacity ? primary.opacity.k / 100 : 1;
    primary.opacity = { k: round6(opacity * paintOpacity) };
    primary.blend = aeBlend(node.blendMode, ctx, node.id);
    const block: Layer[] = [...crop];
    for (let k = 1; k < imageFills.length; k++) {
      const extra = imageLayers(ctx, cc, node, imageFills[k] as FPaint, {
        id: detClId(`${ctx.scene.fileKey}|${node.id}|image${k}`),
        name: `» ${node.name} image ${k + 1}`,
        role: 'helper',
        helperOf: id,
        ...(parent ? { parent: parent.id, cropParent: parent.id } : {}),
        M,
        nodeTransform: p,
        cropItems: geo.items,
        plainRect,
      });
      block.unshift(...extra);
    }
    const fx = planEffects(ctx, cc, node, id, geo.paths, geo.fillRule, p.anchor);
    primary.effects = fx.effects;
    primary.styles = fx.styles;
    for (const b of fx.below) {
      // the background-blur helper sits in the image's parent space, at the node's transform
      if (parent) b.parent = parent.id;
      else delete b.parent;
      setTransform(b, { anchor: (b.transform.anchor as { k: Vec2 }).k, position: p.position, scale: p.scale, rotation: p.rotation });
    }
    return { block: [...block, ...fx.below], primary };
  }

  // the shape primary: geometry, strokes at the Figma weight (the planner builds construction (a)), then fills
  const layer: ShapeLayer = { ...newLayerBase(cc, id, node.name, 'content', LABEL.shape), kind: 'shape', contents: [] };
  finishShape(ctx, node, layer, parent, p, opacity);
  const above: Layer[] = [];
  const below: Layer[] = [];
  let strokeItems: ShapeItem[] = [];
  if (stroked && unsupportedCap(node) && node.strokeGeometry?.length) {
    // arrow caps and other line ends AE cannot draw: the stroke outline is baked as a filled helper
    const hid = detClId(`${ctx.scene.fileKey}|${node.id}|stroke`);
    const outline = (node.strokeGeometry ?? []).flatMap((g) => {
      try {
        return parsePath(g.path).map((q) => cleanPath(transformPath(q, p.G)));
      } catch {
        return [];
      }
    });
    const sp = buildFills(ctx, node, hid, visiblePaints(node.strokes), outline, 1, toLayer);
    const helper: ShapeLayer = { ...newLayerBase(cc, hid, `» ${node.name} stroke`, 'stroke', LABEL.helper), kind: 'shape', contents: [group(`${hid}#group`, 'Stroke', [...outline.map((q, k) => ({ kind: 'path', id: `${hid}#path${k}`, name: `Path ${k + 1}`, enabled: true, path: { k: q }, direction: 1 }) as ShapeItem), ...sp.fills])] };
    helper.parent = id;
    helper.helperOf = id;
    helper.transform = { anchor: { k: r6v(p.anchor) }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: r6v(p.anchor) } };
    helper.origin = origin(ctx, node, { strokeTrick: 'helper' });
    above.push(helper);
    report(ctx, 'info', 'STROKE_BAKED', `node ${node.id} "${node.name}": stroke cap ${node.strokeCap} has no AE equivalent; strokeGeometry baked as a filled helper "${helper.name}"`, hid);
  } else if (stroked) {
    strokeItems = buildStrokes(ctx, node, id, visiblePaints(node.strokes), strokeStyle(node, ctx.s, 1), toLayer);
  }
  const fillItems = paintItems(ctx, node, id, otherFills, geo, toLayer, false);
  const grouped = fillItems.some((f) => f.kind === 'group');
  let items: ShapeItem[];
  if (grouped) {
    // an elliptical radial gradient brings its own path copy, so every paint gets one and nothing paints twice
    const pathCopy = (prefix: string): ShapeItem[] => geo.items.map((it, k) => ({ ...structuredClone(it), id: `${prefix}#geo${k}` }) as ShapeItem);
    const fillGroups = fillItems.map((f, k) => (f.kind === 'group' ? f : group(`${id}#fillgroup${k}`, f.name, [...pathCopy(`${id}#fillgroup${k}`), f])));
    const strokeGroup = strokeItems.length ? [group(`${id}#strokegroup`, 'Strokes', [...pathCopy(`${id}#strokegroup`), ...strokeItems])] : [];
    items = [...strokeGroup, ...fillGroups];
    if (strokeItems.length && node.strokeAlign !== 'CENTER') report(ctx, 'loss', 'STROKE_ALIGN_CENTERED', `node ${node.id} "${node.name}": the stroke sits in its own group beside an elliptical gradient and is drawn centred`, id);
  } else {
    items = [...geo.items, ...strokeItems, ...fillItems];
  }
  layer.contents = [group(`${id}#group`, node.name, items)];
  // image fills beside other paints: footage helpers parented to the primary, cropped by the node geometry
  if (imageFills.length > 0) {
    const firstOther = Math.min(...otherFills.map((f) => fills.indexOf(f)));
    for (const im of imageFills) {
      const index = fills.indexOf(im);
      const iid = detClId(`${ctx.scene.fileKey}|${node.id}|image${index}`);
      const imgs = imageLayers(ctx, cc, node, im, {
        id: iid,
        name: `» ${node.name} image`,
        role: 'helper',
        helperOf: id,
        parent: id,
        cropParent: id,
        M: p.L,
        nodeTransform: { anchor: p.anchor, position: p.anchor, scale: [100, 100], rotation: 0 },
        cropItems: geo.items,
        plainRect,
      });
      const isBelow = index < firstOther;
      if (!isBelow || stroked) report(ctx, 'loss', 'PAINT_ORDER_APPROX', `node ${node.id} "${node.name}": an image fill ${isBelow ? 'below the strokes' : 'above another fill'} is a separate footage layer ${isBelow ? 'under' : 'over'} the shape`, iid);
      if (isBelow) below.push(...imgs);
      else above.push(...imgs);
    }
  }
  const fx = planEffects(ctx, cc, node, id, geo.paths, geo.fillRule, p.anchor);
  layer.effects = fx.effects;
  layer.styles = fx.styles;
  return { block: [...above, layer, ...below, ...fx.below], primary: layer };
}

function finishShape(ctx: ImportCtx, node: FNode, layer: ShapeLayer, parent: Layer | null, p: { anchor: Vec2; position: Vec2; rotation: number; scale: Vec2 }, opacity: number): void {
  if (parent) layer.parent = parent.id;
  setTransform(layer, p);
  layer.blend = aeBlend(node.blendMode, ctx, node.id);
  layer.opacity = { k: opacity };
  layer.origin = origin(ctx, node);
  // geometry that legitimately differs from Figma's node box (lint's AABB_NODE_BOX fallback applies only to these)
  const arc = node.arcData;
  const partialArc = node.type === 'ELLIPSE' && arc !== undefined && !(Math.abs(arc.innerRadius) < 1e-9 && Math.abs(Math.abs(arc.endingAngle - arc.startingAngle) - 2 * Math.PI) < 1e-6);
  const baked = node.type === 'LINE' ? 'line' : node.type === 'STAR' || node.type === 'REGULAR_POLYGON' ? 'polystar' : partialArc ? 'arc' : undefined;
  if (baked && layer.origin.figma) {
    layer.origin.figma.geometryBaked = baked;
    if (baked === 'line' && typeof node.strokeWeight === 'number') layer.origin.figma.strokeWeight = node.strokeWeight;
  }
}

// ------------------------------------------------------------------------------------------------------------ booleans

const MERGE_MODE: Record<string, MergeItem['mode']> = { UNION: 2, SUBTRACT: 3, INTERSECT: 4, EXCLUDE: 5 };

/** Operand items in the boolean's layer space: Figma children[0] first, the Merge item last (decisions row Boolean operand order). */
function operandItems(ctx: ImportCtx, op: FNode, G: Mat2x3, prefix: string, counter: { n: number; strokeOnly: string[] }): ShapeItem[] {
  if (op.visible === false) return [];
  // Figma outlines the stroke of an operand that has no visible fill (lines, stroke-only shapes); that outline is not in the
  // REST data at the stroke's own alignment, so such a boolean keeps Figma's resolved path instead of a live Merge Paths
  if (!CONTAINERS.has(op.type) && op.type !== 'BOOLEAN_OPERATION' && visiblePaints(op.fills).length === 0 && strokesVisible(op)) counter.strokeOnly.push(op.id);
  if (op.type === 'BOOLEAN_OPERATION' || CONTAINERS.has(op.type)) {
    const inner: ShapeItem[] = [];
    for (const c of op.children ?? []) {
      const e = ctx.chain.get(c.id);
      const rel = e ? e.rel : (c.relativeTransform ?? IDENTITY);
      inner.push(...operandItems(ctx, c, multiply(G, rel), prefix, counter));
    }
    if (inner.length === 0) return [];
    const mode = op.type === 'BOOLEAN_OPERATION' ? (MERGE_MODE[op.booleanOperation ?? 'UNION'] ?? 2) : 2;
    const merge: MergeItem = { kind: 'merge', id: `${prefix}#merge${counter.n++}`, name: 'Merge Paths', enabled: true, mode };
    return [group(`${prefix}#operand${counter.n++}`, op.name, [...inner, merge])];
  }
  let paths: BezierPath[] = [];
  for (const g of op.fillGeometry ?? []) {
    try {
      paths.push(...parsePath(g.path));
    } catch {
      // unparsable entries are dropped; the boolean's own resolved geometry stays in flattenedPath
    }
  }
  if (paths.length === 0 && op.type === 'RECTANGLE') paths = [rectPath(0, 0, op.size?.x ?? 0, op.size?.y ?? 0)];
  return paths.map((q) => ({ kind: 'path', id: `${prefix}#path${counter.n++}`, name: op.name, enabled: true, path: { k: cleanPath(transformPath(q, G)) }, direction: 1 }) as ShapeItem);
}

function buildBoolean(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, M: Mat2x3): Built {
  const id = `fig:${node.id}`;
  const fills = visiblePaints(node.fills);
  const stroked = strokesVisible(node);
  const p = place(ctx, node, M, id);
  // the resolved geometry (Figma's own fillGeometry of the boolean): stroke masks, rasters and the preview's flattenedPath
  const resolved = nodeGeometry(ctx, { ...node, type: 'VECTOR' }, id, p.G, p.L);
  const counter = { n: 0, strokeOnly: [] as string[] };
  let operands: ShapeItem[] = [];
  for (const c of node.children ?? []) {
    const e = ctx.chain.get(c.id);
    const rel = e ? e.rel : (c.relativeTransform ?? IDENTITY);
    operands.push(...operandItems(ctx, c, multiply(p.G, rel), id, counter));
  }
  if (counter.strokeOnly.length > 0) {
    report(ctx, 'loss', 'BOOLEAN_FLATTENED', `boolean ${node.id} "${node.name}": operand(s) ${counter.strokeOnly.join(', ')} contribute their stroke outline, which Figma resolves itself; its resolved path is used and the operation is no longer live`, id);
    operands = [];
  }
  let geoItems: ShapeItem[];
  if (operands.length > 0) {
    const merge: MergeItem = { kind: 'merge', id: `${id}#merge`, name: 'Merge Paths', enabled: true, mode: MERGE_MODE[node.booleanOperation ?? 'UNION'] ?? 2 };
    geoItems = [...operands, merge];
  } else {
    if (counter.strokeOnly.length === 0) report(ctx, 'loss', 'BOOLEAN_FLATTENED', `boolean ${node.id} "${node.name}": its operands carry no geometry; Figma's resolved path is used and the operation is no longer live`, id);
    geoItems = resolved.items;
  }
  if (resolved.empty && operands.length === 0) return { block: [], primary: null };
  const toLayer = (q: Vec2): Vec2 => apply(p.G, q);
  if (fills.some((f) => f.type === 'IMAGE')) report(ctx, 'loss', 'PAINT_UNSUPPORTED', `boolean ${node.id} "${node.name}": an image fill on a boolean is not represented`, id);
  const fillItems = paintItems(ctx, node, id, fills.filter((f) => f.type !== 'IMAGE'), resolved, toLayer, false).map((f, k) =>
    f.kind === 'group' ? (f.items.find((x) => x.kind === 'gradientFill') as ShapeItem | undefined) ?? group(`${id}#fillflat${k}`, f.name, []) : f,
  );
  const strokeItems = stroked ? buildStrokes(ctx, node, id, visiblePaints(node.strokes), strokeStyle(node, ctx.s, 1), toLayer) : [];
  const layer: ShapeLayer = { ...newLayerBase(cc, id, node.name, 'content', LABEL.shape), kind: 'shape', contents: [group(`${id}#group`, node.name, [...geoItems, ...strokeItems, ...fillItems])] };
  finishShape(ctx, node, layer, parent, p, round6((node.opacity ?? 1) * 100));
  (layer.origin?.figma as { flattenedPath?: BezierPath[] }).flattenedPath = resolved.strokePaths;
  const fx = planEffects(ctx, cc, node, id, resolved.paths, resolved.fillRule, p.anchor);
  layer.effects = fx.effects;
  layer.styles = fx.styles;
  return { block: [layer, ...fx.below], primary: layer };
}

// ---------------------------------------------------------------------------------------------------------------- text

function buildText(ctx: ImportCtx, cc: CompCtx, node: FNode, parent: Layer | null, M: Mat2x3): Built {
  const id = `fig:${node.id}`;
  const kept = ctx.opts.keepEmpty === true || (ctx.opts.keep ?? []).some((k) => k === node.name || k === `#${node.id}` || k === id);
  if ((node.characters ?? '') === '' && !kept) {
    report(ctx, 'info', 'EMPTY_NODE_SKIPPED', `TEXT ${node.id} "${node.name}" is empty: no layer`, id);
    return { block: [], primary: null };
  }
  // a text layer always paints in AE, so the no-paint rule of 10.21 is applied here rather than by the planner
  if (visiblePaints(node.fills).length === 0 && !strokesVisible(node) && !(node.effects ?? []).some((e) => e && e.visible !== false) && node.isMask !== true && !kept) {
    report(ctx, 'info', 'EMPTY_NODE_SKIPPED', `TEXT ${node.id} "${node.name}" has no visible fill, stroke or effect: no layer`, id);
    return { block: [], primary: null };
  }
  const layer = textLayer(ctx, cc, node, { id, ...(parent ? { parent: parent.id } : {}), M });
  layer.blend = aeBlend(node.blendMode, ctx, node.id);
  const fx = planEffects(ctx, cc, node, id, [], 1, [0, 0]);
  layer.effects = fx.effects;
  layer.styles = fx.styles;
  if (fx.below.length > 0) report(ctx, 'loss', 'EFFECT_DROPPED', `TEXT ${node.id}: a background blur behind text is not built`, id);
  return { block: [layer], primary: layer };
}

// ---------------------------------------------------------------------------------------------------------------- plan

/** Encoded image bytes by imageRef / imageHash, for IMAGE paints the raster module draws (frameFootage plates). */
function imageBytes(ctx: ImportCtx): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const [ref, file] of Object.entries(ctx.scene.images)) {
    try {
      out[ref] = readFileSync(file);
    } catch {
      // a missing file was reported as ASSET_MISSING by normalize or imageLayers
    }
  }
  return out;
}

function findNode(ctx: ImportCtx, nodeId: string | undefined): FNode | undefined {
  if (nodeId === undefined) return undefined;
  return ctx.chain.get(nodeId)?.node;
}

async function writeRaster(ctx: ImportCtx, doc: AeirProject, png: Uint8Array, exportScale: number): Promise<Asset> {
  const dir = ctx.opts.assetDir ?? path.join(os.tmpdir(), 'aeb-assets');
  mkdirSync(dir, { recursive: true });
  const sha = sha256Hex(png);
  const file = path.join(dir, `raster-${sha.slice(0, 16)}.png`);
  writeFileSync(file, png);
  const asset: Asset = { id: `img:${sha.slice(0, 16)}`, kind: 'image', path: file, sha256: sha, mime: 'image/png', exportScale: round6(exportScale) };
  const dims = imageSize(png);
  if (dims) {
    asset.w = dims.w;
    asset.h = dims.h;
  }
  if (!doc.assets.some((a) => a.id === asset.id)) doc.assets.push(asset);
  return asset;
}

async function runPlan(ctx: ImportCtx, doc: AeirProject): Promise<AeirProject> {
  const deps = ctx.deps;
  if (!deps.planIsolation || !deps.applyPlan) {
    report(ctx, 'warn', 'PLAN_SKIPPED', 'src/plan is not available: guides, clip, component and isolation precomps, frame paint splits, stroke constructions, mattes, no-paint skips and rasters were not planned; the document is left unplanned');
    return doc;
  }
  const opts = ctx.opts;
  let decisions: PlanDecision[];
  try {
    const planOpts = { components: opts.components, flattenPlainGroups: opts.flattenPlainGroups, layerBudget: opts.layerBudget, force: opts.force, stage: 'import' as const, keepEmpty: opts.keepEmpty === true, keep: opts.keep ?? [], rasterScale: opts.rasterScale ?? 2 };
    decisions = deps.planIsolation(doc, planOpts);
  } catch (err) {
    planFailed(ctx, 'planIsolation', err);
    return doc;
  }
  // the two-phase rasterize protocol (3.2): rasterize and frameFootage decisions get their asset here
  const images = imageBytes(ctx);
  const s = ctx.s;
  const rasterScale = opts.rasterScale ?? 2;
  const kept: PlanDecision[] = [];
  for (const d of decisions) {
    if (d.kind === 'rasterize' && d.params.assetId === undefined) {
      const layer = doc.comps.flatMap((c) => c.layers).find((l) => l.id === d.target);
      const node = findNode(ctx, layer?.origin?.figma?.nodeId);
      let asset: Asset | null = null;
      if (d.params.paint === null || d.params.paint === undefined) {
        // a whole-node raster (`*` names): Figma's own export of the node, from the dump's exportPng
        if (node?.aebExportPng) {
          try {
            asset = await writeRaster(ctx, doc, readFileSync(node.aebExportPng.path), node.aebExportPng.scale);
          } catch {
            asset = null;
          }
        }
        if (!asset) {
          report(ctx, 'loss', 'IMAGE_RASTERIZED', `${d.target}: a whole-node raster needs Figma's own PNG export (plan a dump with --raster-ids); the node stays vector`, d.target);
          continue;
        }
      } else if (deps.rasterizePaint) {
        try {
          const png = await deps.rasterizePaint(d.params.paint, d.params.path, d.params.size, d.params.scale, { images });
          asset = await writeRaster(ctx, doc, png, d.params.scale * s);
        } catch (err) {
          report(ctx, 'loss', 'GRADIENT_RASTERIZED', `${d.target}: rasterizePaint failed (${(err as Error).message}); the paint keeps its first stop`, d.target);
          continue;
        }
      } else {
        report(ctx, 'loss', 'GRADIENT_RASTERIZED', `${d.target}: the raster module is unavailable; the paint keeps its first stop`, d.target);
        continue;
      }
      d.params.assetId = asset.id;
    }
    if (d.kind === 'frameFootage' && d.params.asset === undefined) {
      const layer = doc.comps.flatMap((c) => c.layers).find((l) => l.id === d.target);
      const node = findNode(ctx, layer?.origin?.figma?.nodeId);
      if (!node || !deps.rasterizePaint) {
        report(ctx, 'loss', 'IMAGE_RASTERIZED', `${d.target}: the image-filled frame's fills could not be rasterized (${node ? 'the raster module is unavailable' : 'the node is not in the scene'}); a placeholder stands in`, d.target);
        kept.push(d);
        continue;
      }
      const fills = visiblePaints(node.fills);
      const lastImage = fills.map((f) => f.type === 'IMAGE').lastIndexOf(true);
      // with a bgLayer the non-image fills above the last image stay vector in that layer; the rest go into the plate
      const plate = d.params.bgLayer !== undefined ? fills.slice(0, lastImage + 1) : fills;
      const w = (node.size?.x ?? 0) * s;
      const h = (node.size?.y ?? 0) * s;
      const geo = nodeGeometry(ctx, node, d.target, scaleM(IDENTITY, s), IDENTITY, { forFrame: true });
      try {
        const png = await deps.rasterizePaint(plate, geo.paths.length ? geo.paths : [rectPath(0, 0, w, h)], [w, h], rasterScale / s, { images });
        const asset = await writeRaster(ctx, doc, png, rasterScale);
        d.params.asset = asset.id;
        report(ctx, 'info', 'IMAGE_RASTERIZED', `frame ${node.id} "${node.name}": its fills (${plate.length} paint(s), image included) rasterized locally at ${rasterScale}x as the frame's bottom footage (10.22)`, d.target, { asset: asset.id });
      } catch (err) {
        report(ctx, 'loss', 'IMAGE_RASTERIZED', `frame ${node.id} "${node.name}": rasterizing its fills failed (${(err as Error).message}); a placeholder stands in`, d.target);
      }
    }
    kept.push(d);
  }
  try {
    const planned = deps.applyPlan(doc, kept);
    // 10.18: a comp above the warn budget builds slowly in AE; say how slowly with the same prediction and calibration
    // rates the bundle's REPORT.md uses (6.3: shape and text rates, gradient presets; the payload adds more at build)
    const warnAt = opts.layerBudget?.warn ?? 150;
    const rates = buildRates(planned.meta.aeTarget ?? '26.5', 'mac');
    for (const c of planned.comps) {
      if (c.layers.length > warnAt) {
        const p = predict({ comps: [c] } as never, 0, rates);
        planned.report.push({ level: 'warn', code: 'LAYER_BUDGET_WARN', stage: 'plan', at: c.id, message: `comp "${c.name}" holds ${c.layers.length} layers, above the warn budget of ${warnAt}; After Effects will need about ${(p.ms / 1000).toFixed(1)} s to build it (${p.shapeLayers + p.otherLayers} x ${rates.msPerShapeLayer} ms, ${p.textLayers} text x ${rates.msPerTextLayer} ms, ${p.presets} preset(s) x ${rates.msPerPreset} ms)`, data: { layers: c.layers.length, warn: warnAt, predictedMs: p.ms, rates } });
      }
    }
    if (opts.force && planned.comps.some((c) => c.layers.length > opts.layerBudget.refuse)) planned.meta.layerBudgetForced = true;
    return planned;
  } catch (err) {
    planFailed(ctx, 'applyPlan', err);
    return doc;
  }
}

/**
 * A top-level frame's own effects (decision D4). Its comp is the frame, so an outer effect (a drop shadow) falls outside
 * the comp: it is reported once per frame as FRAME_EFFECT_OUTSIDE_COMP (info) with the effect parameters and the padding
 * it adds (absoluteRenderBounds against absoluteBoundingBox), and it is kept off the comp. A compare against a Figma
 * export that includes the shadow crops the export to the frame by that padding (meta.source.renderBounds,
 * COMPARE_REFERENCE_CROPPED). The frame's other effects (inner shadow, layer or background blur) are not built on the
 * comp either: FRAME_EFFECT_APPROX (loss).
 */
/** PLAN_FAILED. The planner knows no file, so the command past the layer budget is the caller's to name. */
function planFailed(ctx: ImportCtx, step: string, err: unknown): void {
  const code = (err as { code?: unknown }).code;
  const past = code === 'LAYER_BUDGET_REFUSED' && ctx.opts.rerun !== undefined ? ` (${ctx.opts.rerun})` : '';
  report(ctx, 'error', 'PLAN_FAILED', `${step} threw${typeof code === 'string' ? ` ${code}` : ''}: ${(err as Error).message}${past}; the document is left unplanned`);
}

function reportTopEffects(ctx: ImportCtx, top: FNode, compId: string, w: number, h: number): void {
  const effects = (top.effects ?? []).filter((e) => e.visible !== false);
  const outer = effects.filter((e) => e.type === 'DROP_SHADOW');
  const inner = effects.filter((e) => e.type !== 'DROP_SHADOW');
  if (outer.length > 0) {
    const r3 = (v: number): number => Math.round(v * 1000) / 1000;
    const params = outer.map((e) => ({
      type: e.type,
      color: e.color ? [r3(e.color.r), r3(e.color.g), r3(e.color.b), r3(e.color.a ?? 1)] : null,
      offset: [e.offset?.x ?? 0, e.offset?.y ?? 0],
      radius: e.radius ?? 0,
      spread: e.spread ?? 0,
      blendMode: e.blendMode ?? 'NORMAL',
      showShadowBehindNode: e.showShadowBehindNode !== false,
    }));
    const rb = renderBoundsOf(top).renderBounds;
    const padding = rb ? { left: r3(-rb.x), top: r3(-rb.y), right: r3(rb.x + rb.width - w), bottom: r3(rb.y + rb.height - h) } : null;
    const desc = params.map((p) => `offset ${p.offset[0]}, ${p.offset[1]}, radius ${p.radius}, spread ${p.spread}${p.color ? `, colour ${p.color.slice(0, 3).map((c) => Math.round(c * 255)).join(', ')} at ${Math.round((p.color[3] as number) * 100)}%` : ''}`).join('; ');
    report(
      ctx,
      'info',
      'FRAME_EFFECT_OUTSIDE_COMP',
      `frame ${top.id} "${top.name}": its drop shadow${outer.length > 1 ? 's' : ''} (${desc}) fall${outer.length > 1 ? '' : 's'} outside the comp, which is the frame; ${outer.length > 1 ? 'they are' : 'it is'} not built on the main comp${padding ? ` (the shadow pads the frame by ${padding.left}, ${padding.top}, ${padding.right}, ${padding.bottom} px left, top, right, bottom; a compare crops a Figma export that includes it to the frame)` : ''}`,
      compId,
      { effects: params, padding },
    );
  }
  if (inner.length > 0) report(ctx, 'loss', 'FRAME_EFFECT_APPROX', `frame ${top.id} "${top.name}": the top-level frame's ${inner.map((e) => e.type).join(', ')} ${inner.length > 1 ? 'are' : 'is'} not built (its comp is the frame, which has no layer to carry them)`, compId, { effects: inner.map((e) => e.type) });
}

/** The root's absoluteRenderBounds relative to its absoluteBoundingBox, when both are known and they differ. */
function renderBoundsOf(top: unknown): { renderBounds?: { x: number; y: number; width: number; height: number } } {
  const t = top as { absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null; absoluteRenderBounds?: { x: number; y: number; width: number; height: number } | null } | undefined;
  const b = t?.absoluteBoundingBox;
  const r = t?.absoluteRenderBounds;
  if (!b || !r || ![b.x, b.y, r.x, r.y, r.width, r.height].every(Number.isFinite)) return {};
  const rb = { x: r.x - b.x, y: r.y - b.y, width: r.width, height: r.height };
  if (Math.abs(rb.x) < 1e-6 && Math.abs(rb.y) < 1e-6 && Math.abs(rb.width - b.width) < 1e-6 && Math.abs(rb.height - b.height) < 1e-6) return {};
  return { renderBounds: rb };
}

/** The deepest nesting the importer accepts (600 levels import in about a second; 1500 overflowed the stack). */
export const MAX_FIGMA_DEPTH = 512;

/** Maximum depth of a node forest, without recursion. */
function maxDepth(roots: { children?: unknown[] }[]): number {
  let best = 0;
  const stack: [{ children?: unknown[] }, number][] = roots.map((r) => [r, 1]);
  while (stack.length) {
    const [n, d] = stack.pop() as [{ children?: unknown[] }, number];
    if (d > best) best = d;
    if (d > MAX_FIGMA_DEPTH + 1) continue;
    for (const c of Array.isArray(n?.children) ? n.children : []) if (c && typeof c === 'object') stack.push([c as { children?: unknown[] }, d + 1]);
  }
  return best;
}
