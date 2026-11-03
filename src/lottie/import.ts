// Lottie to IR (ARCHITECTURE.md section 4, lottie row; decisions row "Bodymovin importer": semantics re-implemented here,
// the Bodymovin importer is not reused). lottie-web 5.13.0 is the reference reader: tangents are relative to their vertex,
// a property is keyed when k[0] is a keyframe object, a layer with `tt` takes its matte from `tp` (5.10+) or else from the
// layer directly above, `td` layers never render on their own, box text puts its first baseline at
// ps[1] + ascent * size / 100, precomp `tm` is seconds times the root frame rate. Cubic handles land on the IR keys as
// Lottie-convention handles and `shared.compileAe` writes the exact AE ease block from them.
import { createHash } from 'node:crypto';
import type {
  AeirProject, Animated, Asset, BezierPath, Comp, Effect, FontRef, Footage, Keyframe, Layer, LayerBase, LayerStyle, Marker,
  Mask, RangeSelector, ReportItem, RGB, ShapeGroup, ShapeItem, TextAnimator, TextDocument, Transform, Vec2,
} from '../ir/types.ts';
import { lottieId, newId } from '../ir/index.ts';
import { compileAe } from '../shared/index.ts';
import type { EaseKind } from '../shared/index.ts';
import { calibrationRef } from '../calibration.ts';
import {
  decodeColor, decodeNumbers, decodePath, decodeScalar, decodeVec2, firstValue, fromLottieProp, isKeyed, isKeyedRaw,
  type ReadContext,
} from './keys.ts';
import { blendOf, labelFor, maskModeOf, matteTypeOf, styleWeight, EFFECT } from './tables.ts';
import { item, LottieError } from './report.ts';
import type { ImportOptions, ImportResult } from './types.ts';

const STAGE = 'import';
const MAX_SHAPE_DEPTH = 64;

type Rec = Record<string, unknown>;

function isRecord(x: unknown): x is Rec {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function num(x: unknown, fallback: number): number {
  return typeof x === 'number' && Number.isFinite(x) ? x : fallback;
}
function str(x: unknown, fallback: string): string {
  return typeof x === 'string' ? x : fallback;
}
function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Lottie JSON (text or parsed) to an AeirProject. */
export function importLottie(json: unknown, opts: ImportOptions = {}): AeirProject {
  return importLottieWithFiles(json, opts).doc;
}

interface Ctx {
  report: ReportItem[];
  fr: number;
  slots: Record<string, { p?: unknown }> | undefined;
  generator: string | undefined;
  root: Rec;
  compAssets: Map<string, { index: number; asset: Rec }>;
  imageAssets: Map<string, Rec>;
  comps: Comp[];
  compIdByAsset: Map<string, string>;
  converting: Set<string>;
  footage: Footage[];
  footageByImage: Map<string, string>;
  assets: Asset[];
  files: Record<string, Uint8Array>;
  fonts: FontRef[];
  fontByName: Map<string, FontRef>;
  ascentByFont: Map<string, number>;
  opts: ImportOptions;
}

/** importLottie plus the decoded embedded images (Asset.path -> bytes) for the caller to write beside the IR. */
export function importLottieWithFiles(json: unknown, opts: ImportOptions = {}): ImportResult {
  let text: string;
  let root: unknown;
  if (typeof json === 'string') {
    text = json;
    try {
      root = JSON.parse(json);
    } catch (e) {
      throw new LottieError('LOTTIE_INVALID', `not JSON: ${(e as Error).message}`);
    }
  } else {
    root = json;
    text = JSON.stringify(json);
  }
  if (!isRecord(root)) throw new LottieError('LOTTIE_INVALID', 'a Lottie animation is a JSON object');
  const missing = ['w', 'h', 'fr', 'op'].filter((k) => typeof root[k] !== 'number' || !Number.isFinite(root[k] as number));
  if (missing.length || !Array.isArray(root['layers'])) {
    throw new LottieError('LOTTIE_INVALID', `not a Lottie animation: ${missing.length ? `missing numeric ${missing.join(', ')}` : 'no layers array'}`);
  }
  const meta = isRecord(root['meta']) ? root['meta'] : undefined;
  const ctx: Ctx = {
    report: [],
    fr: num(root['fr'], 30) > 0 ? num(root['fr'], 30) : 30,
    slots: isRecord(root['slots']) ? (root['slots'] as Record<string, { p?: unknown }>) : undefined,
    generator: meta && typeof meta['g'] === 'string' ? meta['g'] : undefined,
    root,
    compAssets: new Map(),
    imageAssets: new Map(),
    comps: [],
    compIdByAsset: new Map(),
    converting: new Set(),
    footage: [],
    footageByImage: new Map(),
    assets: [],
    files: {},
    fonts: [],
    fontByName: new Map(),
    ascentByFont: new Map(),
    opts,
  };
  const assets = Array.isArray(root['assets']) ? root['assets'] : [];
  assets.forEach((a, index) => {
    if (!isRecord(a) || typeof a['id'] !== 'string') return;
    if (Array.isArray(a['layers'])) ctx.compAssets.set(a['id'], { index: index + 1, asset: a });
    else if (typeof a['p'] === 'string') ctx.imageAssets.set(a['id'], a);
  });
  readFonts(ctx);

  const ip = num(root['ip'], 0);
  const op = num(root['op'], 0);
  const mainComp: Comp = {
    id: 'lt:comp:root',
    name: str(root['nm'], 'Lottie'),
    width: num(root['w'], 0),
    height: num(root['h'], 0),
    fps: ctx.fr,
    durationFrames: op,
    bgColor: [0, 0, 0],
    workArea: [ip, op],
    hideShyLayers: false,
    layers: [],
    markers: readMarkers(root['markers']),
    origin: { lottie: { ind: 0, path: '', ...(ctx.generator !== undefined ? { generator: ctx.generator } : {}) } },
  };
  ctx.comps.push(mainComp);
  mainComp.layers = convertLayers(ctx, root['layers'] as unknown[], 0, '/layers', mainComp);
  if (root['ddd'] === 1) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, 'the animation is flagged 3D (ddd 1); layers import as 2D', '/ddd', { feature: '3d' }));

  const doc: AeirProject = {
    aeir: 1,
    id: opts.id ?? newId('cl'),
    meta: {
      name: str(root['nm'], 'Lottie'),
      generator: `aebridge lottie import (source ${ctx.generator ?? 'unknown generator'}, v ${str(root['v'], '?')})`,
      created: opts.created ?? new Date().toISOString(),
      pixelScale: 1,
      source: { kind: 'lottie', file: opts.file ?? '', sha256: sha256(text), ...(ctx.generator !== undefined ? { generator: ctx.generator } : {}) },
    },
    folders: [],
    footage: ctx.footage,
    comps: ctx.comps,
    fonts: ctx.fonts,
    assets: ctx.assets,
    calibration: calibrationRef([]),
    plan: [],
    report: [],
  };
  const compiled = compileAe(doc);
  reportSeparatedCurves(ctx, doc, compiled);
  compiled.report = ctx.report;
  return { doc: compiled, files: ctx.files };
}

// compileAe moves a Position track whose handles overshoot (y outside 0..1) or ease per dimension to separated X and Y
// (AE's joint spatial property cannot hold them, section 6.5); separated dimensions have no spatial tangents, so a curved
// motion path straightens. Straight paths move identically either way and are not reported.
function reportSeparatedCurves(ctx: Ctx, before: AeirProject, after: AeirProject): void {
  before.comps.forEach((comp, ci) => {
    comp.layers.forEach((layer, li) => {
      const pos = layer.transform.position;
      const now = after.comps[ci]?.layers[li]?.transform.position;
      if (!now || !('separated' in now) || 'separated' in pos || !('keys' in pos)) return;
      const curved = pos.keys.some((k) => (k.to && (k.to[0] !== 0 || k.to[1] !== 0)) || (k.ti && (k.ti[0] !== 0 || k.ti[1] !== 0)));
      if (!curved) return;
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${layer.name}" eases its curved position path with overshooting or per-dimension handles; After Effects needs separated dimensions for that, so the path's spatial curve is dropped`, layer.id, { feature: 'spatialCurve' }));
    });
  });
}

