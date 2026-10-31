// comp.add.*, duplicate, parentTo, moveAbove, moveBelow (section 7.5, rulings L-10, P2-18), owner motion-api.
import path from 'node:path';
import type {
  Animated, BezierPath, ColorValue, Comp, CompHandle, FillItem, Folder, Layer, LayerBase, LayerHandle, PathItem, PlaceOpts, RGB, ShapeGroup, ShapeItem, TextDocument, TextLayer, Vec2,
} from '../ir/types.ts';
import { helpersOf, isContainer, isMatteRole } from '../plan/model.ts';
import { derivedId, isKeyed, translateLayer } from '../plan/util.ts';
import { isAnimated, sampleTrack } from '../shared/bounds.ts';
import { decompose, layerMatrix, squirclePath } from '../shared/index.ts';
import type { Mat2x3 } from '../shared/index.ts';
import { apply, identity, invert, multiply } from '../shared/matrix.ts';
import { MotionError, motionItem } from './errors.ts';
import { boundOf, layerHandle, type Bound } from './handles/layer.ts';
import { setDuration, setFps } from './handles/timing.ts';
import { checkOptions, invalid, num, radii, show, vec2 } from './handles/values.ts';
import { parseColor, toFrames } from './helpers.ts';
import type { MotionState } from './types.ts';

const LABEL_NEW = 6; // Peach, section 7.5

/** The script's name without its extension: a .ts and a .js copy mint the same ids. */
function scriptBase(state: MotionState): string {
  return path.parse(state.script).name;
}

/** A deterministic cl: id: the same script over the same scene names the same layer on every run (P2-18). */
export function motionLayerId(state: MotionState, name: string, occurrence: number): string {
  return derivedId('motion', scriptBase(state), state.comp.id, name, String(occurrence));
}

/** The next free id for `name`, so a second layer of one name, or a rerun over its own output, cannot collide. */
function freshLayerId(state: MotionState, name: string): string {
  for (let n = 0; ; n++) {
    const id = motionLayerId(state, name, n);
    if (!state.comp.layers.some((l) => l.id === id)) return id;
  }
}

function baseLayer(state: MotionState, id: string, name: string): LayerBase {
  return {
    id, name, role: 'content', inPoint: 0, outPoint: state.comp.durationFrames, startTime: 0,
    ae: { label: LABEL_NEW, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } },
    opacity: { k: 100 }, masks: [], effects: [], styles: [], markers: [],
    createdBy: { stage: 'motion', script: state.script },
  };
}

/** What moves when a layer moves in the stack: its helpers, and a group's whole contents, or a guide would move alone and nothing visible. */
function stackBlock(comp: Comp, layer: Layer): Set<Layer> {
  const block = new Set<Layer>([layer, ...helpersOf(comp, layer.id)]);
  if (!isContainer(layer)) return block;
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of comp.layers) {
      if (block.has(l)) continue;
      if ([...block].some((p) => p.id === l.parent || p.id === l.helperOf)) {
        block.add(l);
        grew = true;
      }
    }
  }
  return block;
}

/** The stack index directly above or below a layer's block: `below: card` lands under everything the card draws. */
function indexBy(comp: Comp, anchor: Layer, where: 'above' | 'below'): number {
  const indexes = [...stackBlock(comp, anchor)].map((l) => comp.layers.indexOf(l));
  return where === 'above' ? Math.min(...indexes) : Math.max(...indexes) + 1;
}

const PLACE_OPTIONS = ['parent', 'above', 'below'] as const;

function placement(state: MotionState, o: PlaceOpts | undefined, what: string): number {
  const comp = state.comp;
  if (o?.above !== undefined && o.below !== undefined) throw invalid(`${what}: above and below cannot both be given`);
  const side = o?.above !== undefined ? 'above' : o?.below !== undefined ? 'below' : null;
  if (side === null) return 0; // the top of the stack, where AE adds a layer
  const bound = boundOf(side === 'above' ? o?.above : o?.below, `${what}: ${side}`);
  if (bound.comp !== comp) throw invalid(`${what}: ${side} names a layer of comp ${bound.comp.name}, and this layer goes in ${comp.name}`);
  return indexBy(comp, bound.layer, side);
}

