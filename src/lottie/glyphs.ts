// chars[] glyph outlines (ARCHITECTURE.md section 8, Text): fontkit outlines at size 100 in Bodymovin's conventions,
// so every backend draws text from the projection itself and never from its own font lookup. Conventions: one entry per
// (character, fFamily, style) with `size` 100, `w` the advance in px at size 100, `style` equal to the fonts.list fStyle,
// `data.shapes` one 'gr' group of closed 'sh' paths, baseline-left origin, y down, tangents relative to their vertex
// (Bodymovin's textShapeHelper.jsx and lottie-web's FontManager.getCharData, verified source). Quadratic TrueType
// segments are raised to cubics exactly (control points at 2/3).
//
// Kerning: Skottie and lottie-web advance every glyph by its chars[] `w` and read no kerning table, so a pair the face kerns is
// carried by the advance itself. Every glyph that kerns against the next one in a text gets a chars[] entry of its own, under a
// private-use code point, with the same outline and the kerned advance, and the text document names that code point. Tracking,
// keyed or not, adds to `w` in both engines, as it adds to the kerned advance in After Effects (measured on "Today", 2026-10-31:
// handoff/motion-example-03 frames 6 to 59). A text with no kerned pair keeps its string and its entries exactly.
import * as fontkit from 'fontkit';
import type { FontkitCollection, FontkitFont } from 'fontkit';
import type { AeirProject, FontRef, RenderFont, TextDocument } from '../ir/types.ts';
import { round3 } from '../shared/index.ts';
import { isKeyed } from './keys.ts';
import type { Char, LottieShape } from './types.ts';

/** The optional extras the fonts module's RenderFontEx carries; read when present, never required. */
interface RenderFontExtras {
  substituted?: boolean;
  ascent?: number;
  variation?: Record<string, number>;
  psName?: string;
  facePsName?: string;
}

/** The names the projection writes for a FontRef: text documents reference fName, chars match fFamily + fStyle. */
export interface LottieFontNames {
  fName: string;
  fFamily: string;
  fStyle: string;
}

/**
 * Lottie names for every FontRef of a document. fName is the PostScript name (unique per document, suffixed when two
 * refs share one); fFamily and fStyle are the FontRef's family and style, made unique per pair so two refs never share
 * one chars[] key.
 */
export function lottieFontNames(fonts: FontRef[]): Map<string, LottieFontNames> {
  const out = new Map<string, LottieFontNames>();
  const usedNames = new Set<string>();
  const usedPairs = new Set<string>();
  for (const ref of fonts) {
    let fName = ref.postScriptName ?? ref.resolved?.psName ?? ref.id;
    for (let n = 2; usedNames.has(fName); n++) fName = `${ref.postScriptName ?? ref.id}-${n}`;
    usedNames.add(fName);
    let fStyle = ref.style;
    for (let n = 2; usedPairs.has(`${ref.family}\u0000${fStyle}`); n++) fStyle = `${ref.style} ${n}`;
    usedPairs.add(`${ref.family}\u0000${fStyle}`);
    out.set(ref.id, { fName, fFamily: ref.family, fStyle });
  }
  return out;
}

function psOf(f: FontkitFont): string {
  const v = f.postscriptName;
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return Buffer.from(v).toString('latin1');
  return '';
}

function isCollection(x: FontkitFont | FontkitCollection): x is FontkitCollection {
  return Array.isArray((x as FontkitCollection).fonts);
}

/** The fontkit face for a RenderFont: one face, or the matching face of a collection; the variation applied. */
export function openRenderFont(rf: RenderFont, ref?: FontRef): FontkitFont {
  const extras = rf as RenderFont & RenderFontExtras;
  const parsed = fontkit.create(rf.bytes instanceof Buffer ? rf.bytes : Buffer.from(rf.bytes.buffer, rf.bytes.byteOffset, rf.bytes.byteLength));
  let font: FontkitFont | undefined;
  if (isCollection(parsed)) {
    const wanted = [extras.facePsName, extras.psName, ref?.resolved?.psName, ref?.postScriptName].filter((x): x is string => typeof x === 'string' && x.length > 0);
    for (const ps of wanted) {
      font = parsed.fonts.find((f) => psOf(f) === ps);
      if (font) break;
    }
    if (!font && ref?.resolved) font = parsed.fonts[ref.resolved.faceIndex];
    if (!font) {
      const style = (ref?.style ?? rf.style).toLowerCase();
      font = parsed.fonts.find((f) => (f.subfamilyName ?? '').toLowerCase() === style) ?? parsed.fonts[0];
    }
  } else {
    font = parsed;
  }
  if (!font) throw new Error(`font ${rf.id} has no faces`);
  if (extras.variation && Object.keys(extras.variation).length) {
    try {
      font = font.getVariation(extras.variation);
    } catch {
      // a face without the axes keeps its default instance
    }
  }
  return font;
}

