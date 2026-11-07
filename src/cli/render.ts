// aeb render, aeb preview and aeb verify (ARCHITECTURE.md sections 5.1 step 5, 5.2 step 3, 8 and 12.7), plus the
// frame-compare hook aeb evidence ingest hands to src/ae readEvidence.
//
// The pipeline: fonts.renderFonts (one face of bytes per FontRef, the vendored fallback for missing faces) ->
// lottie.project (Bodymovin with chars[] outlines) -> render.renderFrames on the chosen backend, with the lottie
// module's fidelity() as the backend feature table and the projection's image and font assets under the exact `p` and
// fName keys it wrote. render.compare is the per-layer pixel diff of 12.7 (a = reference, b = candidate).
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { figmaSource } from '../build/build-doc.ts';
import type { AeirProject, CompareResult, LayerStyle, ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, numberFlag, resolvePath, str } from './context.ts';
import { assetBytes, assetRootFor, frameList, readIr, rectFlag } from './files.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display } from './paths.ts';
import { sampleTrack } from '../shared/bounds.ts';
import { walkTracks } from '../shared/compile.ts';
import { mdCell, mdCode, oneLine } from '../shared/lines.ts';
import { shellArg } from '../shared/shell.ts';
import { activeAt, clippedByComp, growRect, leafAtFrame, nestedFrame, textAtFrame, type CompClip } from '../render/motion-rects.ts';

type RenderModule = typeof import('../render/index.ts');
type LottieDoc = import('../render/index.ts').LottieDoc;
type RenderFont = import('../ir/index.ts').RenderFont;
type Rect = { x: number; y: number; width: number; height: number };

const BACKENDS = ['auto', 'canvaskit', 'skottie-native', 'browser'] as const;
type BackendPref = (typeof BACKENDS)[number];

export const frameFile = (n: number): string => `frame-${String(n).padStart(4, '0')}.png`;

/** ', k of n text layers pass on geometry' for the one-line summaries (D1), or '' without text leaves. */
export function textSummary(res: CompareResult): string {
  const t = res.text?.layers ?? [];
  if (t.length === 0) return '';
  const fail = t.filter((x) => x.pass === false);
  return `, ${t.filter((x) => x.pass === true).length} of ${t.length} text layer(s) pass on geometry${fail.length ? ` (failing: ${fail.slice(0, 4).map((x) => x.id).join(', ')})` : ''}`;
}

/** A thrown RenderError or CompareError as a report item; anything else rethrows. */
function renderErrorItem(r: RenderModule, err: unknown, stage: string): ReportItem {
  if (err instanceof r.RenderError || err instanceof r.CompareError) return r.errorItem(err, stage);
  throw err;
}

export interface Prepared {
  lottie: LottieDoc;
  fonts: RenderFont[];
  assets: Record<string, Uint8Array>;
  report: ReportItem[];
  /** FontRef ids whose face is a substitute (their text layers are masked in a compare). */
  substituted: Set<string>;
  fidelity: (lottie: LottieDoc, backend: 'canvaskit' | 'skottie-native' | 'browser') => ReportItem[];
}

/** Fonts, projection and assets for one IR document (shared by render, preview and verify). */
export async function prepare(doc: AeirProject, irFile: string, cwd: string, opts: { glyphs: boolean; stage: string }): Promise<Prepared> {
  const [fontsMod, lottieMod, r] = await Promise.all([import('../fonts/index.ts'), import('../lottie/index.ts'), import('../render/index.ts')]);
  const prepared = prepareWith({ fonts: fontsMod, lottie: lottieMod }, doc, irFile, cwd, opts);
  // the preview's own line breaks against the import's prediction (section 8: the preview shows what AE shows)
  const predicted = new Map<string, number>();
  for (const c of doc.comps) {
    for (const l of c.layers) {
      if (l.kind !== 'text' || !l.place) continue;
      const d = 'k' in l.doc ? l.doc.k : l.doc.keys[0]?.v;
      if (d?.box) predicted.set(l.id, l.place.predicted.lineCount);
    }
  }
  try {
    prepared.report.push(...(await r.fitBoxText(prepared.lottie, predicted, prepared.fonts, prepared.assets, opts.stage)));
  } catch {
    // CanvasKit unavailable: the render itself reports it
  }
  return prepared;
}

type PrepareMods = { fonts: typeof import('../fonts/index.ts'); lottie: typeof import('../lottie/index.ts') };

/** prepare() with the modules already loaded (synchronous, for the evidence hook). */
export function prepareWith(mods: PrepareMods, doc: AeirProject, irFile: string, cwd: string, opts: { glyphs: boolean; stage: string }): Prepared {
  const fontsMod = mods.fonts;
  const lottieMod = mods.lottie;
  const report: ReportItem[] = [];
  const fontReport: ReportItem[] = [];
  const renderFonts = fontsMod.renderFonts(doc, { report: fontReport });
  report.push(...fontReport.map((i) => ({ ...i, stage: opts.stage })));
  const substituted = new Set(renderFonts.filter((f) => f.substituted).map((f) => f.id));
  const projected = lottieMod.project(doc, { fonts: renderFonts, glyphs: opts.glyphs, images: 'named' });
  report.push(...projected.report);
  const root = assetRootFor(doc, irFile, cwd);
  const assets: Record<string, Uint8Array> = {};
  for (const [p, assetPath] of Object.entries(projected.files)) {
    const asset = doc.assets.find((a) => a.path === assetPath) ?? { id: p, kind: 'image' as const, path: assetPath, sha256: '', mime: '' };
    const bytes = assetBytes(asset, root);
    if (bytes) assets[p] = bytes;
  }
  // the renderer looks fonts up by fName (fonts.list) first: hand it each face under that name, and put the bytes into
  // the asset map too for text whose chars[] outlines are off or missing
  const fonts: RenderFont[] = [...renderFonts];
  for (const [fName, refId] of Object.entries(projected.fontAssets)) {
    const rf = renderFonts.find((f) => f.id === refId);
    if (!rf) continue;
    if (!fonts.some((f) => f.id === fName)) fonts.push({ ...rf, id: fName });
    assets[fName] = rf.bytes;
  }
  const fidelity = (lottie: LottieDoc, backend: 'canvaskit' | 'skottie-native' | 'browser'): ReportItem[] => lottieMod.fidelity(lottie as never, backend);
  return { lottie: projected.lottie as unknown as LottieDoc, fonts, assets, report, substituted, fidelity };
}

function backendFlag(ctx: CommandContext): BackendPref {
  const v = str(ctx, 'backend') ?? 'auto';
  if (!(BACKENDS as readonly string[]).includes(v)) throw new CliError(CLI_CODES.usage, `--backend expects ${BACKENDS.join(', ')}, got ${JSON.stringify(v)}`);
  return v as BackendPref;
}

function engineFlag(ctx: CommandContext): 'pixelmatch' | 'odiff' {
  const v = str(ctx, 'diff-engine') ?? 'pixelmatch';
  if (v !== 'pixelmatch' && v !== 'odiff') throw new CliError(CLI_CODES.usage, `--diff-engine expects pixelmatch or odiff, got ${JSON.stringify(v)}`);
  return v;
}

export interface CompareFlags {
  referenceBg?: string;
  /** --compare-frame: a frame number, or 'last'. */
  compareFrame?: number | 'last';
  threshold: number;
  maxWindowDiff?: number;
  layerRatio?: number;
  engine: 'pixelmatch' | 'odiff';
  resample: boolean;
  ignore?: Rect;
  /** --text-pixels: keep text whose geometry passed in the pixel scores (D1 excludes it by default). */
  textPixels?: boolean;
}