function add<T extends Layer>(state: MotionState, layer: T, o: PlaceOpts | undefined, what: string): LayerHandle {
  const comp = state.comp;
  const index = placement(state, o, what);
  if (o?.parent !== undefined) {
    const parent = boundOf(o.parent, `${what}: parent`);
    if (parent.comp !== comp) throw invalid(`${what}: the parent is in comp ${parent.comp.name}, and this layer goes in ${comp.name}`);
    layer.parent = parent.layer.id;
  }
  comp.layers.splice(index, 0, layer);
  return layerHandle(state, { comp, layer });
}

function solidsFolder(state: MotionState): string {
  const doc = state.doc;
  const comp = state.comp;
  const found = doc.folders.find((f) => f.name === 'Solids' && f.parent === comp.folder) ?? doc.folders.find((f) => f.name === 'Solids');
  if (found !== undefined) return found.id;
  const folder: Folder = { id: derivedId('motion-folder', comp.id, 'Solids'), name: 'Solids' };
  if (comp.folder !== undefined) folder.parent = comp.folder;
  doc.folders.push(folder);
  return folder.id;
}

function addSolid(state: MotionState, name: string, color: unknown, o: (PlaceOpts & { size?: Vec2 | 'comp' }) | undefined): LayerHandle {
  checkOptions(o, [...PLACE_OPTIONS, 'size'], `comp.add.solid "${name}"`);
  const comp = state.comp;
  const size = o?.size === undefined || o.size === 'comp' ? ([comp.width, comp.height] as Vec2) : vec2(o.size, `comp.add.solid "${name}" size`);
  const rgb: RGB = parseColor(color);
  const id = freshLayerId(state, name);
  const footage = derivedId('motion-footage', scriptBase(state), comp.id, id);
  state.doc.footage.push({ id: footage, name, folder: solidsFolder(state), label: LABEL_NEW, source: { kind: 'solid', color: rgb, width: size[0], height: size[1] } });
  const layer: Layer = { ...baseLayer(state, id, name), kind: 'solid', footage };
  layer.transform.anchor = { k: [size[0] / 2, size[1] / 2] };
  layer.transform.position = { k: [comp.width / 2, comp.height / 2] };
  return add(state, layer, o, `comp.add.solid "${name}"`);
}

function groupOf(id: string, name: string, items: ShapeItem[]): ShapeGroup {
  return {
    kind: 'group', id, name, enabled: true, items,
    transform: { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: 100 } },
  };
}

/** Script-written shape items get the bookkeeping fields a script should not have to invent. */
function fillItemDefaults(items: ShapeItem[], layerId: string): ShapeItem[] {
  let n = 0;
  const visit = (item: ShapeItem): void => {
    const o = item as unknown as Record<string, unknown>;
    n++;
    if (typeof o['id'] !== 'string') o['id'] = `${layerId}#item-${n}`;
    if (typeof o['name'] !== 'string') o['name'] = `${item.kind} ${n}`;
    if (typeof o['enabled'] !== 'boolean') o['enabled'] = true;
    if (item.kind === 'group') item.items.forEach(visit);
  };
  items.forEach(visit);
  return items;
}

function addShape(state: MotionState, name: string, items: unknown, o: PlaceOpts | undefined): LayerHandle {
  if (!Array.isArray(items) || items.length === 0) throw invalid(`comp.add.shape "${name}" takes a list of ShapeItem, got ${show(items)}`);
  checkOptions(o, PLACE_OPTIONS, `comp.add.shape "${name}"`);
  const id = freshLayerId(state, name);
  const layer: Layer = { ...baseLayer(state, id, name), kind: 'shape', contents: fillItemDefaults(structuredClone(items) as ShapeItem[], id) };
  return add(state, layer, o, `comp.add.shape "${name}"`);
}

type SquircleOpts = PlaceOpts & { size: Vec2; radii: number | [number, number, number, number]; smoothing: number; fill?: ColorValue; at?: Vec2 };

