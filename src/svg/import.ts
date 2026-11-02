// importSvg (section 4, svg row; section 5.4 `aeb import svg`): an SVG, most often Figma's manual export (ids on,
// outline text off, simplify stroke off, section 9), to an AE-shaped IR document. The 18 steps of the research pipeline:
// sanitize and parse (sanitize.ts, dom.ts), the defs index and `<use>` inlining, the root space and every CTM (scene.ts,
// transform.ts), primitives and path data to bezier paths (geometry.ts), paints, strokes, masks, clips, filters, text,
// blend and opacity to layers (lower.ts, paint.ts, filters.ts, text.ts), warnings as ReportItems throughout, then the
// isolation planner (src/plan) at stage 'import', validation and lint. Step 18 (a resvg pixel diff of the re-serialized
// model) is `aeb render --compare` against a reference PNG, not part of the import.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Asset, Comp, Folder, FontRef, Footage, FootageLayer, Layer, PlanDecision, ReportItem, ShapeLayer, SvgOptions } from '../ir/types.ts';
import { lint, svgId, validate } from '../ir/index.ts';
import { calibrationRef, get as calibrationGet } from '../calibration.ts';
import { applyPlan, planIsolation, PlanError } from '../plan/index.ts';
import type { FontIndexEx } from '../fonts/index.ts';
import { attr, parseSvg } from './dom.ts';
import { axisRect, transformPaths } from './geometry.ts';
import { lowerChildren, type LayerInfo, type LowerCtx } from './lower.ts';
import { NameTable } from './names.ts';
import { Reporter, SvgImportError, item } from './report.ts';
import { LIMITS, sanitizeText } from './sanitize.ts';
import { walk, type SceneGroup, type SceneNode, type WalkState } from './scene.ts';
import { computeStyle, INITIAL_STYLE, parseLength } from './style.ts';
import { mul, scaleMat, viewBoxMatrix } from './transform.ts';
import pkg from '../../package.json' with { type: 'json' };

/** SvgOptions plus what a library caller may add. */
export interface SvgImportOptions extends SvgOptions {
  file?: string; // the source path, recorded in meta.source and used for the default name
  name?: string; // the comp and folder name (default: the file name, then the SVG <title>, then "svg")
  assetDir?: string; // where decoded images are written; Asset.path is assetDir/img_<sha16>.<ext>
  created?: string; // meta.created (ISO time); tests pin it
  fontIndex?: FontIndexEx; // the font index the matcher uses (default: this machine's, src/fonts defaultIndex)
  plan?: boolean; // false skips planIsolation/applyPlan (tests of the importer alone)
}

export interface SvgImportResult {
  doc: AeirProject;
  files: Map<string, Uint8Array>; // asset path -> bytes, for the caller to write (importSvg writes them when assetDir is set)
}

export const SVG_DEFAULTS: SvgOptions = {
  components: 'shared',
  flattenPlainGroups: false,
  layerBudget: { warn: 150, combine: 400, refuse: 1000 },
  force: false,
  stage: 'import',
  pixelScale: 1,
  fps: 30,
  durationFrames: 150,
};

const r3 = (x: number): number => Math.round(x * 1000) / 1000;

function safeName(s: string): string {
  return s.replace(/[/\\:]/g, '-').trim() || 'svg';
}

function calib(key: string): { value: number; key: string; measured: boolean } {
  try {
    const r = calibrationGet(key, '26.5', 'mac');
    const v = typeof r.value === 'number' ? r.value : Number(r.value);
    return { value: Number.isFinite(v) ? v : 1, key: r.key, measured: r.measured };
  } catch {
    return { value: 1, key: `${key}@default`, measured: false };
  }
}

