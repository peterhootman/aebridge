// normalize (section 4, figma row; sections 9.1 and 9.2): a REST nodes response, a REST file response, an AebDump reply set
// (a dump directory, or the parsed replies) or an existing FigmaScene to one FigmaScene, the only input of importFigma.
//
// REST: node trees are kept as received (deep-copied), ids normalized at the boundary, the mask sibling sets computed into
// aebMaskedBy (the extractor computes them on the MCP path), image refs resolved to local files beside the nodes file.
// transformSpace is 'parent' unless the caller asks for { chaining: 'container' } (importFigma's one retry on AABB_MISMATCH).
//
// MCP: every reply is validated against dump.schema.json (anything else is MCP_DUMP_UNKNOWN), the set is checked for staleness
// (MCP_DUMP_STALE) and completeness (MCP_DUMP_INCOMPLETE) against plan.json, split replies are recorded (MCP_DUMP_SPLIT),
// images are decoded to <dir>/img/<hash>.<ext> by magic bytes, parent-relative matrices are composed as
// inverse(parentAbsolute) * childAbsolute and cross-checked against the dump's own (container-relative) relativeTransform,
// and DumpNode fields are translated to the REST names the importer reads.
//
// normalize returns the scene only (the section 4 contract); the report lines it produced are kept beside the scene and read
// with sceneReport(scene), and are also pushed into opts.report when the caller passes an array.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import dumpSchema from './dump.schema.json' with { type: 'json' };
import type { AebDump, AebImage, AebMotion, AebNodes, AebPlan, AebSplit, AebSvg, DumpNode, FigmaScene, ReportItem } from '../ir/types.ts';
import { invert, multiply } from '../shared/matrix.ts';
import { fetchCommand, shellArg } from '../shared/shell.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { FigmaError, item } from './errors.ts';
import { handlesFromTransform } from './gradient-handles.ts';
import { isNodeId, normalizeNodeId, sha256Hex } from './ids.ts';
import { extFor, sniffMime } from './image-info.ts';
import { isSafeName, safeChild } from './safe-path.ts';
import type { FGeometry, FNode, FPaint, FTypeStyle } from './types.ts';

export interface NormalizeOptions {
  chaining?: 'parent' | 'container';
  /** file key when the payload does not carry one (REST responses never do) */
  fileKey?: string;
  /** directory beside the payload: images.json and img/ (REST), the dump files (MCP) */
  baseDir?: string;
  /** imageRef or imageHash -> local file, merged over what normalize finds itself */
  images?: Record<string, string>;
  /** where decoded dump images go (default <dump dir>/img, or a temp folder for in-memory reply sets) */
  imgDir?: string;
  /** already-cached images by hash (default <dump dir>/../../images, section 9.2) */
  imageCacheDir?: string;
  /** the dump folder as the person named it, for a command printed to paste (default the folder itself, `<dump-dir>` for in-memory replies) */
  shownDir?: string;
  /** the flags the printed walk has to keep, as typed: a dump finished without one of them loses what it asked for (L-99) */
  shownFlags?: string;
  /** fileKey was read off a folder that is not the fetch cache, so it is a guess and no printed command takes it (L-99) */
  keyFromFolder?: boolean;
  /** proceed with an incomplete dump (MCP_DUMP_INCOMPLETE reported at level error instead of thrown) */
  allowIncomplete?: boolean;
  /** collects every report line normalize produces */
  report?: ReportItem[];
}

const reports = new WeakMap<FigmaScene, ReportItem[]>();

/** The report lines normalize produced for this scene (empty for a scene normalize did not make). */
export function sceneReport(scene: FigmaScene): ReportItem[] {
  return reports.get(scene) ?? [];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

export function normalize(payload: unknown, opts: NormalizeOptions = {}): FigmaScene {
  const report: ReportItem[] = [];
  let scene: FigmaScene;
  if (typeof payload === 'string') {
    scene = normalizePath(payload, opts, report);
  } else if (Array.isArray(payload)) {
    scene = normalizeDump(payload as unknown[], opts, report, opts.baseDir ?? null);
  } else if (isRecord(payload) && payload['aebScene'] === 1) {
    scene = renormalize(payload as unknown as FigmaScene, opts, report);
  } else if (isRecord(payload) && payload['aebDump'] === 1) {
    scene = normalizeDump([payload], opts, report, opts.baseDir ?? null);
  } else if (isRecord(payload) && (isRecord(payload['nodes']) || isRecord(payload['document']))) {
    scene = normalizeRest(payload, opts, report);
  } else {
    throw new FigmaError('MCP_DUMP_UNKNOWN', 'normalize: the payload is neither a REST nodes or file response, an AebDump reply set, nor a FigmaScene');
  }
  reports.set(scene, report);
  if (opts.report) opts.report.push(...report);
  return scene;
}

function normalizePath(p: string, opts: NormalizeOptions, report: ReportItem[]): FigmaScene {
  let st;
  try {
    st = statSync(p);
  } catch {
    throw new FigmaError('INPUT_UNREADABLE', `normalize: ${p} does not exist`);
  }
  if (st.isDirectory()) {
    const files = readdirSync(p).filter((f) => /^(plan|nodes-\d+|image-[^/]+|svg-[^/]+)\.json$/.test(f));
    if (!files.includes('plan.json')) throw new FigmaError('MCP_DUMP_UNKNOWN', `normalize: ${p} holds no plan.json (not an MCP dump directory)`);
    const order = (f: string): number => (f === 'plan.json' ? -1 : f.startsWith('nodes-') ? Number(/\d+/.exec(f)?.[0] ?? 0) : 1e9);
    files.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    const replies = files.map((f) => {
      try {
        return { file: f, value: JSON.parse(readFileSync(path.join(p, f), 'utf8')) as unknown };
      } catch {
        throw new FigmaError('MCP_DUMP_UNKNOWN', `normalize: ${path.join(p, f)} is not JSON`);
      }
    });
    return normalizeDump(replies, { ...opts, baseDir: p }, report, p);
  }
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    throw new FigmaError('INPUT_UNREADABLE', `normalize: ${p} is not JSON`);
  }
  const dir = path.dirname(p);
  const inferred: NormalizeOptions = { ...opts, baseDir: opts.baseDir ?? dir };
  // .aeb/cache/figma/<fileKey>/<version>/nodes-<sha>.json (section 5.1)
  if (inferred.fileKey === undefined) {
    const parts = path.resolve(dir).split(path.sep);
    const i = parts.lastIndexOf('figma');
    if (i >= 0 && parts[i + 1] && /^[A-Za-z0-9]{8,128}$/.test(parts[i + 1] as string)) {
      inferred.fileKey = parts[i + 1] as string;
      inferred.keyFromFolder = parts[i - 1] !== 'cache' || parts[i - 2] !== '.aeb';
    }
  }
  if (Array.isArray(value)) return normalizeDump(value, inferred, report, null);
  if (isRecord(value) && value['aebScene'] === 1) return renormalize(value as unknown as FigmaScene, inferred, report);
  if (isRecord(value) && (isRecord(value['nodes']) || isRecord(value['document']))) return normalizeRest(value, inferred, report);
  throw new FigmaError('MCP_DUMP_UNKNOWN', `normalize: ${p} is neither a REST response nor an AebDump reply`);
}

