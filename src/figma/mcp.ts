// The MCP dump protocol driver (ARCHITECTURE.md sections 5.1 path A and 9.2): the paste text for the Figma MCP
// use_figma tool, and a stateless state machine over a dump directory.
//
//   mcpScript(args)        the full paste text: one `var AEB_ARGS = {...};` line plus src/figma/extract.plugin.js
//   nextStep(dir)          what to paste next (a nodes op per pending top-level child or split child, then an
//                          image op per hash not yet saved or cached), or { op: 'complete' }
//   recordReply(dir, json) validates one reply against dump.schema.json and saves it under its protocol name
//                          (plan.json, nodes-<k>.json, image-<hash>.json); refuses a reply from another plan
//                          or a changed file with MCP_DUMP_STALE and anything else with MCP_DUMP_UNKNOWN
//
// The directory is the only state: Claude may also save replies by hand under the same names, and nextStep
// re-reads and re-validates everything on every call.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import schema from './dump.schema.json' with { type: 'json' };
import type { AebImage, AebNodes, AebPlan, AebSplit, AebSvg, ReportItem } from '../ir/types.ts';
import { shellArg } from '../shared/shell.ts';
import { isSafeName, safeChild } from './safe-path.ts';

export const EXTRACTOR_ID = 'aeb-extract 2.0';
/** The use_figma `code` argument is capped at 50,000 characters; warn from 40,000. */
export const SCRIPT_LIMIT = 50000;
export const SCRIPT_WARN = 40000;
// Under the CJS bundle (dist/aeb.cjs) esbuild leaves import.meta empty, so the default falls back to __dirname (the bundle's
// folder; the CLI passes the committed src/figma/extract.plugin.js explicitly there) instead of throwing at load.
const HERE: string = typeof import.meta.dirname === 'string' ? import.meta.dirname : typeof __dirname === 'string' ? __dirname : '.';
export const SCRIPT_PATH = path.join(HERE, 'extract.plugin.js');

/** Largest reply text a nodes op returns before splitting (the measured use_figma reply cap is about 48,000 bytes). */
export const MCP_MAX_CHARS = 40000;
/** Largest image a single image op returns; base64 grows it by 4/3, so 34,000 bytes stay under the reply cap. */
export const MCP_IMAGE_MAX_BYTES = 34000;
/** The measured use_figma reply cap (bytes). */
export const MCP_REPLY_CAP = 48000;

/** The banner object (section 9.2). */
export interface AebArgs {
  op: 'plan' | 'nodes' | 'image' | 'svg';
  fileKey: string;
  roots: string[];
  ids: string[];
  hash: string;
  planHash: string;
  maxChars: number;
  imageMaxBytes: number;
  rasterIds: string[];
  rasterScale: number;
  includeHidden: boolean;
  measureText: boolean;
  variables: boolean;
  extractor: string;
}

export const DEFAULT_ARGS: Omit<AebArgs, 'op' | 'fileKey'> = {
  roots: [],
  ids: [],
  hash: '',
  planHash: '',
  // Measured on the Phase 1 capture (docs/dev-notes/phase1-capture-notes.md): use_figma returns at most about
  // 48,000 bytes per reply and an over-limit call fails outright, so these stay under that cap with margin.
  maxChars: MCP_MAX_CHARS,
  imageMaxBytes: MCP_IMAGE_MAX_BYTES,
  rasterIds: [],
  rasterScale: 2,
  includeHidden: true,
  measureText: true,
  variables: false,
  extractor: EXTRACTOR_ID,
};

export type McpErrorCode = 'MCP_DUMP_STALE' | 'MCP_DUMP_UNKNOWN' | 'MCP_DUMP_INCOMPLETE' | 'MCP_SCRIPT_TOO_LONG';

