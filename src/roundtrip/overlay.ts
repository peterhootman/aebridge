// readExport (P3-4): an export written over a copy of the ancestor, not a document read from the export. identity.ts first decides who is who (P3-28). The
// export is then joined to expected.export.json by id and path, compared in AE units through tolerance.ts, and only what differs is written, in IR units,
// through inverse.ts. A leaf that did not move keeps the ancestor's representation exactly, handles, `authored`, `baked` and `unbaked`
// included, because AE returns none of those. A changed one loses all three, and a keyed track gets owner 'human', since `aeb motion bake` after
// `unbake` would otherwise erase a human nudge.
//
// The join is doc-wide, not per comp (P3-7): a layer that moved comp through a precompose is that layer, in its new comp. A layer's times are
// read on its own terms (P3-10): a layer slid in AE is one change to startTime, and its keys and markers go with it unchanged. A layer counts as
// deleted only when its comp was walked, or the export went looking by marker and the comp was not there (P3-8), with a record that fits to say it was
// ever built (P3-34), and one a run failed to build was never in AE.
//
// Detection is exact, and typing may be lossy with a row (P3-29): the merge needs to know which leaves the human changed and the live path, and AE keeps
// the human's value whatever the IR holds, because an op writes only where next won. So every field the exporter sends is compared, an absent one held
// to AE's default, and a change the schema has no place for goes to `extra` with HUMAN_NOT_TYPED, and is never written to a field that refuses it.
import { createHash } from 'node:crypto';
import { EXPORT_DEFAULTS } from '../ae/export-defaults.ts';
import { lookup, type MatchRow } from '../ae/matchnames.ts';
import type { PaintStops } from '../ae/rifx.ts';
import { flipKeys, keysReversed, pointSpeedTrip, trackSpeedUnit } from '../ae/track-info.ts';
import { fromMatchPath, plainPointer, parsePointer, qualifyPointer, STYLE_GROUP, TypedMapError } from '../ae/typed-map.ts';
import { scaleFor, targetMeasured } from '../build/expected.ts';
import { boxAnchorX, valueScale } from '../build/leaves.ts';
import type { AeirProject, Comp, ExportComp, ExportDoc, ExportLayer, ExportMarker, FontRef, GradientStops, IdMap, Keyframe, Layer, LayerStyle, Marker, Mask, PropertyGroup, RawProperty, ReportItem, ShapeItem, SourceInfo, TextDocument } from '../ir/types.ts';
import { inCompOrder } from '../motion/check.ts';
import { derivedId } from '../plan/util.ts';
import { walkTracks } from '../shared/compile.ts';
import { rawTypeInfo } from '../shared/kinds.ts';
import { align } from './align.ts';
import { decideIdentity, type Identity } from './identity.ts';
import { fromNative, keysFromNative, scaleSpeeds, textFromNative, toFrames, type InverseContext } from './inverse.ts';
import { atDefault, FROM_EXPORT, keysThatDiffer, type KeyPlace, type Reading, runsUnread, sameBackground, sameNumber, sameStops, sameValue, textDiff, timeRule, wholeFrames } from './tolerance.ts';

export interface OverlayChange {
  id: string; // the layer's or comp's id
  pointer: string; // relative to it: an IR pointer, or the matchName path where the IR has none
  path: string[]; // the live AE path as exported (P3-9); empty for what is no property
  kind: 'leaf' | 'keys' | 'flag' | 'identity' | 'group' | 'comp' | 'stack' | 'untyped' | 'item-added' | 'item-removed' | 'stops';
  keys?: number[]; // the ordinals that moved, in the comp's order
  members?: string[]; // a static text document's members that differ, by the export's names: all a notHeld row there locks (P3-41)
}

export interface OverlayUncompared {
  id: string;
  pointer: string;
  reason: string;
  warn?: boolean; // a thing that held a value no read could reach, where the rest say nothing was there to read (P3-40)
}

export interface OverlayCounts {
  layers: number; // joined to a layer the ancestor holds
  leaves: number; // leaves compared
  keys: number; // keys compared
  defaults: number; // leaves no build wrote, read at AE's default
  notTyped: number; // leaves or items the IR has no field for
  filtered: number; // what the exporter's filters left out, by its own count
}

export interface ReadExportResult {
  doc: AeirProject;
  changes: OverlayChange[];
  added: { id: string; comp: string; copyOf?: string }[]; // layers nothing in the ancestor holds
  deleted: string[]; // ids in a walked comp and nowhere in the export
  moved: { id: string; from: string; to: string }[];
  missingRoots: string[]; // comps of the expected export a walk from the active comp did not start from or reach, which say nothing (P3-8)
  uncompared: OverlayUncompared[];
  counts: OverlayCounts;
  items: ReportItem[];
  identity: Identity; // who is who, which the second read leans on
}

export interface ReadExportOptions {
  failed?: ReadonlySet<string>; // tokens the run could not build (run.json): the snapshot lists them, AE never had them
  kept?: ReadonlySet<string>; // ids the last merge disabled (merge.removedLayers): they stand in AE and in no ancestor, and are no human's
  records?: IdMap | null; // the AE ids on record (run.json, or an update's snapshot). Absent: no run was read, which is said, and a missing layer is then no deletion
  reading?: Reading; // what noise to read through: an export's, or the build's own on the second read
  solved?: Readonly<Record<string, number>>; // by layer id, the first baseline a run read (run.json baselineLocs) on a box it placed by that reading: what the anchor of such a box should read
  builtAt?: ReadonlyMap<string, number>; // the second read's: the rate of each comp as it was built, which a document that followed a rate no longer says (P3-37)
}

const STAGE = 'ae';
/** Where a layer's or a comp's members with no IR field stand in `extra`, as Custom leaves named by what the export calls them: no property, so no update addresses one. */
const ATTRIBUTES = 'AEB Attributes';
/** What a comp reads on a machine at AE's own label defaults (p49): a build writes no label, so this is what a human's is told from, on 40 of 40 comps of the corpus that send one. */
const COMP_LABEL = 15;
/** A marker's members the IR has no field for (P3-39). */
const MARKER_ATTRS = ['chapter', 'cuePointName', 'url', 'frameTarget', 'eventCuePoint'] as const;
/** What no export reads, so a change to it is seen by nothing (P3-39): each is left out on purpose, and each is named here so a reader knows. */
const NOT_READ = "Orientation and X and Y Rotation, Material, Geometry and Audio options, a camera's and a light's options, a shape group's Materials, Text Path and More Options, an effect's Compositing Options and masks, a style's Blending Options, a mask's color, a run's stroke color, the comp's playhead and Draft 3D";
const MATERIALS = 'ADBE Vector Materials Group';
const PAINTS = new Set(['ADBE Vector Graphic - G-Fill', 'ADBE Vector Graphic - G-Stroke']);
const OWN_MARKER = /^(aeb conflict:|needs-human:|AEB FAILED AT|spring k=)/;
const STYLE_KIND = new Map(Object.entries(STYLE_GROUP).map(([kind, mn]) => [mn, kind]));

/** Whether what stands in this group is a human's to add: a shape item, an effect, a mask, an animator or a style. A fixed group's members are AE's own. */
const holdsItems = (mn: string): boolean => lookup(mn)?.indexed === true || mn === 'ADBE Layer Styles';

/** A marker the pipeline wrote and no human did (P3-18). A human's stands, wherever a slide took it. */
export function ownMarker(comment: string): boolean {
  return comment === 'aeb' || OWN_MARKER.test(comment);
}

const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);

function item(level: ReportItem['level'], code: string, message: string, at?: string, data?: Record<string, unknown>): ReportItem {
  const out: ReportItem = { level, code, stage: STAGE, message };
  if (at !== undefined) out.at = at;
  if (data !== undefined) out.data = data;
  return out;
}

function isAnimated(v: unknown): v is { k: unknown; expression?: string } | { keys: Keyframe<unknown>[]; expression?: string } {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && ('k' in (v as object) || Array.isArray((v as { keys?: unknown }).keys));
}

/** An IR object by plain pointer; a style goes by its kind, as typed-map says. undefined where the ancestor holds nothing there. */
function resolve(layer: Layer, pointer: string): { parent: Record<string, unknown>; key: string; value: unknown } | undefined {
  const segs = parsePointer(pointer);
  let cur: unknown = layer;
  let parent: Record<string, unknown> | undefined;
  let key = '';
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i] as (typeof segs)[number];
    parent = cur as Record<string, unknown>;
    key = s.raw;
    if (cur === null || typeof cur !== 'object') return undefined;
    if (Array.isArray(cur) && s.index === null) {
      const at = cur.findIndex((x) => (x as { kind?: unknown }).kind === s.raw);
      if (at < 0) return undefined;
      key = String(at);
    }
    cur = (cur as Record<string, unknown>)[key];
  }
  return parent === undefined ? undefined : { parent, key, value: cur };
}

/** The IR pointer of an indexed group on a path of the expected tree: /contents/0/items/1, /masks/0, /effects/2. null where it has none. */
function groupPointer(path: readonly string[]): string | null {
  let out = '';
  for (const el of path) {
    const m = /^(.*):(\d+)$/.exec(el);
    if (!m) continue;
    const mn = m[1] as string;
    const i = Number(m[2]) - 1;
    if (mn === 'ADBE Mask Atom') out += `/masks/${i}`;
    else if (mn === 'ADBE Text Animator') out += `/animators/${i}`;
    else if (mn === 'ADBE Text Selector') out += `/selectors/${i}`;
    else if (path[0] === 'ADBE Effect Parade') out += `/effects/${i}`;
    else if (path[0] === 'ADBE Root Vectors Group') out += out === '' ? `/contents/${i}` : `/items/${i}`;
    else return null;
  }
  return out === '' ? null : out;
}

/**
 * How far a pairing of two items of one kind reads: the leaves that differ between them, each read as the compare reads it (`moved`), so two items pair at no distance only where
 * no leaf of theirs would row. Two unnamed items pair by this, or an item added above one takes its place (P3-29). `path` is the expected path of `e`.
 */
function distance(e: PropertyGroup | RawProperty, a: PropertyGroup | RawProperty, path: readonly string[], moved: (e: RawProperty, a: RawProperty, path: string[]) => boolean): number {
  if (isGroup(e) !== isGroup(a)) return 1;
  if (!isGroup(e) || !isGroup(a)) return moved(e as RawProperty, a as RawProperty, [...path]) ? 1 : 0;
  // by matchName: AE's Fill opens with a Blend and a Composite no build wrote, so a place says nothing (P3-42)
  const kids = a.children.filter((c) => c.mn !== 'ADBE Marker');
  const used = new Set<number>();
  const indexed = lookup(e.mn)?.indexed === true;
  const paired = e.children.filter((c) => c.mn !== 'ADBE Marker').reduce((n, c) => {
    const j = kids.findIndex((k, at) => !used.has(at) && k.mn === c.mn);
    if (j < 0) return n + 1;
    used.add(j);
    return n + distance(c, kids[j] as PropertyGroup | RawProperty, [...path, indexed ? `${c.mn}:${e.children.indexOf(c) + 1 - markerShift(e)}` : c.mn], moved);
  }, 0);
  // what AE holds and no build wrote reads a row where it is off AE's default (notTyped), so it tells two items apart too
  return paired + kids.filter((k, at) => !used.has(at) && readsAlone(k)).length;
}

/** Whether what AE holds and the build did not expect reads a row (notTyped): a leaf keyed, with an expression or off AE's default, an item, or a group holding one of these. */
function readsAlone(a: PropertyGroup | RawProperty): boolean {
  if (isGroup(a)) return a.mn !== MATERIALS && (a.enabled === false || (holdsItems(a.mn) && a.children.some(isGroup)) || a.children.some(readsAlone));
  if (a.type === 'NoValue' || a.mn === 'ADBE Vector Grad Colors') return false;
  return a.keys !== undefined || a.expression !== undefined || atDefault(a.mn, a.type, a.value, lookup(a.mn)?.default) !== true;
}

/** Whether a group reads the name AE gave it, where the IR gave it none: a row's name, numbered from the second of a kind ('Range Selector 1', 'Drop Shadow 2'). */
function defaultName(mn: string, name: string): boolean {
  const base = lookup(mn)?.name;
  return base === undefined || name === base || (name.startsWith(`${base} `) && /^\d+$/.test(name.slice(base.length + 1)));
}

/** The third element of a ThreeD value: nothing in the IR holds it, so a leaf reads the expected's and the difference has a row of its own (P3-29). */
function flatten(leaf: RawProperty, e: RawProperty, pad: number): { flat: RawProperty; moved: boolean } {
  let moved = false;
  const on = (v: unknown, w: unknown): unknown => {
    if (!Array.isArray(v) || v.length < 3) return v;
    const want = Array.isArray(w) && w.length >= 3 ? (w[2] as number) : pad;
    if (!sameNumber(v[2] as number, want)) moved = true;
    return [v[0], v[1], want];
  };
  const flat: RawProperty = { ...leaf };
  if (leaf.value !== undefined) flat.value = on(leaf.value, e.value ?? e.keys?.[0]?.v);
  if (leaf.keys !== undefined) flat.keys = leaf.keys.map((k, i) => ({ ...k, v: on(k.v, e.keys?.length === leaf.keys?.length ? e.keys?.[i]?.v : (e.value ?? e.keys?.[0]?.v)) }));
  return { flat, moved };
}

