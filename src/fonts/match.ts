// The five-stage matcher (followup-4, ARCHITECTURE section 4 fonts row) and the fallback chain.
//
//   1 'ps'            the PostScript name equals a face's nameID 6, a variable instance's fvar PostScript name or
//                     its TN5902 named-instance name
//   2 'family-style'  typographic (16, 17) or legacy (1, 2) family and style equal the request exactly
//   3 'normalized'    family and style equal after normalization (case, separators, optical-size suffix, the
//                     synonym classes of names.ts, the SF Pro alias)
//   4 'weight'        same normalized family, nearest weight by the CSS font-matching order with the italic bit
//                     matching; the weight comes from the face's style name, usWeightClass is a tie-breaker only
//                     (Brandon Grotesque Bold ships usWeightClass 450)
//   5 'variable'      a variable face of the family: the named instance whose normalized name equals the style,
//                     else an arbitrary instance at {wght: weight, ital or slnt from italic}
//
// Stages 2 to 4 look at static faces; stage 5 at variable faces. A stage-4 pick that is only approximate (other
// weight, italic or width) is held back while stage 5 looks for an exact instance, then used if stage 5 finds
// none. Hidden faces (PostScript names starting with '.', macOS UI fonts After Effects does not list) are never
// matched. Nothing matched: fallback(), stage 'unresolved', the vendored Inter or Roboto.
import { existsSync } from 'node:fs';
import type { FontRef } from '../ir/types.ts';
import { defaultIndex } from './scan.ts';
import type { FontIndexEx, IndexedFace, IndexedInstance } from './scan.ts';
import { faceMetrics, refMetrics } from './metrics.ts';
import type { ResolvedFont } from './metrics.ts';
import {
  isSfPro,
  normalizeFamily,
  normalizeStyle,
  psStrip,
  psStyleSuffix,
  sfProCandidates,
  styleHasWeight,
  styleKey,
  styleRemainder,
  tn5902Arbitrary,
  tn5902Named,
} from './names.ts';
import { vendoredIndex, vendorFontCandidates } from './vendor.ts';

export interface FontQuery {
  family: string;
  style?: string | null;
  postScriptName?: string | null;
  weight?: number | null;
  italic?: boolean | null;
}

// the Figma REST TypeStyle and Plugin API spellings, accepted as they come
export interface TypeStyleLike {
  fontFamily: string;
  fontStyle?: string | null;
  fontPostScriptName?: string | null;
  fontWeight?: number | null;
  italic?: boolean | null;
}

export type MatchInput = FontQuery | TypeStyleLike | Pick<FontRef, 'family' | 'style' | 'weight' | 'italic' | 'postScriptName'>;

interface Query {
  family: string;
  style: string;
  postScriptName: string | null;
  weight: number;
  italic: boolean;
  remainder: string;
  nf: string;
  ns: string;
}

const WEIGHT_NAMES: Record<number, string> = {
  100: 'Thin',
  200: 'ExtraLight',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'SemiBold',
  700: 'Bold',
  800: 'ExtraBold',
  900: 'Black',
};

/** A style name for a weight and italic flag (used when Figma omits fontStyle, as old REST files do). */
export function styleForWeight(weight: number, italic: boolean): string {
  const w = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
  const name = WEIGHT_NAMES[w] ?? 'Regular';
  if (italic) return name === 'Regular' ? 'Italic' : `${name} Italic`;
  return name;
}

/** Normalizes the three accepted input shapes to one query. */
export function toQuery(input: MatchInput): Query {
  const r = input as Record<string, unknown>;
  const family = String((r.fontFamily ?? r.family ?? '') as string);
  const rawStyle = (r.fontStyle ?? r.style ?? null) as string | null;
  const ps = (r.fontPostScriptName ?? r.postScriptName ?? null) as string | null;
  const rawWeight = (r.fontWeight ?? r.weight ?? null) as number | null;
  const rawItalic = (r.italic ?? null) as boolean | null;
  const fromStyle = rawStyle ? styleKey(rawStyle) : null;
  const italic = typeof rawItalic === 'boolean' ? rawItalic || Boolean(fromStyle?.italic) : Boolean(fromStyle?.italic);
  const weight = typeof rawWeight === 'number' && rawWeight > 0 ? rawWeight : (fromStyle?.weight ?? 400);
  const style = rawStyle && rawStyle.trim() ? rawStyle : styleForWeight(weight, italic);
  return {
    family,
    style,
    postScriptName: ps && ps.trim() ? ps : null,
    weight,
    italic,
    remainder: styleRemainder(style),
    nf: normalizeFamily(family),
    ns: normalizeStyle(style),
  };
}