/** 100 * hhea ascender / upm: the Lottie fonts.list `ascent` of a face. */
export function faceAscent(font: FontkitFont): number {
  const upm = font.unitsPerEm || 1000;
  return (100 * font.ascent) / upm;
}

type Pt = [number, number];
interface Vtx { p: Pt; cin: Pt; cout: Pt }

const EPS = 1e-9;

function same(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;
}

/**
 * A fontkit glyph path as closed Bezier contours in Lottie space: scaled by `scale` (100 / upm), y flipped, tangents
 * relative to their vertex. Exported for the tests, which compare it against fontkit's own commands.
 */
export function glyphContours(commands: { command: string; args: number[] }[], scale: number): { v: Pt[]; i: Pt[]; o: Pt[] }[] {
  const contours: Vtx[][] = [];
  let cur: Vtx[] = [];
  const tx = (x: number, y: number): Pt => [x * scale, -y * scale];
  const finish = (): void => {
    if (cur.length >= 2) {
      const first = cur[0] as Vtx;
      const last = cur[cur.length - 1] as Vtx;
      if (same(first.p, last.p)) {
        first.cin = last.cin;
        cur.pop();
      }
    }
    if (cur.length >= 2) contours.push(cur);
    cur = [];
  };
  for (const c of commands) {
    const a = c.args;
    switch (c.command) {
      case 'moveTo': {
        finish();
        const p = tx(a[0] ?? 0, a[1] ?? 0);
        cur.push({ p, cin: p, cout: p });
        break;
      }
      case 'lineTo': {
        const p = tx(a[0] ?? 0, a[1] ?? 0);
        if (cur.length === 0) cur.push({ p, cin: p, cout: p });
        else cur.push({ p, cin: p, cout: p });
        break;
      }
      case 'quadraticCurveTo': {
        const prev = cur[cur.length - 1];
        const q = tx(a[0] ?? 0, a[1] ?? 0);
        const p = tx(a[2] ?? 0, a[3] ?? 0);
        if (!prev) {
          cur.push({ p, cin: p, cout: p });
          break;
        }
        prev.cout = [prev.p[0] + (2 / 3) * (q[0] - prev.p[0]), prev.p[1] + (2 / 3) * (q[1] - prev.p[1])];
        cur.push({ p, cin: [p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1])], cout: p });
        break;
      }
      case 'bezierCurveTo': {
        const prev = cur[cur.length - 1];
        const c1 = tx(a[0] ?? 0, a[1] ?? 0);
        const c2 = tx(a[2] ?? 0, a[3] ?? 0);
        const p = tx(a[4] ?? 0, a[5] ?? 0);
        if (!prev) {
          cur.push({ p, cin: p, cout: p });
          break;
        }
        prev.cout = c1;
        cur.push({ p, cin: c2, cout: p });
        break;
      }
      case 'closePath':
        finish();
        break;
      default:
        break;
    }
  }
  finish();
  return contours.map((vs) => ({
    v: vs.map((x) => [x.p[0], x.p[1]] as Pt),
    i: vs.map((x) => [x.cin[0] - x.p[0], x.cin[1] - x.p[1]] as Pt),
    o: vs.map((x) => [x.cout[0] - x.p[0], x.cout[1] - x.p[1]] as Pt),
  }));
}

function r3(p: Pt): number[] {
  return [round3(p[0]), round3(p[1])];
}

/** One chars[] entry for a code point of a face. */
export function charFor(font: FontkitFont, ch: string, names: { fFamily: string; fStyle: string }): Char | null {
  const cp = ch.codePointAt(0);
  if (cp === undefined || !font.hasGlyphForCodePoint(cp)) return null;
  const glyph = font.glyphForCodePoint(cp);
  if (!glyph || glyph.id === 0) return null;
  const scale = 100 / (font.unitsPerEm || 1000);
  const contours = glyphContours(glyph.path.commands, scale);
  const data: Char['data'] = {};
  if (contours.length) {
    const it: LottieShape[] = contours.map((c, n) => ({
      ty: 'sh', ind: n, ix: n + 1, nm: `Path ${n + 1}`, mn: 'ADBE Vector Shape - Group', hd: false,
      ks: { a: 0, k: { c: true, v: c.v.map(r3), i: c.i.map(r3), o: c.o.map(r3) }, ix: 2 },
    }));
    data.shapes = [{ ty: 'gr', nm: ch, np: it.length, cix: 2, bm: 0, ix: 1, mn: 'ADBE Vector Group', hd: false, it }];
  }
  return { ch, size: 100, style: names.fStyle, fFamily: names.fFamily, w: round3(glyph.advanceWidth * scale), data };
}

