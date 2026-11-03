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
// layer comment (aeb:<id>), the protected frame-0 layer marker `aeb` with { id, nodeId, fileKey, url }, and the protected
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
// Phase 2 additions (docs/dev-notes/phase2-contracts.md):
// - the file key and version of a motion document come from the source it was run on, through SourceInfo.from (P2-22);
// - a spring-baked track adds a layer marker naming its parameters at baked.from (5.2 step 5, P2-23), read from `authored`
//   here because strip() removes it; the marker is derived, never stored in the IR, and Phase 3's readExport drops it;
// - a time remap on a nested comp at another frame rate: the IR holds frames of the nested comp (7.6), the runtime and
//   leaves.ts divide by the rate of the comp the layer sits in, so values and speeds are rescaled here and both read
//   seconds of the nested comp;
// - a motion script's path (meta.source and createdBy): an absolute one is reduced to its base name, since the chunks
//   travel to another machine and a bundle carries no builder path (6.1, as for FontRef.resolved.file above).
import { createHash } from 'node:crypto';
import type { AeirProject, Asset, Authored, BakeInfo, BezierPath, BuildDoc, Comp, FontRef, GradientStops, Layer, Mask, Marker, Origin, ReportItem, ShapeItem, SourceInfo } from '../ir/types.ts';
import { flipKeys, keysReversed, trackSpeedUnit } from '../ae/track-info.ts';
import { TOKEN_HEAD } from '../ir/ids.ts';
import { isFigId, toToken } from '../ir/index.ts';
import { walkTracks } from '../shared/compile.ts';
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

/** Markers the pipeline writes itself: moving one off an occupied frame is expected, a human's is not. */
const OWN_MARKER = /^(needs-human:|spring k=)/;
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

// by its comment and never by its frame: markers follow startTime (p17), so a slid layer's sits elsewhere and the build would add a second (P3-7)
function stripMarkers(markers: Marker[] | undefined): Marker[] {
  return (markers ?? []).filter((m) => m.comment !== 'aeb');
}

function figmaOf(o: { origin?: Origin }): NonNullable<Origin['figma']> | undefined {
  return o.origin?.figma;
}

/** The Figma source of a document, following the `from` link a motion pass (P2-22) or a read of an export (P3-4) leaves; null when there is none. */
export function figmaSource(source: SourceInfo): Extract<SourceInfo, { kind: 'figma' }> | null {
  let s: SourceInfo | undefined = source;
  while (s) {
    if (s.kind === 'figma') return s;
    s = s.kind === 'motion' || s.kind === 'ae' ? s.from : undefined;
  }
  return null;
}

/**
 * The layer markers that name a baked spring's parameters (5.2 step 5, P2-23): one at baked.from per distinct spring.
 * Separated Position shares `authored` and `baked` across its two axes, so the axes give one marker. A track unbaked by
 * `aeb motion unbake` keeps `authored` without `baked` and has no dense keys to explain, so it gives none.
 */
