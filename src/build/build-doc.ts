// toBuildDoc: the IR after compileAe as the chunks carry it (ARCHITECTURE.md sections 3.2 BuildDoc, 6.3 and 11.2).
//
// Removed: origin (everywhere), report, calibration, plan and merge (top level), authored and baked (keyed tracks),
// easeIn, easeOut, to and ti (keys; the `ae` block is the exact AE representation and stays), and every expression
// unless the caller allows them (build applies the policy of section 15 first and reports EXPRESSION_DROPPED).
// Rewritten: every static PathItem.path and Mask.path value becomes { ref } into `defs` (identical paths stored once,
// keyed by a content hash), every BezierPath rounded to 3 decimals; image asset paths become their bundle path
// (assets/img_<sha16>.<ext>); gradient paints get `preset` = the sha of their stop list and paint kind, listed once in
// `presets`.
// Added (11.2, emitter-only, derived here and never stored in the IR): the identity token as the first line of every
// layer comment (aeb:<id>), the protected frame-0 layer marker `aeb` with { nodeId, fileKey, url }, and the protected
// frame-0 comp marker `aeb` with { fileKey, version, buildId }. A token line or an `aeb` frame-0 marker already in the IR
// (a fixture, or a document that skipped readExport) is replaced, never duplicated.
import { createHash } from 'node:crypto';
import type { AeirProject, Asset, BezierPath, BuildDoc, Comp, GradientStops, Layer, Marker, Origin, ShapeItem } from '../ir/types.ts';
import { isFigId, toToken } from '../ir/index.ts';
import { presetSha, type PaintKind } from './ffx.ts';
import { assetExt, slugFromSha } from './slug.ts';

export interface ToBuildDocOptions {
  buildId?: string; // default doc.meta.buildId, else ''
  allowExpressions?: boolean; // default false: every expression is removed
}

export interface PathRef {
  ref: string;
}

const TOKEN_LINE = /^aeb:(fig|cl|ae|svg|lt):/;

function r3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}

/** A BezierPath with every coordinate rounded to 3 decimals (section 6.3). */
export function roundPath(p: BezierPath): BezierPath {
  const pts = (list: [number, number][]): [number, number][] => list.map((q) => [r3(q[0]), r3(q[1])]);
  return { closed: !!p.closed, v: pts(p.v), i: pts(p.i), o: pts(p.o) };
}

export function isBezierPath(v: unknown): v is BezierPath {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return Array.isArray(o['v']) && Array.isArray(o['i']) && Array.isArray(o['o']) && 'closed' in o;
}

/** The defs key of a (rounded) path: a content hash, so identical paths share one entry across the document. */
export function pathDefId(p: BezierPath): string {
  return 'path_' + createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 16);
}

function stripMarkers(markers: Marker[] | undefined): Marker[] {
  return (markers ?? []).filter((m) => !(m.t === 0 && m.comment === 'aeb'));
}

function figmaOf(o: { origin?: Origin }): NonNullable<Origin['figma']> | undefined {
  return o.origin?.figma;
}

/** The layer comment as emitted: the identity token, then the human's lines (a stale token line is dropped). */
export function commentWithToken(id: string, comment: string | undefined): string {
  const lines = (comment ?? '').split(/\r\n|\r|\n/);
  if (TOKEN_LINE.test(lines[0] ?? '')) lines.shift();
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return [toToken(id), ...lines].join('\n');
}

// Remove origin everywhere, authored and baked on keyed tracks, the handle fields on keys, and expressions when not
// allowed; round keyed path values. Iterative: shape groups may nest thousands deep.
function strip(root: unknown, allowExpressions: boolean): void {
  const stack: unknown[] = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const x of node) if (x && typeof x === 'object') stack.push(x);
      continue;
    }
    const o = node as Record<string, unknown>;
    if (o['origin'] && typeof o['origin'] === 'object') delete o['origin'];
    if (!allowExpressions && typeof o['expression'] === 'string') delete o['expression'];
    if (Array.isArray(o['keys'])) {
      delete o['authored'];
      delete o['baked'];
      for (const k of o['keys'] as unknown[]) {
        if (!k || typeof k !== 'object') continue;
        const key = k as Record<string, unknown>;
        delete key['easeIn'];
        delete key['easeOut'];
        delete key['to'];
        delete key['ti'];
        if (isBezierPath(key['v'])) key['v'] = roundPath(key['v']);
      }
    }
    for (const k of Object.keys(o)) {
      // the exact AE key data, layer flags, marker params and meta carry no tracks (and marker params are free-form
      // strings whose names must survive)
      if (k === 'ae' || k === 'params' || k === 'meta') continue;
      const v = o[k];
      if (v && typeof v === 'object') stack.push(v);
    }
  }
}