function stripPlayed<T extends PropertyGroup | RawProperty>(node: T, fps: number): T {
  const copy = structuredClone(node);
  const stack: (PropertyGroup | RawProperty)[] = [copy];
  while (stack.length) {
    const n = stack.pop() as PropertyGroup | RawProperty;
    if (isGroup(n)) {
      n.children = n.children.filter((c) => c.mn !== MATERIALS);
      for (const c of n.children) stack.push(c);
      continue;
    }
    delete n.played;
    if (n.keys) n.keys = n.keys.map((k) => ({ ...k, t: k.t * fps }));
  }
  return copy;
}

/** An item or a leaf as an `extra` tree: the groups of its live path, each with its one child, so it passes through and an op can find where it stands. */
function extraAt(path: readonly string[], node: PropertyGroup | RawProperty, fps: number): PropertyGroup {
  let inner: PropertyGroup | RawProperty = stripPlayed(node, fps);
  for (let i = path.length - 1; i >= 0; i--) inner = { mn: path[i] as string, children: [inner] };
  return isGroup(inner) ? inner : { mn: inner.mn, children: [inner] }; // a layer's own leaf, a time remap, has no group: `extra` holds groups
}

class Overlay {
  readonly doc: AeirProject;
  readonly actual: ExportDoc;
  readonly expected: ExportDoc;
  readonly gradients: Record<string, PaintStops[]>;
  readonly failed: ReadonlySet<string>;
  readonly kept: ReadonlySet<string>;
  readonly changes: OverlayChange[] = [];
  readonly added: ReadExportResult['added'] = [];
  readonly deleted: string[] = [];
  readonly moved: ReadExportResult['moved'] = [];
  readonly shifted: Record<string, Record<string, string[]>> = {};
  readonly uncompared: OverlayUncompared[] = [];
  readonly items: ReportItem[] = [];
  readonly counts: OverlayCounts = { layers: 0, leaves: 0, keys: 0, defaults: 0, notTyped: 0, filtered: 0 };
  readonly fonts = new Map<string, FontRef>();
  readonly scale: (key: string) => number;
  readonly version: number;
  readonly boxMembers: boolean;
  readonly byId = new Map<string, { layer: Layer; comp: Comp }>();
  // a removal and a change of order wait until every write through the ancestor's indices is done
  readonly removals: (() => void)[] = [];
  readonly reorders: (() => void)[] = [];
  readonly identity: Identity;
  readonly reading: Reading;
  readonly builtAt: ReadonlyMap<string, number>;
  readonly solved: Readonly<Record<string, number>>;
  readonly repeated = new Set<string>(); // ids whose gradient streams neither token nor place can tell apart

  constructor(ancestor: AeirProject, expected: ExportDoc, identity: Identity, gradients: Record<string, PaintStops[]>, opts: ReadExportOptions) {
    this.doc = structuredClone(ancestor);
    this.expected = expected;
    this.identity = identity;
    this.actual = identity.export;
    const actual = identity.export;
    this.gradients = gradients;
    this.failed = opts.failed ?? new Set();
    this.kept = opts.kept ?? new Set();
    this.reading = { ...(opts.reading ?? FROM_EXPORT), runs: actual.projectComps !== undefined };
    this.builtAt = opts.builtAt ?? new Map(expected.comps.map((c) => [c.id, c.settings.fps]));
    this.solved = opts.solved ?? {};
    const target = ancestor.meta.aeTarget ?? '26.5';
    const os = /^win/i.test(actual.app.os) ? 'win' : 'mac';
    this.scale = scaleFor(target, os);
    const version = parseFloat(target);
    this.version = Number.isFinite(version) ? version : 26.5;
    this.boxMembers = targetMeasured(target, os);
    for (const f of this.doc.fonts) this.fonts.set(f.id, f);
    for (const comp of this.doc.comps) for (const layer of comp.layers) this.byId.set(layer.id, { layer, comp });
  }

  change(id: string, pointer: string, path: readonly string[], kind: OverlayChange['kind'], keys?: number[], members?: string[]): void {
    this.changes.push({ id, pointer, path: [...path], kind, ...(keys !== undefined ? { keys } : {}), ...(members !== undefined ? { members } : {}) });
  }

  idOf(token: string): string {
    return token.startsWith('aeb:') ? token.slice(4) : token;
  }

  ctx(fps: number, nestedFps?: number): InverseContext {
    const ctx: InverseContext = {
      fps,
      defs: {},
      tokens: new Map(),
      fonts: this.fonts,
      scale: this.scale,
      version: this.version,
      boxMembers: this.boxMembers,
      idOf: (token) => this.idOf(token),
      newFont: (name, face) => this.newFont(name, face),
    };
    if (nestedFps !== undefined) ctx.nestedFps = nestedFps;
    return ctx;
  }

  newFont(name: string, face: { familyName?: string; styleName?: string } | undefined): string {
    const id = derivedId('font', name);
    const font: FontRef = { id, family: face?.familyName ?? name, style: face?.styleName ?? 'Regular', weight: 400, italic: false, postScriptName: name };
    this.doc.fonts.push(font);
    this.fonts.set(id, font);
    return id;
  }

  run(): void {
    const wanted = new Map<string, { comp: ExportComp; layer: ExportLayer }>();
    for (const comp of this.expected.comps) for (const layer of comp.layers) wanted.set(layer.identity.token, { comp, layer });
    const expectedComp = new Map(this.expected.comps.map((c) => [c.id, c]));
    const seen = new Set<string>();
    // every comp's settings first: a rate that moved moves every frame of that comp, and a layer that moved in reads the new one
    const comps = new Map(this.actual.comps.map((ac) => [ac, this.compFor(ac, expectedComp.get(ac.id))]));
    for (const ac of this.actual.comps) {
      const ec = expectedComp.get(ac.id);
      const comp = comps.get(ac) as Comp;
      const stack: Layer[] = [];
      const place = (al: ExportLayer): Layer => {
        const hit = wanted.get(al.identity.token);
        if (hit === undefined) return this.humanLayer(al, ac, comp);
        seen.add(al.identity.token);
        this.counts.layers++;
        const id = this.idOf(al.identity.token);
        const held = this.byId.get(id) as { layer: Layer; comp: Comp };
        if (hit.comp.id !== ac.id) {
          this.moved.push({ id, from: hit.comp.id, to: ac.id });
          this.items.push(item('info', 'HUMAN_LAYER_MOVED', `"${al.identity.name}" moved from comp ${hit.comp.id} to comp ${ac.id}: its token holds across a precompose (P3-7)`, id, { from: hit.comp.id, to: ac.id }));
          if (held.comp.fps !== comp.fps) rescaleLayer(held.layer, held.comp.fps, comp.fps);
        }
        this.overlayLayer(hit.layer, al, held.layer, ac, comp, this.builtAt.get(hit.comp.id) ?? hit.comp.settings.fps);
        return held.layer;
      };
      for (const al of ac.layers) stack.push(place(al));
      if (ec !== undefined) this.compareStack(ec, ac);
      (comp as { layers: Layer[] }).layers = stack;
    }
    this.afterWalk(wanted, seen);
    for (const remove of this.removals.reverse()) remove();
    for (const order of this.reorders) order();
    this.followRefs();
  }

  /** What follows a human change, so a document that says ok validates and lints clean (P3-29): the fields that name a layer a human took away. */
  followRefs(): void {
    const off = new Set(this.actual.comps.flatMap((c) => c.layers).filter((l) => !l.flags.enabled).map((l) => this.idOf(l.identity.token)));
    for (const comp of this.doc.comps) {
      const here = new Set(comp.layers.map((l) => l.id));
      const sources = new Set(comp.layers.flatMap((l) => (l.matte === undefined ? [] : [l.matte.source])));
      for (const layer of comp.layers) {
        // AE switches a matte's video off with no word in the IR, and a matte a human took away leaves it off (p10)
        if (off.has(layer.id) && !sources.has(layer.id)) layer.ae.enabled = false;
        if (layer.helperOf !== undefined && !here.has(layer.helperOf)) delete layer.helperOf;
        if (layer.kind === 'footage' && layer.crop?.matteLayer !== undefined && !here.has(layer.crop.matteLayer)) delete layer.crop.matteLayer;
        const lost = layer.effects.filter((fx) => fx.kind === 'setMatte' && !here.has(fx.source));
        for (const fx of lost) {
          layer.effects.splice(layer.effects.indexOf(fx), 1);
          this.counts.notTyped++;
          this.items.push(item('warn', 'HUMAN_NOT_TYPED', `"${layer.name}": the layer its Set Matte read is gone from comp ${comp.id}, and the effect has no source the IR can hold, so it leaves the document and stays in After Effects`, layer.id));
        }
      }
    }
  }

  /**
   * What the walk did not find (P3-34). A layer or a comp is deleted only with a record that fits to say it was built, and a comp with that record and not in the project's
   * list, or with no list, gone from a walk across the project (P3-8). What stays stays whole: a kept comp keeps its layers but for those that moved out, and a kept precomp
   * layer keeps its comp, so nothing dangles.
   */
  afterWalk(wanted: Map<string, { comp: ExportComp; layer: ExportLayer }>, seen: Set<string>): void {
    const { record, notWalked } = this.identity;
    const stood = new Set(this.actual.comps.map((c) => c.id));
    const gone = this.actual.rootsBy === 'marker' && record !== null ? this.expected.comps.filter((c) => !stood.has(c.id) && !notWalked.has(c.id) && record.comps[c.id] !== undefined) : [];
    const leaving = new Set(gone.map((c) => c.id));
    for (const [token, { comp, layer }] of wanted) {
      if (seen.has(token)) continue;
      const id = this.idOf(token);
      const held = this.byId.get(id);
      const stays = (reason: string): void => {
        this.uncompared.push({ id, pointer: '', reason });
        if (!held || !stood.has(comp.id)) return;
        // below the nearest layer above it in the build that the document holds now, and at the top where none is: a layer a human added or deleted moves it nowhere
        const list = held.comp.layers;
        const above = comp.layers.slice(0, comp.layers.indexOf(layer)).map((l) => list.findIndex((x) => x.id === this.idOf(l.identity.token))).filter((i) => i >= 0).pop();
        list.splice(above === undefined ? 0 : above + 1, 0, held.layer);
      };
      if (this.failed.has(token)) stays('the run could not build this layer, so After Effects never held it');
      else if (notWalked.has(comp.id)) stays(`its comp ${comp.id} stands in the project and was not walked, which says nothing about it`);
      else if (record === null) stays('no run was read that fits this project, so nothing says this layer was ever built, and a layer a run failed to build is no deletion');
      else if (record.layers[id] === undefined) stays('the run read holds no record of this layer, which is how a stopped run leaves one it never reached, so nothing says it was ever built');
      else if (stood.has(comp.id) || leaving.has(comp.id)) {
        this.deleted.push(id);
        this.change(id, '', [], 'identity');
        this.items.push(item('info', 'HUMAN_LAYER_DELETED', `"${layer.identity.name}" is gone from comp ${comp.id}, which the export walked: a human deleted it`, id));
      } else {
        this.uncompared.push({ id, pointer: '', reason: `its comp ${comp.id} was not walked, which says nothing about it` });
      }
    }
    for (const comp of this.doc.comps) if (!stood.has(comp.id)) (comp as { layers: Layer[] }).layers = comp.layers.filter((l) => !seen.has(`aeb:${l.id}`));
    for (const c of gone) {
      const kept = this.doc.comps.some((x) => !leaving.has(x.id) && x.layers.some((l) => l.kind === 'precomp' && l.comp === c.id));
      if (kept) {
        this.uncompared.push({ id: c.id, pointer: '', reason: `comp "${c.name}" is not in the project, and a layer that was not compared still shows it` });
        continue;
      }
      this.change(c.id, '', [], 'comp');
      this.items.push(item('info', 'HUMAN_COMP_DELETED', `comp "${c.name}" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its ${c.layers.length} layer(s) read as deleted, but for any that moved out of it`, c.id));
      this.doc.comps = this.doc.comps.filter((x) => x.id !== c.id);
    }
    const unfound = this.actual.rootsBy === 'marker' ? this.expected.comps.filter((c) => !stood.has(c.id) && !notWalked.has(c.id) && !leaving.has(c.id)) : [];
    for (const c of unfound) this.uncompared.push({ id: c.id, pointer: '', reason: `no holder of comp "${c.name}" was found and no record that fits says it was built, so it stands as the ancestor has it` });
  }