export function compareFlags(ctx: CommandContext): CompareFlags {
  const out: CompareFlags = { threshold: numberFlag(ctx, 'threshold', 0.1), engine: engineFlag(ctx), resample: flag(ctx, 'resample') };
  if (flag(ctx, 'text-pixels')) out.textPixels = true;
  if (out.threshold > 1) throw new CliError(CLI_CODES.usage, `--threshold expects a value between 0 and 1, got ${out.threshold}`);
  if (str(ctx, 'max-window-diff') !== undefined) out.maxWindowDiff = numberFlag(ctx, 'max-window-diff', 28);
  if (str(ctx, 'layer-ratio') !== undefined) out.layerRatio = numberFlag(ctx, 'layer-ratio', 0.02);
  const ignore = rectFlag(ctx, 'ignore');
  if (ignore) out.ignore = ignore;
  const bg = str(ctx, 'reference-bg');
  if (bg !== undefined) {
    if (!/^#?[0-9a-f]{6}$/i.test(bg.trim())) throw new CliError(CLI_CODES.usage, `--reference-bg expects #rrggbb, got ${JSON.stringify(bg)}`);
    out.referenceBg = bg.trim().startsWith('#') ? bg.trim() : `#${bg.trim()}`;
  }
  const cf = str(ctx, 'compare-frame');
  if (cf !== undefined) {
    if (cf === 'last') out.compareFrame = 'last';
    else if (/^\d+$/.test(cf)) out.compareFrame = Number(cf);
    else throw new CliError(CLI_CODES.usage, `--compare-frame expects a frame number or last, got ${JSON.stringify(cf)}`);
  }
  return out;
}

/** The main comp background as #rrggbb (IR colours are 0..1). */
export function compBackground(doc: AeirProject): string {
  const c = doc.comps[0]?.bgColor ?? [0, 0, 0];
  const h = (v: number): string => Math.max(0, Math.min(255, Math.round((v <= 1 ? v * 255 : v)))).toString(16).padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

/**
 * How a reference PNG maps onto the comp: `k` is the integer multiple to render at (the render multiple: frame pixels per
 * comp pixel), `crop` the region of the reference that is the comp. Figma exports cover the frame's render bounds, so a
 * frame whose drop shadow or outside stroke spreads past it exports larger, with the frame at (-renderBounds.x,
 * -renderBounds.y). `renderBounds` is in Figma px; the export's scale is its width over renderBounds.width (Figma px to
 * export px), and the comp already holds `meta.pixelScale` comp px per Figma px, so the crop is the frame (comp size over
 * pixelScale) at the export scale and the render multiple is the export scale over pixelScale (an integer, else no fit).
 */
export function referenceFit(ref: Uint8Array, doc: AeirProject, compW: number, compH: number): { k: number; crop?: { x: number; y: number; width: number; height: number } } {
  const k = referenceMultiple(ref, compW, compH);
  const size = pngSize(ref);
  if (!size || (size.w === compW && size.h === compH) || k > 1) return { k };
  // through a motion pass too (P2-22): the scene under it is what was exported
  const rb = figmaSource(doc.meta.source)?.renderBounds;
  if (!rb || rb.width <= 0) return { k: 1 };
  const ps = doc.meta.pixelScale > 0 ? doc.meta.pixelScale : 1;
  const exportScale = size.w / rb.width;
  const m = Math.round(exportScale);
  if (m < 1 || m > 8 || Math.abs(exportScale - m) > 1e-3 || Math.abs(size.h - rb.height * m) > 1.5) return { k: 1 };
  const multiple = m / ps;
  if (!Number.isInteger(multiple) || multiple < 1) return { k: 1 };
  const x = Math.round(-rb.x * m);
  const y = Math.round(-rb.y * m);
  const width = Math.round((compW / ps) * m);
  const height = Math.round((compH / ps) * m);
  if (x < 0 || y < 0 || x + width > size.w || y + height > size.h) return { k: 1 };
  return { k: multiple, crop: { x, y, width, height } };
}

/**
 * COMPARE_REFERENCE_CROPPED (decision D4): the export covers the frame's render bounds, padded by the frame's own outer
 * effects (FRAME_EFFECT_OUTSIDE_COMP: a top-level frame's drop shadow falls outside its comp), so the frame was cut out.
 */
function croppedItem(c: { x: number; y: number; width: number; height: number }, stage: string): ReportItem {
  return item('info', 'COMPARE_REFERENCE_CROPPED', stage, `the reference covers the frame's render bounds (its outer effects pad the export, FRAME_EFFECT_OUTSIDE_COMP); the frame was cut out at ${c.x}, ${c.y} (${c.width} x ${c.height}), so the shadow padding is not compared`, { data: c });
}

/** Cuts a region out of a PNG. */
function cropPngBytes(r: RenderModule, bytes: Uint8Array, c: { x: number; y: number; width: number; height: number }): Uint8Array {
  const src = r.decodePng(bytes);
  const data = new Uint8Array(c.width * c.height * 4);
  for (let j = 0; j < c.height; j++) data.set(src.data.subarray(((c.y + j) * src.width + c.x) * 4, ((c.y + j) * src.width + c.x + c.width) * 4), j * c.width * 4);
  return r.encodePng({ width: c.width, height: c.height, data });
}

/**
 * One reference against the render (section 8, 12.7): picks the render multiple (and crops a render-bounds export to the
 * frame), re-renders the compared frame at that multiple when needed, builds the layer, leaf and mask rects at that frame
 * (substituted text, BACKEND_CANNOT_SHOW layers, --ignore) and composites both over the comp background (or
 * --reference-bg). `cand1x` is the already rendered frame at scale 1.
 *
 * With `aeFrame` the candidate is an After Effects evidence frame instead of a preview render (verify --candidate,
 * evidence ingest --figma): it is never re-rendered, it is unmatted from the comp background saveFrameToPng composited
 * it over, and only --ignore is masked: AE draws what the preview cannot show, and a face AE substituted is the first
 * defect this compare exists for, so text judged against Figma is never masked for its font.
 *
 * With `againstAe` the reference is an AE frame and the candidate the preview (verify --against ae): both draw the installed
 * face, so a prediction, which is that face against Figma's, allows nothing (decision R3).
 */
export async function compareReference(
  r: RenderModule,
  args: {
    doc: AeirProject;
    prepared: Prepared;
    ref: Uint8Array;
    frame: number;
    cand1x: Uint8Array | undefined;
    cmp: CompareFlags;
    outDir: string;
    stage: string;
    backend: BackendPref;
    losses: readonly ReportItem[];
    aeFrame?: boolean;
    againstAe?: boolean;
  },
): Promise<{ result: CompareResult | null; items: ReportItem[]; scaled?: Uint8Array }> {
  const { doc, prepared, cmp, stage } = args;
  if (args.aeFrame) {
    if (!args.cand1x) return { result: null, items: [] };
    return figmaCompareSync(r, await import('../shared/index.ts'), { doc, prepared, ref: args.ref, cand: args.cand1x, frame: args.frame, cmp, outDir: args.outDir, stage });
  }
  const items: ReportItem[] = [];
  let ref = args.ref;
  let cand = args.cand1x;
  const fit = cmp.resample ? { k: 1 } : referenceFit(ref, doc, prepared.lottie.w, prepared.lottie.h);
  if (fit.crop) {
    ref = cropPngBytes(r, ref, fit.crop);
    items.push(croppedItem(fit.crop, stage));
  }
  let scaled: Uint8Array | undefined;
  if (fit.k > 1) {
    const again = await renderAtScale(r, args.prepared, fit.k, args.backend, args.frame);
    items.push(...again.items);
    cand = again.png;
    scaled = cand;
  }
  if (!cand) return { result: null, items };
  const sources: RectSources = { substituted: prepared.substituted, report: [...prepared.report, ...args.losses] };
  const { layers, masked, leaves } = await compareRects(doc, sources, cmp.ignore, args.frame);
  const background = cmp.referenceBg ?? compBackground(doc);
  const result = r.compare(ref, cand, layers, masked, {
    threshold: cmp.threshold,
    scale: fit.k,
    pixelScale: doc.meta.pixelScale,
    maxWindowDiff: cmp.maxWindowDiff ?? 28 * doc.meta.pixelScale * fit.k,
    ...(cmp.layerRatio !== undefined ? { layerRatio: cmp.layerRatio } : {}),
    engine: cmp.engine,
    resample: cmp.resample,
    outDir: args.outDir,
    background,
    leaves: args.againstAe ? withoutPrediction(leaves) : leaves,
    textIdentity: false,
    ...(args.againstAe ? { textStrength: true } : {}),
    ...(cmp.textPixels ? { textPixels: true } : {}),
  });
  items.push(...r.compareReport(result, stage, args.againstAe ? '' : notTheDesign(doc, args.frame)));
  return { result, items, ...(scaled ? { scaled } : {}) };
}

/**
 * The end of a failed compare's message when keys of the main comp are not at rest on the frame: a Figma frame with an entrance shows the
 * design at its end, so frame 0 is not the design and a right build fails there. A track that reads one thing here and another on the
 * last frame says so, and only those: a key at this frame that goes nowhere moves nothing. It says "may" (L-60): an exit has these keys too,
 * and there frame 0 is the design, and keys alone cannot tell the two apart. A layer that is switched off and that nothing reads draws nothing.
 */
export function notTheDesign(doc: AeirProject, frame: number): string {
  const comp = doc.comps[0];
  if (comp === undefined) return '';
  const last = comp.durationFrames - 1;
  if (frame >= last) return '';
  const moving: string[] = [];
  for (const layer of comp.layers) {
    if (layer.ae.enabled === false && !comp.layers.some((l) => l.parent === layer.id || l.matte?.source === layer.id)) continue;
    walkTracks(layer, (track, pointer) => {
      if (track.keys.length < 2 || !isNumeric(track.keys[0]?.v)) return;
      const numeric = track as unknown as Parameters<typeof sampleTrack>[0];
      const [here, end] = [sampleTrack(numeric, frame, comp.fps), sampleTrack(numeric, last, comp.fps)].map((v) => [v].flat());
      if (here?.every((v, i) => Math.abs(v - (end?.[i] as number)) <= 1e-3) === false) moving.push(`"${oneLine(layer.figmaName ?? layer.name)}" ${oneLine(pointer.slice(1))}`);
    });
  }
  if (moving.length === 0) return '';
  const more = moving.length > 3 ? `, and ${moving.length - 3} more` : '';
  return `. The document holds keys that are not at rest on frame ${frame} (${moving.slice(0, 3).join(', ')}${more}), so this frame may not be the design. A Figma frame with an entrance shows the design at its end: compare with --compare-frame last`;
}

function isNumeric(v: unknown): boolean {
  return typeof v === 'number' || (Array.isArray(v) && v.every((x) => typeof x === 'number'));
}

/** The frame --compare-frame names (0 by default; 'last' is the comp's last frame). */
export function compareFrameOf(cmp: CompareFlags, lottie: LottieDoc): number {
  if (cmp.compareFrame === 'last') return Math.max(0, Math.round(lottie.op - lottie.ip) - 1);
  return cmp.compareFrame ?? 0;
}

/** What compareRects needs from a prepared render: the substituted faces and the projection's report. */
export type RectSources = Pick<Prepared, 'substituted'> & { report?: readonly ReportItem[]; maskLayers?: ReadonlyMap<string, string> };

/**
 * Layer ids the preview cannot show (BACKEND_CANNOT_SHOW items name them in data.layer or data.irLayer, or in `at`), with
 * the feature and the item level: 'loss' (the cell is no: the preview does not draw it) or 'warn' (partial or
 * unmeasured: drawn, maybe differently).
 */
export function cannotShowIds(items: readonly ReportItem[] | undefined): Map<string, { feature: string; level: string }> {
  const out = new Map<string, { feature: string; level: string }>();
  for (const i of items ?? []) {
    if (i.code !== 'BACKEND_CANNOT_SHOW') continue;
    const d = (i.data ?? {}) as { layer?: unknown; irLayer?: unknown; feature?: unknown; layers?: unknown };
    const ids: string[] = [];
    const idOk = (v: unknown): v is string => typeof v === 'string' && /^(fig|cl|svg|lt|ae):/.test(v);
    if (idOk(d.irLayer)) ids.push(d.irLayer);
    else if (idOk(d.layer)) ids.push(d.layer);
    else if (idOk(i.at)) ids.push(i.at);
    else if (Array.isArray(d.layers)) ids.push(...d.layers.filter(idOk));
    for (const id of ids) {
      const prev = out.get(id);
      // a 'loss' row for the layer wins over a 'warn' one (masked, not merely ungated)
      if (!prev || (prev.level !== 'loss' && i.level === 'loss')) out.set(id, { feature: typeof d.feature === 'string' ? d.feature : 'feature', level: i.level });
    }
  }
  return out;
}

export interface CompareRects {
  /** Main-comp layers for the per-layer diff ratio (12.7); gate false: measured, not gated. */
  layers: { id: string; rect: Rect; gate?: boolean }[];
  /** The ignoreMask sources: substituted text, BACKEND_CANNOT_SHOW layers (owned pixels only), --ignore. */
  masked: { rect: Rect; code: string; layer?: string; holes?: Rect[] }[];
  /** Every drawn leaf layer, nested ones mapped into the main comp, for the geometric check (text scored apart, against its fills). */
  leaves: { id: string; rect: Rect; text: boolean; gate?: boolean; gateNote?: string; fills?: [number, number, number][]; fontDelta?: number; justify?: number; em?: number }[];
}

/**
 * Layer rects (comp pixels) at frame `at` for the per-layer scan, the leaf rects for the geometric check and the masked
 * rects. Nested layers (clip, isolation and component precomps hold most Figma layers) are mapped through the precomp
 * layer chain into the main comp, each transform sampled at `at`, the same way for leaves and masks.
 *
 * Masks cover only what a flagged layer owns: a background blur's node region minus the leaves drawn above it, the
 * ring a layer style paints, a collapsed text run's own text. A BACKEND_CANNOT_SHOW item at warn (the backend draws the
 * feature, maybe differently) is not masked: the layer is measured and not gated. Reference plates are a guide drawn by
 * neither image, so they are neither masked nor scored (masking a full-frame plate would mask the whole compare).
 */
export async function compareRects(doc: AeirProject, prepared: RectSources | null, ignore?: Rect, at = 0): Promise<CompareRects> {
  return compareRectsWith(await import('../shared/index.ts'), doc, prepared, ignore, at);
}

/** compareRects() with src/shared already loaded. */
export function compareRectsWith(shared: typeof import('../shared/index.ts'), doc: AeirProject, prepared: RectSources | null, ignore?: Rect, at = 0): CompareRects {
  const comp = doc.comps[0];
  const layers: CompareRects['layers'] = [];
  const masked: CompareRects['masked'] = [];
  const leaves: CompareRects['leaves'] = [];
  const cannot = cannotShowIds(prepared?.report);
  const finite = (r: Rect): boolean => [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
  const rectOf = new Map<string, Rect>();
  const deferred: { id: string; of: string; rect: Rect; holes: Rect[] }[] = [];
  const seeThroughIds = new Set<string>();
  if (comp) {
    const visit = (compId: string, outer: (p: Vec2) => Vec2, depth: number, frame: number): void => {
      const c = doc.comps.find((x) => x.id === compId);
      if (!c || depth > 16) return;
      const fps = c.fps > 0 ? c.fps : 30;
      // leaves drawn so far in this comp's subtree are above every later layer of the comp (index 1 is the top)
      const leafStart = leaves.length;
      for (const layer of c.layers) {
        if (!layer.ae.enabled || !activeAt(layer, frame)) continue;
        if (layer.role === 'matte' || layer.role === 'reference' || layer.ae.guide) continue;
        const text = layer.kind === 'text' ? textAtFrame(layer, frame, fps, c.layers) : null;
        const blur = leafAtFrame(layer, frame, c.layers);
        let rect: Rect;
        try {
          const r = shared.bounds(doc, c.id, layer.id, { space: 'comp', effects: true, at: frame });
          if (depth === 0) rect = r;
          else {
            const corners: Vec2[] = ([[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]] as Vec2[]).map((q) => outer(q));
            const xs = corners.map((q) => q[0]);
            const ys = corners.map((q) => q[1]);
            rect = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
          }
        } catch {
          rect = { x: NaN, y: NaN, width: 0, height: 0 };
        }
        if (text) rect = growRect(rect, text.growX, text.growY);
        const ok = finite(rect);
        const flag = cannot.get(layer.id);
        const ungated = (flag !== undefined && flag.level !== 'loss') || !blur.gate;
        if (ok && depth === 0) layers.push({ id: layer.id, rect, ...(ungated ? { gate: false } : {}) });
        // a substituted face sets other glyphs than the reference's, past the line box too (overshoot, a wider fallback):
        // the mask is the text's rect grown by 2 px, the margin D1 measures text in
        const grownText = { x: rect.x - 2, y: rect.y - 2, width: rect.width + 4, height: rect.height + 4 };
        if (ok && prepared && usesSubstituted(layer, prepared.substituted)) masked.push({ rect: grownText, code: 'FONT_SUBSTITUTED', layer: layer.id });
        if (ok) rectOf.set(layer.id, rect);
        if (ok && flag && flag.level === 'loss') {
          // a see-through leaf above the blur (a glass panel's translucent fill) shows the blurred backdrop, which the
          // preview cannot draw, so it is masked with the region rather than kept scored
          const above = leaves.slice(leafStart).filter((l) => !seeThroughIds.has(l.id)).map((l) => l.rect);
          if (layer.role === 'bgblur' && layer.helperOf !== undefined) {
            // a background-blur plate is larger than the region it blurs (it samples the backdrop past the node); the
            // region the preview cannot show is its node's, less the layers drawn above the blur, which stay scored
            deferred.push({ id: layer.id, of: layer.helperOf, rect, holes: above });
          } else if (flag.feature === 'layer-styles' && (layer as { styles?: LayerStyle[] }).styles?.length) {
            const reach = Math.max(1, ...((layer as { styles: LayerStyle[] }).styles.map((st) => ('distance' in st ? st.distance + st.size : 8))));
            const grown = { x: rect.x - reach, y: rect.y - reach, width: rect.width + 2 * reach, height: rect.height + 2 * reach };
            const inner = { x: rect.x + reach, y: rect.y + reach, width: rect.width - 2 * reach, height: rect.height - 2 * reach };
            masked.push({ rect: grown, code: 'BACKEND_CANNOT_SHOW', layer: layer.id, ...(finite(inner) ? { holes: [inner] } : {}) });
          } else masked.push({ rect, code: 'BACKEND_CANNOT_SHOW', layer: layer.id });
        }
        const extra = prepared?.maskLayers?.get(layer.id);
        if (ok && extra && !masked.some((m) => m.layer === layer.id && m.code === extra)) masked.push({ rect: extra === 'FONT_SUBSTITUTED' && layer.kind === 'text' ? grownText : rect, code: extra, layer: layer.id });
        if (layer.kind === 'precomp') {
          let own: Mat;
          try {
            own = matOf(shared.layerMatrix(layer, frame, fps));
          } catch {
            continue;
          }
          visit(layer.comp, (q) => outer(shared.toComp(doc, c.id, layer.id, applyMat(own, q), frame)), depth + 1, nestedFrame(layer, frame, fps));
          continue;
        }
        if (ok && layer.kind !== 'adjustment' && layer.kind !== 'null') {
          const fills = text?.fills ?? [];
          const font = layer.kind === 'text' ? fontPrediction(layer) : null;
          const em = text?.em ?? null;
          leaves.push({ id: layer.id, rect, text: layer.kind === 'text', ...(ungated ? { gate: false } : {}), ...(blur.note ? { gateNote: blur.note } : {}), ...(fills.length ? { fills } : {}), ...(font ?? {}), ...(em ? { em } : {}) });
          // a text leaf is see-through between its glyphs (the backdrop shows there; D1 scores only glyph pixels as text)
          if (layer.kind === 'text' || seeThrough(layer)) seeThroughIds.add(layer.id);
        }
      }
    };
    visit(comp.id, (q) => q, 0, at);
    for (const d of deferred) {
      const region = rectOf.get(d.of) ?? d.rect;
      const holes = d.holes.filter((h) => h.x < region.x + region.width && h.x + h.width > region.x && h.y < region.y + region.height && h.y + h.height > region.y);
      masked.push({ rect: region, code: 'BACKEND_CANNOT_SHOW', layer: d.id, ...(holes.length ? { holes } : {}) });
    }
  }
  if (ignore) masked.push({ rect: ignore, code: 'COMPARE_IGNORED' });
  return { layers, masked, leaves };
}

/**
 * The compare leaves with no R3 prediction: the delta is the installed face against Figma's, so it means nothing between
 * two renders of the installed face (AE against the preview).
 */
export function withoutPrediction(leaves: CompareRects['leaves']): CompareRects['leaves'] {
  return leaves.map(({ fontDelta: _delta, justify: _justify, ...leaf }) => leaf);
}

/**
 * The importer's FONT_METRICS_DIFFER prediction of a text layer (decision R3): the signed ink-width delta in comp px and the
 * justification it grows away from, from TextPlacement.predicted.fontWidthDeltaPx and the static document (or its first
 * key); null without a prediction, so the D1 bbox gate stays strict.
 */
export function fontPrediction(layer: AeirProject['comps'][number]['layers'][number]): { fontDelta: number; justify: number } | null {
  if (layer.kind !== 'text') return null;
  const d = layer.place?.predicted.fontWidthDeltaPx;
  if (typeof d !== 'number' || !Number.isFinite(d) || d === 0) return null;
  // the edges are comp-axis edges: a rotated (or keyed-rotation) text layer keeps the strict gate
  const rot = layer.transform.rotation as { k?: unknown };
  if (!('k' in rot) || rot.k !== 0) return null;
  const raw = layer.doc as unknown as { k?: unknown; keys?: { v?: unknown }[] };
  const doc = (raw && 'k' in raw ? raw.k : raw?.keys?.[0]?.v) as { justification?: number } | undefined;
  return { fontDelta: d, justify: typeof doc?.justification === 'number' ? doc.justification : 0 };
}

type Vec2 = [number, number];
type Mat = [number, number, number, number, number, number];

/** A static number of an Animated value, or null when it is keyed. */
function staticNumber(a: unknown): number | null {
  const k = (a as { k?: unknown } | undefined)?.k;
  return typeof k === 'number' ? k : null;
}

/**
 * A shape layer that never covers what is below it: its layer opacity, or every fill and stroke it paints, is static and
 * under 100%. The backdrop shows through such a layer everywhere (a glass panel over a background blur).
 */
export function seeThrough(layer: AeirProject['comps'][number]['layers'][number]): boolean {
  const opacity = staticNumber((layer as { opacity?: unknown }).opacity);
  if (opacity !== null && opacity < 100) return true;
  if (layer.kind !== 'shape') return false;
  const paints: number[] = [];
  let keyed = false;
  const walk = (items: readonly unknown[]): void => {
    for (const it of items) {
      const item = it as { kind?: string; items?: unknown[]; opacity?: unknown };
      if (item.kind === 'group' && Array.isArray(item.items)) walk(item.items);
      else if (item.kind === 'fill' || item.kind === 'stroke' || item.kind === 'gradientFill' || item.kind === 'gradientStroke') {
        const o = staticNumber(item.opacity);
        if (o === null) keyed = true;
        else paints.push(o);
      }
    }
  };
  walk((layer as { contents?: unknown[] }).contents ?? []);
  return !keyed && paints.length > 0 && paints.every((o) => o < 100);
}

function applyMat(m: Mat, p: Vec2): Vec2 {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

/** shared's 2x3 row matrix as [a, b, c, d, e, f]. */
function matOf(m: [[number, number, number], [number, number, number]] | number[][]): Mat {
  const r0 = m[0] as number[];
  const r1 = m[1] as number[];
  return [r0[0] as number, r1[0] as number, r0[1] as number, r1[1] as number, r0[2] as number, r1[2] as number];
}

function usesSubstituted(layer: AeirProject['comps'][number]['layers'][number], substituted: ReadonlySet<string>): boolean {
  if (layer.kind !== 'text') return false;
  const a = layer.doc as { k?: { font?: string; runs?: { font?: string }[] }; keys?: { v?: { font?: string; runs?: { font?: string }[] } }[] };
  const docs = a.k ? [a.k] : (a.keys ?? []).map((k) => k.v);
  const ids = docs.flatMap((td) => (td ? [td.font, ...(td.runs ?? []).map((run) => run.font)] : []));
  return ids.some((id) => typeof id === 'string' && substituted.has(id));
}

function readPng(ctx: CommandContext, file: string): Uint8Array {
  try {
    return new Uint8Array(readFileSync(file));
  } catch (err) {
    throw new CliError(CLI_CODES.inputUnreadable, `cannot read ${display(file, ctx.io.cwd)}: ${(err as Error).message}`);
  }
}

/** Width and height from a PNG's IHDR, or null when the bytes are not a PNG. */
function pngSize(bytes: Uint8Array): { w: number; h: number } | null {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { w: dv.getUint32(16), h: dv.getUint32(20) };
}

/**
 * Section 8: a reference whose size is an integer multiple (2 or more) of the comp size is compared against a re-render
 * at that multiple, never a resample. Returns the multiple, or 1 when the sizes match or are not such a multiple (the
 * compare then reports COMPARE_SIZE_MISMATCH, or resamples under --resample).
 */
export function referenceMultiple(ref: Uint8Array, compW: number, compH: number): number {
  const size = pngSize(ref);
  if (!size || compW <= 0 || compH <= 0) return 1;
  const k = size.w / compW;
  return Number.isInteger(k) && k >= 2 && k <= 8 && size.h === compH * k ? k : 1;
}

/** One frame rendered again at `scale` (on the chosen backend) for a compare against a larger reference. */
async function renderAtScale(r: RenderModule, prepared: Prepared, scale: number, backend: BackendPref = 'auto', frame = 0): Promise<{ png: Uint8Array | undefined; items: ReportItem[] }> {
  const stream = r.renderFrames(prepared.lottie, { frames: [frame], scale, fonts: prepared.fonts, assets: prepared.assets, backend, fidelity: prepared.fidelity });
  const frames = await r.collectFrames(stream);
  return { png: frames.find((f) => f.frame === frame)?.png, items: [...stream.report] };
}

/** The rows of fidelity.md: what the sheet header counts, so the header and the file never disagree. */
export function fidelityRows(losses: readonly ReportItem[], projection: readonly ReportItem[], backend?: string): ReportItem[] {
  // non-info projection items, plus every preview line-break item (a widened preview box is worth knowing about); a break only one
  // engine makes is a row on that engine
  const here = (i: ReportItem): boolean => {
    const only = (i.data as { engine?: string } | undefined)?.engine;
    return only === undefined || only === backend;
  };
  return [...losses, ...projection.filter((i) => (i.level !== 'info' || i.code === 'TEXT_REFLOW_RISK') && here(i))];
}

function clipItem(clip: CompClip, stage: string): ReportItem {
  const { comp, layer } = clip;
  const frames = clip.from === clip.to ? `frame ${clip.from}` : `frames ${clip.from} to ${clip.to}`;
  // a precomp layer has no tracking to key, and tracking is px per gap at any size, which is how a word runs out of a frame
  const tracked = layer.kind === 'text' && layer.animators.some((a) => a.props.tracking !== undefined);
  const way = tracked ? 'lower the tracking (it adds px between characters, section 7.2), or widen the frame' : 'keep the move inside, or key the precomp layer instead of what is in it';
  return item('warn', 'MOTION_CLIPPED_BY_COMP', stage, `"${layer.figmaName ?? layer.name}" goes ${Math.round(clip.by * 10) / 10} px past the edge of comp ${comp.name} (${comp.width}x${comp.height}) on ${frames}, and a comp cuts what leaves it, in After Effects as in this preview: ${way}`, { at: `${comp.id}/${layer.id}`, data: { comp: comp.id, layer: layer.id, from: clip.from, to: clip.to, by: clip.by } });
}

function fidelityMd(name: string, backend: string, reason: string, rows: readonly ReportItem[], clips: readonly ReportItem[] = []): string {
  const lines = [`# Preview fidelity: ${oneLine(name)}`, '', `Backend: ${backend} (${reason}). What this preview cannot show or shows differently from After Effects; the full support matrix is docs/fidelity.md.`, ''];
  if (rows.length === 0) lines.push('Nothing in this scene is outside what the backend shows.', '');
  else {
    lines.push('| Level | Code | At | Message |', '|---|---|---|---|');
    for (const i of rows) lines.push(`| ${i.level} | ${mdCode(i.code)} | ${i.at ? mdCode(i.at) : ''} | ${mdCell(i.message)} |`);
    lines.push('');
  }
  if (clips.length > 0) {
    lines.push('## Cut by a comp edge', '', 'Not a preview difference: the sheet shows what After Effects will. A clipped frame or a precomp is a window, and these keyed layers leave it.', '');
    for (const c of clips) lines.push(`- ${oneLine(c.message)}`);
    lines.push('');
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------ render

/** aeb render <ir> -o dir [--frames list|--every n] [--sheet] [--gif] [--mp4] [--compare png ...] [--backend ...]. */
export async function runRender(ctx: CommandContext): Promise<CommandResult> {
  const r = (await import('../render/index.ts')) as RenderModule;
  const stage = ctx.spec.stage;
  const irFile = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(irFile, stage);
  const backend = backendFlag(ctx);
  const cmp = compareFlags(ctx);
  const outDir = resolvePath(ctx, str(ctx, 'out') ?? 'preview');
  const framesArg = str(ctx, 'frames');
  const everyArg = str(ctx, 'every');
  if (framesArg !== undefined && everyArg !== undefined) throw new CliError(CLI_CODES.usage, '--frames and --every both choose the frames: pass one');
  const compareArg = str(ctx, 'compare');
  const items: ReportItem[] = [];
  const degraded: string[] = [];
  if (flag(ctx, 'tint-substituted')) {
    items.push(item('warn', 'FLAG_NOT_SUPPORTED', stage, '--tint-substituted: tinting substituted glyphs is not implemented by src/render in this build; FONT_SUBSTITUTED and the contact-sheet header name the affected layers; the flag changed nothing', { data: { flag: 'tint-substituted' } }));
  }

  const prepared = await prepare(doc, irFile, ctx.io.cwd, { glyphs: !flag(ctx, 'no-glyphs'), stage });
  items.push(...prepared.report);
  const lottie = prepared.lottie;
  let frames: number[];
  if (framesArg !== undefined) frames = frameList(framesArg);
  else if (everyArg !== undefined) {
    const n = Number(everyArg);
    if (!Number.isInteger(n) || n < 1) throw new CliError(CLI_CODES.usage, `--every expects a positive integer, got ${JSON.stringify(everyArg)}`);
    // the last frame too, or --every 5 on 60 frames stops at 55 and a sheet never shows where an entrance lands
    frames = r.sampleFrames(lottie, { every: n, last: true });
  } else if (flag(ctx, 'sheet')) frames = r.sampleFrames(lottie, { count: 16 });
  else frames = flag(ctx, 'gif') || flag(ctx, 'mp4') ? r.sampleFrames(lottie, { fps: 10 }) : [0];
  if (compareArg !== undefined && !frames.includes(compareFrameOf(cmp, lottie))) frames = [compareFrameOf(cmp, lottie), ...frames];
  const total = Math.max(1, Math.round(lottie.op - lottie.ip));
  const outside = frames.filter((f) => f >= total);
  if (outside.length > 0) items.push(item('warn', 'RENDER_FRAME_OUTSIDE', stage, `frame(s) ${outside.join(', ')} lie past the comp's last frame ${total - 1}; they render the held last state`, { data: { frames: outside, duration: total } }));

  const stream = r.renderFrames(lottie, { frames, scale: 1, fonts: prepared.fonts, assets: prepared.assets, backend, fidelity: prepared.fidelity });
  let rendered: { frame: number; png: Uint8Array }[];
  try {
    rendered = await r.collectFrames(stream);
  } catch (err) {
    items.push(...stream.report, renderErrorItem(r, err, stage));
    return { items, payload: null, text: oneLine((err as Error).message), reportDir: outDir, document: { file: irFile }, reached: [stage], exitCode: 1 };
  }
  items.push(...stream.report);
  mkdirSync(path.join(outDir, 'frames'), { recursive: true });
  for (const f of rendered) writeFileSync(path.join(outDir, 'frames', frameFile(f.frame)), f.png);
  const manifest = r.renderManifest(stream, lottie, frames, 1);
  // section 8: the manifest records the substituted fonts (FONT_SUBSTITUTED, from the font plan before the render) and
  // the chosen backend's support cells for the features this scene uses
  manifest.report = [...manifest.report, ...prepared.report.filter((i) => i.code === 'FONT_SUBSTITUTED' && !manifest.report.includes(i))];
  try {
    const lm = await import('../lottie/index.ts');
    const tbl = lm.loadFidelityTable();
    const be = (stream.choice?.backend ?? 'canvaskit') as 'canvaskit' | 'skottie-native' | 'browser';
    const used = new Set(lm.scanFeatures(lottie as never).map((o) => o.detect));
    const cells: Record<string, string> = {};
    for (const f of tbl.features) if (used.has(f.detect)) cells[f.id] = f.support[be]?.level ?? 'unmeasured';
    manifest.support = { table: `docs/fidelity.json v${tbl.version} (${tbl.updated})`, backend: be, cells };
  } catch {
    // the table is informative; a scene the scanner cannot read keeps the manifest without it
  }
  writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const choice = stream.choice ?? { backend: 'canvaskit', reason: 'no frames rendered', losses: [] };
  items.push(...choice.losses.filter((l) => !items.includes(l)));
  const fidelity = fidelityRows(choice.losses, prepared.report, choice.backend);
  const clips = clippedByComp(doc).map((c) => clipItem(c, stage));
  items.push(...clips);
  writeFileSync(path.join(outDir, 'fidelity.md'), fidelityMd(doc.meta.name, choice.backend, choice.reason, fidelity, clips));
  const written: string[] = [path.join(outDir, 'frames'), path.join(outDir, 'manifest.json'), path.join(outDir, 'fidelity.md')];

  if (flag(ctx, 'keep-lottie')) {
    const f = path.join(outDir, `${path.basename(irFile).replace(/\.aeir\.json$|\.json$/i, '')}.lottie.json`);
    writeFileSync(f, JSON.stringify(lottie) + '\n');
    written.push(f);
  }
  if (flag(ctx, 'sheet')) {
    const plan = r.planFonts(lottie, prepared.fonts, stage);
    // a face the font plan serves "exactly" may itself be the vendored stand-in for a missing font (the CLI hands the
    // fallback bytes under the missing face's name), so the substituted IR text layers count too (section 8)
    const substitutedText = doc.comps.flatMap((c) => c.layers).filter((l) => usesSubstituted(l, prepared.substituted)).length;
    const n = Math.max(plan.fallbackTextLayers, substitutedText);
    const s = r.sheet(rendered, { fps: lottie.fr, title: doc.meta.name, backend: choice.backend, fidelityCount: fidelity.length, fallbackTextLayers: n });
    const f = path.join(outDir, 'contact.png');
    writeFileSync(f, s.png);
    written.push(f);
    manifest.sheet = { fallbackTextLayers: n, fidelity: fidelity.length, header: n > 0 ? `${n} text layer${n === 1 ? '' : 's'} in fallback font` : '' };
    writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  }
  if (flag(ctx, 'gif')) {
    const f = path.join(outDir, 'motion.gif');
    writeFileSync(f, r.gif(rendered, { compFps: lottie.fr }));
    written.push(f);
  }
  if (flag(ctx, 'mp4')) {
    const m = await r.mp4(rendered, { out: path.join(outDir, 'motion.mp4'), fps: lottie.fr });
    items.push(...m.report.map((i) => ({ ...i, stage })));
    if (m.written && m.path) written.push(m.path);
    else degraded.push('mp4 (no ffmpeg or h264-mp4-encoder)');
  }

  let compareResult: CompareResult | undefined;
  if (compareArg !== undefined) {
    const refFile = resolvePath(ctx, compareArg);
    const ref = readPng(ctx, refFile);
    const cf = compareFrameOf(cmp, lottie);
    try {
      const got = await compareReference(r, { doc, prepared, ref, frame: cf, cand1x: rendered.find((f) => f.frame === cf)?.png, cmp, outDir, stage, backend, losses: choice.losses });
      items.push(...got.items.filter((i) => !items.some((j) => j.code === i.code && j.message === i.message)));
      if (got.scaled) writeFileSync(path.join(outDir, `compare-frame-${String(cf).padStart(4, '0')}@${got.result?.scale ?? 1}x.png`), got.scaled);
      if (got.result) {
        compareResult = got.result;
        written.push(path.join(outDir, 'compare.json'), path.join(outDir, 'diff.png'));
      }
    } catch (err) {
      items.push(renderErrorItem(r, err, stage));
    }
  }

  const rel = (p: string): string => display(p, ctx.io.cwd);
  const lines = [`${rendered.length} frame(s) on ${choice.backend} (${choice.reason}) into ${rel(path.join(outDir, 'frames'))}`];
  for (const w of written.slice(1)) lines.push(`wrote ${rel(w)}`);
  if (compareResult) lines.push(`compare frame ${compareFrameOf(cmp, lottie)}: ${compareResult.pass ? 'pass' : 'FAIL'} (window ${compareResult.windowDiff}/${compareResult.maxWindowDiff}, global ${compareResult.global}, ${compareResult.checked?.layers ?? 0} of ${compareResult.layers.length} layers and ${compareResult.checked?.leaves ?? 0} of ${(compareResult.geometry ?? []).length} leaves checked${textSummary(compareResult)}, worst ${compareResult.worst.slice(0, 3).join(', ') || 'none'})`);
  if (compareResult && !compareResult.pass) {
    const hint = notTheDesign(doc, compareFrameOf(cmp, lottie));
    if (hint !== '') lines.push(hint.slice(2));
  }
  if (fidelity.length > 0) lines.push(`read ${rel(path.join(outDir, 'fidelity.md'))}: ${fidelity.length} thing(s) this preview cannot show as AE does`);
  if (clips.length > 0) lines.push(`${clips.length} keyed layer(s) go past the edge of their comp, which cuts them in AE too; ${rel(path.join(outDir, 'fidelity.md'))} names them`);
  const payload: { manifest: unknown; compare?: CompareResult } = { manifest };
  if (compareResult) payload.compare = compareResult;
  return { items, payload, text: lines.join('\n'), reportDir: outDir, document: { file: irFile }, degraded };
}

// ------------------------------------------------------------------------------------------------ preview

/** aeb preview <ir> [--serve [--port n]] [--artifact file.html] [--embed-fonts]. */
export async function runPreview(ctx: CommandContext): Promise<CommandResult> {
  const r = (await import('../render/index.ts')) as RenderModule;
  const stage = ctx.spec.stage;
  const irFile = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(irFile, stage);
  const portArg = str(ctx, 'port');
  let port = 0;
  if (portArg !== undefined) {
    port = Number(portArg);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CliError(CLI_CODES.usage, `--port expects 1 to 65535, got ${JSON.stringify(portArg)}`);
    if (!flag(ctx, 'serve')) throw new CliError(CLI_CODES.usage, '--port only applies with --serve');
  }
  const prepared = await prepare(doc, irFile, ctx.io.cwd, { glyphs: true, stage });
  const items: ReportItem[] = [...prepared.report];
  const html = r.previewHtml(prepared.lottie, { title: doc.meta.name, assets: prepared.assets, ...(flag(ctx, 'embed-fonts') ? { fonts: prepared.fonts } : {}) });
  const dir = path.join(ctx.io.cwd, 'preview');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'preview.html');
  writeFileSync(file, html);
  const rel = (p: string): string => display(p, ctx.io.cwd);
  const lines = [`wrote ${rel(file)} (${(html.length / 1024).toFixed(0)} KB)`];
  const artifact = str(ctx, 'artifact');
  let artifactFile: string | undefined;
  if (artifact !== undefined) {
    artifactFile = resolvePath(ctx, artifact);
    mkdirSync(path.dirname(artifactFile), { recursive: true });
    writeFileSync(artifactFile, html);
    lines.push(`wrote ${rel(artifactFile)} (single file)`);
  }
  let url = pathToFileURL(file).href;
  if (flag(ctx, 'serve')) {
    const served = await r.serve(dir, port);
    url = `${served.url.replace(/\/$/, '')}/preview.html`;
    lines.push(`serving ${url} on 127.0.0.1 (Ctrl-C to stop)`);
    if (ctx.io.env.AEB_SERVE_ONCE === '1') await served.close();
  }
  if (!flag(ctx, 'embed-fonts') && doc.fonts.length > 0) items.push(item('info', 'PREVIEW_FONTS_NOT_EMBEDDED', stage, `text draws from chars[] outlines; the ${doc.fonts.length} font file(s) were not embedded (--embed-fonts embeds them for text the outlines do not cover)`));
  return { items, payload: { url, file, ...(artifactFile ? { artifact: artifactFile } : {}) }, text: lines.join('\n'), reportDir: dir, document: { file: irFile } };
}

// ------------------------------------------------------------------------------------------------ verify

/** Renders the given frames of a document (used by verify). */
async function renderSome(r: RenderModule, prepared: Prepared, frames: number[], stage: string, backend: BackendPref = 'auto'): Promise<{ frames: Map<number, Uint8Array>; items: ReportItem[]; losses: readonly ReportItem[] }> {
  const stream = r.renderFrames(prepared.lottie, { frames, scale: 1, fonts: prepared.fonts, assets: prepared.assets, backend, fidelity: prepared.fidelity });
  const out = new Map<number, Uint8Array>();
  try {
    for (const f of await r.collectFrames(stream)) out.set(f.frame, f.png);
    return { frames: out, items: [...stream.report], losses: stream.choice?.losses ?? [] };
  } catch (err) {
    return { frames: out, items: [...stream.report, renderErrorItem(r, err, stage)], losses: stream.choice?.losses ?? [] };
  }
}

/** What the terminal says under a FAIL line, as aeb render does: where the two images differ, and the end of COMPARE_FAILED's message when it has one. */
function underFail(ctx: CommandContext, dir: string, hint: string): string[] {
  return [`read ${display(path.join(dir, 'diff.png'), ctx.io.cwd)}: it shows where the images differ`, ...(hint === '' ? [] : [hint.slice(2)])];
}

/**
 * aeb verify <ir> --against figma <png> [--candidate <AE frame.png>] | ae <frames-dir> [compare flags] [-o dir].
 * --candidate compares an After Effects evidence frame with the Figma export (the AE-to-Figma link: no preview in
 * between, so nothing the preview cannot show is masked). Several frames write frame-<n>/compare.json, one
 * CompareResult each, plus compare-index.json. Exit status 1 when any compare fails its gates (COMPARE_FAILED).
 */
export async function runVerify(ctx: CommandContext): Promise<CommandResult> {
  const r = (await import('../render/index.ts')) as RenderModule;
  const stage = ctx.spec.stage;
  const against = str(ctx, 'against');
  if (against !== 'figma' && against !== 'ae') throw new CliError(CLI_CODES.usage, `--against expects figma <png> or ae <frames-dir>, got ${against === undefined ? 'nothing' : JSON.stringify(against)}`);
  const target = ctx.positionals[1];
  if (target === undefined) throw new CliError(CLI_CODES.usage, `--against ${against} needs the ${against === 'figma' ? 'Figma PNG' : 'AE frames folder'} as the next argument`);
  const cmp = compareFlags(ctx);
  const irFile = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(irFile, stage);
  const targetPath = resolvePath(ctx, target);
  if (!existsSync(targetPath)) throw new CliError(CLI_CODES.inputUnreadable, `${display(targetPath, ctx.io.cwd)} does not exist`);
  const outDir = resolvePath(ctx, str(ctx, 'out') ?? 'verify');
  // reference frames: the Figma PNG at frame 0, or every frame-<n>.png an AE run saved
  const refs: { frame: number; file: string }[] = [];
  const backend = backendFlag(ctx);
  const prepared = await prepare(doc, irFile, ctx.io.cwd, { glyphs: true, stage });
  const candidateArg = str(ctx, 'candidate');
  if (candidateArg !== undefined && against !== 'figma') throw new CliError(CLI_CODES.usage, '--candidate applies to --against figma (an AE frame compared with the Figma export)');
  if (against === 'figma') {
    if (statSync(targetPath).isDirectory()) throw new CliError(CLI_CODES.usage, '--against figma takes a PNG file');
    let frame = compareFrameOf(cmp, prepared.lottie);
    if (candidateArg !== undefined) {
      const candFile = resolvePath(ctx, candidateArg);
      const m = /frame-(\d+)\.png$/i.exec(candFile);
      if (cmp.compareFrame === undefined && m) frame = Number(m[1]);
      const items: ReportItem[] = prepared.report.filter((i) => i.code === 'FONT_SUBSTITUTED');
      let res: CompareResult | null = null;
      try {
        const got = await compareReference(r, { doc, prepared, ref: readPng(ctx, targetPath), frame, cand1x: readPng(ctx, candFile), cmp, outDir, stage, backend, losses: [], aeFrame: true });
        items.push(...got.items);
        res = got.result;
      } catch (err) {
        items.push(renderErrorItem(r, err, stage));
      }
      mkdirSync(outDir, { recursive: true });
      if (res === null) return { items, payload: null, text: 'nothing was compared', reportDir: outDir, document: { file: irFile }, exitCode: 1 };
      const lines = [`AE frame ${frame} against Figma: ${res.pass ? 'pass' : 'FAIL'} (window ${res.windowDiff}/${res.maxWindowDiff}, ${res.layers.filter((l) => l.pass === false).length} failing layer(s), ${res.checked?.layers ?? 0} of ${res.layers.length} layers and ${res.checked?.leaves ?? 0} of ${(res.geometry ?? []).length} leaves checked${textSummary(res)})`];
      if (!res.pass) lines.push(...underFail(ctx, outDir, notTheDesign(doc, frame)));
      return { items, payload: res, text: lines.join('\n'), reportDir: outDir, document: { file: irFile } };
    }
    refs.push({ frame, file: targetPath });
  } else {
    if (!statSync(targetPath).isDirectory()) throw new CliError(CLI_CODES.usage, '--against ae takes the EVIDENCE folder holding frame-<n>.png');
    for (const f of readdirSync(targetPath)) {
      const m = /^frame-(\d+)\.png$/i.exec(f);
      if (m) refs.push({ frame: Number(m[1]), file: path.join(targetPath, f) });
    }
    refs.sort((a, b) => a.frame - b.frame);
    if (refs.length === 0) throw new CliError(CLI_CODES.inputUnreadable, `${display(targetPath, ctx.io.cwd)} holds no frame-<n>.png`);
  }
  const items: ReportItem[] = [...prepared.report];
  const rendered = await renderSome(r, prepared, refs.map((x) => x.frame), stage, backend);
  items.push(...rendered.items);
  const results: { frame: number; result: CompareResult }[] = [];
  for (const ref of refs) {
    const cand = rendered.frames.get(ref.frame);
    if (!cand) continue;
    const dir = refs.length === 1 ? outDir : path.join(outDir, `frame-${ref.frame}`);
    const refPng = readPng(ctx, ref.file);
    try {
      // a Figma export at 2x (or any integer multiple, or covering the frame's render bounds) is compared against a
      // re-render at that multiple (section 8); AE frames are comp-sized
      const got = await compareReference(r, { doc, prepared, ref: refPng, frame: ref.frame, cand1x: cand, cmp, outDir: dir, stage, backend, losses: rendered.losses, ...(against === 'ae' ? { againstAe: true } : {}) });
      items.push(...got.items.filter((i) => !items.some((j) => j.code === i.code && j.message === i.message)).map((i) => (refs.length === 1 ? i : { ...i, message: `frame ${ref.frame}: ${i.message}` })));
      if (got.result) results.push({ frame: ref.frame, result: got.result });
    } catch (err) {
      items.push(renderErrorItem(r, err, stage));
    }
  }
  mkdirSync(outDir, { recursive: true });
  if (results.length === 0) return { items, payload: null, text: 'nothing was compared', reportDir: outDir, document: { file: irFile }, exitCode: 1 };
  // section 8: compare.json is exactly one CompareResult, so several frames get one folder each (written by compare)
  // and the index has its own name, with paths relative to it
  if (refs.length > 1) writeFileSync(path.join(outDir, 'compare-index.json'), JSON.stringify({ frames: results.map((x) => ({ frame: x.frame, pass: x.result.pass, compare: `frame-${x.frame}/compare.json` })) }, null, 2) + '\n');
  const lines = results.flatMap(({ frame, result }) => [
    `frame ${frame}: ${result.pass ? 'pass' : 'FAIL'} (window ${result.windowDiff}/${result.maxWindowDiff}, ${result.layers.filter((l) => l.pass === false).length} failing layer(s), ${result.checked?.layers ?? 0} of ${result.layers.length} layers and ${result.checked?.leaves ?? 0} of ${(result.geometry ?? []).length} leaves checked${textSummary(result)}${result.worst.length ? `, worst ${result.worst.slice(0, 3).join(', ')}` : ''})`,
    ...(result.pass ? [] : underFail(ctx, refs.length === 1 ? outDir : path.join(outDir, `frame-${frame}`), against === 'ae' ? '' : notTheDesign(doc, frame))),
  ]);
  const payload = results.length === 1 && refs.length === 1 ? (results[0] as { result: CompareResult }).result : { frames: results };
  return { items, payload, text: lines.join('\n'), reportDir: outDir, document: { file: irFile } };
}

// ------------------------------------------------------------------------------------------------ evidence hook

/**
 * The preview folder evidence ingest compares with: --preview, else ./preview when it holds rendered frames, else
 * preview/<bundle name without its -NN build number> (the folder the Figma workflow renders into). `--preview none`
 * skips the preview compare (the Phase 1 gate reads only the AE frame against the Figma export).
 */
export function previewDirFor(ctx: CommandContext): string | null {
  const explicit = str(ctx, 'preview');
  if (explicit === 'none') return null;
  if (explicit !== undefined) return resolvePath(ctx, explicit);
  const dflt = path.join(ctx.io.cwd, 'preview');
  if (existsSync(path.join(dflt, 'frames'))) return dflt;
  const bundle = ctx.positionals[0];
  if (typeof bundle === 'string') {
    const name = path.basename(resolvePath(ctx, bundle)).replace(/-\d{2,}$/, '');
    for (const base of [path.join(ctx.io.cwd, 'preview', name), path.join(path.dirname(path.dirname(resolvePath(ctx, bundle))), 'preview', name)]) {
      if (existsSync(path.join(base, 'frames'))) return base;
    }
  }
  return null;
}

type HookContext = { snapshot?: { doc?: AeirProject } | null; snapshotFile?: string; evidenceDir?: string; staleFrames?: number[]; run?: { layers?: Record<string, { font?: { status?: string; isSubstitute?: boolean; location?: string } }> } };

/** Layer ids whose font AE substituted (run.json is keyed by identity token aeb:<id>). */
function aeSubstituted(run: HookContext['run']): Set<string> {
  const out = new Set<string>();
  for (const [token, l] of Object.entries(run?.layers ?? {})) {
    const f = l.font;
    if (f && (f.isSubstitute || f.status === 'substitute' || f.status === 'missing')) out.add(token.replace(/^aeb:/, ''));
  }
  return out;
}

/** Two spellings of one file: slashes and case, then the real path when both are on this machine (a Windows 8.3 name, a link). */
function sameFile(a: string, b: string): boolean {
  if (path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase()) return true;
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return false;
  }
}

/**
 * The text layers whose R3 prediction is not about the face AE drew: the import read one file, run.json names another. A
 * prediction allows for that file only, so these are judged strictly (FONT_PREDICTION_STALE). A run that names no file
 * (an older bundle, AE below 24.0) binds nothing.
 */
export function stalePredictions(doc: AeirProject, run: HookContext['run'], stage: string): { ids: Set<string>; items: ReportItem[] } {
  const ids = new Set<string>();
  const items: ReportItem[] = [];
  const files = new Map(doc.fonts.map((f) => [f.id, f.resolved?.file]));
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      if (layer.kind !== 'text' || fontPrediction(layer) === null) continue;
      const raw = layer.doc as unknown as { k?: { font?: string }; keys?: { v?: { font?: string } }[] };
      const want = files.get((raw.k ?? raw.keys?.[0]?.v)?.font ?? '');
      const got = run?.layers?.[`aeb:${layer.id}`]?.font?.location;
      if (!want || !got || sameFile(want, got)) continue;
      ids.add(layer.id);
      items.push(item('warn', 'FONT_PREDICTION_STALE', stage, `layer ${layer.id}: the import predicted its width with ${want}, After Effects drew ${got}, so the compare allows nothing for it; import again on the machine that runs After Effects`, { at: layer.id, data: { predicted: want, drew: got } }));
    }
  }
  return { ids, items };
}

/**
 * The opacity check of an AE frame: inside the main comp's opaque `■ BG` (away from the rounded corners the
 * `▨ <frame> corners` Stencil Alpha layer cuts), every pixel should be opaque. Pixels with 0 < alpha < 255 there are an AE output defect the colour
 * compare cannot see over the comp background (the frame is see-through when the comp is placed over footage).
 */
export function alphaHoles(r: RenderModule, shared: typeof import('../shared/index.ts'), doc: AeirProject, png: Uint8Array, stage: string, frame: number): ReportItem[] {
  const comp = doc.comps[0];
  const bg = comp?.layers.find((l) => l.role === 'bg' && l.ae.enabled);
  if (!comp || !bg) return [];
  const op = (bg.opacity as { k?: number }).k;
  if (op !== undefined && op < 100) return [];
  let rect: Rect;
  try {
    rect = shared.bounds(doc, comp.id, bg.id, { space: 'comp', at: frame });
  } catch {
    return [];
  }
  const img = r.decodePng(png);
  if (img.width !== comp.width || img.height !== comp.height) return [];
  const corner = comp.layers.some((l) => l.origin?.figma?.cornerClip === true) ? Math.min(64, Math.floor(Math.min(rect.width, rect.height) / 2)) : 0;
  const x0 = Math.max(0, Math.ceil(rect.x) + 1);
  const y0 = Math.max(0, Math.ceil(rect.y) + 1);
  const x1 = Math.min(img.width, Math.floor(rect.x + rect.width) - 1);
  const y1 = Math.min(img.height, Math.floor(rect.y + rect.height) - 1);
  const holes: Vec2[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const inCornerX = x < x0 + corner || x >= x1 - corner;
      const inCornerY = y < y0 + corner || y >= y1 - corner;
      if (inCornerX && inCornerY) continue;
      const a = img.data[(y * img.width + x) * 4 + 3] as number;
      if (a < 255) holes.push([x, y]);
    }
  }
  if (holes.length === 0) return [];
  const rects = compareRectsWith(shared, doc, null, undefined, frame);
  const byLayer = new Map<string, number>();
  for (const [x, y] of holes) {
    // the topmost main-comp layer whose rect holds the pixel (layers[0] is the top)
    const hit = rects.layers.find((l) => x + 0.5 >= l.rect.x && x + 0.5 <= l.rect.x + l.rect.width && y + 0.5 >= l.rect.y && y + 0.5 <= l.rect.y + l.rect.height && l.id !== bg.id);
    const id = hit?.id ?? bg.id;
    byLayer.set(id, (byLayer.get(id) ?? 0) + 1);
  }
  const list = [...byLayer.entries()].sort((a, b) => b[1] - a[1]);
  let minA = 255;
  for (const [x, y] of holes) minA = Math.min(minA, img.data[(y * img.width + x) * 4 + 3] as number);
  return [
    item('warn', 'EVIDENCE_ALPHA_HOLE', stage, `frame ${frame}: ${holes.length} pixel(s) inside the opaque background are partly transparent in AE (alpha down to ${minA}); by layer: ${list.slice(0, 6).map(([id, n]) => `${id} ${n}`).join(', ')}`, {
      at: list[0]?.[0] as string,
      data: { frame, pixels: holes.length, minAlpha: minA, layers: Object.fromEntries(list) },
    }),
  ];
}

/**
 * The compareFrames hook of src/ae readEvidence. Each AE evidence frame (the reference, unmatted from the comp
 * background saveFrameToPng composited it over) is compared with the preview frame of the same number from aeb render
 * (preview/frames/frame-<nnnn>.png), and with `figma` also the chosen AE frame against the Figma export (masks: only
 * text AE substituted and --ignore). The build snapshot beside the bundle carries the IR the bundle was built from, so
 * the compare is the full 12.7 one at each frame's own time: main-comp layer rects, leaf geometry, masks for text whose
 * font AE substituted (run.json) and what the preview cannot show, the comp background, the window gate at 28 x
 * pixelScale. Without a snapshot only the global gate runs (EVIDENCE_COMPARE_GLOBAL_ONLY). Each compare writes one
 * CompareResult (compare-<n>/compare.json, verify-figma/compare.json); `results` is the index evidence ingest writes
 * to compare-index.json, with paths relative to EVIDENCE/.
 */
export async function evidenceCompareHook(
  previewDir: string | null,
  stage: string,
  opts: { figma?: { file: string; frame?: number | 'last'; cmp?: CompareFlags }; textPixels?: boolean } = {},
): Promise<(frames: { n: number; path: string }[], ctx?: HookContext) => { items: ReportItem[]; results?: unknown }> {
  const r = (await import('../render/index.ts')) as RenderModule;
  const [shared, fontsMod, lottieMod] = await Promise.all([import('../shared/index.ts'), import('../fonts/index.ts'), import('../lottie/index.ts')]);
  return (frames, hookCtx) => {
    const items: ReportItem[] = [];
    const index: { frame: number; against: 'preview' | 'figma'; pass: boolean; checked?: { layers: number; leaves: number; text?: number }; compare: string }[] = [];
    const doc = hookCtx?.snapshot?.doc && Array.isArray(hookCtx.snapshot.doc.comps) ? hookCtx.snapshot.doc : null;
    const substitutedAe = aeSubstituted(hookCtx?.run);
    let prepared: Prepared | null = null;
    let report: ReportItem[] = [];
    if (doc) {
      try {
        prepared = prepareWith({ fonts: fontsMod, lottie: lottieMod }, doc, hookCtx?.snapshotFile ?? path.join(previewDir ?? '.', 'snapshot.json'), previewDir ? path.dirname(previewDir) : process.cwd(), { glyphs: true, stage });
        report = [...prepared.report, ...prepared.fidelity(prepared.lottie, 'canvaskit')];
      } catch {
        // without the projection the cannot-show masks are missing; the rects still come from the IR
      }
    } else if (previewDir) {
      items.push(item('warn', 'EVIDENCE_COMPARE_GLOBAL_ONLY', stage, 'no build snapshot was found beside the bundle, so the AE frames are compared with the preview by the global window gate only (no per-layer rects, no masks)'));
    }
    const rel = (p: string): string => (hookCtx?.evidenceDir ? path.relative(hookCtx.evidenceDir, p).split(path.sep).join('/') : path.basename(p));
    const summary = (res: CompareResult): string => `window ${res.windowDiff}/${res.maxWindowDiff}, global ${res.global}, ${res.layers.filter((l) => l.pass === false).length} of ${res.checked?.layers ?? res.layers.length} checked layer(s) (${res.layers.length} in all) and ${(res.geometry ?? []).filter((g) => g.pass === false).length} of ${res.checked?.leaves ?? 0} checked leaf geometries (${(res.geometry ?? []).length} in all) failing${textSummary(res)}`;
    if (previewDir) {
      for (const f of frames) {
        const cand = path.join(previewDir, 'frames', frameFile(f.n));
        if (!existsSync(cand)) {
          items.push(item('warn', 'EVIDENCE_PREVIEW_MISSING', stage, `no preview frame ${f.n} at ${cand}; render it with aeb render <ir> -o ${shellArg(previewDir)} --frames ${f.n}`, { data: { frame: f.n, preview: cand } }));
          continue;
        }
        try {
          // rects at this frame's own time: an animated layer is scored where it is at frame n
          const rects: CompareRects = doc ? compareRectsWith(shared, doc, { substituted: prepared?.substituted ?? new Set(), report, maskLayers: new Map([...substitutedAe].map((id) => [id, 'FONT_SUBSTITUTED'])) }, undefined, f.n) : { layers: [], masked: [], leaves: [] };
          const outDir = path.join(path.dirname(f.path), `compare-${f.n}`);
          const res = r.compare(new Uint8Array(readFileSync(f.path)), new Uint8Array(readFileSync(cand)), rects.layers, rects.masked, {
            threshold: 0.1,
            scale: 1,
            ...(doc ? { pixelScale: doc.meta.pixelScale, maxWindowDiff: 28 * doc.meta.pixelScale, background: compBackground(doc), leaves: withoutPrediction(rects.leaves), matte: { reference: compBackground(doc) } } : {}),
            textIdentity: false,
            textStrength: true,
            ...(opts.textPixels ? { textPixels: true } : {}),
            outDir,
            sizeWayOut: `render the preview again at the frame's size (aeb render <ir> -o ${shellArg(previewDir)} --frames ${f.n})`,
          });
          index.push({ frame: f.n, against: 'preview', pass: res.pass, ...(res.checked ? { checked: res.checked } : {}), compare: rel(path.join(outDir, 'compare.json')) });
          items.push(...r.compareReport(res, stage).map((i) => ({ ...i, message: `frame ${f.n} against the preview: ${i.message}` })));
          items.push(item('info', 'EVIDENCE_FRAME_COMPARED', stage, `frame ${f.n}: ${res.pass ? 'matches' : 'differs from'} the preview (${summary(res)})`, { data: { frame: f.n, against: 'preview', pass: res.pass, checked: res.checked, ...(res.text ? { text: res.text.layers.map((t) => ({ id: t.id, pass: t.pass, ...(t.note ? { note: t.note } : {}) })) } : {}) } }));
        } catch (err) {
          items.push(renderErrorItem(r, err, stage));
        }
      }
    }
    if (doc) {
      for (const f of frames) {
        try {
          items.push(...alphaHoles(r, shared, doc, new Uint8Array(readFileSync(f.path)), stage, f.n));
        } catch {
          // an unreadable frame is reported by the compare above
        }
      }
    }
    if (opts.figma) {
      if (!doc || !prepared) {
        items.push(item('error', 'EVIDENCE_COMPARE_SKIPPED', stage, 'the AE frames were not compared with the Figma export: no build snapshot (or its projection failed), so there are no layer rects; the gate did not run. Ingest with the .aeb/ folder of the build reachable from the bundle or the working directory'));
      } else {
        const cmp: CompareFlags = { threshold: 0.1, engine: 'pixelmatch', resample: false, ...(opts.textPixels ? { textPixels: true } : {}), ...(opts.figma.cmp ?? {}) };
        const want = opts.figma.frame === 'last' ? compareFrameOf({ ...cmp, compareFrame: 'last' }, prepared.lottie) : (opts.figma.frame ?? 0);
        const f = frames.find((x) => x.n === want);
        const stale = stalePredictions(doc, hookCtx?.run, stage);
        items.push(...stale.items);
        if (!f) {
          const why = hookCtx?.staleFrames?.includes(want) ? `frame-${want}.png is older than this run, so it is not this run's evidence (EVIDENCE_FRAME_STALE)` : `no evidence frame ${want} (the run saved ${frames.map((x) => x.n).join(', ') || 'none'})`;
          items.push(item('error', 'EVIDENCE_COMPARE_SKIPPED', stage, `the AE frames were not compared with the Figma export: ${why}; the gate did not run`));
        } else {
          try {
            const outDir = path.join(path.dirname(f.path), 'verify-figma');
            const sizeWayOut = `pass the 1x export, or resample the AE frame with aeb verify <ir> --against figma ${shellArg(opts.figma.file)} --candidate ${shellArg(f.path)} --resample (recorded as resampled)`;
            const got = figmaCompareSync(r, shared, { doc, prepared, ref: new Uint8Array(readFileSync(opts.figma.file)), cand: new Uint8Array(readFileSync(f.path)), frame: f.n, cmp, outDir, stage, stale: stale.ids, sizeWayOut });
            items.push(...got.items.map((i) => ({ ...i, message: `frame ${f.n} against Figma: ${i.message}` })));
            if (got.result) {
              index.push({ frame: f.n, against: 'figma', pass: got.result.pass, ...(got.result.checked ? { checked: got.result.checked } : {}), compare: rel(path.join(outDir, 'compare.json')) });
              items.push(item('info', 'EVIDENCE_FRAME_COMPARED', stage, `frame ${f.n}: ${got.result.pass ? 'matches' : 'differs from'} the Figma export (${summary(got.result)})`, { data: { frame: f.n, against: 'figma', pass: got.result.pass, checked: got.result.checked, ...(got.result.text ? { text: got.result.text.layers.map((t) => ({ id: t.id, pass: t.pass, ...(t.note ? { note: t.note } : {}) })) } : {}) } }));
            }
          } catch (err) {
            items.push(err instanceof CliError ? item('error', err.code, stage, err.message) : renderErrorItem(r, err, stage));
          }
        }
      }
    }
    return index.length > 0 ? { items, results: { ...(previewDir && hookCtx?.evidenceDir ? { preview: path.relative(hookCtx.evidenceDir, previewDir).split(path.sep).join('/') } : {}), compares: index } } : { items };
  };
}

/**
 * An After Effects frame against the Figma export, synchronously (no re-render: the AE frame is comp-sized). Masks only
 * --ignore: a face AE substituted is judged by D1 like any other text, and a face this machine lacks says nothing about
 * an AE frame. The AE frame is unmatted from the comp background.
 */
export function figmaCompareSync(
  r: RenderModule,
  shared: typeof import('../shared/index.ts'),
  args: { doc: AeirProject; prepared: Prepared; ref: Uint8Array; cand: Uint8Array; frame: number; cmp: CompareFlags; outDir: string; stage: string; stale?: ReadonlySet<string>; sizeWayOut?: string },
): { result: CompareResult | null; items: ReportItem[] } {
  const { doc, prepared, cmp, stage } = args;
  const items: ReportItem[] = [];
  let ref = args.ref;
  const fit = cmp.resample ? { k: 1 } : referenceFit(ref, doc, prepared.lottie.w, prepared.lottie.h);
  if (fit.crop) {
    ref = cropPngBytes(r, ref, fit.crop);
    items.push(croppedItem(fit.crop, stage));
  }
  if (fit.k > 1) throw new CliError(CLI_CODES.usage, `the Figma reference is ${fit.k}x the comp, but an After Effects frame is comp-sized and cannot be rendered again; ${args.sizeWayOut ?? 'pass the 1x export, or --resample to box-filter the AE frame up (recorded as resampled)'}`);
  const { layers, masked, leaves } = compareRectsWith(shared, doc, { substituted: new Set() }, cmp.ignore, args.frame);
  const result = r.compare(ref, args.cand, layers, masked, {
    threshold: cmp.threshold,
    scale: 1,
    pixelScale: doc.meta.pixelScale,
    maxWindowDiff: cmp.maxWindowDiff ?? 28 * doc.meta.pixelScale,
    ...(cmp.layerRatio !== undefined ? { layerRatio: cmp.layerRatio } : {}),
    engine: cmp.engine,
    resample: cmp.resample,
    outDir: args.outDir,
    background: cmp.referenceBg ?? compBackground(doc),
    leaves: args.stale?.size ? leaves.map((l) => (args.stale?.has(l.id) ? withoutPrediction([l])[0] as typeof l : l)) : leaves,
    matte: { candidate: compBackground(doc) },
    ...(cmp.textPixels ? { textPixels: true } : {}),
    ...(args.sizeWayOut ? { sizeWayOut: args.sizeWayOut } : {}),
  });
  items.push(...r.compareReport(result, stage, notTheDesign(doc, args.frame)));
  return { result, items };
}
