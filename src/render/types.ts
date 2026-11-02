// Types of the render module (ARCHITECTURE sections 4 and 8). CompareResult, BackendChoice, RenderFont and
// ReportItem are the IR's (src/ir/types.ts); everything here is local to render.
import type { BackendChoice, CompareResult, RenderFont, ReportItem } from '../ir/types.ts';
import type { Rect } from '../shared/types.ts';

export type { BackendChoice, CompareResult, RenderFont, ReportItem, Rect };

export type BackendName = BackendChoice['backend'];
export type BackendPref = 'auto' | BackendName;

/**
 * A Lottie document as render reads it. The projection (src/lottie) owns the full shape; render only touches the
 * fields named here and passes everything else through untouched.
 */
export interface LottieDoc {
  v?: string;
  fr: number;
  ip: number;
  op: number;
  w: number;
  h: number;
  nm?: string;
  layers: LottieLayer[];
  assets?: LottieAsset[];
  fonts?: { list?: LottieFontFace[] };
  chars?: { ch?: string; fFamily?: string; style?: string }[];
  [extra: string]: unknown;
}

export interface LottieLayer {
  ty: number;
  nm?: string;
  ind?: number;
  refId?: string;
  tp?: number;
  hd?: boolean;
  t?: { a?: unknown[]; d?: unknown; [extra: string]: unknown };
  ef?: { ty?: number; nm?: string }[];
  sy?: unknown[];
  shapes?: unknown[];
  [extra: string]: unknown;
}

export interface LottieAsset {
  id: string;
  p?: string;
  u?: string;
  e?: number;
  w?: number;
  h?: number;
  layers?: LottieLayer[];
  [extra: string]: unknown;
}

export interface LottieFontFace {
  fName: string;
  fFamily?: string;
  fStyle?: string;
  fPath?: string;
  origin?: number;
  [extra: string]: unknown;
}

export interface RenderOptions {
  /** Frame numbers relative to the animation's in-point (comp frames for a projection, which writes ip 0). */
  frames: number[];
  /** Output pixels per comp pixel (1 = the comp size). Integer multiples re-render; they never resample. */
  scale: number;
  /** Faces from doc.fonts[].resolved.file (fallback faces included); render never reads the font index. */
  fonts: RenderFont[];
  /** Image and font bytes keyed by the exact `p` name the projection wrote. */
  assets: Record<string, Uint8Array>;
  /** Backend preference; 'auto' runs pickBackend. */
  backend?: BackendPref;
  /** Overrides the built-in feature scan with the lottie module's fidelity(lottie, backend). */
  fidelity?: FidelityFn;
  /** Chrome or Edge executable for the browser backend; otherwise AEB_CHROME, @puppeteer/browsers, then known paths. */
  browserPath?: string;
  /** Launch timeout for the browser backend in ms (default 5000, section 8). */
  launchTimeoutMs?: number;
}

export interface RenderedFrame {
  frame: number;
  png: Uint8Array;
}

/**
 * What renderFrames returns: an async iterable of frames that also carries the backend actually used and the
 * report items gathered while rendering (fallbacks, substituted fonts, missing assets). Both are complete once
 * iteration finishes.
 */
export interface RenderStream extends AsyncIterable<RenderedFrame> {
  readonly report: ReportItem[];
  /** The backend that produced the frames; null until the first frame (or the end of an empty iteration). */
  readonly choice: BackendChoice | null;
  /** Engine identification for the manifest, e.g. 'skottie (canvaskit-wasm 0.42.0)'. */
  readonly engine: string;
  readonly width: number;
  readonly height: number;
}

export type FidelityFn = (lottie: LottieDoc, backend: BackendName) => ReportItem[];

/** The sidecar manifest.json of section 8. */
export interface RenderManifest {
  backend: BackendName;
  /** Why this backend: the choice pickBackend recorded (section 8, every manifest names its backend and the reason). */
  reason: string;
  engine: string;
  frames: number[];
  fps: number;
  size: [number, number];
  scale: number;
  fidelity: ReportItem[];
  report: ReportItem[];
  /**
   * Section 8: the support table for this backend, the docs/fidelity.json cells (yes, partial, no, unmeasured) of every
   * feature the scan found in this scene, with the table's version stamp. Written by the CLI (aeb render).
   */
  support?: { table: string; backend: BackendName; cells: Record<string, string> };
  /** With --sheet: the fallback-font count the contact sheet's header prints, and that header line. */
  sheet?: { fallbackTextLayers: number; fidelity?: number; header: string };
}

