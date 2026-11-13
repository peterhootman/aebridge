// The merge (ARCHITECTURE.md 11.3, as docs/dev-notes/phase3-contracts.md amends it): three-way between the ancestor, the last document Claude
// produced (P3-2), what AE holds and a next pass run from the imported scene (P3-1). AE accumulates every human edit, so ae against the ancestor shows
// all of the human's work on every round and nothing here remembers an earlier one: no carried owner and no carried deletion. The one list that does
// travel is `removedLayers`, because a layer the last merge disabled stands in AE and in no ancestor, and only that list tells it from a human's.
//
// The merged document starts as what AE holds, so a leaf nobody changed keeps the ancestor's representation exactly (P3-4), and every leaf of the
// union of the three is decided here: never from what the overlay happened to record. Times are read on each side's own terms (P3-10), so a slide in
// AE is one change to startTime, and a value that comes from next lands where AE holds the layer. Only `next` and `perKey` write (P3-11): what next
// asked that no op can write stays out of the document and is said (P3-15), and a lock the ancestor did not have means no (P3-26).
import { createHash } from 'node:crypto';
import { lookup } from '../ae/matchnames.ts';
import { trackInfoOf } from '../ae/track-info.ts';
import { qualifyPointer, toMatchPath, TypedMapError } from '../ae/typed-map.ts';
import type { AeEase, AeKeyData, AeirProject, Comp, Keyframe, Layer, LayerStyle, Marker, MergeChange, MergeInfo, PlanDecision, ReportItem, SourceInfo, TextLayer } from '../ir/types.ts';
import { escapePointer } from '../ir/walk.ts';
import { walkTracks } from '../shared/compile.ts';
import { trackKind, type TrackInfo } from '../shared/kinds.ts';
import { align } from './align.ts';
import { toFrames } from './inverse.ts';
import { noteItems } from './notes.ts';
import { irKeysThatDiffer, type KeyPlace, sameIr, timeRule } from './tolerance.ts';

export interface MergeOptions {
  prefer?: 'ae' | 'next'; // which side a conflict's flip takes: statics go to next and keys to ae unless this says the other
  resolve?: Readonly<Record<string, 'ae' | 'next'>>; // a conflict's pointer, as merge.md lists it, to the side it takes, whatever --prefer says: an answer for every kind of conflict (section 6)
  base?: string; // the buildId of the snapshot, by default what the ae document names
  aeSha256?: string; // the sha256 of the ae document as ingested, by default of its JSON
  next?: string; // the name of the next input, for source.next
  removedLayers?: readonly string[]; // merge.removedLayers of the last merge: what stands in AE as kept, in no ancestor, and is no human's
}

export interface MergeResult {
  doc: AeirProject;
  items: ReportItem[];
}

const STAGE = 'merge';
const RED = 1; // AE's first label

/** Fields with no AE side, or that follow another: the document keeps AE's, and they are no one's leaf. */
const NOT_LEAVES = new Set(['id', 'kind', 'role', 'helperOf', 'figmaName', 'createdBy', 'origin', 'isolate', 'place', 'pivot', 'squircle', 'cornerRadii', 'derivedFrom', 'preset', 'separated', 'markers', 'startTime', 'stretch', 'inPoint', 'outPoint']);
/** Objects and lists that are one value, whatever they hold. */
const ATOMS = new Set(['matte', 'stops', 'crop', 'extra']);
/** A human's rename, reparenting and every `ae` field come from ae, whatever next did (11.3). */
const HUMAN_FIRST = /^\/(name|parent|matte|ae\/.*)$/;
/** Plan kinds that only add or take helper layers, which the layer rules carry, or move a value, which the leaves carry: anything else changes what stands, and no op does that (P3-15). */
const NOT_STRUCTURE = new Set(['helperBundle', 'framePaints', 'groupOpacity']);
const COMP_FIELDS = ['name', 'folder', 'width', 'height', 'fps', 'durationFrames', 'bgColor', 'workArea', 'hideShyLayers', 'comment', 'label'] as const;
const CARRIED = ['folders', 'footage', 'fonts', 'assets'] as const;
/** The members of a TextDocument (src/ir/types.ts), each of which setText writes on its own. */
const TEXT_FIELDS = new Set(['text', 'font', 'size', 'fill', 'stroke', 'tracking', 'leading', 'baselineShift', 'justification', 'caps', 'spaceAfter', 'spaceBefore', 'box', 'runs']);

/** A static text document's members, or null where the value is keys or no document. */
function docMembers(v: unknown): Record<string, unknown> | null {
  return isObject(v) && !('keys' in v) && isObject(v['k']) ? (v['k'] as Record<string, unknown>) : null;
}

/** The members two documents hold apart. */
function membersDiffer(x: Record<string, unknown>, y: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((f) => !sameIr(x[f], y[f]));
}

type Obj = Record<string, unknown>;
type Key = Keyframe<unknown>;

interface Side {
  layer: Layer;
  comp: Comp;
}

/** One layer the ancestor and AE both hold. `h` starts as what AE holds and is what the merged document ends up with. */
interface Case {
  id: string;
  a: Side;
  h: Side;
  n: Side; // next, or the ancestor where next has no word on this layer
  locked: boolean; // a lock the ancestor did not have (P3-26)
  refused: string[]; // what that lock kept out
}

