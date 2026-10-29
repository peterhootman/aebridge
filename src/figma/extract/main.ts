// Entry of src/figma/extract.plugin.js, the Plugin-API script Claude pastes into the Figma MCP use_figma tool
// after the one-line `var AEB_ARGS = {...};` banner that `aeb figma mcp` prints (ARCHITECTURE.md section 9.2).
// use_figma wraps the code in an async function and JSON-serializes the return value, which is the only
// channel: no console, no postMessage. Every call returns one AebDump object (src/ir/types.ts), and the
// protocol is stateless. Read-only except the temporary page-root clone of a TEXT node used for measurement
// (removed in a finally; AEB_ARGS.measureText false turns it off).

import { imageOp } from './image.ts';
import { nodesOp } from './nodes.ts';
import { planOp } from './plan.ts';
import { svgOp } from './svg.ts';
import type { Args, Ctx, Rec } from './types.ts';

declare const AEB_ARGS: unknown;

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length > 0) : [];
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : fallback;
}

/** AEB_ARGS with the defaults (maxChars 40000 and imageMaxBytes 34000, under the measured ~48,000-byte use_figma reply cap); throws (the message reaches Claude through use_figma) when unusable. */
export function readArgs(raw: unknown): Args {
  if (!raw || typeof raw !== 'object') throw new Error('aeb-extract: AEB_ARGS is missing; paste the whole text printed by `aeb figma mcp`, banner line included');
  const r = raw as Rec;
  const op = r.op;
  if (op !== 'plan' && op !== 'nodes' && op !== 'image' && op !== 'svg') throw new Error('aeb-extract: AEB_ARGS.op must be plan, nodes, image or svg');
  const a: Args = {
    op,
    fileKey: typeof r.fileKey === 'string' ? r.fileKey : '',
    roots: strings(r.roots),
    ids: strings(r.ids),
    hash: typeof r.hash === 'string' ? r.hash : '',
    planHash: typeof r.planHash === 'string' ? r.planHash : '',
    maxChars: num(r.maxChars, 40000),
    imageMaxBytes: num(r.imageMaxBytes, 34000),
    rasterIds: strings(r.rasterIds),
    rasterScale: num(r.rasterScale, 2),
    includeHidden: r.includeHidden !== false,
    measureText: r.measureText !== false,
    variables: r.variables === true,
  };
  if (op === 'plan' && !a.roots.length) throw new Error('aeb-extract: the plan op needs AEB_ARGS.roots');
  if (op === 'nodes' && (!a.ids.length || !a.planHash || !a.roots.length)) throw new Error('aeb-extract: the nodes op needs AEB_ARGS.ids, roots and planHash from plan.json');
  if (op === 'image' && !a.hash) throw new Error('aeb-extract: the image op needs AEB_ARGS.hash');
  if (op === 'svg' && !a.ids.length) throw new Error('aeb-extract: the svg op needs AEB_ARGS.ids');
  return a;
}

export default async function main(): Promise<Rec> {
  const args = readArgs(typeof AEB_ARGS === 'undefined' ? undefined : AEB_ARGS);
  const ctx: Ctx = { args, warnings: [], mixed: {}, platformErrors: 0, raster: new Set(args.rasterIds) };
  if (args.op === 'plan') return planOp(ctx);
  if (args.op === 'nodes') return nodesOp(ctx);
  if (args.op === 'svg') return svgOp(ctx);
  return imageOp(ctx);
}