/** PNG pixel size from the IHDR chunk. */
function pngSize(b: Buffer): [number, number] | null {
  if (b.length < 24 || b[0] !== 0x89 || b.toString('ascii', 1, 4) !== 'PNG') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/** The import without side effects: the document and the decoded image files. */
export function importSvgDetailed(text: string, options: Partial<SvgImportOptions> = {}): SvgImportResult {
  const opts: SvgImportOptions = { ...SVG_DEFAULTS, ...options };
  const rep = new Reporter();
  if (typeof text !== 'string') throw new SvgImportError('SVG_NOT_SVG', 'importSvg expects the SVG text', [item('error', 'SVG_NOT_SVG', 'importSvg expects the SVG text')]);
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > LIMITS.maxBytes) {
    const msg = `the SVG is ${bytes} bytes (the limit is ${LIMITS.maxBytes})`;
    throw new SvgImportError('SVG_TOO_LARGE', msg, [item('error', 'SVG_TOO_LARGE', msg)]);
  }
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
  const clean = sanitizeText(text, rep);
  const p = parseSvg(clean, rep);
  const root = p.root;

  // step 5: the root space (width, height, viewBox, preserveAspectRatio) times pixelScale
  const vbNums = (attr(root, 'viewBox') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
  let vb: [number, number, number, number] | null = vbNums.length === 4 && vbNums.every(Number.isFinite) && (vbNums[2] as number) > 0 && (vbNums[3] as number) > 0 ? (vbNums as [number, number, number, number]) : null;
  if (attr(root, 'viewBox') && !vb) rep.add('warn', 'SVG_SIZE_CLAMPED', `viewBox="${attr(root, 'viewBox')}" is not four numbers with a positive size; ignored`);
  const wl = parseLength(attr(root, 'width')), hl = parseLength(attr(root, 'height'));
  let W = wl && wl.unit === 'px' ? wl.value : wl && wl.unit === 'em' ? wl.value * 16 : vb ? vb[2] : NaN;
  let H = hl && hl.unit === 'px' ? hl.value : hl && hl.unit === 'em' ? hl.value * 16 : vb ? vb[3] : NaN;
  if (!Number.isFinite(W) && Number.isFinite(H) && vb) W = (H * vb[2]) / vb[3];
  if (!Number.isFinite(H) && Number.isFinite(W) && vb) H = (W * vb[3]) / vb[2];
  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) {
    rep.add('warn', 'SVG_SIZE_CLAMPED', 'the root <svg> has no usable width, height or viewBox; 300x150 (the CSS default) is used');
    W = Number.isFinite(W) && W > 0 ? W : 300;
    H = Number.isFinite(H) && H > 0 ? H : 150;
  }
  // comp px = SVG px times pixelScale, uniformly (a fractional frame size rounds the comp, never stretches the art); a frame
  // beyond AE's comp limit is scaled down uniformly
  const scale = opts.pixelScale;
  const over = (w: number, h: number): boolean => w * scale > LIMITS.maxDimension || h * scale > LIMITS.maxDimension;
  if (over(W, H) && vb && !over(vb[2], vb[3])) {
    rep.add('warn', 'SVG_SIZE_CLAMPED', `width and height (${W}x${H}) exceed After Effects' ${LIMITS.maxDimension} px comp limit; the viewBox size ${vb[2]}x${vb[3]} is used`);
    W = vb[2];
    H = vb[3];
  }
  let k = 1;
  if (over(W, H)) {
    k = LIMITS.maxDimension / Math.max(W * scale, H * scale);
    rep.add('warn', 'SVG_SIZE_CLAMPED', `the frame is ${W}x${H} px at pixelScale ${scale}; After Effects comps are at most ${LIMITS.maxDimension} px, so the art is scaled by ${k.toPrecision(4)}`);
  }
  const compW = Math.max(1, Math.min(LIMITS.maxDimension, Math.round(W * scale * k)));
  const compH = Math.max(1, Math.min(LIMITS.maxDimension, Math.round(H * scale * k)));
  const fit = scaleMat(scale * k, scale * k);
  if (!vb) vb = [0, 0, W, H];
  const rootMatrix = mul(fit, viewBoxMatrix(vb, W, H, attr(root, 'preserveAspectRatio')));

  // naming
  let title: string | null = null;
  for (let n = root.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (n.localName ?? n.nodeName) === 'title') {
      title = (n.textContent ?? '').trim() || null;
      break;
    }
  }
  const baseFile = opts.file ? path.basename(opts.file).replace(/\.svg$/i, '') : null;
  const name = safeName(opts.name ?? baseFile ?? title ?? 'svg');

  // steps 4 to 8: the render tree
  const ws: WalkState = { p, rep, viewport: [vb[2], vb[3]], clones: 0, useStack: [] };
  const scene = walk(ws, root, INITIAL_STYLE, rootMatrix, '');

  // folders (section 10.1): one per frame, subfolders made only when used
  const folderId = (n: string): string => svgId(`folder:${name}:${n}`);
  const folders = { root: folderId(''), precomps: folderId('Precomps'), footage: folderId('Footage'), solids: folderId('Solids') };
  const referenceFolder = folderId('Reference');
  const blur = calib('effects.blurMultiplier'), bgBlur = calib('effects.bgBlurMultiplier'), softness = calib('effects.shadowSoftnessMultiplier');
  const ctx: LowerCtx = {
    p,
    rep,
    compW,
    compH,
    viewportRect: viewportExtent(rootMatrix, vb),
    fps: opts.fps,
    durationFrames: opts.durationFrames,
    pixelScale: scale,
    flattenPlainGroups: opts.flattenPlainGroups,
    assetPrefix: opts.assetDir ?? `${name}.assets`,
    comps: [],
    footage: [],
    assets: [],
    files: new Map(),
    fonts: new Map<string, FontRef>(),
    info: new Map<string, LayerInfo>(),
    plan: [],
    assumed: new Set(),
    calib: { blur: blur.value, bgBlur: bgBlur.value, softness: softness.value, keys: { blur: blur.key, bgBlur: bgBlur.key, softness: softness.key }, unmeasured: [blur, bgBlur, softness].filter((c) => !c.measured).map((c) => c.key) },
    folders,
    usedFolders: new Set(),
    fontIndex: opts.fontIndex,
    fontPicks: new Map(),
    walkContent: (el, ctm, prefix) => {
      // resources (mask and clip content) inherit from their own ancestors, then walk under the consumer's CTM
      const chain: import('@xmldom/xmldom').Element[] = [];
      for (let n = el.parentNode as import('@xmldom/xmldom').Element | null; n && n.nodeType === 1; n = n.parentNode as import('@xmldom/xmldom').Element | null) chain.unshift(n);
      let st = INITIAL_STYLE;
      for (const a of chain) st = computeStyle(a, st);
      const node = walk(ws, el, st, ctm, prefix);
      return node ? [node] : [];
    },
  };
  let layers: Layer[] = [];
  if (scene && scene.kind === 'group') layers = lowerChildren(ctx, scene);
  else if (scene) layers = lowerChildren(ctx, { ...(scene as SceneNode), kind: 'group', children: [scene], named: false } as SceneGroup);

  // the frame background (section 10.2): a full-frame, unrotated rectangle at the bottom with solid fills only
  let bgColor: [number, number, number] = [1, 1, 1];
  const bottom = layers[layers.length - 1];
  if (bottom && bottom.kind === 'shape' && isFrameBackground(ctx, bottom)) {
    bottom.role = 'bg';
    bottom.figmaName = bottom.name;
    bottom.name = '■ BG';
    bottom.ae = { ...bottom.ae, label: 16, locked: true };
    const fill = firstSolid(bottom);
    if (fill) bgColor = fill;
  }

  // the reference plate (section 10.19)
  if (opts.reference) {
    const plate = referencePlate(ctx, opts.reference, compW, compH, W, referenceFolder);
    if (plate) layers.push(plate);
  }
  if (opts.rasters) rep.add('warn', 'SVG_RASTERS_UNUSED', `--rasters ${opts.rasters}: per-layer raster exports are not used by the SVG importer yet; nothing is rasterized locally either`);

  const main: Comp = {
    id: svgId('/svg[1]#comp'),
    name,
    folder: folders.root,
    width: compW,
    height: compH,
    fps: opts.fps,
    durationFrames: opts.durationFrames,
    bgColor,
    workArea: [0, opts.durationFrames],
    hideShyLayers: true,
    layers,
    markers: [],
    origin: { svg: { id: attr(root, 'id') ?? '', xpath: '/svg[1]' } },
  };
  const comps = [main, ...ctx.comps];
  // section 10.3 collisions, numbered in Figma child order (bottom of the stack first), so the layer Figma called
  // "Vector" keeps the plain name and its _2 sibling becomes "Vector (2)"
  for (const c of comps) {
    const names = new NameTable();
    for (let i = c.layers.length - 1; i >= 0; i -= 1) {
      const l = c.layers[i] as Layer;
      l.name = names.unique(l.name);
    }
  }
  const folderList: Folder[] = [{ id: folders.root, name }];
  const sub: [string, string][] = [[folders.precomps, 'Precomps'], [folders.footage, 'Footage'], [folders.solids, 'Solids'], [referenceFolder, 'Reference']];
  for (const [id, n] of sub) if (ctx.usedFolders.has(id)) folderList.push({ id, name: n, parent: folders.root });

  if (ctx.assumed.size) rep.add('info', 'CALIBRATION_DEFAULT', `effect sizes use unmeasured calibration defaults: ${[...ctx.assumed].sort().join(', ')}`);
  let doc: AeirProject = {
    aeir: 1,
    id: svgId(`document:${sha256}`),
    meta: {
      name,
      generator: `aebridge/${(pkg as { version?: string }).version ?? '0'} svg import`,
      created: opts.created ?? new Date().toISOString(),
      pixelScale: opts.pixelScale,
      source: { kind: 'svg', file: opts.file ?? '', sha256 },
    },
    folders: folderList,
    footage: ctx.footage,
    comps,
    fonts: [...ctx.fonts.values()],
    assets: ctx.assets,
    calibration: calibrationRef([...ctx.assumed]),
    plan: [...ctx.plan],
    report: [],
  };

  detachIsolatingPlates(doc);
  // the isolation planner at stage import (section 3.2): whatever it decides on top of the importer's own structure
  if (opts.plan !== false) doc = runPlanner(doc, opts, rep);
  if (opts.force && doc.comps.some((c) => c.layers.length > opts.layerBudget.refuse)) doc.meta.layerBudgetForced = true;

  checkBlurPlates(doc, rep);
  const problems = [...validate(doc, 'svg'), ...lint(doc, 'ae', { stage: 'svg' })].filter((r) => r.level !== 'info');
  doc.report = [...rep.items, ...doc.report, ...problems];
  return { doc, files: ctx.files };
}

