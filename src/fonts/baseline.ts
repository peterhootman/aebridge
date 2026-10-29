// Figma's text baseline model, verified by live measurement on 35 text nodes (5 fonts including the
// large-ascender Pacifico, 13 to 100 px; docs/research/research-summary.md followup-3):
//
//   - Figma reads the hhea table only (ascender, descender, lineGap).
//   - The line height is rounded half up to a whole pixel before layout: AUTO = (asc + desc + gap) / upm * size,
//     PIXELS as given, PERCENT = v / 100 * size (22.5 px -> 23).
//   - Glyphs sit in the line box with CSS half-leading and each baseline snaps to a whole pixel:
//       baseline(0) = roundHalfUp(blockTop + (L - (asc + desc)) / 2 + asc)
//     with blockTop = 0, (boxH - contentH) / 2 or boxH - contentH for TOP, CENTER, BOTTOM, and
//     contentH = lines * L + paragraphSpacing per '\n' paragraph break (not per U+2028).
//   - Line n sits n * L below line 0, plus paragraphSpacing for every paragraph break above it.
//
// Measured: Inter 100 px, L = 121/200/100/150 gives 97/136/86/111; Roboto 93/134/84/109; Inter 100 px in a 400 px
// box gives TOP 97, CENTER 236, BOTTOM 376.
import type { FontkitFont } from 'fontkit';
import type { ResolvedFont } from './metrics.ts';
import { openResolved } from './metrics.ts';
import { fallback } from './match.ts';

/** Round half up with a guard for binary noise (22.4999999999 is 22.5 and rounds to 23). */
export function roundHalfUp(v: number): number {
  return Math.floor(v + 0.5 + 1e-7);
}

// The REST TEXT node fields the model reads (MCP dumps are normalized to the same shape by src/figma); the
// Plugin API lineHeight object is accepted too.
export interface FigmaTextLike {
  characters?: string;
  style?: {
    fontFamily?: string;
    fontStyle?: string;
    fontWeight?: number;
    italic?: boolean;
    fontPostScriptName?: string | null;
    fontSize?: number;
    lineHeightPx?: number;
    lineHeightUnit?: string; // 'PIXELS' | 'FONT_SIZE_%' | 'INTRINSIC_%'
    lineHeightPercent?: number;
    lineHeightPercentFontSize?: number;
    lineHeight?: { unit: 'AUTO' } | { unit: 'PIXELS' | 'PERCENT'; value: number };
    paragraphSpacing?: number;
    textAlignVertical?: string;
    textAutoResize?: string;
  };
  size?: { x: number; y: number } | [number, number];
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
  textAutoResize?: string;
  // the MCP dump's clone measurement (src/figma normalize writes it here): its contentHeight gives the line count
  // of a fixed box without a wrap prediction
  aebMeasured?: { firstBaselineFromTop: number; aeAscent: number; lineHeightPx: number; contentHeight: number };
}

export interface FigmaBaselineOptions {
  // the composed lines when known (a wrap prediction, the dump's measurement, a hard-wrapped string): one entry per
  // line, true when that line starts a new paragraph ('\n' above it). The first entry is ignored.
  lineStarts?: boolean[];
  // the line count when known without the breaks (e.g. round(renderBounds.h / L)); paragraph breaks are then
  // assumed to fall on hard lines in order
  lineCount?: number;
  // the box height to align in; defaults to the node height
  boxHeight?: number;
}

export interface FigmaBaselines {
  L: number; // the rounded line pitch, px
  firstBaseline: number; // px below the node (box) top, whole pixel
  lines: number; // the line count (the figma module reads it under this name)
  lineCount: number; // the same count
  baselines: number[]; // every line's baseline, px below the box top
  contentHeight: number;
  blockTop: number;
  asc: number; // px
  desc: number; // px
  autoL: number; // the unrounded hhea AUTO line height of the resolved face, px
  lineHeightSource: 'node' | 'font';
  // Figma's own AUTO line height (lineHeightPx) against the resolved face's hhea AUTO: false means Figma laid the
  // text out with different metrics (another face or version), so the baselines may be off by a pixel
  metricsAgree: boolean | null;
  vAlign: 'TOP' | 'CENTER' | 'BOTTOM';
  linesEstimated: boolean; // true when the line count came from hard breaks only (a fixed box that may wrap)
}

