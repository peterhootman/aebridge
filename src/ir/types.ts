// The aebridge intermediate representation (ARCHITECTURE.md sections 3.2, 3.3 and 3.4).
//
// Conventions (section 3.1), repeated here because every field below relies on them:
// - Units: comp pixels (Figma logical px times meta.pixelScale), degrees clockwise-positive,
//   percent for scale and opacity, colors as sRGB floats 0..1 with alpha separate.
// - Spaces: `position` is in the parent's space (the parent layer's local space when `parent` is set,
//   else comp space, y down); `anchor` is layer-local. Shape paths, mask paths, rect positions and
//   gradient points are layer-local with the origin at the Figma node's top-left and the anchor at
//   [w/2, h/2]. Text layers pivot on the first baseline at the justification point.
// - Position values are 2-vectors on every layer; the emitter appends the third element AE wants
//   (ADBE Position is ThreeD_SPATIAL on 2D layers, measured, probe p04) and the exporter drops it.
// - Bezier tangents are relative to their vertex.
// - Time is frames at comp.fps, measured in composition time, on every layer and key.
// - layers[0] is AE layer 1 (top). Shape contents are in AE order (first item drawn last).
// - Ids are the one field every stage must preserve (grammar in ids.ts).
// - No IR key is an ES3 reserved word (easeIn and easeOut, never `in`).


export type Vec2 = [number, number];
export type RGB = [number, number, number];
export type Evidence = 'verified' | 'likely' | 'unverified' | 'measured';

export interface AeirProject {
  aeir: 1;
  id: string;
  meta: {
    name: string;
    generator: string;
    created: string;
    pixelScale: 1 | 2 | 3;
    source: SourceInfo;
    buildId?: string;
    aeTarget?: '24.0' | '24.6' | '25.1' | '26.5';
    layerBudgetForced?: true; // the import was told to go past the refuse budget (10.18) and did, so the build's own check lets this document pass; absent otherwise
  };
  folders: Folder[]; // project panel tree
  footage: Footage[];
  comps: Comp[]; // comps[0] is the main comp
  fonts: FontRef[];
  assets: Asset[]; // files on disk, by sha256
  calibration: CalibrationRef; // which calibration.json entries were assumed
  plan: PlanDecision[]; // every decision already materialized in this document, by stable id (planIsolation never re-emits one)
  merge?: MergeInfo; // written by merge, read by updatePlan (section 11.4); absent on a document that never went through a merge
  report: ReportItem[];
}

export interface MergeInfo {
  base: string; // buildId of the Snapshot the merge used
  aeSha256: string; // sha256 of the ae document (work/<name>.ae.aeir.json) as ingested
  // JSON pointer (layer-relative pointers prefixed by the layer id) -> who changed it and which value the merged document holds
  changed: Record<string, MergeChange>;
  humanLayers: string[]; // layers a human added: in the ae document and not in the ancestor
  deletedLayers: string[]; // ids the human deleted; never re-added by an update build
  // the sha256 of next as aeb merge read it, JSON.stringify of the document before its compile and plan: an update build rebuilds the ancestor from that file (P3-2)
  // and refuses one that changed since (UPDATE_INPUT_CHANGED). Absent on a merge with no next, and on one made before this field
  nextSha256?: string;
  // layers kept and disabled because next no longer holds them (NODE_REMOVED, and a planner helper that went): they stay in AE and in no later
  // ancestor, so the next round reads them through this list as kept and not as human-added
  removedLayers: string[];
}

// 'perKey' = a per-key merged list that differs from ae's readback
export interface MergeChange {
  ae: boolean;
  next: boolean;
  result: 'ae' | 'next' | 'base' | 'perKey';
  path?: string[]; // the live AE path as exported (P3-9), so an op addresses what AE holds without reading the ae document
  other?: unknown; // the losing side's full value behind a conflict marker (P3-18), or what next asked and nothing can write (P3-15)
  keys?: number[]; // on a track: the ordinals that moved, in the ancestor's order
  comp?: string; // on a new layer: the comp it goes into
  after?: string | null; // on a new layer: the id of the layer it goes directly below, null at the top of the stack
}

/** @discriminator kind */
export type SourceInfo =
  | {
      kind: 'figma';
      fileKey: string;
      version: string;
      nodeIds: string[];
      url?: string;
      access: 'mcp' | 'rest'; // which tier produced the scene
      // the chaining rule that matched (9.2): 'parent' for REST as received and for MCP dumps after normalize
      // composed inverse(parentAbsolute) * childAbsolute; 'container' only after the REST retry
      transformSpace: 'parent' | 'container';
      colorProfile?: 'SRGB' | 'DISPLAY_P3' | 'LEGACY' | 'UNKNOWN';
      // the main frame's absoluteRenderBounds relative to its absoluteBoundingBox (x, y <= 0 when effects or strokes spread
      // past the frame): Figma exports cover the render bounds, so a compare crops the reference at (-x, -y) x scale
      renderBounds?: { x: number; y: number; width: number; height: number };
    }
  | { kind: 'svg'; file: string; sha256: string }
  | { kind: 'lottie'; file: string; sha256: string; generator?: string }
  // base: the buildId of the snapshot readExport resolved from ExportDoc.buildId (aeb merge defaults --base to it);
  // after a merge, base and next name the merge's inputs, next relative to the merged document's folder; from: the ancestor's source (P3-4), so a
  // merged document keeps its fileKey, version and renderBounds; shifted, on an ae document: by layer id, where a human's item moved a group of
  // the build, the expected match path joined by '/' to the live one (P3-9), since the document's pointers are the build's; ids: the Layer.id and CompItem.id
  // the export read for every id, which is what an op addresses (P3-28); notHeld: what the second read found the document does not hold, by id and
  // pointer, which AE keeps and a merge must not write over (P3-30), with `members` where the row is on a static text document and names the ones it locks (P3-41);
  // exportSha256: the sha256 of JSON.stringify of the export the ingest read, which an update build finds and checks it by, since its ops address what that export read
  | { kind: 'ae'; appVersion: string; project?: string; exportedAt: string; base?: string; next?: string; from?: SourceInfo; shifted?: Record<string, Record<string, string[]>>; ids?: IdMap; notHeld?: { id: string; pointer: string; members?: string[] }[]; exportSha256?: string }
  // from: the scene's own source, kept through a motion pass (P2-22: build reads fileKey and version from it, the compare renderBounds)
  // seed: what Math.random was seeded from, written where the script drew from it or gave one (section 6), so a rerun can say it drew the same
  | { kind: 'motion'; script: string; base: string; from?: SourceInfo; seed?: string };

export interface Folder {
  id: string;
  name: string;
  parent?: string;
  label?: number;
  comment?: string;
}

export interface Footage {
  id: string;
  name: string;
  folder?: string;
  comment?: string;
  label?: number;
  source:
    | { kind: 'file'; asset: string; width: number; height: number; alpha: 'STRAIGHT' | 'PREMULTIPLIED' | 'IGNORE' }
    | { kind: 'solid'; color: RGB; width: number; height: number }
    | { kind: 'placeholder'; width: number; height: number };
  origin?: Origin;
}

export interface Asset {
  id: string;
  kind: 'image' | 'font' | 'preset';
  path: string;
  sha256: string;
  mime: string;
  w?: number;
  h?: number;
  // achieved raster scale of an exported PNG (2 = the file holds 2x pixels); the footage layer's Scale is
  // 100 * pixelScale / exportScale and is never inferred from the footage's pixel size (decisions row Raster export scale)
  exportScale?: number;
}

export interface Comp {
  id: string;
  name: string;
  folder?: string;
  comment?: string;
  label?: number;
  width: number;
  height: number;
  fps: number;
  durationFrames: number;
  bgColor: RGB;
  workArea?: [number, number];
  hideShyLayers: boolean;
  layers: Layer[];
  markers: Marker[];
  origin?: Origin;
  extra?: PropertyGroup[]; // a comp's settings and markers the IR has no field for, as a human left them (P3-39): AE keeps them, and an update leaves them alone
}

/** @discriminator kind */
export type Layer = ShapeLayer | TextLayer | FootageLayer | SolidLayer | NullLayer | PrecompLayer | AdjustmentLayer;

export interface LayerBase {
  id: string;
  name: string;
  figmaName?: string; // figmaName kept when a human renamed the layer
  role: 'content' | 'group' | 'matte' | 'crop' | 'stroke' | 'bg' | 'reference' | 'bgblur' | 'helper' | 'framestroke';
  parent?: string; // layer id in the same comp
  helperOf?: string; // set on every importer helper: the primary layer it belongs to (and its parent)
  inPoint: number; // composition frames
  outPoint: number; // composition frames
  startTime: number; // composition frames
  stretch?: number;
  ae: {
    label: number;
    comment?: string;
    shy: boolean;
    guide: boolean;
    locked: boolean;
    enabled: boolean;
    solo?: boolean;
    collapse?: boolean;
    motionBlur?: boolean;
    dimensionsSeparated?: boolean;
  };
  blend: BlendMode; // AE BlendingMode names
  transform: Transform;
  opacity: Animated<number>;
  matte?: { source: string; type: 'ALPHA' | 'ALPHA_INVERTED' | 'LUMA' | 'LUMA_INVERTED' };
  masks: Mask[];
  effects: Effect[];
  styles: LayerStyle[];
  markers: Marker[];
  extra?: PropertyGroup[]; // generic matchName trees the typed model does not cover
  isolate?: 'auto' | 'precomp' | 'stroke' | false; // motion API hint consumed by the isolation planner
  createdBy?: { stage: 'motion' | 'import' | 'ae'; script?: string }; // cl: layers record the script that made them
  origin?: Origin;
}

export interface Transform {
  anchor: Animated<Vec2>; // layer-local
  scale: Animated<Vec2>; // percent
  rotation: Animated<number>; // degrees, clockwise-positive
  // parent space; the separated form keys ADBE Position_0 and _1 as OneD properties
  position: Animated<Vec2> | { separated: true; x: Animated<number>; y: Animated<number> };
}

export interface ShapeLayer extends LayerBase {
  kind: 'shape';
  contents: ShapeItem[];
}
export interface TextLayer extends LayerBase {
  kind: 'text';
  doc: Animated<TextDocument>;
  animators: TextAnimator[];
  place?: TextPlacement;
  pivot: 'firstBaseline';
}
export interface FootageLayer extends LayerBase {
  kind: 'footage';
  footage: string;
  crop?: ImageCrop;
}
export interface SolidLayer extends LayerBase {
  kind: 'solid';
  footage: string;
}
export interface NullLayer extends LayerBase {
  kind: 'null';
}
export interface AdjustmentLayer extends LayerBase {
  kind: 'adjustment';
  footage: string;
}
export interface PrecompLayer extends LayerBase {
  kind: 'precomp';
  comp: string;
  timeRemap?: Animated<number>; // frames in the IR; the emitter converts to seconds
}

export type Animated<T> =
  | { k: T; expression?: string }
  | {
      keys: Keyframe<T>[];
      authored?: Authored;
      baked?: BakeInfo;
      // what unbake took off the track, so bake rebuilds identical keys (P2-24); any later key write drops it
      unbaked?: BakeInfo;
      expression?: string;
      // 'human' is set by the overlay and by merge when ae keys differ from the ancestor; the motion API refuses to rewrite it without { force: true }
      owner?: 'import' | 'motion' | 'human';
    };

