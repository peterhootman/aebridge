// Small helpers the planner and applyPlan share: canonical JSON and decision ids, deterministic derived ids, and the
// handful of Animated<T> operations the plan rules need (static test, mapping values, translating a layer).
//
// Determinism: planIsolation must return the same decisions for the same document (section 3.2, idempotence), so nothing
// here reads the clock or a random source. New layers, comps, folders and footage items get `cl:` ids derived from a
// sha256 of what they are for, shaped like a ULID so isClId accepts them.

import { createHash } from 'node:crypto';
import type { AeKeyData, Animated, Authored, BakeInfo, Keyframe, Layer, PlanDecision, TextLayer, Vec2 } from '../ir/types.ts';

export function clone<T>(value: T): T {
  return structuredClone(value);
}

/** JSON with object keys sorted at every level, so equal values always serialize to the same text. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map((v) => canonical(v === undefined ? null : v)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Section 3.2: id = sha256 of kind + target + the params as emitted. */
export function decisionId(kind: PlanDecision['kind'], target: string, params: unknown): string {
  return sha256(kind + '\n' + target + '\n' + canonical(params));
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A `cl:` id for something the planner creates, derived from its role and the ids it hangs off. 26 Crockford base32
 * characters like a ULID (the first limited to 0..7, the ULID timestamp range), so isClId accepts it, and stable across
 * runs, so a second planIsolation recognizes what the first one made.
 */
export function derivedId(role: string, ...parts: string[]): string {
  const digest = createHash('sha256').update('aeb-plan\u0000' + role + '\u0000' + parts.join('\u0000'), 'utf8').digest();
  let bits = '';
  for (const byte of digest) bits += byte.toString(2).padStart(8, '0');
  let out = CROCKFORD[parseInt(bits.slice(0, 3), 2)] as string;
  for (let i = 0; i < 25; i++) out += CROCKFORD[parseInt(bits.slice(3 + i * 5, 8 + i * 5), 2)] as string;
  return 'cl:' + out;
}

// --------------------------------------------------------------------------------------------------- Animated<T>

export function isKeyed<T>(a: Animated<T>): a is Extract<Animated<T>, { keys: Keyframe<T>[] }> {
  return Array.isArray((a as { keys?: unknown }).keys);
}

/** The static value, or the first key's value of a keyed track (frame 0 for an import). */
export function firstValue<T>(a: Animated<T>): T {
  if (isKeyed(a)) {
    const first = a.keys[0];
    if (first === undefined) throw new Error('plan: a keyed track with no keys');
    return first.v;
  }
  return a.k;
}

/** True when the track is exactly the static value v (no keys, no expression). */
export function isStaticEqual(a: Animated<number>, v: number): boolean {
  return !isKeyed(a) && a.expression === undefined && Math.abs(a.k - v) < 1e-9;
}

/** Layer or group opacity that is not a plain static 100: a lower value, keys or an expression (the CT rule of section 2). */
export function opacityActive(a: Animated<number>): boolean {
  return !isStaticEqual(a, 100);
}

/**
 * Maps every value of a track. `speedScale` is the factor the value change applies to AE speeds: 1 for a translation (the
 * speeds and spatial tangents of an `ae` block are unchanged), k for a multiplication by k. Spatial tangents are kept. A
 * spring's authored from and to, and the anchors a bake record keeps, are values of the same track, so they map with it: the
 * next verb on the track and `aeb motion unbake` rebuild it from them, and a record left in the old space puts keys back there.
 */
export function mapAnimated<T>(a: Animated<T>, fn: (v: T) => T, speedScale = 1): Animated<T> {
  if (!isKeyed(a)) {
    const out: Animated<T> = { k: fn(a.k) };
    if (a.expression !== undefined) out.expression = a.expression;
    return out;
  }
  const out = clone(a);
  out.keys = a.keys.map((key) => {
    const next: Keyframe<T> = { ...clone(key), v: fn(key.v) };
    if (key.ae !== undefined && speedScale !== 1) next.ae = scaleAeSpeeds(key.ae, speedScale);
    return next;
  });
  mapAuthored(out.authored, fn);
  if (out.baked !== undefined) mapBakeRecord(out.baked, fn, speedScale);
  if (out.unbaked !== undefined) mapBakeRecord(out.unbaked, fn, speedScale);
  return out;
}

function mapAuthored<T>(authored: Authored | undefined, fn: (v: T) => T): void {
  if (authored?.kind !== 'spring') return;
  if (authored.from !== undefined && authored.from !== null) authored.from = fn(authored.from as T);
  if (authored.to !== undefined && authored.to !== null) authored.to = fn(authored.to as T);
}

/** The anchors and runs a bake keeps in BakeInfo.source, on a record the caller already owns. */
function mapBakeRecord<T>(info: BakeInfo, fn: (v: T) => T, speedScale: number): void {
  if (info.source === undefined) return;
  for (const key of info.source.keys) {
    key.v = fn(key.v as T);
    if (key.ae !== undefined && speedScale !== 1) key.ae = scaleAeSpeeds(key.ae, speedScale);
  }
  for (const run of info.source.runs) mapAuthored(run.authored, fn);
}

function scaleAeSpeeds(ae: AeKeyData, factor: number): AeKeyData {
  const out = clone(ae);
  out.easeIn = ae.easeIn.map((e) => ({ speed: e.speed * Math.abs(factor), influence: e.influence }));
  out.easeOut = ae.easeOut.map((e) => ({ speed: e.speed * Math.abs(factor), influence: e.influence }));
  return out;
}

export function addVec(p: Vec2, d: Vec2): Vec2 {
  return [p[0] + d[0], p[1] + d[1]];
}

/** Every key time of a track (none for a static track). */
export function keyTimes(a: Animated<unknown>): number[] {
  return isKeyed(a) ? a.keys.map((k) => k.t) : [];
}

/** Every key time of a layer's transform tracks. */
export function transformKeyTimes(layer: Layer): number[] {
  const t = layer.transform;
  const out = [...keyTimes(t.anchor), ...keyTimes(t.scale), ...keyTimes(t.rotation)];
  if ('separated' in t.position) out.push(...keyTimes(t.position.x), ...keyTimes(t.position.y));
  else out.push(...keyTimes(t.position));
  return out;
}

export function transformKeyed(layer: Layer): boolean {
  return transformKeyTimes(layer).length > 0;
}

/**
 * Moves a layer by d in its parent's space: position (joint, separated or keyed) and, for text, the placement target and
 * box top-left, which section 3.2 keeps in the parent's space beside `position`.
 */
export function translateLayer(layer: Layer, d: Vec2): void {
  if (Math.abs(d[0]) < 1e-12 && Math.abs(d[1]) < 1e-12) return;
  const pos = layer.transform.position;
  if ('separated' in pos) {
    layer.transform.position = { separated: true, x: mapAnimated(pos.x, (v) => v + d[0]), y: mapAnimated(pos.y, (v) => v + d[1]) };
  } else {
    layer.transform.position = mapAnimated(pos, (v) => addVec(v, d));
  }
  if (layer.kind === 'text') translatePlacement(layer, d);
}

function translatePlacement(layer: TextLayer, d: Vec2): void {
  const place = layer.place;
  if (place === undefined) return;
  place.target.baseline = addVec(place.target.baseline, d);
  if (place.boxTopLeft !== undefined) place.boxTopLeft = addVec(place.boxTopLeft, d);
}

/** The static anchor, position, scale and rotation of a layer at its first key (frame 0 of an import). */
export function staticTransform(layer: Layer): { anchor: Vec2; position: Vec2; scale: Vec2; rotation: number } {
  const t = layer.transform;
  const position: Vec2 = 'separated' in t.position ? [firstValue(t.position.x), firstValue(t.position.y)] : firstValue(t.position);
  return { anchor: firstValue(t.anchor), position, scale: firstValue(t.scale), rotation: firstValue(t.rotation) };
}

export function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

export function round6v(p: Vec2): Vec2 {
  return [round6(p[0]), round6(p[1])];
}