function addSquircle(state: MotionState, name: string, o: SquircleOpts): LayerHandle {
  if (o === undefined || o === null || typeof o !== 'object') throw invalid(`comp.add.squircle "${name}" takes { size, radii, smoothing }, got ${show(o)}`);
  const what = `comp.add.squircle "${name}"`;
  checkOptions(o, [...PLACE_OPTIONS, 'size', 'radii', 'smoothing', 'fill', 'at'], what);
  const size = vec2(o.size, `${what} size`);
  const corners = radii(o.radii, `${what} radii`);
  const smoothing = Math.round(num(o.smoothing, `${what} smoothing`) * 1e4) / 1e4;
  const id = freshLayerId(state, name);
  const sq = squirclePath(size[0], size[1], corners, smoothing, { keepDegenerate: true });
  const shape: BezierPath = { closed: true, v: sq.v, i: sq.i, o: sq.o };
  const item: PathItem = {
    kind: 'path', id: `${id}#path`, name: 'Path 1', enabled: true, path: { k: shape }, direction: 1,
    squircle: { size, cornerRadii: corners, smoothing },
  };
  const items: ShapeItem[] = [item];
  if (o.fill !== undefined) {
    const fill: FillItem = { kind: 'fill', id: `${id}#fill`, name: 'Fill 1', enabled: true, color: { k: parseColor(o.fill) }, opacity: { k: 100 }, fillRule: 1 };
    items.push(fill);
  }
  const layer: Layer = { ...baseLayer(state, id, name), kind: 'shape', contents: [groupOf(`${id}#group`, name, items)] };
  layer.transform.anchor = { k: [size[0] / 2, size[1] / 2] };
  const at = o.at === undefined ? ([state.comp.width / 2, state.comp.height / 2] as Vec2) : vec2(o.at, `${what} at`);
  layer.transform.position = { k: at };
  return add(state, layer, o, what);
}

function textDocument(state: MotionState, doc: unknown, what: string): TextDocument {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw invalid(`${what} takes a TextDocument (or part of one), got ${show(doc)}`);
  const d = structuredClone(doc) as Partial<TextDocument>;
  const font = d.font ?? state.doc.fonts[0]?.id;
  if (font === undefined) throw invalid(`${what}: the document holds no font to default to; name one with { font }`);
  const size = d.size ?? 24;
  const text = (d.text ?? '').replace(/\r\n|\n/g, '\r');
  return { tracking: 0, leading: size * 1.2, justification: 0, runs: [], fill: [0, 0, 0], ...d, text, font, size };
}

function addText(state: MotionState, name: string, doc: unknown, o: PlaceOpts & { at: Vec2 }): LayerHandle {
  const what = `comp.add.text "${name}"`;
  checkOptions(o, [...PLACE_OPTIONS, 'at'], what);
  const at = vec2(o?.at, `${what} at`);
  const id = freshLayerId(state, name);
  const layer: TextLayer = { ...baseLayer(state, id, name), kind: 'text', doc: { k: textDocument(state, doc, what) }, animators: [], pivot: 'firstBaseline' };
  layer.transform.position = { k: at };
  return add(state, layer, o, what);
}

export function compHandle(state: MotionState): CompHandle {
  const report = (code: string, message: string): void => void state.report.push(motionItem('info', code, `comp ${state.comp.name}: ${message}`, state.comp.id));
  const handle: CompHandle = {
    fps(n) {
      setFps(state, n);
      return handle;
    },
    duration(x) {
      setDuration(state, toFrames(x, state.comp.fps, report));
      return handle;
    },
    add: {
      null(name, o) {
        const id = freshLayerId(state, requireName(name, 'comp.add.null'));
        checkOptions(o, PLACE_OPTIONS, `comp.add.null "${name}"`);
        const layer: Layer = { ...baseLayer(state, id, name), kind: 'null' };
        // no parent: the comp's center, like a new null in AE; under a parent, on the parent's origin
        if (o?.parent === undefined) layer.transform.position = { k: [state.comp.width / 2, state.comp.height / 2] };
        return add(state, layer, o, `comp.add.null "${name}"`);
      },
      solid: (name, color, o) => addSolid(state, requireName(name, 'comp.add.solid'), color, o),
      shape: (name, items, o) => addShape(state, requireName(name, 'comp.add.shape'), items, o),
      text: (name, doc, o) => addText(state, requireName(name, 'comp.add.text'), doc, o),
      squircle: (name, o) => addSquircle(state, requireName(name, 'comp.add.squircle'), o),
    },
  };
  return handle;
}

