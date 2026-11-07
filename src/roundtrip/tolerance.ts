// What counts as a change (P3-5, amending 11.3): the measured noise of an export, never 11.3's table. Every rule below names what earned it
// (L-53): the control (test/roundtrip/control.test.ts) reads 0 of these on the bundles of the last exit, and each is moved past and inside in
// test/roundtrip/mutation.test.ts. The numbers come from src/motion/check.ts and src/motion/played.ts, which hold a build to the same export.
import { EXPORT_DEFAULTS } from '../ae/export-defaults.ts';
import { STYLE_DEFAULTS } from '../ae/style-defaults.ts';
import type { AeEase, AeKeyData, GradientStops, Keyframe } from '../ir/types.ts';
import { derivedNoise, eqAeNumber, lengthShare } from '../motion/check.ts';
import { KEY_TICK, type KeyPlace as PlayedPlace } from '../motion/played.ts';
import type { TrackInfo } from '../shared/index.ts';

/** Where a key stands. `builtAt` is the rate of the comp a build wrote it at, where that has moved (P3-37). */
export interface KeyPlace extends PlayedPlace {
  builtAt?: number;
}

/** One float32 ulp of the larger of two numbers. AE keeps values as float32 (p17 b_values), and an export reads within half of this of the double a build wrote, on every static and key value of 104 exports. */
export function floatStep(a: number, b: number): number {
  return 2 ** (Math.floor(Math.log2(Math.max(Math.abs(a), Math.abs(b), 1e-30))) - 23);
}

/** A value AE keeps: float32 against a double (p17 b_values). */
export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= floatStep(a, b);
}

/** Half a step of an 8-bit channel: a comp's background reads 8 bits, 0.97 as 0.96862745098039, 1.37e-3 off (P3-5, 44 bundles). */
export const BG_STEP = 0.5 / 255 + 1e-9;

export function sameBackground(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => Math.abs(x - (b[i] as number)) <= BG_STEP);
}

/** A path's vertices and tangents: AE reads one 3.3e-5 from the 3-decimal number a build wrote, near zero too (0.335 reads 0.33500671, UI Card), past float32 by 225 ulps. */
export const PATH_NOISE = 4e-5;

/**
 * What a reading is held to: an export against a build, or the second read, a build against a document that holds what AE did (P3-30). There the noise is the build's
 * own: a path goes to 3 decimals (build-doc roundPath), so a human's vertex comes back up to 5e-4 away, and a literal speed goes through the unit and back, an ulp away.
 */
export interface Reading {
  path: number;
  literal: number; // a share of a literal speed
  runs?: boolean; // the exporter read a character range's members, which an export older than ExportDoc.projectComps did not, and an IR document holds none
  heldOnly?: boolean; // only what the IR has a field for: the question a typed write asks
}

export const FROM_EXPORT: Reading = { path: PATH_NOISE, literal: 0 };
export const FROM_BUILD: Reading = { path: 5e-4 + PATH_NOISE, literal: 1e-12 };

/** A text fill: 0.086275 reads 0.08627999573946, 5e-6 off, past float32 by 670 ulps, on UI Card's text. */
export const TEXT_FILL_NOISE = 6e-6;

/** Gradient stops read from a blob: 234 stop values of the corpus's streams within 2e-8 of the IR (0.60000002 for 0.6), whose decimals the blob prints as eight (P3-17). */
export const STOP_NOISE = 2.5e-8;

/**
 * A comp's rate moved, and a key kept its seconds on the nearest tick of the new rate: 2.07e-5 s at worst on the way (p54, half of 29.97's tick), and a trip back one tick of 30
 * early, 3.26e-5 s. That is within the coarsest tick p33 reads, 1/23976 s, whatever the stretch, so a key's slack on such a comp gains one.
 */
export const RATE_TICK = KEY_TICK;

/**
 * A key's time, on the layer's own terms: one tick of AE's grain, stretched with the layer (L-47: 3.55e-5 s at 133, 1.233e-4 s at 730), and on a negative stretch 0.01 frame of the layer's rate early
 * (p43: 3.333e-4 s at -100 and 6.667e-4 s at -200, 30 fps). 1e-4 s, what a build is held to (timeSlack), is wider than any noise at stretch 100 and hid a move of two ticks. A rate that moved reads
 * at the rate a build wrote at and gains a tick (P3-37): a reversed layer's keys sit where that rate put them, and the new one's slack says nothing of it (sabotage [17]).
 */