function renormalize(scene: FigmaScene, opts: NormalizeOptions, report: ReportItem[]): FigmaScene {
  const out = clone(scene);
  if (opts.chaining !== undefined) {
    if (scene.access === 'mcp' && opts.chaining === 'container') {
      report.push(item('info', 'AABB_UNCHECKED', 'an MCP scene is composed from absoluteTransform; the container rule does not apply and the scene stays parent-relative'));
    } else {
      out.transformSpace = opts.chaining;
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------------- REST

function normalizeRest(payload: Record<string, unknown>, opts: NormalizeOptions, report: ReportItem[]): FigmaScene {
  const roots: FNode[] = [];
  const components: Record<string, Record<string, unknown>> = {};
  const nodeIds: string[] = [];
  if (isRecord(payload['nodes'])) {
    for (const [rawId, entry] of Object.entries(payload['nodes'] as Record<string, unknown>)) {
      let id = rawId;
      try {
        id = normalizeNodeId(rawId);
      } catch {
        report.push(item('error', 'FIGMA_NODE_ID_INVALID', `REST nodes response key ${JSON.stringify(rawId)} is not a node id; skipped`));
        continue;
      }
      if (!isRecord(entry) || !isRecord(entry['document'])) {
        report.push(item('warn', 'FIGMA_NODE_MISSING', `node ${id} is null in the REST response (missing, deleted or unrenderable)`, `fig:${id}`));
        continue;
      }
      nodeIds.push(id);
      roots.push(clone(entry['document'] as unknown as FNode));
      if (isRecord(entry['components'])) Object.assign(components, entry['components']);
    }
  } else {
    roots.push(clone(payload['document'] as unknown as FNode));
    if (isRecord(payload['components'])) Object.assign(components, payload['components']);
  }
  const imageRefs = new Set<string>();
  for (const root of roots) {
    walkNodes(root, (node) => {
      if (typeof node.id === 'string' && !isNodeId(node.id) && node.type !== 'DOCUMENT') {
        try {
          node.id = normalizeNodeId(node.id);
        } catch {
          // keep it; the importer names it in UNKNOWN_NODE_TYPE or AABB lines
        }
      }
      for (const p of [...(node.fills ?? []), ...(node.strokes ?? [])]) if (isRecord(p) && typeof p.imageRef === 'string') imageRefs.add(p.imageRef);
      if (node.type === 'INSTANCE' && typeof node.componentId === 'string') {
        const c = components[node.componentId];
        if (node.componentSetId === undefined && c && typeof c['componentSetId'] === 'string') node.componentSetId = c['componentSetId'];
        // the main component's name from the REST components map, for a shared component comp whose COMPONENT node is
        // not in the scene (10.3); the importer keeps it in origin.figma.unknownFields.componentName
        if (c && typeof c['name'] === 'string' && c['name'] !== '' && node['componentName'] === undefined) node['componentName'] = c['name'];
      }
      if (node.style && Array.isArray(node.style.fills)) for (const p of node.style.fills) if (typeof p.imageRef === 'string') imageRefs.add(p.imageRef);
      computeMaskSets(node);
    });
  }
  const fetchIt = opts.fileKey !== undefined && opts.keyFromFolder !== true && nodeIds.length > 0 ? fetchCommand(opts.fileKey, nodeIds) : 'aeb figma fetch <key> --nodes <ids>';
  const images = resolveRestImages(imageRefs, opts, fetchIt, report);
  const version = typeof payload['version'] === 'string' ? (payload['version'] as string) : typeof payload['lastModified'] === 'string' ? `lm:${payload['lastModified'] as string}` : `sha:${sha256Hex(JSON.stringify(payload)).slice(0, 16)}`;
  let fileKey = opts.fileKey;
  if (fileKey === undefined) {
    fileKey = 'local';
    report.push(item('info', 'FIGMA_FILE_KEY_ASSUMED', 'the REST response carries no file key and its path under .aeb/cache/figma/<key>/ names none; the scene uses "local", so the identity markers name no file'));
  }
  const scene: FigmaScene = {
    aebScene: 1,
    fileKey,
    version,
    access: 'rest',
    transformSpace: opts.chaining ?? 'parent',
    nodes: roots as unknown as FigmaScene['nodes'],
    images,
  };
  if (nodeIds.length === 0 && roots.length === 0) report.push(item('error', 'FIGMA_NODE_MISSING', 'the REST response holds no node'));
  return scene;
}

function resolveRestImages(refs: Set<string>, opts: NormalizeOptions, fetchIt: string, report: ReportItem[]): Record<string, string> {
  const out: Record<string, string> = {};
  const dir = opts.baseDir;
  const imgDir = dir ? path.join(dir, 'img') : null;
  const listing = imgDir && existsSync(imgDir) ? readdirSync(imgDir) : [];
  for (const ref of [...refs].sort()) {
    if (opts.images && opts.images[ref]) {
      out[ref] = opts.images[ref] as string;
      continue;
    }
    const hit = listing.find((f) => f === ref || f.startsWith(ref + '.'));
    if (hit && imgDir) {
      out[ref] = path.join(imgDir, hit);
      continue;
    }
    report.push(item('warn', 'ASSET_MISSING', `image ${ref} has no local file (fetch it with ${fetchIt}, which writes img/<ref>.<ext> beside the nodes file); a placeholder stands in`, undefined, { imageRef: ref }, 'import'));
  }
  if (opts.images) for (const [k, v] of Object.entries(opts.images)) if (!(k in out)) out[k] = v;
  return out;
}

/** The mask sibling rule (10.10): the first isMask child and every sibling above it until the next mask; a hidden mask masks nothing. */
export function computeMaskSets(node: FNode): void {
  const kids = node.children;
  if (!kids || kids.length === 0) return;
  let current: string | null = null;
  for (const child of kids) {
    if (child.isMask === true) {
      current = child.visible === false ? null : child.id;
      continue;
    }
    if (current !== null && child.aebMaskedBy === undefined) child.aebMaskedBy = current;
  }
}

export function walkNodes(root: FNode, visit: (node: FNode, parent: FNode | null) => void): void {
  const stack: { node: FNode; parent: FNode | null }[] = [{ node: root, parent: null }];
  while (stack.length > 0) {
    const { node, parent } = stack.pop() as { node: FNode; parent: FNode | null };
    visit(node, parent);
    const kids = node.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i] as FNode, parent: node });
  }
}

