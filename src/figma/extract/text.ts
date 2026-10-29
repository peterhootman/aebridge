// TEXT (and TEXT_PATH) fields: node-level style, styled segments, and the clone-based measurement.
//
// Segments: getStyledTextSegments with the full field list first; on a throw the twelve fields penpot uses
// (penpot-exporter-figma-plugin, translators/text/styledTextSegmentFields.ts, MPL-2.0) with the dropped
// names in MCP_TEXT_FIELDS_DROPPED. Figma can return undefined fontName, fontSize, letterSpacing or lineHeight
// on a segment (penpot changelog 0.20.0); the schema requires them, so the node-level value (or a neutral
// placeholder) stands in and MCP_TEXT_SEGMENT_INCOMPLETE names the segment and the fields.
//
// Measurement: ported in our own words from Paradoximus's AEUX fork (Apache-2.0), Figma/AEUX/src/code.js
// 24-75: a clone at the page root with rotation 0, the HEIGHT pass for fixed boxes, effects, strokes,
// decoration and case stripped, a single "H" for the first baseline and a single "d" for AE's ascent, then
// leadingTrim NONE for the line height. The clone is removed in a finally; the live node is never touched
// and no getRange* call is made per character.

import { MCP_FONT_LOAD_FAILED, MCP_TEXT_FIELDS_DROPPED, MCP_TEXT_MEASURE_FAILED, MCP_TEXT_SEGMENT_INCOMPLETE, message, platformError, warn } from './errors.ts';
import { get, isMixed, put, rect, type Kind } from './value.ts';
import type { Ctx, FNode, Rec } from './types.ts';

const TWELVE = ['fontName', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'indentation', 'listOptions', 'fills', 'fillStyleId', 'textStyleId'];
const NEWER = ['textDecorationStyle', 'textDecorationColor', 'textDecorationThickness', 'textDecorationOffset', 'hyperlink', 'openTypeFeatures'];

const NODE_FIELDS: [string, Kind][] = [
  ['characters', 's'], ['fontSize', 'n'], ['lineHeight', '*'], ['letterSpacing', '*'], ['paragraphSpacing', 'n'], ['paragraphIndent', 'n'],
  ['listSpacing', 'n'], ['textAlignHorizontal', 's'], ['textAlignVertical', 's'], ['textAutoResize', 's'], ['textCase', 's'],
  ['textDecoration', 's'], ['textTruncation', 's'], ['leadingTrim', 's'], ['hangingPunctuation', 'b'], ['hangingList', 'b'],
];

const SEG_FIELDS: [string, Kind][] = [
  ['start', 'n'], ['end', 'n'], ['characters', 's'], ['fontName', 'o'], ['fontSize', 'n'], ['fontWeight', 'n'], ['fills', 'a'],
  ['fillStyleId', 's'], ['textStyleId', 's'], ['letterSpacing', '*'], ['lineHeight', '*'], ['textCase', 's'], ['textDecoration', 's'],
  ['textDecorationStyle', 's'], ['textDecorationColor', '*'], ['textDecorationThickness', '*'], ['textDecorationOffset', '*'],
  ['listOptions', '*'], ['indentation', 'n'], ['hyperlink', '*'], ['openTypeFeatures', '*'],
];

function fontName(v: unknown): { family: string; style: string } | null {
  if (!v || typeof v !== 'object' || isMixed(v)) return null;
  const o = v as Rec;
  return typeof o.family === 'string' && typeof o.style === 'string' ? { family: o.family, style: o.style } : null;
}

function segments(ctx: Ctx, node: FNode, id: string): Rec[] {
  let raw: Rec[] = [];
  try {
    raw = node.getStyledTextSegments(TWELVE.concat(NEWER));
  } catch (e) {
    try {
      raw = node.getStyledTextSegments(TWELVE);
      warn(ctx, MCP_TEXT_FIELDS_DROPPED, id, NEWER.join(',') + ': ' + message(e));
    } catch (e2) {
      platformError(ctx, id, 'getStyledTextSegments', e2);
      return [];
    }
  }
  return Array.isArray(raw) ? raw : [];
}

