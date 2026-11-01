// comp.add.*, duplicate, parentTo, moveAbove, moveBelow (section 7.5, rulings L-10, P2-18), owner motion-api.
import path from 'node:path';
import type {
  Animated, BezierPath, ColorValue, Comp, CompHandle, FillItem, Folder, Layer, LayerBase, LayerHandle, PathItem, PlaceOpts, RGB, ShapeGroup, ShapeItem, TextDocument, TextLayer, Vec2,
} from '../ir/types.ts';
import { styleKey } from '../fonts/names.ts';
import { helpersOf, isContainer, isMatteRole } from '../plan/model.ts';
import { derivedId, isKeyed, translateLayer } from '../plan/util.ts';
import { bounds, isAnimated, sampleTrack } from '../shared/bounds.ts';
import { decompose, layerMatrix, squirclePath } from '../shared/index.ts';
import { pickFont } from '../svg/fonts.ts';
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
  state.added?.set(layer.id, structuredClone(layer));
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

const STYLE_WORDS = '(?:ultra|extra|semi|demi)?[ -]?(?:thin|hairline|light|regular|normal|book|medium|bold|black|heavy)';
const STYLE_AT_END = new RegExp(`[ -]((?:${STYLE_WORDS})(?:[ -]italic)?|italic)$`, 'i');

const capitalized = (name: string): string => (name === name.toLowerCase() ? name.replace(/(^|[ -])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()) : name);

/**
 * The id of a font a script names (L-45): an id the document holds, or a family with an optional style in any of the spellings a person
 * tries, `Inter`, `Inter Semi Bold`, `Inter-SemiBold`, `font:inter-semi-bold`. A face the document does not hold joins doc.fonts through the
 * importer's own resolver, so a scene with no text can take a wordmark, and a face this machine lacks is the importer's FONT_SUBSTITUTED.
 */
export function fontFor(state: MotionState, name: unknown, what: string): string {
  if (typeof name !== 'string' || name === '') throw invalid(`${what}: a font is a name such as 'Inter Semi Bold', got ${show(name)}`);
  const held = state.doc.fonts.find((f) => f.id === name || f.postScriptName === name);
  if (held !== undefined) return held.id;
  const bare = name.replace(/^font:/, '').trim();
  const style = STYLE_AT_END.exec(bare)?.[1] ?? 'Regular';
  const family = capitalized(bare.replace(STYLE_AT_END, '').trim());
  const key = styleKey(style.replace(/-/g, ' '));
  const same = state.doc.fonts.find((f) => f.family.toLowerCase() === family.toLowerCase() && styleKey(f.style).weight === key.weight && styleKey(f.style).italic === key.italic);
  if (same !== undefined) return same.id;
  const { ref, resolvedFamily } = pickFont([family], key.weight, key.italic, undefined);
  state.doc.fonts.push(ref);
  state.report.push(motionItem('info', 'MOTION_FONT_ADDED', `${what}: ${ref.family} ${ref.style} joined the document as ${ref.id}`, ref.id, { font: ref.id }));
  if (!resolvedFamily) state.report.push(motionItem('warn', 'FONT_SUBSTITUTED', `${what}: font ${ref.family} ${ref.style} did not resolve to a local file; the preview draws a stand-in, and After Effects substitutes it unless the font is installed`, ref.id, { font: ref.id }));
  return ref.id;
}

/** What a script may write in its own form on a text document: a font's name, and a color as hex (7.2). `given` is what the script wrote. */
export function textValues(state: MotionState, doc: TextDocument, given: Partial<TextDocument>, what: string): TextDocument {
  if (given.font !== undefined) doc.font = fontFor(state, given.font, what);
  if (given.fill !== undefined) doc.fill = parseColor(given.fill);
  if (given.stroke !== undefined) doc.stroke = { ...given.stroke, color: parseColor(given.stroke.color) };
  if (given.runs !== undefined) doc.runs = given.runs.map((run) => ({ ...run, ...(run.fill === undefined ? {} : { fill: parseColor(run.fill) }), ...(run.font === undefined ? {} : { font: fontFor(state, run.font, what) }) }));
  return doc;
}