export function timeRule(place: KeyPlace): number {
  const moved = place.builtAt !== undefined && !sameNumber(place.builtAt, place.fps);
  const size = Math.abs(place.stretch ?? 100) / 100;
  const grain = Math.max(1, size) * KEY_TICK;
  const early = (place.stretch ?? 100) < 0 ? (0.01 * size) / (place.builtAt ?? place.fps) : 0;
  return grain + early + (moved ? RATE_TICK : 0);
}

/** What a comp's duration or work area reads at a rate it did not have: AE snaps these up to whole frames, where keys keep seconds (P3-37, p54: 10 s reads 300 frames at 29.97). */
export function wholeFrames(seconds: number, fps: number): number {
  return Math.ceil(seconds * fps - FRAME_NOISE) + 0; // no -0, which a list holds to the sign
}

/** A whole frame's product in doubles: 4/3 s at 30 is 40.000000000000004, and a time on a frame reads back within 6e-14 s (L-28). */
const FRAME_NOISE = 1e-6;

function sameList(kind: 'plain' | 'color', a: unknown, b: unknown): boolean {
  if (typeof b === 'number') return typeof a === 'number' && sameNumber(a, b);
  if (!Array.isArray(b)) return a === b;
  return Array.isArray(a) && a.length === b.length && b.every((y, i) => sameList(kind, a[i], y));
}

function samePath(a: unknown, b: unknown, noise = PATH_NOISE): boolean {
  const pa = a as { closed?: unknown; v?: number[][]; i?: number[][]; o?: number[][] } | null;
  const pb = b as typeof pa;
  if (!pa || !pb || pa.closed !== pb.closed) return false;
  return (['v', 'i', 'o'] as const).every((f) => {
    const x = pa[f], y = pb[f];
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
    return y.every((p, n) => p.every((c, d) => Math.abs((x[n]?.[d] ?? NaN) - c) <= noise));
  });
}

interface RunStyle {
  font?: unknown;
  size?: unknown;
  fill?: unknown;
  tracking?: unknown;
}
const RUN_FIELDS: (keyof RunStyle)[] = ['font', 'size', 'fill', 'tracking'];

/** Per-character style of a native text document: the document's font, size, fill and tracking, then each run over it. */
export function perChar(doc: Record<string, unknown>, length: number): RunStyle[] {
  const base: RunStyle = {};
  for (const f of RUN_FIELDS) if (doc[f] !== undefined) base[f] = doc[f];
  const out: RunStyle[] = [];
  for (let i = 0; i < length; i++) out.push({ ...base });
  const runs = Array.isArray(doc['runs']) ? (doc['runs'] as Record<string, unknown>[]) : [];
  for (const r of runs) {
    const a = Math.max(0, Number(r['start']));
    const b = Math.min(length, Number(r['end']));
    for (let i = a; i < b; i++) for (const f of RUN_FIELDS) if (r[f] !== undefined) (out[i] as RunStyle)[f] = r[f];
  }
  return out;
}

function sameFill(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && b.every((y, i) => Math.abs((a[i] as number) - (y as number)) <= TEXT_FILL_NOISE);
}

/** What AE reads for an attribute a document does not list (`nativeTextDoc` leaves out what the IR does not hold). Absent from here: no such attribute is the default. */
const TEXT_DEFAULT: Readonly<Record<string, unknown>> = { baselineShift: 0, caps: 'NORMAL', spaceAfter: 0, spaceBefore: 0 };
const BOX_DEFAULT: Readonly<Record<string, unknown>> = { vAlign: 'TOP', autoFit: 'NONE', firstBaselineFromTop: 0 };

const withDefault = (table: Readonly<Record<string, unknown>>, field: string, v: unknown): unknown => v ?? table[field];

/** The IR's names of BoxAutoFitPolicy (the exporter's AEB.X.AUTOFIT_NAMES): HEIGHT is HEIGHT_CURSOR, and every policy but NONE fits the box's height to its text. */
export const BOX_AUTOFIT = ['NONE', 'HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'] as const;
export const fitsHeight = (autoFit: unknown): boolean => autoFit !== undefined && autoFit !== 'NONE' && (BOX_AUTOFIT as readonly unknown[]).includes(autoFit);