  compFor(ac: ExportComp, ec: ExportComp | undefined): Comp {
    const held = this.doc.comps.find((c) => c.id === ac.id);
    if (held !== undefined && ec !== undefined) {
      this.compareComp(ec, ac, held);
      return held;
    }
    return this.humanComp(ac);
  }

  humanComp(ac: ExportComp): Comp {
    const fps = ac.settings.fps;
    const comp: Comp = {
      id: ac.id,
      name: ac.name,
      width: ac.settings.width,
      height: ac.settings.height,
      fps,
      durationFrames: toFrames(ac.settings.duration, fps),
      bgColor: ac.settings.bgColor.slice(0, 3) as Comp['bgColor'],
      workArea: [toFrames(ac.settings.workArea[0], fps), toFrames(ac.settings.workArea[1], fps)],
      hideShyLayers: ac.settings.hideShyLayers,
      layers: [],
      markers: this.humanMarkers(ac.markers, fps),
    };
    if (ac.comment) comp.comment = ac.comment;
    if (ac.label !== undefined) comp.label = ac.label;
    // what the export sends of it that the IR has no field for stands in `extra`, as a built comp's does (P3-39), with no row of its own: the comp is a human's (P3-16)
    for (const [name, fallback] of Object.entries(EXPORT_DEFAULTS.comp)) {
      const now = ac.settings[name as keyof typeof EXPORT_DEFAULTS.comp] ?? fallback;
      if (!sameAttr(now, fallback)) (comp.extra ??= []).push({ mn: ATTRIBUTES, children: [{ mn: `settings/${name}`, type: 'Custom', value: now }] });
    }
    const marked = ac.markers.filter(markerNotHeld);
    if (marked.length > 0) (comp.extra ??= []).push({ mn: ATTRIBUTES, children: [{ mn: 'markers/attributes', type: 'Custom', value: marked }] });
    this.doc.comps.push(comp);
    const copyOf = this.identity.copies.get(ac.id);
    this.items.push(item('info', 'HUMAN_COMP_ADDED', `comp "${ac.name}" is a human's${copyOf !== undefined ? `: it holds the comment and marker of ${copyOf}, so it is a copy of that comp or a precompose's comp` : ''}`, ac.id, copyOf !== undefined ? { copyOf } : undefined));
    return comp;
  }

  compareComp(ec: ExportComp, ac: ExportComp, comp: Comp): void {
    const a = ac.settings, e = ec.settings;
    const fps = e.fps;
    const rated = !sameNumber(a.fps, e.fps);
    const seconds = timeRule({ fps: a.fps, stretch: 100, startTime: 0, builtAt: this.builtAt.get(ec.id) ?? e.fps });
    const flag = (pointer: string, write: () => void): void => {
      this.change(comp.id, pointer, [], 'comp');
      write();
    };
    // what a new rate does to these by itself, which is no human's (P3-37)
    const whole = (t: number): number => (rated ? wholeFrames(t, a.fps) / a.fps : t);
    if (ac.name !== ec.name) flag('/name', () => void (comp.name = ac.name));
    if (ac.comment !== undefined && ec.comment !== undefined && ac.comment !== ec.comment) flag('/comment', () => void (comp.comment = ac.comment as string));
    if (ac.label !== undefined && ac.label !== (ec.label ?? COMP_LABEL)) flag('/label', () => void (comp.label = ac.label as number));
    if (a.width !== e.width) flag('/width', () => void (comp.width = a.width));
    if (a.height !== e.height) flag('/height', () => void (comp.height = a.height));
    if (rated) {
      flag('/fps', () => this.rescale(comp, a.fps));
      comp.markers = this.keptMarkers(comp.markers, ac.markers, a.fps); // a marker a build moved off a taken frame stands where AE holds it, which the old frame does not say at the new rate
    }
    if (Math.abs(a.duration - whole(e.duration)) > seconds) flag('/durationFrames', () => void (comp.durationFrames = toFrames(a.duration, a.fps)));
    if (!sameBackground(a.bgColor, e.bgColor)) flag('/bgColor', () => void (comp.bgColor = a.bgColor.slice(0, 3) as Comp['bgColor']));
    if (a.hideShyLayers !== e.hideShyLayers) flag('/hideShyLayers', () => void (comp.hideShyLayers = a.hideShyLayers));
    const area = [whole(e.workArea[0]), whole(e.workArea[0]) + whole(e.workArea[1] - e.workArea[0])] as const;
    if (a.workArea.some((x, i) => Math.abs(x - (area[i] as number)) > seconds)) flag('/workArea', () => void (comp.workArea = [toFrames(a.workArea[0], a.fps), toFrames(a.workArea[1], a.fps)]));
    for (const [name, fallback] of Object.entries(EXPORT_DEFAULTS.comp)) {
      const member = name as keyof typeof EXPORT_DEFAULTS.comp;
      const now = a[member] ?? fallback;
      if (!sameAttr(now, e[member] ?? fallback)) this.attribute(comp, comp.id, 'settings', member, now, `comp "${comp.name}"`);
    }
    if (!this.sameMarkers(ec.markers, ac.markers, (t) => t, seconds)) flag('/markers', () => void (comp.markers = this.keptMarkers(comp.markers, ac.markers, rated ? a.fps : fps)));
    const marked = ac.markers.filter(markerNotHeld);
    if (marked.length > 0) this.attribute(comp, comp.id, 'markers', 'attributes', marked, `comp "${comp.name}"`);
  }

  /** A member of a layer or a comp that is no property, where the IR has no field for it: a row, and the value in `extra` under a group that says what it is (P3-39). */
  attribute(holder: { extra?: PropertyGroup[] }, id: string, group: string, name: string, value: unknown, who: string): void {
    const pointer = `${group}/${name}`;
    this.counts.notTyped++;
    (holder.extra ??= []).push({ mn: ATTRIBUTES, children: [{ mn: pointer, type: 'Custom', value }] });
    this.change(id, pointer, [], 'untyped');
    this.items.push(item('warn', 'HUMAN_NOT_TYPED', `${who} ${name}: changed in After Effects to ${JSON.stringify(value)}, and the IR has no field for it, so it stays there, kept in extra`, `${id} ${pointer}`));
  }

  /**
   * A rate that moved: AE keeps seconds, so nothing else reads as moved, and the IR holds frames. Every frame of the comp moves by the ratio, and a time remap
   * that reads this comp from outside holds its frames too, values and speeds (build-doc remapToHostFrames). A speed per second is not one. The comp's own duration and work
   * area are the exception, which AE snaps up to whole frames (P3-37).
   */
  rescale(comp: Comp, fps: number): void {
    const from = comp.fps;
    const on = (t: number): number => toFrames(t / from, fps);
    comp.fps = fps;
    comp.durationFrames = wholeFrames(comp.durationFrames / from, fps);
    if (comp.workArea) {
      const start = wholeFrames(comp.workArea[0] / from, fps);
      comp.workArea = [start, start + wholeFrames((comp.workArea[1] - comp.workArea[0]) / from, fps)];
    }
    rescaleMarkers(comp.markers, from, fps);
    for (const layer of comp.layers) rescaleLayer(layer, from, fps);
    const f = fps / from;
    for (const held of this.doc.comps) {
      for (const layer of held.layers) {
        if (layer.kind !== 'precomp' || layer.comp !== comp.id || layer.timeRemap === undefined) continue;
        const remap = layer.timeRemap;
        if ('k' in remap) remap.k *= f;
        else {
          for (const key of remap.keys) {
            key.v *= f;
            if (key.ae) for (const e of [...key.ae.easeIn, ...key.ae.easeOut]) e.speed *= f;
          }
          // its values are frames of the other rate now, so what a bake or an unbake said of the old ones goes, as on the comp's own tracks (rescaleLayer)
          const held = remap as unknown as { authored?: unknown; baked?: unknown; unbaked?: unknown };
          delete held.authored;
          delete held.baked;
          delete held.unbaked;
        }
      }
    }
  }

  /** The human's markers of an export in the IR's frames, what the pipeline wrote left out. */
  humanMarkers(list: readonly ExportMarker[], fps: number): Marker[] {
    return list.filter((m) => !ownMarker(m.comment)).sort((x, y) => x.t - y.t).map((m) => {
      const out: Marker = { t: toFrames(m.t, fps), comment: m.comment };
      if (m.duration !== undefined) out.duration = toFrames(m.duration, fps);
      if (m.label !== undefined) out.label = m.label;
      if (m.params !== undefined) out.params = m.params;
      if (m.protected !== undefined) out.protected = m.protected;
      return out;
    });
  }

  keptMarkers(held: readonly Marker[], list: readonly ExportMarker[], fps: number): Marker[] {
    return [...held.filter((m) => ownMarker(m.comment)), ...this.humanMarkers(list, fps)];
  }

  sameMarkers(eList: readonly ExportMarker[], aList: readonly ExportMarker[], mapped: (t: number) => number, rule: number): boolean {
    // a reversed layer lists its markers against the comp, last first, and a build's are in time order: read on both sides by the time they stand at (kitchen fixture, real AE)
    const e = eList.filter((m) => !ownMarker(m.comment)).sort((x, y) => mapped(x.t) - mapped(y.t)), a = aList.filter((m) => !ownMarker(m.comment)).sort((x, y) => x.t - y.t);
    if (e.length !== a.length) return false;
    return e.every((m, i) => {
      const g = a[i] as ExportMarker;
      const params = (x: ExportMarker): string => JSON.stringify(Object.entries(x.params ?? {}).sort(([p], [q]) => (p < q ? -1 : 1)));
      return Math.abs(g.t - mapped(m.t)) <= rule && g.comment === m.comment && Math.abs((g.duration ?? 0) - (m.duration ?? 0)) <= rule && (g.label ?? 0) === (m.label ?? 0) && params(g) === params(m) && (g.protected ?? false) === (m.protected ?? false);
    });
  }

  compareStack(ec: ExportComp, ac: ExportComp): void {
    const inBoth = new Set(ac.layers.map((l) => l.identity.token));
    const held = new Set(ec.layers.map((l) => l.identity.token));
    const e = ec.layers.map((l) => l.identity.token).filter((t) => inBoth.has(t));
    const a = ac.layers.map((l) => l.identity.token).filter((t) => held.has(t));
    if (e.some((t, i) => t !== a[i])) this.change(ec.id, '/layers', [], 'stack');
  }

  // ---------------------------------------------------------------------------- one layer the ancestor holds

  overlayLayer(e: ExportLayer, a: ExportLayer, layer: Layer, ac: ExportComp, comp: Comp, builtAt: number): void {
    const id = layer.id;
    const fps = ac.settings.fps;
    const ef = e.flags, af = a.flags;
    const place: KeyPlace = { fps, stretch: af.stretch, startTime: af.startTime * fps, builtAt };
    const rule = timeRule(place);
    // AE keeps keys, markers and the in and out points in layer time, so an expected time is read on where the layer stands now (P3-10)
    const slid = Math.abs(af.startTime - ef.startTime) > rule || !sameNumber(af.stretch, ef.stretch);
    const mapped = (t: number): number => af.startTime + ((t - ef.startTime) * af.stretch) / ef.stretch;
    if (a.identity.name !== e.identity.name) {
      if (layer.origin?.figma !== undefined && layer.figmaName === undefined) layer.figmaName = layer.name;
      layer.name = a.identity.name;
      this.change(id, '/name', [], 'identity');
    }
    if (!sameComment(a.identity.comment, e.identity.comment)) {
      if (a.identity.comment === '') delete layer.ae.comment;
      else layer.ae.comment = a.identity.comment;
      this.change(id, '/ae/comment', [], 'identity');
    }
    this.compareSource(e, a, layer);
    const flag = (pointer: string, differs: boolean, write: () => void): void => {
      if (!differs) return;
      write();
      this.change(id, pointer, [], 'flag');
    };
    const onLayer = (name: 'enabled' | 'shy' | 'guide' | 'locked' | 'solo' | 'motionBlur'): void => {
      const field = name;
      flag(`/ae/${field}`, af[name] !== ef[name], () => void (layer.ae[field] = af[name]));
    };
    onLayer('enabled');
    onLayer('shy');
    onLayer('guide');
    onLayer('locked');
    onLayer('solo');
    onLayer('motionBlur');
    flag('/ae/label', af.label !== ef.label, () => void (layer.ae.label = af.label));
    flag('/blend', af.blend !== ef.blend, () => void (layer.blend = af.blend));
    // reads true on every shape and text layer whatever a build wrote (P3-5)
    if (layer.kind !== 'shape' && layer.kind !== 'text') flag('/ae/collapse', af.collapse !== ef.collapse, () => void (layer.ae.collapse = af.collapse));
    flag('/parent', af.parent !== ef.parent, () => {
      if (af.parent === null) delete layer.parent;
      else layer.parent = this.idOf(af.parent);
    });
    flag('/matte', JSON.stringify(af.matte) !== JSON.stringify(ef.matte), () => {
      if (af.matte === null) delete layer.matte;
      else layer.matte = { source: this.idOf(af.matte.source), type: af.matte.type as NonNullable<Layer['matte']>['type'] };
    });
    for (const [name, fallback] of Object.entries(EXPORT_DEFAULTS.layer)) {
      const member = name as keyof typeof EXPORT_DEFAULTS.layer;
      if (member !== 'timeRemapEnabled' && (af[member] ?? fallback) !== (ef[member] ?? fallback)) this.attribute(layer, id, 'flags', member, af[member] ?? fallback, `"${layer.name}"`);
    }
    flag('/inPoint', Math.abs(af.inPoint - mapped(ef.inPoint)) > rule, () => void (layer.inPoint = toFrames(af.inPoint, fps)));
    flag('/outPoint', Math.abs(af.outPoint - mapped(ef.outPoint)) > rule, () => void (layer.outPoint = toFrames(af.outPoint, fps)));
    if (slid) {
      if (Math.abs(af.startTime - ef.startTime) > rule) this.change(id, '/startTime', [], 'flag');
      if (!sameNumber(af.stretch, ef.stretch)) this.change(id, '/stretch', [], 'flag');
      this.retime(layer, ef, af, fps, ac.settings.height);
    }
    const walk: LayerWalk = { id, layer, comp, ac, fps, place, mapped, slid, expectedStretch: ef.stretch, separation: ef.dimensionsSeparated !== af.dimensionsSeparated, paints: this.paintsOf(a, ac), token: a.identity.token, live: a, built: e };
    if (walk.separation) this.separate(a, walk);
    this.walkGroup(e.props, a.props, [], [], walk);
    // held to the IR's time remap and to no default: a build writes it, and the walk above read the leaf, which the IR holds on a precomp
    const remapped = (layer as { timeRemap?: unknown }).timeRemap !== undefined;
    if (this.reading.runs === true && (af.timeRemapEnabled ?? false) !== remapped) this.attribute(layer, id, 'flags', 'timeRemapEnabled', af.timeRemapEnabled ?? false, `"${layer.name}"`);
    const markersMoved = !this.sameMarkers(markersOf(e), markersOf(a), mapped, rule);
    if (markersMoved || !sameNumber(fps, builtAt)) layer.markers = this.keptMarkers(layer.markers, markersOf(a), fps);
    if (markersMoved) this.change(id, '/markers', ['ADBE Marker'], 'leaf');
    const marked = markersOf(a).filter(markerNotHeld);
    if (marked.length > 0) this.untyped({ mn: 'ADBE Marker', type: 'Custom', value: marked }, ['ADBE Marker'], walk, MARKER_ATTRS.filter((f) => marked.some((m) => m[f] !== undefined)).join(', '), 'ADBE Marker');
  }

  /**
   * A slide or a stretch moves what stands in layer time and changes nothing about it: a track keeps its keys, at new times, and what `baked` says of
   * the old ones goes. AE holds a speed per layer second, so the number it stores stands, and the IR's per comp second moves with the stretch.
   */
  retime(layer: Layer, ef: ExportLayer['flags'], af: ExportLayer['flags'], fps: number, compHeight: number): void {
    const frames = (t: number): number => toFrames(af.startTime + ((t / fps - ef.startTime) * af.stretch) / ef.stretch, fps);
    const before = { ...layer, stretch: ef.stretch } as Layer;
    layer.startTime = toFrames(af.startTime, fps);
    layer.inPoint = toFrames(af.inPoint, fps);
    layer.outPoint = toFrames(af.outPoint, fps);
    if (af.stretch === 100) delete layer.stretch;
    else layer.stretch = af.stretch;
    const reversed = keysReversed(ef.stretch) !== keysReversed(af.stretch);
    walkTracks(layer, (track, pointer) => {
      if (reversed && track.keys.length > 1) return; // a reversal turns the list round, and the walk reads it whole; a list of one reads as unmoved, so it moves here
      const speeds = trackSpeedUnit(pointer, layer, compHeight) / trackSpeedUnit(pointer, before, compHeight);
      for (const key of track.keys) {
        key.t = frames(key.t);
        if (speeds !== 1 && key.ae) for (const e of [...key.ae.easeIn, ...key.ae.easeOut]) e.speed *= speeds;
      }
      const held = track as unknown as { authored?: unknown; baked?: unknown; unbaked?: unknown };
      delete held.authored;
      delete held.baked;
      delete held.unbaked;
    });
    for (const m of layer.markers) m.t = frames(m.t);
  }

  compareSource(e: ExportLayer, a: ExportLayer, layer: Layer): void {
    const es = e.source, as = a.source;
    if (es === undefined || as === undefined) return;
    if (as.kind === 'precomp' && es.kind === 'precomp' && as.comp !== es.comp && layer.kind === 'precomp') {
      layer.comp = as.comp as string;
      this.change(layer.id, '/comp', [], 'leaf');
      return;
    }
    const same = es.kind === as.kind && es.name === as.name && es.width === as.width && es.height === as.height && (es.color === undefined || as.color === undefined ? es.color === as.color : sameBackground(as.color, es.color));
    if (same || this.solidFollows(es, as, layer)) return;
    this.counts.notTyped++;
    (layer.extra ??= []).push({ mn: ATTRIBUTES, children: [{ mn: 'source', type: 'Custom', value: as }] });
    this.change(layer.id, '/source', [], 'untyped');
    this.items.push(item('warn', 'HUMAN_NOT_TYPED', `"${layer.name}": its source changed in After Effects (${JSON.stringify(as)}), which the document does not follow`, `${layer.id} /source`, { source: as }));
  }

  /** Solid Settings: the size and color are the footage's, which the document holds (P3-44). In a footage of this layer's own: two layers may share one, and only this one is read here. */
  solidFollows(es: NonNullable<ExportLayer['source']>, as: NonNullable<ExportLayer['source']>, layer: Layer): boolean {
    const held = layer.kind === 'solid' || layer.kind === 'adjustment' ? this.doc.footage.find((f) => f.id === layer.footage) : undefined;
    if (held?.source.kind !== 'solid' || (layer.kind !== 'solid' && layer.kind !== 'adjustment') || es.kind !== as.kind || as.color === undefined || as.width === undefined || as.height === undefined) return false;
    const id = derivedId('footage', layer.id);
    const source = { kind: 'solid' as const, color: as.color.slice(0, 3) as [number, number, number], width: as.width, height: as.height };
    this.doc.footage = [...this.doc.footage.filter((f) => f.id !== id), { ...held, id, source }];
    layer.footage = id;
    this.change(layer.id, '/footage', [], 'leaf');
    return true;
  }

  /**
   * The streams of a layer joined to its paints: walk order over what AE holds, whatever was added above one (P3-17). A stream is filed under the token on its layer's comment, and
   * a layer that lost it has its streams under '', so what joins is the token where it tells, and the comp and layer name otherwise (P3-40): a copy keeps the token and
   * AE numbers its name.
   */
  paintsOf(a: ExportLayer, ac: ExportComp): Map<PropertyGroup, PaintStops> {
    const out = new Map<PropertyGroup, PaintStops>();
    const id = this.idOf(a.identity.token);
    const token = this.identity.held.get(id);
    const inComp = (this.gradients[token ?? ''] ?? []).filter((s) => s.comp === undefined || s.comp === ac.name);
    const inLayers = (list: PaintStops[]): number => new Set(list.map((s) => s.layer)).size;
    const named = inComp.filter((s) => s.name === undefined || s.name === a.identity.name);
    const streams = token !== undefined && inLayers(inComp) === 1 ? inComp : named;
    if (streams.length === 0) return out;
    if (inLayers(streams) > 1) {
      this.repeated.add(id);
      this.items.push(item('warn', 'GRADIENT_TOKEN_REPEATED', `"${a.identity.name}": ${inLayers(streams)} layers of comp "${ac.name}" in the saved project hold ${token ?? 'no token'} and this name, and nothing else says whose gradient stream is whose, so its stops are not compared`, id));
      return out;
    }
    let ordinal = -1;
    const stack: (PropertyGroup | RawProperty)[] = [a.props];
    while (stack.length) {
      const n = stack.pop() as PropertyGroup | RawProperty;
      if (!isGroup(n)) continue;
      if (PAINTS.has(n.mn)) {
        ordinal++;
        const stream = streams.find((s) => s.paint === ordinal);
        if (stream !== undefined) out.set(n, stream);
      }
      for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i] as PropertyGroup | RawProperty);
    }
    return out;
  }

