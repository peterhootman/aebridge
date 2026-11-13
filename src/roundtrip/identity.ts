// Who is who in an export (P3-34, replacing the order of P3-28). The exporter decides nothing and writes nothing: it sends every layer with its Layer.id, its
// comment and its aeb marker, every comp with its CompItem.id, and the list of every comp in the project. Node decides here, in this order.
//
// The record first. Layer.id and CompItem.id are exact inside the project the build ran in: never reused, new on a cut and paste, a precompose or a copy (p52).
// A project import renumbers every one and keeps comments and markers verbatim, so an id on record can sit on another layer or on nothing. The record (run.json's
// map, carried forward in an update's snapshot) fits unless as many hits or more name a different token of the build, comment and marker agreeing, as name their own,
// one of them at least (a tie is dropped, P3-70), or no comp on it is in the project while the build's tokens are held, or one Layer.id stands on two layers, which no
// project does. One that does not fit is dropped with IDENTITY_IDS_RENUMBERED, and the read goes as it does with no run.
//
// Comps. With a record, by CompItem.id, whatever a comment says. A recorded id the project list still holds and the walk did not reach is COMP_NOT_WALKED, and its
// layers are not compared. With no record for a comp, its holders go by the expected name, then the oldest, with a row on anything but one holder with the name.
//
// Layers. A Layer.id on record is that layer, whatever its comment says. For a token with no hit, a holder is a layer whose aeb marker says the token, or with no
// marker a layer whose comment holds it: a comment quotes and a marker does not. A holder not reachable from the home comp is not the layer, one holder as much as
// many: a backup's copy of a deleted layer is a copy, and the layer reads deleted. With a record, a holder of another kind is no such layer, and an original that
// stayed in its comp kept its id, so of those in reach one in the home comp is a copy whenever one stands outside it. Then a name kept, then the fewest leaves differing
// from the ancestor, then the older id, so one export reads one way. Where that was a choice, or the one holder of a recorded token stands in the home comp under another
// name, or the home comp is gone, IDENTITY_LOW_CONFIDENCE says so. A token with no holder and a record takes the one unclaimed layer in reach with its name and source kind, no token and
// no marker, with that row. A layer the last merge disabled (P3-16) is its Layer.id on record, or with none its oldest holder, since a copy takes a higher id (p52), with a row on
// a choice, and its other holders are copies.
//
// Everything the decision leaves over is a human's and takes an id derived from its AE id, which reads the same on every ingest of one export: a human layer
// is never in an ancestor (P3-2), so nothing needs its identity to persist in the project. What comes out is the export with one holder to each id and every
// reference in ids, which is all the overlay has to know about any of this.
import { aeCompId, aeLayerId, noteOf } from '../ir/ids.ts';
import type { ExportComp, ExportDoc, ExportLayer, ExportMarker, IdMap, PropertyGroup, RawProperty, ReportItem } from '../ir/types.ts';

export interface IdentityInput {
  expected: ExportDoc;
  actual: ExportDoc;
  records: IdMap | null; // null: no run was read, so nothing is on record
  kept: ReadonlySet<string>; // ids the last merge disabled: they stand in AE and in no ancestor, and are no human's
  /** How many leaves of a holder differ from what the build expected of that token, the name among them: the last rule, run only on a tie. */
  differing: (expected: Wanted, holder: ExportLayer, comp: ExportComp) => number;
}

export interface Identity {
  export: ExportDoc; // one holder to each id, every reference an id's
  ids: IdMap; // what AE holds each id under, which is what an op addresses
  copies: ReadonlyMap<string, string>; // a human layer or comp that held another's token, by its id: the token it copied
  held: ReadonlyMap<string, string>; // by id, the token on the comment, which is what a gradient stream is filed under
  items: ReportItem[];
  record: IdMap | null; // the record, where one was read and fits: what lets a missing layer or comp read as a deletion
  notWalked: ReadonlySet<string>; // comps of the build on record that stand in the project, which the walk did not reach
}

