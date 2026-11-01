// aeb import figma | svg | lottie | png (ARCHITECTURE.md sections 5.1 and 5.4): each reads its input, calls the
// importer module, writes the IR document (-o, default work/<name>.aeir.json) with its decoded and rasterized assets
// in <name>.assets/ beside it, and writes report.json / report.md beside the IR from doc.report.
//
// Asset.path is written relative to the IR's folder (files.ts). The importer modules are loaded lazily.
//
//   import figma  normalize (a REST nodes file, a cached URL or an MCP dump directory) then importFigma, which runs
//                 the AABB check, the planner and the rasterize phase. The CLI hands importFigma the plan, fonts and
//                 raster functions itself (FigmaDeps) instead of letting src/figma/deps.ts resolve them by URL, so
//                 the same code works inside the bundled dist/aeb.cjs.
//   import svg    importSvg with the flags of 5.4.
//   import lottie importLottieWithFiles; embedded images are written beside the IR, external ones are hashed in place.
//   import png    the PNG wrapped in a one-image SVG and imported through importSvg (one footage layer), with the
//                 same PNG as the reference plate (10.19); meta.source names the PNG.
import { createHash } from 'node:crypto';
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AeirProject, FigmaScene, ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, resolvePath, str } from './context.ts';
import { assetDirFor, durationFlag, fpsFlag, irOutPath, pixelScaleFlag, relativizeAssets, writeIr } from './files.ts';
import { fetchOptions, homeDir } from './figma.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display } from './paths.ts';

type FigmaModule = typeof import('../figma/index.ts');
type Deps = import('../figma/index.ts').FigmaDeps;

/** The thresholds of the --dry-run payload banner (section 3.4, scottlaren's payload warnings). */
export const PAYLOAD_THRESHOLDS = { layers: 500, bytes: 4 * 1024 * 1024, images: 80, texts: 150, vectors: 250, depth: 24 } as const;

const list = (s: string | undefined): string[] => (s ? s.split(',').map((x) => x.trim()).filter((x) => x.length > 0) : []);

function moduleError(err: unknown, stage: string): ReportItem[] | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { name?: string; code?: unknown; message?: string; items?: unknown; report?: unknown };
  if (typeof e.code !== 'string' || !/^(FigmaError|McpError|SvgImportError|LottieError|PlanError|RasterError)$/.test(e.name ?? '')) return null;
  const own = [...(Array.isArray(e.items) ? (e.items as ReportItem[]) : []), ...(Array.isArray(e.report) ? (e.report as ReportItem[]) : [])];
  if (own.some((i) => i.level === 'error' && i.code === e.code)) return own;
  return [...own, item('error', e.code, stage, e.message ?? e.code)];
}

function failure(items: ReportItem[], reportDir: string, out?: string): CommandResult {
  const first = items.find((i) => i.level === 'error');
  return { items, payload: null, text: first ? `${first.code}: ${first.message}` : 'import failed', reportDir, ...(out === undefined ? {} : { document: { file: out } }), exitCode: 1 };
}

/** Report codes after which the document is not a usable import: it is written under a .failed name, never as `out`. */
const IMPORT_FATAL = new Set(['PLAN_FAILED', 'FIGMA_TOO_DEEP']);

function done(ctx: CommandContext, doc: AeirProject, out: string, extra: ReportItem[] = [], degraded: string[] = []): CommandResult {
  const fatal = [...doc.report, ...extra].find((i) => i.level === 'error' && IMPORT_FATAL.has(i.code));
  if (fatal) {
    // never leave an unplanned document where validate and build would pick it up (they would accept it)
    const failedOut = out.replace(/(\.aeir)?\.json$/i, '') + '.failed.aeir.json';
    relativizeAssets(doc, failedOut);
    writeIr(failedOut, doc);
    const items = [...doc.report, ...extra];
    return { items, payload: null, text: `${fatal.code}: ${fatal.message}\nthe unplanned document was written to ${display(failedOut, ctx.io.cwd)} for inspection only; ${display(out, ctx.io.cwd)} was not written`, reportDir: path.dirname(out), document: { file: out }, exitCode: 1 };
  }
  relativizeAssets(doc, out);
  writeIr(out, doc);
  const items = [...doc.report, ...extra];
  const layers = doc.comps.reduce((n, c) => n + c.layers.length, 0);
  const rel = (p: string): string => display(p, ctx.io.cwd);
  const text = [
    `wrote ${rel(out)}: ${doc.comps.length} comp(s), ${layers} layer(s), ${doc.assets.length} asset(s), ${doc.fonts.length} font(s)`,
    `next: aeb fonts doctor ${rel(out)} && aeb validate ${rel(out)} && aeb render ${rel(out)} -o preview/ --frames 0`,
  ].join('\n');
  return { items, payload: doc, text, reportDir: path.dirname(out), document: { file: out }, degraded };
}

