// The one forward and inverse table between typed-IR pointers and AE matchName paths. build emits through
// toMatchPath, readExport inverts through fromMatchPath, the fake AE compares through both. Both throw on
// anything the table does not map; neither guesses.
//
// Pointer form (a JSON pointer relative to the owning layer, section 4 of the spec, with one addition): the
// index of a polymorphic array carries the element kind after '@', because the matchName depends on it:
//   /contents/0@group/items/1@fill/color        shape items, any nesting depth of groups
//   /effects/1@dropShadow/distance              typed effect kinds
//   /styles/innerShadow/choke                   layer styles have no AE index, the kind is the key
//   /animators/0/selectors/1@index/start        the Index triple of a range selector (units 2); no qualifier = Percent
//   /masks/0/path, /transform/position, /transform/position/x, /opacity, /doc, /timeRemap, /markers
// plainPointer() strips the qualifiers for resolving against a layer object; qualifyPointer() adds them back.
//
// Match path form: matchNames from the layer down, children of an INDEXED group suffixed with ':' and their
// 1-based propertyIndex (IR index + 1, because IR arrays list every child in AE order):
//   ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vectors Group', 'ADBE Vector Graphic - Fill:2', 'ADBE Vector Fill Color']
// Raw effects, raw styles and `extra` property groups carry their own matchNames and never pass through here.
import type { Layer, LayerStyle } from '../ir/types.ts';
import { arity, lookup, MATCHNAMES, type Arity, type MatchRow } from './matchnames.ts';

export class TypedMapError extends Error {
  readonly input: string;
  constructor(input: string, message: string) {
    super(`${message} (${input})`);
    this.name = 'TypedMapError';
    this.input = input;
  }
}

// IR kinds to the AE group matchName that holds their properties.
export const ITEM_GROUP: Readonly<Record<string, string>> = {
  group: 'ADBE Vector Group',
  path: 'ADBE Vector Shape - Group',
  rect: 'ADBE Vector Shape - Rect',
  ellipse: 'ADBE Vector Shape - Ellipse',
  polystar: 'ADBE Vector Shape - Star',
  fill: 'ADBE Vector Graphic - Fill',
  stroke: 'ADBE Vector Graphic - Stroke',
  gradientFill: 'ADBE Vector Graphic - G-Fill',
  gradientStroke: 'ADBE Vector Graphic - G-Stroke',
  merge: 'ADBE Vector Filter - Merge',
  trim: 'ADBE Vector Filter - Trim',
  roundCorners: 'ADBE Vector Filter - RC',
  offset: 'ADBE Vector Filter - Offset',
  repeater: 'ADBE Vector Filter - Repeater',
};
export const EFFECT_GROUP: Readonly<Record<string, string>> = {
  dropShadow: 'ADBE Drop Shadow',
  gaussianBlur: 'ADBE Gaussian Blur 2',
  fill: 'ADBE Fill',
  tint: 'ADBE Tint',
  setMatte: 'ADBE Set Matte3',
  motionTile: 'ADBE Tile',
};
export const STYLE_GROUP: Readonly<Record<string, string>> = {
  dropShadow: 'dropShadow/enabled',
  innerShadow: 'innerShadow/enabled',
};

const ROOT_VECTORS = 'ADBE Root Vectors Group';
const VECTORS = 'ADBE Vectors Group';
const GROUP_XF = 'ADBE Vector Transform Group';
const REPEATER_XF = 'ADBE Vector Repeater Transform';
const DASHES = 'ADBE Vector Stroke Dashes';
const TRANSFORM = 'ADBE Transform Group';
const MASK_PARADE = 'ADBE Mask Parade';
const MASK_ATOM = 'ADBE Mask Atom';
const EFFECT_PARADE = 'ADBE Effect Parade';
const LAYER_STYLES = 'ADBE Layer Styles';
const TEXT_PROPS = 'ADBE Text Properties';
const TEXT_DOC = 'ADBE Text Document';
const ANIMATORS = 'ADBE Text Animators';
const ANIMATOR = 'ADBE Text Animator';
const SELECTORS = 'ADBE Text Selectors';
const SELECTOR = 'ADBE Text Selector';
const RANGE_ADV = 'ADBE Text Range Advanced';
const ANIM_PROPS = 'ADBE Text Animator Properties';
const TIME_REMAP = 'ADBE Time Remapping';
const MARKER = 'ADBE Marker';

