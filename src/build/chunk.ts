// The payload chunks (ARCHITECTURE.md section 6.3): `var AEB_DATA_NN = {...};` files of at most runtime.chunkBytes
// (256 KB) with no line over runtime.lineChars (2,000), every key quoted, every string through jsString, numbers finite.
//
// Chunk 00 is { aeir, buildId, aeTarget, pixelScale, meta, folders, footage, fonts, assets, presets, defs, ops } (ops in
// update bundles only; the first four are the BuildDoc header, so the chunks reassemble to exactly the BuildDoc).
// Chunks 01 and up are { comps: [...] } in order, and the runtime appends `comps` in chunk order. A comp is never split
// across chunks unless it alone exceeds the budget; then it is split by layer ranges and each continuation carries
// { id, layerFrom, layers } (the runtime concatenates by id and layerFrom). When the `defs` table does not fit in chunk
// 00 the remainder spills into chunks of the form { defs: {...} } placed before the first comp chunk (an extension of
// 6.3 the runtime must honor: merge `defs` from every chunk before building). A single layer larger than the budget gets
// a chunk of its own above the budget; buildAe reports CHUNK_OVERSIZE for it (the ES3 gate's hard limit is 1 MB).
// The layer is the smallest unit: the runtime reassembles comps by layer range and has no way to join a property's keys
// across chunks, so a key set is never split, however dense. 200 layers of 300 spring keys hold (src/build/motion.test.ts).
import vm from 'node:vm';
import type { BezierPath, BuildDoc, Comp, UpdateOp } from '../ir/types.ts';
import { exactValue, literalLines, memberLines, RawElements, RawMembers, varStatement } from './escape.ts';
import { bundleName } from './slug.ts';

export const DEFAULT_CHUNK_BYTES = 262144;
export const DEFAULT_LINE_CHARS = 2000;

export interface ChunkOptions {
  name?: string; // the bundle <name>; default bundleName(build.meta.name)
  chunkBytes?: number; // default runtime.chunkBytes (262144)
  lineChars?: number; // default runtime.lineChars (2000)
}

export interface ChunkFile {
  file: string;
  text: string;
}

interface Piece {
  lines: string[];
  size: number;
}

function piece(lines: string[]): Piece {
  return { lines, size: lines.join('\n').length };
}

export function chunkFileName(name: string, n: number): string {
  return `${name}.data.${String(n).padStart(2, '0')}.jsx`;
}

export function chunkVarName(n: number): string {
  return `AEB_DATA_${String(n).padStart(2, '0')}`;
}

// Per-piece slack: the writer adds a newline before each spliced piece and a ',' after it, and either may need a line of
// its own when the piece's last line is full.
const SLACK = 4;

/** Split a BuildDoc into payload chunk files. Deterministic: the same BuildDoc gives the same bytes. */
export function chunk(build: BuildDoc, opts: ChunkOptions = {}): ChunkFile[] {
  const name = opts.name ?? bundleName(build.meta.name);
  const budget = opts.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  const width = opts.lineChars ?? DEFAULT_LINE_CHARS;
  if (!Number.isInteger(budget) || budget < 1024) throw new RangeError(`chunkBytes must be an integer >= 1024, got ${budget}`);
  const w = { lineChars: width };
  const texts: string[] = [];
  const emit = (value: unknown): string => varStatement(chunkVarName(texts.length), value, w);

  // ---- chunk 00 and the defs spill
  const head: Record<string, unknown> = {
    aeir: build.aeir,
    buildId: build.buildId,
    aeTarget: build.aeTarget,
    pixelScale: build.pixelScale,
    meta: build.meta,
    folders: build.folders,
    footage: build.footage,
    fonts: build.fonts,
    assets: build.assets,
    presets: build.presets,
  };
  const defMembers = Object.keys(build.defs).map((k) => piece(memberLines(k, build.defs[k] as BezierPath, w)));
  const with00 = (members: Piece[]): string => emit({ ...head, defs: new RawMembers(members.map((m) => m.lines)), ops: build.ops });
  let taken = defMembers.length;
  let text00 = with00(defMembers);
  if (text00.length > budget) {
    // keep as many defs as fit; the base (empty defs) always goes into chunk 00 even when oversize
    const base = with00([]).length;
    let size = base;
    taken = 0;
    while (taken < defMembers.length && size + (defMembers[taken] as Piece).size + SLACK <= budget) {
      size += (defMembers[taken] as Piece).size + SLACK;
      taken++;
    }
    text00 = with00(defMembers.slice(0, taken));
    while (taken > 0 && text00.length > budget) text00 = with00(defMembers.slice(0, --taken));
  }
  texts.push(text00);
  const overhead = (key: string): number => emit({ [key]: new RawMembers([]) }).length;
  let rest = defMembers.slice(taken);
  while (rest.length) {
    const room = overhead('defs');
    let size = room;
    let n = 0;
    while (n < rest.length && (n === 0 || size + (rest[n] as Piece).size + SLACK <= budget)) {
      size += (rest[n] as Piece).size + SLACK;
      n++;
    }
    let text = emit({ defs: new RawMembers(rest.slice(0, n).map((m) => m.lines)) });
    while (n > 1 && text.length > budget) text = emit({ defs: new RawMembers(rest.slice(0, --n).map((m) => m.lines)) });
    texts.push(text);
    rest = rest.slice(n);
  }

  // ---- comp chunks
  const compsOverhead = emit({ comps: new RawElements([]) }).length;
  const avail = budget - compsOverhead;
  let cur: Piece[] = [];
  let curSize = 0;
  const close = (): void => {
    if (!cur.length) return;
    let pieces = cur;
    let text = emit({ comps: new RawElements(pieces.map((p) => p.lines)) });
    // the slack estimate is conservative; if it was not, move trailing pieces on
    const carry: Piece[] = [];
    while (pieces.length > 1 && text.length > budget) {
      carry.unshift(pieces[pieces.length - 1] as Piece);
      pieces = pieces.slice(0, -1);
      text = emit({ comps: new RawElements(pieces.map((p) => p.lines)) });
    }
    texts.push(text);
    cur = [];
    curSize = 0;
    for (const p of carry) add(p);
  };
  const add = (p: Piece): void => {
    if (cur.length && curSize + p.size + SLACK > avail) close();
    cur.push(p);
    curSize += p.size + SLACK;
  };
  for (const comp of build.comps) {
    const whole = piece(literalLines(comp, w));
    if (whole.size + SLACK <= avail) {
      add(whole);
      continue;
    }
    for (const part of splitComp(comp, avail, w)) add(part);
  }
  close();
  return texts.map((text, n) => ({ file: chunkFileName(name, n), text }));
}