function unsupported(stage: string, flagName: string, why: string): ReportItem {
  return item('warn', 'FLAG_NOT_SUPPORTED', stage, `--${flagName}: ${why}; the flag changed nothing`, { data: { flag: flagName } });
}

// ------------------------------------------------------------------------------------------------ figma

/** The newest cached REST nodes file for these ids under .aeb/cache/figma/<key>/<version>/, or null. */
function cachedNodes(cwd: string, fileKey: string, ids: string[], fig: FigmaModule): string | null {
  const base = path.join(cwd, '.aeb', 'cache', 'figma', fileKey);
  if (!existsSync(base)) return null;
  const name = fig.nodesCacheName(ids);
  let best: { file: string; t: number } | null = null;
  for (const v of readdirSync(base)) {
    const file = path.join(base, v, name);
    if (!existsSync(file)) continue;
    const t = statSync(file).mtimeMs;
    if (!best || t > best.t) best = { file, t };
  }
  return best ? best.file : null;
}

/** The plan, fonts and raster functions importFigma calls (section 4: figma depends on plan, fonts and raster). */
async function figmaDeps(): Promise<Deps> {
  const [plan, fonts, raster] = await Promise.all([import('../plan/index.ts'), import('../fonts/index.ts'), import('../raster/index.ts')]);
  return {
    planIsolation: plan.planIsolation as NonNullable<Deps['planIsolation']>,
    applyPlan: plan.applyPlan as NonNullable<Deps['applyPlan']>,
    match: fonts.match as unknown as NonNullable<Deps['match']>,
    fallback: fonts.fallback as unknown as NonNullable<Deps['fallback']>,
    figmaBaselines: fonts.figmaBaselines as unknown as NonNullable<Deps['figmaBaselines']>,
    aeFirstBaseline: fonts.aeFirstBaseline as unknown as NonNullable<Deps['aeFirstBaseline']>,
    predictLines: fonts.predictLines as unknown as NonNullable<Deps['predictLines']>,
    lineInk: fonts.lineInk as unknown as NonNullable<Deps['lineInk']>,
    fontVersion: fonts.fontVersion as unknown as NonNullable<Deps['fontVersion']>,
    buildMismatch: fonts.buildMismatch as unknown as NonNullable<Deps['buildMismatch']>,
    isFigmaBuild: fonts.isFigmaBuild as unknown as NonNullable<Deps['isFigmaBuild']>,
    rasterizePaint: raster.rasterizePaint as unknown as NonNullable<Deps['rasterizePaint']>,
    missing: [],
  };
}

interface SceneCounts {
  layers: number;
  texts: number;
  vectors: number;
  images: number;
  depth: number;
  bytes: number;
}