export class McpError extends Error {
  code: 'MCP_DUMP_STALE' | 'MCP_DUMP_UNKNOWN' | 'MCP_DUMP_INCOMPLETE' | 'MCP_SCRIPT_TOO_LONG';
  data?: unknown;
  constructor(code: McpErrorCode, message: string, data?: unknown) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

// ------------------------------------------------------------------------------------------------ paste text

/** ASCII JSON: every code point above 0x7E as \uXXXX, so the banner survives any paste path. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

const ARG_ORDER: (keyof AebArgs)[] = ['op', 'fileKey', 'roots', 'ids', 'hash', 'planHash', 'maxChars', 'imageMaxBytes', 'rasterIds', 'rasterScale', 'includeHidden', 'measureText', 'variables', 'extractor'];

/** The one banner line, keys in the section 9.2 order. */
export function bannerLine(args: AebArgs): string {
  const ordered: Record<string, unknown> = {};
  for (const k of ARG_ORDER) ordered[k] = args[k];
  return `var AEB_ARGS = ${asciiJson(ordered)};`;
}

/** The committed extractor without its two leading comment lines. */
export function extractorText(scriptPath: string = SCRIPT_PATH): string {
  if (!existsSync(scriptPath)) {
    throw new McpError('MCP_DUMP_INCOMPLETE', `${scriptPath} does not exist: run node scripts/build-extract.mjs`);
  }
  return readFileSync(scriptPath, 'utf8').replace(/^(\/\/[^\n]*\n)+/, '').replace(/\s+$/, '');
}

/** The full paste text for use_figma: the banner line, then the script. Refuses text over the 50,000-character cap. */
export function mcpScript(args: AebArgs, opts: { scriptPath?: string } = {}): string {
  const text = `${bannerLine(args)}\n${extractorText(opts.scriptPath)}\n`;
  if (text.length > SCRIPT_LIMIT) {
    throw new McpError(
      'MCP_SCRIPT_TOO_LONG',
      `the paste text is ${text.length} characters, over the use_figma limit of ${SCRIPT_LIMIT}; pass fewer roots or raster ids per call`,
      { chars: text.length },
    );
  }
  return text;
}

// ------------------------------------------------------------------------------------------------ validation

let compiled: ValidateFunction | null = null;

/** Problems of one reply against src/figma/dump.schema.json, one line per ajv error; empty when it conforms. */
export function validateDump(value: unknown): string[] {
  if (!compiled) compiled = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true }).compile(schema);
  if (compiled(value)) return [];
  const errors = compiled.errors ?? [];
  // the four branches of the AebDump union each report; keep the errors of the branch whose op matches
  const op = value && typeof value === 'object' ? (value as { op?: unknown }).op : undefined;
  const isSplit = value && typeof value === 'object' && 'split' in value;
  const branch = op === 'plan' ? 'AebPlan' : op === 'image' ? 'AebImage' : op === 'nodes' ? (isSplit ? 'AebSplit' : 'AebNodes') : '';
  const picked = branch ? errors.filter((e) => e.schemaPath.includes(`/${branch}/`) || e.schemaPath.startsWith(`#/$defs/${branch}`)) : errors;
  return (picked.length ? picked : errors).slice(0, 50).map((e) => {
    const where = e.instancePath === '' ? '/' : e.instancePath;
    if (e.keyword === 'additionalProperties') return `${where}: unexpected property "${(e.params as { additionalProperty?: string }).additionalProperty ?? '?'}"`;
    return `${where}: ${e.message ?? e.keyword}`;
  });
}

// ------------------------------------------------------------------------------------------------ the directory

type Reply = AebPlan | AebNodes | AebSplit | AebImage | AebSvg;

export interface DumpState {
  dir: string;
  plan: AebPlan | null;
  /** nodes-<k>.json in k order (split replies included). */
  nodes: { k: number; file: string; reply: AebNodes | AebSplit }[];
  images: Map<string, { file: string; reply: AebImage }>;
  /** node id -> its svg reply (the --fallback svg op) */
  svgs: Map<string, { file: string; reply: AebSvg }>;
}

