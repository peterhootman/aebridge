// Step 14 of the SVG pipeline: filters recognized into typed effects. Figma writes four filter signatures, named by the
// letters after `filter<N>_` in the id (d drop shadow, i inner shadow, f layer blur, b background blur; combined as
// _bd, _ii, ...): every shadow is a chain that starts by resetting to SourceAlpha (`feColorMatrix in="SourceAlpha"`),
// then feOffset, an optional feMorphology (spread), feGaussianBlur, an feComposite (operator "out" for a drop shadow
// that is cut out under the node, arithmetic k2=-1 k3=1 for an inner shadow), the color as the last feColorMatrix
// (R, G, B, A constants at matrix indices 4, 9, 14 and the alpha scale at 18) and an feBlend; a background blur is feGaussianBlur in="BackgroundImage"
// followed by feComposite in2="SourceAlpha" operator="in"; a layer blur is feGaussianBlur on the composited shape.
// The chain split and the matrix indices follow penpot-exporter-figma-plugin's extractShadows.ts 6-134 (MPL-2.0,
// Kaleidos; prior-art addendum), re-done here over the DOM: the primitive sequence decides, the id letters are only
// cross-checked (the id convention itself is likely, not confirmed against a live export). A plain one-primitive
// feGaussianBlur filter (Inkscape and hand-written files) is a layer blur too. Any other primitive makes the filter
// partly unsupported: what was recognized is kept, the rest is reported as a loss.
import type { Element } from '@xmldom/xmldom';
import type { RGB } from '../ir/types.ts';
import { attr, childElements, tagOf } from './dom.ts';
import { LIMITS } from './sanitize.ts';

export interface Shadow {
  dx: number;
  dy: number;
  sigma: number; // feGaussianBlur stdDeviation, user units (Figma radius = 2 sigma)
  spread: number; // feMorphology radius, dilate positive, erode negative
  rgb: RGB;
  alpha: number;
  blend: string; // the chain's feBlend mode, CSS name
  knockout: boolean; // drop shadow composited "out" (Figma's showShadowBehindNode false)
}

export interface FilterResult {
  dropShadows: Shadow[];
  innerShadows: Shadow[];
  layerBlur: number | null; // sigma
  backgroundBlur: number | null; // sigma
  unsupported: string[];
  letters: string; // the id's signature letters ('' when the id has none)
}

function num(el: Element, name: string, def = 0): number {
  const v = attr(el, name);
  if (v === null) return def;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : def;
}

function sigmaOf(el: Element, unsupported: string[]): number {
  const v = (attr(el, 'stdDeviation') ?? '0').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  if (v.length === 2 && Math.abs((v[0] as number) - (v[1] as number)) > 1e-9) unsupported.push('a feGaussianBlur with different x and y deviations (their mean is used)');
  if (!v.length) return 0;
  return Math.max(0, v.reduce((a, b) => a + b, 0) / v.length);
}

function colorMatrix(values: string | null): { rgb: RGB; alpha: number } {
  const n = (values ?? '').trim().split(/[\s,]+/).map(Number);
  if (n.length < 20 || n.some((x) => !Number.isFinite(x))) return { rgb: [0, 0, 0], alpha: 1 };
  const c = (x: number): number => Math.max(0, Math.min(1, x));
  // the chain's input is a pure alpha mask (RGB 0), so each output channel is its alpha coefficient times A plus its
  // constant; Figma writes the color in the constants (indices 4, 9, 14) and the opacity at index 18, and hand-edited
  // files sometimes move a channel into the alpha column, so both are read with A = 1 (inside the shadow)
  return { rgb: [c((n[3] as number) + (n[4] as number)), c((n[8] as number) + (n[9] as number)), c((n[13] as number) + (n[14] as number))], alpha: c((n[18] as number) + (n[19] as number)) };
}