function sceneCounts(scene: FigmaScene, bytes: number): SceneCounts {
  const c: SceneCounts = { layers: 0, texts: 0, vectors: 0, images: 0, depth: 0, bytes };
  const refs = new Set<string>();
  const stack: { n: Record<string, unknown>; d: number }[] = (scene.nodes as unknown as Record<string, unknown>[]).map((n) => ({ n, d: 1 }));
  while (stack.length > 0) {
    const { n, d } = stack.pop() as { n: Record<string, unknown>; d: number };
    c.layers++;
    c.depth = Math.max(c.depth, d);
    const type = n.type;
    if (type === 'TEXT') c.texts++;
    if (type === 'VECTOR' || type === 'STAR' || type === 'REGULAR_POLYGON' || type === 'LINE' || type === 'BOOLEAN_OPERATION') c.vectors++;
    for (const key of ['fills', 'strokes']) {
      const paints = n[key];
      if (!Array.isArray(paints)) continue;
      for (const p of paints as Record<string, unknown>[]) {
        if (p && p.type === 'IMAGE') {
          const ref = p.imageRef ?? p.imageHash;
          if (typeof ref === 'string') refs.add(ref);
        }
      }
    }
    const kids = n.children;
    if (Array.isArray(kids)) for (const k of kids as Record<string, unknown>[]) stack.push({ n: k, d: d + 1 });
  }
  c.images = refs.size;
  return c;
}

function payloadBytes(input: string): number {
  if (!existsSync(input)) return 0;
  const st = statSync(input);
  if (!st.isDirectory()) return st.size;
  return readdirSync(input)
    .filter((f) => f.endsWith('.json'))
    .reduce((n, f) => n + statSync(path.join(input, f)).size, 0);
}

function dryRunResult(ctx: CommandContext, scene: FigmaScene, input: string, normItems: ReportItem[]): CommandResult {
  const stage = ctx.spec.stage;
  const counts = sceneCounts(scene, payloadBytes(input));
  const items: ReportItem[] = [...normItems];
  const over: string[] = [];
  for (const [k, limit] of Object.entries(PAYLOAD_THRESHOLDS) as [keyof SceneCounts, number][]) {
    if (counts[k] > limit) {
      over.push(k);
      items.push(item('warn', 'PAYLOAD_THRESHOLD', stage, `${k}: ${counts[k]} is above the payload threshold ${limit}; expect a slow build and a crowded comp (split the frame, flatten with + or rasterize with *)`, { data: { metric: k, value: counts[k], threshold: limit } }));
    }
  }
  if (counts.layers > 150) items.push(item('info', 'PAYLOAD_THRESHOLD', stage, `layers: ${counts.layers} nodes is above the layer budget's warn threshold 150 (10.18); the planner combines vector-only groups above 400 and refuses above 1000 without --force`, { data: { metric: 'layerBudget', value: counts.layers, threshold: 150 } }));
  const line = `scene ${scene.fileKey} (${scene.access}, version ${scene.version}): ${counts.layers} nodes, ${counts.texts} text, ${counts.vectors} vector, ${counts.images} image(s), depth ${counts.depth}, ${(counts.bytes / 1024).toFixed(0)} KB`;
  items.push(item('info', 'IMPORT_DRY_RUN', stage, `--dry-run: ${line}; no IR written`, { data: { counts, thresholds: PAYLOAD_THRESHOLDS } }));
  const payload = { scene: { fileKey: scene.fileKey, version: scene.version, access: scene.access, roots: scene.nodes.map((n) => (n as { id?: string }).id) }, counts, thresholds: PAYLOAD_THRESHOLDS, over };
  // no IR is written: the report goes where the IR would have gone (-o), else the working directory, never into the input's folder
  const outArg = str(ctx, 'out');
  const reportDir = outArg !== undefined ? path.dirname(resolvePath(ctx, outArg)) : ctx.io.cwd;
  return { items, payload, text: `${line}${over.length > 0 ? `\nabove the payload thresholds: ${over.join(', ')}` : ''}`, reportDir };
}

