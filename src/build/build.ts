// buildAe: IR to the handoff bundle of ARCHITECTURE.md section 6.1.
//
// Order: validate the input (refuse on errors unless force), compileAe (every key gets its exact `ae` block; the track
// kinds come from matchnames.json through typed-map), planIsolation with stage 'build' when src/plan exists (every
// known PlanDecision kind is applied through the planner's applyPlan, features.ts planAtBuild; an unknown kind, or a
// rasterize or frameFootage decision without its asset, is BUILD_PLAN_DRIFT; without a planner PLAN_SKIPPED is a
// warning), lint the compiled document, check the calibration the document needs on the target (conservative-mode skips
// are reported, and refused under --strict-probes), predict substituted fonts and unreachable comps, apply the
// expression policy of section 15 to the build copy only (Snapshot.doc keeps what it drops), read, hash and size the
// image assets (one bundle file per content hash), toBuildDoc, refuse a value outside AE's range and a keyed track the run
// could not write as it stands (keyIssues), generate one .ffx per distinct stop list and paint kind,
// chunk, write the manifest literal, the exporter config and the entry, copy the runtime from runtime/dist (refused with
// RUNTIME_MISSING when a file is absent), gate every .jsx and the entry's resolved include concatenation (nothing is
// written when one fails), write the folder, then the snapshot and expected.export.json under .aeb/builds/<buildId>/.
// Update builds (opts.update) go through buildUpdate below (11.4, docs/dev-notes/phase3-update-plan.md piece 3).
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, realpathSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { ulid } from 'ulid';
import type { AeirProject, BuildDoc, BuildResult, ExportDoc, GradientStops, PlanOptions, ReportItem, Snapshot } from '../ir/types.ts';
import { findExpected, findSnapshot, readBundleManifest } from '../ae/evidence.ts';
import { lint, validate } from '../ir/index.ts';
import { compileAe } from '../shared/index.ts';
import { curvesLost, expressionsLost, holdsKeys, walkTracks } from '../shared/compile.ts';
import { trackInfoOf } from '../ae/track-info.ts';
import { buildRates, get as calibrationGet, targets as calibrationTargets, targetKey } from '../calibration.ts';
import { astGate, resolveIncludes, type GateResult } from './ast-gate.ts';
import { figmaSource, portableDoc, toBuildDoc } from './build-doc.ts';
import { chunk, chunkOps, DEFAULT_CHUNK_BYTES, DEFAULT_LINE_CHARS } from './chunk.ts';
import { lineSeparatorCount } from './escape.ts';
import { BuildError } from './errors.ts';
import { expectedExport, keyIssues, valueRangeIssues, fingerprints } from './expected.ts';
import { findPlaceholders, genFfx } from './ffx.ts';
import { calibrationCheck, compReport, fontReport, imageSize, planOver, type Planner } from './features.ts';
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
import { predict, readmeRun, reportMd, updateReadme, updateReportMd } from './report.ts';
import { updatePlan } from './update.ts';
import { assetExt, bundleName, lintPath, nameFromDir, slugFromSha } from './slug.ts';

export type { Planner } from './features.ts';

export interface BuildOptions {
  out: string; // handoff/<name>-<nn>
  name?: string; // default: the out folder name without -<nn>, else the IR name
  update?: string; // the base build's handoff folder: an update build (11.4, docs/dev-notes/phase3-update-plan.md)
  updateFrom?: UpdateInputs; // what the merge read, which an update build needs (src/cli/build.ts finds them)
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
  finalAlert?: boolean; // AEB_MANIFEST.options.finalAlert (default false)
  exportScope?: 'full' | 'delta';
  exportFull?: boolean;
  exportChannel?: 'file' | 'folders' | 'pages';
  chunkBytes?: number; // default runtime.chunkBytes for the target
  lineChars?: number; // default runtime.lineChars for the target
  planner?: Planner | null; // inject the isolation planner (tests); null skips planning (PLAN_SKIPPED); default src/plan
  components?: PlanOptions['components']; // the planner's component policy at build time (default 'shared')
}

