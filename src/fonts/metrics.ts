// Font metrics from the resolved file (followup-4) and the predictor of After Effects' own first-baseline hang
// for box text (ARCHITECTURE 10.13; Paradoximus measured it on AE 26.2 across 11 fonts, Apache-2.0, ported in
// our own words, see NOTICE): under the default BoxFirstBaselineAlignment.ASCENT the first baseline sits
// yMax('d') * size / upm below the box top, independent of leading. The p03 probe on AE 26.5 reads 0.719 em
// for Helvetica, 0.756 em for Georgia and 1.69 em for Zapfino, which the "d" rule reproduces within 0.05 px
// at 24 and 64 px (src/fonts/ae-baseline.test.ts).
//
// Units: every metric is in font units of the face (upm per em). `desc` is a positive distance below the
// baseline (-hhea.descender). Figma lays text out with the hhea table only (verified on 35 nodes), so asc,
// desc and lineGap are always hhea; the OS/2 typo and win values ride along for diagnostics.
import { readFileSync, statSync } from 'node:fs';
import * as fontkit from 'fontkit';
import type { FontkitFont } from 'fontkit';
import type { FontRef } from '../ir/types.ts';
import { facesOf, nameById, variationOf } from './scan.ts';
import type { IndexedFace } from './scan.ts';
import { psStrip, styleKey, tn5902Named } from './names.ts';

export interface FaceMetrics {
  upm: number;
  asc: number;
  desc: number;
  lineGap: number;
  capHeight: number;
  xHeight: number;
  typo: { asc: number; desc: number; lineGap: number };
  win: { asc: number; desc: number };
  useTypoMetrics: boolean;
  italicAngle: number;
  dYMax: number | null; // yMax of glyph 'd' at the face's default (or selected) instance, null without a 'd'
  psName: string;
  family: string;
  style: string;
  weight: number;
  italic: boolean;
  faceIndex: number;
  faceCount: number;
  variation?: Record<string, number>;
}

export type ResolvedFont = NonNullable<FontRef['resolved']>;

interface Parsed {
  key: string;
  faces: FontkitFont[];
}

const parsedCache = new Map<string, Parsed>();
const PARSED_LIMIT = 24;

/** Parses a font file (or bytes) once; files are keyed by path, mtime and size. */
function parse(source: string | Uint8Array): FontkitFont[] {
  if (typeof source !== 'string') return facesOf(fontkit.create(source));
  const st = statSync(source);
  const key = `${source}|${st.mtimeMs}|${st.size}`;
  const hit = parsedCache.get(source);
  if (hit && hit.key === key) return hit.faces;
  const faces = facesOf(fontkit.create(readFileSync(source)));
  if (parsedCache.size >= PARSED_LIMIT) parsedCache.delete(parsedCache.keys().next().value as string);
  parsedCache.set(source, { key, faces });
  return faces;
}

export interface FaceSelector {
  faceIndex?: number;
  psName?: string;
  variation?: Record<string, number>;
}

function psOf(font: FontkitFont): string {
  const v = font.postscriptName;
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return Buffer.from(v).toString('latin1');
  return '';
}

/**
 * The variation coordinates a PostScript name selects in a variable face: the instance whose fvar PostScript
 * name or TN5902 named-instance name equals it, or the axis values of a TN5902 arbitrary name
 * (`Prefix_600wght_14opsz`). null when the name selects nothing (the default instance is used).
 */
export function instanceCoords(font: FontkitFont, psName: string | null | undefined): Record<string, number> | null {
  if (!psName) return null;
  const v = variationOf(font);
  if (!v) return null;
  const prefix = nameById(font, 25) ?? nameById(font, 16) ?? nameById(font, 1) ?? '';
  for (const inst of v.instances) {
    if (inst.psName === psName || tn5902Named(prefix, inst.name) === psName) return { ...inst.coords };
  }
  const head = `${psStrip(prefix)}_`;
  if (psName.startsWith(head)) {
    const coords: Record<string, number> = {};
    for (const a of v.axes) coords[a.tag] = a.def;
    let any = false;
    for (const seg of psName.slice(head.length).split('_')) {
      const m = /^(-?\d+(?:\.\d+)?)([A-Za-z][A-Za-z0-9 ]{0,3})$/.exec(seg);
      if (!m) return null;
      const tag = (m[2] as string).trim();
      if (!(tag in coords)) return null;
      coords[tag] = Number(m[1]);
      any = true;
    }
    return any ? coords : null;
  }
  return null;
}