/** aeb import figma <nodes.json|url|dir> --source rest|mcp -o <ir> ... */
export async function runImportFigma(ctx: CommandContext): Promise<CommandResult> {
  const fig = (await import('../figma/index.ts')) as FigmaModule;
  const stage = ctx.spec.stage;
  const arg = ctx.positionals[0] as string;
  const source = str(ctx, 'source');
  if (source !== undefined && source !== 'rest' && source !== 'mcp') throw new CliError(CLI_CODES.usage, `--source expects rest or mcp, got ${JSON.stringify(source)}`);
  const components = str(ctx, 'components');
  if (components !== undefined && components !== 'shared' && components !== 'inline') throw new CliError(CLI_CODES.usage, `--components expects shared or inline, got ${JSON.stringify(components)}`);
  const fallbackArg = str(ctx, 'fallback');
  if (fallbackArg !== undefined && fallbackArg !== 'svg') throw new CliError(CLI_CODES.usage, `--fallback expects svg, got ${JSON.stringify(fallbackArg)}`);
  const pixelScale = pixelScaleFlag(ctx);
  const fps = fpsFlag(ctx, 30);
  const durationFrames = durationFlag(ctx, fps, Math.round(fps * 5));
  const pre: ReportItem[] = [];

  // the payload: a URL (or file key) through the REST cache, a dump directory, or a file
  let input: string;
  const isRef = /^https?:\/\//i.test(arg) || (!existsSync(resolvePath(ctx, arg)) && /^[A-Za-z0-9]{10,}$/.test(arg));
  if (isRef) {
    if (source === 'mcp') throw new CliError(CLI_CODES.usage, '--source mcp reads a dump directory, not a URL');
    let ref: { fileKey: string; nodeIds: string[] };
    try {
      ref = fig.parseFigmaRef(arg);
    } catch (err) {
      return failure(moduleError(err, stage) ?? [item('error', CLI_CODES.inputUnreadable, stage, String(err))], ctx.io.cwd);
    }
    if (ref.nodeIds.length === 0) throw new CliError(CLI_CODES.usage, `${arg} names no node (add ?node-id=12-34 to the URL)`);
    const cached = cachedNodes(ctx.io.cwd, ref.fileKey, ref.nodeIds, fig);
    if (cached) input = cached;
    else if (!flag(ctx, 'fetch')) {
      return failure([item('error', 'BUDGET_BLOCKED', stage, `no cached nodes response for ${ref.fileKey} ${ref.nodeIds.join(',')} under .aeb/cache/figma/; fetching spends Tier 1 budget, so run aeb figma fetch or pass --fetch (or use the MCP dump, aeb figma mcp)`)], ctx.io.cwd);
    } else {
      try {
        const fetchItems: ReportItem[] = [];
        const opts = { ...fetchOptions(ctx, ref.fileKey, ref.nodeIds, true), dryRun: false };
        const res = await fig.fetch(opts, { home: homeDir(ctx), cwd: ctx.io.cwd, env: ctx.io.env as NodeJS.ProcessEnv, report: fetchItems });
        pre.push(...fetchItems);
        input = res.nodesPath;
      } catch (err) {
        return failure(moduleError(err, stage) ?? [item('error', CLI_CODES.failed, stage, (err as Error).message)], ctx.io.cwd);
      }
    }
  } else {
    input = resolvePath(ctx, arg);
    if (!existsSync(input)) throw new CliError(CLI_CODES.inputUnreadable, `${input} does not exist`);
    const isDir = statSync(input).isDirectory();
    if (isDir && source === 'rest') throw new CliError(CLI_CODES.usage, `${display(input, ctx.io.cwd)} is a directory: a dump directory is --source mcp`);
  }

  // normalize. An MCP dump's inline images are decoded into the IR's assets folder (<name>.assets/<hash>.<ext>), not into
  // the dump folder, which may be a committed fixture or a read-only share.
  let scene: FigmaScene;
  const normItems: ReportItem[] = [];
  const dumpDir = statSync(input).isDirectory();
  // (a dry run writes nothing: its images go to a temporary folder that is removed afterwards)
  const dry = flag(ctx, 'dry-run');
  const imgDir = !dumpDir ? undefined : dry ? mkdtempSync(path.join(os.tmpdir(), 'aeb-mcp-img-')) : assetDirFor(irOutPath(ctx, `${path.basename(input)}.json`));
  try {
    scene = fig.normalize(input, { report: normItems, ...(imgDir ? { imgDir } : {}) });
  } catch (err) {
    const errs = moduleError(err, stage);
    if (!errs) throw err;
    const outArg = str(ctx, 'out');
    return failure([...pre, ...errs], outArg !== undefined ? path.dirname(resolvePath(ctx, outArg)) : ctx.io.cwd);
  } finally {
    if (dry && imgDir) rmSync(imgDir, { recursive: true, force: true });
  }
  if (source !== undefined && scene.access !== source) {
    pre.push(item('warn', 'IMPORT_SOURCE_MISMATCH', stage, `--source ${source} was given but ${display(input, ctx.io.cwd)} is a ${scene.access === 'mcp' ? 'MCP dump' : 'REST response'}; it was imported as one`));
  }
  if (flag(ctx, 'dry-run')) return dryRunResult(ctx, scene, input, [...pre, ...normItems]);

  const out = irOutPath(ctx, scene.access === 'mcp' && statSync(input).isDirectory() ? `${path.basename(input)}.json` : input);
  const opts: Partial<import('../figma/index.ts').FigmaImportOptions> = {
    pixelScale,
    fps,
    durationFrames,
    components: (components ?? 'shared') as 'shared' | 'inline',
    flattenPlainGroups: flag(ctx, 'flatten-plain-groups'),
    skipHidden: flag(ctx, 'skip-hidden'),
    rasters: flag(ctx, 'rasters'),
    outlineMissing: flag(ctx, 'outline-missing'),
    hardWrap: flag(ctx, 'hard-wrap'),
    strict: flag(ctx, 'strict'),
    force: flag(ctx, 'force'),
    keepEmpty: flag(ctx, 'keep-empty'),
    keep: list(str(ctx, 'keep')),
    noBoxSafety: flag(ctx, 'no-box-safety'),
    assetDir: assetDirFor(out),
    motionMap: fig.DEFAULT_MOTION_MAP,
  };
  if (flag(ctx, 'no-reference')) opts.reference = '';
  const extra: ReportItem[] = [...pre];
  if (flag(ctx, 'outline-missing')) extra.push(unsupported(stage, 'outline-missing', 'outlining text whose font is missing is not implemented by src/figma in this build (FONT_SUBSTITUTED lists the faces)'));
  if (flag(ctx, 'rasters')) extra.push(unsupported(stage, 'rasters', 'reference rasters are requested at dump time (aeb figma mcp --raster-ids ids, or aeb figma fetch --rasters); the import reads whatever the dump holds'));
  const deps = await figmaDeps();
  if (fallbackArg === 'svg') {
    // 9.2: nodes of a type the importer cannot build come in as their SVG_STRING export (aeb figma mcp --next --fallback svg)
    opts.fallback = 'svg';
    const svg = await import('../svg/index.ts');
    deps.importSvg = (text, o) => svg.importSvg(text, { ...svg.SVG_DEFAULTS, ...(o.name ? { name: o.name } : {}), ...(o.pixelScale ? { pixelScale: o.pixelScale } : {}) });
    if (scene.access !== 'mcp') extra.push(unsupported(stage, 'fallback svg', 'a REST response carries no SVG exports; the svg op is part of the MCP dump (aeb figma mcp --next --fallback svg)'));
    else if (!scene.svgs || Object.keys(scene.svgs).length === 0) extra.push(item('info', 'SVG_IMPORT_FALLBACK', stage, 'the dump holds no svg replies (every node was buildable, or the dump was taken without --fallback svg)'));
  }
  let doc: AeirProject;
  try {
    doc = await fig.importFigma(scene, opts, deps);
  } catch (err) {
    const errs = moduleError(err, stage);
    if (!errs) throw err;
    return failure([...normItems.filter((i) => !i.level.startsWith('info')), ...extra, ...errs], path.dirname(out), out);
  }
  copyImagesIntoAssets(doc, assetDirFor(out));
  return done(ctx, doc, out, extra);
}

