// expectedExport: the full ExportDoc a correct run of the bundle must read back (ARCHITECTURE.md sections 3.2, 4 fake-ae
// row, 11.1 and 11.2). The fake AE runs the bundle, then aeb-export.jsx --full against its own tree, and compares the
// two documents; both sides go through src/ae/typed-map.ts, so the comparison is by matchName path.
//
// Shape of the tree (the contract with the exporter and the fake AE until either pins it tighter):
// - comps: comps[0] and every comp it reaches through precomp layers, in BuildDoc order; `id` is the IR comp id; settings
//   in seconds; markers as AE reads them (seconds), the build's protected `aeb` comp marker included.
// - layers in stack order (layers[0] is AE layer 1); identity.token is the comment's first line, identity.comment the
//   rest, identity.layerId 0 (AE assigns it at run time; compare by token); flags from the layer with times in seconds,
//   parent and matte source as tokens, stretch 100 when the IR has none.
// - props: one PropertyGroup per layer ('ADBE Vector Layer', 'ADBE Text Layer' or 'ADBE AV Layer') whose children are
//   the matchName groups on the leaves' paths, created for every typed leaf the IR holds (static or keyed), ordered
//   like AE (indexed children by propertyIndex, others in matchnames.json order); indexed groups carry the IR item's
//   name and enabled flag; leaves are RawProperty records { mn, type, value | keys, expression? } in AE-native units
//   (leaves.ts). Raw effects, raw styles and `extra` trees are appended as they are.
// - scope 'full', channel 'file', app { version: aeTarget, os, engine: 'ExtendScript' }.
// - source: what each layer is made from (ExportLayer.source, the exporter's 20-walk form): shape, text, null, precomp
//   with the comp id, solid and adjustment with color, width and height, footage with the item name and size.
// - what AE changes by itself: a layer that is another layer's track matte reads back enabled = false (setTrackMatte
//   turns the matte's video off, measured p10; the runtime leaves it).
// - runtime predictions for the target (leaves.ts LeafContext.target): layer styles without a measured command id for
//   the target are left out (the runtime skips them in conservative mode, 6.7); a box text anchor is the computed one
//   when the first baseline is pinned and is left out when the readback solve sets it; text documents carry the
//   version-gated members the runtime writes on that version. The runtime notes the build can predict are added to the
//   comp's markers like 40-project noteMarker places them (layers bottom to top, the first free frame from 1): the
//   placeholder note of a footage layer whose asset file the bundle lacks, and the conservative-mode style skip
//   `needs-human: add the <style> layer style to <layer name>` (left out with assumeDefaults); `AEB FAILED AT` and the
//   other `needs-human:` notes come from failures and are not predicted.
// - markers are listed in time order, as AE reads them back (a marker property is keyed by time).
import type { AeKeyData, BuildDoc, Comp, ExportDoc, ExportLayer, FontRef, Keyframe, Layer, PropertyGroup, RawProperty, ReportItem } from '../ir/types.ts';
import { lookup, rows, type MatchRow } from '../ae/matchnames.ts';
import { qualifyPointer } from '../ae/typed-map.ts';
import { get as calibrationGet, targetKey, targets as calibrationTargets } from '../calibration.ts';
import { walkTracks } from '../shared/compile.ts';
import { isBezierPath } from './build-doc.ts';
import { calibrationEntry, LAYER_STYLE_ORDER } from './manifest.ts';
import { fingerprint } from './fingerprint.ts';
import { emittedValue } from './escape.ts';
import { layerLeaves, nativeMarkers, styleName, type Leaf, type LeafContext, type NativeKey } from './leaves.ts';

export interface ExpectedOptions {
  os?: string; // default 'mac'
  aeTarget?: string; // default build.aeTarget ?? '26.5'
  assumeDefaults?: boolean; // AEB_MANIFEST.options.assumeDefaults: the runtime writes the 24.6 box members on any target
  missingAssets?: string[]; // ids of image assets whose file is not in the bundle (the runtime places a placeholder)
}

