// Update plans (11.4 as P3-11 to P3-15, P3-26 to P3-28 and P3-52 amend it; docs/dev-notes/phase3-update-plan.md).
//
// Only `merge.changed` entries with `result: 'next'` or `'perKey'` write (P3-11): a change the merge did not see is never overwritten with no row. Each op takes its value
// from the merged document's build: its expected export, which is what AE reads back after a build, in AE's own units (P3-12), and for a new layer the build's layer
// itself. Each addresses what export A read: the Layer.id the ingest carried in `meta.source.ids` (P3-28), the live match path the merge recorded (P3-9), and what
// export A held there (`was`, which the run checks before its first write, UPDATE_STALE). What AE holds before a property op decides its kind: keys over anything are
// `setKeys`, a static over keys is `clearKeys`, a static over a static `setStatic`, and a static text document `setText` with the members that differ alone. AE's side
// is the merge's `other` where next won a conflict, and the ancestor's value everywhere else, since `result: 'next'` with no change in AE means AE holds the ancestor's.
//
// Markers have no entry of their own for what the merge adds besides next's: a conflict's (P3-18) and a removal's. So markers go by difference: every marker the
// merged document's build holds on a layer or comp that export A does not, the `aeb` marker aside, is added, and none is ever taken away.
//
// An update writes all of its ops or none (P3-13), so any error in the report empties `ops`. The order: new layers first, top of each comp down, so what one goes
// below stands when it is made; then each layer that stands, in the order of the merged document, its timing first, since its keys and markers stand in comp
// seconds of its final place, then its parent, properties, text, label, switch and markers; then comp markers; `setBuildId` last.
import { lookup } from '../ae/matchnames.ts';
import { STYLE_DEFAULTS } from '../ae/style-defaults.ts';
import { matchPath } from '../ae/typed-map.ts';
import type {
  AeirProject,
  BezierPath,
  BuildDoc,
  Comp,
  ExportComp,
  ExportDoc,
  ExportLayer,
  ExportMarker,
  Keyframe,
  Layer,
  MergeChange,
  OpComp,
  OpRef,
  OpTarget,
  OpWas,
  PropertyGroup,
  RawProperty,
  ReportItem,
  Snapshot,
  TextLayer,
  UpdateOp,
  UpdateOps,
} from '../ir/types.ts';
import { FROM_EXPORT, textDiff } from '../roundtrip/tolerance.ts';

const STAGE = 'build';
const TIMING = ['startTime', 'stretch', 'inPoint', 'outPoint'] as const;
const TEXT_DOCUMENT = ['ADBE Text Properties', 'ADBE Text Document'];
/** The members of a text document setText writes, as the expected export names them (the merge's TEXT_FIELDS). */
const TEXT_MEMBERS = new Set(['text', 'font', 'size', 'fill', 'stroke', 'tracking', 'leading', 'baselineShift', 'justification', 'caps', 'spaceAfter', 'spaceBefore', 'box', 'runs']);

export interface UpdatePlanOptions {
  build: BuildDoc; // the merged document's build, its human layers left out, as the update emits it
  expected: ExportDoc; // that build's expected export
  newBuildId: string;
  exportA: ExportDoc; // the export the merge read: what an op addresses and what it checks before writing
}

type Obj = Record<string, unknown>;

function item(level: ReportItem['level'], code: string, message: string, at?: string, data?: Obj): ReportItem {
  const out: ReportItem = { level, code, stage: STAGE, message };
  if (at !== undefined) out.at = at;
  if (data !== undefined) out.data = data;
  return out;
}

const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const keyedValue = (v: unknown): boolean => isObject(v) && Array.isArray(v['keys']);
const expressionOf = (v: unknown): string | undefined => (isObject(v) && typeof v['expression'] === 'string' ? v['expression'] : undefined);
const byKey = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** What a document holds at a layer-relative JSON pointer, or undefined. */
function at(node: unknown, pointer: string): unknown {
  let cur = node;
  for (const raw of pointer.split('/').slice(1)) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur)) cur = cur[Number(seg)];
    else if (isObject(cur)) cur = cur[seg];
    else return undefined;
  }
  return cur;
}