// ------------------------------------------------------------------------------------------------------------- fonts

function readFonts(ctx: Ctx): void {
  const fonts = ctx.root['fonts'];
  const list = isRecord(fonts) && Array.isArray(fonts['list']) ? fonts['list'] : [];
  for (const f of list) {
    if (!isRecord(f) || typeof f['fName'] !== 'string') continue;
    addFont(ctx, f['fName'], str(f['fFamily'], f['fName']), str(f['fStyle'], 'Regular'), f['fWeight'], f['ascent']);
  }
}

function addFont(ctx: Ctx, fName: string, family: string, style: string, fWeight: unknown, ascent: unknown): FontRef {
  const existing = ctx.fontByName.get(fName);
  if (existing) return existing;
  const parsedWeight = typeof fWeight === 'number' ? fWeight : typeof fWeight === 'string' ? Number.parseInt(fWeight, 10) : NaN;
  // CSS stacks ("Helvetica, Arial, sans-serif") keep only their first family for AE.
  const firstFamily = (family.split(',')[0] ?? family).trim().replace(/^["']|["']$/g, '') || fName;
  const ref: FontRef = {
    id: `font:${fName}`,
    family: firstFamily,
    style,
    weight: Number.isFinite(parsedWeight) && parsedWeight > 0 ? parsedWeight : styleWeight(style),
    italic: /italic|oblique/i.test(style),
    postScriptName: fName,
  };
  ctx.fonts.push(ref);
  ctx.fontByName.set(fName, ref);
  if (typeof ascent === 'number' && Number.isFinite(ascent)) ctx.ascentByFont.set(ref.id, ascent);
  return ref;
}

// ----------------------------------------------------------------------------------------------------------- markers

function readMarkers(raw: unknown): Marker[] {
  if (!Array.isArray(raw)) return [];
  const out: Marker[] = [];
  for (const m of raw) {
    if (!isRecord(m)) continue;
    const marker: Marker = { t: num(m['tm'], 0), comment: str(m['cm'], '') };
    const dr = num(m['dr'], 0);
    if (dr > 0) marker.duration = dr;
    out.push(marker);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------ comps

function convertCompAsset(ctx: Ctx, refId: string, size: { w: number; h: number }, at: string): string | undefined {
  const done = ctx.compIdByAsset.get(refId);
  if (done) return done;
  const entry = ctx.compAssets.get(refId);
  if (!entry) {
    ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `precomp layer references asset "${refId}", which is not a composition in assets`, at, { feature: 'missingAsset', refId }));
    return undefined;
  }
  if (ctx.converting.has(refId)) {
    ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `precomp "${refId}" contains itself; the inner reference becomes a null layer`, at, { feature: 'precompCycle', refId }));
    return undefined;
  }
  ctx.converting.add(refId);
  // white space ends a token, so a ref like 'Comp 1' would leave the exporter half a token and the rest as a note (P3-34): escaped, so two refs stay two ids
  const id = `lt:comp:${refId.replace(/[\s%]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
  ctx.compIdByAsset.set(refId, id);
  const asset = entry.asset;
  const comp: Comp = {
    id,
    name: str(asset['nm'], refId),
    width: size.w,
    height: size.h,
    fps: num(asset['fr'], ctx.fr) > 0 ? num(asset['fr'], ctx.fr) : ctx.fr,
    durationFrames: 0,
    bgColor: [0, 0, 0],
    hideShyLayers: false,
    layers: [],
    markers: [],
    origin: { lottie: { ind: 0, path: `/assets/${entry.index - 1}`, ...(ctx.generator !== undefined ? { generator: ctx.generator } : {}) } },
  };
  ctx.comps.push(comp);
  comp.layers = convertLayers(ctx, asset['layers'] as unknown[], entry.index, `/assets/${entry.index - 1}/layers`, comp);
  comp.durationFrames = Math.max(num(ctx.root['op'], 0), ...comp.layers.map((l) => l.outPoint));
  if (comp.fps !== ctx.fr) {
    ctx.report.push(item('info', 'LOTTIE_IMPORT_REPAIRED', STAGE, `precomp "${comp.name}" declares ${comp.fps} fps; lottie-web plays every comp at the root ${ctx.fr} fps`, `/assets/${entry.index - 1}/fr`));
  }
  ctx.converting.delete(refId);
  return id;
}

// ----------------------------------------------------------------------------------------------------------- layers

interface Pending {
  raw: Rec;
  layer: Layer;
  index: number;
  ind: number;
}

function convertLayers(ctx: Ctx, rawLayers: unknown[], compIndex: number, base: string, comp: Comp): Layer[] {
  // Pass 1: inds (missing or duplicate ones are reassigned past the largest) and ids.
  const used = new Set<number>();
  let maxInd = 0;
  for (const l of rawLayers) if (isRecord(l) && typeof l['ind'] === 'number' && Number.isInteger(l['ind'])) maxInd = Math.max(maxInd, l['ind']);
  const inds: number[] = [];
  rawLayers.forEach((l, i) => {
    let ind = isRecord(l) && typeof l['ind'] === 'number' && Number.isInteger(l['ind']) && (l['ind'] as number) >= 0 ? (l['ind'] as number) : NaN;
    if (!Number.isFinite(ind) || used.has(ind)) {
      const fresh = ++maxInd;
      ctx.report.push(item('warn', 'LOTTIE_IMPORT_REPAIRED', STAGE, `layer ${i} of ${base} has ${Number.isFinite(ind) ? `a duplicate ind ${ind}` : 'no ind'}; it is ind ${fresh} in the IR`, `${base}/${i}`));
      ind = fresh;
    }
    used.add(ind);
    inds.push(ind);
  });
  const idByInd = new Map<number, string>();
  inds.forEach((ind) => idByInd.set(ind, lottieId(compIndex, ind)));

  // Pass 2: layers.
  const pending: Pending[] = [];
  rawLayers.forEach((raw, i) => {
    if (!isRecord(raw)) return;
    const ind = inds[i] as number;
    const at = `${base}/${i}`;
    const layer = convertLayer(ctx, raw, lottieId(compIndex, ind), ind, at, comp);
    if (!layer) return;
    if (typeof raw['parent'] === 'number') {
      const parentId = idByInd.get(raw['parent']);
      if (parentId && parentId !== layer.id) layer.parent = parentId;
      else ctx.report.push(item('warn', 'LOTTIE_IMPORT_REPAIRED', STAGE, `layer "${layer.name}" names parent ind ${raw['parent']}, which is not in its comp; it is unparented`, `${at}/parent`));
    }
    pending.push({ raw, layer, index: pending.length, ind });
  });

  // Pass 3: track mattes. A consumer reads its matte from tp, else from the layer directly above (lottie-web).
  const usedSources = new Set<string>();
  for (const p of pending) {
    const type = matteTypeOf(p.raw['tt']);
    if (p.raw['tt'] !== undefined && p.raw['tt'] !== 0 && !type) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${p.layer.name}" has an unknown matte type tt ${String(p.raw['tt'])}`, `${base}`, { feature: 'matteType' }));
    }
    if (!type) continue;
    let source: Pending | undefined;
    if (typeof p.raw['tp'] === 'number') source = pending.find((q) => q.ind === p.raw['tp']);
    else source = pending[p.index - 1];
    if (!source || source.index >= p.index) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${p.layer.name}" has a track matte that is ${source ? 'below it' : 'missing'}; the matte is dropped`, p.layer.id, { feature: 'matteOrder' }));
      continue;
    }
    p.layer.matte = { source: source.layer.id, type };
    usedSources.add(source.layer.id);
  }
  for (const p of pending) {
    if (p.raw['td'] !== 1 && p.raw['td'] !== true) continue;
    p.layer.role = 'matte';
    p.layer.ae.label = labelFor('matte');
    if (!usedSources.has(p.layer.id)) {
      p.layer.ae.enabled = false;
      ctx.report.push(item('info', 'LOTTIE_IMPORT_REPAIRED', STAGE, `matte layer "${p.layer.name}" (td) has no consumer; lottie-web never draws it, so it is disabled`, p.layer.id));
    }
  }
  return pending.map((p) => p.layer);
}