/** One decision on one value. `holder[key]` is where the merged document keeps it. */
interface Leaf {
  holder: Obj;
  key: string;
  a: unknown;
  h: unknown;
  n: unknown;
  ap: string; // the pointer on the ancestor's indices, which is the build's and the one a match path comes from
  mp: string; // the pointer on the merged document's
  t: Case;
  changedAe: boolean;
  changedNext: boolean;
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSeparated = (v: unknown): v is { separated: true; x: unknown; y: unknown } => isObject(v) && v['separated'] === true;
const isTrack = (v: unknown): boolean => isObject(v) && ('k' in v || Array.isArray(v['keys']));
const keysOf = (v: unknown): Key[] | null => (isObject(v) && Array.isArray(v['keys']) ? (v['keys'] as Key[]) : null);
const expressionOf = (v: unknown): string | undefined => (isObject(v) ? (v['expression'] as string | undefined) : undefined);
const baked = (v: unknown): boolean => isObject(v) && v['baked'] !== undefined;

function item(level: ReportItem['level'], code: string, message: string, at?: string, data?: Record<string, unknown>): ReportItem {
  const out: ReportItem = { level, code, stage: STAGE, message };
  if (at !== undefined) out.at = at;
  if (data !== undefined) out.data = data;
  return out;
}

function put(holder: Obj, key: string, value: unknown): void {
  if (value === undefined) delete holder[key];
  else holder[key] = value;
}

/** A value for a marker's params: short by choice (P3-18), the whole of it is in merge.changed. */
function short(v: unknown): string {
  const text = JSON.stringify(v) ?? 'nothing';
  return text.length > 64 ? `${text.slice(0, 61)}...` : text;
}

/** A value as a person reads it beside its pointer (section 6): a key list as its times and values, a static as its value, a document as its text. */
function readable(v: unknown): string {
  const round = (x: number): number => Math.round(x * 1000) / 1000;
  const of = (x: unknown): string => {
    if (x === undefined) return 'nothing';
    if (isSeparated(x)) return `x ${of(x.x)}; y ${of(x.y)}`;
    const keys = keysOf(x);
    if (keys !== null) return `${keys.length} key(s) ${keys.map((k) => `${round(k.t)}: ${of({ k: k.v })}`).join(', ')}${expressionOf(x) !== undefined ? ', with an expression' : ''}`;
    if (isObject(x) && 'k' in x) {
      const k = x['k'];
      const text = isObject(k) && typeof k['text'] === 'string' ? JSON.stringify(k['text']) : JSON.stringify(k);
      return `${text}${expressionOf(x) !== undefined ? ' with an expression' : ''}`;
    }
    return JSON.stringify(x) ?? 'nothing';
  };
  const text = of(v);
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

const placeOf = (s: Side): KeyPlace => ({ fps: s.comp.fps, stretch: s.layer.stretch ?? 100, startTime: s.layer.startTime });

/** A comp second on one place, read on another: what stands in layer time goes with the layer (P3-10). */
function secondsOn(frames: number, from: KeyPlace, to: KeyPlace): number {
  const start = (p: KeyPlace): number => (p.startTime ?? 0) / p.fps;
  const stretch = (p: KeyPlace): number => p.stretch ?? 100;
  return start(to) + ((frames / from.fps - start(from)) * stretch(to)) / stretch(from);
}

const framesOn = (frames: number, from: KeyPlace, to: KeyPlace): number => toFrames(secondsOn(frames, from, to), to.fps);

function scaledAe(ae: AeKeyData, f: number): AeKeyData {
  const scaled = (list: AeEase[]): AeEase[] => list.map((e) => ({ ...e, speed: e.speed * f }));
  return { ...ae, easeIn: scaled(ae.easeIn), easeOut: scaled(ae.easeOut) };
}

/** IR speeds are per comp second: the same keys on another stretch read other speeds, and SHAPE's is 1 per segment in no time at all. */
function speedRatio(info: TrackInfo, from: KeyPlace, to: KeyPlace): number {
  return info.kind === 'shape' ? 1 : (from.stretch ?? 100) / (to.stretch ?? 100);
}

interface KeyAlignment {
  slot: (number | null)[]; // per ordinal of the ancestor: where the side holds it, null where it deleted it
  added: number[]; // the side's keys past the ancestor's count
}

/**
 * Keys pair by ordinal, never by time (11.3). A side with fewer keys deleted from the end, unless a key reads the value of the ancestor's next one,
 * which is an interior deletion of the one before it. A side with more added past the end, and only there.
 */
function alignKeys(ancestor: readonly Key[], side: readonly Key[]): KeyAlignment {
  const slot: (number | null)[] = [];
  let j = 0;
  let spare = ancestor.length - side.length;
  for (let i = 0; i < ancestor.length; i++) {
    if (j >= side.length) {
      slot.push(null);
      continue;
    }
    const next = ancestor[i + 1];
    const got = side[j] as Key;
    if (spare > 0 && next !== undefined && !sameIr((ancestor[i] as Key).v, got.v) && sameIr(next.v, got.v)) {
      slot.push(null);
      spare--;
      continue;
    }
    slot.push(j++);
  }
  const added: number[] = [];
  for (let k = ancestor.length; k < side.length; k++) added.push(k);
  return { slot, added };
}

/** What the ids of a decision are: structure, where a size or a mask in its params is not. */
function planShape(d: PlanDecision): string {
  const ids: string[] = [];
  for (const v of Object.values(d.params)) for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' && /^(fig|cl|ae|svg|lt):/.test(x)) ids.push(x);
  return `${d.kind}|${d.target}|${ids.sort().join(',')}`;
}

/** The planner's helpers and who they belong to: after a precompose only doc.plan says so (9 of 10 on UI Card, P3-15). A fig: id named here is a real node. */
function plannerLinks(doc: AeirProject): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of doc.plan) {
    let helpers: (string | undefined)[] = [];
    if (d.kind === 'helperBundle') helpers = d.params.helpers;
    else if (d.kind === 'framePaints') helpers = [d.params.bg, d.params.stroke];
    else if (d.kind === 'crop') helpers = [d.params.matteLayer];
    else if (d.kind === 'frameFootage') helpers = [d.params.bgLayer];
    else if (d.kind === 'rootCorners') helpers = [d.params.bg];
    const owner = d.kind === 'helperBundle' ? d.params.primary : d.target;
    for (const h of helpers) if (h?.startsWith('cl:')) out.set(h, owner);
  }
  return out;
}

/** The match path of a pointer, from the layer that gave it its indices, or nothing where it names no property. */
function matchPath(layer: Layer, pointer: string): string[] {
  const raw = /^\/effects\/(\d+)\/params\/(\d+)\/value$/.exec(pointer);
  const fx = raw === null ? undefined : layer.effects[Number(raw[1])];
  const param = fx?.kind === 'raw' ? fx.params[Number((raw as RegExpExecArray)[2])] : undefined;
  if (fx?.kind === 'raw' && param !== undefined) return ['ADBE Effect Parade', `${fx.matchName}:${Number((raw as RegExpExecArray)[1]) + 1}`, param.matchName];
  // a style has no index in AE: typed-map takes it by its kind
  const styled = pointer.replace(/^\/styles\/(\d+)/, (whole, i: string) => (layer.styles[Number(i)] !== undefined ? `/styles/${(layer.styles[Number(i)] as LayerStyle).kind}` : whole));
  try {
    return toMatchPath(qualifyPointer(layer as never, styled));
  } catch (err) {
    if (err instanceof TypedMapError) return [];
    throw err;
  }
}

class Merger {
  readonly ancestor: AeirProject;
  readonly next: AeirProject | null;
  readonly opts: MergeOptions;
  readonly out: AeirProject;
  readonly byA = new Map<string, Side>();
  readonly byN = new Map<string, Side>();
  readonly byH = new Map<string, Side>();
  readonly links: Map<string, string>;
  readonly shifted: Record<string, Record<string, string[]>>;
  readonly notHeld: Map<string, Set<string> | null>; // what the second read found the document does not hold: AE has a human's value there that the IR cannot say (P3-30), by the members of a text document it locks, or null for the whole value
  readonly answered = new Set<string>(); // the pointers of `resolve` a conflict asked about
  readonly notes: ReportItem[]; // the animator's notes AE holds and the ancestor does not (section 6), before next adds a marker of its own
  changed: Record<string, MergeChange> = {};
  items: ReportItem[] = [];
  readonly human: string[] = [];
  readonly deleted: string[] = [];
  readonly removed: string[] = [];
  readonly fresh: string[] = [];

  constructor(ancestor: AeirProject, ae: AeirProject, next: AeirProject | null, opts: MergeOptions) {
    this.ancestor = ancestor;
    this.next = next;
    this.opts = opts;
    this.out = structuredClone(ae);
    this.notes = noteItems(ae, STAGE, ancestor);
    const source = ae.meta.source;
    this.shifted = source.kind === 'ae' ? (source.shifted ?? {}) : {};
    this.notHeld = new Map(source.kind === 'ae' ? (source.notHeld ?? []).map((r) => [`${r.id}${r.pointer}`, r.members === undefined ? null : new Set(r.members)] as const) : []);
    this.links = plannerLinks(ancestor);
    for (const comp of ancestor.comps) for (const layer of comp.layers) this.byA.set(layer.id, { layer, comp });
    for (const comp of next?.comps ?? []) for (const layer of comp.layers) this.byN.set(layer.id, { layer, comp });
    for (const comp of this.out.comps) for (const layer of comp.layers) this.byH.set(layer.id, { layer, comp });
  }

  // ---------------------------------------------------------------------------- recording

  /** The live path of a match path: where a human's item moved a group, the longest prefix of the build's path goes to what AE holds (P3-9). */
  live(id: string, path: string[]): string[] {
    const moved = this.shifted[id];
    if (moved === undefined) return path;
    for (let n = path.length; n > 0; n--) {
      const to = moved[path.slice(0, n).join('/')];
      if (to !== undefined) return [...to, ...path.slice(n)];
    }
    return path;
  }

