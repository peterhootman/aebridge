// Text: TextDocument, CharacterRange, FontObject, app.fonts, and the fake's layout model.
//
// Measured behaviors modeled here (p03): "\n", "\r" and "\r\n" all read back as one "\r"; setting `leading`
// turns autoLeading off and with autoLeading on `leading` reads 1.2 x size; addBoxText centres the box on the
// anchor (boxTextPos = [-w/2, -h/2]); box text's first baseline sits ascent(font) x size below the box top under
// BoxFirstBaselineAlignment.ASCENT (Helvetica 0.719 em, Georgia 0.756, Zapfino 1.69), and
// boxFirstBaselineAlignmentMinimum is an absolute offset from the box top (0 restores ASCENT); point text's
// origin is the start of the first baseline; a bogus PostScript name reads back as set with
// fontObject.isSubstitute true in the same run and getFontsByPostScriptName(bogus).length 1 afterwards.
// Advance widths are Helvetica's AFM widths for every face (exact for the measured Helvetica lines, 'Hxg' 113.81
// and 'line two' 217 at 64 px; an estimate for other faces).
// Documented or likely (not measured): `setValue(string)` on Source Text keeps the document's attributes but
// resets every character run, and assigning TextDocument.text resets the runs of that document (google's host
// lost its runs this way, section 6.2 60-text); the fake models both and records the 'text-setvalue-order' trap.
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import type { FontSpec } from '../types.ts';
import { aeError, LQ, paramError, RQ } from '../types.ts';
import { AutoKernType, BaselineDirection, BoxAutoFitPolicy, BoxFirstBaselineAlignment, BoxVerticalAlignment, ComposerEngine, DigitSet, enumName, FontBaselineOption, FontCapsOption, FontTechnology, FontType, LeadingType, LineJoinType, LineOrientation, ParagraphDirection, ParagraphJustification } from './enums.ts';

export const DEFAULT_FONTS: FontSpec[] = [
  { postScriptName: 'Helvetica', family: 'Helvetica', style: 'Regular', ascent: 46.02 / 64, location: '/System/Library/Fonts/Helvetica.ttc' },
  { postScriptName: 'Helvetica-Bold', family: 'Helvetica', style: 'Bold', ascent: 46.02 / 64, location: '/System/Library/Fonts/Helvetica.ttc' },
  { postScriptName: 'Helvetica-Oblique', family: 'Helvetica', style: 'Oblique', ascent: 46.02 / 64, location: '/System/Library/Fonts/Helvetica.ttc' },
  { postScriptName: 'Georgia', family: 'Georgia', style: 'Regular', ascent: 48.38 / 64, location: '/System/Library/Fonts/Supplemental/Georgia.ttf' },
  { postScriptName: 'Georgia-Bold', family: 'Georgia', style: 'Bold', ascent: 48.38 / 64, location: '/System/Library/Fonts/Supplemental/Georgia Bold.ttf' },
  { postScriptName: 'Zapfino', family: 'Zapfino', style: 'Regular', ascent: 108.16 / 64, location: '/System/Library/Fonts/Supplemental/Zapfino.ttf', fontType: 12613 },
  { postScriptName: 'ArialMT', family: 'Arial', style: 'Regular', ascent: 0.716, location: '/System/Library/Fonts/Supplemental/Arial.ttf' },
  { postScriptName: 'Arial-BoldMT', family: 'Arial', style: 'Bold', ascent: 0.716, location: '/System/Library/Fonts/Supplemental/Arial Bold.ttf' },
  { postScriptName: 'Times-Roman', family: 'Times', style: 'Roman', ascent: 0.683, location: '/System/Library/Fonts/Times.ttc' },
];

// First-baseline offsets per BoxFirstBaselineAlignment, measured at 64 px (p03), as em fractions. LEADING is
// the leading itself; Zapfino's LEGACY_METRIC threw in AE and is modeled as ASCENT.
const ALIGN_TABLE: Record<string, Record<string, number>> = {
  Helvetica: { ASCENT: 46.02, CAP_HEIGHT: 45.95, EM_BOX: 54.95, LEGACY_METRIC: 71.78, MINIMUM_VALUE_ASIAN: -8.94, MINIMUM_VALUE_ROMAN: 0, TYPO_ASCENT: 48, X_HEIGHT: 33.47 },
  Georgia: { ASCENT: 48.38, CAP_HEIGHT: 44.35, EM_BOX: 54.17, LEGACY_METRIC: 68.78, MINIMUM_VALUE_ASIAN: -5.79, MINIMUM_VALUE_ROMAN: 0, TYPO_ASCENT: 48.41, X_HEIGHT: 30.78 },
  Zapfino: { ASCENT: 108.16, CAP_HEIGHT: 74.78, EM_BOX: 67.52, LEGACY_METRIC: 108.16, MINIMUM_VALUE_ASIAN: 40.64, MINIMUM_VALUE_ROMAN: 0, TYPO_ASCENT: 108.32, X_HEIGHT: 35.2 },
};

// Helvetica AFM advance widths for U+0020..U+007E in 1/1000 em; other code points use 556.
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];

export function advanceEm(ch: string): number {
  const c = ch.charCodeAt(0);
  if (c >= 0x20 && c <= 0x7e) return (HELVETICA_WIDTHS[c - 0x20] as number) / 1000;
  return 0.556;
}

/** Converts every line break form to the single "\r" AE stores (measured p03). */
export function normalizeBreaks(s: string): string {
  return s.replace(/\r\n|\n/g, '\r');
}

