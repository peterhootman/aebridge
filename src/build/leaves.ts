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
// - static path refs resolve through defs; text documents in the form runtime/src/export/50-text.jsx reads them back
//   (nativeTextDoc): `font` as the PostScript name the runtime sets (the first of its candidate list), caps and
//   paragraph spacing from 24.0, `runs` as AE's partition of the text into uniform ranges from 24.3 ([] below, and when
//   the text has one style), the box with the 24.6 members only where the runtime writes them;
// - keyed values that the emitter rescales carry rescaled ease speeds too (time remap: frames to seconds; the
//   emitter-applied calibration scales), because the runtime scales the speeds with the values.
// Runtime predictions (LeafContext.target, expectedExport only): a box text layer's anchor is the one 60-text computes
// ([jx, -h/2 + pin] when the first baseline is pinned, else readback-dependent and left out); layer styles whose
// command id is not measured for the target are left out (the runtime skips them, 6.7).
// Typed fields AE has no property for (the repeater's skew, skewAxis and opacity; blend on items other than groups and
// paints, measured p06) do not map through typed-map and are listed in `skipped`, never guessed.
import type { AeEase, AeKeyData, BezierPath, BuildDoc, FontRef, Layer, MaskAttrs, Marker, PropertyGroup, RawProperty, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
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
  owners: LeafOwner[]; // the IR objects behind the ':n' elements, in order
}

export interface LeafOwner {
  name?: string;
  enabled?: boolean;
  attrs?: MaskAttrs;
}

export interface LeafContext {
  fps: number;
  defs: Record<string, BezierPath>;
  tokens: Map<string, string>; // layer id -> identity token, same comp
  fonts: Map<string, FontRef>;
  scale: (calibrationKey: string) => number;
  version?: number; // parseFloat of the AE target (default 26.5): version-gated text members
  boxMembers?: boolean; // the runtime writes the 24.6 box members (a measured target, or assumeDefaults); default true
  target?: TargetView; // expectedExport only: what the runtime decides at run time for the target
}

