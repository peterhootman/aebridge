// What notHeld is for (P3-30, P3-41): AE holds a human's value there that the document cannot say, so Claude's next value must never be written over it with no row. The
// exempt audit (attack-2) found a row filed under the leaf's AE match path where the IR does have a field, so the merge, which looks a row up by the document's pointer,
// never found it: 709 of 1,838 such rows let next through. This runs every move of every kind the second read leaves a row for, on every corpus entry (the kitchen whole,
// the rest at a stride, as mutation.test.ts does), and for each row the read leaves builds a next that changes that very field and merges it. The pointer next changes comes
// from typed-map, never from the overlay: a match path through fromMatchPath, a raw effect's or a raw style's param by its matchName, and only where the layer holds that field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromMatchPath, plainPointer, qualifyPointer, TypedMapError } from '../../src/ae/typed-map.ts';
import type { AeirProject, Layer, MergeChange } from '../../src/ir/types.ts';
import { merge, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { corpus } from './corpus.ts';
import { mutateEntry, type Tallies } from './mutate.ts';
import { NOT_HELD } from './mutation-rules.ts';

const STRIDE = 1;
const KINDS = new Set([...NOT_HELD].map((cause) => cause.slice(0, cause.indexOf(': '))));

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Next's change to one value: another number, the other flag, another blend, a key moved, whatever the value is. */
function perturb(v: unknown, key: string): unknown {
  if (v === undefined) return key === 'blend' ? 'MULTIPLY' : key === 'enabled' ? false : key === 'name' ? 'Renamed by next' : 7;
  if (typeof v === 'number') return v + 7;
  if (typeof v === 'boolean') return !v;
  if (typeof v === 'string') return key === 'blend' ? (v === 'MULTIPLY' ? 'SCREEN' : 'MULTIPLY') : `${v} next`;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? (x > 0.5 ? x - 0.3 : x + 0.3) : x));
  if (isObj(v)) {
    if (v['separated'] === true) return { ...v, x: perturb(v['x'], 'x') };
    if (Array.isArray(v['keys'])) {
      const keys = structuredClone(v['keys']) as { v: unknown }[];
      if (keys[0] !== undefined) keys[0].v = perturb(keys[0].v, key);
      return { ...v, keys };
    }
    if ('k' in v) return { ...v, k: perturb(v['k'], key) };
    if (typeof v['text'] === 'string') return { ...v, text: `${v['text'] as string} (next)` };
    for (const [f, x] of Object.entries(v)) if (typeof x === 'number') return { ...v, [f]: x + 7 };
  }
  return v;
}

/** The value a pointer names in a layer, and what holds it, or nothing where a segment does not stand. A style goes by its list index. */
function holderOf(layer: Layer, pointer: string): { holder: Obj; key: string } | null {
  const segs = pointer.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = layer;
  for (const s of segs.slice(0, -1)) {
    cur = Array.isArray(cur) ? cur[Number(s)] : isObj(cur) ? cur[s] : undefined;
    if (cur === null || typeof cur !== 'object') return null;
  }
  return { holder: cur as Obj, key: segs.at(-1) as string };
}

/** The field a row names on the layer, by typed-map: a document pointer as it stands, or a match path the IR has a field for on this very layer. */
function fieldOf(layer: Layer, pointer: string, path: string[] | undefined): string | null {
  if (pointer.startsWith('/')) return pointer;
  const segs = path ?? pointer.split('/');
  if (segs[0] === 'ADBE Effect Parade' && segs.length === 3) {
    const n = Number(/:(\d+)$/.exec(segs[1] ?? '')?.[1] ?? 0) - 1;
    const fx = layer.effects[n];
    if (fx?.kind === 'raw') {
      const j = fx.params.findIndex((p) => p.matchName === segs[2]);
      if (j >= 0) return `/effects/${n}/params/${j}/value`;
    }
  }
  if (segs[0] === 'ADBE Layer Styles' && segs.length === 3) {
    for (let i = 0; i < layer.styles.length; i++) {
      const style = layer.styles[i];
      const j = style?.kind === 'raw' && style.group === segs[1] ? style.params.findIndex((p) => p.matchName === segs[2]) : -1;
      if (j >= 0) return `/styles/${i}/params/${j}/value`;
    }
  }
  let q: string;
  try {
    q = fromMatchPath(segs);
  } catch (err) {
    if (err instanceof TypedMapError) return null;
    throw err;
  }
  const plain = plainPointer(q);
  try {
    if (qualifyPointer(layer as never, plain) !== q) return null; // a field of another kind than this layer's: an Index Start on a percent selector
  } catch (err) {
    if (err instanceof TypedMapError) return null;
    throw err;
  }
  const pointer2 = plain.replace(/^\/styles\/([A-Za-z]+)/, (whole, kind: string) => {
    const at = layer.styles.findIndex((s) => s.kind === kind);
    return at < 0 ? whole : `/styles/${at}`;
  });
  return holderOf(layer, pointer2) === null ? null : pointer2;
}

