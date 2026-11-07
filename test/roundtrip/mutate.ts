// The mutation of the read side on real exports (P3-30, P3-43, contract section 4). Every clause of the ruling is a rule here:
//
// - A move is taken from the export, walked on its own, never from anything the code under test computes. The path of a leaf is its place in the export, and the pointer the row must name comes
//   from typed-map, for a leaf and for the group it stands in. Nothing here imports tolerance.ts, align, inverse or the overlay's own helpers, so a wrong mapping cannot agree with itself. What the
//   pipeline's own markers read is spelled as literals from real exports (OWN_MARKERS), a run's style fields are read off the expected export, and an attribute a build leaves out is held to what the
//   expected export says, never to a table of defaults.
// - `past` and `inside` are the literals of MEASURED and TIME_NOISE below, each with what measured it. A constant under test moves no test: a tolerance wider than the noise it names lets a move past
//   that noise through, which is a miss. tolerance.test.ts pins each constant just past and just inside, since a move here is ten times the noise.
// - Every move runs through `ingestExport`, the second read included, so what it reads is what `aeb ae ingest` reads: the exact rows, then the document. Its report may hold no error and no INGEST_LINT,
//   and what the second read leaves is `notHeld`, which mutation.test.ts requires and allows by exact string. Every move then runs again with no record of AE's ids.
// - Held to the document: a move with `holds` is compiled and built and read back, what it moved held to the moved value and what it left held to what the build expected, by this file's own `near`,
//   and a number it moved held nearer the moved value than the one it moved from (`tookTheMove`), since the move is under `near`'s tolerance; a path, which a build rounds past such a move, is
//   held in the document itself (`pathInDoc`).
//   That is every kind but those `UNHELD` names in mutation.test.ts, each with its reason, and a move the IR has no field for: that one has HUMAN_NOT_TYPED, and its moved value must stand in `extra`,
//   a key's time in frames. A second read shares tolerance.ts and the overlay's walk (P3-43): it sees what the compare sees and no more, which is what blind.test.ts is for.
// - Beside one number at a time in place: insert, delete and reorder at each indexed level, an item of one kind, one name, unnamed or keyed added beside another, or one that differs from it only in what its keys hold, an untouched pair that ties, a static
//   keyed and a keyed one made static, an expression added, edited and removed, a comp's rate, a slide, a stretch and a reversal of a forward layer and of a reversed one, a layer deleted, added or moved
//   between comps of two rates, a comp added, the stack moved, references by Layer.id and CompItem.id, and every text attribute AE reports, listed by the expected side or not.
// A leaf a human cannot move carries the limit that says so, and a limit is counted.
import { lookup } from '../../src/ae/matchnames.ts';
import type { PaintStops } from '../../src/ae/rifx.ts';
import { EFFECT_GROUP, fromMatchPath, ITEM_GROUP, plainPointer, STYLE_GROUP, TypedMapError } from '../../src/ae/typed-map.ts';
import { expressionPolicy } from '../../src/build/build.ts';
import { toBuildDoc } from '../../src/build/build-doc.ts';
import { expectedExport } from '../../src/build/expected.ts';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { lint, validate } from '../../src/ir/index.ts';
import type { AeKeyData, AeirProject, ExportComp, ExportDoc, ExportLayer, ExportMarker, IdMap, Keyframe, Layer, PropertyGroup, RawProperty, ReportItem } from '../../src/ir/types.ts';
import { readExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
import { compileAe } from '../../src/shared/compile.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';

/** Every BoxAutoFitPolicy but NONE fits a box's height to its text, by the IR's names (HEIGHT is HEIGHT_CURSOR): AE's height there is its own. */
const FITTED = new Set(['HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']);

/**
 * What an untouched export reads against the build, measured on real exports, which is what a tolerance must let through and nothing more.
 * float: half a float32 step (p17 b_values, every static and key value of 104 exports), as a share of the number. path: 3.3e-5 on 3-decimal vertices (UI Card).
 * fill: 5e-6 on a text fill (UI Card). bg: half an 8-bit step, 1.37e-3 on 44 bundles and 1.96e-3 at worst (0.3 reads 0.30196, the kitchen). stops: 2e-8 (234 stop values of the corpus).
 * chord: 1e-3 of a derived speed or influence, 0.72736 against 0.72636 (P3-5).
 */
const MEASURED = { float: 6e-8, path: 3.3e-5, fill: 5e-6, bg: 1.96e-3, stops: 2e-8, chord: 1.4e-3 };
/** A key's or a marker's time against the build's, by stretch, the worst of the corpus: 2,251 keys. The two negatives are 0.01 frame of the layer at 30 fps (p43), the rest the layer's ticks (L-47). */
const TIME_NOISE: ReadonlyMap<number, number> = new Map([[-200, 6.667e-4], [-100, 3.333e-4], [50, 3.4e-15], [75, 8.138e-6], [100, 3.4e-15], [133, 3.55e-5], [150, 3.255e-5], [200, 3.4e-15], [730, 1.233e-4]]);
/** AE's grain: no key stands closer to another time than this, 800 of them to a frame at 29.97 (p33). A move of less is no move a project can hold. */
const TICK = 1 / 23976;
/** Past is ten times the noise, inside is half of it. */
const PAST = 10;
const INSIDE = 0.5;
/** What a build's own rounding leaves, for holding a document to a move: 3 decimals on a path (build-doc roundPath). */
const BUILD_GRAIN = 6e-4;
const FLOOR = 1e-5; // a float near 0: the noise is relative, a human's move is not
const LEAF = 1e-5; // a leaf through a document and a build, against the moved value

function timeNoise(stretch: number): number {
  const noise = TIME_NOISE.get(Math.round(stretch));
  if (noise === undefined) throw new Error(`no measured time noise at stretch ${stretch}: read one off a real export and add its row`);
  return noise;
}
const pastTime = (stretch: number): number => Math.max(timeNoise(stretch) * PAST, 3 * TICK);
/** How far a built time may stand from an export's on a layer read at `was` and moved to `now`: its noise goes with the stretch, and a double's width with it. */
const slackOf = (was: number, now: number): number => (timeNoise(was) * Math.abs(now / was) + 1e-9) * 1.01;

/** The comments the pipeline writes on real exports (P3-18), spelled from them, and the prefixes no corpus entry happens to hold, typed here as a human would meet them. */
const OWN_MARKERS = ['aeb'];
const ownOnFixture = (comment: string): boolean => OWN_MARKERS.includes(comment) || comment.startsWith('spring k=');
const OWN_TYPED = ['aeb conflict: /transform/position', 'needs-human: apply presets/x.ffx', 'AEB FAILED AT step 12', 'spring k=170 c=26 m=1 v=0 settle=31'];

/** The fields of a run a build sends, off the expected export of the one entry that holds runs of every kind: what a character's style is, with nothing taken from the compare. */
const STYLE_FIELDS: readonly string[] = (() => {
  const out = new Set<string>();
  const walk = (o: unknown): void => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o !== null && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (k !== 'runs' || !Array.isArray(v)) walk(v);
        else for (const r of v) for (const f of Object.keys(r as object)) if (f !== 'start' && f !== 'end') out.add(f);
      }
    }
  };
  walk(readEntry(`${CORPUS_DIR}/live-kitchen.json.gz`).expected);
  return [...out];
})();

export interface Tally {
  moves: number;
  named: number; // exactly that row and nothing else
  held: number; // and the document holds the moved value, through the build
  wrong: { want: string; got: string[] }[]; // the row
  lost: { want: string; why: string }[]; // the document
  invalid: { want: string; items: string[] }[]; // validate, lint, an error or an INGEST_LINT of the ingest
  inside: number;
  falseRows: { want: string; got: string[] }[];
  unrecorded: { want: string; got: string[] }[]; // the same move read with no record
  unheld: number; // moves held to their row alone: mutation.test.ts says which kinds and why
  limited: number; // leaves a stated limit covers, not moved
}

export type Tallies = Map<string, Tally>;

interface Row {
  id: string;
  pointer?: string; // from typed-map, where the leaf has one
  path?: string[]; // the live path as exported
  kind?: string;
}

interface Move {
  kind: string;
  rows: Row[]; // what must be said, and nothing else; [] is a move that must read as nothing
  apply(): void;
  undo(): void;
  /** Whether the document holds the move, as a reason where it does not. Absent: the row is all this move can be held to, and mutation.test.ts says why. */
  holds?: (again: ExportDoc, read: ReadExportResult) => string | null;
  /** A move the IR has no field for: the row is HUMAN_NOT_TYPED, and the moved leaf is in extra, which this reads. */
  notTyped?: boolean;
  stays?: (read: ReadExportResult) => string | null;
  inside?: () => void; // the same move, inside the noise, which must read as nothing
  /** What the same move reads with no record of AE's ids, where that is not the same rows. null: it says nothing there, as on an export older than the ids of a script layer. */
  unrecorded?: Row[] | null;
}

const MATERIALS = 'ADBE Vector Materials Group';
const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);

function tallyOf(t: Tallies, kind: string): Tally {
  let r = t.get(kind);
  if (r === undefined) {
    r = { moves: 0, named: 0, held: 0, wrong: [], lost: [], invalid: [], inside: 0, falseRows: [], unrecorded: [], unheld: 0, limited: 0 };
    t.set(kind, r);
  }
  return r;
}

// ---------------------------------------------------------------------------- reading an export on its own

const kidsOf = (g: PropertyGroup): (PropertyGroup | RawProperty)[] => g.children.filter((c) => c.mn !== 'ADBE Marker' && c.mn !== MATERIALS);
const segOf = (g: PropertyGroup, c: PropertyGroup | RawProperty): string => (lookup(g.mn)?.indexed === true ? `${c.mn}:${kidsOf(g).indexOf(c) + 1}` : c.mn);

/** Every node of a props tree with its path, by its own place in the export. */
function* walked(g: PropertyGroup, path: string[] = []): Generator<{ node: PropertyGroup | RawProperty; parent: PropertyGroup; path: string[] }> {
  for (const c of kidsOf(g)) {
    const next = [...path, segOf(g, c)];
    yield { node: c, parent: g, path: next };
    if (isGroup(c)) yield* walked(c, next);
  }
}

function at(g: PropertyGroup, path: readonly string[]): PropertyGroup | RawProperty | undefined {
  let cur: PropertyGroup | RawProperty = g;
  for (const seg of path) {
    if (!isGroup(cur)) return undefined;
    const group: PropertyGroup = cur;
    const next = kidsOf(group).find((c) => segOf(group, c) === seg);
    if (next === undefined) return undefined;
    cur = next;
  }
  return cur;
}

/** A leaf's pointer, from the one table there is, or null where typed-map has none: a raw effect or style, what the IR leaves out. */
function pointerOf(path: string[]): string | null {
  try {
    return plainPointer(fromMatchPath(path));
  } catch (err) {
    if (err instanceof TypedMapError) return null;
    throw err;
  }
}

// ---------------------------------------------------------------------------- holding a document to a move

function near(x: unknown, y: unknown, tol: number): boolean {
  if (typeof y === 'number') return typeof x === 'number' && Math.abs(x - y) <= tol * Math.max(1, Math.abs(y));
  if (Array.isArray(y)) return Array.isArray(x) && x.length === y.length && y.every((v, i) => near(x[i], v, tol));
  if (y !== null && typeof y === 'object') {
    if (x === null || typeof x !== 'object') return false;
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => near((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], tol));
  }
  return x === y;
}

const isPlain = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What a human set on a key, as AE holds it, a side that is not BEZIER being a chord AE works out and none of a human's (P3-5). */
function keyFacts(k: Keyframe<unknown>): { t: number; v: unknown; easeIn: unknown; easeOut: unknown; rest: Record<string, unknown> } {
  const ae = k.ae as AeKeyData | undefined;
  if (ae === undefined) return { t: k.t, v: k.v, easeIn: null, easeOut: null, rest: {} };
  const tan = (x: number[] | undefined): number[] | undefined => (x !== undefined && x.some((n) => n !== 0) ? x : undefined);
  return {
    t: k.t,
    v: k.v,
    easeIn: ae.interpIn === 'BEZIER' && ae.roving !== true ? ae.easeIn : null,
    easeOut: ae.interpOut === 'BEZIER' && ae.roving !== true ? ae.easeOut : null,
    rest: { interpIn: ae.interpIn, interpOut: ae.interpOut, tanIn: tan(ae.tanIn), tanOut: tan(ae.tanOut), temporalContinuous: ae.temporalContinuous === true, temporalAutoBezier: ae.temporalAutoBezier === true, spatialContinuous: ae.spatialContinuous === true, spatialAutoBezier: ae.spatialAutoBezier === true, roving: ae.roving === true },
  };
}

/** What moved is held to the moved value, and what the move left is held to what the build expected: AE reports attributes no build lists, and a table of them here would be a copy of the compare. */
function heldBy(x: unknown, moved: unknown, base: unknown, expected: unknown, tol: number, at = ''): string | null {
  if (isPlain(x) && isPlain(moved) && isPlain(base) && isPlain(expected)) {
    for (const f of new Set([...Object.keys(x), ...Object.keys(moved), ...Object.keys(expected)])) {
      const why = heldBy(x[f], moved[f], base[f], expected[f], tol, `${at}/${f}`);
      if (why !== null) return why;
    }
    return null;
  }
  const left = near(moved, base, 0);
  // what a move left stands as the build expected it, or as AE read it where a human's write took the whole document back
  if (near(x, left ? expected : moved, tol) || (left && near(x, moved, tol))) return null;
  return `${at} reads ${JSON.stringify(x)} against ${JSON.stringify(left ? expected : moved)}`;
}

/** A document's style, character by character, however a side cuts it into runs. A run over the first character leaves the document's own out (`nativeTextDoc`). */
function styles(v: Record<string, unknown>): Record<string, unknown>[] {
  const text = String(v['text']);
  const out = Array.from({ length: text.endsWith('\r') ? text.length - 1 : text.length }, () => Object.fromEntries(STYLE_FIELDS.map((f) => [f, v[f]])));
  for (const r of (v['runs'] ?? []) as Record<string, unknown>[]) {
    for (let i = r['start'] as number; i < (r['end'] as number) && i < out.length; i++) for (const f of STYLE_FIELDS) if (r[f] !== undefined) (out[i] as Record<string, unknown>)[f] = r[f];
  }
  return out;
}

/** A text document through a build: its attributes field by field, and its style by character. */
function heldText(built: unknown, moved: unknown, base: unknown, expected: unknown): string | null {
  const plain = (v: unknown): Record<string, unknown> => {
    const { ae: _ae, runs: _runs, ...rest } = (v ?? {}) as Record<string, unknown>;
    for (const f of STYLE_FIELDS) delete rest[f];
    // a first baseline is pinned on a box at TOP and nowhere else (60-text.jsx): what AE keeps past that is a row of the second read, and no field of this comparison
    if (isPlain(rest['box']) && (moved as { box?: { vAlign?: string } }).box?.vAlign !== 'TOP') {
      const { firstBaselineFromTop: _pin, ...box } = rest['box'];
      rest['box'] = box;
    }
    return rest;
  };
  const why = heldBy(plain(built), plain(moved), plain(base), plain(expected), LEAF);
  if (why !== null) return why;
  const [x, y, b, w] = [built, moved, base, expected].map((v) => styles(v as Record<string, unknown>));
  const want = near(y, b, 0) ? w : y;
  return near(x, want, LEAF) ? null : `style reads ${JSON.stringify(x?.[0])} against ${JSON.stringify(want?.[0])}`;
}

interface LeafSides {
  moved: RawProperty; // as the export stands, moved
  base: RawProperty; // as it stood
  expected: RawProperty; // as the build expected it
  ease?: number; // how close a speed must stand: a literal is held to its bits, a derived one to its chord
}

/** A key's time holds to the stretch's noise, and a parked remap is the value it holds. */
function sameLeaf(built: RawProperty | undefined, s: LeafSides, tol: number, slack: number): string | null {
  const moved = s.moved;
  if (built === undefined) return 'the build has no such leaf';
  if ((built.expression ?? null) !== (moved.expression ?? null)) return `expression ${built.expression} against ${moved.expression}`;
  const text = moved.type === 'TextDocument';
  // a build parks one key on a static Time Remapping (kitchen, real AE)
  const parked = built.keys === undefined && moved.keys?.length === 1 && moved.mn === 'ADBE Time Remapping';
  if (parked) return near(built.value, (moved.keys?.[0] as Keyframe<unknown>).v, tol) ? null : `a parked remap reads ${JSON.stringify(built.value)}`;
  if ((built.keys === undefined) !== (moved.keys === undefined)) return `keyed ${built.keys !== undefined} against ${moved.keys !== undefined}`;
  if (built.keys !== undefined && moved.keys !== undefined) {
    if (built.keys.length !== moved.keys.length) return `${built.keys.length} keys against ${moved.keys.length}`;
    for (const [k, key] of moved.keys.entries()) {
      const x = keyFacts(built.keys[k] as Keyframe<unknown>), y = keyFacts(key);
      // a key's time carries AE's grain, and a speed its chord, which the build writes and AE works out again (L-4, L-47)
      if (Math.abs(x.t - y.t) > slack && !(key.ae?.roving === true)) return `key ${k} at ${x.t} against ${y.t}`;
      if (!near(x.rest, y.rest, tol)) return `key ${k} reads ${JSON.stringify(x.rest)} against ${JSON.stringify(y.rest)}`;
      const ease = s.ease ?? MEASURED.chord;
      if (!near(x.easeIn, y.easeIn, ease) || !near(x.easeOut, y.easeOut, ease)) return `key ${k} eases ${JSON.stringify([x.easeIn, x.easeOut])} against ${JSON.stringify([y.easeIn, y.easeOut])}`;
      if (text) {
        const why = heldText(x.v, y.v, s.base.keys?.[k]?.v ?? y.v, s.expected.keys?.[k]?.v ?? y.v);
        if (why !== null) return `key ${k} ${why}`;
      } else if (!near(x.v, y.v, tol)) return `key ${k} value ${JSON.stringify(x.v)} against ${JSON.stringify(y.v)}`;
    }
    return null;
  }
  if (text) return heldText(built.value, moved.value, s.base.value, s.expected.value);
  return near(built.value, moved.value, tol) ? null : `reads ${JSON.stringify(built.value)} against ${JSON.stringify(moved.value)}`;
}

export function builtFrom(doc: AeirProject): ExportDoc {
  const work = compileAe(doc, { kindOf: trackInfoOf });
  expressionPolicy(work, true); // what a build writes of what the document holds
  return expectedExport(toBuildDoc(work, { buildId: doc.meta.buildId ?? 'x', allowExpressions: true }), { aeTarget: doc.meta.aeTarget ?? '26.5' });
}

/** The document without what it holds raw, since the question is what the typed part holds. */
export function typedPart(doc: AeirProject): AeirProject {
  const out = structuredClone(doc);
  for (const c of out.comps) for (const l of c.layers) delete l.extra;
  return out;
}

const layerIn = (e: ExportDoc, token: string): ExportLayer | undefined => e.comps.flatMap((c) => c.layers).find((l) => l.identity.token === token);
const layerOfDoc = (read: ReadExportResult, id: string): Layer | undefined => read.doc.comps.flatMap((c) => c.layers).find((l) => l.id === id);

