// Blind flips (P3-43): a walk over every scalar of an export, knowing nothing of the code. It imports what a walker needs and ingestExport, and no table of the repo: no typed-map, no tolerance,
// no matchName row. A number moves past any tolerance by a rule of the walker's own, a boolean flips, a string goes to another value of its field, and every field of src/ae/export-defaults.ts is
// set off its default on each layer, comp, marker, mask, document and run, from a literal table of blind.test.ts. After each flip the ingest must account for that leaf on that layer: a change or a
// row naming that id, with a path or a pointer that covers the leaf. A row anywhere else is no account. What is exempt is a literal list in the test, each entry with its reason.
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import type { ExportComp, ExportDoc, ExportLayer, ExportMarker, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import type { CorpusEntry } from './corpus.ts';

/** What the ingest said, as far as a walker reads it. */
type Read = ReturnType<typeof ingestExport>;

/** One scalar of the export and how to move it. */
export interface Flip {
  /** The field with its places taken out, which is what an exempt entry names: `flags.blend`, `leaf.keys.ae.easeIn.speed`, `marker.comment`. */
  field: string;
  /** Where it stands, for a report. */
  where: string;
  /** Whose it is: a layer's or a comp's id, or null where the export's own envelope holds it. */
  owner: string | null;
  layer: ExportLayer | null;
  comp: ExportComp | null;
  /** The live path of the leaf, each element `mn` or `mn:n`, n its place among its siblings. */
  path: string[] | null;
  /** Row pointers that name this leaf where it stands in no property. */
  pointers: string[];
  /** Facts an exempt entry may ask: `key` the key it stands on, `leaf` the property. */
  context: { leaf?: RawProperty; key?: number; layer?: ExportLayer; mine?: boolean; group?: string; root?: boolean; shared?: boolean };
  apply(): void;
  undo(): void;
}

export interface Rules {
  /** Another value for a string field, or undefined where the field has no list: a name or a comment, which is changed. */
  enums: Readonly<Record<string, readonly string[]>>;
  /** Fields of src/ae/export-defaults.ts, each with a value off its default. */
  off: { layer: Readonly<Record<string, unknown>>; comp: Readonly<Record<string, unknown>>; marker: Readonly<Record<string, unknown>>; mask: Readonly<Record<string, unknown>>; document: Readonly<Record<string, unknown>>; run: Readonly<Record<string, unknown>> };
  /** Row pointers by field, for what stands in no property: `flags.blend` is `/blend`. */
  pointers: Readonly<Record<string, readonly string[]>>;
  /** Fields that count characters, or anything else AE holds whole: the walker moves these by whole steps. */
  whole: readonly string[];
}

const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);

/** The walker's own rule: past any tolerance a number could have. Near the range of a colour it stays in that range, and anything else moves by a tenth of itself and at least one. */
export function moved(v: number): number {
  if (Math.abs(v) <= 1) return v > 0.5 ? v - 0.37 : v + 0.37;
  return v + Math.max(1, Math.abs(v) * 0.1);
}

function set(o: Record<string | number, unknown>, key: string | number, value: unknown): { apply(): void; undo(): void } {
  const had = key in o, was = o[key];
  return {
    apply: () => void (o[key] = value),
    undo: () => {
      if (had) o[key] = was;
      else delete o[key];
    },
  };
}

class Walker {
  readonly out: Flip[] = [];
  readonly rules: Rules;
  readonly doc: ExportDoc;

  constructor(doc: ExportDoc, rules: Rules) {
    this.doc = doc;
    this.rules = rules;
  }

  scalar(base: Omit<Flip, 'apply' | 'undo' | 'field' | 'where' | 'pointers'>, field: string, where: string, o: Record<string | number, unknown>, key: string | number, pointers: readonly string[]): void {
    const v = o[key];
    const values = this.rules.enums[field];
    let to: unknown;
    if (typeof v === 'number') to = this.rules.whole.includes(field) ? v + 1 : moved(v);
    else if (typeof v === 'boolean') to = !v;
    else if (typeof v === 'string') to = values !== undefined ? (values.find((x) => x !== v) as string) : `${v} flipped`;
    else return;
    this.out.push({ ...base, field, where, pointers: [...pointers], ...set(o, key, to) });
  }