/** Node types the importer builds from a dump; any other type is a candidate for the --fallback svg op. */
export const BUILDABLE_TYPES = new Set(['FRAME', 'GROUP', 'TRANSFORM_GROUP', 'SLICE', 'RECTANGLE', 'LINE', 'ELLIPSE', 'POLYGON', 'REGULAR_POLYGON', 'STAR', 'VECTOR', 'TEXT', 'TEXT_PATH', 'COMPONENT_SET', 'COMPONENT', 'INSTANCE', 'SLOT', 'BOOLEAN_OPERATION', 'SECTION', 'PAGE']);

/** A node id as a file name part (':' and ';' are not safe on every file system). */
export function svgFileStem(id: string): string {
  return `svg-${id.replace(/:/g, '-').replace(/;/g, '_')}`;
}

function parseReply(text: string, file: string): unknown {
  try {
    return JSON.parse(text.replace(/^﻿/, '').trim());
  } catch (e) {
    throw new McpError('MCP_DUMP_UNKNOWN', `${file} is not JSON (${(e as Error).message}); save the use_figma reply verbatim`, { file });
  }
}

function checked(value: unknown, file: string): Reply {
  const problems = validateDump(value);
  if (problems.length) {
    throw new McpError('MCP_DUMP_UNKNOWN', `${file} is not an aebridge dump reply: ${problems.slice(0, 3).join('; ')}`, { file, problems });
  }
  return value as Reply;
}

function isSplit(r: AebNodes | AebSplit): r is AebSplit {
  return 'split' in r;
}

function staleWarning(r: Reply): string | undefined {
  return r.warnings.find((w) => w === 'MCP_DUMP_STALE' || w.startsWith('MCP_DUMP_STALE '));
}

/** Refuses a reply that belongs to another plan, another file, another extractor build or a changed file. */
function assertSamePlan(plan: AebPlan, r: Reply, file: string): void {
  const stale = staleWarning(r);
  const why = stale
    ? `the extractor saw the file change (${stale})`
    : r.planHash !== plan.planHash
      ? `planHash ${r.planHash} differs from the plan's ${plan.planHash}`
      : r.fileKey !== plan.fileKey
        ? `fileKey ${r.fileKey} differs from the plan's ${plan.fileKey}`
        : r.extractor !== plan.extractor
          ? `extractor ${r.extractor} differs from the plan's ${plan.extractor}`
          : '';
  if (why) throw new McpError('MCP_DUMP_STALE', `${file}: ${why}; start again from the plan op in a new directory`, { file });
}

/** Reads and validates every reply in the directory; throws MCP_DUMP_UNKNOWN or MCP_DUMP_STALE naming the file. */
export function readDump(dir: string): DumpState {
  const state: DumpState = { dir, plan: null, nodes: [], images: new Map(), svgs: new Map() };
  if (!existsSync(dir)) return state;
  const names = readdirSync(dir);
  if (names.includes('plan.json')) {
    const file = path.join(dir, 'plan.json');
    const r = checked(parseReply(readFileSync(file, 'utf8'), file), file);
    if (r.op !== 'plan') throw new McpError('MCP_DUMP_UNKNOWN', `${file} holds a ${r.op} reply, not the plan`, { file });
    state.plan = r;
  }
  for (const name of names) {
    const nm = /^nodes-(\d+)\.json$/.exec(name);
    const im = /^image-(.+)\.json$/.exec(name);
    const sm = /^svg-(.+)\.json$/.exec(name);
    if (!nm && !im && !sm) continue;
    const file = path.join(dir, name);
    const r = checked(parseReply(readFileSync(file, 'utf8'), file), file);
    if (!state.plan) throw new McpError('MCP_DUMP_INCOMPLETE', `${file} exists but ${path.join(dir, 'plan.json')} does not; save the plan reply first`, { file });
    assertSamePlan(state.plan, r, file);
    if (nm) {
      if (r.op !== 'nodes') throw new McpError('MCP_DUMP_UNKNOWN', `${file} holds a ${r.op} reply, not a nodes reply`, { file });
      state.nodes.push({ k: Number(nm[1]), file, reply: r });
    } else if (im) {
      if (r.op !== 'image' || r.hash !== im[1]) throw new McpError('MCP_DUMP_UNKNOWN', `${file} does not hold the image reply for hash ${im[1]}`, { file });
      state.images.set(r.hash, { file, reply: r });
    } else if (sm) {
      if (r.op !== 'svg') throw new McpError('MCP_DUMP_UNKNOWN', `${file} holds a ${r.op} reply, not an svg reply`, { file });
      for (const s of r.svgs) state.svgs.set(s.id, { file, reply: r });
    }
  }
  state.nodes.sort((a, b) => a.k - b.k);
  return state;
}

