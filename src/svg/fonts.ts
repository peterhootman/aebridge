// Font references for text layers, resolved through the fonts module (src/fonts, section 4): the five-stage matcher
// against this machine's font index. A CSS family list takes its first family the matcher resolves; generic families
// map to a common face first. When nothing resolves, the first family is kept (After Effects is asked for it by name)
// with the matcher's 'unresolved' result (the vendored fallback's metrics for the preview) and the importer reports
// FONT_SUBSTITUTED, so a missing font never fails silently.
import type { FontRef } from '../ir/types.ts';
import { defaultIndex, match, styleForWeight, type FontIndexEx } from '../fonts/index.ts';

const GENERIC: Record<string, string> = {
  'sans-serif': 'Helvetica',
  serif: 'Times New Roman',
  monospace: 'Courier New',
  cursive: 'Apple Chancery',
  fantasy: 'Papyrus',
  'system-ui': 'Helvetica Neue',
  'ui-sans-serif': 'Helvetica Neue',
  'ui-serif': 'Times New Roman',
  'ui-monospace': 'Courier New',
};

/** Figma's default text face, assumed when an SVG names no family (Figma's export omits it in some files). */
export const DEFAULT_FAMILY = 'Inter';

/** The families of a CSS font-family list, generic names mapped to a face. */
export function familyList(css: string | null): string[] {
  if (!css) return [];
  return css
    .split(',')
    .map((f) => f.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean)
    .map((f) => GENERIC[f.toLowerCase()] ?? f);
}

export function fontId(family: string, style: string): string {
  return 'font:' + `${family}-${style}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export interface FontPick { ref: FontRef; resolvedFamily: boolean }

/** The FontRef for a family list, weight and italic; `resolvedFamily` is false when nothing in the list resolved. */
export function pickFont(families: string[], weight: number, italic: boolean, index: FontIndexEx | undefined): FontPick {
  const w = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
  const style = styleForWeight(w, italic);
  const ix = index ?? defaultIndex();
  const list = families.length ? families : [DEFAULT_FAMILY];
  for (const family of list) {
    const r = match({ family, style, weight: w, italic, postScriptName: null }, ix);
    if (r.stage !== 'unresolved') {
      return { ref: { id: fontId(family, style), family, style, weight: w, italic, postScriptName: r.psName, resolved: r }, resolvedFamily: true };
    }
  }
  const family = list[0] as string;
  const r = match({ family, style, weight: w, italic, postScriptName: null }, ix);
  return { ref: { id: fontId(family, style), family, style, weight: w, italic, postScriptName: null, resolved: r }, resolvedFamily: false };
}