export interface Keyframe<T> {
  t: number; // composition frames; advisory when ae.roving is true (AE assigns the time itself, measured p04)
  v: T;
  easeOut?: Handle; // cubic handles, Lottie convention: x in [0,1] time fraction, y value fraction, overshoot allowed (Lottie o and i)
  easeIn?: Handle;
  hold?: boolean;
  to?: Vec2; // spatial tangents relative to v (position only; the emitter appends 0 for AE's third element)
  ti?: Vec2;
  ae?: AeKeyData; // exact AE representation; authoritative when present; dropped on any edit of t or v
}

export interface Handle {
  x: number | number[]; // scalar for spatial and shape keys, per-dimension otherwise
  y: number | number[];
}

export interface AeKeyData {
  interpIn: 'LINEAR' | 'BEZIER' | 'HOLD';
  interpOut: 'LINEAR' | 'BEZIER' | 'HOLD';
  // 1 for OneD, COLOR, SHAPE and every spatial property (Position included, measured p04); 2 for TwoD; 3 for ThreeD (layer Scale)
  easeIn: AeEase[];
  easeOut: AeEase[];
  tanIn?: number[]; // spatial tangents as AE reports them (3 elements on ThreeD_SPATIAL, 2 on TwoD_SPATIAL)
  tanOut?: number[];
  roving?: boolean;
  temporalContinuous?: boolean;
  temporalAutoBezier?: boolean;
  spatialContinuous?: boolean;
  spatialAutoBezier?: boolean;
}

// AE units: value units per second (COLOR: 255 x RGBA delta norm per second; SHAPE: 1 per segment), influence 0.1..100
export interface AeEase {
  speed: number;
  influence: number;
}

/** @discriminator kind */
export type Authored =
  | { kind: 'penner'; name: string }
  | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'ae'; speedIn: number; influenceIn: number; speedOut: number; influenceOut: number }
  | {
      kind: 'spring';
      mass: number;
      stiffness: number;
      damping: number;
      velocity: number;
      from: unknown;
      to: unknown;
      at: number;
      settleFrame: number;
      clipped?: boolean;
    }
  | { kind: 'figmaSpring'; preset: 'GENTLE' | 'QUICK' | 'BOUNCY' | 'SLOW' | 'CUSTOM'; bounce?: number; calibrated: boolean }
  | { kind: 'morph'; from: string; to: string; correspondence: 'arclength' | 'index' }; // layer ids of the source and target paths

// manual: handle.bake() on keys no ease forced to bake
export type BakeKind = 'spring' | 'bounce' | 'elastic' | 'overshoot' | 'foreign-dense' | 'manual';

export interface BakeInfo {
  kind: BakeKind;
  from: number;
  to: number; // springs: the settle frame (section 7.3) unless clipped by dur or the comp end
  everyFrame: 1 | 2;
  smooth: boolean;
  settled?: 'threshold' | 'clipped' | 'compEnd';
  // absent when the two end keys and `authored` rebuild the track: one run between two keys. Present for several runs, keys
  // inside the range, or handles a bake replaced (overshoot, manual); holds what the bake replaced
  source?: BakeSource;
}

export interface BakeSource {
  keys: Keyframe<unknown>[]; // the keys inside [from, to] as written, handles included
  runs: BakeRun[]; // ascending and disjoint; a run starts and ends on one of `keys`
}

// One dense stretch of a baked track. No `authored`: bake samples `source.keys` (their handles) again
export interface BakeRun {
  kind: BakeKind;
  from: number;
  to: number;
  settled?: 'threshold' | 'clipped' | 'compEnd';
  authored?: Authored;
  // the spacing of this run, when a track holds two: absent, BakeInfo's everyFrame and smooth
  every?: 1 | 2;
  smooth?: boolean;
}

/** @discriminator kind */
export type ShapeItem =
  | ShapeGroup
  | PathItem
  | RectItem
  | EllipseItem
  | PolystarItem
  | FillItem
  | GradientFillItem
  | StrokeItem
  | GradientStrokeItem
  | MergeItem
  | TrimItem
  | RoundCornersItem
  | OffsetItem
  | RepeaterItem;

export interface ShapeItemBase {
  id: string;
  name: string;
  enabled: boolean;
  blend?: BlendMode;
  origin?: Origin;
}

export interface ShapeGroup extends ShapeItemBase {
  kind: 'group';
  items: ShapeItem[];
  // opacity = ADBE Vector Group Opacity, atomic (measured p05); importers put Figma node opacity here on single-layer nodes
  transform: {
    anchor: Animated<Vec2>;
    position: Animated<Vec2>;
    scale: Animated<Vec2>;
    rotation: Animated<number>;
    skew: Animated<number>;
    skewAxis: Animated<number>;
    opacity: Animated<number>;
  };
}

export interface PathItem extends ShapeItemBase {
  kind: 'path';
  path: Animated<BezierPath>;
  // AE Shape Direction (accepts 1, 2 and 3, measured p12); importers always write 1 (vertices verbatim); 2 and 3 only from
  // exporter read-back or from the motion API after a signed-area normalization; the Lottie projection maps 2 like 1
  // (Bodymovin reverses only for 3)
  direction: 1 | 2 | 3;
  // present when the path was baked from a rectangle with cornerSmoothing > 0 or unequal radii: the parameters squirclePath
  // needs to regenerate it (rect(n).smoothing and rect(n).radii in the motion API, SQUIRCLE_REGEN); smoothing rounded to 1e-4
  // at the import boundary
  squircle?: { size: Vec2; cornerRadii: [number, number, number, number]; smoothing: number };
}

export interface BezierPath {
  closed: boolean;
  v: Vec2[]; // equal lengths; tangents relative to their vertex
  i: Vec2[];
  o: Vec2[];
}

export interface RectItem extends ShapeItemBase {
  kind: 'rect';
  size: Animated<Vec2>;
  position: Animated<Vec2>; // layer-local, origin at the node's top-left
  roundness: Animated<number>;
  direction: 1 | 2 | 3;
  // [tl, tr, br, bl] source radii, kept for aeb ls and the Lottie projection; importers emit a RectItem only when the four radii
  // are equal and cornerSmoothing is 0 (roundness = that radius); otherwise they bake a PathItem with a squircle block
  cornerRadii?: [number, number, number, number];
}

// only for ELLIPSE with a full sweep and innerRadius 0; arcs and rings bake to PathItem (section 10.6)
export interface EllipseItem extends ShapeItemBase {
  kind: 'ellipse';
  size: Animated<Vec2>;
  position: Animated<Vec2>;
  direction: 1 | 2 | 3;
}

export interface PolystarItem extends ShapeItemBase {
  kind: 'polystar';
  star: boolean;
  points: Animated<number>;
  position: Animated<Vec2>;
  rotation: Animated<number>;
  outerRadius: Animated<number>;
  innerRadius?: Animated<number>;
  outerRoundness: Animated<number>;
  innerRoundness?: Animated<number>;
}

export interface FillItem extends ShapeItemBase {
  kind: 'fill';
  color: Animated<RGB>;
  opacity: Animated<number>; // percent
  fillRule: 1 | 2;
}

export interface StrokeItem extends ShapeItemBase {
  kind: 'stroke';
  color: Animated<RGB>;
  opacity: Animated<number>; // percent
  width: Animated<number>; // px
  cap: 1 | 2 | 3;
  join: 1 | 2 | 3;
  miterLimit: number;
  dashes?: { dash: Animated<number>; gap: Animated<number> }[]; // the runtime addProperty()s Dash n, Gap n and Offset before setValue (measured p12)
  dashOffset?: Animated<number>;
}

export interface GradientStops {
  color: { pos: number; mid: number; rgb: RGB }[];
  alpha: { pos: number; mid: number; a: number }[];
}

export interface GradientFillItem extends ShapeItemBase {
  kind: 'gradientFill';
  type: 'linear' | 'radial';
  start: Animated<Vec2>; // layer-local
  end: Animated<Vec2>;
  highlightLength?: Animated<number>;
  highlightAngle?: Animated<number>;
  stops: GradientStops; // static in v1: ADBE Vector Grad Colors is NO_VALUE for setValue (addKey works, v1.1 experiment)
  opacity: Animated<number>;
  fillRule: 1 | 2;
  preset?: string; // asset id of the generated .ffx
}

export interface GradientStrokeItem extends Omit<GradientFillItem, 'kind' | 'fillRule'>, Omit<StrokeItem, 'kind' | 'color'> {
  kind: 'gradientStroke';
}

export interface MergeItem extends ShapeItemBase {
  kind: 'merge';
  mode: 1 | 2 | 3 | 4 | 5; // enums.json `boolean`: Figma UNION 2, SUBTRACT 3, INTERSECT 4, EXCLUDE 5
}

export interface TrimItem extends ShapeItemBase {
  kind: 'trim';
  start: Animated<number>;
  end: Animated<number>;
  offset: Animated<number>;
  multiple: 1 | 2;
}

export interface RoundCornersItem extends ShapeItemBase {
  kind: 'roundCorners';
  radius: Animated<number>;
}

export interface OffsetItem extends ShapeItemBase {
  kind: 'offset';
  amount: Animated<number>;
  join: 1 | 2 | 3;
  miterLimit: number;
}

export interface RepeaterItem extends ShapeItemBase {
  kind: 'repeater';
  copies: Animated<number>;
  offset: Animated<number>;
  composite: 1 | 2;
  transform: ShapeGroup['transform'] & { startOpacity: Animated<number>; endOpacity: Animated<number> };
}

export interface Mask {
  id: string;
  name: string;
  mode: 'NONE' | 'ADD' | 'SUBTRACT' | 'INTERSECT' | 'LIGHTEN' | 'DARKEN' | 'DIFFERENCE';
  inverted: boolean;
  locked?: boolean;
  path: Animated<BezierPath>; // layer-local (a shape layer's masks live in the shape's own space, measured p12)
  opacity: Animated<number>;
  feather: Animated<Vec2>;
  expansion: Animated<number>;
  // one Mask per subpath; a mask list derived from compound geometry carries ADD and SUBTRACT modes per section 10.11 and lint checks it
  derivedFrom?: 'fillGeometry' | 'crop' | 'clip';
}

// Units: every effect and layer-style value in the IR is in AE units (px, degrees, the effect's own range); the importer applies
// calibration.json multipliers (blur, shadow) at import and records the key in calibration.assumed, so the emitter and the Lottie
// projection read the same numbers. The one exception is opacity: every `opacity` field below is 0..1, and the emitter scales per
// the matchnames.json row (255 for the Drop Shadow effect, the P10 scale for layer styles).
/** @discriminator kind */
export type Effect =
  // opacity 0..1 in the IR; the emitter writes alpha * 255 (raw scale, measured p06)
  | {
      kind: 'dropShadow';
      name?: string;
      color: Animated<RGB>;
      opacity: Animated<number>;
      direction: Animated<number>;
      distance: Animated<number>;
      softness: Animated<number>;
      shadowOnly?: boolean;
    }
  // blurriness is the AE value (Figma radius x the calibration multiplier, applied by the importer)
  | { kind: 'gaussianBlur'; name?: string; blurriness: Animated<number>; dimensions: 1 | 2 | 3; repeatEdge: boolean }
  | { kind: 'fill'; name?: string; color: Animated<RGB>; opacity: Animated<number> }
  | { kind: 'tint'; name?: string; black: Animated<RGB>; white: Animated<RGB>; amount: Animated<number> }
  | { kind: 'setMatte'; name?: string; source: string; channel: number; invert: boolean } // ADBE Set Matte3
  | {
      kind: 'motionTile'; // ADBE Tile
      name?: string;
      outputWidth: Animated<number>;
      outputHeight: Animated<number>;
      tileCenter: Animated<Vec2>;
      tileWidth: Animated<number>;
      tileHeight: Animated<number>;
    }
  | { kind: 'raw'; matchName: string; name?: string; params: { matchName: string; value: Animated<number | number[] | RGB> }[] }; // exporter read-back, --allow-raw, or an importer construction the typed model lacks (shared.backgroundBlurEffect: Gaussian Blur (Legacy))