/**
 * Opens one face of a font file or byte array as a fontkit font (exported for the lottie glyph generator and the
 * render module): by faceIndex, else by PostScript name among the faces, with the variation applied when one is
 * given or when psName names an instance of a variable face.
 */
export function openFace(source: string | Uint8Array, sel: FaceSelector = {}): FontkitFont {
  const faces = parse(source);
  let font: FontkitFont | undefined;
  if (sel.faceIndex !== undefined) font = faces[sel.faceIndex];
  if (!font && sel.psName) font = faces.find((f) => psOf(f) === sel.psName);
  if (!font) font = faces[0];
  if (!font) throw new Error('font has no faces');
  const coords = sel.variation ?? instanceCoords(font, sel.psName);
  if (coords && Object.keys(coords).length) {
    try {
      return font.getVariation(coords);
    } catch {
      return font;
    }
  }
  return font;
}

function glyphYMax(font: FontkitFont, cp: number): number | null {
  try {
    if (!font.hasGlyphForCodePoint(cp)) return null;
    const g = font.glyphForCodePoint(cp);
    if (!g || g.id === 0) return null;
    return g.bbox.maxY;
  } catch {
    return null;
  }
}

const metricsCache = new Map<string, FaceMetrics>();

/**
 * Metrics of one face (section 4 contract `metrics(file, face)`). `face` is a face index or a PostScript name
 * (a variable instance's name selects its coordinates for dYMax and capHeight).
 */
export function metrics(file: string, face: number | string = 0): FaceMetrics {
  const st = statSync(file);
  const cacheKey = `${file}|${st.mtimeMs}|${st.size}|${face}`;
  const hit = metricsCache.get(cacheKey);
  if (hit) return hit;
  const faces = parse(file);
  let faceIndex = typeof face === 'number' ? face : faces.findIndex((f) => psOf(f) === face);
  let variation: Record<string, number> | null = null;
  if (faceIndex < 0) {
    // a variable instance name: find the face that defines it
    faceIndex = 0;
    for (let i = 0; i < faces.length; i++) {
      const c = instanceCoords(faces[i] as FontkitFont, face as string);
      if (c) {
        faceIndex = i;
        variation = c;
        break;
      }
    }
  }
  const base = faces[faceIndex];
  if (!base) throw new Error(`face ${String(face)} not found in ${file}`);
  const font = variation ? openFace(file, { faceIndex, variation }) : base;
  const out = computeMetrics(font, base, faceIndex, faces.length);
  if (variation) out.variation = variation;
  metricsCache.set(cacheKey, out);
  return out;
}

function computeMetrics(font: FontkitFont, base: FontkitFont, faceIndex: number, faceCount: number): FaceMetrics {
  const upm = base.unitsPerEm || base.head?.unitsPerEm || 1000;
  const hhea = base.hhea;
  let os2: FontkitFont['OS/2'];
  try {
    os2 = base['OS/2'];
  } catch {
    os2 = undefined;
  }
  const capOs2 = os2 && os2.version >= 2 && os2.capHeight ? os2.capHeight : 0;
  const xOs2 = os2 && os2.version >= 2 && os2.xHeight ? os2.xHeight : 0;
  const family = nameById(base, 16) ?? nameById(base, 1) ?? '';
  const style = nameById(base, 17) ?? nameById(base, 2) ?? 'Regular';
  const key = styleKey(style);
  let italicAngle = 0;
  try {
    italicAngle = base.italicAngle || 0;
  } catch {
    italicAngle = 0;
  }
  return {
    upm,
    asc: hhea.ascent,
    desc: -hhea.descent,
    lineGap: hhea.lineGap,
    capHeight: capOs2 || glyphYMax(font, 0x48) || Math.round(hhea.ascent * 0.7),
    xHeight: xOs2 || glyphYMax(font, 0x78) || Math.round(hhea.ascent * 0.5),
    typo: { asc: os2?.typoAscender ?? hhea.ascent, desc: -(os2?.typoDescender ?? hhea.descent), lineGap: os2?.typoLineGap ?? hhea.lineGap },
    win: { asc: os2?.winAscent ?? hhea.ascent, desc: os2?.winDescent ?? -hhea.descent },
    useTypoMetrics: Boolean(os2?.fsSelection?.useTypoMetrics),
    italicAngle,
    dYMax: glyphYMax(font, 0x64),
    psName: psOf(base),
    family,
    style,
    weight: os2?.usWeightClass || key.weight,
    italic: key.italic || Boolean(os2?.fsSelection?.italic) || Boolean(os2?.fsSelection?.oblique),
    faceIndex,
    faceCount,
  };
}