const invert = (m: Readonly<Record<string, string>>): Map<string, string> => new Map(Object.entries(m).map(([k, v]) => [v, k]));
const KIND_OF_ITEM = invert(ITEM_GROUP);
const KIND_OF_EFFECT = invert(EFFECT_GROUP);
const KIND_OF_STYLE = invert(STYLE_GROUP);

for (const mn of [
  ROOT_VECTORS, VECTORS, GROUP_XF, REPEATER_XF, DASHES, TRANSFORM, MASK_PARADE, MASK_ATOM, EFFECT_PARADE, LAYER_STYLES, TEXT_PROPS, TEXT_DOC,
  ANIMATORS, ANIMATOR, SELECTORS, SELECTOR, RANGE_ADV, ANIM_PROPS, TIME_REMAP, MARKER,
  ...Object.values(ITEM_GROUP), ...Object.values(EFFECT_GROUP), ...Object.values(STYLE_GROUP),
]) {
  if (!lookup(mn)) throw new Error(`typed-map: matchnames.json lacks the structural row ${mn}`);
}

// ---------------------------------------------------------------- leaf tables built from the ir column
// key: '<context>|<field>' -> matchName. Contexts: layer, layer.transform, mask, item:<kind>, item.transform:<kind>,
// item.dashes:<kind>:<n>, effect:<kind>, style:<kind>, animatorProp, selector, selector@index, selectorAdvanced.
const forward = new Map<string, string>();
// matchName -> field name of its ir template (the last segment), for the inverse walk
const fieldOf = new Map<string, string>();
const dashIndexOf = new Map<string, number>();

function itemKindsOf(row: MatchRow): string[] {
  // Walk parents up to a shape item group and collect the IR kinds; dash and transform rows sit one level down.
  const kinds = new Set<string>();
  const stack = [...row.parent];
  const seen = new Set<string>();
  while (stack.length) {
    const p = stack.pop() as string;
    if (seen.has(p)) continue;
    seen.add(p);
    const kind = KIND_OF_ITEM.get(p);
    if (kind) {
      kinds.add(kind);
      continue;
    }
    const prow = lookup(p);
    if (prow) stack.push(...prow.parent);
  }
  return [...kinds];
}

function setForward(key: string, mn: string, row: MatchRow): void {
  const prev = forward.get(key);
  if (prev && prev !== mn) throw new Error(`typed-map: ${key} maps to both ${prev} and ${mn}`);
  forward.set(key, mn);
  fieldOf.set(mn, row.ir?.split('/').pop() ?? '');
}

