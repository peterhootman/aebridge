// The way back from what AE holds to what the IR holds, value by value: the inverse of src/build/leaves.ts toNative, with the speed units of L-38,
// L-40 and P3-25 taken back. A changed leaf comes through here and only a changed one (P3-4): what did not move keeps the ancestor's own
// numbers, which nothing here could give back, since AE returns no handle, no `authored` and no `baked`.
import { flipKeys, keysReversed, trackInfoOf, trackSpeedUnit } from '../ae/track-info.ts';
import type { MatchRow } from '../ae/matchnames.ts';
import enums from '../ir/enums.json' with { type: 'json' };
import type { AeEase, AeKeyData, Handle, Keyframe, Layer, TextDocument, Vec2 } from '../ir/types.ts';
import { fontName, valueScale, type LeafContext } from '../build/leaves.ts';
import { aeToHandles } from '../shared/ease.ts';
import type { EaseKind } from '../shared/index.ts';
import { rawTypeInfo } from '../shared/kinds.ts';
import { BOX_AUTOFIT, runsUnread } from './tolerance.ts';

const BLEND_OF_INTEGER = new Map<number, string>();
for (const row of (enums as unknown as { blend: { ae: string; vector: number | null }[] }).blend) {
  if (row.vector !== null && row.vector !== undefined && !BLEND_OF_INTEGER.has(row.vector)) BLEND_OF_INTEGER.set(row.vector, row.ae);
}

export interface InverseContext extends LeafContext {
  idOf: (token: string) => string; // an identity token to the id the document knows it by
  nestedFps?: number; // a time remap's nested comp rate, where the layer is a precomp at another rate
  newFont: (name: string, face: { familyName?: string; styleName?: string } | undefined) => string; // a font the document does not hold, by its PostScript name
}

/** Frames from seconds: a time on a frame reads back within 6e-14 s below 512 s (L-28), so what is that close is that frame. */
export function toFrames(seconds: number, fps: number): number {
  const f = seconds * fps;
  const r = Math.round(f);
  return Math.abs(f - r) < 1e-6 ? r : f;
}

function fontId(name: unknown, ctx: InverseContext, face?: { familyName?: string; styleName?: string }): string {
  for (const [id] of ctx.fonts) if (fontName(id, ctx.fonts) === name) return id;
  return ctx.newFont(String(name), face);
}

const CAPS = new Set(['NORMAL', 'ALL', 'SMALL']);
const TEXT_FIELDS = ['text', 'font', 'size', 'tracking', 'leading', 'baselineShift', 'spaceAfter', 'spaceBefore', 'fill', 'stroke', 'justification', 'caps', 'box', 'runs'];
const JUSTIFICATIONS = new Set([0, 1, 2, 3, 4, 5, 6]);

/**
 * A native text document over what the IR held: only the attributes named move, an optional one AE no longer reports goes (a fill turned off, box text
 * made point text), and `was` keeps every other one. A change of text moves the runs off the characters they stood on, and a change of runs moves what a
 * run at 0 stood over, so each takes what follows it from AE (P3-29). Without `was` the whole document is read.
 */