function requireName(name: unknown, what: string): string {
  if (typeof name !== 'string' || name === '') throw invalid(`${what}: a layer needs a name, got ${show(name)}`);
  return name;
}

function compOf(state: MotionState, layer: Layer): Comp {
  const comp = state.doc.comps.find((c) => c.layers.includes(layer));
  if (comp === undefined) throw invalid(`layer ${layer.id} is not in the document`);
  return comp;
}

function transformTracks(layer: Layer): Animated<unknown>[] {
  const t = layer.transform;
  const pos = t.position;
  return [...('separated' in pos ? [pos.x, pos.y] : [pos]), t.anchor, t.scale, t.rotation];
}

function transformKeyedOrAnimated(layer: Layer): boolean {
  return transformTracks(layer).some(isAnimated);
}

/** The last key frame of a layer's animated transform, -1 when it has none. */
function lastTransformKey(layer: Layer): number {
  const lasts = transformTracks(layer).map((t) => (isAnimated(t) && 'keys' in t ? (t.keys[t.keys.length - 1]?.t ?? -1) : -1));
  return Math.max(...lasts);
}

/** Layers from the parent of `layer` up, the nearest first. */
function ancestors(comp: Comp, layer: Layer | null): Layer[] {
  const out: Layer[] = [];
  let id = layer?.parent;
  while (id !== undefined) {
    const up = comp.layers.find((l) => l.id === id);
    if (up === undefined || out.includes(up)) break;
    out.push(up);
    id = up.parent;
  }
  return out;
}

/** Comp space from the local space of `top` at a frame, identity for none. */
function chainAt(comp: Comp, top: Layer | null, frame: number): Mat2x3 {
  let m = identity();
  if (top === null) return m;
  for (const l of [top, ...ancestors(comp, top)]) m = multiply(layerMatrix(l, frame, comp.fps), m);
  return m;
}

/** Comp space from the space `layer` sits in. Every ancestor must be static (7.4 step 1, MOTION_ANIMATED_ANCESTOR). */
export function parentMatrix(comp: Comp, layer: Layer): Mat2x3 {
  const list = ancestors(comp, layer);
  const moving = list.find(transformKeyedOrAnimated);
  if (moving !== undefined) {
    throw new MotionError('MOTION_ANIMATED_ANCESTOR', `"${layer.name}" sits under "${moving.name}", which is animated, so its space means a different place on every frame`, { at: layer.id });
  }
  let m = identity();
  for (const l of list) m = multiply(layerMatrix(l, 0, comp.fps), m);
  return m;
}

function isTranslation(m: Mat2x3): boolean {
  return Math.abs(m[0][0] - 1) < 1e-9 && Math.abs(m[1][1] - 1) < 1e-9 && Math.abs(m[0][1]) < 1e-9 && Math.abs(m[1][0]) < 1e-9;
}

function reparentOne(comp: Comp, layer: Layer, oldToNew: Mat2x3, parent: Layer | null, frame: number): void {
  if (isTranslation(oldToNew)) {
    translateLayer(layer, [oldToNew[0][2], oldToNew[1][2]]);
  } else {
    const t = layer.transform;
    const keyed = ('separated' in t.position ? isKeyed(t.position.x) || isKeyed(t.position.y) : isKeyed(t.position)) || isKeyed(t.rotation) || isKeyed(t.scale);
    if (keyed) {
      throw new MotionError('PARENT_REBASE_KEYED', `"${layer.name}" has keyed position, rotation or scale, and the new parent turns or scales it: re-parent before keying, or parent to a layer that only translates`, { at: layer.id });
    }
    // a static transform recomposes: the point the anchor lands on is the new position, the matrix the new rotation and scale
    const m = multiply(oldToNew, layerMatrix(layer, frame, comp.fps));
    const d = decompose(m);
    if (Math.abs(d.skew) > 1e-3) {
      throw new MotionError('PARENT_REBASE_KEYED', `"${layer.name}": the new parent would shear it by ${d.skew} degrees, which a layer transform cannot hold`, { at: layer.id });
    }
    const local = sampleTrack(t.anchor, frame, comp.fps);
    const pos = t.position;
    const before: Vec2 = 'separated' in pos ? [(pos.x as { k: number }).k, (pos.y as { k: number }).k] : (pos as { k: Vec2 }).k;
    const landed = apply(m, local);
    translateLayer(layer, [landed[0] - before[0], landed[1] - before[1]]);
    t.rotation = { k: d.rotation };
    t.scale = { k: d.scale };
  }
  if (parent === null) delete layer.parent;
  else layer.parent = parent.id;
}