/** Whether the calibration entry the runtime uses on this target lists a measured layer-style command for `name`. */
export function styleCommandMeasured(aeTarget: string, os: string): (name: string) => boolean {
  const key = targetKey(aeTarget, os);
  if (!calibrationTargets().includes(key)) return () => false;
  const entry = calibrationEntry(key);
  if (!entry.measured.includes('commands.layerStyles')) return () => false;
  return (name: string): boolean => {
    const i = (LAYER_STYLE_ORDER as readonly string[]).indexOf(name);
    const id = i >= 0 ? entry.commands.layerStyles[i] : null;
    return typeof id === 'number' && id > 0;
  };
}

/** True when the target has a measured calibration entry (the runtime is not in conservative mode there). */
export function targetMeasured(aeTarget: string, os: string): boolean {
  return calibrationTargets().includes(targetKey(aeTarget, os));
}

const ORDER = new Map<string, number>();
rows().forEach((r, i) => {
  if (!ORDER.has(r.mn)) ORDER.set(r.mn, i);
});
const ROOT_ORDER = ['ADBE Marker', 'ADBE Time Remapping', 'ADBE Text Properties', 'ADBE Root Vectors Group', 'ADBE Mask Parade', 'ADBE Effect Parade', 'ADBE Transform Group', 'ADBE Layer Styles'];

export function layerMatchName(kind: Layer['kind']): string {
  if (kind === 'shape') return 'ADBE Vector Layer';
  if (kind === 'text') return 'ADBE Text Layer';
  return 'ADBE AV Layer';
}

/** The identity token on a BuildDoc layer: the first line of its comment. */
export function tokenOf(layer: Layer): string {
  return (layer.ae.comment ?? '').split(/\r\n|\r|\n/)[0] as string;
}

function scaleFor(aeTarget: string, os: string): (key: string) => number {
  return (key: string): number => {
    const v = calibrationGet(key, aeTarget, os).value;
    if (typeof v !== 'number') throw new Error(`expectedExport: calibration ${key} has no numeric value for ${aeTarget}-${os}`);
    return v;
  };
}

function contextFor(build: BuildDoc, comp: Comp, opts: ExpectedOptions, forExport: boolean): LeafContext {
  const tokens = new Map<string, string>();
  for (const l of comp.layers) tokens.set(l.id, tokenOf(l));
  const fonts = new Map<string, FontRef>(build.fonts.map((f) => [f.id, f]));
  const aeTarget = opts.aeTarget ?? build.aeTarget ?? '26.5';
  const os = opts.os ?? 'mac';
  const version = parseFloat(aeTarget);
  const ctx: LeafContext = {
    fps: comp.fps,
    defs: build.defs,
    tokens,
    fonts,
    scale: scaleFor(aeTarget, os),
    version: Number.isFinite(version) ? version : 26.5,
    boxMembers: targetMeasured(aeTarget, os) || opts.assumeDefaults === true,
  };
  if (forExport) ctx.target = { styleCommand: styleCommandMeasured(aeTarget, os) };
  return ctx;
}

/** The ids of the layers a comp uses as track mattes: AE switches their video off when the matte is set (p10). */
export function matteSources(comp: Comp): Set<string> {
  const out = new Set<string>();
  for (const l of comp.layers) if (l.matte) out.add(l.matte.source);
  return out;
}

