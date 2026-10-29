// Step 1 of the SVG pipeline (research svg-pipeline, step 1; section 15): make an untrusted SVG safe to parse and walk.
//
// Text level, before the parser sees anything: a byte cap, the BOM, the DOCTYPE with its internal subset (entity bombs and
// external entities never reach the parser), processing instructions other than the XML declaration (an
// xml-stylesheet PI can name a remote file), raw C0 control characters and character references to them (U+0003 is
// AE's forced line break and would otherwise slip into text layers).
//
// DOM level, after parsing: scripts and every element that embeds another document or runs code (script, foreignObject,
// iframe, object, embed, handler, listener, audio, video, canvas), SMIL animation elements (not imported; reported),
// `<style>` sheets (not imported; reported), every on* event attribute, every href that is not a same-document
// fragment or a base64 raster data URI, and every url() reference that is not `url(#id)`. Nothing is fetched, ever.
import type { Element } from '@xmldom/xmldom';
import { Reporter } from './report.ts';

export const LIMITS = {
  maxBytes: 64 * 1024 * 1024, // the whole SVG text
  maxElements: 200_000, // elements after parsing
  maxDepth: 256, // element nesting
  maxUseDepth: 32, // nested <use> chains
  maxUseClones: 10_000, // elements produced by <use> inlining across the document
  maxPathChars: 8 * 1024 * 1024, // one d attribute
  maxPathCommands: 400_000, // one d attribute after normalization
  maxCoordinate: 1e7, // |x| or |y| of any vertex, user units
  maxImageBytes: 64 * 1024 * 1024, // one decoded embedded raster
  maxDimension: 30_000, // AE's comp size limit, px
  maxTextChars: 20_000, // one text layer
  maxStops: 256, // one gradient
  maxFilterPrimitives: 64, // one filter
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

// Elements removed with their subtree: they embed documents, run code or animate.
const DANGEROUS = new Set(['script', 'foreignObject', 'iframe', 'object', 'embed', 'handler', 'listener', 'audio', 'video', 'canvas', 'link', 'meta']);
const ANIMATION = new Set(['animate', 'animateMotion', 'animateTransform', 'animateColor', 'set', 'discard', 'mpath']);

const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]*$/i;

/** Text-level sanitation. Throws nothing; the caller enforces the byte cap. */
export function sanitizeText(text: string, rep: Reporter): string {
  let out = text;
  if (out.charCodeAt(0) === 0xfeff) out = out.slice(1);
  const doctype = /<!DOCTYPE\b(?:[^[>]|\[[\s\S]*?\])*>/i;
  if (doctype.test(out)) {
    out = out.replace(doctype, '');
    rep.add('warn', 'SVG_SANITIZED', 'removed the DOCTYPE (internal entity subsets and external entities are never parsed)');
  }
  let pis = 0;
  out = out.replace(/<\?([\s\S]*?)\?>/g, (whole: string, body: string) => {
    if (/^xml\s/i.test(body) || /^xml$/i.test(body)) return whole;
    pis += 1;
    return '';
  });
  if (pis) rep.add('warn', 'SVG_SANITIZED', `removed ${pis} processing instruction(s) (an xml-stylesheet instruction can name a remote file)`);
  let controls = 0;
  out = out.replace(/&#(x[0-9a-fA-F]+|[0-9]+);/g, (whole: string, ref: string) => {
    const code = ref[0] === 'x' || ref[0] === 'X' ? parseInt(ref.slice(1), 16) : parseInt(ref, 10);
    const bad = !Number.isFinite(code) || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff || code === 0xfffe || code === 0xffff;
    if (bad) {
      controls += 1;
      return '';
    }
    return whole;
  });
  // eslint-disable-next-line no-control-regex
  out = out.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, () => {
    controls += 1;
    return '';
  });
  if (controls) rep.add('warn', 'SVG_SANITIZED', `removed ${controls} control character(s) or references to them (U+0003 is AE's forced line break)`);
  return out;
}

