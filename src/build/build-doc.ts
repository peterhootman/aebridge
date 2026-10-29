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
// Phase 1 additions (docs/dev-notes/phase1-requests-build.md lists them for the runtime owner):
// - comp order: comps[0] stays the main comp (the IR and runtime contract); the comps it reaches through precomp layers
//   follow in dependency order, every comp after the comps its precomp layers use (children first, depth-first in
//   layer order), then the comps nothing reaches, in IR order. The runtime creates every comp item before it builds any
//   layer, so the order only decides which comp's layers are built first.
// - a footage layer cropped by 'mask' (10.14) carries the crop as a real Mask: { id: <layer>#crop, name 'crop' (the
//   name 70-footage gives its own), ADD, derivedFrom 'crop', path = crop.maskPath (footage pixel space) as a defs ref,
//   opacity 100, feather 0, expansion 0 }, appended after the layer's own masks unless one with derivedFrom 'crop' is
//   already there; crop.maskPath stays too, so the runtime's own synthesis sees the mask and does not add a second.
// - fonts: FontRef.resolved.file is reduced to its base name (the chunks travel to another machine; the runtime reads
//   psName and candidates only).
// - assets: only image assets travel; font and preset assets (files on the builder's disk) are left out, since fonts
//   never ship in a bundle and presets are regenerated from the stops and listed in `presets`.
// - markers: AE holds one marker per time, so an IR marker on the frame of another (the emitter's frame-0 `aeb` marker
//   included) would overwrite it; such a marker moves to the next free frame and opts.notes gets MARKER_MOVED.
import { createHash } from 'node:crypto';
import type { AeirProject, Asset, BezierPath, BuildDoc, Comp, FontRef, GradientStops, Layer, Mask, Marker, Origin, ReportItem, ShapeItem } from '../ir/types.ts';
import { isFigId, toToken } from '../ir/index.ts';
import { presetSha, type PaintKind } from './ffx.ts';
import { assetExt, slugFromSha } from './slug.ts';

export interface ToBuildDocOptions {
  buildId?: string; // default doc.meta.buildId, else ''
  allowExpressions?: boolean; // default false: every expression is removed
  notes?: ReportItem[]; // receives MARKER_MOVED items (stage build) for markers moved off an occupied frame
}

/**
 * The emitter's marker list: the `aeb` marker first, then the IR markers, each on a frame no earlier marker holds (AE keeps
 * one marker per time, so a second one at the same time would replace the first). Returns the moves made.
 */
export function placeMarkers(aeb: Marker, markers: Marker[]): { list: Marker[]; moved: { from: number; to: number; comment: string }[] } {
  const taken = new Set<number>([aeb.t]);
  const moved: { from: number; to: number; comment: string }[] = [];
  const list: Marker[] = [aeb];
  for (const m of markers) {
    let t = m.t;
    if (taken.has(t)) {
      t = Math.floor(t) + 1;
      while (taken.has(t)) t++;
      moved.push({ from: m.t, to: t, comment: m.comment });
    }
    taken.add(t);
    list.push(t === m.t ? m : { ...m, t });
  }
  return { list, moved };
}

export interface PathRef {
  ref: string;
}

const TOKEN_LINE = /^aeb:(fig|cl|ae|svg|lt):/;
/** The evidence channel's item-name form (src/ae/rifx.ts CHANNEL_RE). */
const CHANNEL_NAME = /^(AEB|PROBE):[A-Za-z0-9_.-]+:(\d{3,}|END):/;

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
      // strings whose names must survive); raw effect and raw style params are arrays and are walked like any track
      if (k === 'ae' || k === 'meta') continue;
      if (k === 'params' && !Array.isArray(o[k])) continue;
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

/**
 * The comps in build order: comps[0] (the main comp) first, then every comp it reaches through precomp layers in
 * dependency order (a comp after every comp its precomp layers use: depth-first, children first, in layer order), then
 * the comps nothing reaches, in IR order. A precomp cycle (validate refuses one) is cut where it closes.
 */
export function compBuildOrder(comps: readonly Comp[]): Comp[] {
  const main = comps[0];
  if (!main) return [];
  const byId = new Map(comps.map((c) => [c.id, c]));
  const placed = new Set<string>([main.id]);
  const order: Comp[] = [];
  const onPath = new Set<string>();
  // iterative post-order: a frame is (comp, next layer index); a comp is emitted after all of its children
  const visit = (root: Comp): void => {
    const stack: { comp: Comp; i: number }[] = [{ comp: root, i: 0 }];
    onPath.add(root.id);
    while (stack.length) {
      const top = stack[stack.length - 1] as { comp: Comp; i: number };
      const layers = top.comp.layers;
      let pushed = false;
      while (top.i < layers.length) {
        const l = layers[top.i++] as Layer;
        if (l.kind !== 'precomp') continue;
        const child = byId.get(l.comp);
        if (!child || placed.has(child.id) || onPath.has(child.id)) continue;
        onPath.add(child.id);
        stack.push({ comp: child, i: 0 });
        pushed = true;
        break;
      }
      if (pushed) continue;
      stack.pop();
      onPath.delete(top.comp.id);
      if (!placed.has(top.comp.id)) {
        placed.add(top.comp.id);
        order.push(top.comp);
      }
    }
  };
  visit(main);
  const reached = order.filter((c) => c.id !== main.id);
  const rest = comps.filter((c) => !placed.has(c.id));
  return [main, ...reached, ...rest];
}