/** ExportLayer.source for a BuildDoc layer: the exporter's 20-walk form. */
export function layerSource(layer: Layer, build: BuildDoc): NonNullable<ExportLayer['source']> {
  switch (layer.kind) {
    case 'shape':
    case 'text':
    case 'null':
      return { kind: layer.kind };
    case 'precomp':
      return { kind: 'precomp', comp: layer.comp };
    default: {
      const f = build.footage.find((x) => x.id === layer.footage);
      const kind = layer.kind === 'adjustment' ? 'adjustment' : layer.kind === 'solid' ? 'solid' : 'footage';
      if (!f) return { kind };
      if (f.source.kind === 'solid' && kind !== 'footage') return { kind, color: f.source.color.slice(), width: f.source.width, height: f.source.height };
      if (f.source.kind === 'solid') return { kind: 'solid', color: f.source.color.slice(), width: f.source.width, height: f.source.height };
      return { kind, name: f.name, width: f.source.width, height: f.source.height };
    }
  }
}

/**
 * The comp notes the runtime adds that the build can predict, in build order (layers bottom to top): the placeholder note
 * of a footage layer whose asset file is not in the bundle (70-footage footageLayer, always), then the conservative-mode
 * layer-style skips (90-effects styleSkipped, none with assumeDefaults).
 */
export function predictedNotes(comp: Comp, styleCommand: (name: string) => boolean, assumeDefaults: boolean, missing?: { build: BuildDoc; assets: ReadonlySet<string> }): string[] {
  const out: string[] = [];
  for (let i = comp.layers.length - 1; i >= 0; i--) {
    const l = comp.layers[i] as Layer;
    if (missing && l.kind === 'footage') {
      const f = missing.build.footage.find((x) => x.id === l.footage);
      const asset = f && f.source.kind === 'file' ? missing.build.assets.find((a) => a.id === (f.source as { asset: string }).asset) : undefined;
      if (f && asset && missing.assets.has(asset.id)) out.push(`needs-human: replace the placeholder under ${l.name} with ${f.name} (${asset.path} is missing from the handoff folder)`);
    }
    if (assumeDefaults) continue;
    for (const st of l.styles) {
      const name = styleName(st);
      if (!styleCommand(name)) out.push(`needs-human: add the ${name} layer style to ${l.name}`);
    }
  }
  return out;
}