// -------------------------------------------------------------------------------------------------------------------- MCP

let dumpValidator: ValidateFunction | null = null;
function validateDump(value: unknown): string[] {
  if (dumpValidator === null) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
    dumpValidator = ajv.compile(dumpSchema);
  }
  if (dumpValidator(value)) return [];
  return (dumpValidator.errors ?? []).slice(0, 10).map((e) => `${e.instancePath || '/'} ${e.message ?? e.keyword}`);
}

// levels for the extractor's warning codes (src/figma/extract/errors.ts); anything else is info
const WARNING_LEVELS: Record<string, ReportItem['level']> = {
  FIGMA_PLATFORM_ERROR: 'loss',
  MCP_GEOMETRY_DROPPED: 'loss',
  MCP_REPLY_TRIMMED: 'loss',
  MOTION_API_UNAVAILABLE: 'warn',
  MCP_NODE_MISSING: 'warn',
  MCP_TEXT_FIELDS_DROPPED: 'warn',
  MCP_TEXT_SEGMENT_INCOMPLETE: 'warn',
  MCP_TEXT_MEASURE_FAILED: 'warn',
  MCP_FONT_LOAD_FAILED: 'warn',
  MCP_RASTER_FAILED: 'warn',
};

interface Reply {
  file: string;
  value: AebDump;
}

