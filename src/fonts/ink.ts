// The ink extent of one laid-out line with the resolved face (decision R3 of the Phase 1 closeout, ARCHITECTURE 10.13):
// fontkit shapes each run at its size, tracking and OpenType features, the glyph outlines' bounding boxes are placed at
// their pen positions, and the line's ink runs from the leftmost outline edge to the rightmost. The importer compares that
// with Figma's own ink (absoluteRenderBounds) to predict, before After Effects runs, a face that sets the string wider or
// narrower than Figma's copy of the same family did (FONT_METRICS_DIFFER).
import type { ResolvedFont } from './metrics.ts';
import { openResolved } from './metrics.ts';
import { nameById } from './scan.ts';

export interface InkRun {
  text: string;
  font: Pick<ResolvedFont, 'file' | 'faceIndex' | 'psName'>;
  /** px */
  size: number;
  /** px added after every character (Figma letterSpacing in px) */
  letterSpacing?: number;
  /** OpenType feature switches on top of fontkit's defaults (kern, liga, calt and the like stay on unless set false) */
  features?: Record<string, boolean>;
}

export interface LineInk {
  /** leftmost outline edge from the line's pen origin, px; null when the line draws no outline */
  left: number | null;
  /** rightmost outline edge from the line's pen origin, px */
  right: number | null;
  /** advance width without trailing whitespace, px (letter spacing after the last drawn character excluded) */
  advance: number;
  /** glyphs the face does not have (glyph 0, .notdef): After Effects draws those from another font */
  notdef: number;
}

/**
 * Lays the runs out one after another on one line (no kerning across a run boundary) and returns the ink extent and the
 * advance. Trailing whitespace adds nothing: its glyphs have no outline and the advance stops at the last drawn glyph's
 * advance.
 */
export function lineInk(runs: InkRun[]): LineInk {
  let pen = 0;
  let left = Infinity;
  let right = -Infinity;
  let advance = 0;
  let notdef = 0;
  for (const r of runs) {
    if (!r.text) continue;
    const f = openResolved(r.font);
    const k = r.size / (f.unitsPerEm || 1000);
    const ls = r.letterSpacing ?? 0;
    const glyphRun = r.features && Object.keys(r.features).length ? f.layout(r.text, r.features) : f.layout(r.text);
    for (let i = 0; i < glyphRun.glyphs.length; i++) {
      const g = glyphRun.glyphs[i];
      const p = glyphRun.positions[i];
      if (!g || !p) continue;
      if (g.id === 0) notdef++;
      let bb: { minX: number; maxX: number } | null = null;
      try {
        bb = g.bbox;
      } catch {
        bb = null;
      }
      const drawn = bb !== null && Number.isFinite(bb.minX) && Number.isFinite(bb.maxX) && bb.maxX > bb.minX;
      if (drawn && bb) {
        const x = pen + p.xOffset * k;
        left = Math.min(left, x + bb.minX * k);
        right = Math.max(right, x + bb.maxX * k);
      }
      pen += p.xAdvance * k;
      if (drawn) advance = pen;
      pen += ls;
    }
  }
  return { left: Number.isFinite(left) ? left : null, right: Number.isFinite(right) ? right : null, advance, notdef };
}

/** The face's version string (name ID 5), for the report; null when the name table has none. */
export function fontVersion(font: Pick<ResolvedFont, 'file' | 'faceIndex' | 'psName'>): string | null {
  try {
    return nameById(openResolved(font), 5);
  } catch {
    return null;
  }
}
