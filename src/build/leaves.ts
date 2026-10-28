// Every typed property of a BuildDoc layer as AE will hold it: the kind-qualified IR pointer, the matchName path from
// src/ae/typed-map.ts (build never carries a matchName table of its own, section 4), the propertyValueType from
// matchnames.json, and the value or keys converted to AE-native units. expectedExport() arranges these leaves into the
// ExportDoc tree the fake AE must reproduce, and fingerprints() hashes them for the snapshot.
//
// AE-native conversion (the exporter's units, section 3.2 ExportDoc comment):
// - times in seconds: key t / fps, time-remap values / fps, marker times and durations / fps;
// - vectors padded to the row's dims: ThreeD_SPATIAL with 0 (layer Position and Anchor), ThreeD with 100 (layer Scale),
//   COLOR with alpha 1;
// - emitter-applied calibration (matchnames.json calibration.appliedBy = 'emitter'): Drop Shadow opacity x 255, Fill
//   effect opacity x 1, layer-style opacity x styles.shadowOpacityScale, from calibration.json for the target;
// - booleans to 0/1 (Star Type: star 1, polygon 2), gradient type linear 1 / radial 2, shape-item blend names to the
//   ADBE Vector Blend Mode integer of src/ir/enums.json;
// - a Set Matte source (LayerIndex) is the source layer's identity token; Grad Colors (NO_VALUE) reads back as null;
// - static path refs resolve through defs; text documents keep the IR fields with `font` (and run fonts) replaced by
//   the PostScript name AE reports (FontRef.resolved.psName, else postScriptName, else 'Family-Style').
// Typed fields AE has no property for (the repeater's skew, skewAxis and opacity; blend on items other than groups and
// paints, measured p06) do not map through typed-map and are listed in `skipped`, never guessed.
import type { AeKeyData, BezierPath, BuildDoc, FontRef, Layer, Marker, PropertyGroup, RawProperty, TextDocument } from '../ir/types.ts';
import { lookup, type MatchRow, type ValueType } from '../ae/matchnames.ts';
import { toMatchPath } from '../ae/typed-map.ts';
import enums from '../ir/enums.json' with { type: 'json' };
import { isBezierPath } from './build-doc.ts';

export interface NativeKey {
  t: number; // seconds
  v: unknown;
  ae?: AeKeyData;
}

export interface Leaf {
  pointer: string; // kind-qualified, layer-relative
  matchPath: string[]; // indexed elements carry ':n' (1-based)
  mn: string;
  type: ValueType;
  value?: unknown;
  keys?: NativeKey[];
  expression?: string;
  owners: { name?: string; enabled?: boolean }[]; // the IR objects behind the ':n' elements, in order
}

export interface LeafContext {
  fps: number;
  defs: Record<string, BezierPath>;
  tokens: Map<string, string>; // layer id -> identity token, same comp
  fonts: Map<string, FontRef>;
  scale: (calibrationKey: string) => number;
}

export interface LayerLeaves {
  leaves: Leaf[];
  raw: PropertyGroup[]; // raw effects, raw styles and extra trees, as AE-native groups with their own matchNames
  skipped: string[]; // typed pointers with no AE property
}

const VECTOR_BLEND = new Map<string, number>();
for (const row of (enums as unknown as { blend: { ae: string; vector: number | null }[] }).blend) {
  if (row.vector !== null && row.vector !== undefined && !VECTOR_BLEND.has(row.ae)) VECTOR_BLEND.set(row.ae, row.vector);
}