interface Holder {
  layer: ExportLayer;
  comp: ExportComp;
}

interface Wanted {
  comp: ExportComp;
  layer: ExportLayer;
}

const STAGE = 'ae';
const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);
const idOfToken = (token: string): string => (token.startsWith('aeb:') ? token.slice(4) : token);
const oldest = (list: readonly ExportComp[]): ExportComp | undefined => [...list].sort((x, y) => (x.itemId ?? 0) - (y.itemId ?? 0))[0];

function item(level: ReportItem['level'], code: string, message: string, at: string, data?: Record<string, unknown>): ReportItem {
  const out: ReportItem = { level, code, stage: STAGE, message, at };
  if (data !== undefined) out.data = data;
  return out;
}

/** What the aeb marker says this layer was. Every layer's marker carries its id; a bundle older than that says it of a Figma layer alone. */
function markerToken(l: ExportLayer): string | null {
  const leaf = l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty | undefined;
  const params = ((leaf?.value ?? []) as ExportMarker[]).find((m) => m.comment === 'aeb')?.params;
  if (params?.['id']) return `aeb:${params['id']}`;
  return params?.['nodeId'] ? `aeb:fig:${params['nodeId']}` : null;
}

/** The token a layer holds: its marker's, or with no marker its comment's. */
const tokenOf = (l: ExportLayer): string | null => markerToken(l) ?? (l.identity.token === '' ? null : l.identity.token);

/** The comps a comp reaches through precomp layers, itself included. */
function reachable(from: ExportComp, compOf: (ref: string) => ExportComp | undefined): Set<ExportComp> {
  const seen = new Set<ExportComp>();
  const stack = [from];
  while (stack.length) {
    const c = stack.pop() as ExportComp;
    if (seen.has(c)) continue;
    seen.add(c);
    for (const l of c.layers) {
      const next = l.source?.comp === undefined ? undefined : compOf(l.source.comp);
      if (next !== undefined) stack.push(next);
    }
  }
  return seen;
}

class Decide {
  readonly input: IdentityInput;
  readonly compId = new Map<ExportComp, string>();
  readonly homes = new Map<string, ExportComp>();
  readonly layerId = new Map<ExportLayer, string>();
  readonly copies = new Map<string, string>();
  readonly held = new Map<string, string>();
  readonly items: ReportItem[] = [];
  readonly byRef = new Map<string, ExportComp>();
  readonly notWalked = new Set<string>();
  readonly all: Holder[];
  readonly record: IdMap | null;

  constructor(input: IdentityInput) {
    this.input = input;
    for (const c of input.actual.comps) {
      if (c.itemId !== undefined) this.byRef.set(`comp:${c.itemId}`, c);
      if (c.id !== '' && !this.byRef.has(c.id)) this.byRef.set(c.id, c);
    }
    this.all = input.actual.comps.flatMap((comp) => comp.layers.map((layer) => ({ layer, comp })));
    this.record = input.records !== null && this.fits(input.records) ? input.records : null;
  }