/** What an update's merge read, which the update checks against the hashes the merged document carries. */
export interface UpdateInputs {
  exportA: ExportDoc; // the export the merge's ae document came from: its ops address what it read (P3-28), and `meta.source.exportSha256` names it
  next: AeirProject | null; // next as the merge read it, before its compile and plan, which `merge.nextSha256` names; null where the merge read none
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

function item(level: ReportItem['level'], code: string, message: string, at?: string, extra: Partial<ReportItem> = {}): ReportItem {
  const r: ReportItem = { level, code, stage: STAGE, message, ...extra };
  if (at !== undefined) r.at = at;
  return r;
}

// Section 15: expressions reach AE only with allowExpressions, from a motion or ae source, after an ES3 parse.
// Everything else is removed from the build copy (the IR on disk keeps it) and reported.
export function expressionPolicy(doc: AeirProject, allow: boolean): ReportItem[] {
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
      // every object with a string expression is an expression site: a typed track ({ k } or { keys }), and also an
      // extra-tree RawProperty ({ mn, type, value }) or a raw effect parameter, which the runtime writes all the same
      // (marker params are free key-value data a human wrote, never a property: an `expression` key there is text)
      if (typeof o['expression'] === 'string' && !/\/markers\/\d+\/params$/.test(at)) {
        let reason = '';
        // an empty text is no expression: the runtime skips it and the exporter reads nothing, so `expected` must not ask for it (L-58)
        if (o['expression'] === '') delete o['expression'];
        // 60-text.jsx writes Source Text and sets no expression, so one left here reaches `expected` and never reaches AE (L-58)
        else if (/^\/comps\/\d+\/layers\/\d+\/doc$/.test(at)) reason = 'the runtime writes no expression on a text document (Source Text)';
        else if (!allow) reason = 'expressions are emitted only with --allow-expressions';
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
  if (opts.update !== undefined) return buildUpdate(doc, opts);
  // P3-16: what the IR cannot hold is in After Effects and nowhere else, so a fresh build of this document would lose it
  if (doc.merge !== undefined || doc.meta.source.kind === 'ae') throw new BuildError('MERGED_NEEDS_UPDATE', `this document came from ${doc.merge !== undefined ? 'aeb merge' : 'aeb ae ingest'}, and it builds only with --update: a new project would drop the human\'s work the IR cannot hold`);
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
  if (invalid.length && !opts.force) throw new BuildError('IR_INVALID', `the document does not match the IR schema (${invalid.length} problem(s)); run aeb validate <ir>`, invalid);
  report.push(...invalid);

  // ---- an import that never reached its plan (10.18 refusal, applyPlan threw): the stage-build planner only re-checks
  // CT, so clip precomps, bg layers and the layer budget would silently be skipped
  const planFailed = doc.report.some((r) => r.code === 'PLAN_FAILED' && r.level === 'error');
  const unplannedFigma = figmaSource(doc.meta.source) !== null && doc.plan.length === 0 && doc.comps.some((c) => c.layers.some((l) => l.role === 'group' && l.origin?.figma !== undefined));
  if ((planFailed || unplannedFigma) && !opts.force) {
    throw new BuildError('BUILD_UNPLANNED', `the document ${planFailed ? 'carries PLAN_FAILED from its import' : 'is a Figma import whose containers were never planned (doc.plan is empty)'}: re-import it (aeb import figma <input>; past the layer budget, aeb import figma <input> --force) or split the frame into smaller imports. aeb build ae has no --force: only an API caller (BuildOptions.force) builds an unplanned document as it is`);
  }
  if (planFailed || unplannedFigma) report.push(item('warn', 'BUILD_UNPLANNED', 'built with BuildOptions.force (API only) although the import never reached its plan: clip precomps, bg layers and the layer budget were not applied'));

  // ---- calibration target (6.7)
  const target = targetKey(aeTarget, os);
  const measuredTarget = calibrationTargets().includes(target);
  if (!measuredTarget) {
    if (opts.strictProbes) throw new BuildError('STRICT_PROBES', `no measured calibration for ${target}; run the probes on that machine or drop --strict-probes`);
    report.push(item('warn', 'CALIBRATION_DEFAULT', `no measured calibration for ${target}: the bundle carries the default entry and the runtime runs in conservative mode there`, undefined, { calibration: 'default' }));
  }

  // ---- compile, plan, compile
  const compileOpts = { kindOf: trackInfoOf };
  let work = compileAe(doc, compileOpts);
  for (const at of expressionsLost(doc, work)) report.push(item('warn', 'EXPRESSION_DROPPED', 'a static Position flagged separated compiles to two 1D axes, and an expression written for one joint property does not go onto them; the IR keeps it, the build snapshot does not, and it is not built', at));
  for (const l of curvesLost(doc, work)) report.push(item('warn', 'POSITION_CURVE_LOST', `"${l.name}": an overshoot or a per-dimension ease moved its Position to separate dimensions, which hold no spatial tangents, so its curve is straight on every segment; run it through aeb motion run <script> --scene <ir> -o <ir>, which bakes that segment instead`, l.id));
  const planner = opts.planner === null ? null : (opts.planner ?? loadPlanner());
  if (planner) {
    const planned = planOver(work, planner, { force: opts.force ?? false, ...(opts.components ? { components: opts.components } : {}) });
    report.push(...planned.report);
    work = planned.doc;
  } else {
    report.push(item('warn', 'PLAN_SKIPPED', 'src/plan is not available, so planIsolation (stage build) did not run: CT and isolation are not re-checked and the document is emitted as imported'));
  }
  const lintItems = lint(work, 'ae', { stage: STAGE });
  const lintErrors = lintItems.filter((r) => r.level === 'error');
  if (lintErrors.length && !opts.force) throw new BuildError('IR_INVALID', `lint found ${lintErrors.length} error(s); run aeb validate <ir>`, lintItems);
  report.push(...lintItems.filter((r) => r.level !== 'info'));

  // ---- conservative mode (6.7), fonts, comps
  const cal = calibrationCheck(work, aeTarget, os, opts.assumeDefaults === true);
  if (opts.strictProbes && cal.skips.length) {
    throw new BuildError('STRICT_PROBES', `${cal.skips.length} feature(s) would be skipped on ${target} (conservative mode); run the probes on that machine or drop --strict-probes`, cal.skips);
  }
  report.push(...cal.report, ...fontReport(work), ...compReport(work));
  work.meta.buildId = buildId;
  work.meta.aeTarget = aeTarget as NonNullable<AeirProject['meta']['aeTarget']>;
  // The expression policy edits a copy: Snapshot.doc (the merge base) keeps every expression the compile left (expressionsLost above).
  const emit = structuredClone(work);
  report.push(...expressionPolicy(emit, opts.allowExpressions === true));

  if (opts.evidenceAep === false) {
    report.push(item('warn', 'EVIDENCE_CHANNEL', '--no-evidence-aep: with the write preference off (assumed, CLAUDE.md) the run saves no run-<nn>.aep and cannot write run.json, so aeb evidence ingest will find no run evidence; only the frames and the report palette remain'));
  }

  // ---- assets: read, hash, size
  const { files: assetFiles, manifest: manifestAssets, missing: missingAssets } = loadAssets(emit, path.resolve(opts.assetRoot ?? process.cwd()), report);

  // ---- the BuildDoc, presets, chunks
  for (const a of emit.assets) {
    const w = work.assets.find((x) => x.id === a.id);
    if (w) w.sha256 = a.sha256;
  }
  const notes: ReportItem[] = [];
  const build = toBuildDoc(emit, { buildId, allowExpressions: opts.allowExpressions === true, notes });
  report.push(...notes, ...separatorReports(build));
  // values AE refuses (matchnames.json ranges) fail here, not as a FAILED layer inside the run
  const outOfRange = valueRangeIssues(build, { os, aeTarget });
  if (outOfRange.length && !opts.force) throw new BuildError('IR_VALUE_RANGE', `${outOfRange.length} value(s) lie outside the range After Effects accepts (first: ${outOfRange[0]?.message}); fix the document or its importer`, outOfRange);
  report.push(...outOfRange);
  // a track the run could not write as the IR holds it fails here, never as a property that silently stays static in AE
  const keyProblems = keyIssues(build, { os, aeTarget });
  const keyProblem = keyProblems[0];
  if (keyProblem && !opts.force) throw new BuildError(keyProblem.code, `${keyProblems.length} keyed track(s) cannot be written (first: ${keyProblem.message}); fix the document or its motion script`, keyProblems);
  report.push(...keyProblems);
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
  // the ES3 gate's hard file limit: a chunk past it can only be a single layer (or the header), since chunk() keeps a layer
  // and so its key sets whole, and it is refused here by name rather than as a parse failure of the gate
  const gateBytes = Math.max(1024 * 1024, chunkBytes);
  for (const c of chunks) {
    if (c.text.length > chunkBytes) {
      const why = c === chunks[0] ? 'the chunk 00 header (meta, folders, footage, fonts, assets, presets) alone exceeds the budget' : 'one layer (or one path definition) alone exceeds the budget';
      if (c.text.length > gateBytes) {
        const big = c === chunks[0] ? null : heaviestLayer(build);
        const hint = big ? `layer "${big.name}" holds about ${big.keys} keys: bake every second frame (bake({ every: 2, smooth: true })), shorten the track, or split the animation across layers` : 'fewer footage items or fonts in one build';
        const message = `${c.file} is ${c.text.length} bytes, above the ${gateBytes} the ES3 gate takes: ${why}; ${hint}`;
        throw new BuildError('CHUNK_OVERSIZE', message, [item('error', 'CHUNK_OVERSIZE', message, c.file)]);
      }
      report.push(item('warn', 'CHUNK_OVERSIZE', `${c.file} is ${c.text.length} bytes, above runtime.chunkBytes ${chunkBytes}: ${why}`, c.file));
    }
    files.push({ rel: c.file, data: c.text, ascii: true });
  }

  // ---- runtime: a bundle with a missing runtime file would die in AE with LIB_MISSING, wasting the one-script slot and
  // leaving a broken hand-carry copy, so it is refused before anything is written.
  const runtime = runtimeFiles(opts.runtimeDir);
  const libs = runtime.libs;
  files.push(...runtime.files);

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
      finalAlert: opts.finalAlert ?? false,
    },
    calibration: calibrationEntries(),
  };
  const manifestFile = `${name}.manifest.jsx`;
  const entryFile = `${name}.jsx`;
  files.push({ rel: manifestFile, data: manifestText(manifest, lineChars), ascii: true });
  files.push({
    rel: 'aeb-export.config.jsx',
    data: exportConfigText({ buildId, manifest: manifestFile, scope: opts.exportScope ?? 'full', full: opts.exportFull ?? true, channel: opts.exportChannel ?? 'folders', groupAttrs: true, rootTokens: build.comps.map((c) => `aeb:${c.id}`) }, lineChars),
    ascii: true,
  });
  files.push({ rel: entryFile, data: entryText({ name, buildId, libs }), ascii: true });
  for (const [rel, bytes] of assetFiles) files.push({ rel, data: bytes });