/**
 * Where a move moved a number, the build stands nearer the moved value than the one it moved from. A move here is ten times AE's noise (1.2e-6 of the number, or FLOOR), which is
 * under what `near` lets through on its way through a build (LEAF, 1e-5 of the number), so `near` alone reads a document that kept the ancestor's value as held: this is the
 * measure that tells the two apart, whatever the step (loosen audit, mutate.ts:406). Numbers the move left are `near`'s.
 */
function tookTheMove(built: unknown, moved: unknown, base: unknown, at = ''): string | null {
  if (typeof moved === 'number' && typeof base === 'number') {
    if (moved === base) return null;
    if (typeof built !== 'number') return `${at} reads ${JSON.stringify(built)} against the move to ${moved}`;
    return Math.abs(built - moved) * 2 < Math.abs(moved - base) ? null : `${at} reads ${built}, no nearer the move to ${moved} than the ${base} it moved from`;
  }
  if (Array.isArray(moved) && Array.isArray(base) && moved.length === base.length) {
    if (!Array.isArray(built)) return `${at} reads ${JSON.stringify(built)}`;
    for (const [i, y] of moved.entries()) {
      const why = tookTheMove(built[i], y, base[i], `${at}/${i}`);
      if (why !== null) return why;
    }
    return null;
  }
  if (isPlain(moved) && isPlain(base)) {
    if (!isPlain(built)) return `${at} reads ${JSON.stringify(built)}`;
    for (const k of Object.keys(moved)) {
      const why = tookTheMove(built[k], moved[k], base[k], `${at}/${k}`);
      if (why !== null) return why;
    }
  }
  return null;
}

/** A leaf's value and keys, side by side for tookTheMove: what a build writes of it, a key's ease and tangents in its `ae` block. */
const valuesOf = (p: RawProperty): unknown => (p.keys !== undefined ? p.keys.map((k) => ({ t: k.t, v: k.v, ae: k.ae })) : { value: p.value });

/**
 * A path goes through a build to 3 decimals (build-doc roundPath), up to 5e-4 off, which a move of ten times its noise (3.3e-4) is under: no build can tell that move from none, so the
 * document itself is held to it. The IR holds a path as AE does (fromNative), so a document that took the move holds the moved path exactly, as a static or as one of its keys.
 */
function pathInDoc(read: ReadExportResult, id: string, pointer: string | null, s: LeafSides): string | null {
  if (pointer === null) return 'a path with no pointer';
  const track = irAt(layerOfDoc(read, id) as Layer, pointer) as { k?: unknown; keys?: { v: unknown }[] } | undefined;
  const held = track?.keys !== undefined ? track.keys.map((k) => k.v) : track?.k !== undefined ? [track.k] : [];
  const moved = s.moved.keys !== undefined ? s.moved.keys.map((k) => k.v) : [s.moved.value];
  const base = s.base.keys !== undefined ? s.base.keys.map((k) => k.v) : [s.base.value];
  for (const [i, v] of moved.entries()) if (!near(v, base[i], 0) && !held.some((h) => near(h, v, 0))) return `the document holds no path the move made at ${pointer}`;
  return null;
}

function holdsLeaf(token: string, path: string[], sides: () => LeafSides, stretch: number): Move['holds'] {
  const pointer = pointerOf(path);
  return (again, read) => {
    const l = layerIn(again, token);
    if (l === undefined) return 'the layer is gone from the build';
    const s = sides();
    const built = at(l.props, path) as RawProperty | undefined;
    const why = sameLeaf(built, s, s.moved.type === 'Shape' ? BUILD_GRAIN : LEAF, slackOf(stretch, stretch));
    if (why !== null || built === undefined) return why;
    if (s.moved.type === 'Shape') return pathInDoc(read, token.slice(4), pointer, s);
    if (s.moved.type === 'TextDocument') return null; // a text's every move is a whole step of a member, which heldText holds character by character
    // a parked remap is held to the value its key holds, which a build writes static (sameLeaf)
    if (built.keys === undefined && s.moved.keys?.length === 1 && s.moved.mn === 'ADBE Time Remapping') return tookTheMove(built.value, s.moved.keys[0]?.v, s.base.keys?.[0]?.v);
    return tookTheMove(valuesOf(built), valuesOf(s.moved), valuesOf(s.base));
  };
}

/** A changed track starts over: it is the human's, and nothing a pipeline said of it survives (P3-4). */
function holdsTrack(holds: Move['holds'], id: string, pointer: string | null): Move['holds'] {
  if (holds === undefined || pointer === null) return holds;
  return (again, read) => {
    const track = irAt(layerOfDoc(read, id) as Layer, pointer) as { owner?: string; baked?: unknown; authored?: unknown; unbaked?: unknown } | undefined;
    if (track?.owner !== 'human') return `the track's owner is ${track?.owner}`;
    if (track.baked !== undefined || track.authored !== undefined || track.unbaked !== undefined) return 'its provenance stands';
    // a bent tangent is the IR's as well as the ae block's: `to` and `ti` are what a preview draws
    for (const key of (track as { keys?: { to?: number[]; ti?: number[]; ae?: AeKeyData }[] }).keys ?? []) {
      const bent = (x: number[] | undefined): number[] | undefined => (x !== undefined && x.some((n) => n !== 0) ? x.slice(0, 2) : undefined);
      if (!near(key.to, bent(key.ae?.tanOut), 1e-6) || !near(key.ti, bent(key.ae?.tanIn), 1e-6)) return `tangents ${JSON.stringify([key.to, key.ti])} against ${JSON.stringify([key.ae?.tanOut, key.ae?.tanIn])}`;
    }
    return holds(again, read);
  };
}

/** A mask list a human touched is no longer what it was derived from, and lint reads the list as a whole (10.11, P3-29): no mask of the layer keeps derivedFrom. */
const underived = (id: string): NonNullable<Move['holds']> => (_again, read) => {
  const kept = (layerOfDoc(read, id)?.masks ?? []).filter((m) => m.derivedFrom !== undefined).map((m) => m.id);
  return kept.length === 0 ? null : `derivedFrom stands on ${kept.join(', ')}`;
};

/** A retime leaves no track saying what it was baked or authored from: its frames are not those any more. */
function noProvenance(layer: Layer): string | null {
  const stale: string[] = [];
  const walk = (o: unknown, at: string): void => {
    if (Array.isArray(o)) o.forEach((x, i) => walk(x, `${at}/${i}`));
    else if (isPlain(o) && at !== '/extra' && at !== '/origin') {
      if (Array.isArray(o['keys']) && (o['baked'] !== undefined || o['authored'] !== undefined || o['unbaked'] !== undefined)) stale.push(at);
      else for (const [k, v] of Object.entries(o)) if (k !== 'keys') walk(v, `${at}/${k}`);
    }
  };
  walk(layer, '');
  return stale.length === 0 ? null : `what the pipeline said stands on ${stale.join(', ')}`;
}

/** The markers a human keeps, in time order: what a list says, whatever order AE holds it in. */
function markerFacts(list: readonly ExportMarker[]): unknown[] {
  return list.filter((m) => !ownOnFixture(m.comment)).sort((a, b) => a.t - b.t).map((m) => ({ t: m.t, comment: m.comment, duration: m.duration ?? 0, label: m.label ?? 0, protected: m.protected ?? false, params: Object.fromEntries(Object.entries(m.params ?? {}).sort()) }));
}

function heldMarkers(built: readonly ExportMarker[], moved: readonly ExportMarker[], slack: number): string | null {
  const a = markerFacts(built) as Record<string, unknown>[], b = markerFacts(moved) as Record<string, unknown>[];
  if (a.length !== b.length) return `${a.length} markers against ${b.length}`;
  for (const [i, m] of b.entries()) {
    const x = a[i] as Record<string, unknown>;
    if (Math.abs((x['t'] as number) - (m['t'] as number)) > slack) return `marker ${i} at ${String(x['t'])} against ${String(m['t'])}`;
    if (!near({ ...x, t: 0 }, { ...m, t: 0 }, 1e-5)) return `marker ${i} reads ${JSON.stringify(x)} against ${JSON.stringify(m)}`;
  }
  return null;
}

/** Every leaf of a layer, its times and its markers, built against the moved layer: for a move that touches them all. */
function holdsLayer(token: string, live: ExportLayer, was: ExportLayer, expected: ExportLayer): NonNullable<Move['holds']> {
  return (again) => {
    const l = layerIn(again, token);
    if (l === undefined) return 'the layer is gone from the build';
    const flags = heldBy(l.flags, live.flags, was.flags, expected.flags, 1e-5);
    if (flags !== null && !flags.startsWith('/collapse') && !flags.startsWith('/enabled')) return `flags ${flags}`;
    const slack = slackOf(was.flags.stretch, live.flags.stretch);
    for (const { node, path } of walked(live.props)) {
      if (isGroup(node) || node.type === 'NoValue' || node.type === 'Custom') continue;
      const built = at(l.props, path) as RawProperty | undefined;
      if (built === undefined) continue; // what no build writes
      const base = (at(was.props, path) ?? node) as RawProperty, e = (at(expected.props, path) ?? node) as RawProperty;
      const why = sameLeaf(built, { moved: node, base, expected: e }, node.type === 'Shape' ? BUILD_GRAIN : LEAF, slack);
      if (why !== null) return `${path.join('/')}: ${why}`;
    }
    return heldMarkers(markerLeaf(l), markerLeaf(live), slack);
  };
}

/** A comp's settings, name and markers, built against the moved comp: what no second read saw until P3-43. */
function holdsComp(id: string, live: ExportComp, was: ExportComp, expected: ExportComp, read: (doc: ReadExportResult) => string | null = () => null): NonNullable<Move['holds']> {
  return (again, result) => {
    const c = again.comps.find((x) => x.id === id);
    if (c === undefined) return 'the comp is gone from the build';
    if (c.name !== live.name) return `the name reads ${c.name}`;
    const why = heldBy({ ...c.settings, ...compSpan(c) }, { ...live.settings, ...compSpan(live) }, { ...was.settings, ...compSpan(was) }, { ...expected.settings, ...compSpan(expected) }, 1e-5);
    if (why !== null && !/^\/(motionBlur|frameBlending|pixelAspect|shutter|displayStart|dropFrame|resolution|preserve|renderer)/.test(why)) return why;
    return heldMarkers(c.markers, live.markers, slackOf(100, 100) + 1e-6) ?? read(result);
  };
}

/** Times a comp holds, which a rate snaps up to whole frames: its duration and work area in frames of its own, what `AE keeps seconds` does not say of these (P3-37). */
const compSpan = (c: ExportComp): Record<string, unknown> => ({ duration: c.settings.duration, workArea: c.settings.workArea });

/**
 * The trees of a layer's `extra` that spell a live path: groups of path[0] to path[n-2] in order, each the one child of the last (an indexed one as `mn:n`, as a row's path writes it),
 * ending in what stands at the last, by its matchName. A path of one is a layer's own leaf, which stands in a group of its mn.
 */
function inExtraAt(layer: Layer | undefined, path: readonly string[]): (PropertyGroup | RawProperty)[] {
  const mn = (seg: string): string => seg.replace(/:\d+$/, '');
  // a group of the path is named as the path writes it, `mn:n` where it is indexed, and what stands at its end by its own matchName (overlay extraAt)
  const groups = path.length === 1 ? [path[0] as string] : path.slice(0, -1);
  const out: (PropertyGroup | RawProperty)[] = [];
  for (const tree of layer?.extra ?? []) {
    let cur: PropertyGroup | RawProperty = tree;
    let ok = true;
    for (const [i, g] of groups.entries()) {
      if (!isGroup(cur) || cur.mn !== g) {
        ok = false;
        break;
      }
      if (i < groups.length - 1) {
        if (cur.children.length !== 1) {
          ok = false;
          break;
        }
        cur = cur.children[0] as PropertyGroup | RawProperty;
      }
    }
    if (ok && isGroup(cur)) out.push(...cur.children.filter((x) => x.mn === mn(path.at(-1) as string)));
  }
  return out;
}

/** What stands in `extra` for a move the IR has no field for: the moved leaf at its live path (`path`), its value and its keys, a key's time in frames. */
function staysIn(id: string, leaf: () => RawProperty, fps: number, path?: readonly string[]): NonNullable<Move['stays']> {
  return (read) => {
    const layer = layerOfDoc(read, id);
    const moved = leaf();
    const held: RawProperty[] = [];
    if (path !== undefined) for (const n of inExtraAt(layer, path)) if (!isGroup(n)) held.push(n);
    const stack: (PropertyGroup | RawProperty)[] = path !== undefined ? [] : [...(layer?.extra ?? [])];
    while (stack.length) {
      const n = stack.pop() as PropertyGroup | RawProperty;
      if (isGroup(n)) stack.push(...n.children);
      else if (n.mn === moved.mn) held.push(n);
    }
    const hit = held[held.length - 1];
    if (hit === undefined) return `${moved.mn} is not in extra${path !== undefined ? ` at ${path.join('/')}` : ''}`;
    if (moved.keys !== undefined) {
      const same = hit.keys?.length === moved.keys.length && moved.keys.every((k, i) => Math.abs((hit.keys?.[i]?.t as number) - k.t * fps) < 1e-6 * Math.max(1, fps));
      return same ? null : `the keys in extra read ${JSON.stringify(hit.keys?.map((k) => k.t))}, and frames at ${fps} of ${JSON.stringify(moved.keys.map((k) => k.t))} are what stands`;
    }
    return near(hit.value, moved.value, 1e-9) ? null : `extra holds ${JSON.stringify(hit.value)}`;
  };
}

// ---------------------------------------------------------------------------- the moves

const pastFloat = (v: number): number => Math.max(Math.abs(v) * MEASURED.float * PAST * 2, FLOOR);
const relFloat = (v: number): number => Math.abs(v) * MEASURED.float;
const all = (...checks: (Move['holds'] | undefined)[]): NonNullable<Move['holds']> => (again, read) => {
  for (const c of checks) {
    const why = c?.(again, read) ?? null;
    if (why !== null) return why;
  }
  return null;
};

/** A step that stays in the row's range, since a value past it is another finding. */
function stepped(v: number, step: number, mn: string): number {
  const range = lookup(mn)?.range ?? null;
  const max = (range?.[1] as number | null | undefined) ?? Infinity;
  return v + step <= max ? v + step : v - step;
}

/** `want` is what the build expected of this number: an inside move sits within the noise of that, wherever AE read it. */
function* numberMoves(kind: string, rows: Row[], o: Record<string | number, unknown>, key: string | number, mn: string, step: (v: number) => number, noise: (v: number) => number, extra: Partial<Move>, want?: unknown): Generator<Move> {
  const v = o[key];
  if (typeof v === 'number') {
    const past = stepped(v, step(v), mn);
    const from = typeof want === 'number' ? want : v;
    const inside = from + noise(from) * INSIDE;
    yield { kind, rows, apply: () => void (o[key] = past), undo: () => void (o[key] = v), ...extra, inside: () => void (o[key] = inside) };
  } else if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) yield* numberMoves(kind, rows, v as unknown as Record<string | number, unknown>, i, mn, step, noise, extra, Array.isArray(want) ? want[i] : undefined);
  }
}

function fieldMove(kind: string, rows: Row[], o: Record<string, unknown>, key: string, past: unknown, extra: Partial<Move> = {}): Move {
  const had = key in o;
  const was = o[key];
  return { kind, rows, apply: () => (past === undefined ? void delete o[key] : void (o[key] = past)), undo: () => (had ? void (o[key] = was) : void delete o[key]), ...extra };
}

/** A character's own members moved off what `o` holds: its size, font, tracking and fill, the four a run says. */
function restyles(o: Record<string, unknown>): [string, unknown][] {
  const out: [string, unknown][] = [['size', (o['size'] as number) + 2], ['font', `${String(o['font'])}x`], ['tracking', (o['tracking'] as number) + 10]];
  const fill = o['fill'];
  if (Array.isArray(fill)) out.push(['fill', fill.map((c: number, i) => (i === 0 ? (c > 0.5 ? c - 0.5 : c + 0.5) : c))]);
  return out;
}

