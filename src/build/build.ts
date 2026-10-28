// buildAe: IR to the handoff bundle of ARCHITECTURE.md section 6.1.
//
// Order: validate the input (refuse on errors unless force), compileAe (every key gets its exact `ae` block; the track
// kinds come from matchnames.json through typed-map), planIsolation with stage 'build' when src/plan exists (only ctOff
// decisions are applied; any other kind is BUILD_PLAN_DRIFT, section 3.2; without a planner PLAN_SKIPPED is a warning),
// lint the compiled document, apply the expression policy of section 15 to the build copy only (Snapshot.doc keeps every
// expression), read and hash image assets, toBuildDoc, generate one .ffx per distinct stop list and paint kind, chunk,
// write the manifest literal, the exporter config and the entry, copy the runtime from runtime/dist (refused with
// RUNTIME_MISSING when a file is absent), gate every .jsx and the entry's resolved include concatenation (nothing is
// written when one fails), write the folder, then the snapshot and expected.export.json under .aeb/builds/<buildId>/.
// Update builds (opts.update) are Phase 3 and refused here; updatePlan is the stub of update.ts.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { ulid } from 'ulid';
import type { AeirProject, BuildDoc, BuildResult, GradientStops, Layer, PlanDecision, PlanOptions, ReportItem, Snapshot } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { compileAe, type TrackInfo } from '../shared/index.ts';
import { lookup } from '../ae/matchnames.ts';
import { qualifyPointer, toMatchPath } from '../ae/typed-map.ts';
import { get as calibrationGet, targets as calibrationTargets, targetKey } from '../calibration.ts';
import { astGate, resolveIncludes, type GateResult } from './ast-gate.ts';
import { toBuildDoc } from './build-doc.ts';
import { chunk, DEFAULT_CHUNK_BYTES, DEFAULT_LINE_CHARS } from './chunk.ts';
import { lineSeparatorCount } from './escape.ts';
import { BuildError } from './errors.ts';
import { expectedExport, fingerprints } from './expected.ts';
import { findPlaceholders, genFfx } from './ffx.ts';
import {
  calibrationEntries,
  ENTRY_LIBS,
  entryText,
  exportConfigText,
  LIB_ORDER,
  manifestChunk,
  manifestText,
  sha256hex,
  type ManifestAsset,
  type ManifestLiteral,
} from './manifest.ts';
import { predict, readmeRun, reportMd } from './report.ts';
import { assetExt, bundleName, lintPath, nameFromDir, slugFromSha } from './slug.ts';

export interface Planner {
  planIsolation: (doc: AeirProject, opts: PlanOptions) => PlanDecision[];
  applyPlan: (doc: AeirProject, decisions: PlanDecision[]) => AeirProject;
}

export interface BuildOptions {
  out: string; // handoff/<name>-<nn>
  name?: string; // default: the out folder name without -<nn>, else the IR name
  update?: string; // base build directory: an update build (Phase 3; refused for now)
  buildId?: string; // default a fresh ULID
  aeTarget?: string; // default doc.meta.aeTarget, else '26.5'
  os?: string; // calibration OS for the target: default 'mac'
  stateDir?: string; // default <cwd>/.aeb
  runtimeDir?: string; // default AEB_RUNTIME_DIR, runtime/dist of the repo, or runtime/ beside the bundle
  assetRoot?: string; // where Asset.path resolves; default cwd
  overwrite?: boolean; // allow a non-empty output folder
  force?: boolean; // build despite validation errors
  strictProbes?: boolean; // refuse when the target has no measured calibration
  allowExpressions?: boolean;
  rollback?: boolean;
  stopOnError?: boolean;
  assumeDefaults?: boolean;
  evidenceAep?: boolean; // default true
  channel?: 'auto' | 'file' | 'folders';
  anyProject?: boolean;
  frames?: number[]; // evidence frames of comps[0]; default 0 and the last frame
  exportScope?: 'full' | 'delta';
  exportFull?: boolean;
  exportChannel?: 'file' | 'folders' | 'pages';
  chunkBytes?: number; // default runtime.chunkBytes for the target
  lineChars?: number; // default runtime.lineChars for the target
  planner?: Planner; // inject the isolation planner (tests, or the CLI once src/plan exists)
}

const STAGE = 'build';

function moduleDir(): string {
  if (typeof __dirname !== 'undefined') return __dirname;
  return path.dirname(fileURLToPath(import.meta.url));
}