/** A box AE fits to its text keeps the width alone: lc-remap-03 built [139, 45] and reads [139, 30.8351402282715], on 4 of 4 box texts of a real export. */
function sameBox(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  const fitted = fitsHeight(a['autoFit']) && fitsHeight(b['autoFit']);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => {
    if (k === 'size' && fitted) return sameNumber((a[k] as number[])[0] as number, (b[k] as number[])[0] as number);
    return sameList('plain', withDefault(BOX_DEFAULT, k, a[k]), withDefault(BOX_DEFAULT, k, b[k]));
  });
}

/** One attribute of a text document, native on both sides, each held to AE's default where it does not list it. */
function sameTextField(field: string, a: unknown, b: unknown): boolean {
  if (field === 'fill') return sameFill(a, b);
  if (field === 'stroke') {
    const x = a as { color?: unknown; width?: number; overFill?: unknown } | undefined, y = b as typeof x;
    if (x === undefined || y === undefined) return x === y;
    return sameFill(x.color, y.color) && sameNumber(x.width as number, y.width as number) && x.overFill === y.overFill;
  }
  if (field === 'box') return sameBox(a as Record<string, unknown> | undefined, b as Record<string, unknown> | undefined);
  return sameList('plain', withDefault(TEXT_DEFAULT, field, a), withDefault(TEXT_DEFAULT, field, b));
}

/** A style field a run at the first character holds on an expected document, which leaves the document's own out (`nativeTextDoc`): the per-character walk reads it. */
function overRun(field: string, expected: Record<string, unknown>): boolean {
  if (!(RUN_FIELDS as string[]).includes(field) || expected[field] !== undefined) return false;
  return (Array.isArray(expected['runs']) ? (expected['runs'] as Record<string, unknown>[]) : []).some((r) => Number(r['start']) <= 0 && r[field] !== undefined);
}

/** What the runtime writes to every character of a text and a run reads where no default says it (60-text.jsx): the rest of a run's members are AE's own, and held to EXPORT_DEFAULTS. */
const RUN_WRITTEN: Readonly<Record<string, (d: Record<string, unknown>) => unknown>> = {
  leading: (d) => d['leading'],
  autoLeading: () => false,
  kerning: () => 0,
  baselineShift: (d) => d['baselineShift'] ?? 0,
  fontCapsOption: (d) => CAPS_OPTION[String(d['caps'] ?? 'NORMAL')],
  applyStroke: (d) => d['stroke'] !== undefined,
  strokeWidth: (d) => (d['stroke'] as { width?: number } | undefined)?.width ?? EXPORT_DEFAULTS.run.strokeWidth,
  strokeOverFill: (d) => (d['stroke'] as { overFill?: boolean } | undefined)?.overFill ?? EXPORT_DEFAULTS.run.strokeOverFill,
};
const CAPS_OPTION: Readonly<Record<string, string>> = { NORMAL: 'FONT_NORMAL_CAPS', ALL: 'FONT_ALL_CAPS', SMALL: 'FONT_SMALL_CAPS', ALL_SMALL: 'FONT_ALL_SMALL_CAPS' };

const sameMember = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number' ? sameNumber(a, b) : a === b);

/** What a run holds that the IR says nothing of: every member of a character range but the four a run has a field for (P3-39). A build writes none of them run by run, so each run is held to the whole document. */
function runMembersThatDiffer(actual: Record<string, unknown>, expected: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const length = typeof expected['text'] === 'string' ? (expected['text'] as string).length : 0;
  const chars = perChar(expected, length);
  for (const run of (Array.isArray(actual['runs']) ? actual['runs'] : []) as Record<string, unknown>[]) {
    for (const [member, fallback] of Object.entries(EXPORT_DEFAULTS.run)) {
      const got = run[member] ?? fallback;
      if (got === null) continue; // a number nobody wrote reads undefined on a range (p49)
      // a fill reads on a character the document or a run gave one, and a build that left the document's out at the first character says nothing of the others
      const want = member === 'applyFill' ? (chars[Number(run['start'])]?.fill !== undefined ? true : got) : member in RUN_WRITTEN ? (RUN_WRITTEN[member] as (d: Record<string, unknown>) => unknown)(expected) : fallback;
      if (!sameMember(got, want)) out.add(member);
    }
  }
  return [...out];
}

/** Members AE reads back from another: written through fontBaselineOption and fontCapsOption, and read-only themselves (p49). */
const FOLLOWERS = new Set(['superscript', 'subscript', 'allCaps', 'smallCaps']);