  // ---- gate every .jsx and lint every path before anything is written
  gateFiles(files, entryFile, lineChars, chunkBytes);

  // ---- expected export, fingerprints, snapshot
  const expected = expectedExport(build, { os, aeTarget, assumeDefaults: opts.assumeDefaults === true, missingAssets });
  const fp = fingerprints(build, { os, aeTarget });
  if (fp.skipped.length) {
    report.push(item('info', 'PROPERTY_NOT_EMITTED', `${fp.skipped.length} typed field(s) have no After Effects property (for example ${fp.skipped[0]?.pointer}) and were not emitted`, fp.skipped[0]?.token, { data: fp.skipped }));
  }
  const stateDir = path.resolve(opts.stateDir ?? path.join(process.cwd(), '.aeb'));
  const snapDir = path.join(stateDir, 'builds', buildId);
  // the bundle from the folder that holds .aeb, so a snapshot found there reaches the run beside the export (P3-28); a relative path names no machine
  const bundleFromState = path.relative(path.dirname(stateDir), outDir).split(path.sep).join('/');
  const snapshot: Snapshot = { buildId, doc: work, build, fingerprints: fp.fingerprints, bundle: bundleFromState };
  const probeResults = measuredTarget ? `probes/results/${target}` : null;

  // ---- REPORT.md, README-RUN.txt, manifest.json
  const payloadBytes = chunks.reduce((n, c) => n + c.text.length, 0);
  const rates = buildRates(aeTarget, os);
  const prediction = predict(build, payloadBytes, rates);
  const reportText = reportMd({
    build,
    manifest,
    calibrationEntry: measuredTarget ? target : 'default',
    calibrationMeasured: measuredTarget,
    prediction,
    report,
    fingerprintCount: Object.values(fp.fingerprints).reduce((n, m) => n + Object.keys(m).length, 0),
    snapshotDir: portable(snapDir),
    skippedProps: fp.skipped.length,
    plan: work.plan,
  });
  const readme = readmeRun({ name, buildId, aeTarget, frames, fps: firstComp?.fps ?? 30, compName: firstComp?.name ?? '', evidenceAep: opts.evidenceAep ?? true, keyed: holdsKeys(build) });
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
  // .aeb is gitignored and Peter works across machines: a bundle with no snapshot cannot be merged (P3-3)
  files.push({ rel: 'snapshot.json', data: JSON.stringify({ ...snapshot, doc: portableDoc(work) }) + '\n' });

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

const hashOf = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/**
 * The update build of 11.4 (docs/dev-notes/phase3-update-plan.md, piece 3). It reads the base build's snapshot, checks that the export and the next pass
 * it was handed are the ones the merge read, and makes two builds: the ancestor of the next round, which is next after the compile and plan a fresh build
 * gives it (P3-2, P3-3) and whose expected export the next ingest reads, and the merged document, whose build every op takes its value from. The plan
 * (update.ts) comes before any file: a refusal there writes nothing. The bundle holds the ops in chunks (chunkOps), the runtime, the exporter for the
 * next round, `<name>-update.jsx`, REPORT.md with every op, and a snapshot whose `doc` is the merged document, `ancestor` next, and `ids` what export
 * A read, carried forward since the update's run records only the layers it makes (P3-28).
 */
function buildUpdate(doc: AeirProject, opts: BuildOptions): BuildResult {
  const baseDir = path.resolve(opts.update as string);
  const merge = doc.merge;
  const source = doc.meta.source;
  if (merge === undefined || source.kind !== 'ae') throw new BuildError('MERGE_REQUIRED', 'an update writes only what a merge gave next (P3-11), and this document went through no aeb merge: export the project, ingest it and merge first');
  const inputs = opts.updateFrom;
  if (inputs === undefined) throw new BuildError('BUILD_OPTIONS', 'an update build needs opts.updateFrom: the export the merge read and the next pass it merged');
  const report: ReportItem[] = [];
  const outDir = path.resolve(opts.out);
  if (!opts.overwrite && !isEmptyDir(outDir)) throw new BuildError('BUILD_DIR_NOT_EMPTY', `${outDir} is not empty; pick a new handoff folder (handoff/<name>-<nn+1>)`);
  const stateDir = path.resolve(opts.stateDir ?? path.join(process.cwd(), '.aeb'));

  // ---- the base build, whose snapshot the merge read
  const held = readBundleManifest(baseDir);
  const baseId = held?.manifest.buildId;
  if (held === null || typeof baseId !== 'string') throw new BuildError('UPDATE_INPUT_MISSING', `${baseDir} holds no manifest naming a build: --update takes the handoff folder of the build the merge read`);
  const roots = { searchRoots: [baseDir, path.dirname(baseDir), path.dirname(path.dirname(baseDir)), path.dirname(stateDir)] };
  const snapshotFile = findSnapshot(baseDir, baseId, held.manifest, findExpected(baseDir, baseId, held.manifest, roots), roots);
  if (snapshotFile === null) throw new BuildError('SNAPSHOT_MISSING', `no snapshot.json for build ${baseId} beside ${baseDir} or in its .aeb folder: keep the bundle whole`);
  const base = JSON.parse(readFileSync(snapshotFile, 'utf8')) as Snapshot;
  if (base.buildId !== baseId) throw new BuildError('BUILD_ID_MISMATCH', `${snapshotFile} is build ${base.buildId} and ${baseDir} is build ${baseId}`);
  if (merge.base !== base.buildId) throw new BuildError('BUILD_ID_MISMATCH', `the merge read build ${merge.base} and --update names build ${base.buildId}: update the build the merge read`);

  // ---- what the merge read
  if (source.exportSha256 === undefined) throw new BuildError('UPDATE_INPUT_MISSING', 'the merged document names no export by its hash, since it was ingested before aeb recorded one: ingest the export again and merge again');
  if (hashOf(inputs.exportA) !== source.exportSha256) throw new BuildError('UPDATE_INPUT_CHANGED', "the export given is not the one the merge read (its sha256 is not the merged document's exportSha256), and an update addresses what that export read (P3-28)");
  if (inputs.exportA.buildId !== base.buildId) throw new BuildError('BUILD_ID_MISMATCH', `the export names build ${inputs.exportA.buildId ?? 'null'} and --update names build ${base.buildId}`);
  if (source.next !== undefined) {
    if (inputs.next === null) throw new BuildError('UPDATE_INPUT_MISSING', `the merge read a next pass, ${source.next}, and none was given: the update rebuilds the next round's ancestor from it (P3-2)`);
    if (merge.nextSha256 === undefined) throw new BuildError('UPDATE_INPUT_MISSING', 'the merge recorded no hash of its next pass, since it was made before aeb recorded one: merge again');
    if (hashOf(inputs.next) !== merge.nextSha256) throw new BuildError('UPDATE_INPUT_CHANGED', `${source.next} changed since the merge read it, and the next round's ancestor must be the document the merge took (P3-2): merge again`);
  } else if (inputs.next !== null) throw new BuildError('UPDATE_INPUT_CHANGED', 'the merge read no next pass and one was given: an update with no next keeps the ancestor the base build had (P3-2)');

  const name = opts.name !== undefined ? bundleName(opts.name) : (nameFromDir(outDir) ?? bundleName(typeof held.manifest.name === 'string' ? held.manifest.name : doc.meta.name));
  const buildId = opts.buildId ?? ulid();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(buildId)) throw new BuildError('BUILD_OPTIONS', `buildId ${JSON.stringify(buildId)} is not a ULID-like token`);
  const aeTarget = opts.aeTarget ?? doc.meta.aeTarget ?? base.doc.meta.aeTarget ?? '26.5';
  const os = opts.os ?? 'mac';
  const chunkBytes = opts.chunkBytes ?? numberCal('runtime.chunkBytes', aeTarget, os, DEFAULT_CHUNK_BYTES);
  const lineChars = opts.lineChars ?? numberCal('runtime.lineChars', aeTarget, os, DEFAULT_LINE_CHARS);
  const allow = opts.allowExpressions === true;
  const assumeDefaults = opts.assumeDefaults === true;