for (const row of MATCHNAMES.rows) {
  if (!row.ir) continue;
  const ir = row.ir;
  const field = ir.split('/').pop() as string;
  let m: RegExpExecArray | null;
  if ((m = /^\/transform\/(\w+)(?:\/(x|y))?$/.exec(ir))) {
    setForward(`layer.transform|${m[2] ? `${m[1]}/${m[2]}` : m[1]}`, row.mn, row);
  } else if (/^\/(opacity|timeRemap|markers|doc)$/.test(ir)) {
    setForward(`layer|${field}`, row.mn, row);
  } else if (/^\/masks\/\{i\}\/\w+$/.test(ir)) {
    setForward(`mask|${field}`, row.mn, row);
  } else if ((m = /^\/contents\/\{i\}\/items\/\{j\}\/dashes\/(\d+)\/(dash|gap)$/.exec(ir))) {
    dashIndexOf.set(row.mn, Number(m[1]));
    for (const kind of itemKindsOf(row)) setForward(`item.dashes:${kind}:${m[1]}|${m[2]}`, row.mn, row);
  } else if ((m = /^\/contents\/\{i\}\/items\/\{j\}\/transform\/(\w+)$/.exec(ir))) {
    for (const kind of itemKindsOf(row)) setForward(`item.transform:${kind}|${m[1]}`, row.mn, row);
  } else if ((m = /^\/contents\/\{i\}\/items\/\{j\}\/(\w+)$/.exec(ir))) {
    for (const kind of itemKindsOf(row)) setForward(`item:${kind}|${m[1]}`, row.mn, row);
  } else if ((m = /^\/effects\/\{i\}\/(\w+)$/.exec(ir))) {
    for (const p of row.parent) {
      const kind = KIND_OF_EFFECT.get(p);
      if (kind) setForward(`effect:${kind}|${m[1]}`, row.mn, row);
    }
  } else if ((m = /^\/styles\/(\w+)\/(\w+)$/.exec(ir))) {
    setForward(`style:${m[1]}|${m[2]}`, row.mn, row);
  } else if ((m = /^\/animators\/\{i\}\/props\/(\w+)$/.exec(ir))) {
    setForward(`animatorProp|${m[1]}`, row.mn, row);
  } else if ((m = /^\/animators\/\{i\}\/selectors\/\{j\}(@index)?\/(\w+)$/.exec(ir))) {
    const advanced = row.parent.includes(RANGE_ADV);
    setForward(`${advanced ? 'selectorAdvanced' : 'selector'}${m[1] ?? ''}|${m[2]}`, row.mn, row);
  } else {
    throw new Error(`typed-map: unrecognized ir template ${ir} on ${row.mn}`);
  }
}

// ---------------------------------------------------------------- pointer parsing
export interface PointerSegment {
  raw: string;
  index: number | null; // array index when the segment is numeric
  kind: string | null; // the '@kind' qualifier when present
}

function unescapeSeg(s: string): string {
  return s.replace(/~1/g, '/').replace(/~0/g, '~');
}
function escapeSeg(s: string): string {
  return s.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Split a pointer into segments, reading '<index>@<kind>' qualifiers. Throws on a malformed pointer. */
export function parsePointer(pointer: string): PointerSegment[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new TypedMapError(pointer, 'a pointer starts with /');
  return pointer
    .slice(1)
    .split('/')
    .map((raw) => {
      const seg = unescapeSeg(raw);
      const at = seg.indexOf('@');
      const head = at >= 0 ? seg.slice(0, at) : seg;
      const kind = at >= 0 ? seg.slice(at + 1) : null;
      if (kind === '') throw new TypedMapError(pointer, `empty kind qualifier in segment ${JSON.stringify(seg)}`);
      const index = /^(0|[1-9]\d*)$/.test(head) ? Number(head) : null;
      return { raw: seg, index, kind };
    });
}

/** The pointer without kind qualifiers (what resolves against a layer object; styles keep the kind segment). */
export function plainPointer(pointer: string): string {
  const segs = parsePointer(pointer);
  return segs.map((s) => '/' + escapeSeg(s.index !== null ? String(s.index) : s.raw.includes('@') ? s.raw.slice(0, s.raw.indexOf('@')) : s.raw)).join('');
}

interface LayerLike {
  contents?: unknown[];
  effects?: { kind?: string }[];
  animators?: { selectors?: { units?: number }[] }[];
}

/**
 * Add the kind qualifiers a plain pointer needs by reading the layer it points into: shape items by their `kind`,
 * effects by `kind`, range selectors by `units` (2 = index). Only the segments that take a qualifier must resolve
 * in the layer (a missing leaf is fine, so a lint may ask about a property it is about to check); a polymorphic
 * element that does not exist throws.
 */
export function qualifyPointer(layer: LayerLike, pointer: string): string {
  const segs = parsePointer(pointer);
  const out: string[] = [];
  let cur: unknown = layer;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i] as PointerSegment;
    const key = s.index !== null ? s.index : s.raw.includes('@') ? s.raw.slice(0, s.raw.indexOf('@')) : s.raw;
    const prevKey = i > 0 ? (segs[i - 1] as PointerSegment).raw.replace(/@.*$/, '') : '';
    const next = cur !== null && typeof cur === 'object' ? (cur as Record<string | number, unknown>)[key] : undefined;
    let seg = escapeSeg(String(key));
    if (s.index !== null && (prevKey === 'contents' || prevKey === 'items' || prevKey === 'effects')) {
      if (next === undefined) throw new TypedMapError(pointer, `nothing at segment ${JSON.stringify(s.raw)}`);
      const kind = (next as { kind?: unknown }).kind;
      if (typeof kind !== 'string') throw new TypedMapError(pointer, `element ${JSON.stringify(s.raw)} has no kind`);
      seg += `@${kind}`;
    } else if (s.index !== null && prevKey === 'selectors') {
      if (next === undefined) throw new TypedMapError(pointer, `nothing at segment ${JSON.stringify(s.raw)}`);
      if ((next as { units?: unknown }).units === 2) seg += '@index';
    }
    out.push('/' + seg);
    cur = next;
  }
  return out.join('');
}