// A comp too large for one chunk, split by layer ranges: the first part is the comp with layers [0, a), each next part
// { id, layerFrom, layers } (section 6.3). Every part holds at least one layer.
/**
 * An update bundle's chunks (P3-12): chunk 00 is the merged document's build header with `defs` empty, since every addLayer op carries the paths it
 * names, and as many ops as fit; chunks 01 and up are { ops: [...] } in order, and the runtime appends `ops` in chunk order, so a large update never
 * refuses where a fresh build would not. An op is never split: one larger than the budget gets a chunk of its own, as a layer does.
 */
export function chunkOps(build: BuildDoc, ops: readonly UpdateOp[], opts: ChunkOptions = {}): ChunkFile[] {
  const name = opts.name ?? bundleName(build.meta.name);
  const budget = opts.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  const width = opts.lineChars ?? DEFAULT_LINE_CHARS;
  if (!Number.isInteger(budget) || budget < 1024) throw new RangeError(`chunkBytes must be an integer >= 1024, got ${budget}`);
  const w = { lineChars: width };
  const texts: string[] = [];
  const emit = (value: unknown): string => varStatement(chunkVarName(texts.length), value, w);
  const head: Record<string, unknown> = {
    aeir: build.aeir,
    buildId: build.buildId,
    aeTarget: build.aeTarget,
    pixelScale: build.pixelScale,
    meta: build.meta,
    folders: build.folders,
    footage: build.footage,
    fonts: build.fonts,
    assets: build.assets,
    presets: build.presets,
    defs: {},
  };
  const pieces = ops.map((op) => piece(literalLines(op, w)));
  // pack from `from` while the chunk stays inside the budget, one op at least where the chunk would hold none: the slack estimate is conservative,
  // and a chunk that came out over it gives its last ops back
  const pack = (from: number, wrap: (taken: Piece[]) => string, atLeastOne: boolean): { text: string; to: number } => {
    let to = from;
    let size = wrap([]).length;
    while (to < pieces.length && ((atLeastOne && to === from) || size + (pieces[to] as Piece).size + SLACK <= budget)) {
      size += (pieces[to] as Piece).size + SLACK;
      to++;
    }
    let text = wrap(pieces.slice(from, to));
    while (to > from + (atLeastOne ? 1 : 0) && text.length > budget) text = wrap(pieces.slice(from, --to));
    return { text, to };
  };
  const first = pack(0, (taken) => emit({ ...head, ops: new RawElements(taken.map((p) => p.lines)) }), false);
  texts.push(first.text);
  let at = first.to;
  while (at < pieces.length) {
    const next = pack(at, (taken) => emit({ ops: new RawElements(taken.map((p) => p.lines)) }), true);
    texts.push(next.text);
    at = next.to;
  }
  return texts.map((text, n) => ({ file: chunkFileName(name, n), text }));
}