  const invalid = validate(doc, STAGE);
  if (invalid.length && !opts.force) throw new BuildError('IR_INVALID', `the merged document does not match the IR schema (${invalid.length} problem(s)); run aeb validate <ir>`, invalid);
  report.push(...invalid);
  const planner = opts.planner === null ? null : (opts.planner ?? loadPlanner());
  if (!planner) report.push(item('warn', 'PLAN_SKIPPED', 'src/plan is not available, so planIsolation (stage build) did not run on the next pass or the merged document'));
  // the compile and plan a fresh build gives a document, the same for both, so the merged build and the ancestor agree wherever the human did nothing
  const prepare = (d: AeirProject, rows: ReportItem[] | null): AeirProject => {
    const compiled = compileAe(d, { kindOf: trackInfoOf });
    if (!planner) return compiled;
    const planned = planOver(compiled, planner, { force: opts.force ?? false, ...(opts.components ? { components: opts.components } : {}) });
    if (rows !== null) rows.push(...planned.report);
    return planned.doc;
  };

  // ---- the ancestor of the next round: next as a fresh build of it holds it, or the base build's where the merge read no next (P3-2, P3-3)
  let ancestor: AeirProject;
  if (inputs.next !== null) {
    const bad = validate(inputs.next, STAGE).filter((r) => r.level === 'error');
    if (bad.length && !opts.force) throw new BuildError('IR_INVALID', `the next pass the merge read does not match the IR schema (${bad.length} problem(s), the first: ${bad[0]?.message}); fix the motion script and merge again`, bad);
    ancestor = prepare(inputs.next, report);
    const unsound = lint(ancestor, 'ae', { stage: STAGE }).filter((r) => r.level === 'error');
    if (unsound.length && !opts.force) throw new BuildError('IR_INVALID', `lint found ${unsound.length} error(s) in the next pass the merge read after its compile and plan (the first: ${unsound[0]?.code} ${unsound[0]?.message}); fix the motion script and merge again`, unsound);
  } else ancestor = structuredClone(base.ancestor ?? base.doc);
  ancestor.meta.buildId = buildId;
  ancestor.meta.aeTarget = aeTarget as NonNullable<AeirProject['meta']['aeTarget']>;
  const emitN = structuredClone(ancestor);
  expressionPolicy(emitN, allow);
  const buildN = toBuildDoc(emitN, { buildId, allowExpressions: allow });
  // a value or a track a fresh build of next would refuse, an update refuses too
  const outOfRange = valueRangeIssues(buildN, { os, aeTarget });
  if (outOfRange.length && !opts.force) throw new BuildError('IR_VALUE_RANGE', `${outOfRange.length} value(s) of the next pass lie outside the range After Effects accepts (first: ${outOfRange[0]?.message})`, outOfRange);
  const keyProblems = keyIssues(buildN, { os, aeTarget });
  if (keyProblems[0] && !opts.force) throw new BuildError(keyProblems[0].code, `${keyProblems.length} keyed track(s) of the next pass cannot be written (first: ${keyProblems[0].message})`, keyProblems);
  const expected = expectedExport(buildN, { os, aeTarget, assumeDefaults });