export function textFromNative(native: Record<string, unknown>, ctx: InverseContext, was?: TextDocument, fields?: readonly string[]): TextDocument {
  const face = (native['ae'] as { fontObject?: { familyName?: string; styleName?: string } } | undefined)?.fontObject;
  const out = structuredClone(was ?? ({ text: '', font: '', size: 0, tracking: 0, leading: 0, justification: 0, runs: [] } as unknown as TextDocument));
  const named = new Set(fields ?? TEXT_FIELDS);
  if (named.has('text')) named.add('runs');
  if (named.has('runs')) for (const f of ['font', 'size', 'fill', 'tracking']) named.add(f);
  const present = (f: string): boolean => native[f] !== undefined;
  const asked = (f: string): boolean => named.has(f) && present(f);
  const optional = (f: 'fill' | 'stroke' | 'box' | 'baselineShift' | 'caps' | 'spaceAfter' | 'spaceBefore'): void => {
    if (named.has(f) && !present(f)) delete out[f];
  };
  if (asked('text')) out.text = String(native['text']);
  if (asked('font')) out.font = fontId(native['font'], ctx, face);
  for (const f of ['size', 'tracking', 'leading', 'baselineShift', 'spaceAfter', 'spaceBefore'] as const) if (asked(f)) out[f] = native[f] as number;
  if (asked('fill')) out.fill = (native['fill'] as number[]).slice(0, 3) as NonNullable<TextDocument['fill']>;
  if (asked('stroke')) {
    const s = native['stroke'] as { color: number[]; width: number; overFill: boolean };
    out.stroke = { color: s.color.slice(0, 3) as NonNullable<TextDocument['stroke']>['color'], width: s.width, overFill: s.overFill };
  }
  if (asked('justification') && JUSTIFICATIONS.has(native['justification'] as number)) out.justification = native['justification'] as TextDocument['justification'];
  if (asked('caps') && CAPS.has(native['caps'] as string)) out.caps = native['caps'] as NonNullable<TextDocument['caps']>;
  if (asked('box')) {
    const b = native['box'] as { size: Vec2; vAlign?: string; firstBaselineFromTop?: number; autoFit?: string };
    const box: NonNullable<TextDocument['box']> = { size: b.size.slice(0, 2) as Vec2, vAlign: b.vAlign === 'CENTER' || b.vAlign === 'BOTTOM' ? b.vAlign : 'TOP' };
    if (b.firstBaselineFromTop !== undefined) box.firstBaselineFromTop = b.firstBaselineFromTop;
    if ((BOX_AUTOFIT as readonly unknown[]).includes(b.autoFit)) box.autoFit = b.autoFit as NonNullable<NonNullable<TextDocument['box']>['autoFit']>;
    out.box = box;
  }
  for (const f of ['fill', 'stroke', 'box', 'baselineShift', 'caps', 'spaceAfter', 'spaceBefore'] as const) optional(f);
  if (named.has('runs') && !present('runs') && runsUnread(native) !== undefined) {
    // the exporter could not read the runs: the document keeps what it held, on the characters the text still has (a run may not reach past it, nor over a final break)
    const end = out.text.endsWith('\r') ? out.text.length - 1 : out.text.length;
    out.runs = out.runs.filter((r) => r.start < end).map((r) => ({ ...r, end: Math.min(r.end, end) }));
  }
  if (asked('runs')) {
    out.runs = (native['runs'] as Record<string, unknown>[]).map((r) => {
      const run: TextDocument['runs'][number] = { start: r['start'] as number, end: r['end'] as number };
      if (r['font'] !== undefined) run.font = fontId(r['font'], ctx);
      if (r['size'] !== undefined) run.size = r['size'] as number;
      if (r['fill'] !== undefined) run.fill = (r['fill'] as number[]).slice(0, 3) as NonNullable<typeof run.fill>;
      if (r['tracking'] !== undefined) run.tracking = r['tracking'] as number;
      return run;
    });
  }
  return out;
}

