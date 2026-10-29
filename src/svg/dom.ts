// Steps 2 and 3 of the SVG pipeline: parse with @xmldom/xmldom (failing loudly on a fatal parse error), index every
// element by id (gradients, patterns, images, masks, clip paths, filters, symbols and any `<use>` target), and give every
// source element its xpath, the input of its svg: id (section 3.1).
import { DOMParser } from '@xmldom/xmldom';
import type { Document, Element } from '@xmldom/xmldom';
import { LIMITS, sanitizeDom } from './sanitize.ts';
import { Reporter, SvgImportError, item } from './report.ts';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export interface ParsedSvg {
  doc: Document;
  root: Element;
  byId: Map<string, Element>;
  xpath: Map<Element, string>;
  elementCount: number;
  idCounts: Map<string, number>; // every id attribute value in the document (Figma's _2 dedupe needs the base names)
}

/** True for elements in the SVG namespace or in no namespace (hand-written files often omit xmlns). */
export function isSvg(el: Element): boolean {
  return el.namespaceURI === SVG_NS || el.namespaceURI === null || el.namespaceURI === '';
}

export function tagOf(el: Element): string {
  return el.localName || el.nodeName;
}

/** The SVG element children of an element, in document order. */
export function childElements(el: Element): Element[] {
  const out: Element[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1 && isSvg(n as Element)) out.push(n as Element);
  return out;
}

/** An attribute value, or null when absent or empty. */
export function attr(el: Element, name: string): string | null {
  const v = el.getAttribute(name);
  return v === null || v === '' ? null : v;
}

export function parseSvg(text: string, rep: Reporter): ParsedSvg {
  const warnings: string[] = [];
  let doc: Document;
  try {
    const parser = new DOMParser({
      onError: (level: 'warning' | 'error' | 'fatalError', message: string) => {
        if (level === 'fatalError') throw new Error(message);
        warnings.push(`${level}: ${message}`);
      },
    });
    doc = parser.parseFromString(text, 'image/svg+xml');
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new SvgImportError('SVG_PARSE_ERROR', `the SVG is not well-formed XML: ${message}`, [item('error', 'SVG_PARSE_ERROR', `the SVG is not well-formed XML: ${message}`)]);
  }
  for (const w of warnings.slice(0, 20)) rep.add('warn', 'SVG_XML_WARNING', `XML parser ${w}`);
  if (warnings.length > 20) rep.add('warn', 'SVG_XML_WARNING', `${warnings.length - 20} more XML parser warnings not listed`);
  const root = doc.documentElement;
  if (!root || tagOf(root) !== 'svg' || !isSvg(root)) {
    const what = root ? `<${root.nodeName}>` : 'nothing';
    throw new SvgImportError('SVG_NOT_SVG', `the root element is ${what}, not <svg>`, [item('error', 'SVG_NOT_SVG', `the root element is ${what}, not <svg>`)]);
  }
  const count = sanitizeDom(root, rep);
  if (count > LIMITS.maxElements) {
    const why = Number.isFinite(count) ? `${count} elements (the limit is ${LIMITS.maxElements})` : `elements nested deeper than ${LIMITS.maxDepth}`;
    throw new SvgImportError('SVG_TOO_COMPLEX', `the SVG has ${why}`, [item('error', 'SVG_TOO_COMPLEX', `the SVG has ${why}`)]);
  }
  const byId = new Map<string, Element>();
  const idCounts = new Map<string, number>();
  const xpath = new Map<Element, string>();
  const stack: { el: Element; path: string }[] = [{ el: root, path: '/svg[1]' }];
  while (stack.length) {
    const { el, path } = stack.pop() as { el: Element; path: string };
    xpath.set(el, path);
    const id = attr(el, 'id');
    if (id !== null) {
      if (!byId.has(id)) byId.set(id, el);
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    const kids = childElements(el);
    const paths: string[] = kids.map((k) => {
      const t = tagOf(k);
      const n = (seen.get(t) ?? 0) + 1;
      seen.set(t, n);
      return `${path}/${t}[${n}]`;
    });
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push({ el: kids[i] as Element, path: paths[i] as string });
  }
  return { doc, root, byId, xpath, elementCount: count, idCounts };
}

/** The element a `url(#id)` or `#id` reference names, or null. */
export function resolveRef(p: ParsedSvg, ref: string | null): Element | null {
  if (!ref) return null;
  const m = /^\s*(?:url\(\s*['"]?#([^'")]+)['"]?\s*\)|#(.+))\s*$/.exec(ref);
  const id = m ? (m[1] ?? m[2]) : null;
  if (!id) return null;
  return p.byId.get(id.trim()) ?? null;
}