  // ---- the merged document, which every op takes its value from: the human's layers stay, as the second read builds them, and the raw trees of
  // what the IR cannot hold on Claude's layers go, since no op writes one
  const work = prepare(doc, null);
  for (const r of lint(work, 'ae', { stage: STAGE }).filter((x) => x.level === 'error')) {
    report.push(item('warn', 'UPDATE_LINT', `lint ${r.code} on the merged document: ${r.message}. The update writes only what the merge gave next, which aeb merge linted, so this stands in After Effects as it is`, r.at));
  }
  work.meta.buildId = buildId;
  work.meta.aeTarget = aeTarget as NonNullable<AeirProject['meta']['aeTarget']>;
  const human = new Set(merge.humanLayers);
  const emitM = structuredClone(work);
  for (const comp of emitM.comps) for (const layer of comp.layers) if (!human.has(layer.id)) delete layer.extra;
  expressionPolicy(emitM, allow);
  const buildM = toBuildDoc(emitM, { buildId, allowExpressions: allow });
  const expectedM = expectedExport(buildM, { os, aeTarget, assumeDefaults });

  // ---- the plan, before any file (11.4)
  const plan = updatePlan(base, doc, { build: buildM, expected: expectedM, newBuildId: buildId, exportA: inputs.exportA });
  const refusals = plan.report.filter((r) => r.level === 'error');
  const first = refusals[0];
  if (first !== undefined) throw new BuildError(first.code, `the update plan refused, ${refusals.length} problem(s), the first: ${first.message}`, plan.report);
  report.push(...plan.report);

