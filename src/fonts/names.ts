// Style and family name handling for the matcher (docs/research/research-summary.md followup-4).
//
// Figma's fontStyle is the font file's own subfamily string, so one weight is "Semi Bold" (Figma's Inter),
// "SemiBold" (Google Fonts and Inter 4 builds) or "Semibold" (Apple, Adobe). The normaliser below splits a style
// into words, maps every synonym class to one canonical word and sorts them, so all three compare equal.
//
// Ported in our own words: the weight-from-style table of penpot-exporter-figma-plugin's translateFontWeight.ts
// (MPL-2.0, Kaleidos; compound names first so 'extrabold' is not read as 'bold'), scottlaren's AEUX style-key
// normaliser and SF Pro alias stage (Apache-2.0, triclops.js), and the PostScript-name rules of Adobe TN5902
// (variable font instance names). See NOTICE.

/** Canonical style words. Regular, normal, book, roman and plain are dropped (they are the default). */
const SYNONYMS: Record<string, string> = {
  hairline: 'thin',
  thin: 'thin',
  extralight: 'extralight',
  ultralight: 'extralight',
  xlight: 'extralight',
  light: 'light',
  regular: '',
  normal: '',
  book: '',
  roman: '',
  plain: '',
  medium: 'medium',
  semibold: 'semibold',
  demibold: 'semibold',
  demi: 'semibold',
  semi: 'semibold',
  bold: 'bold',
  extrabold: 'extrabold',
  ultrabold: 'extrabold',
  xbold: 'extrabold',
  black: 'black',
  heavy: 'black',
  italic: 'italic',
  oblique: 'italic',
  it: 'italic',
  ita: 'italic',
  slanted: 'italic',
  condensed: 'condensed',
  cond: 'condensed',
  cn: 'condensed',
  narrow: 'condensed',
  compressed: 'condensed',
  extended: 'extended',
  expanded: 'extended',
  wide: 'extended',
};

/** Words a single unseparated chunk ("SemiBoldItalic", "boldoblique") is split into, longest first. */
const VOCAB: string[] = Object.keys(SYNONYMS)
  .concat(['extra', 'ultra', 'x'])
  .sort((a, b) => b.length - a.length);

/** penpot's order: compound names first so a contains-test never reads 'extrabold' as 'bold'. */
const WEIGHT_OF: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  '': 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
};

/** Splits camelCase and separators, then each lowercase chunk into vocabulary words where it parses fully. */
function words(s: string): string[] {
  const raw = s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s\-_.,/]+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const chunk of raw) {
    const parsed = parseChunk(chunk);
    if (parsed) out.push(...parsed);
    else out.push(chunk);
  }
  // join prefix words with the word after them: semi bold -> semibold, extra light -> extralight, x bold -> xbold
  const joined: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const w = out[i] as string;
    const next = out[i + 1];
    if ((w === 'semi' || w === 'demi' || w === 'extra' || w === 'ultra' || w === 'x') && (next === 'bold' || next === 'light')) {
      joined.push(w + next);
      i++;
    } else joined.push(w);
  }
  return joined;
}

function parseChunk(chunk: string): string[] | null {
  if (chunk in SYNONYMS) return [chunk];
  // greedy longest-prefix parse; a chunk that does not parse to the end is kept whole
  const out: string[] = [];
  let rest = chunk;
  while (rest.length) {
    const w = VOCAB.find((v) => rest.startsWith(v));
    if (!w) return null;
    out.push(w);
    rest = rest.slice(w.length);
  }
  return out;
}

/** The canonical word list of a style: synonyms mapped, defaults dropped, unknown words kept, sorted, unique. */
export function styleTokens(style: string | null | undefined): string[] {
  const set = new Set<string>();
  for (const w of words(style ?? '')) {
    const c = w in SYNONYMS ? (SYNONYMS[w] as string) : w;
    if (c) set.add(c);
  }
  return [...set].sort();
}

/** A comparable key for a style: "Semi Bold", "SemiBold" and "Demibold" all give "semibold". */
export function normalizeStyle(style: string | null | undefined): string {
  return styleTokens(style).join(' ');
}

/**
 * Weight, italic and width read from a style name (section 4 contract). Weight comes from the canonical weight
 * word (400 when there is none); italic from italic, oblique, it, slanted; width from condensed or extended.
 */
export function styleKey(style: string): { weight: number; italic: boolean; width?: string } {
  const tokens = styleTokens(style);
  let weight = 400;
  for (const t of tokens) if (t in WEIGHT_OF) weight = WEIGHT_OF[t] as number;
  const italic = tokens.includes('italic');
  const out: { weight: number; italic: boolean; width?: string } = { weight, italic };
  if (tokens.includes('condensed')) out.width = 'condensed';
  else if (tokens.includes('extended')) out.width = 'extended';
  return out;
}