/** Every attribute of a text document AE reports, listed by the expected side or not. */
function* textMoves(kind: string, rows: Row[], t: Record<string, unknown>, holds: Partial<Move>, stays?: Move['stays']): Generator<Move> {
  const ae = t['ae'] as Record<string, unknown> | undefined;
  const size = t['size'] as number | undefined;
  yield fieldMove(`${kind} text`, rows, t, 'text', `${t['text'] as string}x`, holds);
  const runs = t['runs'] as Record<string, unknown>[];
  if (runs.length === 0) {
    if (size !== undefined) {
      yield fieldMove(`${kind} size`, rows, t, 'size', size + 1, holds);
      yield fieldMove(`${kind} font`, rows, t, 'font', `${String(t['font'])}x`, holds);
      yield fieldMove(`${kind} tracking`, rows, t, 'tracking', (t['tracking'] as number) + 10, holds);
    }
    // a word of another size, which makes runs where there were none: AE's own partition
    const end = String(t['text']).length;
    if (end > 2 && size !== undefined) {
      const half = Math.floor(end / 2);
      // a run as a real export holds one: the members a text's runtime wrote come with it (live-kitchen, Two runs)
      const onText = t['stroke'] as { width: number; overFill: boolean } | undefined;
      const members = { ...(t['baselineShift'] ? { baselineShift: t['baselineShift'] } : {}), ...(t['caps'] === 'ALL' ? { fontCapsOption: 'FONT_ALL_CAPS' } : t['caps'] === 'SMALL' ? { fontCapsOption: 'FONT_SMALL_CAPS' } : {}), ...(onText ? { applyStroke: true, strokeWidth: onText.width, strokeOverFill: onText.overFill } : {}) };
      const style = (from: number, to: number, sized: number): Record<string, unknown> => ({ start: from, end: to, font: t['font'], size: sized, ...(t['fill'] !== undefined ? { fill: t['fill'] } : {}), tracking: t['tracking'], leading: t['leading'], autoLeading: false, ...members });
      yield fieldMove(`${kind} run added`, rows, t, 'runs', [style(0, half, size), style(half, end, size + 2)], holds);
      // one character restyled, the first and the last before a closing CR, each of a character's own members (D-text-last-char)
      const last = String(t['text']).endsWith('\r') ? end - 1 : end;
      for (const [field, value] of restyles(t)) {
        yield fieldMove(`${kind} char restyled first`, rows, t, 'runs', [{ ...style(0, 1, size), [field]: value }, style(1, last, size)], holds);
        yield fieldMove(`${kind} char restyled last`, rows, t, 'runs', [style(0, last - 1, size), { ...style(last - 1, last, size), [field]: value }], holds);
      }
    }
  } else {
    for (const r of runs) {
      yield fieldMove(`${kind} run size`, rows, r, 'size', (r['size'] as number) + 1, holds);
      yield fieldMove(`${kind} run tracking`, rows, r, 'tracking', (r['tracking'] as number) + 10, holds);
    }
    // the last run's last character split off and restyled (D-text-last-char)
    const tail = runs.at(-1) as Record<string, unknown>;
    if ((tail['end'] as number) - (tail['start'] as number) >= 2) {
      for (const [field, value] of restyles({ ...t, ...tail })) yield fieldMove(`${kind} char restyled last`, rows, t, 'runs', [...runs.slice(0, -1), { ...tail, end: (tail['end'] as number) - 1 }, { ...tail, start: (tail['end'] as number) - 1, [field]: value }], holds);
    }
    // two characters typed at the start: every run stands two further on, and the first takes them, as AE keeps them (p03)
    const was = { text: t['text'], runs };
    yield {
      kind: `${kind} text inserted`,
      rows,
      apply: () => {
        t['text'] = `XX${String(was.text)}`;
        t['runs'] = runs.map((r, i) => ({ ...r, start: i === 0 ? 0 : (r['start'] as number) + 2, end: (r['end'] as number) + 2 }));
      },
      undo: () => {
        t['text'] = was.text;
        t['runs'] = was.runs;
      },
      ...holds,
    };
  }
  // what stands per run moves with the document, as a character panel moves it: a real text reads the same on both
  const withRuns = (kindOf: string, field: string, past: unknown, members: Record<string, unknown>): Move => {
    const was = runs.map((r) => ({ ...r }));
    const m = fieldMove(kindOf, rows, t, field, past, holds);
    return {
      ...m,
      apply: () => {
        m.apply();
        for (const r of runs) Object.assign(r, members);
      },
      undo: () => {
        m.undo();
        for (const [i, r] of runs.entries()) {
          for (const k of Object.keys(r)) delete r[k];
          Object.assign(r, was[i]);
        }
      },
    };
  };
  yield withRuns(`${kind} leading`, 'leading', (t['leading'] as number) + 3, { leading: (t['leading'] as number) + 3 });
  for (const j of [0, 1, 2, 3, 4, 5, 6]) if (j !== t['justification']) yield fieldMove(`${kind} justification ${j}`, rows, t, 'justification', j, holds);
  for (const [caps, option] of [['NORMAL', 'FONT_NORMAL_CAPS'], ['ALL', 'FONT_ALL_CAPS'], ['SMALL', 'FONT_SMALL_CAPS']] as const) if (caps !== (t['caps'] ?? 'NORMAL')) yield withRuns(`${kind} caps ${caps}`, 'caps', caps, { fontCapsOption: option });
  const shift = ((t['baselineShift'] as number | undefined) ?? 0) + 12;
  yield withRuns(`${kind} baseline shift`, 'baselineShift', shift, { baselineShift: shift });
  yield fieldMove(`${kind} space before`, rows, t, 'spaceBefore', ((t['spaceBefore'] as number | undefined) ?? 0) + 4, holds);
  yield fieldMove(`${kind} space after`, rows, t, 'spaceAfter', ((t['spaceAfter'] as number | undefined) ?? 0) + 4, holds);
  const stroke = t['stroke'] as Record<string, unknown> | undefined;
  if (stroke === undefined) yield withRuns(`${kind} stroke`, 'stroke', { color: [1, 0, 0], width: 3, overFill: false }, { applyStroke: true, strokeWidth: 3, strokeOverFill: false });
  else {
    yield fieldMove(`${kind} stroke off`, rows, t, 'stroke', undefined, holds);
    yield* numberMoves(`${kind} stroke color`, rows, stroke, 'color', '', () => 0.1, () => MEASURED.fill, holds);
    yield fieldMove(`${kind} stroke width`, rows, stroke, 'width', (stroke['width'] as number) + 1, holds);
    yield fieldMove(`${kind} stroke over fill`, rows, stroke, 'overFill', stroke['overFill'] !== true, holds);
  }
  if (Array.isArray(t['fill']) && runs.length === 0) {
    const fill = t['fill'] as number[];
    yield fieldMove(`${kind} fill`, rows, t, 'fill', fill.map((c, i) => (i === 0 ? (c > 0.5 ? c - MEASURED.fill * PAST : c + MEASURED.fill * PAST) : c)), holds);
    yield fieldMove(`${kind} fill off`, rows, t, 'fill', undefined, holds);
  }
  const box = t['box'] as Record<string, unknown> | undefined;
  if (box !== undefined) {
    const vAlignOf = box['vAlign'];
    if (!FITTED.has(box['autoFit'] as string)) yield fieldMove(`${kind} box size`, rows, box, 'size', (box['size'] as number[]).map((x) => x + 7), holds);
    else yield fieldMove(`${kind} box width`, rows, box, 'size', (box['size'] as number[]).map((x, i) => (i === 0 ? x + 7 : x)), holds);
    yield fieldMove(`${kind} box to point`, rows, t, 'box', undefined, holds);
    for (const v of ['TOP', 'CENTER', 'BOTTOM']) {
      if (v === box['vAlign']) continue;
      // the exporter reads a first baseline on a box at the top alone (Box centre of the kitchen holds none), so a move off the top takes it with it
      const baseline = box['firstBaselineFromTop'];
      yield { ...fieldMove(`${kind} box vAlign ${v}`, rows, box, 'vAlign', v, holds), apply: () => { box['vAlign'] = v; if (v !== 'TOP') delete box['firstBaselineFromTop']; }, undo: () => { box['vAlign'] = vAlignOf; if (baseline !== undefined) box['firstBaselineFromTop'] = baseline; } };
    }
    yield fieldMove(`${kind} box autoFit`, rows, box, 'autoFit', box['autoFit'] === 'HEIGHT' ? 'NONE' : 'HEIGHT', holds);
    // the two policies only a human sets, which the IR holds by AE's names (the exempt audit's boxAutoFitPolicy): from a fitted box and from one that is not
    for (const v of ['HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']) if (v !== box['autoFit']) yield fieldMove(`${kind} box autoFit ${v}`, rows, box, 'autoFit', v, holds);
  } else yield fieldMove(`${kind} point to box`, rows, t, 'box', { size: [300, 80], vAlign: 'TOP' }, holds);
  if (ae !== undefined) yield fieldMove(`${kind} auto leading`, rows, ae, 'autoLeading', true, { notTyped: true, ...(stays !== undefined ? { stays } : {}) });
}

/**
 * A vertex a human added at the end, as the pen tool does on a closed path's last segment or an open path extended, 7 px past the last with no tangents, or the last taken away where more
 * than two stand. On a keyed path, on every key, as the pen tool adds it (D-path-appended-vertex).
 */
function* vertexMoves(kind: string, rows: Row[], paths: Record<string, unknown>[], holds: Partial<Move>): Generator<Move> {
  type Lists = { v: number[][]; i: number[][]; o: number[][] };
  const was = paths.map((p) => ({ v: p['v'], i: p['i'], o: p['o'] }) as Lists);
  if (was.some((w) => !Array.isArray(w.v) || w.v.length === 0)) return;
  const each = (f: (w: Lists) => Lists): Pick<Move, 'apply' | 'undo'> => ({
    apply: () => paths.forEach((p, n) => Object.assign(p, f(was[n] as Lists))),
    undo: () => paths.forEach((p, n) => Object.assign(p, was[n] as Lists)),
  });
  yield { kind: `${kind} path vertex added`, rows, ...holds, ...each((w) => ({ v: [...w.v, [(w.v.at(-1)?.[0] ?? 0) + 7, (w.v.at(-1)?.[1] ?? 0) + 7]], i: [...w.i, [0, 0]], o: [...w.o, [0, 0]] })) };
  if (was.every((w) => w.v.length > 2)) yield { kind: `${kind} path vertex removed`, rows, ...holds, ...each((w) => ({ v: w.v.slice(0, -1), i: w.i.slice(0, -1), o: w.o.slice(0, -1) })) };
}

function* pathMoves(kind: string, rows: Row[], p: Record<string, unknown>, e: Record<string, unknown>, mn: string, holds: Partial<Move>): Generator<Move> {
  for (const f of ['v', 'i', 'o']) yield* numberMoves(`${kind} path`, rows, p, f, mn, () => MEASURED.path * PAST, () => MEASURED.path, holds, e[f]);
}

interface LeafContext {
  rows: Row[];
  extra: Partial<Move>; // holds, or what stands in extra
  literal: Partial<Move>; // the same, held to a literal speed's bits
  depth: Partial<Move>; // a Z, which has a row and no field
  stretch: number;
}

/**
 * A hold is the IR's own field of a key, beside the ae block: on the document's track, `hold` is true exactly on each key with one after it whose out side, in the comp's order, is HOLD. A layer
 * run backwards is the limit, counted: AE's out HOLD is the comp's in side there, which `aeToHandles` does not read, so no IR hold is set on one (triage D alsoFound 1, a ruling for Peter).
 */
function heldInIr(holds: Partial<Move>, row: Row, stretch: number, t: Tally): Partial<Move> {
  const built = holds.holds;
  if (built === undefined || row.pointer === undefined) return holds;
  if (stretch < 0) {
    t.limited++;
    return holds;
  }
  const pointer = row.pointer;
  return {
    ...holds,
    holds: (again, read) => {
      const track = irAt(layerOfDoc(read, row.id) as Layer, pointer) as { keys?: Keyframe<unknown>[] } | undefined;
      const keys = track?.keys ?? [];
      const wrong = keys.slice(0, -1).map((k, i) => [i, k.hold === true, k.ae?.interpOut === 'HOLD'] as const).filter(([, hold, out]) => hold !== out);
      return wrong.length === 0 ? built(again, read) : `hold reads ${JSON.stringify(wrong.map(([i, hold]) => [i, hold]))} against the out sides AE holds`;
    },
  };
}

function* keyMoves(leaf: RawProperty, e: RawProperty, c: LeafContext, t: Tally): Generator<Move> {
  const keys = leaf.keys as Keyframe<unknown>[];
  const eKeys = (e.keys ?? []) as Keyframe<unknown>[];
  const text = leaf.type === 'TextDocument';
  const { rows, extra: holds, literal, stretch } = c;
  for (const [k, key] of keys.entries()) {
    const ae = key.ae as AeKeyData;
    const ek = eKeys[k];
    if (ae?.roving === true) t.limited++; // AE gives a roving key its time (6.5 step 8)
    else yield* numberMoves('key t', rows, key as unknown as Record<string, unknown>, 't', '', () => pastTime(stretch), () => timeNoise(stretch), holds, ek?.t);
    if (text) yield* textMoves('key', rows, key.v as Record<string, unknown>, holds, c.depth.stays);
    else if (leaf.type === 'Shape') yield* pathMoves('key v', rows, key.v as Record<string, unknown>, ek?.v as Record<string, unknown>, leaf.mn, holds);
    else yield* colorless(numberMoves('key v', rows, key as unknown as Record<string, unknown>, 'v', leaf.mn, pastFloat, relFloat, holds, ek?.v), leaf, c.depth);
    if (!ae) continue;
    if (text) continue; // a text key holds and takes no other (p04)
    for (const side of ['interpIn', 'interpOut'] as const) yield fieldMove('key interp', rows, ae as unknown as Record<string, unknown>, side, ae[side] === 'BEZIER' ? 'LINEAR' : 'BEZIER', holds);
    // a hold on a key with one after it, which the IR says as `hold` (D-hold-flag-dropped); a hold already there goes LINEAR
    if (k < keys.length - 1) yield fieldMove('key interp HOLD', rows, ae as unknown as Record<string, unknown>, 'interpOut', ae.interpOut === 'HOLD' ? 'LINEAR' : 'HOLD', heldInIr(holds, rows[0] as Row, stretch, t));
    for (const flag of ['temporalContinuous', 'temporalAutoBezier', 'spatialContinuous', 'spatialAutoBezier'] as const) {
      if (ae[flag] === undefined) continue; // AE has no such flag on this family
      yield fieldMove('key flag', rows, ae as unknown as Record<string, unknown>, flag, ae[flag] !== true, holds);
    }
    if (ae.spatialContinuous !== undefined && k > 0 && k < keys.length - 1) yield fieldMove('key roving', rows, ae as unknown as Record<string, unknown>, 'roving', ae.roving !== true, holds);
    for (const side of ['In', 'Out'] as const) {
      const interp = side === 'In' ? ae.interpIn : ae.interpOut;
      const list = side === 'In' ? ae.easeIn : ae.easeOut;
      const outer = side === 'In' ? k === 0 : k === keys.length - 1;
      if (interp !== 'BEZIER' || ae.roving === true) {
        t.limited += list.length * 2; // a side that is not BEZIER reads a chord AE works out (P3-5)
        continue;
      }
      const derived = ae.temporalAutoBezier === true;
      for (const ease of list as { speed: number; influence: number }[]) {
        const o = ease as unknown as Record<string, unknown>;
        const held = derived ? holds : literal;
        // literal: AE keeps what was written, so a bit is a move (L-1, L-20). Past the end a side reads speed 0 (p19), and influence alone is left
        if (!outer) yield fieldMove(derived ? 'key speed derived' : 'key speed literal', rows, o, 'speed', ease.speed + (derived ? MEASURED.chord * PAST * Math.max(1, Math.abs(ease.speed)) : Math.max(Math.abs(ease.speed) * 1e-9, 1e-9)), held);
        const by = derived ? MEASURED.chord * PAST * Math.max(1, ease.influence) : 1e-9 * Math.max(1, ease.influence);
        yield fieldMove(derived ? 'key influence derived' : 'key influence literal', rows, o, 'influence', ease.influence < 50 ? ease.influence + by : ease.influence - by, held);
      }
    }
    for (const f of ['tanIn', 'tanOut'] as const) if (ae[f] !== undefined) yield* numberMoves('key tangent', rows, ae as unknown as Record<string, unknown>, f, '', pastFloat, relFloat, holds);
  }
}

/** A color's fourth element reads 1 on every color AE holds, and no panel moves it. A Z has its row and no field. */
function* colorless(moves: Generator<Move>, leaf: RawProperty, depth: Partial<Move>): Generator<Move> {
  let n = 0;
  for (const m of moves) {
    const at_ = n++;
    if (leaf.type === 'Color' && at_ % 4 === 3) continue;
    yield isDepth(leaf, at_) ? lost(m, 'key Z', depth) : m;
  }
}

/** A move the IR has no field for: nothing to hold through a build, and a row to give, with its value in extra. */
function lost(m: Move, kind: string, depth: Partial<Move>): Move {
  const { holds: _holds, ...rest } = m;
  return { ...rest, ...depth, kind, notTyped: true };
}

/** Z: AE reports it, and no IR field holds it. */
function isDepth(leaf: RawProperty, i: number): boolean {
  return (leaf.type === 'ThreeD' || leaf.type === 'ThreeDSpatial') && i === 2;
}

/** Two keys on what stood static, in AE's order: on a negative stretch its list runs against the comp (p43). */
function keyedVersion(leaf: RawProperty, fps: number, stretch: number): Keyframe<unknown>[] {
  const v = leaf.value;
  const moved = Array.isArray(v) ? (v as number[]).map((x, i) => (i === 0 ? stepped(x, 0.25, leaf.mn) : x)) : stepped(v as number, 1, leaf.mn);
  const arity = Math.max(1, lookup(leaf.mn)?.arity ?? 1);
  const ease = Array.from({ length: arity }, () => ({ speed: 0, influence: 16.666 }));
  const ae: AeKeyData = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease, easeOut: ease };
  const keys = [{ t: 0, v, ae: structuredClone(ae) }, { t: 10 / fps, v: moved, ae: structuredClone(ae) }];
  return stretch < 0 ? keys.reverse() : keys;
}

/** The next value of a popup or a switch within what its row allows: the values of a choice are all there is to move it to. */
function nextChoice(leaf: RawProperty): number {
  const range = lookup(leaf.mn)?.range ?? null;
  const [lo, hi] = [(range?.[0] as number | null | undefined) ?? 0, (range?.[1] as number | null | undefined) ?? 2];
  const v = leaf.value as number;
  return v < hi ? v + 1 : Math.max(lo, v - 1);
}

interface LayerMoves {
  id: string;
  token: string;
  layer: Layer;
  stretch: number;
  fps: number;
  tallies: Tallies;
}