// ---------------------------------------------------------------- forward
function need(key: string, pointer: string, what: string): string {
  const mn = forward.get(key);
  if (!mn) throw new TypedMapError(pointer, `no matchName row for ${what}`);
  return mn;
}
function indexed(mn: string, index: number): string {
  return `${mn}:${index + 1}`;
}
function expectIndex(seg: PointerSegment | undefined, pointer: string, what: string): number {
  if (!seg || seg.index === null) throw new TypedMapError(pointer, `${what} needs an array index`);
  return seg.index;
}
function expectKind(seg: PointerSegment, pointer: string, table: Readonly<Record<string, string>>, what: string): string {
  if (!seg.kind) throw new TypedMapError(pointer, `${what} index ${seg.index} needs an @kind qualifier (never guessed)`);
  if (!(seg.kind in table)) throw new TypedMapError(pointer, `unknown ${what} kind ${JSON.stringify(seg.kind)}`);
  return seg.kind;
}

/** Typed-IR pointer (kind-qualified, relative to the layer) to the AE matchName path. Throws on anything unmapped. */
export function toMatchPath(pointer: string): string[] {
  const segs = parsePointer(pointer);
  const s0 = segs[0];
  if (!s0) throw new TypedMapError(pointer, 'empty pointer');
  const rest = (from: number): PointerSegment[] => segs.slice(from);
  const only = (from: number, what: string): void => {
    if (segs.length !== from) throw new TypedMapError(pointer, `${what} takes no further segments`);
  };
  switch (s0.raw) {
    case 'transform': {
      const f = segs[1];
      if (!f) throw new TypedMapError(pointer, 'transform needs a field');
      const sub = segs[2];
      if (sub && (f.raw === 'position') && (sub.raw === 'x' || sub.raw === 'y')) {
        only(3, 'a separated position axis');
        return [TRANSFORM, need(`layer.transform|position/${sub.raw}`, pointer, `layer transform position/${sub.raw}`)];
      }
      only(2, 'a layer transform field');
      return [TRANSFORM, need(`layer.transform|${f.raw}`, pointer, `layer transform field ${f.raw}`)];
    }
    case 'opacity':
      only(1, 'opacity');
      return [TRANSFORM, need('layer|opacity', pointer, 'layer opacity')];
    case 'timeRemap':
      only(1, 'timeRemap');
      return [need('layer|timeRemap', pointer, 'time remap')];
    case 'markers':
      only(1, 'markers');
      return [need('layer|markers', pointer, 'markers')];
    case 'doc':
      only(1, 'doc');
      return [TEXT_PROPS, need('layer|doc', pointer, 'text document')];
    case 'masks': {
      const i = expectIndex(segs[1], pointer, 'masks');
      const f = segs[2];
      if (!f) throw new TypedMapError(pointer, 'a mask needs a field');
      only(3, 'a mask field');
      return [MASK_PARADE, indexed(MASK_ATOM, i), need(`mask|${f.raw}`, pointer, `mask field ${f.raw}`)];
    }
    case 'effects': {
      const e = segs[1];
      const i = expectIndex(e, pointer, 'effects');
      const kind = expectKind(e as PointerSegment, pointer, EFFECT_GROUP, 'effect');
      const f = segs[2];
      if (!f) throw new TypedMapError(pointer, 'an effect needs a field');
      only(3, 'an effect field');
      return [EFFECT_PARADE, indexed(EFFECT_GROUP[kind] as string, i), need(`effect:${kind}|${f.raw}`, pointer, `${kind} effect field ${f.raw}`)];
    }
    case 'styles': {
      const k = segs[1];
      if (!k) throw new TypedMapError(pointer, 'styles needs a kind segment');
      if (k.index !== null || k.kind) throw new TypedMapError(pointer, 'styles are keyed by kind, not by index (AE holds one group per style)');
      if (!(k.raw in STYLE_GROUP)) throw new TypedMapError(pointer, `unknown style kind ${JSON.stringify(k.raw)}`);
      const f = segs[2];
      if (!f) throw new TypedMapError(pointer, 'a style needs a field');
      only(3, 'a style field');
      return [LAYER_STYLES, STYLE_GROUP[k.raw] as string, need(`style:${k.raw}|${f.raw}`, pointer, `${k.raw} style field ${f.raw}`)];
    }
    case 'animators': {
      const i = expectIndex(segs[1], pointer, 'animators');
      const sec = segs[2];
      if (!sec) throw new TypedMapError(pointer, 'an animator needs props or selectors');
      const base = [TEXT_PROPS, ANIMATORS, indexed(ANIMATOR, i)];
      if (sec.raw === 'props') {
        const f = segs[3];
        if (!f) throw new TypedMapError(pointer, 'animator props need a field');
        only(4, 'an animator property');
        return [...base, ANIM_PROPS, need(`animatorProp|${f.raw}`, pointer, `animator property ${f.raw}`)];
      }
      if (sec.raw === 'selectors') {
        const sel = segs[3];
        const j = expectIndex(sel, pointer, 'selectors');
        const q = (sel as PointerSegment).kind;
        if (q !== null && q !== 'index') throw new TypedMapError(pointer, `unknown selector qualifier ${JSON.stringify(q)} (only @index)`);
        const f = segs[4];
        if (!f) throw new TypedMapError(pointer, 'a selector needs a field');
        only(5, 'a selector field');
        const head = [...base, SELECTORS, indexed(SELECTOR, j)];
        const adv = forward.get(`selectorAdvanced|${f.raw}`);
        if (adv) {
          if (q) throw new TypedMapError(pointer, `${f.raw} has no @index form`);
          return [...head, RANGE_ADV, adv];
        }
        return [...head, need(`selector${q ? '@index' : ''}|${f.raw}`, pointer, `range selector field ${f.raw}${q ? ' (index)' : ''}`)];
      }
      throw new TypedMapError(pointer, `unknown animator section ${JSON.stringify(sec.raw)}`);
    }
    case 'contents': {
      // (contents/{i}@kind)(/items/{j}@kind)* then the item's own fields
      const path = [ROOT_VECTORS];
      let at = 1;
      let kind = '';
      for (;;) {
        const e = segs[at];
        const i = expectIndex(e, pointer, at === 1 ? 'contents' : 'items');
        kind = expectKind(e as PointerSegment, pointer, ITEM_GROUP, 'shape item');
        path.push(indexed(ITEM_GROUP[kind] as string, i));
        at++;
        const nxt = segs[at];
        if (nxt && nxt.raw === 'items') {
          if (kind !== 'group') throw new TypedMapError(pointer, `only a group holds items, not a ${kind}`);
          path.push(VECTORS);
          at++;
          continue;
        }
        break;
      }
      const f = segs[at];
      if (!f) throw new TypedMapError(pointer, 'a shape item needs a field');
      const tail = rest(at);
      if (f.raw === 'transform') {
        const g = tail[1];
        if (!g) throw new TypedMapError(pointer, 'an item transform needs a field');
        only(at + 2, 'an item transform field');
        const grp = kind === 'repeater' ? REPEATER_XF : GROUP_XF;
        return [...path, grp, need(`item.transform:${kind}|${g.raw}`, pointer, `${kind} transform field ${g.raw}`)];
      }
      if (f.raw === 'dashes') {
        const n = expectIndex(tail[1], pointer, 'dashes');
        const g = tail[2];
        if (!g) throw new TypedMapError(pointer, 'a dash entry needs dash or gap');
        only(at + 3, 'a dash field');
        return [...path, DASHES, need(`item.dashes:${kind}:${n}|${g.raw}`, pointer, `${kind} dashes[${n}].${g.raw}`)];
      }
      if (f.raw === 'dashOffset') {
        only(at + 1, 'dashOffset');
        return [...path, DASHES, need(`item:${kind}|dashOffset`, pointer, `${kind} dashOffset`)];
      }
      only(at + 1, 'a shape item field');
      return [...path, need(`item:${kind}|${f.raw}`, pointer, `${kind} field ${f.raw}`)];
    }
    default:
      throw new TypedMapError(pointer, `unmapped pointer root ${JSON.stringify(s0.raw)}`);
  }
}

