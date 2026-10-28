// aeb ls <ir> [--contents] [--keys] [--comp id]: the layer tree Claude reads before writing a motion script
// (ARCHITECTURE.md section 5.2 step 1): path, id, kind, role, bounds from shared.bounds, parent-space and
// comp-space position, flips, contents indexes and keyed tracks with their owner. Helpers are listed under their
// primary and matte sources are marked (section 7.2). The motion module's ls() (Phase 2) will own the selector
// grammar; until it lands this is the listing, and LsRow is the --json shape.
import path from 'node:path';
import { bounds, toComp, type Rect } from '../shared/index.ts';
import type { AeirProject, Animated, Comp, Layer, ShapeItem, Vec2 } from '../ir/index.ts';
import { escapePointer } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, readJson, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError } from './report.ts';

export interface LsContentRow {
  /** Per-kind index in AE contents order, the n of fill(n), stroke(n), path(n), gradient(n), rect(n). */
  handle: string;
  /** Layer-relative JSON pointer. */
  pointer: string;
  kind: ShapeItem['kind'];
  name: string;
  id: string;
  depth: number;
}

export interface LsKeyRow {
  /** Layer-relative JSON pointer of the keyed property. */
  pointer: string;
  keys: number;
  from: number;
  to: number;
  owner: 'import' | 'motion' | 'human' | null;
  baked: boolean;
  authored: string | null;
  expression: boolean;
}

export interface LsRow {
  comp: string;
  compName: string;
  /** Selector path: names along the parent chain, prefixed by the precomp layer path for nested comps. */
  path: string;
  /** Display depth: parent chain plus precomp nesting plus one for helpers. */
  depth: number;
  /** AE layer index, 1 = top of the stack. */
  index: number;
  id: string;
  name: string;
  kind: Layer['kind'];
  role: Layer['role'];
  parent: string | null;
  helperOf: string | null;
  /** This layer is the track matte of at least one other layer. */
  isMatte: boolean;
  /** The matte this layer consumes. */
  matte: { source: string; type: string } | null;
  /** Comp-space bounds at frame 0 (shared.bounds), null when they cannot be computed. */
  bounds: Rect | null;
  /** Parent-space bounds at frame 0. */
  parentBounds: Rect | null;
  boundsNote: string | null;
  /** Position in the parent's space at frame 0. */
  position: Vec2;
  /** The same point in comp space. */
  compPosition: Vec2 | null;
  flips: { x: boolean; y: boolean };
  enabled: boolean;
  locked: boolean;
  /** Pointers of keyed properties (always listed; --keys adds the detail rows). */
  keyed: string[];
  contents?: LsContentRow[];
  keys?: LsKeyRow[];
}

export interface LsOptions {
  contents?: boolean;
  keys?: boolean;
  comp?: string;
}

function valueAt0<T>(track: Animated<T>): T {
  if ('k' in track) return track.k;
  const keys = track.keys;
  let v = (keys[0] as { v: T }).v;
  for (const k of keys) if (k.t <= 0) v = k.v;
  return v;
}

function positionAt0(layer: Layer): Vec2 {
  const p = layer.transform.position;
  if ('separated' in p) return [valueAt0(p.x), valueAt0(p.y)];
  return valueAt0(p);
}