// opacity 0..1 (the emitter scales it per the matchnames.json row, P10); size and distance in px
/** @discriminator kind */
export type LayerStyle =
  | { kind: 'innerShadow'; color: RGB; opacity: number; angle: number; distance: number; size: number; choke: number; blend?: string }
  | { kind: 'dropShadow'; color: RGB; opacity: number; angle: number; distance: number; size: number; spread: number; blend?: string }
  | { kind: 'raw'; group: string; params: { matchName: string; value: number | number[] }[] };

export interface TextDocument {
  // '\r' paragraph breaks ('\n' reads back as '\r', measured p03), '\u0003' forced line breaks; LOWER and TITLE case already
  // applied; list bullets or numbers already prefixed
  text: string;
  font: string; // FontRef id
  size: number; // px
  fill?: RGB;
  stroke?: { color: RGB; width: number; overFill: boolean };
  tracking: number;
  leading: number; // explicit px leading; autoLeading is always false (setting leading turns it off, measured p03)
  baselineShift?: number;
  // index into src/ir/enums.json `justification`: 0 LEFT_JUSTIFY, 1 RIGHT_JUSTIFY, 2 CENTER_JUSTIFY, 3 FULL_JUSTIFY_LASTLINE_LEFT,
  // 4 FULL_JUSTIFY_LASTLINE_RIGHT, 5 FULL_JUSTIFY_LASTLINE_CENTER, 6 FULL_JUSTIFY_LASTLINE_FULL (AE ParagraphJustification names;
  // the table also carries the Lottie `j` value per row)
  justification: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  caps?: 'NORMAL' | 'ALL' | 'SMALL';
  spaceAfter?: number;
  spaceBefore?: number;
  // firstBaselineFromTop: absolute px, written to boxFirstBaselineAlignmentMinimum on 24.6+ (measured p03)
  // autoFit: HEIGHT is Figma's auto height, which a build writes as HEIGHT_CURSOR; the other two policies are AE's names, which a human sets and a round trip keeps
  box?: { size: Vec2; vAlign: 'TOP' | 'CENTER' | 'BOTTOM'; firstBaselineFromTop?: number; autoFit?: 'NONE' | 'HEIGHT' | 'HEIGHT_PRECISE_BOUNDS' | 'HEIGHT_BASELINE' };
  // characterRange on AE 24.3+; decorations become helper shapes
  runs: {
    start: number;
    end: number;
    font?: string;
    size?: number;
    fill?: RGB;
    tracking?: number;
    caps?: TextDocument['caps'];
    decoration?: 'UNDERLINE' | 'STRIKETHROUGH';
  }[];
}

// target is always the first baseline at the justification point, in the parent's space, and equals transform.position;
// boxTopLeft is the box's top-left in the parent's space (static), kept for bounds() and the preview;
// predicted.firstBaselineFromTop is what the runtime writes to boxFirstBaselineAlignmentMinimum and what sets the anchor's y
export interface TextPlacement {
  target: { baseline: Vec2 };
  boxTopLeft?: Vec2;
  // aeFirstBaselineFromTop = fonts.aeFirstBaseline (AE's own hang, the seed below 24.6 and under CENTER and BOTTOM);
  // boxSafetyPx = the fixed-box extension of 10.13, 0 when none; boxWidenPx = how much wider box.size[0] is than the source
  // box because the resolved face lays a line out a little wider than the source did (absent when not widened);
  // fontWidthDeltaPx = the installed face's predicted ink width minus Figma's own ink width for this text, comp px, signed
  // (positive: the installed face sets it wider), written by the importer only with FONT_METRICS_DIFFER (over 0.5 source px);
  // the compare allows that much on the edge away from the justification point (decision R3, 10.13 and 12.7)
  predicted: {
    firstBaselineFromTop: number;
    lineCount: number;
    aeFirstBaselineFromTop: number;
    lineHeightPx: number;
    contentHeight: number;
    boxSafetyPx: number;
    boxWidenPx?: number;
    fontWidthDeltaPx?: number;
  };
  hardWrapped: boolean;
  dropped?: ('TEXT_LIST_DROPPED' | 'TEXT_TRUNCATION_DROPPED' | 'TEXT_ASTRAL_REPLACED' | 'TEXT_LINE_SEPARATOR_REPLACED')[];
}

// Phase 2. matchNames measured on 26.5 (probe p06, probes/results/26.5-mac/matchname-tables.md) and seeded from Bodymovin's
// textAnimatorHelper.jsx (verified source): 'ADBE Text Animators' > 'ADBE Text Animator' > { 'ADBE Text Selectors' >
// 'ADBE Text Selector' (Percent or Index Start/End/Offset, 'ADBE Text Range Advanced' with Units, 'ADBE Text Range Type2', Mode,
// Amount, Shape, Smoothness, Ease High/Low, Randomize Order, Random Seed), 'ADBE Text Animator Properties' > 'ADBE Text Opacity',
// 'ADBE Text Position 3D' (ThreeD_SPATIAL), 'ADBE Text Scale 3D' (ThreeD), 'ADBE Text Rotation', 'ADBE Text Tracking Amount'
// (with 'ADBE Text Track Type', AE's sibling that nothing writes, p17), 'ADBE Text Fill Color', 'ADBE Text Stroke Width',
// 'ADBE Text Line Spacing' (TwoD) }. The same ease-arity rule as layer properties applies (section 6.5).
export interface TextAnimator {
  name: string;
  selectors: RangeSelector[];
  props: Partial<
    Record<'opacity' | 'position' | 'scale' | 'rotation' | 'tracking' | 'fillColor' | 'strokeWidth' | 'lineSpacing', Animated<number | number[] | RGB>>
  >;
}

export interface RangeSelector {
  start: Animated<number>;
  end: Animated<number>;
  offset: Animated<number>;
  units: 1 | 2;
  basedOn: 1 | 2 | 3 | 4;
  shape: 1 | 2 | 3 | 4 | 5 | 6;
  mode: 1 | 2 | 3 | 4 | 5 | 6;
}

export interface ImageCrop {
  mode: 'FILL' | 'FIT' | 'STRETCH' | 'TILE';
  // image px -> the node's px at pixelScale, 2x3 row-major; the footage layer's transform already carries it (its own
  // space is the image's pixel grid, runtime/70-footage), so bounds, the projection and the runtime never apply it again
  placement: [number, number, number, number, number, number];
  // default 'matte': a '» name crop' matte layer with helperOf = the image and parent = the image's parent, never the image
  // (decisions row Importer helper layers); 'mask' only when the planner sees no keys on the image layer's transform at build time
  by: 'matte' | 'mask' | 'none';
  maskPath?: BezierPath; // footage pixel space (inverse of placement applied to the node-space crop path)
  matteLayer?: string;
  rotation?: number;
  scalingFactor?: number;
}

export interface Marker {
  t: number; // composition frames
  comment: string;
  duration?: number; // frames
  label?: number;
  params?: Record<string, string>;
  protected?: boolean;
}

export interface FontRef {
  id: string;
  family: string;
  style: string;
  weight: number;
  italic: boolean;
  postScriptName: string | null;
  resolved?: {
    file: string;
    faceIndex: number;
    psName: string;
    stage: 'ps' | 'family-style' | 'normalized' | 'weight' | 'variable' | 'unresolved';
    candidates: string[];
    metrics: { upm: number; asc: number; desc: number; lineGap: number; capHeight: number; xHeight: number };
    /** No installed face is the requested one: the nearest weight, italic and width that stood in (FONT_MATCH_APPROXIMATE). */
    approximate?: { weight: number; italic: boolean; remainder: string };
  };
}

export interface PropertyGroup {
  mn: string;
  name?: string;
  enabled?: boolean;
  attrs?: MaskAttrs; // a Mask Atom's attributes, which are not properties (P3-17); absent on an export older than this field
  children: (PropertyGroup | RawProperty)[];
}

export interface MaskAttrs {
  maskMode?: string; // the MaskMode enum name, the IR's Mask.mode
  inverted?: boolean;
  locked?: boolean;
  // these three only where they differ from AE's default (src/ae/export-defaults.ts, P3-39)
  rotoBezier?: boolean;
  maskFeatherFalloff?: string;
  maskMotionBlur?: string;
}

export interface RawProperty {
  mn: string;
  type:
    | 'OneD'
    | 'TwoD'
    | 'TwoDSpatial'
    | 'ThreeD'
    | 'ThreeDSpatial'
    | 'Color'
    | 'Shape'
    | 'TextDocument'
    | 'LayerIndex'
    | 'MaskIndex'
    | 'Custom'
    | 'NoValue';
  value?: unknown;
  keys?: Keyframe<unknown>[];
  expression?: string;
  expressionOff?: string; // exports only: an expression a human switched off, which plays nothing and stands in the project (P3-39)
  expressionError?: string; // exports only: what AE says of an enabled expression it evaluated, where it fails (section 6, p55): the ingest's EXPRESSION_ERROR
  played?: PlayedReadings; // exports only: what AE plays between the keys, read by the exporter (L-39)
}

// valueAtTime(t, true), before any expression (L-49), inside the segments of a keyed track, written by aeb-export.jsx and judged by the played tier of `aeb motion
// verify`. A row is [k, r0, r1, ...]: segment k to k + 1 (0-based), one AE-native value per entry of `at`, each at that fraction of the
// segment. A segment leaving a HOLD has no row, and a track past 3,000 segments is read every `every` segments.
export interface PlayedReadings {
  at: number[];
  every: number;
  rows: unknown[][];
}

// one of the AE BlendingMode enum names (NORMAL, MULTIPLY, SCREEN, ...); gen-schema.ts injects the enum from src/ir/enums.json
// `blendingMode` (the complete AE list; the `blend` table maps Figma blend name -> AE BlendingMode name -> Lottie bm)
export type BlendMode = string;

// ---------------------------------------------------------------------------------------------------------------------
// 3.3 Extension and metadata fields. Origin is the only place Figma-only, SVG-only and Lottie-only facts live. Emitters never
// read it; importers, the isolation planner, merge, reports and the motion API do.
// ---------------------------------------------------------------------------------------------------------------------