/** How far apart a frame puts the layer under the old chain and under the new one: `oldToNew` is the rebase about to be written. */
function rebaseOffset(comp: Comp, layer: Layer, oldChain: Layer | null, newChain: Layer | null, oldToNew: Mat2x3, frame: number): number {
  const point = apply(layerMatrix(layer, frame, comp.fps), sampleTrack(layer.transform.anchor, frame, comp.fps));
  const held = apply(chainAt(comp, oldChain, frame), point);
  const lands = apply(chainAt(comp, newChain, frame), apply(oldToNew, point));
  return Math.round(Math.hypot(lands[0] - held[0], lands[1] - held[1]) * 10) / 10;
}

/**
 * Re-parents without moving the layer at one frame (L-10): the frame the chains land on, or `at`. An entrance is judged by where
 * it lands, and the old rule, frame 0, left every layer offset by however far its old parent started from rest. The chains are
 * read as they stand at this line of the script.
 */
export function reparent(state: MotionState, layer: Layer, parent: Layer | null, at?: number): void {
  const comp = compOf(state, layer);
  if (parent !== null && !comp.layers.includes(parent)) throw invalid(`"${layer.name}": a parent lives in the same comp; "${parent.name}" does not`);
  if (parent === layer || (parent !== null && ancestors(comp, parent).includes(layer))) throw invalid(`"${layer.name}": parenting to "${parent?.name}" would make a loop`);
  const oldParent = layer.parent === undefined ? null : (comp.layers.find((l) => l.id === layer.parent) ?? null);
  if (oldParent === parent) return;
  const chains = [...(oldParent === null ? [] : [oldParent, ...ancestors(comp, oldParent)]), ...(parent === null ? [] : [parent, ...ancestors(comp, parent)])];
  const animated = chains.filter(transformKeyedOrAnimated);
  const clamp = (f: number): number => Math.max(0, Math.min(f, comp.durationFrames));
  const landingOf = (moving: Layer[]): number => clamp(Math.max(0, ...moving.map(lastTransformKey)));
  const landing = landingOf(animated);
  const frame = at === undefined ? landing : clamp(at);
  let oldToNew: Mat2x3;
  try {
    oldToNew = multiply(invert(chainAt(comp, parent, frame)), chainAt(comp, oldParent, frame));
  } catch {
    throw invalid(`"${layer.name}": "${parent?.name}" has zero scale at frame ${frame}, so nothing can be re-based onto it`);
  }
  if (animated.length > 0) {
    const last = animated.reduce((a, b) => (lastTransformKey(b) > lastTransformKey(a) ? b : a));
    const offset = rebaseOffset(comp, layer, oldParent, parent, oldToNew, 0);
    const note = frame === landing ? '' : ` At frame ${landing}, where the chains land, it sits ${rebaseOffset(comp, layer, oldParent, parent, oldToNew, landing)} px from the old chain.`;
    const message = `"${layer.name}": re-based at frame ${frame} while "${last.name}" in the parent chains is animated, so at frame 0 it sits ${offset} px from where the old chain held it, and it follows only its new parent.${note}`;
    state.report.push(motionItem('warn', 'PARENT_REBASE_ANIMATED', message, layer.id, { at: frame, landing, offset }));
    freeFromFigmaBox(layer);
  }
  // a matte helper shares its primary's parent (decisions row Importer helper layers), so it goes along
  const mattes = helpersOf(comp, layer.id).filter((h) => isMatteRole(h) && h.parent === layer.parent);
  reparentOne(comp, layer, oldToNew, parent, frame);
  for (const m of mattes) reparentOne(comp, m, oldToNew, parent, frame);
  if (at !== undefined) return;
  // read as the chains stand at this line (L-10), so one keyed further down moves the landing and has to say so
  const before = chainKeys(chains);
  state.afterScript?.push(() => {
    if (chainKeys(chains) === before) return;
    const moved = chains.filter(transformKeyedOrAnimated);
    const f = landingOf(moved);
    const point = apply(layerMatrix(layer, f, comp.fps), sampleTrack(layer.transform.anchor, f, comp.fps));
    const lands = apply(chainAt(comp, parent, f), point);
    const held = apply(chainAt(comp, oldParent, f), apply(invert(oldToNew), point));
    const off = Math.round(Math.hypot(lands[0] - held[0], lands[1] - held[1]) * 10) / 10;
    if (off < 0.05) return;
    const message = `"${layer.name}": re-based at frame ${frame} as the parent chains stood at that line, and they were keyed further down: at frame ${f}, where they land now, it sits ${off} px from the old chain. Write parentTo below those keys`;
    state.report.push(motionItem('warn', 'PARENT_REBASE_ANIMATED', message, layer.id, { at: frame, landing: f, offset: off }));
    freeFromFigmaBox(layer);
  });
}

