// Step 15 of the SVG pipeline: `<text>` that survived the export (Figma's "Outline text" off) stays editable text
// (section 10.13). Figma writes one `<tspan x y>` per laid-out line, a trailing "&#10;" on lines that end a paragraph,
// no text-anchor (each line's x is already where Figma's alignment put it) and letter-spacing in em. The importer
// makes one point-text layer (pivot = the first baseline at the justification point, section 3.1) per block of lines
// that share x: paragraph ends become "\r", the other line breaks of a wrapped paragraph become U+0003 (a forced
// line break that keeps the paragraph, measured p03) so AE's composer cannot re-wrap them, and a uniform extra gap
// after paragraph ends becomes spaceAfter. Lines whose x differ (center or right aligned in Figma, which the SVG no
// longer says) become one layer each, so every line lands where Figma drew it. Styled spans become runs.
import type { Element } from '@xmldom/xmldom';
import type { FontRef, RGB, TextDocument, TextLayer, TextPlacement, Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { decompose } from '../shared/matrix.ts';
import { attr, isSvg, tagOf } from './dom.ts';
import { applyMat } from './geometry.ts';
import { computeStyle, toPx, type Style } from './style.ts';
import { splitPlacement } from './transform.ts';
import { DEFAULT_FAMILY, familyList, pickFont } from './fonts.ts';
import { aeFirstBaseline, type FontIndexEx } from '../fonts/index.ts';
import { LIMITS } from './sanitize.ts';
import type { Reporter } from './report.ts';
import type { SceneText } from './scene.ts';

interface Segment { text: string; style: Style }
interface Chunk { x: number; y: number; segments: Segment[]; paragraphEnd: boolean }

export interface TextContext {
  rep: Reporter;
  fonts: Map<string, FontRef>;
  fontIndex: FontIndexEx | undefined;
  picks: Map<string, FontRef>; // family list + weight + italic -> the FontRef chosen
  resolveColor(style: Style, which: 'fill' | 'stroke', at: string): { rgb: RGB; alpha: number } | null;
}

function nums(v: string | null): number[] {
  if (!v) return [];
  return (v.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
}

/** The text content in chunks: a chunk starts at every absolutely positioned (x or y) text or tspan. */
function chunksOf(el: Element, style: Style, rep: Reporter, at: string): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  const startX = nums(attr(el, 'x'))[0] ?? 0, startY = nums(attr(el, 'y'))[0] ?? 0;
  let penX = startX, penY = startY;
  let multi = false;
  const visit = (node: Element, st: Style): void => {
    const xs = nums(attr(node, 'x')), ys = nums(attr(node, 'y'));
    const dxs = nums(attr(node, 'dx')), dys = nums(attr(node, 'dy'));
    if (xs.length > 1 || ys.length > 1 || dxs.length > 1 || dys.length > 1 || attr(node, 'rotate')) multi = true;
    if (node !== el && (xs.length || ys.length)) {
      penX = xs[0] ?? penX;
      penY = ys[0] ?? penY;
      cur = null;
    }
    if (dxs.length || dys.length) {
      penX += dxs[0] ?? 0;
      penY += dys[0] ?? 0;
      if (cur && (dys[0] ?? 0) !== 0) cur = null;
    }
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 || n.nodeType === 4) {
        let t = n.nodeValue ?? '';
        if (!t) continue;
        if (!cur) {
          cur = { x: penX, y: penY, segments: [], paragraphEnd: false };
          chunks.push(cur);
        }
        if (!st.whiteSpacePre) t = t.replace(/[\r\n]+/g, '').replace(/\t/g, ' ').replace(/ +/g, ' ');
        cur.segments.push({ text: t, style: st });
      } else if (n.nodeType === 1 && isSvg(n as Element)) {
        const kid = n as Element;
        const t = tagOf(kid);
        if (t === 'tspan' || t === 'a') visit(kid, computeStyle(kid, st));
        else if (t === 'textPath') rep.add('loss', 'SVG_UNSUPPORTED', `${at}: <textPath> text is not imported`);
      }
    }
  };
  visit(el, style);
  if (multi) rep.add('loss', 'SVG_UNSUPPORTED', `${at}: per-character x, y, dx, dy or rotate lists are not kept; each line keeps its first position`);
  // trim per SVG default white-space handling, mark Figma's paragraph ends
  for (const c of chunks) {
    const last = c.segments[c.segments.length - 1];
    if (last && /\n$/.test(last.text)) {
      c.paragraphEnd = true;
      last.text = last.text.replace(/\r?\n$/, '');
    }
    for (const s of c.segments) {
      if (s.style.whiteSpacePre) s.text = s.text.replace(/\r\n|\r|\n/g, ' ');
    }
    if (!c.segments.some((s) => s.style.whiteSpacePre)) {
      const first = c.segments[0];
      if (first) first.text = first.text.replace(/^ +/, '');
      const end = c.segments[c.segments.length - 1];
      if (end) end.text = end.text.replace(/ +$/, '');
    }
    c.segments = c.segments.filter((s) => s.text.length > 0);
  }
  return chunks.filter((c) => c.segments.length > 0);
}

