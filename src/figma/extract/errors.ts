// Warning codes the extractor writes into AebDumpBase.warnings, and the platform error classifier.
//
// Every warning string starts with its code, then (when it concerns one node) the node id, then free text:
//   'FIGMA_PLATFORM_ERROR 12:34 effects: Attempted to invoke callback with invalid id'
// normalize splits on the first two spaces. The codes are documented in docs/report-codes.md.
//
// The three platform error signatures are copied, with attribution, from penpot-exporter-figma-plugin
// (MPL-2.0), plugin-src/utils/figmaPlatformError.ts lines 1-21: Figma's internal failures that corrupt
// property reads on (mostly virtual) nodes after enough work in one run. They are classified, never fatal.

import type { Ctx } from './types.ts';

export const FIGMA_PLATFORM_ERROR = 'FIGMA_PLATFORM_ERROR';
export const MCP_DUMP_STALE = 'MCP_DUMP_STALE';
export const MOTION_API_UNAVAILABLE = 'MOTION_API_UNAVAILABLE';
export const MCP_VALUE_MIXED = 'MCP_VALUE_MIXED';
export const MCP_TEXT_FIELDS_DROPPED = 'MCP_TEXT_FIELDS_DROPPED';
export const MCP_TEXT_SEGMENT_INCOMPLETE = 'MCP_TEXT_SEGMENT_INCOMPLETE';
export const MCP_TEXT_MEASURE_FAILED = 'MCP_TEXT_MEASURE_FAILED';
export const MCP_FONT_LOAD_FAILED = 'MCP_FONT_LOAD_FAILED';
export const MCP_RASTER_FAILED = 'MCP_RASTER_FAILED';
export const MCP_REPLY_TRIMMED = 'MCP_REPLY_TRIMMED';
export const MCP_GEOMETRY_DROPPED = 'MCP_GEOMETRY_DROPPED';
export const MCP_NODE_MISSING = 'MCP_NODE_MISSING';

// penpot-exporter-figma-plugin, plugin-src/utils/figmaPlatformError.ts (MPL-2.0)
const SIGNATURES = ['Attempted to invoke callback with invalid id', 'Expected node id to be a string, got undefined', 'failed validation'];

export function message(e: unknown): string {
  const m = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  return m.replace(/\s+/g, ' ').slice(0, 300);
}

/** True for one of the three pinned Figma platform failures (the rest are still reported, as generic read errors). */
export function isPlatformSignature(e: unknown): boolean {
  const m = message(e);
  return SIGNATURES.some((s) => m.indexOf(s) >= 0);
}

/** Reading a property the node type does not have ("no such property on GROUP node"): absence, not an error. */
export function isNoSuchProperty(e: unknown): boolean {
  return /no such property/i.test(message(e));
}

const PLATFORM_CAP = 100;

export function warn(ctx: Ctx, code: string, id?: string, detail?: string): void {
  ctx.warnings.push(code + (id ? ' ' + id : '') + (detail ? ' ' + detail : ''));
}

/** Records a failed read of `field` on node `id`; capped per reply, the overflow is counted in one closing line. */
export function platformError(ctx: Ctx, id: string, field: string, e: unknown): void {
  ctx.platformErrors++;
  if (ctx.platformErrors <= PLATFORM_CAP) {
    warn(ctx, FIGMA_PLATFORM_ERROR, id, field + ': ' + (isPlatformSignature(e) ? '[platform] ' : '') + message(e));
  }
}

/** Closing lines: the mixed-value tally and the platform error overflow. Called once per reply. */
export function finishWarnings(ctx: Ctx): string[] {
  const keys = Object.keys(ctx.mixed).sort();
  if (keys.length) {
    warn(ctx, MCP_VALUE_MIXED, undefined, keys.map((k) => k + ' x' + ctx.mixed[k]).join(', ') + ' (see unknown.mixed on each node)');
  }
  if (ctx.platformErrors > PLATFORM_CAP) {
    warn(ctx, FIGMA_PLATFORM_ERROR, undefined, '(' + (ctx.platformErrors - PLATFORM_CAP) + ' more not listed; dump that top-level child on its own or page by page)');
  }
  return ctx.warnings;
}
