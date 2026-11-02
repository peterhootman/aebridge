// Mutation of the gate on real exports (contract section 4, phase2-contracts L-52, L-53): every leaf an export holds, moved past its tolerance, must be
// named by readExport as exactly that pointer, and moved inside it must be named by nothing. The leaves come from walking the export, not from
// anything readExport computed, so what it never looks at is a miss here and not a pass. A leaf a human cannot move carries the limit that says so.
import { lookup } from '../../src/ae/matchnames.ts';
import type { PaintStops } from '../../src/ae/rifx.ts';
import { fromMatchPath, plainPointer } from '../../src/ae/typed-map.ts';
import type { AeKeyData, AeirProject, ExportComp, ExportDoc, ExportLayer, ExportMarker, Keyframe, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { align, ownMarker, readExport, timeRule } from '../../src/roundtrip/index.ts';
import { floatStep, PATH_NOISE, TEXT_FILL_NOISE, STOP_NOISE, BG_STEP } from '../../src/roundtrip/tolerance.ts';
import type { CorpusEntry } from './corpus.ts';

export interface Tally {
  past: number;
  named: number; // exactly that pointer, and nothing else
  wrong: { want: string; got: string[] }[];
  inside: number;
  falseRows: { want: string; got: string[] }[];
  limited: number; // leaves a stated limit covers, not moved
}

export type Tallies = Map<string, Tally>;

interface Slot {
  kind: string;
  want: string; // id + pointer, the one row a move past tolerance must give, or '' where it must give none
  apply(value: unknown): void;
  read(): unknown;
  past: unknown;
  inside?: unknown;
  more?: (undo: boolean) => void; // what moves with it in After Effects
}

const MATERIALS = 'ADBE Vector Materials Group';
const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);

function tallyOf(t: Tallies, kind: string): Tally {
  let r = t.get(kind);
  if (r === undefined) {
    r = { past: 0, named: 0, wrong: [], inside: 0, falseRows: [], limited: 0 };
    t.set(kind, r);
  }
  return r;
}

/** A number's slot: past the tolerance from what the build expected, and inside it halfway to what AE read. */
function numberSlot(kind: string, want: string, obj: Record<string | number, unknown>, key: string | number, expected: number, tol: number): Slot {
  const got = obj[key] as number;
  return { kind, want, read: () => obj[key], apply: (v) => void (obj[key] = v), past: expected + 2.5 * tol, inside: got === expected ? expected + 0.4 * tol : (got + expected) / 2 };
}

function* numbers(kind: string, want: string, obj: Record<string | number, unknown>, key: string | number, expected: unknown, tol: (x: number) => number): Generator<Slot> {
  const v = obj[key];
  if (typeof v === 'number' && typeof expected === 'number') yield numberSlot(kind, want, obj, key, expected, tol(expected));
  else if (Array.isArray(v) && Array.isArray(expected)) {
    for (let i = 0; i < v.length; i++) yield* numbers(kind, want, v as unknown as Record<string | number, unknown>, i, expected[i], tol);
  }
}

const float = (x: number): number => floatStep(x, x);

function* pathSlots(kind: string, want: string, a: Record<string, unknown>, e: Record<string, unknown>): Generator<Slot> {
  for (const f of ['v', 'i', 'o']) yield* numbers(`${kind} path`, want, a, f, e[f], () => PATH_NOISE);
}

function* textSlots(kind: string, want: string, a: Record<string, unknown>, e: Record<string, unknown>): Generator<Slot> {
  for (const f of Object.keys(e)) {
    if (f === 'runs') continue;
    const was = a[f];
    if (typeof was === 'string') yield { kind: `${kind} text`, want, read: () => a[f], apply: (v) => void (a[f] = v), past: `${was}x` };
    else if (f === 'fill') yield* numbers(`${kind} text`, want, a, f, e[f], () => TEXT_FILL_NOISE);
    else if (f === 'stroke' || f === 'box') {
      const inner = was as Record<string, unknown>, target = e[f] as Record<string, unknown>;
      for (const g of Object.keys(target)) {
        if (typeof inner[g] === 'string') yield { kind: `${kind} text`, want, read: () => inner[g], apply: (v) => void (inner[g] = v), past: `${inner[g] as string}x` };
        else if (typeof inner[g] === 'boolean') yield { kind: `${kind} text`, want, read: () => inner[g], apply: (v) => void (inner[g] = v), past: !inner[g] };
        else yield* numbers(`${kind} text`, want, inner, g, target[g], g === 'color' ? () => TEXT_FILL_NOISE : float);
      }
    } else yield* numbers(`${kind} text`, want, a, f, e[f], float);
  }
}