function textDocument(state: MotionState, doc: unknown, what: string): TextDocument {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw invalid(`${what} takes a TextDocument (or part of one), got ${show(doc)}`);
  const d = structuredClone(doc) as Partial<TextDocument>;
  const font = d.font ?? state.doc.fonts[0]?.id ?? fontFor(state, 'Inter Regular', what);
  const size = d.size ?? 24;
  const text = (d.text ?? '').replace(/\r\n|\n/g, '\r');
  return textValues(state, { tracking: 0, leading: size * 1.2, justification: 0, runs: [], fill: [0, 0, 0], ...d, text, font, size }, d, what);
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

/** The frames a layer's transform is keyed on that somebody chose: the inside of a baked run is samples, and a settling spring would read as a hold. */
function transformAnchors(layer: Layer): number[] {
  const frames: number[] = [];
  for (const t of transformTracks(layer)) {
    if (!isAnimated(t) || !('keys' in t)) continue;
    const runs = t.baked === undefined ? [] : t.baked.source?.runs ?? [t.baked];
    for (const k of t.keys) if (!runs.some((run) => k.t > run.from && k.t < run.to)) frames.push(k.t);
  }
  return frames;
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

/** Comp space from the local space of `top` where the design has it: the scene's own chain, or a layer as the script added it. null: keyed in the scene too, or never in it. */
function designChain(state: MotionState, comp: Comp, top: Layer | null): Mat2x3 | null {
  let m = identity();
  const scene = state.scene?.comps.find((c) => c.id === comp.id);
  const seen = new Set<string>();
  for (let id = top?.id; id !== undefined; ) {
    const held: Layer | undefined = scene?.layers.find((l) => l.id === id) ?? state.added?.get(id);
    if (held === undefined || seen.has(id) || transformKeyedOrAnimated(held)) return null;
    seen.add(id);
    m = multiply(layerMatrix(held, 0, comp.fps), m);
    id = held.parent;
  }
  return m;
}

const nearly = (a: Mat2x3, b: Mat2x3): boolean => a.every((row, r) => row.every((v, c) => Math.abs(v - (b[r]?.[c] as number)) <= (c === 2 ? 1e-3 : 1e-6)));

interface Landing {
  /** The frame to rebase at. null: the chains settle in more than one place and none of them is the design's. */
  frame: number | null;
  /** The chains sit where the design has them at that frame. */
  design: boolean;
  /** Set when the chains left the design once and stayed gone: a move or an exit. This frame is the one the design holds. */
  departed?: number;
  /** A frame that moved the chains, for a refusal to name. */
  stops: number[];
  /** Set when the chains hold no design, stay put from frame 0 to this frame, and then move once. */
  waits?: number;
  /** The design's place can be read, and at no frame are the chains there. Unset when nothing says where it is. */
  never?: boolean;
}

/**
 * Where the chains come to rest (L-23). The last key is the answer only while the chains end there: an entrance plus an exit ends
 * off the comp, and a layer rebased on that frame stays there. So the frames are read as stretches: the design's place wins where the
 * chains reach it and leave again; with no such place, one last stop is the landing and two are a question only `at` can answer.
 */
function landingOf(state: MotionState, comp: Comp, oldTop: Layer | null, newTop: Layer | null, moving: Layer[]): Landing {
  const clamp = (f: number): number => Math.max(0, Math.min(f, comp.durationFrames));
  const frames = [...new Set([0, ...moving.flatMap(transformAnchors).map(clamp)])].sort((a, b) => a - b);
  const oldDesign = designChain(state, comp, oldTop);
  const newDesign = designChain(state, comp, newTop);
  const places = frames.map((f) => [chainAt(comp, oldTop, f), chainAt(comp, newTop, f)] as const);
  const same = (i: number, j: number): boolean => nearly((places[i] as readonly [Mat2x3, Mat2x3])[0], (places[j] as readonly [Mat2x3, Mat2x3])[0]) && nearly((places[i] as readonly [Mat2x3, Mat2x3])[1], (places[j] as readonly [Mat2x3, Mat2x3])[1]);
  const atDesign = (i: number): boolean => {
    const [a, b] = places[i] as readonly [Mat2x3, Mat2x3];
    return (oldDesign !== null || newDesign !== null) && (oldDesign === null || nearly(a, oldDesign)) && (newDesign === null || nearly(b, newDesign));
  };
  /** The first frame of the stretch frame i rests in. */
  const stopOf = (i: number): number => {
    let j = i;
    while (j > 0 && same(j - 1, j)) j--;
    return j;
  };
  const last = frames.length - 1;
  const end = stopOf(last);
  if (atDesign(last)) return { frame: frames[end] as number, design: true, stops: [] };
  let found = last;
  while (found >= 0 && !atDesign(found)) found--;
  if (found >= 0) {
    const start = stopOf(found);
    // reached from somewhere else and left again: an entrance with an exit after it
    if (start > 0) return { frame: frames[start] as number, design: true, stops: [] };
    return { frame: frames[end] as number, design: false, departed: 0, stops: [] };
  }
  // no frame holds the design, or nothing says where it is, so only the shape can speak: a chain that moved, held and moved again has
  // no one landing, and when the design can be read one that moved once is still a question for the script (L-54)
  const never = oldDesign !== null || newDesign !== null ? { never: true } : {};
  let moved = 0;
  while (moved < last && same(moved, moved + 1)) moved++;
  const held: number[] = [];
  for (let i = moved + 1; i < end; i++) if (same(i, i + 1) && stopOf(i) === i) held.push(frames[i] as number);
  if (held.length > 0) return { frame: null, design: false, stops: [...held, frames[end] as number] };
  return { frame: frames[end] as number, design: false, stops: [], ...never, ...(moved > 0 && moved < end ? { waits: frames[moved] as number } : {}) };
}

/** Whether a layer draws anything inside the comp at a frame. A layer with no box to read answers yes: nothing here can say otherwise. */
function insideComp(state: MotionState, comp: Comp, layer: Layer, frame: number): boolean {
  try {
    const b = bounds(state.doc, comp.id, layer.id, { space: 'comp', at: frame });
    if (!(b.width > 0 || b.height > 0)) return true;
    return b.x < comp.width && b.y < comp.height && b.x + b.width > 0 && b.y + b.height > 0;
  } catch {
    return true;
  }
}

/**
 * insideComp for a layer rebased at frame `at`, read at frame `f`: the box under the old chain, carried by what that rebase does to it
 * there. `insideComp` alone reads the chain the layer hangs from now, so it never sees a new parent's keys. A null has no box, and its
 * children go where it goes, so it reads as the point it sits on, the comp's edges counting as inside. A chain with no size at either
 * frame answers yes.
 */
function insideRebased(state: MotionState, comp: Comp, layer: Layer, oldTop: Layer | null, newTop: Layer | null, at: number, f: number): boolean {
  try {
    const b = bounds(state.doc, comp.id, layer.id, { space: 'comp', at: f });
    const carry = multiply(chainAt(comp, newTop, f), multiply(invert(chainAt(comp, newTop, at)), multiply(chainAt(comp, oldTop, at), invert(chainAt(comp, oldTop, f)))));
    const corners = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map((p) => apply(carry, p as Vec2));
    const xs = corners.map((p) => p[0]);
    const ys = corners.map((p) => p[1]);
    if (!(b.width > 0 || b.height > 0)) return Math.min(...xs) <= comp.width && Math.min(...ys) <= comp.height && Math.max(...xs) >= 0 && Math.max(...ys) >= 0;
    return Math.min(...xs) < comp.width && Math.min(...ys) < comp.height && Math.max(...xs) > 0 && Math.max(...ys) > 0;
  } catch {
    return true;
  }
}

/**
 * A chain layer that starts off the comp and ends on it. Its design is the frame it started on, and that place is no exit: nothing on the
 * comp is leaving. Read with no rebase, through the chain it hangs from, a null as the point it sits on.
 */
function flewIn(state: MotionState, comp: Comp, layer: Layer, start: number, end: number): boolean {
  const on = (f: number): boolean => insideRebased(state, comp, layer, null, null, f, f);
  return !on(start) && on(end);
}

/** What a rebase on a frame multiplies the layer by. A new chain that scaled to nothing cannot be inverted, so this throws; an old one comes back singular. */
function rebaseOn(comp: Comp, oldTop: Layer | null, newTop: Layer | null, f: number): Mat2x3 {
  return multiply(invert(chainAt(comp, newTop, f)), chainAt(comp, oldTop, f));
}

/** A rebase with nothing to recompose: the layer would be drawn at no size for the whole comp. */
function singular(m: Mat2x3): boolean {
  return Math.abs(m[0][0] * m[1][1] - m[0][1] * m[1][0]) < 1e-9;
}

/** Whether two frames are two answers: a rebase can be written on each, and they do not write the same thing. A chain at no size on either side, old or new, leaves its frame no answer (L-54). */
function twoRebases(comp: Comp, oldTop: Layer | null, newTop: Layer | null, a: number, b: number): boolean {
  try {
    const [p, q] = [rebaseOn(comp, oldTop, newTop, a), rebaseOn(comp, oldTop, newTop, b)];
    return !singular(p) && !singular(q) && !nearly(p, q);
  } catch {
    return false;
  }
}

/** Whether a rebase on one frame and on another differ by a translation alone. A chain that scaled to nothing has no rebase to compare. */
function sameShape(comp: Comp, oldTop: Layer | null, newTop: Layer | null, a: number, b: number): boolean {
  try {
    const [p, q] = [rebaseOn(comp, oldTop, newTop, a), rebaseOn(comp, oldTop, newTop, b)];
    const linear = (m: Mat2x3): number[] => [m[0][0], m[0][1], m[1][0], m[1][1]];
    return !singular(p) && linear(p).every((v, i) => Math.abs(v - (linear(q)[i] as number)) <= 1e-6);
  } catch {
    return false;
  }
}

const roundTo = (v: number, d: number): number => Math.round(v * d) / d;

/** What a rebase carries for the whole comp that the chains do not hold at frame 0: an offset in px does not describe a scale or a turn. */
function carried(oldToNew: Mat2x3, atZero: Mat2x3 | null): string {
  if (isTranslation(oldToNew) || atZero === null) return '';
  const was = decompose(atZero);
  const now = decompose(oldToNew);
  const scaled = now.scale.some((v, i) => Math.abs(v - (was.scale[i] as number)) > 1e-3);
  const turned = Math.abs(now.rotation - was.rotation) > 1e-3;
  if (!scaled && !turned) return '';
  const what = [scaled ? `a scale of ${now.scale.map((v) => roundTo(v, 100)).join(', ')} percent` : '', turned ? `a turn of ${roundTo(now.rotation, 100)} degrees` : ''].filter((w) => w !== '').join(' and ');
  return ` It keeps ${what} on every frame, where the chains at frame 0 read ${was.scale.map((v) => roundTo(v, 100)).join(', ')} percent and ${roundTo(was.rotation, 100)} degrees: pass { at } to rebase on another frame.`;
}

/**
 * Re-parents without moving the layer at one frame: the frame the chains come to rest on (L-23, which replaces L-10's last key), or
 * `at`. An entrance is judged by where it lands, an exit by where it starts, and the old rule, frame 0, left every layer offset by
 * however far its old parent started from rest. The chains are read as they stand at this line of the script.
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
  const landing = landingOf(state, comp, oldParent, parent, animated);
  // the chains left where the design has them and stayed gone. A move keeps the layer with them; an exit must not take it off the
  // comp, and a scale or a turn must not stay on it from frame 0. Which one it is shows in the layer as each rebase would leave it,
  // on the frames that matter: a new parent that leaves carries the layer off the comp through the rebase at the design, and
  // through the rebase at its far end it starts off the comp and flies in, the exit played backwards
  const chainEnd = landing.frame;
  if (at === undefined && landing.departed !== undefined) {
    const end = landing.frame as number, start = landing.departed;
    const arrives = insideRebased(state, comp, layer, oldParent, parent, end, end) && !insideRebased(state, comp, layer, oldParent, parent, start, end) && animated.some((l) => flewIn(state, comp, l, start, end));
    const stays = insideRebased(state, comp, layer, oldParent, parent, end, end) && insideRebased(state, comp, layer, oldParent, parent, end, start) && insideRebased(state, comp, layer, oldParent, parent, start, end);
    if (!arrives && (!stays || !sameShape(comp, oldParent, parent, end, start))) {
      landing.frame = start;
      landing.design = true;
    }
  }
  if (at === undefined && landing.frame === null) {
    throw invalid(`"${layer.name}": the parent chains stop on frames ${landing.stops.join(' and ')} and none of those is where the scene holds them, so no frame is clearly the landing: pass parentTo(handle, { at })`);
  }
  if (at === undefined && !landing.design) {
    const end = landing.frame as number;
    const here = insideComp(state, comp, layer, 0);
    const frames = [0, end, ...animated.flatMap(transformAnchors).map(clamp)];
    if (here && !frames.some((f) => insideRebased(state, comp, layer, oldParent, parent, end, f))) {
      throw invalid(`"${layer.name}": re-based at frame ${end}, where the parent chains end, it would sit outside the comp on every frame, and at frame 0 it is inside: pass parentTo(handle, { at: 0 }) to rebase where it starts, or name the frame`);
    }
    // the chains move and the design is on no frame of them. Frame 0 reads as an exit and the end as an entrance, on the same keys, so a
    // default picks one of two animations with nothing to pick by (L-54). Where nothing says where the design is, only a wait that leaves
    // the layer off the comp is a question (L-30). Two frames that write one rebase are no question, and neither is a frame with no rebase,
    // since the refusal would offer a frame that refuses when pasted: each branch of this keeps the refusal below it
    const asks = twoRebases(comp, oldParent, parent, 0, end) && (landing.never === true || (here && landing.waits !== undefined && !insideRebased(state, comp, layer, oldParent, parent, end, 0)));
    if (asks) {
      const moves = landing.waits === undefined ? `move to frame ${end}` : `hold still to frame ${landing.waits} and then move once, to frame ${end}`;
      throw invalid(`"${layer.name}": the parent chains ${moves}, and on no frame are they where the scene holds them, so nothing says whether this is an exit or an entrance: pass parentTo(handle, { at: 0 }) to keep the design at frame 0, for an exit, or parentTo(handle, { at: ${end} }) to land on the design at frame ${end}, for an entrance`);
    }
  }
  const frame = at === undefined ? (landing.frame as number) : clamp(at);
  let oldToNew: Mat2x3;
  try {
    oldToNew = multiply(invert(chainAt(comp, parent, frame)), chainAt(comp, oldParent, frame));
  } catch {
    throw invalid(`"${layer.name}": "${parent?.name}" has zero scale at frame ${frame}, so nothing can be re-based onto it`);
  }
  if (singular(oldToNew)) {
    throw invalid(`"${layer.name}": at frame ${frame} the old parent chain has zero scale, so a rebase there would keep it at no size on every frame: pass parentTo(handle, { at }) with a frame where it has a size`);
  }
  if (animated.length > 0) {
    const last = animated.reduce((a, b) => (Math.max(...transformAnchors(b)) > Math.max(...transformAnchors(a)) ? b : a));
    const offset = rebaseOffset(comp, layer, oldParent, parent, oldToNew, 0);
    const note = chainEnd === null || frame === chainEnd ? '' : ` At frame ${chainEnd}, where the chains land, it sits ${rebaseOffset(comp, layer, oldParent, parent, oldToNew, chainEnd)} px from the old chain.`;
    let atZero: Mat2x3 | null = null;
    try {
      atZero = multiply(invert(chainAt(comp, parent, 0)), chainAt(comp, oldParent, 0));
    } catch {
      atZero = null;
    }
    const message = `"${layer.name}": re-based at frame ${frame} while "${last.name}" in the parent chains is animated, so at frame 0 it sits ${offset} px from where the old chain held it, and it follows only its new parent.${note}${carried(oldToNew, atZero)}`;
    state.report.push(motionItem('warn', 'PARENT_REBASE_ANIMATED', message, layer.id, { at: frame, landing: chainEnd, offset }));
    // at the design's place the layer sits in its Figma box, so the box check stays on and can still refuse a wrong rebase
    if (at !== undefined || !landing.design) freeFromFigmaBox(layer);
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
    const now = landingOf(state, comp, oldParent, parent, moved);
    const f = now.frame ?? clamp(Math.max(0, ...moved.flatMap(transformAnchors)));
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

/** A layer rebased anywhere but the design's place sits where that chain lands, which is no longer where Figma's box says (L-10). */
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
  // a copy has a design place as an added layer does: where it was made, which is what parentTo reads a chain through it against (L-54)
  state.added?.set(id, structuredClone(copy));
  return layerHandle(state, { comp, layer: copy });
}