export interface Coverage {
  /** Ids to request, in order, none requested yet. */
  pending: string[];
  /** Ids a nodes reply returned. */
  covered: string[];
  /** Leaves that alone exceeded maxChars (split [[id]]) or were not found: lost, reported by normalize. */
  lost: string[];
  /** Image hashes still needed: in the plan or referenced by a saved node, with no image reply and no cached file. */
  images: string[];
  /** Hashes in node fills that are not plain hashes: never requested, never a file name (FIGMA_UNSAFE_NAME). */
  unsafe?: string[];
  /** Saved nodes of a type the importer cannot build (the --fallback svg candidates), with no svg reply yet. */
  svgs: string[];
}

function imageHashesIn(v: unknown, into: Set<string>, depth = 0): void {
  if (!v || typeof v !== 'object' || depth > 12) return;
  if (Array.isArray(v)) {
    for (const x of v) imageHashesIn(x, into, depth + 1);
    return;
  }
  const o = v as Record<string, unknown>;
  if (o.type === 'IMAGE' && typeof o.imageHash === 'string' && o.imageHash) into.add(o.imageHash);
  for (const k of Object.keys(o)) if (k !== 'vectorNetwork' || depth < 2) imageHashesIn(o[k], into, depth + 1);
}

function cached(cacheDir: string | null, hash: string): boolean {
  if (!cacheDir || !existsSync(cacheDir)) return false;
  return readdirSync(cacheDir).some((f) => f.startsWith(hash + '.'));
}

/** `.aeb/cache/figma/<fileKey>/images/` for a dump directory `.aeb/cache/figma/<fileKey>/mcp/<timestamp>/`, else null. */
export function defaultImageCache(dir: string): string | null {
  const abs = path.resolve(dir);
  return path.basename(path.dirname(abs)) === 'mcp' ? path.join(abs, '..', '..', 'images') : null;
}