function* keySlots(leaf: RawProperty, e: RawProperty, want: string, rule: number, t: Tally): Generator<Slot> {
  const keys = leaf.keys as Keyframe<unknown>[], eKeys = e.keys as Keyframe<unknown>[];
  const held = leaf.type === 'TextDocument';
  for (let k = 0; k < keys.length; k++) {
    const key = keys[k] as Keyframe<unknown>, ek = eKeys[k] as Keyframe<unknown>;
    const ae = key.ae as AeKeyData, ea = ek.ae as AeKeyData;
    if (ea?.roving === true) t.limited++; // AE gives a roving key its time (6.5 step 8)
    else yield numberSlot('key t', want, key as unknown as Record<string, unknown>, 't', ek.t, rule);
    if (held) yield* textSlots('key v', want, key.v as Record<string, unknown>, ek.v as Record<string, unknown>);
    else if (leaf.type === 'Shape') yield* pathSlots('key v', want, key.v as Record<string, unknown>, ek.v as Record<string, unknown>);
    else yield* numbers('key v', want, key as unknown as Record<string, unknown>, 'v', ek.v, float);
    if (!ae) continue;
    for (const side of ['interpIn', 'interpOut'] as const) yield { kind: 'key interp', want, read: () => ae[side], apply: (v) => void (ae[side] = v as AeKeyData['interpIn']), past: ae[side] === 'BEZIER' ? 'LINEAR' : 'BEZIER' };
    if (held) continue;
    for (const flag of ['temporalContinuous', 'temporalAutoBezier', 'spatialContinuous', 'spatialAutoBezier', 'roving'] as const) {
      if (ae[flag] === undefined) continue; // AE has no such flag on this family
      yield { kind: 'key flag', want, read: () => ae[flag], apply: (v) => void (ae[flag] = v as boolean), past: ae[flag] !== true };
    }
    for (const side of ['In', 'Out'] as const) {
      const interp = side === 'In' ? ae.interpIn : ae.interpOut;
      const list = side === 'In' ? ae.easeIn : ae.easeOut;
      const eList = side === 'In' ? ea.easeIn : ea.easeOut;
      if (interp !== 'BEZIER' || ea.roving === true) {
        t.limited += list.length * 2; // a side that is not BEZIER reads a chord AE works out (P3-5)
        continue;
      }
      const derived = ea.temporalAutoBezier === true;
      for (let n = 0; n < list.length; n++) {
        const ease = list[n] as { speed: number; influence: number }, eEase = (eList[n] ?? eList[0]) as { speed: number; influence: number };
        const outer = side === 'In' ? k === 0 : k === keys.length - 1;
        const base = outer ? 0 : eEase.speed;
        const bit = (x: number): number => (x === 0 ? 1e-9 : x * (1 + 1e-12));
        const tol = (x: number): number => 1e-2 * Math.max(1, Math.abs(x));
        yield { kind: derived ? 'key speed derived' : 'key speed literal', want, read: () => ease.speed, apply: (v) => void (ease.speed = v as number), past: derived ? base + tol(base) : bit(base) };
        yield { kind: derived ? 'key influence derived' : 'key influence literal', want, read: () => ease.influence, apply: (v) => void (ease.influence = v as number), past: derived ? eEase.influence + tol(eEase.influence) : bit(eEase.influence) };
      }
    }
    for (const f of ['tanIn', 'tanOut'] as const) {
      const et = ea[f];
      if (!et) continue;
      yield* numbers('key tangent', want, ae as unknown as Record<string, unknown>, f, et, float);
    }
  }
}