  entry(t: Case, ap: string, mp: string, change: MergeChange): void {
    const path = this.live(t.id, matchPath(t.a.layer, ap));
    this.changed[`${t.id}${mp}`] = path.length > 0 ? { ...change, path } : change;
  }

  /** What next asked and no op writes, or that has nothing to write to: the document stays with AE, and it says so (P3-15). */
  noOp(at: string, message: string, data?: Record<string, unknown>): void {
    this.items.push(item('needs-human', 'UPDATE_NO_OP', message, at, data));
  }

  conflict(c: Leaf, result: 'ae' | 'next', other: unknown, code: string, message: string, keys?: number[]): void {
    const at = `${c.t.id}${c.mp}`;
    this.entry(c.t, c.ap, c.mp, { ae: true, next: true, result, other, ...(keys !== undefined ? { keys } : {}) });
    const layer = c.t.h.layer;
    layer.markers.push({ t: layer.inPoint, comment: `aeb conflict: ${at}`, params: { kept: result, other: short(other) } });
    // what a person needs to answer it (section 6): the layer by both its names, the property by AE's, and each side's value beside the one kept, short, since merge.changed holds them whole
    const path = this.changed[at]?.path;
    const last = path?.[path.length - 1];
    const property = (last !== undefined ? lookup(last)?.name : undefined) ?? c.ap.split('/').filter((s) => s !== '' && !/^\d+$/.test(s)).join(' ');
    const values = { base: readable(c.a), ae: readable(c.h), next: readable(c.n), result: readable(c.holder[c.key]) };
    this.items.push(item('conflict', code, message, at, { kept: result, layer: { ae: layer.name, figma: c.t.a.layer.figmaName ?? c.t.a.layer.name }, property, values }));
  }

  /** The side a conflict takes where the person answered it, by its pointer, and otherwise --prefer. */
  preferAt(c: Leaf): 'ae' | 'next' | undefined {
    const at = `${c.t.id}${c.mp}`;
    const answer = this.opts.resolve?.[at];
    if (answer === undefined) return this.opts.prefer;
    this.answered.add(at);
    return answer;
  }

  /** The side a conflict 11.3 gives to one side whatever --prefer says takes, which only an answer by its pointer changes. */
  answeredAt(c: Leaf): 'ae' | 'next' | undefined {
    const at = `${c.t.id}${c.mp}`;
    const answer = this.opts.resolve?.[at];
    if (answer !== undefined) this.answered.add(at);
    return answer;
  }

  // ---------------------------------------------------------------------------- one value

  /** Whether an op writes this pointer (P3-15). What is no AE property has no op, but for parent, timing, the label and switching a layer off. */
  writes(t: Case, ap: string, value: unknown): boolean {
    if (ap === '/parent') return value === undefined || t.h.comp.layers.some((l) => l.id === value) || (!this.byA.has(value as string) && this.byN.get(value as string)?.comp.id === t.h.comp.id); // a layer new in next stands by then
    if (ap === '/ae/label' || ap === '/startTime' || ap === '/stretch' || ap === '/inPoint' || ap === '/outPoint') return true;
    if (ap === '/ae/enabled') return value === false;
    return !ap.endsWith('/stops') && matchPath(t.a.layer, ap).length > 0;
  }

  /** A static value, by 11.3's table. */
  settle(c: Leaf): void {
    const { t, ap, mp, changedAe, changedNext } = c;
    if (!changedAe && !changedNext) return;
    if (!changedNext) {
      this.entry(t, ap, mp, { ae: true, next: false, result: 'ae' });
      return;
    }
    // both sides made one change: AE holds next's value already, so nothing is to write and nothing is owed, whether an op could write it or not
    if (changedAe && sameIr(c.h, c.n)) {
      this.entry(t, ap, mp, { ae: true, next: true, result: 'ae' });
      return;
    }
    if (t.locked) {
      this.keptByLock(c);
      return;
    }
    if (!this.writes(t, ap, c.n)) {
      this.entry(t, ap, mp, { ae: changedAe, next: true, result: changedAe ? 'ae' : 'base', other: c.n });
      this.noOp(`${t.id}${mp}`, `"${t.h.layer.name}" ${ap}: next changed this and no update op writes it, so After Effects keeps its value`, { next: c.n });
      return;
    }
    if (!changedAe) {
      put(c.holder, c.key, c.n);
      this.entry(t, ap, mp, { ae: false, next: true, result: 'next' });
      return;
    }
    if (!HUMAN_FIRST.test(ap)) this.staticConflict(c);
    else if (this.answeredAt(c) === 'next') {
      const other = c.h;
      put(c.holder, c.key, c.n);
      this.conflict(c, 'next', other, 'MERGE_CONFLICT', `"${t.h.layer.name}" ${ap}: changed on both sides, and --resolve took next's over the human's (11.3 gives it to the human), which the marker's entry holds`);
    } else this.conflict(c, 'ae', c.n, 'MERGE_CONFLICT', `"${t.h.layer.name}" ${ap}: changed on both sides, and this one is the human's (11.3)`);
  }

  /** Changed on both sides with nothing of the human's keys at stake: next wins with a marker carrying the ae value, and --prefer ae flips. */
  staticConflict(c: Leaf, keys?: number[]): void {
    const name = c.t.h.layer.name;
    if (this.preferAt(c) === 'ae') {
      this.conflict(c, 'ae', c.n, 'MERGE_CONFLICT', `"${name}" ${c.ap}: changed on both sides, ae kept by --prefer ae, next's value in the marker`, keys);
      return;
    }
    const other = c.h;
    put(c.holder, c.key, this.fromNext(c));
    this.conflict(c, 'next', other, 'MERGE_CONFLICT', `"${name}" ${c.ap}: changed on both sides, next wins and the marker carries the ae value (--prefer ae flips it)`, keys);
  }

  keptByLock(c: Leaf): void {
    c.t.refused.push(c.mp);
    this.entry(c.t, c.ap, c.mp, { ae: c.changedAe, next: true, result: 'ae', other: c.n });
  }

  /** The value next holds, as the merged document holds it: on the place AE gave the layer, under what AE's expression says. */
  fromNext(c: Leaf): unknown {
    if (!isObject(c.n) || !isTrack(c.n)) return c.n;
    const out = structuredClone(c.n);
    const keys = keysOf(out);
    const from = placeOf(c.t.n), to = placeOf(c.t.h);
    if (keys !== null && (from.startTime !== to.startTime || from.stretch !== to.stretch || from.fps !== to.fps)) (out as { keys: Key[] }).keys = keys.map((k) => this.carried(k, c));
    const expression = expressionOf(c.h);
    if (expression === undefined) delete out['expression'];
    else out['expression'] = expression;
    return out;
  }

  /** A key of next on the place AE gave the layer. */
  carried(k: Key, c: Leaf): Key {
    const from = placeOf(c.t.n), to = placeOf(c.t.h);
    const f = speedRatio(this.infoOf(c.t, c.ap, k.v), from, to);
    const out: Key = { ...k, t: framesOn(k.t, from, to) };
    if (k.ae !== undefined && f !== 1) out.ae = scaledAe(k.ae, f);
    return out;
  }

  infoOf(t: Case, ap: string, sample: unknown): TrackInfo {
    return trackInfoOf(ap, t.a.layer) ?? trackKind(ap, sample);
  }

