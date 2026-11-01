// What the per-layer compare needs to know about a layer at one frame of an animated comp (section 8, 12.7), for
// `verify --against ae` and `evidence ingest` across several frames. The compare measures real ink in both images, so a
// keyed Position, Scale or Rotation on a text layer stays fully gated: shared.bounds samples them at the frame, and what
// moves is the same in AE and the preview. The rect goes stale only where the glyphs leave it, or where the reading the D1
// gates start from is not the text's document:
//
//   - an active text animator moves glyphs out of the layer's box, so the rect is grown by the most it can move them and the
//     gates keep reading the real ink;
//   - a fill animator recolours glyphs, so the coverage is read against the colour the document does not have;
//   - a keyed document changes fill and size per key, so they are read at the frame, not from the first key;
//   - motion blur smears a moving layer in AE and never in the preview, which no gate can read: measured, not gated, and
//     COMPARE_UNCHECKED lists it, so a gate that could not be judged never reads as passed.
//
// A layer outside its in and out points at the frame draws nothing in either image and has no rect to score.
import type { AeirProject, Animated, Comp, Layer, PrecompLayer, RGB, TextAnimator, TextDocument, TextLayer } from '../ir/types.ts';
import { isContainer, isMatteRole } from '../plan/model.ts';
import { bounds, sampleTrack } from '../shared/bounds.ts';
import { walkTracks } from '../shared/compile.ts';

type Rect = { x: number; y: number; width: number; height: number };

/** True when the layer draws at this comp frame (AE's in point is inclusive, its out point exclusive). */
export function activeAt(layer: Pick<Layer, 'inPoint' | 'outPoint'>, frame: number): boolean {
  return frame >= layer.inPoint && frame < layer.outPoint;
}

/** The nested comp's frame shown by a precomp layer at a frame of its parent comp: time remap, else start time and stretch. */
export function nestedFrame(layer: Pick<PrecompLayer, 'timeRemap' | 'startTime' | 'stretch'>, frame: number, fps: number): number {
  if (layer.timeRemap) return sampleTrack(layer.timeRemap, frame, fps);
  const stretch = layer.stretch !== undefined && layer.stretch > 0 ? layer.stretch / 100 : 1;
  return (frame - layer.startTime) / stretch;
}

/** The text document in force at a frame: documents are hold keys. */
export function documentAt(layer: TextLayer, frame: number): TextDocument {
  const d = layer.doc as Animated<TextDocument>;
  if ('k' in d) return d.k;
  let cur = d.keys[0]?.v as TextDocument;
  for (const k of d.keys) if (k.t <= frame) cur = k.v;
  return cur;
}

const numberAt = (a: Animated<number | number[] | RGB> | undefined, frame: number, fps: number): number[] => {
  if (!a) return [];
  const v = sampleTrack(a as Animated<number | number[]>, frame, fps);
  return Array.isArray(v) ? v : [v];
};

/** How strongly a selector takes any part of the text at a frame: 0 when its range is empty, or an Offset carried it off the text. */
function selectionAt(a: TextAnimator, frame: number, fps: number): number {
  const sel = a.selectors[0];
  if (!sel) return 1;
  const start = sampleTrack(sel.start, frame, fps);
  const end = sampleTrack(sel.end, frame, fps);
  if (Math.abs(end - start) < 1e-9) return 0;
  if (sel.units !== 1) return 1;
  const offset = sampleTrack(sel.offset, frame, fps);
  return Math.max(start, end) + offset <= 0 || Math.min(start, end) + offset >= 100 ? 0 : 1;
}

export interface TextAtFrame {
  /** The fill colours the coverage reads against: the document's and every run's at this frame, or an animator's. */
  fills: [number, number, number][];
  /** Font size at this frame in comp px, the layer's own scale applied. */
  em: number;
  /** How far an active animator can move ink past the layer's rect on each axis, comp px; 0 when none does at this frame. */
  growX: number;
  growY: number;
  /** False when the frame cannot be judged by the text gates (the note says why). */
  gate: boolean;
  note?: string;
  /** Animator properties active at this frame, for the note and the tests. */
  active: string[];
}

const NEUTRAL: Record<string, number[]> = { opacity: [100], position: [0, 0], scale: [100, 100], rotation: [0], tracking: [0], strokeWidth: [0], lineSpacing: [0, 0] };

function neutral(name: string, v: number[]): boolean {
  const n = NEUTRAL[name];
  if (!n) return false;
  return v.every((x, i) => Math.abs(x - (n[i] ?? n[0] as number)) < 1e-6);
}