/** A document's members the IR has no field for, by AE's name: each held to AE's default, and on a text of several runs to the runs, where a member that stands per run lives. */
function documentMembersThatDiffer(actual: Record<string, unknown>, expected: Record<string, unknown>): string[] {
  const ae = (actual['ae'] ?? {}) as Record<string, unknown>;
  const was = (expected['ae'] ?? {}) as Record<string, unknown>;
  const split = Array.isArray(actual['runs']) && actual['runs'].length > 0;
  return Object.entries(EXPORT_DEFAULTS.text).flatMap(([member, fallback]) => {
    if (FOLLOWERS.has(member) || (split && member in EXPORT_DEFAULTS.run)) return [];
    return sameMember(ae[member] ?? fallback, was[member] ?? fallback) ? [] : [member];
  });
}

/** A text's box within its layer: a build centres it on the anchor, [-w/2, -h/2] of the size it wrote (60-text.jsx), which is 4 of 4 box texts of a real export. */
function boxMoved(actual: Record<string, unknown>, expected: Record<string, unknown>): boolean {
  const pos = (actual['ae'] as { boxTextPos?: number[] } | undefined)?.boxTextPos;
  const size = (expected['box'] as { size?: number[] } | undefined)?.size;
  return Array.isArray(pos) && Array.isArray(size) && !pos.every((p, i) => sameNumber(p, -(size[i] as number) / 2));
}

export interface TextDiff {
  fields: string[]; // attributes the IR has a field for
  notHeld: string[]; // what AE reports and no field can say
}

/** Whether the IR can say this value of an attribute: a text of two justifications reads -1, ALL_SMALL is no caps of the schema's, and a fit policy AE names that the exporter's table does not is none of the IR's. */
function holds(field: string, value: unknown): boolean {
  if (field === 'caps') return value === undefined || (TEXT_CAPS as readonly unknown[]).includes(value);
  if (field === 'box') {
    const fit = (value as { autoFit?: unknown } | undefined)?.autoFit;
    return fit === undefined || (BOX_AUTOFIT as readonly unknown[]).includes(fit);
  }
  return field !== 'justification' || (typeof value === 'number' && value >= 0);
}

const TEXT_CAPS = ['NORMAL', 'ALL', 'SMALL'] as const;

/**
 * A text document on both sides, by the union of what either lists, compared by attribute and, for runs, by character: AE's partition is its own, and one style over two
 * runs is no change. `ae` is AE's own reading of the same document: each member it holds is compared too, and what the IR has no field for comes back apart (P3-39).
 */
export function textDiff(actual: Record<string, unknown>, expected: Record<string, unknown>, reading: Reading = FROM_EXPORT): TextDiff {
  const fields: string[] = [];
  const notHeld = documentMembersThatDiffer(actual, expected);
  // the exporter could not read this text's runs (50-text.jsx textOut): no run is compared, and the document keeps the ones it held (TEXT_RUNS_UNREAD)
  const unread = runsUnread(actual) !== undefined;
  const text = typeof actual['text'] === 'string' ? (actual['text'] as string) : '';
  for (const f of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    if (f === 'runs' || f === 'ae' || overRun(f, expected)) continue;
    if (!sameTextField(f, actual[f], expected[f])) (holds(f, actual[f]) ? fields : notHeld).push(f);
  }
  if ((actual['ae'] as { autoLeading?: unknown } | undefined)?.autoLeading === true) notHeld.push('autoLeading');
  if (boxMoved(actual, expected)) notHeld.push('boxTextPos');
  if (reading.runs === true && !unread) notHeld.push(...runMembersThatDiffer(actual, expected));
  if (fields.includes('text') || unread) return { fields, notHeld: [...new Set(notHeld)] };
  const end = text.endsWith('\r') ? text.length - 1 : text.length;
  const a = perChar(actual, end), b = perChar(expected, end);
  for (let i = 0; i < end; i++) {
    const x = a[i] as RunStyle, y = b[i] as RunStyle;
    if (RUN_FIELDS.some((f) => (f === 'fill' ? !sameFill(x.fill, y.fill) : x[f] !== undefined && y[f] !== undefined && !sameList('plain', x[f], y[f])))) {
      fields.push('runs');
      break;
    }
  }
  return { fields, notHeld: [...new Set(notHeld)] };
}

/** Why the exporter sent no runs for a text document, where it could not read them: below 24.3, a scan past its budget, a range that threw. */
export function runsUnread(native: unknown): string | undefined {
  const why = ((native as { ae?: { runsUnread?: unknown } } | null | undefined)?.ae)?.runsUnread;
  return typeof why === 'string' ? why : undefined;
}