export function coverage(state: DumpState, imageCacheDir: string | null = defaultImageCache(state.dir)): Coverage {
  const plan = state.plan;
  if (!plan) return { pending: [], covered: [], lost: [], images: [], svgs: [] };
  const order: string[] = [];
  const add = (id: string): void => {
    if (!order.includes(id)) order.push(id);
  };
  for (const root of plan.roots) {
    if (root.topLevel.length) for (const t of root.topLevel) add(t.id);
    else add(root.id);
  }
  const covered = new Set<string>();
  const unbuildable: string[] = [];
  const lost = new Set<string>();
  const splitParents = new Set<string>();
  const hashes = new Set<string>(plan.imageHashes);
  for (const { reply } of state.nodes) {
    if (isSplit(reply)) {
      reply.split.forEach((kids, i) => {
        const id = reply.ids[i] as string;
        if (kids.length === 0) lost.add(id);
        else if (kids.length === 1 && kids[0] === id) {
          // a leaf: lost when it was requested alone, otherwise it is requested alone next
          if (reply.ids.length === 1) lost.add(id);
          else add(id);
        } else {
          splitParents.add(id);
          kids.forEach(add);
        }
      });
    } else {
      for (const w of reply.warnings) {
        const m = /^MCP_NODE_MISSING (\S+)/.exec(w);
        if (m && reply.ids.includes(m[1] as string)) lost.add(m[1] as string);
      }
      reply.ids.forEach((id) => lost.has(id) || covered.add(id));
      for (const n of reply.nodes) {
        covered.add(n.id);
        if (!BUILDABLE_TYPES.has(n.type) && !unbuildable.includes(n.id)) unbuildable.push(n.id);
        imageHashesIn(n.fills, hashes);
        imageHashesIn(n.strokes, hashes);
        if (n.text) imageHashesIn(n.text.segments, hashes);
      }
    }
  }
  const pending = order.filter((id) => !covered.has(id) && !lost.has(id) && !splitParents.has(id));
  // a hash found in a node's fills is a free string from the dump: one that is not a plain hash never becomes a file name
  // or a request (FIGMA_UNSAFE_NAME, listed in `unsafe`)
  const unsafe = [...hashes].filter((h) => !isSafeName(h));
  const images = [...hashes].filter((h) => isSafeName(h) && !state.images.has(h) && !cached(imageCacheDir, h));
  const svgs = unbuildable.filter((id) => !state.svgs.has(id));
  return { pending, covered: [...covered], lost: [...lost], images, svgs, ...(unsafe.length ? { unsafe } : {}) };
}

// ------------------------------------------------------------------------------------------------ next step

export interface NextOptions {
  scriptPath?: string;
  /** Hashes with a file here are not requested again; default from the dump directory's location, null for none. */
  imageCacheDir?: string | null;
  /** AEB_ARGS.variables for the nodes ops (plan.json does not record it). */
  variables?: boolean;
  /** Without plan.json: the banner fields of the plan op (fileKey and roots at least). */
  plan?: Partial<AebArgs> & { fileKey: string; roots: string[] };
  /** --fallback svg: after the nodes and images, one svg op per saved node of a type the importer cannot build. */
  svgFallback?: boolean;
}

interface StepBase {
  args: AebArgs;
  /** Where to save the reply, verbatim. */
  save: string;
  /** The paste text for use_figma (banner line plus script) and its length. */
  text: string;
  chars: number;
  /** Still to request after this step's call: pending node ids and image hashes (this step's included). */
  remaining: { nodes: string[]; images: string[]; svgs?: string[]; unsafe?: string[] };
}

export type McpStep =
  | (StepBase & { op: 'plan' })
  | (StepBase & { op: 'nodes'; ids: string[] })
  | (StepBase & { op: 'image'; hash: string })
  | (StepBase & { op: 'svg'; ids: string[] })
  | { op: 'complete'; lost: string[]; remaining: { nodes: string[]; images: string[]; svgs?: string[]; unsafe?: string[] } };

function nextNodesFile(state: DumpState): string {
  const k = state.nodes.reduce((m, n) => Math.max(m, n.k), 0) + 1;
  return path.join(state.dir, `nodes-${k}.json`);
}

function planArgs(plan: AebPlan, variables: boolean): Omit<AebArgs, 'op'> {
  return {
    fileKey: plan.fileKey,
    roots: plan.roots.map((r) => r.id),
    ids: [],
    hash: '',
    planHash: plan.planHash,
    maxChars: plan.args.maxChars,
    imageMaxBytes: plan.args.imageMaxBytes,
    rasterIds: plan.args.rasterIds,
    rasterScale: plan.args.rasterScale,
    includeHidden: plan.args.includeHidden,
    measureText: plan.args.measureText,
    variables,
    extractor: plan.extractor,
  };
}