export type RGB = [number, number, number];

export interface CharAttrs {
  font: string;
  fontSize: number;
  fillColor: RGB;
  strokeColor: RGB;
  strokeWidth: number;
  applyFill: boolean;
  applyStroke: boolean;
  strokeOverFill: boolean;
  tracking: number;
  leading: number;
  autoLeading: boolean;
  baselineShift: number;
  horizontalScale: number;
  verticalScale: number;
  tsume: number;
  fauxBold: boolean;
  fauxItalic: boolean;
  allCaps: boolean;
  smallCaps: boolean;
  superscript: boolean;
  subscript: boolean;
}

const CHAR_KEYS: (keyof CharAttrs)[] = [
  'font', 'fontSize', 'fillColor', 'strokeColor', 'strokeWidth', 'applyFill', 'applyStroke', 'strokeOverFill',
  'tracking', 'leading', 'autoLeading', 'baselineShift', 'horizontalScale', 'verticalScale', 'tsume', 'fauxBold',
  'fauxItalic', 'allCaps', 'smallCaps', 'superscript', 'subscript',
];

export interface TextState extends CharAttrs {
  text: string;
  justification: string; // ParagraphJustification name
  boxText: boolean;
  boxTextSize: [number, number];
  boxTextPos: [number, number];
  boxFirstBaselineAlignment: string;
  boxFirstBaselineAlignmentMinimum: number;
  boxVerticalAlignment: string;
  boxAutoFitPolicy: string;
  runs: { start: number; end: number; attrs: Partial<CharAttrs> }[];
  /** Paragraph and character attributes the fake stores without modeling their layout effect. */
  extra: Record<string, number | boolean>;
}

/** Stored attributes with their defaults (enum values as AE numbers); none affects the fake's layout. */
export const EXTRA_ATTRS: Record<string, number | boolean> = {
  spaceBefore: 0, spaceAfter: 0, firstLineIndent: 0, startIndent: 0, endIndent: 0, kerning: 0, ligature: false,
  noBreak: false, everyLineComposer: false, hangingRoman: false, autoHyphenate: true,
  fontCapsOption: 11012, fontBaselineOption: 11212, autoKernType: 11413, lineJoinType: 11812, composerEngine: 10413,
  digitSet: 12012, direction: 10212, leadingType: 10812, baselineDirection: 11612, lineOrientation: 13212,
};

/** The members of a character range that the fake keeps in `extra` (p49 run_writes: each is a run's own). */
const RUN_EXTRA = ['ligature', 'kerning', 'digitSet', 'fontCapsOption', 'fontBaselineOption', 'autoKernType', 'lineJoinType', 'baselineDirection', 'noBreak'] as const;

export function defaultTextState(text = ''): TextState {
  return {
    text: normalizeBreaks(text),
    font: 'ArialMT',
    fontSize: 36,
    fillColor: [1, 1, 1],
    strokeColor: [0, 0, 0],
    strokeWidth: 1,
    applyFill: true,
    applyStroke: false,
    strokeOverFill: true,
    tracking: 0,
    leading: 43.2,
    autoLeading: true,
    baselineShift: 0,
    horizontalScale: 1,
    verticalScale: 1,
    tsume: 0,
    fauxBold: false,
    fauxItalic: false,
    allCaps: false,
    smallCaps: false,
    superscript: false,
    subscript: false,
    justification: 'LEFT_JUSTIFY',
    boxText: false,
    boxTextSize: [0, 0],
    boxTextPos: [0, 0],
    boxFirstBaselineAlignment: 'ASCENT',
    boxFirstBaselineAlignmentMinimum: 0,
    boxVerticalAlignment: 'TOP',
    boxAutoFitPolicy: 'NONE',
    runs: [],
    extra: { ...EXTRA_ATTRS },
  };
}

export function cloneTextState(s: TextState): TextState {
  return {
    ...s,
    fillColor: [...s.fillColor] as RGB,
    strokeColor: [...s.strokeColor] as RGB,
    boxTextSize: [...s.boxTextSize] as [number, number],
    boxTextPos: [...s.boxTextPos] as [number, number],
    runs: s.runs.map((r) => ({ start: r.start, end: r.end, attrs: { ...r.attrs } })),
    extra: { ...s.extra },
  };
}

export function effectiveLeading(s: CharAttrs): number {
  return s.autoLeading ? Math.round(s.fontSize * 1.2 * 1000) / 1000 : s.leading;
}

export interface Layout {
  lines: { text: string; x0: number; x1: number; y: number }[];
  composedLineCount: number;
  baselineLocs: number[];
  ink: { top: number; left: number; width: number; height: number };
}

function familyOf(host: FakeAe, ps: string): string {
  return host._fonts.find(ps)?.family ?? ps.split('-')[0] ?? ps;
}

function ascentOf(host: FakeAe, ps: string): number {
  const f = host._fonts.find(ps);
  if (f?.ascent !== undefined) return f.ascent;
  return 46.02 / 64;
}

/** The first baseline below the box top for box text (10.13; p03). */
export function firstBaselineOffset(host: FakeAe, s: TextState): number {
  if (s.boxFirstBaselineAlignmentMinimum > 0) return s.boxFirstBaselineAlignmentMinimum;
  if (s.boxFirstBaselineAlignment === 'LEADING') return effectiveLeading(s);
  const fam = familyOf(host, s.font);
  const table = ALIGN_TABLE[fam];
  if (s.boxFirstBaselineAlignment === 'ASCENT' || !table) return ascentOf(host, s.font) * s.fontSize;
  const v = table[s.boxFirstBaselineAlignment];
  return v === undefined ? ascentOf(host, s.font) * s.fontSize : (v / 64) * s.fontSize;
}