/** A static text document's members, on a layer of a document. */
function textDoc(doc: AeirProject, id: string): Obj | undefined {
  const track = (doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as { doc?: unknown } | undefined)?.doc;
  return isObj(track) && isObj(track['k']) ? track['k'] : undefined;
}

const verdicts = new Map<string, Map<string, number>>();
const examples = new Map<string, string>();
const say = (kind: string, verdict: string, example: string): void => {
  const by = verdicts.get(kind) ?? new Map<string, number>();
  verdicts.set(kind, by);
  by.set(verdict, (by.get(verdict) ?? 0) + 1);
  if (!examples.has(`${kind} ${verdict}`)) examples.set(`${kind} ${verdict}`, example);
};

function probe(read: ReadExportResult, ancestor: AeirProject, kind: string): void {
  const source = read.doc.meta.source;
  for (const row of source.kind === 'ae' ? (source.notHeld ?? []) : []) {
    const next = structuredClone(ancestor);
    const layer = next.comps.flatMap((c) => c.layers).find((l) => l.id === row.id);
    if (layer === undefined) {
      say(kind, 'a layer no ancestor holds', `${row.id} ${row.pointer}`);
      continue;
    }
    const path = (read.items.find((i) => i.code === 'HUMAN_NOT_TYPED' && i.at === `${row.id} ${row.pointer}`)?.data as { path?: string[] } | undefined)?.path;
    const pointer = fieldOf(layer, row.pointer, path);
    if (pointer === null) {
      say(kind, 'no field: the IR cannot hold it, so next cannot change it', `${row.id} ${row.pointer}`);
      continue;
    }
    // a row on a match path the IR has a field for is what the merge cannot find: it is said, and next is merged over it all the same
    if (!row.pointer.startsWith('/')) say(kind, 'a match path where the IR has a field', `${row.id} ${row.pointer} -> ${pointer}`);
    // and a document pointer must be the field of the leaf AE changed, not one of another kind: an Index Start is no Percent Start, and locking that would block next for nothing
    else if (path !== undefined && path[0] !== 'ADBE Transform Group' && fieldOf(layer, path.join('/'), path) !== row.pointer && fieldOf(layer, path.join('/'), path) !== null) say(kind, 'a document pointer that is not the leaf\'s field', `${row.id} ${row.pointer} for ${path.join('/')}`);
    else if (path !== undefined && row.pointer.startsWith('/') && kind === 'unwritten leaf' && fieldOf(layer, path.join('/'), path) === null) say(kind, 'a document pointer for a leaf the IR has no field for', `${row.id} ${row.pointer} for ${path.join('/')}`);
    const at = holderOf(layer, pointer);
    if (at === null) {
      say(kind, 'a field the ancestor does not hold', `${row.id} ${pointer}`);
      continue;
    }
    at.holder[at.key] = perturb(at.holder[at.key], at.key);
    const m = merge(ancestor, read.doc, next);
    const full = `${row.id}${pointer}`;
    const hits = Object.entries((m.doc.merge?.changed ?? {}) as Record<string, MergeChange>).filter(([k]) => k === full || k.startsWith(`${full}/`) || full.startsWith(`${k}/`));
    const rows = m.items.filter((i) => i.at !== undefined && (i.at === full || i.at.startsWith(`${full}/`) || full.startsWith(`${i.at}/`)) && i.level !== 'info');
    const tag = `${full}: ${JSON.stringify(hits.map(([k, c]) => [k.slice(row.id.length), c.result, c.ae, c.next]))} ${JSON.stringify(rows.map((i) => `${i.level} ${i.code}`))}`;
    const kept = m.items.find((i) => i.code === 'HUMAN_MEMBERS_KEPT' && i.at === full);
    const asked = Object.keys(textDoc(next, row.id) ?? {}).filter((f) => JSON.stringify(textDoc(next, row.id)?.[f]) !== JSON.stringify(textDoc(ancestor, row.id)?.[f]));
    if (kept !== undefined && row.members !== undefined && asked.length > 0 && asked.every((f) => !(row.members as string[]).includes(f)) && asked.every((f) => JSON.stringify(textDoc(m.doc, row.id)?.[f]) === JSON.stringify(textDoc(next, row.id)?.[f])) && Object.keys(textDoc(read.doc, row.id) ?? {}).every((f) => asked.includes(f) || JSON.stringify(textDoc(m.doc, row.id)?.[f]) === JSON.stringify(textDoc(read.doc, row.id)?.[f]))) say(kind, `next's own members land, the human's ${row.members.join(', ')} stay in AE`, tag);
    else if (hits.some(([, c]) => c.result === 'next' || c.result === 'perKey') && !rows.some((i) => i.level === 'conflict')) say(kind, 'OVERWRITE: next written over the human with no row', tag);
    else if (hits.length === 0) say(kind, 'next changed nothing the merge reads', tag);
    else if (!hits.some(([, c]) => c.ae)) say(kind, 'merge.changed says AE did not change it', tag); // what update verify's human and attribution tiers read (section 4)
    else if (rows.some((i) => i.level === 'conflict')) say(kind, 'a conflict, AE kept', tag);
    else if (rows.some((i) => i.code === 'UPDATE_NO_OP')) say(kind, 'no op, AE kept', tag);
    else say(kind, 'AE kept, no row', tag);
  }
}