function baseFields(ctx: Ctx, raw: Rec, id: string, ind: number, at: string): LayerBase {
  const name = str(raw['nm'], `Layer ${ind}`);
  const blend = blendOf(raw['bm']);
  if (blend === undefined) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${name}" has an unknown blend mode bm ${String(raw['bm'])}; NORMAL is used`, `${at}/bm`, { feature: 'blend' }));
  const ae: LayerBase['ae'] = { label: 0, shy: false, guide: false, locked: false, enabled: raw['hd'] !== true };
  const base: LayerBase = {
    id,
    name,
    role: 'content',
    inPoint: num(raw['ip'], 0),
    outPoint: num(raw['op'], num(ctx.root['op'], 0)),
    startTime: num(raw['st'], 0),
    ae,
    blend: blend ?? 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } },
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
    origin: { lottie: { ind, path: at, ...(ctx.generator !== undefined ? { generator: ctx.generator } : {}) } },
  };
  const sr = num(raw['sr'], 1);
  if (sr !== 1 && sr > 0) base.stretch = sr * 100;
  readTransform(ctx, raw, base, at);
  base.masks = readMasks(ctx, raw, id, at);
  base.effects = readEffects(ctx, raw, name, at);
  base.styles = readStyles(ctx, raw, name, at);
  if (raw['ao'] === 1) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${name}" auto-orients along its path (ao); the IR has no auto-orient switch`, `${at}/ao`, { feature: 'autoOrient' }));
  if (raw['ddd'] === 1) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${name}" is 3D; it imports as a 2D layer (z and x/y rotation dropped)`, `${at}/ddd`, { feature: '3d' }));
  return base;
}

function convertLayer(ctx: Ctx, raw: Rec, id: string, ind: number, at: string, comp: Comp): Layer | undefined {
  const ty = raw['ty'];
  const base = baseFields(ctx, raw, id, ind, at);
  switch (ty) {
    case 4: {
      base.ae.label = labelFor('shape');
      const contents = readShapes(ctx, Array.isArray(raw['shapes']) ? raw['shapes'] : [], id, `${at}/shapes`, '', 0);
      return { ...base, kind: 'shape', contents };
    }
    case 5:
      base.ae.label = labelFor('text');
      return readText(ctx, raw, base, at);
    case 3:
      return { ...base, kind: 'null' };
    case 0: {
      base.ae.label = labelFor('precomp');
      const refId = str(raw['refId'], '');
      const compId = convertCompAsset(ctx, refId, { w: num(raw['w'], comp.width), h: num(raw['h'], comp.height) }, at);
      if (!compId) return { ...base, kind: 'null' };
      const layer: Layer = { ...base, kind: 'precomp', comp: compId };
      if (isRecord(raw['tm'])) {
        const tm = fromLottieProp(raw['tm'], { kind: 'oneD', decode: decodeScalar, fallback: 0 }, rctx(ctx, `${at}/tm`));
        layer.timeRemap = mapAnimated(tm, (s) => s * ctx.fr);
      }
      return layer;
    }
    case 2: {
      base.ae.label = labelFor('footage');
      const footage = imageFootage(ctx, str(raw['refId'], ''), at);
      if (!footage) return { ...base, kind: 'null' };
      return { ...base, kind: 'footage', footage };
    }
    case 1: {
      base.ae.label = labelFor('footage');
      if (!/^#?([0-9a-f]{3}|[0-9a-f]{6})/i.test(typeof raw['sc'] === 'string' ? raw['sc'].trim() : '')) {
        // lottie-web's SVG fill and canvas fillStyle ignore an invalid colour (black or the previous fill), Skottie draws
        // nothing; the null keeps the layer's children parented and draws nothing, like the default backend.
        ctx.report.push(item('warn', 'LOTTIE_IMPORT_REPAIRED', STAGE, `solid layer "${base.name}" has no readable colour (sc ${JSON.stringify(raw['sc'])}); it imports as a null`, `${at}/sc`));
        return { ...base, kind: 'null' };
      }
      const color = hexColor(raw['sc']);
      const fid = `lt:solid:${id.slice(3)}`;
      ctx.footage.push({ id: fid, name: `${base.name} Solid`, source: { kind: 'solid', color, width: num(raw['sw'], comp.width), height: num(raw['sh'], comp.height) } });
      return { ...base, kind: 'solid', footage: fid };
    }
    default: {
      const kind = ty === 13 ? 'camera' : ty === 6 ? 'audio' : ty === 15 ? 'data' : `type ${String(ty)}`;
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${base.name}" is a ${kind} layer; it imports as a null so its children keep their parent`, at, { feature: `layer:${kind}` }));
      return { ...base, kind: 'null' };
    }
  }
}

function hexColor(raw: unknown): RGB {
  const s = typeof raw === 'string' ? raw.trim() : '';
  let m = /^#?([0-9a-f]{6})/i.exec(s);
  if (m) {
    const n = Number.parseInt(m[1] as string, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  m = /^#?([0-9a-f]{3})$/i.exec(s);
  if (m) {
    const h = m[1] as string;
    return [0, 1, 2].map((i) => Number.parseInt(h[i] as string, 16) / 15) as RGB;
  }
  return [0, 0, 0];
}

function rctx(ctx: Ctx, at: string): ReadContext {
  return { report: ctx.report, at, slots: ctx.slots };
}

/** Maps every value of a track (static value or each key) through f. */
export function mapAnimated<A, B>(a: Animated<A>, f: (v: A) => B): Animated<B> {
  if (isKeyed(a)) {
    const out: Animated<B> = { keys: a.keys.map((k) => ({ ...k, v: f(k.v) }) as Keyframe<B>) };
    if (a.expression !== undefined) out.expression = a.expression;
    return out;
  }
  const out: Animated<B> = { k: f(a.k) };
  if (a.expression !== undefined) out.expression = a.expression;
  return out;
}

function prop<T>(ctx: Ctx, raw: unknown, at: string, kind: EaseKind, decode: (r: unknown) => T | undefined, fallback: T): Animated<T> {
  const a = fromLottieProp(raw, { kind, decode, fallback }, rctx(ctx, at));
  if (a.expression !== undefined) {
    ctx.report.push(item('info', 'EXPRESSION_KEPT', STAGE, `the expression at ${at} is kept in the IR; builds emit it only with --allow-expressions from a motion or ae source`, at));
  }
  return a;
}

const scalar = (ctx: Ctx, raw: unknown, at: string, fallback: number): Animated<number> => prop(ctx, raw, at, 'oneD', decodeScalar, fallback);
const vec2 = (ctx: Ctx, raw: unknown, at: string, kind: EaseKind, fallback: Vec2): Animated<Vec2> => prop(ctx, raw, at, kind, decodeVec2, fallback);
const color = (ctx: Ctx, raw: unknown, at: string, fallback: RGB): Animated<RGB> => prop(ctx, raw, at, 'color', decodeColor, fallback);

function staticOf<T>(ctx: Ctx, a: Animated<T>, at: string, what: string): T {
  if (isKeyed(a)) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `${what} at ${at} is animated; the IR field is static, so the first key's value is used`, at, { feature: 'staticField' }));
  return firstValue(a);
}