function pointerOf(path: string[], layer: Layer): string | null {
  try {
    return plainPointer(fromMatchPath(path));
  } catch {
    const m = /:(\d+)$/.exec(path[1] ?? '');
    if (path[0] === 'ADBE Effect Parade' && m !== null && path.length === 3) {
      const fx = layer.effects[Number(m[1]) - 1];
      if (fx?.kind === 'raw') return `/effects/${Number(m[1]) - 1}/params/${fx.params.findIndex((p) => p.matchName === path[2])}/value`;
    }
    return null;
  }
}

function groupPointer(path: string[]): string | null {
  let out = '';
  for (const el of path) {
    const m = /^(.*):(\d+)$/.exec(el);
    if (!m) continue;
    const i = Number(m[2]) - 1;
    if (m[1] === 'ADBE Mask Atom') out += `/masks/${i}`;
    else if (m[1] === 'ADBE Text Animator') out += `/animators/${i}`;
    else if (m[1] === 'ADBE Text Selector') out += `/selectors/${i}`;
    else if (path[0] === 'ADBE Effect Parade') out += `/effects/${i}`;
    else out += out === '' ? `/contents/${i}` : `/items/${i}`;
  }
  return out === '' ? null : out;
}

/** Every leaf of one layer's props, walked beside the expected tree. */
function* propSlots(e: PropertyGroup, a: PropertyGroup, path: string[], ePathRoot: boolean, id: string, layer: Layer, rule: number, tallies: Tallies): Generator<Slot> {
  const indexed = lookup(e.mn)?.indexed === true;
  const eKids = e.children.filter((c) => c.mn !== 'ADBE Marker');
  const aKids = a.children.filter((c) => c.mn !== 'ADBE Marker' && c.mn !== MATERIALS);
  const { pairs, added } = align(eKids, aKids);
  for (const [i, j] of pairs) {
    const ec = eKids[i] as PropertyGroup | RawProperty, ac = aKids[j] as PropertyGroup | RawProperty;
    const seg = indexed ? `${ec.mn}:${i + 1}` : ec.mn;
    const next = [...path, seg];
    if (isGroup(ec) && isGroup(ac)) {
      const at = groupPointer(next);
      if (ec.name !== undefined) yield { kind: 'group name', want: `${id}${at ?? next.join('/')}/name`, read: () => ac.name, apply: (v) => void (ac.name = v as string), past: `${ac.name ?? ''}x` };
      if (ac.enabled !== undefined) yield { kind: 'group enabled', want: `${id}${at ?? next.join('/')}/enabled`, read: () => ac.enabled, apply: (v) => void (ac.enabled = v as boolean), past: !ac.enabled };
      if (ec.attrs !== undefined && ac.attrs !== undefined) {
        const attrs = ac.attrs;
        yield { kind: 'mask attrs', want: `${id}${at as string}/mode`, read: () => attrs.maskMode, apply: (v) => void (attrs.maskMode = v as string), past: attrs.maskMode === 'ADD' ? 'SUBTRACT' : 'ADD' };
        yield { kind: 'mask attrs', want: `${id}${at as string}/inverted`, read: () => attrs.inverted, apply: (v) => void (attrs.inverted = v as boolean), past: !attrs.inverted };
      }
      yield* propSlots(ec, ac, next, false, id, layer, rule, tallies);
      continue;
    }
    if (isGroup(ec) || isGroup(ac)) continue;
    if (ec.type === 'NoValue') continue; // no value through the API: the stream is mutated in stopSlots
    if (ec.type === 'Custom') {
      tallyOf(tallies, 'custom leaf').limited++;
      continue;
    }
    const pointer = pointerOf(next, layer);
    const want = `${id}${pointer ?? next.join('/')}`;
    const leaf = ac as unknown as Record<string, unknown>;
    yield { kind: 'expression', want, read: () => ac.expression, apply: (v) => { if (v === undefined) delete ac.expression; else ac.expression = v as string; }, past: `${ac.expression ?? 'value'} + 1` };
    if (ac.keys && ec.keys) {
      yield* keySlots(ac, ec, want, rule, tallyOf(tallies, 'key t'));
      continue;
    }
    if (ac.keys || ec.keys) continue;
    if (ec.type === 'Shape') yield* pathSlots('static', want, ac.value as Record<string, unknown>, ec.value as Record<string, unknown>);
    else if (ec.type === 'TextDocument') yield* textSlots('static', want, ac.value as Record<string, unknown>, ec.value as Record<string, unknown>);
    else if (ec.type === 'LayerIndex' || ec.type === 'MaskIndex') yield { kind: 'static index', want, read: () => leaf['value'], apply: (v) => void (leaf['value'] = v), past: `${String(leaf['value'])}x` };
    else yield* numbers('static', want, leaf, 'value', ec.value, float);
  }
  for (const j of added) {
    const ac = aKids[j] as PropertyGroup | RawProperty;
    const seg = indexed ? `${ac.mn}:${a.children.indexOf(ac) + 1}` : ac.mn;
    yield* untypedSlots(ac, [...path, seg], id);
  }
}