const SKIP = new Set([0x0d, 0x0a, 0x03, 0x2028, 0x2029]);

function docsOf(a: { k: TextDocument } | { keys: { v: TextDocument }[] }): TextDocument[] {
  return isKeyed(a as never) ? (a as { keys: { v: TextDocument }[] }).keys.map((k) => k.v) : [(a as { k: TextDocument }).k];
}

/**
 * The string a text document draws. lottie-web breaks a line only on \r and \u0003, and \n would be a missing glyph. All caps are
 * applied here: lottie-web reads no `ca` (5.13.0 has no such read), and a private-use code point has no upper case, so neither
 * engine could apply them after the substitution. Small caps stay as typed, for the engines.
 */
export function drawnText(d: TextDocument): string {
  const text = d.text.replace(/\r\n|\n/g, '\r');
  return d.caps === 'ALL' ? text.toUpperCase() : text;
}

/** Features that replace glyphs: chars[] draws the plain outline of each code point, so a pair is read between those two. */
const PLAIN_GLYPHS: Record<string, boolean> = { calt: false, clig: false, liga: false, rclt: false };

/** The kerning of a pair in font units, added to the first glyph's advance: the face's GPOS (or `kern` table) through fontkit. */
export function pairKern(font: FontkitFont, a: string, b: string): number {
  try {
    const run = font.layout(a + b, PLAIN_GLYPHS);
    const first = run.glyphs[0];
    const at = run.positions[0];
    if (run.glyphs.length !== Array.from(a + b).length || !first || !at) return 0;
    return at.xAdvance - first.advanceWidth;
  } catch {
    return 0; // a table fontkit cannot read kerns nothing, in the preview only
  }
}

const KERN_FIRST = 0xe000;
const KERN_LAST = 0xf8ff;

/** Hands out the code points of kerned glyphs, one per (face, character, kerning), past whatever the document's text uses. */
class KernCodes {
  next = KERN_FIRST;
  readonly taken: Set<number>;
  full = false;
  constructor(taken: Set<number>) {
    this.taken = taken;
  }
  take(): number | null {
    while (this.next <= KERN_LAST && this.taken.has(this.next)) this.next++;
    if (this.next > KERN_LAST) {
      this.full = true;
      return null;
    }
    return this.next++;
  }
}

/**
 * The kerned advance of each glyph of one string, in font units added to the advance, code point by code point. A pair never
 * crosses a line break. A space stays a space, because both engines break lines on it, so what a space kerns against the next
 * glyph moves to the glyph before the space, which is the same position for every ink; a line that starts with such a space
 * has no glyph to carry it and loses that pair.
 */
export function kernsOf(font: FontkitFont, cps: string[], cache: Map<string, number>): number[] {
  const out: number[] = cps.map(() => 0);
  const breaks = (c: string | undefined): boolean => c === undefined || SKIP.has(c.codePointAt(0) as number);
  for (let i = 0; i + 1 < cps.length; i++) {
    const a = cps[i] as string;
    const b = cps[i + 1] as string;
    if (breaks(a) || breaks(b)) continue;
    const key = `${a}\u0000${b}`;
    let k = cache.get(key);
    if (k === undefined) cache.set(key, (k = pairKern(font, a, b)));
    if (k === 0) continue;
    let at = i;
    while (at >= 0 && cps[at] === ' ') at--;
    if (at >= 0 && !breaks(cps[at])) out[at] = (out[at] as number) + k;
  }
  return out;
}

/** The strings every text layer sets, per FontRef id, in document order. Small caps are left to the engines and stay unkerned. */
function textsUsed(doc: AeirProject): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      if (layer.kind !== 'text') continue;
      for (const d of docsOf(layer.doc as never)) {
        if (d.caps === 'SMALL') continue;
        let set = out.get(d.font);
        if (!set) out.set(d.font, (set = new Set()));
        set.add(drawnText(d));
      }
    }
  }
  return out;
}

/** The characters every text layer draws, per FontRef id (caps applied; runs collapse to the base font in the preview). */
export function charsUsed(doc: AeirProject): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      if (layer.kind !== 'text') continue;
      for (const d of docsOf(layer.doc as never)) {
        let set = out.get(d.font);
        if (!set) out.set(d.font, (set = new Set()));
        const variants = d.caps === 'ALL' || d.caps === 'SMALL' ? [d.text, d.text.toUpperCase()] : [d.text];
        for (const text of variants) {
          for (const ch of text) {
            const cp = ch.codePointAt(0) as number;
            if (!SKIP.has(cp)) set.add(ch);
          }
        }
      }
    }
  }
  return out;
}