function normalizeDump(input: unknown[], opts: NormalizeOptions, report: ReportItem[], dir: string | null): FigmaScene {
  const replies: Reply[] = input.map((entry, i) => {
    const file = isRecord(entry) && typeof entry['file'] === 'string' && 'value' in entry ? (entry['file'] as string) : `reply-${i}`;
    const value = isRecord(entry) && 'value' in entry && typeof entry['file'] === 'string' ? entry['value'] : entry;
    const problems = validateDump(value);
    if (problems.length > 0) {
      throw new FigmaError('MCP_DUMP_UNKNOWN', `${file} is not an AebDump reply: ${problems.join('; ')}`, [item('error', 'MCP_DUMP_UNKNOWN', `${file} does not match dump.schema.json`, undefined, { file, problems })]);
    }
    return { file, value: value as AebDump };
  });
  const plans = replies.filter((r) => r.value.op === 'plan') as { file: string; value: AebPlan }[];
  if (plans.length !== 1) {
    throw new FigmaError('MCP_DUMP_INCOMPLETE', `the dump needs exactly one plan reply, found ${plans.length}`, [item('error', 'MCP_DUMP_INCOMPLETE', `the dump needs exactly one plan reply (plan.json), found ${plans.length}`)]);
  }
  const plan = (plans[0] as { file: string; value: AebPlan }).value;
  // staleness: every reply carries the plan's hash; a nodes reply whose own walk disagreed carries the MCP_DUMP_STALE warning
  const stale = replies.filter((r) => r.value.planHash !== plan.planHash || (r.value.op === 'nodes' && 'split' in r.value && r.value.warnings.includes('MCP_DUMP_STALE')));
  if (stale.length > 0) {
    const items = stale.map((r) => item('error', 'MCP_DUMP_STALE', `${r.file}: planHash ${r.value.planHash} differs from plan.json's ${plan.planHash} (the file changed between calls); rerun from the plan op`, undefined, { file: r.file }));
    throw new FigmaError('MCP_DUMP_STALE', `${stale.length} dump file(s) disagree with plan.json; rerun from the plan op`, items);
  }
  for (const r of replies) if (r.value.fileKey !== plan.fileKey) report.push(item('warn', 'MCP_DUMP_STALE', `${r.file}: fileKey ${r.value.fileKey} differs from plan.json's ${plan.fileKey}`));
  // extractor warnings: '<CODE> [<node id>] <detail>' (src/figma/extract/errors.ts); forwarded under their own code
  for (const r of replies) {
    for (const w of r.value.warnings) {
      const parts = /^([A-Z][A-Z0-9_]+)(?: (\S+))?(?: ([\s\S]*))?$/.exec(w);
      const code = parts?.[1] ?? 'MCP_DUMP_WARNING';
      if (code === 'MCP_DUMP_STALE') continue;
      const id = parts?.[2] && isNodeId(parts[2]) ? parts[2] : undefined;
      const level = WARNING_LEVELS[code] ?? 'info';
      report.push(item(level, code, `${r.file}: ${w}`, id ? `fig:${id}` : undefined, { file: r.file }));
    }
  }
  const nodeReplies = replies.filter((r) => r.value.op === 'nodes' && !('split' in r.value)) as { file: string; value: AebNodes }[];
  const splitReplies = replies.filter((r) => r.value.op === 'nodes' && 'split' in r.value) as { file: string; value: AebSplit }[];
  const imageReplies = replies.filter((r) => r.value.op === 'image') as { file: string; value: AebImage }[];
  const svgReplies = replies.filter((r) => r.value.op === 'svg') as { file: string; value: AebSvg }[];

  // the node map
  const dumpNodes = new Map<string, DumpNode>();
  // ancestors ride along in every reply (identical within one planHash); keep the richest copy (exportPng and the
  // motion fields travel with only one of them)
  for (const r of nodeReplies) {
    for (const n of r.value.nodes) {
      const prev = dumpNodes.get(n.id);
      if (!prev || Object.keys(n).length > Object.keys(prev).length) dumpNodes.set(n.id, n);
    }
  }
  const covered = new Set<string>();
  for (const r of nodeReplies) for (const id of r.value.ids) covered.add(id);
  for (const n of dumpNodes.values()) covered.add(n.id);
  const splitOf = new Map<string, string[]>();
  for (const r of splitReplies) {
    r.value.ids.forEach((id, i) => {
      const kids = r.value.split[i] ?? [];
      splitOf.set(id, kids);
      const leaf = kids.length === 1 && kids[0] === id;
      report.push(item(leaf ? 'loss' : 'info', 'MCP_DUMP_SPLIT', leaf ? `${r.file}: node ${id} alone exceeds maxChars and was not dumped` : `${r.file}: node ${id} was split into ${kids.length} requests`, `fig:${id}`, { file: r.file, id, split: kids }));
    });
  }
  const isCovered = (id: string, depth = 0): boolean => {
    if (covered.has(id)) return true;
    const kids = splitOf.get(id);
    if (!kids || depth > 64) return false;
    if (kids.length === 1 && kids[0] === id) return true; // a leaf split: reported as a loss, nothing more to request
    return kids.every((k) => isCovered(k, depth + 1));
  };
  const missingIds: string[] = [];
  for (const root of plan.roots) for (const top of root.topLevel) if (!isCovered(top.id)) missingIds.push(top.id);
  for (const [id, kids] of splitOf) for (const k of kids) if (k !== id && !isCovered(k)) missingIds.push(k);

  // images
  const imgDir = opts.imgDir ?? (dir ? path.join(dir, 'img') : null);
  // the shared image cache sits two levels above a dump only inside the cache layout .aeb/cache/figma/<key>/mcp/<ts>/
  // (the same rule as mcp.ts defaultImageCache); a dump folder anywhere else has no cache
  const cacheDir = opts.imageCacheDir ?? (dir && path.basename(path.dirname(path.resolve(dir))) === 'mcp' ? path.resolve(dir, '..', '..', 'images') : null);
  const images: Record<string, string> = { ...(opts.images ?? {}) };
  const missingHashes: string[] = [];
  const byHash = new Map(imageReplies.map((r) => [r.value.hash, r] as const));
  for (const hash of plan.imageHashes) {
    if (images[hash]) continue;
    if (!isSafeName(hash)) {
      report.push(item('error', 'FIGMA_UNSAFE_NAME', `the plan lists image hash ${JSON.stringify(hash)}, which is not a plain hash; it is not read or written`, undefined, { hash }));
      missingHashes.push(hash);
      continue;
    }
    const r = byHash.get(hash);
    if (r && typeof r.value.base64 === 'string') {
      const bytes = Buffer.from(r.value.base64, 'base64');
      const mime = sniffMime(bytes);
      const target = imgDir ?? path.join(process.cwd(), '.aeb', 'tmp-img');
      mkdirSync(target, { recursive: true });
      const file = safeChild(target, hash, `.${extFor(mime)}`);
      writeFileSync(file, bytes);
      images[hash] = file;
      // 9.2: the shared cache (.aeb/cache/figma/<key>/images/) gets the bytes too, so the next dump of this file
      // (aeb figma mcp --next in a new timestamped folder) skips the hash instead of spending an MCP call on it again
      if (cacheDir && path.resolve(cacheDir) !== path.resolve(target)) {
        try {
          mkdirSync(cacheDir, { recursive: true });
          const cacheFile = safeChild(cacheDir, hash, `.${extFor(mime)}`);
          if (!existsSync(cacheFile)) writeFileSync(cacheFile, bytes);
        } catch (err) {
          report.push(item('info', 'MCP_DUMP_WARNING', `image ${hash} could not be written to the shared image cache ${cacheDir}: ${(err as Error).message}; the next dump requests it again`));
        }
      }
      if (r.value.mime !== mime && mime !== 'application/octet-stream') report.push(item('info', 'MCP_DUMP_WARNING', `image ${hash}: the reply says ${r.value.mime}, the bytes are ${mime}`));
      continue;
    }
    const cached = cacheDir && existsSync(cacheDir) ? readdirSync(cacheDir).find((f) => f.startsWith(hash + '.')) : undefined;
    if (cached && cacheDir) {
      images[hash] = path.join(cacheDir, cached);
      continue;
    }
    if (r && r.value.omitted) {
      report.push(item('warn', 'MCP_IMAGE_OMITTED', `image ${hash} was omitted (${r.value.omitted}${r.value.omitted === 'size' ? `, ${r.value.bytes} bytes` : ''}); fetch it with download_assets or REST, a placeholder stands in`, undefined, { hash, omitted: r.value.omitted, bytes: r.value.bytes }));
      continue;
    }
    missingHashes.push(hash);
  }
  if (missingIds.length > 0 || missingHashes.length > 0) {
    const shownDump = opts.shownDir ?? dir;
    const it = item('error', 'MCP_DUMP_INCOMPLETE', `the dump is incomplete: ${missingIds.length} node id(s) and ${missingHashes.length} image hash(es) have no reply; run aeb figma mcp ${shownDump === null ? '<dump-dir>' : shellArg(shownDump)} --next${opts.shownFlags ?? ''} until it prints complete`, undefined, { ids: missingIds, hashes: missingHashes });
    if (!opts.allowIncomplete) throw new FigmaError('MCP_DUMP_INCOMPLETE', it.message, [it]);
    report.push(it);
  }

  // node trees: plan roots, then every dumped node under its parent
  const fnodes = new Map<string, FNode>();
  for (const n of dumpNodes.values()) fnodes.set(n.id, translateDumpNode(n, imgDir, report));
  const roots: FNode[] = [];
  for (const planRoot of plan.roots) {
    let root = fnodes.get(planRoot.id);
    if (!root) {
      root = synthesizeRoot(planRoot, dumpNodes);
      fnodes.set(root.id, root);
      report.push(item('warn', 'MCP_ROOT_SYNTHESIZED', `root ${planRoot.id} "${planRoot.name}" has no DumpNode of its own (only its children were dumped); its frame paints and clip are unknown and its box is the union of its children`, `fig:${planRoot.id}`));
    }
    roots.push(root);
  }
  // attach children in childIds order; a child never dumped is skipped (already reported as incomplete or split)
  for (const n of dumpNodes.values()) {
    const fn = fnodes.get(n.id) as FNode;
    fn.children = n.childIds.map((c) => fnodes.get(c)).filter((c): c is FNode => c !== undefined);
  }
  for (const root of roots) {
    const pr = plan.roots.find((r) => r.id === root.id);
    if (pr && (root.children === undefined || root.children.length === 0)) {
      root.children = pr.topLevel.map((t) => fnodes.get(t.id)).filter((c): c is FNode => c !== undefined);
    }
  }
  // compose parent-relative matrices; cross-check the dump's container-relative relativeTransform
  for (const root of roots) {
    const rootMatrix = root.absoluteTransform ?? root.relativeTransform;
    if (rootMatrix) root.relativeTransform = rootMatrix;
    composeChildren(root, root, report);
    walkNodes(root, (node) => computeMaskSets(node));
  }
  // motion
  const motion = collectMotion(plan, nodeReplies, dumpNodes);
  const version = plan.version ?? `sha:${sha256Hex(replies.map((r) => JSON.stringify(r.value)).join('\n')).slice(0, 16)}`;
  const scene: FigmaScene = {
    aebScene: 1,
    fileKey: opts.fileKey ?? plan.fileKey,
    version,
    access: 'mcp',
    transformSpace: 'parent',
    colorProfile: plan.documentColorProfile,
    nodes: roots as unknown as FigmaScene['nodes'],
    images,
  };
  if (motion) scene.motion = motion;
  // --fallback svg: the SVG_STRING exports of nodes the importer cannot build
  const svgs: Record<string, string> = {};
  for (const r of svgReplies) for (const s of r.value.svgs) if (typeof s.svg === 'string' && isNodeId(s.id)) svgs[s.id] = s.svg;
  if (Object.keys(svgs).length) scene.svgs = svgs;
  return scene;
}