  /** Every scalar under a value of any shape: an array's elements, an object's members. A key names no place, so a field reads the same on every key of every track. */
  deep(base: Omit<Flip, 'apply' | 'undo' | 'field' | 'where' | 'pointers'>, field: string, where: string, o: Record<string | number, unknown>, key: string | number, pointers: readonly string[]): void {
    const v = o[key];
    if (Array.isArray(v)) v.forEach((_, i) => this.deep(base, field, `${where}[${i}]`, v as unknown as Record<number, unknown>, i, pointers));
    else if (v !== null && typeof v === 'object') for (const k of Object.keys(v)) this.deep(base, `${field}.${k}`, `${where}.${k}`, v as Record<string, unknown>, k, pointers);
    else this.scalar(base, field, where, o, key, pointers);
  }

  marker(base: Omit<Flip, 'apply' | 'undo' | 'field' | 'where' | 'pointers'>, m: ExportMarker, where: string, pointers: readonly string[]): void {
    const o = m as unknown as Record<string, unknown>;
    for (const k of Object.keys(o)) this.deep(base, `marker.${k}`, `${where}.${k}`, o, k, pointers);
    for (const [k, v] of Object.entries(this.rules.off.marker)) if (k in o === false) this.out.push({ ...base, field: `off.marker.${k}`, where: `${where}.${k}`, pointers: [...pointers, 'markers/attributes'], ...set(o, k, v) });
  }

  textValue(base: Omit<Flip, 'apply' | 'undo' | 'field' | 'where' | 'pointers'>, doc: Record<string, unknown>, where: string): void {
    const ae = doc['ae'] as Record<string, unknown> | undefined;
    if (ae !== undefined) for (const [k, v] of Object.entries(this.rules.off.document)) if (k in ae === false) this.out.push({ ...base, field: `off.document.${k}`, where: `${where}.ae.${k}`, pointers: [], ...set(ae, k, v) });
    for (const [i, r] of ((doc['runs'] ?? []) as Record<string, unknown>[]).entries()) for (const [k, v] of Object.entries(this.rules.off.run)) if (k in r === false) this.out.push({ ...base, field: `off.run.${k}`, where: `${where}.runs[${i}].${k}`, pointers: [], ...set(r, k, v) });
  }

  group(g: PropertyGroup, path: string[], where: string, layer: ExportLayer, comp: ExportComp, owner: string): void {
    const pushable = { owner, layer, comp, path, context: { layer, group: g.mn, root: path.length === 0 } };
    for (const k of ['name', 'enabled'] as const) if (g[k] !== undefined) this.scalar(pushable, `group.${k}`, `${where}.${k}`, g as unknown as Record<string, unknown>, k, []);
    const attrs = g.attrs as unknown as Record<string, unknown> | undefined;
    if (attrs !== undefined) {
      for (const k of Object.keys(attrs)) this.scalar(pushable, `group.attrs.${k}`, `${where}.attrs.${k}`, attrs, k, []);
      for (const [k, v] of Object.entries(this.rules.off.mask)) if (k in attrs === false) this.out.push({ ...pushable, field: `off.mask.${k}`, where: `${where}.attrs.${k}`, pointers: [], ...set(attrs, k, v) });
    }
    const kids = g.children.filter((c) => c.mn !== 'ADBE Marker');
    for (const c of g.children) {
      const place = c.mn === 'ADBE Marker' ? 1 : kids.indexOf(c) + 1;
      const next = [...path, `${c.mn}:${place}`];
      if (isGroup(c)) this.group(c, next, `${where}/${c.mn}`, layer, comp, owner);
      else this.leaf(c, next, `${where}/${c.mn}`, layer, comp, owner);
    }
  }

  leaf(c: RawProperty, path: string[], where: string, layer: ExportLayer, comp: ExportComp, owner: string): void {
    const o = c as unknown as Record<string, unknown>;
    const base = { owner, layer, comp, path, context: { leaf: c, layer } };
    if (c.mn === 'ADBE Marker') {
      for (const [i, m] of ((c.value ?? []) as ExportMarker[]).entries()) this.marker({ ...base, context: { ...base.context, key: i } }, m, `${where}[${i}]`, ['/markers']);
      return;
    }
    for (const k of Object.keys(o)) {
      if (k === 'mn' || k === 'type') {
        this.scalar(base, `leaf.${k}`, `${where}.${k}`, o, k, []);
        continue;
      }
      if (k === 'keys') {
        for (const [i, key] of (c.keys ?? []).entries()) {
          const kb = { ...base, context: { ...base.context, key: i } };
          for (const f of Object.keys(key)) this.deep(kb, `leaf.keys.${f}`, `${where}.keys[${i}].${f}`, key as unknown as Record<string, unknown>, f, []);
          if (c.type === 'TextDocument') this.textValue(kb, key.v as Record<string, unknown>, `${where}.keys[${i}].v`);
        }
        continue;
      }
      this.deep(base, `leaf.${k}`, `${where}.${k}`, o, k, []);
    }
    if (c.type === 'TextDocument' && c.value !== undefined && c.value !== null) this.textValue(base, c.value as Record<string, unknown>, `${where}.value`);
  }