export interface GlyphBuild {
  chars: Char[];
  /** Font id -> characters the face has no glyph for. */
  missing: Map<string, string[]>;
  /** Font ids used by text layers that have no RenderFont. */
  noFont: string[];
  /** Font id -> the face's ascent (100 * hhea ascender / upm). */
  ascent: Map<string, number>;
  /** Font ids whose RenderFont is a substitute (flagged by the fonts module, or a different family). */
  substituted: string[];
  /** Font id -> the parse error, for faces fontkit could not read. */
  unreadable: Map<string, string>;
  /** Font id -> drawnText -> the string with its kerned glyphs. Only strings that kern are here. */
  kerned: Map<string, Map<string, string>>;
  /** Pairs left unkerned because the private-use block ran out. */
  kernDropped: number;
}

/** Rewrites the strings of one face that kern, and adds their chars[] entries to `out`. */
function kernFace(font: FontkitFont, fontId: string, texts: Set<string>, plain: Map<string, Char>, codes: KernCodes, out: GlyphBuild): void {
  const pairs = new Map<string, number>();
  const glyphOf = new Map<string, string>(); // character and kerning -> the code point that draws them
  const scale = 100 / (font.unitsPerEm || 1000);
  const kerned = new Map<string, string>();
  for (const text of texts) {
    const cps = Array.from(text);
    const kerns = kernsOf(font, cps, pairs);
    if (kerns.every((k) => k === 0)) continue;
    const drawn = cps.map((ch, i) => {
      const k = kerns[i] as number;
      const base = plain.get(ch);
      if (k === 0 || !base) return ch;
      const key = `${ch}\u0000${k}`;
      let code = glyphOf.get(key);
      if (code === undefined) {
        const cp = codes.take();
        if (cp === null) {
          out.kernDropped++;
          return ch;
        }
        code = String.fromCodePoint(cp);
        glyphOf.set(key, code);
        out.chars.push({ ...base, ch: code, w: round3(base.w + k * scale), of: ch });
      }
      return code;
    });
    kerned.set(text, drawn.join(''));
  }
  if (kerned.size) out.kerned.set(fontId, kerned);
}

/** chars[] plus what the projection reports about them. */
export function buildGlyphs(doc: AeirProject, fonts: RenderFont[]): GlyphBuild {
  const names = lottieFontNames(doc.fonts);
  const byId = new Map(fonts.map((f) => [f.id, f]));
  const refs = new Map(doc.fonts.map((f) => [f.id, f]));
  const out: GlyphBuild = { chars: [], missing: new Map(), noFont: [], ascent: new Map(), substituted: [], unreadable: new Map(), kerned: new Map(), kernDropped: 0 };
  const used = charsUsed(doc);
  const texts = textsUsed(doc);
  // an icon font can live in the private-use block: its code points stay what the text means
  const codes = new KernCodes(new Set([...used.values()].flatMap((set) => [...set].map((ch) => ch.codePointAt(0) as number))));
  for (const [fontId, set] of used) {
    const rf = byId.get(fontId);
    const ref = refs.get(fontId);
    const n = names.get(fontId);
    if (!rf || !n) {
      out.noFont.push(fontId);
      continue;
    }
    const extras = rf as RenderFont & RenderFontExtras;
    if (extras.substituted === true || (ref && ref.resolved?.stage === 'unresolved') || (ref && rf.family.toLowerCase() !== ref.family.toLowerCase())) {
      out.substituted.push(fontId);
    }
    let font: FontkitFont;
    try {
      font = openRenderFont(rf, ref);
    } catch (e) {
      out.unreadable.set(fontId, (e as Error).message);
      continue;
    }
    out.ascent.set(fontId, typeof extras.ascent === 'number' && Number.isFinite(extras.ascent) ? extras.ascent : faceAscent(font));
    const missing: string[] = [];
    const plain = new Map<string, Char>();
    for (const ch of [...set].sort()) {
      const c = charFor(font, ch, n);
      if (c) {
        out.chars.push(c);
        plain.set(ch, c);
      } else missing.push(ch);
    }
    if (missing.length) out.missing.set(fontId, missing);
    kernFace(font, fontId, texts.get(fontId) ?? new Set(), plain, codes, out);
  }
  return out;
}

/** The contract of section 4: chars[] glyph outlines for every character the document's text layers draw. */
export function glyphs(doc: AeirProject, fonts: RenderFont[]): Char[] {
  return buildGlyphs(doc, fonts).chars;
}
