// The selector grammar (section 7.2, ruling P2-14), owner motion-api.
//
//   query := '#' id | path [':' role] | ':' role
//   path  := seg ('/' seg)*      seg: literal text, '*' any run within one name, '**' zero or more whole segments
//   role  := text | image | group | shape | precomp
//
// A layer's name is figmaName ?? name, so `Card` finds `▽ Card`. A name that itself holds '/' (Figma component names do) counts
// as several segments, so it needs no escape. Helpers never match, except by their literal name.
import type { AeirProject, Comp, Layer } from '../ir/types.ts';
import { isContainer } from '../plan/model.ts';
import { MotionError } from './errors.ts';

export interface SelectOptions {
  comp?: Comp; // default doc.comps[0]
  within?: Layer; // descendants through parent links, and the nested comp of a precomp layer
}

export interface SelectHit {
  layer: Layer;
  comp: Comp;
  /** The selector path of the layer, as `aeb ls` prints it. */
  path: string;
}

const ROLES = ['text', 'image', 'group', 'shape', 'precomp'] as const;
type Role = (typeof ROLES)[number];

type Query = { kind: 'id'; id: string } | { kind: 'path'; segs: string[] | null; slash: boolean; role: Role | null };

function syntax(query: unknown, why: string): MotionError {
  return new MotionError('SELECTOR_SYNTAX', `${JSON.stringify(query)}: ${why}. Forms: Name, A/B/C, A/*, **/Name, #12:50, Name:precomp, :text`);
}

function parseQuery(query: unknown): Query {
  if (typeof query !== 'string' || query === '') throw syntax(query, 'a selector is a non-empty string');
  if (query.startsWith('#')) {
    if (query.length === 1) throw syntax(query, 'an id follows #');
    return { kind: 'id', id: query.slice(1) };
  }
  let body = query;
  let role: Role | null = null;
  const colon = body.lastIndexOf(':');
  if (colon >= 0) {
    const tail = body.slice(colon + 1);
    if ((ROLES as readonly string[]).includes(tail)) {
      role = tail as Role;
      body = body.slice(0, colon);
    } else if (colon === 0 || tail === '') {
      throw syntax(query, `${JSON.stringify(tail)} is not a role (${ROLES.join(', ')})`);
    }
  }
  if (body === '') return { kind: 'path', segs: null, slash: false, role };
  const segs = body.split('/');
  if (segs.some((s) => s === '')) throw syntax(query, 'a path has an empty segment');
  return { kind: 'path', segs, slash: segs.length > 1, role };
}