function runPlanner(doc: AeirProject, opts: SvgImportOptions, rep: Reporter): AeirProject {
  const planOpts = { components: opts.components, flattenPlainGroups: opts.flattenPlainGroups, layerBudget: opts.layerBudget, force: opts.force, stage: 'import' as const };
  let decisions: PlanDecision[];
  try {
    decisions = planIsolation(doc, planOpts);
  } catch (e) {
    // the layer budget refusal (10.18) is the planner's to make and the import's to honor
    if (e instanceof PlanError && e.code === 'LAYER_BUDGET_REFUSED') throw new SvgImportError('SVG_TOO_COMPLEX', e.message, [...rep.items, item('error', 'SVG_TOO_COMPLEX', e.message)]);
    rep.add('error', 'SVG_PLAN_FAILED', `planIsolation failed: ${e instanceof Error ? e.message : String(e)}; the document is kept as the importer built it`);
    return doc;
  }
  // rasterize and frameFootage need an asset from the raster module (two-phase protocol); the SVG importer has no
  // local rasterizer yet, so those decisions are reported and left out
  const deferred = decisions.filter((d) => (d.kind === 'rasterize' && !d.params.assetId) || (d.kind === 'frameFootage' && !d.params.asset));
  for (const d of deferred) rep.add('loss', 'SVG_RASTER_DEFERRED', `the planner asked to rasterize ${d.target} (${d.reason}); the SVG importer does not rasterize, so the layer stays vector`, d.target);
  const keep = decisions.filter((d) => !deferred.includes(d));
  if (!keep.length) return doc;
  try {
    return applyPlan(doc, keep);
  } catch (e) {
    rep.add('error', 'SVG_PLAN_FAILED', `applyPlan failed: ${e instanceof Error ? e.message : String(e)}; the document is kept as the importer built it`);
    return doc;
  }
}