/**
 * Copies every image asset that lives outside the IR's assets folder (a REST import reads them from the fetch cache,
 * .aeb/cache/figma/<key>/<version>/img/) into <name>.assets/img_<sha16>.<ext> and points Asset.path at the copy, as the
 * MCP and Lottie paths do. The build reads assets only from inside the IR's folder tree (ASSET_PATH_UNSAFE), so a cache
 * path beside work/ would otherwise be refused and imported as a placeholder.
 */
export function copyImagesIntoAssets(doc: AeirProject, assetDir: string): void {
  const root = path.resolve(assetDir);
  for (const a of doc.assets) {
    if (a.kind !== 'image' || /^[a-z][a-z0-9+.-]*:/i.test(a.path) && !/^[a-z]:[\\/]/i.test(a.path)) continue;
    const abs = path.resolve(a.path);
    if (abs === root || abs.startsWith(root + path.sep)) continue;
    let bytes: Buffer;
    try {
      bytes = readFileSync(abs);
    } catch {
      continue;
    }
    const sha = createHash('sha256').update(bytes).digest('hex');
    const ext = (path.extname(abs) || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '');
    const target = path.join(root, `img_${sha.slice(0, 16)}${ext}`);
    mkdirSync(root, { recursive: true });
    if (!existsSync(target)) writeFileSync(target, bytes);
    a.path = target;
  }
}