  /** Separate Dimensions turns one property into two: the walk below has no pair for either side, so the track is read here, as one change. */
  separate(a: ExportLayer, w: LayerWalk): void {
    const axis = (mn: string): RawProperty | undefined => (a.props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup | undefined)?.children.find((c) => c.mn === mn) as RawProperty | undefined;
    const value = (leaf: RawProperty | undefined, pointer: string): unknown => {
      const row = lookup(leaf?.mn ?? '') as MatchRow;
      return leaf === undefined ? undefined : this.animated(row, leaf, undefined, pointer, w);
    };
    const t = w.layer.transform as { position: unknown };
    if (a.flags.dimensionsSeparated) t.position = { separated: true, x: value(axis('ADBE Position_0'), '/transform/position/x'), y: value(axis('ADBE Position_1'), '/transform/position/y') };
    else t.position = value(axis('ADBE Position'), '/transform/position');
    w.layer.ae.dimensionsSeparated = a.flags.dimensionsSeparated;
    this.change(w.id, '/transform/position', ['ADBE Transform Group', 'ADBE Position'], 'leaf');
  }

  walkGroup(e: PropertyGroup, a: PropertyGroup, ePath: string[], aPath: string[], w: LayerWalk): void {
    const indexed = lookup(e.mn)?.indexed === true;
    const sep = (c: PropertyGroup | RawProperty): boolean => w.separation && e.mn === 'ADBE Transform Group' && /^ADBE Position(_\d)?$/.test(c.mn);
    const eKids = e.children.filter((c) => c.mn !== 'ADBE Marker');
    const aKids = a.children.filter((c) => c.mn !== 'ADBE Marker' && c.mn !== MATERIALS);
    if (a.children.some((c) => c.mn === MATERIALS)) this.counts.filtered++;
    const eAt = (c: PropertyGroup | RawProperty): string[] => [...ePath, `${c.mn}:${e.children.indexOf(c) + 1 - markerShift(e)}`];
    const moved = (x: RawProperty, y: RawProperty, p: string[]): boolean => this.leafMoved(x, y, p, w);
    const { pairs, added, removed } = align(eKids, aKids, indexed ? (i, j) => distance(eKids[i] as PropertyGroup | RawProperty, aKids[j] as PropertyGroup | RawProperty, eAt(eKids[i] as PropertyGroup | RawProperty), moved) : undefined);
    if (indexed) this.compareOrder(pairs, ePath, aPath, w);
    for (const [i, j] of pairs) {
      const ec = eKids[i] as PropertyGroup | RawProperty, ac = aKids[j] as PropertyGroup | RawProperty;
      if (sep(ec)) continue;
      const eNext = [...ePath, indexed ? `${ec.mn}:${e.children.indexOf(ec) + 1 - markerShift(e)}` : ec.mn];
      const aNext = [...aPath, indexed ? `${ac.mn}:${a.children.indexOf(ac) + 1 - markerShift(a)}` : ac.mn];
      if (eNext.at(-1) !== aNext.at(-1)) (this.shifted[w.id] ??= {})[eNext.join('/')] = aNext;
      if (isGroup(ec) && isGroup(ac)) {
        this.compareGroup(ec, ac, eNext, aNext, w);
        this.walkGroup(ec, ac, eNext, aNext, w);
      } else if (!isGroup(ec) && !isGroup(ac)) this.compareLeaf(ec, ac, eNext, aNext, w);
      else this.notTyped(ac, aNext, w);
    }
    for (const j of added) {
      const ac = aKids[j] as PropertyGroup | RawProperty;
      if (sep(ac)) continue;
      const aNext = [...aPath, indexed ? `${ac.mn}:${a.children.indexOf(ac) + 1 - markerShift(a)}` : ac.mn];
      if (holdsItems(e.mn) && isGroup(ac)) this.humanItem(ac, aPath, aNext, w);
      else this.notTyped(ac, aNext, w, indexed ? undefined : [...ePath, ac.mn]);
    }
    for (const i of removed) {
      const ec = eKids[i] as PropertyGroup | RawProperty;
      if (sep(ec)) continue;
      this.itemRemoved(ec, [...ePath, indexed ? `${ec.mn}:${e.children.indexOf(ec) + 1 - markerShift(e)}` : ec.mn], w);
    }
  }