export interface TargetView {
  styleCommand: (name: string) => boolean; // a measured layer-style command id for the target (6.6, 6.7)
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

/**
 * The PostScript name the runtime sets for a FontRef: the first of its candidate list (60-text fontCandidates:
 * resolved.candidates, resolved.psName, postScriptName, then Family-Style), which is also the name it keeps when the
 * face is missing in AE (FONT_SUBSTITUTED).
 */
export function fontName(id: string | undefined, fonts: Map<string, FontRef>): string | undefined {
  if (id === undefined) return undefined;
  const f = fonts.get(id);
  if (!f) return id;
  const first = f.resolved?.candidates.find((c) => typeof c === 'string' && c.length > 0);
  if (first) return first;
  if (f.resolved?.psName) return f.resolved.psName;
  if (f.postScriptName) return f.postScriptName;
  return `${String(f.family).replace(/\s+/g, '')}-${String(f.style || 'Regular').replace(/\s+/g, '')}`;
}

/** The first-baseline pin the runtime writes for a box (60-text textPinValue), or null when it does not pin. */
export function textPin(d: TextDocument, place: TextLayer['place'], ctx: Pick<LeafContext, 'version' | 'boxMembers'>): number | null {
  const box = d.box;
  if (!box || (ctx.version ?? 26.5) < 24.6 || ctx.boxMembers === false) return null;
  if (box.vAlign && box.vAlign !== 'TOP') return null;
  if (typeof box.firstBaselineFromTop === 'number') return box.firstBaselineFromTop;
  if (place && typeof place.predicted?.firstBaselineFromTop === 'number') return place.predicted.firstBaselineFromTop;
  return null;
}

/** The x of a box text's anchor: the justification point on a box centred on the anchor (10.13). */
export function boxAnchorX(width: number, j: number): number {
  return j === 1 || j === 4 ? width / 2 : j === 2 || j === 5 ? 0 : -width / 2;
}

/** The box-text anchor the runtime computes (10.13): [jx, -h/2 + pin]; null when it is readback-dependent or point text. */
export function textAnchor(d: TextDocument, place: TextLayer['place'], ctx: Pick<LeafContext, 'version' | 'boxMembers'>): Vec2 | null {
  if (!d.box || !place) return null;
  const pin = textPin(d, place, ctx);
  if (pin === null) return null;
  const [w, h] = d.box.size;
  return [boxAnchorX(w, d.justification), -h / 2 + pin];
}

interface RunStyle {
  font?: string | undefined;
  size?: number | undefined;
  fill?: number[] | undefined;
  tracking?: number | undefined;
}

const sameRunStyle = (a: RunStyle, b: RunStyle): boolean =>
  a.font === b.font && a.size === b.size && a.tracking === b.tracking && (a.fill ?? []).join(',') === (b.fill ?? []).join(',');

/**
 * AE's runs of a document as the exporter scans them (50-text textRuns): the text up to its final '\r' cut into
 * maximal ranges of one style over font, size, fill and tracking (IR runs applied in order, a later run winning), [] when
 * one range covers it all.
 */
export function aeRuns(d: TextDocument, fonts: Map<string, FontRef>): Record<string, unknown>[] {
  let end = d.text.length;
  if (end && d.text.charAt(end - 1) === '\r') end--;
  if (end <= 0 || d.runs.length === 0) return [];
  const base: RunStyle = { font: fontName(d.font, fonts), size: d.size, tracking: d.tracking };
  if (d.fill) base.fill = d.fill.slice();
  const styles: RunStyle[] = [];
  for (let i = 0; i < end; i++) styles.push({ ...base });
  for (const r of d.runs) {
    for (let i = Math.max(0, r.start); i < Math.min(end, r.end); i++) {
      const st = styles[i] as RunStyle;
      if (r.font !== undefined) st.font = fontName(r.font, fonts);
      if (r.size !== undefined) st.size = r.size;
      if (r.fill !== undefined) st.fill = r.fill.slice();
      if (r.tracking !== undefined) st.tracking = r.tracking;
    }
  }
  const merged: { start: number; end: number; style: RunStyle }[] = [];
  styles.forEach((st, i) => {
    const last = merged[merged.length - 1];
    if (last && sameRunStyle(last.style, st)) last.end = i + 1;
    else merged.push({ start: i, end: i + 1, style: st });
  });
  if (merged.length < 2) return [];
  return merged.map((m) => {
    const r: Record<string, unknown> = { start: m.start, end: m.end };
    if (m.style.font !== undefined) r['font'] = m.style.font;
    if (m.style.size !== undefined) r['size'] = m.style.size;
    if (m.style.fill !== undefined) r['fill'] = m.style.fill;
    if (m.style.tracking !== undefined) r['tracking'] = m.style.tracking;
    return r;
  });
}

/**
 * A TextDocument in the form the exporter reads it back (50-text textOut), for the target version. Document-level
 * attributes that a run overrides at the first character are left out: AE reports a mixed document's attribute from its
 * first character on some versions and the document default on others.
 */
export function nativeTextDoc(d: TextDocument, ctx: Pick<LeafContext, 'fonts' | 'version' | 'boxMembers'>, place?: TextLayer['place']): Record<string, unknown> {
  const version = ctx.version ?? 26.5;
  const first: RunStyle = {};
  for (const r of d.runs) {
    if (r.start > 0 || r.end <= 0) continue;
    if (r.font !== undefined) first.font = 'x';
    if (r.size !== undefined) first.size = 1;
    if (r.fill !== undefined) first.fill = [];
    if (r.tracking !== undefined) first.tracking = 1;
  }
  const out: Record<string, unknown> = { text: d.text };
  if (first.font === undefined) out['font'] = fontName(d.font, ctx.fonts);
  if (first.size === undefined) out['size'] = d.size;
  if (d.fill && first.fill === undefined) out['fill'] = d.fill.slice();
  if (d.stroke) out['stroke'] = { color: d.stroke.color.slice(), width: d.stroke.width, overFill: d.stroke.overFill };
  if (first.tracking === undefined) out['tracking'] = d.tracking;
  out['leading'] = d.leading;
  if (d.baselineShift !== undefined) out['baselineShift'] = d.baselineShift;
  out['justification'] = d.justification;
  if (version >= 24.0) {
    if (d.caps !== undefined) out['caps'] = d.caps;
    if (d.spaceAfter !== undefined) out['spaceAfter'] = d.spaceAfter;
    if (d.spaceBefore !== undefined) out['spaceBefore'] = d.spaceBefore;
  }
  if (d.box) {
    // the runtime clamps a box to at least 1 x 1 (60-text.jsx)
    const box: Record<string, unknown> = { size: d.box.size.map((v) => Math.max(1, v)) };
    const members = version >= 24.6 && ctx.boxMembers !== false;
    box['vAlign'] = members ? (d.box.vAlign ?? 'TOP') : 'TOP';
    const pin = textPin(d, place, ctx);
    if (members && pin !== null) box['firstBaselineFromTop'] = pin;
    if (members && d.box.autoFit !== undefined) box['autoFit'] = d.box.autoFit;
    out['box'] = box;
  }
  out['runs'] = version >= 24.3 ? aeRuns(d, ctx.fonts) : [];
  return out;
}

function pad(v: unknown[], dims: number, fill: number): unknown[] {
  const out = v.slice();
  while (out.length < dims) out.push(fill);
  return out;
}

/** One IR value (static or a key's) in AE-native units for a matchnames row; undefined when it has no AE form. */
export function toNative(row: MatchRow, v: unknown, ctx: LeafContext, place?: TextLayer['place']): unknown {
  const type = row.type as ValueType;
  if (type === 'Shape') {
    if (v && typeof v === 'object' && typeof (v as { ref?: unknown }).ref === 'string') {
      const p = ctx.defs[(v as { ref: string }).ref];
      if (!p) throw new Error(`leaves: path ref ${(v as { ref: string }).ref} is not in defs`);
      return p;
    }
    return isBezierPath(v) ? v : undefined;
  }
  if (type === 'TextDocument') return v && typeof v === 'object' ? nativeTextDoc(v as TextDocument, ctx, place) : undefined;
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

/** Markers as AE reads them: in time order, times and durations in seconds. */
export function nativeMarkers(markers: readonly Marker[], fps: number): Marker[] {
  return [...markers].sort((a, b) => a.t - b.t).map((m) => {
    const out: Marker = { ...m, t: m.t / fps };
    if (m.duration !== undefined) out.duration = m.duration / fps;
    return out;
  });
}

interface Visit {
  node: unknown;
  pointer: string;
  owners: LeafOwner[];
  field: string;
}

/** The factor the emitter applies to a row's values (and so to its ease speeds): 1 for most rows. */
export function valueScale(row: MatchRow, ctx: LeafContext): number {
  if (row.mn === 'ADBE Time Remapping') return 1 / ctx.fps;
  const cal = row.calibration;
  if (cal && cal.appliedBy === 'emitter' && !cal.key.startsWith('commands.')) return ctx.scale(cal.key);
  return 1;
}

function scaleEases(list: AeEase[], f: number): AeEase[] {
  return list.map((e) => ({ ...e, speed: e.speed * f }));
}

/** An ae block with its ease speeds multiplied by f (the emitter rescales the values the speeds are measured in). */
export function scaleAeBlock(ae: AeKeyData, f: number): AeKeyData {
  if (f === 1) return ae;
  return { ...ae, easeIn: scaleEases(ae.easeIn, f), easeOut: scaleEases(ae.easeOut, f) };
}

/** Every typed leaf of one BuildDoc layer, in document order. */
export function layerLeaves(layer: Layer, ctx: LeafContext): LayerLeaves {
  const leaves: Leaf[] = [];
  const raw: PropertyGroup[] = [];
  const skipped: string[] = [];
  const place = layer.kind === 'text' ? layer.place : undefined;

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
        const f = valueScale(row, ctx);
        leaf.keys = value.keys.map((k) => {
          const nk: NativeKey = { t: k.t / ctx.fps, v: toNative(row, k.v, ctx, place) };
          if (k.ae) nk.ae = scaleAeBlock(k.ae, f);
          return nk;
        });
      } else {
        const native = toNative(row, (value as { k: unknown }).k, ctx, place);
        if (native === undefined) {
          skipped.push(pointer);
          return;
        }
        leaf.value = native;
      }
      if (typeof value.expression === 'string') leaf.expression = value.expression;
    } else {
      const native = toNative(row, value, ctx, place);
      if (native === undefined) {
        skipped.push(pointer);
        return;
      }
      leaf.value = native;
    }
    leaves.push(leaf);
  };

  // A box text layer's static anchor is the runtime's (10.13): the computed one when the first baseline is pinned; with
  // the readback solve it is only known after the run, so expectedExport leaves it out. A keyed document places the
  // layer by its first key (60-text textFirstDoc).
  let anchorOverride: { k: Vec2 } | null = null;
  let anchorUnknown = false;
  const placedDoc = layer.kind === 'text' ? ('k' in layer.doc ? layer.doc.k : layer.doc.keys[0]?.v) : undefined;
  if (layer.kind === 'text' && layer.place && placedDoc?.box && 'k' in layer.transform.anchor) {
    const a = textAnchor(placedDoc, layer.place, ctx);
    if (a) anchorOverride = { k: a };
    else anchorUnknown = ctx.target !== undefined;
  }

  const stack: Visit[] = [];
  const top = layer as unknown as Record<string, unknown>;
  for (const key of Object.keys(top).reverse()) {
    if (NOT_PROPERTIES.has(key)) continue;
    let node = top[key];
    if (key === 'transform' && (anchorOverride || anchorUnknown)) {
      const t: Record<string, unknown> = { ...(node as Record<string, unknown>) };
      if (anchorOverride) t['anchor'] = anchorOverride;
      else delete t['anchor'];
      node = t;
    }
    stack.push({ node, pointer: '/' + key, owners: [], field: key });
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
        const owner: LeafOwner = {};
        if (typeof el['name'] === 'string') owner.name = el['name'];
        if (typeof el['enabled'] === 'boolean') owner.enabled = el['enabled'];
        if (field === 'masks') owner.attrs = { maskMode: String(el['mode']), inverted: el['inverted'] === true, locked: el['locked'] === true };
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
    if (ctx.target && !ctx.target.styleCommand(styleName(style))) continue;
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
      // AE reads a colour back as RGBA whatever it was handed, the typed path pads the same way (nativeValue)
      const read = (x: unknown): unknown => (prop.type === 'Color' && Array.isArray(x) && x.length === 3 ? [...x, 1] : x);
      if (Array.isArray(v.keys)) prop.keys = v.keys.map((k) => ({ t: k.t / ctx.fps, v: read(k.v), ...(k.ae ? { ae: k.ae } : {}) }));
      else prop.value = read(v.k);
      if (typeof v.expression === 'string') prop.expression = v.expression;
      group.children.push(prop);
    }
    raw.push({ mn: 'ADBE Effect Parade', children: [group] });
  });

  for (const g of layer.extra ?? []) raw.push(nativeExtra(g, ctx.fps));
  return { leaves, raw, skipped };
}

/** The style name of a LayerStyle: its kind, or for a raw style the prefix of its group matchName (outerGlow/enabled). */
export function styleName(style: Layer['styles'][number]): string {
  if (style.kind !== 'raw') return style.kind;
  const g = String(style.group);
  return g.includes('/') ? g.slice(0, g.indexOf('/')) : g;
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