function staticPathToRef(animated: unknown, defs: Record<string, BezierPath>): void {
  if (!animated || typeof animated !== 'object') return;
  const a = animated as Record<string, unknown>;
  if (!('k' in a) || !isBezierPath(a['k'])) return;
  const p = roundPath(a['k']);
  const id = pathDefId(p);
  if (!defs[id]) defs[id] = p;
  a['k'] = { ref: id } satisfies PathRef;
}

function visitItems(items: ShapeItem[], f: (item: ShapeItem) => void): void {
  const stack: ShapeItem[][] = [items];
  while (stack.length) {
    const list = stack.pop() as ShapeItem[];
    for (const item of list) {
      f(item);
      if (item.kind === 'group') stack.push(item.items);
    }
  }
}

/** The BuildDoc the chunks are emitted from (section 6.3). Pure: reads nothing from disk. */
export function toBuildDoc(doc: AeirProject, opts: ToBuildDocOptions = {}): BuildDoc {
  const src = structuredClone(doc);
  const buildId = opts.buildId ?? src.meta.buildId ?? '';
  const allowExpressions = opts.allowExpressions === true;
  const source = src.meta.source;
  const docFileKey = source.kind === 'figma' ? source.fileKey : '';
  const docVersion = source.kind === 'figma' ? source.version : '';
  const defs: Record<string, BezierPath> = {};
  const presets = new Map<string, { sha: string; file: string; kind: PaintKind }>();

  const comps: Comp[] = src.comps.map((comp) => {
    const fig = figmaOf(comp);
    const compMarker: Marker = {
      t: 0,
      comment: 'aeb',
      params: { fileKey: fig?.fileKey ?? docFileKey, version: fig?.version ?? docVersion, buildId },
      protected: true,
    };
    comp.markers = [compMarker, ...stripMarkers(comp.markers)];
    for (const layer of comp.layers) emitLayer(layer, docFileKey, defs, presets);
    return comp;
  });

  const assets: Asset[] = src.assets.map((a) => {
    if (a.kind !== 'image') return a;
    return { ...a, path: 'assets/' + slugFromSha(a.sha256, assetExt(a.mime, a.path)) };
  });

  const meta = { ...src.meta, buildId };
  const out: BuildDoc = {
    aeir: 1,
    buildId,
    aeTarget: src.meta.aeTarget,
    pixelScale: src.meta.pixelScale,
    meta,
    folders: src.folders,
    footage: src.footage,
    fonts: src.fonts,
    assets,
    presets: [...presets.values()],
    defs,
    comps,
  };
  if (out.aeTarget === undefined) delete (out as { aeTarget?: unknown }).aeTarget;
  strip(out, allowExpressions);
  return out;
}

function emitLayer(layer: Layer, docFileKey: string, defs: Record<string, BezierPath>, presets: Map<string, { sha: string; file: string; kind: PaintKind }>): void {
  const fig = figmaOf(layer);
  layer.ae.comment = commentWithToken(layer.id, layer.ae.comment);
  const layerMarker: Marker = {
    t: 0,
    comment: 'aeb',
    params: {
      nodeId: isFigId(layer.id) ? (fig?.nodeId ?? layer.id.slice(4)) : '',
      fileKey: fig?.fileKey ?? docFileKey,
      url: fig?.url ?? '',
    },
    protected: true,
  };
  layer.markers = [layerMarker, ...stripMarkers(layer.markers)];
  for (const m of layer.masks) staticPathToRef(m.path, defs);
  if (layer.kind === 'footage' && layer.crop?.maskPath) layer.crop.maskPath = roundPath(layer.crop.maskPath);
  if (layer.kind === 'shape') {
    visitItems(layer.contents, (item) => {
      if (item.kind === 'path') staticPathToRef(item.path, defs);
      if (item.kind === 'gradientFill' || item.kind === 'gradientStroke') {
        const kind: PaintKind = item.kind === 'gradientFill' ? 'fill' : 'stroke';
        const sha = presetSha(item.stops as GradientStops, kind);
        if (!presets.has(sha)) presets.set(sha, { sha, file: 'presets/' + slugFromSha(sha, 'ffx'), kind });
        item.preset = sha;
      }
    });
  }
}