function lineWidth(s: TextState, line: string): number {
  let em = 0;
  for (const ch of line) em += advanceEm(s.allCaps ? ch.toUpperCase() : ch);
  const w = em * s.fontSize * s.horizontalScale + (s.tracking / 1000) * s.fontSize * Math.max(0, line.length - 1);
  return Math.round(w * 100) / 100;
}

/** The fake's composer: line breaks, greedy word wrap for box text, overflow, justification, baselines. */
export function layoutText(host: FakeAe, s: TextState): Layout {
  const lead = effectiveLeading(s);
  const paragraphs = s.text.split(/[\r\u0003]/);
  let raw: string[] = [];
  if (s.boxText) {
    const maxW = s.boxTextSize[0];
    for (const p of paragraphs) {
      const words = p.split(' ');
      let cur = '';
      for (const w of words) {
        const trial = cur === '' ? w : `${cur} ${w}`;
        if (cur !== '' && lineWidth(s, trial) > maxW) {
          raw.push(cur);
          cur = w;
        } else cur = trial;
      }
      raw.push(cur);
    }
  } else raw = paragraphs;
  const lines: Layout['lines'] = [];
  if (s.boxText) {
    const [left, top] = s.boxTextPos;
    const [bw, bh] = s.boxTextSize;
    const fb = firstBaselineOffset(host, s);
    for (let i = 0; i < raw.length; i++) {
      const y = fb + i * lead;
      if (i > 0 && y > bh) break; // the overflowing lines are not composed (Zapfino 64 in 300x150: 1 line, measured)
      const text = raw[i] as string;
      const w = lineWidth(s, text);
      const x0 = s.justification === 'CENTER_JUSTIFY' ? left + (bw - w) / 2 : s.justification === 'RIGHT_JUSTIFY' ? left + bw - w : left;
      lines.push({ text, x0: r2(x0), x1: r2(x0 + w), y: r2(top + y) });
    }
  } else {
    raw.forEach((text, i) => {
      const w = lineWidth(s, text);
      const x0 = s.justification === 'CENTER_JUSTIFY' ? -w / 2 : s.justification === 'RIGHT_JUSTIFY' ? -w : 0;
      lines.push({ text, x0: r2(x0), x1: r2(x0 + w), y: r2(i * lead) });
    });
  }
  const baselineLocs: number[] = [];
  for (const l of lines) baselineLocs.push(l.x0, l.y, l.x1, l.y);
  // Ink: cap top of the first line, side bearings of Helvetica's H (0.067 em) and o (0.043 em), descender
  // depth 0.212 em when the last line has a descender else 0.018 em (p03 point text: -45.91, 4.28, 209.94, 123.89).
  const size = s.fontSize;
  const first = lines[0];
  const last = lines[lines.length - 1];
  let ink = { top: 0, left: 0, width: 0, height: 0 };
  if (first && last) {
    // cap and ascender height 0.7173 em, x-height lines (no ascender) 0.534 em (p03: 'a' over 'b' at 40 px)
    const tall = /[A-Z0-9bdfhklt'"!?/\\|(){}[\]#$%&@]/.test(first.text);
    const top = first.y - (tall ? 0.7173 : 0.534) * size;
    const left = Math.min(...lines.map((l) => l.x0)) + 0.0669 * size;
    const right = Math.max(...lines.map((l) => l.x1)) - 0.0434 * size;
    const desc = /[gjpqy,;]/.test(last.text) ? 0.212 * size : 0.0184 * size;
    ink = { top: r2(top), left: r2(left), width: r2(Math.max(0, right - left)), height: r2(last.y + desc - top) };
  }
  return { lines, composedLineCount: lines.length, baselineLocs, ink };
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** app.fonts' registry: installed faces plus the substitutes AE creates for names it does not have. */
export class FontRegistry {
  readonly installed: FontSpec[];
  readonly substitutes = new Map<string, FontSpec>();
  constructor(fonts: FontSpec[]) {
    this.installed = fonts;
  }
  find(ps: string): FontSpec | undefined {
    return this.installed.find((f) => f.postScriptName === ps) ?? this.substitutes.get(ps);
  }
  isInstalled(ps: string): boolean {
    return this.installed.some((f) => f.postScriptName === ps);
  }
  /** Registers the substitute AE creates the moment a missing name is used on a layer (measured p03). */
  use(ps: string): void {
    if (!this.isInstalled(ps) && !this.substitutes.has(ps)) {
      this.substitutes.set(ps, { postScriptName: ps, family: ps.split('-')[0] ?? ps, style: ps.split('-')[1] ?? 'Regular' });
    }
  }
}

export class FontObjectApi extends ApiObject {
  readonly _spec: FontSpec;
  readonly _substitute: boolean;
  constructor(host: FakeAe, spec: FontSpec, substitute: boolean) {
    super(host);
    this._spec = spec;
    this._substitute = substitute;
  }
  _path(): string {
    return `font:${this._spec.postScriptName}`;
  }
  _className(): string {
    return 'Font';
  }
  override _hasMember(name: string): boolean {
    if (name === 'hasGlyphsFor') return this._host._version >= 25.1;
    return true;
  }
  get postScriptName(): string {
    return this._spec.postScriptName;
  }
  get familyName(): string {
    return this._spec.family;
  }
  get styleName(): string {
    return this._spec.style;
  }
  get fullName(): string {
    return `${this._spec.family} ${this._spec.style}`;
  }
  get nativeFamilyName(): string {
    return this._spec.family;
  }
  get nativeStyleName(): string {
    return this._spec.style;
  }
  get isSubstitute(): boolean {
    return this._substitute;
  }
  get location(): string {
    return this._substitute ? '' : (this._spec.location ?? '');
  }
  get technology(): number {
    return FontTechnology['TT'] as number;
  }
  /** 12613 for the collections and 12619 for Georgia, measured p03 (Helvetica.ttc, Zapfino, Georgia.ttf). */
  get type(): number {
    if (this._spec.fontType !== undefined) return this._spec.fontType;
    return (/\.ttc$/i.test(this._spec.location ?? '') ? FontType['TT_COLLECTION'] : FontType['TRUETYPE']) as number;
  }
  get version(): string {
    return '1.0';
  }
  get fontID(): number {
    return this._host._fonts.installed.indexOf(this._spec) + 1;
  }
  get isFromAdobeFonts(): boolean {
    return false;
  }
  get hasDesignAxes(): boolean {
    return false;
  }
  get writingScripts(): string[] {
    return ['Roman'];
  }
  hasGlyphsFor(text: unknown): boolean {
    return !this._substitute && /^[\x20-\x7e\r\n -ÿ]*$/.test(String(text));
  }
}

/** app.fonts (24.0+). */
export class FontsApi extends ApiObject {
  _freeze = false;
  _path(): string {
    return 'app.fonts';
  }
  _className(): string {
    return 'Fonts';
  }
  override _hasMember(name: string): boolean {
    const v = this._host._version;
    if (name === 'freezeSyncSubstitutedFonts') return v >= 24.6;
    if (name === 'usedFonts' || name === 'missingOrSubstitutedFonts') return v >= 24.5;
    return true;
  }
  get allFonts(): FontObjectApi[][] {
    const fams = new Map<string, FontObjectApi[]>();
    for (const f of this._host._fonts.installed) {
      const list = fams.get(f.family) ?? [];
      list.push(new FontObjectApi(this._host, f, false));
      fams.set(f.family, list);
    }
    return [...fams.values()];
  }
  getFontsByPostScriptName(name: unknown): FontObjectApi[] {
    const ps = String(name);
    const reg = this._host._fonts;
    const inst = reg.installed.filter((f) => f.postScriptName === ps).map((f) => new FontObjectApi(this._host, f, false));
    if (inst.length) return inst;
    const sub = reg.substitutes.get(ps);
    return sub ? [new FontObjectApi(this._host, sub, true)] : [];
  }
  getFontsByFamilyNameAndStyleName(family: unknown, style: unknown): FontObjectApi[] {
    return this._host._fonts.installed
      .filter((f) => f.family === String(family) && f.style === String(style))
      .map((f) => new FontObjectApi(this._host, f, false));
  }
  get freezeSyncSubstitutedFonts(): boolean {
    return this._freeze;
  }
  set freezeSyncSubstitutedFonts(v: unknown) {
    this._freeze = Boolean(v);
  }
  get missingOrSubstitutedFonts(): FontObjectApi[] {
    return [...this._host._fonts.substitutes.values()].map((f) => new FontObjectApi(this._host, f, true));
  }
  get usedFonts(): { font: FontObjectApi; usedAt: unknown[] }[] {
    return this._host._usedFontNames().map((ps) => {
      const spec = this._host._fonts.find(ps) ?? { postScriptName: ps, family: ps, style: 'Regular' };
      return { font: new FontObjectApi(this._host, spec, !this._host._fonts.isInstalled(ps)), usedAt: [] };
    });
  }
  get fontsDuplicateByPostScriptName(): unknown[] {
    return [];
  }
  get mostRecentlyUsedFonts(): unknown[] {
    return [];
  }
}

/**
 * TextDocument. A document read from a layer carries that layer's layout (baselineLocs, composedLineCount,
 * fontObject); one built with `new TextDocument(text)` is detached until it is set on a layer.
 */
export class TextDocumentApi extends ApiObject {
  _s: TextState;
  _layout: Layout | null = null;
  constructor(host: FakeAe, text?: unknown, state?: TextState) {
    super(host);
    this._s = state ? cloneTextState(state) : defaultTextState(text === undefined ? '' : String(text));
  }
  _path(): string {
    return 'TextDocument';
  }
  _className(): string {
    return 'TextDocument';
  }
  override _hasMember(name: string): boolean {
    const v = this._host._version;
    if (name === 'fontObject' || name === 'fontCapsOption' || name === 'fontBaselineOption') return v >= 24.0;
    if (name === 'characterRange' || name === 'paragraphRange' || name === 'composedLineRange' || name === 'paragraphCount') return v >= 24.3;
    if (name === 'boxFirstBaselineAlignment' || name === 'boxFirstBaselineAlignmentMinimum' || name === 'boxVerticalAlignment' || name === 'boxAutoFitPolicy') return v >= 24.6;
    return true;
  }
  get text(): string {
    return this._s.text;
  }
  set text(v: unknown) {
    if (this._s.runs.length > 0) this._host._trap('text-setvalue-order', this._path(), 'TextDocument.text assignment reset the character runs');
    if (/\n/.test(String(v))) this._host._trap('newline-reads-cr', this._path(), 'line feeds stored as a single carriage return');
    this._s.text = normalizeBreaks(String(v));
    this._s.runs = [];
  }
  get font(): string {
    return this._s.font;
  }
  set font(v: unknown) {
    this._s.font = String(v);
  }
  get fontFamily(): string {
    return familyOf(this._host, this._s.font);
  }
  get fontStyle(): string {
    return this._host._fonts.find(this._s.font)?.style ?? 'Regular';
  }
  get fontLocation(): string {
    return this._host._fonts.find(this._s.font)?.location ?? '';
  }
  get fontObject(): FontObjectApi {
    const spec = this._host._fonts.find(this._s.font) ?? { postScriptName: this._s.font, family: this._s.font.split('-')[0] ?? this._s.font, style: 'Regular' };
    return new FontObjectApi(this._host, spec, !this._host._fonts.isInstalled(this._s.font));
  }
  get fontSize(): number {
    return this._s.fontSize;
  }
  set fontSize(v: unknown) {
    this._s.fontSize = num(v, 'fontSize');
  }
  get fillColor(): number[] {
    return [...this._s.fillColor];
  }
  set fillColor(v: unknown) {
    this._s.fillColor = rgb(v, 'fillColor');
  }
  get strokeColor(): number[] {
    return [...this._s.strokeColor];
  }
  set strokeColor(v: unknown) {
    this._s.strokeColor = rgb(v, 'strokeColor');
  }
  get strokeWidth(): number {
    return this._s.strokeWidth;
  }
  set strokeWidth(v: unknown) {
    this._s.strokeWidth = num(v, 'strokeWidth');
  }
  get applyFill(): boolean {
    return this._s.applyFill;
  }
  set applyFill(v: unknown) {
    this._s.applyFill = Boolean(v);
  }
  get applyStroke(): boolean {
    return this._s.applyStroke;
  }
  set applyStroke(v: unknown) {
    this._s.applyStroke = Boolean(v);
  }
  get strokeOverFill(): boolean {
    return this._s.strokeOverFill;
  }
  set strokeOverFill(v: unknown) {
    this._s.strokeOverFill = Boolean(v);
  }
  get justification(): number {
    return ParagraphJustification[this._s.justification] as number;
  }
  set justification(v: unknown) {
    const n = enumName(ParagraphJustification, v);
    if (n === null) throw aeError(`Value ${String(v)} is not a ParagraphJustification`);
    this._s.justification = n;
  }
  get tracking(): number {
    return this._s.tracking;
  }
  set tracking(v: unknown) {
    this._s.tracking = num(v, 'tracking');
  }
  /** Reads back as a float32 (measured p03: 28.8 reads 28.8000011444092). */
  get leading(): number {
    return Math.fround(effectiveLeading(this._s));
  }
  set leading(v: unknown) {
    this._s.leading = num(v, 'leading');
    if (this._s.autoLeading) this._host._trap('leading-turns-autoleading-off', this._path(), 'setting leading turned autoLeading off');
    this._s.autoLeading = false;
  }
  get autoLeading(): boolean {
    return this._s.autoLeading;
  }
  set autoLeading(v: unknown) {
    this._s.autoLeading = Boolean(v);
  }
  get baselineShift(): number {
    return this._s.baselineShift;
  }
  set baselineShift(v: unknown) {
    this._s.baselineShift = num(v, 'baselineShift');
  }
  get horizontalScale(): number {
    return this._s.horizontalScale;
  }
  set horizontalScale(v: unknown) {
    this._s.horizontalScale = num(v, 'horizontalScale');
  }
  get verticalScale(): number {
    return this._s.verticalScale;
  }
  set verticalScale(v: unknown) {
    this._s.verticalScale = num(v, 'verticalScale');
  }
  get tsume(): number {
    return this._s.tsume;
  }
  set tsume(v: unknown) {
    this._s.tsume = num(v, 'tsume');
  }
  get fauxBold(): boolean {
    return this._s.fauxBold;
  }
  set fauxBold(v: unknown) {
    this._s.fauxBold = Boolean(v);
  }
  get fauxItalic(): boolean {
    return this._s.fauxItalic;
  }
  set fauxItalic(v: unknown) {
    this._s.fauxItalic = Boolean(v);
  }
  /** Read-only, and follow fontCapsOption and fontBaselineOption (p49 text_writes). */
  _optionFlag(name: string): never {
    throw aeError(`Unable to set ${LQ}${name}${RQ}. It is a readOnly attribute.`, 'text-flags-read-only');
  }
  get allCaps(): boolean {
    return this._s.extra['fontCapsOption'] === FontCapsOption['FONT_ALL_CAPS'];
  }
  set allCaps(_v: unknown) {
    this._optionFlag('allCaps');
  }
  get smallCaps(): boolean {
    return this._s.extra['fontCapsOption'] === FontCapsOption['FONT_SMALL_CAPS'];
  }
  set smallCaps(_v: unknown) {
    this._optionFlag('smallCaps');
  }
  get superscript(): boolean {
    return this._s.extra['fontBaselineOption'] === FontBaselineOption['FONT_FAUXED_SUPERSCRIPT'];
  }
  set superscript(_v: unknown) {
    this._optionFlag('superscript');
  }
  get subscript(): boolean {
    return this._s.extra['fontBaselineOption'] === FontBaselineOption['FONT_FAUXED_SUBSCRIPT'];
  }
  set subscript(_v: unknown) {
    this._optionFlag('subscript');
  }
  get boxText(): boolean {
    return this._s.boxText;
  }
  get pointText(): boolean {
    return !this._s.boxText;
  }
  get boxTextSize(): number[] {
    return [...this._s.boxTextSize];
  }
  set boxTextSize(v: unknown) {
    const a = vec2(v, 'boxTextSize');
    this._s.boxTextSize = a;
  }
  get boxTextPos(): number[] {
    return [...this._s.boxTextPos];
  }
  set boxTextPos(v: unknown) {
    this._s.boxTextPos = vec2(v, 'boxTextPos');
  }
  get boxFirstBaselineAlignment(): number {
    return BoxFirstBaselineAlignment[this._s.boxFirstBaselineAlignment] as number;
  }
  set boxFirstBaselineAlignment(v: unknown) {
    const n = enumName(BoxFirstBaselineAlignment, v);
    if (n === null) throw aeError(`Value ${String(v)} is not a BoxFirstBaselineAlignment`);
    this._s.boxFirstBaselineAlignment = n;
  }
  get boxFirstBaselineAlignmentMinimum(): number {
    return this._s.boxFirstBaselineAlignmentMinimum;
  }
  set boxFirstBaselineAlignmentMinimum(v: unknown) {
    this._s.boxFirstBaselineAlignmentMinimum = num(v, 'boxFirstBaselineAlignmentMinimum');
  }
  get boxVerticalAlignment(): number {
    return BoxVerticalAlignment[this._s.boxVerticalAlignment] as number;
  }
  set boxVerticalAlignment(v: unknown) {
    const n = enumName(BoxVerticalAlignment, v);
    if (n === null) throw aeError(`Value ${String(v)} is not a BoxVerticalAlignment`);
    this._s.boxVerticalAlignment = n;
  }
  get boxAutoFitPolicy(): number {
    return BoxAutoFitPolicy[this._s.boxAutoFitPolicy] as number;
  }
  set boxAutoFitPolicy(v: unknown) {
    const n = enumName(BoxAutoFitPolicy, v);
    if (n === null) throw aeError(`Value ${String(v)} is not a BoxAutoFitPolicy`);
    this._s.boxAutoFitPolicy = n;
  }
  get baselineLocs(): number[] {
    return [...(this._layout ?? layoutText(this._host, this._s)).baselineLocs];
  }
  get composedLineCount(): number {
    return (this._layout ?? layoutText(this._host, this._s)).composedLineCount;
  }
  get spaceBefore(): number {
    return Number(this._s.extra['spaceBefore']);
  }
  set spaceBefore(v: unknown) {
    this._s.extra['spaceBefore'] = num(v, 'spaceBefore');
  }
  get spaceAfter(): number {
    return Number(this._s.extra['spaceAfter']);
  }
  set spaceAfter(v: unknown) {
    this._s.extra['spaceAfter'] = num(v, 'spaceAfter');
  }
  get firstLineIndent(): number {
    return Number(this._s.extra['firstLineIndent']);
  }
  set firstLineIndent(v: unknown) {
    this._s.extra['firstLineIndent'] = num(v, 'firstLineIndent');
  }
  get startIndent(): number {
    return Number(this._s.extra['startIndent']);
  }
  set startIndent(v: unknown) {
    this._s.extra['startIndent'] = num(v, 'startIndent');
  }
  get endIndent(): number {
    return Number(this._s.extra['endIndent']);
  }
  set endIndent(v: unknown) {
    this._s.extra['endIndent'] = num(v, 'endIndent');
  }
  get kerning(): number {
    return Number(this._s.extra['kerning']);
  }
  set kerning(v: unknown) {
    this._s.extra['kerning'] = num(v, 'kerning');
  }
  get ligature(): boolean {
    return Boolean(this._s.extra['ligature']);
  }
  set ligature(v: unknown) {
    this._s.extra['ligature'] = Boolean(v);
  }
  get noBreak(): boolean {
    return Boolean(this._s.extra['noBreak']);
  }
  set noBreak(v: unknown) {
    this._s.extra['noBreak'] = Boolean(v);
  }
  get everyLineComposer(): boolean {
    return Boolean(this._s.extra['everyLineComposer']);
  }
  set everyLineComposer(v: unknown) {
    this._s.extra['everyLineComposer'] = Boolean(v);
  }
  get hangingRoman(): boolean {
    return Boolean(this._s.extra['hangingRoman']);
  }
  set hangingRoman(v: unknown) {
    this._s.extra['hangingRoman'] = Boolean(v);
  }
  get fontCapsOption(): number {
    return Number(this._s.extra['fontCapsOption']);
  }
  set fontCapsOption(v: unknown) {
    if (enumName(FontCapsOption, v) === null) throw aeError(`Value ${String(v)} is not a FontCapsOption`);
    this._s.extra['fontCapsOption'] = Number(v);
  }
  get fontBaselineOption(): number {
    return Number(this._s.extra['fontBaselineOption']);
  }
  set fontBaselineOption(v: unknown) {
    if (enumName(FontBaselineOption, v) === null) throw aeError(`Value ${String(v)} is not a FontBaselineOption`);
    this._s.extra['fontBaselineOption'] = Number(v);
  }
  get autoKernType(): number {
    return Number(this._s.extra['autoKernType']);
  }
  set autoKernType(v: unknown) {
    if (enumName(AutoKernType, v) === null) throw aeError(`Value ${String(v)} is not a AutoKernType`);
    this._s.extra['autoKernType'] = Number(v);
  }
  get lineJoinType(): number {
    return Number(this._s.extra['lineJoinType']);
  }
  set lineJoinType(v: unknown) {
    if (enumName(LineJoinType, v) === null) throw aeError(`Value ${String(v)} is not a LineJoinType`);
    this._s.extra['lineJoinType'] = Number(v);
  }
  get autoHyphenate(): boolean {
    return Boolean(this._s.extra['autoHyphenate']);
  }
  set autoHyphenate(v: unknown) {
    this._s.extra['autoHyphenate'] = Boolean(v);
  }
  _extraEnum(key: string, table: Record<string, number>, v: unknown): void {
    if (enumName(table, v) === null) throw aeError(`Value ${String(v)} is not a ${key}`);
    this._s.extra[key] = Number(v);
  }
  get digitSet(): number {
    return Number(this._s.extra['digitSet']);
  }
  set digitSet(v: unknown) {
    this._extraEnum('digitSet', DigitSet, v);
  }
  get direction(): number {
    return Number(this._s.extra['direction']);
  }
  set direction(v: unknown) {
    this._extraEnum('direction', ParagraphDirection, v);
  }
  get leadingType(): number {
    return Number(this._s.extra['leadingType']);
  }
  set leadingType(v: unknown) {
    this._extraEnum('leadingType', LeadingType, v);
  }
  get baselineDirection(): number {
    return Number(this._s.extra['baselineDirection']);
  }
  set baselineDirection(v: unknown) {
    this._extraEnum('baselineDirection', BaselineDirection, v);
  }
  get lineOrientation(): number {
    return Number(this._s.extra['lineOrientation']);
  }
  set lineOrientation(v: unknown) {
    this._extraEnum('lineOrientation', LineOrientation, v);
  }
  get composerEngine(): number {
    return Number(this._s.extra['composerEngine']);
  }
  set composerEngine(v: unknown) {
    if (enumName(ComposerEngine, v) === null) throw aeError(`Value ${String(v)} is not a ComposerEngine`);
    this._s.extra['composerEngine'] = Number(v);
  }
  get boxInsetSpacing(): number {
    return 0;
  }
  /** Back to the default character attributes; the text and the paragraph attributes stay. */
  resetCharStyle(): void {
    const d = defaultTextState(this._s.text);
    for (const k of CHAR_KEYS) (this._s as unknown as Record<string, unknown>)[k] = (d as unknown as Record<string, unknown>)[k];
    this._s.runs = [];
  }
  resetParagraphStyle(): void {
    this._s.justification = 'LEFT_JUSTIFY';
  }
  get paragraphCount(): number {
    return this._s.text.split('\r').length;
  }
  characterRange(start: unknown, end?: unknown): CharacterRangeApi {
    const len = this._s.text.length;
    const a = Number(start);
    const b = end === undefined ? a + 1 : Number(end);
    if (!Number.isInteger(a) || a < 0 || a > len) throw paramError('characterRange', 1, `Value ${String(start)} out of range 0 to ${len}.`);
    if (!Number.isInteger(b) || b < a || b > len) throw paramError('characterRange', 2, `Value ${String(end)} out of range ${a} to ${len}.`);
    return new CharacterRangeApi(this._host, this, a, b);
  }
  paragraphRange(start: unknown, end?: unknown): CharacterRangeApi {
    return this.characterRange(start, end);
  }
}

/** The enum of each member a panel holds by its value's name (FakeAeOptions.textPanel). */
const PANEL_ENUMS: Record<string, Record<string, number>> = {
  justification: ParagraphJustification, fontCapsOption: FontCapsOption, fontBaselineOption: FontBaselineOption, autoKernType: AutoKernType,
  lineJoinType: LineJoinType, digitSet: DigitSet, direction: ParagraphDirection, leadingType: LeadingType, baselineDirection: BaselineDirection,
  lineOrientation: LineOrientation, composerEngine: ComposerEngine,
};

/** The panels' state onto a new layer's document, each member through its own setter, so a value AE refuses throws here too (p49 text_writes). */
export function applyPanel(doc: TextDocumentApi, panel: Record<string, unknown>): void {
  for (const [member, value] of Object.entries(panel)) {
    const table = PANEL_ENUMS[member];
    const v = table !== undefined && typeof value === 'string' ? table[value] : value;
    if (v === undefined) throw new Error(`fake AE: textPanel.${member}: ${String(value)} is no value of its enum`);
    (doc as unknown as Record<string, unknown>)[member] = v;
  }
}

function num(v: unknown, what: string): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw aeError(`${what}: value ${String(v)} is not a finite number`);
  return n;
}

function rgb(v: unknown, what: string): RGB {
  if (!Array.isArray(v) || v.length < 3 || v.slice(0, 3).some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
    throw aeError(`${what}: value must be an array of 3 numbers`);
  }
  return [v[0] as number, v[1] as number, v[2] as number];
}

function vec2(v: unknown, what: string): [number, number] {
  if (!Array.isArray(v) || v.length < 2 || v.slice(0, 2).some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
    throw aeError(`${what}: value must be an array of 2 numbers`);
  }
  return [v[0] as number, v[1] as number];
}

/** TextDocument.characterRange(start, end) (24.3+): character attributes over one span, stored as a run. */
export class CharacterRangeApi extends ApiObject {
  readonly _doc: TextDocumentApi;
  readonly _start: number;
  readonly _end: number;
  constructor(host: FakeAe, doc: TextDocumentApi, start: number, end: number) {
    super(host);
    this._doc = doc;
    this._start = start;
    this._end = end;
  }
  _path(): string {
    return `TextDocument.characterRange(${this._start},${this._end})`;
  }
  _className(): string {
    return 'CharacterRange';
  }
  override _attr(name: string): unknown {
    if ((CHAR_KEYS as string[]).includes(name) || (RUN_EXTRA as readonly string[]).includes(name)) return this._get(name as keyof CharAttrs);
    return undefined;
  }
  /** What one character reads. Undefined where no mix explains it (p49 run_writes): leading and kerning with no number written, autoKernType beside a run that wrote one. */
  _at(i: number, key: string): unknown {
    const s = this._doc._s;
    let v: unknown;
    for (const r of s.runs) if (i >= r.start && i < r.end && (r.attrs as Record<string, unknown>)[key] !== undefined) v = (r.attrs as Record<string, unknown>)[key];
    if (v !== undefined) return v;
    if (key === 'kerning' || (key === 'leading' && s.autoLeading)) return undefined;
    if (key === 'autoKernType' && s.runs.some((r) => (r.attrs as Record<string, unknown>)['autoKernType'] !== undefined)) {
      this._host._trap('range-reads-undefined-unmixed', this._path(), 'autoKernType beside a run that wrote it reads undefined, and so do leading and kerning with no number written');
      return undefined;
    }
    return key in s ? (s as unknown as Record<string, unknown>)[key] : s.extra[key];
  }
  _get(key: keyof CharAttrs): unknown {
    let value: unknown;
    for (let i = this._start; i < Math.max(this._start + 1, this._end); i++) {
      const v = this._at(i, key);
      if (i === this._start) value = v;
      else if (JSON.stringify(v) !== JSON.stringify(value)) return undefined;
    }
    return Array.isArray(value) ? [...value] : value;
  }
  _set(key: keyof CharAttrs, value: unknown): void {
    const also = key === 'leading' ? { autoLeading: false } : (key as string) === 'kerning' ? { autoKernType: AutoKernType['NO_AUTO_KERN'] } : {};
    this._doc._s.runs.push({ start: this._start, end: this._end, attrs: { [key]: value, ...also } as Partial<CharAttrs> });
  }
  get characterStart(): number {
    return this._start;
  }
  get characterEnd(): number {
    return this._end;
  }
  get text(): string {
    return this._doc._s.text.slice(this._start, this._end);
  }
  get font(): unknown {
    return this._get('font');
  }
  set font(v: unknown) {
    this._set('font', String(v));
  }
  get fontSize(): unknown {
    return this._get('fontSize');
  }
  set fontSize(v: unknown) {
    this._set('fontSize', num(v, 'fontSize'));
  }
  get fillColor(): unknown {
    return this._get('fillColor');
  }
  set fillColor(v: unknown) {
    this._set('fillColor', rgb(v, 'fillColor'));
  }
  get strokeColor(): unknown {
    return this._get('strokeColor');
  }
  set strokeColor(v: unknown) {
    this._set('strokeColor', rgb(v, 'strokeColor'));
  }
  get strokeWidth(): unknown {
    return this._get('strokeWidth');
  }
  set strokeWidth(v: unknown) {
    this._set('strokeWidth', num(v, 'strokeWidth'));
  }
  get applyFill(): unknown {
    return this._get('applyFill');
  }
  set applyFill(v: unknown) {
    this._set('applyFill', Boolean(v));
  }
  get applyStroke(): unknown {
    return this._get('applyStroke');
  }
  set applyStroke(v: unknown) {
    this._set('applyStroke', Boolean(v));
  }
  get tracking(): unknown {
    return this._get('tracking');
  }
  set tracking(v: unknown) {
    this._set('tracking', num(v, 'tracking'));
  }
  get baselineShift(): unknown {
    return this._get('baselineShift');
  }
  set baselineShift(v: unknown) {
    this._set('baselineShift', num(v, 'baselineShift'));
  }
  get fauxBold(): unknown {
    return this._get('fauxBold');
  }
  set fauxBold(v: unknown) {
    this._set('fauxBold', Boolean(v));
  }
  get fauxItalic(): unknown {
    return this._get('fauxItalic');
  }
  set fauxItalic(v: unknown) {
    this._set('fauxItalic', Boolean(v));
  }
  get allCaps(): unknown {
    return this._get('allCaps');
  }
  set allCaps(v: unknown) {
    this._set('allCaps', Boolean(v));
  }
  get horizontalScale(): unknown {
    return this._get('horizontalScale');
  }
  set horizontalScale(v: unknown) {
    this._set('horizontalScale', num(v, 'horizontalScale'));
  }
  get verticalScale(): unknown {
    return this._get('verticalScale');
  }
  set verticalScale(v: unknown) {
    this._set('verticalScale', num(v, 'verticalScale'));
  }
}

// The run members with no accessor above, one each: a write is a run's own, as every other member of a range is (p49 run_writes).
for (const key of [...RUN_EXTRA, 'leading', 'autoLeading', 'tsume', 'strokeOverFill']) {
  Object.defineProperty(CharacterRangeApi.prototype, key, {
    configurable: true,
    enumerable: false,
    get(this: CharacterRangeApi): unknown {
      return this._get(key as keyof CharAttrs);
    },
    set(this: CharacterRangeApi, v: unknown) {
      this._set(key as keyof CharAttrs, key === 'autoLeading' || key === 'strokeOverFill' || typeof EXTRA_ATTRS[key] === 'boolean' ? Boolean(v) : Number(v));
    },
  });
}