/** A leaf's value on both sides, by its RawProperty type. */
export function sameValue(type: string, a: unknown, b: unknown, reading: Reading = FROM_EXPORT): boolean {
  if (type === 'Shape') return samePath(a, b, reading.path);
  if (type === 'TextDocument') {
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
    const diff = textDiff(a as Record<string, unknown>, b as Record<string, unknown>, reading);
    return diff.fields.length === 0 && (reading.heldOnly === true || diff.notHeld.length === 0);
  }
  return sameList('plain', a, b);
}

function speedSame(got: number, want: number, literal: boolean, slack: number, moved: number, trip: number | null, reading: Reading): boolean {
  if (literal) return eqAeNumber(got, want) || (trip !== null && got === (want / trip) * trip) || Math.abs(got - want) <= reading.literal * Math.abs(want); // L-1, L-20, and an effect Point's trip through the source's height (p37)
  return Math.abs(got - want) <= 1e-3 * Math.max(1, Math.abs(want)) + slack + moved * Math.abs(want); // a derived speed: L-4, L-47
}

function influenceSame(got: number, want: number, literal: boolean): boolean {
  return literal ? eqAeNumber(got, want) : Math.abs(got - want) <= 1e-3 * Math.max(1, Math.abs(want));
}

function easeOf(list: AeEase[] | undefined, n: number): AeEase | undefined {
  return Array.isArray(list) ? (list[n] ?? list[0]) : undefined;
}

const FLAGS = ['temporalContinuous', 'temporalAutoBezier', 'spatialContinuous', 'spatialAutoBezier', 'roving'] as const;

/** Whether key k's ease, tangents and flags stand: only a BEZIER side has a speed of its own, and a side past the end reads speed 0 (p19). */
function aeBlockChanged(want: Keyframe<unknown>[], got: Keyframe<unknown>[], k: number, info: TrackInfo, place: KeyPlace, speedUnit: number, trip: number | null, reading: Reading): boolean {
  const wa = (want[k] as Keyframe<unknown>).ae as AeKeyData;
  const ga = (got[k] as Keyframe<unknown>).ae;
  if (!ga || ga.interpIn !== wa.interpIn || ga.interpOut !== wa.interpOut) return true;
  if (info.kind === 'hold') return false; // TEXT_DOCUMENT keys take no ease (p04)
  for (const flag of FLAGS) if ((ga[flag] ?? false) !== (wa[flag] ?? false)) return true; // a flag the build left to AE reads false, on every key of the corpus
  if (wa.roving !== true) {
    const rule = timeRule(place);
    for (const side of ['In', 'Out'] as const) {
      if ((side === 'In' ? wa.interpIn : wa.interpOut) !== 'BEZIER') continue; // a LINEAR side reads a chord AE works out, P3-5
      const wl = side === 'In' ? wa.easeIn : wa.easeOut, gl = side === 'In' ? ga.easeIn : ga.easeOut;
      const outer = side === 'In' ? k === 0 : k === want.length - 1;
      const literal = wa.temporalAutoBezier !== true;
      const slack = literal ? 0 : derivedNoise(info.kind, want as never, k) / Math.abs(speedUnit);
      const moved = literal ? 0 : lengthShare(want as never, got as never, [k - 1, k], place, rule);
      for (let n = 0; n < info.arity; n++) {
        const e = easeOf(wl, n), a = gl?.[n];
        if (!e || !a) return true;
        if (!influenceSame(a.influence, e.influence, literal)) return true;
        if (!speedSame(a.speed, outer ? 0 : e.speed, literal, slack, moved, trip, reading)) return true;
      }
    }
  }
  for (const field of ['tanIn', 'tanOut'] as const) {
    const wt = wa[field], gt = ga[field];
    // a tangent the build wrote none of reads 0 in every place: a human's reads as what it is
    if (!wt && !gt) continue;
    if (!(wt ?? gt ?? []).every((_, n) => sameNumber(gt?.[n] ?? 0, wt?.[n] ?? 0))) return true;
  }
  return false;
}