function* leafMoves(c: LayerMoves, leaf: RawProperty, e: RawProperty, path: string[]): Generator<Move> {
  const { id, token, layer, tallies, fps, stretch } = c;
  const pointer = pointerOf(path);
  // a raw effect's param names its own matchName, and the IR holds it by that name
  const fx = path[0] === 'ADBE Effect Parade' ? layer.effects[Number(/:(\d+)$/.exec(path[1] ?? '')?.[1] ?? 0) - 1] : undefined;
  const rawParam = fx?.kind === 'raw' ? fx.params.find((p) => p.matchName === path[2]) : undefined;
  const held = pointer === null ? rawParam?.value : irAt(layer, pointer);
  const row: Row = { id, path, ...(pointer !== null ? { pointer } : {}) };
  const rows = [row];
  const typed = held !== undefined;
  const anchorOfText = layer.kind === 'text' && pointer === '/transform/anchor'; // importer-owned, and a build works it out (TEXT_ANCHOR_LOCKED)
  const placed = anchorOfText && (layer as { place?: unknown }).place !== undefined; // a box a build places: its anchor is the place's, and a human's stands in AE alone
  const plain = anchorOfText || (held !== undefined && !(held !== null && typeof held === 'object' && !Array.isArray(held) && ('k' in held || 'keys' in held)));
  const base = structuredClone(leaf);
  const sides = (ease?: number): LeafSides => ({ moved: leaf, base, expected: e, ...(ease !== undefined ? { ease } : {}) });
  const masked = pointer?.startsWith('/masks/') === true;
  const holds = typed ? (masked ? all(holdsLeaf(token, path, () => sides(), stretch), underived(id)) : holdsLeaf(token, path, () => sides(), stretch)) : undefined;
  const stays = staysIn(id, () => leaf, fps, path);
  const hold: Partial<Move> = holds !== undefined ? { holds } : { notTyped: true, stays };
  const keyedHold: Partial<Move> = typed ? { holds: holdsTrack(holds, id, pointer) as NonNullable<Move['holds']> } : { notTyped: true, stays };
  const literal: Partial<Move> = typed ? { holds: holdsTrack(masked ? all(holdsLeaf(token, path, () => sides(1e-11), stretch), underived(id)) : holdsLeaf(token, path, () => sides(1e-11), stretch), id, pointer) as NonNullable<Move['holds']> } : { notTyped: true, stays };
  const keyable = lookup(leaf.mn)?.keyable === true;
  // an expression, on every leaf that takes one
  if (leaf.type !== 'Shape' && keyable && leaf.type !== 'LayerIndex' && leaf.type !== 'MaskIndex') {
    const fieldless = !typed || plain;
    // the document holds an expression on Source Text, and no build writes one (EXPRESSION_DROPPED)
    const inDoc: NonNullable<Move['holds']> = (_again, read) => ((irAt(layerOfDoc(read, id) as Layer, pointer as string) as { expression?: string }).expression === leaf.expression ? null : 'the document holds no such expression');
    const said: Partial<Move> = fieldless ? { notTyped: true, stays } : leaf.type === 'TextDocument' ? { holds: inDoc } : hold;
    if (leaf.expression === undefined) yield fieldMove('expression added', rows, leaf as unknown as Record<string, unknown>, 'expression', 'value + 1', said);
    else {
      yield fieldMove('expression edited', rows, leaf as unknown as Record<string, unknown>, 'expression', `${leaf.expression} + 1`, said);
      yield fieldMove('expression removed', rows, leaf as unknown as Record<string, unknown>, 'expression', undefined, said);
      yield* offMoves(c, leaf, e, path, row);
    }
  }
  // a member no field holds (auto leading) and an expression, on one text at once: the row and extra for the one, and the document takes the expression all the same
  if (leaf.type === 'TextDocument' && keyable) {
    const doc = (leaf.value ?? leaf.keys?.[0]?.v) as { ae?: Record<string, unknown> } | undefined;
    if (doc?.ae !== undefined && doc.ae['autoLeading'] !== true) {
      const ae = doc.ae;
      const had = leaf.expression;
      const leading = 'autoLeading' in ae ? ae['autoLeading'] : undefined;
      const text = 'text.sourceText + "?"';
      const keeps: NonNullable<Move['stays']> = (read) => stays(read) ?? (((irAt(layerOfDoc(read, id) as Layer, '/doc') as { expression?: string }).expression === text) ? null : `the document's expression reads ${JSON.stringify((irAt(layerOfDoc(read, id) as Layer, '/doc') as { expression?: string }).expression)}`);
      yield {
        kind: `${leaf.keys !== undefined ? 'key' : 'static'} auto leading and expression`,
        rows: [{ ...row, kind: 'untyped' }, { ...row, kind: leaf.keys !== undefined ? 'keys' : 'leaf' }],
        notTyped: true,
        stays: keeps,
        apply: () => {
          ae['autoLeading'] = true;
          leaf.expression = text;
        },
        undo: () => {
          if (leading === undefined) delete ae['autoLeading'];
          else ae['autoLeading'] = leading;
          if (had === undefined) delete leaf.expression;
          else leaf.expression = had;
        },
      };
    }
  }
  // a build parks one key on a static remap (AEB.writeTimeRemap): its value is the document's, and moved anywhere else it is a human's key
  if (leaf.keys !== undefined && e.keys === undefined && leaf.mn === 'ADBE Time Remapping') {
    const key = leaf.keys[0] as Keyframe<unknown>;
    yield* numberMoves('static remap', rows, key as unknown as Record<string, unknown>, 'v', leaf.mn, pastFloat, relFloat, hold);
    yield fieldMove('parked key moved', [{ ...row, kind: 'keys' }], key as unknown as Record<string, unknown>, 't', key.t + pastTime(stretch), keyedHold);
    // a parked key is LINEAR both ways with no flag (AEB.writeTimeRemap): any other shape of it, on either side, is a human's key
    const ae = key.ae as unknown as Record<string, unknown> | undefined;
    if (ae !== undefined) {
      for (const side of ['interpIn', 'interpOut']) for (const to of ['HOLD', 'BEZIER']) yield fieldMove('parked key interp', [{ ...row, kind: 'keys' }], ae, side, to, keyedHold);
      for (const flag of ['temporalContinuous', 'temporalAutoBezier']) yield fieldMove('parked key flag', [{ ...row, kind: 'keys' }], ae, flag, true, keyedHold);
    }
    return;
  }
  if (leaf.keys !== undefined) {
    const t = tallyOf(tallies, 'key t');
    yield* keyMoves(leaf, e, { rows, extra: keyedHold, literal, depth: { stays }, stretch }, t);
    if (leaf.type === 'Shape') yield* vertexMoves('key v', rows, leaf.keys.map((k) => k.v as Record<string, unknown>), keyedHold);
    if (e.keys !== undefined && keyable && leaf.keys.length > 0 && leaf.type !== 'TextDocument') {
      // keyed made static: the keys go and the first value stands, as AE leaves it
      const was = leaf.keys;
      const value = (was[0] as Keyframe<unknown>).v;
      yield {
        kind: 'keyed to static',
        rows,
        apply: () => {
          delete leaf.keys;
          leaf.value = value;
        },
        undo: () => {
          leaf.keys = was;
          delete leaf.value;
        },
        ...hold,
      };
    }
    return;
  }
  if (keyable && !isIndexType(leaf) && leaf.type !== 'TextDocument' && leaf.value !== undefined && !(leaf.type === 'Shape')) {
    const was = leaf.value;
    const keys = keyedVersion(leaf, fps, stretch);
    yield {
      kind: 'static to keyed',
      rows,
      ...(typed && !plain ? { holds: holdsTrack(holds, id, pointer) as NonNullable<Move['holds']> } : { notTyped: true, stays }),
      apply: () => {
        delete leaf.value;
        leaf.keys = keys;
      },
      undo: () => {
        delete leaf.keys;
        leaf.value = was;
      },
    };
  }
  if (leaf.type === 'Shape') {
    yield* pathMoves('static', rows, leaf.value as Record<string, unknown>, e.value as Record<string, unknown>, leaf.mn, hold);
    yield* vertexMoves('static', rows, [leaf.value as Record<string, unknown>], hold);
  }
  else if (leaf.type === 'TextDocument') yield* textMoves('static', rows, leaf.value as Record<string, unknown>, hold, stays);
  else if (leaf.type === 'LayerIndex' || leaf.type === 'MaskIndex') tallyOf(tallies, 'index leaf').limited++; // a reference, moved with the stack
  else if (leaf.value !== undefined) {
    const list = Array.isArray(leaf.value);
    const moves = numberMoves('static', rows, leaf as unknown as Record<string, unknown>, 'value', leaf.mn, pastFloat, relFloat, hold, e.value);
    let i = 0;
    for (const m of moves) {
      const n = i++;
      if (leaf.type === 'Color' && n === 3) continue; // no panel moves a color's fourth element
      if (list && isDepth(leaf, n)) yield lost(m, 'static Z', { stays });
      else if (!typed) yield lost(m, 'static not typed', { stays });
      else if (leaf.mn === 'ADBE Text Range Units') tallyOf(tallies, 'selector units').limited++; // Units swaps which triple AE lists (p17), which one leaf cannot say
      else if (leaf.mn === 'ADBE Vector Blend Mode') yield fieldMove('static blend', rows, leaf as unknown as Record<string, unknown>, 'value', leaf.value === 3 ? 4 : 3, hold); // DARKEN or MULTIPLY: the integers enums.json lists, and 1 is NORMAL, which no build writes
      else if (plain && Number.isInteger(leaf.value)) yield fieldMove('static choice', rows, leaf as unknown as Record<string, unknown>, 'value', nextChoice(leaf), anchorOfText ? { notTyped: true, stays } : hold); // a popup or a checkbox: its steps are all there is
      else if (placed && holds !== undefined) yield { ...m, kind: 'static plain, box anchor', holds: placedOrHeld(holds, id, pointer as string) };
      else yield plain ? { ...m, kind: 'static plain' } : m;
    }
  }
}

/**
 * A text's anchor, which a build works out from where it places a box (`place`): a human's anchor on such a box stands in AE alone, so the second read leaves it in notHeld, and that row
 * is what keeps it from an op (NOT_HELD "static plain: /transform/anchor"). Where the build holds the move there is no row, and where it does not there is one: either way exactly one.
 */
function placedOrHeld(holds: NonNullable<Move['holds']>, id: string, pointer: string): NonNullable<Move['holds']> {
  return (again, read) => {
    const built = holds(again, read);
    const source = read.doc.meta.source;
    const kept = (source.kind === 'ae' ? (source.notHeld ?? []) : []).some((r) => r.id === id && r.pointer === pointer);
    if (built === null) return kept ? 'the build holds the move, and a notHeld row locks it all the same' : null;
    return kept ? null : `${built}, and no notHeld row keeps it from an op`;
  };
}

const isIndexType = (l: RawProperty): boolean => l.type === 'LayerIndex' || l.type === 'MaskIndex' || l.type === 'NoValue' || l.type === 'Custom';

/**
 * An expression switched off, as the exporter sends it: `expressionOff` holds the text and `expression` is gone (runtime/src/export/30-props.jsx writes one or the other). The document
 * keeps the text, with the row; and a value or a key moved beside it is held through a build, which writes the expression on (P3-29).
 */
function* offMoves(c: LayerMoves, leaf: RawProperty, e: RawProperty, path: string[], row: Row): Generator<Move> {
  const { id, token, layer, fps, stretch } = c;
  const text = leaf.expression as string;
  const pointer = pointerOf(path);
  const keeps: NonNullable<Move['stays']> = (read) => {
    const inExtra = staysIn(id, () => leaf, fps, path)(read);
    if (inExtra !== null) return inExtra;
    if (pointer === null) return null;
    const held = (irAt(layerOfDoc(read, id) as Layer, pointer) as { expression?: string } | undefined)?.expression;
    return held === text ? null : `the document's expression reads ${JSON.stringify(held)} against ${JSON.stringify(text)}`;
  };
  const off = (also: () => () => void): Pick<Move, 'apply' | 'undo'> => {
    let back: () => void = () => undefined;
    return {
      apply: () => {
        leaf.expressionOff = text;
        delete leaf.expression;
        back = also();
      },
      undo: () => {
        back();
        delete leaf.expressionOff;
        leaf.expression = text;
      },
    };
  };
  yield { kind: 'expression off', rows: [row], notTyped: true, stays: keeps, ...off(() => () => undefined) };
  const typed = pointer !== null && irAt(layer, pointer) !== undefined;
  // what the build writes: the expression on, and the value moved
  const on = (): RawProperty => {
    const { expressionOff: _off, ...rest } = structuredClone(leaf);
    return { ...rest, expression: text };
  };
  const base = structuredClone(leaf);
  const step = (o: Record<string | number, unknown>, k: string | number): (() => void) | null => {
    const v = o[k];
    const at = Array.isArray(v) ? 0 : null;
    const was = at === null ? v : (v as number[])[0];
    if (typeof was !== 'number') return null;
    const moved = stepped(was, pastFloat(was), leaf.mn);
    if (at === null) o[k] = moved;
    else (v as number[])[0] = moved;
    return () => {
      if (at === null) o[k] = was;
      else (o[k] as number[])[0] = was;
    };
  };
  if (leaf.keys === undefined && leaf.value !== undefined && (typeof leaf.value === 'number' || (Array.isArray(leaf.value) && typeof leaf.value[0] === 'number'))) {
    yield {
      kind: 'expression off, value moved',
      rows: [{ ...row, kind: 'untyped' }, { ...row, kind: 'leaf' }],
      notTyped: true,
      stays: keeps,
      ...(typed ? { holds: holdsLeaf(token, path, () => ({ moved: on(), base, expected: e }), stretch) as NonNullable<Move['holds']> } : {}),
      ...off(() => step(leaf as unknown as Record<string, unknown>, 'value') ?? (() => undefined)),
    };
  }
  const first = leaf.keys?.[0];
  if (first !== undefined && (typeof first.v === 'number' || (Array.isArray(first.v) && typeof first.v[0] === 'number'))) {
    yield {
      kind: 'expression off, key moved',
      rows: [{ ...row, kind: 'untyped' }, { ...row, kind: 'keys' }],
      notTyped: true,
      stays: keeps,
      ...(typed ? { holds: holdsTrack(holdsLeaf(token, path, () => ({ moved: on(), base, expected: e }), stretch), id, pointer) as NonNullable<Move['holds']> } : {}),
      ...off(() => step(first as unknown as Record<string, unknown>, 'v') ?? (() => undefined)),
    };
  }
}

/** What the ancestor holds at a plain pointer, styles by kind, as the IR keeps them. */
function irAt(layer: Layer, pointer: string): unknown {
  let cur: unknown = layer;
  for (const seg of pointer.split('/').slice(1)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = Array.isArray(cur) && !/^\d+$/.test(seg) ? cur.find((x) => (x as { kind?: unknown }).kind === seg) : (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

/** A group's pointer, from the pointer typed-map gives a leaf inside it: as many indexed places as the group's path holds. null where nothing in it is typed. */
function groupPointerOf(g: PropertyGroup, path: readonly string[]): string | null {
  const depth = path.filter((seg) => /:\d+$/.test(seg)).length;
  if (depth === 0) return null;
  for (const { node, path: inner } of walked(g, [...path])) {
    if (isGroup(node)) continue;
    const pointer = pointerOf(inner);
    if (pointer === null) continue;
    const out: string[] = [];
    let seen = 0;
    for (const seg of pointer.split('/').slice(1)) {
      out.push(seg);
      if (/^\d+$/.test(seg) && ++seen === depth) return `/${out.join('/')}`;
    }
  }
  return null;
}

/** The first number of an item a copy can move, and its key form: what tells two like items apart. */
function firstNumber(g: PropertyGroup): RawProperty | undefined {
  for (const { node } of walked(g)) if (!isGroup(node) && typeof node.value === 'number' && lookup(node.mn)?.keyable === true) return node;
  return undefined;
}

/** An item a human added beside one of a build, in every form a list of like items can take (another name, the same name or none, keyed, and the same with its keys alone moved), each of which must take nothing from what it stands by (P3-29, P3-42). */
function humanCopies(child: PropertyGroup, unnamed: boolean, fps: number, stretch: number): { kind: string; copy: PropertyGroup }[] {
  const moved = (): PropertyGroup => {
    const copy = structuredClone(child);
    const bump = (v: unknown): unknown => (typeof v === 'number' ? v + 7 : Array.isArray(v) ? v.map((x, i) => (i === 0 ? bump(x) : x)) : v);
    for (const { node: n } of walked(copy)) {
      if (isGroup(n) || n.type === 'LayerIndex' || n.type === 'MaskIndex') continue;
      if (n.value !== undefined) n.value = bump(n.value);
      for (const k of n.keys ?? []) k.v = bump(k.v);
    }
    return copy;
  };
  const named = moved();
  named.name = 'A human copy';
  const same = moved();
  const keyed = moved();
  keyed.name = 'A keyed human copy';
  const leaf = firstNumber(keyed);
  if (leaf !== undefined) {
    const ease = { speed: 0, influence: 16.666 };
    leaf.keys = [0, 0.25].map((t, i) => ({ t, v: (leaf.value as number) + i, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [ease], easeOut: [ease] } }));
    delete leaf.value;
  }
  const out = [{ kind: 'insert', copy: named }, { kind: unnamed ? 'insert unnamed' : 'insert same name', copy: same }, { kind: 'insert keyed', copy: keyed }];
  // the same name, or none, and only its keys moved: what tells the two apart is what keyed leaves hold, so a pairing that reads keys by their count alone takes the copy (sabotage o-distance-keys)
  const keysOnly = structuredClone(child);
  let keyedLeaves = 0;
  for (const { node: n } of walked(keysOnly)) {
    if (isGroup(n) || n.keys === undefined || n.type === 'LayerIndex' || n.type === 'MaskIndex') continue;
    const bump = (v: unknown): unknown => (typeof v === 'number' ? v + 7 : Array.isArray(v) && typeof v[0] === 'number' ? v.map((x, i) => (i === 0 ? (x as number) + 7 : x)) : v);
    const before = JSON.stringify(n.keys);
    for (const k of n.keys) k.v = bump(k.v);
    if (JSON.stringify(n.keys) !== before) keyedLeaves++;
  }
  if (keyedLeaves > 0) out.push({ kind: `${unnamed ? 'insert unnamed' : 'insert same name'}, its keys alone moved`, copy: keysOnly });
  // the same name, or none, and one thing of a key or an expression its own: every one of these is a row the compare gives, so a pairing that reads less takes the copy for the build's
  const base = unnamed ? 'insert unnamed' : 'insert same name';
  const one = (how: string, edit: (leaf: RawProperty) => boolean, keyed: boolean): void => {
    const copy = structuredClone(child);
    const leaf = [...walked(copy)].map(({ node }) => node).find((n): n is RawProperty => !isGroup(n) && n.type !== 'LayerIndex' && n.type !== 'MaskIndex' && n.type !== 'NoValue' && n.type !== 'Custom' && n.type !== 'TextDocument' && lookup(n.mn)?.keyable === true && (keyed ? (n.keys?.length ?? 0) > 0 : n.value !== undefined && n.expression === undefined));
    if (leaf !== undefined && edit(leaf)) out.push({ kind: `${base}, ${how}`, copy });
  };
  one('one key more', (leaf) => {
    const keys = leaf.keys as Keyframe<unknown>[];
    const last = structuredClone(keys.at(-1) as Keyframe<unknown>);
    const bump = (v: unknown): unknown => (typeof v === 'number' ? v + 7 : Array.isArray(v) && typeof v[0] === 'number' ? v.map((x, i) => (i === 0 ? (x as number) + 7 : x)) : v);
    keys.push({ ...last, t: last.t + 10 / fps, v: bump(last.v) });
    return true;
  }, true);
  one('one key fewer', (leaf) => {
    const keys = leaf.keys as Keyframe<unknown>[];
    if (keys.length < 2) return false;
    keys.pop();
    return true;
  }, true);
  one('a key\'s time', (leaf) => {
    const keys = leaf.keys as Keyframe<unknown>[];
    const k = keys.findIndex((x, i) => (x.ae as AeKeyData | undefined)?.roving !== true && i === keys.length - 1);
    if (k < 0) return false;
    (keys[k] as Keyframe<unknown>).t += pastTime(stretch);
    return true;
  }, true);
  one('an ease', (leaf) => {
    const key = (leaf.keys as Keyframe<unknown>[]).find((x) => (x.ae as AeKeyData | undefined)?.roving !== true && ((x.ae as AeKeyData | undefined)?.interpIn === 'BEZIER' || (x.ae as AeKeyData | undefined)?.interpOut === 'BEZIER'));
    const ae = key?.ae as AeKeyData | undefined;
    if (ae === undefined) return false;
    const ease = (ae.interpIn === 'BEZIER' ? ae.easeIn : ae.easeOut)[0] as { influence: number } | undefined;
    if (ease === undefined) return false;
    ease.influence = ease.influence < 50 ? ease.influence + 10 : ease.influence - 10;
    return true;
  }, true);
  one('an interpolation', (leaf) => {
    const ae = (leaf.keys as Keyframe<unknown>[])[0]?.ae as AeKeyData | undefined;
    if (ae === undefined) return false;
    ae.interpOut = ae.interpOut === 'BEZIER' ? 'LINEAR' : 'BEZIER';
    return true;
  }, true);
  one('an expression on its keys', (leaf) => {
    leaf.expression = leaf.expression === undefined ? 'value + 1' : `${leaf.expression} + 1`;
    return true;
  }, true);
  one('an expression on a static leaf', (leaf) => {
    leaf.expression = 'value + 1';
    return true;
  }, false);
  return out;
}

/** The list an indexed parent's children are in, by the pointer typed-map gives a leaf of a child. */
function* structureMoves(c: LayerMoves, a: ExportLayer, was: ExportLayer, expected: ExportLayer): Generator<Move> {
  const { token, id } = c;
  const whole = holdsLayer(token, a, was, expected);
  for (const { node, path } of walked(a.props)) {
    if (!isGroup(node) || lookup(node.mn)?.indexed !== true) continue;
    const group = node;
    const kids = group.children;
    if (kids.some((k) => k.mn === 'ADBE Marker')) continue;
    const eGroup = at(expected.props, path);
    // two items that read the same but for the name AE numbers: nothing says which of them a delete took, and a swap of them changes nothing
    const twin = (x: PropertyGroup | RawProperty | undefined, y: PropertyGroup | RawProperty | undefined): boolean => x !== undefined && y !== undefined && isGroup(x) && isGroup(y) && x.mn === y.mn && JSON.stringify({ ...x, name: 0 }) === JSON.stringify({ ...y, name: 0 }) && (eGroup === undefined || !isGroup(eGroup) || (eGroup.children[kids.indexOf(x)] as PropertyGroup | undefined)?.name === undefined);
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i] as PropertyGroup;
      if (!isGroup(child)) continue;
      const wasKids = [...kids];
      let gone = i;
      while (twin(kids[gone + 1], child)) gone++;
      const name = `${child.mn}:${i + 1}`, goneName = `${child.mn}:${gone + 1}`;
      const pointer = groupPointerOf(child, [...path, name]);
      yield {
        kind: `delete ${group.mn}`,
        rows: [{ id, path: [...path, goneName], kind: 'item-removed', ...(pointer !== null ? { pointer: gone === i ? pointer : (groupPointerOf(kids[gone] as PropertyGroup, [...path, goneName]) as string) } : {}) }],
        apply: () => void kids.splice(i, 1),
        undo: () => void kids.splice(0, kids.length, ...wasKids),
        holds: (again, read) => {
          const l = layerIn(again, token);
          const g = l === undefined ? undefined : (at(l.props, path) as PropertyGroup | undefined);
          const left = wasKids.length - 1;
          if ((g?.children.length ?? 0) !== left) return `the build holds ${g?.children.length ?? 0} of ${left}`;
          if (group.mn === 'ADBE Mask Parade') {
            const why = underived(id)(again, read);
            if (why !== null) return why;
          }
          return whole(again, read); // and it is the rest that stands, leaf by leaf, not any n of them
        },
      };
      const eChild = eGroup !== undefined && isGroup(eGroup) ? eGroup.children[i] : undefined;
      const unnamed = eChild !== undefined && (eChild as PropertyGroup).name === undefined;
      for (const { kind, copy } of humanCopies(child, unnamed, c.fps, c.stretch)) {
        yield {
          kind: `${kind} ${group.mn}`,
          rows: [{ id, path: [...path, name], kind: 'item-added' }],
          apply: () => void kids.splice(i, 0, copy),
          undo: () => void kids.splice(0, kids.length, ...wasKids),
          holds: (_again, read) => (inExtraAt(layerOfDoc(read, id), [...path, name]).some((g) => isGroup(g) && g.mn === copy.mn && g.name === copy.name) ? null : `the new item is not in extra at ${[...path, name].join('/')}`),
        };
      }
    }
    if (kids.length >= 2 && isGroup(kids[0] as PropertyGroup) && isGroup(kids[1] as PropertyGroup)) {
      const wasKids = [...kids];
      yield {
        kind: `reorder ${group.mn}`,
        rows: twin(kids[0], kids[1]) ? [] : [{ id, path, kind: 'stack' }],
        apply: () => {
          kids[0] = wasKids[1] as PropertyGroup;
          kids[1] = wasKids[0] as PropertyGroup;
        },
        undo: () => void kids.splice(0, kids.length, ...wasKids),
        holds: (again, read) => {
          const k = (at(layerIn(again, token)?.props as PropertyGroup, path) as PropertyGroup | undefined)?.children.map((x) => x.mn);
          if (JSON.stringify(k) !== JSON.stringify(kids.map((x) => x.mn))) return `the build's order reads ${JSON.stringify(k)}`;
          return group.mn === 'ADBE Mask Parade' && !twin(kids[0], kids[1]) ? underived(id)(again, read) : null;
        },
      };
    }
  }
}

