// The plan op: one walk over every root (no geometry, no paints beyond image hashes, no text segments
// except for the image hashes of mixed-fill text), returning the top-level children with their counts and a
// size estimate, the deduplicated image hashes, the root frames' Motion timelines and the planHash.

import { MCP_NODE_MISSING, finishWarnings, warn } from './errors.ts';
import { motionAcc, readTimelines } from './motion.ts';
import { dumpChildren, ensurePage, hashWalk, resolveRoots, typeOf } from './walk.ts';
import { get, safeId } from './value.ts';
import { EXTRACTOR, type Ctx, type FNode, type Rec } from './types.ts';

const VECTORISH = new Set(['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON', 'TEXT_PATH']);

function addHashes(ctx: Ctx, paints: unknown, into: string[]): void {
  if (!Array.isArray(paints)) return;
  for (const p of paints) {
    if (p && p.type === 'IMAGE' && typeof p.imageHash === 'string' && p.imageHash && into.indexOf(p.imageHash) < 0) into.push(p.imageHash);
  }
}

/** The image hashes a node paints with: fills, strokes, and per-segment fills of mixed-fill text. */
export function imageHashesOf(ctx: Ctx, node: FNode): string[] {
  const out: string[] = [];
  const fills = get(ctx, node, 'fills');
  addHashes(ctx, fills, out);
  addHashes(ctx, get(ctx, node, 'strokes'), out);
  if (typeOf(node) === 'TEXT' && !Array.isArray(fills)) {
    try {
      for (const s of node.getStyledTextSegments(['fills'])) addHashes(ctx, s.fills, out);
    } catch {
      // the nodes op reads the segments again and reports a failure there
    }
  }
  return out;
}

/** A rough serialized size of one node in a nodes reply, used by --next to anticipate splits. */
function estimate(ctx: Ctx, node: FNode): number {
  const type = typeOf(node);
  let n = 700;
  if (VECTORISH.has(type)) n += 2500;
  else if (type !== 'GROUP') n += 400;
  if (type === 'TEXT') n += 1200 + 4 * String(get(ctx, node, 'characters') ?? '').length;
  if (ctx.raster.has(safeId(node))) {
    const w = Number(get(ctx, node, 'width')) || 0;
    const h = Number(get(ctx, node, 'height')) || 0;
    const s = ctx.args.rasterScale;
    n += Math.round(Math.min(w * s, 4000) * Math.min(h * s, 4000) * 0.8);
  }
  return n;
}

function colorProfile(): string {
  try {
    const p = (figma.root as FNode).documentColorProfile;
    // LEGACY (a file made before Figma's color management) passes through as itself; anything else is UNKNOWN
    return p === 'SRGB' || p === 'DISPLAY_P3' || p === 'LEGACY' ? p : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

export async function planOp(ctx: Ctx): Promise<Rec> {
  const a = ctx.args;
  const roots = await resolveRoots(ctx, a.roots, (id) => warn(ctx, MCP_NODE_MISSING, id, 'root not found'));
  const motion = motionAcc();
  const imageHashes: string[] = [];
  const top = new Map<string, Rec>();
  const rootsOut: Rec[] = [];
  for (const root of roots) {
    await ensurePage(root);
    const topLevel: Rec[] = [];
    for (const c of dumpChildren(ctx, root)) {
      const e: Rec = { id: safeId(c), name: String(get(ctx, c, 'name') ?? ''), type: typeOf(c), nodeCount: 0, textCount: 0, imageHashes: [], estChars: 0 };
      top.set(e.id as string, e);
      topLevel.push(e);
    }
    rootsOut.push({ id: safeId(root), name: String(get(ctx, root, 'name') ?? ''), type: typeOf(root), topLevel });
  }
  const planHash = await hashWalk(ctx, roots, (_ri, node, topId, excluded) => {
    if (excluded) return;
    const hashes = imageHashesOf(ctx, node);
    for (const h of hashes) if (imageHashes.indexOf(h) < 0) imageHashes.push(h);
    if (!topId) {
      readTimelines(ctx, motion, node, safeId(node));
      return;
    }
    const e = top.get(topId);
    if (!e) return;
    (e.nodeCount as number)++;
    if (typeOf(node) === 'TEXT') (e.textCount as number)++;
    e.estChars = (e.estChars as number) + estimate(ctx, node);
    const list = e.imageHashes as string[];
    for (const h of hashes) if (list.indexOf(h) < 0) list.push(h);
  });

  const out: Rec = {
    aebDump: 1,
    extractor: EXTRACTOR,
    fileKey: a.fileKey,
    planHash,
    warnings: ctx.warnings,
    op: 'plan',
    fileName: String((figma.root as FNode).name ?? ''),
    documentColorProfile: colorProfile(),
    transformSpace: 'absolute',
    roots: rootsOut,
    imageHashes,
    args: { maxChars: a.maxChars, imageMaxBytes: a.imageMaxBytes, rasterIds: a.rasterIds, rasterScale: a.rasterScale, includeHidden: a.includeHidden, measureText: a.measureText },
  };
  try {
    const v = (figma.root as FNode).getPluginData('aeb:version');
    if (typeof v === 'string' && v) out.version = v;
  } catch {
    // getPluginData is not available to every plugin identity; the version then stays absent
  }
  if (motion.timelines.length) out.motion = { timelines: motion.timelines };
  finishWarnings(ctx);
  return out;
}