function zOf(raw: unknown): number {
  if (!isRecord(raw)) return 0;
  const k = raw['k'];
  if (isKeyedRaw(k)) return Math.max(...k.map((key) => (Array.isArray(key.s) ? Math.abs(num(key.s[2], 0)) : 0)));
  return Array.isArray(k) ? Math.abs(num(k[2], 0)) : 0;
}

function readTransform(ctx: Ctx, raw: Rec, base: LayerBase, at: string): void {
  const ks = isRecord(raw['ks']) ? raw['ks'] : {};
  const t: Transform = {
    anchor: vec2(ctx, ks['a'], `${at}/ks/a`, 'spatial', [0, 0]),
    scale: vec2(ctx, ks['s'], `${at}/ks/s`, 'multiD', [100, 100]),
    rotation: scalar(ctx, ks['r'] ?? ks['rz'], `${at}/ks/r`, 0),
    position: { k: [0, 0] },
  };
  const p = ks['p'];
  if (isRecord(p) && (p['s'] === true || p['s'] === 1) && !('k' in p)) {
    t.position = { separated: true, x: scalar(ctx, p['x'], `${at}/ks/p/x`, 0), y: scalar(ctx, p['y'], `${at}/ks/p/y`, 0) };
    base.ae.dimensionsSeparated = true;
    if (zOf(p['z']) !== 0) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${base.name}" has a z position; it is dropped`, `${at}/ks/p/z`, { feature: '3d' }));
  } else {
    t.position = vec2(ctx, p, `${at}/ks/p`, 'spatial', [0, 0]);
    if (zOf(p) !== 0) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${base.name}" has a z position; it is dropped`, `${at}/ks/p`, { feature: '3d' }));
  }
  base.transform = t;
  base.opacity = scalar(ctx, ks['o'], `${at}/ks/o`, 100);
  for (const key of ['sk', 'rx', 'ry', 'or']) {
    const v = ks[key];
    if (v === undefined) continue;
    const a = scalar(ctx, v, `${at}/ks/${key}`, 0);
    const nonZero = isKeyed(a) ? a.keys.some((k) => k.v !== 0) : a.k !== 0 && key !== 'or';
    const orNonZero = key === 'or' && Array.isArray((v as Rec)['k']) && ((v as Rec)['k'] as unknown[]).some((n) => typeof n === 'number' && n !== 0);
    if (nonZero || orNonZero) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer "${base.name}" has a ${key} transform; AE layers have no layer skew or 3D rotation in the IR, so it is dropped`, `${at}/ks/${key}`, { feature: `transform:${key}` }));
  }
}

// ------------------------------------------------------------------------------------------------------------ masks

function readMasks(ctx: Ctx, raw: Rec, layerId: string, at: string): Mask[] {
  const list = Array.isArray(raw['masksProperties']) ? raw['masksProperties'] : [];
  const out: Mask[] = [];
  list.forEach((m, i) => {
    if (!isRecord(m)) return;
    const mat = `${at}/masksProperties/${i}`;
    const mode = maskModeOf(m['mode']);
    if (!mode) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `mask ${i} has an unknown mode ${String(m['mode'])}; ADD is used`, `${mat}/mode`, { feature: 'maskMode' }));
    const empty: BezierPath = { closed: true, v: [[0, 0], [0, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
    out.push({
      id: `${layerId}#mask${i}`,
      name: str(m['nm'], `Mask ${i + 1}`),
      mode: (mode ?? 'ADD') as Mask['mode'],
      inverted: m['inv'] === true,
      path: prop(ctx, m['pt'], `${mat}/pt`, 'shape', decodePath, empty),
      opacity: scalar(ctx, m['o'], `${mat}/o`, 100),
      feather: { k: [0, 0] },
      expansion: scalar(ctx, m['x'], `${mat}/x`, 0),
    });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------- effects

function effectValue(e: Rec, index: number): unknown {
  const list = Array.isArray(e['ef']) ? e['ef'] : [];
  const p = list[index];
  return isRecord(p) ? p['v'] : undefined;
}

function readEffects(ctx: Ctx, raw: Rec, layerName: string, at: string): Effect[] {
  const list = Array.isArray(raw['ef']) ? raw['ef'] : [];
  const out: Effect[] = [];
  list.forEach((e, i) => {
    if (!isRecord(e)) return;
    const eat = `${at}/ef/${i}`;
    const name = str(e['nm'], '');
    const mn = typeof e['mn'] === 'string' ? e['mn'] : undefined;
    if (e['en'] === 0) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `effect "${name}" on layer "${layerName}" is disabled; disabled effects are not carried`, eat, { feature: 'disabledEffect', matchName: mn }));
      return;
    }
    const v = (j: number, sub: string): unknown => effectValue(e, j) ?? sub;
    const pat = (j: number): string => `${eat}/ef/${j}/v`;
    const ty = e['ty'];
    const named = (n: string): { name?: string } => (n ? { name: n } : {});
    if (ty === EFFECT.dropShadow.ty || mn === EFFECT.dropShadow.mn) {
      const shadowOnly = scalar(ctx, v(5, ''), pat(5), 0);
      out.push({
        kind: 'dropShadow', ...named(name),
        color: color(ctx, v(0, ''), pat(0), [0, 0, 0]),
        opacity: mapAnimated(scalar(ctx, v(1, ''), pat(1), 127.5), (x) => x / 255),
        direction: scalar(ctx, v(2, ''), pat(2), 135),
        distance: scalar(ctx, v(3, ''), pat(3), 5),
        softness: scalar(ctx, v(4, ''), pat(4), 0),
        ...(firstValue(shadowOnly) !== 0 ? { shadowOnly: true } : {}),
      });
    } else if (ty === EFFECT.gaussianBlur.ty || mn === EFFECT.gaussianBlur.mn) {
      const dims = Math.round(firstValue(scalar(ctx, v(1, ''), pat(1), 1)));
      out.push({
        kind: 'gaussianBlur', ...named(name),
        blurriness: scalar(ctx, v(0, ''), pat(0), 0),
        dimensions: (dims === 2 || dims === 3 ? dims : 1) as 1 | 2 | 3,
        repeatEdge: firstValue(scalar(ctx, v(2, ''), pat(2), 0)) !== 0,
      });
    } else if (ty === EFFECT.fill.ty || mn === EFFECT.fill.mn) {
      out.push({ kind: 'fill', ...named(name), color: color(ctx, v(2, ''), pat(2), [1, 0, 0]), opacity: scalar(ctx, v(6, ''), pat(6), 1) });
    } else if (ty === EFFECT.tint.ty || mn === EFFECT.tint.mn) {
      out.push({
        kind: 'tint', ...named(name),
        black: color(ctx, v(0, ''), pat(0), [0, 0, 0]),
        white: color(ctx, v(1, ''), pat(1), [1, 1, 1]),
        amount: scalar(ctx, v(2, ''), pat(2), 100),
      });
    } else if (mn) {
      const params: { matchName: string; value: Animated<number | number[] | RGB> }[] = [];
      const values = Array.isArray(e['ef']) ? e['ef'] : [];
      values.forEach((pv, j) => {
        if (!isRecord(pv) || typeof pv['mn'] !== 'string' || !isRecord(pv['v'])) return;
        if (pv['ty'] === 6 || pv['ty'] === 5) return; // no-value and group markers
        params.push({ matchName: pv['mn'], value: prop<number | number[]>(ctx, pv['v'], pat(j), 'oneD', decodeNumbers, 0) as Animated<number | number[] | RGB> });
      });
      out.push({ kind: 'raw', matchName: mn, ...named(name), params });
    } else {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `effect "${name}" (ty ${String(ty)}) on layer "${layerName}" has no matchName and no typed IR kind; it is dropped`, eat, { feature: `effect:${String(ty)}` }));
    }
  });
  return out;
}