  /** The ordinals of `got` that moved from `want`, a list of one length, each read on its own side's place (P3-10). */
  moved(want: readonly Key[], got: readonly Key[], ap: string, t: Case, from: Side, to: Side): number[] {
    const wp = placeOf(from), gp = placeOf(to);
    const info = this.infoOf(t, ap, want[0]?.v ?? got[0]?.v);
    const f = speedRatio(info, wp, gp);
    const onPlace = want.map((k) => ({ ...k, t: secondsOn(k.t, wp, gp), ...(k.ae !== undefined && f !== 1 ? { ae: scaledAe(k.ae, f) } : {}) }));
    return irKeysThatDiffer(onPlace, got.map((k) => ({ ...k, t: k.t / gp.fps })), info, gp);
  }

  sameTrack(x: unknown, y: unknown, ap: string, t: Case, sx: Side, sy: Side): boolean {
    if (x === undefined || y === undefined) return x === y;
    if (isSeparated(x) || isSeparated(y)) return isSeparated(x) && isSeparated(y) && this.sameTrack(x.x, y.x, `${ap}/x`, t, sx, sy) && this.sameTrack(x.y, y.y, `${ap}/y`, t, sx, sy);
    const kx = keysOf(x), ky = keysOf(y);
    if ((kx === null) !== (ky === null)) return false;
    if (kx === null || ky === null) return sameIr((x as Obj)['k'], (y as Obj)['k']);
    return kx.length === ky.length && this.moved(kx, ky, ap, t, sx, sy).length === 0;
  }

  /** The ancestor's ordinals a side changed, deleted or added past, the added ones after its count. */
  ordinals(ancestor: readonly Key[], side: readonly Key[], al: KeyAlignment, ap: string, t: Case, s: Side): number[] {
    const held = al.slot.flatMap((j, i) => (j === null ? [] : [i]));
    const moved = this.moved(held.map((i) => ancestor[i] as Key), held.map((i) => side[al.slot[i] as number] as Key), ap, t, t.a, s).map((k) => held[k] as number);
    const gone = al.slot.flatMap((j, i) => (j === null ? [i] : []));
    return [...new Set([...moved, ...gone, ...al.added])].sort((x, y) => x - y);
  }

  /** Per key, where every key of the ancestor changed on at most one side and additions are on one side only; null where it does not hold (11.3, P3-10). */
  perKey(c: Leaf, ancestor: Key[], held: Key[], nextKeys: Key[]): Key[] | null {
    const { t, ap } = c;
    const ah = alignKeys(ancestor, held), an = alignKeys(ancestor, nextKeys);
    if (ah.added.length > 0 && an.added.length > 0) return null;
    const changedH = new Set(this.ordinals(ancestor, held, ah, ap, t, t.h)), changedN = new Set(this.ordinals(ancestor, nextKeys, an, ap, t, t.n));
    const out: Key[] = [];
    for (let i = 0; i < ancestor.length; i++) {
      if (changedH.has(i) && changedN.has(i)) return null;
      const j = ah.slot[i], k = an.slot[i];
      if (j === null || k === null || j === undefined || k === undefined) continue;
      out.push(changedN.has(i) ? this.carried(nextKeys[k] as Key, c) : (held[j] as Key));
    }
    for (const j of ah.added) out.push(held[j] as Key);
    for (const k of an.added) out.push(this.carried(nextKeys[k] as Key, c));
    out.sort((x, y) => x.t - y.t);
    const place = placeOf(t.h);
    const rule = timeRule(place) * place.fps;
    // two keys on one time is no list AE can hold, and it is a union the rule exists to refuse
    return out.every((k, i) => i === 0 || k.t - (out[i - 1] as Key).t > rule) ? out : null;
  }

  track(holder: Obj, key: string, av: unknown, hv: unknown, nv: unknown, ap: string, mp: string, t: Case): void {
    const changedAe = !this.sameTrack(av, hv, ap, t, t.a, t.h);
    const changedNext = !this.sameTrack(av, nv, ap, t, t.a, t.n);
    const c: Leaf = { holder, key, a: av, h: hv, n: nv, ap, mp, t, changedAe, changedNext };
    const at = `${t.id}${mp}`;
    if (expressionOf(hv) !== undefined) this.items.push(item('info', 'EXPRESSION_KEPT', `"${t.h.layer.name}" ${ap}: an expression stays in the document, and an update neither writes nor takes one away`, at));
    // an expression next changed as the human did stands in AE already: nothing to write, so nothing owed
    if (expressionOf(av) !== expressionOf(nv) && expressionOf(hv) !== expressionOf(nv) && !t.locked) this.noOp(at, `"${t.h.layer.name}" ${ap}: next changed the expression, and an update never writes one`, { next: expressionOf(nv) ?? null });
    if (changedAe || changedNext) this.decideTrack(c);
    else if (expressionOf(av) !== expressionOf(hv)) this.entry(t, ap, mp, { ae: true, next: expressionOf(av) !== expressionOf(nv), result: 'ae' });
    // a track whose ae keys differ from the ancestor is the human's, whichever side's keys the document ends up holding (11.3)
    const final = holder[key];
    if (changedAe && keysOf(hv) !== null && keysOf(final) !== null) (final as { owner?: string }).owner = 'human';
  }

  decideTrack(c: Leaf): void {
    const { t, ap, mp, changedAe, changedNext } = c;
    const a = keysOf(c.a) ?? [], h = keysOf(c.h), n = keysOf(c.n);
    const name = t.h.layer.name;
    const ordinals = (side: Key[] | null, s: Side): number[] => (side === null ? [] : this.ordinals(a, side, alignKeys(a, side), ap, t, s));
    const keys = [...new Set([...(changedAe ? ordinals(h, t.h) : []), ...(changedNext ? ordinals(n, t.n) : [])])].sort((x, y) => x - y);
    const named = keys.length > 0 ? { keys } : {};
    if (!changedNext) {
      this.entry(t, ap, mp, { ae: true, next: false, result: 'ae', ...named });
      return;
    }
    if (t.locked) {
      this.keptByLock(c);
      return;
    }
    if (isSeparated(c.h) !== isSeparated(c.n)) {
      this.entry(t, ap, mp, { ae: changedAe, next: true, result: changedAe ? 'ae' : 'base', other: c.n });
      this.noOp(`${t.id}${mp}`, `"${name}" ${ap}: next and After Effects hold this in different forms, joint and separated, and no op changes that`);
      return;
    }
    if (!changedAe) {
      put(c.holder, c.key, this.fromNext(c));
      if (c.key === 'doc' && t.n.layer.kind === 'text') put(t.h.layer as unknown as Obj, 'place', (t.n.layer as TextLayer).place);
      this.entry(t, ap, mp, { ae: false, next: true, result: 'next', ...named });
      return;
    }
    if (this.sameTrack(c.h, c.n, ap, t, t.h, t.n)) {
      this.entry(t, ap, mp, { ae: true, next: true, result: 'ae', ...named });
      return;
    }
    if (isSeparated(c.h) && isSeparated(c.n)) {
      this.axes(c);
      return;
    }
    if (h !== null && n === null) {
      if (this.answeredAt(c) === 'next') {
        const other = c.h;
        put(c.holder, c.key, this.fromNext(c));
        this.conflict(c, 'next', other, 'HUMAN_KEYS_OVERRIDDEN', `"${name}" ${ap}: keyed in After Effects and static in next, and --resolve took next's static over the human's keys, which the marker's entry holds`, keys);
        return;
      }
      this.conflict(c, 'ae', c.n, 'KEYED_NOT_UPDATED', `"${name}" ${ap}: keyed in After Effects and static in next, so the keys win and the marker carries next's value`, keys);
      return;
    }
    if (h === null) {
      if (n === null && this.textMembers(c)) return;
      this.staticConflict(c, keys.length > 0 ? keys : undefined);
      return;
    }
    const whole = n as Key[];
    const merged = baked(c.a) || baked(c.h) || baked(c.n) ? null : this.perKey(c, a, h, whole);
    if (merged !== null) {
      const track: Obj = { keys: merged };
      const expression = expressionOf(c.h);
      if (expression !== undefined) track['expression'] = expression;
      put(c.holder, c.key, track);
      this.entry(t, ap, mp, { ae: true, next: true, result: 'perKey', keys });
      this.items.push(item('info', 'KEYS_MERGED', `"${name}" ${ap}: ${merged.length} keys, each from the side that changed it (11.3)`, `${t.id}${mp}`));
      return;
    }
    if (this.preferAt(c) === 'next') {
      const other = c.h;
      put(c.holder, c.key, this.fromNext(c));
      this.conflict(c, 'next', other, 'HUMAN_KEYS_OVERRIDDEN', `"${name}" ${ap}: the same keys changed on both sides, and --prefer next took next's list over the human's, which the marker's entry holds`, keys);
      return;
    }
    this.conflict(c, 'ae', c.n, 'HUMAN_KEYS_KEPT', `"${name}" ${ap}: the same keys changed on both sides, so the human's list stands whole and the marker's entry holds next's (--prefer next flips it)`, keys);
  }