function holdsFlags(token: string, live: ExportLayer, was: ExportLayer, expected: ExportLayer): NonNullable<Move['holds']> {
  return (again) => {
    const l = layerIn(again, token);
    return l === undefined ? 'the layer is gone from the build' : heldBy(l.flags, live.flags, was.flags, expected.flags, 1e-5);
  };
}

function* flagMoves(c: LayerMoves, a: ExportLayer, was: ExportLayer, e: ExportLayer, flat: boolean, others: string[], matteSource: boolean, matteFree: string | undefined): Generator<Move> {
  const { id, tallies } = c;
  const f = a.flags as unknown as Record<string, unknown>;
  const holds = holdsFlags(c.token, a, was, e);
  const flag = (kind: string, name: string, pointer: string, past: unknown, extra: Partial<Move> = { holds }): Move => fieldMove(`flag ${kind}`, [{ id, pointer }], f, name, past, extra);
  for (const n of ['shy', 'guide', 'locked', 'solo', 'motionBlur'] as const) yield flag(n, n, `/ae/${n}`, !f[n]);
  // AE switches a matte source's video off, so what a human switched on stands in AE and in no build (the second read's row)
  yield matteSource ? flag('enabled of a matte source', 'enabled', '/ae/enabled', !f['enabled'], {}) : flag('enabled', 'enabled', '/ae/enabled', !f['enabled']);
  yield flag('label', 'label', '/ae/label', ((f['label'] as number) + 1) % 16);
  yield flag('blend', 'blend', '/blend', f['blend'] === 'NORMAL' ? 'MULTIPLY' : 'NORMAL');
  if (flat) tallyOf(tallies, 'flag collapse').limited++; // reads true on every shape and text layer whatever a build wrote (P3-5)
  else yield flag('collapse', 'collapse', '/ae/collapse', !f['collapse']);
  const other = others.find((t) => t !== a.identity.token && t !== a.flags.parent);
  if (other !== undefined) yield flag('parent', 'parent', '/parent', other);
  const matte = a.flags.matte;
  if (matte !== null) {
    for (const type of ['ALPHA', 'ALPHA_INVERTED', 'LUMA', 'LUMA_INVERTED']) if (type !== matte.type) yield flag(`matte type ${type}`, 'matte', '/matte', { source: matte.source, type });
    yield flag('matte off', 'matte', '/matte', null);
  } else if (matteFree !== undefined && !matteSource) yield flag('matte added', 'matte', '/matte', { source: matteFree, type: 'ALPHA' });
  const stretch = a.flags.stretch;
  const time = (n: 'inPoint' | 'outPoint'): Generator<Move> => numberMoves(`flag ${n}`, [{ id, pointer: `/${n}` }], f, n, '', () => pastTime(stretch), () => timeNoise(stretch), { holds }, e.flags[n]);
  yield* time('inPoint');
  yield* time('outPoint');
}

/** A slide, as AE does it: keys, markers and the in and out points go with the layer (p17). */
function shifted(a: ExportLayer, d: number): () => void {
  const f = a.flags;
  const back = timesOf(a);
  f.startTime += d;
  f.inPoint += d;
  f.outPoint += d;
  for (const { node } of walked(a.props)) if (!isGroup(node)) for (const k of node.keys ?? []) k.t += d;
  for (const m of markerLeaf(a)) m.t += d;
  return back;
}

const markerLeaf = (a: ExportLayer): ExportMarker[] => ((a.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty | undefined)?.value ?? []) as ExportMarker[];

/** Every time of a layer, kept where it stands: the tree's nodes are what a gradient stream is joined to, so a move puts these back and never swaps the tree. */
function timesOf(a: ExportLayer): () => void {
  const flags = { ...a.flags };
  const keys: [Keyframe<unknown>, number][] = [];
  for (const { node } of walked(a.props)) if (!isGroup(node)) for (const k of node.keys ?? []) keys.push([k, k.t]);
  const list = markerLeaf(a);
  const marks = list.map((m) => [m, m.t] as const);
  const order = [...list];
  return () => {
    Object.assign(a.flags, flags);
    for (const [k, t] of keys) k.t = t;
    for (const [m, t] of marks) m.t = t;
    list.splice(0, list.length, ...order);
  };
}

/** A stretch or a reversal, as AE holds it (p43): the key list stays in layer time, so a reversal leaves it running the other way, and a stored speed stays as it was. Time-Reverse Layer keeps the layer where it stands. */
function stretched(a: ExportLayer, to: number): () => void {
  const f = a.flags;
  const back = timesOf(a);
  const r = to / f.stretch;
  const start = f.startTime;
  const pivot = r < 0 ? pivotOf(a) : 0;
  const on = (t: number): number => start + pivot + (t - start) * r;
  const [i, o] = [on(f.inPoint), on(f.outPoint)];
  f.startTime = start + pivot;
  f.inPoint = Math.min(i, o);
  f.outPoint = Math.max(i, o);
  f.stretch = to;
  for (const { node } of walked(a.props)) if (!isGroup(node)) for (const k of node.keys ?? []) k.t = on(k.t);
  const list = markerLeaf(a);
  for (const m of list) m.t = on(m.t);
  if (r < 0) list.reverse();
  return back;
}

/** What Time-Reverse Layer adds to a layer's start: the far end of the layer, which on one already reversed stands at its start. */
const pivotOf = (a: ExportLayer): number => (a.flags.stretch < 0 ? a.flags.inPoint : a.flags.outPoint) - a.flags.startTime;

function* timingMoves(c: LayerMoves, a: ExportLayer, was: ExportLayer, expected: ExportLayer, keyed: boolean): Generator<Move> {
  const { id, token } = c;
  let back: () => void = () => undefined;
  const fresh: NonNullable<Move['holds']> = (_again, read) => noProvenance(layerOfDoc(read, id) as Layer);
  const holds = all(holdsLayer(token, a, was, expected), fresh);
  yield { kind: 'slide', rows: [{ id, pointer: '/startTime' }], apply: () => void (back = shifted(a, 0.5)), undo: () => back(), holds };
  yield { kind: 'stretch', rows: [{ id, pointer: '/stretch' }], apply: () => void (back = stretched(a, a.flags.stretch * 2)), undo: () => back(), holds };
  if (keyed) {
    const start = Math.abs(pivotOf(a)) > pastTime(a.flags.stretch);
    yield { kind: 'reverse', rows: [{ id, pointer: '/stretch' }, ...(start ? [{ id, pointer: '/startTime' }] : [])], apply: () => void (back = stretched(a, -a.flags.stretch)), undo: () => back(), holds };
  }
}

/** Separate Dimensions, both ways, as AE leaves a layer: the flag, and two leaves of one axis each where the one Position stood, which is how the kitchen's separated layer reads on real AE. */
function* separationMoves(c: LayerMoves, a: ExportLayer): Generator<Move> {
  const { id } = c;
  const group = a.props.children.find((x) => x.mn === 'ADBE Transform Group') as PropertyGroup | undefined;
  if (group === undefined) return;
  const kids = group.children;
  const joined = kids.find((x) => x.mn === 'ADBE Position') as RawProperty | undefined;
  const xLeaf = kids.find((x) => x.mn === 'ADBE Position_0') as RawProperty | undefined, yLeaf = kids.find((x) => x.mn === 'ADBE Position_1') as RawProperty | undefined;
  const rows = [{ id, pointer: '/transform/position' }];
  const swap = (out: (PropertyGroup | RawProperty)[], to: (PropertyGroup | RawProperty)[], flag: boolean): Pick<Move, 'apply' | 'undo'> => {
    const was = [...kids];
    const wasFlag = a.flags.dimensionsSeparated;
    return {
      apply: () => {
        kids.splice(0, kids.length, ...kids.flatMap((k) => (k === out[0] ? to : out.includes(k) ? [] : [k])));
        a.flags.dimensionsSeparated = flag;
      },
      undo: () => {
        kids.splice(0, kids.length, ...was);
        a.flags.dimensionsSeparated = wasFlag;
      },
    };
  };
  const inDoc = (want: unknown, flag: boolean): NonNullable<Move['holds']> => (_again, read) => {
    const l = layerOfDoc(read, id) as Layer;
    if ((l.ae.dimensionsSeparated ?? false) !== flag) return `dimensionsSeparated reads ${l.ae.dimensionsSeparated}`;
    return near(l.transform.position, want, 1e-6) ? null : `the position reads ${JSON.stringify(l.transform.position)}`;
  };
  if (joined !== undefined && joined.keys === undefined && joined.expression === undefined && Array.isArray(joined.value) && !a.flags.dimensionsSeparated) {
    const [x, y] = joined.value as number[];
    const axes: RawProperty[] = [{ mn: 'ADBE Position_0', type: 'OneD', value: (x as number) + 3 }, { mn: 'ADBE Position_1', type: 'OneD', value: (y as number) - 2 }];
    yield { kind: 'dimensions separated', rows, ...swap([joined], axes, true), holds: inDoc({ separated: true, x: { k: (x as number) + 3 }, y: { k: (y as number) - 2 } }, true) };
  }
  if (xLeaf !== undefined && yLeaf !== undefined && a.flags.dimensionsSeparated) {
    const at = (leaf: RawProperty): number => (leaf.value ?? leaf.keys?.[0]?.v) as number;
    const one: RawProperty = { mn: 'ADBE Position', type: 'ThreeDSpatial', value: [at(xLeaf) + 3, at(yLeaf) - 2, 0] };
    yield { kind: 'dimensions joined', rows, ...swap([xLeaf, yLeaf], [one], false), holds: inDoc({ k: [at(xLeaf) + 3, at(yLeaf) - 2] }, false) };
  }
}

function* identityMoves(c: LayerMoves, a: ExportLayer, compsToPoint: string[]): Generator<Move> {
  const { id, token } = c;
  const who = a.identity as unknown as Record<string, unknown>;
  // Figma's name stays the one Figma gave: a layer the pipeline renamed keeps what it holds, a Figma layer takes its build name, and a script layer has none
  const figma = c.layer.figmaName ?? (c.layer.origin?.figma !== undefined ? c.layer.name : undefined);
  const named: NonNullable<Move['holds']> = (again, read) => {
    if (layerIn(again, token)?.identity.name !== a.identity.name) return `the name reads ${layerIn(again, token)?.identity.name}`;
    const got = layerOfDoc(read, id)?.figmaName;
    return got === figma ? null : `figmaName reads ${got} against ${figma}`;
  };
  yield fieldMove(c.layer.figmaName !== undefined ? 'identity name, figmaName held' : 'identity name', [{ id, pointer: '/name' }], who, 'name', `${a.identity.name}x`, { holds: named });
  yield fieldMove('identity comment', [{ id, pointer: '/ae/comment' }], who, 'comment', `${a.identity.comment}x`, { holds: (_again, read) => (layerOfDoc(read, id)?.ae.comment === a.identity.comment ? null : `the comment reads ${layerOfDoc(read, id)?.ae.comment}`) });
  // a note typed with white space at a line's ends, which the document holds as typed: only a line a token came out of is trimmed (11.2)
  yield fieldMove('identity comment spaced', [{ id, pointer: '/ae/comment' }], who, 'comment', `  ${a.identity.comment}x\t\r\tsecond `, { holds: (_again, read) => (layerOfDoc(read, id)?.ae.comment === a.identity.comment ? null : `the comment reads ${JSON.stringify(layerOfDoc(read, id)?.ae.comment)}`) });
  const source = a.source;
  if (source === undefined) return;
  const s = source as unknown as Record<string, unknown>;
  const solid = source.kind === 'solid' || source.kind === 'adjustment';
  const bySource: NonNullable<Move['holds']> = (again) => heldBy(layerIn(again, token)?.source, source, source, source, 1e-5);
  const size: Partial<Move> = solid ? { holds: bySource } : { notTyped: true, stays: (read) => (JSON.stringify(layerOfDoc(read, id)?.extra ?? []).includes(`"width":${source.width}`) || JSON.stringify(layerOfDoc(read, id)?.extra ?? []).includes(`"height":${source.height}`) ? null : 'the source is not in extra') };
  const rows = [{ id, pointer: solid ? '/footage' : '/source' }];
  if (source.width !== undefined) yield fieldMove('source', rows, s, 'width', source.width + 1, size);
  if (source.height !== undefined) yield fieldMove('source', rows, s, 'height', source.height + 1, size);
  if (source.color !== undefined) yield fieldMove('source', rows, s, 'color', source.color.map((v, i) => (i === 0 ? (v > 0.5 ? v - 0.1 : v + 0.1) : v)), size);
  const other = compsToPoint.find((x) => x !== source.comp);
  if (source.kind === 'precomp' && other !== undefined) yield fieldMove('precomp source', [{ id, pointer: '/comp' }], s, 'comp', other, { holds: (again) => (layerIn(again, token)?.source?.comp === other ? null : `the build reads ${layerIn(again, token)?.source?.comp}`) });
}

/** Markers: a human's by every field, and what the pipeline wrote by none (P3-18). */
function* markerMoves(list: ExportMarker[], rows: Row[], holds: NonNullable<Move['holds']>, stretch: number): Generator<Move> {
  for (const m of list) {
    const o = m as unknown as Record<string, unknown>;
    if (ownOnFixture(m.comment)) {
      yield fieldMove('own marker', [], o, 't', m.t + 1);
      continue;
    }
    const held = { holds };
    yield fieldMove('human marker comment', rows, o, 'comment', `${m.comment}x`, held);
    yield fieldMove('human marker time', rows, o, 't', m.t + pastTime(stretch), held);
    yield fieldMove('human marker duration', rows, o, 'duration', (m.duration ?? 0) + 1, held);
    yield fieldMove('human marker label', rows, o, 'label', (m.label ?? 0) + 1, held);
    yield fieldMove('human marker protected', rows, o, 'protected', m.protected !== true, held);
    yield fieldMove('human marker params', rows, o, 'params', { ...(m.params ?? {}), a: 'a param' }, held);
  }
  const added: ExportMarker = { t: 0.25, comment: 'a human note', protected: true };
  yield { kind: 'marker added', rows, apply: () => void list.push(added), undo: () => void list.pop(), holds };
  for (const comment of OWN_TYPED) {
    const own: ExportMarker = { t: 0.25, comment };
    yield { kind: 'own marker added', rows: [], apply: () => void list.push(own), undo: () => void list.pop() };
  }
  // a prefix of the pipeline's opens its comment and nowhere else: one a human quotes, or types after a space, and a word that only starts with aeb, are the human's (P3-18)
  for (const comment of [...OWN_TYPED.flatMap((c) => [`client said: ${c}`, ` ${c}`]), 'aeb notes', 'not aeb']) {
    const human: ExportMarker = { t: 0.25, comment };
    yield { kind: 'own marker quoted', rows, apply: () => void list.push(human), undo: () => void list.pop(), holds };
  }
}

function* stopMoves(c: LayerMoves, a: ExportLayer, paints: readonly PaintStops[] | undefined): Generator<Move> {
  if (paints === undefined) return;
  const { id, tallies } = c;
  let ordinal = -1;
  for (const { node, path } of walked(a.props)) {
    if (!isGroup(node) || !/ADBE Vector Graphic - G-(Fill|Stroke)/.test(node.mn)) continue;
    ordinal++;
    const stream = paints.find((p) => p.paint === ordinal);
    const stops = stream?.stops;
    if (!stops) {
      tallyOf(tallies, 'stops').limited++; // a paint with no stream holds the AE default
      continue;
    }
    const group = groupPointerOf(node, path) as string;
    const built = (irAt(c.layer, group) as { stops: PaintStops['stops'] }).stops as NonNullable<PaintStops['stops']>;
    const rows = [{ id, path, pointer: `${group}/stops`, kind: 'stops' }];
    const holds: NonNullable<Move['holds']> = (_again, read) => {
      const paint = irAt(layerOfDoc(read, id) as Layer, group) as { stops?: unknown; preset?: string };
      if (paint.preset !== undefined) return `the preset of the old stops stands: ${paint.preset}`;
      return near(paint.stops, stops, 1e-9) ? null : `the document's stops read ${JSON.stringify(paint.stops)}`;
    };
    const held = { holds };
    const unit = (v: number): number => (v + MEASURED.stops * PAST <= 1 ? MEASURED.stops * PAST : -MEASURED.stops * PAST);
    const noise = (): number => MEASURED.stops;
    // a human who keys the gradient: no script writes Grad Colors, so that is a loss row (11.1), and the first key's stops, which the stream holds, are still read
    const keyed = (stream as PaintStops).keyed;
    const loss: NonNullable<Move['holds']> = (_again, read) => (read.items.some((i) => i.code === 'GRADIENT_ANIM_REJECTED' && i.level === 'loss' && i.at === id) ? null : 'no GRADIENT_ANIM_REJECTED row');
    const twins = function* (moves: Generator<Move>): Generator<Move> {
      for (const m of moves) {
        yield m;
        const { inside: _inside, ...rest } = m;
        yield { ...rest, kind: 'stops keyed', apply: () => { m.apply(); (stream as PaintStops).keyed = true; }, undo: () => { m.undo(); (stream as PaintStops).keyed = keyed; }, holds: all(holds, loss) };
      }
    };
    for (const [i, stop] of stops.color.entries()) {
      const o = stop as unknown as Record<string, unknown>, w = built.color[i];
      yield* twins(numberMoves('stops', rows, o, 'rgb', '', unit, noise, held, w?.rgb));
      yield* twins(numberMoves('stop position', rows, o, 'pos', '', unit, noise, held, w?.pos));
      yield* twins(numberMoves('stop middle', rows, o, 'mid', '', unit, noise, held, w?.mid));
    }
    for (const [i, stop] of stops.alpha.entries()) {
      const o = stop as unknown as Record<string, unknown>, w = built.alpha[i];
      yield* twins(numberMoves('stops', rows, o, 'a', '', unit, noise, held, w?.a));
      yield* twins(numberMoves('stop alpha position', rows, o, 'pos', '', unit, noise, held, w?.pos));
      yield* twins(numberMoves('stop alpha middle', rows, o, 'mid', '', unit, noise, held, w?.mid));
    }
    const ancestor = structuredClone(built);
    yield {
      kind: 'stops keyed unchanged',
      rows: [],
      apply: () => void ((stream as PaintStops).keyed = true),
      undo: () => void ((stream as PaintStops).keyed = keyed),
      holds: all(loss, (_again, read) => (near((irAt(layerOfDoc(read, id) as Layer, group) as { stops?: unknown }).stops, ancestor, 0) ? null : 'the document\'s stops moved')),
    };
  }
}

