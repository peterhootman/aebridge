// readExport (P3-4): an export written over a copy of the ancestor, not a document read from the export. It joins the export to
// expected.export.json by token and path, compares in AE units through tolerance.ts, and only what differs is written, in IR units,
// through inverse.ts. A leaf that did not move keeps the ancestor's representation exactly, handles, `authored`, `baked` and `unbaked`
// included, because AE returns none of those. A changed one loses all three, and a keyed track gets owner 'human', since `aeb motion bake` after
// `unbake` would otherwise erase a human nudge.
//
// The join is doc-wide, not per comp (P3-7): a layer that moved comp through a precompose is that layer, in its new comp. A layer's times are
// read on its own terms (P3-10): a layer slid in AE is one change to startTime, and its keys and markers go with it unchanged. A layer counts as
// deleted only when its comp was walked, or the export went looking by marker and the comp was not there (P3-8), and one a run failed to build was
// never in AE. What the typed model cannot hold is counted, and a human's lands in `extra` with a row (P3-9): not typed is not lost.
import { lookup, type MatchRow } from '../ae/matchnames.ts';
import type { PaintStops } from '../ae/rifx.ts';
import { keysReversed, pointSpeedTrip, trackSpeedUnit } from '../ae/track-info.ts';
import { fromMatchPath, plainPointer, parsePointer, TypedMapError } from '../ae/typed-map.ts';
import { scaleFor, targetMeasured } from '../build/expected.ts';
import type { AeirProject, Comp, ExportComp, ExportDoc, ExportLayer, ExportMarker, FontRef, GradientStops, Keyframe, Layer, Marker, Mask, PropertyGroup, RawProperty, ReportItem, ShapeItem, SourceInfo, TextDocument } from '../ir/types.ts';
import { inCompOrder } from '../motion/check.ts';
import { derivedId } from '../plan/util.ts';
import { walkTracks } from '../shared/compile.ts';
import { rawTypeInfo } from '../shared/kinds.ts';
import { align } from './align.ts';
import { fromNative, keysFromNative, textFromNative, toFrames, type InverseContext } from './inverse.ts';
import { atDefault, keysThatDiffer, type KeyPlace, sameBackground, sameNumber, sameStops, sameValue, textFieldsThatDiffer, timeRule } from './tolerance.ts';

export interface OverlayChange {
  id: string; // the layer's or comp's id
  pointer: string; // relative to it: an IR pointer, or the matchName path where the IR has none
  path: string[]; // the live AE path as exported (P3-9); empty for what is no property
  kind: 'leaf' | 'keys' | 'flag' | 'identity' | 'group' | 'comp' | 'stack' | 'untyped' | 'item-added' | 'item-removed' | 'stops';
  keys?: number[]; // the ordinals that moved, in the comp's order
}

export interface OverlayUncompared {
  id: string;
  pointer: string;
  reason: string;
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
}

export interface ReadExportOptions {
  failed?: ReadonlySet<string>; // tokens the run could not build (run.json): the snapshot lists them, AE never had them
  kept?: ReadonlySet<string>; // ids the last merge disabled (merge.removedLayers): they stand in AE and in no ancestor, and are no human's
}