export function springMarkers(layer: Layer): Marker[] {
  const out: Marker[] = [];
  const seen = new Set<string>();
  walkTracks(layer, (track) => {
    const { authored, baked } = track as unknown as { authored?: Authored; baked?: BakeInfo };
    if (!baked) return;
    // two springs on one track: `authored` is the first run's, and baked.source.runs holds every run with its own
    const runs = (baked.source?.runs ?? []).map((r) => ({ from: r.from, spring: r.authored }));
    if (runs.length === 0) runs.push({ from: baked.from, spring: authored });
    for (const { from, spring } of runs) {
      if (spring?.kind !== 'spring') continue;
      const comment = `spring k=${spring.stiffness} c=${spring.damping} m=${spring.mass} v=${spring.velocity} settle=${spring.settleFrame}`;
      const key = `${from} ${comment}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ t: from, comment });
    }
  });
  return out.sort((a, b) => a.t - b.t);
}

// Rescale one precomp layer's time remap from frames of its nested comp to frames of the comp it sits in: 45-layer
// writeTimeRemap and leaves.ts valueScale divide by the host rate, so they stay as they are or this scales twice.
function remapToHostFrames(layer: Layer, hostFps: number, fpsOf: ReadonlyMap<string, number>): void {
  if (layer.kind !== 'precomp' || !layer.timeRemap) return;
  const nested = fpsOf.get(layer.comp);
  if (!nested || nested === hostFps) return;
  const f = hostFps / nested;
  const remap = layer.timeRemap;
  if ('k' in remap) {
    remap.k *= f;
    return;
  }
  for (const key of remap.keys) {
    key.v *= f;
    if (!key.ae) continue;
    for (const e of [...key.ae.easeIn, ...key.ae.easeOut]) e.speed *= f;
  }
}

// A speed the IR holds in units per composition second, as AE reads it on this track (L-38, L-40). Only the speeds move: the values stay, so
// this is no valueScale, and the runtime writes what it is given. `expected` is built from this document, so the gate's reference moves with it.
// On a negative stretch the list goes in AE's order with its sides swapped (P3-25): the runtime writes a key by its place in the list, and
// layer time runs backwards there.
function speedsToAe(layer: Layer, compHeight: number): void {
  walkTracks(layer, (track, pointer) => {
    const unit = trackSpeedUnit(pointer, layer, compHeight);
    if (unit !== 1) {
      for (const key of track.keys) {
        if (!key.ae) continue;
        for (const e of [...key.ae.easeIn, ...key.ae.easeOut]) e.speed /= unit;
      }
    }
    if (keysReversed(layer.stretch)) track.keys = flipKeys(track.keys);
  });
}

/** The layer comment as emitted: the identity token, then the human's lines (a stale token line is dropped). */
export function commentWithToken(id: string, comment: string | undefined): string {
  const lines = (comment ?? '').split(/\r\n|\r|\n/);
  if (TOKEN_HEAD.test(lines[0] ?? '')) lines.shift();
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
      delete o['unbaked'];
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

/** The comps comps[0] does not reach through precomp layers: built and filed, and the exporter finds them by the build's marker (P3-8). */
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

// an absolute path on either platform: a relative one names the project, not the builder's machine
const ABSOLUTE_PATH = /^([\\/]|[A-Za-z]:[\\/])/;

function portableScript(script: string): string {
  return ABSOLUTE_PATH.test(script) ? baseName(script) : script;
}

function portableSource(source: SourceInfo): SourceInfo {
  if (source.kind !== 'motion' && source.kind !== 'ae') return source;
  const out: SourceInfo = source.kind === 'motion' ? { ...source, script: portableScript(source.script) } : { ...source };
  if (source.from) out.from = portableSource(source.from);
  return out;
}

function portableFont(f: FontRef): FontRef {
  if (!f.resolved) return f;
  return { ...f, resolved: { ...f.resolved, file: baseName(f.resolved.file) } };
}

/**
 * The document as a bundle may carry it: what toBuildDoc does to its own copy, on the snapshot's (6.1, P3-3). The folder travels to the animator's machine,
 * so nothing in it names the builder's disk: a font's file, a script, an asset's path.
 */
export function portableDoc(doc: AeirProject): AeirProject {
  const out = structuredClone(doc);
  out.meta.source = portableSource(out.meta.source);
  out.fonts = out.fonts.map(portableFont);
  for (const a of out.assets) if (ABSOLUTE_PATH.test(a.path)) a.path = baseName(a.path);
  for (const comp of out.comps) for (const layer of comp.layers) if (layer.createdBy?.script !== undefined) layer.createdBy.script = portableScript(layer.createdBy.script);
  return out;
}

/** The BuildDoc the chunks are emitted from (section 6.3). Pure: reads nothing from disk. */
export function toBuildDoc(doc: AeirProject, opts: ToBuildDocOptions = {}): BuildDoc {
  const src = structuredClone(doc);
  const buildId = opts.buildId ?? src.meta.buildId ?? '';
  const allowExpressions = opts.allowExpressions === true;
  const source = figmaSource(src.meta.source);
  const docFileKey = source?.fileKey ?? '';
  const docVersion = source?.version ?? '';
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
  const fpsOf = new Map(src.comps.map((c) => [c.id, c.fps]));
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
    for (const layer of comp.layers) {
      emitLayer(layer, docFileKey, defs, presets, notes);
      remapToHostFrames(layer, comp.fps, fpsOf);
      speedsToAe(layer, comp.height);
    }
    return comp;
  });

  const assets: Asset[] = src.assets
    .filter((a) => a.kind === 'image')
    .map((a) => ({ ...a, path: 'assets/' + slugFromSha(a.sha256, assetExt(a.mime, a.path)) }));

  const meta = { ...src.meta, source: portableSource(src.meta.source), buildId };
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
  // the importer's frame-0 notes (needs-human:) and the emitter's spring markers land on frame 0 by construction, and frame 0
  // of a comp always holds the identity marker, so a cue there has nowhere else to go: moving those is expected, and the author
  // can do nothing about it. Any other frame means two markers were asked for at once
  const own = OWN_MARKER.test(mv.comment) || mv.from === 0;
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
  if (layer.createdBy?.script !== undefined) layer.createdBy.script = portableScript(layer.createdBy.script);
  const layerMarker: Marker = {
    t: 0,
    comment: 'aeb',
    params: {
      id: layer.id,
      nodeId: isFigId(layer.id) ? (fig?.nodeId ?? layer.id.slice(4)) : '',
      fileKey: fig?.fileKey ?? docFileKey,
      url: fig?.url ?? '',
    },
    protected: true,
  };
  // springMarkers goes after the IR's own markers, so a spring marker moves rather than a human's; a marker that already
  // says the same thing (a document that skipped readExport) stands in for it
  const irMarkers = stripMarkers(layer.markers);
  const springs = springMarkers(layer).filter((s) => !irMarkers.some((m) => m.comment === s.comment));
  const placed = placeMarkers(layerMarker, [...irMarkers, ...springs]);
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