function viewportExtent(m: [[number, number, number], [number, number, number]], vb: [number, number, number, number]): { min: [number, number]; max: [number, number] } {
  const pts = [[vb[0], vb[1]], [vb[0] + vb[2], vb[1]], [vb[0] + vb[2], vb[1] + vb[3]], [vb[0], vb[1] + vb[3]]].map(([x, y]) => [m[0][0] * (x as number) + m[0][1] * (y as number) + m[0][2], m[1][0] * (x as number) + m[1][1] * (y as number) + m[1][2]]);
  const xs = pts.map((p) => p[0] as number), ys = pts.map((p) => p[1] as number);
  return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
}

/**
 * A background-blur plate is an adjustment layer: it blurs what lies below it in its own comp. The planner isolates a leaf
 * whose bundle has non-matte helpers when the leaf fades, blends or carries effects (10.9), which would move the plate
 * into a precomp with nothing below it. Until the planner exempts adjustment-layer helpers, a plate whose node would be
 * isolated keeps parent = the node (it still follows the node) but drops helperOf, so it stays in the node's comp.
 */
function detachIsolatingPlates(doc: AeirProject): void {
  for (const comp of doc.comps) {
    for (const l of comp.layers) {
      if (l.kind !== 'adjustment' || l.role !== 'bgblur' || l.helperOf === undefined) continue;
      const primary = comp.layers.find((p) => p.id === l.helperOf);
      if (!primary || primary.kind === 'precomp') continue;
      const opacity = !('k' in primary.opacity) || primary.opacity.k !== 100;
      if (primary.effects.length || primary.styles.length || primary.blend !== 'NORMAL' || opacity) {
        delete l.helperOf;
      }
    }
  }
}