  // ---- what new layers need: their images and their gradient presets
  const adds = plan.ops.filter((op) => op.op === 'addLayer');
  const footageIds = new Set(adds.map((op) => (op.value as { footage?: string }).footage).filter((f): f is string => f !== undefined));
  const assetIds = new Set(emitM.footage.flatMap((f) => (footageIds.has(f.id) && f.source.kind === 'file' ? [f.source.asset] : [])));
  const assets = loadAssets(emitM, path.resolve(opts.assetRoot ?? process.cwd()), report, assetIds);
  const addsJson = JSON.stringify(adds);
  const presets = buildM.presets.filter((p) => addsJson.includes(p.sha));
  const files: OutFile[] = [];
  for (const p of presets) {
    const paint = findPaint(buildM, p.sha);
    if (!paint) throw new BuildError('PRESET_UNRESOLVED', `preset ${p.sha} has no paint in the BuildDoc`);
    const buf = genFfx(paint.stops, p.kind);
    const left = findPlaceholders(buf);
    if (left.length) throw new BuildError('PRESET_PLACEHOLDER', `preset ${p.file} carries placeholder text ${left.join(', ')}`);
    files.push({ rel: p.file, data: buf });
  }
  const chunks = chunkOps(buildM, plan.ops, { name, chunkBytes, lineChars });
  const gateBytes = Math.max(1024 * 1024, chunkBytes);
  for (const c of chunks) {
    if (c.text.length > gateBytes) {
      const message = `${c.file} is ${c.text.length} bytes, above the ${gateBytes} the ES3 gate takes: one op alone exceeds the budget, a new layer with very many keys`;
      throw new BuildError('CHUNK_OVERSIZE', message, [item('error', 'CHUNK_OVERSIZE', message, c.file)]);
    }
    if (c.text.length > chunkBytes) report.push(item('warn', 'CHUNK_OVERSIZE', `${c.file} is ${c.text.length} bytes, above runtime.chunkBytes ${chunkBytes}: one op alone exceeds the budget`, c.file));
    files.push({ rel: c.file, data: c.text, ascii: true });
  }
  const runtime = runtimeFiles(opts.runtimeDir);
  files.push(...runtime.files);