function readStyles(ctx: Ctx, raw: Rec, layerName: string, at: string): LayerStyle[] {
  const list = Array.isArray(raw['sy']) ? raw['sy'] : [];
  const out: LayerStyle[] = [];
  list.forEach((s, i) => {
    if (!isRecord(s)) return;
    const sat = `${at}/sy/${i}`;
    const val = (key: string, fallback: number): number => staticOf(ctx, scalar(ctx, s[key], `${sat}/${key}`, fallback), `${sat}/${key}`, `style ${key}`);
    const c = staticOf(ctx, color(ctx, s['c'], `${sat}/c`, [0, 0, 0]), `${sat}/c`, 'style color');
    const blend = blendOf(staticOf(ctx, scalar(ctx, s['bm'], `${sat}/bm`, 0), `${sat}/bm`, 'style blend'));
    const common = { color: c, opacity: val('o', 75) / 100, angle: val('a', 120), distance: val('d', 5), size: val('s', 5) };
    const extra = blend && blend !== 'NORMAL' ? { blend } : {};
    if (s['ty'] === 1) out.push({ kind: 'dropShadow', ...common, spread: val('ch', 0), ...extra });
    else if (s['ty'] === 2) out.push({ kind: 'innerShadow', ...common, choke: val('ch', 0), ...extra });
    else ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `layer style ty ${String(s['ty'])} on layer "${layerName}" has no IR kind (drop and inner shadow only); it is dropped`, sat, { feature: `style:${String(s['ty'])}` }));
  });
  return out;
}

// ----------------------------------------------------------------------------------------------------------- shapes

function itemBase(ctx: Ctx, s: Rec, layerId: string, path: string, fallbackName: string, at: string): { id: string; name: string; enabled: boolean; blend?: string } {
  const out: { id: string; name: string; enabled: boolean; blend?: string } = { id: `${layerId}#${path}`, name: str(s['nm'], fallbackName), enabled: s['hd'] !== true };
  if (s['bm'] !== undefined && s['bm'] !== 0) {
    const b = blendOf(s['bm']);
    if (b) out.blend = b;
    else ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `shape item "${out.name}" has an unknown blend mode`, `${at}/bm`, { feature: 'blend' }));
  }
  return out;
}

function groupTransform(ctx: Ctx, tr: Rec | undefined, at: string): ShapeGroup['transform'] {
  const t = tr ?? {};
  return {
    anchor: vec2(ctx, t['a'], `${at}/a`, 'spatial', [0, 0]),
    position: vec2(ctx, t['p'], `${at}/p`, 'spatial', [0, 0]),
    scale: vec2(ctx, t['s'], `${at}/s`, 'multiD', [100, 100]),
    rotation: scalar(ctx, t['r'], `${at}/r`, 0),
    skew: scalar(ctx, t['sk'], `${at}/sk`, 0),
    skewAxis: scalar(ctx, t['sa'], `${at}/sa`, 0),
    opacity: scalar(ctx, t['o'], `${at}/o`, 100),
  };
}

function dashes(ctx: Ctx, raw: unknown, at: string): { dashes?: { dash: Animated<number>; gap: Animated<number> }[]; dashOffset?: Animated<number> } {
  if (!Array.isArray(raw) || raw.length === 0) return {};
  const out: { dash: Animated<number>; gap: Animated<number> }[] = [];
  let offset: Animated<number> | undefined;
  let pendingDash: Animated<number> | undefined;
  raw.forEach((d, i) => {
    if (!isRecord(d)) return;
    const v = scalar(ctx, d['v'], `${at}/${i}/v`, 0);
    if (d['n'] === 'o') offset = v;
    else if (d['n'] === 'd') {
      if (pendingDash) out.push({ dash: pendingDash, gap: { k: 0 } });
      pendingDash = v;
    } else if (d['n'] === 'g') {
      out.push({ dash: pendingDash ?? { k: 0 }, gap: v });
      pendingDash = undefined;
    }
  });
  if (pendingDash) out.push({ dash: pendingDash, gap: pendingDash });
  const res: { dashes?: { dash: Animated<number>; gap: Animated<number> }[]; dashOffset?: Animated<number> } = {};
  if (out.length) res.dashes = out;
  if (offset) res.dashOffset = offset;
  return res;
}

function gradientStops(ctx: Ctx, g: unknown, at: string): import('../ir/types.ts').GradientStops {
  const gr = isRecord(g) ? g : {};
  const p = Math.max(0, Math.round(num(gr['p'], 0)));
  let flat: number[] = [];
  const kprop = gr['k'];
  if (isRecord(kprop)) {
    const k = kprop['k'];
    if (isKeyedRaw(k)) {
      ctx.report.push(item('loss', 'GRADIENT_ANIM_REJECTED', STAGE, `animated gradient colors at ${at} are not carried in v1 (ADBE Vector Grad Colors is NO_VALUE for setValue); the first key's stops are used`, at));
      const s0 = k[0]?.s;
      flat = Array.isArray(s0) ? (s0 as unknown[]).map((n) => num(n, 0)) : [];
    } else if (Array.isArray(k)) {
      flat = k.map((n) => num(n, 0));
    }
  }
  const colorStops: import('../ir/types.ts').GradientStops['color'] = [];
  for (let j = 0; j < p && 4 * j + 3 < flat.length; j++) {
    colorStops.push({ pos: flat[4 * j] as number, mid: 0.5, rgb: [flat[4 * j + 1] as number, flat[4 * j + 2] as number, flat[4 * j + 3] as number] });
  }
  const alpha: import('../ir/types.ts').GradientStops['alpha'] = [];
  for (let j = 4 * p; j + 1 < flat.length; j += 2) alpha.push({ pos: flat[j] as number, mid: 0.5, a: flat[j + 1] as number });
  if (colorStops.length === 0) colorStops.push({ pos: 0, mid: 0.5, rgb: [0, 0, 0] }, { pos: 1, mid: 0.5, rgb: [1, 1, 1] });
  if (alpha.length === 0) alpha.push({ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 });
  return { color: colorStops, alpha };
}

function lineCap(v: unknown): 1 | 2 | 3 {
  return v === 1 || v === 3 ? v : v === 2 ? 2 : 2;
}
function lineJoin(v: unknown): 1 | 2 | 3 {
  return v === 1 || v === 3 ? v : 2;
}

function miter(ctx: Ctx, s: Rec, at: string): number {
  if (typeof s['ml'] === 'number') return s['ml'];
  if (isRecord(s['ml2'])) return staticOf(ctx, scalar(ctx, s['ml2'], `${at}/ml2`, 4), `${at}/ml2`, 'miter limit');
  return 4;
}