/** What the chains' keys are at a moment of the script, to tell whether a later line changed them. */
function chainKeys(chains: Layer[]): string {
  return JSON.stringify(chains.map((l) => transformTracks(l).map((t) => (isAnimated(t) && 'keys' in t ? t.keys.map((k) => [k.t, k.v]) : null))));
}

/** A layer rebased through an animated chain sits where that chain lands, which is no longer where Figma's box says (L-10). */
function freeFromFigmaBox(layer: Layer): void {
  const figma = layer.origin?.figma;
  if (figma !== undefined) figma.boxRebased = true;
}

export function moveLayer(moving: Bound, anchor: Bound, where: 'above' | 'below'): void {
  const comp = moving.comp;
  if (anchor.comp !== comp) throw invalid(`"${moving.layer.name}" and "${anchor.layer.name}" are in different comps`);
  const block = stackBlock(comp, moving.layer);
  if (block.has(anchor.layer)) throw invalid(`"${anchor.layer.name}" is part of what moves with "${moving.layer.name}"`);
  const list = comp.layers.filter((l) => block.has(l));
  for (const l of list) comp.layers.splice(comp.layers.indexOf(l), 1);
  comp.layers.splice(indexBy(comp, anchor.layer, where), 0, ...list);
}

function cloneInto(state: MotionState, source: Layer, id: string, name: string): Layer {
  const copy = structuredClone(source);
  copy.id = id;
  copy.name = name;
  delete copy.figmaName;
  delete copy.origin;
  copy.ae.label = LABEL_NEW;
  copy.createdBy = { stage: 'motion', script: state.script };
  return copy;
}

/** A copy directly above the source, its non-matte helpers with it: a duplicate that lost its stroke would be a silent loss. */
export function duplicateLayer(state: MotionState, bound: Bound, name: unknown): LayerHandle {
  const { comp, layer } = bound;
  const newName = requireName(name, `"${layer.name}": duplicate()`);
  const scoped: MotionState = comp === state.comp ? state : { ...state, comp };
  const id = freshLayerId(scoped, newName);
  const copy = cloneInto(state, layer, id, newName);
  const helpers = helpersOf(comp, layer.id).filter((h) => !isMatteRole(h));
  for (const h of helpers) {
    const c = cloneInto(state, h, freshLayerId(scoped, `${newName}/${h.name}`), h.name.replace(layer.figmaName ?? layer.name, newName));
    c.helperOf = id;
    if (c.parent === layer.id) c.parent = id;
    comp.layers.splice(comp.layers.indexOf(h), 0, c);
  }
  comp.layers.splice(comp.layers.indexOf(layer), 0, copy);
  return layerHandle(state, { comp, layer: copy });
}