/** The node at a match path, where `<matchName>:<n>` names the n-th property of its group as AE counts them, from 1. */
function nodeAt(props: PropertyGroup, path: readonly string[]): PropertyGroup | RawProperty | undefined {
  let cur: PropertyGroup | RawProperty = props;
  for (const seg of path) {
    const children: (PropertyGroup | RawProperty)[] = 'children' in cur ? cur.children : [];
    const m = /^(.*):(\d+)$/.exec(seg);
    const next: PropertyGroup | RawProperty | undefined = m !== null ? children[Number(m[2]) - 1] : children.find((c) => c.mn === seg);
    if (next === undefined || next.mn !== (m !== null ? m[1] : seg)) return undefined;
    cur = next;
  }
  return cur;
}

/** The leaf at a match path. */
export function leafAt(props: PropertyGroup, path: readonly string[]): RawProperty | undefined {
  const node = nodeAt(props, path);
  return node === undefined || 'children' in node ? undefined : node;
}

/**
 * The leaf a build leaves out because it stands at AE's default, as the overlay holds an absent leaf to it (P3-29): where its group stands, the matchName
 * table's default, or p53's for a style. A next that takes a value back to the default writes that default.
 */
function defaultLeaf(props: PropertyGroup, path: readonly string[]): RawProperty | undefined {
  const mn = path[path.length - 1];
  const parent = nodeAt(props, path.slice(0, -1));
  if (mn === undefined || /:\d+$/.test(mn) || parent === undefined || !('children' in parent)) return undefined;
  const row = lookup(mn);
  const value = STYLE_DEFAULTS[mn] ?? row?.default;
  if (value === undefined || value === null || row?.type === null || row === undefined) return undefined;
  return { mn, type: row.type as RawProperty['type'], value };
}

/** The layer id and the pointer of a `merge.changed` key: an id holds no slash, a pointer starts with one. */
function split(key: string): { id: string; pointer: string } {
  const i = key.indexOf('/');
  return i < 0 ? { id: key, pointer: '' } : { id: key.slice(0, i), pointer: key.slice(i) };
}

/** A layer's markers as an export holds them: the 'ADBE Marker' leaf of its props. */
function layerMarkers(layer: ExportLayer | undefined): ExportMarker[] {
  const leaf = layer?.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty | undefined;
  return Array.isArray(leaf?.value) ? (leaf.value as ExportMarker[]) : [];
}

/** One marker by what a person reads of it, its time and its duration within half a frame, which export A's reading and the build's of one marker keep to (an export writes 14 decimals). */
function sameMarker(x: ExportMarker, y: ExportMarker, fps: number): boolean {
  const attrs = (m: ExportMarker): string => JSON.stringify([m.comment, m.label ?? 0, Object.entries(m.params ?? {}).sort()]);
  return Math.abs(x.t - y.t) < 0.5 / fps && Math.abs((x.duration ?? 0) - (y.duration ?? 0)) < 0.5 / fps && attrs(x) === attrs(y);
}

/** The ids of every `{ ref }` a layer of a build names, which its paths stand in. */
function refsIn(node: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(node)) for (const x of node) refsIn(x, out);
  else if (isObject(node)) {
    if (typeof node['ref'] === 'string' && Object.keys(node).length === 1) out.add(node['ref']);
    else for (const v of Object.values(node)) refsIn(v, out);
  }
  return out;
}

interface Here {
  layer: Layer;
  comp: Comp;
  order: number;
}

type Base = Pick<Snapshot, 'buildId' | 'doc' | 'ancestor'>;

class Planner {
  readonly merged: AeirProject;
  readonly opts: UpdatePlanOptions;
  readonly changed: Record<string, MergeChange>;
  readonly report: ReportItem[] = [];
  readonly ids: { layers: Record<string, number>; comps: Record<string, number> } | undefined;
  readonly notHeld: Map<string, string[] | null>;
  readonly where = new Map<string, Here>();
  readonly before = new Map<string, Layer>();
  readonly expected = new Map<string, ExportLayer>();
  readonly built = new Map<string, Layer>();
  readonly exportA = new Map<number, ExportLayer>();
  readonly added = new Set<string>();
  readonly human: ReadonlySet<string>; // the human's layers (P3-16): AE's, never an op's
  readonly adds: { order: number; op: UpdateOp }[] = [];
  readonly onLayer = new Map<string, { rank: number; key: string; op: UpdateOp }[]>();
  readonly onComp: UpdateOp[] = [];