function keyedTracks(layer: Layer): LsKeyRow[] {
  const rows: LsKeyRow[] = [];
  const stack: { v: unknown; ptr: string }[] = [];
  const skip = new Set(['origin', 'ae', 'createdBy', 'markers', 'extra']);
  for (const k of Object.keys(layer).reverse()) {
    if (!skip.has(k)) stack.push({ v: (layer as unknown as Record<string, unknown>)[k], ptr: '/' + escapePointer(k) });
  }
  while (stack.length > 0) {
    const { v, ptr } = stack.pop() as { v: unknown; ptr: string };
    if (!v || typeof v !== 'object') continue;
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push({ v: v[i], ptr: `${ptr}/${i}` });
      continue;
    }
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.keys) && o.keys.length > 0 && o.keys.every((k) => k && typeof k === 'object' && typeof (k as { t?: unknown }).t === 'number')) {
      const keys = o.keys as { t: number }[];
      const authored = o.authored && typeof o.authored === 'object' ? String((o.authored as { kind?: unknown }).kind ?? '') || null : null;
      const owner = o.owner === 'import' || o.owner === 'motion' || o.owner === 'human' ? o.owner : null;
      rows.push({
        pointer: ptr,
        keys: keys.length,
        from: (keys[0] as { t: number }).t,
        to: (keys[keys.length - 1] as { t: number }).t,
        owner,
        baked: o.baked !== undefined,
        authored,
        expression: typeof o.expression === 'string',
      });
      continue;
    }
    if ('k' in o) continue; // a static Animated: nothing below it is a track
    const entries = Object.entries(o);
    for (let i = entries.length - 1; i >= 0; i--) {
      const [k, child] = entries[i] as [string, unknown];
      stack.push({ v: child, ptr: `${ptr}/${escapePointer(k)}` });
    }
  }
  return rows;
}

const HANDLE_KIND: Partial<Record<ShapeItem['kind'], string>> = { gradientFill: 'gradient', gradientStroke: 'gradient' };

function contentRows(layer: Layer): LsContentRow[] {
  if (layer.kind !== 'shape') return [];
  const rows: LsContentRow[] = [];
  const counters = new Map<string, number>();
  const stack: { item: ShapeItem; ptr: string; depth: number }[] = [];
  for (let i = layer.contents.length - 1; i >= 0; i--) stack.push({ item: layer.contents[i] as ShapeItem, ptr: `/contents/${i}`, depth: 0 });
  while (stack.length > 0) {
    const { item, ptr, depth } = stack.pop() as { item: ShapeItem; ptr: string; depth: number };
    const hk = HANDLE_KIND[item.kind] ?? item.kind;
    const n = (counters.get(hk) ?? 0) + 1;
    counters.set(hk, n);
    rows.push({ handle: `${hk}(${n})`, pointer: ptr, kind: item.kind, name: item.name, id: item.id, depth });
    if (item.kind === 'group') {
      for (let i = item.items.length - 1; i >= 0; i--) stack.push({ item: item.items[i] as ShapeItem, ptr: `${ptr}/items/${i}`, depth: depth + 1 });
    }
  }
  return rows;
}