function globOf(seg: string): RegExp {
  return new RegExp(`^${seg.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
}

function segMatch(seg: string, name: string): boolean {
  return seg.includes('*') ? globOf(seg).test(name) : seg === name;
}

/** The whole of `path`'s suffix against the pattern: '**' is zero or more whole segments, so this is a small table, not a backtrack. */
function suffixMatch(pattern: string[], path: string[]): boolean {
  const rows = pattern.length + 1;
  const cols = path.length + 1;
  // ok[i][j]: pattern[i..] matches path[j..] to the end
  const ok: boolean[][] = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
  (ok[rows - 1] as boolean[])[cols - 1] = true;
  for (let i = rows - 2; i >= 0; i--) {
    const seg = pattern[i] as string;
    const row = ok[i] as boolean[];
    const below = ok[i + 1] as boolean[];
    for (let j = cols - 1; j >= 0; j--) {
      if (seg === '**') row[j] = (below[j] as boolean) || (j < cols - 1 && (row[j + 1] as boolean));
      else row[j] = j < cols - 1 && segMatch(seg, path[j] as string) && (below[j + 1] as boolean);
    }
  }
  return (ok[0] as boolean[]).some(Boolean);
}

/** A layer's name for a selector. */
export function selectorName(layer: Layer): string {
  return layer.helperOf !== undefined ? layer.name : layer.figmaName ?? layer.name;
}

/** The names along the parent chain, the layer's own last. */
export function chainNames(comp: Comp, layer: Layer): string[] {
  const byId = new Map(comp.layers.map((l) => [l.id, l] as const));
  const names = [selectorName(layer)];
  const seen = new Set<string>([layer.id]);
  let cur = layer.parent !== undefined ? byId.get(layer.parent) : undefined;
  while (cur !== undefined && !seen.has(cur.id)) {
    names.unshift(selectorName(cur));
    seen.add(cur.id);
    cur = cur.parent !== undefined ? byId.get(cur.parent) : undefined;
  }
  return names;
}

interface Entry {
  layer: Layer;
  comp: Comp;
  names: string[];
}

/** Layers of a comp in Figma child order (AE stack bottom-up), a precomp's nested comp right after its layer. */
function entries(doc: AeirProject, root: Comp, nested: boolean): Entry[] {
  const out: Entry[] = [];
  const stack: { comp: Comp; prefix: string[]; i: number; open: Set<string> }[] = [{ comp: root, prefix: [], i: root.layers.length - 1, open: new Set([root.id]) }];
  while (stack.length > 0) {
    const top = stack[stack.length - 1] as { comp: Comp; prefix: string[]; i: number; open: Set<string> };
    if (top.i < 0) {
      stack.pop();
      continue;
    }
    const layer = top.comp.layers[top.i--] as Layer;
    const names = [...top.prefix, ...chainNames(top.comp, layer)];
    out.push({ layer, comp: top.comp, names });
    if (nested && layer.kind === 'precomp' && !top.open.has(layer.comp)) {
      const inner = doc.comps.find((c) => c.id === layer.comp);
      if (inner !== undefined) stack.push({ comp: inner, prefix: names, i: inner.layers.length - 1, open: new Set([...top.open, inner.id]) });
    }
  }
  return out;
}

function roleMatch(layer: Layer, role: Role): boolean {
  switch (role) {
    case 'text':
      return layer.kind === 'text';
    case 'image':
      return layer.kind === 'footage';
    case 'group':
      return isContainer(layer);
    case 'shape':
      return layer.kind === 'shape' && layer.role === 'content';
    case 'precomp':
      return layer.kind === 'precomp';
  }
}

function descendants(doc: AeirProject, comp: Comp, within: Layer): Set<Layer> {
  const out = new Set<Layer>();
  const byId = new Map(comp.layers.map((l) => [l.id, l] as const));
  for (const l of comp.layers) {
    const seen = new Set<string>([l.id]);
    let cur = l.parent !== undefined ? byId.get(l.parent) : undefined;
    while (cur !== undefined && !seen.has(cur.id)) {
      if (cur === within) {
        out.add(l);
        break;
      }
      seen.add(cur.id);
      cur = cur.parent !== undefined ? byId.get(cur.parent) : undefined;
    }
  }
  if (within.kind === 'precomp') {
    const inner = doc.comps.find((c) => c.id === within.comp);
    if (inner !== undefined) for (const e of entries(doc, inner, true)) out.add(e.layer);
  }
  return out;
}

function matches(q: Extract<Query, { kind: 'path' }>, e: Entry): boolean {
  const { layer } = e;
  const helper = layer.helperOf !== undefined;
  if (q.segs === null) return !helper && q.role !== null && roleMatch(layer, q.role);
  if (helper) {
    // by its literal name only: no glob reaches a helper
    const last = q.segs[q.segs.length - 1] as string;
    if (last !== layer.name) return false;
  }
  if (q.slash) {
    const path = e.names.flatMap((n) => n.split('/'));
    if (!suffixMatch(q.segs, path)) return false;
  } else {
    const seg = q.segs[0] as string;
    if (!segMatch(seg === '**' ? '*' : seg, selectorName(layer))) return false;
  }
  return q.role === null || roleMatch(layer, q.role);
}

function idMatch(id: string, layer: Layer): boolean {
  if (layer.id === id || layer.id === `fig:${id}`) return true;
  // a helper copies its primary's origin, so the Figma node id means the primary
  return layer.helperOf === undefined && layer.origin?.figma?.nodeId === id;
}

/** Every match with the comp it lives in. Throws MotionError SELECTOR_SYNTAX on a malformed query. */
export function selectHits(doc: AeirProject, query: string, opts: SelectOptions = {}): SelectHit[] {
  const q = parseQuery(query);
  const root = opts.comp ?? (doc.comps[0] as Comp);
  const deep = q.kind === 'id' || q.slash || opts.within !== undefined;
  let list = entries(doc, root, deep);
  if (opts.within !== undefined) {
    const within = opts.within;
    const home = list.find((e) => e.layer === within)?.comp ?? doc.comps.find((c) => c.layers.includes(within));
    const scope = home !== undefined ? descendants(doc, home, within) : new Set<Layer>();
    list = list.filter((e) => scope.has(e.layer));
  }
  const seen = new Set<Layer>();
  const out: SelectHit[] = [];
  for (const e of list) {
    if (seen.has(e.layer)) continue;
    if (!(q.kind === 'id' ? idMatch(q.id, e.layer) : matches(q, e))) continue;
    seen.add(e.layer);
    out.push({ layer: e.layer, comp: e.comp, path: e.names.join('/') });
  }
  return out;
}

/** Every match, in Figma child order (AE stack bottom-up). Throws MotionError SELECTOR_SYNTAX on a malformed query. */
export function select(doc: AeirProject, query: string, opts: SelectOptions = {}): Layer[] {
  return selectHits(doc, query, opts).map((h) => h.layer);
}

/** The path a selector matches for a layer: Figma names along the parent chain, then through precomp layers. */
export function selectorPath(doc: AeirProject, comp: Comp, layer: Layer): string {
  const hit = entries(doc, comp, true).find((e) => e.layer === layer);
  return (hit?.names ?? chainNames(comp, layer)).join('/');
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row.push(Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, (prev[j - 1] as number) + cost));
    }
    prev = row;
  }
  return prev[b.length] as number;
}

/** The name in `known` a misspelt `name` most likely meant, or null when none is near. */
export function closestName(name: string, known: readonly string[]): string | null {
  let best: string | null = null;
  let score = Math.max(2, Math.ceil(name.length / 3)) + 1;
  for (const k of known) {
    const d = editDistance(name.toLowerCase(), k.toLowerCase());
    if (d < score) {
      score = d;
      best = k;
    }
  }
  return best;
}

/** SELECTOR_NO_MATCH: the query and the paths nearest to it, so the message can be acted on without running aeb ls. */
export function noMatchError(doc: AeirProject, root: Comp, query: string): MotionError {
  const roleTail = /:([a-z]+)$/.exec(query)?.[1];
  const last = query.replace(/:[a-z]+$/, '').split('/').pop() ?? query;
  const ranked = entries(doc, root, true)
    .filter((e) => e.layer.helperOf === undefined)
    .map((e) => ({ path: e.names.join('/'), comp: e.comp, d: editDistance(last.toLowerCase(), selectorName(e.layer).toLowerCase()) }))
    .sort((a, b) => a.d - b.d || a.path.localeCompare(b.path, 'en'));
  // P2-14: a bare name searches the bound comp only, so the commonest miss is a layer that exists one comp down
  const nested = !query.includes('/') ? ranked.filter((e) => e.d === 0 && e.comp !== root).map((e) => e.path) : [];
  const near = ranked.slice(0, 6).map((e) => e.path);
  const parts = [`no layer matches ${JSON.stringify(query)} in comp ${root.name}`];
  if (nested.length > 0) parts.push(`a name with no / searches this comp's own layers, and ${JSON.stringify(last)} is in a nested comp: write sel(${JSON.stringify(nested[0])})${nested.length > 1 ? ` (or one of ${nested.length} such paths)` : ''}`);
  else parts.push(`closest: ${near.join(', ') || 'the comp is empty'}`);
  if (roleTail !== undefined && !(ROLES as readonly string[]).includes(roleTail)) parts.push(`:${roleTail} is not a role (${ROLES.join(', ')})`);
  return new MotionError('SELECTOR_NO_MATCH', parts.join('; '));
}

export function ambiguousError(query: string, hits: SelectHit[]): MotionError {
  const shown = hits.slice(0, 12).map((h) => h.path);
  const more = hits.length > shown.length ? `, and ${hits.length - shown.length} more` : '';
  return new MotionError('SELECTOR_AMBIGUOUS', `${JSON.stringify(query)} matches ${hits.length} layers: ${shown.join(', ')}${more}. Use a longer path or selAll`);
}