/** The isolation planner from src/plan when that module exists beside this one; null otherwise. */
export function loadPlanner(): Planner | null {
  const dir = moduleDir();
  const file = path.resolve(dir, '../plan/index.ts');
  if (!existsSync(file)) return null;
  try {
    const mod = createRequire(path.join(dir, 'build.ts'))(file) as Partial<Planner>;
    if (typeof mod.planIsolation === 'function' && typeof mod.applyPlan === 'function') return { planIsolation: mod.planIsolation, applyPlan: mod.applyPlan };
  } catch {
    // a planner that fails to load is reported as skipped, never half-applied
  }
  return null;
}

/**
 * The runtime folder candidates for the layout this module runs from: src/build/build.ts uses the repo's runtime/dist
 * (../../runtime/dist); the bundled CLI (dist/aeb.cjs, so the module directory is <repo>/dist) uses dist/runtime and then
 * the repo's runtime/dist (../runtime/dist). A path outside the clone is never a candidate unless AEB_RUNTIME_DIR names it.
 */
export function runtimeCandidates(dir: string = moduleDir()): string[] {
  const out: string[] = [];
  const env = process.env['AEB_RUNTIME_DIR'];
  if (env) out.push(path.resolve(env));
  const parent = path.basename(path.dirname(dir));
  if (path.basename(dir) === 'build' && parent === 'src') out.push(path.resolve(dir, '../../runtime/dist'));
  else out.push(path.resolve(dir, 'runtime'), path.resolve(dir, '../runtime/dist'));
  return out;
}

/**
 * runtime/dist (aeb-runtime.jsx, aeb-export.jsx, lib/*.jsx): an explicit folder is the only candidate when given;
 * otherwise AEB_RUNTIME_DIR, then the layout's own candidates (runtimeCandidates), whichever holds aeb-runtime.jsx.
 */
export function findRuntimeDir(explicit?: string): string | null {
  if (explicit !== undefined) return existsSync(path.join(explicit, 'aeb-runtime.jsx')) ? path.resolve(explicit) : null;
  const candidates = runtimeCandidates();
  // A candidate must hold every runtime file: dist/runtime beside the bundled CLI carries only the two
  // concatenated .jsx files until scripts/build-dist.mjs copies lib/ too, so the bundled CLI falls through to
  // the repo's runtime/dist. A partial folder is returned only when no complete one exists, so the
  // RUNTIME_MISSING refusal names the missing files.
  let partial: string | null = null;
  for (const c of candidates) {
    if (!c || !existsSync(path.join(c, 'aeb-runtime.jsx'))) continue;
    if (runtimeComplete(c)) return c;
    partial ??= c;
  }
  return partial;
}

function runtimeComplete(dir: string): boolean {
  return runtimeMissing(dir).length === 0;
}

/** The runtime files a bundle needs that `dir` lacks: every LIB_ORDER file and aeb-export.jsx. */
export function runtimeMissing(dir: string): string[] {
  const need = [...LIB_ORDER.map((f) => (f === 'aeb-runtime.jsx' ? f : `lib/${f}`)), 'aeb-export.jsx'];
  return need.filter((f) => !existsSync(path.join(dir, ...f.split('/'))));
}

// The identifiers an After Effects expression may reference without declaring them (the expression language globals,
// the layer and property attributes it exposes, and the ES3 built-ins it inherits). Anything else (app, system, $,
// File, Folder, eval, Function, callSystem, ...) is host access, and the expression is dropped (section 15).
export const AE_EXPRESSION_GLOBALS: ReadonlySet<string> = new Set([
  // ES3 built-ins
  'Math', 'Number', 'String', 'Array', 'Boolean', 'Date', 'Object', 'RegExp', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'undefined', 'NaN', 'Infinity',
  // global objects and time
  'thisComp', 'thisLayer', 'thisProperty', 'thisProject', 'time', 'value', 'comp', 'footage', 'colorDepth', 'posterizeTime',
  'timeToFrames', 'framesToTime', 'timeToTimecode', 'timeToFeetAndFrames', 'timeToNTSCTimecode', 'timeToCurrentFormat',
  // vector math, random, interpolation, color
  'add', 'sub', 'mul', 'div', 'clamp', 'dot', 'cross', 'normalize', 'length', 'lookAt', 'seedRandom', 'random', 'gaussRandom',
  'noise', 'degreesToRadians', 'radiansToDegrees', 'linear', 'ease', 'easeIn', 'easeOut', 'rgbToHsl', 'hslToRgb', 'hexToRgb',
  // property attributes and methods
  'wiggle', 'temporalWiggle', 'smooth', 'loopIn', 'loopOut', 'loopInDuration', 'loopOutDuration', 'valueAtTime',
  'velocity', 'velocityAtTime', 'speed', 'speedAtTime', 'numKeys', 'key', 'nearestKey', 'propertyIndex', 'propertyGroup',
  'points', 'inTangents', 'outTangents', 'isClosed', 'createPath', 'pointOnPath', 'tangentOnPath', 'normalOnPath',
  // layer attributes and methods
  'index', 'name', 'width', 'height', 'inPoint', 'outPoint', 'startTime', 'hasParent', 'parent', 'hasVideo', 'hasAudio',
  'active', 'enabled', 'audioActive', 'source', 'sourceTime', 'sourceRectAtTime', 'sampleImage', 'effect', 'mask', 'content',
  'layer', 'marker', 'text', 'transform', 'anchorPoint', 'position', 'scale', 'rotation', 'opacity', 'orientation',
  'xRotation', 'yRotation', 'zRotation', 'toComp', 'fromComp', 'toWorld', 'fromWorld', 'toCompVec', 'fromCompVec',
  'toWorldVec', 'fromWorldVec', 'fromCompToSurface', 'timeRemap', 'audioLevels', 'motionTile', 'pointOfInterest',
]);