  /** The order of what stands in both, within a parent: a swap of Fill and Stroke changes the picture and no leaf (P3-29). The list follows when every write through the ancestor's indices is done. */
  compareOrder(pairs: [number, number][], ePath: string[], aPath: string[], w: LayerWalk): void {
    if (pairs.every(([, j], k) => k === 0 || (pairs[k - 1] as [number, number])[1] < j)) return;
    const at = listPointer(ePath);
    const held = at === null ? undefined : resolve(w.layer, at)?.value;
    this.change(w.id, at ?? ePath.join('/'), aPath, 'stack');
    if (at === '/masks') notDerived(w.layer); // a derived list in a new order is a human's, and lint reads the list as a whole (10.11)
    if (!Array.isArray(held)) return;
    const ordered = [...pairs].sort((x, y) => x[1] - y[1]).map(([i]) => held[i] as unknown);
    this.reorders.push(() => void held.splice(0, held.length, ...ordered));
  }

  compareGroup(e: PropertyGroup, a: PropertyGroup, ePath: string[], aPath: string[], w: LayerWalk): void {
    const pointer = /:\d+$/.test(ePath[ePath.length - 1] as string) ? groupPointer(ePath) : null; // a fixed group is no item, whatever it stands in
    const held = pointer === null ? undefined : resolve(w.layer, pointer)?.value as Record<string, unknown> | undefined;
    const at = (field: string): string => `${pointer ?? ePath.join('/')}/${field}`;
    const set = (field: string, value: unknown): void => {
      (held as Record<string, unknown>)[field] = value;
      this.change(w.id, at(field), aPath, 'group');
    };
    // the schema's: a name on every indexed group but a selector, `enabled` on shape items alone
    const shapeItem = held !== undefined && ePath[0] === 'ADBE Root Vectors Group';
    if (held !== undefined && a.name !== undefined && (e.name !== undefined ? a.name !== e.name : !defaultName(e.mn, a.name))) {
      if (e.mn === 'ADBE Text Selector') this.untyped({ ...a, children: [] }, aPath, w, `its name, ${JSON.stringify(a.name)}`, at('name'));
      else set('name', a.name);
    }
    if (a.enabled !== undefined && a.enabled !== (e.enabled ?? true)) {
      if (shapeItem) set('enabled', a.enabled);
      else this.untyped({ ...a, children: [] }, aPath, w, `switched ${a.enabled ? 'on' : 'off'}`, at('enabled'));
      if (pointer?.startsWith('/masks/') === true) notDerived(w.layer); // a mask switched off no longer does what it was derived for, where a rename does (P3-71)
    }
    if (e.attrs !== undefined && a.attrs !== undefined) {
      const moved = (a.attrs.maskMode !== undefined && a.attrs.maskMode !== e.attrs.maskMode) || (a.attrs.inverted !== undefined && a.attrs.inverted !== e.attrs.inverted) || (a.attrs.locked !== undefined && a.attrs.locked !== e.attrs.locked);
      if (a.attrs.maskMode !== undefined && a.attrs.maskMode !== e.attrs.maskMode) set('mode', a.attrs.maskMode);
      if (a.attrs.inverted !== undefined && a.attrs.inverted !== e.attrs.inverted) set('inverted', a.attrs.inverted);
      if (a.attrs.locked !== undefined && a.attrs.locked !== e.attrs.locked) set('locked', a.attrs.locked);
      if (moved) notDerived(w.layer);
    }
    if (a.attrs !== undefined) {
      const names = Object.entries(EXPORT_DEFAULTS.mask).filter(([name, fallback]) => (a.attrs?.[name as keyof typeof EXPORT_DEFAULTS.mask] ?? fallback) !== (e.attrs?.[name as keyof typeof EXPORT_DEFAULTS.mask] ?? fallback)).map(([name]) => name);
      if (names.length > 0) this.untyped({ ...a, children: [] }, aPath, w, `its ${names.join(', ')}`, at('attrs'));
    }
    const stream = w.paints.get(a);
    if (PAINTS.has(a.mn) && held !== undefined) this.compareStops(held as unknown as { stops: GradientStops; name: string }, stream, pointer as string, aPath, w);
  }

  compareStops(paint: { stops: GradientStops; name: string }, stream: PaintStops | undefined, pointer: string, aPath: string[], w: LayerWalk): void {
    if (stream === undefined) {
      const lost = !this.identity.held.has(w.id) && Object.keys(this.gradients).length > 0;
      const reason = this.repeated.has(w.id) ? 'its token repeats in the saved project, on layers of one comp and name, so no stream can be joined to this paint' : lost ? `this layer lost its token and no stream of the saved project stands in comp "${w.ac.name}" on a layer named "${w.live.identity.name}": a human renamed it too, or the paint holds the AE default` : 'no stream joined this paint: no saved project came with the export, or the paint holds the AE default';
      this.uncompared.push({ id: w.id, pointer: `${pointer}/stops`, reason, ...(this.repeated.has(w.id) || lost ? { warn: true } : {}) });
      return;
    }
    if (stream.error !== undefined) {
      this.items.push(item('warn', 'GRADIENT_BLOB_UNPARSED', `"${w.layer.name}" ${paint.name}: ${stream.error}; the stops stand as the build sent them`, w.id));
      this.uncompared.push({ id: w.id, pointer: `${pointer}/stops`, reason: stream.error });
      return;
    }
    if (stream.keyed) this.items.push(item('loss', 'GRADIENT_ANIM_REJECTED', `"${w.layer.name}" ${paint.name}: a human animated the gradient, and no script can write Grad Colors, so the first key's stops stand (11.1)`, w.id));
    if (stream.stops === null || sameStops(stream.stops, paint.stops)) return;
    paint.stops = stream.stops;
    delete (paint as { preset?: string }).preset; // the .ffx of the old stops, which a build makes again from these
    this.change(w.id, `${pointer}/stops`, aPath, 'stops');
  }

  // ---------------------------------------------------------------------------- one leaf

  pointerOf(path: readonly string[], layer: Layer): string | null {
    try {
      return plainPointer(fromMatchPath([...path]));
    } catch (err) {
      if (!(err instanceof TypedMapError)) throw err;
    }
    // a raw effect or a raw style names its own matchNames, and sits where the expected tree put it
    const m = /^ADBE Effect Parade$/.test(path[0] ?? '') ? /:(\d+)$/.exec(path[1] ?? '') : null;
    if (m !== null && path.length === 3) {
      const fx = layer.effects[Number(m[1]) - 1];
      if (fx?.kind === 'raw') {
        const j = fx.params.findIndex((p) => p.matchName === path[2]);
        if (j >= 0) return `/effects/${Number(m[1]) - 1}/params/${j}/value`;
      }
    }
    return null;
  }

  /**
   * The document's pointer for a leaf the expected export left out, where the IR has a field for it on this layer: a kind the path names that is this layer's (no Index Start
   * on a percent selector) and a holder that stands. That is the one form notHeld takes, so the merge finds the row and next is not written over the human's value (P3-41).
   */
  fieldOf(ePath: readonly string[] | undefined, layer: Layer): string | null {
    if (ePath === undefined) return null;
    const pointer = this.pointerOf(ePath, layer);
    if (pointer === null) return null; // a raw style's param a build left out is in no list of the document's, so it is no field of it
    try {
      const qualified = fromMatchPath([...ePath]);
      if (qualifyPointer(layer as never, plainPointer(qualified)) !== qualified) return null;
    } catch (err) {
      if (!(err instanceof TypedMapError)) throw err; // a raw effect's param, which pointerOf found by its matchName on this layer
    }
    const holder = resolve(layer, pointer.slice(0, pointer.lastIndexOf('/')));
    return holder !== undefined && holder.value !== null && typeof holder.value === 'object' ? pointer : null;
  }

  /** A raw style's param as the document holds it, by its group and matchName: a field of the IR's that no op writes, so it is only ever named, never typed (P3-41). */
  rawStyleOf(path: readonly string[], layer: Layer): string | null {
    if (path[0] !== 'ADBE Layer Styles' || path.length !== 3) return null;
    for (let i = 0; i < layer.styles.length; i++) {
      const style = layer.styles[i] as LayerStyle;
      if (style.kind !== 'raw' || style.group !== path[1]) continue;
      const j = style.params.findIndex((p) => p.matchName === path[2]);
      if (j >= 0) return `/styles/${i}/params/${j}/value`;
    }
    return null;
  }

  /**
   * What the compare reads of a pair of leaves, with no side effect: the leaf as compared (a parked remap as its value, a Z as the expected's), whether its Z moved, the keys that
   * moved ([] for a static that moved, or keys on one side alone), whether what moved is a member the IR holds, and the expression's state. compareLeaf acts on this, and a
   * pairing of items goes by it (leafMoved), so the two cannot read a leaf apart (P3-29, P3-42). null: a leaf with no value to compare.
   */
  readLeaf(e: RawProperty, whole: RawProperty, ePath: readonly string[], w: LayerWalk): LeafRead | null {
    if (e.type === 'NoValue' || e.mn === 'ADBE Vector Grad Colors' || e.type === 'Custom') return null;
    const pointer = this.pointerOf(ePath, w.layer);
    const type = e.type;
    // Z has no IR field: it has its row, and the document's X and Y are read as if it had not moved
    const depth = type === 'ThreeD' || type === 'ThreeDSpatial' ? flatten(whole, e, type === 'ThreeD' ? 100 : 0) : null;
    const a = oneRemapKey(e, depth?.flat ?? whole, w.live.flags.startTime, timeRule(w.place));
    const stretch = w.layer.stretch;
    // a read of Time Remapping clamps to the nested comp's length, so what stands past a shortened comp reads as that length with no key touched: that is the human's duration edit, read on the comp (P3-38)
    const limit = e.mn === 'ADBE Time Remapping' ? this.actual.comps.find((c) => c.id === w.live.source?.comp)?.settings.duration : undefined;
    const clamp = (v: unknown): unknown => (limit !== undefined && typeof v === 'number' ? Math.min(v, limit) : v);
    let keys: number[] | null = null;
    let typed = true; // whether what moved is something the IR has a field for
    let compared = 0;
    if ((e.keys === undefined) !== (a.keys === undefined)) keys = [];
    else if (e.keys !== undefined && a.keys !== undefined) {
      const want = ((inCompOrder(e, w.expectedStretch) as RawProperty).keys as Keyframe<unknown>[]).map((k) => ({ ...k, v: clamp(k.v) }));
      const got = (inCompOrder(a, stretch) as RawProperty).keys as Keyframe<unknown>[];
      compared = want.length;
      const info = rawTypeInfo(type);
      const at = pointer ?? '';
      const unit = pointer === null ? 1 : trackSpeedUnit(at, w.layer, w.ac.settings.height);
      const trip = pointer === null ? null : pointSpeedTrip(at, w.layer, this.doc);
      const onPlace = w.slid ? want.map((k) => ({ ...k, t: w.mapped(k.t) })) : want;
      const moved = keysThatDiffer(type, onPlace, got, info, w.place, unit, trip, this.reading);
      if (moved.length > 0) keys = moved;
      if (moved.length > 0 && type === 'TextDocument') typed = keysThatDiffer(type, onPlace, got, info, w.place, unit, trip, { ...this.reading, heldOnly: true }).length > 0;
    } else if (e.value !== undefined && !sameValue(type, a.value, clamp(e.value), this.reading)) {
      keys = [];
      if (type === 'TextDocument') typed = sameValue(type, a.value, e.value, { ...this.reading, heldOnly: true }) === false;
    }
    const off = a.expressionOff !== undefined;
    const expressionMoved = !off && (e.expression ?? null) !== (a.expression ?? null);
    return { pointer, a, depthMoved: depth?.moved === true, keys, typed, compared, off, expressionMoved };
  }

  /** Whether compareLeaf would give this pair a row: what a pairing of two items goes by. */
  leafMoved(e: RawProperty, whole: RawProperty, ePath: readonly string[], w: LayerWalk): boolean {
    const r = this.readLeaf(e, whole, ePath, w);
    return r !== null && (r.depthMoved || r.off || r.expressionMoved || r.keys !== null);
  }