// Layer fields that are flags, identity or structure (ExportLayer.flags and identity carry them), not AE properties.
const NOT_PROPERTIES = new Set([
  'id', 'name', 'figmaName', 'kind', 'role', 'parent', 'helperOf', 'inPoint', 'outPoint', 'startTime', 'stretch', 'ae', 'blend',
  'matte', 'extra', 'isolate', 'createdBy', 'origin', 'markers', 'styles', 'footage', 'comp', 'crop', 'place', 'pivot', 'animators',
]);
// Fields inside an item, mask or effect that name or identify it rather than hold a property value.
const NOT_FIELDS = new Set(['id', 'name', 'kind', 'enabled', 'origin', 'preset', 'squircle', 'cornerRadii', 'derivedFrom', 'locked', 'mode', 'inverted']);

function isAnimated(v: unknown): v is { k: unknown; expression?: string } | { keys: { t: number; v: unknown; ae?: AeKeyData }[]; expression?: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return 'k' in o || Array.isArray(o['keys']);
}

function fontName(id: string | undefined, fonts: Map<string, FontRef>): string | undefined {
  if (id === undefined) return undefined;
  const f = fonts.get(id);
  if (!f) return id;
  return f.resolved?.psName ?? f.postScriptName ?? `${f.family}-${f.style}`.replace(/\s+/g, '');
}

function nativeTextDoc(d: TextDocument, fonts: Map<string, FontRef>): unknown {
  const out: Record<string, unknown> = { ...d, font: fontName(d.font, fonts) };
  out['runs'] = d.runs.map((r) => (r.font === undefined ? { ...r } : { ...r, font: fontName(r.font, fonts) }));
  return out;
}

function pad(v: unknown[], dims: number, fill: number): unknown[] {
  const out = v.slice();
  while (out.length < dims) out.push(fill);
  return out;
}

/** One IR value (static or a key's) in AE-native units for a matchnames row; undefined when it has no AE form. */
export function toNative(row: MatchRow, v: unknown, ctx: LeafContext): unknown {
  const type = row.type as ValueType;
  if (type === 'Shape') {
    if (v && typeof v === 'object' && typeof (v as { ref?: unknown }).ref === 'string') {
      const p = ctx.defs[(v as { ref: string }).ref];
      if (!p) throw new Error(`leaves: path ref ${(v as { ref: string }).ref} is not in defs`);
      return p;
    }
    return isBezierPath(v) ? v : undefined;
  }
  if (type === 'TextDocument') return v && typeof v === 'object' ? nativeTextDoc(v as TextDocument, ctx.fonts) : undefined;
  if (type === 'NoValue') return null;
  if (type === 'LayerIndex') return typeof v === 'string' ? (ctx.tokens.get(v) ?? null) : null;
  if (row.mn === 'ADBE Time Remapping' && typeof v === 'number') return v / ctx.fps;
  if (typeof v === 'boolean') {
    if (row.mn === 'ADBE Vector Star Type') return v ? 1 : 2;
    return v ? 1 : 0;
  }
  if (typeof v === 'string') {
    if (row.mn === 'ADBE Vector Grad Type') return v === 'radial' ? 2 : 1;
    if (row.mn === 'ADBE Vector Blend Mode') return VECTOR_BLEND.get(v);
    return undefined; // a style blend name has no measured integer (P10)
  }
  if (Array.isArray(v)) {
    if (type === 'ThreeDSpatial') return pad(v, row.dims, 0);
    if (type === 'ThreeD') return pad(v, row.dims, 100);
    if (type === 'Color') return pad(v, row.dims, 1);
    return v.slice();
  }
  if (typeof v === 'number') {
    const cal = row.calibration;
    if (cal && cal.appliedBy === 'emitter' && !cal.key.startsWith('commands.')) return v * ctx.scale(cal.key);
    return v;
  }
  return undefined;
}

/** Markers as AE reads them: times and durations in seconds. */
export function nativeMarkers(markers: readonly Marker[], fps: number): Marker[] {
  return markers.map((m) => {
    const out: Marker = { ...m, t: m.t / fps };
    if (m.duration !== undefined) out.duration = m.duration / fps;
    return out;
  });
}

interface Visit {
  node: unknown;
  pointer: string;
  owners: { name?: string; enabled?: boolean }[];
  field: string;
}