  /** Whether the ids on record are this project's (P3-34). */
  fits(record: IdMap): boolean {
    const { expected, actual } = this.input;
    const built = new Set(expected.comps.flatMap((c) => c.layers.map((l) => l.identity.token)));
    const byLayerId = new Map<number, ExportLayer[]>();
    for (const { layer } of this.all) byLayerId.set(layer.identity.layerId, [...(byLayerId.get(layer.identity.layerId) ?? []), layer]);
    const twice = [...byLayerId.values()].filter((l) => l.length > 1).length;
    let own = 0;
    let other = 0;
    for (const [id, layerId] of Object.entries(record.layers)) {
      const hit = byLayerId.get(layerId)?.[0];
      if (hit === undefined) continue;
      const comment = hit.identity.token, marker = markerToken(hit);
      if (comment === `aeb:${id}` || marker === `aeb:${id}`) own++;
      else if (built.has(comment) && (marker === null || marker === comment)) other++;
    }
    const wantedComps = new Set(expected.comps.map((c) => c.id));
    for (const [id, itemId] of Object.entries(record.comps)) {
      const hit = actual.comps.find((c) => c.itemId === itemId);
      if (hit?.id === id) own++;
      else if (hit !== undefined && wantedComps.has(hit.id)) other++;
    }
    const listed = new Set((actual.projectComps ?? actual.comps).map((c) => c.itemId));
    const onRecord = Object.values(record.comps);
    const noComp = onRecord.length > 0 && !onRecord.some((id) => listed.has(id)) && this.all.some((h) => built.has(tokenOf(h.layer) ?? ''));
    const why = twice > 0 ? `${twice} Layer.id(s) stand on two layers, which no project holds` : other > 0 && other >= own ? `${other} of its Layer.ids stand on a layer of another token of this build, against ${own} on their own` : noComp ? 'no comp on it is in the project, and the tokens of this build are' : null;
    if (why === null) return true;
    this.items.push(item('warn', 'IDENTITY_IDS_RENUMBERED', `the ids on record are not this project's: ${why}. A project import renumbers every id and keeps comments and markers (p52), so the record is dropped: holders join by marker and comment, and nothing missing is called a deletion, comp or layer`, 'project', { own, other, twice }));
    return false;
  }

  comps(): void {
    const { expected, actual } = this.input;
    const taken = new Set<ExportComp>();
    const assign = (c: ExportComp, id: string): void => {
      taken.add(c);
      this.compId.set(c, id);
      this.homes.set(id, c);
    };
    const unrecorded: ExportComp[] = [];
    // a comp keeps its CompItem.id for life, so a record goes first, whatever holds the comment now, and no guess can take a comp it names
    for (const ec of expected.comps) {
      const rec = this.record?.comps[ec.id];
      const owner = rec === undefined ? undefined : actual.comps.find((c) => c.itemId === rec);
      if (rec === undefined) unrecorded.push(ec);
      else if (owner !== undefined) assign(owner, ec.id);
      else {
        const stands = actual.projectComps?.find((c) => c.itemId === rec);
        if (stands === undefined) continue;
        this.notWalked.add(ec.id);
        this.items.push(item('warn', 'COMP_NOT_WALKED', `comp "${stands.name}", CompItem.id ${rec}, is ${ec.id}: it stands in the project and the export did not reach it, since its aeb marker holds no such build, or is gone with the token on its comment, and no comp of the build shows it. Its ${ec.layers.length} layer(s) are not compared and nothing reads as deleted. To restore it put aeb:${ec.id} back in its comment and run the exporter again`, ec.id, { itemId: rec }));
      }
    }
    for (const ec of unrecorded) {
      const free = actual.comps.filter((c) => !taken.has(c));
      const holders = free.filter((c) => c.id === ec.id);
      const named = [...holders, ...free.filter((c) => c.id === '')].filter((c) => c.name === ec.name);
      const owner = oldest(named.length > 0 ? named : holders);
      if (owner === undefined) continue;
      if (named.length !== 1 || !holders.includes(owner)) this.items.push(item('warn', 'IDENTITY_LOW_CONFIDENCE', `comp ${ec.id} has ${holders.length} holder(s) and no CompItem.id on record names one, so "${owner.name}"${owner.itemId !== undefined ? `, CompItem.id ${owner.itemId},` : ''} is read as it, ${named.length === 1 ? 'the one that kept the name, and it lost the token' : named.length > 1 ? 'the oldest with the name' : 'the oldest'}, and any other as a copy`, ec.id, { token: `aeb:${ec.id}`, holders: holders.map((c) => c.itemId) }));
      assign(owner, ec.id);
    }
    const wanted = new Set(expected.comps.map((c) => c.id));
    for (const c of actual.comps) {
      if (this.compId.has(c)) continue;
      const id = c.itemId !== undefined ? aeCompId(c.itemId) : c.id;
      this.compId.set(c, id);
      if (wanted.has(c.id)) this.copies.set(id, c.id);
    }
  }