  compareLeaf(e: RawProperty, whole: RawProperty, ePath: string[], aPath: string[], w: LayerWalk): void {
    if (e.type === 'NoValue' || e.mn === 'ADBE Vector Grad Colors') return; // Grad Colors has no value through the API: the stream is read with its paint (p02)
    if (e.type === 'Custom') {
      this.uncompared.push({ id: w.id, pointer: ePath.join('/'), reason: 'a Custom value has no readable form' });
      return;
    }
    this.counts.leaves++;
    const { pointer, a, depthMoved, keys, typed, compared, off, expressionMoved } = this.readLeaf(e, whole, ePath, w) as LeafRead;
    this.counts.keys += compared;
    const shown = pointer ?? this.rawStyleOf(ePath, w.layer) ?? ePath.join('/');
    const type = e.type;
    const row = lookup(e.mn);
    if (depthMoved) this.untyped(whole, aPath, w, 'its third dimension', shown);
    if (off) this.untyped(a, aPath, w, 'its expression is switched off, which the document keeps,', shown);
    if (keys === null && !expressionMoved) return;
    // a static document on both sides says which of its members moved, so a row there locks those and no more (P3-41); keys or an expression lock it whole
    const members = type === 'TextDocument' && keys !== null && a.keys === undefined && e.keys === undefined && !expressionMoved ? this.textMembers(e, a) : undefined;
    if (type === 'TextDocument' && keys !== null) {
      const names = this.textNotHeld(e, a);
      if (names.length > 0) this.untyped(a, aPath, w, `its ${names.join(', ')}`, shown, keys.length > 0 ? keys : undefined, members);
      if (!typed && !expressionMoved) return;
    }
    const held = pointer === null ? undefined : resolve(w.layer, pointer);
    const plain = held !== undefined && held.value !== undefined && !isAnimated(held.value);
    // the IR has no field for this leaf, or a plain one that holds no key and no expression, or a null where a layer it named went
    if (held === undefined || row === undefined || (plain && (a.keys !== undefined || a.expression !== undefined)) || (plain && a.value === null) || (w.layer.kind === 'text' && pointer === '/transform/anchor' && (a.keys !== undefined || a.expression !== undefined))) {
      this.untyped(a, aPath, w, a.keys !== undefined ? 'keys' : a.expression !== undefined ? 'an expression' : 'a value', shown, keys !== null && keys.length > 0 ? keys : undefined);
      return;
    }
    this.change(w.id, shown, aPath, a.keys !== undefined || e.keys !== undefined ? 'keys' : 'leaf', keys !== null && keys.length > 0 ? keys : undefined, members);
    if (pointer?.startsWith('/masks/') === true) notDerived(w.layer);
    if (pointer?.endsWith('/path') === true) delete held.parent['squircle']; // the parameters it was baked from say nothing of a path a human moved
    if (type === 'TextDocument' && a.keys === undefined && e.keys === undefined && isAnimated(held.value) && 'k' in held.value) {
      const fields = textDiff(a.value as Record<string, unknown>, e.value as Record<string, unknown>, this.reading).fields;
      if (fields.length > 0) held.value.k = textFromNative(a.value as Record<string, unknown>, this.ctx(w.fps), held.value.k as TextDocument, fields);
      if (w.layer.kind === 'text' && placeMoved(fields, a.value, e.value)) this.unplaced(w.layer, w);
      // one the ancestor holds and a build never sent stays, as on every other leaf (animated): no build writes an expression on Source Text, so AE cannot say it went
      if (a.expression !== undefined) held.value.expression = a.expression;
      else if (e.expression !== undefined) delete held.value.expression;
      return;
    }
    if (type === 'TextDocument' && w.layer.kind === 'text' && a.keys !== undefined && this.textPlaceMoved(e, a)) this.unplaced(w.layer, w);
    held.parent[held.key] = this.animated(row, a, held.value, pointer as string, w, e);
  }

  /** The values of a text leaf, side by side: key by key where both hold as many, and each key of AE's against the static or the first of the other where not. */
  textPairs(e: RawProperty, a: RawProperty): [Record<string, unknown>, Record<string, unknown>][] {
    const was = (e.value ?? e.keys?.[0]?.v) as Record<string, unknown> | undefined;
    if (was === undefined) return [];
    if (a.keys === undefined) return a.value === undefined ? [] : [[a.value as Record<string, unknown>, was]];
    const same = e.keys?.length === a.keys.length;
    return a.keys.map((k, i) => [k.v as Record<string, unknown>, (same ? e.keys?.[i]?.v : was) as Record<string, unknown>]);
  }

  /** Every member of a static document that differs, the IR's and the rest by the export's names. */
  textMembers(e: RawProperty, a: RawProperty): string[] | undefined {
    if (a.value === null || typeof a.value !== 'object' || e.value === null || typeof e.value !== 'object') return undefined;
    const d = textDiff(a.value as Record<string, unknown>, e.value as Record<string, unknown>, this.reading);
    return [...new Set([...d.fields, ...d.notHeld])].sort();
  }

  textNotHeld(e: RawProperty, a: RawProperty): string[] {
    return [...new Set(this.textPairs(e, a).flatMap(([x, y]) => textDiff(x, y, this.reading).notHeld))];
  }

  textPlaceMoved(e: RawProperty, a: RawProperty): boolean {
    return this.textPairs(e, a).some(([x, y]) => placeMoved(textDiff(x, y, this.reading).fields, x, y));
  }

  /**
   * What placed a box was the importer's prediction, and a human's box or justification says nothing of it: a build would work the anchor out from a pin AE does not hold, or
   * from a justification AE moved no anchor for (10.13), so the anchor is AE's from here, and the second read builds it where AE holds it.
   */
  unplaced(layer: Extract<Layer, { kind: 'text' }>, w: LayerWalk): void {
    delete layer.place;
    const anchor = (w.live.props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup | undefined)?.children.find((c) => c.mn === 'ADBE Anchor Point') as RawProperty | undefined;
    if (Array.isArray(anchor?.value) && 'k' in layer.transform.anchor) layer.transform.anchor = { k: [anchor.value[0] as number, anchor.value[1] as number] };
  }

  /** A leaf as the IR holds it, from what AE holds. A changed track starts over: no provenance survives it, and the owner says whose it is (P3-4). */
  animated(row: MatchRow, a: RawProperty, was: unknown, pointer: string, w: LayerWalk, e?: RawProperty): unknown {
    const ctx = this.ctx(w.fps, this.nestedFps(w.layer, row));
    const sample = isAnimated(was) ? ('k' in was ? was.k : (was.keys[0]?.v)) : was;
    // one the ancestor holds and a build never sent stays, and one a build sent that AE no longer holds is gone
    const expression = a.expression ?? (isAnimated(was) && (e?.expression === undefined || a.expressionOff !== undefined) ? was.expression : undefined);
    if (a.keys !== undefined) {
      const keys = keysFromNative(row, a.keys, w.layer, pointer, w.ac.settings.height, ctx, sample);
      if (keysReversed(w.layer.stretch)) this.reversedHold(a, e, pointer, w);
      return expression !== undefined ? { keys, owner: 'human', expression } : { keys, owner: 'human' };
    }
    const value = fromNative(row, a.value, ctx, sample);
    if (was !== undefined && !isAnimated(was)) return value;
    return expression !== undefined ? { k: value, expression } : { k: value };
  }

  /**
   * A hold a human set on a layer that plays backwards (P3-72). AE lists its keys against the comp (p43), so in the comp's order a hold stands on the in side of the
   * key it ends at, and holds that key's value from the key before: no IR key says that, and how AE plays an in side's hold was never measured. The track is the
   * human's like every changed one, so its keys stay as AE holds them, and this says the document and the preview read it without the hold. A side the build wrote
   * says nothing, by its place in the list.
   */
  reversedHold(a: RawProperty, e: RawProperty | undefined, pointer: string, w: LayerWalk): void {
    const sides = (p: RawProperty | undefined): string[] => (p?.keys ?? []).flatMap((k, i) => [k.ae?.interpIn === 'HOLD' ? `${i + 1} in` : '', k.ae?.interpOut === 'HOLD' ? `${i + 1} out` : '']).filter((x) => x !== '');
    const built = new Set(sides(e));
    const set = sides(a).filter((x) => !built.has(x));
    if (set.length === 0) return;
    this.items.push(item('needs-human', 'REVERSED_LAYER_HOLD', `"${w.layer.name}" ${pointer}: a hold set in After Effects on a layer that plays backwards (stretch ${w.layer.stretch}%), which the document has no key for, so it and the preview read this track without the hold. Its keys stay as After Effects holds them, the human's track`, `${w.id} ${pointer}`, { keys: set }));
  }

  nestedFps(layer: Layer, row: MatchRow): number | undefined {
    if (row.mn !== 'ADBE Time Remapping' || layer.kind !== 'precomp') return undefined;
    return this.doc.comps.find((c) => c.id === layer.comp)?.fps;
  }

  // ---------------------------------------------------------------------------- what the typed model has no field for

  keepInExtra(node: PropertyGroup | RawProperty, aPath: string[], w: LayerWalk): void {
    (w.layer.extra ??= []).push(extraAt(aPath.slice(0, -1), node, w.fps));
  }

  /** A leaf or a fixed group nothing expected: at AE's default it is nobody's work, and otherwise a human's, kept in `extra` (P3-9). */
  notTyped(a: PropertyGroup | RawProperty, aPath: string[], w: LayerWalk, ePath?: string[]): void {
    if (isGroup(a)) {
      if (a.mn === MATERIALS) return;
      if (a.enabled === false) this.untyped(a, aPath, w);
      else {
        const indexed = lookup(a.mn)?.indexed === true;
        a.children.forEach((c, i) => {
          const next = [...aPath, indexed ? `${c.mn}:${i + 1}` : c.mn];
          if (holdsItems(a.mn) && isGroup(c)) this.humanItem(c, aPath, next, w);
          else this.notTyped(c, next, w, ePath === undefined || indexed ? undefined : [...ePath, c.mn]);
        });
      }
      return;
    }
    if (a.type === 'NoValue' || a.mn === 'ADBE Vector Grad Colors') return;
    if (a.mn === 'ADBE Time Remapping' && w.layer.kind === 'precomp') {
      // the IR holds it, and a build that wrote none has nothing to read it against
      (w.layer as { timeRemap?: unknown }).timeRemap = this.animated(lookup(a.mn) as MatchRow, a, undefined, '/timeRemap', w);
      this.change(w.id, '/timeRemap', aPath, 'keys');
      return;
    }
    if (a.mn === 'ADBE Anchor Point' && w.layer.kind === 'text') {
      this.solvedAnchor(a, aPath, w.layer, w);
      return;
    }
    if (a.keys === undefined && a.expression === undefined) {
      const seen = atDefault(a.mn, a.type, a.value, lookup(a.mn)?.default);
      if (seen === true) {
        this.counts.defaults++;
        return;
      }
      if (seen === undefined) {
        this.uncompared.push({ id: w.id, pointer: aPath.join('/'), reason: 'neither the typed model nor a default says what this leaf should read' });
        return;
      }
    }
    this.untyped(a, aPath, w, 'its value', this.fieldOf(ePath, w.layer) ?? aPath.join('/'));
  }

  /**
   * A box a build cannot pin (vAlign CENTER or BOTTOM, or no first baseline to pin to): the runtime reads where AE set the first baseline and writes the anchor from it, so expected leaves the leaf
   * out (leaves.ts anchorUnknown) and only the run knows it, by baselineLocs. Without a run nothing says what it should read, which is said (kitchen fixture, real AE).
   */
  solvedAnchor(a: RawProperty, aPath: string[], layer: Extract<Layer, { kind: 'text' }>, w: LayerWalk): void {
    const y = this.solved[w.id];
    // the document the run placed, not this one: a human's justification stands in the IR by now, and it moved no anchor. On the second read such a box is unplaced (placeMoved), so
    // the rebuild holds AE's anchor and nothing reaches here
    const leaf = (w.built.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup | undefined)?.children.find((c) => c.mn === 'ADBE Text Document') as RawProperty | undefined;
    const doc = (leaf?.value ?? leaf?.keys?.[0]?.v) as { box?: { size: number[] }; justification?: number } | undefined;
    const box = doc?.box;
    if (y === undefined || box === undefined || a.keys !== undefined) {
      if (a.keys === undefined && a.expression === undefined) this.uncompared.push({ id: w.id, pointer: '/transform/anchor', reason: 'the run places this box by what it read and no run was read, so nothing says what its anchor should read' });
      else this.untyped(a, aPath, w, a.keys !== undefined ? 'keys' : 'an expression', '/transform/anchor');
      return;
    }
    if (a.expression !== undefined || !sameValue(a.type, a.value, [boxAnchorX(box.size[0] as number, doc?.justification ?? 0), y, 0])) this.untyped(a, aPath, w, a.expression !== undefined ? 'an expression' : 'a value', '/transform/anchor');
  }

  untyped(a: PropertyGroup | RawProperty, aPath: string[], w: LayerWalk, what = 'its value', pointer = aPath.join('/'), keys?: number[], members?: string[]): void {
    this.counts.notTyped++;
    this.keepInExtra(a, aPath, w);
    this.change(w.id, pointer, aPath, 'untyped', keys, members);
    this.items.push(item('warn', 'HUMAN_NOT_TYPED', `"${w.layer.name}" ${aPath[aPath.length - 1] as string}: ${what} changed in After Effects and the IR has no field for it, so it stays there, kept in extra`, `${w.id} ${pointer}`, { path: aPath }));
  }

  /** A human's item in an indexed group passes through in `extra`, with a row (P3-9). */
  humanItem(a: PropertyGroup, parent: string[], aPath: string[], w: LayerWalk): void {
    this.counts.notTyped++;
    (w.layer.extra ??= []).push(extraAt(parent, a, w.fps));
    this.change(w.id, aPath.join('/'), aPath, 'item-added');
    this.items.push(item('info', 'HUMAN_ITEM_ADDED', `"${w.layer.name}": ${a.name ?? a.mn} is a human's, and passes through in extra`, `${w.id} ${aPath.join('/')}`, { path: aPath }));
  }