const STAGE = 'ae';
const MATERIALS = 'ADBE Vector Materials Group';
const PAINTS = new Set(['ADBE Vector Graphic - G-Fill', 'ADBE Vector Graphic - G-Stroke']);
const OWN_MARKER = /^(aeb conflict:|needs-human:|AEB FAILED AT|spring k=)/;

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
  return inner as PropertyGroup;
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
  // a removal waits until every write through the ancestor's indices is done
  readonly removals: (() => void)[] = [];

  constructor(ancestor: AeirProject, expected: ExportDoc, actual: ExportDoc, gradients: Record<string, PaintStops[]>, opts: ReadExportOptions) {
    this.doc = structuredClone(ancestor);
    this.expected = expected;
    this.actual = actual;
    this.gradients = gradients;
    this.failed = opts.failed ?? new Set();
    this.kept = opts.kept ?? new Set();
    const target = ancestor.meta.aeTarget ?? '26.5';
    const os = /^win/i.test(actual.app.os) ? 'win' : 'mac';
    this.scale = scaleFor(target, os);
    const version = parseFloat(target);
    this.version = Number.isFinite(version) ? version : 26.5;
    this.boxMembers = targetMeasured(target, os);
    for (const f of this.doc.fonts) this.fonts.set(f.id, f);
    for (const comp of this.doc.comps) for (const layer of comp.layers) this.byId.set(layer.id, { layer, comp });
  }

  change(id: string, pointer: string, path: readonly string[], kind: OverlayChange['kind'], keys?: number[]): void {
    this.changes.push({ id, pointer, path: [...path], kind, ...(keys !== undefined ? { keys } : {}) });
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
    for (const ac of this.actual.comps) {
      const ec = expectedComp.get(ac.id);
      const comp = this.compFor(ac, ec);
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
        }
        this.overlayLayer(hit.layer, al, held.layer, ac, comp);
        return held.layer;
      };
      for (const al of ac.layers) stack.push(place(al));
      if (ec !== undefined) this.compareStack(ec, ac);
      (comp as { layers: Layer[] }).layers = stack;
    }
    this.afterWalk(wanted, seen);
    for (const remove of this.removals.reverse()) remove();
  }

  afterWalk(wanted: Map<string, { comp: ExportComp; layer: ExportLayer }>, seen: Set<string>): void {
    const walked = new Set(this.actual.comps.map((c) => c.id));
    // the exporter looks for the build's comps across the project, so one it did not find is gone from it (P3-8). Only a stand-in says nothing
    const gone = this.actual.rootsBy === 'marker' ? this.expected.comps.filter((c) => !walked.has(c.id)) : [];
    for (const c of gone) walked.add(c.id);
    for (const [token, { comp, layer }] of wanted) {
      if (seen.has(token)) continue;
      const id = this.idOf(token);
      const held = this.byId.get(id);
      if (this.failed.has(token)) {
        this.uncompared.push({ id, pointer: '', reason: 'the run could not build this layer, so After Effects never held it' });
        if (held) held.comp.layers.splice(Math.min(comp.layers.indexOf(layer), held.comp.layers.length), 0, held.layer);
      } else if (walked.has(comp.id)) {
        this.deleted.push(id);
        this.change(id, '', [], 'identity');
        this.items.push(item('info', 'HUMAN_LAYER_DELETED', `"${layer.identity.name}" is gone from comp ${comp.id}, which the export walked: a human deleted it`, id));
      } else {
        this.uncompared.push({ id, pointer: '', reason: `its comp ${comp.id} was not walked, which says nothing about it` });
      }
    }
    for (const c of gone) {
      this.change(c.id, '', [], 'comp');
      this.items.push(item('info', 'HUMAN_COMP_DELETED', `comp "${c.name}" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its ${c.layers.length} layer(s) read as deleted, but for any that moved out of it`, c.id));
      this.doc.comps = this.doc.comps.filter((x) => x.id !== c.id);
    }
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
    this.doc.comps.push(comp);
    this.items.push(item('info', 'HUMAN_COMP_ADDED', `comp "${ac.name}" is a human's${ac.copyOf !== undefined ? `, a copy of ${ac.copyOf}` : ''}`, ac.id, ac.copyOf !== undefined ? { copyOf: ac.copyOf } : undefined));
    return comp;
  }

  compareComp(ec: ExportComp, ac: ExportComp, comp: Comp): void {
    const fps = ec.settings.fps;
    const seconds = timeRule({ fps, stretch: 100, startTime: 0 });
    const flag = (pointer: string, write: () => void): void => {
      this.change(comp.id, pointer, [], 'comp');
      write();
    };
    if (ac.name !== ec.name) flag('/name', () => void (comp.name = ac.name));
    if (ac.comment !== undefined && ec.comment !== undefined && ac.comment !== ec.comment) flag('/comment', () => void (comp.comment = ac.comment as string));
    if (ac.label !== undefined && ec.label !== undefined && ac.label !== ec.label) flag('/label', () => void (comp.label = ac.label as number));
    const a = ac.settings, e = ec.settings;
    if (a.width !== e.width) flag('/width', () => void (comp.width = a.width));
    if (a.height !== e.height) flag('/height', () => void (comp.height = a.height));
    if (!sameNumber(a.fps, e.fps)) flag('/fps', () => void (comp.fps = a.fps));
    if (Math.abs(a.duration - e.duration) > seconds) flag('/durationFrames', () => void (comp.durationFrames = toFrames(a.duration, a.fps)));
    if (!sameBackground(a.bgColor, e.bgColor)) flag('/bgColor', () => void (comp.bgColor = a.bgColor.slice(0, 3) as Comp['bgColor']));
    if (a.hideShyLayers !== e.hideShyLayers) flag('/hideShyLayers', () => void (comp.hideShyLayers = a.hideShyLayers));
    if (a.workArea.some((x, i) => Math.abs(x - (e.workArea[i] as number)) > seconds)) flag('/workArea', () => void (comp.workArea = [toFrames(a.workArea[0], a.fps), toFrames(a.workArea[1], a.fps)]));
    if (!this.sameMarkers(ec.markers, ac.markers, (t) => t, fps)) flag('/markers', () => void (comp.markers = this.keptMarkers(comp.markers, ac.markers, fps)));
  }

  /** The human's markers of an export in the IR's frames, what the pipeline wrote left out. */
  humanMarkers(list: readonly ExportMarker[], fps: number): Marker[] {
    return list.filter((m) => !ownMarker(m.comment)).map((m) => {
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

  sameMarkers(eList: readonly ExportMarker[], aList: readonly ExportMarker[], mapped: (t: number) => number, fps: number): boolean {
    const e = eList.filter((m) => !ownMarker(m.comment)), a = aList.filter((m) => !ownMarker(m.comment));
    if (e.length !== a.length) return false;
    const rule = timeRule({ fps, stretch: 100, startTime: 0 });
    return e.every((m, i) => {
      const g = a[i] as ExportMarker;
      const params = (x: ExportMarker): string => JSON.stringify(Object.entries(x.params ?? {}).sort(([p], [q]) => (p < q ? -1 : 1)));
      return Math.abs(g.t - mapped(m.t)) <= rule && g.comment === m.comment && Math.abs((g.duration ?? 0) - (m.duration ?? 0)) <= rule && (g.label ?? 0) === (m.label ?? 0) && params(g) === params(m);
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

  overlayLayer(e: ExportLayer, a: ExportLayer, layer: Layer, ac: ExportComp, comp: Comp): void {
    const id = layer.id;
    const fps = ac.settings.fps;
    const ef = e.flags, af = a.flags;
    const place: KeyPlace = { fps, stretch: af.stretch, startTime: af.startTime * fps };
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
    flag('/inPoint', Math.abs(af.inPoint - mapped(ef.inPoint)) > rule, () => void (layer.inPoint = toFrames(af.inPoint, fps)));
    flag('/outPoint', Math.abs(af.outPoint - mapped(ef.outPoint)) > rule, () => void (layer.outPoint = toFrames(af.outPoint, fps)));
    if (slid) {
      if (Math.abs(af.startTime - ef.startTime) > rule) this.change(id, '/startTime', [], 'flag');
      if (!sameNumber(af.stretch, ef.stretch)) this.change(id, '/stretch', [], 'flag');
      this.retime(layer, ef, af, fps, ac.settings.height);
    }
    const walk: LayerWalk = { id, layer, comp, ac, fps, place, mapped, slid, expectedStretch: ef.stretch, separation: ef.dimensionsSeparated !== af.dimensionsSeparated, paints: this.paintsOf(a), token: a.identity.token };
    if (walk.separation) this.separate(a, walk);
    this.walkGroup(e.props, a.props, [], [], walk);
    if (!this.sameMarkersOf(e, a, mapped, fps)) {
      layer.markers = this.keptMarkers(layer.markers, markersOf(a), fps);
      this.change(id, '/markers', ['ADBE Marker'], 'leaf');
    }
  }

  sameMarkersOf(e: ExportLayer, a: ExportLayer, mapped: (t: number) => number, fps: number): boolean {
    return this.sameMarkers(markersOf(e), markersOf(a), mapped, fps);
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
    if (keysReversed(ef.stretch) !== keysReversed(af.stretch)) return; // a reversal rewrites every key, and the walk reads them whole
    walkTracks(layer, (track, pointer) => {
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
    const same = es.kind === as.kind && es.name === as.name && es.width === as.width && es.height === as.height && (es.color === undefined || (as.color !== undefined && sameBackground(as.color, es.color)));
    if (same) return;
    this.counts.notTyped++;
    this.change(layer.id, '/source', [], 'untyped');
    this.items.push(item('warn', 'HUMAN_NOT_TYPED', `"${layer.name}": its source changed in After Effects (${JSON.stringify(as)}), which the document does not follow`, layer.id, { source: as }));
  }

  /** The streams of a layer joined to its paints: walk order over what AE holds, whatever was added above one (P3-17). */
  paintsOf(a: ExportLayer): Map<PropertyGroup, PaintStops> {
    const out = new Map<PropertyGroup, PaintStops>();
    const streams = this.gradients[a.identity.token];
    if (streams === undefined) return out;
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
    const { pairs, added, removed } = align(eKids, aKids);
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
      else this.notTyped(ac, aNext, w);
    }
    for (const i of removed) {
      const ec = eKids[i] as PropertyGroup | RawProperty;
      if (sep(ec)) continue;
      this.itemRemoved(ec, [...ePath, indexed ? `${ec.mn}:${e.children.indexOf(ec) + 1 - markerShift(e)}` : ec.mn], w);
    }
  }

  compareGroup(e: PropertyGroup, a: PropertyGroup, ePath: string[], aPath: string[], w: LayerWalk): void {
    const pointer = groupPointer(ePath);
    const held = pointer === null ? undefined : resolve(w.layer, pointer)?.value as Record<string, unknown> | undefined;
    const set = (field: string, value: unknown): void => {
      if (held !== undefined) held[field] = value;
      this.change(w.id, `${pointer ?? ePath.join('/')}/${field}`, aPath, 'group');
    };
    if (e.name !== undefined && a.name !== e.name) set('name', a.name);
    if (a.enabled !== undefined && a.enabled !== (e.enabled ?? true)) set('enabled', a.enabled);
    if (e.attrs !== undefined && a.attrs !== undefined) {
      if (a.attrs.maskMode !== undefined && a.attrs.maskMode !== e.attrs.maskMode) set('mode', a.attrs.maskMode);
      if (a.attrs.inverted !== undefined && a.attrs.inverted !== e.attrs.inverted) set('inverted', a.attrs.inverted);
      if (a.attrs.locked !== undefined && a.attrs.locked !== e.attrs.locked) set('locked', a.attrs.locked);
    }
    const stream = w.paints.get(a);
    if (PAINTS.has(a.mn) && held !== undefined) this.compareStops(held as unknown as { stops: GradientStops; name: string }, stream, pointer as string, aPath, w);
  }

  compareStops(paint: { stops: GradientStops; name: string }, stream: PaintStops | undefined, pointer: string, aPath: string[], w: LayerWalk): void {
    if (stream === undefined) {
      this.uncompared.push({ id: w.id, pointer: `${pointer}/stops`, reason: 'no stream joined this paint: no saved project came with the export, or the paint holds the AE default' });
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

  compareLeaf(e: RawProperty, a: RawProperty, ePath: string[], aPath: string[], w: LayerWalk): void {
    if (e.type === 'NoValue' || e.mn === 'ADBE Vector Grad Colors') return; // Grad Colors has no value through the API: the stream is read with its paint (p02)
    if (e.type === 'Custom') {
      this.uncompared.push({ id: w.id, pointer: ePath.join('/'), reason: 'a Custom value has no readable form' });
      return;
    }
    this.counts.leaves++;
    const pointer = this.pointerOf(ePath, w.layer);
    const shown = pointer ?? ePath.join('/');
    const type = e.type;
    const stretch = w.layer.stretch;
    let keys: number[] | null = null;
    if ((e.keys === undefined) !== (a.keys === undefined)) keys = [];
    else if (e.keys !== undefined && a.keys !== undefined) {
      const want = (inCompOrder(e, w.expectedStretch) as RawProperty).keys as Keyframe<unknown>[];
      const got = (inCompOrder(a, stretch) as RawProperty).keys as Keyframe<unknown>[];
      this.counts.keys += want.length;
      const info = rawTypeInfo(type);
      const at = pointer ?? '';
      const unit = pointer === null ? 1 : trackSpeedUnit(at, w.layer, w.ac.settings.height);
      const trip = pointer === null ? null : pointSpeedTrip(at, w.layer, this.doc);
      const moved = keysThatDiffer(type, w.slid ? want.map((k) => ({ ...k, t: w.mapped(k.t) })) : want, got, info, w.place, unit, trip);
      if (moved.length > 0) keys = moved;
    } else if (e.value !== undefined && !sameValue(type, a.value, e.value)) keys = [];
    const expressionMoved = (e.expression ?? null) !== (a.expression ?? null);
    if (keys === null && !expressionMoved) return;
    const kind: OverlayChange['kind'] = a.keys !== undefined || e.keys !== undefined ? 'keys' : 'leaf';
    this.change(w.id, shown, aPath, pointer === null ? 'untyped' : kind, keys !== null && keys.length > 0 ? keys : undefined);
    if (pointer === null) {
      this.counts.notTyped++;
      this.keepInExtra(a, aPath, w);
      return;
    }
    const held = resolve(w.layer, pointer);
    if (held === undefined) {
      this.counts.notTyped++;
      this.keepInExtra(a, aPath, w);
      return;
    }
    const row = lookup(e.mn);
    if (row === undefined) {
      this.counts.notTyped++;
      this.keepInExtra(a, aPath, w);
      return;
    }
    if (type === 'TextDocument' && a.keys === undefined && e.keys === undefined && isAnimated(held.value) && 'k' in held.value) {
      const fields = textFieldsThatDiffer(a.value as Record<string, unknown>, e.value as Record<string, unknown>);
      held.value.k = textFromNative(a.value as Record<string, unknown>, this.ctx(w.fps), held.value.k as TextDocument, fields);
      return;
    }
    const value = this.animated(row, a, held.value, pointer, w);
    // an expression AE no longer holds is gone from the document too: `animated` keeps only one a build never sent
    if (expressionMoved && a.expression === undefined && isAnimated(value)) delete value.expression;
    held.parent[held.key] = value;
  }

  /** A leaf as the IR holds it, from what AE holds. A changed track starts over: no provenance survives it, and the owner says whose it is (P3-4). */
  animated(row: MatchRow, a: RawProperty, was: unknown, pointer: string, w: LayerWalk): unknown {
    const ctx = this.ctx(w.fps, this.nestedFps(w.layer, row));
    const sample = isAnimated(was) ? ('k' in was ? was.k : (was.keys[0]?.v)) : was;
    const expression = a.expression ?? (isAnimated(was) ? was.expression : undefined);
    if (a.keys !== undefined) {
      const keys = keysFromNative(row, a.keys, w.layer, pointer, w.ac.settings.height, ctx, sample);
      return expression !== undefined ? { keys, owner: 'human', expression } : { keys, owner: 'human' };
    }
    const value = fromNative(row, a.value, ctx, sample);
    if (was !== undefined && !isAnimated(was)) return value;
    return expression !== undefined ? { k: value, expression } : { k: value };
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
  notTyped(a: PropertyGroup | RawProperty, aPath: string[], w: LayerWalk): void {
    if (isGroup(a)) {
      if (a.mn === MATERIALS) return;
      if (a.enabled === false) this.untyped(a, aPath, w);
      else {
        a.children.forEach((c, i) => {
          const next = [...aPath, lookup(a.mn)?.indexed === true ? `${c.mn}:${i + 1}` : c.mn];
          if (holdsItems(a.mn) && isGroup(c)) this.humanItem(c, aPath, next, w);
          else this.notTyped(c, next, w);
        });
      }
      return;
    }
    if (a.type === 'NoValue' || a.mn === 'ADBE Vector Grad Colors') return;
    if (a.mn === 'ADBE Time Remapping') {
      // the IR holds it, and a build that wrote none has nothing to read it against
      (w.layer as { timeRemap?: unknown }).timeRemap = this.animated(lookup(a.mn) as MatchRow, a, undefined, '/timeRemap', w);
      this.change(w.id, '/timeRemap', aPath, 'keys');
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
    this.untyped(a, aPath, w);
  }

  untyped(a: PropertyGroup | RawProperty, aPath: string[], w: LayerWalk): void {
    this.counts.notTyped++;
    this.keepInExtra(a, aPath, w);
    this.change(w.id, aPath.join('/'), aPath, 'untyped');
    this.items.push(item('warn', 'HUMAN_NOT_TYPED', `"${w.layer.name}": ${aPath[aPath.length - 1] as string} differs from After Effects' default and the typed model has no field for it, so it is kept in extra`, `${w.id} ${aPath.join('/')}`, { path: aPath }));
  }

  /** A human's item in an indexed group passes through in `extra`, with a row (P3-9). */
  humanItem(a: PropertyGroup, parent: string[], aPath: string[], w: LayerWalk): void {
    this.counts.notTyped++;
    (w.layer.extra ??= []).push(extraAt(parent, a, w.fps));
    this.change(w.id, aPath.join('/'), aPath, 'item-added');
    this.items.push(item('info', 'HUMAN_ITEM_ADDED', `"${w.layer.name}": ${a.name ?? a.mn} is a human's, and passes through in extra`, `${w.id} ${aPath.join('/')}`, { path: aPath }));
  }

  itemRemoved(e: PropertyGroup | RawProperty, ePath: string[], w: LayerWalk): void {
    const pointer = groupPointer(ePath) ?? this.pointerOf(ePath, w.layer);
    if (pointer !== null) {
      const held = resolve(w.layer, pointer);
      if (held !== undefined) {
        const list = held.parent as unknown as unknown[];
        const gone = held.value;
        this.removals.push(() => {
          if (Array.isArray(list)) list.splice(list.indexOf(gone), 1);
          else delete held.parent[held.key];
        });
      }
    }
    this.change(w.id, pointer ?? ePath.join('/'), ePath, 'item-removed');
    this.items.push(item('info', 'HUMAN_ITEM_REMOVED', `"${w.layer.name}": ${e.mn} is gone from After Effects`, `${w.id} ${ePath.join('/')}`, { path: ePath }));
  }

  // ---------------------------------------------------------------------------- a layer nothing in the ancestor holds

  humanLayer(a: ExportLayer, ac: ExportComp, comp: Comp): Layer {
    const fps = ac.settings.fps;
    const id = this.idOf(a.identity.token);
    const known = id.startsWith('ae:');
    const copyOf = a.identity.copyOf;
    if (!this.kept.has(id)) {
      if (!known) this.items.push(item('warn', 'IDENTITY_LOW_CONFIDENCE', `"${a.identity.name}" carries ${a.identity.token}, which no layer of the ancestor holds: another project's paste, or a layer of an earlier build. It is read as a human's`, id));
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
    const w = { id: layer.id, layer, comp: null as unknown as Comp, ac, fps, place: { fps, stretch: layer.stretch ?? 100, startTime: layer.startTime }, mapped: (t: number) => t, slid: false, expectedStretch: layer.stretch ?? 100, separation: false, paints: new Map(), token: a.identity.token } satisfies LayerWalk;
    for (const c of group.children) {
      if (isGroup(c)) continue;
      const row = lookup(c.mn);
      if (!row?.ir) continue;
      const held = resolve(layer, row.ir === '/transform/position/x' || row.ir === '/transform/position/y' ? '/transform/position' : row.ir);
      if (held === undefined) continue;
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
    if (leaf?.keys !== undefined) return { keys: leaf.keys.map((k) => ({ ...k, t: toFrames(k.t, ctx.fps), v: textFromNative(k.v as Record<string, unknown>, ctx) })), owner: 'human' };
    return { k: textFromNative({ text: '' }, ctx) };
  }

  /** A human's shape: the items the union holds typed, by the IR field of each row. An item it does not hold ends the typing, and the export in extra still has it all. */
  typedContents(a: ExportLayer, id: string, ac: ExportComp): ShapeItem[] {
    const root = a.props.children.find((c) => c.mn === 'ADBE Root Vectors Group') as PropertyGroup | undefined;
    if (root === undefined) return [];
    const fps = ac.settings.fps;
    const ctx = this.ctx(fps);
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
        into[field] = c.keys !== undefined ? { keys: c.keys.map((k) => ({ t: toFrames(k.t, fps), v: fromNative(row, k.v, ctx), ...(k.ae ? { ae: k.ae } : {}) })), owner: 'human' } : { k: fromNative(row, c.value, ctx) };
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

function sourceOf(ancestor: AeirProject, actual: ExportDoc, shifted: Record<string, Record<string, string[]>>): SourceInfo {
  const started = actual.timing?.startedAt;
  const source: SourceInfo = { kind: 'ae', appVersion: actual.app.version, exportedAt: started !== undefined ? new Date(started).toISOString() : '', from: ancestor.meta.source };
  const base = actual.buildId ?? ancestor.meta.buildId;
  if (base !== undefined) source.base = base;
  if (Object.keys(shifted).length > 0) source.shifted = shifted;
  return source;
}

/**
 * The human's work as a document (P3-4): `ancestor` is the snapshot's ancestor (P3-3), `expected` its expected.export.json, `actual` what the
 * exporter read, and `gradients` the streams of the saved project by token and paint. Nothing is read from disk.
 */
export function readExport(ancestor: AeirProject, expected: ExportDoc, actual: ExportDoc, gradients: Record<string, PaintStops[]> = {}, opts: ReadExportOptions = {}): ReadExportResult {
  const o = new Overlay(ancestor, expected, actual, gradients, opts);
  o.run();
  o.doc.meta.source = sourceOf(ancestor, actual, o.shifted);
  const rooted = new Set([...(actual.roots ?? []), ...actual.comps.map((c) => c.id)]);
  const missingRoots = actual.rootsBy === 'marker' ? [] : (expected.roots ?? expected.comps.map((c) => c.id)).filter((id) => !rooted.has(id));
  const filtered = actual.filtered ?? {};
  const { modified = 0, ...left } = filtered;
  o.counts.filtered += Object.values(left).reduce((n, x) => n + x, 0);
  // an untouched build reads some of these as modified too (5 on the section 7 example), so the count is what a reader weighs, not a finding
  if (Object.keys(left).length > 0) o.items.push(item('info', 'AE_FILTERED', `the exporter left out ${Object.entries(left).map(([k, v]) => `${v} ${k}`).join(', ')}${modified > 0 ? `, ${modified} of them read as modified` : ''}, and no document holds them`, undefined, filtered));
  if (o.uncompared.length > 0) o.items.push(item('info', 'AE_UNCOMPARED', `${o.uncompared.length} thing(s) could not be compared, so nothing here says they stand: ${o.uncompared[0]?.reason}`, undefined, { uncompared: o.uncompared.slice(0, 50) }));
  o.items.push(item('info', 'HUMAN_CHANGES', `${o.changes.length} human change(s), ${o.added.length} layer(s) added, ${o.deleted.length} deleted, ${o.moved.length} moved; ${o.counts.leaves} leaves and ${o.counts.keys} keys compared across ${o.counts.layers} layers`, undefined, { ...o.counts, changes: o.changes.slice(0, 200).map((c) => `${c.id}${c.pointer}`) }));
  return { doc: o.doc, changes: o.changes, added: o.added, deleted: o.deleted, moved: o.moved, missingRoots, uncompared: o.uncompared, counts: o.counts, items: o.items };
}

