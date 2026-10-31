// Lottie JSON shapes the lottie module reads and writes (Bodymovin 5.12.2 dialect, lottie-web 5.13.0 semantics; see
// docs/research/research-summary.md, section lottie-spec). The reader side is permissive: every field is optional and
// unknown, because foreign files are untrusted and lottie-web tolerates most omissions. The writer side always emits the
// fields lottie-web needs (st, sr, ip, op, the five ks members, a trailing tr in every gr, o on every fl and st, o and x on
// masks).
import type { AeirProject, ReportItem, RenderFont } from '../ir/types.ts';

/** A Lottie property: static `{a: 0, k: value}` or keyed `{a: 1, k: LottieKeyframe[]}`; `x` is an expression. */
export interface LottieProp {
  a?: 0 | 1;
  k: unknown;
  x?: string;
  ix?: number;
  sid?: string;
}

/** One keyframe. `o` and `i` are the segment's out and in handles (scalars or per-dimension arrays). */
export interface LottieKeyframe {
  t: number;
  s?: unknown;
  e?: unknown; // legacy end value (pre-5.5 files)
  o?: { x: number | number[]; y: number | number[] };
  i?: { x: number | number[]; y: number | number[] };
  h?: 0 | 1;
  to?: number[];
  ti?: number[];
}

export interface LottieShapePath {
  c: boolean;
  v: number[][];
  i: number[][];
  o: number[][];
}

/** A shape item (`ty` 'gr', 'sh', 'rc', 'el', 'sr', 'fl', 'st', 'gf', 'gs', 'mm', 'tm', 'rd', 'op', 'rp', 'tr', ...). */
export interface LottieShape {
  ty: string;
  nm?: string;
  mn?: string;
  hd?: boolean;
  bm?: number;
  [key: string]: unknown;
}

export interface LottieMask {
  mode: string;
  inv: boolean;
  pt: LottieProp;
  o: LottieProp;
  x: LottieProp;
  nm?: string;
}

export interface LottieEffectValue {
  ty: number;
  nm: string;
  mn?: string;
  ix: number;
  v: LottieProp;
}

export interface LottieEffect {
  ty: number;
  nm: string;
  mn?: string;
  ix?: number;
  en: 0 | 1;
  np?: number;
  ef: LottieEffectValue[];
}

export interface LottieTransform {
  a?: LottieProp;
  p?: LottieProp | { s: true; x: LottieProp; y: LottieProp; z?: LottieProp };
  s?: LottieProp;
  r?: LottieProp;
  o?: LottieProp;
  sk?: LottieProp;
  sa?: LottieProp;
}

export interface LottieTextDocument {
  s: number;
  f: string;
  t: string;
  j?: number;
  tr?: number;
  lh?: number;
  ls?: number;
  fc?: number[];
  sc?: number[];
  sw?: number;
  of?: boolean;
  ca?: number;
  sz?: number[];
  ps?: number[];
  /** On an all-caps document whose `t` the projection upper-cased: the string as typed. The engines ignore it; importLottie reads it. */
  typed?: string;
}

export interface LottieLayer {
  ty: number;
  nm?: string;
  ind?: number;
  parent?: number;
  ip: number;
  op: number;
  st: number;
  sr: number;
  ddd?: 0 | 1;
  bm?: number;
  hd?: boolean;
  ao?: 0 | 1;
  td?: number;
  tt?: number;
  tp?: number;
  ln?: string;
  ks: LottieTransform;
  hasMask?: boolean;
  masksProperties?: LottieMask[];
  ef?: LottieEffect[];
  sy?: Record<string, unknown>[];
  shapes?: LottieShape[];
  refId?: string;
  w?: number;
  h?: number;
  tm?: LottieProp;
  sc?: string;
  sw?: number;
  sh?: number;
  t?: { d: { k: { s: LottieTextDocument; t: number }[] }; p: Record<string, unknown>; m: Record<string, unknown>; a: Record<string, unknown>[] };
  [key: string]: unknown;
}

export interface LottieImageAsset {
  id: string;
  w: number;
  h: number;
  u: string;
  p: string;
  e: 0 | 1;
  nm?: string;
}

export interface LottieCompAsset {
  id: string;
  nm?: string;
  fr?: number;
  layers: LottieLayer[];
}

export type LottieAsset = LottieImageAsset | LottieCompAsset;

export interface LottieFont {
  fName: string;
  fFamily: string;
  fStyle: string;
  fWeight?: string;
  ascent?: number;
  origin?: number;
  fPath?: string;
}

/** One `chars[]` entry: a glyph outline at size 100 (Bodymovin convention). */
export interface Char {
  ch: string;
  size: number;
  style: string;
  fFamily: string;
  w: number; // advance at size 100, px
  data: { shapes?: LottieShape[] };
  /** On a kerned glyph (glyphs.ts): the character it draws. The engines ignore it; importLottie reads it back. */
  of?: string;
}

export interface LottieMarker {
  cm: string;
  tm: number;
  dr: number;
}

export interface LottieAnimation {
  v: string;
  fr: number;
  ip: number;
  op: number;
  w: number;
  h: number;
  nm?: string;
  ddd?: 0 | 1;
  assets: LottieAsset[];
  layers: LottieLayer[];
  fonts?: { list: LottieFont[] };
  chars?: Char[];
  markers?: LottieMarker[];
  meta?: Record<string, unknown>;
  slots?: Record<string, { p?: unknown }>;
}

export type Backend = 'canvaskit' | 'skottie-native' | 'browser';

export interface ProjectOptions {
  /** Font bytes for chars[] glyph outlines, matched to FontRef by id (render builds them from doc.fonts[].resolved.file). */
  fonts?: RenderFont[];
  /** Emit chars[] (default true; `--no-glyphs` turns it off). */
  glyphs?: boolean;
  /** Carry `expression` strings into Lottie `x` (default false: the preview never runs third-party code unasked). */
  expressions?: boolean;
  /** Images: 'named' (default) writes `u: '', p: '<asset id>.<ext>', e: 0` for the asset map; 'dataUrl' inlines `assetBytes`. */
  images?: 'named' | 'dataUrl';
  /** Asset id -> bytes, read only when images is 'dataUrl'. */
  assetBytes?: Record<string, Uint8Array>;
  /** Root comp id (default comps[0]). */
  comp?: string;
  /** When set, fidelity(lottie, backend) is appended to the report. */
  backend?: Backend;
}

export interface ProjectResult {
  lottie: LottieAnimation;
  report: ReportItem[];
  /** Image asset `p` name -> Asset.path, so the renderer can fill the asset map under the exact name the projection wrote. */
  files: Record<string, string>;
  /** fonts.list fName -> FontRef id: the asset-map key under which a renderer registers that font's bytes (CanvasKit
   * feeds every asset to its font manager), for text whose chars[] outlines are missing or turned off. */
  fontAssets: Record<string, string>;
}

export interface ImportOptions {
  /** Source file path recorded in meta.source.file. */
  file?: string;
  /** Document id (default newId('cl')). */
  id?: string;
  /** meta.created (default now). */
  created?: string;
  /** Reads an external image (`u` + `p`) relative to the Lottie file; lets the importer hash it. */
  readFile?: (relPath: string) => Uint8Array | undefined;
}

export interface ImportResult {
  doc: AeirProject;
  /** Decoded embedded images: Asset.path -> bytes (the CLI writes them beside the IR). */
  files: Record<string, Uint8Array>;
}