  /** What a build made and AE no longer holds: an indexed item or a style leaves its list, a property an animator or a layer can do without its field, and nothing else can go. */
  itemRemoved(e: PropertyGroup | RawProperty, ePath: string[], w: LayerWalk): void {
    const last = ePath[ePath.length - 1] as string;
    const style = STYLE_KIND.get(e.mn);
    const pointer = style !== undefined ? `/styles/${style}` : isGroup(e) && /:\d+$/.test(last) ? groupPointer(ePath) : this.pointerOf(ePath, w.layer);
    const held = pointer === null ? undefined : resolve(w.layer, pointer);
    const optional = pointer !== null && (/^\/animators\/\d+\/props\//.test(pointer) || pointer === '/timeRemap');
    if (held !== undefined && Array.isArray(held.parent)) {
      const list = held.parent as unknown as unknown[];
      const gone = held.value;
      this.removals.push(() => {
        const at = list.indexOf(gone);
        if (at >= 0) list.splice(at, 1);
      });
      if (pointer?.startsWith('/masks/') === true) notDerived(w.layer);
    } else if (held !== undefined && optional) this.removals.push(() => void delete held.parent[held.key]);
    else if (isGroup(e)) return this.walkGone(e, ePath, w);
    else return this.untyped(e, ePath, w, 'it is gone, which', pointer ?? ePath.join('/'));
    this.change(w.id, pointer ?? ePath.join('/'), ePath, 'item-removed');
    this.items.push(item('info', 'HUMAN_ITEM_REMOVED', `"${w.layer.name}": ${e.mn} is gone from After Effects`, `${w.id} ${ePath.join('/')}`, { path: ePath }));
  }

  /** A fixed group gone: what stood in it is gone, one by one. */
  walkGone(e: PropertyGroup, ePath: string[], w: LayerWalk): void {
    const indexed = lookup(e.mn)?.indexed === true;
    e.children.forEach((c, i) => this.itemRemoved(c, [...ePath, indexed ? `${c.mn}:${i + 1}` : c.mn], w));
  }

  // ---------------------------------------------------------------------------- a layer nothing in the ancestor holds

  humanLayer(a: ExportLayer, ac: ExportComp, comp: Comp): Layer {
    const fps = ac.settings.fps;
    const id = this.idOf(a.identity.token);
    const copyOf = this.identity.copies.get(id);
    if (!this.kept.has(id)) {
      this.items.push(item('info', 'HUMAN_LAYER_ADDED', `"${a.identity.name}" is a human's, in comp ${ac.id}${copyOf !== undefined ? `, a copy of ${copyOf}` : ''}`, id, { comp: ac.id, ...(copyOf !== undefined ? { copyOf } : {}) }));
      this.added.push({ id, comp: comp.id, ...(copyOf !== undefined ? { copyOf } : {}) });
    }
    const layer = this.typedLayer(a, id, fps, ac);
    this.byId.set(id, { layer, comp });
    return layer;
  }

  typedLayer(a: ExportLayer, id: string, fps: number, ac: ExportComp): Layer {
    const f = a.flags;
    const base = {
      id,
      name: a.identity.name,
      role: 'content' as const,
      inPoint: toFrames(f.inPoint, fps),
      outPoint: toFrames(f.outPoint, fps),
      startTime: toFrames(f.startTime, fps),
      ae: { label: f.label, shy: f.shy, guide: f.guide, locked: f.locked, enabled: f.enabled, solo: f.solo, collapse: f.collapse, motionBlur: f.motionBlur, dimensionsSeparated: f.dimensionsSeparated } as Layer['ae'],
      blend: f.blend,
      transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } } as Layer['transform'],
      opacity: { k: 100 } as Layer['opacity'],
      masks: [] as Mask[],
      effects: [],
      styles: [],
      markers: this.humanMarkers(markersOf(a), fps),
      extra: [stripPlayed(a.props, fps)],
      createdBy: { stage: 'ae' as const },
    };
    if (f.stretch !== 100) (base as { stretch?: number }).stretch = f.stretch;
    if (f.parent !== null) (base as { parent?: string }).parent = this.idOf(f.parent);
    if (f.matte !== null) (base as { matte?: Layer['matte'] }).matte = { source: this.idOf(f.matte.source), type: f.matte.type as NonNullable<Layer['matte']>['type'] };
    if (a.identity.comment !== '') base.ae.comment = a.identity.comment;
    const layer = this.kindOf(a, base, id, ac);
    this.typedTransform(a, layer, ac, fps);
    return layer;
  }

  kindOf(a: ExportLayer, base: Record<string, unknown>, id: string, ac: ExportComp): Layer {
    const source = a.source;
    switch (source?.kind) {
      case 'shape':
        return { ...base, kind: 'shape', contents: this.typedContents(a, id, ac) } as unknown as Layer;
      case 'text':
        return { ...base, kind: 'text', doc: this.typedDoc(a, ac), animators: [], pivot: 'firstBaseline' } as unknown as Layer;
      case 'precomp':
        return { ...base, kind: 'precomp', comp: source.comp } as unknown as Layer;
      case 'solid':
      case 'adjustment':
      case 'footage':
        return { ...base, kind: source.kind, footage: this.footageFor(a, id) } as unknown as Layer;
      case 'null':
        return { ...base, kind: 'null' } as unknown as Layer;
      default:
        // a camera, a light: AE holds it, the union does not, and an update never rebuilds it (P3-16)
        this.counts.notTyped++;
        this.items.push(item('info', 'HUMAN_NOT_TYPED', `"${a.identity.name}" is a ${source?.kind ?? 'layer'} the IR has no kind for: a null stands for it, its export in extra`, id));
        return { ...base, kind: 'null' } as unknown as Layer;
    }
  }

  footageFor(a: ExportLayer, id: string): string {
    const s = a.source as NonNullable<ExportLayer['source']>;
    const footageId = derivedId('footage', id);
    const width = s.width ?? 1, height = s.height ?? 1;
    const color = (s.color ?? [0, 0, 0]).slice(0, 3) as [number, number, number];
    this.doc.footage.push({ id: footageId, name: s.name ?? a.identity.name, source: s.kind === 'footage' ? { kind: 'placeholder', width, height } : { kind: 'solid', color, width, height } });
    return footageId;
  }

  typedTransform(a: ExportLayer, layer: Layer, ac: ExportComp, fps: number): void {
    const group = a.props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup | undefined;
    if (group === undefined) return;
    const w = { id: layer.id, layer, comp: null as unknown as Comp, ac, fps, place: { fps, stretch: layer.stretch ?? 100, startTime: layer.startTime }, mapped: (t: number) => t, slid: false, expectedStretch: layer.stretch ?? 100, separation: false, paints: new Map(), token: a.identity.token, live: a, built: a } satisfies LayerWalk;
    for (const c of group.children) {
      if (isGroup(c)) continue;
      const row = lookup(c.mn);
      if (!row?.ir) continue;
      const held = resolve(layer, row.ir === '/transform/position/x' || row.ir === '/transform/position/y' ? '/transform/position' : row.ir);
      if (held === undefined) continue;
      if (layer.kind === 'text' && row.ir === '/transform/anchor' && c.keys !== undefined) {
        // the export in extra holds them: the IR's text anchor takes no keys, and a built layer's goes the same way (P3-36)
        this.counts.notTyped++;
        this.items.push(item('warn', 'HUMAN_NOT_TYPED', `"${layer.name}" ADBE Anchor Point: keys changed in After Effects and the IR has no field for them, so they stay there, kept in extra`, `${layer.id} /transform/anchor`));
        // the comp's first key, as AE plays it from the start: on a negative stretch AE lists that one last (p43), as the rest of this layer's keys are read
        held.parent[held.key] = { k: fromNative(row, inComp(c.keys, layer.stretch ?? 100)[0]?.v, this.ctx(fps), [0, 0]) };
        continue;
      }
      if (row.ir.endsWith('/x') || row.ir.endsWith('/y')) {
        const t = layer.transform as { position: unknown };
        const sep = (isAnimated(t.position) ? { separated: true } : t.position) as Record<string, unknown>;
        sep[row.ir.slice(-1)] = this.animated(row, c, undefined, row.ir, w);
        t.position = sep;
      } else held.parent[held.key] = this.animated(row, c, held.value, row.ir, w);
    }
  }

  typedDoc(a: ExportLayer, ac: ExportComp): unknown {
    const leaf = (a.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup | undefined)?.children.find((c) => c.mn === 'ADBE Text Document') as RawProperty | undefined;
    const ctx = this.ctx(ac.settings.fps);
    if (leaf?.value !== undefined) return { k: textFromNative(leaf.value as Record<string, unknown>, ctx) };
    if (leaf?.keys !== undefined) return { keys: inComp(leaf.keys, a.flags.stretch).map((k) => ({ ...k, t: toFrames(k.t, ctx.fps), v: textFromNative(k.v as Record<string, unknown>, ctx) })), owner: 'human' };
    return { k: textFromNative({ text: '' }, ctx) };
  }

  /** A human's shape: the items the union holds typed, by the IR field of each row. An item it does not hold ends the typing, and the export in extra still has it all. */
  typedContents(a: ExportLayer, id: string, ac: ExportComp): ShapeItem[] {
    const root = a.props.children.find((c) => c.mn === 'ADBE Root Vectors Group') as PropertyGroup | undefined;
    if (root === undefined) return [];
    const fps = ac.settings.fps;
    const ctx = this.ctx(fps);
    // a speed back in IR units per comp second, as keysFromNative takes a built track's: AE keeps one per layer second, signed on a negative stretch (L-40, P3-25), a path's per segment
    const stretch = a.flags.stretch;
    const back = (row: MatchRow, type: string): number => {
      const kind = rawTypeInfo(type).kind;
      const unit = stretch !== 0 && stretch !== 100 && kind !== 'shape' ? 100 / stretch : 1;
      return (kind === 'spatial' || kind === 'color' ? Math.abs(unit) : unit) / valueScale(row, ctx);
    };
    const items = (group: PropertyGroup, at: string): ShapeItem[] | null => {
      const out: ShapeItem[] = [];
      for (const [n, c] of group.children.entries()) {
        if (!isGroup(c)) continue;
        const one = typed(c, `${at}:${n}`);
        if (one === null) return null;
        out.push(one);
      }
      return out;
    };
    const fields = (g: PropertyGroup, into: Record<string, unknown>): void => {
      for (const c of g.children) {
        if (isGroup(c) || !c.mn) continue;
        const row = lookup(c.mn);
        const field = row?.ir?.split('/').pop();
        if (row === undefined || field === undefined) continue;
        into[field] = c.keys !== undefined ? { keys: inComp(c.keys, a.flags.stretch).map((k) => ({ t: toFrames(k.t, fps), v: fromNative(row, k.v, ctx), ...(k.ae ? { ae: scaleSpeeds(k.ae, back(row, c.type)) } : {}) })), owner: 'human' } : { k: fromNative(row, c.value, ctx) };
      }
    };
    const plain = (o: Record<string, unknown>, f: string, fallback: unknown): void => {
      const v = o[f] as { k?: unknown } | undefined;
      o[f] = v?.k ?? fallback;
    };
    const typed = (g: PropertyGroup, at: string): ShapeItem | null => {
      const base: Record<string, unknown> = { id: `${id}#${at}`, name: g.name ?? g.mn, enabled: g.enabled !== false };
      switch (g.mn) {
        case 'ADBE Vector Group': {
          const list = g.children.find((c) => c.mn === 'ADBE Vectors Group') as PropertyGroup | undefined;
          const inner = list === undefined ? [] : items(list, at);
          if (inner === null) return null;
          const transform: Record<string, unknown> = {};
          const xf = g.children.find((c) => c.mn === 'ADBE Vector Transform Group') as PropertyGroup | undefined;
          if (xf !== undefined) fields(xf, transform);
          for (const [f, fallback] of [['anchor', [0, 0]], ['position', [0, 0]], ['scale', [100, 100]], ['rotation', 0], ['opacity', 100], ['skew', 0], ['skewAxis', 0]] as const) transform[f] ??= { k: fallback };
          return { ...base, kind: 'group', items: inner, transform } as unknown as ShapeItem;
        }
        case 'ADBE Vector Shape - Group': {
          const o: Record<string, unknown> = { ...base, kind: 'path' };
          fields(g, o);
          plain(o, 'direction', 1);
          o['path'] ??= { k: { closed: true, v: [], i: [], o: [] } };
          return o as unknown as ShapeItem;
        }
        case 'ADBE Vector Shape - Rect': {
          const o: Record<string, unknown> = { ...base, kind: 'rect' };
          fields(g, o);
          plain(o, 'direction', 1);
          return o as unknown as ShapeItem;
        }
        case 'ADBE Vector Shape - Ellipse': {
          const o: Record<string, unknown> = { ...base, kind: 'ellipse' };
          fields(g, o);
          plain(o, 'direction', 1);
          return o as unknown as ShapeItem;
        }
        case 'ADBE Vector Graphic - Fill': {
          const o: Record<string, unknown> = { ...base, kind: 'fill' };
          fields(g, o);
          plain(o, 'fillRule', 1);
          delete o['blend'];
          return o as unknown as ShapeItem;
        }
        case 'ADBE Vector Graphic - Stroke': {
          const o: Record<string, unknown> = { ...base, kind: 'stroke' };
          fields(g, o);
          for (const [f, fallback] of [['cap', 1], ['join', 1], ['miterLimit', 4]] as const) plain(o, f, fallback);
          delete o['blend'];
          return o as unknown as ShapeItem;
        }
        default:
          return null;
      }
    };
    return items(root, '0') ?? [];
  }
}