/** The comps comps[0] does not reach through precomp layers (kept in the bundle, never exported back). */
export function unreachableComps(comps: readonly Comp[]): Comp[] {
  const main = comps[0];
  if (!main) return [];
  const byId = new Map(comps.map((c) => [c.id, c]));
  const seen = new Set<string>([main.id]);
  const queue: Comp[] = [main];
  while (queue.length) {
    const c = queue.shift() as Comp;
    for (const l of c.layers) {
      if (l.kind === 'precomp' && !seen.has(l.comp) && byId.has(l.comp)) {
        seen.add(l.comp);
        queue.push(byId.get(l.comp) as Comp);
      }
    }
  }
  return comps.filter((c) => !seen.has(c.id));
}

function baseName(file: string): string {
  const parts = file.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

function portableFont(f: FontRef): FontRef {
  if (!f.resolved) return f;
  return { ...f, resolved: { ...f.resolved, file: baseName(f.resolved.file) } };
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

  const notes = opts.notes;
  // item names are the evidence channel (AEB:<name>:<index>:<chunk>, read back from the saved .aep): a comp, footage or
  // folder named that way would be read as channel text and break evidence ingest, so its colon after the prefix becomes
  // a hyphen
  const neutral = (kind: string, id: string, name: string): string => {
    if (!CHANNEL_NAME.test(name)) return name;
    const safe = name.replace(/^(AEB|PROBE):/, '$1-');
    notes?.push({ level: 'warn', code: 'CHANNEL_NAME_NEUTRALIZED', stage: 'build', at: id, message: `${kind} name ${JSON.stringify(name)} has the evidence-channel form; it is built as ${JSON.stringify(safe)}`, data: { name, built: safe } });
    return safe;
  };
  for (const c of src.comps) c.name = neutral('comp', c.id, c.name);
  for (const f of src.footage) f.name = neutral('footage', f.id, f.name);
  for (const f of src.folders) f.name = neutral('folder', f.id, f.name);
  const comps: Comp[] = compBuildOrder(src.comps).map((comp) => {
    const fig = figmaOf(comp);
    const compMarker: Marker = {
      t: 0,
      comment: 'aeb',
      params: { fileKey: fig?.fileKey ?? docFileKey, version: fig?.version ?? docVersion, buildId },
      protected: true,
    };
    const placed = placeMarkers(compMarker, stripMarkers(comp.markers));
    comp.markers = placed.list;
    if (notes) for (const mv of placed.moved) notes.push(markerNote(`comp "${comp.name}"`, comp.id, mv));
    for (const layer of comp.layers) emitLayer(layer, docFileKey, defs, presets, notes);
    return comp;
  });

  const assets: Asset[] = src.assets
    .filter((a) => a.kind === 'image')
    .map((a) => ({ ...a, path: 'assets/' + slugFromSha(a.sha256, assetExt(a.mime, a.path)) }));

  const meta = { ...src.meta, buildId };
  const out: BuildDoc = {
    aeir: 1,
    buildId,
    aeTarget: src.meta.aeTarget,
    pixelScale: src.meta.pixelScale,
    meta,
    folders: src.folders,
    footage: src.footage,
    fonts: src.fonts.map(portableFont),
    assets,
    presets: [...presets.values()],
    defs,
    comps,
  };
  if (out.aeTarget === undefined) delete (out as { aeTarget?: unknown }).aeTarget;
  strip(out, allowExpressions);
  return out;
}

/** The crop of a footage layer cut by 'mask' (10.14) as the Mask the runtime builds; null when none is needed. */
export function cropMask(layer: Layer): Mask | null {
  if (layer.kind !== 'footage' || !layer.crop || layer.crop.by !== 'mask' || !layer.crop.maskPath) return null;
  if (layer.masks.some((m) => m.derivedFrom === 'crop')) return null;
  return {
    id: `${layer.id}#crop`,
    name: 'crop',
    mode: 'ADD',
    inverted: false,
    path: { k: roundPath(layer.crop.maskPath) },
    opacity: { k: 100 },
    feather: { k: [0, 0] },
    expansion: { k: 0 },
    derivedFrom: 'crop',
  };
}

function markerNote(what: string, at: string, mv: { from: number; to: number; comment: string }): ReportItem {
  // the importer writes its own frame-0 notes (needs-human:); moving those is expected, a human's or the motion API's is not
  const own = /^needs-human:/.test(mv.comment);
  return {
    level: own ? 'info' : 'warn',
    code: 'MARKER_MOVED',
    stage: 'build',
    at,
    message: `${what}: marker ${JSON.stringify(mv.comment)} moved from frame ${mv.from} to ${mv.to}; AE holds one marker per time and an earlier marker (the frame-0 aeb identity marker, or another) holds frame ${mv.from}`,
    data: mv,
  };
}

function emitLayer(layer: Layer, docFileKey: string, defs: Record<string, BezierPath>, presets: Map<string, { sha: string; file: string; kind: PaintKind }>, notes?: ReportItem[]): void {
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
  const placed = placeMarkers(layerMarker, stripMarkers(layer.markers));
  layer.markers = placed.list;
  if (notes) for (const mv of placed.moved) notes.push(markerNote(`layer "${layer.name}"`, layer.id, mv));
  const crop = cropMask(layer);
  if (crop) layer.masks.push(crop);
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
