// TEXT nodes to editable text layers (rule 10.13). Box text for textAutoResize NONE, HEIGHT and TRUNCATE, point text for
// WIDTH_AND_HEIGHT. The string: '\n' to '\r' paragraphs, U+2028 to U+0003 forced breaks, U+2029 to '\r', LOWER and TITLE case
// applied, UPPER and SMALL_CAPS kept as caps options, list markers synthesized from lineTypes and lineIndentations, astral
// characters replaced by U+FFFD with the runs re-indexed (TEXT_ASTRAL_REPLACED). Explicit px leading, tracking
// letterSpacingPx / fontSize * 1000, runs from characterStyleOverrides. Fonts through fonts.match and fonts.fallback (every face
// that did not resolve is FONT_SUBSTITUTED: the runtime's own cascade then substitutes in AE as well). Placement: the anchor is
// the first baseline at the justification point and position is the Figma target of that point in the parent's space; Figma's
// first baseline comes from fonts.figmaBaselines, else from the dump's clone measurement, else from the half-leading model with
// Inter's hhea metrics (research followup-3: firstBaseline = roundHalfUp(blockTop + (L - (asc + desc)) / 2 + asc)); a fixed box
// within one line of its content grows by one leading downward (TEXT_REFLOW_RISK info) unless noBoxSafety.
import path from 'node:path';
import type { FontRef, TextDocument, TextLayer, TextPlacement, Vec2 } from '../ir/types.ts';
import { apply, decompose } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { item } from './errors.ts';
import { fontId } from './ids.ts';
import { LABEL, newLayerBase, origin, report, rgb, round6, r6v, setTransform, type CompCtx, type ImportCtx } from './import-ctx.ts';
import { visiblePaints, firstStop } from './paint.ts';
import type { FigmaBaselines, FigmaDeps, FNode, FontStyleQuery, FTypeStyle, ResolvedFont } from './types.ts';

// the hhea metrics per em of Inter 3.19, the build Figma uses (fonts/vendor/SOURCES.md): the fallback when no font file resolved
export const DEFAULT_METRICS = { asc: 2728 / 2816, desc: 680 / 2816, gap: 0 };
// AE's own first-baseline hang for box text, per em, when no face resolved (Helvetica measured 0.719 em on 26.5, p03)
export const DEFAULT_AE_HANG = 0.719;
/** The box widening that restores Figma's line count under a slightly wider face: tried in steps, never past the cap. */
export const WIDEN_STEP_PX = 0.25;
export const WIDEN_MAX_PX = 2;

export function roundHalfUp(v: number): number {
  return Math.floor(v + 0.5);
}

