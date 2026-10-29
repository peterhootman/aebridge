// exportPng for nodes named in AEB_ARGS.rasterIds, following scottlaren's AEUX fork (Apache-2.0),
// Figma/AEUX/src/code.ts 53-80 and 284-372, in our own words: the fonts of every TEXT descendant are loaded
// first, the scale ladder starts at rasterScale and steps down through 2 and 1, every rung is capped so neither
// output side exceeds 4000 px, each rung is retried once, and the rung that succeeded is written as
// exportPng.scale (it becomes Asset.exportScale; never infer it from the PNG's pixel size). Unlike that fork,
// the node's effects are never switched off: nothing on the live node is written.

import { MCP_RASTER_FAILED, message, warn } from './errors.ts';
import { base64 } from './image.ts';
import { loadFonts } from './text.ts';
import { allChildren, typeOf } from './walk.ts';
import type { Ctx, FNode } from './types.ts';

const MAX_SIDE = 4000;

export function ladder(start: number, w: number, h: number): number[] {
  const side = Math.max(w || 0, h || 0, 1);
  const out: number[] = [];
  for (const s of [start, 2, 1]) {
    if (!(s > 0) || s > start) continue;
    const capped = Math.floor(Math.min(s, MAX_SIDE / side) * 1000) / 1000;
    const v = capped > 0 ? capped : 0.001;
    if (out.indexOf(v) < 0) out.push(v);
  }
  return out;
}

async function loadDescendantFonts(ctx: Ctx, node: FNode, fonts: Set<string>): Promise<void> {
  const stack: FNode[] = [node];
  while (stack.length) {
    const n = stack.pop();
    if (typeOf(n) === 'TEXT') await loadFonts(ctx, n, String(n.id), fonts);
    for (const c of allChildren(ctx, n)) stack.push(c);
  }
}

export async function exportPng(ctx: Ctx, node: FNode, id: string, fonts: Set<string>): Promise<{ base64: string; scale: number } | undefined> {
  await loadDescendantFonts(ctx, node, fonts);
  let w = 0;
  let h = 0;
  try {
    w = Number(node.width);
    h = Number(node.height);
  } catch {
    // the ladder then caps on a 1 px side, which leaves every rung as is
  }
  let last: unknown = null;
  for (const scale of ladder(ctx.args.rasterScale, w, h)) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const bytes: Uint8Array = await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: scale }, colorProfile: 'SRGB' });
        return { base64: base64(bytes), scale };
      } catch (e) {
        last = e;
      }
    }
  }
  warn(ctx, MCP_RASTER_FAILED, id, message(last));
  return undefined;
}