// ------------------------------------------------------------------------------------------------ svg and png

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    throw new CliError(CLI_CODES.inputUnreadable, `cannot read ${file}: ${(err as Error).message}`);
  }
}

/** aeb import svg <file.svg> -o <ir> [--rasters dir] [--reference png] [--scale] [--fps] [--duration] [--force] [--flatten-plain-groups]. */
export async function runImportSvg(ctx: CommandContext): Promise<CommandResult> {
  const svg = await import('../svg/index.ts');
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const text = readText(file);
  const out = irOutPath(ctx, file);
  const fps = fpsFlag(ctx, svg.SVG_DEFAULTS.fps);
  const opts: Partial<import('../svg/index.ts').SvgImportOptions> = {
    ...svg.SVG_DEFAULTS,
    file,
    assetDir: assetDirFor(out),
    pixelScale: pixelScaleFlag(ctx),
    fps,
    durationFrames: durationFlag(ctx, fps, svg.SVG_DEFAULTS.durationFrames),
    force: flag(ctx, 'force'),
    flattenPlainGroups: flag(ctx, 'flatten-plain-groups'),
  };
  const reference = str(ctx, 'reference');
  if (reference !== undefined) opts.reference = resolvePath(ctx, reference);
  const rasters = str(ctx, 'rasters');
  if (rasters !== undefined) opts.rasters = resolvePath(ctx, rasters);
  let doc: AeirProject;
  try {
    doc = svg.importSvg(text, opts);
  } catch (err) {
    const errs = moduleError(err, ctx.spec.stage);
    if (!errs) throw err;
    return failure(errs, path.dirname(out), out);
  }
  return done(ctx, doc, out);
}

