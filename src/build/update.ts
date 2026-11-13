// Update plans (11.4 as P3-11 to P3-15 and P3-28 amend it; docs/dev-notes/phase3-update-plan.md). Piece 1: static and keyed properties.
//
// Only `merge.changed` entries with `result: 'next'` or `'perKey'` write (P3-11): a change the merge did not see is never overwritten with no row. Each op takes its value
// from the merged document's expected export, which is what AE reads back after a build, in AE's own units (P3-12), and addresses what export A read: the Layer.id and
// CompItem.id the ingest carried in `meta.source.ids` (P3-28) and the live match path the merge recorded (P3-9). What AE holds before the op decides its kind: keys
// written over anything are `setKeys`, a static over keys is `clearKeys`, a static over a static is `setStatic`. AE's side is the merge's `other` where next won a
// conflict and the ancestor's value everywhere else, since `result: 'next'` with no change in AE means AE still holds the ancestor's.
//
// An update writes all of its ops or none (P3-13), so any error in the report empties `ops`. Entries this piece does not plan yet (text documents, paths, layer and
// comp fields, new and removed layers) refuse with UPDATE_UNSUPPORTED rather than fall out of the plan.
import { matchPath } from '../ae/typed-map.ts';
import type { AeirProject, Comp, ExportDoc, ExportLayer, Keyframe, Layer, OpTarget, OpWas, PropertyGroup, RawProperty, ReportItem, Snapshot, UpdateOp, UpdateOps } from '../ir/types.ts';

const STAGE = 'build';