/**
 * A rate change as AE makes one (p54), in this file's own words and nothing of tolerance.ts: seconds kept, and the duration and the work area's start and length each snapped up to
 * whole frames of the new rate, the start and the length apart, as the fake does. 29.97 reads back as float32 (p33).
 */
function rated(s: ExportComp['settings'], to: number): void {
  const up = (t: number): number => Math.ceil(t * to - 1e-6) / to;
  const start = up(s.workArea[0]);
  const length = up(s.workArea[1] - s.workArea[0]);
  s.fps = to === 29.97 ? Math.fround(29.97) : to;
  s.duration = up(s.duration);
  s.workArea = [start, start + length];
}

/** A rate moved, alone and with each other edit of a comp after it, every edit on a whole frame of the new rate: what a rate does by itself is no human's, and nothing after it reads at the old one (P3-37). */
function* rateMoves(a: ExportComp, was: ExportComp, e: ExportComp): Generator<Move> {
  const id = a.id;
  const s = a.settings;
  const fps = was.settings.fps;
  const back = (): void => void Object.assign(s, structuredClone(was.settings));
  const human = a.markers.find((m) => !ownOnFixture(m.comment));
  for (const to of [24, 25, 2 * fps, 29.97]) {
    if (Math.abs(to - fps) < 1e-3) continue;
    const kind = `comp fps to ${to}`;
    const rows = (...more: string[]): Row[] => [{ id, pointer: '/fps' }, ...more.map((pointer) => ({ id, pointer }))];
    const then = (what: string, more: string[], edit: () => () => void): Move => {
      let undo: () => void = () => undefined;
      return {
        kind: what === '' ? kind : `${kind}, then ${what}`,
        rows: rows(...more),
        apply: () => {
          rated(s, to);
          undo = edit();
        },
        undo: () => {
          undo();
          back();
        },
        holds: holdsComp(id, a, was, e),
      };
    };
    yield then('', [], () => () => undefined);
    yield then('duration', ['/durationFrames'], () => {
      s.duration += 1 / to;
      return () => undefined;
    });
    yield then('work area start', ['/workArea'], () => {
      s.workArea = [s.workArea[0] + 1 / to, s.workArea[1]];
      return () => undefined;
    });
    yield then('work area end', ['/workArea'], () => {
      s.workArea = [s.workArea[0], s.workArea[1] - 1 / to];
      return () => undefined;
    });
    yield then('marker added', ['/markers'], () => {
      a.markers.push({ t: 0.5, comment: 'a human comp marker' });
      return () => void a.markers.pop();
    });
    if (human !== undefined) {
      yield then('marker moved', ['/markers'], () => {
        const t = human.t;
        human.t = t + 1 / to;
        return () => void (human.t = t);
      });
    }
    yield then('name', ['/name'], () => {
      const name = a.name;
      a.name = `${name}x`;
      return () => void (a.name = name);
    });
    yield then('size', ['/width'], () => {
      s.width += 1;
      return () => undefined;
    });
    yield then('background', ['/bgColor'], () => {
      s.bgColor = s.bgColor.map((v, i) => (i === 0 ? (v > 0.5 ? v - 0.1 : v + 0.1) : v)) as typeof s.bgColor;
      return () => undefined;
    });
  }
}

function* compMoves(a: ExportComp, e: ExportComp): Generator<Move> {
  const id = a.id;
  const was = structuredClone(a);
  const s = a.settings as unknown as Record<string, unknown>;
  const row = (pointer: string): Row[] => [{ id, pointer }];
  const inDoc = (field: 'comment' | 'label'): ((read: ReadExportResult) => string | null) => (read) => {
    const held = read.doc.comps.find((c) => c.id === id)?.[field];
    return held === a[field] ? null : `the document's ${field} reads ${String(held)}`;
  };
  const holds = holdsComp(id, a, was, e);
  const held = { holds };
  yield fieldMove('comp name', row('/name'), a as unknown as Record<string, unknown>, 'name', `${a.name}x`, held);
  if (a.comment !== undefined) yield fieldMove('comp comment', row('/comment'), a as unknown as Record<string, unknown>, 'comment', `${a.comment}x`, { holds: holdsComp(id, a, was, e, inDoc('comment')) });
  if (a.comment !== undefined) yield fieldMove('comp comment spaced', row('/comment'), a as unknown as Record<string, unknown>, 'comment', ` ${a.comment}x  `, { holds: holdsComp(id, a, was, e, inDoc('comment')) });
  if (a.label !== undefined) yield fieldMove('comp label', row('/label'), a as unknown as Record<string, unknown>, 'label', (a.label + 1) % 16, { holds: holdsComp(id, a, was, e, inDoc('label')) });
  yield fieldMove('comp size', row('/width'), s, 'width', a.settings.width + 1, held);
  yield fieldMove('comp size', row('/height'), s, 'height', a.settings.height + 1, held);
  yield fieldMove('comp shy', row('/hideShyLayers'), s, 'hideShyLayers', !a.settings.hideShyLayers, held);
  yield* numberMoves('comp duration', row('/durationFrames'), s, 'duration', '', () => pastTime(100), () => timeNoise(100), held, e.settings.duration);
  yield* numberMoves('comp work area', row('/workArea'), s, 'workArea', '', () => pastTime(100), () => timeNoise(100), held, e.settings.workArea);
  yield* numberMoves('comp background', row('/bgColor'), s, 'bgColor', '', () => MEASURED.bg * PAST, () => MEASURED.bg, held, e.settings.bgColor);
  yield* markerMoves(a.markers, row('/markers'), holds, 100);
  yield* rateMoves(a, was, e);
}

/** A layer of a kind, as a human leaves one: no token, no marker of the build, an id nothing holds. */
function humanLayerOf(from: ExportLayer, n: number, name: string, source?: ExportLayer['source']): ExportLayer {
  const out = structuredClone(from);
  out.identity = { token: '', layerId: 900000 + n, name, comment: '' };
  Object.assign(out.flags, { inPoint: 0.2, outPoint: 1.1, startTime: 0, parent: null, matte: null, stretch: 100 });
  out.props.children = out.props.children.filter((c) => c.mn !== 'ADBE Marker');
  for (const { node } of walked(out.props)) {
    if (isGroup(node)) continue;
    if (node.keys !== undefined) node.value = node.keys[0]?.v; // what AE reads once the keys are gone
    delete node.keys;
    delete node.expression;
    delete node.played;
  }
  if (source !== undefined) out.source = source;
  return out;
}

/** A human's keyed layer from one of the build's: its keys kept, its token, marker, parent, matte and expressions gone, and on `reversed` its stretch negated, its keys at the same comp times listed against the comp as AE lists them (p43), each key's sides swapped and its speeds, per layer second, turned. A text keys its anchor too. */
export function keyedHumanOf(from: ExportLayer, n: number, name: string, reversed: boolean): ExportLayer {
  const out = structuredClone(from);
  out.identity = { token: '', layerId: 910000 + n, name, comment: '' };
  out.props.children = out.props.children.filter((c) => c.mn !== 'ADBE Marker');
  Object.assign(out.flags, { parent: null, matte: null });
  for (const { node } of walked(out.props)) {
    if (isGroup(node)) continue;
    delete node.expression;
    delete node.expressionOff;
    delete node.played;
  }
  if (out.source?.kind === 'text') {
    const anchor = [...walked(out.props)].map(({ node }) => node).find((x): x is RawProperty => !isGroup(x) && x.mn === 'ADBE Anchor Point');
    if (anchor !== undefined) {
      const v = (anchor.value ?? anchor.keys?.[0]?.v) as number[];
      const ae = (): AeKeyData => ({ interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.666666667 }], easeOut: [{ speed: 0, influence: 16.666666667 }] });
      delete anchor.value;
      anchor.keys = [{ t: out.flags.inPoint, v, ae: ae() }, { t: out.flags.inPoint + 0.5, v: [(v[0] as number) + 10, v[1], v[2]], ae: ae() }];
    }
  }
  if (reversed) {
    out.flags.stretch = -out.flags.stretch;
    for (const { node } of walked(out.props)) {
      if (isGroup(node) || node.keys === undefined) continue;
      node.keys = [...node.keys].reverse().map((k) => {
        const ae = k.ae as AeKeyData | undefined;
        if (ae === undefined) return k;
        const { tanIn, tanOut, ...rest } = ae;
        // the same comp picture, run backwards in layer time: a speed per layer second turns its sign
        const turn = (list: AeKeyData['easeIn']): AeKeyData['easeIn'] => list.map((x) => ({ ...x, speed: -x.speed }));
        return { ...k, ae: { ...rest, interpIn: ae.interpOut, interpOut: ae.interpIn, easeIn: turn(ae.easeOut), easeOut: turn(ae.easeIn), ...(tanOut !== undefined ? { tanIn: tanOut } : {}), ...(tanIn !== undefined ? { tanOut: tanIn } : {}) } };
      });
    }
  }
  return out;
}

/**
 * What the typed part of a human's layer builds back to, held to what AE holds (P3-16): its source, a solid's, an adjustment's or a footage's size and color included, and every leaf the
 * typed part writes. Stated, each with its reason: a camera or a light, which a null stands for; a precomp's time remap, which no human layer's typed part holds (its export is in extra);
 * a text's keyed anchor, which the IR holds static at the comp's first key, as AE plays it from the start (P3-36), and the rest of that layer is held with that leaf so.
 */
export function typedHuman(h: ExportLayer, name: string): NonNullable<Move['holds']> {
  return (again, read) => {
    const got = read.doc.comps.flatMap((c) => c.layers).find((l) => l.name === name);
    if (got === undefined) return 'the layer is not in the document';
    const token = `aeb:${got.id}`;
    const built = layerIn(again, token), live = layerIn(read.identity.export, token);
    if (built === undefined || live === undefined) return 'the layer is not in the build';
    if (h.source?.kind === 'camera' || h.source?.kind === 'light') return null;
    if (!near(built.source, h.source, 1e-6)) return `its source builds as ${JSON.stringify(built.source)} against ${JSON.stringify(h.source)}`;
    if (h.source?.kind === 'precomp' && h.flags.timeRemapEnabled === true) return null;
    const held = structuredClone(live);
    const anchor = [...walked(held.props)].map(({ node }) => node).find((x): x is RawProperty => !isGroup(x) && x.mn === 'ADBE Anchor Point');
    if (h.source?.kind === 'text' && anchor?.keys !== undefined) {
      const first = ([...anchor.keys].sort((x, y) => x.t - y.t)[0] as Keyframe<unknown>).v as number[];
      const b = [...walked(built.props)].map(({ node }) => node).find((x): x is RawProperty => !isGroup(x) && x.mn === 'ADBE Anchor Point');
      if (b === undefined || b.keys !== undefined || !near((b.value as number[]).slice(0, 2), first.slice(0, 2), 1e-6)) return `its anchor builds as ${JSON.stringify(b?.value ?? b?.keys)} against the comp's first key ${JSON.stringify(first)}`;
      anchor.value = b.value;
      delete anchor.keys;
    }
    return holdsLayer(token, held, held, held)(again, read);
  };
}