  /** The comp a reference in this export names, which a comp's own id does only where one comp holds it. */
  compOf = (ref: string): ExportComp | undefined => this.byRef.get(ref);

  /** Who holds a token with no hit, in the ruling's order, with a row where it was a guess. null: none of them is the layer. */
  choose(w: Wanted, list: Holder[]): Holder | null {
    const token = w.layer.identity.token;
    const id = idOfToken(token);
    const recorded = this.record?.layers[id];
    const home = this.homes.get(w.comp.id);
    if (this.notWalked.has(w.comp.id)) return null;
    let pool = recorded === undefined ? list : list.filter((h) => w.layer.source === undefined || h.layer.source?.kind === w.layer.source.kind);
    if (home !== undefined) {
      const near = reachable(home, this.compOf);
      pool = pool.filter((h) => near.has(h.comp));
      if (recorded !== undefined && pool.some((h) => h.comp !== home)) pool = pool.filter((h) => h.comp !== home);
    }
    if (pool.length === 0) return null;
    const name = w.layer.identity.name;
    // AE numbers a copy's own name (p52), and a child precomposed away from its parent reads two leaves off where a copy reads one, so a name kept goes before the count
    const named = pool.filter((h) => h.layer.identity.name === name);
    // one holder is that layer, unless it stands where the original kept its id and lost the name, which is a copy of a layer that went (p52)
    const sure = list.length === 1 && home !== undefined && (recorded === undefined || named.length === 1 || (pool[0] as Holder).comp !== home);
    if (sure) return pool[0] as Holder;
    const last = named.length > 0 ? named : pool;
    const ranked = last.map((h) => ({ h, rank: last.length > 1 ? this.input.differing(w, h.layer, h.comp) : 0 })).sort((x, y) => x.rank - y.rank || x.h.layer.identity.layerId - y.h.layer.identity.layerId);
    const chosen = (ranked[0] as (typeof ranked)[number]).h;
    const said = recorded === undefined ? 'no Layer.id on record' : `the Layer.id on record, ${recorded}, is on none of them`;
    const rule = home === undefined ? `its comp ${w.comp.id} being gone` : pool.length === 1 ? (named.length === 1 ? 'the only holder in reach' : 'the only holder in reach, which lost the name') : named.length === 1 ? 'the only holder that kept the name' : 'the holder with the fewest leaves differing from the ancestor';
    this.items.push(item('warn', 'IDENTITY_LOW_CONFIDENCE', `"${name}": ${token} has ${list.length} holder(s) and ${said}, so Layer.id ${chosen.layer.identity.layerId} in comp "${chosen.comp.name}" is read as it, as ${rule}, and any other as a human copy`, id, { token, chosen: chosen.layer.identity.layerId, holders: list.map((h) => h.layer.identity.layerId) }));
    return chosen;
  }

  /** A token with no holder: the one layer that lost both, by what is left of it. */
  unclaimed(w: Wanted, taken: ReadonlySet<ExportLayer>): Holder | null {
    const id = idOfToken(w.layer.identity.token);
    const home = this.homes.get(w.comp.id);
    if (home === undefined || this.record?.layers[id] === undefined) return null;
    const near = reachable(home, this.compOf);
    const named = this.all.filter((h) => !taken.has(h.layer) && h.layer.identity.token === '' && markerToken(h.layer) === null && near.has(h.comp) && h.layer.identity.name === w.layer.identity.name && h.layer.source?.kind === w.layer.source?.kind);
    if (named.length !== 1) return null;
    const hit = named[0] as Holder;
    this.items.push(item('warn', 'IDENTITY_LOW_CONFIDENCE', `"${w.layer.identity.name}": ${w.layer.identity.token} is on no layer and the Layer.id on record, ${this.record?.layers[id]}, is gone, so Layer.id ${hit.layer.identity.layerId} in comp "${hit.comp.name}", the one layer in reach with its name and kind and neither token nor marker, is read as it`, id, { token: w.layer.identity.token, chosen: hit.layer.identity.layerId }));
    return hit;
  }