export interface Origin {
  figma?: {
    fileKey: string;
    nodeId: string;
    version: string;
    type: string;
    componentId?: string;
    componentSetId?: string;
    // REST shape, Figma px; the AABB cross-check of 3.5 and bounds() read them
    absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
    // set by parentTo through an animated chain: the layer now sits where that chain lands, so the Figma box no longer says where
    // it belongs and lint reports AABB_UNCHECKED (L-10)
    boxRebased?: true;
    // TEXT_REFLOW_RISK uses round(renderBounds.h / L)
    absoluteRenderBounds?: { x: number; y: number; width: number; height: number } | null;
    size?: { x: number; y: number }; // text only: the node's own size, Figma px; bounds() tells a turned node by it
    clipsContent?: boolean;
    blendMode?: string;
    opacity?: number;
    strokeAlign?: 'INSIDE' | 'OUTSIDE' | 'CENTER';
    strokeTrick?: 'coverInner' | 'mask' | 'helper' | 'perSide';
    cornerSmoothing?: number; // rounded to 1e-4 at the boundary
    cornerRadii?: [number, number, number, number]; // [tl, tr, br, bl]
    layoutMode?: string;
    isMask?: boolean;
    maskType?: 'ALPHA' | 'VECTOR' | 'LUMINANCE';
    visible?: boolean;
    individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
    arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
    overrides?: unknown;
    paint?: unknown; // the raw Paint for anything rasterized or approximated
    flattenedPath?: BezierPath[]; // Figma's resolved fillGeometry for booleans (preview uses it)
    name?: string; // the Figma name, recorded only when a collision in the import comp suffixed the layer name
    cornerClip?: true; // on the `▨ <frame> corners` STENCIL_ALPHA layer that clips a top-level frame's composite to its rounded corners
    // the drawn geometry is baked from strokeGeometry, an arc, a star or polygon, or a LINE centreline, so it legitimately
    // differs from Figma's box (lint checks the node box through the chain instead, AABB_NODE_BOX)
    geometryBaked?: 'strokeGeometry' | 'arc' | 'polystar' | 'line';
    strokeWeight?: number; // Figma px; recorded with geometryBaked 'strokeGeometry' and 'line' (how far the outline may reach)
    unknownFields?: Record<string, unknown>; // every REST or dump field the importer did not understand, verbatim
    url?: string;
  };
  lottie?: { ind: number; path: string; generator?: string };
  svg?: { id: string; xpath: string };
  ae?: { layerId?: number; compId?: number; readAt?: string };
}

export interface CalibrationRef {
  file: string;
  sha256: string;
  assumed: string[]; // keys used without probe results
}

// ---------------------------------------------------------------------------------------------------------------------
// 3.4 Loss and report format. One record type serves import losses, projection losses, fidelity, merge conflicts and evidence
// findings. Every CLI command writes report.json (an array of ReportItem) and report.md beside its output.
// ---------------------------------------------------------------------------------------------------------------------

export interface ReportItem {
  level: 'info' | 'warn' | 'loss' | 'needs-human' | 'conflict' | 'error';
  code: string; // UPPER_SNAKE, documented in docs/report-codes.md
  // the CLI command that emitted it (import, fetch, fonts, validate, ls, motion, render, preview, verify, build, ae, merge,
  // evidence, probe, diff), or the module name for library callers (figma, svg, lottie, plan, project, export, launch)
  stage: string;
  at?: string; // JSON pointer into the IR, or a layer id
  message: string;
  fallback?: string;
  evidence?: Evidence;
  calibration?: 'measured' | 'default';
  data?: unknown;
}

// ---------------------------------------------------------------------------------------------------------------------
// Contracts between modules (section 4). JSON Schemas for FigmaScene, AebDump and ExportDoc are committed in Phase 0.
// ---------------------------------------------------------------------------------------------------------------------

// id = sha256 of kind + target + the params as emitted, so a decision is recognized as already applied by id
/** @discriminator kind */
export type PlanDecision = { id: string; target: string; reason: ReportItem['code'] } & (
  // lift (motion stage, ISOLATE_AUTO on a keyed bundle primary): the precomp layer takes the primary's whole transform, keys
  // included, and the nested comp is the primary's own local space, so offset and size are in that space (src/plan/apply.ts)
  | { kind: 'precomp'; params: { size: Vec2; anchor: Vec2; offset: Vec2; ct: boolean; members: string[]; lift?: boolean } }
  | { kind: 'clipPrecomp'; params: { size: Vec2; anchor: Vec2; position: Vec2; maskPath?: BezierPath; derivedFrom: 'clip' } }
  | { kind: 'guide'; params: { name: string; rect: [number, number, number, number] } }
  | { kind: 'matte'; params: { source: string; consumers: string[]; type: 'ALPHA' | 'ALPHA_INVERTED' | 'LUMA' | 'LUMA_INVERTED' } }
  | { kind: 'mattePrecomp'; params: { members: string[]; matteSource: string } }
  | { kind: 'stroke'; params: { construction: 'a-mask' | 'a-helper' | 'coverInner' | 'center' | 'per-side'; masks?: Mask[] } }
  | { kind: 'crop'; params: { by: 'matte' | 'mask' | 'none'; placement: ImageCrop['placement']; matteLayer?: string } }
  | { kind: 'flatten'; params: { children: string[] } }
  | { kind: 'combine'; params: { members: string[]; strokeMode: 'coverInner' | 'refuse' } }
  // assetId is filled by the caller after rasterizePaint (two-phase protocol)
  | { kind: 'rasterize'; params: { paint: unknown; path: BezierPath[]; size: Vec2; scale: number; assetId?: string } }
  | { kind: 'helperBundle'; params: { primary: string; helpers: string[] } }
  | { kind: 'ctOff'; params: { reason: 'clip' | 'opacity' | 'effects' | 'blend' | 'matte' | 'isolate' } } // isolate: an explicit isolate('precomp') on a CT-on precomp
  | { kind: 'framePaints'; params: { bg?: string; stroke?: string } } // the two helper layers of a non-clipping FRAME (section 10.7)
  // pass: 2 and up when a later motion pass moves new layer opacity to a root group that already took some, so the decision is not its earlier id
  | { kind: 'groupOpacity'; params: { value: number; pass?: number } }
  // EMPTY_NODE_SKIPPED: an unpainted, effect-free node that is neither a mask source nor a boolean operand produces no layer (10.21)
  | { kind: 'skip'; params: { reason: 'noPaint' | 'hiddenMask' } }
  // an image-filled FRAME: its fills become one bottom footage layer cropped by the frame (10.22); assetId filled by the caller like rasterize
  | { kind: 'frameFootage'; params: { asset?: string; crop: ImageCrop; bgLayer?: string } }
  // a clipping top-level frame with rounded corners (10.2): target is the main comp's id; one `▨ <frame> corners` shape layer
  // with blend STENCIL_ALPHA holding `path` (the frame outline in comp pixels) clips the whole composite once, and `bg` (the
  // `■ BG` holder, when it is a shape layer) has its outline replaced by the plain frame rectangle under it
  | { kind: 'rootCorners'; params: { path: BezierPath; bg?: string } }
);

export interface PlanOptions {
  components: 'shared' | 'inline';
  flattenPlainGroups: boolean;
  layerBudget: { warn: number; combine: number; refuse: number };
  force: boolean;
  stage: 'import' | 'motion' | 'build';
}

// defaults: pixelScale 1 (--scale), fps 30 (--fps), durationFrames 150 (--duration, frames or a time string), components 'shared'
// (--components), flattenPlainGroups false, skipHidden false, rasters false, outlineMissing false, hardWrap false, strict false,
// reference undefined (--no-reference omits an existing plate), layerBudget {150, 400, 1000}, force false
export interface ImportOptions extends PlanOptions {
  pixelScale: 1 | 2 | 3;
  fps: number;
  durationFrames: number;
  skipHidden: boolean;
  rasters: boolean;
  outlineMissing: boolean;
  hardWrap: boolean;
  strict: boolean;
  reference?: string;
}

export interface FetchOptions {
  fileKey: string;
  nodeIds: string[];
  version?: string;
  planInfo?: string;
  seat?: 'dev' | 'full';
  plan?: 'pro' | 'org' | 'enterprise';
  idsPerRequest?: number;
  dryRun: boolean;
  fetch: boolean;
  rasters: boolean;
  caFile?: string;
}

export interface SvgOptions extends PlanOptions {
  pixelScale: 1 | 2 | 3;
  fps: number;
  durationFrames: number;
  rasters?: string;
  reference?: string;
}

// the one input of importFigma; produced by normalize() from a REST nodes response or an AebDump (src/figma/scene.schema.json)
export interface FigmaScene {
  aebScene: 1;
  fileKey: string;
  version: string;
  access: 'mcp' | 'rest';
  // normalize always emits 'parent' (REST as received; MCP after composing inverse(parentAbsolute) * childAbsolute) and
  // 'container' only when called with { chaining: 'container' }; importFigma refuses anything else
  transformSpace: 'parent' | 'container';
  colorProfile?: 'SRGB' | 'DISPLAY_P3' | 'LEGACY' | 'UNKNOWN';
  // one REST node tree per requested id, children nested under `children` (the shape of @figma/rest-api-spec's SubcanvasNode
  // and friends, which the schema keeps open: a FRAME root is not a DOCUMENT, and fields Figma adds later pass through);
  // MCP dumps are translated to this shape with absoluteTransform kept beside relativeTransform
  nodes: FigmaSceneNode[];
  images: Record<string, string>; // imageRef or imageHash -> local file path (fetched REST bytes or decoded base64 from the dump)
  motion?: AebMotion; // Figma Motion tracks, when present (section 9.2)
  svgs?: Record<string, string>; // node id -> SVG_STRING export (the --fallback svg op), for nodes the importer cannot build
}

// A node of a FigmaScene: id, name and type are required, every other REST field (and the aeb* fields normalize adds) is
// allowed. src/figma/types.ts FNode is the typed view importFigma reads.
export interface FigmaSceneNode {
  id: string;
  name: string;
  type: string;
  children?: FigmaSceneNode[];
  [field: string]: unknown;
}

// what src/figma/extract.plugin.js returns from use_figma, one object per call, discriminated by op (section 9.2 defines every field)
export type AebDump = AebPlan | AebNodes | AebSplit | AebImage | AebSvg;

// fileKey comes from AEB_ARGS (figma.fileKey is private-plugin-only); planHash is the FNV-1a hash the plan op computed, repeated by every later op
export interface AebDumpBase {
  aebDump: 1;
  extractor: string;
  fileKey: string;
  planHash: string;
  warnings: string[];
}

// op 'plan': one walk, no geometry; saved as plan.json
export interface AebPlan extends AebDumpBase {
  op: 'plan';
  fileName: string;
  version?: string;
  documentColorProfile: 'SRGB' | 'DISPLAY_P3' | 'LEGACY' | 'UNKNOWN';
  transformSpace: 'absolute';
  roots: {
    id: string;
    name: string;
    type: string;
    topLevel: { id: string; name: string; type: string; nodeCount: number; textCount: number; imageHashes: FigmaImageHash[]; estChars: number }[];
  }[];
  imageHashes: FigmaImageHash[]; // deduplicated across the roots, in first-seen order
  motion?: { timelines: AebMotion['timelines'] };
  // the AEB_ARGS the plan ran with; nodes and image calls repeat them and normalize refuses a mismatch as MCP_DUMP_STALE
  args: { maxChars: number; imageMaxBytes: number; rasterIds: string[]; rasterScale: number; includeHidden: boolean; measureText: boolean };
}

// op 'nodes': the subtrees of the requested ids; saved as nodes-<k>.json
export interface AebNodes extends AebDumpBase {
  op: 'nodes';
  ids: string[];
  nodes: DumpNode[];
  chars: number;
  motion?: AebMotion; // the tracks of the nodes in this reply
}

// op 'nodes' whose serialized size exceeded maxChars: no nodes, the ids to request instead (MCP_DUMP_SPLIT)
export interface AebSplit extends AebDumpBase {
  op: 'nodes';
  ids: string[];
  split: string[][]; // split[i] = the direct children of ids[i] (a leaf that alone exceeds maxChars is returned with split [[id]] and the importer reports it)
  chars: number;
}