/** The Node model of the runtime's assembly of an update's chunks: chunk 00's header, and `ops` in chunk order. Used by tests and the fake AE. */
export function unchunkOps(chunks: readonly (string | ChunkFile)[]): { header: Record<string, unknown>; ops: UpdateOp[] } {
  let header: Record<string, unknown> | null = null;
  const ops: UpdateOp[] = [];
  chunks.forEach((c, n) => {
    const text = typeof c === 'string' ? c : c.text;
    const ctx = vm.createContext({});
    new vm.Script(text, { filename: typeof c === 'string' ? `chunk-${n}` : c.file }).runInContext(ctx, { timeout: 600_000 });
    const data = (ctx as Record<string, unknown>)[chunkVarName(n)] as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') throw new Error(`unchunkOps: chunk ${n} does not declare ${chunkVarName(n)}`);
    const plain = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
    restoreExactNumbers(plain);
    if (n === 0) header = plain;
    ops.push(...((plain['ops'] as UpdateOp[] | undefined) ?? []));
  });
  if (header === null) throw new Error('unchunkOps: no chunks');
  const out = header as Record<string, unknown>;
  delete out['ops'];
  return { header: out, ops };
}

function splitComp(comp: Comp, avail: number, w: { lineChars: number }): Piece[] {
  const { layers, ...header } = comp;
  const layerPieces = layers.map((l) => piece(literalLines(l, w)));
  const parts: Piece[] = [];
  let i = 0;
  let first = true;
  while (i < layerPieces.length || first) {
    const make = (from: number, to: number): Piece => {
      const raw = new RawElements(layerPieces.slice(from, to).map((p) => p.lines));
      return piece(literalLines(first ? { ...header, layers: raw } : { id: comp.id, layerFrom: from, layers: raw }, w));
    };
    const base = make(i, i).size;
    let size = base;
    let j = i;
    while (j < layerPieces.length && (j === i || size + (layerPieces[j] as Piece).size + SLACK <= avail)) {
      size += (layerPieces[j] as Piece).size + SLACK;
      j++;
    }
    parts.push(make(i, j));
    i = j;
    first = false;
  }
  return parts;
}

/** An ease's speed or influence written as [m, k] (escape.ts) back to its number, as AEB.dataNumber does. Iterative: a document can nest deep. */
function restoreExactNumbers(root: unknown): void {
  const stack: unknown[] = [root];
  while (stack.length) {
    const v = stack.pop();
    if (v === null || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    if (!Array.isArray(o)) {
      for (const field of ['speed', 'influence']) {
        const x = o[field];
        if (Array.isArray(x)) o[field] = exactValue(x as [number, number]);
      }
    }
    for (const child of Object.values(o)) stack.push(child);
  }
}

/**
 * The Node model of the runtime's assembly (section 6.3): evaluate each chunk in a fresh context, take chunk 00's header,
 * merge `defs` from every chunk, append `comps` in chunk order and concatenate continuations by id and layerFrom.
 * Used by tests and the fake AE; never by the bundle.
 */
export function unchunk(chunks: readonly (string | ChunkFile)[]): BuildDoc {
  let doc: Record<string, unknown> | null = null;
  const defs: Record<string, BezierPath> = {};
  const comps: Comp[] = [];
  chunks.forEach((c, n) => {
    const text = typeof c === 'string' ? c : c.text;
    const ctx = vm.createContext({});
    new vm.Script(text, { filename: typeof c === 'string' ? `chunk-${n}` : c.file }).runInContext(ctx, { timeout: 600_000 }); // a hang guard on data, and only the tests call this
    const data = (ctx as Record<string, unknown>)[chunkVarName(n)] as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') throw new Error(`unchunk: chunk ${n} does not declare ${chunkVarName(n)}`);
    const plain = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
    restoreExactNumbers(plain);
    if (n === 0) {
      doc = plain;
    }
    if (plain['defs']) Object.assign(defs, plain['defs']);
    for (const comp of (plain['comps'] as (Comp & { layerFrom?: number })[] | undefined) ?? []) {
      if (comp.layerFrom === undefined) {
        comps.push(comp);
        continue;
      }
      const target = comps.find((x) => x.id === comp.id);
      if (!target) throw new Error(`unchunk: continuation of unknown comp ${comp.id}`);
      if (target.layers.length !== comp.layerFrom) throw new Error(`unchunk: comp ${comp.id} continuation at ${comp.layerFrom} but ${target.layers.length} layers so far`);
      target.layers.push(...comp.layers);
    }
  });
  if (!doc) throw new Error('unchunk: no chunks');
  const out = doc as Record<string, unknown>;
  out['defs'] = defs;
  out['comps'] = comps;
  return out as unknown as BuildDoc;
}