  /**
   * A layer the last merge disabled (P3-16), which stands in AE and in no ancestor: decided as a token of the build is, since a human may copy it too. Its Layer.id on record is that
   * layer, whatever its comment says; with none, of the layers that hold its token, the oldest, since AE never reuses a Layer.id and a copy takes a higher one, above its original in
   * the stack (p52), with a row where that was a choice.
   */
  keptHolder(id: string, taken: ReadonlySet<ExportLayer>, byLayerId: ReadonlyMap<number, Holder>): Holder | null {
    const token = `aeb:${id}`;
    const recorded = this.record?.layers[id];
    const onRecord = recorded === undefined ? undefined : byLayerId.get(recorded);
    if (onRecord !== undefined && !taken.has(onRecord.layer)) return onRecord;
    const holders = this.all.filter((h) => !taken.has(h.layer) && tokenOf(h.layer) === token).sort((x, y) => x.layer.identity.layerId - y.layer.identity.layerId);
    const chosen = holders[0];
    if (chosen === undefined) return null;
    if (holders.length > 1) {
      const said = recorded === undefined ? 'no Layer.id on record' : `the Layer.id on record, ${recorded}, is on none of them`;
      this.items.push(item('warn', 'IDENTITY_LOW_CONFIDENCE', `"${chosen.layer.identity.name}": ${token}, a layer the last merge disabled, has ${holders.length} holders and ${said}, so Layer.id ${chosen.layer.identity.layerId} in comp "${chosen.comp.name}" is read as it, the oldest, since a copy takes a higher Layer.id (p52), and any other as a human copy`, id, { token, chosen: chosen.layer.identity.layerId, holders: holders.map((h) => h.layer.identity.layerId) }));
    }
    return chosen;
  }

  layers(): void {
    const { expected, kept } = this.input;
    const byLayerId = new Map(this.all.map((h) => [h.layer.identity.layerId, h]));
    const wanted = expected.comps.flatMap((comp) => comp.layers.map((layer) => ({ comp, layer })));
    const taken = new Set<ExportLayer>();
    const decided = new Set<string>();
    const assign = (token: string, h: Holder): void => {
      taken.add(h.layer);
      decided.add(idOfToken(token));
      this.layerId.set(h.layer, idOfToken(token));
    };
    // a Layer.id on a record that fits is the one sure thing there is, so it goes first and nothing below can take that layer
    for (const { layer } of wanted) {
      const rec = this.record?.layers[idOfToken(layer.identity.token)];
      const hit = rec === undefined ? undefined : byLayerId.get(rec);
      if (hit !== undefined && !taken.has(hit.layer)) assign(layer.identity.token, hit);
    }
    const byToken = new Map<string, Holder[]>();
    for (const h of this.all) {
      const token = tokenOf(h.layer);
      if (token !== null && !taken.has(h.layer)) byToken.set(token, [...(byToken.get(token) ?? []), h]);
    }
    const lost: Wanted[] = [];
    for (const w of wanted) {
      const token = w.layer.identity.token;
      if (decided.has(idOfToken(token))) continue;
      const list = byToken.get(token);
      const hit = list === undefined ? null : this.choose(w, list);
      if (hit === null) lost.push(w);
      else assign(token, hit);
    }
    for (const w of lost) {
      const hit = this.unclaimed(w, taken);
      if (hit !== null) assign(w.layer.identity.token, hit);
    }
    for (const id of [...kept].sort()) {
      if (decided.has(id)) continue;
      const hit = this.keptHolder(id, taken, byLayerId);
      if (hit !== null) assign(`aeb:${id}`, hit);
    }
    // a holder of a token of the build, or of a layer the last merge disabled, that is not that layer is a human's copy of it
    const known = new Set([...wanted.map((w) => w.layer.identity.token), ...[...kept].map((id) => `aeb:${id}`)]);
    for (const { layer, comp } of this.all) {
      if (taken.has(layer)) continue;
      const token = tokenOf(layer);
      const id = aeLayerId(layer.identity.layerId);
      this.layerId.set(layer, id);
      if (token === null) continue;
      if (known.has(token)) this.copies.set(id, token);
      else this.items.push(item('warn', 'IDENTITY_LOW_CONFIDENCE', `"${layer.identity.name}" in comp "${comp.name}" carries ${token}, which no layer of the ancestor holds: another project's paste, or a layer of an earlier build. It is read as a human's`, id, { token }));
    }
  }