  // ---- manifest, exporter config, entry
  const firstComp = buildM.comps[0];
  const lastFrame = firstComp ? Math.max(0, firstComp.durationFrames - 1) : 0;
  const frames = [...new Set(opts.frames ?? (lastFrame > 0 ? [0, lastFrame] : [0]))].sort((a, b) => a - b);
  const target = targetKey(aeTarget, os);
  const measuredTarget = calibrationTargets().includes(target);
  const manifest: ManifestLiteral = {
    buildId,
    aeTarget,
    mode: 'update',
    base: base.buildId,
    name,
    chunks: chunks.map((c) => manifestChunk(c.file, c.text)),
    assets: assets.manifest,
    presets: presets.map((p) => ({ sha: p.sha, file: p.file, kind: p.kind })),
    // rollback by delete never applies to an update (P3-14), and one failure is the update's (P3-13)
    options: { rollback: false, stopOnError: true, assumeDefaults, evidenceAep: true, channel: opts.channel ?? 'auto', anyProject: opts.anyProject ?? false, frames, finalAlert: opts.finalAlert ?? false },
    calibration: calibrationEntries(),
  };
  const manifestFile = `${name}.manifest.jsx`;
  const entryFile = `${name}-update.jsx`;
  files.push({ rel: manifestFile, data: manifestText(manifest, lineChars), ascii: true });
  files.push({
    rel: 'aeb-export.config.jsx',
    data: exportConfigText({ buildId, manifest: manifestFile, scope: 'full', full: true, channel: opts.exportChannel ?? 'folders', groupAttrs: true, rootTokens: buildM.comps.filter((c) => !c.id.startsWith('ae:')).map((c) => `aeb:${c.id}`) }, lineChars),
    ascii: true,
  });
  files.push({ rel: entryFile, data: entryText({ name, buildId, libs: runtime.libs, entry: `${name}-update` }), ascii: true });
  for (const [rel, bytes] of assets.files) files.push({ rel, data: bytes });
  gateFiles(files, entryFile, lineChars, chunkBytes);

  // ---- the snapshot: the merged document, next as the next round's ancestor, and the ids export A read (P3-3, P3-28)
  const fp = fingerprints(buildM, { os, aeTarget });
  const snapDir = path.join(stateDir, 'builds', buildId);
  const bundleFromState = path.relative(path.dirname(stateDir), outDir).split(path.sep).join('/');
  const snapshot: Snapshot = { buildId, doc: work, ancestor, build: buildM, fingerprints: fp.fingerprints, bundle: bundleFromState, ...(source.ids !== undefined ? { ids: source.ids } : {}) };
  const counts: Record<string, number> = {};
  for (const op of plan.ops) counts[op.op] = (counts[op.op] ?? 0) + 1;
  const manifestJson = {
    aebManifest: 1,
    buildId,
    name,
    mode: 'update',
    base: { buildId: base.buildId, bundle: path.relative(outDir, baseDir).split(path.sep).join('/') },
    aeTarget,
    os,
    irSha256: sha256hex(JSON.stringify(doc)),
    buildDocSha256: sha256hex(JSON.stringify(buildM)),
    entry: entryFile,
    manifest: manifestFile,
    exportConfig: 'aeb-export.config.jsx',
    chunks: chunks.map((c) => ({ ...manifestChunk(c.file, c.text), sha256: sha256hex(Buffer.from(c.text, 'latin1')) })),
    assets: assets.manifest,
    presets: manifest.presets,
    calibration: { entryForTarget: measuredTarget ? target : 'default', measuredTargets: calibrationTargets(), embedded: Object.keys(manifest.calibration) },
    probeResults: measuredTarget ? `probes/results/${target}` : null,
    runtime: { libs: runtime.libs, files: LIB_ORDER.map((f) => `lib/${f}`) },
    ops: counts,
    snapshot: portable(path.join(snapDir, 'snapshot.json')),
  };
  files.push({ rel: 'REPORT.md', data: updateReportMd({ name, buildId, base: base.buildId, entry: entryFile, ops: plan.ops, chunks: chunks.length, report, snapshotDir: portable(snapDir) }) });
  files.push({ rel: 'README-RUN.txt', data: updateReadme({ name, buildId, base: base.buildId, entry: entryFile, aeTarget }) });
  files.push({ rel: 'manifest.json', data: JSON.stringify(manifestJson, null, 2) + '\n' });
  files.push({ rel: 'expected.export.json', data: JSON.stringify(expected, null, 2) + '\n' });
  files.push({ rel: 'snapshot.json', data: JSON.stringify({ ...snapshot, doc: portableDoc(work), ancestor: portableDoc(ancestor) }) + '\n' });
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
  return { dir: outDir, buildId, entry: path.join(outDir, entryFile), manifest: path.join(outDir, manifestFile), exportConfig: path.join(outDir, 'aeb-export.config.jsx'), snapshot: snapshotPath, expected: expectedPath, report };
}