  layer(l: ExportLayer, comp: ExportComp, owner: string, mine: boolean): void {
    const shared = l.identity.token !== '' && this.doc.comps.flatMap((c) => c.layers).filter((x) => x.identity.token === l.identity.token).length > 1;
    const base = { owner, layer: l, comp, path: null, context: { layer: l, mine, shared } };
    const where = `${comp.name}/${l.identity.name}`;
    const flat = (root: string, o: Record<string, unknown>, key: string, name = key): void => this.deep(base, `${root}.${name}`, `${where} ${root}.${name}`, o, key, this.rules.pointers[`${root}.${name}`] ?? []);
    for (const k of Object.keys(l.identity)) flat('identity', l.identity as unknown as Record<string, unknown>, k);
    const flags = l.flags as unknown as Record<string, unknown>;
    for (const k of Object.keys(flags)) {
      if (k === 'matte' && flags[k] !== null) {
        const m = flags[k] as Record<string, unknown>;
        for (const f of Object.keys(m)) this.deep(base, `flags.matte.${f}`, `${where} flags.matte.${f}`, m, f, this.rules.pointers[`flags.matte.${f}`] ?? []);
        continue;
      }
      if (k === 'parent' && flags[k] === null) continue; // no scalar: a parent set is the flip of one that stands
      flat('flags', flags, k);
    }
    for (const [k, v] of Object.entries(this.rules.off.layer)) if (k in flags === false) this.out.push({ ...base, field: `off.layer.${k}`, where: `${where} flags.${k}`, pointers: [`flags/${k}`], ...set(flags, k, v) });
    if (l.source !== undefined) for (const k of Object.keys(l.source)) flat('source', l.source as unknown as Record<string, unknown>, k);
    this.group(l.props, [], where, l, comp, owner);
  }

  comp(c: ExportComp, id: string, ownerOf: (l: ExportLayer) => { id: string; mine: boolean }): void {
    const base = { owner: id, layer: null, comp: c, path: null, context: {} };
    const o = c as unknown as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (k === 'settings' || k === 'layers' || k === 'markers') continue;
      this.deep(base, `comp.${k}`, `${c.name} comp.${k}`, o, k, this.rules.pointers[`comp.${k}`] ?? []);
    }
    const s = c.settings as unknown as Record<string, unknown>;
    for (const k of Object.keys(s)) this.deep(base, `settings.${k}`, `${c.name} settings.${k}`, s, k, this.rules.pointers[`settings.${k}`] ?? [`settings/${k}`]);
    for (const [k, v] of Object.entries(this.rules.off.comp)) if (k in s === false) this.out.push({ ...base, field: `off.comp.${k}`, where: `${c.name} settings.${k}`, pointers: [`settings/${k}`], ...set(s, k, v) });
    for (const [i, m] of c.markers.entries()) this.marker({ ...base, context: { ...base.context, key: i } }, m, `${c.name} marker[${i}]`, ['/markers']);
    for (const l of c.layers) {
      const who = ownerOf(l);
      this.layer(l, c, who.id, who.mine);
    }
  }

  envelope(): void {
    const base = { owner: null, layer: null, comp: null, path: null, context: {} };
    const o = this.doc as unknown as Record<string, unknown>;
    for (const k of Object.keys(o)) if (k !== 'comps') this.deep(base, `doc.${k}`, `doc.${k}`, o, k, []);
  }
}

/** Every flip of an export, in the order of the walk. The export is moved in place by `apply` and put back by `undo`. */
export function flipsOf(doc: ExportDoc, rules: Rules, ownerOf: (l: ExportLayer) => { id: string; mine: boolean }, compId: (c: ExportComp) => string): Flip[] {
  const w = new Walker(doc, rules);
  w.envelope();
  for (const c of doc.comps) w.comp(c, compId(c), ownerOf);
  return w.out;
}

const bare = (seg: string): string => seg.replace(/:\d+$/, '');

/** Two elements of a path name one place: the same matchName, and the same n where both say one. An element with no n is a fixed group's, and the place of a thing in it says nothing. */
function samePlace(a: string, b: string): boolean {
  if (a === b) return true;
  return bare(a) === bare(b) && (!/:\d+$/.test(a) || !/:\d+$/.test(b));
}

