// Step 6 of the SVG pipeline: the style context. Presentation attributes and style="" declarations (the declaration wins,
// as in CSS) are cascaded down the tree; inherited properties follow SVG 1.1/2, the rest stay on their element. `<style>`
// sheets are not read (sanitize.ts reports them). Colors are sRGB floats 0..1 with alpha separate (section 3.1).
import type { Element } from '@xmldom/xmldom';
import type { RGB } from '../ir/types.ts';

export type Paint =
  | { kind: 'none' }
  | { kind: 'color'; rgb: RGB; alpha: number }
  | { kind: 'currentColor' }
  | { kind: 'url'; id: string; fallback: Paint | null };

export interface LengthValue { value: number; unit: 'px' | 'em' | '%' }

export interface Style {
  // inherited
  fill: Paint;
  fillOpacity: number;
  fillRule: 'nonzero' | 'evenodd';
  stroke: Paint;
  strokeWidth: LengthValue;
  strokeOpacity: number;
  strokeLinecap: 'butt' | 'round' | 'square';
  strokeLinejoin: 'miter' | 'round' | 'bevel';
  strokeMiterlimit: number;
  strokeDasharray: LengthValue[] | null;
  strokeDashoffset: LengthValue;
  color: { rgb: RGB; alpha: number };
  visibility: 'visible' | 'hidden';
  fontFamily: string | null;
  fontSize: number; // px, already resolved against the parent
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  letterSpacing: LengthValue;
  wordSpacing: LengthValue;
  textAnchor: 'start' | 'middle' | 'end';
  lineHeight: LengthValue | null;
  whiteSpacePre: boolean;
  clipRule: 'nonzero' | 'evenodd';
  paintOrderStrokeFirst: boolean;
  textDecoration: 'UNDERLINE' | 'STRIKETHROUGH' | null;
  // element-only (reset on every element)
  display: boolean;
  opacity: number;
  mixBlendMode: string;
  maskType: 'luminance' | 'alpha' | null;
  filter: string | null;
  mask: string | null;
  clipPath: string | null;
  nonScalingStroke: boolean;
  transformOrigin: string | null;
  stopColor: { rgb: RGB; alpha: number } | 'currentColor';
  stopOpacity: number;
}

export const INITIAL_STYLE: Style = {
  fill: { kind: 'color', rgb: [0, 0, 0], alpha: 1 },
  fillOpacity: 1,
  fillRule: 'nonzero',
  stroke: { kind: 'none' },
  strokeWidth: { value: 1, unit: 'px' },
  strokeOpacity: 1,
  strokeLinecap: 'butt',
  strokeLinejoin: 'miter',
  strokeMiterlimit: 4,
  strokeDasharray: null,
  strokeDashoffset: { value: 0, unit: 'px' },
  color: { rgb: [0, 0, 0], alpha: 1 },
  visibility: 'visible',
  fontFamily: null,
  fontSize: 16,
  fontWeight: 400,
  fontStyle: 'normal',
  letterSpacing: { value: 0, unit: 'px' },
  wordSpacing: { value: 0, unit: 'px' },
  textAnchor: 'start',
  lineHeight: null,
  whiteSpacePre: false,
  clipRule: 'nonzero',
  paintOrderStrokeFirst: false,
  textDecoration: null,
  display: true,
  opacity: 1,
  mixBlendMode: 'normal',
  maskType: null,
  filter: null,
  mask: null,
  clipPath: null,
  nonScalingStroke: false,
  transformOrigin: null,
  stopColor: { rgb: [0, 0, 0], alpha: 1 },
  stopOpacity: 1,
};

const NAMED = 'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,' +
  'blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,' +
  'coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,' +
  'darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,' +
  'darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,' +
  'darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,' +
  'firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,' +
  'gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,' +
  'khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,' +
  'lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,' +
  'lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,' +
  'lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,' +
  'mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,' +
  'mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,' +
  'oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,' +
  'paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,' +
  'purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,' +
  'seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,' +
  'snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,' +
  'wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';
const NAMED_COLORS = new Map<string, string>(NAMED.split(',').map((e) => e.split(':') as [string, string]));

const r4 = (x: number): number => Math.round(x * 1e6) / 1e6;

