// The nodes op: recompute the planHash (a changed file returns the stale shape with no nodes), then
// serialize each requested subtree depth-first, preceded by its ancestor chain up to the plan root.
//
// Ancestors ride along so the root frame and every split parent reach the dump even though --next only
// requests their children; normalize dedupes them by id (they are identical within one planHash). An
// ancestor carries exportPng and its Motion track only in the reply of its leftmost descendant chain (every
// step down is to the first dumped child), so exactly one reply of a complete dump holds them.
//
// Size: the reply measures JSON.stringify itself. Over maxChars: ancestor rasters are dropped first; then a
// request with children (or several ids) returns the split shape (split[i] = the dumped children of ids[i],
// or [ids[i]] for a leaf); a single leaf drops its exportPng, then its geometry or text segments (recorded in
// geometryError), and if it still does not fit returns split [[id]], which --next treats as lost.

import { MCP_DUMP_STALE, MCP_NODE_MISSING, MCP_REPLY_TRIMMED, finishWarnings, warn } from './errors.ts';
import { motionAcc, readTimelines, readTrack, type MotionAcc } from './motion.ts';
import { serializeNode } from './node-fields.ts';
import { exportPng } from './raster.ts';
import { measure } from './text.ts';
import { allChildren, dumpChildren, ensurePage, getNode, hashWalk, maskMap, resolveRoots, typeOf } from './walk.ts';
import { safeId } from './value.ts';
import { DEFER_DEPTH, macrotask, yieldByTime } from './yield.ts';
import { EXTRACTOR, type Ctx, type FNode, type Rec } from './types.ts';

interface Shared {
  ctx: Ctx;
  fonts: Set<string>;
  motion: MotionAcc;
  out: Rec[];
  seen: Set<string>;
  ancestors: Rec[];
}

function parentIdOf(node: FNode): string | null {
  try {
    return node.parent ? String(node.parent.id) : null;
  } catch {
    return null;
  }
}

async function one(s: Shared, node: FNode, maskedBy: string | undefined, full: boolean, page: FNode): Promise<Rec> {
  const ctx = s.ctx;
  const kids = dumpChildren(ctx, node);
  const d = await serializeNode(ctx, node, { parentId: parentIdOf(node), childIds: kids.map(safeId), maskedBy });
  const id = d.id as string;
  if (d.text && ctx.args.measureText && typeOf(node) === 'TEXT') {
    const m = await measure(ctx, node, id, page, s.fonts);
    if (m) (d.text as Rec).measured = m;
  }
  if (full) {
    if (ctx.raster.has(id)) {
      const png = await exportPng(ctx, node, id, s.fonts);
      if (png) d.exportPng = png;
    }
    readTrack(ctx, s.motion, node, id);
  }
  return d;
}

async function subtree(s: Shared, node: FNode, page: FNode): Promise<void> {
  const ctx = s.ctx;
  const parent = (() => {
    try {
      return node.parent;
    } catch {
      return null;
    }
  })();
  const first = parent ? maskMap(ctx, allChildren(ctx, parent)).get(safeId(node)) : undefined;
  const stack: { n: FNode; m: string | undefined; depth: number }[] = [{ n: node, m: first, depth: 0 }];
  while (stack.length) {
    const e = stack.pop() as { n: FNode; m: string | undefined; depth: number };
    const id = safeId(e.n);
    if (s.seen.has(id)) {
      // already dumped (as an ancestor of an earlier id): still expand the requested node's own children
      if (e.depth > 0) continue;
    } else {
      s.seen.add(id);
      await yieldByTime();
      s.out.push(await one(s, e.n, e.m, true, page));
    }
    const kids = dumpChildren(ctx, e.n);
    if (!kids.length) continue;
    if (e.depth >= DEFER_DEPTH) await macrotask();
    const mm = maskMap(ctx, allChildren(ctx, e.n));
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ n: kids[i], m: mm.get(safeId(kids[i])), depth: e.depth + 1 });
  }
}

/**
 * The reply's size in UTF-8 bytes, which is what the use_figma reply cap counts (about 48,000 bytes, measured): node
 * names and text are emitted unescaped, so a CJK character is 3 bytes and an astral pair 4, and a reply measured in
 * UTF-16 code units could pass maxChars and still fail the call (spending a budgeted MCP call). The sandbox has no
 * TextEncoder, so the bytes are counted by hand.
 */
export function utf8Bytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

function size(r: Rec): number {
  return utf8Bytes(JSON.stringify(r));
}

const GEOMETRY = ['fillGeometry', 'strokeGeometry', 'vectorPaths', 'vectorNetwork'];