/**
 * A Figma image hash as it travels through a dump (SHA-1 hex in Figma; it becomes a file name, so one safe segment only)
 * @pattern ^[0-9A-Za-z_-]{1,128}$
 */
export type FigmaImageHash = string;

// op 'svg' (--fallback svg, section 9.2): SVG_STRING exports of nodes the dump cannot build (unknown types); saved as
// svg-<id>.json. omitted: 'size' (longer than maxChars), 'missing' (no such node), 'error' (exportAsync threw)
export interface AebSvg extends AebDumpBase {
  op: 'svg';
  ids: string[];
  svgs: { id: string; svg?: string; omitted?: 'size' | 'missing' | 'error'; chars?: number; error?: string }[];
}

// op 'image': one hash per call; saved as image-<hash>.json
export interface AebImage extends AebDumpBase {
  op: 'image';
  hash: FigmaImageHash;
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'application/octet-stream';
  bytes: number;
  base64?: string;
  omitted?: 'size' | 'missing';
}

export interface DumpNode {
  id: string;
  name: string;
  type: string;
  visible: boolean;
  locked: boolean;
  parentId: string | null;
  childIds: string[];
  absoluteTransform: [[number, number, number], [number, number, number]];
  size: Vec2;
  absoluteBoundingBox: { x: number; y: number; width: number; height: number } | null;
  absoluteRenderBounds?: { x: number; y: number; width: number; height: number } | null;
  opacity: number;
  blendMode: string;
  isMask: boolean;
  maskType?: 'ALPHA' | 'VECTOR' | 'LUMINANCE';
  clipsContent?: boolean;
  // read beside absoluteTransform (typings 1.142.0 declare both); normalize still composes inverse(parentAbsolute) * childAbsolute
  // and reports when the two disagree beyond 1e-3
  relativeTransform: [[number, number, number], [number, number, number]];
  // the id of the isMask sibling that masks this node (penpot's sibling rule: the first isMask child and every sibling above it
  // until the next mask form one masked set; a hidden mask masks nothing), computed by the extractor so the planner needs no second pass
  maskedBy?: string;
  // strokeGeometry on every GeometryMixin type (always center-computed); absent on GROUP, which lacks GeometryMixin
  fillGeometry?: { windingRule: 'NONZERO' | 'EVENODD'; data: string }[];
  strokeGeometry?: { windingRule: 'NONZERO' | 'EVENODD'; data: string }[];
  // vectorNetwork read once per node in try/catch (per-subpath reads crashed Figma's WASM on big vectors in penpot's history);
  // regions[i].fills carry per-region paints
  vectorPaths?: { windingRule: 'NONZERO' | 'EVENODD'; data: string }[];
  vectorNetwork?: unknown;
  // the Plugin API error text when fillGeometry, strokeGeometry, vectorPaths or vectorNetwork threw (FIGMA_PLATFORM_ERROR); the walk continues
  geometryError?: string;
  fills?: unknown[];
  strokes?: unknown[];
  strokeWeight?: number;
  strokeAlign?: 'INSIDE' | 'OUTSIDE' | 'CENTER';
  strokeCap?: string;
  strokeJoin?: string;
  strokeMiterLimit?: number;
  dashPattern?: number[];
  // the four side weights always, so normalize derives individualStrokeWeights itself
  strokeTopWeight?: number;
  strokeRightWeight?: number;
  strokeBottomWeight?: number;
  strokeLeftWeight?: number;
  individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  topLeftRadius?: number;
  topRightRadius?: number;
  bottomRightRadius?: number;
  bottomLeftRadius?: number;
  cornerSmoothing?: number;
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  pointCount?: number;
  innerRadius?: number;
  booleanOperation?: 'UNION' | 'INTERSECT' | 'SUBTRACT' | 'EXCLUDE';
  effects?: unknown[];
  effectStyleId?: string; // style ids as strings ('MIXED' when mixed)
  fillStyleId?: string;
  strokeStyleId?: string;
  textStyleId?: string;
  layoutMode?: string;
  itemReverseZIndex?: boolean;
  layoutPositioning?: string;
  primaryAxisSizingMode?: string;
  counterAxisSizingMode?: string;
  itemSpacing?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  layoutGrids?: unknown[]; // grid tracks read in try/catch
  componentId?: string;
  componentSetId?: string;
  mainComponentId?: string;
  overrides?: unknown;
  componentProperties?: unknown;
  exportSettings?: unknown[];
  boundVariables?: unknown; // only when AEB_ARGS.variables is true
  sliceBounds?: { x: number; y: number; width: number; height: number }; // SLICE nodes: bounds plus exportSettings, nothing else
  text?: {
    characters: string;
    fontName: { family: string; style: string };
    fontSize: number;
    lineHeight: unknown;
    letterSpacing: unknown;
    paragraphSpacing: number;
    paragraphIndent?: number;
    listSpacing?: number;
    textAlignHorizontal: string;
    textAlignVertical: string;
    textAutoResize: string;
    textCase: string;
    textDecoration: string;
    textTruncation?: string;
    maxLines?: number | null;
    leadingTrim?: string;
    hangingPunctuation?: boolean;
    hangingList?: boolean;
    // clone-measured on a page-root clone (9.2); absent when the clone threw (view-only file) or AEB_ARGS.measureText is false
    measured?: { firstBaselineFromTop: number; aeAscent: number; lineHeightPx: number; contentHeight: number };
    // every segment field may be undefined (Figma returns undefined fontName, fontSize, letterSpacing or lineHeight on some nodes,
    // penpot changelog 0.20.0); normalize tolerates undefined on every one
    segments: {
      start: number;
      end: number;
      characters: string;
      fontName: { family: string; style: string };
      fontSize: number;
      fontWeight?: number;
      fills: unknown[];
      fillStyleId?: string;
      textStyleId?: string;
      letterSpacing: unknown;
      lineHeight: unknown;
      textCase: string;
      textDecoration: string;
      textDecorationStyle?: string;
      textDecorationColor?: unknown;
      textDecorationThickness?: unknown;
      textDecorationOffset?: unknown;
      listOptions?: unknown;
      indentation?: number;
      hyperlink?: unknown;
      openTypeFeatures?: unknown;
    }[];
  };
  // nodes the extractor was told to raster (AEB_ARGS.rasterIds): PNG with colorProfile 'SRGB', scale = the rung of the ladder
  // that succeeded (Asset.exportScale)
  exportPng?: { base64: string; scale: number };
  // Figma Motion fields as they come; absent with a warning MOTION_API_UNAVAILABLE when the read threw
  animations?: unknown;
  manualKeyframeTracks?: unknown;
  reactions?: unknown;
  // extractor-side parking for fields it read but did not map; unknown node types carry id, name, type and bounds here for UNKNOWN_NODE_TYPE
  unknown?: Record<string, unknown>;
}

// `duration` is seconds (the live fixture reports { id: '1:2', duration: 2 }). `animations`, `manualKeyframeTracks` and `reactions`
// stay `unknown` until the Phase 1 Group B task captures one Figma Motion frame through the MCP and commits it as
// test/fixtures/figma/motion/; that task types these three fields here from the fixture and writes docs/figma-motion-map.json.
// Until then importMotion rejects any track with MOTION_IMPORT_REJECTED naming the field, never guessing.
// Figma Motion as the extractor serializes it (Plugin API 1.142.0 Beta), typed from the committed readback
// test/fixtures/figma/motion/plugin-keyframes.json and the Motion dump test/fixtures/figma/mcp/motion. Every object stays
// open (Figma adds fields; one track in the fixture carries a second easing form, { easingType, bezierValues }), and the
// importer validates what it reads (MOTION_IMPORT_REJECTED names the field it could not map).
export interface AebMotion {
  timelines: { id: string; duration: number }[];
  tracks: AebMotionTrack[];
}

export interface AebMotionTrack {
  nodeId: string;
  // property name (OPACITY, TRANSLATION_X, TRANSLATION_Y, SCALE_XY, ROTATION, ...) -> binding; null when unreadable
  animations: Record<string, FigmaAnimationBinding> | null;
  manualKeyframeTracks: Record<string, FigmaManualKeyframeTrack> | null;
  reactions: unknown[] | null;
}

// FLOAT { value: number } or VECTOR { value: { x, y } }; other value types are rejected at import
export interface FigmaMotionValue {
  type: string;
  value?: unknown;
  [field: string]: unknown;
}

// CUBIC presets (LINEAR, EASE_IN, EASE_OUT, EASE_IN_AND_OUT, *_BACK, CUSTOM_CUBIC_BEZIER) carry easingFunctionCubicBezier;
// CUSTOM_SPRING carries easingFunctionSpring { bounce } (the duration-normalized spring); named springs (GENTLE, QUICK,
// BOUNCY, SLOW) and HOLD carry no parameters
export interface FigmaMotionEasing {
  type?: string;
  easingFunctionCubicBezier?: { x1: number; y1: number; x2: number; y2: number };
  easingFunctionSpring?: { bounce?: number; mass?: number; stiffness?: number; damping?: number; [field: string]: unknown };
  [field: string]: unknown;
}

// every field is optional in the dump (the extractor serializes what the Plugin API returns; older builds name them
// differently) and required by the importer, which rejects a keyframe without them (MOTION_IMPORT_REJECTED)
export interface FigmaMotionKeyframe {
  id?: string;
  timelinePosition?: number; // seconds
  easing?: FigmaMotionEasing | null; // shapes the segment that arrives at this keyframe (easingSide 'in')
  value?: FigmaMotionValue | number;
  [field: string]: unknown;
}

export interface FigmaManualKeyframeTrack {
  id?: string;
  baseValue?: FigmaMotionValue; // TRANSLATION tracks: 0 (values are offsets from the resting position)
  keyframes?: FigmaMotionKeyframe[];
  [field: string]: unknown;
}

export interface FigmaAnimationBinding {
  baseValue?: FigmaMotionValue; // TRANSLATION: the resting coordinate itself
  timelineDuration?: number;
  tracks?: { id?: string; keyframeOperation?: string; keyframes?: FigmaMotionKeyframe[]; [field: string]: unknown }[];
  [field: string]: unknown;
}

export type MotionTarget = 'position.x' | 'position.y' | 'position' | 'rotation' | 'scale.x' | 'scale.y' | 'scale' | 'opacity';

// The Figma Motion property and easing map importMotion reads (docs/figma-motion-map.json; section 5.3)
export interface FigmaMotionMap {
  verified: boolean; // true when derived from a committed Figma Motion fixture; an unverified map rejects every track
  source: string;
  easingSide: 'out' | 'in'; // 'in': a keyframe's easing shapes the segment that arrives at it (verified)
  timeUnit: 'seconds';
  cubic: Record<string, [number, number, number, number]>; // preset -> bezier, used only when a keyframe carries none
  springs: Record<string, string>; // named spring preset -> calibration.json key
  springEnvelope: number; // CUSTOM_SPRING envelope exponent over a normalized segment (7.4137, from the fixture)
  properties: Record<string, { target: MotionTarget; unit: 'px' | 'deg' | 'factor' | 'fraction'; sign: 1 | -1; verified: boolean }>;
}

export interface FetchResult {
  nodesPath: string;
  imagesPath?: string;
  imgDir?: string;
  version: string;
  spent: { tier1: number; tier2: number; tier3: number };
  remaining: number | 'unknown';
}