function rectOfPoints(pts: Vec2[]): Rect {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function layerBounds(doc: AeirProject, comp: Comp, layer: Layer): { comp: Rect | null; parent: Rect | null; note: string | null } {
  let parent: Rect | null = null;
  try {
    parent = bounds(doc, comp.id, layer.id, { space: 'parent' });
  } catch (err) {
    return { comp: null, parent: null, note: (err as Error).message };
  }
  try {
    return { comp: bounds(doc, comp.id, layer.id, { space: 'comp' }), parent, note: null };
  } catch {
    // an animated ancestor: sample the parent chain at frame 0 instead of refusing
    try {
      const r = parent;
      const corners: Vec2[] = [
        [r.x, r.y],
        [r.x + r.width, r.y],
        [r.x + r.width, r.y + r.height],
        [r.x, r.y + r.height],
      ];
      return { comp: rectOfPoints(corners.map((p) => toComp(doc, comp.id, layer.id, p, 0))), parent, note: 'comp bounds sampled at frame 0 (animated parent)' };
    } catch (err) {
      return { comp: null, parent, note: (err as Error).message };
    }
  }
}

function layerPath(comp: Comp, layer: Layer): string {
  const byId = new Map(comp.layers.map((l) => [l.id, l] as const));
  const names: string[] = [layer.name];
  const seen = new Set<string>([layer.id]);
  let cur = layer.parent ? byId.get(layer.parent) : undefined;
  while (cur && !seen.has(cur.id)) {
    names.unshift(cur.name);
    seen.add(cur.id);
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return names.join('/');
}

function parentDepth(comp: Comp, layer: Layer): number {
  const byId = new Map(comp.layers.map((l) => [l.id, l] as const));
  let d = 0;
  const seen = new Set<string>([layer.id]);
  let cur = layer.parent ? byId.get(layer.parent) : undefined;
  while (cur && !seen.has(cur.id)) {
    d++;
    seen.add(cur.id);
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return d;
}

function scaleAt0(layer: Layer): Vec2 {
  return valueAt0(layer.transform.scale);
}

/** The rows for one comp and, depth-first, the comps its precomp layers nest. */
export function lsRows(doc: AeirProject, opts: LsOptions = {}): LsRow[] {
  const comps = new Map(doc.comps.map((c) => [c.id, c] as const));
  const rows: LsRow[] = [];
  const visited = new Set<string>();

  const visit = (comp: Comp, prefix: string, baseDepth: number): void => {
    if (visited.has(comp.id)) return;
    visited.add(comp.id);
    const matteSources = new Set(comp.layers.map((l) => l.matte?.source).filter((s): s is string => typeof s === 'string'));
    const ids = new Set(comp.layers.map((l) => l.id));
    const primaries = comp.layers.filter((l) => !l.helperOf || !ids.has(l.helperOf) || l.helperOf === l.id);
    const helpersOf = new Map<string, Layer[]>();
    for (const l of comp.layers) {
      if (!l.helperOf || !ids.has(l.helperOf) || l.helperOf === l.id) continue;
      const list = helpersOf.get(l.helperOf) ?? [];
      list.push(l);
      helpersOf.set(l.helperOf, list);
    }
    const emitted = new Set<string>();
    const emit = (layer: Layer, helper: boolean): void => {
      if (emitted.has(layer.id)) return;
      emitted.add(layer.id);
      const idx = comp.layers.indexOf(layer) + 1;
      const b = layerBounds(doc, comp, layer);
      const pos = positionAt0(layer);
      let compPos: Vec2 | null = null;
      try {
        compPos = toComp(doc, comp.id, layer.id, pos, 0);
      } catch {
        compPos = null;
      }
      const scale = scaleAt0(layer);
      const tracks = keyedTracks(layer);
      const p = (prefix ? `${prefix}/` : '') + layerPath(comp, layer);
      const row: LsRow = {
        comp: comp.id,
        compName: comp.name,
        path: p,
        depth: baseDepth + parentDepth(comp, layer) + (helper ? 1 : 0),
        index: idx,
        id: layer.id,
        name: layer.name,
        kind: layer.kind,
        role: layer.role,
        parent: layer.parent ?? null,
        helperOf: layer.helperOf ?? null,
        isMatte: matteSources.has(layer.id),
        matte: layer.matte ? { source: layer.matte.source, type: layer.matte.type } : null,
        bounds: b.comp,
        parentBounds: b.parent,
        boundsNote: b.note,
        position: pos,
        compPosition: compPos,
        flips: { x: scale[0] < 0, y: scale[1] < 0 },
        enabled: layer.ae.enabled,
        locked: layer.ae.locked,
        keyed: tracks.map((t) => t.pointer),
      };
      if (opts.contents) row.contents = contentRows(layer);
      if (opts.keys) row.keys = tracks;
      rows.push(row);
      if (layer.kind === 'precomp') {
        const nested = comps.get(layer.comp);
        if (nested) visit(nested, p, row.depth + 1);
      }
      for (const h of helpersOf.get(layer.id) ?? []) emit(h, true);
    };
    for (const layer of primaries) emit(layer, false);
    // helpers whose primary chain loops back on itself are listed on their own rather than dropped
    for (const layer of comp.layers) emit(layer, false);
  };

  if (opts.comp !== undefined) {
    const comp = comps.get(opts.comp);
    if (!comp) throw new CliError(CLI_CODES.usage, `--comp ${opts.comp}: no comp with that id (comps: ${doc.comps.map((c) => c.id).join(', ')})`);
    visit(comp, '', 0);
  } else {
    for (const comp of doc.comps) visit(comp, '', 0);
  }
  return rows;
}

function num(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

function rect(r: Rect | null): string {
  return r ? `${num(r.x)},${num(r.y)} ${num(r.width)}x${num(r.height)}` : '-';
}

function vec(v: Vec2 | null): string {
  return v ? `${num(v[0])},${num(v[1])}` : '-';
}

/** The human listing: one header per comp, then one line per layer, indented by depth. */
export function formatLs(doc: AeirProject, rows: readonly LsRow[]): string {
  const out: string[] = [];
  let currentComp: string | null = null;
  const table: string[][] = [];
  const flushTable = (): void => {
    if (table.length === 0) return;
    const widths = (table[0] as string[]).map((_, c) => Math.max(...table.map((r) => (r[c] as string).length)));
    for (const r of table) out.push(r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c] as number))).join('  ').trimEnd());
    table.length = 0;
  };
  for (const row of rows) {
    if (row.comp !== currentComp) {
      flushTable();
      const comp = doc.comps.find((c) => c.id === row.comp) as Comp;
      if (out.length > 0) out.push('');
      out.push(`comp ${comp.name} (${comp.id}) ${comp.width}x${comp.height} ${comp.fps} fps ${comp.durationFrames} frames`);
      table.push(['#', 'path', 'kind', 'role', 'id', 'bounds (comp)', 'pos', 'pos (comp)', 'flags']);
      currentComp = row.comp;
    }
    const flags: string[] = [];
    if (row.helperOf) flags.push(`helper of ${row.helperOf}`);
    if (row.isMatte) flags.push('MATTE');
    if (row.matte) flags.push(`matte ${row.matte.type} from ${row.matte.source}`);
    if (row.flips.x) flags.push('flipX');
    if (row.flips.y) flags.push('flipY');
    if (row.keyed.length > 0) flags.push(`keyed ${row.keyed.length}`);
    if (!row.enabled) flags.push('hidden');
    if (row.locked) flags.push('locked');
    if (row.boundsNote) flags.push(`(${row.boundsNote})`);
    table.push([String(row.index), '  '.repeat(row.depth) + row.path, row.kind, row.role, row.id, rect(row.bounds), vec(row.position), vec(row.compPosition), flags.join(', ')]);
    const indent = '  '.repeat(row.depth + 2);
    for (const c of row.contents ?? []) table.push(['', `${indent}${'  '.repeat(c.depth)}${c.handle} ${c.name}`, c.kind, '', c.id, '', '', '', c.pointer]);
    for (const k of row.keys ?? []) {
      const detail = [`${k.keys} keys`, `frames ${num(k.from)}..${num(k.to)}`, `owner ${k.owner ?? 'unset'}`];
      if (k.authored) detail.push(`authored ${k.authored}`);
      if (k.baked) detail.push('baked');
      if (k.expression) detail.push('expression');
      table.push(['', `${indent}key ${k.pointer}`, '', '', '', '', '', '', detail.join(', ')]);
    }
  }
  flushTable();
  return out.join('\n');
}

export function runLs(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readJson(file, 'ls') as AeirProject;
  if (!doc || typeof doc !== 'object' || !Array.isArray((doc as { comps?: unknown }).comps)) {
    throw new CliError(CLI_CODES.inputUnreadable, `${file} is not an aeir document (no comps array); run aeb validate on it`);
  }
  const opts: LsOptions = { contents: flag(ctx, 'contents'), keys: flag(ctx, 'keys') };
  const comp = str(ctx, 'comp');
  if (comp !== undefined) opts.comp = comp;
  const layers = lsRows(doc, opts);
  return { items: [], payload: { layers }, text: formatLs(doc, layers), reportDir: path.dirname(file) };
}