export async function nodesOp(ctx: Ctx): Promise<Rec> {
  const a = ctx.args;
  const base: Rec = { aebDump: 1, extractor: EXTRACTOR, fileKey: a.fileKey, planHash: a.planHash, op: 'nodes', ids: a.ids };
  const roots = await resolveRoots(ctx, a.roots, () => undefined);
  const now = await hashWalk(ctx, roots);
  if (now !== a.planHash || roots.length !== a.roots.length) {
    // exactly ['MCP_DUMP_STALE'] (section 9.2): normalize and --next match the bare code
    return { ...base, warnings: [MCP_DUMP_STALE], split: [], chars: 0 };
  }
  ctx.warnings.length = 0;
  ctx.platformErrors = 0;
  const rootIds = new Set(a.roots);
  const s: Shared = { ctx, fonts: new Set(), motion: motionAcc(), out: [], seen: new Set(), ancestors: [] };
  const kidsOf: string[][] = [];
  for (const id of a.ids) {
    const node = await getNode(id);
    if (!node) {
      warn(ctx, MCP_NODE_MISSING, id, 'not found');
      kidsOf.push([]);
      continue;
    }
    const page = await ensurePage(node);
    kidsOf.push(dumpChildren(ctx, node).map(safeId));
    readTimelines(ctx, s.motion, node, id);
    // the ancestor chain up to the plan root, root first
    const chain: FNode[] = [];
    let inPlan = rootIds.has(id);
    for (let p = node.parent; !inPlan && p; p = p.parent) {
      chain.unshift(p);
      if (rootIds.has(String(p.id))) inPlan = true;
    }
    if (!inPlan) {
      warn(ctx, MCP_NODE_MISSING, id, 'not under any plan root');
      chain.length = 0;
    }
    const lead: boolean[] = [];
    let child = id;
    let leading = true;
    for (let i = chain.length - 1; i >= 0; i--) {
      const k = dumpChildren(ctx, chain[i]);
      leading = leading && k.length > 0 && safeId(k[0]) === child;
      lead[i] = leading;
      child = safeId(chain[i]);
    }
    for (let i = 0; i < chain.length; i++) {
      const anc = chain[i];
      const aid = safeId(anc);
      if (s.seen.has(aid)) continue;
      s.seen.add(aid);
      const pp = i > 0 ? chain[i - 1] : anc.parent;
      const m = pp ? maskMap(ctx, allChildren(ctx, pp)).get(aid) : undefined;
      const d = await one(s, anc, m, lead[i] === true, page);
      s.ancestors.push(d);
      s.out.push(d);
    }
    await subtree(s, node, page);
  }

  const result: Rec = { ...base, warnings: ctx.warnings, nodes: s.out, chars: 0 };
  if (s.motion.tracks.length) result.motion = { timelines: s.motion.timelines, tracks: s.motion.tracks };
  let n = size(result);
  if (n > a.maxChars) {
    const dropped = s.ancestors.filter((d) => d.exportPng).map((d) => d.id);
    if (dropped.length) {
      for (const d of s.ancestors) delete d.exportPng;
      warn(ctx, MCP_REPLY_TRIMMED, undefined, 'ancestor exportPng dropped for ' + dropped.join(',') + ' (the reply exceeded maxChars)');
      n = size(result);
    }
  }
  if (n > a.maxChars) {
    const single = a.ids.length === 1 && (kidsOf[0] as string[]).length === 0;
    if (!single) {
      return { ...base, warnings: [], split: a.ids.map((id, i) => ((kidsOf[i] as string[]).length ? kidsOf[i] : [id])), chars: n };
    }
    const leaf = s.out.find((d) => d.id === a.ids[0]);
    if (leaf && leaf.exportPng) {
      delete leaf.exportPng;
      warn(ctx, MCP_REPLY_TRIMMED, leaf.id as string, 'exportPng dropped (the node alone exceeded maxChars)');
      n = size(result);
    }
    if (leaf && n > a.maxChars) {
      for (const k of GEOMETRY) delete leaf[k];
      if (leaf.text) (leaf.text as Rec).segments = [];
      leaf.geometryError = 'dropped: the node alone exceeded maxChars (' + a.maxChars + ')';
      warn(ctx, MCP_REPLY_TRIMMED, leaf.id as string, 'geometry and text segments dropped (the node alone exceeded maxChars)');
      n = size(result);
    }
    if (n > a.maxChars) return { ...base, warnings: [], split: [[a.ids[0]]], chars: n };
  }
  finishWarnings(ctx);
  result.chars = size(result);
  return result;
}