function synthesizeRoot(planRoot: AebPlan['roots'][number], dumpNodes: Map<string, DumpNode>): FNode {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const t of planRoot.topLevel) {
    const bb = dumpNodes.get(t.id)?.absoluteBoundingBox;
    if (!bb) continue;
    x0 = Math.min(x0, bb.x);
    y0 = Math.min(y0, bb.y);
    x1 = Math.max(x1, bb.x + bb.width);
    y1 = Math.max(y1, bb.y + bb.height);
  }
  if (!Number.isFinite(x0)) {
    x0 = 0;
    y0 = 0;
    x1 = 0;
    y1 = 0;
  }
  return {
    id: planRoot.id,
    name: planRoot.name,
    type: planRoot.type,
    visible: true,
    absoluteTransform: [[1, 0, x0], [0, 1, y0]],
    relativeTransform: [[1, 0, x0], [0, 1, y0]],
    size: { x: x1 - x0, y: y1 - y0 },
    absoluteBoundingBox: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
    fills: [],
    strokes: [],
    children: [],
  };
}

const CONTAINER_SKIPPED = new Set(['GROUP', 'BOOLEAN_OPERATION']);

function matDiff(a: Mat2x3, b: Mat2x3): number {
  let d = 0;
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs((a[r] as number[])[c] as number - ((b[r] as number[])[c] as number)));
  return d;
}

function composeChildren(root: FNode, _top: FNode, report: ReportItem[]): void {
  const stack: { node: FNode; container: FNode }[] = (root.children ?? []).map((c) => ({ node: c, container: root }));
  const parentOf = new Map<string, FNode>();
  walkNodes(root, (n, p) => {
    if (p) parentOf.set(n.id, p);
  });
  while (stack.length > 0) {
    const { node, container } = stack.pop() as { node: FNode; container: FNode };
    const parent = parentOf.get(node.id) as FNode;
    const abs = node.absoluteTransform;
    const pabs = parent.absoluteTransform;
    const dumpRel = node.relativeTransform;
    if (abs && pabs) {
      let rel: Mat2x3;
      try {
        rel = multiply(invert(pabs), abs);
      } catch {
        report.push(item('warn', 'AABB_MISMATCH', `node ${node.id}: the parent's absoluteTransform is singular; the dump's relativeTransform is used`, `fig:${node.id}`));
        rel = dumpRel ?? abs;
      }
      if (dumpRel && container.absoluteTransform) {
        const viaContainer = multiply(invert(container.absoluteTransform), abs);
        const d1 = matDiff(rel, dumpRel);
        const d2 = matDiff(viaContainer, dumpRel);
        if (d1 > 1e-3 && d2 > 1e-3) {
          report.push(item('warn', 'AABB_MISMATCH', `node ${node.id}: the dump's relativeTransform agrees with neither inverse(parentAbsolute) * childAbsolute nor the container rule (${Math.min(d1, d2).toFixed(4)}); the composed matrix is used`, `fig:${node.id}`, { composed: rel, dump: dumpRel }));
        }
      }
      node.relativeTransform = rel;
    }
    const nextContainer = CONTAINER_SKIPPED.has(node.type) ? container : node;
    for (const c of node.children ?? []) stack.push({ node: c, container: nextContainer });
  }
}