/** Read, hash and size the image assets of a build copy (section 15: only from inside the asset root), one bundle file per content hash. `only` keeps the assets of those ids. */
function loadAssets(emit: AeirProject, assetRoot: string, report: ReportItem[], only?: ReadonlySet<string>): { files: Map<string, Buffer>; manifest: ManifestAsset[]; missing: string[] } {
  const assetFiles = new Map<string, Buffer>();
  const manifestAssets: ManifestAsset[] = [];
  const missingAssets: string[] = [];
  const rootReal = realOr(assetRoot);
  for (const a of emit.assets) {
    if (a.kind !== 'image' || (only !== undefined && !only.has(a.id))) continue;
    const src = path.resolve(assetRoot, a.path);
    // section 15: the bundle travels to the animator, so an asset is read only from inside the asset root (the IR's own
    // folder tree); a path that climbs out of it (an untrusted Lottie or SVG naming ../secret) is refused
    const real = realOr(src);
    if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
      report.push(item('error', 'ASSET_PATH_UNSAFE', `image asset ${a.id} names ${a.path}, which lies outside the asset root ${assetRoot}; it is not read and the runtime imports a placeholder`, a.id));
      missingAssets.push(a.id);
      continue;
    }
    if (!existsSync(src)) {
      report.push(item('error', 'ASSET_MISSING', `image asset file not found: ${src}; the runtime will import a placeholder`, a.id));
      missingAssets.push(a.id);
      continue;
    }
    const bytes = readFileSync(src);
    const sha = sha256hex(bytes);
    if (sha !== a.sha256) {
      report.push(item('warn', 'ASSET_SHA_MISMATCH', `the file's sha256 is ${sha}, the IR says ${a.sha256}; the file's own hash names it`, a.id));
      a.sha256 = sha;
    }
    const size = imageSize(bytes);
    const footage = emit.footage.find((f) => f.source.kind === 'file' && f.source.asset === a.id);
    const alpha = footage && footage.source.kind === 'file' ? footage.source.alpha : 'STRAIGHT';
    const file = 'assets/' + slugFromSha(sha, assetExt(a.mime, a.path));
    if (size && a.w !== undefined && a.h !== undefined && (size.w !== a.w || size.h !== a.h)) {
      report.push(item('warn', 'ASSET_SIZE_MISMATCH', `the file is ${size.w}x${size.h} px, the IR says ${a.w}x${a.h}; the footage layer's Scale (100 * pixelScale / exportScale) assumes the IR size`, a.id, { data: { file: size, ir: { w: a.w, h: a.h }, exportScale: a.exportScale ?? 1 } }));
    }
    // two assets with the same content share one bundle file and one manifest entry
    if (assetFiles.has(file)) continue;
    assetFiles.set(file, bytes);
    manifestAssets.push({ id: 'img_' + sha.slice(0, 16), file, sha16: sha.slice(0, 16), bytes: bytes.length, w: a.w ?? size?.w ?? 0, h: a.h ?? size?.h ?? 0, alpha });
  }
  return { files: assetFiles, manifest: manifestAssets, missing: missingAssets };
}

/** The runtime's files and the libs the entry includes, refused with RUNTIME_MISSING when a file is absent, since a bundle missing one dies in AE. */
function runtimeFiles(explicit: string | undefined): { files: OutFile[]; libs: string[] } {
  const runtimeDir = findRuntimeDir(explicit);
  if (!runtimeDir) {
    throw new BuildError('RUNTIME_MISSING', 'runtime/dist is missing (run npm run build, or set AEB_RUNTIME_DIR); nothing was written', [
      item('error', 'RUNTIME_MISSING', `no runtime folder found (looked in ${explicit !== undefined ? path.resolve(explicit) : runtimeCandidates().join(', ')})`),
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
  const files: OutFile[] = [];
  const extra = readdirSync(libDir).filter((f) => f.endsWith('.jsx') && !(LIB_ORDER as readonly string[]).includes(f)).sort();
  for (const f of LIB_ORDER) {
    const src = f === 'aeb-runtime.jsx' ? path.join(runtimeDir, f) : path.join(libDir, f);
    files.push({ rel: `lib/${f}`, data: readFileSync(src, 'latin1'), ascii: true });
  }
  for (const f of extra) files.push({ rel: `lib/${f}`, data: readFileSync(path.join(libDir, f), 'latin1'), ascii: true });
  files.push({ rel: 'aeb-export.jsx', data: readFileSync(path.join(runtimeDir, 'aeb-export.jsx'), 'latin1'), ascii: true });
  return { files, libs };
}

/** Lint every emitted path and gate every .jsx and the entry's resolved include concatenation (section 6.9); nothing is written when one fails. */
function gateFiles(files: readonly OutFile[], entryFile: string, lineChars: number, chunkBytes: number): void {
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

/** The layer with the largest payload, for a refusal that has to name one: only reached on the failure path. */
function heaviestLayer(build: BuildDoc): { name: string; keys: number } | null {
  let best: { name: string; keys: number; bytes: number } | null = null;
  for (const comp of build.comps) {
    for (const layer of comp.layers) {
      const bytes = JSON.stringify(layer).length;
      if (best && bytes <= best.bytes) continue;
      let keys = 0;
      walkTracks(layer, (track) => {
        keys += track.keys.length;
      });
      best = { name: layer.name, keys, bytes };
    }
  }
  return best;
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

/** realpathSync of the deepest existing ancestor, with the rest of the path appended (a missing file still resolves). */
function realOr(p: string): string {
  let cur = path.resolve(p);
  const rest: string[] = [];
  for (let i = 0; i < 256; i++) {
    try {
      return path.join(realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
  return path.resolve(p);
}