export interface CompareOptions {
  /** pixelmatch color threshold, OKLab HyAB distance (default 0.1). */
  threshold: number;
  /** The render multiple (frame pixels per comp pixel): rects are given in comp pixels and multiplied by this. */
  scale: number;
  /**
   * meta.pixelScale (comp px per source px, default 1): the geometric gates (shape leaves and D1 text) are in source px,
   * so they are multiplied by this; reported deltas stay in comp px.
   */
  pixelScale?: number;
  /** The windowed global gate (default 28 x scale). */
  maxWindowDiff?: number;
  /** Per-layer diff ratio above which a layer fails COMPARE_LAYER_DIFF (default 0.02). */
  layerRatio?: number;
  engine?: 'pixelmatch' | 'odiff';
  /** Opt-in box-filter resampling of the candidate to the reference size; recorded as resampled: true. */
  resample?: boolean;
  /** What COMPARE_SIZE_MISMATCH offers, from a caller with no --resample to pass. */
  sizeWayOut?: string;
  /** When set: diff.png, compare.json and crops/<layer>.png are written here. */
  outDir?: string;
  /** The comp background both images are composited over (default white). '#rrggbb', 0..255 or 0..1 triples. */
  background?: string | number[];
  /** Sliding window side of the global gate (default 16). */
  windowSize?: number;
  /**
   * Drawn leaf layers (comp pixels) for the geometric check; text leaves get the looser text gates. `gate: false`
   * measures the leaf without letting it fail the compare (a layer the backend shows differently). A text leaf's `fills`
   * (0..1, the document's fill and each run's) are the colours its coverage is read against (D1); without them the
   * reference pixel farthest from the colour around the rect stands in. A text leaf's `fontDelta` (comp px, signed:
   * TextPlacement.predicted.fontWidthDeltaPx, the importer's FONT_METRICS_DIFFER prediction) and `justify` (the IR
   * justification, 0 left, 1 right, 2 centre, 3 justified) let the D1 bbox gate allow that predicted width on the edge away
   * from the justification point and the shift gate half of it in that direction, and nothing else (decision R3, 12.7).
   * `gateNote` says why a leaf with `gate: false` is not gated when the reason is not a backend's (see motion-rects.ts).
   * Leaves run top of the stack first: a shape leaf whose centroid alone fails is read again without the leaves before it.
   */
  leaves?: { id: string; rect: Rect; text: boolean; gate?: boolean; gateNote?: string; fills?: [number, number, number][]; fontDelta?: number; justify?: number; em?: number }[];
  /**
   * The identity gates of a text leaf (ink ratio, local ink, colour position, stray ink, 12.7): on unless false. False for a
   * preview candidate: Skia draws its own ink, so those readings are kept and not gated. The shift is gated either way (R1b).
   */
  textIdentity?: boolean;
  /**
   * With `textIdentity` false and an After Effects reference: hold the ink total to the wide band of TEXT_STRENGTH (L-33). A preview
   * draws its own ink, not its own fades, and nothing else reads how strong a text is.
   */
  textStrength?: boolean;
  /**
   * Images already composited over a solid colour by their writer, such as AE's saveFrameToPng (every transparent
   * pixel carries the comp background, and a partly transparent pixel is S = C x a + bg x (1 - a)). They are unmatted
   * (C = (S - bg x (1 - a)) / a) before the compare composites them over `background`.
   */
  matte?: { reference?: string | number[]; candidate?: string | number[] };
  /**
   * Keep the ink of text leaves whose geometry passed in the pixel scores (the scoring before decision D1, for inspecting
   * glyph rasterization). The text verdicts are measured and gated either way.
   */
  textPixels?: boolean;
}

export interface SheetFrame {
  frame: number;
  png: Uint8Array;
}

export interface SheetOptions {
  fps: number;
  /** Scene name for the header strip. */
  title?: string;
  backend?: string;
  /** Comp size [w, h] for the header; defaults to the first frame's size. */
  size?: [number, number];
  /** Count of fidelity entries (BACKEND_CANNOT_SHOW and friends) printed in the header. */
  fidelityCount?: number;
  /** Text layers rendered in a fallback font; printed as `N text layers in fallback font` when above 0. */
  fallbackTextLayers?: number;
  /** Maximum tile width (default 320, section 8). */
  tileWidth?: number;
  /** Gutter between tiles (default 2). */
  gutter?: number;
  columns?: number;
  /** Tile background behind transparent pixels (default a light checkerboard). */
  background?: string | number[];
}

export interface SheetResult {
  png: Uint8Array;
  width: number;
  height: number;
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
  headerHeight: number;
  /** Top-left of each tile in sheet pixels, in input order. */
  tiles: { frame: number; x: number; y: number }[];
}

export interface GifOptions {
  /** Playback rate (default 10 fps, section 8). */
  fps?: number;
  /** Longest side limit in pixels (default 512). */
  maxSize?: number;
  /** Background composited under transparent pixels (default white). */
  background?: string | number[];
  /** 0 loops forever (default), -1 plays once, n repeats n times. */
  repeat?: number;
  /**
   * The comp's frame rate. With it, and a `frame` number on every input, each frame is held for its real comp time (so a
   * --every sampling plays at the comp's speed at any fps) and `fps` is ignored.
   */
  compFps?: number;
}

export interface Mp4Options {
  out: string;
  fps: number;
  background?: string | number[];
  /** 'auto' tries system ffmpeg, then h264-mp4-encoder when installed. */
  encoder?: 'auto' | 'ffmpeg' | 'h264-mp4-encoder';
  /** Explicit ffmpeg path; otherwise AEB_FFMPEG, then PATH and the Homebrew prefixes. */
  ffmpegPath?: string;
}

export interface Mp4Result {
  written: boolean;
  path?: string;
  encoder: 'ffmpeg' | 'h264-mp4-encoder' | 'none';
  report: ReportItem[];
}

export interface PreviewOptions {
  title?: string;
  fonts?: RenderFont[];
  /** Image bytes keyed by `p`; embedded as data URLs (e: 1), which only the preview and browser backend use. */
  assets?: Record<string, Uint8Array>;
  /** lottie-web source; default dist/vendor/lottie.min.js. */
  lottieJs?: string;
  autoplay?: boolean;
  loop?: boolean;
  /** Page and stage background. */
  background?: string;
}