/** Moves that need the whole document: a comp's rate, the stack, a layer gone, added or moved, a copy, a layer gone with a look-alike the unclaimed rule must not take (P3-34), a comp added, references by id, and every way a human types over a token (P3-28). */
function* documentMoves(entry: CorpusEntry, actual: ExportDoc): Generator<Move> {
  const byToken = (t: string): ExportLayer => entry.expected.comps.flatMap((c) => c.layers).find((l) => l.identity.token === t) as ExportLayer;
  const held = (l: ExportLayer): boolean => entry.expected.comps.some((c) => c.layers.some((x) => x.identity.token === l.identity.token));
  const leaning = (comp: ExportComp, t: string): boolean => comp.layers.some((l) => l.flags.parent === t || l.flags.matte?.source === t || [...walked(l.props)].some(({ node }) => !isGroup(node) && node.value === t));
  const kinds = new Map<string, ExportLayer>();
  for (const l of actual.comps.flatMap((c) => c.layers)) if (l.source !== undefined && !kinds.has(l.source.kind)) kinds.set(l.source.kind, l);
  // a marker that says whose it is: a script layer's says nothing on an export older than the marker's id, so a copy of one has truly lost both and is rightly taken
  const marked = (l: ExportLayer): boolean => markerLeaf(l).some((m) => m.comment === 'aeb' && (m.params?.['id'] || m.params?.['nodeId']));
  let lookAlike = 500;
  for (const comp of actual.comps) {
    const ec = entry.expected.comps.find((c) => c.id === comp.id) as ExportComp;
    const s = comp.settings as unknown as Record<string, unknown>;
    const fps = comp.settings.fps;
    const was = structuredClone(comp);
    const hosts = actual.comps.flatMap((c) => c.layers).filter((l) => l.source?.comp === comp.id);
    const rate = all(holdsComp(comp.id, comp, was, ec), (again, read) => {
      for (const l of [...comp.layers, ...hosts]) {
        if (!held(l)) continue;
        const why = holdsLayer(l.identity.token, l, l, byToken(l.identity.token))(again, read);
        if (why !== null) return `${l.identity.name}: ${why}`;
      }
      // a rate moves every frame of the comp, and a time remap that reads it holds them too, so nothing a pipeline said of those frames stands. A host's own tracks are frames of the
      // comp it stands in, whose rate did not move, so what was said of them stands (final-sq-02's Motion Card, live-ui-card's Avatar: their keyed position and opacity)
      for (const l of comp.layers) {
        const stale = held(l) ? noProvenance(layerOfDoc(read, l.identity.token.slice(4)) as Layer) : null;
        if (stale !== null) return `${l.identity.name}: ${stale}`;
      }
      for (const l of hosts) {
        const remap = held(l) ? (layerOfDoc(read, l.identity.token.slice(4)) as { timeRemap?: unknown } | undefined)?.timeRemap : undefined;
        const stale = remap === undefined ? null : noProvenance({ timeRemap: remap } as unknown as Layer);
        if (stale !== null) return `${l.identity.name}: ${stale}`;
      }
      return null;
    });
    yield { kind: 'comp fps', rows: [{ id: comp.id, pointer: '/fps' }], apply: () => void (s['fps'] = fps * 2), undo: () => void (s['fps'] = fps), holds: rate };
    const first = comp.layers[0], second = comp.layers[1];
    if (first !== undefined && second !== undefined && first.flags.matte?.source !== second.identity.token && second.flags.matte?.source !== first.identity.token) {
      yield {
        kind: 'stack',
        rows: [{ id: comp.id, pointer: '/layers', kind: 'stack' }],
        apply: () => {
          comp.layers[0] = second;
          comp.layers[1] = first;
        },
        undo: () => {
          comp.layers[0] = first;
          comp.layers[1] = second;
        },
        holds: (again) => (again.comps.find((c) => c.id === comp.id)?.layers[0]?.identity.token === second.identity.token ? null : 'the document kept the old stack'),
      };
    }
    // a layer deleted at the top, in the middle and at the bottom of what nothing leans on: with no record it stays, in its place among the rest (run's stack check)
    const free = comp.layers.filter((l) => !leaning(comp, l.identity.token));
    for (const gone of [...new Set([free[0], free[Math.floor(free.length / 2)], free.at(-1)])]) {
      if (gone === undefined) continue;
      const id = gone.identity.token.slice(4);
      const at_ = comp.layers.indexOf(gone);
      const holds: NonNullable<Move['holds']> = (again, read) => (read.deleted.includes(id) && layerIn(again, gone.identity.token) === undefined ? null : 'the layer is still in the document');
      yield { kind: 'layer deleted', rows: [{ id, pointer: '' }], unrecorded: [], apply: () => void comp.layers.splice(at_, 1), undo: () => void comp.layers.splice(at_, 0, gone), holds };
      // and a human's layer added at the top of the comp: a layer that stays keeps its place among the build's, whatever stands above it
      const top = humanLayerOf(gone, lookAlike++, 'A human layer on top');
      yield {
        kind: 'layer deleted under a human layer',
        rows: [{ id, pointer: '' }],
        unrecorded: [],
        apply: () => {
          comp.layers.splice(at_, 1);
          comp.layers.unshift(top);
        },
        undo: () => {
          comp.layers.shift();
          comp.layers.splice(at_, 0, gone);
        },
        holds,
      };
    }
    const last = free.at(-1);
    if (last !== undefined) {
      const id = last.identity.token.slice(4);
      const at_ = comp.layers.indexOf(last);
      // a copy of a layer, as AE makes one: the token and the marker go with it, the name takes a number, and the original keeps its id
      const copy = structuredClone(last);
      copy.identity.layerId += 700000;
      copy.identity.name = `${last.identity.name} 2`;
      yield {
        kind: 'layer duplicated',
        rows: [],
        apply: () => void comp.layers.splice(at_, 0, copy),
        undo: () => void comp.layers.splice(at_, 1),
        holds: (_again, read) => (read.added.length === 1 && read.added[0]?.copyOf === last.identity.token && read.identity.ids.layers[id] === last.identity.layerId ? null : `read as ${JSON.stringify(read.added)}, ${read.identity.ids.layers[id]}`),
      };
      // a layer deleted and a human's layer like it left where the unclaimed rule of P3-34 could take it: none is the one layer in reach with its name and kind and neither token nor
      // marker, so the deletion stands, the look-alike is a human's, and no op addresses it
      const name = last.identity.name;
      const deletedWith = (kind: string, made: ExportLayer[], copyOf?: string, into?: ExportComp): Move => ({
        kind,
        rows: [{ id, pointer: '' }],
        unrecorded: [],
        apply: () => {
          comp.layers.splice(at_, 1);
          if (into === undefined) comp.layers.splice(at_, 0, ...made);
          else actual.comps.push(into);
        },
        undo: () => {
          if (into === undefined) comp.layers.splice(at_, made.length);
          else actual.comps.pop();
          comp.layers.splice(at_, 0, last);
        },
        holds: (again, read) => {
          if (!read.deleted.includes(id) || layerIn(again, last.identity.token) !== undefined) return `not deleted: ${id} reads on Layer.id ${read.identity.ids.layers[id]}`;
          if (read.identity.ids.layers[id] !== undefined) return `the deleted ${id} is on record as ${read.identity.ids.layers[id]}`;
          const got = read.doc.comps.flatMap((c) => c.layers).filter((l) => l.name === name && read.added.some((a) => a.id === l.id && (copyOf === undefined || a.copyOf === copyOf)));
          return got.length === made.length ? null : `${got.length} of ${made.length} look-alikes read as a human's${copyOf !== undefined ? ` copy of ${copyOf}` : ''}: ${JSON.stringify(read.added)}`;
        },
      });
      // two of its kind with its name: the rule takes one or none, never the first or the ranked one
      yield deletedWith('layer deleted, two like it added', [humanLayerOf(last, lookAlike++, name), humanLayerOf(last, lookAlike++, name)]);
      // another kind with its name: a precomp look-alike could show the comp it stands in, so none is one
      const other = [...kinds].find(([k]) => k !== last.source?.kind && k !== 'precomp')?.[1];
      yield deletedWith('layer deleted, another kind with its name added', [other !== undefined ? humanLayerOf(other, lookAlike++, name, other.source) : humanLayerOf(last, lookAlike++, name, { kind: last.source?.kind === 'camera' ? 'light' : 'camera' } as ExportLayer['source'])]);
      // a copy of another build layer, its marker kept, renamed to the deleted layer and its comment cleared: of its kind where one stands, so that only the marker tells them apart
      const donors = [...comp.layers, ...actual.comps.flatMap((c) => c.layers)].filter((l) => l !== last && marked(l) && l.source?.kind !== 'precomp');
      const donor = donors.find((l) => l.source?.kind === last.source?.kind) ?? donors[0];
      if (donor !== undefined) {
        const copy = structuredClone(donor);
        copy.identity = { token: '', comment: '', layerId: 900000 + lookAlike++, name };
        Object.assign(copy.flags, { parent: null, matte: null });
        yield deletedWith('layer deleted, a marked copy renamed to it', [copy], donor.identity.token);
      }
      // its kind and its name, in a comp nothing shows: out of reach of its home comp
      const away = { id: '', itemId: 900000 + lookAlike++, name: 'A comp nothing shows', settings: structuredClone(comp.settings), markers: [], layers: [humanLayerOf(last, lookAlike++, name)] } as ExportComp;
      yield deletedWith('layer deleted, one like it out of reach', away.layers, undefined, away);
    }
    for (const l of comp.layers.slice(0, 3)) {
      const id = l.identity.token.slice(4);
      const who = l.identity as unknown as Record<string, unknown>;
      const hasMarker = marked(l);
      const note = (kind: string, token: string, comment: string, unrecorded?: null): Move => ({
        kind,
        rows: [{ id, pointer: '/ae/comment' }],
        ...(unrecorded === null ? { unrecorded } : {}),
        apply: () => {
          who['token'] = token;
          who['comment'] = comment;
        },
        undo: () => {
          who['token'] = l.identity.token === '' ? `aeb:${id}` : l.identity.token;
          who['comment'] = '';
        },
        holds: (_again, read) => (read.deleted.length === 0 && read.added.length === 0 ? null : `read as ${read.deleted.length} deleted, ${read.added.length} added`),
      });
      const token = l.identity.token;
      if (l.identity.comment !== '') continue;
      yield note('note over the token', '', 'a client note', hasMarker ? undefined : null);
      yield note('note after the token', token, 'bigger');
      yield note('note above the token', token, 'a line above');
    }
  }
  const main = actual.comps[0] as ExportComp;
  const sample = main.layers[0] as ExportLayer;
  const humans = [...[...kinds].map(([kind, l]) => ({ name: `A human ${kind}`, from: l, source: l.source as ExportLayer['source'] })), { name: 'A human camera', from: sample, source: { kind: 'camera' } as ExportLayer['source'] }, { name: 'A human light', from: sample, source: { kind: 'light' } as ExportLayer['source'] }];
  const asHuman = (name: string): NonNullable<Move['holds']> => (_again, read) => {
    const got = read.doc.comps.flatMap((c) => c.layers).find((l) => l.name === name);
    if (got === undefined || !read.added.some((a) => a.id === got.id)) return 'the layer is not in the document as a human\'s';
    if (!/^ae:A/.test(got.id)) return `its id reads ${got.id}`;
    if ((got.extra?.length ?? 0) === 0) return 'its export is not in extra';
    return got.createdBy?.stage === 'ae' ? null : 'nothing says it is a human\'s';
  };
  for (const [n, h] of humans.entries()) {
    const layer = humanLayerOf(h.from, n, h.name, h.source);
    const fps = main.settings.fps;
    yield {
      kind: 'layer added',
      rows: [],
      apply: () => void main.layers.unshift(layer),
      undo: () => void main.layers.shift(),
      holds: all(asHuman(h.name), (_again, read) => {
        const got = read.doc.comps.flatMap((c) => c.layers).find((l) => l.name === h.name) as Layer;
        return near(got.inPoint, 0.2 * fps, 1e-9) && near(got.outPoint, 1.1 * fps, 1e-9) && got.startTime === 0 ? null : `its times read ${got.inPoint}, ${got.outPoint}, ${got.startTime}`;
      }, typedHuman(layer, h.name)),
    };
  }
  // a human's layer that keys what it holds, forward and run backwards as AE lists it (p43): a text keys its Source Text and its anchor, and every other kind a leaf of its own
  const keyedOf = new Map<string, ExportLayer>();
  const keys = (l: ExportLayer, mn?: string): boolean => [...walked(l.props)].some(({ node }) => !isGroup(node) && (mn === undefined || node.mn === mn) && (node.keys?.length ?? 0) > 1);
  // of a layer at stretch 100, so its reversal is at -100, a stretch whose time noise is measured
  const forward = actual.comps.flatMap((c) => c.layers).filter((l) => l.flags.stretch === 100);
  for (const l of forward) if (l.source?.kind === 'text' && !keyedOf.has('text') && keys(l, 'ADBE Text Document')) keyedOf.set('text', l);
  // stated: a human precomp's time remap is no field of its typed part, its export is in extra (P3-16), so a precomp that remaps is left out here
  for (const l of forward) if (l.source !== undefined && !keyedOf.has(l.source.kind) && keys(l) && !(l.source.kind === 'precomp' && l.flags.timeRemapEnabled === true)) keyedOf.set(l.source.kind, l);
  for (const [kind, from] of keyedOf) {
    for (const reversed of [false, true]) {
      const name = `A keyed human ${kind}${reversed ? ', reversed' : ''}`;
      const layer = keyedHumanOf(from, 800 + lookAlike++, name, reversed);
      yield { kind: reversed ? 'layer added keyed reversed' : 'layer added keyed', rows: [], apply: () => void main.layers.unshift(layer), undo: () => void main.layers.shift(), holds: all(asHuman(name), typedHuman(layer, name)) };
    }
  }
  // a human's comp and its layer, each member AE sends off its default (blind-rules' values, spelled here): no human's comp or layer is rebuilt, so the second read asks nothing of them (P3-16)
  const inside = humanLayerOf(sample, 90, 'Inside a human comp');
  Object.assign(inside.flags, { threeDLayer: true, threeDPerChar: true, autoOrient: 'ALONG_PATH', quality: 'DRAFT', samplingQuality: 'BICUBIC', frameBlendingType: 'FRAME_MIX', preserveTransparency: true, effectsActive: false, audioEnabled: false });
  const offDefault = { motionBlur: true, frameBlending: true, pixelAspect: 2, shutterAngle: 90, shutterPhase: -45, displayStartTime: 1, dropFrame: true, resolutionFactor: [2, 2], preserveNestedFrameRate: true, preserveNestedResolution: true, renderer: 'ADBE Calder', motionBlurSamplesPerFrame: 8, motionBlurAdaptiveSampleLimit: 64 };
  const human: ExportComp = { id: '', itemId: 900001, name: 'A human comp', label: 5, comment: 'a human comp note', settings: { width: 300, height: 200, fps: 25, duration: 2, bgColor: [0.1, 0.2, 0.3], workArea: [0.2, 1.8], hideShyLayers: true, ...offDefault }, markers: [{ t: 0.5, comment: 'a human comp marker', duration: 0.2 }, { t: 1, comment: 'a chaptered marker', chapter: 'c1' }], layers: [inside] } as ExportComp;
  yield {
    kind: 'comp added',
    rows: [],
    apply: () => void actual.comps.push(human),
    undo: () => void actual.comps.pop(),
    holds: (_again, read) => {
      const c = read.doc.comps.find((x) => x.name === 'A human comp');
      if (c === undefined || !/^ae:C/.test(c.id)) return 'the comp is not in the document as a human\'s';
      if (!near({ w: c.width, h: c.height, fps: c.fps, d: c.durationFrames, bg: c.bgColor, area: c.workArea, shy: c.hideShyLayers, marker: c.markers[0]?.t, length: c.markers[0]?.duration, label: c.label, comment: c.comment }, { w: 300, h: 200, fps: 25, d: 50, bg: [0.1, 0.2, 0.3], area: [5, 45], shy: true, marker: 12.5, length: 5, label: 5, comment: 'a human comp note' }, 1e-9)) return `it reads ${JSON.stringify({ ...c, layers: [] })}`;
      // and what the IR has no field for stands in its extra, each member as AE sent it, and the marker's chapter with it
      const kept = new Map((c.extra ?? []).flatMap((g) => g.children).map((x) => [x.mn, (x as RawProperty).value]));
      for (const [member, value] of Object.entries(offDefault)) if (!near(kept.get(`settings/${member}`), value, 0)) return `extra holds ${JSON.stringify(kept.get(`settings/${member}`))} for ${member}`;
      return JSON.stringify(kept.get('markers/attributes') ?? null).includes('"chapter":"c1"') ? null : 'the marker\'s chapter is not in extra';
    },
  };
  // a reference a token cannot say, since two layers or comps hold it, reads by AE's own id (P3-28): the same document, every reference spelled so
  const hold: { undo: () => void }[] = [];
  yield {
    kind: 'references by id',
    rows: [],
    apply: () => {
      for (const c of actual.comps) {
        const idOf = (t: string): string | null => {
          const l = c.layers.find((x) => x.identity.token === t);
          return l === undefined ? null : `layer:${l.identity.layerId}`;
        };
        for (const l of c.layers) {
          const f = l.flags;
          const parent = f.parent, matte = f.matte?.source;
          if (parent !== null && idOf(parent) !== null) {
            f.parent = idOf(parent) as string;
            hold.push({ undo: () => void (f.parent = parent) });
          }
          if (matte !== undefined && idOf(matte) !== null) {
            (f.matte as { source: string }).source = idOf(matte) as string;
            hold.push({ undo: () => void ((f.matte as { source: string }).source = matte) });
          }
          for (const { node } of walked(l.props)) {
            if (isGroup(node) || node.type !== 'LayerIndex' || typeof node.value !== 'string' || idOf(node.value) === null) continue;
            const v = node.value;
            node.value = idOf(v);
            hold.push({ undo: () => void (node.value = v) });
          }
          const source = l.source;
          const target = actual.comps.find((x) => x.id === source?.comp);
          if (source !== undefined && target?.itemId !== undefined) {
            const v = source.comp as string;
            source.comp = `comp:${target.itemId}`;
            hold.push({ undo: () => void (source.comp = v) });
          }
        }
      }
    },
    undo: () => {
      for (const h of hold.splice(0)) h.undo();
    },
    holds: (_again, read) => {
      for (const c of actual.comps) if (c.itemId !== undefined && read.identity.ids.comps[c.id] !== c.itemId) return `comp ${c.id} is on record as ${read.identity.ids.comps[c.id]}`;
      for (const l of actual.comps.flatMap((c) => c.layers)) if (read.identity.ids.layers[l.identity.token.slice(4)] !== l.identity.layerId) return `layer ${l.identity.token} is on record as ${read.identity.ids.layers[l.identity.token.slice(4)]}`;
      return null;
    },
  };
  // a layer moved between comps of two rates: AE keeps seconds, so the frames the document holds go with the rate
  const nested = actual.comps.find((c) => c.settings.fps !== main.settings.fps);
  const goer = nested === undefined ? undefined : [...main.layers].reverse().find((l) => !leaning(main, l.identity.token) && l.flags.parent === null && l.flags.matte === null && l.source?.kind !== 'precomp' && [...walked(l.props)].some(({ node }) => !isGroup(node) && (node.keys?.length ?? 0) > 0));
  if (nested !== undefined && goer !== undefined) {
    const place = main.layers.indexOf(goer);
    yield {
      kind: 'layer moved between rates',
      rows: [],
      apply: () => {
        main.layers.splice(place, 1);
        nested.layers.push(goer);
      },
      undo: () => {
        nested.layers.pop();
        main.layers.splice(place, 0, goer);
      },
      holds: (again, read) => {
        const id = goer.identity.token.slice(4);
        if (!read.moved.some((m) => m.id === id && m.to === nested.id)) return 'the move has no row';
        if (again.comps.find((c) => c.id === nested.id)?.layers.every((l) => l.identity.token !== goer.identity.token) !== false) return 'the build holds it in the old comp';
        // its frames are another rate's now, so nothing a pipeline said of the old ones stands
        return holdsLayer(goer.identity.token, goer, goer, byToken(goer.identity.token))(again, read) ?? noProvenance(layerOfDoc(read, id) as Layer);
      },
    };
  }
}

// ---------------------------------------------------------------------------- running a move