/** True when the style names a weight word (so its weight beats the file's usWeightClass). */
export function styleHasWeight(style: string): boolean {
  return styleTokens(style).some((t) => t in WEIGHT_OF && t !== '');
}

/** The style with its weight and italic words removed (what is left: width words and unknown words). */
export function styleRemainder(style: string): string {
  return styleTokens(style)
    .filter((t) => !(t in WEIGHT_OF) && t !== 'italic')
    .join(' ');
}

const SF_PRO = new Set(['sfpro', 'sfprotext', 'sfprodisplay']);

/**
 * A comparable family key: lowercase, separators removed, a trailing optical-size suffix (" 18pt") and a
 * trailing "Variable" / "VF" removed (rsms ships Inter's variable font as family "Inter Variable"), and the
 * three SF Pro families folded into one (scottlaren's alias stage: Figma's "SF Pro Text" is often installed as
 * "SF Pro" or "SF Pro Display").
 */
export function normalizeFamily(family: string | null | undefined): string {
  let f = (family ?? '').toLowerCase().replace(/[\s\-_.]+/g, '');
  f = f.replace(/\d+pt$/, '');
  f = f.replace(/(variable|vf)$/, '');
  if (SF_PRO.has(f)) return 'sfpro';
  return f;
}

/** True for Figma's three SF Pro family names. */
export function isSfPro(family: string): boolean {
  return SF_PRO.has((family ?? '').toLowerCase().replace(/[\s\-_.]+/g, ''));
}

/** Strips to the TN5902 PostScript character set used for prefixes and instance names: [A-Za-z0-9]. */
export function psStrip(s: string): string {
  return (s ?? '').replace(/[^A-Za-z0-9]/g, '');
}

/** Formats an axis value the TN5902 way: at most three fractional digits, no trailing zeros. */
export function tnValue(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return String(r).replace(/^-0$/, '0');
}

/**
 * TN5902 instance names. Named instance: `<prefix>-<instance name stripped>`. Arbitrary instance:
 * `<prefix>_<value><tag>` for every axis whose value differs from its default, in fvar order.
 */
export function tn5902Named(prefix: string, instanceName: string): string {
  return `${psStrip(prefix)}-${psStrip(instanceName)}`;
}

export function tn5902Arbitrary(prefix: string, axes: { tag: string; def: number }[], coords: Record<string, number>): string {
  let name = psStrip(prefix);
  for (const a of axes) {
    const v = coords[a.tag];
    if (v === undefined || Math.abs(v - a.def) < 1e-6) continue;
    name += `_${tnValue(v)}${a.tag.trim()}`;
  }
  return name;
}

/**
 * The style suffix scottlaren's resolver guesses for a PostScript name: Regular, Italic, Bold, BoldItalic,
 * SemiBold, ... (compound weights CamelCased, "Regular" dropped before "Italic").
 */
export function psStyleSuffix(style: string): string {
  const cleaned = (style || 'Regular').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const italic = /italic|oblique/i.test(cleaned);
  let weight = cleaned.replace(/\b(italic|oblique)\b/gi, '').replace(/\s+/g, ' ').trim() || 'Regular';
  const aliases: Record<string, string> = { Book: 'Regular', Roman: 'Regular', Normal: 'Regular', Plain: 'Regular' };
  weight = aliases[weight] ?? weight;
  weight = weight
    .split(' ')
    .map((w) => (w ? (w[0] as string).toUpperCase() + w.slice(1) : w))
    .join('');
  if (italic) return weight === 'Regular' ? 'Italic' : `${weight}Italic`;
  return weight;
}

/** SF Pro alias candidates (scottlaren): Text first unless the family says Display. */
export function sfProCandidates(family: string, style: string): string[] {
  const weightMap: Record<string, string> = {
    black: 'Black',
    bold: 'Bold',
    heavy: 'Heavy',
    light: 'Light',
    medium: 'Medium',
    regular: 'Regular',
    normal: 'Regular',
    book: 'Regular',
    roman: 'Regular',
    plain: 'Regular',
    semibold: 'Semibold',
    demibold: 'Semibold',
    thin: 'Thin',
    ultralight: 'Ultralight',
    extralight: 'Ultralight',
  };
  const italic = /italic|oblique/i.test(style ?? '');
  const weightWord = (style ?? 'Regular').replace(/italic|oblique/gi, '').replace(/[\s\-_]+/g, '').toLowerCase() || 'regular';
  const weight = weightMap[weightWord] ?? psStyleSuffix(weightWord);
  const suffix = italic ? (weight === 'Regular' ? 'Italic' : `${weight}Italic`) : weight;
  const key = (family ?? '').toLowerCase().replace(/[\s\-_]+/g, '');
  const order = key === 'sfprodisplay' ? ['SFProDisplay', 'SFPro', 'SFProText'] : ['SFProText', 'SFPro', 'SFProDisplay'];
  return order.map((p) => `${p}-${suffix}`);
}