/** Text gates and readings for one text layer at one frame; `siblings` is its comp's layers, for a keyed parent. */
export function textAtFrame(layer: TextLayer, frame: number, fps: number, siblings: readonly Layer[] = []): TextAtFrame {
  const doc = documentAt(layer, frame);
  const fills: [number, number, number][] = [];
  const add = (c: readonly number[] | null | undefined): void => {
    if (!Array.isArray(c) || c.length < 3) return;
    const v: [number, number, number] = [c[0] as number, c[1] as number, c[2] as number];
    if (!fills.some((o) => o.every((x, i) => Math.abs(x - (v[i] as number)) < 1e-6))) fills.push(v);
  };
  add(doc.fill);
  for (const r of doc.runs ?? []) add(r.fill);
  const scale = sampleTrack(layer.transform.scale, frame, fps);
  const factor = Math.max(Math.abs(scale[0]), Math.abs(scale[1])) / 100;
  const em = doc.size * factor;
  const chars = Array.from(doc.text).length;
  let growX = 0;
  let growY = 0;
  const reach = (x: number, y: number): void => {
    growX = Math.max(growX, Math.abs(x) * factor);
    growY = Math.max(growY, Math.abs(y) * factor);
  };
  const active: string[] = [];
  for (const a of layer.animators) {
    if (selectionAt(a, frame, fps) === 0) continue;
    for (const [name, track] of Object.entries(a.props)) {
      if (!track) continue;
      const v = numberAt(track, frame, fps);
      if (name === 'fillColor') {
        active.push(name);
        add(v);
        continue;
      }
      if (neutral(name, v)) continue;
      active.push(name);
      if (name === 'position') reach(v[0] ?? 0, v[1] ?? 0);
      else if (name === 'tracking') reach((v[0] ?? 0) * chars, 0);
      else if (name === 'lineSpacing') reach(v[0] ?? 0, v[1] ?? 0);
      else if (name === 'strokeWidth') reach(v[0] ?? 0, v[0] ?? 0);
      else if (name === 'rotation') reach(doc.size, doc.size);
      else if (name === 'scale') {
        // each glyph grows about its own anchor: a whole line by the factor, a glyph taller by it
        const sx = Math.abs(v[0] ?? 100) / 100;
        const sy = Math.abs(v[1] ?? 100) / 100;
        reach(doc.size * chars * Math.max(0, sx - 1), doc.size * Math.max(0, sy - 1));
      }
    }
  }
  const out: TextAtFrame = { fills, em, growX, growY, gate: true, active };
  if (layer.ae.motionBlur === true && movesAt(layer, frame, siblings)) {
    out.gate = false;
    out.note = motionBlurNote(frame);
  }
  return out;
}

const isKeyed = (a: Animated<unknown>): a is { keys: { t: number; v: unknown }[] } => 'keys' in a;

function trackMovesAt(a: Animated<unknown>, frame: number): boolean {
  if (!isKeyed(a)) return false;
  const keys = a.keys;
  for (let i = 0; i + 1 < keys.length; i++) {
    const k = keys[i] as { t: number; v: unknown };
    const n = keys[i + 1] as { t: number; v: unknown };
    if (frame >= k.t && frame <= n.t && JSON.stringify(k.v) !== JSON.stringify(n.v)) return true;
  }
  return false;
}

/** True when a keyed transform of the layer, or of a parent among `siblings`, changes across this frame (what motion blur reads). */
export function movesAt(layer: Layer, frame: number, siblings: readonly Layer[] = []): boolean {
  const seen = new Set<string>();
  let cur: Layer | undefined = layer;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    const t: Layer['transform'] = cur.transform;
    const pos = 'separated' in t.position ? [t.position.x, t.position.y] : [t.position];
    if ([t.anchor, t.scale, t.rotation, ...pos].some((a) => trackMovesAt(a as Animated<unknown>, frame))) return true;
    const parent: string | undefined = cur.parent;
    cur = parent !== undefined ? siblings.find((l) => l.id === parent) : undefined;
  }
  return false;
}

function motionBlurNote(frame: number): string {
  return `moving at frame ${frame} with motion blur on: After Effects smears it and the preview draws it sharp`;
}

/** The leaf's gate for a non-text layer at a frame: only motion blur takes it away. */
export function leafAtFrame(layer: Layer, frame: number, siblings: readonly Layer[] = []): { gate: boolean; note?: string } {
  if (layer.ae.motionBlur === true && movesAt(layer, frame, siblings)) return { gate: false, note: motionBlurNote(frame) };
  return { gate: true };
}

/** A rect grown on both sides of each axis. */
export function growRect(r: Rect, x: number, y: number = x): Rect {
  return x > 0 || y > 0 ? { x: r.x - x, y: r.y - y, width: r.width + 2 * x, height: r.height + 2 * y } : r;
}


// ------------------------------------------------------------------------------------------- what a comp edge cuts

/** A keyed layer that leaves the comp it sits in: a CT-off precomp cuts it there, in After Effects as in every preview. */
export interface CompClip {
  comp: Comp;
  layer: Layer;
  /** The first and last frame of that comp on which the layer is past where it rests. */
  from: number;
  to: number;
  /** The most it goes past that, in comp px. */
  by: number;
}

