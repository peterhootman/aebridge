// Layer names. With "Include id attribute" on, Figma writes each layer's name as the element id and makes ids unique by
// appending _2, _3, ... to repeated names (research svg-pipeline, Figma dialect); the importer strips that suffix again
// when the base name also exists (or a sibling suffix does), so three layers called "Vector" come back as "Vector"
// before the per-comp collision rule of section 10.3 renames them "Vector", "Vector (2)", "Vector (3)". Figma's own
// paint-server and helper ids (paint0_linear_..., filter0_d_..., clip0_..., mask0_..., pattern0, image0_...) are never
// layer names. Inkscape's inkscape:label wins over its generated ids.
import type { Element } from '@xmldom/xmldom';
import { attr, tagOf } from './dom.ts';

const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';
const FIGMA_HELPER_ID = /^(paint\d+_(linear|radial|angular|diamond)|filter\d+_[a-z]+|clip\d+|mask\d+|pattern\d+|image\d+|path-\d+-(inside|outside)-\d+)(_|$)/i;
// ids editors generate from the tag name and a counter (Inkscape's rect3171, path3187-4, g3618; Illustrator's Layer_1)
// name nothing, so the tag's default name (or the text content) is used instead
const GENERATED_ID = /^(svg|g|path|rect|circle|ellipse|line|polyline|polygon|text|tspan|image|use|a|switch|layer|Layer)[-_]?\d+(-\d+)*$/;

const DEFAULT_NAMES: Record<string, string> = {
  path: 'Vector',
  rect: 'Rectangle',
  circle: 'Ellipse',
  ellipse: 'Ellipse',
  line: 'Line',
  polyline: 'Polyline',
  polygon: 'Polygon',
  image: 'Image',
  g: 'Group',
  a: 'Group',
  use: 'Group',
  svg: 'Frame',
  switch: 'Group',
  text: 'Text',
  symbol: 'Group',
};

/** Strip Figma's _N dedupe suffix when the id's base name is also used (or another _N of it is). */
export function dedupeFigmaId(id: string, idCounts: Map<string, number>): string {
  const m = /^(.*\S)_(\d+)$/.exec(id);
  if (!m) return id;
  const base = m[1] as string;
  if (idCounts.has(base)) return base;
  for (const other of idCounts.keys()) {
    if (other !== id && other.startsWith(base + '_') && /^\d+$/.test(other.slice(base.length + 1))) return base;
  }
  return id;
}

/** The display name of an element: inkscape:label, then the de-duplicated id, then a Figma-style default by tag. */
export function elementName(el: Element, idCounts: Map<string, number>, fallback?: string): string {
  const label = el.getAttributeNS(INKSCAPE_NS, 'label') || el.getAttribute('inkscape:label');
  if (label && label.trim()) return clean(label);
  const id = attr(el, 'id');
  if (id && !FIGMA_HELPER_ID.test(id) && !GENERATED_ID.test(id)) return clean(dedupeFigmaId(id, idCounts));
  if (fallback) return clean(fallback);
  return DEFAULT_NAMES[tagOf(el)] ?? tagOf(el);
}

function clean(s: string): string {
  // AE layer names are one line; control characters were removed by sanitize
  const one = s.replace(/[\r\n\t]+/g, ' ').trim();
  return one.length > 200 ? one.slice(0, 200) : one || 'Layer';
}

/** Per-comp collision rule (section 10.3): the second "Vector" becomes "Vector (2)". */
export class NameTable {
  private readonly used = new Map<string, number>();
  unique(name: string): string {
    const n = this.used.get(name);
    if (n === undefined) {
      this.used.set(name, 1);
      return name;
    }
    let k = n + 1;
    while (this.used.has(`${name} (${k})`)) k += 1;
    this.used.set(name, k);
    this.used.set(`${name} (${k})`, 1);
    return `${name} (${k})`;
  }
}