/** The undeclared identifiers an ES3 expression program references that the AE allowlist does not hold. */
export function expressionForeignGlobals(program: unknown): string[] {
  const declared = new Set<string>();
  const used: string[] = [];
  const stack: unknown[] = [program];
  while (stack.length) {
    const n = stack.pop() as Record<string, unknown> | null;
    if (!n || typeof n !== 'object') continue;
    if (Array.isArray(n)) {
      for (const x of n) stack.push(x);
      continue;
    }
    const type = n['type'];
    if (type === 'VariableDeclarator') declared.add(String((n['id'] as Record<string, unknown>)['name']));
    if (type === 'FunctionDeclaration' || type === 'FunctionExpression') {
      const id = n['id'] as Record<string, unknown> | null;
      if (id) declared.add(String(id['name']));
      for (const p of n['params'] as Record<string, unknown>[]) declared.add(String(p['name']));
    }
    if (type === 'CatchClause' && n['param']) declared.add(String((n['param'] as Record<string, unknown>)['name']));
    if (type === 'Identifier') {
      used.push(String(n['name']));
      continue;
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      // a non-computed member name or an object key is not a reference
      if (type === 'MemberExpression' && k === 'property' && n['computed'] !== true) continue;
      if (type === 'Property' && k === 'key') continue;
      if (type === 'VariableDeclarator' && k === 'id') continue;
      if ((type === 'FunctionDeclaration' || type === 'FunctionExpression') && (k === 'id' || k === 'params')) continue;
      if (type === 'CatchClause' && k === 'param') continue;
      if ((type === 'BreakStatement' || type === 'ContinueStatement' || type === 'LabeledStatement') && k === 'label') continue;
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return [...new Set(used.filter((u) => !declared.has(u) && !AE_EXPRESSION_GLOBALS.has(u)))].sort();
}

// TrackInfo for compileAe from the matchnames row behind a pointer (typed-map), so the build never relies on a second
// table; undefined falls back to shared's built-in kinds.
function kindOf(pointer: string, layer: Layer): TrackInfo | undefined {
  try {
    const mp = toMatchPath(qualifyPointer(layer as never, pointer));
    const row = lookup((mp[mp.length - 1] as string).replace(/:\d+$/, ''));
    switch (row?.type) {
      case 'OneD':
        return { kind: 'oneD', arity: 1 };
      case 'TwoD':
        return { kind: 'multiD', arity: 2 };
      case 'ThreeD':
        return { kind: 'multiD', arity: 3 };
      case 'TwoDSpatial':
        return { kind: 'spatial', arity: 1, tanDims: 2 };
      case 'ThreeDSpatial':
        return { kind: 'spatial', arity: 1, tanDims: 3 };
      case 'Color':
        return { kind: 'color', arity: 1 };
      case 'Shape':
        return { kind: 'shape', arity: 1 };
      case undefined:
      case null:
        return undefined;
      default:
        return { kind: 'hold', arity: 0 };
    }
  } catch {
    return undefined;
  }
}

function item(level: ReportItem['level'], code: string, message: string, at?: string, extra: Partial<ReportItem> = {}): ReportItem {
  const r: ReportItem = { level, code, stage: STAGE, message, ...extra };
  if (at !== undefined) r.at = at;
  return r;
}

// Section 15: expressions reach AE only with allowExpressions, from a motion or ae source, after an ES3 parse.
// Everything else is removed from the build copy (the IR on disk keeps it) and reported.
function expressionPolicy(doc: AeirProject, allow: boolean): ReportItem[] {
  const out: ReportItem[] = [];
  const sourceOk = doc.meta.source.kind === 'motion' || doc.meta.source.kind === 'ae';
  doc.comps.forEach((comp, ci) => {
    const stack: { node: unknown; at: string }[] = comp.layers.map((l, li) => ({ node: l, at: `/comps/${ci}/layers/${li}` }));
    while (stack.length) {
      const { node, at } = stack.pop() as { node: unknown; at: string };
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        node.forEach((x, i) => stack.push({ node: x, at: `${at}/${i}` }));
        continue;
      }
      const o = node as Record<string, unknown>;
      if (typeof o['expression'] === 'string' && ('k' in o || Array.isArray(o['keys']))) {
        let reason = '';
        if (!allow) reason = 'expressions are emitted only with --allow-expressions';
        else if (!sourceOk) reason = `expressions are emitted only from a motion or ae source, not ${doc.meta.source.kind}`;
        else {
          try {
            const program = parse(o['expression'] as string, { ecmaVersion: 3, sourceType: 'script', allowReturnOutsideFunction: true });
            const foreign = expressionForeignGlobals(program);
            if (foreign.length) reason = `the expression references ${foreign.join(', ')}, outside the After Effects expression globals`;
          } catch (e) {
            reason = `the expression is not ES3: ${(e as Error).message}`;
          }
        }
        if (reason) {
          delete o['expression'];
          out.push(item('warn', 'EXPRESSION_DROPPED', `${reason}; the expression stays in the IR and is not built`, `${at}/expression`));
        }
      }
      for (const k of Object.keys(o)) if (k !== 'origin' && k !== 'ae') stack.push({ node: o[k], at: `${at}/${k}` });
    }
  });
  return out;
}

function separatorReports(build: BuildDoc): ReportItem[] {
  const out: ReportItem[] = [];
  const stack: { node: unknown; at: string }[] = [{ node: build, at: '' }];
  while (stack.length) {
    const { node, at } = stack.pop() as { node: unknown; at: string };
    if (typeof node === 'string') {
      if (lineSeparatorCount(node)) out.push(item('warn', 'TEXT_LINE_SEPARATOR_REPLACED', 'U+2028 or U+2029 written as U+FFFD (ExtendScript reads U+2028 as a line terminator, measured)', at));
      continue;
    }
    if (!node || typeof node !== 'object') continue;
    for (const [k, v] of Object.entries(node)) stack.push({ node: v, at: `${at}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}` });
  }
  return out;
}

function pngSize(bytes: Buffer): { w: number; h: number } | null {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.toString('latin1', 12, 16) === 'IHDR') {
    return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
  }
  return null;
}

