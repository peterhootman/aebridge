// Types private to the figma module: the loose REST-shaped node the scene carries, the paint and effect shapes the importer
// reads, the importer's extended options and the injected dependencies (plan, fonts, raster). The contract types
// (FigmaScene, AebDump, DumpNode, ImportOptions, FetchOptions, FetchResult) live in src/ir/types.ts.
import type { AeirProject, BezierPath, FontRef, ImportOptions, PlanDecision, PlanOptions, ReportItem, Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';

export type { Mat2x3 };

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

/** A Figma paint as REST returns it (MCP paints are translated to this shape by normalize). */
export interface FPaint {
  type: string; // SOLID, GRADIENT_LINEAR, GRADIENT_RADIAL, GRADIENT_ANGULAR, GRADIENT_DIAMOND, IMAGE, EMOJI, VIDEO, PATTERN
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  color?: FColor;
  gradientHandlePositions?: { x: number; y: number }[];
  gradientStops?: { position: number; color: FColor }[];
  scaleMode?: string; // FILL, FIT, TILE, STRETCH (REST) or CROP (Plugin, translated to STRETCH)
  imageRef?: string;
  imageTransform?: Mat2x3;
  scalingFactor?: number;
  rotation?: number;
  filters?: Record<string, number>;
  [key: string]: unknown;
}

export interface FEffect {
  type: string; // DROP_SHADOW, INNER_SHADOW, LAYER_BLUR, BACKGROUND_BLUR, TEXTURE, NOISE, GLASS
  visible?: boolean;
  radius?: number;
  color?: FColor;
  offset?: { x: number; y: number };
  spread?: number;
  blendMode?: string;
  showShadowBehindNode?: boolean;
  [key: string]: unknown;
}

export interface FGeometry {
  path: string;
  windingRule?: string; // NONZERO, EVENODD (NONE on Plugin vectorPaths)
  overrideID?: number;
}

/** REST TypeStyle (the subset the importer reads; every field optional because overrides are partial). */
export interface FTypeStyle {
  fontFamily?: string;
  fontPostScriptName?: string | null;
  fontStyle?: string;
  fontWeight?: number;
  italic?: boolean;
  fontSize?: number;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  letterSpacing?: number; // px in REST
  letterSpacingUnit?: string; // aeb extension for MCP: 'PIXELS' | 'PERCENT'
  lineHeightPx?: number;
  lineHeightPercent?: number;
  lineHeightPercentFontSize?: number;
  lineHeightUnit?: string; // PIXELS, FONT_SIZE_%, INTRINSIC_%
  textCase?: string;
  textDecoration?: string;
  textAutoResize?: string;
  textTruncation?: string;
  maxLines?: number | null;
  paragraphSpacing?: number;
  paragraphIndent?: number;
  listSpacing?: number;
  fills?: FPaint[];
  [key: string]: unknown;
}

/**
 * One node of the scene: the REST DocumentNode shape (children nested) with the MCP-only facts kept beside it under aeb*
 * names (absoluteTransform keeps its Plugin name). Every field is optional because REST responses from older API versions
 * omit many of them; the importer checks before it reads.
 */
export interface FNode {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  locked?: boolean;
  children?: FNode[];
  relativeTransform?: Mat2x3;
  absoluteTransform?: Mat2x3;
  size?: { x: number; y: number };
  absoluteBoundingBox?: Box | null;
  absoluteRenderBounds?: Box | null;
  opacity?: number;
  blendMode?: string;
  isMask?: boolean;
  maskType?: string;
  clipsContent?: boolean;
  fills?: FPaint[];
  strokes?: FPaint[];
  strokeWeight?: number;
  strokeAlign?: string;
  strokeCap?: string;
  strokeJoin?: string;
  strokeMiterAngle?: number;
  strokeDashes?: number[];
  individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
  fillGeometry?: FGeometry[];
  strokeGeometry?: FGeometry[];
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  cornerSmoothing?: number;
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  booleanOperation?: string;
  effects?: FEffect[];
  layoutMode?: string;
  itemReverseZIndex?: boolean;
  layoutPositioning?: string;
  componentId?: string;
  componentSetId?: string;
  overrides?: unknown;
  characters?: string;
  style?: FTypeStyle;
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, FTypeStyle>;
  lineTypes?: string[];
  lineIndentations?: number[];
  // aeb extensions written by normalize (never present in a REST response)
  aebVectorPaths?: FGeometry[]; // MCP vectorPaths (windingRule NONE subpaths are stroke-only)
  aebMeasured?: { firstBaselineFromTop: number; aeAscent: number; lineHeightPx: number; contentHeight: number };
  aebExportPng?: { path: string; scale: number };
  aebGeometryError?: string;
  aebMaskedBy?: string;
  aebPointCount?: number;
  aebInnerRadius?: number;
  aebUnknown?: Record<string, unknown>;
  aebWarnings?: string[];
  [key: string]: unknown;
}

/** Options importFigma reads beyond ImportOptions (all optional; the CLI passes them from its flags). */
export interface FigmaImportOptions extends ImportOptions {
  /** --fallback svg: a node of a type the importer cannot build is built from scene.svgs[id] through importSvg (9.2) */
  fallback?: 'svg';
  /** where locally rasterized PNGs are written (default: a folder under os.tmpdir()) */
  assetDir?: string;
  /** ISO time for meta.created (golden tests pin it) */
  created?: string;
  /** --keep-empty: disables the no-paint skip of 10.21 */
  keepEmpty?: boolean;
  /** --keep: node names, `#<nodeId>` or `fig:<nodeId>` selectors exempt from the 10.21 skip */
  keep?: string[];
  /** --no-box-safety: no fixed-box extension (10.13) */
  noBoxSafety?: boolean;
  /** name for meta.name (default: the first frame's name) */
  name?: string;
  /** a FigmaMotion map for scene.motion (importMotion); motion is skipped when absent */
  motionMap?: import('./motion.ts').FigmaMotionMap;
  /** raster scale for locally rasterized paints (default 2) */
  rasterScale?: number;
  /** the command that imports this input past the layer budget, which only the caller can name (PLAN_FAILED prints it) */
  rerun?: string;
}

/** The style object handed to fonts.match / fonts.fallback: the REST TypeStyle fields that name a face. */
export interface FontStyleQuery {
  fontFamily: string;
  fontStyle: string;
  fontWeight: number;
  italic: boolean;
  fontPostScriptName: string | null;
}

export type ResolvedFont = NonNullable<FontRef['resolved']>;

/** The figmaBaselines result (fonts contract): line height, first baseline from the box top, line count. */
export interface FigmaBaselines {
  L: number;
  firstBaseline: number;
  lines: number;
}

/**
 * The functions importFigma calls in other modules (section 4: figma depends on plan, fonts and raster). They are injected
 * so the importer can run when a module is missing or stubbed; loadDeps() reads the real ones.
 */
export interface FigmaDeps {
  planIsolation?: (doc: AeirProject, opts: PlanOptions) => PlanDecision[];
  applyPlan?: (doc: AeirProject, decisions: PlanDecision[]) => AeirProject;
  rasterizePaint?: (paint: unknown, path: BezierPath[], size: Vec2, scale: number, opts?: { images?: Record<string, Uint8Array>; fillRule?: 'nonzero' | 'evenodd' }) => Promise<Uint8Array>;
  match?: (style: FontStyleQuery) => ResolvedFont | undefined;
  fallback?: (style: FontStyleQuery) => ResolvedFont | undefined;
  figmaBaselines?: (node: FNode, font: ResolvedFont | undefined, opts?: { lineCount?: number }) => FigmaBaselines;
  aeFirstBaseline?: (font: ResolvedFont, size: number) => { fromBoxTop: number };
  /** the fonts module's line-wrap prediction, used for TEXT_REFLOW_RISK (optional) */
  predictLines?: (text: string, font: ResolvedFont, size: number, opts: { width: number; letterSpacing?: number }) => { lines: string[] };
  /** the fonts module's ink extent of one laid-out line (runs in order), for FONT_METRICS_DIFFER (optional) */
  lineInk?: (runs: { text: string; font: ResolvedFont; size: number; letterSpacing?: number; features?: Record<string, boolean> }[]) => { left: number | null; right: number | null; advance: number; notdef?: number };
  /** the face's version string (name ID 5), for FONT_METRICS_DIFFER (optional) */
  fontVersion?: (font: ResolvedFont) => string | null;
  /** the fonts module's table of the builds Figma uses: non-null when this face of the family is another build (optional) */
  buildMismatch?: (family: string, version: string | null) => { fix: string; build: string; release: string; releaseUrl: string; installed: string } | null;
  /** True when the version of a family with a measured Figma build is that build: no build difference can exist. */
  isFigmaBuild?: (family: string, version: string | null) => boolean;
  /** src/svg importSvg, for the --fallback svg path */
  importSvg?: (text: string, opts: { name?: string; pixelScale?: 1 | 2 | 3 }) => AeirProject;
  /** which modules could not be loaded (reported once as MODULE_UNAVAILABLE) */
  missing?: string[];
}

export type Report = ReportItem[];