function nodeHeight(node: FigmaTextLike): number | null {
  if (Array.isArray(node.size)) return node.size[1];
  if (node.size && typeof node.size === 'object') return node.size.y;
  if (node.absoluteBoundingBox) return node.absoluteBoundingBox.height;
  return null;
}

/** The hard line structure of a Figma string: '\n' starts a paragraph, U+2028 a line in the same paragraph. */
export function hardLines(text: string): boolean[] {
  const starts: boolean[] = [false];
  for (const ch of text) {
    if (ch === '\n') starts.push(true);
    else if (ch === ' ') starts.push(false);
  }
  return starts;
}

/**
 * Section 4 contract `figmaBaselines(node, font): {L, firstBaseline, lines}`: Figma's first baseline, line pitch
 * and line count for a TEXT node, computed with the verified half-leading model from the resolved face's hhea
 * metrics. Without a font (the importer had none) the vendored fallback face for the node's style is used.
 */
export function figmaBaselines(node: FigmaTextLike, font: Pick<ResolvedFont, 'metrics'> | undefined, opts: FigmaBaselineOptions = {}): FigmaBaselines {
  const st = node.style ?? {};
  const size = st.fontSize ?? 12;
  const m = (font ?? fallback({ fontFamily: st.fontFamily ?? '', fontStyle: st.fontStyle ?? null, fontWeight: st.fontWeight ?? null, italic: st.italic ?? null })).metrics;
  const k = size / m.upm;
  const asc = m.asc * k;
  const desc = m.desc * k;
  const autoL = (m.asc + m.desc + m.lineGap) * k;
  let rawL = autoL;
  let source: FigmaBaselines['lineHeightSource'] = 'font';
  let figmaAuto: number | null = null;
  const unit = st.lineHeightUnit;
  const lh = st.lineHeight;
  if (lh && lh.unit === 'PIXELS') {
    rawL = lh.value;
    source = 'node';
  } else if (lh && lh.unit === 'PERCENT') {
    rawL = (lh.value / 100) * size;
    source = 'node';
  } else if (unit === 'PIXELS' && typeof st.lineHeightPx === 'number') {
    rawL = st.lineHeightPx;
    source = 'node';
  } else if (unit === 'FONT_SIZE_%' && typeof st.lineHeightPercentFontSize === 'number') {
    rawL = (st.lineHeightPercentFontSize / 100) * size;
    source = 'node';
  } else if (typeof st.lineHeightPx === 'number' && (unit === 'INTRINSIC_%' || unit === undefined)) {
    // AUTO (or a percent of the intrinsic height): Figma's own number is the truth for Figma's layout
    rawL = st.lineHeightPx;
    source = 'node';
    if (unit === 'INTRINSIC_%' && (st.lineHeightPercent === undefined || Math.abs(st.lineHeightPercent - 100) < 1e-6)) figmaAuto = st.lineHeightPx;
  }
  const L = roundHalfUp(rawL);
  const metricsAgree = figmaAuto === null ? null : Math.abs(figmaAuto - autoL) <= Math.max(0.05, 0.002 * size);

  const text = node.characters ?? '';
  const resize = node.textAutoResize ?? st.textAutoResize ?? 'NONE';
  const spacing = st.paragraphSpacing ?? 0;
  const hard = hardLines(text);
  const paraBreaks = hard.filter((s, i) => i > 0 && s).length;
  const h = opts.boxHeight ?? nodeHeight(node);
  let starts: boolean[];
  let estimated = false;
  if (opts.lineStarts && opts.lineStarts.length) starts = opts.lineStarts.map((s, i) => i > 0 && s);
  else {
    let count = opts.lineCount ?? 0;
    if (!count && (resize === 'HEIGHT' || resize === 'WIDTH_AND_HEIGHT') && h !== null && L > 0) {
      count = Math.max(1, Math.round((h - spacing * paraBreaks) / L));
    }
    const measured = node.aebMeasured?.contentHeight;
    if (!count && typeof measured === 'number' && measured > 0 && L > 0) {
      count = Math.max(1, Math.round((measured - spacing * paraBreaks) / L));
    }
    if (!count) {
      count = hard.length;
      estimated = resize === 'NONE' || resize === 'TRUNCATE';
    }
    starts = spreadBreaks(hard, count);
  }
  const lineCount = starts.length;
  const breaksBefore: number[] = [];
  let acc = 0;
  starts.forEach((s, i) => {
    if (i > 0 && s) acc++;
    breaksBefore.push(acc);
  });
  const contentHeight = lineCount * L + spacing * acc;
  const vRaw = (st.textAlignVertical ?? 'TOP').toUpperCase();
  const vAlign: FigmaBaselines['vAlign'] = vRaw === 'CENTER' || vRaw === 'BOTTOM' ? vRaw : 'TOP';
  const boxH = h ?? contentHeight;
  const blockTop = vAlign === 'TOP' ? 0 : vAlign === 'CENTER' ? (boxH - contentHeight) / 2 : boxH - contentHeight;
  const half = (L - (asc + desc)) / 2;
  const baselines = starts.map((_, i) => roundHalfUp(blockTop + half + asc + i * L + spacing * (breaksBefore[i] as number)));
  return {
    L,
    firstBaseline: baselines[0] as number,
    lines: lineCount,
    lineCount,
    baselines,
    contentHeight,
    blockTop,
    asc,
    desc,
    autoL,
    lineHeightSource: source,
    metricsAgree,
    vAlign,
    linesEstimated: estimated,
  };
}