/** A row's path covers a leaf where one is the start of the other: a row on a group covers what stands in it, and a row on a leaf covers what stands in the leaf. */
function covers(row: readonly string[], leaf: readonly string[]): boolean {
  const n = Math.min(row.length, leaf.length);
  return n > 0 && row.slice(0, n).every((s, i) => samePlace(s, leaf[i] as string));
}

/** Whether the ingest accounts for a flip on its own layer: the owner's row, by path or by pointer. */
export function accounted(read: Read, flip: Flip): boolean {
  if (flip.owner === null) return false;
  const hit = (id: string, pointer: string, path: readonly string[] | undefined): boolean => {
    if (id !== flip.owner) return false;
    if (flip.pointers.includes(pointer)) return true;
    if (flip.pointers.some((p) => pointer.endsWith(p) && p.length > 1)) return true;
    return flip.path !== null && path !== undefined && covers(path, flip.path);
  };
  if (read.changes.some((c) => hit(c.id, c.pointer, c.path))) return true;
  if (read.deleted.includes(flip.owner)) return true; // a row that says the whole layer is gone covers what stood in it
  if (read.added.some((a) => a.id === flip.owner)) return true; // a human's layer is one row, and a flip in it is in that row: its export stands in extra whole
  return read.items.some((i) => {
    if (i.at === undefined) return false;
    if (i.code === 'HUMAN_COMP_ADDED' && i.at === flip.owner) return true; // and so is a human's comp
    const at = i.at.split(' ');
    const path = (i.data as { path?: string[] } | undefined)?.path;
    return hit(at[0] as string, at.slice(1).join(' '), path);
  });
}

export interface BlindResult {
  flips: number;
  exempt: number;
  accounted: number;
  threw: { where: string; field: string; error: string }[];
  misses: { where: string; field: string; owner: string | null }[];
  byField: Map<string, { flips: number; misses: number }>;
}

/** One entry: every nth flip after `offset`, or those `take` takes, each read through the ingest. `exempt` says why a flip owes no account, or undefined. */
export function runBlind(entry: CorpusEntry, rules: Rules, exempt: (f: Flip) => string | undefined, stride = 1, offset = 0, take?: (f: Flip) => boolean): BlindResult {
  const doc = entry.export;
  const records = entry.records;
  const opts = { ...(records !== undefined ? { records } : {}), ...(entry.solved !== undefined ? { solved: entry.solved } : {}) };
  // who is who is identity's question, which identity.test.ts and the fuzz hold against what they did: here it only says whose row a flip is owed on
  const before = ingestExport(entry.snapshot.doc, entry.expected, doc, entry.gradients, opts);
  const idOf = new Map(Object.entries(before.identity.ids.layers).map(([id, layerId]) => [layerId, id]));
  const compOf = new Map(Object.entries(before.identity.ids.comps).map(([id, itemId]) => [itemId, id]));
  const added = new Set(before.added.map((a) => a.id));
  const ownerOf = (l: ExportLayer): { id: string; mine: boolean } => {
    const id = idOf.get(l.identity.layerId) ?? l.identity.token.slice(4);
    return { id, mine: added.has(id) };
  };
  const compId = (c: ExportComp): string => (c.itemId !== undefined ? compOf.get(c.itemId) : undefined) ?? c.id;
  const flips = flipsOf(doc, rules, ownerOf, compId);
  const res: BlindResult = { flips: 0, exempt: 0, accounted: 0, threw: [], misses: [], byField: new Map() };
  flips.forEach((flip, n) => {
    if (take !== undefined ? !take(flip) : n % stride !== offset % stride) return;
    const row = res.byField.get(flip.field) ?? { flips: 0, misses: 0 };
    res.byField.set(flip.field, row);
    row.flips++;
    res.flips++;
    if (exempt(flip) !== undefined) {
      res.exempt++;
      return;
    }
    // a leaf a row already covers is a leaf the human moved, and a flip of it may put it back, which rightly reads nothing
    if (accounted(before, flip)) {
      res.accounted++;
      return;
    }
    flip.apply();
    try {
      if (accounted(ingestExport(entry.snapshot.doc, entry.expected, doc, entry.gradients, opts), flip)) res.accounted++;
      else {
        row.misses++;
        res.misses.push({ where: flip.where, field: flip.field, owner: flip.owner });
      }
    } catch (err) {
      row.misses++;
      res.threw.push({ where: flip.where, field: flip.field, error: (err as Error).message });
    } finally {
      flip.undo();
    }
  });
  return res;
}