/** The six FontRef['resolved'].metrics fields of a FaceMetrics. */
export function refMetrics(m: FaceMetrics): ResolvedFont['metrics'] {
  return { upm: m.upm, asc: m.asc, desc: m.desc, lineGap: m.lineGap, capHeight: m.capHeight, xHeight: m.xHeight };
}

/** Metrics for an index face (instance coordinates applied when the face record names one). */
export function faceMetrics(face: Pick<IndexedFace, 'file' | 'faceIndex'>, psName?: string): FaceMetrics {
  if (psName) {
    const faces = parse(face.file);
    const f = faces[face.faceIndex];
    if (f && psOf(f) !== psName && instanceCoords(f, psName)) return metrics(face.file, psName);
  }
  return metrics(face.file, face.faceIndex);
}

/** The face a resolved record points at, with its instance applied. */
export function openResolved(font: Pick<ResolvedFont, 'file' | 'faceIndex' | 'psName'>): FontkitFont {
  const faces = parse(font.file);
  const base = faces[font.faceIndex] ?? faces.find((f) => psOf(f) === font.psName) ?? faces[0];
  if (!base) throw new Error(`no face in ${font.file}`);
  const coords = psOf(base) === font.psName ? null : instanceCoords(base, font.psName);
  if (coords) {
    try {
      return base.getVariation(coords);
    } catch {
      return base;
    }
  }
  return base;
}

export interface AeFirstBaseline {
  fromBoxTop: number;
  glyph: 'd';
  yMax: number;
  upm: number;
  // set when the face has no 'd' glyph: the value came from capHeight (then hhea ascent) instead
  substitute?: 'capHeight' | 'ascent';
}

const aeCache = new Map<string, { yMax: number; upm: number; substitute?: 'capHeight' | 'ascent' }>();

/**
 * AE's own first-baseline hang for box text under BoxFirstBaselineAlignment.ASCENT (section 4 contract):
 * `yMax('d') * size / upm` px below the box top. The seed of the anchor below 24.6 and under CENTER and BOTTOM
 * alignment (10.13); on 24.6+ the pin makes it a check only.
 */
export function aeFirstBaseline(font: Pick<ResolvedFont, 'file' | 'faceIndex' | 'psName'>, size: number): AeFirstBaseline {
  const key = `${font.file}|${font.faceIndex}|${font.psName}`;
  let hit = aeCache.get(key);
  if (!hit) {
    const f = openResolved(font);
    const upm = f.unitsPerEm || 1000;
    const d = glyphYMax(f, 0x64);
    if (d !== null) hit = { yMax: d, upm };
    else {
      let cap = 0;
      try {
        const os2 = f['OS/2'];
        cap = os2 && os2.version >= 2 && os2.capHeight ? os2.capHeight : 0;
      } catch {
        cap = 0;
      }
      hit = cap ? { yMax: cap, upm, substitute: 'capHeight' } : { yMax: f.hhea.ascent, upm, substitute: 'ascent' };
    }
    aeCache.set(key, hit);
  }
  const out: AeFirstBaseline = { fromBoxTop: (hit.yMax * size) / hit.upm, glyph: 'd', yMax: hit.yMax, upm: hit.upm };
  if (hit.substitute) out.substitute = hit.substitute;
  return out;
}