function collectMotion(plan: AebPlan, replies: { value: AebNodes }[], dumpNodes: Map<string, DumpNode>): AebMotion | undefined {
  const timelines = plan.motion?.timelines ?? [];
  const tracks: AebMotion['tracks'] = [];
  const seen = new Set<string>();
  for (const r of replies) {
    for (const t of r.value.motion?.tracks ?? []) {
      if (seen.has(t.nodeId)) continue;
      seen.add(t.nodeId);
      tracks.push(t);
    }
    for (const tl of r.value.motion?.timelines ?? []) if (!timelines.some((x) => x.id === tl.id)) timelines.push(tl);
  }
  for (const n of dumpNodes.values()) {
    if (seen.has(n.id)) continue;
    if (n.animations === undefined && n.manualKeyframeTracks === undefined && n.reactions === undefined) continue;
    if (isEmptyMotion(n.animations) && isEmptyMotion(n.manualKeyframeTracks)) continue;
    seen.add(n.id);
    tracks.push({ nodeId: n.id, animations: (n.animations ?? null) as AebMotion['tracks'][number]['animations'], manualKeyframeTracks: (n.manualKeyframeTracks ?? null) as AebMotion['tracks'][number]['manualKeyframeTracks'], reactions: (n.reactions ?? null) as unknown[] | null });
  }
  if (timelines.length === 0 && tracks.length === 0) return undefined;
  return { timelines, tracks };
}

function isEmptyMotion(v: unknown): boolean {
  return v === undefined || v === null || (isRecord(v) && Object.keys(v).length === 0);
}

// -------------------------------------------------------------------------------------- DumpNode -> REST-shaped FNode

const DUMP_KNOWN = new Set([
  'id', 'name', 'type', 'visible', 'locked', 'parentId', 'childIds', 'absoluteTransform', 'size', 'absoluteBoundingBox', 'absoluteRenderBounds',
  'opacity', 'blendMode', 'isMask', 'maskType', 'clipsContent', 'relativeTransform', 'maskedBy', 'fillGeometry', 'strokeGeometry', 'vectorPaths',
  'vectorNetwork', 'geometryError', 'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeCap', 'strokeJoin', 'strokeMiterLimit', 'dashPattern',
  'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'individualStrokeWeights', 'cornerRadius', 'rectangleCornerRadii',
  'topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius', 'cornerSmoothing', 'arcData', 'pointCount', 'innerRadius',
  'booleanOperation', 'effects', 'effectStyleId', 'fillStyleId', 'strokeStyleId', 'textStyleId', 'layoutMode', 'itemReverseZIndex', 'layoutPositioning',
  'primaryAxisSizingMode', 'counterAxisSizingMode', 'itemSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'layoutGrids',
  'componentId', 'componentSetId', 'mainComponentId', 'overrides', 'componentProperties', 'exportSettings', 'boundVariables', 'sliceBounds', 'text',
  'exportPng', 'animations', 'manualKeyframeTracks', 'reactions', 'unknown',
]);

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function geom(list: DumpNode['fillGeometry']): FGeometry[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.filter((g) => isRecord(g) && typeof g.data === 'string').map((g) => ({ path: g.data, windingRule: g.windingRule }));
}

/**
 * A dump node's vectorPaths with the open, stroke-only subpaths put back: the extractor parks `windingRule: 'NONE'`
 * entries in `unknown.vectorPathsNone` as `{ index, data }` (the dump schema's enum lacks NONE), and the VECTOR
 * reconciliation of section 9.2 needs exactly those subpaths, so each returns at its original position with winding NONE.
 */
function vectorPathsOf(n: DumpNode): FGeometry[] | undefined {
  const list = geom(n.vectorPaths);
  const parked = n.unknown?.['vectorPathsNone'];
  if (!Array.isArray(parked) || parked.length === 0) return list;
  const out = [...(list ?? [])];
  const entries = parked
    .filter((e): e is { index?: unknown; data: string } => isRecord(e) && typeof e['data'] === 'string')
    .map((e) => ({ index: typeof e.index === 'number' && Number.isInteger(e.index) && e.index >= 0 ? e.index : Number.MAX_SAFE_INTEGER, g: { path: e.data, windingRule: 'NONE' } }))
    .sort((a, b) => a.index - b.index);
  for (const e of entries) out.splice(Math.min(e.index, out.length), 0, e.g);
  return out.length > 0 ? out : list;
}

/** A Plugin API paint to the REST shape. */
export function translatePaint(p: unknown): FPaint | null {
  if (!isRecord(p) || typeof p['type'] !== 'string') return null;
  const out: FPaint = { ...(p as Record<string, unknown>), type: p['type'] as string };
  const type = out.type;
  if (type === 'SOLID' && isRecord(p['color'])) {
    const c = p['color'] as Record<string, number>;
    out.color = { r: c['r'] ?? 0, g: c['g'] ?? 0, b: c['b'] ?? 0, a: c['a'] ?? 1 };
  }
  if (type.startsWith('GRADIENT_')) {
    const t = p['gradientTransform'];
    if (Array.isArray(t) && out.gradientHandlePositions === undefined) out.gradientHandlePositions = handlesFromTransform(t as Mat2x3, type);
    delete out['gradientTransform'];
    out['aebGradientTransform'] = t;
  }
  if (type === 'IMAGE') {
    if (typeof p['imageHash'] === 'string' && out.imageRef === undefined) out.imageRef = p['imageHash'] as string;
    if (out.scaleMode === 'CROP') out.scaleMode = 'STRETCH';
  }
  return out;
}