/** A background-blur plate blurs what lies below it in its own comp; one with nothing below it there blurs nothing. */
function checkBlurPlates(doc: AeirProject, rep: Reporter): void {
  for (const comp of doc.comps) {
    comp.layers.forEach((l, k) => {
      if (l.kind !== 'adjustment' || l.role !== 'bgblur') return;
      const below = comp.layers.slice(k + 1).filter((b) => b.role !== 'matte' && b.role !== 'crop' && b.role !== 'group' && b.ae.enabled);
      if (!below.length) rep.add('warn', 'BACKGROUND_BLUR_ADJUSTMENT', `"${l.name}" sits at the bottom of comp "${comp.name}" (an isolation precomp took it in with its node), so its background blur has nothing to blur`, l.id);
    });
  }
}

function firstSolid(layer: ShapeLayer): [number, number, number] | null {
  const g = layer.contents[0];
  if (!g || g.kind !== 'group') return null;
  for (const it of g.items) if (it.kind === 'fill' && 'k' in it.color) return [...it.color.k] as [number, number, number];
  return null;
}

function isFrameBackground(ctx: LowerCtx, layer: ShapeLayer): boolean {
  if (layer.matte || layer.masks.length || layer.effects.length || layer.styles.length || !layer.ae.enabled || layer.parent) return false;
  const inf = ctx.info.get(layer.id);
  if (!inf || !inf.localPaths) return false;
  const g = layer.contents[0];
  if (!g || g.kind !== 'group' || layer.contents.length !== 1) return false;
  if (!g.items.every((it) => it.kind === 'fill' || it.kind === 'rect' || it.kind === 'path')) return false;
  if (!g.items.some((it) => it.kind === 'fill')) return false;
  if (g.items.some((it) => it.kind === 'rect' && 'k' in it.roundness && it.roundness.k > 0)) return false;
  const rect = axisRect(transformPaths(inf.localPaths, inf.compFromLocal));
  if (!rect) return false;
  return Math.abs(rect.min[0]) < 0.5 && Math.abs(rect.min[1]) < 0.5 && Math.abs(rect.max[0] - ctx.compW) < 0.5 && Math.abs(rect.max[1] - ctx.compH) < 0.5;
}

function referencePlate(ctx: LowerCtx, file: string, compW: number, compH: number, svgW: number, folder: string): FootageLayer | null {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (e) {
    ctx.rep.add('warn', 'SVG_REFERENCE_SKIPPED', `--reference ${file}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
  const size = pngSize(bytes);
  if (!size) {
    ctx.rep.add('warn', 'SVG_REFERENCE_SKIPPED', `--reference ${file}: not a PNG`);
    return null;
  }
  const sha = createHash('sha256').update(bytes).digest('hex');
  const fileName = `img_${sha.slice(0, 16)}.png`;
  const assetPath = `${ctx.assetPrefix.replace(/[\\/]+$/, '')}/${fileName}`;
  const exportScale = r3(size[0] / svgW);
  const asset: Asset = { id: svgId(`asset:${sha}`), kind: 'image', path: assetPath, sha256: sha, mime: 'image/png', w: size[0], h: size[1], exportScale };
  if (!ctx.assets.some((a) => a.id === asset.id)) ctx.assets.push(asset);
  ctx.files.set(assetPath, bytes);
  const footage: Footage = { id: svgId(`footage:${sha}`), name: fileName, folder, label: 16, source: { kind: 'file', asset: asset.id, width: size[0], height: size[1], alpha: 'STRAIGHT' } };
  if (!ctx.footage.some((f) => f.id === footage.id)) ctx.footage.push(footage);
  ctx.usedFolders.add(folder);
  const s = (100 * ctx.pixelScale) / (exportScale || 1);
  const id = svgId('/svg[1]#reference');
  const layer: FootageLayer = {
    kind: 'footage', id, name: `⌧ ${path.basename(file)}`, role: 'reference', inPoint: 0, outPoint: ctx.durationFrames, startTime: 0,
    ae: { label: 16, shy: false, guide: true, locked: true, enabled: true }, blend: 'NORMAL',
    transform: { anchor: { k: [size[0] / 2, size[1] / 2] }, scale: { k: [r3(s), r3(s)] }, rotation: { k: 0 }, position: { k: [compW / 2, compH / 2] } },
    opacity: { k: 50 }, masks: [], effects: [], styles: [], markers: [], footage: footage.id,
  };
  return layer;
}

/** importSvgDetailed, then the decoded images written under opts.assetDir (when given). */
export function importSvg(text: string, opts: Partial<SvgImportOptions> = {}): AeirProject {
  const { doc, files } = importSvgDetailed(text, opts);
  if (opts.assetDir && files.size) {
    for (const [p, bytes] of files) {
      mkdirSync(path.dirname(p), { recursive: true });
      writeFileSync(p, bytes);
    }
  }
  return doc;
}

export type { ReportItem };