/** The `text` block of a TEXT or TEXT_PATH node. */
export function readText(ctx: Ctx, node: FNode, id: string, unk: Rec): Rec {
  const t: Rec = {};
  for (const [k, kind] of NODE_FIELDS) put(ctx, t, unk, k, get(ctx, node, k), kind, 'text.' + k);
  const mx = get(ctx, node, 'maxLines');
  if (mx === null || (typeof mx === 'number' && isFinite(mx))) t.maxLines = mx;
  const nodeFont = fontName(get(ctx, node, 'fontName'));
  if (nodeFont) t.fontName = nodeFont;
  else if (isMixed(get(ctx, node, 'fontName'))) put(ctx, t, unk, 'fontName', get(ctx, node, 'fontName'), 'o', 'text.fontName');

  const segs: Rec[] = [];
  for (const s of segments(ctx, node, id)) {
    const o: Rec = {};
    for (const [k, kind] of SEG_FIELDS) {
      if (k === 'fontName') {
        const f = fontName(s.fontName);
        if (f) o.fontName = f;
      } else put(ctx, o, unk, k, s[k], kind, 'segment.' + k);
    }
    const missing: string[] = [];
    const fill = (k: string, v: unknown): void => {
      if (o[k] === undefined) {
        missing.push(k);
        o[k] = v;
      }
    };
    fill('start', 0);
    fill('end', 0);
    fill('characters', '');
    fill('fontName', nodeFont || { family: '', style: '' });
    fill('fontSize', typeof t.fontSize === 'number' ? t.fontSize : 0);
    fill('fills', []);
    fill('letterSpacing', t.letterSpacing === undefined ? null : t.letterSpacing);
    fill('lineHeight', t.lineHeight === undefined ? null : t.lineHeight);
    fill('textCase', typeof t.textCase === 'string' ? t.textCase : 'ORIGINAL');
    fill('textDecoration', typeof t.textDecoration === 'string' ? t.textDecoration : 'NONE');
    if (missing.length) warn(ctx, MCP_TEXT_SEGMENT_INCOMPLETE, id, o.start + '-' + o.end + ': ' + missing.join(','));
    segs.push(o);
  }
  t.segments = segs;

  // The schema requires the node-level fields; mixed numbers and font fall back to the first segment.
  const first = segs[0];
  if (!t.fontName) t.fontName = first ? first.fontName : { family: '', style: '' };
  if (typeof t.fontSize !== 'number') t.fontSize = first && typeof first.fontSize === 'number' ? first.fontSize : 0;
  if (t.characters === undefined) t.characters = '';
  if (t.lineHeight === undefined) t.lineHeight = null;
  if (t.letterSpacing === undefined) t.letterSpacing = null;
  if (typeof t.paragraphSpacing !== 'number') t.paragraphSpacing = 0;
  for (const k of ['textAlignHorizontal', 'textAlignVertical', 'textAutoResize', 'textCase', 'textDecoration']) if (typeof t[k] !== 'string') t[k] = '';
  return t;
}

/** Loads every distinct font of a TEXT node (one getRangeAllFontNames call, never per character). */
export async function loadFonts(ctx: Ctx, node: FNode, id: string, seen: Set<string>): Promise<boolean> {
  let ok = true;
  let fonts: unknown[] = [];
  try {
    const n = String(node.characters || '').length;
    fonts = n > 0 ? node.getRangeAllFontNames(0, n) : [node.fontName];
  } catch (e) {
    warn(ctx, MCP_FONT_LOAD_FAILED, id, message(e));
    return false;
  }
  for (const f of fonts) {
    const fn = fontName(f);
    if (!fn) continue;
    const key = fn.family + '\u0000' + fn.style;
    if (seen.has(key)) continue;
    try {
      await figma.loadFontAsync(fn);
      seen.add(key);
    } catch (e) {
      ok = false;
      warn(ctx, MCP_FONT_LOAD_FAILED, id, fn.family + ' ' + fn.style + ': ' + message(e));
    }
  }
  return ok;
}

/** text.measured from a page-root clone; absent (with MCP_TEXT_MEASURE_FAILED) when anything throws. */
export async function measure(ctx: Ctx, node: FNode, id: string, page: FNode, fonts: Set<string>): Promise<Rec | undefined> {
  let probe: FNode = null;
  try {
    if (!String(node.characters || '').length) return undefined;
    if (!(await loadFonts(ctx, node, id, fonts))) throw new Error('fonts not loaded');
    probe = node.clone();
    (page || figma.currentPage).appendChild(probe);
    probe.rotation = 0;
    let alignOffset = 0;
    let contentHeight = Number(node.height);
    if (node.textAutoResize === 'NONE' || node.textAutoResize === 'TRUNCATE') {
      probe.textAutoResize = 'HEIGHT';
      contentHeight = Number(probe.height);
      if (node.textAlignVertical === 'CENTER') alignOffset = (node.height - contentHeight) / 2;
      if (node.textAlignVertical === 'BOTTOM') alignOffset = node.height - contentHeight;
    }
    probe.effects = [];
    probe.strokes = [];
    probe.textDecoration = 'NONE';
    probe.textCase = 'ORIGINAL';
    probe.textAutoResize = 'WIDTH_AND_HEIGHT';
    probe.characters = 'H';
    const bbH = rect(probe.absoluteBoundingBox);
    const rbH = rect(probe.absoluteRenderBounds);
    if (!bbH || !rbH) throw new Error('no render bounds for "H"');
    const baselineFromLineTop = rbH.y + rbH.height - bbH.y;
    probe.characters = 'd';
    const bbD = rect(probe.absoluteBoundingBox);
    const rbD = rect(probe.absoluteRenderBounds);
    if (!bbD || !rbD) throw new Error('no render bounds for "d"');
    const aeAscent = baselineFromLineTop - (rbD.y - bbD.y);
    if (probe.leadingTrim && probe.leadingTrim !== 'NONE') probe.leadingTrim = 'NONE';
    const out = { firstBaselineFromTop: alignOffset + baselineFromLineTop, aeAscent, lineHeightPx: Number(probe.height), contentHeight };
    for (const k of Object.keys(out)) if (!isFinite((out as Rec)[k] as number)) throw new Error('non-finite ' + k);
    return out;
  } catch (e) {
    warn(ctx, MCP_TEXT_MEASURE_FAILED, id, message(e));
    return undefined;
  } finally {
    if (probe) {
      try {
        probe.remove();
      } catch (e) {
        warn(ctx, MCP_TEXT_MEASURE_FAILED, id, 'clone not removed: ' + message(e));
      }
    }
  }
}
