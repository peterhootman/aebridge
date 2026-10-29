// Node lookup, page switching, the dumped-children rule, the mask sibling rule and the planHash walk.

import { fnv1a, r3 } from './hash.ts';
import { isNoSuchProperty, platformError } from './errors.ts';
import { get, safeId } from './value.ts';
import { yieldByTime } from './yield.ts';
import type { Ctx, FNode } from './types.ts';

// Types the importer knows. Anything else is dumped as id, name, type and bounds in `unknown`, without children.
export const KNOWN = new Set([
  'FRAME', 'GROUP', 'TRANSFORM_GROUP', 'SLICE', 'RECTANGLE', 'LINE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR', 'TEXT', 'TEXT_PATH',
  'COMPONENT_SET', 'COMPONENT', 'INSTANCE', 'SLOT', 'BOOLEAN_OPERATION', 'SECTION', 'PAGE',
]);

// FigJam-only types cannot act as a mask (penpot-exporter-figma-plugin, translators/translateChildren.ts 21-65, MPL-2.0).
const NO_MASK = new Set(['STICKY', 'CONNECTOR', 'CODE_BLOCK', 'WIDGET', 'EMBED', 'LINK_UNFURL', 'MEDIA', 'SECTION', 'TABLE']);

export async function getNode(id: string): Promise<FNode | null> {
  try {
    if (typeof figma.getNodeByIdAsync === 'function') return await figma.getNodeByIdAsync(id);
    return (figma as FNode).getNodeById(id);
  } catch {
    return null;
  }
}

export function pageOf(node: FNode): FNode | null {
  let n = node;
  for (let i = 0; n && i < 10000; i++) {
    if (n.type === 'PAGE') return n;
    n = n.parent;
  }
  return null;
}

/** use_figma resets to the first page per call: switch once when the node lives on another page. */
export async function ensurePage(node: FNode): Promise<FNode | null> {
  const page = pageOf(node);
  if (page && figma.currentPage !== page && typeof figma.setCurrentPageAsync === 'function') await figma.setCurrentPageAsync(page);
  return page;
}

export function typeOf(node: FNode): string {
  try {
    return String(node.type);
  } catch {
    return 'UNKNOWN';
  }
}

/** Every child, hidden ones included (the mask rule and the hash need them all); [] for unknown types and leaves. */
export function allChildren(ctx: Ctx, node: FNode): FNode[] {
  if (!KNOWN.has(typeOf(node))) return [];
  try {
    if (!('children' in node)) return [];
    const c = node.children;
    return c ? Array.prototype.slice.call(c) : [];
  } catch (e) {
    if (!isNoSuchProperty(e)) platformError(ctx, safeId(node), 'children', e);
    return [];
  }
}

export function isVisible(ctx: Ctx, node: FNode): boolean {
  return get(ctx, node, 'visible') !== false;
}

/** The children that are dumped: all of them, or only the visible ones without includeHidden. */
export function dumpChildren(ctx: Ctx, node: FNode): FNode[] {
  const all = allChildren(ctx, node);
  return ctx.args.includeHidden ? all : all.filter((c) => isVisible(ctx, c));
}

/**
 * maskedBy for every child of one parent. Figma lists children bottom first; a mask masks the siblings above
 * it until the next mask, a hidden mask masks nothing (but still ends the previous set), and a FigJam-only
 * type cannot mask. Ported in our own words from penpot's translateChildren.ts 21-65 (MPL-2.0).
 */
export function maskMap(ctx: Ctx, children: FNode[]): Map<string, string> {
  const out = new Map<string, string>();
  let cur = '';
  for (const c of children) {
    if (get(ctx, c, 'isMask') === true) {
      cur = isVisible(ctx, c) && !NO_MASK.has(typeOf(c)) ? safeId(c) : '';
      continue;
    }
    if (cur) out.set(safeId(c), cur);
  }
  return out;
}

/** One planHash line: id|type|name|w|h|absoluteTransform rounded to 1e-3. */
function line(ctx: Ctx, node: FNode): string {
  const m = get(ctx, node, 'absoluteTransform');
  const flat = Array.isArray(m) ? m.map((row: unknown) => (Array.isArray(row) ? row.map(r3).join(',') : '')).join(';') : '';
  return [safeId(node), typeOf(node), String(get(ctx, node, 'name') ?? ''), r3(get(ctx, node, 'width')), r3(get(ctx, node, 'height')), flat].join('|');
}

/**
 * Walks every root and all of its descendants (iteratively), hashing every node, hidden ones included. The
 * optional visitor sees each node with the id of the top-level child it belongs to ('' for the root itself)
 * and whether it is excluded from the dump (hidden, or under a hidden node, without includeHidden).
 */
export async function hashWalk(ctx: Ctx, roots: FNode[], visit?: (root: number, node: FNode, top: string, excluded: boolean) => void | Promise<void>): Promise<string> {
  const lines: string[] = [];
  for (let ri = 0; ri < roots.length; ri++) {
    const root = roots[ri];
    await ensurePage(root);
    const stack: { n: FNode; top: string; ex: boolean }[] = [{ n: root, top: '', ex: false }];
    while (stack.length) {
      const e = stack.pop() as { n: FNode; top: string; ex: boolean };
      await yieldByTime();
      lines.push(line(ctx, e.n));
      if (visit) await visit(ri, e.n, e.top, e.ex);
      const kids = allChildren(ctx, e.n);
      for (let i = kids.length - 1; i >= 0; i--) {
        const k = kids[i];
        const ex = e.ex || (!ctx.args.includeHidden && !isVisible(ctx, k));
        stack.push({ n: k, top: e.top || safeId(k), ex });
      }
    }
  }
  lines.sort();
  return fnv1a(lines.join('\n'));
}

/** Resolves the root ids, skipping (and reporting) the missing ones. */
export async function resolveRoots(ctx: Ctx, ids: string[], onMissing: (id: string) => void): Promise<FNode[]> {
  const out: FNode[] = [];
  for (const id of ids) {
    const n = await getNode(id);
    if (n) out.push(n);
    else onMissing(id);
  }
  return out;
}