// ---------------------------------------------------------------- inverse
interface PathEl {
  mn: string;
  index: number | null; // IR index (propertyIndex - 1) when the element carried ':n'
}

function parsePath(path: string[]): PathEl[] {
  return path.map((el) => {
    const m = /^(.*):([1-9]\d*)$/.exec(el);
    if (m) return { mn: m[1] as string, index: Number(m[2]) - 1 };
    return { mn: el, index: null };
  });
}

function pathStr(path: string[]): string {
  return path.join(' / ');
}

function leafField(el: PathEl, path: string[], context: string, expectParent: string): string {
  const row = lookup(el.mn);
  if (!row) throw new TypedMapError(pathStr(path), `no row for ${el.mn}`);
  if (!row.parent.includes(expectParent)) throw new TypedMapError(pathStr(path), `${el.mn} is not a child of ${expectParent}`);
  if (!row.ir) throw new TypedMapError(pathStr(path), `${el.mn} has no typed IR field (read it through raw or extra)`);
  const field = fieldOf.get(el.mn);
  if (!field) throw new TypedMapError(pathStr(path), `${el.mn} has no ${context} field`);
  return field;
}
function needIndex(el: PathEl, path: string[]): number {
  if (el.index === null) throw new TypedMapError(pathStr(path), `${el.mn} is a child of an indexed group and needs a :n suffix`);
  return el.index;
}
function noIndex(el: PathEl, path: string[]): void {
  if (el.index !== null) throw new TypedMapError(pathStr(path), `${el.mn} is not a child of an indexed group; drop the :n suffix`);
}