  constructor(base: Base, merged: AeirProject, opts: UpdatePlanOptions, changed: Record<string, MergeChange>) {
    this.merged = merged;
    this.opts = opts;
    this.changed = changed;
    const source = merged.meta.source;
    this.ids = source.kind === 'ae' ? source.ids : undefined;
    this.notHeld = new Map(source.kind === 'ae' ? (source.notHeld ?? []).map((r) => [`${r.id}${r.pointer}`, r.members ?? null] as const) : []);
    let order = 0;
    for (const comp of merged.comps) for (const layer of comp.layers) this.where.set(layer.id, { layer, comp, order: order++ });
    for (const comp of (base.ancestor ?? base.doc).comps) for (const layer of comp.layers) this.before.set(layer.id, layer);
    for (const comp of opts.expected.comps) for (const layer of comp.layers) this.expected.set(layer.identity.token, layer);
    for (const comp of opts.build.comps) for (const layer of comp.layers) this.built.set(layer.id, layer);
    for (const comp of opts.exportA.comps) for (const layer of comp.layers) this.exportA.set(layer.identity.layerId, layer);
    for (const [key, change] of Object.entries(changed)) if (change.comp !== undefined && change.result === 'next') this.added.add(key);
    this.human = new Set(merged.merge?.humanLayers ?? []);
  }

  error(code: string, message: string, at?: string): void {
    this.report.push(item('error', code, message, at));
  }

  unsupported(key: string, what: string): void {
    this.error('UPDATE_UNSUPPORTED', `${key}: ${what} has no update op (docs/dev-notes/phase3-update-plan.md), so this update writes nothing rather than leave it out`, key);
  }

  target(id: string, key: string): OpTarget | undefined {
    const here = this.where.get(id) as Here;
    const layer = this.ids?.layers[id];
    if (layer === undefined) {
      this.error('UPDATE_TARGET_MISSING', `"${here.layer.name}": export A read no Layer.id for ${id}, and an op addresses what export A read (P3-28)`, key);
      return undefined;
    }
    const comp = this.ids?.comps[here.comp.id];
    return { layer, ...(comp !== undefined ? { comp } : {}), token: `aeb:${id}`, name: here.layer.name, ...(here.layer.ae.locked ? { locked: true as const } : {}) };
  }

  comp(c: Comp): OpComp {
    const known = this.ids?.comps[c.id];
    return { ...(known !== undefined ? { item: known } : {}), token: `aeb:${c.id}`, name: c.name };
  }

  ref(id: string | undefined): OpRef {
    if (id === undefined) return null;
    if (this.added.has(id)) return { added: `aeb:${id}` };
    const layer = this.ids?.layers[id];
    return layer !== undefined ? { layer } : null;
  }

  push(id: string, rank: number, key: string, op: UpdateOp): void {
    const list = this.onLayer.get(id) ?? [];
    list.push({ rank, key, op });
    this.onLayer.set(id, list);
  }

  /** What export A read at a live path of the layer an op addresses, or null where it sent nothing there. */
  was(target: OpTarget, path: readonly string[]): OpWas {
    const layer = this.exportA.get(target.layer);
    const leaf = layer === undefined ? undefined : leafAt(layer.props, path);
    if (leaf === undefined) return null;
    const out: NonNullable<OpWas> = {};
    if (leaf.keys !== undefined) out.keys = leaf.keys;
    else out.value = leaf.value;
    if (leaf.expression !== undefined) out.expression = leaf.expression;
    return out;
  }

  flagsWas(target: OpTarget, field: keyof ExportLayer['flags']): OpWas {
    const layer = this.exportA.get(target.layer);
    return layer === undefined ? null : { value: layer.flags[field] };
  }