/** What to paste next, or complete. Throws MCP_DUMP_INCOMPLETE without a plan (and no opts.plan), MCP_DUMP_STALE or MCP_DUMP_UNKNOWN on a bad file. */
export function nextStep(dir: string, opts: NextOptions = {}): McpStep {
  const state = readDump(dir);
  const cacheDir = opts.imageCacheDir === undefined ? defaultImageCache(dir) : opts.imageCacheDir;
  if (!state.plan) {
    if (!opts.plan || !opts.plan.fileKey || !opts.plan.roots.length) {
      throw new McpError('MCP_DUMP_INCOMPLETE', `no plan.json in ${dir}: start with the plan op (aeb figma mcp ${shellArg(dir)} --op plan --file-key <key> --roots <ids>)`);
    }
    const args: AebArgs = { ...DEFAULT_ARGS, ...opts.plan, op: 'plan', ids: [], hash: '', planHash: '', extractor: EXTRACTOR_ID };
    const text = mcpScript(args, opts);
    return { op: 'plan', args, save: path.join(dir, 'plan.json'), text, chars: text.length, remaining: { nodes: [], images: [] } };
  }
  const cov = coverage(state, cacheDir);
  const remaining = { nodes: cov.pending, images: cov.images, ...(cov.unsafe ? { unsafe: cov.unsafe } : {}) };
  const shared = planArgs(state.plan, opts.variables === true);
  const id = cov.pending[0];
  if (id !== undefined) {
    const args: AebArgs = { ...shared, op: 'nodes', ids: [id] };
    const text = mcpScript(args, opts);
    return { op: 'nodes', ids: [id], args, save: nextNodesFile(state), text, chars: text.length, remaining };
  }
  const hash = cov.images[0];
  if (hash !== undefined) {
    const args: AebArgs = { ...shared, op: 'image', hash };
    const text = mcpScript(args, opts);
    return { op: 'image', hash, args, save: safeChild(dir, `image-${hash}`, '.json'), text, chars: text.length, remaining };
  }
  const svgId = opts.svgFallback ? cov.svgs[0] : undefined;
  if (svgId !== undefined) {
    const args: AebArgs = { ...shared, op: 'svg', ids: [svgId] };
    const text = mcpScript(args, opts);
    return { op: 'svg', ids: [svgId], args, save: safeChild(dir, svgFileStem(svgId), '.json'), text, chars: text.length, remaining: { ...remaining, svgs: cov.svgs } };
  }
  return { op: 'complete', lost: cov.lost, remaining };
}

// ------------------------------------------------------------------------------------------------ record