const named = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.kind} ${c.id} ${c.pointer} [${c.path.join('/')}]`);

function matches(r: ReadExportResult, rows: Row[]): boolean {
  if (rows.length === 0) return r.changes.length === 0;
  // what a move names, and nothing but keys beside it: a reversal rewrites each keyed track it turned round
  const hit = (c: ReadExportResult['changes'][number], row: Row, kinds: boolean): boolean => c.id === row.id && (row.pointer === undefined || c.pointer === row.pointer) && (row.path === undefined || c.path.join('/') === row.path.join('/')) && (!kinds || row.kind === undefined || c.kind === row.kind);
  if (!rows.every((row) => r.changes.some((c) => hit(c, row, true)))) return false;
  return r.changes.every((c) => rows.some((row) => hit(c, row, false)) || (rows.some((row) => row.pointer === '/stretch') && (c.kind === 'keys' || c.pointer === '/markers' || c.pointer === '/startTime' || c.pointer === '/inPoint' || c.pointer === '/outPoint')));
}

function checks(read: ReadExportResult): string[] {
  const bad = (i: ReportItem): string => `${i.code} ${i.at ?? ''} ${i.message}`.slice(0, 200);
  const said = read.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT').map(bad);
  if (said.length > 0) return said;
  const invalid = validate(read.doc, 'ae');
  if (invalid.length > 0) return invalid.map(bad);
  const linted = lint(read.doc, 'ae', { stage: 'ae' });
  // a warn of lint is the ingest's to say, at its place: what the animator reads of the document (P3-36)
  const unsaid = linted.filter((i) => i.level === 'warn' && !read.items.some((x) => x.code === i.code && x.at === i.at && x.level === 'warn')).map((i) => `unsaid ${bad(i)}`);
  return [...linted.filter((i) => i.level === 'error').map(bad), ...unsaid];
}

interface Runner {
  ingest(records: IdMap | null): ReadExportResult;
  overlay(records: IdMap | null): ReadExportResult;
  records: IdMap;
  second: Record<string, number>;
  covered: Set<string>;
  ancestor: AeirProject;
  afterRead?: MutateOptions['afterRead'];
}

function run(tallies: Tallies, move: Move, r: Runner): void {
  const t = tallyOf(tallies, move.kind);
  const want = move.rows.map((x) => `${x.kind ?? ''} ${x.id}${x.pointer ?? ''}${x.path ? ` [${x.path.join('/')}]` : ''}`).join(', ') || '(nothing)';
  t.moves++;
  move.apply();
  let read: ReadExportResult;
  try {
    read = r.ingest(r.records);
  } catch (err) {
    move.undo();
    t.wrong.push({ want, got: [`threw ${(err as Error).message}`] });
    return;
  }
  if (matches(read, move.rows)) t.named++;
  else t.wrong.push({ want, got: named(read) });
  for (const row of move.rows) for (const seg of row.path ?? []) r.covered.add(seg.replace(/:\d+$/, ''));
  const invalid = checks(read);
  if (invalid.length > 0) t.invalid.push({ want, items: invalid.slice(0, 3) });
  if (move.notTyped === true) {
    if (!read.items.some((i) => i.code === 'HUMAN_NOT_TYPED')) t.lost.push({ want, why: 'no HUMAN_NOT_TYPED row' });
    const why = move.stays?.(read) ?? null;
    if (why !== null) t.lost.push({ want, why });
  }
  if (typeof move.holds === 'function') {
    let why: string | null;
    try {
      why = move.holds(builtFrom(typedPart(read.doc)), read);
    } catch (err) {
      why = `the build threw ${(err as Error).message}`;
    }
    if (why === null) t.held++;
    else t.lost.push({ want, why });
  } else if (move.notTyped !== true) t.unheld++;
  // what the document says it does not hold, which a row the overlay gave is too (P3-41)
  const source = read.doc.meta.source;
  for (const row of source.kind === 'ae' ? (source.notHeld ?? []) : []) {
    // a raw style is named by its group, so each of them is a cause of its own, as its match path was before rows named the document's pointer (P3-41)
    const styled = row.pointer.replace(/^\/styles\/(\d+)\/params\/(\d+)/, (whole, i: string, j: string) => {
      const style = read.doc.comps.flatMap((c) => c.layers).find((l) => l.id === row.id)?.styles[Number(i)];
      return style?.kind === 'raw' ? `/styles/${style.group}/params/${style.params[Number(j)]?.matchName ?? j}` : whole;
    });
    // a leaf no build wrote is named as every row is: the document's pointer where the IR holds that field (P3-41), its match path where it holds none, places as n
    const cause = `${move.kind}: ${styled.replace(/\/\d+/g, '/n').replace(/:\d+/g, ':n')}`;
    r.second[cause] = (r.second[cause] ?? 0) + 1;
  }
  r.afterRead?.(read, r.ancestor, move.kind);
  // a move that says nothing of the stack leaves the layers both hold in the ancestor's order, a layer that stays uncompared among them (P3-34)
  const stacked = move.rows.some((row) => row.kind === 'stack' && row.pointer === '/layers');
  if (!stacked) {
    const why = stackMoved(read, r.ancestor);
    if (why !== null) t.lost.push({ want, why: `recorded: ${why}` });
  }
  if (move.unrecorded !== null) {
    const again = r.overlay(null);
    if (!matches(again, move.unrecorded ?? move.rows)) t.unrecorded.push({ want, got: named(again) });
    const why = stacked ? null : stackMoved(again, r.ancestor);
    if (why !== null) t.lost.push({ want, why: `unrecorded: ${why}` });
  }
  move.undo();
  if (move.inside === undefined) return;
  t.inside++;
  move.inside();
  const none = r.overlay(r.records);
  move.undo();
  if (none.changes.length > 0) t.falseRows.push({ want, got: named(none) });
}

/** Where a comp of the document holds the layers its ancestor holds in another order: a stack the move did not ask for. */
function stackMoved(read: ReadExportResult, ancestor: AeirProject): string | null {
  for (const comp of read.doc.comps) {
    const was = ancestor.comps.find((c) => c.id === comp.id);
    if (was === undefined) continue;
    const now = comp.layers.map((l) => l.id).filter((id) => was.layers.some((l) => l.id === id));
    const before = was.layers.map((l) => l.id).filter((id) => now.includes(id));
    if (now.some((id, i) => id !== before[i])) return `the stack of ${comp.id} moved: ${JSON.stringify(now)} against ${JSON.stringify(before)}`;
  }
  return null;
}

/** The layers a layer cannot be without, for a document of that layer alone to validate: its parents, its matte, what it was made a helper of. */
function closure(layer: Layer, comp: AeirProject['comps'][number]): Layer[] {
  const ids = new Set<string>();
  const stack = [layer];
  while (stack.length) {
    const l = stack.pop() as Layer;
    if (ids.has(l.id)) continue;
    ids.add(l.id);
    for (const r of [l.parent, l.matte?.source, l.helperOf, l.kind === 'footage' ? l.crop?.matteLayer : undefined, ...l.effects.map((fx) => (fx.kind === 'setMatte' ? fx.source : undefined))]) {
      const next = r === undefined ? undefined : comp.layers.find((x) => x.id === r);
      if (next !== undefined) stack.push(next);
    }
    // a matte's consumer too: AE switches a matte source's video off, and only its consumer says why (p10)
    for (const x of comp.layers) if (x.matte?.source === l.id) stack.push(x);
  }
  return comp.layers.filter((l) => ids.has(l.id));
}

/** The document with one comp's few layers in it: the other comps stay, emptied, since a speed's unit can read a nested comp's height. */
function slim(doc: AeirProject, compId: string, layers: Layer[]): AeirProject {
  return { ...doc, plan: [], report: [], comps: doc.comps.map((c) => ({ ...c, layers: c.id === compId ? layers : [] })) };
}

function emptied(e: ExportDoc, comp: ExportComp, tokens: Set<string>): ExportDoc {
  return { ...e, roots: e.comps.map((c) => c.id), rootsBy: 'marker', comps: e.comps.map((c) => (c.id === comp.id ? { ...c, layers: c.layers.filter((l) => tokens.has(l.identity.token)) } : { ...c, layers: [] })) };
}

export function recordsOf(e: ExportDoc): IdMap {
  const out: IdMap = { layers: {}, comps: {} };
  for (const c of e.comps) {
    if (c.itemId !== undefined) out.comps[c.id] = c.itemId;
    for (const l of c.layers) out.layers[l.identity.token.slice(4)] = l.identity.layerId;
  }
  return out;
}

export interface MutateOptions {
  stride?: number; // run every nth move of each stratum, its first always: every kind, family and second item of a list runs whatever the stride
  strata?: Map<string, number>; // the count of each stratum, shared across entries
  second: Record<string, number>; // what notHeld said, by cause
  covered: Set<string>; // the matchNames moves reached
  only?: (kind: string) => boolean; // the kinds to run, before the stride counts them: all of them by default
  afterRead?: (read: ReadExportResult, ancestor: AeirProject, kind: string) => void; // each move's ingest, on the document it ran against, before the move is undone
}

/** Where a move stands: its layer's stretch (its size and sign, each a rule of its own, L-47 and p43), its comp's rate, and the kind of its layer ('comp' for a comp's or the document's own). */
interface Place {
  stretch: number;
  fps: number;
  layer: string;
}

/**
 * Which moves are alike, so a sample keeps what makes one different: its kind, the leaf it names, whether it stands in a second item, and its place, so every stretch, every rate and
 * every kind of layer the corpus holds has its first move run whatever the stride (loosen audit, mutation.test.ts:11: a sign alone left 1 of 75 'key t' moves at 150 to stand for all).
 */
function stratumOf(move: Move, place: Place): string {
  const row = move.rows[0];
  // a leaf the IR has no field for is named by its whole path, as its row and its cause of the second read name it: one matchName stands in many groups no field tells apart
  const leaf = (row?.pointer === undefined && row?.path !== undefined ? row.path.join('/').replace(/:\d+/g, ':n') : row?.path?.at(-1)?.replace(/:\d+$/, '')) ?? row?.pointer?.replace(/\/\d+/g, '/n') ?? '';
  const second = row === undefined ? false : (row.path ?? []).some((s) => /:([2-9]|\d\d+)$/.test(s)) || /\/([1-9]|\d\d+)(\/|$)/.test(row.pointer ?? '');
  return `${move.kind}|${leaf}|${second ? 2 : 1}|${place.stretch}|${place.fps}|${place.layer}`;
}

/** The gradient streams of a layer as a project holds them after a move: a paint keeps its stream, whatever stands above it, and a new one has none until a human gives it one. */
function streamsNow(live: ExportLayer, was: ReadonlyMap<PropertyGroup, PaintStops>): PaintStops[] {
  const out: PaintStops[] = [];
  let ordinal = -1;
  for (const { node } of walked(live.props)) {
    if (!isGroup(node) || !/ADBE Vector Graphic - G-(Fill|Stroke)/.test(node.mn)) continue;
    ordinal++;
    const stream = was.get(node);
    if (stream !== undefined) out.push({ ...stream, paint: ordinal });
  }
  return out;
}

/**
 * The ancestor with `unbaked` on every keyed track that holds none, by this file's own walk: no corpus track holds one (0 of 11 entries), so a read that kept it where a track moved, or
 * dropped it where none did, would show nowhere. Never `baked`, which writes spring markers into a build. A build drops `unbaked` (build-doc), so an untouched read of this ancestor
 * reads what the plain one does, each such track with a TRACK_UNBAKED warn, which `checks` then requires of the ingest (mutation.test.ts holds the control).
 */
export function seededDoc(doc: AeirProject): AeirProject {
  const out = structuredClone(doc);
  const walk = (o: unknown, at: string): void => {
    if (Array.isArray(o)) o.forEach((x, i) => walk(x, `${at}/${i}`));
    else if (isPlain(o) && at !== '/extra' && at !== '/origin') {
      const keys = o['keys'];
      if (Array.isArray(keys) && keys.length > 0) {
        if (o['unbaked'] === undefined) o['unbaked'] = { kind: 'spring', from: (keys[0] as Keyframe<unknown>).t, to: (keys.at(-1) as Keyframe<unknown>).t, everyFrame: 1, smooth: false };
      } else for (const [k, v] of Object.entries(o)) walk(v, `${at}/${k}`);
    }
  };
  for (const comp of out.comps) for (const layer of comp.layers) walk(layer, '');
  return out;
}

/** Every move of a corpus entry: each runs on a document of that layer and what it cannot be without, which is what makes it possible to run them all. */
export function mutateEntry(entry: CorpusEntry, tallies: Tallies, opts: MutateOptions): void {
  const stride = opts.stride ?? 1;
  const strata = opts.strata ?? new Map<string, number>();
  const doc = seededDoc(entry.snapshot.doc);
  const records = recordsOf(entry.export);
  const solved = entry.solved ?? {};
  const take = (move: Move, place: Place): boolean => {
    if (opts.only !== undefined && !opts.only(move.kind)) return false;
    const key = stratumOf(move, place);
    const n = strata.get(key) ?? 0;
    strata.set(key, n + 1);
    return n % stride === 0;
  };
  const runner = (d: AeirProject, e: ExportDoc, a: ExportDoc, gradients: () => Record<string, PaintStops[]>): Runner => ({
    ingest: (rec) => ingestExport(d, e, a, gradients(), { records: rec, solved }),
    overlay: (rec) => readExport(d, e, a, gradients(), { records: rec, solved }),
    records,
    second: opts.second,
    covered: opts.covered,
    ancestor: d,
    ...(opts.afterRead !== undefined ? { afterRead: opts.afterRead } : {}),
  });
  const leafComps = entry.expected.comps.filter((c) => c.layers.every((l) => l.source?.kind !== 'precomp')).map((c) => c.id);
  for (const ec of entry.expected.comps) {
    const ac = entry.export.comps.find((c) => c.id === ec.id) as ExportComp;
    const irComp = doc.comps.find((c) => c.id === ec.id);
    if (irComp === undefined) continue;
    const others = ec.layers.map((l) => l.identity.token);
    const fps = ec.settings.fps;
    const compDoc = slim(doc, ec.id, []);
    const noTokens = new Set<string>();
    const emptyE = emptied(entry.expected, ec, noTokens), emptyA = emptied(entry.export, ac, noTokens);
    const shell = runner(compDoc, emptyE, emptyA, () => ({}));
    for (const move of compMoves(emptyA.comps.find((c) => c.id === ec.id) as ExportComp, ec)) if (take(move, { stretch: 100, fps, layer: 'comp' })) run(tallies, move, shell);
    for (const el of ec.layers) {
      const al = ac.layers.find((l) => l.identity.token === el.identity.token) as ExportLayer;
      const id = el.identity.token.slice(4);
      const layer = irComp.layers.find((l) => l.id === id) as Layer;
      const near_ = closure(layer, irComp);
      const tokens = new Set(near_.map((l) => `aeb:${l.id}`));
      const layerDoc = slim(doc, ec.id, near_);
      const e = emptied(entry.expected, ec, tokens), a = emptied(entry.export, ac, tokens);
      const live = (a.comps.find((c) => c.id === ec.id) as ExportComp).layers.find((l) => l.identity.token === el.identity.token) as ExportLayer;
      const was = structuredClone(live);
      const flat = el.source?.kind === 'shape' || el.source?.kind === 'text';
      const keyed = [...walked(al.props)].some(({ node }) => !isGroup(node) && (node.keys?.length ?? 0) > 0);
      const c: LayerMoves = { id, token: el.identity.token, layer, stretch: live.flags.stretch, fps, tallies };
      const streams = entry.gradients[el.identity.token];
      const paintNodes = new Map<PropertyGroup, PaintStops>();
      if (streams !== undefined) {
        let ordinal = -1;
        for (const { node } of walked(live.props)) {
          if (!isGroup(node) || !/ADBE Vector Graphic - G-(Fill|Stroke)/.test(node.mn)) continue;
          ordinal++;
          const stream = streams.find((s) => s.paint === ordinal);
          if (stream !== undefined) paintNodes.set(node, stream);
        }
      }
      const gradients = (): Record<string, PaintStops[]> => (streams === undefined ? entry.gradients : { ...entry.gradients, [el.identity.token]: streamsNow(live, paintNodes) });
      const matteSource = ec.layers.some((l) => l.flags.matte?.source === el.identity.token);
      const moves = function* (): Generator<Move> {
        yield* identityMoves(c, live, leafComps.filter((x) => x !== ec.id));
        const near2 = others.filter((t) => tokens.has(t));
        const free = near2.find((t) => t !== el.identity.token && ec.layers.every((l) => l.flags.matte?.source !== t) && ec.layers.find((l) => l.identity.token === t)?.flags.enabled === true);
        yield* flagMoves(c, live, was, el, flat, near2, matteSource, free);
        yield* timingMoves(c, live, was, el, keyed);
        yield* separationMoves(c, live);
        yield* markerMoves(markerLeaf(live), [{ id, pointer: '/markers' }], holdsLayer(el.identity.token, live, was, el), live.flags.stretch);
        for (const { node, path } of walked(live.props)) {
          const eNode = at(el.props, path);
          if (eNode === undefined) {
            yield* unwritten(id, node, path, fps);
            continue;
          }
          if (isGroup(node) && isGroup(eNode)) {
            yield* groupMoves(c, node, eNode, path);
            continue;
          }
          if (isGroup(node) || isGroup(eNode)) continue;
          if (node.type === 'NoValue') continue; // no value through the API: the stream is moved in stopMoves
          if (node.type === 'Custom') {
            tallyOf(tallies, 'custom leaf').limited++;
            continue;
          }
          yield* leafMoves(c, node, eNode, path);
        }
        yield* structureMoves(c, live, was, el);
        yield* stopMoves(c, live, streams);
      };
      const r = runner(layerDoc, e, a, gradients);
      const place: Place = { stretch: live.flags.stretch, fps, layer: el.source?.kind ?? 'none' };
      for (const move of moves()) if (take(move, place)) run(tallies, move, r);
    }
  }
  const whole = structuredClone(entry.export);
  const w = runner(doc, entry.expected, whole, () => entry.gradients);
  // a move of the whole document stands where its first row does: a comp's own, at the comp's rate, a comp some layer shows apart from one none does, and a layer's as a layer's moves stand
  const docPlace = (move: Move): Place => {
    const id = move.rows[0]?.id;
    const comp = entry.expected.comps.find((c) => c.id === id);
    if (comp !== undefined) return { stretch: 100, fps: comp.settings.fps, layer: entry.expected.comps.some((c) => c.layers.some((l) => l.source?.comp === comp.id)) ? 'nested comp' : 'comp' };
    const home = entry.expected.comps.find((c) => c.layers.some((l) => l.identity.token === `aeb:${id ?? ''}`));
    const layer = home?.layers.find((l) => l.identity.token === `aeb:${id ?? ''}`);
    return { stretch: layer?.flags.stretch ?? 100, fps: (home ?? entry.expected.comps[0])?.settings.fps ?? 0, layer: layer?.source?.kind ?? 'comp' };
  };
  for (const move of documentMoves(entry, whole)) if (take(move, docPlace(move))) run(tallies, move, w);
}

/** A leaf AE reports and the expected export lacks: no build wrote it, so it is held to AE's default, and off that it is a human's, kept in extra (P3-39). */
function* unwritten(id: string, node: PropertyGroup | RawProperty, path: string[], fps: number): Generator<Move> {
  if (isGroup(node) || typeof node.value !== 'number' || lookup(node.mn) === undefined || lookup(node.mn)?.default === undefined || lookup(node.mn)?.default === null) return;
  const was = node.value;
  yield { kind: 'unwritten leaf', rows: [{ id, path, kind: 'untyped' }], notTyped: true, stays: staysIn(id, () => node, fps, path), apply: () => void (node.value = stepped(was, 1, node.mn)), undo: () => void (node.value = was) };
}

function* groupMoves(c: LayerMoves, node: PropertyGroup, eNode: PropertyGroup, path: string[]): Generator<Move> {
  const { id, token } = c;
  const last = path[path.length - 1] as string;
  const pointer = /:\d+$/.test(last) ? groupPointerOf(node, path) : null;
  const inBuild = (f: (g: PropertyGroup) => unknown, want: () => unknown): NonNullable<Move['holds']> => (again) => {
    const l = layerIn(again, token);
    const g = l === undefined ? undefined : (at(l.props, path) as PropertyGroup | undefined);
    return g !== undefined && near(f(g), want(), 0) ? null : `the build reads ${JSON.stringify(g === undefined ? null : f(g))} against ${JSON.stringify(want())}`;
  };
  const row = (field: string, kind = 'group'): Row[] => [{ id, path, kind, ...(pointer === null ? {} : { pointer: `${pointer}/${field}` }) }];
  const o = node as unknown as Record<string, unknown>;
  const selector = node.mn === 'ADBE Text Selector';
  const staysGroup: NonNullable<Move['stays']> = (read) => (inExtraAt(layerOfDoc(read, id), path).some((g) => isGroup(g) && g.mn === node.mn) ? null : `${node.mn} is not in extra at ${path.join('/')}`);
  if (eNode.name !== undefined) yield fieldMove('group name', row('name'), o, 'name', `${node.name ?? ''}x`, { holds: inBuild((g) => g.name, () => node.name) });
  else if (pointer !== null && node.name !== undefined) {
    if (selector) yield fieldMove('selector name', row('name', 'untyped'), o, 'name', `${node.name}x`, { notTyped: true, stays: staysGroup });
    else yield fieldMove('unnamed item named', row('name'), o, 'name', `${node.name}x`, { holds: inBuild((g) => g.name, () => node.name) });
    // the name AE numbers an unnamed item by, of one, two or three digits, is no name of the human's; one a digit or a space off it is
    const base = lookup(node.mn)?.name;
    if (base !== undefined) {
      const unnamed: NonNullable<Move['holds']> = (_again, read) => (irAt(layerOfDoc(read, id) as Layer, `${pointer}/name`) === undefined ? null : `the document names it ${JSON.stringify(irAt(layerOfDoc(read, id) as Layer, `${pointer}/name`))}`);
      for (const n of [2, 10, 123]) yield fieldMove('unnamed item, AE number', [], o, 'name', `${base} ${n}`, { holds: unnamed });
      for (const name of [`${base}10`, `${base} 1a`]) {
        if (selector) yield fieldMove('selector name', row('name', 'untyped'), o, 'name', name, { notTyped: true, stays: staysGroup });
        else yield fieldMove('unnamed item named', row('name'), o, 'name', name, { holds: inBuild((g) => g.name, () => name) });
      }
    }
  }
  if (node.enabled !== undefined && pointer !== null) {
    const shape = path[0] === 'ADBE Root Vectors Group';
    yield fieldMove('group enabled', row('enabled', shape ? 'group' : 'untyped'), o, 'enabled', !node.enabled, shape ? { holds: inBuild((g) => g.enabled ?? true, () => node.enabled) } : { notTyped: true, stays: staysGroup });
  }
  if (eNode.attrs !== undefined && node.attrs !== undefined) {
    const attrs = node.attrs as Record<string, unknown>;
    const attr = (name: 'maskMode' | 'inverted' | 'locked'): NonNullable<Move['holds']> => all(inBuild((g) => g.attrs?.[name] ?? false, () => attrs[name] ?? false), underived(id));
    yield fieldMove('mask attrs', [{ id, pointer: `${pointer as string}/mode` }], attrs, 'maskMode', attrs['maskMode'] === 'ADD' ? 'SUBTRACT' : 'ADD', { holds: attr('maskMode') });
    yield fieldMove('mask attrs', [{ id, pointer: `${pointer as string}/inverted` }], attrs, 'inverted', !attrs['inverted'], { holds: attr('inverted') });
    yield fieldMove('mask attrs', [{ id, pointer: `${pointer as string}/locked` }], attrs, 'locked', !attrs['locked'], { holds: attr('locked') });
  }
}

/** The kinds a build can make, by the group each stands in: what mutation.test.ts holds the moves to. */
export const TYPED_GROUPS: readonly string[] = [...Object.values(ITEM_GROUP), ...Object.values(EFFECT_GROUP), ...Object.values(STYLE_GROUP)];

export interface Verdict {
  moves: number;
  held: number;
  wrong: unknown[];
  lost: unknown[];
  invalid: unknown[];
  falseRows: unknown[];
  unrecorded: unknown[];
}

/** What a run of the moves found, in the terms of mutation.test.ts and harness-gate.ts. */
export function verdictOf(tallies: Tallies): Verdict {
  const sum = (f: (t: Tally) => number): number => [...tallies.values()].reduce((n, t) => n + f(t), 0);
  const each = <T>(f: (t: Tally) => T[]): unknown[] => [...tallies].flatMap(([kind, t]) => f(t).slice(0, 3).map((w) => ({ kind, ...w })));
  return { moves: sum((t) => t.moves), held: sum((t) => t.held), wrong: each((t) => t.wrong), lost: each((t) => t.lost), invalid: each((t) => t.invalid), falseRows: each((t) => t.falseRows), unrecorded: each((t) => t.unrecorded) };
}