function hslToRgb(h: number, s: number, l: number): RGB {
  const hue = ((h % 360) + 360) % 360 / 360;
  const f = (n: number): number => {
    const k = (n + hue * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [r4(f(0)), r4(f(8)), r4(f(4))];
}

function channel(s: string, max: number): number {
  const t = s.trim();
  if (t.endsWith('%')) return Math.max(0, Math.min(1, parseFloat(t) / 100));
  return Math.max(0, Math.min(1, parseFloat(t) / max));
}

/** A CSS color to sRGB floats and alpha; null for anything unparseable (including currentColor, handled by callers). */
export function parseColor(input: string): { rgb: RGB; alpha: number } | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return { rgb: [0, 0, 0], alpha: 0 };
  const named = NAMED_COLORS.get(s);
  const hex = named ? `#${named}` : s;
  let m = /^#([0-9a-f]{3,8})$/.exec(hex);
  if (m) {
    const h = m[1] as string;
    const exp = h.length === 3 || h.length === 4 ? h.split('').map((c) => c + c).join('') : h;
    if (exp.length !== 6 && exp.length !== 8) return null;
    const n = (i: number): number => parseInt(exp.slice(i, i + 2), 16) / 255;
    return { rgb: [r4(n(0)), r4(n(2)), r4(n(4))], alpha: exp.length === 8 ? r4(n(6)) : 1 };
  }
  m = /^rgba?\(([^)]*)\)$/.exec(s);
  if (m) {
    const parts = (m[1] as string).split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const rgb: RGB = [r4(channel(parts[0] as string, 255)), r4(channel(parts[1] as string, 255)), r4(channel(parts[2] as string, 255))];
    const alpha = parts[3] !== undefined ? channel(parts[3], 1) : 1;
    if (rgb.some((c) => !Number.isFinite(c)) || !Number.isFinite(alpha)) return null;
    return { rgb, alpha: r4(alpha) };
  }
  m = /^hsla?\(([^)]*)\)$/.exec(s);
  if (m) {
    const parts = (m[1] as string).split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const h = parseFloat(parts[0] as string), sat = channel(parts[1] as string, 100), l = channel(parts[2] as string, 100);
    const alpha = parts[3] !== undefined ? channel(parts[3], 1) : 1;
    if (![h, sat, l, alpha].every(Number.isFinite)) return null;
    return { rgb: hslToRgb(h, sat, l), alpha: r4(alpha) };
  }
  return null;
}

/** A paint value (fill or stroke). Undefined for an unparseable value, so the inherited value stays. */
export function parsePaint(input: string): Paint | undefined {
  const s = input.trim();
  if (s === 'none') return { kind: 'none' };
  if (/^currentcolor$/i.test(s)) return { kind: 'currentColor' };
  const m = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)\s*(.*)$/i.exec(s);
  if (m) {
    const rest = (m[2] as string).trim();
    const fallback = rest ? parsePaint(rest) ?? null : null;
    return { kind: 'url', id: (m[1] as string).trim(), fallback };
  }
  if (/^(context-fill|context-stroke)$/i.test(s)) return undefined;
  const c = parseColor(s);
  return c ? { kind: 'color', rgb: c.rgb, alpha: c.alpha } : undefined;
}

const UNIT_PX: Record<string, number> = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, q: 96 / 101.6 };

/** A length: px (absolute units converted), em (ex as half an em) or %. */
export function parseLength(input: string | null | undefined): LengthValue | null {
  if (input === null || input === undefined) return null;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(input);
  if (!m) return null;
  const v = parseFloat(m[1] as string);
  if (!Number.isFinite(v)) return null;
  const unit = (m[2] as string).toLowerCase();
  if (unit === '' || unit in UNIT_PX) return { value: v * (UNIT_PX[unit] ?? 1), unit: 'px' };
  if (unit === 'em' || unit === 'rem') return { value: v, unit: 'em' };
  if (unit === 'ex') return { value: v / 2, unit: 'em' };
  if (unit === '%') return { value: v, unit: '%' };
  return null;
}

/** A length in px; em against fontSize, % against `percentOf`. */
export function toPx(l: LengthValue | null, fontSize: number, percentOf: number): number | null {
  if (!l) return null;
  if (l.unit === 'px') return l.value;
  if (l.unit === 'em') return l.value * fontSize;
  return (l.value / 100) * percentOf;
}