/** AE-safe characters: astral to U+FFFD (TEXT_ASTRAL_REPLACED), U+2028 and U+2029 to the IR's breaks. */
function cleanText(t: string, dropped: Set<NonNullable<TextPlacement['dropped']>[number]>): string {
  let out = '';
  for (const ch of t) {
    const cp = ch.codePointAt(0) as number;
    if (cp > 0xffff) {
      out += '\ufffd';
      dropped.add('TEXT_ASTRAL_REPLACED');
    } else if (cp === 0x2028) {
      out += '\u0003';
      dropped.add('TEXT_LINE_SEPARATOR_REPLACED');
    } else if (cp === 0x2029) {
      out += '\r';
      dropped.add('TEXT_LINE_SEPARATOR_REPLACED');
    } else out += ch;
  }
  return out;
}

const r3 = (x: number): number => {
  const v = Math.round(x * 1000) / 1000;
  return Object.is(v, -0) ? 0 : v;
};

export interface BuiltText { layer: TextLayer; compFromLocal: Mat2x3 }

/** One text layer per block of lines sharing x (or per line). Layer ids derive from `idFor(blockIndex)`. */
export function buildTextLayers(node: SceneText, tc: TextContext, idFor: (k: number) => string, frames: { inPoint: number; outPoint: number }): BuiltText[] {
  const at = node.xpath;
  const chunks = chunksOf(node.el, node.style, tc.rep, at);
  if (!chunks.length) return [];
  // blocks of consecutive chunks with one x and increasing y
  const blocks: Chunk[][] = [];
  for (const c of chunks) {
    const prev = blocks[blocks.length - 1];
    const last = prev ? (prev[prev.length - 1] as Chunk) : null;
    if (prev && last && Math.abs(last.x - c.x) < 0.01 && c.y > last.y + 1e-6) prev.push(c);
    else blocks.push([c]);
  }
  if (blocks.length > 1) {
    tc.rep.add('info', 'SVG_TEXT_LINES_SPLIT', `${at}: ${chunks.length} lines start at different x (alignment the SVG no longer states); imported as ${blocks.length} text layers so each line lands where it was drawn`, at);
  }
  const pl = splitPlacement(node.ctm, true);
  if (!pl.similarity) tc.rep.add('loss', 'SVG_UNSUPPORTED', `${at}: text under a skewed or non-uniformly scaled transform keeps its rotation and scale, not the skew`, at);
  const out: BuiltText[] = [];
  blocks.forEach((block, k) => {
    const first = block[0] as Chunk;
    const st0 = (first.segments[0] as Segment).style;
    const s = pl.similarity ? pl.scale : 1;
    // font: the first installed family of the list
    const fontFor = (st: Style): FontRef => {
      const fams = familyList(st.fontFamily);
      const key = `${fams.join(',')}|${st.fontWeight}|${st.fontStyle}`;
      const hit = tc.picks.get(key);
      if (hit) return hit;
      if (!fams.length) tc.rep.add('warn', 'FONT_SUBSTITUTED', `${at}: the text names no font-family; ${DEFAULT_FAMILY} (Figma's default face) is assumed`, at, { family: DEFAULT_FAMILY });
      const pick = pickFont(fams, st.fontWeight, st.fontStyle === 'italic', tc.fontIndex);
      if (!pick.resolvedFamily) {
        tc.rep.add('warn', 'FONT_SUBSTITUTED', `font "${pick.ref.family} ${pick.ref.style}" is not installed on this machine; After Effects will substitute it and the preview draws the vendored fallback (install it, or run aeb fonts doctor <ir>)`, undefined, { family: pick.ref.family, style: pick.ref.style, requested: st.fontFamily });
      }
      if (!tc.fonts.has(pick.ref.id)) tc.fonts.set(pick.ref.id, pick.ref);
      tc.picks.set(key, pick.ref);
      return pick.ref;
    };
    const dropped = new Set<NonNullable<TextPlacement['dropped']>[number]>();
    const font0 = fontFor(st0);
    const size0 = st0.fontSize;
    const tracking = (st: Style): number => {
      const ls = st.letterSpacing;
      const px = ls.unit === 'em' ? ls.value * st.fontSize : ls.unit === '%' ? (ls.value / 100) * st.fontSize : ls.value;
      return r3((px / st.fontSize) * 1000);
    };
    // leading: the line gap inside the block; paragraph ends may add a uniform extra gap (spaceAfter)
    const gaps: { gap: number; para: boolean }[] = [];
    for (let j = 1; j < block.length; j += 1) gaps.push({ gap: (block[j] as Chunk).y - (block[j - 1] as Chunk).y, para: (block[j - 1] as Chunk).paragraphEnd });
    const soft = gaps.filter((g) => !g.para).map((g) => g.gap);
    const para = gaps.filter((g) => g.para).map((g) => g.gap);
    const lhStyle = toPx(st0.lineHeight, size0, size0);
    let leading = soft.length ? Math.min(...soft) : lhStyle ?? (para.length ? Math.min(...para) : size0 * 1.2);
    if (!soft.length && para.length && lhStyle === null) leading = Math.min(...para);
    const spaceAfter = para.length ? Math.max(0, Math.min(...para) - leading) : 0;
    const uneven = [...soft.filter((g) => Math.abs(g - leading) > 0.05), ...para.filter((g) => Math.abs(g - leading - spaceAfter) > 0.05)];
    if (uneven.length) tc.rep.add('warn', 'SVG_TEXT_LINES_SPLIT', `${at}: line gaps differ inside one text block; the smallest gap is used as leading`, at, { gaps: gaps.map((g) => r3(g.gap)) });
    // the string and its runs
    let text = '';
    const runs: TextDocument['runs'] = [];
    let hardWrapped = false;
    block.forEach((c, j) => {
      for (const seg of c.segments) {
        const startIdx = text.length;
        text += cleanText(seg.text, dropped);
        const st = seg.style;
        const run: TextDocument['runs'][number] = { start: startIdx, end: text.length };
        const f = fontFor(st);
        if (f.id !== font0.id) run.font = f.id;
        if (Math.abs(st.fontSize - size0) > 1e-6) run.size = r3(st.fontSize * s);
        const fill = tc.resolveColor(st, 'fill', at);
        const fill0 = tc.resolveColor(st0, 'fill', at);
        if (fill && fill0 && fill.rgb.some((v, i) => Math.abs(v - (fill0.rgb[i] as number)) > 1e-6)) run.fill = fill.rgb;
        if (Math.abs(tracking(st) - tracking(st0)) > 1e-6) run.tracking = tracking(st);
        if (st.textDecoration) run.decoration = st.textDecoration;
        if (run.end > run.start && (run.font || run.size !== undefined || run.fill || run.tracking !== undefined || run.decoration)) runs.push(run);
      }
      if (j < block.length - 1) {
        text += c.paragraphEnd ? '\r' : '\u0003';
        if (!c.paragraphEnd) hardWrapped = true;
      }
    });
    if (text.length > LIMITS.maxTextChars) {
      tc.rep.add('loss', 'SVG_UNSUPPORTED', `${at}: text longer than ${LIMITS.maxTextChars} characters was cut`, at);
      text = text.slice(0, LIMITS.maxTextChars);
    }
    // runs must stay inside the string and never span a final '\r' (lint IR_TEXT_RUN_RANGE)
    const clipped = runs.map((r) => ({ ...r, end: Math.min(r.end, text.length) })).filter((r) => r.end > r.start);
    if (dropped.has('TEXT_ASTRAL_REPLACED')) tc.rep.add('warn', 'TEXT_ASTRAL_REPLACED', `${at}: characters outside the Basic Multilingual Plane were replaced by U+FFFD until probe P12 shows After Effects keeps them`, at);
    if (dropped.has('TEXT_LINE_SEPARATOR_REPLACED')) tc.rep.add('info', 'TEXT_LINE_SEPARATOR_REPLACED', `${at}: U+2028 and U+2029 became the IR's forced line break (U+0003) and paragraph break`, at);
    const fill = tc.resolveColor(st0, 'fill', at);
    const stroke = tc.resolveColor(st0, 'stroke', at);
    if (!fill && !stroke) {
      tc.rep.add('info', 'EMPTY_NODE_SKIPPED', `${at}: text with neither fill nor stroke`, at);
      return;
    }
    const swPx = toPx(st0.strokeWidth, size0, 1) ?? 1;
    const doc: TextDocument = {
      text,
      font: font0.id,
      size: r3(size0 * s),
      tracking: tracking(st0),
      leading: r3(leading * s),
      justification: st0.textAnchor === 'middle' ? 2 : st0.textAnchor === 'end' ? 1 : 0,
      runs: clipped,
    };
    if (fill) doc.fill = fill.rgb;
    if (stroke) doc.stroke = { color: stroke.rgb, width: r3(swPx * (st0.nonScalingStroke ? 1 : s)), overFill: !st0.paintOrderStrokeFirst };
    if (spaceAfter > 0.05) doc.spaceAfter = r3(spaceAfter * s);
    // the pivot: the first baseline at the justification point, through the CTM
    const baseline = applyMat(node.ctm, [first.x, first.y]);
    const position: Vec2 = [r3(baseline[0]), r3(baseline[1])];
    let rotation = pl.rotation;
    let scale: Vec2 = [100 * pl.flip[0], 100 * pl.flip[1]];
    if (!pl.similarity) {
      const d = decompose([[node.ctm[0][0], node.ctm[0][1], 0], [node.ctm[1][0], node.ctm[1][1], 0]]);
      rotation = d.rotation;
      scale = [r3(d.scale[0]), r3(d.scale[1])];
    }
    const lineCount = text.split(/[\r\u0003]/).length;
    // point text: AE does not read the box predictions; they come from the resolved face (hhea metrics, Figma's
    // half-leading model) and the fonts module's predictor of AE's own first-baseline hang
    const lh = r3(leading * s);
    const sizePx = size0 * s;
    let firstFromTop = (lh - sizePx) / 2 + 0.8 * sizePx;
    let aeFirst = 0.72 * sizePx;
    const res = font0.resolved;
    if (res) {
      const upm = res.metrics.upm || 1000;
      const asc = (res.metrics.asc / upm) * sizePx, desc = (Math.abs(res.metrics.desc) / upm) * sizePx;
      firstFromTop = (lh - (asc + desc)) / 2 + asc;
      try {
        aeFirst = aeFirstBaseline(res, sizePx).fromBoxTop;
      } catch {
        // an unreadable face keeps the estimate
      }
    }
    const place: TextPlacement = {
      target: { baseline: position },
      predicted: {
        firstBaselineFromTop: r3(firstFromTop),
        lineCount,
        aeFirstBaselineFromTop: r3(aeFirst),
        lineHeightPx: lh,
        contentHeight: r3(lh * lineCount),
        boxSafetyPx: 0,
      },
      hardWrapped,
    };
    if (dropped.size) place.dropped = [...dropped];
    // opacity: the fill's alpha (AE text fill has no alpha of its own); the element's opacity is applied by lower.ts
    const alpha = fill ? fill.alpha : stroke ? stroke.alpha : 1;
    if (fill && stroke && Math.abs(fill.alpha - stroke.alpha) > 1e-6) tc.rep.add('loss', 'SVG_UNSUPPORTED', `${at}: text fill and stroke opacities differ; the fill opacity is used for both`, at);
    const layerName = text.replace(/[\r\u0003]+/g, ' ').slice(0, 64) || 'Text';
    const layer: TextLayer = {
      kind: 'text',
      id: idFor(k),
      name: node.name !== 'text' && node.name !== 'Text' ? node.name : layerName,
      role: 'content',
      inPoint: frames.inPoint,
      outPoint: frames.outPoint,
      startTime: 0,
      ae: { label: 2, shy: false, guide: false, locked: false, enabled: true },
      blend: 'NORMAL',
      transform: { anchor: { k: [0, 0] }, scale: { k: scale }, rotation: { k: r3(rotation) }, position: { k: position } },
      opacity: { k: r3(alpha * 100) },
      masks: [],
      effects: [],
      styles: [],
      markers: [],
      doc: { k: doc },
      animators: [],
      place,
      pivot: 'firstBaseline',
      origin: { svg: { id: node.idAttr, xpath: node.xpath } },
    };
    // local space of a text layer: origin at the pivot, axes from rotation and scale
    const rad = (rotation * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad), sx = scale[0] / 100, sy = scale[1] / 100;
    const compFromLocal: Mat2x3 = [[cos * sx, -sin * sy, position[0]], [sin * sx, cos * sy, position[1]]];
    out.push({ layer, compFromLocal });
  });
  return out;
}