  /** A reference of a raw layer in an id's token: within its comp, where a token names one layer, or by Layer.id. */
  referTo(ref: string, inComp: ExportComp): string | null {
    const m = /^layer:(\d+)$/.exec(ref);
    const target = m !== null ? inComp.layers.find((l) => l.identity.layerId === Number(m[1])) : inComp.layers.find((l) => l.identity.token === ref);
    const id = target === undefined ? undefined : this.layerId.get(target);
    return id === undefined ? (m !== null ? null : ref) : `aeb:${id}`;
  }

  props(g: PropertyGroup, comp: ExportComp): PropertyGroup {
    return {
      ...g,
      children: g.children.map((c) => {
        if (isGroup(c)) return this.props(c, comp);
        if (c.type !== 'LayerIndex') return c;
        const point = (v: unknown): unknown => (typeof v === 'string' ? this.referTo(v, comp) : v);
        const out: RawProperty = { ...c };
        if (c.value !== undefined) out.value = point(c.value);
        if (c.keys !== undefined) out.keys = c.keys.map((k) => ({ ...k, v: point(k.v) }));
        return out;
      }),
    };
  }

  layer(l: ExportLayer, comp: ExportComp): ExportLayer {
    const id = this.layerId.get(l) as string;
    if (l.identity.token !== '') this.held.set(id, l.identity.token);
    const out: ExportLayer = {
      ...l,
      identity: { token: `aeb:${id}`, layerId: l.identity.layerId, name: l.identity.name, comment: noteOf(l.identity.comment) },
      flags: {
        ...l.flags,
        parent: l.flags.parent === null ? null : this.referTo(l.flags.parent, comp),
        matte: l.flags.matte === null ? null : { ...l.flags.matte, source: this.referTo(l.flags.matte.source, comp) ?? l.flags.matte.source },
      },
      props: this.props(l.props, comp),
    };
    if (l.source?.comp !== undefined) {
      const target = this.compOf(l.source.comp);
      out.source = { ...l.source, comp: target === undefined ? l.source.comp : (this.compId.get(target) as string) };
    }
    return out;
  }

  run(): Identity {
    this.comps();
    this.layers();
    const { actual } = this.input;
    const comps = actual.comps.map((c) => {
      const out: ExportComp = { ...c, id: this.compId.get(c) as string, layers: c.layers.map((l) => this.layer(l, c)) };
      if (c.comment !== undefined) out.comment = noteOf(c.comment);
      return out;
    });
    const roots = actual.roots?.map((r) => {
      const target = this.compOf(r);
      return target === undefined ? r : (this.compId.get(target) as string);
    });
    const ids: IdMap = { layers: {}, comps: {} };
    for (const [l, id] of this.layerId) ids.layers[id] = l.identity.layerId;
    for (const [c, id] of this.compId) if (c.itemId !== undefined) ids.comps[id] = c.itemId;
    return { export: { ...actual, comps, ...(roots !== undefined ? { roots } : {}) }, ids, copies: this.copies, held: this.held, items: this.items, record: this.record, notWalked: this.notWalked };
  }
}

export function decideIdentity(input: IdentityInput): Identity {
  return new Decide(input).run();
}
