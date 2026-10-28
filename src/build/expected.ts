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
import type { BuildDoc, Comp, ExportDoc, ExportLayer, FontRef, Layer, PropertyGroup, RawProperty } from '../ir/types.ts';
import { rows } from '../ae/matchnames.ts';
import { get as calibrationGet } from '../calibration.ts';
import { fingerprint } from './fingerprint.ts';
import { layerLeaves, nativeMarkers, type Leaf, type LeafContext } from './leaves.ts';

export interface ExpectedOptions {
  os?: string; // default 'mac'
  aeTarget?: string; // default build.aeTarget ?? '26.5'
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
  return (layer.ae.comment ?? '').split('\n')[0] as string;
}

function scaleFor(aeTarget: string, os: string): (key: string) => number {
  return (key: string): number => {
    const v = calibrationGet(key, aeTarget, os).value;
    if (typeof v !== 'number') throw new Error(`expectedExport: calibration ${key} has no numeric value for ${aeTarget}-${os}`);
    return v;
  };
}

function contextFor(build: BuildDoc, comp: Comp, opts: ExpectedOptions): LeafContext {
  const tokens = new Map<string, string>();
  for (const l of comp.layers) tokens.set(l.id, tokenOf(l));
  const fonts = new Map<string, FontRef>(build.fonts.map((f) => [f.id, f]));
  return {
    fps: comp.fps,
    defs: build.defs,
    tokens,
    fonts,
    scale: scaleFor(opts.aeTarget ?? build.aeTarget ?? '26.5', opts.os ?? 'mac'),
  };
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

function exportLayer(layer: Layer, comp: Comp, leaves: Leaf[], raw: PropertyGroup[], tokens: Map<string, string>): ExportLayer {
  const fps = comp.fps;
  const lines = (layer.ae.comment ?? '').split('\n');
  const separated = 'separated' in layer.transform.position && layer.transform.position.separated === true;
  return {
    identity: { token: lines[0] as string, layerId: 0, name: layer.name, comment: lines.slice(1).join('\n') },
    flags: {
      enabled: layer.ae.enabled,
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
    props: propsTree(layer, leaves, raw),
  };
}

/** The full ExportDoc the fake AE must reproduce for this build (section 4, fake-ae row). */
export function expectedExport(build: BuildDoc, opts: ExpectedOptions = {}): ExportDoc {
  const comps = exportedComps(build).map((comp) => {
    const ctx = contextFor(build, comp, opts);
    const fps = comp.fps;
    const duration = comp.durationFrames / fps;
    const workArea = comp.workArea ?? [0, comp.durationFrames];
    return {
      id: comp.id,
      name: comp.name,
      settings: {
        width: comp.width,
        height: comp.height,
        fps,
        duration,
        bgColor: comp.bgColor,
        workArea: [workArea[0] / fps, workArea[1] / fps] as [number, number],
        hideShyLayers: comp.hideShyLayers,
      },
      markers: nativeMarkers(comp.markers, fps),
      layers: comp.layers.map((layer) => {
        const { leaves, raw } = layerLeaves(layer, ctx);
        return exportLayer(layer, comp, leaves, raw, ctx.tokens);
      }),
    };
  });
  return {
    aebExport: 1,
    app: { version: opts.aeTarget ?? build.aeTarget ?? '26.5', os: opts.os ?? 'mac', engine: 'ExtendScript' },
    buildId: build.buildId,
    scope: 'full',
    channel: 'file',
    comps,
  };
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
    const ctx = contextFor(build, comp, opts);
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
