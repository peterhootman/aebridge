// Asset handling shared by the backends and preview.html: which image assets a document needs, which are missing
// from the asset map, data-URL inlining (e: 1, used only by preview.html and the browser backend, section 8), font
// MIME sniffing, and the font registration payload the pages use.
import { item } from './errors.ts';
import { firstFamily, planFonts, type FontPlan } from './lottie-scan.ts';
import type { LottieAsset, LottieDoc, RenderFont, ReportItem } from './types.ts';

/** Image assets: entries with a `p` and no `layers` (precomps carry layers, fonts live in fonts.list). */
export function imageAssets(doc: LottieDoc): LottieAsset[] {
  return (doc.assets ?? []).filter((a) => a && typeof a.p === 'string' && !Array.isArray(a.layers));
}

export function isDataUrl(p: string | undefined): boolean {
  return typeof p === 'string' && /^data:/i.test(p);
}

/** RENDER_ASSET_MISSING for every image asset that is neither a data URL nor present in the map under its exact `p`. */
export function missingAssets(doc: LottieDoc, assets: Record<string, Uint8Array>, stage = 'render'): ReportItem[] {
  const out: ReportItem[] = [];
  for (const a of imageAssets(doc)) {
    if (a.e === 1 || isDataUrl(a.p)) continue;
    if (!assets[a.p as string]) out.push(item('warn', 'RENDER_ASSET_MISSING', stage, `image asset ${a.id} (${a.p}) is not in the asset map; it renders as nothing`, { at: a.id }));
  }
  return out;
}

export function sniffMime(bytes: Uint8Array): string {
  const b = bytes;
  const ascii = (o: number, n: number): string => String.fromCharCode(...Array.from(b.subarray(o, o + n)));
  if (b[0] === 0x89 && ascii(1, 3) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (ascii(0, 3) === 'GIF') return 'image/gif';
  if (ascii(0, 4) === 'OTTO') return 'font/otf';
  if (ascii(0, 4) === 'ttcf') return 'font/collection';
  if (ascii(0, 4) === 'wOFF') return 'font/woff';
  if (ascii(0, 4) === 'wOF2') return 'font/woff2';
  if ((b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) || ascii(0, 4) === 'true') return 'font/ttf';
  const head = ascii(0, Math.min(256, b.length)).trimStart();
  if (head.startsWith('<svg') || head.startsWith('<?xml')) return 'image/svg+xml';
  return 'application/octet-stream';
}

export function dataUrl(bytes: Uint8Array): string {
  return `data:${sniffMime(bytes)};base64,${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')}`;
}

/** A deep copy whose map-backed image assets are data URLs (u: '', e: 1). Missing ones are left as they were. */
export function inlineImages(doc: LottieDoc, assets: Record<string, Uint8Array>): LottieDoc {
  const copy = structuredClone(doc);
  for (const a of imageAssets(copy)) {
    if (a.e === 1 || isDataUrl(a.p)) continue;
    const bytes = assets[a.p as string];
    if (!bytes) continue;
    a.u = '';
    a.p = dataUrl(bytes);
    a.e = 1;
  }
  return copy;
}

export interface PageFont {
  /** The unique CSS family the page registers with the FontFace API. */
  family: string;
  /** Base64 of the font bytes. */
  b64: string;
  /** The fonts.list fName values this face serves. */
  faces: string[];
  label: string;
}

/**
 * Prepares a document for lottie-web: images inlined as data URLs, every fonts.list face pointed at a unique
 * registered family (`aeb-font-<n>`) for the RenderFont that serves it (fallback included), so the page never
 * depends on a system font of the same name. Faces with no font at all keep their family and are listed in `plan`.
 */
export function pageDocument(doc: LottieDoc, fonts: RenderFont[], assets: Record<string, Uint8Array>, stage = 'render'): { doc: LottieDoc; fonts: PageFont[]; plan: FontPlan } {
  const plan = planFonts(doc, fonts, stage);
  const out = inlineImages(doc, assets);
  const byFont = new Map<RenderFont, PageFont>();
  const pageFonts: PageFont[] = [];
  for (const res of plan.faces) {
    if (!res.font) continue;
    let pf = byFont.get(res.font);
    if (!pf) {
      pf = {
        family: `aeb-font-${pageFonts.length}`,
        b64: Buffer.from(res.font.bytes.buffer, res.font.bytes.byteOffset, res.font.bytes.byteLength).toString('base64'),
        faces: [],
        label: `${res.font.family} ${res.font.style}`.trim(),
      };
      byFont.set(res.font, pf);
      pageFonts.push(pf);
    }
    pf.faces.push(res.face.fName);
    const target = out.fonts?.list?.find((f) => f.fName === res.face.fName);
    if (target) {
      // lottie-web finds a glyph by (ch, style, fFamily of the face the text names): the chars[] outlines move to the
      // page family with their face, or every glyph lookup misses and the browser draws no text at all (measured: the
      // missing-font fixture and the UI Card's box text drew nothing)
      const oldFamily = target.fFamily;
      for (const c of (out as { chars?: { fFamily?: string; style?: string }[] }).chars ?? []) {
        if (c.fFamily === oldFamily && (c.style === undefined || target.fStyle === undefined || c.style === target.fStyle)) c.fFamily = pf.family;
      }
      target.fFamily = pf.family;
      target.origin = 0;
      delete target.fPath;
    }
  }
  return { doc: out, fonts: pageFonts, plan };
}

/** JSON safe inside an HTML <script> element: no `<`, `>`, `&`, U+2028 or U+2029 survive unescaped. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * JavaScript source made safe to inline in a <script> element: every `</script` and `<!--` becomes `<\/script` and
 * `<\!--`. lottie.min.js 5.13.0 contains neither, so for it this is a no-op guard.
 */
export function scriptSource(js: string): string {
  return js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
}

/**
 * Script for the two lottie-web pages. Its effect filters are sized to the filtered layer's own bounding box (or 300 % of
 * it for a blur), so a drop shadow past the shape never drew (measured on the probe: ink only inside the shape's box,
 * 2026-10-31). aebWidenFilters gives every sized filter a region of several comps, in the layer's own space.
 */
export const WIDEN_FILTERS = `function aebWidenFilters(stage, w, h) {
  var list = stage.querySelectorAll('filter[x]');
  for (var i = 0; i < list.length; i++) {
    var f = list[i];
    f.setAttribute('filterUnits', 'userSpaceOnUse');
    f.setAttribute('x', String(-2 * w));
    f.setAttribute('y', String(-2 * h));
    f.setAttribute('width', String(5 * w));
    f.setAttribute('height', String(5 * h));
  }
}`;

export { firstFamily };