function readShapes(ctx: Ctx, list: unknown[], layerId: string, at: string, path: string, depth: number): ShapeItem[] {
  const out: ShapeItem[] = [];
  if (depth > MAX_SHAPE_DEPTH) {
    ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `shape groups nest deeper than ${MAX_SHAPE_DEPTH} at ${at}; the deeper items are dropped`, at, { feature: 'depth' }));
    return out;
  }
  list.forEach((raw, i) => {
    if (!isRecord(raw)) return;
    const sat = `${at}/${i}`;
    const ipath = path ? `${path}.${i}` : `${i}`;
    const ty = raw['ty'];
    if (ty === 'tr') return; // read by the owning group
    const b = (fallback: string): ReturnType<typeof itemBase> => itemBase(ctx, raw, layerId, ipath, fallback, sat);
    switch (ty) {
      case 'gr': {
        const items = Array.isArray(raw['it']) ? raw['it'] : [];
        const tr = items.find((x) => isRecord(x) && x['ty'] === 'tr') as Rec | undefined;
        const trIndex = tr ? items.indexOf(tr) : -1;
        out.push({ ...b(`Group ${i + 1}`), kind: 'group', items: readShapes(ctx, items, layerId, `${sat}/it`, ipath, depth + 1), transform: groupTransform(ctx, tr, `${sat}/it/${trIndex}`) });
        break;
      }
      case 'sh': {
        const empty: BezierPath = { closed: false, v: [[0, 0], [0, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
        const d = raw['d'];
        out.push({ ...b(`Path ${i + 1}`), kind: 'path', path: prop(ctx, raw['ks'], `${sat}/ks`, 'shape', decodePath, empty), direction: d === 3 ? 3 : d === 2 ? 2 : 1 });
        break;
      }
      case 'rc':
        out.push({
          ...b(`Rectangle Path ${i + 1}`), kind: 'rect',
          size: vec2(ctx, raw['s'], `${sat}/s`, 'multiD', [100, 100]), position: vec2(ctx, raw['p'], `${sat}/p`, 'spatial', [0, 0]),
          roundness: scalar(ctx, raw['r'], `${sat}/r`, 0), direction: raw['d'] === 3 ? 3 : raw['d'] === 2 ? 2 : 1,
        });
        break;
      case 'el':
        out.push({
          ...b(`Ellipse Path ${i + 1}`), kind: 'ellipse',
          size: vec2(ctx, raw['s'], `${sat}/s`, 'multiD', [100, 100]), position: vec2(ctx, raw['p'], `${sat}/p`, 'spatial', [0, 0]),
          direction: raw['d'] === 3 ? 3 : raw['d'] === 2 ? 2 : 1,
        });
        break;
      case 'sr': {
        const star = raw['sy'] !== 2;
        const ps: ShapeItem = {
          ...b(`Polystar Path ${i + 1}`), kind: 'polystar', star,
          points: scalar(ctx, raw['pt'], `${sat}/pt`, 5), position: vec2(ctx, raw['p'], `${sat}/p`, 'spatial', [0, 0]),
          rotation: scalar(ctx, raw['r'], `${sat}/r`, 0), outerRadius: scalar(ctx, raw['or'], `${sat}/or`, 50),
          outerRoundness: scalar(ctx, raw['os'], `${sat}/os`, 0),
        };
        if (star) {
          ps.innerRadius = scalar(ctx, raw['ir'], `${sat}/ir`, 25);
          ps.innerRoundness = scalar(ctx, raw['is'], `${sat}/is`, 0);
        }
        out.push(ps);
        break;
      }
      case 'fl':
        out.push({
          ...b(`Fill ${i + 1}`), kind: 'fill',
          color: color(ctx, raw['c'], `${sat}/c`, [1, 1, 1]), opacity: scalar(ctx, raw['o'], `${sat}/o`, 100), fillRule: raw['r'] === 2 ? 2 : 1,
        });
        break;
      case 'st':
        out.push({
          ...b(`Stroke ${i + 1}`), kind: 'stroke',
          color: color(ctx, raw['c'], `${sat}/c`, [1, 1, 1]), opacity: scalar(ctx, raw['o'], `${sat}/o`, 100), width: scalar(ctx, raw['w'], `${sat}/w`, 2),
          cap: lineCap(raw['lc']), join: lineJoin(raw['lj']), miterLimit: miter(ctx, raw, sat),
          ...dashes(ctx, raw['d'], `${sat}/d`),
        });
        break;
      case 'gf':
      case 'gs': {
        const common = {
          type: raw['t'] === 2 ? 'radial' as const : 'linear' as const,
          start: vec2(ctx, raw['s'], `${sat}/s`, 'spatial', [0, 0]),
          end: vec2(ctx, raw['e'], `${sat}/e`, 'spatial', [100, 0]),
          stops: gradientStops(ctx, raw['g'], `${sat}/g`),
          opacity: scalar(ctx, raw['o'], `${sat}/o`, 100),
          ...(raw['t'] === 2 ? { highlightLength: scalar(ctx, raw['h'], `${sat}/h`, 0), highlightAngle: scalar(ctx, raw['a'], `${sat}/a`, 0) } : {}),
        };
        if (ty === 'gf') out.push({ ...b(`Gradient Fill ${i + 1}`), kind: 'gradientFill', ...common, fillRule: raw['r'] === 2 ? 2 : 1 });
        else out.push({
          ...b(`Gradient Stroke ${i + 1}`), kind: 'gradientStroke', ...common,
          width: scalar(ctx, raw['w'], `${sat}/w`, 2), cap: lineCap(raw['lc']), join: lineJoin(raw['lj']), miterLimit: miter(ctx, raw, sat),
          ...dashes(ctx, raw['d'], `${sat}/d`),
        });
        break;
      }
      case 'mm': {
        const m = num(raw['mm'], 1);
        out.push({ ...b(`Merge Paths ${i + 1}`), kind: 'merge', mode: (m >= 1 && m <= 5 ? Math.round(m) : 1) as 1 | 2 | 3 | 4 | 5 });
        break;
      }
      case 'tm':
        out.push({
          ...b(`Trim Paths ${i + 1}`), kind: 'trim',
          start: scalar(ctx, raw['s'], `${sat}/s`, 0), end: scalar(ctx, raw['e'], `${sat}/e`, 100), offset: scalar(ctx, raw['o'], `${sat}/o`, 0),
          multiple: raw['m'] === 2 ? 2 : 1,
        });
        break;
      case 'rd':
        out.push({ ...b(`Round Corners ${i + 1}`), kind: 'roundCorners', radius: scalar(ctx, raw['r'], `${sat}/r`, 0) });
        break;
      case 'op':
        out.push({
          ...b(`Offset Paths ${i + 1}`), kind: 'offset',
          amount: scalar(ctx, raw['a'], `${sat}/a`, 0), join: lineJoin(raw['lj']),
          miterLimit: isRecord(raw['ml']) ? staticOf(ctx, scalar(ctx, raw['ml'], `${sat}/ml`, 4), `${sat}/ml`, 'miter limit') : num(raw['ml'], 4),
        });
        break;
      case 'rp': {
        const tr = isRecord(raw['tr']) ? raw['tr'] : {};
        out.push({
          ...b(`Repeater ${i + 1}`), kind: 'repeater',
          copies: scalar(ctx, raw['c'], `${sat}/c`, 3), offset: scalar(ctx, raw['o'], `${sat}/o`, 0), composite: raw['m'] === 2 ? 2 : 1,
          transform: { ...groupTransform(ctx, tr, `${sat}/tr`), startOpacity: scalar(ctx, tr['so'], `${sat}/tr/so`, 100), endOpacity: scalar(ctx, tr['eo'], `${sat}/tr/eo`, 100) },
        });
        break;
      }
      default:
        ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `shape item "${str(raw['nm'], String(ty))}" (ty ${String(ty)}) has no IR kind; it is dropped`, sat, { feature: `shape:${String(ty)}` }));
    }
  });
  return out;
}

// ------------------------------------------------------------------------------------------------------------- text