/** A plain number or percentage in [0, 1] (opacity-like values). */
export function parseUnit(input: string | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const s = input.trim();
  const v = s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s);
  if (!Number.isFinite(v)) return null;
  return Math.max(0, Math.min(1, v));
}

/** style="a: b; c: d" to a map; semicolons inside parentheses (data URIs) do not split. */
export function parseStyleAttr(input: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!input) return out;
  let depth = 0, start = 0;
  const parts: string[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    if (c === '(') depth += 1;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ';' && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  for (const part of parts) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).replace(/!important\s*$/i, '').trim();
    if (key && value) out.set(key, value);
  }
  return out;
}

const WEIGHTS: Record<string, number> = { normal: 400, bold: 700, lighter: 300, bolder: 700 };

/** The computed style of `el` given its parent's computed style. */
export function computeStyle(el: Element, parent: Style): Style {
  const decl = parseStyleAttr(el.getAttribute('style'));
  const get = (name: string): string | null => {
    const v = decl.get(name);
    if (v !== undefined) return v;
    const a = el.getAttribute(name);
    return a === null || a === '' ? null : a.trim();
  };
  const isInherit = (v: string | null): boolean => v !== null && /^inherit$/i.test(v);
  const s: Style = {
    ...parent,
    display: true,
    opacity: 1,
    mixBlendMode: 'normal',
    maskType: null,
    filter: null,
    mask: null,
    clipPath: null,
    nonScalingStroke: false,
    transformOrigin: null,
    stopColor: { rgb: [0, 0, 0], alpha: 1 },
    stopOpacity: 1,
  };
  const color = get('color');
  if (color && !isInherit(color)) {
    const c = /^currentcolor$/i.test(color) ? null : parseColor(color);
    if (c) s.color = c;
  }
  const fill = get('fill');
  if (fill && !isInherit(fill)) s.fill = parsePaint(fill) ?? parent.fill;
  const stroke = get('stroke');
  if (stroke && !isInherit(stroke)) s.stroke = parsePaint(stroke) ?? parent.stroke;
  const unit = (name: string, fallback: number): number => {
    const v = get(name);
    if (v === null || isInherit(v)) return fallback;
    return parseUnit(v) ?? fallback;
  };
  s.fillOpacity = unit('fill-opacity', parent.fillOpacity);
  s.strokeOpacity = unit('stroke-opacity', parent.strokeOpacity);
  const fr = get('fill-rule');
  if (fr === 'evenodd' || fr === 'nonzero') s.fillRule = fr;
  const cr = get('clip-rule');
  if (cr === 'evenodd' || cr === 'nonzero') s.clipRule = cr;
  // font-size first: em lengths below resolve against it
  const fs = get('font-size');
  if (fs && !isInherit(fs)) {
    const l = parseLength(fs);
    const px = l ? toPx(l, parent.fontSize, parent.fontSize) : null;
    if (px !== null && px > 0) s.fontSize = px;
  }
  const sw = parseLength(get('stroke-width'));
  // SVG: a negative stroke-width is invalid and the declaration is ignored (AE refuses a negative Stroke Width)
  if (sw && sw.value >= 0) s.strokeWidth = sw.unit === 'em' ? { value: sw.value * s.fontSize, unit: 'px' } : sw;
  const cap = get('stroke-linecap');
  if (cap === 'butt' || cap === 'round' || cap === 'square') s.strokeLinecap = cap;
  const join = get('stroke-linejoin');
  if (join === 'miter' || join === 'round' || join === 'bevel') s.strokeLinejoin = join;
  else if (join === 'miter-clip' || join === 'arcs') s.strokeLinejoin = 'miter';
  const ml = get('stroke-miterlimit');
  if (ml && Number.isFinite(parseFloat(ml)) && parseFloat(ml) >= 1) s.strokeMiterlimit = parseFloat(ml);
  const da = get('stroke-dasharray');
  if (da && !isInherit(da)) {
    if (da === 'none') s.strokeDasharray = null;
    else {
      const parts = da.split(/[\s,]+/).filter(Boolean).map(parseLength);
      if (parts.length && parts.every((p) => p !== null && p.value >= 0)) {
        const list = parts as LengthValue[];
        s.strokeDasharray = list.every((p) => p.value === 0) ? null : list.length % 2 === 1 ? [...list, ...list] : list;
      }
    }
  }
  const doff = parseLength(get('stroke-dashoffset'));
  if (doff) s.strokeDashoffset = doff;
  const vis = get('visibility');
  if (vis === 'hidden' || vis === 'collapse') s.visibility = 'hidden';
  else if (vis === 'visible') s.visibility = 'visible';
  const ff = get('font-family');
  if (ff && !isInherit(ff)) s.fontFamily = ff;
  const fw = get('font-weight');
  if (fw && !isInherit(fw)) {
    const n = WEIGHTS[fw.toLowerCase()] ?? parseFloat(fw);
    if (Number.isFinite(n)) s.fontWeight = fw.toLowerCase() === 'bolder' ? Math.min(900, parent.fontWeight + 300) : fw.toLowerCase() === 'lighter' ? Math.max(100, parent.fontWeight - 300) : n;
  }
  const fst = get('font-style');
  if (fst === 'italic' || fst === 'oblique') s.fontStyle = 'italic';
  else if (fst === 'normal') s.fontStyle = 'normal';
  const ls = get('letter-spacing');
  if (ls && !isInherit(ls)) s.letterSpacing = ls === 'normal' ? { value: 0, unit: 'px' } : parseLength(ls) ?? parent.letterSpacing;
  const ws = get('word-spacing');
  if (ws && !isInherit(ws)) s.wordSpacing = ws === 'normal' ? { value: 0, unit: 'px' } : parseLength(ws) ?? parent.wordSpacing;
  const ta = get('text-anchor');
  if (ta === 'start' || ta === 'middle' || ta === 'end') s.textAnchor = ta;
  const align = get('text-align');
  if (align === 'center') s.textAnchor = 'middle';
  else if (align === 'end' || align === 'right') s.textAnchor = 'end';
  const lh = get('line-height');
  if (lh && !isInherit(lh)) {
    if (lh === 'normal') s.lineHeight = null;
    else {
      const l = parseLength(lh);
      // a unitless line-height is a multiple of the font size
      s.lineHeight = l && l.unit === 'px' && /^\s*[\d.]+\s*$/.test(lh) ? { value: l.value, unit: 'em' } : l;
    }
  }
  const wsp = get('white-space');
  if (wsp) s.whiteSpacePre = /^pre/.test(wsp);
  const xs = el.getAttribute('xml:space');
  if (xs === 'preserve') s.whiteSpacePre = true;
  const po = get('paint-order');
  if (po) s.paintOrderStrokeFirst = /^\s*stroke/.test(po) || (/markers/.test(po) && /stroke.*fill/.test(po));
  const td = get('text-decoration') ?? get('text-decoration-line');
  if (td) s.textDecoration = /underline/.test(td) ? 'UNDERLINE' : /line-through/.test(td) ? 'STRIKETHROUGH' : td === 'none' ? null : s.textDecoration;
  // element-only properties
  const disp = get('display');
  if (disp === 'none') s.display = false;
  const op = get('opacity');
  if (op !== null) s.opacity = parseUnit(op) ?? 1;
  const mb = get('mix-blend-mode');
  if (mb) s.mixBlendMode = mb.toLowerCase();
  const mt = get('mask-type');
  if (mt === 'alpha' || mt === 'luminance') s.maskType = mt;
  s.filter = get('filter');
  s.mask = get('mask');
  s.clipPath = get('clip-path');
  if (s.filter === 'none') s.filter = null;
  if (s.mask === 'none') s.mask = null;
  if (s.clipPath === 'none') s.clipPath = null;
  s.nonScalingStroke = get('vector-effect') === 'non-scaling-stroke';
  s.transformOrigin = get('transform-origin');
  const sc = get('stop-color');
  if (sc) s.stopColor = /^currentcolor$/i.test(sc) ? 'currentColor' : parseColor(sc) ?? { rgb: [0, 0, 0], alpha: 1 };
  const so = get('stop-opacity');
  if (so !== null) s.stopOpacity = parseUnit(so) ?? 1;
  return s;
}