/** One native value (static or a key's) in IR units for a matchnames row: toNative read backwards. `was` is what the IR held, where a row's value does not say its own IR type. */
export function fromNative(row: MatchRow, v: unknown, ctx: InverseContext, was?: unknown): unknown {
  switch (row.type) {
    case 'Shape':
      return v;
    case 'TextDocument':
      return v !== null && typeof v === 'object' ? textFromNative(v as Record<string, unknown>, ctx, was as TextDocument | undefined) : v;
    case 'NoValue':
      return null;
    case 'LayerIndex':
      return typeof v === 'string' ? ctx.idOf(v) : v;
    default:
  }
  if (row.mn === 'ADBE Time Remapping' && typeof v === 'number') return v * (ctx.nestedFps ?? ctx.fps);
  if (typeof was === 'boolean') return row.mn === 'ADBE Vector Star Type' ? v === 1 : v !== 0;
  if (typeof was === 'string' || row.mn === 'ADBE Vector Grad Type' || row.mn === 'ADBE Vector Blend Mode') {
    if (row.mn === 'ADBE Vector Grad Type') return v === 2 ? 'radial' : 'linear';
    if (row.mn === 'ADBE Vector Blend Mode') return BLEND_OF_INTEGER.get(v as number) ?? was;
    return was;
  }
  if (Array.isArray(v)) {
    const dims = Array.isArray(was) ? was.length : row.type === 'Color' ? 3 : row.type === 'ThreeD' || row.type === 'ThreeDSpatial' ? 2 : v.length;
    return v.slice(0, dims);
  }
  if (typeof v === 'number') {
    const cal = row.calibration;
    if (cal && cal.appliedBy === 'emitter' && !cal.key.startsWith('commands.')) return v / ctx.scale(cal.key);
  }
  return v;
}

export function scaleSpeeds(ae: AeKeyData, f: number): AeKeyData {
  if (f === 1) return ae;
  const scaled = (list: AeEase[]): AeEase[] => list.map((e) => ({ ...e, speed: e.speed * f }));
  return { ...ae, easeIn: scaled(ae.easeIn), easeOut: scaled(ae.easeOut) };
}

/** Handles for a key list with the forward formulas (11.1), lossy on a zero-delta segment, where the `ae` block stays what is authoritative. */
function addHandles(keys: Keyframe<unknown>[], kind: EaseKind, fps: number): void {
  for (let k = 0; k + 1 < keys.length; k++) {
    const a = keys[k] as Keyframe<unknown>, b = keys[k + 1] as Keyframe<unknown>;
    if (!a.ae || !b.ae) continue;
    const seg = { from: a.v, to: b.v, dur: (b.t - a.t) / fps, kind, interpOut: a.ae.interpOut, interpIn: b.ae.interpIn, easeOut: a.ae.easeOut, easeIn: b.ae.easeIn, tanOut: a.ae.tanOut, tanIn: b.ae.tanIn };
    const pair = aeToHandles(seg as Parameters<typeof aeToHandles>[0]);
    if (pair.hold) {
      a.hold = true;
      continue;
    }
    a.easeOut = pair.out as Handle;
    b.easeIn = pair.in as Handle;
  }
}

/**
 * A keyed leaf's keys as the IR holds them: in the comp's order, times in frames, values in IR units, and speeds back in units per comp
 * second, each conversion the build made taken back in turn: the row's value scale, the unit of the track (L-38, L-40, P3-25) and a nested rate.
 */
export function keysFromNative(row: MatchRow, keys: readonly Keyframe<unknown>[], layer: Layer, pointer: string, compHeight: number, ctx: InverseContext, was?: unknown): Keyframe<unknown>[] {
  const ordered = keysReversed(layer.stretch) ? flipKeys(keys) : keys;
  const unit = trackSpeedUnit(pointer, layer, compHeight);
  const rate = row.mn === 'ADBE Time Remapping' && ctx.nestedFps !== undefined ? ctx.fps / ctx.nestedFps : 1;
  const back = unit / (valueScale(row, ctx) * rate);
  const out = ordered.map((k) => {
    const key: Keyframe<unknown> = { t: toFrames(k.t, ctx.fps), v: fromNative(row, k.v, ctx, was) };
    if (k.ae) {
      key.ae = scaleSpeeds(k.ae, back);
      const vec = (x: number[] | undefined): Vec2 | undefined => (x !== undefined && x.some((n) => n !== 0) ? [x[0] as number, x[1] as number] : undefined);
      const to = vec(k.ae.tanOut), ti = vec(k.ae.tanIn);
      if (to) key.to = to;
      if (ti) key.ti = ti;
    }
    return key;
  });
  const info = trackInfoOf(pointer, layer) ?? rawTypeInfo(row.type ?? 'Custom');
  if (info.kind !== 'hold') addHandles(out, info.kind, ctx.fps);
  return out;
}
