// Read-only scans over a Lottie document: parsing and sanity checks, a layer walk that descends into precomp
// assets, the feature scan pickBackend uses when the lottie module's fidelity() is not supplied, and the font
// face resolution every backend shares (which RenderFont serves which fonts.list face, and which faces fall back).
import type { LottieDoc, LottieFontFace, LottieLayer, RenderFont, ReportItem } from './types.ts';
import { RenderError, item } from './errors.ts';

/** Accepts a parsed document, JSON text or JSON bytes; checks the fields every backend needs. */
export function parseLottie(input: LottieDoc | string | Uint8Array): LottieDoc {
  let doc: unknown = input;
  if (typeof input === 'string' || input instanceof Uint8Array) {
    const text = typeof input === 'string' ? input : new TextDecoder().decode(input);
    try {
      doc = JSON.parse(text);
    } catch (err) {
      throw new RenderError('RENDER_LOTTIE_INVALID', `the Lottie file is not JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const d = doc as Partial<LottieDoc> | null;
  const bad: string[] = [];
  if (!d || typeof d !== 'object') throw new RenderError('RENDER_LOTTIE_INVALID', 'the Lottie document is not an object');
  for (const k of ['w', 'h', 'fr', 'ip', 'op'] as const) if (typeof d[k] !== 'number' || !Number.isFinite(d[k])) bad.push(k);
  if (!Array.isArray(d.layers)) bad.push('layers');
  if (bad.length) throw new RenderError('RENDER_LOTTIE_INVALID', `the Lottie document lacks or has invalid ${bad.join(', ')}`);
  if ((d.w as number) <= 0 || (d.h as number) <= 0) throw new RenderError('RENDER_LOTTIE_INVALID', `the Lottie size ${d.w}x${d.h} is empty`);
  return d as LottieDoc;
}

export interface LayerVisit {
  layer: LottieLayer;
  /** Index path from the top-level layer list through precomp layers, e.g. [2, 0] = layers[2]'s precomp, layer 0. */
  path: number[];
  depth: number;
}

/**
 * Visits every layer: top-level layers in order and, under each precomp layer (ty 0), the layers of the asset it
 * references. A precomp referenced twice is visited under each reference; a reference cycle is cut.
 */
export function walkLayers(doc: LottieDoc, fn: (v: LayerVisit) => void): void {
  const assets = new Map<string, LottieLayer[]>();
  for (const a of doc.assets ?? []) if (a && typeof a.id === 'string' && Array.isArray(a.layers)) assets.set(a.id, a.layers);
  const visit = (layers: LottieLayer[], prefix: number[], depth: number, stack: string[]): void => {
    layers.forEach((layer, i) => {
      if (!layer || typeof layer !== 'object') return;
      const path = [...prefix, i];
      fn({ layer, path, depth });
      if (layer.ty === 0 && typeof layer.refId === 'string' && !stack.includes(layer.refId)) {
        const inner = assets.get(layer.refId);
        if (inner) visit(inner, path, depth + 1, [...stack, layer.refId]);
      }
    });
  };
  visit(doc.layers, [], 0, []);
}

export interface FeatureScan {
  textLayers: number;
  expressions: string[];
  textAnimators: string[];
  trackMatteParent: string[];
  /** Layer names with an effect whose ty is 20 to 35. */
  effects: string[];
  layerStyles: string[];
  mergePaths: string[];
}

function layerLabel(v: LayerVisit): string {
  return `${v.layer.nm ?? `layer ${v.path.join('.')}`}`;
}

/** True when any nested object carries an expression (a string `x` property, Bodymovin's expression field). */
function hasExpression(node: unknown, depth = 0): boolean {
  if (depth > 40 || !node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some((n) => hasExpression(n, depth + 1));
  const o = node as Record<string, unknown>;
  if (typeof o.x === 'string' && o.x.length > 0) return true;
  for (const [k, v] of Object.entries(o)) {
    if (k === 'layers' || k === 'assets') continue;
    if (v && typeof v === 'object' && hasExpression(v, depth + 1)) return true;
  }
  return false;
}

function hasShapeType(shapes: unknown, ty: string, depth = 0): boolean {
  if (depth > 40 || !Array.isArray(shapes)) return false;
  for (const s of shapes) {
    if (!s || typeof s !== 'object') continue;
    const o = s as { ty?: unknown; it?: unknown };
    if (o.ty === ty) return true;
    if (o.ty === 'gr' && hasShapeType(o.it, ty, depth + 1)) return true;
  }
  return false;
}

/** The built-in scan behind pickBackend when the lottie module's fidelity() is not passed in. */
export function scanFeatures(doc: LottieDoc): FeatureScan {
  const out: FeatureScan = { textLayers: 0, expressions: [], textAnimators: [], trackMatteParent: [], effects: [], layerStyles: [], mergePaths: [] };
  walkLayers(doc, (v) => {
    const l = v.layer;
    const name = layerLabel(v);
    if (l.ty === 5) {
      out.textLayers++;
      if (Array.isArray(l.t?.a) && l.t.a.length > 0) out.textAnimators.push(name);
    }
    if (hasExpression({ ks: l.ks, shapes: l.shapes, t: l.t, ef: l.ef, masksProperties: l.masksProperties, tm: l.tm })) out.expressions.push(name);
    if (typeof l.tp === 'number') out.trackMatteParent.push(name);
    if (Array.isArray(l.ef) && l.ef.some((e) => typeof e?.ty === 'number' && e.ty >= 20 && e.ty <= 35)) out.effects.push(name);
    if (Array.isArray(l.sy) && l.sy.length > 0) out.layerStyles.push(name);
    if (hasShapeType(l.shapes, 'mm')) out.mergePaths.push(name);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------------------------------------------

function norm(s: string | undefined): string {
  return (s ?? '').replace(/["']/g, '').replace(/[\s_-]+/g, '').toLowerCase();
}

/** The first family of a CSS-style list ('Helvetica, Arial, sans-serif' gives 'Helvetica'). */
export function firstFamily(fFamily: string | undefined): string {
  return (fFamily ?? '').split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? '';
}

export interface FaceResolution {
  face: LottieFontFace;
  font: RenderFont | null;
  /** 'exact' (id or family and style), 'family' (style differs), 'glyphs' (chars[] carries outlines), 'fallback', 'none'. */
  match: 'exact' | 'family' | 'glyphs' | 'fallback' | 'none';
}

export interface FontPlan {
  faces: FaceResolution[];
  /** The face used for anything unmatched: the first supplied font, or null when none was supplied. */
  fallback: RenderFont | null;
  /** Text layers whose face is not served exactly (family-only, fallback or none). */
  fallbackTextLayers: number;
  report: ReportItem[];
}

function textLayerFace(l: LottieLayer): string | null {
  const d = l.t?.d as { k?: { s?: { f?: unknown } }[] } | undefined;
  const f = d?.k?.[0]?.s?.f;
  return typeof f === 'string' ? f : null;
}

/**
 * Decides which RenderFont serves each fonts.list face: by id equal to fName, then family plus style, then
 * PostScript-style `Family-Style`, then family alone; anything else falls back to the first supplied font
 * (section 8: unresolved faces render through the fonts fallback chain, never a backend's own lookup). Faces
 * whose glyph outlines are in chars[] need no bytes. Reports FONT_SUBSTITUTED per face and RENDER_TEXT_NO_FONT
 * when text layers exist and no font at all was supplied (CanvasKit then draws nothing for them).
 */
export function planFonts(doc: LottieDoc, fonts: RenderFont[], stage = 'render'): FontPlan {
  const list = doc.fonts?.list ?? [];
  const glyphFamilies = new Set((doc.chars ?? []).map((c) => `${norm(c.fFamily)}|${norm(c.style)}`));
  const fallback = fonts[0] ?? null;
  const report: ReportItem[] = [];
  const faces: FaceResolution[] = list.map((face) => {
    const fam = norm(firstFamily(face.fFamily));
    const style = norm(face.fStyle);
    let font = fonts.find((f) => f.id === face.fName) ?? null;
    let match: FaceResolution['match'] = font ? 'exact' : 'none';
    if (!font) {
      font = fonts.find((f) => norm(f.family) === fam && norm(f.style) === style) ?? fonts.find((f) => norm(`${f.family}-${f.style}`) === norm(face.fName)) ?? null;
      if (font) match = 'exact';
    }
    if (!font) {
      font = fonts.find((f) => norm(f.family) === fam) ?? null;
      if (font) match = 'family';
    }
    if (!font && glyphFamilies.has(`${norm(face.fFamily)}|${style}`)) match = 'glyphs';
    if (!font && match !== 'glyphs' && fallback) {
      font = fallback;
      match = 'fallback';
    }
    return { face, font, match };
  });
  let fallbackTextLayers = 0;
  let textLayers = 0;
  const byName = new Map(faces.map((f) => [f.face.fName, f]));
  walkLayers(doc, (v) => {
    if (v.layer.ty !== 5) return;
    textLayers++;
    const name = textLayerFace(v.layer);
    const res = name ? byName.get(name) : undefined;
    if (!res || res.match === 'family' || res.match === 'fallback' || res.match === 'none') fallbackTextLayers++;
  });
  for (const f of faces) {
    if (f.match === 'family') {
      report.push(item('warn', 'FONT_SUBSTITUTED', stage, `font ${f.face.fName}: style ${f.face.fStyle ?? '?'} was not supplied; rendering with ${f.font?.family} ${f.font?.style}`, { data: { face: f.face.fName, used: f.font?.id } }));
    } else if (f.match === 'fallback') {
      report.push(item('warn', 'FONT_SUBSTITUTED', stage, `font ${f.face.fName} (${firstFamily(f.face.fFamily)} ${f.face.fStyle ?? ''}) was not supplied; rendering with the fallback ${f.font?.family} ${f.font?.style}`, { data: { face: f.face.fName, used: f.font?.id } }));
    } else if (f.match === 'none') {
      report.push(item('warn', 'FONT_SUBSTITUTED', stage, `font ${f.face.fName} (${firstFamily(f.face.fFamily)} ${f.face.fStyle ?? ''}) was not supplied and no fallback font was given`, { data: { face: f.face.fName } }));
    }
  }
  if (textLayers > 0 && fonts.length === 0 && faces.some((f) => f.match === 'none')) {
    report.push(item('warn', 'RENDER_TEXT_NO_FONT', stage, `${textLayers} text layer(s) and no font bytes: CanvasKit and skottie-native draw nothing for them; pass the resolved faces plus a fallback (aeb fonts doctor <ir>)`));
  }
  return { faces, fallback, fallbackTextLayers, report };
}