/** A leaf no build wrote: nothing to read it against but AE's default, and past that it is a human's. */
function* untypedSlots(a: PropertyGroup | RawProperty, path: string[], id: string): Generator<Slot> {
  if (isGroup(a)) {
    if (a.mn === MATERIALS) return;
    const indexed = lookup(a.mn)?.indexed === true;
    for (const [i, c] of a.children.entries()) yield* untypedSlots(c, [...path, indexed ? `${c.mn}:${i + 1}` : c.mn], id);
    return;
  }
  const leaf = a as unknown as Record<string, unknown>;
  const want = `${id}${path.join('/')}`;
  if (a.type === 'NoValue' || a.keys !== undefined) return;
  if (typeof a.value === 'number') yield numberSlot('untyped', want, leaf, 'value', a.value, float(a.value));
  else if (Array.isArray(a.value)) yield* numbers('untyped', want, leaf, 'value', structuredClone(a.value), float);
}

function* flagSlots(a: ExportLayer, e: ExportLayer, id: string, shapeOrText: boolean, rule: number, others: string[], tallies: Tallies): Generator<Slot> {
  const f = a.flags as unknown as Record<string, unknown>;
  const flag = (name: string, pointer: string, past: unknown): Slot => ({ kind: `flag ${name}`, want: `${id}${pointer}`, read: () => f[name], apply: (v) => void (f[name] = v), past });
  for (const n of ['enabled', 'shy', 'guide', 'locked', 'solo', 'motionBlur'] as const) yield flag(n, `/ae/${n}`, !f[n]);
  yield flag('label', '/ae/label', ((f['label'] as number) + 1) % 16);
  yield flag('blend', '/blend', f['blend'] === 'NORMAL' ? 'MULTIPLY' : 'NORMAL');
  if (shapeOrText) tallyOf(tallies, 'flag collapse').limited++; // reads true on every shape and text layer whatever a build wrote (P3-5)
  else yield flag('collapse', '/ae/collapse', !f['collapse']);
  const other = others.find((t) => t !== a.identity.token);
  if (other !== undefined) {
    yield flag('parent', '/parent', other);
    yield flag('matte', '/matte', { source: other, type: a.flags.matte?.type === 'ALPHA' ? 'LUMA' : 'ALPHA' });
  }
  for (const n of ['inPoint', 'outPoint'] as const) yield { ...numberSlot(`flag ${n}`, `${id}/${n}`, f, n, e.flags[n], rule) };
}

/** What a slide does in After Effects: the layer goes, and keys, markers and the in and out points go with it (p17). */
function slideSlot(a: ExportLayer, id: string, rule: number): Slot {
  const d = 10 * rule + 0.5;
  const shift = (sign: number): void => {
    const f = a.flags;
    f.startTime += sign * d;
    f.inPoint += sign * d;
    f.outPoint += sign * d;
    const stack: (PropertyGroup | RawProperty)[] = [a.props];
    while (stack.length) {
      const n = stack.pop() as PropertyGroup | RawProperty;
      if (isGroup(n)) {
        stack.push(...n.children);
        continue;
      }
      if (n.mn === 'ADBE Marker') for (const m of (n.value ?? []) as { t: number }[]) m.t += sign * d;
      for (const k of n.keys ?? []) k.t += sign * d;
    }
  };
  let on = false;
  return { kind: 'slide', want: `${id}/startTime`, read: () => on, apply: (v) => { if (v !== on) shift(v === true ? 1 : -1); on = v === true; }, past: true };
}