/** Distributes `count` lines over the hard structure: soft-wrapped lines go to the end of their paragraph. */
function spreadBreaks(hard: boolean[], count: number): boolean[] {
  if (count <= hard.length) return hard.slice(0, Math.max(1, count));
  // more lines than hard lines: Figma wrapped somewhere; without the wrap positions, extra lines are placed
  // after the last hard line, which keeps every paragraph break above them in the same order
  return hard.concat(new Array<boolean>(count - hard.length).fill(false));
}

export interface WrapOptions {
  width: number; // the box width, px; Infinity for auto width
  letterSpacing?: number; // px added after every character (Figma letterSpacing in px)
}

export interface WrapResult {
  lines: string[];
  lineStarts: boolean[]; // per line, true when a '\n' paragraph break precedes it
  widths: number[]; // advance width of each line without trailing spaces, px
}

function advance(font: FontkitFont, s: string, size: number, letterSpacing: number): number {
  if (!s) return 0;
  const run = font.layout(s);
  const k = size / (font.unitsPerEm || 1000);
  return run.advanceWidth * k + letterSpacing * [...s].length;
}

/**
 * A greedy line-wrap prediction with the resolved face (fontkit advance widths with kerning): breaks after
 * spaces, a word wider than the box breaks per character (AE's composer does; Figma's exact rule for an overlong
 * word is unknown, NOTES of Paradoximus section 4). Used for the line count of fixed boxes and TEXT_REFLOW_RISK.
 */
export function predictLines(text: string, font: Pick<ResolvedFont, 'file' | 'faceIndex' | 'psName'>, size: number, opts: WrapOptions): WrapResult {
  const f = openResolved(font);
  const ls = opts.letterSpacing ?? 0;
  const width = opts.width;
  const lines: string[] = [];
  const lineStarts: boolean[] = [];
  const widths: number[] = [];
  const push = (s: string, para: boolean): void => {
    lines.push(s);
    lineStarts.push(lines.length > 1 && para);
    widths.push(advance(f, s.replace(/\s+$/, ''), size, ls));
  };
  const paragraphs = text.split('\n');
  paragraphs.forEach((para, pi) => {
    const hardParts = para.split(' ');
    hardParts.forEach((part, hi) => {
      let paraStart = pi > 0 && hi === 0;
      const tokens = part.match(/\S+\s*|\s+/g) ?? [''];
      const fits = (s: string): boolean => advance(f, s.replace(/\s+$/, ''), size, ls) <= width + 1e-6;
      let cur = '';
      for (const tok of tokens) {
        if (cur !== '' && !fits(cur + tok)) {
          push(cur, paraStart);
          paraStart = false;
          cur = '';
        }
        if (cur === '' && !fits(tok)) {
          // overlong word: break per character
          let piece = '';
          for (const ch of tok) {
            if (piece && !fits(piece + ch)) {
              push(piece, paraStart);
              paraStart = false;
              piece = ch;
            } else piece += ch;
          }
          cur = piece;
        } else cur += tok;
      }
      push(cur, paraStart);
    });
  });
  return { lines, lineStarts, widths };
}