  /**
   * Both sides separated what the ancestor holds joint (the guard above takes one of each): a static ancestor splits per axis, and each axis is decided as the all-separated
   * path decides it, so a human's keyed X stands (alsoFound 1 of attack-2). Keys on a joint ancestor carry one spatial ease for both axes, which no axis reads alike, so those
   * keep AE's whole, as a conflict --prefer next or an answer flips.
   */
  axes(c: Leaf): void {
    const { t, ap, mp } = c;
    const h = c.h as Obj, n = c.n as Obj;
    const joint = isObject(c.a) && Array.isArray(c.a['k']) ? (c.a['k'] as unknown[]) : null;
    if (joint !== null) {
      ['x', 'y'].forEach((axis, i) => this.track(h, axis, { k: joint[i] }, h[axis], n[axis], `${ap}/${axis}`, `${mp}/${axis}`, t));
      return;
    }
    if (this.preferAt(c) === 'next') {
      const other = c.h;
      put(c.holder, c.key, this.fromNext(c));
      this.conflict(c, 'next', other, 'HUMAN_KEYS_OVERRIDDEN', `"${t.h.layer.name}" ${ap}: both sides separated keys the ancestor holds joint, and next's axes were taken over the human's, which the marker's entry holds`);
      return;
    }
    this.conflict(c, 'ae', c.n, 'HUMAN_KEYS_KEPT', `"${t.h.layer.name}" ${ap}: both sides separated keys the ancestor holds joint, which no axis reads alike, so the human's axes stand whole and the marker's entry holds next's (--prefer next flips it)`);
  }

  value(holder: Obj, key: string, av: unknown, hv: unknown, nv: unknown, ap: string, mp: string, t: Case): void {
    const all = [av, hv, nv];
    const held = all.filter((v) => v !== undefined);
    if (held.length === 0) return;
    const lock = this.notHeld.get(`${t.id}${mp}`);
    if (lock !== undefined) {
      const c: Leaf = { holder, key, a: av, h: hv, n: nv, ap, mp, t, changedAe: true, changedNext: held.some(isTrack) ? !this.sameTrack(av, nv, ap, t, t.a, t.n) : !sameIr(av, nv) };
      if (lock === null || !this.membersApart(c, lock)) this.heldInAe(c);
      return;
    }
    if (!ATOMS.has(key)) {
      if (held.some(isTrack) || (held.some(isSeparated) && !held.every(isSeparated))) {
        this.track(holder, key, av, hv, nv, ap, mp, t);
        return;
      }
      if (held.every(isObject)) {
        this.objects((av ?? {}) as Obj, (hv ?? {}) as Obj, (nv ?? {}) as Obj, ap, mp, t);
        return;
      }
      if (held.every(Array.isArray) && held.some((v) => (v as unknown[]).some(isObject))) {
        this.list(av as Obj[] | undefined, hv as Obj[] | undefined, nv as Obj[] | undefined, ap, mp, t);
        return;
      }
    }
    this.settle({ holder, key, a: av, h: hv, n: nv, ap, mp, t, changedAe: !sameIr(av, hv), changedNext: !sameIr(av, nv) });
  }

  /** A value of the human's the document cannot say: it reads as the ancestor's, and an op written from next would take it away with no one knowing (P3-30). --prefer next, or an answer, takes next's all the same, and says what it costs. */
  heldInAe(c: Leaf): void {
    if (!c.changedNext) {
      this.entry(c.t, c.ap, c.mp, { ae: true, next: false, result: 'ae' });
      return;
    }
    if (this.preferAt(c) === 'next') {
      const other = c.h;
      put(c.holder, c.key, this.fromNext(c));
      this.conflict(c, 'next', other, 'MERGE_CONFLICT', `"${c.t.h.layer.name}" ${c.ap}: a human changed this in a way the document cannot hold, and next's change was taken over it, so the update writes next's and what the human did there is lost (the marker's entry holds what the document said of it)`);
      return;
    }
    this.conflict(c, 'ae', c.n, 'MERGE_CONFLICT', `"${c.t.h.layer.name}" ${c.ap}: a human changed this in a way the document cannot hold, so After Effects keeps it, and next's change is in the marker (--prefer next flips it)`);
  }

  /**
   * A text document whose row locks some members only: where next changed others, which the human did not change either, AE's document takes next's members and the human's
   * stay in After Effects, since setText writes only what changed (contract, what the update stage takes from p49 to p55). Auto Leading goes with leading, which is written
   * beside it, and every box member with the box. A member the IR has no field for and that is not one of those locks the whole document, as keys or an expression do.
   */
  membersApart(c: Leaf, lock: ReadonlySet<string>): boolean {
    if (c.key !== 'doc' || !c.changedNext) return false;
    const a = docMembers(c.a), h = docMembers(c.h), n = docMembers(c.n);
    if (a === null || h === null || n === null || expressionOf(c.a) !== expressionOf(c.n) || expressionOf(c.h) !== expressionOf(c.a)) return false;
    const locked = new Set<string>();
    for (const m of lock) {
      if (m === 'autoLeading') locked.add('leading');
      else if (/^box/.test(m)) locked.add('box');
      else if (TEXT_FIELDS.has(m)) locked.add(m);
      else return false;
    }
    const asked = membersDiffer(a, n), done = membersDiffer(a, h);
    if (asked.length === 0 || asked.some((f) => locked.has(f) || done.includes(f) || !TEXT_FIELDS.has(f))) return false;
    const merged: Obj = { ...h };
    for (const f of asked) put(merged, f, n[f]);
    put(c.holder, c.key, { ...(c.h as Obj), k: merged });
    this.entry(c.t, c.ap, c.mp, { ae: true, next: true, result: 'next' });
    this.items.push(item('info', 'HUMAN_MEMBERS_KEPT', `"${c.t.h.layer.name}" ${c.ap}: a human changed ${[...lock].sort().join(', ')} here, which the document cannot hold, and next changed ${asked.sort().join(', ')} alone, which an update writes on its own: After Effects keeps the human's`, `${c.t.id}${c.mp}`, { kept: [...lock].sort(), next: asked }));
    return true;
  }