function paints(list: unknown): FPaint[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map(translatePaint).filter((p): p is FPaint => p !== null);
}

function lineHeight(lh: unknown, size: number): Partial<FTypeStyle> {
  if (!isRecord(lh)) return {};
  const unit = lh['unit'];
  const value = num(lh['value']);
  if (unit === 'PIXELS' && value !== undefined) return { lineHeightPx: value, lineHeightUnit: 'PIXELS' };
  if (unit === 'PERCENT' && value !== undefined) return { lineHeightPx: (value / 100) * size, lineHeightPercentFontSize: value, lineHeightUnit: 'FONT_SIZE_%' };
  return { lineHeightUnit: 'INTRINSIC_%' };
}

function letterSpacing(ls: unknown, size: number): Partial<FTypeStyle> {
  if (!isRecord(ls)) return {};
  const value = num(ls['value']) ?? 0;
  if (ls['unit'] === 'PERCENT') return { letterSpacing: (value / 100) * size, letterSpacingUnit: 'PERCENT' };
  return { letterSpacing: value, letterSpacingUnit: 'PIXELS' };
}

type Segment = NonNullable<DumpNode['text']>['segments'][number];

function segmentStyle(seg: Segment | undefined, base: NonNullable<DumpNode['text']>): FTypeStyle {
  const fontName = (seg?.fontName ?? (isRecord(base.fontName) ? base.fontName : undefined)) as { family: string; style: string } | undefined;
  const size = num(seg?.fontSize) ?? num(base.fontSize) ?? 12;
  const style: FTypeStyle = { fontSize: size };
  if (fontName && typeof fontName.family === 'string') {
    style.fontFamily = fontName.family;
    style.fontStyle = fontName.style;
    style.italic = /italic|oblique/i.test(fontName.style ?? '');
  }
  style.fontPostScriptName = null;
  if (num(seg?.fontWeight) !== undefined) style.fontWeight = seg?.fontWeight as number;
  Object.assign(style, lineHeight(seg?.lineHeight ?? base.lineHeight, size));
  Object.assign(style, letterSpacing(seg?.letterSpacing ?? base.letterSpacing, size));
  const tc = seg?.textCase ?? base.textCase;
  if (typeof tc === 'string' && tc !== 'MIXED') style.textCase = tc;
  const td = seg?.textDecoration ?? base.textDecoration;
  if (typeof td === 'string' && td !== 'MIXED') style.textDecoration = td;
  const fills = paints(seg?.fills);
  if (fills) style.fills = fills;
  // OpenType switches the user set (REST's opentypeFlags shape, 1 on and 0 off); an empty table is Figma's defaults
  const otf = (seg as { openTypeFeatures?: unknown } | undefined)?.openTypeFeatures;
  if (isRecord(otf)) {
    const flags: Record<string, number> = {};
    for (const [tag, on] of Object.entries(otf)) if (typeof on === 'boolean' || typeof on === 'number') flags[tag] = on ? 1 : 0;
    if (Object.keys(flags).length) style.opentypeFlags = flags;
  }
  return style;
}

function sameStyle(a: FTypeStyle, b: FTypeStyle): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function translateText(node: FNode, t: NonNullable<DumpNode['text']>): void {
  const chars = typeof t.characters === 'string' ? t.characters : '';
  node.characters = chars;
  const segs = Array.isArray(t.segments) ? t.segments : [];
  const base = segmentStyle(segs[0], t);
  const style: FTypeStyle = {
    ...base,
    textAlignHorizontal: t.textAlignHorizontal,
    textAlignVertical: t.textAlignVertical,
    textAutoResize: t.textAutoResize,
    paragraphSpacing: num(t.paragraphSpacing) ?? 0,
  };
  if (num(t.paragraphIndent) !== undefined) style.paragraphIndent = t.paragraphIndent as number;
  if (num(t.listSpacing) !== undefined) style.listSpacing = t.listSpacing as number;
  if (typeof t.textTruncation === 'string') style.textTruncation = t.textTruncation;
  if (t.maxLines !== undefined) style.maxLines = t.maxLines;
  if (typeof t.textCase === 'string' && t.textCase !== 'MIXED') style.textCase = t.textCase;
  if (typeof t.textDecoration === 'string' && t.textDecoration !== 'MIXED') style.textDecoration = t.textDecoration;
  delete style.fills;
  node.style = style;
  if (!Array.isArray(node.fills) || node.fills.length === 0) node.fills = base.fills ?? [];
  // per-character overrides from the styled segments
  const overrides = new Array<number>(chars.length).fill(0);
  const table: Record<string, FTypeStyle> = {};
  const keys: string[] = [];
  const baseKey = JSON.stringify(base);
  for (const seg of segs) {
    const s = segmentStyle(seg, t);
    if (sameStyle(s, base) || JSON.stringify(s) === baseKey) continue;
    const key = JSON.stringify(s);
    let idx = keys.indexOf(key);
    if (idx === -1) {
      keys.push(key);
      idx = keys.length - 1;
      table[String(idx + 1)] = s;
    }
    for (let k = Math.max(0, seg.start); k < Math.min(chars.length, seg.end); k++) overrides[k] = idx + 1;
  }
  let last = overrides.length;
  while (last > 0 && overrides[last - 1] === 0) last--;
  node.characterStyleOverrides = overrides.slice(0, last);
  node.styleOverrideTable = table;
  // list markers per line
  const lineTypes: string[] = [];
  const lineIndentations: number[] = [];
  let at = 0;
  for (const line of chars.split('\n')) {
    const seg = segs.find((s) => s.start <= at && at < s.end) ?? segs[segs.length - 1];
    const lo = isRecord(seg?.listOptions) ? (seg?.listOptions as Record<string, unknown>) : null;
    lineTypes.push(lo && typeof lo['type'] === 'string' ? (lo['type'] as string) : 'NONE');
    lineIndentations.push(num(seg?.indentation) ?? 0);
    at += line.length + 1;
  }
  node.lineTypes = lineTypes;
  node.lineIndentations = lineIndentations;
  if (t.measured) node.aebMeasured = t.measured;
}