/** A text document's string, with the kerned glyphs of a projected Lottie (Char.of, glyphs.ts) back as what they draw. */
function plainText(ctx: Ctx, raw: string): string {
  const chars = ctx.root['chars'];
  if (!Array.isArray(chars)) return raw;
  const of = new Map<string, string>();
  for (const c of chars) if (isRecord(c) && typeof c['of'] === 'string' && typeof c['ch'] === 'string') of.set(c['ch'], c['of']);
  return of.size ? Array.from(raw, (ch) => of.get(ch) ?? ch).join('') : raw;
}

function textDocument(ctx: Ctx, s: Rec, at: string): TextDocument {
  const fName = str(s['f'], '');
  let font = ctx.fontByName.get(fName);
  if (!font) {
    ctx.report.push(item('warn', 'LOTTIE_IMPORT_REPAIRED', STAGE, `text document font "${fName}" is not in fonts.list; a font entry is created from the name`, `${at}/f`));
    font = addFont(ctx, fName || 'Unknown', fName || 'Unknown', 'Regular', undefined, undefined);
  }
  const size = num(s['s'], 12);
  const j = num(s['j'], 0);
  const doc: TextDocument = {
    text: (typeof s['typed'] === 'string' ? s['typed'] : plainText(ctx, str(s['t'], ''))).replace(/\r\n|\n/g, '\r'),
    font: font.id,
    size,
    tracking: num(s['tr'], 0),
    leading: num(s['lh'], size * 1.2),
    justification: (j >= 0 && j <= 6 ? Math.round(j) : 0) as TextDocument['justification'],
    runs: [],
  };
  const fc = decodeColor(s['fc']);
  if (fc) doc.fill = fc;
  const sc = decodeColor(s['sc']);
  const sw = num(s['sw'], 0);
  if (sc && sw > 0) doc.stroke = { color: sc, width: sw, overFill: s['of'] === true || s['of'] === 1 };
  const ls = num(s['ls'], 0);
  if (ls !== 0) doc.baselineShift = ls;
  if (s['ca'] === 1) doc.caps = 'ALL';
  else if (s['ca'] === 2) doc.caps = 'SMALL';
  return doc;
}

/** The ascent (percent of the size) lottie-web uses for a font: the fonts.list value, else 0. */
function ascentOf(ctx: Ctx, fontId: string): number {
  return ctx.ascentByFont.get(fontId) ?? 0;
}

function readText(ctx: Ctx, raw: Rec, base: LayerBase, at: string): Layer {
  const t = isRecord(raw['t']) ? raw['t'] : {};
  const d = isRecord(t['d']) ? t['d'] : {};
  const k = Array.isArray(d['k']) ? d['k'] : [];
  const docs: { t: number; s: Rec; at: string }[] = [];
  k.forEach((key, i) => {
    if (isRecord(key) && isRecord(key['s'])) docs.push({ t: num(key['t'], 0), s: key['s'], at: `${at}/t/d/k/${i}/s` });
  });
  if (docs.length === 0) docs.push({ t: 0, s: { s: 12, f: '', t: '' }, at: `${at}/t/d` });
  const converted = docs.map((x) => ({ t: x.t, doc: textDocument(ctx, x.s, x.at), s: x.s }));
  const first = converted[0] as { t: number; doc: TextDocument; s: Rec };

  // Section 10.13: the IR text layer lives in After Effects' text space. Point text has its first baseline at the
  // justification point on the origin (as in lottie-web); box text has its box centred on the origin
  // (boxTextPos = [-w/2, -h/2], measured p03). Either way the anchor is the pivot: [0, 0] for point text,
  // [jx, -h/2 + firstBaselineFromTop] for box text (the value the runtime pins). lottie-web puts a box's first baseline
  // at ps[1] + ascent * size / 100, so the Lottie local space shifts by the box centre `d`, and the position moves so the
  // anchor can sit on the pivot without moving anything on screen.
  const sz = decodeVec2(first.s['sz']);
  let boxShift: Vec2 = [0, 0];
  let pivot: Vec2 = [0, 0];
  if (sz) {
    const ps = decodeVec2(first.s['ps']) ?? [0, 0];
    const ascentPx = (ascentOf(ctx, first.doc.font) * first.doc.size) / 100;
    const j = first.doc.justification;
    boxShift = [ps[0] + sz[0] / 2, ps[1] + sz[1] / 2];
    pivot = [j === 1 || j === 4 ? sz[0] / 2 : j === 2 || j === 5 ? 0 : -sz[0] / 2, -sz[1] / 2 + ascentPx];
    for (const c of converted) c.doc.box = { size: [sz[0], sz[1]], vAlign: 'TOP', firstBaselineFromTop: ascentPx };
    if (!ctx.ascentByFont.has(first.doc.font)) {
      ctx.report.push(item('warn', 'LOTTIE_IMPORT_REPAIRED', STAGE, `box text layer "${base.name}" uses a font with no ascent in fonts.list; the first baseline is taken at the box top`, `${at}/t`));
    }
    if (converted.some((c) => {
      const other = decodeVec2(c.s['ps']) ?? [0, 0];
      const otherSz = decodeVec2(c.s['sz']) ?? [0, 0];
      return c.doc.size !== first.doc.size || other[0] !== ps[0] || other[1] !== ps[1] || otherSz[0] !== sz[0] || otherSz[1] !== sz[1] || c.doc.justification !== j;
    })) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `text layer "${base.name}" keys box position, size or justification; the first document's box and pivot are used for all keys`, `${at}/t/d`, { feature: 'textBoxKeys' }));
    }
  }
  pinTextPivot(ctx, base, boxShift, pivot, at);

  const doc: Animated<TextDocument> = converted.length === 1
    ? { k: first.doc }
    : { keys: converted.map((c, i) => ({ t: c.t, v: c.doc, ...(i < converted.length - 1 ? { hold: true } : {}) })) };
  const animators = readAnimators(ctx, Array.isArray(t['a']) ? t['a'] : [], `${at}/t/a`, base.name);
  const p = t['p'];
  if (isRecord(p) && p['m'] !== undefined) ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `text layer "${base.name}" follows a path; text on a path is not in the IR`, `${at}/t/p`, { feature: 'textPath' }));
  const m = t['m'];
  if (isRecord(m)) {
    const a = decodeVec2(isRecord(m['a']) ? m['a']['k'] : undefined);
    if ((a && (a[0] !== 0 || a[1] !== 0)) || (isRecord(m['a']) && isKeyedRaw(m['a']['k']))) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `text layer "${base.name}" sets anchor point grouping alignment (More Options); it is dropped`, `${at}/t/m`, { feature: 'textGrouping' }));
    }
  }
  return { ...base, kind: 'text', doc, animators, pivot: 'firstBaseline' };
}

/** Moves a text layer's anchor onto its pivot (IR text space = Lottie space - d), compensating the position through the
 * layer's static rotation and scale so nothing moves on screen; reports when keyed transforms make that impossible. */