  /**
   * A static text document both sides changed, with nothing the document cannot hold (P3-73, amending P3-52 and 11.3): where they changed different members, the
   * document takes the human's and next's alike, as AE's document with next's members on it, since setText writes only the members next changed against what AE holds.
   * It stays one conflict, as 11.3 has it, where a member changed on both sides, where one side changed the words and the other the runs, which style ranges of the
   * other side's text, where a member is none the IR types, and under an expression on any side.
   */
  textMembers(c: Leaf): boolean {
    if (c.key !== 'doc' || c.t.h.layer.kind !== 'text') return false;
    const a = docMembers(c.a), h = docMembers(c.h), n = docMembers(c.n);
    if (a === null || h === null || n === null || [c.a, c.h, c.n].some((v) => expressionOf(v) !== undefined)) return false;
    const asked = membersDiffer(a, n), done = membersDiffer(a, h);
    const words = (x: string[], y: string[]): boolean => x.includes('text') && y.includes('runs');
    if (asked.length === 0 || done.length === 0 || [...asked, ...done].some((f) => !TEXT_FIELDS.has(f)) || asked.some((f) => done.includes(f)) || words(asked, done) || words(done, asked)) return false;
    const merged: Obj = { ...h };
    for (const f of asked) put(merged, f, n[f]);
    put(c.holder, c.key, { ...(c.h as Obj), k: merged });
    this.entry(c.t, c.ap, c.mp, { ae: true, next: true, result: 'next' });
    this.items.push(item('info', 'TEXT_MEMBERS_MERGED', `"${c.t.h.layer.name}" ${c.ap}: a human changed ${[...done].sort().join(', ')} and next changed ${[...asked].sort().join(', ')}, so the document takes each side's, and an update writes next's alone`, `${c.t.id}${c.mp}`, { ae: [...done].sort(), next: [...asked].sort() }));
    return true;
  }

  objects(a: Obj, h: Obj, n: Obj, ap: string, mp: string, t: Case): void {
    for (const key of new Set([...Object.keys(a), ...Object.keys(h), ...Object.keys(n)])) {
      if (NOT_LEAVES.has(key)) continue;
      const seg = escapePointer(key);
      this.value(h, key, a[key], h[key], n[key], `${ap}/${seg}`, `${mp}/${seg}`, t);
    }
  }

  /** A list in AE's order: by id where it has ids, and otherwise by kind, name and order within it (P3-9). */
  list(al: Obj[] = [], hl: Obj[] = [], nl: Obj[] = [], ap: string, mp: string, t: Case): void {
    const tag = (x: Obj): { mn: string; name?: string } => ({ mn: String(x['id'] ?? x['kind'] ?? x['matchName'] ?? ''), ...(typeof x['name'] === 'string' ? { name: x['name'] } : {}) });
    const held = align(al.map(tag), hl.map(tag)), asked = align(al.map(tag), nl.map(tag));
    const inH = new Map(held.pairs), inN = new Map(asked.pairs);
    // a human's order stands, as the document already holds it, and no op moves an item
    if (held.pairs.some(([, j], k) => k > 0 && j < (held.pairs[k - 1] as [number, number])[1])) this.changed[`${t.id}${ap}`] = { ae: true, next: false, result: 'ae' };
    al.forEach((a, i) => {
      const j = inH.get(i), k = inN.get(i);
      const here = `${ap}/${i}`;
      if (j === undefined) {
        this.changed[`${t.id}${here}`] = { ae: true, next: false, result: 'ae' };
        if (k !== undefined && !sameIr(a, nl[k])) this.noOp(`${t.id}${here}`, `"${t.h.layer.name}" ${here}: a human removed this item and next changed it, so it stays removed`, { next: nl[k] });
        return;
      }
      const h = hl[j] as Obj;
      if (k === undefined) {
        this.noOp(`${t.id}${mp}/${j}`, `"${t.h.layer.name}" ${here}: next removed this item and no op takes one away, so it stays in After Effects`);
        this.entry(t, here, `${mp}/${j}`, { ae: false, next: true, result: 'base', other: null });
      }
      this.objects(a, h, k === undefined ? a : (nl[k] as Obj), here, `${mp}/${j}`, t);
    });
    for (const k of asked.added) this.noOp(`${t.id}${ap}`, `"${t.h.layer.name}" ${ap}: next added an item and no op adds one to a layer that stands`, { next: nl[k] });
  }

  /** Markers add up: a human's stay, and what next added joins them, since nothing but `marker` writes one (P3-15). */
  markers(holder: { markers: Marker[] }, a: Marker[], n: Marker[], pa: KeyPlace, ph: KeyPlace, pn: KeyPlace, at: string, name: string, locked: boolean, refused: string[]): void {
    const key = (m: Marker, from: KeyPlace): string => JSON.stringify([Math.round(framesOn(m.t, from, pa) * 1000) / 1000, m.comment, m.duration ?? 0, m.label ?? 0, Object.entries(m.params ?? {}).sort()]);
    const aSet = new Set(a.map((m) => key(m, pa)));
    const hSet = new Set(holder.markers.map((m) => key(m, ph)));
    const nSet = new Set(n.map((m) => key(m, pn)));
    const differ = (x: Set<string>, y: Set<string>): boolean => x.size !== y.size || [...x].some((v) => !y.has(v));
    const changedAe = differ(aSet, hSet), changedNext = differ(aSet, nSet);
    if (!changedAe && !changedNext) return;
    const added = n.filter((m) => !aSet.has(key(m, pn)) && !hSet.has(key(m, pn)));
    // a marker next removed that the human removed too is gone from AE already: nothing to take away, so nothing owed
    for (const m of a) if (!nSet.has(key(m, pa)) && hSet.has(key(m, pa))) this.noOp(`${at}/markers`, `"${name}": next removed the marker ${JSON.stringify(m.comment)} and no op takes one away`);
    if (locked && added.length > 0) refused.push('/markers');
    else for (const m of added) holder.markers.push({ ...m, t: framesOn(m.t, pn, ph) });
    this.changed[`${at}/markers`] = { ae: changedAe, next: changedNext, result: added.length > 0 && !locked ? 'next' : changedAe ? 'ae' : 'base' };
  }

  /** Start and stretch first, since the rest reads through them, and last of all on the layer, since every track above stands on AE's place until here. */
  timing(t: Case): void {
    const layer = t.h.layer as unknown as Obj;
    const a = t.a.layer as unknown as Obj, n = t.n.layer as unknown as Obj;
    const pa = placeOf(t.a), ph = placeOf(t.h), pn = placeOf(t.n);
    const rule = timeRule(ph) * ph.fps;
    const near = (x: unknown, y: unknown): boolean => Math.abs((x as number) - (y as number)) <= rule;
    for (const key of ['startTime', 'stretch'] as const) {
      const fallback = key === 'stretch' ? 100 : 0;
      const hv = layer[key] ?? fallback, av = a[key] ?? fallback, nv = n[key] ?? fallback;
      const alike = key === 'stretch' ? sameIr : near;
      this.settle({ holder: layer, key, a: av, h: hv, n: nv, ap: `/${key}`, mp: `/${key}`, t, changedAe: !alike(av, hv), changedNext: !alike(av, nv) });
    }
    const final = placeOf(t.h);
    const same = (x: KeyPlace, y: KeyPlace): boolean => x.fps === y.fps && x.startTime === y.startTime && x.stretch === y.stretch;
    const onFinal = (frames: number, from: KeyPlace): number => (same(from, final) ? frames : framesOn(frames, from, final));
    for (const key of ['inPoint', 'outPoint'] as const) {
      const av = a[key] as number, hv = layer[key] as number, nv = n[key] as number;
      layer[key] = onFinal(hv, ph);
      this.settle({ holder: layer, key, a: onFinal(av, pa), h: layer[key], n: onFinal(nv, pn), ap: `/${key}`, mp: `/${key}`, t, changedAe: !near(same(pa, ph) ? av : framesOn(av, pa, ph), hv), changedNext: !near(same(pa, pn) ? av : framesOn(av, pa, pn), nv) });
    }
    if (same(final, ph)) return;
    // next moved the layer: every key goes with it, in the document as in AE
    walkTracks(t.h.layer, (track, pointer) => {
      const f = speedRatio(this.infoOf(t, pointer, track.keys[0]?.v), ph, final);
      track.keys = track.keys.map((k) => ({ ...k, t: framesOn(k.t, ph, final), ...(k.ae !== undefined && f !== 1 ? { ae: scaledAe(k.ae, f) } : {}) }));
    });
    for (const m of t.h.layer.markers) m.t = framesOn(m.t, ph, final);
  }