/** The ordinals of the keys that moved, both lists in the comp's order and `want` already in the layer's new time; every ordinal where the counts differ. */
export function keysThatDiffer(type: string, want: Keyframe<unknown>[], got: Keyframe<unknown>[], info: TrackInfo, place: KeyPlace, speedUnit: number, trip: number | null, reading: Reading = FROM_EXPORT): number[] {
  const n = Math.max(want.length, got.length);
  if (want.length !== got.length) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  const rule = timeRule(place);
  for (let k = 0; k < n; k++) {
    const w = want[k] as Keyframe<unknown>, g = got[k] as Keyframe<unknown>;
    const timeMoved = w.ae?.roving !== true && Math.abs(g.t - w.t) > rule; // AE gives a roving key its time, 0.4977 against 2 (6.5 step 8)
    if (timeMoved || !sameValue(type, g.v, w.v, reading) || (w.ae !== undefined && aeBlockChanged(want, got, k, info, place, speedUnit, trip, reading))) out.push(k);
  }
  return out;
}

/** Gradient stops, on the one reading of each side: a blob's eight decimals against the six a build wrote. */
export function sameStops(a: GradientStops, b: GradientStops): boolean {
  const near = (x: number, y: number): boolean => Math.abs(x - y) <= STOP_NOISE;
  return (
    a.color.length === b.color.length &&
    a.alpha.length === b.alpha.length &&
    a.color.every((s, i) => {
      const o = b.color[i] as GradientStops['color'][number];
      return near(s.pos, o.pos) && near(s.mid, o.mid) && s.rgb.every((c, n) => near(c, o.rgb[n] as number));
    }) &&
    a.alpha.every((s, i) => {
      const o = b.alpha[i] as GradientStops['alpha'][number];
      return near(s.pos, o.pos) && near(s.mid, o.mid) && near(s.a, o.a);
    })
  );
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Two values of one leaf in IR units, where the merge compares a document with the ancestor (P3-2, P3-5). An IR value says what it is by its own
 * fields, so the rules are those above: a path, a text document, stops, and float32 on every other number. An absent flag reads false, as a
 * build leaves one (a document may hold `ae.solo` false or not at all).
 */
export function sameIr(a: unknown, b: unknown): boolean {
  if (a === undefined || b === undefined) return (a ?? false) === (b ?? false);
  if (isObject(a) && isObject(b)) {
    if (Array.isArray(b['v'])) return samePath(a, b);
    if (typeof b['text'] === 'string') return sameValue('TextDocument', a, b) && sameValue('TextDocument', b, a); // a field reads from the expected side alone
    if (Array.isArray(b['color']) && Array.isArray(b['alpha'])) return sameStops(a as unknown as GradientStops, b as unknown as GradientStops);
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => sameIr(a[k], b[k]));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameIr(x, b[i]));
  return typeof a === 'number' && typeof b === 'number' ? sameNumber(a, b) : a === b;
}

/** A key's handles, where a key has no `ae` block to say the same: a document that never met a compile, and nothing the noise of AE can reach. */
function sameHandles(a: Keyframe<unknown>, b: Keyframe<unknown>): boolean {
  return sameIr(a.easeIn, b.easeIn) && sameIr(a.easeOut, b.easeOut) && sameIr(a.hold, b.hold);
}

/**
 * The ordinals of the keys that moved between two IR lists of one length, both in the comp's order, times in seconds on the layer's place and
 * speeds in the IR's units, which is why the unit is 1. Everything else is the export's rule (keysThatDiffer): a merge reads the same noise.
 */
export function irKeysThatDiffer(want: Keyframe<unknown>[], got: Keyframe<unknown>[], info: TrackInfo, place: KeyPlace): number[] {
  const sample = want[0]?.v ?? got[0]?.v;
  const type = isObject(sample) ? (Array.isArray(sample['v']) ? 'Shape' : typeof sample['text'] === 'string' ? 'TextDocument' : 'Custom') : 'plain';
  const moved = new Set(keysThatDiffer(type, want, got, info, place, 1, null));
  want.forEach((w, k) => {
    const g = got[k];
    if (g !== undefined && w.ae === undefined && !sameHandles(w, g)) moved.add(k);
  });
  return [...moved].sort((x, y) => x - y);
}

/** Whether a leaf nothing wrote reads AE's own default, so it is nobody's work; undefined where neither table says. A LayerIndex or MaskIndex that names nothing reads null. */
export function atDefault(mn: string, type: string, value: unknown, tableDefault: unknown): boolean | undefined {
  if (value === null) return true;
  const want = STYLE_DEFAULTS[mn] ?? tableDefault;
  if (want === undefined || want === null) return undefined;
  return sameValue(type, value, want);
}