/** The weight a face stands for: its style word when the style names one, else usWeightClass. */
function faceWeight(f: IndexedFace): number {
  return styleHasWeight(f.style) ? styleKey(f.style).weight : f.usWeightClass || f.weight || 400;
}

/**
 * CSS Fonts 4 weight order for a desired weight: 400 tries 500 next, 500 tries 400, below 400 goes down first,
 * above 500 goes up first. Returns a sort key (lower is better).
 */
function cssWeightRank(desired: number, w: number): number {
  if (w === desired) return 0;
  if (desired >= 400 && desired <= 500) {
    if (w > desired && w <= 500) return 1 + (w - desired);
    if (w < desired) return 1000 + (desired - w);
    return 2000 + (w - desired);
  }
  if (desired < 400) {
    if (w < desired) return 1 + (desired - w);
    return 1000 + (w - desired);
  }
  if (w > desired) return 1 + (w - desired);
  return 1000 + (desired - w);
}

interface Hit {
  face: IndexedFace;
  stage: ResolvedFont['stage'];
  psName: string;
  instance?: { named: IndexedInstance | null; coords: Record<string, number> };
  approximate?: { weight: number; italic: boolean; remainder: string };
}

function familyMatches(f: IndexedFace, q: Query): boolean {
  return normalizeFamily(f.family) === q.nf || normalizeFamily(f.legacyFamily) === q.nf;
}

function stagePs(faces: IndexedFace[], q: Query): Hit | null {
  const ps = q.postScriptName;
  if (!ps) return null;
  const face = faces.find((f) => f.psName === ps);
  if (face) return { face, stage: 'ps', psName: ps };
  for (const f of faces) {
    if (!f.variable) continue;
    for (const inst of f.variable.instances) {
      if (inst.psName === ps || tn5902Named(f.prefix, inst.name) === ps) {
        return { face: f, stage: 'ps', psName: ps, instance: { named: inst, coords: inst.coords } };
      }
    }
  }
  return null;
}

function stageFamilyStyle(statics: IndexedFace[], q: Query): Hit | null {
  const face =
    statics.find((f) => f.family === q.family && f.style === q.style) ?? statics.find((f) => f.legacyFamily === q.family && f.legacyStyle === q.style);
  return face ? { face, stage: 'family-style', psName: face.psName } : null;
}

function stageNormalized(statics: IndexedFace[], q: Query): Hit | null {
  // typographic names (16, 17) paired, or legacy names (1, 2) paired: "Avenir Next Demi Bold" / "Regular"
  const hits = statics.filter(
    (f) => (normalizeFamily(f.family) === q.nf && normalizeStyle(f.style) === q.ns) || (normalizeFamily(f.legacyFamily) === q.nf && normalizeStyle(f.legacyStyle) === q.ns),
  );
  if (hits.length === 0) return null;
  const squash = (s: string): string => s.toLowerCase().replace(/[\s\-_]+/g, '');
  hits.sort((a, b) => {
    const fa = a.family === q.family ? 0 : 1;
    const fb = b.family === q.family ? 0 : 1;
    if (fa !== fb) return fa - fb;
    const sa = squash(a.style) === squash(q.style) ? 0 : 1;
    const sb = squash(b.style) === squash(q.style) ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return Math.abs(faceWeight(a) - q.weight) - Math.abs(faceWeight(b) - q.weight);
  });
  const face = hits[0] as IndexedFace;
  return { face, stage: 'normalized', psName: face.psName };
}

function stageWeight(statics: IndexedFace[], q: Query): Hit | null {
  const fam = statics.filter((f) => familyMatches(f, q));
  if (fam.length === 0) return null;
  const scored = fam.map((f) => {
    const w = faceWeight(f);
    const italicMiss = f.italic === q.italic ? 0 : 1;
    const widthMiss = styleRemainder(f.style) === q.remainder ? 0 : 1;
    return { f, w, key: [italicMiss, widthMiss, cssWeightRank(q.weight, w), Math.abs((f.usWeightClass || w) - q.weight)] };
  });
  scored.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) if ((a.key[i] as number) !== (b.key[i] as number)) return (a.key[i] as number) - (b.key[i] as number);
    return 0;
  });
  const best = scored[0] as (typeof scored)[number];
  const hit: Hit = { face: best.f, stage: 'weight', psName: best.f.psName };
  const remainder = styleRemainder(best.f.style);
  if (best.w !== q.weight || best.f.italic !== q.italic || remainder !== q.remainder) {
    hit.approximate = { weight: best.w, italic: best.f.italic, remainder };
  }
  return hit;
}