  layer(t: Case): void {
    const { a, h, n } = t;
    if (a.layer.kind !== n.layer.kind) {
      this.noOp(t.id, `"${h.layer.name}": next made this ${n.layer.kind} of a ${a.layer.kind}, and no op changes a layer's kind`, { kind: n.layer.kind });
      this.layer({ ...t, n: a });
      return;
    }
    if (n.comp.id !== a.comp.id) this.noOp(t.id, `"${h.layer.name}": next moved this layer from comp ${a.comp.id} to comp ${n.comp.id}, and no op moves one, so it stays where After Effects holds it and its values merge by token`, { comp: n.comp.id });
    this.markers(h.layer, a.layer.markers, n.layer.markers, placeOf(a), placeOf(h), placeOf(n), t.id, h.layer.name, t.locked, t.refused);
    this.objects(a.layer as unknown as Obj, h.layer as unknown as Obj, n.layer as unknown as Obj, '', '', t);
    this.timing(t);
    if (t.refused.length > 0) this.items.push(item('needs-human', 'UPDATE_LAYER_LOCKED', `"${h.layer.name}": a human locked this layer, so After Effects keeps it and ${t.refused.length} change(s) of next stay out`, t.id, { pointers: t.refused }));
  }

  caseOf(id: string, a: Side, h: Side, n: Side | undefined): Case {
    return { id, a, h, n: n ?? a, locked: h.layer.ae.locked && !a.layer.ae.locked, refused: [] };
  }

  /** Whether the planner made this layer, which follows its owner and is not a removed node of anyone's. A script's layer and a Figma matte are nodes. */
  helper(layer: Layer): boolean {
    return layer.helperOf !== undefined || this.links.has(layer.id) || (layer.id.startsWith('cl:') && layer.createdBy?.stage !== 'motion' && layer.role !== 'content');
  }

  /** A layer next no longer holds: kept, disabled and listed, and Red with a row where it is a node of the design and not a planner's helper. */
  gone(t: Case): void {
    this.layer(t);
    const ae = t.h.layer.ae;
    const name = t.h.layer.name;
    if (t.locked) {
      this.items.push(item('needs-human', 'UPDATE_LAYER_LOCKED', `"${name}": next no longer holds this layer, and a human locked it, so it stays as After Effects holds it`, t.id));
      return;
    }
    const human = Object.keys(this.changed).some((k) => k === t.id || k.startsWith(`${t.id}/`));
    this.removed.push(t.id);
    if (ae.enabled) {
      ae.enabled = false;
      this.changed[`${t.id}/ae/enabled`] = { ae: false, next: true, result: 'next' };
    }
    if (this.helper(t.a.layer)) {
      const owner = this.links.get(t.id) ?? t.a.layer.helperOf;
      this.items.push(item('info', 'HELPER_REMOVED', `"${name}" is the planner's${owner !== undefined ? `, of ${owner}` : ''}, and next's plan no longer holds it, so it is off in After Effects`, t.id, owner !== undefined ? { owner } : undefined));
      return;
    }
    if (ae.label !== RED) {
      ae.label = RED;
      this.changed[`${t.id}/ae/label`] = { ae: false, next: true, result: 'next' };
    }
    const where = t.id.startsWith('fig:') ? 'Figma' : 'the next pass';
    t.h.layer.markers.push({ t: t.h.layer.inPoint, comment: `needs-human: removed in ${where}` });
    this.changed[t.id] = { ae: human, next: true, result: 'next' };
    this.items.push(item('warn', 'NODE_REMOVED', `"${name}" is gone from ${where}: kept in After Effects, disabled and labeled Red`, t.id));
  }

  /** What next changed on a layer, as pointers: a dry run of the one walk there is. */
  nextChanges(a: Side, n: Side): string[] {
    const keep = { changed: this.changed, items: this.items };
    this.changed = {};
    this.items = [];
    this.layer(this.caseOf(a.layer.id, a, { layer: structuredClone(a.layer), comp: a.comp }, n));
    const out = Object.keys(this.changed).map((k) => k.slice(a.layer.id.length));
    this.changed = keep.changed;
    this.items = keep.items;
    return out;
  }

  layers(): void {
    const kept = new Set(this.opts.removedLayers ?? []);
    for (const [id, h] of this.byH) {
      const a = this.byA.get(id), n = this.byN.get(id);
      if (a !== undefined) {
        if (this.next !== null && n === undefined) this.gone(this.caseOf(id, a, h, undefined));
        else this.layer(this.caseOf(id, a, h, n));
        continue;
      }
      const again = n !== undefined ? `"${h.layer.name}" stands in After Effects and next holds it too: nothing adds a layer that stands, so check it by hand` : null;
      if (kept.has(id)) {
        if (again === null) this.removed.push(id);
      } else {
        this.human.push(id);
        this.changed[id] = { ae: true, next: false, result: 'ae' };
      }
      if (again !== null) this.noOp(id, again);
    }
    for (const [id, a] of this.byA) {
      if (this.byH.has(id)) continue;
      this.deleted.push(id);
      const n = this.byN.get(id);
      const pointers = n === undefined ? [] : this.nextChanges(a, n);
      this.changed[id] = { ae: true, next: pointers.length > 0, result: 'ae', ...(pointers.length > 0 ? { other: pointers } : {}) };
      if (pointers.length > 0) this.items.push(item('warn', 'DELETED_LAYER_CHANGED', `"${a.layer.name}": a human deleted this layer, so it stays deleted and next's ${pointers.length} change(s) to it are dropped`, id, { pointers }));
    }
  }

  /** A new layer of next, directly below the nearest layer above it that the comp still holds, wherever a human put that one (11.3). */
  added(): void {
    const next = this.next;
    if (next === null) return;
    for (const nc of next.comps) {
      const oc = this.out.comps.find((c) => c.id === nc.id);
      const placed: Layer[] = [];
      nc.layers.forEach((nl, i) => {
        if (this.byA.has(nl.id) || this.byH.has(nl.id)) return;
        if (oc === undefined || (nl.kind === 'precomp' && !this.out.comps.some((c) => c.id === nl.comp))) {
          this.noOp(nl.id, `"${nl.name}" is new in next, in a comp After Effects does not hold, and no op makes a comp`, { comp: nl.kind === 'precomp' ? nl.comp : nc.id });
          return;
        }
        let after: string | null = null;
        for (let j = i - 1; j >= 0 && after === null; j--) {
          const above = (nc.layers[j] as Layer).id;
          if (oc.layers.some((l) => l.id === above)) after = above;
        }
        const layer = structuredClone(nl);
        oc.layers.splice(after === null ? 0 : oc.layers.findIndex((l) => l.id === after) + 1, 0, layer);
        placed.push(layer);
        this.fresh.push(nl.id);
        this.changed[nl.id] = { ae: false, next: true, result: 'next', comp: oc.id, after };
        this.items.push(item('info', 'LAYER_ADDED', `"${nl.name}" is new in next and goes ${after === null ? 'on top of the stack' : `below ${after}`} in comp ${oc.id}`, nl.id, { comp: oc.id, after }));
      });
      if (oc === undefined) continue;
      for (const layer of placed) {
        if (layer.parent !== undefined && !oc.layers.some((l) => l.id === layer.parent)) {
          this.noOp(layer.id, `"${layer.name}" is new in next and its parent ${layer.parent} is gone from this comp, so it comes unparented`, { parent: layer.parent });
          delete layer.parent;
        }
        if (layer.matte !== undefined && !oc.layers.some((l) => l.id === layer.matte?.source)) {
          this.noOp(layer.id, `"${layer.name}" is new in next and its matte ${layer.matte.source} is gone from this comp, so it comes unmatted`, { matte: layer.matte.source });
          delete layer.matte;
        }
      }
    }
    const fresh = new Set(this.fresh);
    this.out.plan.push(...next.plan.filter((d) => fresh.has(d.target) && !this.out.plan.some((x) => x.id === d.id)));
    for (const list of CARRIED) {
      const held = this.out[list] as { id: string }[];
      for (const x of next[list] as { id: string }[]) if (!held.some((y) => y.id === x.id)) held.push(structuredClone(x));
    }
  }