// dir = handoff/<name>-<nn>/; entry = <name>.jsx (or <name>-update.jsx); manifest = <name>.manifest.jsx; exportConfig =
// aeb-export.config.jsx; snapshot = .aeb/builds/<buildId>/snapshot.json (type Snapshot); expected =
// .aeb/builds/<buildId>/expected.export.json (type ExportDoc, the forward-mapped tree the fake AE must reproduce)
export interface BuildResult {
  dir: string;
  buildId: string;
  entry: string;
  manifest: string;
  exportConfig: string;
  snapshot: string;
  expected: string;
  report: ReportItem[];
}

// An update's plan (11.4 as P3-11 to P3-15 and P3-28 amend it, docs/dev-notes/phase3-update-plan.md). buildId = the build every comp's `aeb` marker holds,
// refused on a mismatch; newBuildId = what the last op writes into each of them. ops is empty when report holds an error: an update writes all of it or nothing (P3-13).
export interface UpdateOps {
  buildId: string;
  newBuildId: string;
  ops: UpdateOp[];
  report: ReportItem[];
}

// What an op addresses (P3-28): the Layer.id export A read, which is one layer in the whole project (one counter, p52), never the token, which a copy may hold too.
// comp = the CompItem.id of its comp where export A sent one (P3-12), which an export before P3-34's exporter did not. token and name are for the report and
// UPDATE_TARGET_MISSING alone.
export interface OpTarget {
  layer: number;
  comp?: number;
  token: string;
  name: string;
  locked?: true; // the layer stands locked, by the importer (a human's lock refused every op in the merge, P3-26): the run unlocks around timing, parent and moves
}

// What export A read where an op writes, so the run refuses with UPDATE_STALE when the project changed after it (P3-13): the property as the exporter sent it, or null
// where it sent none. On a layer field, the field as export A's flags held it.
export type OpWas = { value?: unknown; keys?: Keyframe<unknown>[]; expression?: string } | null;

// A layer an op names besides its target: one export A read, by its Layer.id; one this update adds, by its token, which the run maps to the layer it made; or none.
export type OpRef = { layer: number } | { added: string } | null;

// A comp an op writes in: its CompItem.id where export A sent one, and otherwise its token, which its comment holds.
export interface OpComp {
  item?: number;
  token: string;
  name: string;
}

// Ops carry AE's own units (P3-12): values and keys as AE reads them back, which is the merged document's expected export, times in comp seconds and AE speeds.
// at = the merged document's pointer, `<id><pointer>`, which the report and `aeb update verify` name; path = the live match path export A holds (P3-9).
// A path's value is the expected export's `{ closed, v, i, o }`, written as a Shape by the run. Within a layer the run keeps the plan's order: timing first,
// since keys and markers stand in comp seconds of the layer's final place, then its parent, its properties, its text, its label, its switch and its markers.
export type UpdateOp =
  | { op: 'setStatic'; target: OpTarget; at: string; path: string[]; value: unknown; was?: OpWas }
  // the whole track, every ease restated, since any write at a new time rewrites the neighbours (p42); the runtime clears it first
  | { op: 'setKeys'; target: OpTarget; at: string; path: string[]; keys: Keyframe<unknown>[]; code: 'KEYS_REPLACED' | 'KEYS_MERGED'; was?: OpWas }
  // every key removed, then setValue, since a clear leaves the value of the key removed last (p42)
  | { op: 'clearKeys'; target: OpTarget; at: string; path: string[]; value: unknown; was?: OpWas }
  // a static text document: only the members next changed against what export A read, as the expected export names them, null for one next took away
  // (P3-52, P3-73); leading goes with `autoLeading` false. place = the layer's placement, which the run solves again as a build does (10.13), so a box
  // resize, which keeps the top left, moves the anchor (P3-27); absent where the human moved the anchor or the document holds none
  | { op: 'setText'; target: OpTarget; at: string; path: string[]; members: Record<string, unknown>; place?: TextPlacement; was?: OpWas }
  // the layer's timing as the expected export holds it, seconds and a percent, only the fields next changed; at = the layer id. Unlocked around it where locked
  | { op: 'setTiming'; target: OpTarget; at: string; value: { startTime?: number; stretch?: number; inPoint?: number; outPoint?: number }; was?: OpWas }
  // setParentWithJump, since the setter rewrites values (P3-27)
  | { op: 'setParent'; target: OpTarget; at: string; value: OpRef; was?: OpWas }
  | { op: 'relabel'; target: OpTarget; at: string; value: number; was?: OpWas }
  // a layer next no longer holds goes off, never away (P3-14)
  | { op: 'disableLayer'; target: OpTarget; at: string; was?: OpWas }
  // one marker added to a layer, as the expected export holds it: next's, a conflict's (P3-18) or a removal's. Nothing takes one away
  | { op: 'marker'; target: OpTarget; at: string; value: ExportMarker }
  | { op: 'compMarker'; comp: OpComp; at: string; value: ExportMarker }
  // a layer new in next, as the merged document's build holds it, with the paths it names; after = what it goes directly below, null on top (11.3).
  // refs maps the ids it names (parent, matte source, helper owner) to the Layer.id export A read, and the run maps the ones it adds by token
  | { op: 'addLayer'; comp: OpComp; at: string; value: Layer; defs: Record<string, BezierPath>; after: OpRef; refs: Record<string, number> }
  | { op: 'setBuildId'; value: string }; // always the last op, written into every comp's `aeb` marker (P3-13, P3-27)

// .aeb/builds/<buildId>/snapshot.json, and snapshot.json in the bundle (P3-3). doc = the IR after compile and plan, which on an update
// build is the merged document; ancestor = on an update build, the last document Claude produced after the same compile and plan
// (P3-2: a merge is three-way between it, ae and next; absent on a new build, where doc is the ancestor); build = the BuildDoc the chunks
// were emitted from. expected.export.json is always the expected export of the ancestor.
// fingerprints: token -> matchPath.join('/') -> sha256 of the canonical string, a Node-only concept used by `aeb diff` and REPORT.md;
// the exporter never computes one (section 11.1).
// Canonical string (src/build/fingerprint.ts): matchPath.join('/') + '|' + propertyValueType + '|' + (static: the AE-native value with
// every number rounded to 3 decimals absolute) or (keys, in order, each 't|v|interpIn|interpOut|easeIn|easeOut|tanIn|tanOut' with
// times rounded to 4 decimals of seconds and every other number to 3 decimals; arrays joined by ','). test/fixtures/fingerprint-vectors.json
// pins twenty inputs and their hashes.
export interface Snapshot {
  buildId: string;
  doc: AeirProject;
  ancestor?: AeirProject;
  build: BuildDoc;
  fingerprints: Record<string, Record<string, string>>;
  // an update's: the AE ids of what stands, carried forward from the ae document (P3-28), since that update's run records only what it made
  ids?: IdMap;
  // the bundle, relative to the folder that holds .aeb, so a snapshot found there reaches the run beside it (P3-28)
  bundle?: string;
}

// What AE holds an id under, by IR id: Layer.id and CompItem.id. Identity lives in Node, and these are what it decides by (P3-28).
export interface IdMap {
  layers: Record<string, number>;
  comps: Record<string, number>;
}

// what the chunks hold (section 6.3): the IR after compileAe, with origin, report, authored, baked, easeIn, easeOut, to, ti,
// calibration, plan and merge removed
export interface BuildDoc {
  aeir: 1;
  buildId: string;
  aeTarget: AeirProject['meta']['aeTarget'];
  pixelScale: 1 | 2 | 3;
  meta: AeirProject['meta'];
  folders: Folder[];
  footage: Footage[];
  fonts: FontRef[];
  assets: Asset[];
  presets: { sha: string; file: string; kind: 'fill' | 'stroke' }[];
  defs: Record<string, BezierPath>; // every static PathItem.path and Mask.path value is replaced by { ref: string } into this map; identical paths stored once
  // every key carries an ae block (compileAe guarantees it; lint fails a key with neither handles nor ae with KEY_NO_EASE); static path values are { ref }
  comps: Comp[];
  ops?: UpdateOp[]; // update bundles only
}

export interface Change {
  pointer: string;
  kind: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
  tolerance?: 'exact' | 'readback';
}

// what aeb-export.jsx writes: a raw matchName tree in AE-native units, typed into AeirProject by readExport() in Node
export interface ExportDoc {
  aebExport: 1;
  app: { version: string; os: string; engine: string };
  // buildId is read from the aeb comp marker (null when absent); aeb ae ingest resolves .aeb/builds/<buildId>/snapshot.json from it
  buildId: string | null;
  scope: 'full' | 'delta';
  channel: 'file' | 'folders' | 'pages';
  // the comps the walk started from, by comp reference (ExportComp.id, or comp:<CompItem.id> where that id names no one comp): every comp whose aeb
  // marker holds the build's id or whose comment holds a root token of the config, wherever the viewer is, or the active comp when none does (P3-8,
  // P3-31). Absent on an export older than this field
  roots?: string[];
  // how the walk found them. 'marker': across the project, by marker or root token, so a built comp it did not walk is gone from the project, or stands in projectComps. 'active':
  // the active comp stood in, and a comp it did not walk says nothing about its layers. Absent on an export older than this field, which says neither
  rootsBy?: 'marker' | 'active';
  comps: ExportComp[];
  // every CompItem in the project, walked or not, which tells a comp the walk did not reach from one that is gone (P3-34); absent on an export older than this field
  projectComps?: { itemId: number; name: string }[];
  // what the exporter's filters left out, as counts by filter (P3-24); absent on an export older than this field
  filtered?: Record<string, number>;
  // where the export's time went, in milliseconds; absent on an export older than this field
  timing?: ExportTiming;
}

export interface ExportComp {
  id: string; // the token of the comp comment less 'aeb:'; '' on an export where the comment holds none. Node decides who is who (P3-28)
  itemId?: number; // CompItem.id; absent on an export older than this field, and on an expected export
  name: string;
  comment?: string; // the comment around the token; absent on an export older than this field
  label?: number; // absent on an export older than this field
  copyOf?: string; // what the first exporter wrote (P3-23), as on a layer: real exports hold it, and nothing reads it (P3-35)
  settings: ExportSettings;
  markers: ExportMarker[];
  layers: ExportLayer[];
}

export interface ExportTiming {
  // epoch milliseconds at the top of the script; the mtime of the last saved file less this is what the human waited
  startedAt: number;
  walkMs: number;
  stringifyMs: number;
  slowLayer: { name: string; ms: number } | null;
}

// a marker as AE reports it: t and duration in seconds (keyTime and MarkerValue.duration), not the IR's frames; comp markers sit in
// ExportDoc.comps[].markers, layer markers in the props tree as the 'ADBE Marker' RawProperty (type 'Custom', value ExportMarker[])
export interface ExportMarker {
  t: number;
  comment: string;
  duration?: number;
  label?: number;
  params?: Record<string, string>;
  protected?: boolean;
  // the rest only where they differ from AE's default (src/ae/export-defaults.ts, P3-39); eventCuePoint goes out only as false
  chapter?: string;
  cuePointName?: string;
  eventCuePoint?: boolean;
  url?: string;
  frameTarget?: string;
}

// seconds
export interface ExportSettings {
  width: number;
  height: number;
  fps: number;
  duration: number;
  bgColor: RGB;
  workArea: [number, number];
  hideShyLayers: boolean;
  // AE's own names, each only where it differs from AE's default (src/ae/export-defaults.ts, P3-39); absent on an export older than these fields too
  motionBlur?: boolean;
  frameBlending?: boolean;
  pixelAspect?: number;
  shutterAngle?: number;
  shutterPhase?: number;
  displayStartTime?: number;
  dropFrame?: boolean;
  resolutionFactor?: number[];
  preserveNestedFrameRate?: boolean;
  preserveNestedResolution?: boolean;
  renderer?: string;
  motionBlurSamplesPerFrame?: number;
  motionBlurAdaptiveSampleLimit?: number;
}