/** What the compare reads of one pair of leaves (Overlay.readLeaf). */
interface LeafRead {
  pointer: string | null;
  a: RawProperty; // AE's leaf as compared
  depthMoved: boolean;
  keys: number[] | null; // null: nothing moved
  typed: boolean;
  compared: number; // keys compared
  off: boolean; // its expression is switched off
  expressionMoved: boolean;
}

interface LayerWalk {
  id: string;
  layer: Layer;
  comp: Comp;
  ac: ExportComp;
  fps: number;
  place: KeyPlace;
  mapped: (t: number) => number; // an expected time on where the layer stands now
  slid: boolean;
  expectedStretch: number;
  separation: boolean; // Separate Dimensions changed in AE, so Position has no pair in the walk
  paints: Map<PropertyGroup, PaintStops>;
  token: string;
  live: ExportLayer; // the layer as AE holds it
  built: ExportLayer; // as the build expected it
}

/**
 * AE holds no static Time Remapping: a build parks one key at the layer's start and writes it (AEB.writeTimeRemap, keepOne), so what stands there, LINEAR both ways, is a static value (kitchen fixture,
 * real AE). A key anywhere else, or of another shape, is a human's, and reads as keys.
 */
function oneRemapKey(e: RawProperty, a: RawProperty, start: number, rule: number): RawProperty {
  if (e.mn !== 'ADBE Time Remapping' || e.keys !== undefined || a.keys?.length !== 1) return a;
  const key = a.keys[0] as Keyframe<unknown>;
  const ae = key.ae;
  if (Math.abs(key.t - start) > rule || ae?.interpIn !== 'LINEAR' || ae.interpOut !== 'LINEAR' || ae.temporalContinuous === true || ae.temporalAutoBezier === true) return a;
  const { keys: _keys, ...rest } = a;
  return { ...rest, value: key.v };
}

/** Whether a text's members that move what a build makes of its anchor moved: its box, or the justification of a box text, from which a build works the anchor's x out (10.13). */
function placeMoved(fields: readonly string[], a: unknown, e: unknown): boolean {
  const boxed = (v: unknown): boolean => v !== null && typeof v === 'object' && (v as { box?: unknown }).box !== undefined;
  return fields.includes('box') || (fields.includes('justification') && (boxed(a) || boxed(e)));
}

/** Keys as the IR holds them: on a negative stretch AE's list runs against the comp (p43), and a human's layer takes the same rule as a built one (P3-36). */
function inComp(keys: readonly Keyframe<unknown>[], stretch: number): readonly Keyframe<unknown>[] {
  return keysReversed(stretch) ? flipKeys(keys) : keys;
}

/** Whether a marker holds what the IR has no field for: a default stays out of an export (P3-39). */
function markerNotHeld(m: ExportMarker): boolean {
  return MARKER_ATTRS.some((f) => m[f] !== undefined);
}

/** Two values of one member, in the only two forms the table holds. */
function sameAttr(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) ? a.join() === b.join() : typeof a === 'number' && typeof b === 'number' ? sameNumber(a, b) : a === b;
}

/** What a list of masks was derived from stops being true once a human touches one, and lint reads the list as a whole (10.11). */
function notDerived(layer: Layer): void {
  for (const m of layer.masks) delete m.derivedFrom;
}

/** Frames of a layer at another rate: AE keeps seconds, so nothing here is a change, and what `baked` says of the old frames goes. */
function rescaleLayer(layer: Layer, from: number, to: number): void {
  const on = (t: number): number => toFrames(t / from, to);
  layer.startTime = on(layer.startTime);
  layer.inPoint = on(layer.inPoint);
  layer.outPoint = on(layer.outPoint);
  rescaleMarkers(layer.markers, from, to);
  walkTracks(layer, (track) => {
    for (const key of track.keys) key.t = on(key.t);
    const held = track as unknown as { authored?: unknown; baked?: unknown; unbaked?: unknown };
    delete held.authored;
    delete held.baked;
    delete held.unbaked;
  });
}

function rescaleMarkers(markers: Marker[], from: number, to: number): void {
  for (const m of markers) {
    m.t = toFrames(m.t / from, to);
    if (m.duration !== undefined) m.duration = toFrames(m.duration / from, to);
  }
}

/** The IR list an indexed parent's children stand in. */
function listPointer(path: readonly string[]): string | null {
  const parent = groupPointer(path);
  const last = path[path.length - 1];
  if (last === 'ADBE Mask Parade') return '/masks';
  if (last === 'ADBE Effect Parade') return '/effects';
  if (last === 'ADBE Root Vectors Group') return '/contents';
  if (last === 'ADBE Text Animators') return '/animators';
  if (last === 'ADBE Text Selectors') return `${parent as string}/selectors`;
  if (last === 'ADBE Vectors Group') return `${parent as string}/items`;
  return null;
}

function markersOf(l: ExportLayer): ExportMarker[] {
  const leaf = l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty | undefined;
  return (leaf?.value ?? []) as ExportMarker[];
}

/** The marker leaf stands first in a root's children and in no index. */
function markerShift(g: PropertyGroup): number {
  return g.children.some((c) => c.mn === 'ADBE Marker') ? 1 : 0;
}

function sameComment(a: string, b: string): boolean {
  const norm = (s: string): string => s.replace(/\r\n|\n/g, '\r');
  return norm(a) === norm(b);
}

/**
 * What AE said of a leaf it could not give whole, on every layer of the export, a human's included: a text whose runs the exporter could not read (the document keeps the runs it held,
 * and a human's per-character edit there is not seen), and an enabled expression AE evaluated to an error (section 6, p55). Both are warns: neither is a refusal of the animator's project.
 */
function aeSays(actual: ExportDoc): ReportItem[] {
  const out: ReportItem[] = [];
  for (const comp of actual.comps) {
    for (const layer of comp.layers) {
      const id = layer.identity.token.startsWith('aeb:') ? layer.identity.token.slice(4) : layer.identity.token;
      const stack: { g: PropertyGroup | RawProperty; path: string[] }[] = [{ g: layer.props, path: [] }];
      while (stack.length > 0) {
        const { g, path } = stack.pop() as { g: PropertyGroup | RawProperty; path: string[] };
        if ('children' in g) {
          for (let i = g.children.length - 1; i >= 0; i--) stack.push({ g: g.children[i] as PropertyGroup | RawProperty, path: [...path, (g.children[i] as RawProperty).mn] });
          continue;
        }
        if (g.type === 'TextDocument') {
          const why = [g.value, ...(g.keys ?? []).map((k) => k.v)].map(runsUnread).find((w) => w !== undefined);
          if (why !== undefined) out.push(item('warn', 'TEXT_RUNS_UNREAD', `"${layer.identity.name}" in comp "${comp.name}": the exporter could not read the runs of its text (${why}), so the document keeps the runs it held and a per-character edit in After Effects is not seen; set the styles of that text in After Effects again after the update, or read it on After Effects 24.3 or later`, `${id} /doc`, { reason: why, comp: comp.id }));
        }
        if (g.expressionError !== undefined) out.push(item('warn', 'EXPRESSION_ERROR', `"${layer.identity.name}" in comp "${comp.name}" ${path.join(' > ')}: After Effects evaluates its expression to an error, and plays the value under it: ${g.expressionError}`, `${id} ${path.join('/')}`, { path, error: g.expressionError, expression: g.expression, comp: comp.id }));
      }
    }
  }
  return out;
}

function sourceOf(ancestor: AeirProject, actual: ExportDoc, shifted: Record<string, Record<string, string[]>>, identity: Identity): SourceInfo {
  const started = actual.timing?.startedAt;
  const source: SourceInfo = { kind: 'ae', appVersion: actual.app.version, exportedAt: started !== undefined ? new Date(started).toISOString() : '', from: ancestor.meta.source };
  const base = actual.buildId ?? ancestor.meta.buildId;
  if (base !== undefined) source.base = base;
  if (Object.keys(shifted).length > 0) source.shifted = shifted;
  source.ids = identity.ids;
  source.exportSha256 = exportSha256(actual);
  return source;
}

/** What an update build finds export A by and checks it against: the sha256 of the export as read, JSON.stringify of it. */
export function exportSha256(actual: ExportDoc): string {
  return createHash('sha256').update(JSON.stringify(actual)).digest('hex');
}

/**
 * The human's work as a document (P3-4): `ancestor` is the snapshot's ancestor (P3-3), `expected` its expected.export.json, `actual` what the
 * exporter read, and `gradients` the streams of the saved project by token and paint. Nothing is read from disk.
 */
export function readExport(ancestor: AeirProject, expected: ExportDoc, actual: ExportDoc, gradients: Record<string, PaintStops[]> = {}, opts: ReadExportOptions = {}): ReadExportResult {
  const identity = decideIdentity({
    expected,
    actual,
    records: opts.records ?? null,
    kept: opts.kept ?? new Set(),
    // a dry run of the one walk there is, on a copy of that layer alone
    differing: (hit, holder, comp) => {
      const id = hit.layer.identity.token.slice(4);
      const held = ancestor.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
      const home = ancestor.comps.find((c) => c.id === hit.comp.id) as Comp;
      const dry = new Overlay({ ...ancestor, comps: [{ ...home, layers: [held] }] }, expected, { export: actual, ids: { layers: {}, comps: {} }, copies: new Map(), held: new Map(), items: [], record: null, notWalked: new Set() }, {}, {});
      dry.overlayLayer(hit.layer, holder, dry.doc.comps[0]?.layers[0] as Layer, comp, dry.doc.comps[0] as Comp, hit.comp.settings.fps);
      return dry.changes.length;
    },
  });
  return overlaid(ancestor, expected, identity, gradients, opts);
}

/** The overlay on an export whose identity is decided, which is what the second read runs too. */
export function overlaid(ancestor: AeirProject, expected: ExportDoc, identity: Identity, gradients: Record<string, PaintStops[]>, opts: ReadExportOptions): ReadExportResult {
  const o = new Overlay(ancestor, expected, identity, gradients, opts);
  const actual = identity.export;
  o.items.push(...identity.items);
  o.run();
  o.items.push(...aeSays(actual));
  o.doc.meta.source = sourceOf(ancestor, actual, o.shifted, identity);
  const rooted = new Set([...(actual.roots ?? []), ...actual.comps.map((c) => c.id)]);
  const missingRoots = actual.rootsBy === 'marker' ? [] : (expected.roots ?? expected.comps.map((c) => c.id)).filter((id) => !rooted.has(id));
  const filtered = actual.filtered ?? {};
  const { modified = 0, ...left } = filtered;
  o.counts.filtered += Object.values(left).reduce((n, x) => n + x, 0);
  // an untouched build reads some of these as modified too (5 on the section 7 example), and no finding comes of it: what a filter leaves out is not detected
  if (Object.keys(left).length > 0) o.items.push(item('info', 'AE_FILTERED', `the exporter left out ${Object.entries(left).map(([k, v]) => `${v} ${k}`).join(', ')}${modified > 0 ? `, ${modified} of them read as modified` : ''}: no document holds these and no change to them is detected. What no export reads: ${NOT_READ}`, undefined, filtered));
  const unjoined = o.uncompared.find((u) => u.warn === true);
  if (o.uncompared.length > 0) o.items.push(item(unjoined !== undefined ? 'warn' : 'info', 'AE_UNCOMPARED', `${o.uncompared.length} thing(s) could not be compared, so nothing here says they stand: ${(unjoined ?? o.uncompared[0])?.reason}`, undefined, { uncompared: o.uncompared.slice(0, 50) }));
  o.items.push(item('info', 'HUMAN_CHANGES', `${o.changes.length} human change(s), ${o.added.length} layer(s) added, ${o.deleted.length} deleted, ${o.moved.length} moved; ${o.counts.leaves} leaves and ${o.counts.keys} keys compared across ${o.counts.layers} layers`, undefined, { ...o.counts, changes: o.changes.slice(0, 200).map((c) => `${c.id}${c.pointer}`) }));
  return { doc: o.doc, changes: o.changes, added: o.added, deleted: o.deleted, moved: o.moved, missingRoots, uncompared: o.uncompared, counts: o.counts, items: o.items, identity };
}