  /** Comp settings, comp markers and the stack: no op writes a comp's setting or moves a layer that stands (P3-15). */
  comps(): void {
    const next = this.next;
    for (const oc of this.out.comps) {
      const ac = this.ancestor.comps.find((c) => c.id === oc.id);
      if (ac === undefined) {
        this.changed[oc.id] = { ae: true, next: false, result: 'ae' };
        continue;
      }
      const nc = next?.comps.find((c) => c.id === oc.id) ?? ac;
      for (const key of COMP_FIELDS) {
        const changedAe = !sameIr(ac[key], oc[key]), changedNext = !sameIr(ac[key], nc[key]);
        if (!changedAe && !changedNext) continue;
        const at = `${oc.id}/${key}`;
        const owed = changedNext && !(changedAe && sameIr(oc[key], nc[key])); // one change on both sides stands in AE already
        this.changed[at] = { ae: changedAe, next: changedNext, result: changedAe ? 'ae' : 'base', ...(owed ? { other: nc[key] ?? null } : {}) };
        if (owed) this.noOp(at, `comp "${oc.name}" ${key}: next changed this and no op writes a comp's settings, so After Effects keeps its own`, { next: nc[key] ?? null });
      }
      const place = (c: Comp): KeyPlace => ({ fps: c.fps, stretch: 100, startTime: 0 });
      this.markers(oc, ac.markers, nc.markers, place(ac), place(oc), place(nc), oc.id, oc.name, false, []);
      const order = (c: Comp, against: Comp): string[] => c.layers.map((l) => l.id).filter((id) => against.layers.some((l) => l.id === id));
      const stackAe = order(ac, oc).join() !== order(oc, ac).join(), stackNext = order(ac, nc).join() !== order(nc, ac).join();
      if (stackAe || stackNext) this.changed[`${oc.id}/layers`] = { ae: stackAe, next: stackNext, result: stackAe ? 'ae' : 'base' };
      if (stackNext) this.noOp(`${oc.id}/layers`, `comp "${oc.name}": next changed the stack of layers that stand, and no op moves one`);
    }
    for (const ac of this.ancestor.comps) if (!this.out.comps.some((c) => c.id === ac.id)) this.changed[ac.id] = { ae: true, next: false, result: 'ae' };
    for (const nc of next?.comps ?? []) if (!this.ancestor.comps.some((c) => c.id === nc.id) && !this.out.comps.some((c) => c.id === nc.id)) this.noOp(nc.id, `comp "${nc.name}" is new in next, and no op makes a comp`);
  }

  /** Structure drift, by doc.plan between the ancestor and next (P3-15). A decision about a layer new in next, or one next no longer holds, is the layer rules'. */
  drift(): void {
    const next = this.next;
    if (next === null) return;
    const has = (doc: AeirProject, id: string): boolean => doc.comps.some((c) => c.id === id || c.layers.some((l) => l.id === id));
    const before = new Set(this.ancestor.plan.map(planShape)), after = new Set(next.plan.map(planShape));
    const moved = [...this.ancestor.plan.filter((d) => !after.has(planShape(d))), ...next.plan.filter((d) => !before.has(planShape(d)))];
    for (const d of moved) {
      if (NOT_STRUCTURE.has(d.kind) || !has(this.ancestor, d.target) || !has(next, d.target)) continue;
      this.noOp(d.target, `${d.target}: next's plan differs here (${d.kind}, ${d.reason}), and no op changes what the planner built, so After Effects stays as it stands`, { kind: d.kind, reason: d.reason });
    }
  }

  source(base: string): SourceInfo {
    const was = this.out.meta.source;
    const from = was.kind === 'ae' ? was.from : was;
    const out: SourceInfo = { kind: 'ae', appVersion: was.kind === 'ae' ? was.appVersion : '', exportedAt: was.kind === 'ae' ? was.exportedAt : '', base };
    if (was.kind === 'ae' && was.project !== undefined) out.project = was.project;
    if (was.kind === 'ae' && was.ids !== undefined) out.ids = was.ids;
    if (was.kind === 'ae' && was.notHeld !== undefined) out.notHeld = was.notHeld;
    if (this.opts.next !== undefined) out.next = this.opts.next;
    if (from !== undefined) out.from = from;
    return out;
  }

  run(aeHash: string): MergeResult {
    this.layers();
    this.added();
    this.comps();
    this.drift();
    this.items.push(...this.notes);
    const conflicts = this.items.filter((i) => i.level === 'conflict').map((i) => i.at ?? '');
    for (const at of Object.keys(this.opts.resolve ?? {})) {
      if (!this.answered.has(at)) this.items.push(item('error', 'MERGE_RESOLVE_INVALID', `${at} is no conflict of this merge, so an answer to it answers nothing: the conflicts are ${conflicts.length > 0 ? conflicts.join(', ') : 'none'}`, at, { conflicts }));
    }
    const was = this.out.meta.source;
    const base = this.opts.base ?? (was.kind === 'ae' ? was.base : undefined) ?? this.ancestor.meta.buildId ?? '';
    const merge: MergeInfo = { base, aeSha256: this.opts.aeSha256 ?? aeHash, changed: this.changed, humanLayers: this.human, deletedLayers: this.deleted, removedLayers: this.removed };
    const results = Object.values(this.changed).reduce<Record<string, number>>((n, c) => ({ ...n, [c.result]: (n[c.result] ?? 0) + 1 }), {});
    this.items.push(item('info', 'MERGE_SUMMARY', `${Object.keys(this.changed).length} thing(s) changed, ${results['ae'] ?? 0} kept from After Effects, ${results['next'] ?? 0} from next, ${results['perKey'] ?? 0} per key; ${this.human.length} human layer(s), ${this.deleted.length} deleted, ${this.removed.length} removed, ${this.fresh.length} new`, undefined, { results }));
    this.out.meta.source = this.source(base);
    if (this.next?.meta.layerBudgetForced === true) this.out.meta.layerBudgetForced = true;
    this.out.merge = merge;
    this.out.report = [...this.out.report, ...this.items];
    return { doc: this.out, items: this.items };
  }
}

/**
 * The merged document (P3-2, P3-11): `ancestor` is snapshot.ancestor ?? snapshot.doc, `ae` what aeb ae ingest wrote over it, and `next` a pass after
 * the same compile and plan as the ancestor, or null for a two-way merge, which keeps the ancestor for the round after. Nothing is read from disk.
 */
export function merge(ancestor: AeirProject, ae: AeirProject, next: AeirProject | null, opts: MergeOptions = {}): MergeResult {
  return new Merger(ancestor, ae, next, opts).run(createHash('sha256').update(JSON.stringify(ae)).digest('hex'));
}
