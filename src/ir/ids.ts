// Id grammar (ARCHITECTURE.md section 3.1) and id minting.
//
//   fig:<nodeId>          Figma-imported layers; instance-qualified ids (I12:3;4:5) kept intact
//   cl:<ulid>             Claude-created layers (newId('cl'))
//   ae:<ulid>             human layers and comps: derived from their AE id in Node (aeLayerId, aeCompId), since the exporter writes nothing (P3-28)
//   svg:<uuid5>           uuid5 of the element's xpath under SVG_ID_NAMESPACE
//   lt:<compIndex>:<ind>  Lottie: the comp's index in the assets list (0 for the root) then the layer ind
//
// Identity tokens are the same ids with an `aeb:` prefix (section 10.5): the first comment line of a layer in AE as a build writes it. A human may type
// around one, so a token is read as the first text of a comment that holds to this grammar, and what stands around it is the human's note (P3-28).

import { createHash } from 'node:crypto';
import { ulid } from 'ulid';

export type IdPrefix = 'fig' | 'cl' | 'ae' | 'svg' | 'lt';

// The uuid5 namespace every svg: id is derived under. Fixed for the life of the project: changing it renames every SVG layer.
export const SVG_ID_NAMESPACE = '7c3a9f2e-5b1d-4e8a-9c6f-2d4b8e1a7f35';

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const FIGMA_NODE_RE = /^I?\d+:\d+(;\d+:\d+)*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOTTIE_RE = /^\d+:\d+$/;

/** 'cl:' + ulid() by default. */
export function newId(prefix: 'cl' | 'ae' = 'cl'): string {
  return prefix + ':' + ulid();
}

/** RFC 4122 version 5 (SHA-1) uuid of `name` under `namespace`. */
export function uuid5(name: string, namespace: string = SVG_ID_NAMESPACE): string {
  const ns = namespace.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(ns)) throw new Error(`uuid5: namespace is not a uuid: ${namespace}`);
  const hash = createHash('sha1');
  hash.update(Buffer.from(ns, 'hex'));
  hash.update(Buffer.from(name, 'utf8'));
  const bytes = hash.digest().subarray(0, 16);
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The id of an SVG element from its xpath: 'svg:' + uuid5(xpath). */
export function svgId(xpath: string): string {
  return 'svg:' + uuid5(xpath);
}

/** The id of a Lottie layer: 'lt:' + the comp index (0 = root) + ':' + the layer ind. */
export function lottieId(compIndex: number, ind: number): string {
  return `lt:${compIndex}:${ind}`;
}

export function isFigId(id: string): boolean {
  return id.startsWith('fig:') && FIGMA_NODE_RE.test(id.slice(4));
}
export function isClId(id: string): boolean {
  return id.startsWith('cl:') && ULID_RE.test(id.slice(3));
}
export function isAeId(id: string): boolean {
  return id.startsWith('ae:') && ULID_RE.test(id.slice(3));
}
export function isSvgId(id: string): boolean {
  return id.startsWith('svg:') && UUID_RE.test(id.slice(4));
}
export function isLottieId(id: string): boolean {
  return id.startsWith('lt:') && LOTTIE_RE.test(id.slice(3));
}

/** The prefix of a well-formed id, or null when it matches no grammar. */
export function idPrefix(id: string): IdPrefix | null {
  if (isFigId(id)) return 'fig';
  if (isClId(id)) return 'cl';
  if (isAeId(id)) return 'ae';
  if (isSvgId(id)) return 'svg';
  if (isLottieId(id)) return 'lt';
  return null;
}

/** True when `id` matches one of the five grammars. */
export function isValidId(id: string): boolean {
  return idPrefix(id) !== null;
}

/** The identity token written as the first comment line of a layer in AE (section 10.5). */
export function toToken(id: string): string {
  if (!isValidId(id)) throw new Error(`toToken: not a layer id: ${id}`);
  return 'aeb:' + id;
}

/** The id behind an identity token, or null when the text is not one. */
export function fromToken(token: string): string | null {
  if (!token.startsWith('aeb:')) return null;
  const id = token.slice(4);
  return isValidId(id) ? id : null;
}

// The grammar above as a token in running text, after a line start or white space, with a Lottie comp's lt:comp:<ref>, the one id of a comp that is no layer's. AEB.X.TOKEN_RE in
// runtime/src/export/00-prelude.jsx is this one, and a test holds them equal.
const TOKEN_ID = String.raw`aeb:(fig:I?\d+:\d+(;\d+:\d+)*|(cl|ae):[0-9A-HJKMNP-TV-Z]{26}|svg:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|lt:(\d+:\d+|comp:\S+))`;
const TOKEN_TEXT = new RegExp(String.raw`(^|\s)(${TOKEN_ID})`);

export const TOKEN_SOURCE = TOKEN_TEXT.source;

/** A line that opens with a token, which the emitter writes and nothing else may. AEB.TOKEN_RE in runtime/src/builder/00-prelude.jsx is this one. A line that opens like one and does not hold to the grammar is a human's note (P3-36). */
export const TOKEN_HEAD = new RegExp(`^${TOKEN_ID}`);

/** The identity token a comment holds, wherever a note left it, or null. */
export function commentToken(comment: string): string | null {
  return TOKEN_TEXT.exec(comment.replace(/\r\n|\r/g, '\n').split('\n').find((line) => TOKEN_TEXT.test(line)) ?? '')?.[2] ?? null;
}

/**
 * A human's note with any token out of it: a build writes the first line, and the IR holds no token (11.2). As the exporter's splitComment does with the token it reads, a line a token
 * came out of is trimmed, and goes where nothing else stood on it; every other line stands as typed, an empty one or one at the head included.
 */
export function noteOf(comment: string): string {
  return comment
    .split(/\r\n|\r|\n/)
    .flatMap((line) => {
      let out = line;
      for (let m = TOKEN_TEXT.exec(out); m !== null; m = TOKEN_TEXT.exec(out)) out = `${out.slice(0, m.index)}${m[1] as string}${out.slice(m.index + m[0].length)}`;
      if (out === line) return [line];
      const rest = out.trim();
      return rest === '' ? [] : [rest];
    })
    .join('\r');
}

/** The id of a human layer, from its Layer.id: never in an ancestor (P3-2), so nothing needs it to persist in the project, and the digits read back as that id (P3-28). */
export function aeLayerId(layerId: number): string {
  return `ae:A${String(layerId).padStart(25, '0')}`;
}

/** The id of a human comp, from its CompItem.id, in a namespace of its own. */
export function aeCompId(itemId: number): string {
  return `ae:C${String(itemId).padStart(25, '0')}`;
}