/** Recognize a `<filter>` element. Primitives are read in document order. */
export function recognizeFilter(filter: Element): FilterResult {
  const out: FilterResult = { dropShadows: [], innerShadows: [], layerBlur: null, backgroundBlur: null, unsupported: [], letters: '' };
  const id = attr(filter, 'id') ?? '';
  const m = /^filter\d+_([a-z]+)(?:_|$)/i.exec(id);
  if (m) out.letters = (m[1] as string).toLowerCase();
  const prims = childElements(filter);
  if (prims.length > LIMITS.maxFilterPrimitives) {
    out.unsupported.push(`${prims.length} primitives (limit ${LIMITS.maxFilterPrimitives})`);
    return out;
  }
  if (attr(filter, 'filterUnits') === null && attr(filter, 'primitiveUnits') === 'objectBoundingBox') out.unsupported.push('primitiveUnits="objectBoundingBox"');
  let i = 0;
  while (i < prims.length) {
    const el = prims[i] as Element;
    const tag = tagOf(el);
    const input = attr(el, 'in');
    if (tag === 'feFlood' && (num(el, 'flood-opacity', 1) === 0 || attr(el, 'result') === 'BackgroundImageFix')) {
      i += 1;
      continue;
    }
    if (tag === 'feBlend') {
      // structural composites: the shape over BackgroundImageFix or over the effects so far
      i += 1;
      continue;
    }
    if (tag === 'feGaussianBlur' && input === 'BackgroundImage') {
      out.backgroundBlur = sigmaOf(el, out.unsupported);
      i += 1;
      const next = prims[i];
      if (next && tagOf(next) === 'feComposite' && attr(next, 'operator') === 'in') i += 1;
      continue;
    }
    if (tag === 'feColorMatrix' && input === 'SourceAlpha') {
      const shadow: Shadow = { dx: 0, dy: 0, sigma: 0, spread: 0, rgb: [0, 0, 0], alpha: 1, blend: 'normal', knockout: false };
      let inner = false;
      let values: string | null = null;
      i += 1;
      while (i < prims.length) {
        const p = prims[i] as Element;
        const t = tagOf(p);
        if (t === 'feColorMatrix' && attr(p, 'in') === 'SourceAlpha') break; // the next chain starts
        i += 1;
        if (t === 'feOffset') {
          shadow.dx = num(p, 'dx');
          shadow.dy = num(p, 'dy');
        } else if (t === 'feMorphology') {
          const r = (attr(p, 'radius') ?? '0').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
          const rad = r.length ? r.reduce((a, b) => a + b, 0) / r.length : 0;
          shadow.spread = attr(p, 'operator') === 'erode' ? -rad : rad;
        } else if (t === 'feGaussianBlur') shadow.sigma = sigmaOf(p, out.unsupported);
        else if (t === 'feComposite') {
          const op = attr(p, 'operator');
          if (op === 'arithmetic' && num(p, 'k2') === -1 && num(p, 'k3') === 1) inner = true;
          else if (op === 'out') shadow.knockout = true;
          else out.unsupported.push(`feComposite operator="${op ?? 'over'}" inside a shadow`);
        } else if (t === 'feColorMatrix') values = attr(p, 'values');
        else if (t === 'feBlend') {
          shadow.blend = (attr(p, 'mode') ?? 'normal').toLowerCase();
          break;
        } else out.unsupported.push(`<${t}> inside a shadow`);
      }
      const c = colorMatrix(values);
      shadow.rgb = c.rgb;
      shadow.alpha = c.alpha;
      (inner ? out.innerShadows : out.dropShadows).push(shadow);
      continue;
    }
    if (tag === 'feGaussianBlur' && (input === null || input === 'SourceGraphic' || input === 'shape')) {
      out.layerBlur = sigmaOf(el, out.unsupported);
      i += 1;
      continue;
    }
    out.unsupported.push(`<${tag}${input ? ` in="${input}"` : ''}>`);
    i += 1;
  }
  if (out.letters) {
    const want = (k: string): number => out.letters.split('').filter((x) => x === k).length;
    const mismatch = want('d') !== out.dropShadows.length || want('i') !== out.innerShadows.length || (want('f') > 0) !== (out.layerBlur !== null) || (want('b') > 0) !== (out.backgroundBlur !== null);
    if (mismatch) out.unsupported.push(`the id signature "${out.letters}" does not match the primitives found (${out.dropShadows.length} drop, ${out.innerShadows.length} inner, blur ${out.layerBlur !== null}, background blur ${out.backgroundBlur !== null})`);
  }
  return out;
}