function isSvgElement(el: Element): boolean {
  return el.namespaceURI === SVG_NS || el.namespaceURI === null || el.namespaceURI === '';
}

/** The href of an element, plain or xlink. */
export function hrefOf(el: Element): string | null {
  const plain = el.getAttribute('href');
  if (plain) return plain;
  const ns = el.getAttributeNS(XLINK_NS, 'href');
  if (ns) return ns;
  const prefixed = el.getAttribute('xlink:href');
  return prefixed || null;
}

function safeUrlValue(value: string): boolean {
  // every url( ... ) occurrence must be a same-document fragment
  const urls = value.match(/url\s*\(([^)]*)\)/gi);
  if (!urls) return !/javascript:|expression\s*\(/i.test(value);
  for (const u of urls) {
    const inner = u.replace(/^url\s*\(\s*/i, '').replace(/\s*\)$/, '').replace(/^['"]|['"]$/g, '');
    if (!inner.startsWith('#')) return false;
  }
  return !/javascript:|expression\s*\(/i.test(value);
}

/** DOM-level sanitation; returns the element count it saw (after removals). */
export function sanitizeDom(root: Element, rep: Reporter): number {
  const removed: Record<string, number> = {};
  let events = 0, hrefs = 0, urls = 0, animations = 0, sheets = 0, count = 0;
  const stack: { el: Element; depth: number }[] = [{ el: root, depth: 0 }];
  while (stack.length) {
    const { el, depth } = stack.pop() as { el: Element; depth: number };
    count += 1;
    if (depth > LIMITS.maxDepth) return Number.POSITIVE_INFINITY;
    // attributes first (copy the list: removal mutates it)
    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const name = attr.name;
      const local = (attr.localName || name).toLowerCase();
      if (/^on/i.test(local)) {
        el.removeAttributeNode(attr);
        events += 1;
        continue;
      }
      if (local === 'href') {
        const v = (attr.value || '').trim();
        if (!(v.startsWith('#') || SAFE_DATA_IMAGE.test(v))) {
          el.removeAttributeNode(attr);
          hrefs += 1;
        }
        continue;
      }
      if (/url\s*\(|javascript:|expression\s*\(/i.test(attr.value) && !safeUrlValue(attr.value)) {
        el.removeAttributeNode(attr);
        urls += 1;
      }
    }
    const kids: Element[] = [];
    for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) kids.push(n as Element);
    for (const kid of kids) {
      const local = kid.localName || kid.nodeName;
      if (isSvgElement(kid) && DANGEROUS.has(local)) {
        removed[local] = (removed[local] ?? 0) + 1;
        el.removeChild(kid);
        continue;
      }
      if (isSvgElement(kid) && ANIMATION.has(local)) {
        animations += 1;
        el.removeChild(kid);
        continue;
      }
      if (isSvgElement(kid) && local === 'style') {
        if ((kid.textContent || '').trim()) sheets += 1;
        el.removeChild(kid);
        continue;
      }
      stack.push({ el: kid, depth: depth + 1 });
    }
  }
  const removedList = Object.entries(removed).map(([k, n]) => `${n} <${k}>`);
  if (removedList.length) rep.add('warn', 'SVG_SANITIZED', `removed ${removedList.join(', ')} (scripts and embedded documents are never imported)`);
  if (events) rep.add('warn', 'SVG_SANITIZED', `removed ${events} event handler attribute(s)`);
  if (hrefs) rep.add('warn', 'SVG_SANITIZED', `removed ${hrefs} external or non-raster href(s) (only #fragments and base64 PNG, JPEG, GIF or WebP data are kept; nothing is fetched)`);
  if (urls) rep.add('warn', 'SVG_SANITIZED', `removed ${urls} attribute(s) holding an external url() or script`);
  if (animations) rep.add('loss', 'SVG_UNSUPPORTED', `dropped ${animations} SMIL animation element(s); animate in code (workflow 2) instead`);
  if (sheets) rep.add('loss', 'SVG_UNSUPPORTED', `ignored ${sheets} <style> sheet(s); only presentation attributes and style="" declarations are read`);
  return count;
}
