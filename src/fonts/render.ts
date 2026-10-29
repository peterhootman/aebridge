// RenderFont records (3.2): the font bytes the render module hands CanvasKit and the lottie module turns into
// chars[] glyphs, built from doc.fonts[].resolved so render never touches the index (section 8). A face inside a
// TrueType collection is cut out as a standalone font because CanvasKit and the browser's FontFace load the
// first face of a collection only. Unresolved fonts render through the vendored fallback face, never through a
// backend's own lookup, and are flagged `substituted`.
import { existsSync, readFileSync } from 'node:fs';
import type { AeirProject, FontRef, RenderFont, ReportItem } from '../ir/types.ts';
import { fallback, match } from './match.ts';
import type { FontIndexEx } from './scan.ts';
import { instanceCoords, openFace, openResolved } from './metrics.ts';
import type { ResolvedFont } from './metrics.ts';
import { extractFace, sniffFormat } from './sfnt.ts';
import { nameById } from './scan.ts';

export interface RenderFontEx extends RenderFont {
  // id, family and style are the FontRef's (the names the Lottie projection writes); the rest describe the face
  // whose bytes these are
  psName: string; // the PostScript name asked of After Effects (resolved.psName)
  facePsName: string; // the PostScript name of the face drawn (the fallback face when substituted)
  faceFamily: string;
  faceStyle: string;
  weight: number;
  italic: boolean;
  substituted: boolean;
  file: string;
  faceIndex: number; // the face in `file`; `bytes` always hold one face
  variation?: Record<string, number>; // variable instance coordinates to apply (fontkit getVariation, CanvasKit axes)
  ascent: number; // 100 * hhea ascender / upm, the Lottie fonts.list `ascent` (section 8)
  upm: number;
}

export interface RenderFontOptions {
  index?: FontIndexEx; // used only for FontRefs without `resolved`
  report?: ReportItem[]; // receives FONT_FILE_MISSING for resolved files that are gone
}

function bytesOfFace(file: string, faceIndex: number): Uint8Array {
  const all = readFileSync(file);
  const fmt = sniffFormat(all.subarray(0, 4), file);
  if (fmt === 'ttc') return extractFace(all, faceIndex);
  return new Uint8Array(all.buffer, all.byteOffset, all.byteLength);
}

function psOf(v: string | Uint8Array | null): string {
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return Buffer.from(v).toString('latin1');
  return '';
}

/** One RenderFont for one FontRef (resolving it, or falling back, when needed). */
export function renderFont(ref: FontRef, opts: RenderFontOptions = {}): RenderFontEx {
  let resolved: ResolvedFont = ref.resolved ?? match(ref, opts.index);
  if (!existsSync(resolved.file)) {
    opts.report?.push({
      level: 'warn',
      code: 'FONT_FILE_MISSING',
      stage: 'render',
      at: ref.id,
      message: `${ref.family} ${ref.style}: ${resolved.file} is not on this machine; the preview draws the vendored fallback`,
      data: { file: resolved.file, psName: resolved.psName },
    });
    resolved = fallback(ref);
  }
  const substituted = resolved.stage === 'unresolved';
  const face = openFace(resolved.file, { faceIndex: resolved.faceIndex });
  const drawn = substituted ? face : openResolved(resolved);
  const variation = substituted ? null : instanceCoords(face, resolved.psName);
  const os2 = (() => {
    try {
      return face['OS/2'];
    } catch {
      return undefined;
    }
  })();
  const upm = face.unitsPerEm || 1000;
  const out: RenderFontEx = {
    id: ref.id,
    family: ref.family,
    style: ref.style,
    bytes: bytesOfFace(resolved.file, resolved.faceIndex),
    psName: resolved.psName,
    facePsName: variation && !substituted ? resolved.psName : psOf(face.postscriptName),
    faceFamily: nameById(face, 16) ?? nameById(face, 1) ?? '',
    faceStyle: nameById(face, 17) ?? nameById(face, 2) ?? '',
    weight: variation?.wght ?? (os2?.usWeightClass || ref.weight),
    italic: substituted ? Boolean(os2?.fsSelection?.italic) || ref.italic : ref.italic,
    substituted,
    file: resolved.file,
    faceIndex: resolved.faceIndex,
    ascent: (100 * drawn.hhea.ascent) / upm,
    upm,
  };
  if (variation) out.variation = variation;
  return out;
}

/** RenderFont records for every font of a document, in doc.fonts order. */
export function renderFonts(doc: Pick<AeirProject, 'fonts'>, opts: RenderFontOptions = {}): RenderFontEx[] {
  const out: RenderFontEx[] = [];
  for (const f of doc.fonts) {
    const r = ref(f, opts);
    if (r) out.push(r);
  }
  return out;
}

/** renderFont, or null with FONT_FALLBACK_MISSING when neither the face nor a vendored fallback is on this machine. */
function ref(f: FontRef, opts: RenderFontOptions): RenderFontEx | null {
  const resolved = f.resolved ?? match(f, opts.index);
  if (!existsSync(resolved.file) && !existsSync(fallback(f).file)) {
    opts.report?.push({
      level: 'warn',
      code: 'FONT_FALLBACK_MISSING',
      stage: 'render',
      at: f.id,
      message: `${f.family} ${f.style}: neither the face nor the vendored fallback (fonts/vendor) is on this machine; the preview draws this text with the backend's own default face. Set AEB_FONTS_VENDOR_DIR to the folder holding inter/ and roboto/`,
      data: { psName: resolved.psName },
    });
    return null;
  }
  return renderFont(f, opts);
}