function stageVariable(variables: IndexedFace[], q: Query): Hit | null {
  const fam = variables.filter((f) => familyMatches(f, q));
  if (fam.length === 0) return null;
  // named instance whose name equals the style (exact, then normalized), in a face whose italic agrees first
  const ordered = [...fam].sort((a, b) => (a.italic === q.italic ? 0 : 1) - (b.italic === q.italic ? 0 : 1));
  for (const exact of [true, false]) {
    for (const f of ordered) {
      for (const inst of f.variable?.instances ?? []) {
        const ok = exact ? inst.name === q.style : normalizeStyle(inst.name) === q.ns;
        if (ok) return { face: f, stage: 'variable', psName: inst.psName ?? tn5902Named(f.prefix, inst.name), instance: { named: inst, coords: inst.coords } };
      }
    }
  }
  // arbitrary instance: the face whose italic agrees, or one with an ital or slnt axis that can make it agree
  const axesOf = (f: IndexedFace): string[] => (f.variable?.axes ?? []).map((a) => a.tag);
  const face =
    ordered.find((f) => f.italic === q.italic) ??
    (q.italic ? ordered.find((f) => axesOf(f).includes('ital') || axesOf(f).includes('slnt')) : ordered.find((f) => axesOf(f).includes('ital')));
  if (!face || !face.variable) return null;
  const coords: Record<string, number> = {};
  for (const a of face.variable.axes) coords[a.tag] = a.def;
  const wght = face.variable.axes.find((a) => a.tag === 'wght');
  if (wght) coords.wght = Math.min(wght.max, Math.max(wght.min, q.weight));
  const ital = face.variable.axes.find((a) => a.tag === 'ital');
  const slnt = face.variable.axes.find((a) => a.tag === 'slnt');
  if (face.italic !== q.italic) {
    if (ital) coords.ital = q.italic ? Math.min(1, ital.max) : Math.max(0, ital.min);
    else if (slnt) coords.slnt = q.italic ? slnt.min : slnt.def;
  }
  // a named instance at exactly these coordinates keeps its own name
  const same = face.variable.instances.find((i) => Object.keys(coords).every((t) => Math.abs((i.coords[t] ?? NaN) - (coords[t] as number)) < 1e-3));
  if (same) return { face, stage: 'variable', psName: same.psName ?? tn5902Named(face.prefix, same.name), instance: { named: same, coords: same.coords } };
  return { face, stage: 'variable', psName: tn5902Arbitrary(face.prefix, face.variable.axes, coords), instance: { named: null, coords } };
}