function* identitySlots(a: ExportLayer, id: string): Generator<Slot> {
  const who = a.identity as unknown as Record<string, unknown>;
  yield { kind: 'identity name', want: `${id}/name`, read: () => who['name'], apply: (v) => void (who['name'] = v), past: `${a.identity.name}x` };
  yield { kind: 'identity comment', want: `${id}/ae/comment`, read: () => who['comment'], apply: (v) => void (who['comment'] = v), past: `${a.identity.comment}x` };
  const source = a.source;
  if (source?.width !== undefined) {
    const s = source as unknown as Record<string, unknown>;
    yield { kind: 'source', want: `${id}/source`, read: () => s['width'], apply: (v) => void (s['width'] = v), past: source.width + 1 };
  }
}

/** Markers: a human's by every field, and what the pipeline wrote by none (P3-18). */
function* markerSlots(list: ExportMarker[], want: string, rule: number): Generator<Slot> {
  for (const m of list) {
    const o = m as unknown as Record<string, unknown>;
    if (ownMarker(m.comment)) {
      yield { kind: 'own marker', want: '', read: () => o['t'], apply: (v) => void (o['t'] = v), past: m.t + 1 };
      continue;
    }
    yield { kind: 'human marker', want, read: () => o['comment'], apply: (v) => void (o['comment'] = v), past: `${m.comment}x` };
    yield numberSlot('human marker', want, o, 't', m.t, rule);
    yield { kind: 'human marker', want, read: () => o['duration'], apply: (v) => { if (v === undefined) delete o['duration']; else o['duration'] = v; }, past: (m.duration ?? 0) + 1 };
  }
}

function* stopSlots(a: ExportLayer, paints: readonly PaintStops[] | undefined, e: ExportLayer, id: string, tallies: Tallies): Generator<Slot> {
  if (paints === undefined) return;
  let ordinal = -1;
  const walk = function* (g: PropertyGroup, eg: PropertyGroup | undefined, path: string[]): Generator<Slot> {
    const kids = g.children.filter((c) => c.mn !== 'ADBE Marker' && c.mn !== MATERIALS);
    for (const [i, c] of kids.entries()) {
      if (!isGroup(c)) continue;
      const indexed = lookup(g.mn)?.indexed === true;
      const next = [...path, indexed ? `${c.mn}:${i + 1}` : c.mn];
      const ec = eg?.children.filter((x) => x.mn !== 'ADBE Marker')[i] as PropertyGroup | undefined;
      if (/ADBE Vector Graphic - G-(Fill|Stroke)/.test(c.mn)) {
        ordinal++;
        const stream = paints.find((p) => p.paint === ordinal);
        if (stream?.stops) {
          const want = `${id}${groupPointer(next) as string}/stops`;
          for (const stop of stream.stops.color) yield* numbers('stops', want, stop as unknown as Record<string, unknown>, 'rgb', [...stop.rgb], () => STOP_NOISE);
          for (const stop of stream.stops.alpha) yield numberSlot('stops', want, stop as unknown as Record<string, unknown>, 'a', stop.a, STOP_NOISE);
        } else tallyOf(tallies, 'stops').limited++; // a paint with no stream holds the AE default
      }
      if (ec !== undefined) yield* walk(c, ec, next);
    }
  };
  yield* walk(a.props, e.props, []);
}

function* compSlots(a: ExportComp, e: ExportComp): Generator<Slot> {
  const id = a.id;
  const s = a.settings as unknown as Record<string, unknown>, es = e.settings;
  const slot = (kind: string, pointer: string, o: Record<string, unknown>, key: string, past: unknown): Slot => ({ kind, want: `${id}${pointer}`, read: () => o[key], apply: (v) => void (o[key] = v), past });
  yield slot('comp name', '/name', a as unknown as Record<string, unknown>, 'name', `${a.name}x`);
  yield slot('comp size', '/width', s, 'width', es.width + 1);
  yield slot('comp size', '/height', s, 'height', es.height + 1);
  yield slot('comp shy', '/hideShyLayers', s, 'hideShyLayers', !es.hideShyLayers);
  const rule = timeRule({ fps: es.fps, stretch: 100, startTime: 0 });
  yield numberSlot('comp duration', `${id}/durationFrames`, s, 'duration', es.duration, rule);
  yield* numbers('comp work area', `${id}/workArea`, s, 'workArea', es.workArea, () => rule);
  yield* numbers('comp fps', `${id}/fps`, s, 'fps', es.fps, float);
  yield* numbers('comp background', `${id}/bgColor`, s, 'bgColor', es.bgColor, () => BG_STEP);
  yield* markerSlots(a.markers, `${id}/markers`, rule);
}