// RawProperty values and keys in an ExportDoc are AE-native: times in seconds (Keyframe.t holds keyTime, fractional), arrays as AE
// reports them (three position elements, four color channels), raw ease numbers in the ae block, LayerIndex and MaskIndex values
// as tokens or mask names. readExport converts to IR units; the IR never holds AE units.
export interface ExportLayer {
  // token: the first text of the comment that holds to the id grammar, or '' where there is none; comment: what a human wrote around it. The exporter
  // decides nothing and writes nothing, so a token may have two holders, each with its Layer.id, and Node decides (P3-28). copyOf is what the first exporter
  // wrote (P3-23): real exports hold it, and nothing reads it (P3-35)
  identity: { token: string; layerId: number; name: string; comment: string; copyOf?: string };
  // seconds; parent and matte.source are references: the layer's token where that names one layer of the comp, and otherwise layer:<Layer.id>
  flags: {
    enabled: boolean;
    shy: boolean;
    guide: boolean;
    locked: boolean;
    solo: boolean;
    label: number;
    blend: string;
    parent: string | null;
    matte: { source: string; type: string } | null;
    inPoint: number;
    outPoint: number;
    startTime: number;
    stretch: number;
    collapse: boolean;
    motionBlur: boolean;
    dimensionsSeparated: boolean;
    // AE's own names, each only where it differs from AE's default (src/ae/export-defaults.ts, P3-39), and never where it reads undefined on this kind of layer (p49)
    threeDLayer?: boolean;
    threeDPerChar?: boolean;
    autoOrient?: string;
    quality?: string;
    samplingQuality?: string;
    frameBlendingType?: string;
    preserveTransparency?: boolean;
    effectsActive?: boolean;
    audioEnabled?: boolean;
    timeRemapEnabled?: boolean;
  };
  // what the layer is made from, so readExport can tell layer kinds apart: comp is the precomp's comp reference (ExportDoc.roots); color, width and height
  // describe a solid or adjustment source, name, width and height a footage source; error when the source could not be read
  source?: {
    kind: 'shape' | 'text' | 'null' | 'solid' | 'adjustment' | 'precomp' | 'footage' | 'camera' | 'light' | 'other';
    comp?: string;
    color?: number[];
    width?: number;
    height?: number;
    name?: string;
    error?: string;
  };
  props: PropertyGroup; // every property the exporter's filters keep (P3-20: the export is always full)
}

// what `motion(name, fn)` returns and the loader of section 7.1 executes
export interface MotionScript {
  name: string;
  seed?: string; // what motion(name, fn, { seed }) gave, as a string: it seeds Math.random for the callback
  apply(doc: AeirProject, api: MotionApi): { doc: AeirProject; report: ReportItem[] };
}

// The motion API handle interfaces of section 3.2. src/motion/api.ts re-exports them; the section 7 callback receives a MotionApi.
export interface MotionApi {
  comp: CompHandle;
  sel(query: string, opts?: { within?: LayerHandle }): LayerHandle;
  selAll(query: string, opts?: { within?: LayerHandle }): LayerSet;
  cue(name: string, at: number | string, dur?: number | string): void;
}

export interface CompHandle {
  fps(n: number): CompHandle;
  duration(x: number | string): CompHandle;
  add: {
    null(name: string, o?: PlaceOpts): LayerHandle;
    solid(name: string, color: ColorValue, o?: PlaceOpts & { size?: Vec2 | 'comp' }): LayerHandle;
    shape(name: string, items: ShapeItem[], o?: PlaceOpts): LayerHandle;
    /** `font` is an id or a name, 'Inter Semi Bold' (L-45), and `fill` takes hex, as a color does everywhere (7.2). */
    text(name: string, doc: TextInput, o: PlaceOpts & { at: Vec2 }): LayerHandle;
    // squircle (the addendum's addSquircle): a shape layer holding one PathItem with a squircle block, built by shared.squirclePath
    squircle(
      name: string,
      o: PlaceOpts & { size: Vec2; radii: number | [number, number, number, number]; smoothing: number; fill?: ColorValue; at?: Vec2 },
    ): LayerHandle;
  };
}

export interface PlaceOpts {
  parent?: LayerHandle;
  above?: LayerHandle;
  below?: LayerHandle;
}

export interface LayerHandle {
  id: string;
  position: PropertyHandle<Vec2>;
  anchor: PropertyHandle<Vec2>;
  scale: PropertyHandle<Vec2>;
  rotation: PropertyHandle<number>;
  opacity: PropertyHandle<number>;
  path(n: number): PathHandle;
  // fill, stroke and gradient on a guide handle address its `bg` and `framestroke` helpers (P2-9); colors take '#rgb', '#rrggbb' or RGB (P2-6)
  fill(n: number): { color: PropertyHandle<ColorValue>; opacity: PropertyHandle<number> };
  stroke(n: number): { width: PropertyHandle<number>; color: PropertyHandle<ColorValue>; dashOffset: PropertyHandle<number> };
  // colors exists only to throw GRADIENT_ANIM_REJECTED with the crossfade alternative (7.2)
  gradient(n: number): { start: PropertyHandle<Vec2>; end: PropertyHandle<Vec2>; opacity: PropertyHandle<number>; colors: PropertyHandle<unknown> };
  // on a PathItem with a squircle block, size, radii and smoothing keys are regenerated into path keys through shared.squirclePath
  // with keepDegenerate (SQUIRCLE_REGEN); on a plain RectItem radii and smoothing throw with the alternative named
  rect(n: number): {
    size: PropertyHandle<Vec2>;
    roundness: PropertyHandle<number>;
    radii: PropertyHandle<[number, number, number, number]>;
    smoothing: PropertyHandle<number>;
  };
  trim: { start: PropertyHandle<number>; end: PropertyHandle<number>; offset: PropertyHandle<number> };
  // every text.* handle reaches the one animator named aeb and its one selector (P2-25, L-22)
  text: {
    doc: PropertyHandle<TextDocument>;
    opacity: TextPropertyHandle<number>;
    position: TextPropertyHandle<Vec2>;
    scale: TextPropertyHandle<Vec2>;
    rotation: TextPropertyHandle<number>;
    tracking: TextPropertyHandle<number>;
    range: TextRangeHandle;
  };
  effect(name: string): Record<string, PropertyHandle<unknown>>;
  style(kind: string): Record<string, PropertyHandle<unknown>>;
  timeRemap: PropertyHandle<number>;
  marker(frame: number | string, name: string): void;
  /** Re-parents without moving the layer at one frame: by default where the chains land, `at` to choose (L-10). */
  parentTo(h: LayerHandle | null, o?: { at?: number | string }): void;
  moveAbove(h: LayerHandle): void;
  moveBelow(h: LayerHandle): void;
  duplicate(name: string): LayerHandle;
  helpers(): LayerHandle[];
  // the isolate hint of LayerBase; 'stroke' is refused with ISOLATE_STROKE_DEFERRED (P2-27)
  isolate(mode: 'auto' | 'precomp' | false): void;
}

export interface LayerSet {
  each(fn: (l: LayerHandle, i: number) => void): void;
  sort(by: 'x' | 'y' | 'name' | 'stack'): LayerSet;
  reverse(): LayerSet;
  length: number;
}

export interface PropertyHandle<T> {
  keys(ks: [number | string, T, Ease?][], o?: KeyOpts): void;
  from(v: T, o?: { relative?: boolean }): FromChain<T>;
  to(v: T, o: KeyOpts & { at: number | string; dur?: number | string; space?: 'comp' | 'parent' }): void;
  hold(frame: number | string, v: T, o?: { force?: boolean }): void;
  spring(o: SpringCall<T>): number;
  bake(o?: { every?: 1 | 2; smooth?: boolean; force?: boolean }): void;
  abs(): PropertyHandle<T>;
}

// A text animator's value or a selector's: `set` writes it static, with no key and no stopwatch, because the classic reveal is an
// opacity of 0 that never moves under a selector that does (L-22). It refuses a track that holds keys.
export interface TextPropertyHandle<T> extends PropertyHandle<T> {
  set(v: T): void;
}

// The selector of the aeb animator: percent of what basedOn counts, full range until a verb says otherwise (L-22). basedOn is a
// choice, not a track, so it is a call like isolate(); an assignment throws, every API object being frozen.
export type TextRangeUnit = 'characters' | 'charactersExcludingSpaces' | 'words' | 'lines';

export interface TextRangeHandle {
  start: TextPropertyHandle<number>;
  end: TextPropertyHandle<number>;
  offset: TextPropertyHandle<number>;
  basedOn(unit: TextRangeUnit): void;
}

// What `.from()` returns (P2-5). `.to(o)` goes to the rest value; dur is required unless the ease is a spring (MOTION_DUR_REQUIRED).
export interface FromChain<T> {
  to(v: T, o: KeyOpts & { at: number | string; dur?: number | string }): void;
  to(o: KeyOpts & { at: number | string; dur?: number | string }): void;
}

// A color as a script writes it: an sRGB float triple or a hex string
export type ColorValue = RGB | string;
export type TextInput = Partial<Omit<TextDocument, 'fill'>> & { fill?: ColorValue };

export interface PathHandle extends PropertyHandle<BezierPath> {
  morphTo(
    target: PathHandle | BezierPath,
    o: { at: number | string; dur: number | string; ease?: Ease; correspondence?: 'arclength' | 'index'; inPlace?: boolean; force?: boolean },
  ): void;
}

export interface KeyOpts {
  ease?: Ease;
  force?: boolean;
  // the bake an ease that is no single cubic goes through (7.2, 7.3): every second frame, with auto-Bezier handles when smooth
  every?: 1 | 2;
  smooth?: boolean;
}

// The names of the easings.net table without the `ease` prefix (src/motion/penner.ts holds the numbers, ruling P2-7)
export type PennerName =
  | 'inSine' | 'outSine' | 'inOutSine' | 'inQuad' | 'outQuad' | 'inOutQuad' | 'inCubic' | 'outCubic' | 'inOutCubic'
  | 'inQuart' | 'outQuart' | 'inOutQuart' | 'inQuint' | 'outQuint' | 'inOutQuint' | 'inExpo' | 'outExpo' | 'inOutExpo'
  | 'inCirc' | 'outCirc' | 'inOutCirc' | 'inBack' | 'outBack' | 'inOutBack'
  | 'inElastic' | 'outElastic' | 'inOutElastic' | 'inBounce' | 'outBounce' | 'inOutBounce';

export type Ease =
  | { kind: 'penner'; name: PennerName }
  | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'ae'; speedIn: number; influenceIn: number; speedOut: number; influenceOut: number }
  | { kind: 'linear' }
  | { kind: 'hold' }
  // unverified: why the parameters are a guess (spring.bounce, spring.figma); keys.ts reports it as SPRING_PRESET_UNVERIFIED
  | { kind: 'spring'; mass: number; stiffness: number; damping: number; velocity: number; unverified?: string };

export interface SpringCall<T> {
  to: T;
  from?: T;
  at: number | string;
  dur?: number | string;
  clip?: boolean;
  mass?: number;
  stiffness: number;
  damping: number;
  velocity?: number;
  force?: boolean;
  every?: 1 | 2;
  smooth?: boolean;
}