  plan(): void {
    for (const [key, change] of Object.entries(this.changed).sort(([x], [y]) => byKey(x, y))) {
      if (change.result !== 'next' && change.result !== 'perKey') continue; // P3-11: nothing else writes
      const { id, pointer } = split(key);
      const here = this.where.get(id);
      if (here === undefined) {
        const comp = this.merged.comps.some((c) => c.id === id);
        if (!(comp && pointer === '/markers')) this.unsupported(key, comp ? 'a comp setting' : 'what no layer of the merged document holds'); // comp markers go by difference
        continue;
      }
      if (pointer === '') {
        if (change.comp !== undefined) this.addLayer(key, here, change);
        // otherwise a removal (11.3): its switch and label have entries of their own, and its marker goes by difference
        continue;
      }
      if (pointer === '/markers') continue;
      const target = this.target(id, key);
      if (target === undefined) continue;
      if ((TIMING as readonly string[]).includes(pointer.slice(1))) this.timing(id, here, target);
      else if (pointer === '/parent') this.push(id, 1, key, { op: 'setParent', target, at: key, value: this.ref(here.layer.parent), was: this.flagsWas(target, 'parent') });
      else if (pointer === '/ae/label') this.push(id, 4, key, { op: 'relabel', target, at: key, value: here.layer.ae.label, was: this.flagsWas(target, 'label') });
      else if (pointer === '/ae/enabled') this.push(id, 5, key, { op: 'disableLayer', target, at: key, was: this.flagsWas(target, 'enabled') });
      else this.property(key, id, pointer, here, target, change);
    }
    this.markers();
  }

  /** One setTiming a layer, with every field next changed, as the build holds them: seconds and a percent. */
  timing(id: string, here: Here, target: OpTarget): void {
    if (this.onLayer.get(id)?.some((p) => p.op.op === 'setTiming')) return;
    const flags = this.expected.get(`aeb:${id}`)?.flags;
    if (flags === undefined) {
      this.error('UPDATE_TARGET_MISSING', `"${here.layer.name}": the merged document's build holds no layer ${id}, so its timing has no value to write`, id);
      return;
    }
    const value: Extract<UpdateOp, { op: 'setTiming' }>['value'] = {};
    const was: Obj = {};
    const read = this.exportA.get(target.layer);
    for (const field of TIMING) {
      if (this.changed[`${id}/${field}`]?.result !== 'next') continue;
      value[field] = flags[field];
      if (read !== undefined) was[field] = read.flags[field];
    }
    this.push(id, 0, `${id}/timing`, { op: 'setTiming', target, at: id, value, was: read === undefined ? null : { value: was } });
  }

  property(key: string, id: string, pointer: string, here: Here, target: OpTarget, change: MergeChange): void {
    const path = change.path ?? [];
    const own = matchPath(here.layer, pointer);
    if (path.length === 0 || own.length === 0) {
      this.unsupported(key, 'a layer field that is no property');
      return;
    }
    const built = this.expected.get(`aeb:${id}`);
    const leaf = built === undefined ? undefined : (leafAt(built.props, own) ?? defaultLeaf(built.props, own));
    if (leaf === undefined) {
      this.error('UPDATE_TARGET_MISSING', `"${here.layer.name}" ${pointer}: the merged document's build holds no property at ${own.join(' > ')} and none of its group stands at a known default, so there is no value to write`, key);
      return;
    }
    if (leaf.type === 'NoValue' || leaf.type === 'Custom') {
      this.unsupported(key, `${own.join(' > ')}, a value no script can write (a gradient's colors go on through a preset, which an update does not apply)`);
      return;
    }
    const value = at(here.layer, pointer);
    const aeHolds = change.ae && change.result === 'next' && 'other' in change ? change.other : change.result === 'perKey' ? value : at(this.before.get(id), pointer);
    const was = this.was(target, path);
    const common = { target, at: key, path };
    if (path[path.length - 1] === 'ADBE Time Remapping' && !this.remapFits(key, here, leaf)) return;
    if (leaf.keys !== undefined) {
      if (leaf.type === 'Shape' && !this.pathKeysHold(key, here, pointer, leaf.keys)) return;
      const code = change.result === 'perKey' ? 'KEYS_MERGED' : 'KEYS_REPLACED';
      this.push(id, 2, key, { op: 'setKeys', ...common, keys: leaf.keys, code, was });
      const how = code === 'KEYS_MERGED' ? 'each from the side that changed it, the human\'s with next\'s,' : 'of next\'s';
      this.report.push(item('info', code, `"${here.layer.name}" ${pointer}: ${leaf.keys.length} key(s) ${how} written over the whole track, every ease restated`, key));
      const expression = expressionOf(value) ?? expressionOf(aeHolds);
      if (expression !== undefined) this.report.push(item('needs-human', 'EXPRESSION_OVERRIDES_KEYS', `"${here.layer.name}" ${pointer}: an expression stands on this track in After Effects, and an update writes keys under it and never removes it, so it keeps overriding them`, key, { expression }));
      return;
    }
    if (keyedValue(aeHolds)) {
      this.push(id, 2, key, { op: 'clearKeys', ...common, value: leaf.value, was });
      return;
    }
    if (leaf.type === 'TextDocument') {
      this.text(key, id, pointer, here, target, change, leaf, was);
      return;
    }
    this.push(id, 2, key, { op: 'setStatic', ...common, value: leaf.value, was });
  }