/** The document with one comp's one layer in it: the other comps stay, emptied, since a speed's unit can read a nested comp's height. */
function slim(doc: AeirProject, compId: string, layers: Layer[]): AeirProject {
  return { ...doc, plan: [], report: [], assets: [], comps: doc.comps.map((c) => ({ ...c, layers: c.id === compId ? layers : [] })) };
}

function run(t: Tally, slot: Slot, exec: () => string[]): void {
  const was = slot.read();
  t.past++;
  slot.apply(slot.past);
  const got = exec();
  slot.apply(was);
  if (slot.want === '' ? got.length === 0 : got.length === 1 && got[0] === slot.want) t.named++;
  else t.wrong.push({ want: slot.want, got });
  if (slot.inside === undefined) return;
  t.inside++;
  slot.apply(slot.inside);
  const none = exec();
  slot.apply(was);
  if (none.length > 0) t.falseRows.push({ want: slot.want, got: none });
}

/** Every leaf of a corpus entry: each move runs readExport on a document of that one layer, which is what makes it possible to run them all. */
export function mutateEntry(entry: CorpusEntry, tallies: Tallies, stride = 1): void {
  const doc = entry.snapshot.doc;
  let seen = 0;
  for (const ec of entry.expected.comps) {
    const ac = entry.export.comps.find((c) => c.id === ec.id) as ExportComp;
    const irComp = doc.comps.find((c) => c.id === ec.id);
    if (irComp === undefined) continue;
    const others = ec.layers.map((l) => l.identity.token);
    const compDoc = slim(doc, ec.id, []);
    const emptyE: ExportDoc = { ...entry.expected, comps: [{ ...ec, layers: [] }] };
    const emptyA = { ...entry.export, comps: [{ ...ac, layers: [] }] } as ExportDoc;
    for (const slot of compSlots((emptyA.comps[0] as ExportComp), ec)) {
      if (seen++ % stride !== 0) continue;
      run(tallyOf(tallies, slot.kind), slot, () => readExport(compDoc, emptyE, emptyA).changes.map((c) => `${c.id}${c.pointer}`));
    }
    for (const el of ec.layers) {
      const al = ac.layers.find((l) => l.identity.token === el.identity.token) as ExportLayer;
      const id = el.identity.token.slice(4);
      const layer = irComp.layers.find((l) => l.id === id) as Layer;
      const layerDoc = slim(doc, ec.id, [layer]);
      const e: ExportDoc = { ...entry.expected, comps: [{ ...ec, layers: [el] }] };
      const a = { ...entry.export, comps: [{ ...ac, layers: [al] }] } as ExportDoc;
      const fps = ec.settings.fps;
      const rule = timeRule({ fps, stretch: el.flags.stretch, startTime: el.flags.startTime * fps });
      const flat = el.source?.kind === 'shape' || el.source?.kind === 'text';
      const slots = function* (): Generator<Slot> {
        yield* identitySlots(al, id);
        yield* flagSlots(al, el, id, flat, rule, others, tallies);
        yield slideSlot(al, id, rule);
        yield* markerSlots(((al.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty | undefined)?.value ?? []) as ExportMarker[], `${id}/markers`, rule);
        yield* propSlots(el.props, al.props, [], true, id, layer, rule, tallies);
        yield* stopSlots(al, entry.gradients[al.identity.token], el, id, tallies);
      };
      for (const slot of slots()) {
        if (seen++ % stride !== 0) continue;
        run(tallyOf(tallies, slot.kind), slot, () => readExport(layerDoc, e, a, entry.gradients).changes.map((c) => `${c.id}${c.pointer}`));
      }
    }
  }
}
