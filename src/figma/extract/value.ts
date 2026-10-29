// Guarded reads and JSON-safe copies of Figma values.
//
// Every read is `key in node` first, then a try/catch: "no such property on GROUP node" style throws mean
// the type lacks the field (absence); any other throw is a FIGMA_PLATFORM_ERROR on that node and the
// caller continues with the next field. figma.mixed becomes 'MIXED' where the dump schema allows a string
// (or any value) and is otherwise omitted and listed in node.unknown.mixed; MCP_VALUE_MIXED tallies both.

import { isNoSuchProperty, platformError } from './errors.ts';
import type { Ctx, FNode, Rec } from './types.ts';

export const MIXED = 'MIXED';

/** Kinds of the typed DumpNode fields: number, string, boolean, array, object, anything. */
export type Kind = 'n' | 's' | 'b' | 'a' | 'o' | '*';

export function isMixed(v: unknown): boolean {
  return typeof v === 'symbol' || (typeof figma !== 'undefined' && v === figma.mixed);
}

/** Reads node[key]; undefined when absent or when the read threw (the throw is recorded). */
export function get(ctx: Ctx, node: FNode, key: string): unknown {
  try {
    if (!(key in node)) return undefined;
    return node[key];
  } catch (e) {
    if (!isNoSuchProperty(e)) platformError(ctx, safeId(node), key, e);
    return undefined;
  }
}

export function safeId(node: FNode): string {
  try {
    return String(node.id);
  } catch {
    return '?';
  }
}

/** A JSON-safe deep copy: mixed symbols become 'MIXED', functions and byte arrays are dropped, non-finite numbers become null. */
export function plain(ctx: Ctx, v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return v;
  if (isMixed(v)) return MIXED;
  const t = typeof v;
  if (t === 'number') return isFinite(v as number) ? v : null;
  if (t === 'string' || t === 'boolean') return v;
  if (t !== 'object' || depth > 40) return undefined;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (const x of v) {
      const c = plain(ctx, x, depth + 1);
      out.push(c === undefined ? null : c);
    }
    return out;
  }
  if (typeof Uint8Array !== 'undefined' && v instanceof Uint8Array) return undefined;
  const out: Rec = {};
  for (const k of Object.keys(v as object)) {
    if (k === 'boundVariables' && !ctx.args.variables) continue;
    let x: unknown;
    try {
      x = (v as Rec)[k];
    } catch {
      continue;
    }
    const c = plain(ctx, x, depth + 1);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

/** Writes `v` into out[key] when it fits the schema kind; mixed values follow the rule in the header. */
export function put(ctx: Ctx, out: Rec, unk: Rec, key: string, v: unknown, kind: Kind, label = key): void {
  if (v === undefined) return;
  if (isMixed(v)) {
    ctx.mixed[label] = (ctx.mixed[label] || 0) + 1;
    if (kind === 's' || kind === '*') out[key] = MIXED;
    else {
      const list = (unk.mixed as string[] | undefined) || [];
      list.push(label);
      unk.mixed = list;
    }
    return;
  }
  if (kind === 'n') {
    if (typeof v === 'number' && isFinite(v)) out[key] = v;
  } else if (kind === 's') {
    if (typeof v === 'string') out[key] = v;
  } else if (kind === 'b') {
    if (typeof v === 'boolean') out[key] = v;
  } else if (kind === 'a') {
    if (Array.isArray(v)) out[key] = plain(ctx, v);
  } else if (kind === 'o') {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) out[key] = plain(ctx, v);
  } else {
    const c = plain(ctx, v);
    if (c !== undefined) out[key] = c;
  }
}

/** A 2x3 affine matrix of finite numbers, or null. */
export function matrix(v: unknown): number[][] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const out: number[][] = [];
  for (const row of v) {
    if (!Array.isArray(row) || row.length !== 3) return null;
    const r: number[] = [];
    for (const x of row) {
      if (typeof x !== 'number' || !isFinite(x)) return null;
      r.push(x);
    }
    out.push(r);
  }
  return out;
}

/** {x, y, width, height} of finite numbers, or null. */
export function rect(v: unknown): { x: number; y: number; width: number; height: number } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Rec;
  const n = (x: unknown): number | null => (typeof x === 'number' && isFinite(x) ? x : null);
  const x = n(o.x);
  const y = n(o.y);
  const w = n(o.width);
  const h = n(o.height);
  return x === null || y === null || w === null || h === null ? null : { x, y, width: w, height: h };
}