/** AE matchName path (relative to the layer) to the kind-qualified typed-IR pointer. Throws on anything unmapped. */
export function fromMatchPath(path: string[]): string {
  if (path.length === 0) throw new TypedMapError('', 'empty match path');
  const els = parsePath(path);
  const e0 = els[0] as PathEl;
  const bad = (msg: string): never => {
    throw new TypedMapError(pathStr(path), msg);
  };
  const exactLength = (n: number): void => {
    if (els.length !== n) bad(`expected ${n} elements`);
  };
  noIndex(e0, path);
  switch (e0.mn) {
    case TIME_REMAP:
      exactLength(1);
      return '/timeRemap';
    case MARKER:
      exactLength(1);
      return '/markers';
    case TRANSFORM: {
      exactLength(2);
      const e1 = els[1] as PathEl;
      noIndex(e1, path);
      const row = lookup(e1.mn);
      if (!row || !row.parent.includes(TRANSFORM)) return bad(`${e1.mn} is not a transform property`);
      if (!row.ir) return bad(`${e1.mn} has no typed IR field`);
      return row.ir;
    }
    case MASK_PARADE: {
      exactLength(3);
      const atom = els[1] as PathEl;
      if (atom.mn !== MASK_ATOM) return bad(`expected ${MASK_ATOM} under ${MASK_PARADE}`);
      const i = needIndex(atom, path);
      const leaf = els[2] as PathEl;
      noIndex(leaf, path);
      return `/masks/${i}/${leafField(leaf, path, 'mask', MASK_ATOM)}`;
    }
    case EFFECT_PARADE: {
      exactLength(3);
      const grp = els[1] as PathEl;
      const kind = KIND_OF_EFFECT.get(grp.mn);
      if (!kind) return bad(`${grp.mn} is not a typed effect (raw effects do not pass through typed-map)`);
      const i = needIndex(grp, path);
      const leaf = els[2] as PathEl;
      noIndex(leaf, path);
      return `/effects/${i}@${kind}/${leafField(leaf, path, 'effect', grp.mn)}`;
    }
    case LAYER_STYLES: {
      exactLength(3);
      const grp = els[1] as PathEl;
      noIndex(grp, path);
      const kind = KIND_OF_STYLE.get(grp.mn);
      if (!kind) return bad(`${grp.mn} is not a typed layer style (raw styles do not pass through typed-map)`);
      const leaf = els[2] as PathEl;
      noIndex(leaf, path);
      return `/styles/${kind}/${leafField(leaf, path, 'style', grp.mn)}`;
    }
    case TEXT_PROPS: {
      const e1 = els[1];
      if (!e1) return bad('text properties need a child');
      noIndex(e1, path);
      if (e1.mn === TEXT_DOC) {
        exactLength(2);
        return '/doc';
      }
      if (e1.mn !== ANIMATORS) return bad(`${e1.mn} has no typed IR field under ${TEXT_PROPS}`);
      const an = els[2];
      if (!an || an.mn !== ANIMATOR) return bad(`expected ${ANIMATOR} under ${ANIMATORS}`);
      const i = needIndex(an, path);
      const sec = els[3];
      if (!sec) return bad('an animator needs Selectors or Properties');
      noIndex(sec, path);
      if (sec.mn === ANIM_PROPS) {
        exactLength(5);
        const leaf = els[4] as PathEl;
        noIndex(leaf, path);
        return `/animators/${i}/props/${leafField(leaf, path, 'animator property', ANIM_PROPS)}`;
      }
      if (sec.mn !== SELECTORS) return bad(`${sec.mn} is not ${SELECTORS} or ${ANIM_PROPS}`);
      const sel = els[4];
      if (!sel || sel.mn !== SELECTOR) return bad(`only ${SELECTOR} has typed IR fields (wiggly and expression selectors are read into extra)`);
      const j = needIndex(sel, path);
      const e5 = els[5];
      if (!e5) return bad('a selector needs a field');
      noIndex(e5, path);
      if (e5.mn === RANGE_ADV) {
        exactLength(7);
        const leaf = els[6] as PathEl;
        noIndex(leaf, path);
        return `/animators/${i}/selectors/${j}/${leafField(leaf, path, 'selector', RANGE_ADV)}`;
      }
      exactLength(6);
      const field = leafField(e5, path, 'selector', SELECTOR);
      const isIndex = lookup(e5.mn)?.ir?.includes('@index') ?? false;
      return `/animators/${i}/selectors/${j}${isIndex ? '@index' : ''}/${field}`;
    }
    case ROOT_VECTORS: {
      let at = 1;
      let pointer = '';
      let kind = '';
      let groupMn = '';
      for (;;) {
        const grp = els[at];
        if (!grp) return bad('contents need a shape item');
        kind = KIND_OF_ITEM.get(grp.mn) ?? '';
        if (!kind) return bad(`${grp.mn} is not a shape item group`);
        groupMn = grp.mn;
        const i = needIndex(grp, path);
        pointer += `${at === 1 ? '/contents/' : '/items/'}${i}@${kind}`;
        at++;
        const nxt = els[at];
        if (nxt && nxt.mn === VECTORS) {
          if (kind !== 'group') return bad(`${VECTORS} belongs under a group, not a ${kind}`);
          noIndex(nxt, path);
          at++;
          continue;
        }
        break;
      }
      const f = els[at];
      if (!f) return bad('a shape item needs a property');
      noIndex(f, path);
      if (f.mn === GROUP_XF || f.mn === REPEATER_XF) {
        if ((f.mn === REPEATER_XF) !== (kind === 'repeater')) return bad(`${f.mn} does not belong to a ${kind}`);
        exactLength(at + 2);
        const leaf = els[at + 1] as PathEl;
        noIndex(leaf, path);
        return `${pointer}/transform/${leafField(leaf, path, 'item transform', f.mn)}`;
      }
      if (f.mn === DASHES) {
        if (kind !== 'stroke' && kind !== 'gradientStroke') return bad(`${DASHES} belongs to a stroke, not a ${kind}`);
        exactLength(at + 2);
        const leaf = els[at + 1] as PathEl;
        noIndex(leaf, path);
        const field = leafField(leaf, path, 'dash', DASHES);
        const n = dashIndexOf.get(leaf.mn);
        return n === undefined ? `${pointer}/${field}` : `${pointer}/dashes/${n}/${field}`;
      }
      exactLength(at + 1);
      return `${pointer}/${leafField(f, path, kind, groupMn)}`;
    }
    default:
      return bad(`unmapped match path root ${e0.mn}`);
  }
}