const MOVING = /^\/(transform|animators)\/|\/(path|size)$|^\/contents\/.*\/transform\//;
const CLIP_SAMPLES = 60;
const CLIP_SLACK = 0.5;

function ownMotion(layer: Layer): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  walkTracks(layer, (track, pointer) => {
    if (!MOVING.test(pointer)) return;
    for (const k of track.keys) {
      lo = Math.min(lo, k.t);
      hi = Math.max(hi, k.t);
    }
  });
  return lo <= hi ? [lo, hi] : null;
}

/** The frames over which a layer can move: its own keys and those of its parent chain. */
function motionSpan(comp: Comp, layer: Layer): [number, number] | null {
  const byId = new Map(comp.layers.map((l) => [l.id, l] as const));
  let span: [number, number] | null = null;
  const seen = new Set<string>();
  for (let cur: Layer | undefined = layer; cur !== undefined && !seen.has(cur.id); cur = cur.parent !== undefined ? byId.get(cur.parent) : undefined) {
    seen.add(cur.id);
    const own = ownMotion(cur);
    if (own !== null) span = span === null ? own : [Math.min(span[0], own[0]), Math.max(span[1], own[1])];
  }
  return span;
}

/** How far the layer's rect reaches past each side of the comp at a frame: left, top, right, bottom. */
function pastEdges(doc: AeirProject, comp: Comp, layer: Layer, frame: number): number[] | null {
  let r: { x: number; y: number; width: number; height: number };
  try {
    r = bounds(doc, comp.id, layer.id, { space: 'comp', at: frame });
  } catch {
    return null; // a layer the bounds cannot measure says nothing here
  }
  let { x, width } = r;
  const { y, height } = r;
  let growY = 0;
  if (layer.kind === 'text') {
    const grown = textAtFrame(layer, frame, comp.fps, comp.layers);
    growY = grown.growY;
    // tracking grows a line away from its alignment edge; anything else can reach either way
    const movers = grown.active.filter((a) => a !== 'opacity' && a !== 'fillColor');
    if (movers.length === 1 && movers[0] === 'tracking' && documentAt(layer, frame).justification === 0) width += grown.growX;
    else {
      x -= grown.growX;
      width += 2 * grown.growX;
    }
  }
  return [-x, growY - y, x + width - comp.width, y + height + growY - comp.height].map((v) => Math.max(0, v));
}

/** Which edges of a nested comp a viewer can see: left, top, right, bottom. A precomp wider than its parent has no right edge to cut at. */
function seenEdges(doc: AeirProject, parent: Comp, host: Layer): boolean[] {
  try {
    const r = bounds(doc, parent.id, host.id, { space: 'comp', at: 0 });
    return [r.x >= 0, r.y >= 0, r.x + r.width <= parent.width, r.y + r.height <= parent.height];
  } catch {
    return [true, true, true, true];
  }
}

/** Every keyed layer that goes past a visible edge of a comp nested without collapse, beyond what it overhangs at rest. */
export function clippedByComp(doc: AeirProject): CompClip[] {
  const cut = new Map<string, boolean[]>();
  for (const c of doc.comps) {
    for (const l of c.layers) {
      if (l.kind !== 'precomp' || l.ae.collapse === true) continue;
      const seen = seenEdges(doc, c, l);
      cut.set(l.comp, (cut.get(l.comp) ?? [false, false, false, false]).map((v, i) => v || (seen[i] as boolean)));
    }
  }
  const out: CompClip[] = [];
  for (const comp of doc.comps) {
    const edges = cut.get(comp.id);
    if (edges === undefined) continue;
    for (const layer of comp.layers) {
      if (layer.kind === 'null' || layer.ae.enabled === false || isContainer(layer) || isMatteRole(layer)) continue;
      const span = motionSpan(comp, layer);
      if (span === null) continue;
      const step = Math.max(1, Math.ceil((span[1] - span[0]) / CLIP_SAMPLES));
      const rows: { frame: number; past: number[] }[] = [];
      for (let f = span[0]; ; f = Math.min(f + step, span[1])) {
        if (activeAt(layer, f)) {
          const past = pastEdges(doc, comp, layer, f);
          if (past !== null) rows.push({ frame: f, past });
        }
        if (f >= span[1]) break;
      }
      if (rows.length === 0) continue;
      const rest = [0, 1, 2, 3].map((i) => Math.min(...rows.map((r) => r.past[i] as number)));
      const over = rows.map((r) => ({ frame: r.frame, by: Math.max(...r.past.map((v, i) => (edges[i] === true ? v - (rest[i] as number) : 0))) })).filter((r) => r.by > CLIP_SLACK);
      const first = over[0];
      const last = over[over.length - 1];
      if (first !== undefined && last !== undefined) out.push({ comp, layer, from: first.frame, to: last.frame, by: Math.max(...over.map((r) => r.by)) });
    }
  }
  return out;
}