export interface RecordResult {
  saved: string;
  kind: 'plan' | 'nodes' | 'split' | 'image' | 'svg';
  /** True when an identical reply was already saved (nothing written). */
  duplicate: boolean;
  /** The decoded image file written into the image cache, when there is one. */
  cachedImage?: string;
  items: ReportItem[];
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/octet-stream': 'bin' };

function writeIfChanged(file: string, text: string): boolean {
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return false;
  writeFileSync(file, text);
  return true;
}

/**
 * Validates one use_figma reply (the JSON text or the parsed value) and saves it under its protocol name in
 * `dir`. A nodes reply for ids already saved replaces that file; any other nodes reply takes the next k.
 */
export function recordReply(dir: string, reply: unknown, opts: { imageCacheDir?: string | null } = {}): RecordResult {
  const value = typeof reply === 'string' ? parseReply(reply, '<reply>') : reply;
  const r = checked(value, '<reply>');
  const text = typeof reply === 'string' ? reply.replace(/^﻿/, '').trim() + '\n' : JSON.stringify(value) + '\n';
  mkdirSync(dir, { recursive: true });
  const state = readDump(dir);
  const items: ReportItem[] = [];
  if (r.op === 'plan') {
    const file = path.join(dir, 'plan.json');
    if (state.plan && state.plan.planHash !== r.planHash) {
      throw new McpError('MCP_DUMP_STALE', `${dir} already holds a plan with planHash ${state.plan.planHash} (this one is ${r.planHash}); save a new plan in a new directory`, { file });
    }
    if (state.plan && (state.nodes.length || state.images.size) && JSON.stringify(state.plan) !== JSON.stringify(r)) {
      throw new McpError('MCP_DUMP_STALE', `${dir} already holds replies for a plan with different arguments; save a new plan in a new directory`, { file });
    }
    return { saved: file, kind: 'plan', duplicate: !writeIfChanged(file, text), items };
  }
  if (!state.plan) throw new McpError('MCP_DUMP_INCOMPLETE', `no plan.json in ${dir}: save the plan reply before any ${r.op} reply`);
  assertSamePlan(state.plan, r, '<reply>');
  if (r.op === 'svg') {
    const first = r.ids[0];
    if (typeof first !== 'string' || !/^I?\d+:\d+(;\d+:\d+)*$/.test(first)) throw new McpError('MCP_DUMP_UNKNOWN', `the svg reply names node ${JSON.stringify(first)}, which is not a Figma node id`);
    const file = safeChild(dir, svgFileStem(first), '.json');
    const duplicate = !writeIfChanged(file, text);
    for (const s of r.svgs) {
      if (s.omitted) items.push({ level: 'warn', code: 'SVG_IMPORT_FALLBACK', stage: 'fetch', message: `node ${s.id}: the SVG export was ${s.omitted === 'size' ? `${s.chars} characters, over maxChars` : s.omitted === 'missing' ? 'not possible (no such node)' : `refused (${s.error ?? 'error'})`}; the node stays unbuilt`, data: { id: s.id, omitted: s.omitted } });
    }
    return { saved: file, kind: 'svg', duplicate, items };
  }
  if (r.op === 'image') {
    // the hash becomes a file name: one safe segment only (section 15, replies are untrusted)
    if (!isSafeName(r.hash)) throw new McpError('MCP_DUMP_UNKNOWN', `the image reply's hash ${JSON.stringify(r.hash)} is not a plain image hash (letters, digits, '-' and '_' only); refusing to save it`);
    const file = safeChild(dir, `image-${r.hash}`, '.json');
    const duplicate = !writeIfChanged(file, text);
    const out: RecordResult = { saved: file, kind: 'image', duplicate, items };
    if (r.omitted) {
      items.push({
        level: 'warn',
        code: 'MCP_IMAGE_OMITTED',
        stage: 'fetch',
        message: `image ${r.hash} was omitted (${r.omitted}${r.omitted === 'size' ? `, ${r.bytes} bytes` : ''}); fetch it with the MCP download_assets tool or REST`,
        data: { hash: r.hash, omitted: r.omitted, bytes: r.bytes },
      });
    } else if (r.base64) {
      const cacheDir = opts.imageCacheDir === undefined ? defaultImageCache(dir) : opts.imageCacheDir;
      if (cacheDir) {
        mkdirSync(cacheDir, { recursive: true });
        const img = safeChild(cacheDir, r.hash, `.${EXT[r.mime] ?? 'bin'}`);
        if (!existsSync(img)) writeFileSync(img, Buffer.from(r.base64, 'base64'));
        out.cachedImage = img;
      }
    }
    return out;
  }
  const same = state.nodes.find((n) => JSON.stringify(n.reply.ids) === JSON.stringify(r.ids));
  const file = same ? same.file : nextNodesFile(state);
  const duplicate = !writeIfChanged(file, text);
  if (isSplit(r)) {
    items.push({
      level: 'info',
      code: 'MCP_DUMP_SPLIT',
      stage: 'fetch',
      message: `nodes ${r.ids.join(',')} exceeded maxChars (${r.chars} characters); request ${r.split.flat().join(',') || 'nothing'} one call each`,
      data: { ids: r.ids, split: r.split, chars: r.chars },
    });
    return { saved: file, kind: 'split', duplicate, items };
  }
  return { saved: file, kind: 'nodes', duplicate, items };
}