/**
 * Ease arity for a plain (unqualified) layer-relative pointer, resolved through the layer object: what the ir
 * lint's ArityResolver needs. Returns undefined when the pointer is not a typed AE property of that layer.
 */
export function arityAt(layer: LayerLike, pointer: string): Arity | undefined {
  let qualified: string;
  try {
    qualified = qualifyPointer(layer, pointer);
  } catch {
    return undefined;
  }
  let path: string[];
  try {
    path = toMatchPath(qualified);
  } catch {
    return undefined;
  }
  const leaf = path[path.length - 1] as string;
  return arity(leaf.replace(/:\d+$/, ''));
}

/** The match path of a pointer, from the layer that gave it its indices, or nothing where it names no property. */
export function matchPath(layer: Layer, pointer: string): string[] {
  const raw = /^\/effects\/(\d+)\/params\/(\d+)\/value$/.exec(pointer);
  const fx = raw === null ? undefined : layer.effects[Number(raw[1])];
  const param = fx?.kind === 'raw' ? fx.params[Number((raw as RegExpExecArray)[2])] : undefined;
  if (fx?.kind === 'raw' && param !== undefined) return ['ADBE Effect Parade', `${fx.matchName}:${Number((raw as RegExpExecArray)[1]) + 1}`, param.matchName];
  // a style has no index in AE: typed-map takes it by its kind
  const styled = pointer.replace(/^\/styles\/(\d+)/, (whole, i: string) => (layer.styles[Number(i)] !== undefined ? `/styles/${(layer.styles[Number(i)] as LayerStyle).kind}` : whole));
  try {
    return toMatchPath(qualifyPointer(layer as never, styled));
  } catch (err) {
    if (err instanceof TypedMapError) return [];
    throw err;
  }
}