function pinTextPivot(ctx: Ctx, base: LayerBase, d: Vec2, pivot: Vec2, at: string): void {
  const t = base.transform;
  if (d[0] !== 0 || d[1] !== 0) {
    for (const m of base.masks) m.path = mapAnimated(m.path, (p) => ({ ...p, v: p.v.map((v) => [v[0] - d[0], v[1] - d[1]] as Vec2) }));
  }
  const pivotL: Vec2 = [pivot[0] + d[0], pivot[1] + d[1]];
  if (isKeyed(t.anchor) || isKeyed(t.rotation) || isKeyed(t.scale)) {
    t.anchor = mapAnimated(t.anchor, (a) => [a[0] - d[0], a[1] - d[1]] as Vec2);
    const a = firstValue(t.anchor);
    if (isKeyed(t.anchor) || Math.abs(a[0] - pivot[0]) > 1e-6 || Math.abs(a[1] - pivot[1]) > 1e-6) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `text layer "${base.name}" keys its anchor, rotation or scale, so its anchor cannot move onto the first-baseline pivot; After Effects pins the anchor there (10.13) and the text shifts`, `${at}/ks`, { feature: 'textPivot' }));
    }
    return;
  }
  const a = t.anchor.k;
  const sx = t.scale.k[0] / 100;
  const sy = t.scale.k[1] / 100;
  const r = (t.rotation.k * Math.PI) / 180;
  const vx = (pivotL[0] - a[0]) * sx;
  const vy = (pivotL[1] - a[1]) * sy;
  const off: Vec2 = [vx * Math.cos(r) - vy * Math.sin(r), vx * Math.sin(r) + vy * Math.cos(r)];
  t.anchor = { k: pivot };
  if (Math.abs(off[0]) < 1e-9 && Math.abs(off[1]) < 1e-9) return;
  const pos = t.position;
  if ('separated' in pos) {
    pos.x = mapAnimated(pos.x, (x) => x + off[0]);
    pos.y = mapAnimated(pos.y, (y) => y + off[1]);
  } else {
    t.position = mapAnimated(pos, (p) => [p[0] + off[0], p[1] + off[1]] as Vec2);
  }
}

function readAnimators(ctx: Ctx, list: unknown[], at: string, layerName: string): TextAnimator[] {
  const out: TextAnimator[] = [];
  list.forEach((raw, i) => {
    if (!isRecord(raw)) return;
    const aat = `${at}/${i}`;
    const s = isRecord(raw['s']) ? raw['s'] : {};
    const a = isRecord(raw['a']) ? raw['a'] : {};
    const sel: RangeSelector = {
      start: scalar(ctx, s['s'], `${aat}/s/s`, 0),
      end: scalar(ctx, s['e'], `${aat}/s/e`, 100),
      offset: scalar(ctx, s['o'], `${aat}/s/o`, 0),
      units: s['r'] === 2 ? 2 : 1,
      basedOn: ([1, 2, 3, 4].includes(s['b'] as number) ? s['b'] : 1) as RangeSelector['basedOn'],
      shape: ([1, 2, 3, 4, 5, 6].includes(s['sh'] as number) ? s['sh'] : 1) as RangeSelector['shape'],
      mode: 1,
    };
    const nonDefault = (key: string, def: number): boolean => s[key] !== undefined && firstValue(scalar(ctx, s[key], `${aat}/s/${key}`, def)) !== def;
    if (nonDefault('a', 100) || nonDefault('xe', 0) || nonDefault('ne', 0) || nonDefault('sm', 100) || s['rn'] === 1) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `text animator "${str(raw['nm'], String(i))}" on "${layerName}" uses amount, ease, smoothness or randomize; the IR range selector carries start, end, offset, units, based-on and shape only`, `${aat}/s`, { feature: 'textSelector' }));
    }
    const props: TextAnimator['props'] = {};
    if (a['o'] !== undefined) props.opacity = scalar(ctx, a['o'], `${aat}/a/o`, 100) as Animated<number | number[] | RGB>;
    if (a['p'] !== undefined) props.position = prop<number[]>(ctx, a['p'], `${aat}/a/p`, 'spatial', (r) => decodeVec2(r), [0, 0]) as Animated<number | number[] | RGB>;
    if (a['s'] !== undefined) props.scale = prop<number[]>(ctx, a['s'], `${aat}/a/s`, 'multiD', (r) => decodeVec2(r), [100, 100]) as Animated<number | number[] | RGB>;
    if (a['r'] !== undefined) props.rotation = scalar(ctx, a['r'], `${aat}/a/r`, 0) as Animated<number | number[] | RGB>;
    if (a['t'] !== undefined) props.tracking = scalar(ctx, a['t'], `${aat}/a/t`, 0) as Animated<number | number[] | RGB>;
    if (a['fc'] !== undefined) props.fillColor = color(ctx, a['fc'], `${aat}/a/fc`, [1, 1, 1]) as Animated<number | number[] | RGB>;
    if (a['sw'] !== undefined) props.strokeWidth = scalar(ctx, a['sw'], `${aat}/a/sw`, 0) as Animated<number | number[] | RGB>;
    if (a['ls'] !== undefined) props.lineSpacing = mapAnimated(scalar(ctx, a['ls'], `${aat}/a/ls`, 0), (y) => [0, y]) as Animated<number | number[] | RGB>;
    const extra = Object.keys(a).filter((key) => !['o', 'p', 's', 'r', 't', 'fc', 'sw', 'ls'].includes(key));
    if (extra.length) {
      ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `text animator "${str(raw['nm'], String(i))}" on "${layerName}" animates ${extra.join(', ')}, which the IR animator does not carry`, `${aat}/a`, { feature: 'textAnimatorProps', props: extra }));
    }
    out.push({ name: str(raw['nm'], `Animator ${i + 1}`), selectors: [sel], props });
  });
  return out;
}

// ------------------------------------------------------------------------------------------------------------ images

const MIME_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };

function mimeOfPath(p: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  return 'application/octet-stream';
}

function imageFootage(ctx: Ctx, refId: string, at: string): string | undefined {
  const done = ctx.footageByImage.get(refId);
  if (done) return done;
  const asset = ctx.imageAssets.get(refId);
  if (!asset) {
    ctx.report.push(item('loss', 'LOTTIE_IMPORT_UNSUPPORTED', STAGE, `image layer references asset "${refId}", which is not an image asset; it imports as a null`, at, { feature: 'missingAsset', refId }));
    return undefined;
  }
  const p = str(asset['p'], '');
  const u = str(asset['u'], '');
  const w = num(asset['w'], 0);
  const h = num(asset['h'], 0);
  let irAsset: Asset;
  const dataUrl = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(p);
  if (dataUrl) {
    const mime = dataUrl[1] ?? 'application/octet-stream';
    const body = dataUrl[3] ?? '';
    const bytes = dataUrl[2] ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8');
    const sha = sha256(bytes);
    const file = `img_${sha.slice(0, 16)}.${MIME_EXT[mime] ?? 'bin'}`;
    ctx.files[file] = new Uint8Array(bytes);
    irAsset = { id: `img_${sha.slice(0, 16)}`, kind: 'image', path: file, sha256: sha, mime, w, h };
  } else {
    const rel = u && !u.endsWith('/') ? `${u}/${p}` : `${u}${p}`;
    const bytes = ctx.opts.readFile?.(rel);
    if (bytes) {
      const sha = sha256(bytes);
      irAsset = { id: `img_${sha.slice(0, 16)}`, kind: 'image', path: rel, sha256: sha, mime: mimeOfPath(rel), w, h };
    } else {
      irAsset = { id: `lt:img:${refId}`, kind: 'image', path: rel, sha256: '', mime: mimeOfPath(rel), w, h };
      ctx.report.push(item('warn', 'LOTTIE_ASSET_UNREAD', STAGE, `image "${rel}" was not read, so its sha256 is empty; the build reports it until the file is beside the IR`, at, { path: rel }));
    }
  }
  if (!ctx.assets.some((a) => a.id === irAsset.id)) ctx.assets.push(irAsset);
  const fid = `lt:footage:${refId}`;
  ctx.footage.push({ id: fid, name: str(asset['nm'], refId), source: { kind: 'file', asset: irAsset.id, width: w, height: h, alpha: 'STRAIGHT' } });
  ctx.footageByImage.set(refId, fid);
  return fid;
}