function translateDumpNode(n: DumpNode, imgDir: string | null, report: ReportItem[]): FNode {
  const node: FNode = {
    id: n.id,
    name: n.name,
    type: n.type,
    visible: n.visible,
    locked: n.locked,
    absoluteTransform: n.absoluteTransform,
    relativeTransform: n.relativeTransform,
    size: { x: n.size[0], y: n.size[1] },
    absoluteBoundingBox: n.absoluteBoundingBox,
    opacity: n.opacity,
    blendMode: n.blendMode,
    isMask: n.isMask,
  };
  if (n.absoluteRenderBounds !== undefined) node.absoluteRenderBounds = n.absoluteRenderBounds;
  if (n.maskType !== undefined) node.maskType = n.maskType;
  if (n.clipsContent !== undefined) node.clipsContent = n.clipsContent;
  if (n.maskedBy !== undefined) node.aebMaskedBy = n.maskedBy;
  const fg = geom(n.fillGeometry);
  if (fg) node.fillGeometry = fg;
  const sg = geom(n.strokeGeometry);
  if (sg) node.strokeGeometry = sg;
  const vp = vectorPathsOf(n);
  if (vp) node.aebVectorPaths = vp;
  if (n.geometryError !== undefined) node.aebGeometryError = n.geometryError; // importFigma reports it on the layer
  const fills = paints(n.fills);
  if (fills) node.fills = fills;
  const strokes = paints(n.strokes);
  if (strokes) node.strokes = strokes;
  if (num(n.strokeWeight) !== undefined) node.strokeWeight = n.strokeWeight as number;
  if (n.strokeAlign !== undefined) node.strokeAlign = n.strokeAlign;
  if (typeof n.strokeCap === 'string') node.strokeCap = n.strokeCap;
  if (typeof n.strokeJoin === 'string') node.strokeJoin = n.strokeJoin;
  const limit = num(n.strokeMiterLimit);
  if (limit !== undefined && limit >= 1) node.strokeMiterAngle = (2 * Math.asin(1 / limit) * 180) / Math.PI;
  if (Array.isArray(n.dashPattern) && n.dashPattern.length > 0) node.strokeDashes = n.dashPattern;
  const sides = [num(n.strokeTopWeight), num(n.strokeRightWeight), num(n.strokeBottomWeight), num(n.strokeLeftWeight)];
  if (n.individualStrokeWeights) node.individualStrokeWeights = n.individualStrokeWeights;
  else if (sides.every((s) => s !== undefined) && new Set(sides).size > 1) {
    node.individualStrokeWeights = { top: sides[0] as number, right: sides[1] as number, bottom: sides[2] as number, left: sides[3] as number };
  }
  const radii = [num(n.topLeftRadius), num(n.topRightRadius), num(n.bottomRightRadius), num(n.bottomLeftRadius)];
  if (Array.isArray(n.rectangleCornerRadii)) node.rectangleCornerRadii = n.rectangleCornerRadii;
  else if (radii.every((r) => r !== undefined) && new Set(radii).size > 1) node.rectangleCornerRadii = radii as [number, number, number, number];
  if (num(n.cornerRadius) !== undefined) node.cornerRadius = n.cornerRadius as number;
  else if (radii.every((r) => r !== undefined) && new Set(radii).size === 1) node.cornerRadius = radii[0] as number;
  if (num(n.cornerSmoothing) !== undefined) node.cornerSmoothing = n.cornerSmoothing as number;
  if (n.arcData) node.arcData = n.arcData;
  if (num(n.pointCount) !== undefined) node.aebPointCount = n.pointCount as number;
  if (num(n.innerRadius) !== undefined) node.aebInnerRadius = n.innerRadius as number;
  if (n.booleanOperation !== undefined) node.booleanOperation = n.booleanOperation;
  if (Array.isArray(n.effects)) node.effects = n.effects as NonNullable<FNode['effects']>;
  for (const k of ['layoutMode', 'itemReverseZIndex', 'layoutPositioning', 'primaryAxisSizingMode', 'counterAxisSizingMode', 'itemSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'layoutGrids', 'componentId', 'componentSetId', 'overrides', 'componentProperties', 'exportSettings', 'boundVariables', 'effectStyleId', 'fillStyleId', 'strokeStyleId', 'textStyleId'] as const) {
    const v = (n as unknown as Record<string, unknown>)[k];
    if (v !== undefined) (node as Record<string, unknown>)[k] = v;
  }
  if (n.mainComponentId !== undefined && node.componentId === undefined) node.componentId = n.mainComponentId;
  if (n.text) translateText(node, n.text);
  if (n.exportPng && imgDir) {
    const bytes = Buffer.from(n.exportPng.base64, 'base64');
    mkdirSync(imgDir, { recursive: true });
    const file = path.join(imgDir, `export-${n.id.replace(/[^A-Za-z0-9]+/g, '-')}.${extFor(sniffMime(bytes))}`);
    writeFileSync(file, bytes);
    node.aebExportPng = { path: file, scale: n.exportPng.scale };
  }
  if (n.unknown) node.aebUnknown = n.unknown;
  if (n.sliceBounds) node['sliceBounds'] = n.sliceBounds;
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n)) if (!DUMP_KNOWN.has(k)) extra[k] = v;
  if (Object.keys(extra).length > 0) node.aebUnknown = { ...(node.aebUnknown ?? {}), ...extra };
  return node;
}