// written by the runtime (6.8), emitted by the fake AE, parsed by ingestEvidence and fonts.doctor
export interface RunJson {
  app: { version: string; buildNumber: number; esVersion: string; os: string };
  pref: { state: 'on' | 'off' | 'unknown'; section?: string; empirical?: boolean; probeFileLeft?: boolean };
  buildId: string;
  calibration: string; // the AEB_MANIFEST.calibration key used ('26.5-mac' or 'default')
  chunks: { file: string; ms: number; sha8?: string }[]; // sha8 from AEB_MANIFEST, printed per chunk (6.1)
  // CompItem.id by the comp's identity token (P3-28); absent on a run older than this field
  comps?: Record<string, number>;
  // keyed by identity token; rovingTimes: matchPath -> AE-assigned keyTime per roving key
  layers: Record<
    string,
    {
      layerId: number;
      ms: number;
      failed?: { step: string; error: string; line: number };
      // status from app.fonts.getFontsByPostScriptName over the ordered candidates (24.0+, guarded) and fontObject.isSubstitute
      // (6.2 60-text); 'unknown' below 24.0
      // location: the file AE drew the base face from (fontObject.location); a prediction is about one face (R3, FONT_PREDICTION_STALE)
      font?: { name: string; status: 'found' | 'missing' | 'substitute' | 'unknown'; isSubstitute: boolean; candidates: string[]; chosen?: string; location?: string };
      // the string AE holds, as length:adler (code units, AEB.textSum); evidence ingest compares it with the IR (TEXT_CONTENT_MISMATCH)
      textSum?: string;
      composedLineCount?: number;
      baselineLocs?: number[];
      // the style AE resolved per span (the document's own characters, then each run's range; null below 24.3 for text
      // with runs): PostScript font, size, fill (null: no fill applied) and tracking; evidence ingest compares it with the
      // IR (TEXT_STYLE_MISMATCH)
      style?: { s: number; e: number; font?: string | null; size?: number | null; fill?: number[] | null; tracking?: number | null }[] | null;
      rovingTimes?: Record<string, number[]>;
    }
  >;
  // scottlaren's record shape, hand ES3; every code is a docs/report-codes.md code. at: an update op's pointer, on the update's own rows
  warnings: { type: 'layer' | 'preset' | 'command' | 'font' | 'text' | 'evidence'; code: string; layerName?: string; token?: string; detail: string; at?: string }[];
  // the import summary the report palette prints and evidence ingest compares with the manifest
  summary: {
    layers: number;
    built: number;
    failed: number;
    skipped: number;
    textLayers: number;
    substitutedFonts: number;
    presets: number;
    presetFailures: number;
    ms: number;
  };
  presets: { token: string; item: string; n0: number; n1: number; g0: number; g1: number; ms: number }[];
  easeArityAdjusted: { token: string; matchPath: string; from: number; to: number }[];
  commands: { id: number; token?: string; verified: boolean; retriedInViewer: boolean }[]; // every executeCommand with its readback result (6.6)
  fontSync?: { frozen: boolean; restored: boolean };
  color: { workingSpaceBefore: string; linearizeBefore: boolean; linearBlendingBefore: boolean; bpcBefore: number };
  // 'none': --no-evidence-aep with the write preference off, so run.json exists only in the report palette
  channel: 'file' | 'folders' | 'none';
  projectPath: string;
  frames: { n: number; file: string; written: boolean }[];
  fontsProject?: { missingOrSubstituted: string[]; used: string[] }; // app.project fonts (6.8; usedFonts on 24.5+)
  fatal?: { step: string; error: string; line: number }; // the run stopped early: the step and error that stopped it
  evidenceDir?: string; // set when EVIDENCE/ could not be used and the channel was saved at the bundle root instead
  // an update's run (97-update.jsx): the build it updated, its ops and how many were written, and how it ended. 'refused': nothing was
  // written (the rows say why); 'failed': op `failed.op` threw and the update was taken back, `undone` saying how ('undo', 'reopen', or
  // 'none' where neither took, UPDATE_ROLLBACK_FAILED); before: the copy saved before the first write. layers then holds what the run added.
  update?: {
    base: string;
    ops: number;
    done: number;
    status: 'done' | 'refused' | 'failed';
    refusals: number;
    before?: string;
    undone?: 'undo' | 'reopen' | 'none' | 'nothing';
    failed?: { op: number; kind: string; at: string; step: string; error: string; line: number };
  };
}

// the exact contents of compare.json (section 8, recipe in 12.7)
export interface CompareResult {
  engine: 'pixelmatch' | 'odiff';
  version: string;
  global: number;
  scale: number;
  resampled: boolean; // true only under --resample
  threshold: number; // the pixelmatch color threshold (0.1)
  // the windowed global gate: pixelmatch(a, b, null, w, h, { threshold, windowSize: 16 }) against maxWindowDiff (28 x pixelScale)
  windowDiff: number;
  maxWindowDiff: number;
  windowSize: number;
  pass: boolean;
  // sorted by ratio, highest first; ratio = diffPixels / the rect's unmasked pixels; mismatch kept as the same number for older readers
  layers: {
    id: string;
    rect: [number, number, number, number];
    diffPixels: number;
    ratio: number;
    diffBBox: [number, number, number, number] | null;
    mismatch: number;
    // null: not measured (every pixel of the rect is masked) or measured but not gated (a layer the backend shows
    // differently, BACKEND_CANNOT_SHOW at warn); `note` says which. Only false fails the compare.
    pass: boolean | null;
    maskedRatio: number;
    note?: string;
  }[];
  // the ignoreMask sources: FONT_SUBSTITUTED layers, BACKEND_CANNOT_SHOW layers (only the pixels the flagged layer owns:
  // `holes` are rects inside `rect` that stay scored, such as the layers drawn above a background blur), --ignore rects
  masked: { rect: [number, number, number, number]; code: string; layer?: string; holes?: [number, number, number, number][] }[];
  // the geometric check per drawn leaf (nested layers mapped into the main comp): ink = pixels farther than 0.1 from the
  // colour around the leaf's rect; centroid = ink-weighted centre; deltas are candidate minus reference in comp pixels.
  // Gates: 0.5 px on the centroid and 1 px on each ink edge. Shape leaves only: text leaves are judged in `text` below.
  // Absent when no leaves were given.
  geometry?: {
    id: string;
    text: boolean;
    centroid: [number, number] | null;
    edges: [number, number, number, number] | null; // left, top, right, bottom ink edge deltas
    // null: not measured ('outside the frame', 'covers most of the frame', 'mostly masked') or measured and not gated
    // (BACKEND_CANNOT_SHOW at warn); `note` says which (COMPARE_UNCHECKED lists them). Only false fails the compare.
    pass: boolean | null;
    note?: string;
  }[];
  // Text is gated geometrically, not by raw pixels (Figma, Skia and After Effects rasterize glyphs differently): a text
  // leaf passes when its ink bounding box matches within `gates.bbox` comp px on every edge (1 px at 1x, 2 frame px at
  // 2x), its registered whole-text move within `gates.shift` comp px on each axis (decision R1b: the gated position, for
  // every candidate), both images draw the same number of lines (ink bands inside the leaf's own rect) and, per fill, the
  // ink core's colour is within `gates.color` levels; against an After Effects frame also the identity gates. Ink is
  // coverage toward the text's fills over a backdrop estimated per pixel from the reference (glyphs inpainted), so a
  // gradient or glass backdrop is not ink. Once a text leaf passes, its glyph cores in either image (grown by one frame
  // pixel per unit of scale) are excluded from the per-layer ratio, the global score and the window gate (`excluded`
  // counts those frame pixels; the backdrop inside the text box stays scored); a text leaf that fails keeps its pixels
  // scored and fails the compare. Absent when no text leaves were given.
  text?: {
    // pixelsScored: --text-pixels kept the passing text in the pixel scores (`excluded` then counts what would have left)
    // inkRatio to strayInk: the identity gates, absent when the compare only reads them (a preview candidate)
    gates: { bbox: number; shift: number; lines: 'equal'; color?: number; inkBand?: number[]; inkRatio?: number; localInk?: number; colorOff?: number; strayInk?: number; pixelsScored?: boolean };
    layers: {
      id: string;
      // ink bands inside the leaf's own rect in the reference and the candidate (pixels a neighbouring text leaf owns
      // are not counted); After Effects' own composed line count is checked by evidence ingest (TEXT_REFLOW_RISK)
      lines: [number, number] | null;
      // left, top, right, bottom ink-bbox edge deltas, candidate minus reference, comp px
      bbox: [number, number, number, number] | null;
      // the ink footprint's centroid delta, for reading only (not gated, decision R1b): the mean position of the pixels whose
      // coverage passes the ink threshold, unweighted by intensity; fringe weight and raster phase move it; comp px
      centroid: [number, number] | null;
      // the ink-mass centroid delta, for reading only (not gated); comp px
      massCentroid?: [number, number] | null;
      // the gated position (decision R1b, every candidate): the whole-text move that registers the candidate on the reference,
      // comp px, absent when one image has no ink
      shift?: [number, number];
      // the identity readings (12.7), gated against an After Effects frame, reported for a preview candidate: its total ink
      // over the reference's; the worst em window of what still differs (0 equal, 1 nothing shared); the share of core pixels
      // in another colour than the reference's in the worst em window; pixels of ink just outside the text's region
      inkRatio?: number;
      localInk?: number;
      colorOff?: number;
      strayInk?: number;
      // per fill (#rrggbb): the ink-core colour in the reference and the candidate (null: no core drawn) and the worst
      // channel difference in levels; gated at gates.color (COMPARE_TEXT_COLOR when it fails)
      colors?: { fill: string; ref: string | null; cand: string | null; diff: number | null }[];
      // true when the colour condition failed (the reason is in note)
      colorFail?: boolean;
      // decision R3: the importer's predicted ink-width delta of the installed face (FONT_METRICS_DIFFER), comp px; the bbox
      // gate allowed it on the edge away from the justification point (and the shift up to half of it on that axis)
      fontDelta?: number;
      // true when the text passed only because of that allowance (note: 'explained by FONT_METRICS_DIFFER (delta X px)')
      explained?: boolean;
      // null: not measured ('outside the frame', 'covers most of the frame', 'mostly masked', 'no ink in either
      // image', a backdrop that cannot be separated from the text or is too close to its fill) or measured and not
      // gated (BACKEND_CANNOT_SHOW at warn); only false fails the compare
      pass: boolean | null;
      // frame pixels taken out of the pixel scores because the text passed (0 when it did not)
      excluded: number;
      // why it failed, or why it is not gated
      note?: string;
    }[];
  };
  // how many layers, shape leaves and text leaves were scored against a gate (pass true or false), for 'k of n checked'
  checked?: { layers: number; leaves: number; text?: number };
  worst: string[]; // the five layer ids with the highest ratio, first first
  crops: Record<string, string>; // layer id -> crop PNG path for every failing layer
}

export interface BackendChoice {
  backend: 'canvaskit' | 'skottie-native' | 'browser';
  reason: string;
  losses: ReportItem[];
}

export interface FontIndex {
  faces: { file: string; faceIndex: number; psName: string; family: string; style: string; weight: number; italic: boolean }[];
  scannedAt: string;
  dirs: string[];
}

// built from doc.fonts[].resolved.file; render never needs the index
export interface RenderFont {
  id: string;
  family: string;
  style: string;
  bytes: Uint8Array;
}