function numberCal(key: string, aeTarget: string, os: string, fallback: number): number {
  try {
    const v = calibrationGet(key, aeTarget, os).value;
    return typeof v === 'number' ? v : fallback;
  } catch {
    return fallback;
  }
}

function isEmptyDir(dir: string): boolean {
  return !existsSync(dir) || (statSync(dir).isDirectory() && readdirSync(dir).length === 0);
}

interface OutFile {
  rel: string;
  data: string | Buffer;
  ascii?: boolean;
}

/** Build the handoff bundle for an IR document (section 6.1). Synchronous; throws BuildError on a refusal. */
export function buildAe(doc: AeirProject, opts: BuildOptions): BuildResult {
  if (!opts || typeof opts.out !== 'string' || !opts.out) throw new BuildError('BUILD_OPTIONS', 'buildAe needs opts.out (the handoff folder)');
  if (opts.update !== undefined) {
    throw new BuildError('UPDATE_UNSUPPORTED', `update builds (--update ${opts.update}) arrive in Phase 3 (section 11.4); updatePlan is still a stub`);
  }
  const report: ReportItem[] = [];
  const outDir = path.resolve(opts.out);
  if (!opts.overwrite && !isEmptyDir(outDir)) throw new BuildError('BUILD_DIR_NOT_EMPTY', `${outDir} is not empty; pick a new handoff folder (handoff/<name>-<nn+1>)`);
  const name = opts.name !== undefined ? bundleName(opts.name) : (nameFromDir(outDir) ?? bundleName(doc.meta.name));
  const buildId = opts.buildId ?? ulid();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(buildId)) throw new BuildError('BUILD_OPTIONS', `buildId ${JSON.stringify(buildId)} is not a ULID-like token`);
  const aeTarget = opts.aeTarget ?? doc.meta.aeTarget ?? '26.5';
  const os = opts.os ?? 'mac';
  const chunkBytes = opts.chunkBytes ?? numberCal('runtime.chunkBytes', aeTarget, os, DEFAULT_CHUNK_BYTES);
  const lineChars = opts.lineChars ?? numberCal('runtime.lineChars', aeTarget, os, DEFAULT_LINE_CHARS);

  // ---- validate the input
  const invalid = validate(doc, STAGE);
  if (invalid.length && !opts.force) throw new BuildError('IR_INVALID', `the document does not match the IR schema (${invalid.length} problem(s)); run aeb validate`, invalid);
  report.push(...invalid);

  // ---- calibration target (6.7)
  const target = targetKey(aeTarget, os);
  const measuredTarget = calibrationTargets().includes(target);
  if (!measuredTarget) {
    if (opts.strictProbes) throw new BuildError('STRICT_PROBES', `no measured calibration for ${target}; run the probes on that machine or drop --strict-probes`);
    report.push(item('warn', 'CALIBRATION_DEFAULT', `no measured calibration for ${target}: the bundle carries the default entry and the runtime runs in conservative mode there`, undefined, { calibration: 'default' }));
  }

  // ---- compile, plan, compile
  let work = compileAe(doc, { kindOf: (pointer, layer) => kindOf(pointer, layer) });
  const planner = opts.planner ?? loadPlanner();
  if (planner) {
    const decisions = planner.planIsolation(work, { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: opts.force ?? false, stage: 'build' });
    // Section 3.2: at stage 'build' only ctOff may come back; anything else means the importer's or motion pass's plan
    // is stale, and the build refuses rather than restructure the document behind the human's back.
    const drift = decisions.filter((d) => d.kind !== 'ctOff');
    if (drift.length) {
      const kinds = [...new Set(drift.map((d) => d.kind))].sort();
      throw new BuildError(
        'BUILD_PLAN_DRIFT',
        `planIsolation (stage build) returned ${drift.length} decision(s) of kind ${kinds.join(', ')}; only ctOff is applied at build time. Re-run the import or motion pass so the plan is materialized in the IR`,
        drift.map((d) => item('error', 'BUILD_PLAN_DRIFT', `plan decision ${d.id} (${d.kind}) on ${d.target} at build time`, d.target, { data: { id: d.id, kind: d.kind, reason: d.reason } })),
      );
    }
    if (decisions.length) work = compileAe(planner.applyPlan(work, decisions), { kindOf: (pointer, layer) => kindOf(pointer, layer) });
  } else {
    report.push(item('warn', 'PLAN_SKIPPED', 'src/plan is not available, so planIsolation (stage build) did not run: CT and isolation are not re-checked and the document is emitted as imported'));
  }
  const lintItems = lint(work, 'ae', { stage: STAGE });
  const lintErrors = lintItems.filter((r) => r.level === 'error');
  if (lintErrors.length && !opts.force) throw new BuildError('IR_INVALID', `lint found ${lintErrors.length} error(s); run aeb validate`, lintItems);
  report.push(...lintItems.filter((r) => r.level !== 'info'));
  work.meta.buildId = buildId;
  work.meta.aeTarget = aeTarget as NonNullable<AeirProject['meta']['aeTarget']>;
  // The expression policy edits a copy: Snapshot.doc (the merge base) keeps every expression the IR had.
  const emit = structuredClone(work);
  report.push(...expressionPolicy(emit, opts.allowExpressions === true));

  if (opts.evidenceAep === false) {
    report.push(item('warn', 'EVIDENCE_CHANNEL', '--no-evidence-aep: with the write preference off (assumed, CLAUDE.md) the run saves no run-<nn>.aep and cannot write run.json, so aeb evidence ingest will find no run evidence; only the frames and the report palette remain'));
  }

  // ---- assets: read, hash, size
  const assetRoot = path.resolve(opts.assetRoot ?? process.cwd());
  const assetFiles = new Map<string, Buffer>();
  const manifestAssets: ManifestAsset[] = [];
  for (const a of emit.assets) {
    if (a.kind !== 'image') continue;
    const src = path.resolve(assetRoot, a.path);
    if (!existsSync(src)) {
      report.push(item('error', 'ASSET_MISSING', `image asset file not found: ${src}; the runtime will import a placeholder`, a.id));
      continue;
    }
    const bytes = readFileSync(src);
    const sha = sha256hex(bytes);
    if (sha !== a.sha256) {
      report.push(item('warn', 'ASSET_SHA_MISMATCH', `the file's sha256 is ${sha}, the IR says ${a.sha256}; the file's own hash names it`, a.id));
      a.sha256 = sha;
    }
    const size = pngSize(bytes);
    const footage = emit.footage.find((f) => f.source.kind === 'file' && f.source.asset === a.id);
    const alpha = footage && footage.source.kind === 'file' ? footage.source.alpha : 'STRAIGHT';
    const file = 'assets/' + slugFromSha(sha, assetExt(a.mime, a.path));
    assetFiles.set(file, bytes);
    manifestAssets.push({ id: 'img_' + sha.slice(0, 16), file, sha16: sha.slice(0, 16), bytes: bytes.length, w: a.w ?? size?.w ?? 0, h: a.h ?? size?.h ?? 0, alpha });
  }

  // ---- the BuildDoc, presets, chunks
  for (const a of emit.assets) {
    const w = work.assets.find((x) => x.id === a.id);
    if (w) w.sha256 = a.sha256;
  }
  const build = toBuildDoc(emit, { buildId, allowExpressions: opts.allowExpressions === true });
  report.push(...separatorReports(build));
  const files: OutFile[] = [];
  // regenerate each listed preset from the BuildDoc's own paints (the sha already identifies stops and kind)
  for (const p of build.presets) {
    const paint = findPaint(build, p.sha);
    if (!paint) throw new BuildError('PRESET_UNRESOLVED', `preset ${p.sha} has no paint in the BuildDoc`);
    const buf = genFfx(paint.stops, p.kind);
    const left = findPlaceholders(buf);
    if (left.length) throw new BuildError('PRESET_PLACEHOLDER', `preset ${p.file} carries placeholder text ${left.join(', ')}`);
    files.push({ rel: p.file, data: buf });
  }
  const chunks = chunk(build, { name, chunkBytes, lineChars });
  for (const c of chunks) {
    if (c.text.length > chunkBytes) report.push(item('warn', 'CHUNK_OVERSIZE', `${c.file} is ${c.text.length} bytes, above runtime.chunkBytes ${chunkBytes}: one layer alone exceeds the budget`, c.file));
    files.push({ rel: c.file, data: c.text, ascii: true });
  }

  // ---- runtime: a bundle with a missing runtime file would die in AE with LIB_MISSING, wasting the one-script slot and
  // leaving a broken hand-carry copy, so it is refused before anything is written.
  const runtimeDir = findRuntimeDir(opts.runtimeDir);
  if (!runtimeDir) {
    throw new BuildError('RUNTIME_MISSING', 'runtime/dist is missing (run npm run build, or set AEB_RUNTIME_DIR); nothing was written', [
      item('error', 'RUNTIME_MISSING', `no runtime folder found (looked in ${opts.runtimeDir !== undefined ? path.resolve(opts.runtimeDir) : runtimeCandidates().join(', ')})`),
    ]);
  }
  const missing = runtimeMissing(runtimeDir);
  if (missing.length) {
    throw new BuildError(
      'RUNTIME_MISSING',
      `${runtimeDir} lacks ${missing.join(', ')} (run npm run build); nothing was written`,
      missing.map((f) => item('error', 'RUNTIME_MISSING', `runtime file ${f} is missing from ${runtimeDir}`)),
    );
  }
  const libDir = path.join(runtimeDir, 'lib');
  // The entry includes the interpreter's own libs only; es3-shim.jsx ships in lib/ for hand-written helpers but is not
  // included, because it assigns enumerable Array.prototype members that would persist in AE's main engine.
  const libs: string[] = [...ENTRY_LIBS];
  const extra = readdirSync(libDir).filter((f) => f.endsWith('.jsx') && !(LIB_ORDER as readonly string[]).includes(f)).sort();
  for (const f of LIB_ORDER) {
    const src = f === 'aeb-runtime.jsx' ? path.join(runtimeDir, f) : path.join(libDir, f);
    files.push({ rel: `lib/${f}`, data: readFileSync(src, 'latin1'), ascii: true });
  }
  for (const f of extra) files.push({ rel: `lib/${f}`, data: readFileSync(path.join(libDir, f), 'latin1'), ascii: true });
  files.push({ rel: 'aeb-export.jsx', data: readFileSync(path.join(runtimeDir, 'aeb-export.jsx'), 'latin1'), ascii: true });

  // ---- manifest, exporter config, entry
  const firstComp = build.comps[0];
  const lastFrame = firstComp ? Math.max(0, firstComp.durationFrames - 1) : 0;
  const frames = [...new Set(opts.frames ?? (lastFrame > 0 ? [0, lastFrame] : [0]))].sort((a, b) => a - b);
  const manifest: ManifestLiteral = {
    buildId,
    aeTarget,
    mode: 'new',
    name,
    chunks: chunks.map((c) => manifestChunk(c.file, c.text)),
    assets: manifestAssets,
    presets: build.presets.map((p) => ({ sha: p.sha, file: p.file, kind: p.kind })),
    options: {
      rollback: opts.rollback ?? false,
      stopOnError: opts.stopOnError ?? false,
      assumeDefaults: opts.assumeDefaults ?? false,
      evidenceAep: opts.evidenceAep ?? true,
      channel: opts.channel ?? 'auto',
      anyProject: opts.anyProject ?? false,
      frames,
    },
    calibration: calibrationEntries(),
  };
  const manifestFile = `${name}.manifest.jsx`;
  const entryFile = `${name}.jsx`;
  files.push({ rel: manifestFile, data: manifestText(manifest, lineChars), ascii: true });
  files.push({
    rel: 'aeb-export.config.jsx',
    data: exportConfigText({ buildId, manifest: manifestFile, scope: opts.exportScope ?? 'delta', full: opts.exportFull ?? false, channel: opts.exportChannel ?? 'folders' }, lineChars),
    ascii: true,
  });
  files.push({ rel: entryFile, data: entryText({ name, buildId, libs }), ascii: true });
  for (const [rel, bytes] of assetFiles) files.push({ rel, data: bytes });

  // ---- gate every .jsx and lint every path before anything is written
  const gates: GateResult[] = [];
  for (const f of files) {
    const problems = lintPath(f.rel);
    if (problems.length) throw new BuildError('PATH_REJECTED', `emitted path ${f.rel}: ${problems.join('; ')}`);
    if (f.rel.endsWith('.jsx')) gates.push(astGate(f.rel, { text: f.data as string, lineChars, maxBytes: Math.max(1024 * 1024, chunkBytes) }));
  }
  // Section 6.9: the fully resolved concatenation of the entry, which is what AE compiles. It is gated as 'lib' (parse,
  // ASCII, separators, trailing commas): the inlined lib text has no path left to earn the lib/ exemption from the regex
  // guards, and every part of it already passed its own per-file gate above.
  const byRel = new Map(files.map((f) => [path.resolve('/bundle', f.rel), f]));
  const resolved = resolveIncludes(path.resolve('/bundle', entryFile), (abs) => {
    const f = byRel.get(abs);
    if (!f || typeof f.data !== 'string') throw new BuildError('SCRIPT_PARSE_ERROR', `${entryFile} includes ${path.relative('/bundle', abs)}, which the bundle does not hold`);
    return f.data;
  });
  gates.push(astGate(`${entryFile} (resolved includes)`, { text: resolved, kind: 'lib', lineChars, maxBytes: 16 * 1024 * 1024 }));
  const failed = gates.filter((g) => !g.ok);
  if (failed.length) {
    const items = failed.flatMap((g) => g.issues.map((i) => item('error', 'SCRIPT_PARSE_ERROR', `${g.file}: ${i.rule}: ${i.message}`, g.file, { data: { line: i.line, column: i.column } })));
    throw new BuildError('SCRIPT_PARSE_ERROR', `${failed.length} emitted file(s) failed the ES3 gate; nothing was written`, items);
  }

  // ---- expected export, fingerprints, snapshot
  const expected = expectedExport(build, { os, aeTarget });
  const fp = fingerprints(build, { os, aeTarget });
  if (fp.skipped.length) {
    report.push(item('info', 'PROPERTY_NOT_EMITTED', `${fp.skipped.length} typed field(s) have no After Effects property (for example ${fp.skipped[0]?.pointer}) and were not emitted`, fp.skipped[0]?.token, { data: fp.skipped }));
  }
  const stateDir = path.resolve(opts.stateDir ?? path.join(process.cwd(), '.aeb'));
  const snapDir = path.join(stateDir, 'builds', buildId);
  const snapshot: Snapshot = { buildId, doc: work, build, fingerprints: fp.fingerprints };
  const probeResults = measuredTarget ? `probes/results/${target}` : null;

  // ---- REPORT.md, README-RUN.txt, manifest.json
  const payloadBytes = chunks.reduce((n, c) => n + c.text.length, 0);
  const rates = {
    msPerShapeLayer: numberCal('runtime.msPerShapeLayer', aeTarget, os, 25),
    msPerTextLayer: numberCal('runtime.msPerTextLayer', aeTarget, os, 95),
    msPerPreset: numberCal('runtime.msPerPreset', aeTarget, os, 264),
    msPerPayloadMB: numberCal('runtime.msPerPayloadMB', aeTarget, os, 1500),
  };
  const prediction = predict(build, payloadBytes, rates);
  const reportText = reportMd({
    build,
    manifest,
    calibrationEntry: measuredTarget ? target : 'default',
    calibrationMeasured: measuredTarget,
    prediction,
    report,
    fingerprintCount: Object.values(fp.fingerprints).reduce((n, m) => n + Object.keys(m).length, 0),
    snapshotDir: snapDir,
    skippedProps: fp.skipped.length,
  });
  const readme = readmeRun({ name, buildId, aeTarget, frames, fps: firstComp?.fps ?? 30, compName: firstComp?.name ?? '', evidenceAep: opts.evidenceAep ?? true });
  const manifestJson = {
    aebManifest: 1,
    buildId,
    name,
    mode: 'new',
    aeTarget,
    os,
    irSha256: sha256hex(JSON.stringify(doc)),
    buildDocSha256: sha256hex(JSON.stringify(build)),
    entry: entryFile,
    manifest: manifestFile,
    exportConfig: 'aeb-export.config.jsx',
    chunks: chunks.map((c) => ({ ...manifestChunk(c.file, c.text), sha256: sha256hex(Buffer.from(c.text, 'latin1')) })),
    assets: manifestAssets,
    presets: manifest.presets,
    calibration: { entryForTarget: measuredTarget ? target : 'default', measuredTargets: calibrationTargets(), embedded: Object.keys(manifest.calibration) },
    probeResults,
    // The folder travels to the animator's machine, so it carries no absolute builder path: the runtime is named by
    // the libs it holds, and the snapshot by its location relative to the folder the build ran in.
    runtime: { libs, files: LIB_ORDER.map((f) => `lib/${f}`) },
    prediction,
    snapshot: portable(path.join(snapDir, 'snapshot.json')),
  };
  files.push({ rel: 'REPORT.md', data: reportText });
  files.push({ rel: 'README-RUN.txt', data: readme });
  files.push({ rel: 'manifest.json', data: JSON.stringify(manifestJson, null, 2) + '\n' });
  files.push({ rel: 'expected.export.json', data: JSON.stringify(expected, null, 2) + '\n' });

  // ---- write
  // EVIDENCE/ carries a README so the folder survives tools that drop empty folders on the way to the animator.
  files.push({ rel: 'EVIDENCE/README.txt', data: EVIDENCE_README });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(path.join(outDir, 'EVIDENCE'), { recursive: true });
  for (const f of files) {
    const dest = path.join(outDir, ...f.rel.split('/'));
    mkdirSync(path.dirname(dest), { recursive: true });
    if (typeof f.data === 'string') writeFileSync(dest, f.data, f.ascii ? 'ascii' : 'utf8');
    else writeFileSync(dest, f.data);
  }
  mkdirSync(snapDir, { recursive: true });
  const snapshotPath = path.join(snapDir, 'snapshot.json');
  const expectedPath = path.join(snapDir, 'expected.export.json');
  writeFileSync(snapshotPath, JSON.stringify(snapshot) + '\n', 'utf8');
  writeFileSync(expectedPath, JSON.stringify(expected, null, 2) + '\n', 'utf8');

  return {
    dir: outDir,
    buildId,
    entry: path.join(outDir, entryFile),
    manifest: path.join(outDir, manifestFile),
    exportConfig: path.join(outDir, 'aeb-export.config.jsx'),
    snapshot: snapshotPath,
    expected: expectedPath,
    report,
  };
}

const EVIDENCE_README = [
  'EVIDENCE: what the script saves when it runs (keep this folder, even while it is empty).',
  '',
  'run-<nn>.aep     the run report (run.json) carried in project folder names; aeb evidence ingest reads it',
  'frame-<n>.png    frames of the main comp saved for comparison (README-RUN.txt lists them)',
  'export-<nn>.aep  what aeb-export.jsx saves for the round trip',
  '',
  'The .aep copies can contain the whole project.',
  '',
].join('\n');

/** A path relative to the working directory when it lies inside it (forward slashes), else only its last three parts. */
function portable(p: string): string {
  const rel = path.relative(process.cwd(), p);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return p.split(path.sep).slice(-3).join('/');
}

function findPaint(build: BuildDoc, sha: string): { stops: GradientStops } | null {
  for (const comp of build.comps) {
    for (const layer of comp.layers) {
      if (layer.kind !== 'shape') continue;
      const stack = [layer.contents];
      while (stack.length) {
        for (const it of stack.pop() as typeof layer.contents) {
          if (it.kind === 'group') stack.push(it.items);
          if ((it.kind === 'gradientFill' || it.kind === 'gradientStroke') && it.preset === sha) return { stops: it.stops };
        }
      }
    }
  }
  return null;
}