/** A comp's markers with the predicted notes on the first free frames from 1 (40-project noteMarker), in time order. */
export function compMarkersWithNotes(comp: Comp, notes: string[]): Comp['markers'] {
  const taken = new Set(comp.markers.map((m) => m.t));
  const out = comp.markers.slice();
  for (const comment of notes) {
    let t = 1;
    while (taken.has(t)) t++;
    taken.add(t);
    out.push({ t, comment });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Comps reachable from comps[0] through precomp layers, in BuildDoc order. */
export function exportedComps(build: BuildDoc): Comp[] {
  const first = build.comps[0];
  if (!first) return [];
  const byId = new Map(build.comps.map((c) => [c.id, c]));
  const reached = new Set<string>([first.id]);
  const queue = [first];
  while (queue.length) {
    const c = queue.shift() as Comp;
    for (const l of c.layers) {
      if (l.kind === 'precomp' && !reached.has(l.comp) && byId.has(l.comp)) {
        reached.add(l.comp);
        queue.push(byId.get(l.comp) as Comp);
      }
    }
  }
  return build.comps.filter((c) => reached.has(c.id));
}

const ORDER_KEY = new WeakMap<object, number>();

function orderOf(el: string, rootLevel: boolean): number {
  const m = /^(.*):(\d+)$/.exec(el);
  if (m) return 1e6 + Number(m[2]);
  if (rootLevel) {
    const i = ROOT_ORDER.indexOf(el);
    if (i >= 0) return i;
  }
  return 1000 + (ORDER.get(el) ?? 900000);
}

function sortTree(root: PropertyGroup): void {
  const stack: PropertyGroup[] = [root];
  while (stack.length) {
    const g = stack.pop() as PropertyGroup;
    g.children.sort((a, b) => (ORDER_KEY.get(a) ?? 0) - (ORDER_KEY.get(b) ?? 0));
    for (const c of g.children) if ('children' in c) stack.push(c);
  }
}

/** The props tree of one layer from its leaves and raw groups. */
export function propsTree(layer: Layer, leaves: Leaf[], raw: PropertyGroup[]): PropertyGroup {
  const root: PropertyGroup = { mn: layerMatchName(layer.kind), name: layer.name, enabled: layer.ae.enabled, children: [] };
  const groups = new Map<string, PropertyGroup>();
  const groupAt = (parent: PropertyGroup, key: string, el: string, rootLevel: boolean): PropertyGroup => {
    let g = groups.get(key);
    if (!g) {
      g = { mn: el.replace(/:\d+$/, ''), children: [] };
      ORDER_KEY.set(g, orderOf(el, rootLevel));
      parent.children.push(g);
      groups.set(key, g);
    }
    return g;
  };
  for (const leaf of leaves) {
    let parent = root;
    let key = '';
    let owner = 0;
    for (let j = 0; j < leaf.matchPath.length - 1; j++) {
      const el = leaf.matchPath[j] as string;
      key += '\u0000' + el;
      const fresh = !groups.has(key);
      parent = groupAt(parent, key, el, j === 0);
      if (/:\d+$/.test(el)) {
        const o = leaf.owners[owner++];
        if (fresh && o) {
          if (o.name !== undefined) parent.name = o.name;
          if (o.enabled !== undefined) parent.enabled = o.enabled;
        }
      }
    }
    const prop: RawProperty = { mn: leaf.mn, type: leaf.type };
    if (leaf.keys) prop.keys = leaf.keys.map((k) => ({ ...k }));
    else prop.value = leaf.value;
    if (leaf.expression !== undefined) prop.expression = leaf.expression;
    ORDER_KEY.set(prop, orderOf(leaf.matchPath[leaf.matchPath.length - 1] as string, leaf.matchPath.length === 1));
    parent.children.push(prop);
  }
  for (const g of raw) {
    const top = groupAt(root, '\u0000' + g.mn, g.mn, true);
    for (const c of g.children) {
      const el = c.mn;
      c.mn = el.replace(/:\d+$/, '');
      ORDER_KEY.set(c, orderOf(el, false));
      top.children.push(c);
    }
  }
  sortTree(root);
  return root;
}

function exportLayer(layer: Layer, comp: Comp, leaves: Leaf[], raw: PropertyGroup[], tokens: Map<string, string>, build: BuildDoc, mattes: Set<string>): ExportLayer {
  const fps = comp.fps;
  // the exporter splits the comment on any line break and joins the human's lines with '\r' (20-walk splitComment)
  const lines = (layer.ae.comment ?? '').split(/\r\n|\r|\n/);
  const separated = 'separated' in layer.transform.position && layer.transform.position.separated === true;
  const enabled = mattes.has(layer.id) ? false : layer.ae.enabled;
  const props = propsTree(layer, leaves, raw);
  props.enabled = enabled;
  return {
    identity: { token: lines[0] as string, layerId: 0, name: emittedValue(layer.name), comment: lines.slice(1).join('\r') },
    flags: {
      enabled,
      shy: layer.ae.shy,
      guide: layer.ae.guide,
      locked: layer.ae.locked,
      solo: layer.ae.solo ?? false,
      label: layer.ae.label,
      blend: layer.blend,
      parent: layer.parent !== undefined ? (tokens.get(layer.parent) ?? null) : null,
      matte: layer.matte ? { source: tokens.get(layer.matte.source) ?? layer.matte.source, type: layer.matte.type } : null,
      inPoint: layer.inPoint / fps,
      outPoint: layer.outPoint / fps,
      startTime: layer.startTime / fps,
      stretch: layer.stretch ?? 100,
      collapse: layer.ae.collapse ?? false,
      motionBlur: layer.ae.motionBlur ?? false,
      dimensionsSeparated: layer.ae.dimensionsSeparated ?? separated,
    },
    source: layerSource(layer, build),
    props,
  };
}

/** The full ExportDoc the fake AE must reproduce for this build (section 4, fake-ae row). */
export function expectedExport(build: BuildDoc, opts: ExpectedOptions = {}): ExportDoc {
  const styleCommand = styleCommandMeasured(opts.aeTarget ?? build.aeTarget ?? '26.5', opts.os ?? 'mac');
  const missing = new Set(opts.missingAssets ?? []);
  const comps = exportedComps(build).map((comp) => {
    const ctx = contextFor(build, comp, opts, true);
    const mattes = matteSources(comp);
    const fps = comp.fps;
    const duration = comp.durationFrames / fps;
    const workArea = comp.workArea ?? [0, comp.durationFrames];
    return {
      id: comp.id,
      name: emittedValue(comp.name),
      settings: {
        // the runtime clamps a comp to at least 4 x 4 (40-project.jsx)
        width: Math.max(4, Math.round(comp.width)),
        height: Math.max(4, Math.round(comp.height)),
        fps,
        duration,
        bgColor: comp.bgColor,
        workArea: [workArea[0] / fps, workArea[1] / fps] as [number, number],
        hideShyLayers: comp.hideShyLayers,
      },
      markers: nativeMarkers(compMarkersWithNotes(comp, predictedNotes(comp, styleCommand, opts.assumeDefaults === true, { build, assets: missing })), fps),
      layers: comp.layers.map((layer) => {
        const { leaves, raw } = layerLeaves(layer, ctx);
        return exportLayer(layer, comp, leaves, raw, ctx.tokens, build, mattes);
      }),
    };
  });
  // every string reaches AE through jsString, which writes U+2028 and U+2029 as U+FFFD (ExtendScript reads them as line
  // terminators): group, footage, mask, effect and marker strings as well as layer and comp names
  return emittedDeep({
    aebExport: 1,
    app: { version: opts.aeTarget ?? build.aeTarget ?? '26.5', os: opts.os ?? 'mac', engine: 'ExtendScript' },
    buildId: build.buildId,
    scope: 'full',
    channel: 'file',
    comps,
  }) as ExportDoc;
}

/** A copy of a JSON value with emittedValue applied to every string (keys untouched: they are matchNames and fields). */
function emittedDeep(x: unknown): unknown {
  if (typeof x === 'string') return emittedValue(x);
  if (Array.isArray(x)) return x.map(emittedDeep);
  if (x && typeof x === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) out[k] = emittedDeep(v);
    return out;
  }
  return x;
}

export interface FingerprintResult {
  fingerprints: Record<string, Record<string, string>>; // token -> matchPath.join('/') -> sha256
  skipped: { token: string; pointer: string }[]; // typed IR fields with no AE property
}

/** Per-property fingerprints of every layer in every comp (Snapshot.fingerprints, section 3.2). */
export function fingerprints(build: BuildDoc, opts: ExpectedOptions = {}): FingerprintResult {
  const out: Record<string, Record<string, string>> = {};
  const skipped: FingerprintResult['skipped'] = [];
  for (const comp of build.comps) {
    const ctx = contextFor(build, comp, opts, false);
    for (const layer of comp.layers) {
      const token = tokenOf(layer);
      const { leaves, skipped: s } = layerLeaves(layer, ctx);
      const map: Record<string, string> = {};
      for (const leaf of leaves) {
        map[leaf.matchPath.join('/')] = fingerprint({ matchPath: leaf.matchPath, type: leaf.type, value: leaf.value, keys: leaf.keys });
      }
      out[token] = { ...(out[token] ?? {}), ...map };
      for (const pointer of s) skipped.push({ token, pointer });
    }
  }
  return { fingerprints: out, skipped };
}

/**
 * Values outside the AE range a matchnames.json row declares (a negative stroke width, a negative rect size, an
 * opacity above 100): AE's setValue throws "Unable to set value" and the layer fails inside the run, so the build
 * refuses them first (IR_VALUE_RANGE). Every leaf the runtime would write is checked, static values and every key, in
 * AE units, per component of a vector.
 */
export function valueRangeIssues(build: BuildDoc, opts: ExpectedOptions = {}): ReportItem[] {
  const out: ReportItem[] = [];
  for (const comp of build.comps) {
    const ctx = contextFor(build, comp, opts, false);
    for (const layer of comp.layers) {
      let leaves: Leaf[];
      try {
        leaves = layerLeaves(layer, ctx).leaves;
      } catch {
        continue;
      }
      for (const leaf of leaves) {
        const range = (lookup(leaf.mn) as { range?: [number | null, number | null] | null } | undefined)?.range;
        if (!Array.isArray(range)) continue;
        const [lo, hi] = range;
        const values: unknown[] = leaf.keys ? leaf.keys.map((k) => (k as { v?: unknown; value?: unknown }).v ?? (k as { value?: unknown }).value) : [leaf.value];
        for (const v of values) {
          const nums = typeof v === 'number' ? [v] : Array.isArray(v) && v.every((x) => typeof x === 'number') ? (v as number[]) : [];
          const bad = nums.find((x) => (lo !== null && lo !== undefined && x < lo - 1e-9) || (hi !== null && hi !== undefined && x > hi + 1e-9));
          if (bad === undefined) continue;
          out.push({ level: 'error', code: 'IR_VALUE_RANGE', stage: 'build', at: `${layer.id} ${leaf.matchPath.join(' > ')}`, message: `layer "${layer.name}": ${leaf.mn} = ${JSON.stringify(v)} lies outside After Effects' range [${lo ?? '-inf'}, ${hi ?? 'inf'}] (src/ae/matchnames.json); setValue would throw inside the run and the layer would fail`, data: { layer: layer.id, mn: leaf.mn, value: v, range } });
          break;
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- keyed tracks the run could not write

const INTERP = new Set(['LINEAR', 'BEZIER', 'HOLD']);
/** RawProperty types 92-extra does not write (AEB.EXTRA_SKIP_TYPES): a keyed one would only be logged in the run. */
const EXTRA_UNWRITTEN = new Set(['LayerIndex', 'MaskIndex', 'Custom', 'NoValue', 'TextDocument']);
/** Pointers of tracks that carry their own matchNames and never pass through typed-map: raw effect params, extra trees. */
const RAW_TRACK = /^\/(extra\/|effects\/\d+\/params\/)/;

const finite = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x);

/** What is wrong with an AE-native key value for a row; null when the runtime can write it. */
function valueProblem(row: MatchRow, v: unknown): string | null {
  if (v === undefined || v === null) return 'has no value After Effects can hold';
  switch (row.type) {
    case 'OneD':
      return finite(v) ? null : `holds ${JSON.stringify(v)?.slice(0, 40)}, not a number`;
    case 'TwoD':
    case 'ThreeD':
    case 'TwoDSpatial':
    case 'ThreeDSpatial':
    case 'Color':
      return Array.isArray(v) && v.length === row.dims && v.every(finite) ? null : `holds ${JSON.stringify(v)?.slice(0, 40)}, not ${row.dims} numbers`;
    case 'Shape':
      return isBezierPath(v) && v.v.length > 0 && v.i.length === v.v.length && v.o.length === v.v.length ? null : 'holds no path with equal v, i and o';
    case 'TextDocument':
      return typeof (v as { text?: unknown }).text === 'string' ? null : 'holds no text document';
    default:
      return null;
  }
}

/** What is wrong with a compiled key's `ae` block; null when the runtime has all it reads (section 6.5). */
function aeProblem(ae: AeKeyData | undefined, textDocument: boolean): string | null {
  if (!ae) return 'has no ae block';
  if (!INTERP.has(ae.interpIn) || !INTERP.has(ae.interpOut)) return `names interpolation ${ae.interpIn}/${ae.interpOut}`;
  if (textDocument) return ae.interpIn === 'HOLD' && ae.interpOut === 'HOLD' ? null : `is ${ae.interpIn}/${ae.interpOut}; a text document key is HOLD on both sides (6.5)`;
  const sides: ['easeIn' | 'easeOut', string][] = [['easeIn', ae.interpIn], ['easeOut', ae.interpOut]];
  for (const [side, interp] of sides) {
    if (interp !== 'BEZIER') continue;
    const list = ae[side];
    if (!Array.isArray(list) || list.length === 0) return `is BEZIER with an empty ${side}, which the runtime would write as speed 0`;
    if (!list.every((e) => finite(e.speed) && finite(e.influence))) return `has a ${side} entry without a finite speed and influence`;
  }
  return null;
}

/**
 * What lint and the schema cannot see about the keyed tracks of a BuildDoc, before anything is written; they refuse an empty
 * track (IR_KEY_EMPTY), a pointer with no property (IR_TRACK_UNMAPPED), an unkeyable row (IR_TRACK_NOT_KEYABLE) and a wrong
 * ease count on a typed track (IR_EASE_ARITY) first. This reads the document the way the runtime will, by the row's type.
 * KEY_INCOMPLETE: a key lacks what the runtime reads: a value of the wrong shape (an animator property's type allows any
 * vector), a BEZIER side with no ease on a raw track (the runtime would write speed 0), a text document key that is not
 * HOLD, or no `ae` block at all, which means a stage skipped compileAe. TRACK_NOT_EMITTED: a keyed `extra` property of a
 * type the runtime does not write, or a track no leaf covers, so expected would not hold it and the fake could not see it
 * dropped. One item per track, naming the first bad key and how many there are.
 */
export function keyIssues(build: BuildDoc, opts: ExpectedOptions = {}): ReportItem[] {
  const out: ReportItem[] = [];
  const add = (level: ReportItem['level'], code: string, layer: Layer, pointer: string, what: string): void => {
    out.push({ level, code, stage: 'build', at: `${layer.id} ${pointer}`, message: `layer "${layer.name}" ${pointer}: ${what}`, data: { layer: layer.id, pointer } });
  };
  for (const comp of build.comps) {
    const ctx = contextFor(build, comp, opts, false);
    for (const layer of comp.layers) {
      let keyed: Map<string, Leaf>;
      try {
        keyed = new Map(layerLeaves(layer, ctx).leaves.filter((l) => l.keys).map((l) => [l.pointer, l]));
      } catch {
        continue; // a dangling path ref: expectedExport reports it by name
      }
      walkTracks(layer, (track, pointer) => {
        const keys = track.keys as (Keyframe<unknown> & NativeKey)[];
        const raw = RAW_TRACK.test(pointer);
        if (raw && track.type !== undefined && EXTRA_UNWRITTEN.has(track.type)) return add('error', 'TRACK_NOT_EMITTED', layer, pointer, `the runtime does not write a keyed ${track.type} extra property`);
        let leaf: Leaf | undefined;
        let row: MatchRow | undefined;
        if (!raw) {
          try {
            leaf = keyed.get(qualifyPointer(layer as never, pointer));
          } catch {
            leaf = undefined;
          }
          row = leaf ? lookup(leaf.mn) : undefined;
          if (!leaf || !row) return add('error', 'TRACK_NOT_EMITTED', layer, pointer, 'no property leaf covers this track, so it would never reach AE or expected.export.json');
        }
        const problems: string[] = [];
        keys.forEach((key, i) => {
          const why = !finite(key.t) ? 'has no finite time' : ((row && valueProblem(row, leaf?.keys?.[i]?.v)) ?? aeProblem(key.ae, row?.type === 'TextDocument'));
          if (why) problems.push(`key ${i} ${why}`);
        });
        if (problems.length) add('error', 'KEY_INCOMPLETE', layer, pointer, `${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}`);
        return undefined;
      });
    }
  }
  return out;
}