/** The ordered PostScript names the runtime tries with app.fonts.getFontsByPostScriptName (TN5902 included). */
export function candidatesFor(q: Query, hit: Hit | null): string[] {
  const list: string[] = [];
  if (hit) list.push(hit.psName);
  if (q.postScriptName) list.push(q.postScriptName);
  if (hit?.face.variable && hit.instance) {
    const { named, coords } = hit.instance;
    if (named) {
      if (named.psName) list.push(named.psName);
      list.push(tn5902Named(hit.face.prefix, named.name));
    }
    list.push(tn5902Arbitrary(hit.face.prefix, hit.face.variable.axes, coords));
  }
  if (hit && hit.face.psName && !hit.face.variable) list.push(hit.face.psName);
  if (isSfPro(q.family)) list.push(...sfProCandidates(q.family, q.style));
  const guess = `${psStrip(q.family)}-${psStyleSuffix(q.style)}`;
  list.push(guess);
  if (guess.endsWith('-Regular')) list.push(psStrip(q.family));
  const seen = new Set<string>();
  return list.filter((n) => {
    if (!n || n.endsWith('-') || n.endsWith('_') || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
}

function resolvedFrom(q: Query, hit: Hit): ResolvedFont {
  const m = faceMetrics(hit.face, hit.instance ? hit.psName : undefined);
  return {
    file: hit.face.file,
    faceIndex: hit.face.faceIndex,
    psName: hit.psName,
    stage: hit.stage,
    candidates: candidatesFor(q, hit),
    metrics: refMetrics(m),
  };
}

export interface MatchDetail {
  resolved: ResolvedFont;
  face: IndexedFace | null; // the index face (null for unresolved)
  approximate?: { weight: number; italic: boolean; remainder: string };
  instance?: { name: string | null; coords: Record<string, number> };
  fallback?: { file: string; psName: string; family: string };
  /** set when the vendored fallback faces were not found (the folders tried) */
  fallbackMissing?: { tried: string[] };
}

/**
 * Matches a style against an index and explains the result (the doctor prints this). `resolved.stage` records
 * the stage that hit; unresolved styles come back as fallback(style).
 */
export function matchDetail(input: MatchInput, index: FontIndexEx = defaultIndex()): MatchDetail {
  const q = toQuery(input);
  const visible = index.faces.filter((f) => !f.hidden && existsSyncCached(f.file));
  const statics = visible.filter((f) => !f.variable);
  const variables = visible.filter((f) => f.variable);
  let hit = stagePs(visible, q) ?? stageFamilyStyle(statics, q) ?? stageNormalized(statics, q);
  if (!hit) {
    const w = stageWeight(statics, q);
    if (w && !w.approximate) hit = w;
    else hit = stageVariable(variables, q) ?? w;
  }
  if (!hit) {
    const fb = fallbackDetail(q);
    return fb;
  }
  const out: MatchDetail = { resolved: resolvedFrom(q, hit), face: hit.face };
  if (hit.approximate) {
    out.approximate = hit.approximate;
    out.resolved.approximate = hit.approximate;
  }
  if (hit.instance) out.instance = { name: hit.instance.named?.name ?? null, coords: hit.instance.coords };
  return out;
}

const existsMemo = new Map<string, boolean>();
function existsSyncCached(file: string): boolean {
  let v = existsMemo.get(file);
  if (v === undefined) {
    v = existsSync(file);
    existsMemo.set(file, v);
  }
  return v;
}

/** Section 4 contract: `match(style): FontRef['resolved']`. An unresolved style returns fallback(style). */
export function match(style: MatchInput, index?: FontIndexEx): ResolvedFont {
  return matchDetail(style, index).resolved;
}

/** True when the requested family is Roboto-like; every other family falls back to Inter. */
function wantsRoboto(q: Query): boolean {
  return /roboto/i.test(q.family);
}

/** Reference metrics of the vendored Regular faces (Inter 3.19, Roboto), for when the vendored files are not found. */
export const VENDORED_REFERENCE_METRICS = {
  inter: { upm: 2816, asc: 2728, desc: 680, lineGap: 0, capHeight: 2048, xHeight: 1536 },
  roboto: { upm: 2048, asc: 1900, desc: 500, lineGap: 0, capHeight: 1456, xHeight: 1082 },
} as const;

function fallbackDetail(q: Query): MatchDetail {
  const vix = vendoredIndex();
  const family = wantsRoboto(q) ? 'roboto' : 'inter';
  const statics = vix.faces.filter((f) => !f.variable && normalizeFamily(f.family) === family);
  if (statics.length === 0) {
    // the vendored faces are missing (a copied dist without fonts/vendor, AEB_FONTS_VENDOR_DIR unset): the font stays
    // unresolved with the requested names and the built-in reference metrics, file '' (the caller reports
    // FONT_FALLBACK_MISSING; the preview then draws the text with the backend's own default face)
    const candidates = candidatesFor(q, null);
    const resolved: ResolvedFont = {
      file: '',
      faceIndex: 0,
      psName: candidates[0] ?? `${q.family.replace(/\s+/g, '')}-Regular`,
      stage: 'unresolved',
      candidates,
      metrics: { ...VENDORED_REFERENCE_METRICS[family] },
    };
    return { resolved, face: null, fallbackMissing: { tried: vendorFontCandidates() } };
  }
  const fq: Query = { ...q, nf: family, family: family === 'roboto' ? 'Roboto' : 'Inter' };
  const w = stageWeight(statics, fq) as Hit;
  const m = faceMetrics(w.face);
  const candidates = candidatesFor(q, null);
  const resolved: ResolvedFont = {
    file: w.face.file,
    faceIndex: w.face.faceIndex,
    psName: candidates[0] ?? w.face.psName,
    stage: 'unresolved',
    candidates,
    metrics: refMetrics(m),
  };
  return { resolved, face: null, fallback: { file: w.face.file, psName: w.face.psName, family: w.face.family } };
}

/**
 * Section 4 contract: `fallback(style): FontRef['resolved']`. The vendored Inter (every family but Roboto) or
 * Roboto face nearest in weight with the same italic bit. `file` and `metrics` are the fallback face (what the
 * preview draws), `psName` and `candidates` stay the requested font's names (what After Effects is asked for),
 * and the stage is always 'unresolved', which the doctor reports as FONT_SUBSTITUTED.
 */
export function fallback(style: MatchInput): ResolvedFont {
  return fallbackDetail(toQuery(style)).resolved;
}

/** The fallback face itself (file, PostScript name, family) for a style. */
export function fallbackFace(style: MatchInput): { file: string; psName: string; family: string } | null {
  return fallbackDetail(toQuery(style)).fallback ?? null;
}