const WEIGHT_NAMES: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extra\s*light|ultra\s*light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi\s*bold|demi\s*bold/i, 600],
  [/extra\s*bold|ultra\s*bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

function weightFromStyle(style: string): number {
  for (const [re, w] of WEIGHT_NAMES) if (re.test(style)) return w;
  return 400;
}

function styleFromWeight(w: number, italic: boolean): string {
  const names: Record<number, string> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
  const base = names[Math.round(w / 100) * 100] ?? 'Regular';
  if (!italic) return base;
  return base === 'Regular' ? 'Italic' : `${base} Italic`;
}

export function fontQuery(style: FTypeStyle): FontStyleQuery {
  const italic = style.italic === true || /italic|oblique/i.test(style.fontStyle ?? '');
  const weight = typeof style.fontWeight === 'number' ? style.fontWeight : weightFromStyle(style.fontStyle ?? '');
  return {
    fontFamily: style.fontFamily ?? 'Inter',
    fontStyle: style.fontStyle ?? styleFromWeight(weight, italic),
    fontWeight: weight,
    italic,
    fontPostScriptName: typeof style.fontPostScriptName === 'string' && style.fontPostScriptName !== '' ? style.fontPostScriptName : null,
  };
}

/** The FontRef of a style, resolved once per face; FONT_SUBSTITUTED when the face did not resolve to a local file. */
export function fontRef(ctx: ImportCtx, style: FTypeStyle, at: string): FontRef {
  const q = fontQuery(style);
  const id = fontId(q.fontFamily, q.fontStyle, q.fontPostScriptName);
  const known = ctx.fonts.get(id);
  if (known) return known;
  const ref: FontRef = { id, family: q.fontFamily, style: q.fontStyle, weight: q.fontWeight, italic: q.italic, postScriptName: q.fontPostScriptName };
  let resolved: ResolvedFont | undefined;
  let why = '';
  if (ctx.deps.match) {
    try {
      resolved = ctx.deps.match(q);
    } catch (err) {
      why = `fonts.match threw: ${(err as Error).message}`;
    }
  } else {
    why = 'the fonts module is unavailable';
  }
  if (!resolved || resolved.stage === 'unresolved') {
    let fb: ResolvedFont | undefined;
    if (ctx.deps.fallback) {
      try {
        fb = ctx.deps.fallback(q);
      } catch {
        fb = undefined;
      }
    }
    if (fb) resolved = { ...fb, stage: 'unresolved' };
    // the face the preview actually draws is the fallback FILE (vendored Inter or Roboto); fb.psName stays the requested
    // name, which is what After Effects is asked for
    const drawn = fb && fb.file ? path.basename(fb.file).replace(/\.(ttf|otf|ttc|otc)$/i, '') : null;
    report(ctx, 'warn', 'FONT_SUBSTITUTED', `font ${q.fontFamily} ${q.fontStyle}${q.fontPostScriptName ? ` (${q.fontPostScriptName})` : ''} did not resolve to a local file${why ? ` (${why})` : ''}; ${drawn ? `the preview draws ${drawn} (vendored)` : fb ? 'no vendored fallback face was found (set AEB_FONTS_VENDOR_DIR), so the default metrics stand in' : 'the default metrics stand in'}, and AE is asked for ${fb?.psName ?? q.fontPostScriptName ?? q.fontFamily}, which it substitutes unless the font is installed`, at, { font: q, ...(drawn ? { previewFace: drawn } : {}) });
    if (fb && !fb.file) report(ctx, 'warn', 'FONT_FALLBACK_MISSING', `no vendored fallback font (fonts/vendor/inter, fonts/vendor/roboto) was found; set AEB_FONTS_VENDOR_DIR to the folder holding inter/ and roboto/`, at);
  }
  if (resolved?.approximate) {
    const a = resolved.approximate;
    report(ctx, 'warn', 'FONT_MATCH_APPROXIMATE', `font ${q.fontFamily} ${q.fontStyle}: no exact face is installed, the nearest one is ${resolved.psName} (weight ${a.weight}${a.italic !== q.italic ? `, ${a.italic ? 'italic' : 'upright'}` : ''}${a.remainder ? `, ${a.remainder}` : ''}); After Effects is asked for the requested face first`, at, { font: q, approximate: a, psName: resolved.psName });
  }
  if (resolved) ref.resolved = resolved;
  ctx.fonts.set(id, ref);
  return ref;
}

function overrideStyle(node: FNode, id: number): FTypeStyle {
  const base = node.style ?? {};
  if (id === 0) return base;
  const o = node.styleOverrideTable?.[String(id)] ?? {};
  return { ...base, ...o };
}

function lineHeightPx(style: FTypeStyle, size: number): number {
  if (style.lineHeightUnit === 'FONT_SIZE_%' && typeof style.lineHeightPercentFontSize === 'number') return (style.lineHeightPercentFontSize / 100) * size;
  if (typeof style.lineHeightPx === 'number' && style.lineHeightPx > 0) return style.lineHeightPx;
  return (DEFAULT_METRICS.asc + DEFAULT_METRICS.desc + DEFAULT_METRICS.gap) * size;
}

function solidFill(style: FTypeStyle | undefined, node: FNode): { rgb: [number, number, number]; alpha: number; approx: boolean } | null {
  const fills = visiblePaints(style?.fills ?? node.fills);
  if (fills.length === 0) return null;
  const top = fills[fills.length - 1];
  if (!top) return null;
  const op = typeof top.opacity === 'number' ? top.opacity : 1;
  if (top.type === 'SOLID') return { rgb: rgb(top.color), alpha: (typeof top.color?.a === 'number' ? top.color.a : 1) * op, approx: fills.length > 1 };
  if (top.type.startsWith('GRADIENT_')) return { rgb: firstStop(top), alpha: op, approx: true };
  return { rgb: [0, 0, 0], alpha: op, approx: true };
}

interface BuiltString {
  text: string;
  /** output index -> override id */
  ids: number[];
  astral: number;
  listed: boolean;
}

function titleCase(s: string): string {
  return s.replace(/(^|[\s\-/(["'])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** Lines a string forces: one more than its paragraph breaks (CRLF, CR, LF, U+2029) and forced breaks (U+2028). */
export function hardLineCount(chars: string): number {
  return chars.split(/\r\n|[\r\n\u2028\u2029]/).length;
}

/** Paragraph breaks only (CRLF, CR, LF, U+2029): where paragraph spacing applies. */
export function paragraphBreaks(chars: string): number {
  return chars.split(/\r\n|[\r\n\u2029]/).length - 1;
}

function buildString(node: FNode): BuiltString {
  const src = node.characters ?? '';
  const overrides = node.characterStyleOverrides ?? [];
  const lineTypes = node.lineTypes ?? [];
  const indents = node.lineIndentations ?? [];
  let text = '';
  const ids: number[] = [];
  let astral = 0;
  let listed = false;
  let line = 0;
  let atLineStart = true;
  const counters: number[] = [];
  const caseOf = (id: number): string | undefined => overrideStyle(node, id).textCase;
  for (let i = 0; i < src.length; i++) {
    const id = overrides[i] ?? 0;
    if (atLineStart) {
      atLineStart = false;
      const t = lineTypes[line];
      const indent = indents[line] ?? 0;
      if (t === 'ORDERED' || t === 'UNORDERED') {
        listed = true;
        counters.length = indent + 1;
        counters[indent] = (counters[indent] ?? 0) + 1;
        const marker = t === 'UNORDERED' ? '•' : `${counters[indent]}.`;
        const prefix = '\t'.repeat(indent) + marker + '\t';
        for (const ch of prefix) {
          text += ch;
          ids.push(id);
        }
      } else {
        counters.length = 0;
      }
    }
    const code = src.charCodeAt(i);
    let ch = src[i] as string;
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < src.length) {
      const next = src.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        astral++;
        text += '�';
        ids.push(id);
        continue;
      }
    }
    // CRLF is one paragraph break (the '\n' that follows carries it) and a lone CR is one too, so AE's text and the
    // predicted line count (hardLineCount) agree
    if (ch === '\r' && src[i + 1] === '\n') continue;
    if (ch === '\n' || ch === '\r' || ch === ' ') {
      ch = '\r';
      line++;
      atLineStart = true;
    } else if (ch === ' ') {
      ch = '\u0003';
    } else {
      const tc = caseOf(id);
      if (tc === 'LOWER') ch = ch.toLowerCase();
    }
    text += ch;
    ids.push(id);
  }
  // TITLE case works on words, so it is applied per run of characters sharing the case
  if (ids.some((id) => caseOf(id) === 'TITLE')) {
    let out = '';
    let k = 0;
    while (k < text.length) {
      const tc = caseOf(ids[k] ?? 0);
      let j = k;
      while (j < text.length && caseOf(ids[j] ?? 0) === tc) j++;
      const chunk = text.slice(k, j);
      out += tc === 'TITLE' ? titleCase(chunk) : chunk;
      k = j;
    }
    text = out;
  }
  return { text, ids, astral, listed };
}

function justification(align: string | undefined): TextDocument['justification'] {
  switch (align) {
    case 'RIGHT':
      return 1;
    case 'CENTER':
      return 2;
    case 'JUSTIFIED':
      return 3;
    default:
      return 0;
  }
}

function caps(tc: string | undefined): TextDocument['caps'] | undefined {
  if (tc === 'UPPER') return 'ALL';
  if (tc === 'SMALL_CAPS' || tc === 'SMALL_CAPS_FORCED') return 'SMALL';
  return undefined;
}

function paragraphIndentOf(style: FTypeStyle): number {
  return typeof style.paragraphIndent === 'number' && Number.isFinite(style.paragraphIndent) ? style.paragraphIndent : 0;
}

/** The style overrides a string actually uses, the base style first. */
function usedStyles(node: FNode, ids: number[]): FTypeStyle[] {
  const seen = new Set<number>([0]);
  for (const id of ids) seen.add(id);
  return [...seen].sort((a, b) => a - b).map((id) => overrideStyle(node, id));
}

/** The OpenType switches the text sets, upper-case tags as Figma writes them; nothing carries them to After Effects. */
function openTypeOn(node: FNode, ids: number[]): string[] {
  const out = new Set<string>();
  for (const st of usedStyles(node, ids)) {
    const flags = st.opentypeFlags;
    if (flags && typeof flags === 'object') for (const tag of Object.keys(flags as Record<string, unknown>)) out.add(tag.toUpperCase());
  }
  return [...out].sort();
}

/** The decorations a text draws: `decoration` stays on the runs for a later build step, nothing reads it yet. */
function decorationsOf(node: FNode, ids: number[]): string[] {
  const out = new Set<string>();
  for (const st of usedStyles(node, ids)) if (st.textDecoration === 'UNDERLINE' || st.textDecoration === 'STRIKETHROUGH') out.add(st.textDecoration);
  return [...out].sort();
}

export interface TextOpts {
  id: string;
  parent?: string;
  /** the node's matrix in the parent layer's space, Figma px */
  M: Mat2x3;
}

/**
 * The node's rendered ink height in its own (unrotated) frame: absoluteRenderBounds is axis-aligned in page space, so it
 * is the text's height only when the node is not rotated (or turned by 180 degrees), and its width at 90 or 270 degrees.
 * Under any other rotation it mixes width and height and is not used (null).
 */
export function unrotatedRenderHeight(node: FNode): number | null {
  const bb = node.absoluteBoundingBox;
  const rb = node.absoluteRenderBounds;
  const w = node.size?.x;
  const h = node.size?.y;
  if (!bb || !rb || typeof w !== 'number' || typeof h !== 'number') return null;
  const eps = 0.01;
  if (Math.abs(bb.width - w) < eps && Math.abs(bb.height - h) < eps) return rb.height;
  if (Math.abs(bb.width - h) < eps && Math.abs(bb.height - w) < eps) return rb.width;
  return null;
}

/** Figma's first baseline (from the box top, Figma px), line height and line count for the node. */
export function figmaPlacement(ctx: ImportCtx, node: FNode, font: FontRef, at: string): FigmaBaselines & { source: 'fonts' | 'measured' | 'model' } {
  const style = node.style ?? {};
  const size = style.fontSize ?? 12;
  const resize = style.textAutoResize ?? 'NONE';
  const hard = hardLineCount(node.characters ?? '');
  if (ctx.deps.figmaBaselines) {
    try {
      // a fixed box's line count is not in the node: Figma's rendered ink height over the line pitch stands in for it
      const opts: { lineCount?: number } = {};
      const Lg = roundHalfUp(lineHeightPx(style, size));
      const inkH = unrotatedRenderHeight(node);
      if ((resize === 'NONE' || resize === 'TRUNCATE') && inkH !== null && Lg > 0) opts.lineCount = Math.max(hard, Math.round(inkH / Lg));
      else if ((resize === 'NONE' || resize === 'TRUNCATE') && node.absoluteRenderBounds && Lg > 0) {
        report(ctx, 'info', 'TEXT_REFLOW_RISK', `node ${node.id} "${node.name}": the box is rotated, so Figma's line count cannot be read from its axis-aligned render bounds; the line count is estimated by the fonts module`, at, { estimated: true });
      }
      // without a resolved face the fonts module lays the text out with its vendored fallback (Inter or Roboto), which is
      // also what Figma's server-side catalog uses for those families
      const b = ctx.deps.figmaBaselines(node, font.resolved, opts);
      if (b && Number.isFinite(b.firstBaseline) && Number.isFinite(b.L)) return { L: b.L, firstBaseline: b.firstBaseline, lines: b.lines, source: 'fonts' };
    } catch (err) {
      report(ctx, 'warn', 'FONT_SUBSTITUTED', `fonts.figmaBaselines threw for node ${node.id}: ${(err as Error).message}; the half-leading model with default metrics is used`, at);
    }
  }
  const L = roundHalfUp(lineHeightPx(style, size));
  const h = node.size?.y ?? 0;
  const paragraphs = hard - 1;
  const ps = style.paragraphSpacing ?? 0;
  const auto = resize === 'WIDTH_AND_HEIGHT' || resize === 'HEIGHT';
  let lines = Math.max(1, hard);
  if (auto && L > 0) lines = Math.max(lines, Math.round((h - ps * paragraphs) / L));
  else if (L > 0) {
    const inkH = unrotatedRenderHeight(node);
    if (inkH !== null) lines = Math.max(lines, Math.round(inkH / L));
  }
  if (node.aebMeasured && Number.isFinite(node.aebMeasured.firstBaselineFromTop)) {
    return { L: node.aebMeasured.lineHeightPx || L, firstBaseline: node.aebMeasured.firstBaselineFromTop, lines, source: 'measured' };
  }
  const contentH = lines * L + ps * paragraphs;
  const v = style.textAlignVertical ?? 'TOP';
  const blockTop = v === 'CENTER' ? (h - contentH) / 2 : v === 'BOTTOM' ? h - contentH : 0;
  const asc = DEFAULT_METRICS.asc * size;
  const desc = DEFAULT_METRICS.desc * size;
  return { L, firstBaseline: roundHalfUp(blockTop + (L - (asc + desc)) / 2 + asc), lines, source: 'model' };
}

export function textLayer(ctx: ImportCtx, cc: CompCtx, node: FNode, o: TextOpts): TextLayer {
  const s = ctx.s;
  const style = node.style ?? {};
  const size = style.fontSize ?? 12;
  const w = node.size?.x ?? 0;
  const h = node.size?.y ?? 0;
  const base = fontRef(ctx, style, o.id);
  const built = buildString(node);
  if (built.astral > 0) report(ctx, 'warn', 'TEXT_ASTRAL_REPLACED', `node ${node.id} "${node.name}": ${built.astral} character(s) outside the BMP replaced by U+FFFD (runs re-indexed)`, o.id);
  if (built.listed) report(ctx, 'info', 'TEXT_LIST_SYNTHESIZED', `node ${node.id} "${node.name}": list markers written into the string from lineTypes and lineIndentations`, o.id);
  if (style.textTruncation === 'ENDING') report(ctx, 'loss', 'TEXT_TRUNCATION_DROPPED', `node ${node.id} "${node.name}": Figma truncates this text with an ellipsis; AE shows the full string`, o.id);
  const indent = paragraphIndentOf(style);
  if (indent !== 0) report(ctx, 'loss', 'TEXT_INDENT_DROPPED', `node ${node.id} "${node.name}": Figma indents each paragraph's first line by ${round6(indent)} px; AE draws it at the margin`, o.id, { paragraphIndent: indent });
  const features = openTypeOn(node, built.ids);
  if (features.length) report(ctx, 'loss', 'TEXT_OPENTYPE_DROPPED', `node ${node.id} "${node.name}": the OpenType switches ${features.join(', ')} do not reach After Effects, which sets its defaults`, o.id, { features });
  const decorations = decorationsOf(node, built.ids);
  if (decorations.length) report(ctx, 'loss', 'TEXT_DECORATION_DROPPED', `node ${node.id} "${node.name}": the ${decorations.join(' and ').toLowerCase()} is not built in After Effects`, o.id, { decorations });
  const fill = solidFill(style, node);
  if (fill?.approx) report(ctx, 'loss', 'TEXT_PAINT_APPROX', `node ${node.id} "${node.name}": the text fill is drawn with one solid color (gradient, image or stacked fills are not represented)`, o.id);
  const place = figmaPlacement(ctx, node, base, o.id);
  const L = place.L;
  const tracking = typeof style.letterSpacing === 'number' && size > 0 ? round6((style.letterSpacing / size) * 1000) : 0;
  const doc: TextDocument = {
    text: built.text,
    font: base.id,
    size: round6(size * s),
    tracking,
    leading: round6(L * s),
    justification: justification(style.textAlignHorizontal),
    runs: [],
  };
  if (fill) doc.fill = fill.rgb;
  const c = caps(style.textCase);
  if (c) doc.caps = c;
  if (typeof style.paragraphSpacing === 'number' && style.paragraphSpacing > 0) doc.spaceAfter = round6(style.paragraphSpacing * s);
  const strokes = visiblePaints(node.strokes);
  if (strokes.length > 0 && (node.strokeWeight ?? 0) > 0) {
    const top = strokes[strokes.length - 1];
    const align = node.strokeAlign ?? 'OUTSIDE';
    const color = top?.type === 'SOLID' ? rgb(top.color) : top ? firstStop(top) : ([0, 0, 0] as [number, number, number]);
    doc.stroke = { color, width: round6((node.strokeWeight ?? 0) * s * (align === 'CENTER' ? 1 : 2)), overFill: align === 'OUTSIDE' };
    if (align === 'INSIDE' || strokes.length > 1 || top?.type !== 'SOLID') report(ctx, 'loss', 'TEXT_PAINT_APPROX', `node ${node.id} "${node.name}": the text stroke is approximated (AE text strokes are centred on the glyph outline)`, o.id);
  }
  // runs
  const runs: TextDocument['runs'] = [];
  const end = built.text.endsWith('\r') ? built.text.length - 1 : built.text.length;
  let k = 0;
  while (k < end) {
    const id = built.ids[k] ?? 0;
    let j = k;
    while (j < end && (built.ids[j] ?? 0) === id) j++;
    if (id !== 0) {
      const st = overrideStyle(node, id);
      const run: TextDocument['runs'][number] = { start: k, end: j };
      const f = fontRef(ctx, st, o.id);
      if (f.id !== base.id) run.font = f.id;
      if (typeof st.fontSize === 'number' && st.fontSize !== size) run.size = round6(st.fontSize * s);
      const rf = solidFill(st, node);
      if (rf && (!fill || rf.rgb.some((v, n) => v !== fill.rgb[n]))) run.fill = rf.rgb;
      if (typeof st.letterSpacing === 'number' && st.letterSpacing !== style.letterSpacing) run.tracking = round6((st.letterSpacing / (st.fontSize ?? size)) * 1000);
      const rc = caps(st.textCase);
      if (rc && rc !== c) run.caps = rc;
      if (st.textDecoration === 'UNDERLINE' || st.textDecoration === 'STRIKETHROUGH') run.decoration = st.textDecoration;
      if (Object.keys(run).length > 2) runs.push(run);
    }
    k = j;
  }
  if ((style.textDecoration === 'UNDERLINE' || style.textDecoration === 'STRIKETHROUGH') && end > 0) {
    // the document-level decoration as a run over the whole string (TextDocument has no document-level decoration)
    runs.unshift({ start: 0, end, decoration: style.textDecoration });
    const covered = runs.slice(1);
    for (const r of covered) if (r.decoration === undefined) r.decoration = style.textDecoration;
  }
  doc.runs = mergeRuns(runs);

  // placement (10.13)
  const autoResize = style.textAutoResize ?? 'NONE';
  const point = autoResize === 'WIDTH_AND_HEIGHT';
  const just = doc.justification;
  const jxLocal = just === 1 ? w : just === 2 ? w / 2 : 0;
  const fb = place.firstBaseline;
  const paragraphs = paragraphBreaks(node.characters ?? '');
  const contentHeight = place.lines * L + (style.paragraphSpacing ?? 0) * paragraphs;
  let safety = 0;
  if (!point && !ctx.opts.noBoxSafety && h - contentHeight < L) {
    safety = Math.max(L, Math.min(6, Math.max(2, 0.15 * L))) * s;
    report(ctx, 'info', 'TEXT_REFLOW_RISK', `node ${node.id} "${node.name}": the box is within one line of its content; AE's box grows by ${round6(safety)} px downward so its own composer cannot drop a line`, o.id, { added: round6(safety) });
  }
  const inkHeight = unrotatedRenderHeight(node);
  if (place.source === 'fonts' && (autoResize === 'HEIGHT' || autoResize === 'WIDTH_AND_HEIGHT') && inkHeight !== null && L > 0) {
    const figmaLines = Math.round(inkHeight / L);
    if (figmaLines > 0 && figmaLines !== place.lines) report(ctx, 'warn', 'TEXT_REFLOW_RISK', `node ${node.id} "${node.name}": predicted ${place.lines} line(s), Figma rendered about ${figmaLines}`, o.id, { predicted: place.lines, figma: figmaLines });
  }
  // the fontkit wrap prediction against Figma's own line count (decisions row Text wrap): a face that lays the string out
  // wider than Figma's copy did (another font version, a substitute) makes AE's composer, and the preview, break a line
  // Figma did not
  let widen = 0;
  if (!point && ctx.deps.predictLines && base.resolved && w > 0 && place.lines > 0) {
    try {
      const ls = typeof style.letterSpacing === 'number' ? style.letterSpacing : 0;
      const predicted = ctx.deps.predictLines(built.text.replace(/\r/g, '\n').replace(/\n$/, ''), base.resolved, size, { width: w, letterSpacing: ls });
      const n = predicted.lines.length;
      // a face a little wider than Figma's (Inter 4.1 against Figma's Inter 3.19: up to 1.65 px per short string) breaks a line
      // Figma did not: widen the box by the smallest step up to WIDEN_MAX_PX that restores Figma's line count, away from
      // the justification side, so AE's composer and the preview keep Figma's lines (lint subtracts boxWidenPx)
      if (n > place.lines && !ctx.opts.noBoxSafety) {
        for (let dw = WIDEN_STEP_PX; dw <= WIDEN_MAX_PX + 1e-9; dw += WIDEN_STEP_PX) {
          const m = ctx.deps.predictLines(built.text.replace(/\r/g, '\n').replace(/\n$/, ''), base.resolved, size, { width: w + dw, letterSpacing: ls }).lines.length;
          if (m === place.lines) {
            // one more step of headroom: the prediction can fit the line exactly, and AE's composer rounds its own way
            widen = round6(dw + WIDEN_STEP_PX);
            break;
          }
        }
      }
      if (widen > 0) {
        report(ctx, 'info', 'TEXT_REFLOW_RISK', `node ${node.id} "${node.name}": ${base.resolved.psName} wraps this text into ${n} line(s) at the box width ${round6(w)} px, Figma laid out ${place.lines}; the box is widened by ${widen} px so AE keeps Figma's lines`, o.id, { predicted: n, figma: place.lines, width: round6(w), widened: widen });
      } else if (n !== place.lines) {
        report(ctx, 'warn', 'TEXT_REFLOW_RISK', `node ${node.id} "${node.name}": ${base.resolved.psName} wraps this text into ${n} line(s) at the box width ${round6(w)} px, Figma laid out ${place.lines}; AE's composer and the preview may break the lines differently`, o.id, { predicted: n, figma: place.lines, width: round6(w) });
      }
    } catch {
      // the prediction is advisory; a face fontkit cannot open was already reported by the font match
    }
  }
  if (ctx.opts.hardWrap) report(ctx, 'warn', 'HARD_WRAP_SKIPPED', `node ${node.id}: --hard-wrap needs the composed line breaks, which this importer does not compute yet; the text wraps in AE`, o.id);
  const W = (w + widen) * s;
  const H = h * s + safety;
  if (!point) {
    const vAlign = style.textAlignVertical === 'CENTER' ? 'CENTER' : style.textAlignVertical === 'BOTTOM' ? 'BOTTOM' : 'TOP';
    doc.box = { size: [round6(W), round6(H)], vAlign, firstBaselineFromTop: round6(fb * s), autoFit: autoResize === 'HEIGHT' ? 'HEIGHT' : 'NONE' };
  }
  let aeHang = DEFAULT_AE_HANG * size * s;
  if (ctx.deps.aeFirstBaseline && base.resolved) {
    try {
      aeHang = ctx.deps.aeFirstBaseline(base.resolved, size * s).fromBoxTop;
    } catch {
      // keep the default hang
    }
  } else if (node.aebMeasured && Number.isFinite(node.aebMeasured.aeAscent)) {
    aeHang = node.aebMeasured.aeAscent * s;
  }
  const target = apply(o.M, [jxLocal, fb]);
  const targetComp: Vec2 = [target[0] * s, target[1] * s];
  const d = decompose(o.M);
  if (d.bake) report(ctx, 'loss', 'SKEW_BAKED', `node ${node.id}: the text layer's matrix holds skew or scale; text cannot be baked, the orthonormal part is used`, o.id);
  const placeOut: TextPlacement = {
    target: { baseline: r6v(targetComp) },
    predicted: {
      firstBaselineFromTop: round6(fb * s),
      lineCount: place.lines,
      aeFirstBaselineFromTop: round6(aeHang),
      lineHeightPx: round6(L * s),
      contentHeight: round6(contentHeight * s),
      boxSafetyPx: round6(safety),
    },
    hardWrapped: false,
  };
  if (widen > 0) placeOut.predicted.boxWidenPx = round6(widen * s);
  const fontDelta = fontInkDelta(ctx, node, built, base, { at: o.id, size, w, widen, point, just: doc.justification, lines: place.lines, stroked: doc.stroke !== undefined });
  if (fontDelta !== null) placeOut.predicted.fontWidthDeltaPx = round6(fontDelta * s);
  if (!point) {
    // the widened box grows away from the justification point: right for left text, both sides for centred, left for right
    const tl = apply(o.M, [just === 1 ? -widen : just === 2 ? -widen / 2 : 0, 0]);
    placeOut.boxTopLeft = r6v([tl[0] * s, tl[1] * s]);
  }
  const dropped: NonNullable<TextPlacement['dropped']> = [];
  if (style.textTruncation === 'ENDING') dropped.push('TEXT_TRUNCATION_DROPPED');
  if (built.astral > 0) dropped.push('TEXT_ASTRAL_REPLACED');
  if (dropped.length) placeOut.dropped = dropped;
  const layer: TextLayer = { ...newLayerBase(cc, o.id, node.name, 'content', LABEL.text), kind: 'text', doc: { k: doc }, animators: [], place: placeOut, pivot: 'firstBaseline' };
  if (o.parent !== undefined) layer.parent = o.parent;
  const jxBox = just === 1 ? W / 2 : just === 2 ? 0 : -W / 2;
  const anchor: Vec2 = point ? [0, 0] : [jxBox, -H / 2 + fb * s];
  setTransform(layer, { anchor, position: targetComp, scale: d.bake ? [Math.sign(d.scale[0]) * 100, Math.sign(d.scale[1]) * 100] : d.scale, rotation: d.rotation });
  const opacity = (node.opacity ?? 1) * (fill ? fill.alpha : 1);
  layer.opacity = { k: round6(opacity * 100) };
  layer.origin = origin(ctx, node, node.size ? { size: { x: node.size.x, y: node.size.y } } : {});
  return layer;
}

/** The predicted ink width may differ from Figma's by this much (source px at 1x) before FONT_METRICS_DIFFER is reported. */
export const FONT_METRICS_TOLERANCE_PX = 0.5;
/**
 * The most a font build explains (source px at 1x), or FONT_METRICS_CEILING_SHARE of the ink width when that is more: Inter
 * 4.0 and 4.1 against Figma's 3.19 measure at most 1.65 px on 21 strings. Past it FONT_METRICS_DIFFER is still reported, with
 * no allowance: a cause that large is not a font build.
 */
export const FONT_METRICS_CEILING_PX = 3;
export const FONT_METRICS_CEILING_SHARE = 0.02;

/**
 * Figma's own ink extent of an unrotated text node, in its own px from the node box's left edge: absoluteRenderBounds
 * against absoluteBoundingBox, only when the node is not rotated, flipped or skewed in page space (the render bounds are
 * axis-aligned), and only when nothing but the glyphs can widen them (no stroke, no visible effect, no decoration).
 */
export function figmaInkX(node: FNode): { left: number; right: number } | null {
  const bb = node.absoluteBoundingBox;
  const rb = node.absoluteRenderBounds;
  const w = node.size?.x;
  const h = node.size?.y;
  if (!bb || !rb || typeof w !== 'number' || typeof h !== 'number' || !(rb.width > 0)) return null;
  const T = node.absoluteTransform;
  if (T) {
    const [[a, c], [b, d]] = [T[0] as number[], T[1] as number[]];
    if (!(Math.abs((a as number) - 1) < 1e-4 && Math.abs(b as number) < 1e-4 && Math.abs(c as number) < 1e-4 && Math.abs((d as number) - 1) < 1e-4)) return null;
  } else if (!(Math.abs(bb.width - w) < 0.01 && Math.abs(bb.height - h) < 0.01)) return null;
  if ((node.effects ?? []).some((e) => e && e.visible !== false)) return null;
  if (visiblePaints(node.strokes).length > 0 && (node.strokeWeight ?? 0) > 0) return null;
  return { left: rb.x - bb.x, right: rb.x + rb.width - bb.x };
}

/**
 * Decision R3 (10.13): lays every line out with the installed face (each run at its size, tracking and OpenType features)
 * and compares the text's predicted ink width with Figma's own (`figmaInkX`; the dump has no per-line widths, so the
 * node's ink width and its line count are what is compared). Over FONT_METRICS_TOLERANCE_PX it reports FONT_METRICS_DIFFER
 * (warn) and returns the signed delta in source px (installed minus Figma), which the importer stores as
 * TextPlacement.predicted.fontWidthDeltaPx. Only a font build is allowed for, so a delta needs a face that can differ by
 * build and nothing else that could widen the text. Null when it is within tolerance or cannot be predicted: a face that
 * is not the requested one (unresolved, or the nearest weight or italic: FONT_MATCH_APPROXIMATE), a rotated node, list
 * markers, small caps, a justified paragraph of several lines, a paragraph indent, a replaced astral character, a glyph
 * the face does not have, another line count than Figma's, a wrap through runs of different metrics. Reported with no
 * allowance (null too): a delta over the ceiling, or a face that is Figma's own build, where no build difference exists.
 */
function fontInkDelta(
  ctx: ImportCtx,
  node: FNode,
  built: BuiltString,
  base: FontRef,
  o: { at: string; size: number; w: number; widen: number; point: boolean; just: TextDocument['justification']; lines: number; stroked: boolean },
): number | null {
  const lineInk = ctx.deps.lineInk;
  if (!lineInk || !base.resolved || !exactFace(base) || built.listed || built.astral > 0 || o.stroked) return null;
  const fig = figmaInkX(node);
  if (!fig) return null;
  const text = built.text.replace(/\r/g, '\n').replace(/\u0003/g, '\u2028').replace(/\n$/, '');
  const style = node.style ?? {};
  if (paragraphIndentOf(style) !== 0) return null;
  // the lines AE composes: the hard lines of point text, the wrap prediction at the (widened) box width otherwise
  let lines: string[];
  try {
    if (o.point || !ctx.deps.predictLines) lines = text.split(/[\n\u2028]/);
    else lines = ctx.deps.predictLines(text, base.resolved, o.size, { width: o.w + o.widen, letterSpacing: typeof style.letterSpacing === 'number' ? style.letterSpacing : 0 }).lines;
  } catch {
    return null;
  }
  if (o.just === 3 && lines.length > 1) return null;
  // the width of another wrap says nothing about a build, and predictLines wraps with the base face only
  if (lines.length !== o.lines) return null;
  if (!o.point && lines.length > hardLineCount(text) && !sameMetrics(node, built, base, o.size)) return null;
  let pos = 0;
  let left = Infinity;
  let right = -Infinity;
  const faces = new Map<string, { font: NonNullable<FontRef['resolved']>; family: string }>([[base.resolved.psName, { font: base.resolved, family: base.family }]]);
  for (const line of lines) {
    if (text.slice(pos, pos + line.length) !== line) return null;
    const start = pos;
    pos += line.length;
    if (text[pos] === '\n' || text[pos] === '\u2028') pos++;
    const runs: Parameters<NonNullable<FigmaDeps['lineInk']>>[0] = [];
    let k = start;
    while (k < start + line.length) {
      const id = built.ids[k] ?? 0;
      let j = k;
      while (j < start + line.length && (built.ids[j] ?? 0) === id) j++;
      const st = overrideStyle(node, id);
      const f = id === 0 ? base : fontRef(ctx, st, o.at);
      if (!f.resolved || !exactFace(f)) return null;
      if (st.textDecoration === 'UNDERLINE' || st.textDecoration === 'STRIKETHROUGH') return null;
      const cp = caps(st.textCase);
      if (cp === 'SMALL') return null;
      let chunk = text.slice(k, j);
      if (cp === 'ALL') chunk = chunk.toUpperCase();
      const features: Record<string, boolean> = {};
      const flags = st.opentypeFlags;
      // Figma writes the tags in upper case, fontkit reads them in lower case and ignores any other spelling
      if (flags && typeof flags === 'object') for (const [tag, on] of Object.entries(flags as Record<string, unknown>)) features[tag.toLowerCase()] = Boolean(on);
      runs.push({ text: chunk, font: f.resolved, size: typeof st.fontSize === 'number' ? st.fontSize : o.size, letterSpacing: typeof st.letterSpacing === 'number' ? st.letterSpacing : 0, ...(Object.keys(features).length ? { features } : {}) });
      faces.set(f.resolved.psName, { font: f.resolved, family: f.family });
      k = j;
    }
    let ink: ReturnType<NonNullable<FigmaDeps['lineInk']>>;
    try {
      ink = lineInk(runs);
    } catch {
      return null;
    }
    if (ink.notdef) return null;
    if (ink.left === null || ink.right === null) continue;
    // the line's pen origin under AE's justification: the anchor is Figma's (left edge, centre or right edge of the box)
    const x0 = o.just === 1 ? o.w - ink.advance : o.just === 2 ? (o.w - ink.advance) / 2 : 0;
    left = Math.min(left, x0 + ink.left);
    right = Math.max(right, x0 + ink.right);
  }
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  const predicted = right - left;
  const figma = fig.right - fig.left;
  const delta = predicted - figma;
  if (Math.abs(delta) <= FONT_METRICS_TOLERANCE_PX) return null;
  const version = (f: NonNullable<FontRef['resolved']>): string | null => {
    try {
      return ctx.deps.fontVersion ? ctx.deps.fontVersion(f) : null;
    } catch {
      return null;
    }
  };
  const used = [...faces.values()].map((f) => ({ psName: f.font.psName, file: f.font.file, version: version(f.font), family: f.family }));
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  const edge = o.just === 1 ? 'left edge' : o.just === 2 ? 'both edges (half each)' : 'right edge';
  // a face of a family whose Figma build is known and which is another build names the fix; any other delta has no known cause
  const mismatch = used.map((f) => ctx.deps.buildMismatch?.(f.family, f.version) ?? null).find((m) => m !== null) ?? null;
  const ceiling = Math.max(FONT_METRICS_CEILING_PX, FONT_METRICS_CEILING_SHARE * figma);
  const figmaBuild = used.length > 0 && used.every((f) => ctx.deps.isFigmaBuild?.(f.family, f.version) === true);
  const overCeiling = Math.abs(delta) > ceiling;
  const allowed = !overCeiling && !figmaBuild;
  const verdict = allowed ? `After Effects follows the installed face, so the compare allows that much on the ${edge} and no more` : overCeiling ? `that is past what a font build explains (${r2(ceiling)} px), so the compare allows nothing` : `the installed face is Figma's own build, so no font explains it and the compare allows nothing`;
  const reported = item(
    'warn',
    'FONT_METRICS_DIFFER',
    `node ${node.id} "${node.name}": the installed ${used.map((f) => `${f.psName} (${f.file}, ${f.version ?? 'no version string'})`).join(' and ')} sets this text ${r2(predicted)} px wide in ink where Figma drew ${r2(figma)} px (${delta > 0 ? '+' : ''}${r2(delta)} px at 1x, ${lines.length} line(s)); ${verdict}${mismatch ? `. ${mismatch.fix}` : ''}`,
    o.at,
    { layer: o.at, node: node.id, figmaInkPx: round6(figma), predictedInkPx: round6(predicted), deltaPx: round6(delta), lines: lines.length, file: base.resolved.file, version: used[0]?.version ?? null, faces: used, justification: o.just, allowed, ...(mismatch ? { knownBuild: { build: mismatch.build, release: mismatch.release, releaseUrl: mismatch.releaseUrl, installed: mismatch.installed } } : {}) },
    'figma',
  );
  ctx.report.push(mismatch ? { ...reported, fallback: `${mismatch.fix}, restart After Effects and import again: the installed ${mismatch.installed} is another build, and with Figma's the text needs no allowance` } : reported);
  return allowed ? delta : null;
}

/** The requested face itself: resolved to an installed file, with no nearest-weight or nearest-italic stand-in. */
function exactFace(f: FontRef): boolean {
  return !!f.resolved && f.resolved.stage !== 'unresolved' && !f.resolved.approximate;
}

/** True when every run of the string has the base face, size and tracking, so a wrap computed with the base face holds. */
function sameMetrics(node: FNode, built: BuiltString, base: FontRef, size: number): boolean {
  const spacing = node.style?.letterSpacing ?? 0;
  for (const id of new Set(built.ids)) {
    if (id === 0) continue;
    const st = overrideStyle(node, id);
    if (fontId(fontQuery(st).fontFamily, fontQuery(st).fontStyle, fontQuery(st).fontPostScriptName) !== base.id) return false;
    if ((st.fontSize ?? size) !== size || (st.letterSpacing ?? 0) !== spacing) return false;
  }
  return true;
}

function mergeRuns(runs: TextDocument['runs']): TextDocument['runs'] {
  return runs.filter((r) => r.end > r.start);
}

export { styleFromWeight, weightFromStyle };