const tallies: Tallies = new Map();
const second: Record<string, number> = {};
const strata = new Map<string, number>();
for (const e of corpus()) mutateEntry(e, tallies, { second, covered: new Set(), strata, stride: STRIDE, only: (k) => KINDS.has(k), afterRead: probe });
const all = (verdict: string): string[] => [...verdicts].filter(([, by]) => (by.get(verdict) ?? 0) > 0).map(([kind, by]) => `${kind}: ${by.get(verdict)} (${examples.get(`${kind} ${verdict}`)})`);

test('a next over every field a notHeld row names never overwrites the human with no row, and merge.changed says the human changed it', () => {
  assert.deepEqual(all('OVERWRITE: next written over the human with no row'), []);
  assert.deepEqual(all('merge.changed says AE did not change it'), []);
});

test('every notHeld row names the document\'s pointer where the IR has a field (P3-41)', () => {
  assert.deepEqual(all('a match path where the IR has a field'), []);
  assert.deepEqual(all('a document pointer that is not the leaf\'s field'), []);
  assert.deepEqual(all('a document pointer for a leaf the IR has no field for'), []);
  assert.deepEqual(all('a layer no ancestor holds'), []);
});

test('every kind the second read leaves a row for ran here, and next met the merge on the fields it names', () => {
  assert.deepEqual([...KINDS].filter((k) => !verdicts.has(k)), [], 'a kind with no row: its moves went, or its rows did');
  const met = [...verdicts.values()].reduce((n, by) => n + (by.get('a conflict, AE kept') ?? 0) + (by.get('no op, AE kept') ?? 0), 0);
  assert.ok(met > 3000, `${met} merges kept AE over a next that changed the field`);
  // heldInAe medium (attack-2): a lock on a text document covers what its row names, so Claude's next copy change is no conflict over a human's Auto Leading or box
  const through = [...verdicts].filter(([, by]) => [...by.keys()].some((v) => v.startsWith('next\'s own members land'))).map(([kind]) => kind).sort();
  assert.deepEqual(through, ['static auto leading', 'static box autoFit', 'static box autoFit HEIGHT_BASELINE', 'static box autoFit HEIGHT_PRECISE_BOUNDS', 'static box size', 'static box vAlign BOTTOM', 'static box vAlign CENTER', 'static box width']);
  assert.ok((verdicts.get('unwritten leaf')?.get('a conflict, AE kept') ?? 0) > 100, 'the family the audit found: a leaf no build wrote, which the IR has a field for');
});