  /** p50: AE refuses a remap value outside the nested comp, and the refused write leaves a key at that time with the curve's value, so refuse before any write. */
  remapFits(key: string, here: Here, leaf: RawProperty): boolean {
    const layer = here.layer;
    const nested = layer.kind === 'precomp' ? this.merged.comps.find((c) => c.id === layer.comp) : undefined;
    if (nested === undefined) return true;
    const end = nested.durationFrames / nested.fps;
    const values = leaf.keys !== undefined ? leaf.keys.map((k) => k.v) : [leaf.value];
    const out = values.filter((v): v is number => typeof v === 'number' && (v < 0 || v > end + 1e-9));
    if (out.length === 0) return true;
    this.error('UPDATE_REMAP_OUT_OF_RANGE', `"${here.layer.name}" time remap: ${out.map((v) => `${v} s`).join(', ')} outside the ${end} s of comp "${nested.name}", which After Effects refuses and answers with a key of the curve's value at that time (p50), so this update writes nothing`, key);
    return false;
  }

  /** p51: a key of 0, 1 or 2 vertices after a key of another count rewrites the key before it, so such a track cannot be written as merged. */
  pathKeysHold(key: string, here: Here, pointer: string, keys: readonly Keyframe<unknown>[]): boolean {
    const counts = keys.map((k) => (isObject(k.v) && Array.isArray(k.v['v']) ? (k.v['v'] as unknown[]).length : -1));
    const bad = counts.findIndex((n, i) => i > 0 && n <= 2 && n !== counts[i - 1]);
    if (bad < 0) return true;
    this.error('UPDATE_PATH_KEY_REWRITTEN', `"${here.layer.name}" ${pointer}: key ${bad + 1} holds ${counts[bad]} vertices after a key of ${counts[bad - 1]}, and After Effects rewrites the key before such a key (p51), so the track would not stand as merged and this update writes nothing`, key);
    return false;
  }

  /**
   * A static text document: the members that differ from what export A read, by the overlay's own compare, less those a `notHeld` row keeps for the human (P3-52:
   * Auto Leading keeps leading, a box member the box), unless next won a conflict over them.
   */
  text(key: string, id: string, pointer: string, here: Here, target: OpTarget, change: MergeChange, leaf: RawProperty, was: OpWas): void {
    const wanted = leaf.value as Obj;
    const held = (was?.value ?? null) as Obj | null;
    const members = held === null ? Object.keys(wanted).filter((f) => f !== 'ae') : textDiff(held, wanted, FROM_EXPORT).fields;
    const lock = this.notHeld.get(key);
    const kept = new Set<string>();
    if (lock !== undefined && !('other' in change)) for (const m of lock ?? []) kept.add(m === 'autoLeading' ? 'leading' : /^box/.test(m) ? 'box' : m);
    const write: Obj = {};
    for (const f of members) if (TEXT_MEMBERS.has(f) && !kept.has(f)) write[f] = wanted[f] ?? null;
    if (Object.keys(write).length === 0) return; // AE holds what the merged document says already
    const humanAnchor = this.changed[`${id}/transform/anchor`]?.ae === true;
    const place = (this.built.get(id) as TextLayer | undefined)?.place;
    this.push(id, 3, key, { op: 'setText', target, at: key, path: TEXT_DOCUMENT, members: write, ...(place !== undefined && !humanAnchor ? { place } : {}), was });
  }