/** Every typed leaf of one BuildDoc layer, in document order. */
export function layerLeaves(layer: Layer, ctx: LeafContext): LayerLeaves {
  const leaves: Leaf[] = [];
  const raw: PropertyGroup[] = [];
  const skipped: string[] = [];

  const addLeaf = (pointer: string, value: unknown, owners: Visit['owners']): void => {
    let matchPath: string[];
    try {
      matchPath = toMatchPath(pointer);
    } catch {
      skipped.push(pointer);
      return;
    }
    const mn = (matchPath[matchPath.length - 1] as string).replace(/:\d+$/, '');
    const row = lookup(mn);
    if (!row || row.kind !== 'property' || !row.type) {
      skipped.push(pointer);
      return;
    }
    const leaf: Leaf = { pointer, matchPath, mn, type: row.type, owners };
    if (isAnimated(value)) {
      if ('keys' in value && Array.isArray(value.keys)) {
        leaf.keys = value.keys.map((k) => {
          const nk: NativeKey = { t: k.t / ctx.fps, v: toNative(row, k.v, ctx) };
          if (k.ae) nk.ae = k.ae;
          return nk;
        });
      } else {
        const native = toNative(row, (value as { k: unknown }).k, ctx);
        if (native === undefined) {
          skipped.push(pointer);
          return;
        }
        leaf.value = native;
      }
      if (typeof value.expression === 'string') leaf.expression = value.expression;
    } else {
      const native = toNative(row, value, ctx);
      if (native === undefined) {
        skipped.push(pointer);
        return;
      }
      leaf.value = native;
    }
    leaves.push(leaf);
  };

  const stack: Visit[] = [];
  const top = layer as unknown as Record<string, unknown>;
  for (const key of Object.keys(top).reverse()) {
    if (NOT_PROPERTIES.has(key)) continue;
    stack.push({ node: top[key], pointer: '/' + key, owners: [], field: key });
  }
  while (stack.length) {
    const { node, pointer, owners, field } = stack.pop() as Visit;
    if (node === undefined || node === null) continue;
    if (isAnimated(node) || typeof node !== 'object' || field === 'stops' || (Array.isArray(node) && node.length > 0 && node.every((x) => typeof x === 'number'))) {
      addLeaf(pointer, node, owners);
      continue;
    }
    if (Array.isArray(node)) {
      const qualify = field === 'contents' || field === 'items' || field === 'effects';
      for (let i = node.length - 1; i >= 0; i--) {
        const el = node[i] as Record<string, unknown> | undefined;
        if (!el || typeof el !== 'object') continue;
        if (field === 'effects' && el['kind'] === 'raw') continue; // raw effects below
        const seg = qualify ? `${i}@${String(el['kind'])}` : String(i);
        const owner: { name?: string; enabled?: boolean } = {};
        if (typeof el['name'] === 'string') owner.name = el['name'];
        if (typeof el['enabled'] === 'boolean') owner.enabled = el['enabled'];
        stack.push({ node: el, pointer: `${pointer}/${seg}`, owners: field === 'dashes' ? owners : [...owners, owner], field: String(i) });
      }
      continue;
    }
    const o = node as Record<string, unknown>;
    for (const key of Object.keys(o).reverse()) {
      if (NOT_FIELDS.has(key) && !(key === 'mode' && o['kind'] === 'merge')) continue;
      if (key === 'separated') continue;
      stack.push({ node: o[key], pointer: `${pointer}/${key}`, owners, field: key });
    }
  }

  // markers (ADBE Marker, a Custom value: the marker list in seconds)
  if (layer.markers.length) addLeafMarkers(layer.markers);
  function addLeafMarkers(markers: Marker[]): void {
    leaves.push({ pointer: '/markers', matchPath: toMatchPath('/markers'), mn: 'ADBE Marker', type: 'Custom', value: nativeMarkers(markers, ctx.fps), owners: [] });
  }

  // text animators: selectors with units 2 address the Index triple (@index); the advanced fields never take it
  if (layer.kind === 'text') {
    layer.animators.forEach((an, i) => {
      const aOwner = { name: an.name };
      for (const [prop, value] of Object.entries(an.props)) if (value !== undefined) addLeaf(`/animators/${i}/props/${prop}`, value, [aOwner]);
      an.selectors.forEach((sel, j) => {
        const sOwner = {};
        const q = sel.units === 2 ? '@index' : '';
        for (const f of ['start', 'end', 'offset'] as const) addLeaf(`/animators/${i}/selectors/${j}${q}/${f}`, sel[f], [aOwner, sOwner]);
        for (const f of ['units', 'basedOn', 'mode', 'shape'] as const) addLeaf(`/animators/${i}/selectors/${j}/${f}`, sel[f], [aOwner, sOwner]);
      });
    });
  }

  // layer styles: typed kinds by kind (AE holds one group per style), raw ones as their own groups
  const rawStyles: PropertyGroup[] = [];
  for (const style of layer.styles) {
    if (style.kind === 'raw') {
      rawStyles.push({ mn: style.group, children: style.params.map((p) => ({ mn: p.matchName, type: rawType(p.matchName, p.value), value: p.value }) satisfies RawProperty) });
      continue;
    }
    for (const [field, value] of Object.entries(style)) {
      if (field === 'kind') continue;
      addLeaf(`/styles/${style.kind}/${field}`, value, []);
    }
  }
  if (rawStyles.length) raw.push({ mn: 'ADBE Layer Styles', children: rawStyles });

  // raw effects: their own matchNames, at their index in the effect stack
  layer.effects.forEach((fx, i) => {
    if (fx.kind !== 'raw') return;
    const group: PropertyGroup = { mn: `${fx.matchName}:${i + 1}`, children: [] };
    if (fx.name !== undefined) group.name = fx.name;
    for (const p of fx.params) {
      const prop: RawProperty = { mn: p.matchName, type: rawType(p.matchName, p.value) };
      const v = p.value as { k?: unknown; keys?: { t: number; v: unknown; ae?: AeKeyData }[]; expression?: string };
      if (Array.isArray(v.keys)) prop.keys = v.keys.map((k) => ({ t: k.t / ctx.fps, v: k.v, ...(k.ae ? { ae: k.ae } : {}) }));
      else prop.value = v.k;
      if (typeof v.expression === 'string') prop.expression = v.expression;
      group.children.push(prop);
    }
    raw.push({ mn: 'ADBE Effect Parade', children: [group] });
  });

  for (const g of layer.extra ?? []) raw.push(nativeExtra(g, ctx.fps));
  return { leaves, raw, skipped };
}

function rawType(mn: string, v: unknown): RawProperty['type'] {
  const row = lookup(mn);
  if (row?.type) return row.type;
  const sample = v && typeof v === 'object' && 'k' in (v as object) ? (v as { k: unknown }).k : v;
  if (typeof sample === 'number') return 'OneD';
  if (Array.isArray(sample)) return sample.length === 4 ? 'Color' : sample.length === 3 ? 'ThreeD' : 'TwoD';
  return 'Custom';
}

// extra trees: key times to seconds, everything else as read back (they came from the exporter in AE units)
function nativeExtra(group: PropertyGroup, fps: number): PropertyGroup {
  const copy = structuredClone(group);
  const stack: (PropertyGroup | RawProperty)[] = [copy];
  while (stack.length) {
    const n = stack.pop() as PropertyGroup | RawProperty;
    if ('children' in n) {
      for (const c of n.children) stack.push(c);
      continue;
    }
    if (n.keys) n.keys = n.keys.map((k) => ({ ...k, t: k.t / fps }));
  }
  return copy;
}