export interface UpdatePlanOptions {
  expected: ExportDoc; // the merged document's expected export, its human layers left out, as the update build emits it
  newBuildId: string;
  exportA?: ExportDoc; // the export the merge read, for each op's `was` (UPDATE_STALE)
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

/** The leaf at a match path, where `<matchName>:<n>` names the n-th property of its group as AE counts them, from 1. */
export function leafAt(props: PropertyGroup, path: readonly string[]): RawProperty | undefined {
  let cur: PropertyGroup | RawProperty = props;
  for (const seg of path) {
    const children: (PropertyGroup | RawProperty)[] = 'children' in cur ? cur.children : [];
    const m = /^(.*):(\d+)$/.exec(seg);
    const next: PropertyGroup | RawProperty | undefined = m !== null ? children[Number(m[2]) - 1] : children.find((c) => c.mn === seg);
    if (next === undefined || next.mn !== (m !== null ? m[1] : seg)) return undefined;
    cur = next;
  }
  return 'children' in cur ? undefined : cur;
}

/** The layer id and the pointer of a `merge.changed` key: an id holds no slash, a pointer starts with one. */
function split(key: string): { id: string; pointer: string } {
  const i = key.indexOf('/');
  return i < 0 ? { id: key, pointer: '' } : { id: key.slice(0, i), pointer: key.slice(i) };
}

function was(exportA: ExportDoc | undefined, target: OpTarget, path: readonly string[]): OpWas | undefined {
  if (exportA === undefined) return undefined;
  const layer = exportA.comps.flatMap((c) => c.layers).find((l) => l.identity.layerId === target.layer);
  const leaf = layer === undefined ? undefined : leafAt(layer.props, path);
  if (leaf === undefined) return null;
  const out: NonNullable<OpWas> = {};
  if (leaf.keys !== undefined) out.keys = leaf.keys;
  else out.value = leaf.value;
  if (leaf.expression !== undefined) out.expression = leaf.expression;
  return out;
}

/** The ops that turn what After Effects holds after export A into the merged document, in the order the comps and their layers stand, `setBuildId` last. */
export function updatePlan(base: Pick<Snapshot, 'buildId' | 'doc' | 'ancestor'>, merged: AeirProject, opts: UpdatePlanOptions): UpdateOps {
  const report: ReportItem[] = [];
  const out: UpdateOps = { buildId: base.buildId, newBuildId: opts.newBuildId, ops: [], report };
  const merge = merged.merge;
  if (merge === undefined) {
    report.push(item('error', 'MERGE_REQUIRED', 'this document went through no aeb merge, and an update writes only what a merge gave next (P3-11): export the project, ingest it and merge first'));
    return out;
  }
  if (merge.base !== base.buildId) {
    report.push(item('error', 'BUILD_ID_MISMATCH', `the merge read build ${merge.base} and --update names build ${base.buildId}: update the build the merge read`, undefined, { merge: merge.base, base: base.buildId }));
    return out;
  }
  const source = merged.meta.source;
  const ids = source.kind === 'ae' ? source.ids : undefined;
  const ancestor = base.ancestor ?? base.doc;
  const where = new Map<string, { layer: Layer; comp: Comp; order: number }>();
  let order = 0;
  for (const comp of merged.comps) for (const layer of comp.layers) where.set(layer.id, { layer, comp, order: order++ });
  const before = new Map<string, Layer>();
  for (const comp of ancestor.comps) for (const layer of comp.layers) before.set(layer.id, layer);
  const expected = new Map<string, ExportLayer>();
  for (const comp of opts.expected.comps) for (const layer of comp.layers) expected.set(layer.identity.token, layer);

  const planned: { order: number; op: UpdateOp }[] = [];
  for (const [key, change] of Object.entries(merge.changed).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    if (change.result !== 'next' && change.result !== 'perKey') continue; // P3-11: nothing else writes
    const { id, pointer } = split(key);
    const here = where.get(id);
    const unsupported = (what: string): void => void report.push(item('error', 'UPDATE_UNSUPPORTED', `${key}: ${what} is not planned yet (docs/dev-notes/phase3-update-plan.md), so this update writes nothing rather than leave it out`, key));
    if (here === undefined) {
      unsupported(merged.comps.some((c) => c.id === id) ? 'a comp setting' : 'what no layer of the merged document holds');
      continue;
    }
    if (pointer === '') {
      unsupported('a new layer');
      continue;
    }
    const layerId = ids?.layers[id], compId = ids?.comps[here.comp.id];
    const target: OpTarget | undefined = layerId === undefined ? undefined : { layer: layerId, ...(compId !== undefined ? { comp: compId } : {}), token: `aeb:${id}`, name: here.layer.name };
    const path = change.path ?? [];
    const own = matchPath(here.layer, pointer);
    const leaf = own.length === 0 ? undefined : expected.get(`aeb:${id}`) === undefined ? undefined : leafAt((expected.get(`aeb:${id}`) as ExportLayer).props, own);
    if (path.length === 0 || own.length === 0) {
      unsupported('a layer field that is no property');
      continue;
    }
    if (leaf === undefined) {
      report.push(item('error', 'UPDATE_TARGET_MISSING', `"${here.layer.name}" ${pointer}: the merged document's build holds no property at ${own.join(' > ')}, so there is no value to write`, key));
      continue;
    }
    if (leaf.type === 'Shape' || leaf.type === 'TextDocument') {
      unsupported(leaf.type === 'Shape' ? 'a path' : 'a text document');
      continue;
    }
    if (target === undefined) {
      report.push(item('error', 'UPDATE_TARGET_MISSING', `"${here.layer.name}": export A read no Layer.id for ${id}, and an op addresses what export A read (P3-28)`, key));
      continue;
    }
    const value = at(here.layer, pointer);
    const aeHolds = change.ae && change.result === 'next' && 'other' in change ? change.other : change.result === 'perKey' ? value : at(before.get(id), pointer);
    const prior = was(opts.exportA, target, path);
    const common = { target, at: key, path };
    let op: UpdateOp;
    if (leaf.keys !== undefined) {
      const code = change.result === 'perKey' ? 'KEYS_MERGED' : 'KEYS_REPLACED';
      op = { op: 'setKeys', ...common, keys: leaf.keys as Keyframe<unknown>[], code };
      const how = code === 'KEYS_MERGED' ? 'each from the side that changed it, the human\'s with next\'s,' : 'of next\'s';
      report.push(item('info', code, `"${here.layer.name}" ${pointer}: ${leaf.keys.length} key(s) ${how} written over the whole track, every ease restated`, key));
      const expression = expressionOf(value) ?? expressionOf(aeHolds);
      if (expression !== undefined) report.push(item('needs-human', 'EXPRESSION_OVERRIDES_KEYS', `"${here.layer.name}" ${pointer}: an expression stands on this track in After Effects, and an update writes keys under it and never removes it, so it keeps overriding them`, key, { expression }));
    } else if (keyedValue(aeHolds)) op = { op: 'clearKeys', ...common, value: leaf.value };
    else op = { op: 'setStatic', ...common, value: leaf.value };
    if (prior !== undefined) op.was = prior;
    planned.push({ order: here.order, op });
  }
  if (report.some((r) => r.level === 'error')) return out;
  out.ops = planned.sort((x, y) => x.order - y.order).map((p) => p.op);
  out.ops.push({ op: 'setBuildId', value: opts.newBuildId });
  return out;
}