  addLayer(key: string, here: Here, change: MergeChange): void {
    const layer = this.built.get(here.layer.id);
    if (layer === undefined) {
      this.error('UPDATE_TARGET_MISSING', `"${here.layer.name}" is new in next and the merged document's build holds no such layer, so there is nothing to add`, key);
      return;
    }
    const defs: Record<string, BezierPath> = {};
    for (const ref of refsIn(layer, new Set())) {
      const path = this.opts.build.defs[ref];
      if (path !== undefined) defs[ref] = path;
    }
    const refs: Record<string, number> = {};
    // every layer it names: its parent, its track matte, a crop's matte, a Set Matte's source (the runtime writes it as an index once the layers stand), its owner
    const setMattes = (layer.effects ?? []).flatMap((fx) => (fx.kind === 'setMatte' ? [fx.source] : []));
    const cropMatte = layer.kind === 'footage' ? layer.crop?.matteLayer : undefined;
    for (const id of [layer.parent, layer.matte?.source, cropMatte, ...setMattes, layer.helperOf]) {
      if (id === undefined || this.added.has(id)) continue;
      const known = this.ids?.layers[id];
      if (known !== undefined) refs[id] = known;
    }
    const after = change.after ?? null;
    this.adds.push({ order: here.order, op: { op: 'addLayer', comp: this.comp(here.comp), at: key, value: layer, defs, after: after === null ? null : this.ref(after), refs } });
  }

  /** Every marker the merged document's build holds that export A does not: next's, a conflict's and a removal's. The `aeb` marker is setBuildId's. */
  markers(): void {
    for (const [id, here] of this.where) {
      if (this.added.has(id) || this.human.has(id) || this.ids?.layers[id] === undefined) continue; // a new layer's markers come with it, and a human's layer is AE's
      if (here.layer.ae.locked && this.before.get(id)?.ae.locked !== true) continue; // a human's lock means no (P3-26)
      const built = layerMarkers(this.expected.get(`aeb:${id}`));
      if (built.length === 0) continue;
      const target = this.target(id, `${id}/markers`) as OpTarget;
      const read = layerMarkers(this.exportA.get(target.layer));
      for (const m of built) {
        if (m.comment === 'aeb' || read.some((r) => sameMarker(r, m, here.comp.fps))) continue;
        this.push(id, 6, `${id}/markers`, { op: 'marker', target, at: `${id}/markers`, value: m });
      }
    }
    for (const comp of this.merged.comps) {
      const built = this.opts.expected.comps.find((c) => c.id === comp.id);
      const read = this.exportComp(comp);
      if (built === undefined || read === undefined) continue;
      for (const m of built.markers) {
        if (m.comment === 'aeb' || read.markers.some((r) => sameMarker(r, m, comp.fps))) continue;
        this.onComp.push({ op: 'compMarker', comp: this.comp(comp), at: `${comp.id}/markers`, value: m });
      }
    }
  }

  exportComp(comp: Comp): ExportComp | undefined {
    const known = this.ids?.comps[comp.id];
    return this.opts.exportA.comps.find((c) => (known !== undefined && c.itemId === known) || c.id === comp.id);
  }

  ops(): UpdateOp[] {
    const out = this.adds.sort((x, y) => x.order - y.order).map((a) => a.op);
    const layers = [...this.onLayer.entries()].sort(([x], [y]) => (this.where.get(x)?.order ?? 0) - (this.where.get(y)?.order ?? 0));
    for (const [, list] of layers) out.push(...list.sort((x, y) => x.rank - y.rank || byKey(x.key, y.key)).map((p) => p.op));
    out.push(...this.onComp, { op: 'setBuildId', value: this.opts.newBuildId });
    return out;
  }
}

/** The ops that turn what After Effects holds after export A into the merged document, `setBuildId` last, or none with an error in the report. */
export function updatePlan(base: Base, merged: AeirProject, opts: UpdatePlanOptions): UpdateOps {
  const out: UpdateOps = { buildId: base.buildId, newBuildId: opts.newBuildId, ops: [], report: [] };
  const merge = merged.merge;
  if (merge === undefined) {
    out.report.push(item('error', 'MERGE_REQUIRED', 'this document went through no aeb merge, and an update writes only what a merge gave next (P3-11): export the project, ingest it and merge first'));
    return out;
  }
  if (merge.base !== base.buildId) {
    out.report.push(item('error', 'BUILD_ID_MISMATCH', `the merge read build ${merge.base} and --update names build ${base.buildId}: update the build the merge read`, undefined, { merge: merge.base, base: base.buildId }));
    return out;
  }
  const planner = new Planner(base, merged, opts, merge.changed);
  planner.plan();
  out.report.push(...planner.report);
  if (out.report.some((r) => r.level === 'error')) return out;
  out.ops = planner.ops();
  return out;
}