/** Width and height from a PNG's IHDR, or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = dv.getUint32(16);
  const height = dv.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

const xmlAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** aeb import png <file.png> -o <ir> [--scale n]: one footage layer plus the reference plate. */
export async function runImportPng(ctx: CommandContext): Promise<CommandResult> {
  const svg = await import('../svg/index.ts');
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(file));
  } catch (err) {
    throw new CliError(CLI_CODES.inputUnreadable, `cannot read ${file}: ${(err as Error).message}`);
  }
  const size = pngSize(bytes);
  if (!size) throw new CliError(CLI_CODES.inputUnreadable, `${file} is not a PNG (no PNG signature and IHDR)`);
  const scale = pixelScaleFlag(ctx);
  const out = irOutPath(ctx, file);
  const name = path.basename(file).replace(/\.png$/i, '');
  // the design size is the PNG's pixel size divided by its pixel scale; importSvg multiplies it back, so the comp
  // is the PNG's pixel size and the footage layer sits at 100% (exportScale = scale)
  const w = size.width / scale;
  const h = size.height / scale;
  const wrapper =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<image id="${xmlAttr(name)}" x="0" y="0" width="${w}" height="${h}" href="data:image/png;base64,${Buffer.from(bytes).toString('base64')}"/></svg>`;
  let doc: AeirProject;
  try {
    doc = svg.importSvg(wrapper, { ...svg.SVG_DEFAULTS, name, assetDir: assetDirFor(out), pixelScale: scale, reference: file });
  } catch (err) {
    const errs = moduleError(err, ctx.spec.stage);
    if (!errs) throw err;
    return failure(errs, path.dirname(out), out);
  }
  doc.meta.source = { kind: 'svg', file, sha256: createHash('sha256').update(bytes).digest('hex') };
  doc.meta.generator = `${doc.meta.generator} (aeb import png)`;
  return done(ctx, doc, out);
}

// ------------------------------------------------------------------------------------------------ lottie

/** aeb import lottie <file.json> -o <ir>. */
export async function runImportLottie(ctx: CommandContext): Promise<CommandResult> {
  const lottie = await import('../lottie/index.ts');
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const text = readText(file);
  const out = irOutPath(ctx, file);
  const baseDir = path.dirname(file);
  // section 15: a downloaded Lottie is untrusted. Its image paths are read only when they name a file inside the Lottie's
  // own folder: no URL, no absolute or drive-relative path, no '..' segment, and the real path (symlinks resolved) must
  // stay under the folder's real path
  const refused: string[] = [];
  const baseReal = (() => {
    try {
      return realpathSync(baseDir);
    } catch {
      return path.resolve(baseDir);
    }
  })();
  const readFile = (rel: string): Uint8Array | undefined => {
    const norm = rel.replace(/\\/g, '/');
    if (/^[a-z][a-z0-9+.-]*:/i.test(rel) || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || norm.split('/').some((seg) => seg === '..')) {
      if (!/^data:/i.test(rel)) refused.push(rel);
      return undefined;
    }
    const p = path.resolve(baseDir, rel);
    try {
      if (!existsSync(p) || !statSync(p).isFile()) return undefined;
      const real = realpathSync(p);
      if (real !== baseReal && !real.startsWith(baseReal + path.sep)) {
        refused.push(rel);
        return undefined;
      }
      return new Uint8Array(readFileSync(real));
    } catch {
      return undefined;
    }
  };
  let res: ReturnType<typeof lottie.importLottieWithFiles>;
  try {
    res = lottie.importLottieWithFiles(text, { file, readFile });
  } catch (err) {
    const errs = moduleError(err, ctx.spec.stage);
    if (!errs) throw err;
    return failure(errs, path.dirname(out), out);
  }
  const { doc, files } = res;
  const assetDir = assetDirFor(out);
  const embedded = new Set(Object.keys(files));
  for (const [rel, bytes] of Object.entries(files)) {
    const target = path.join(assetDir, path.basename(rel));
    mkdirSync(assetDir, { recursive: true });
    writeFileSync(target, bytes);
    for (const a of doc.assets) if (a.path === rel) a.path = target;
  }
  // external images inside the Lottie's folder are copied into the IR's assets folder, so the build never reads outside
  // the IR's own tree; anything else stays a path the build refuses (ASSET_PATH_UNSAFE) and imports as a placeholder
  for (const a of doc.assets) {
    if (path.isAbsolute(a.path) && a.path.startsWith(assetDir + path.sep)) continue;
    if (embedded.has(a.path) || /^[a-z][a-z0-9+.-]*:/i.test(a.path)) continue;
    const bytes = readFile(a.path);
    if (bytes) {
      const target = path.join(assetDir, path.basename(a.path.replace(/\\/g, '/')));
      mkdirSync(assetDir, { recursive: true });
      writeFileSync(target, bytes);
      a.path = target;
    }
  }
  for (const rel of [...new Set(refused)]) {
    doc.report.push({ level: 'warn', code: 'LOTTIE_ASSET_UNREAD', stage: ctx.spec.stage, message: `image path ${JSON.stringify(rel)} points outside the Lottie file's folder (a URL, an absolute path or a '..' segment); it was not read, and the layer imports as a placeholder`, data: { path: rel, reason: 'outside the Lottie folder' } });
  }
  return done(ctx, doc, out);
}
