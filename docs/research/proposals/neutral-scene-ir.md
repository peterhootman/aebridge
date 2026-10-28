# Proposal: figae, a neutral scene graph plus animation tracks

Angle: design-tool-neutral scene graph ("Scene") with a separate track layer ("Tracks"), adapters on every side, Lottie demoted to one export target among several.

## 1. Summary

The repo is `figae` (CLI `figae`, single committed bundle `dist/figae.cjs`). Its canonical interchange format is not Lottie. It is a Scene file (`*.scene.json`): a node tree with transforms, geometry, paints, strokes, text, effects, masks and clipping, modelled on Figma's node model and SVG, plus a Tracks array of property keyframes with cubic handles, holds, spatial tangents and the curve source that produced them (Penner name, custom cubic, spring parameters). Every external format is an adapter: Figma REST -> Scene, Figma-dialect SVG -> Scene, Lottie -> Scene, Scene -> Lottie (preview and hand-off), Scene -> AE build plan -> `.jsx` (ES3 runtime plus data literal), AE -> Scene (round trip via `ae-export.jsx`), Scene -> SVG (the in-house frame renderer).

Why this wins over Lottie-as-canonical. The research critique lists the things Lottie cannot carry: mixed-style text runs, box text vertical alignment, underline, stroke alignment, background blur, inner shadow outside `sy`, PASS_THROUGH, corner smoothing, image crop modes, boolean operands, and AE-only data such as labels, folders, comments and layer styles. With Lottie canonical those become an extension namespace that no player reads and that three code paths (preview, builder, round trip) each interpret differently; the risk section calls this "neat but wrong". With a neutral Scene those are first-class fields, the preview renders them from the same tree the AE builder reads, and the loss report is computed once, at the point where a target cannot express a field. Lottie keeps every job it is good at: a faithful web preview through lottie-web, a hand-off format for LottieFiles, an import source for existing animations. It stops being the place where decisions live.

The second structural decision is "lower in Node, execute in AE". All geometry math, transform decomposition, ease conversion, text metric prediction, font resolution, gradient preset bytes and layer ordering happen in Node where they are unit-testable. The ExtendScript runtime is a small hand-written ES3 interpreter of a flat build plan: it creates comps, folders and layers from records, sets values by matchname, applies keyframes in the verified order, applies prebuilt `.ffx` files, and writes an evidence bundle. It makes no decisions.

The third is that the preview is rendered from the Scene by our own code (Scene -> SVG per frame -> resvg) rather than only from a Lottie export. Because tracks are evaluated in Node, any frame can be rasterised without a player, including inside strokes, booleans, drop and inner shadows, atomic group opacity and per-run text styles that lottie-web cannot draw. lottie-web in the system Chrome remains the second backend for "what a Lottie consumer sees", and Skottie (`@napi-rs/canvas`) the third for imported foreign Lottie files. Now that AE 2026 is on the development Mac, the SVG backend gets calibrated against real AE frames (`comp.saveFrameToPng`), so corporate machines without AE inherit a renderer whose error bars are known.

## 2. Architecture

```
Figma REST ─┐                              ┌─> Scene->SVG->resvg  (render: PNG frames, sheet, GIF, MP4)
Figma SVG  ─┼─> adapters/* ─> Scene+Tracks ─┼─> Scene->Lottie       (preview.html, lottie-web backend, hand-off)
Lottie     ─┤        ▲                      ├─> lower -> BuildPlan -> emit -> <name>.jsx + <name>.data.jsx + assets/
AE export  ─┘        │                      └─> Scene->SVG (static exchange, QA)
                 motion API (TS) + bake
```

Modules (all under `src/`): `ir` (types, zod schema, validation, geometry and matrix helpers), `tracks` (keyframe model, shared ease math, springs, bake, evaluation), `motion` (authoring API), `adapters/figma`, `adapters/svg`, `adapters/lottie`, `adapters/ae` (lower, plan, emit, presets, text placement, fonts, ES3 runtime sources, export runtime, merge), `fonts` (index, match, metrics), `render` (svg, lottie-web, skottie backends and encoders), `report` (fidelity report), `cli`.

## 3. The IR

### 3.1 Conventions

Units are design pixels (Figma logical px), y down. Angles are degrees, clockwise positive (AE and Lottie convention; Figma's counter-clockwise rotation is converted at import). Opacity, scale and gradient positions are unit factors (0..1, 1.0 = 100%); adapters convert to percent. Colors are sRGB floats 0..1 with alpha carried separately. Time is frames at `scene.fps`; keys from Claude are integers, keys imported from AE may be fractional (AE stores seconds). Transforms are 2x3 affine matrices relative to the direct parent (REST chaining rule, verified 493/493 in followup-5); the Figma MCP/plugin convention (container-relative) is converted by the adapter, never stored. Bezier tangents are relative to their vertex (AE Shape and Lottie convention). Children are stored bottom to top (Figma order); adapters reverse for AE index 1 and Lottie `layers[0]`.

### 3.2 Core types (TypeScript, `src/ir/types.ts`)

```ts
export type NodeId = string;            // Figma id when imported ("12:34", "I12:34;56:78"), else "n:<ulid>"
export type FontId = string; export type AssetId = string;
export type Mat2x3 = [a: number, b: number, c: number, d: number, tx: number, ty: number];
export type Vec2 = [number, number]; export type RGB = [number, number, number];

export interface SceneFile {
  version: 1; id: string; name: string;
  fps: number; durationFrames: number;           // default 30, 150
  size: { w: number; h: number };                 // root comp size
  root: NodeId; nodes: Record<NodeId, Node>;
  fonts: Record<FontId, FontRef>; assets: Record<AssetId, Asset>;
  tracks: Track[]; markers: Marker[];
  meta: { generator: string; created: string; source?: SourceRef };
  ext?: { figma?: FigmaSceneExt; ae?: AeSceneExt; [k: string]: unknown };
}

interface NodeBase {
  id: NodeId; name: string; parent: NodeId | null; children: NodeId[];
  visible: boolean; locked: boolean; opacity: number; blend: BlendMode;   // BlendMode: Figma's 16 + 'passThrough'
  transform: { m: Mat2x3; pivot: Vec2 };          // pivot: anchor in node-local px (default node centre)
  size: { w: number; h: number };                 // node-local box; geometry lives inside it
  effects: Effect[];
  mask?: { type: 'alpha' | 'vector' | 'luma' };   // this node masks later siblings
  maskedBy?: NodeId;                              // resolved at import; validator checks both sides agree
  origin: 'figma' | 'svg' | 'lottie' | 'ae' | 'authored';
  ext?: { figma?: FigmaNodeExt; ae?: AeNodeExt; [k: string]: unknown };
}
export type Node = ContainerNode | ShapeNode | BooleanNode | TextNode | ImageNode;

export interface ContainerNode extends NodeBase {
  type: 'container'; kind: 'frame' | 'group' | 'component' | 'instance' | 'comp';
  clipsContent: boolean; background: Paint[];     // frame fill becomes a bottom rect layer in AE
  timing?: { ip: number; op: number; st: number; stretch: number; timeRemap?: Track['id'] }; // kind 'comp' only
}
export interface ShapeNode extends NodeBase {
  type: 'shape'; geometry: Geometry; fills: Paint[]; stroke: StrokeSpec | null;
}
export interface BooleanNode extends NodeBase {   // children are operands, drawn bottom to top
  type: 'boolean'; op: 'union' | 'subtract' | 'intersect' | 'exclude';
  flattened: BezierPath[]; fillRule: FillRule;    // Figma fillGeometry; used by SVG/Lottie preview, Merge Paths in AE
  fills: Paint[]; stroke: StrokeSpec | null;
}
export interface TextNode extends NodeBase {
  type: 'text'; content: string;                  // '\n' paragraph break, ' ' forced line break
  box: { mode: 'point' | 'box'; autoResize: 'none' | 'height' | 'widthAndHeight'; vAlign: 'top' | 'center' | 'bottom' };
  style: TextStyle; runs: { start: number; end: number; style: Partial<TextStyle> }[];
  outlines?: BezierPath[];                        // Figma fillGeometry glyph outlines, fallback only
  metrics?: { lineHeightPx: number; firstBaselineY: number; ascentPx: number; descentPx: number }; // predicted, Section 4.3
}
export interface ImageNode extends NodeBase { type: 'image'; asset: AssetId; scale: number; } // rasterised node or footage

export type Geometry =
  | { kind: 'path'; paths: BezierPath[]; fillRule: FillRule }
  | { kind: 'rect'; radii: [number, number, number, number]; smoothing: number }
  | { kind: 'ellipse'; arc?: { start: number; sweep: number; innerRadius: number } }
  | { kind: 'polystar'; points: number; outer: number; inner?: number; rotation: number };
export interface BezierPath { closed: boolean; v: Vec2[]; i: Vec2[]; o: Vec2[] }  // equal lengths, node-local
export type FillRule = 'nonzero' | 'evenodd';

export type Paint =
  | { kind: 'solid'; color: RGB; alpha: number; opacity: number; blend: BlendMode; visible: boolean }
  | { kind: 'gradient'; shape: 'linear' | 'radial' | 'angular' | 'diamond';
      start: Vec2; end: Vec2; radius: Vec2;       // node-local px, from gradientHandlePositions x size
      stops: { pos: number; color: RGB; alpha: number }[]; opacity: number; blend: BlendMode; visible: boolean }
  | { kind: 'image'; asset: AssetId; mode: 'fill' | 'fit' | 'stretch' | 'tile';
      placement: Mat2x3;                          // image px -> node-local px, derived at import (Section 4.8)
      tileScale?: number; rotation: number; filters?: Record<string, number>; opacity: number; blend: BlendMode; visible: boolean };

export interface StrokeSpec {
  paints: Paint[]; weight: number; align: 'center' | 'inside' | 'outside';
  cap: 'butt' | 'round' | 'square'; join: 'miter' | 'round' | 'bevel'; miterLimit: number;
  dashes: number[]; dashOffset: number; perSide?: { t: number; r: number; b: number; l: number };
}
export type Effect =
  | { type: 'dropShadow'; offset: Vec2; radius: number; spread: number; color: RGB; alpha: number; showBehind: boolean; visible: boolean }
  | { type: 'innerShadow'; offset: Vec2; radius: number; spread: number; color: RGB; alpha: number; visible: boolean }
  | { type: 'layerBlur'; radius: number; visible: boolean }
  | { type: 'backgroundBlur'; radius: number; visible: boolean };

export interface TextStyle {
  font: FontId; size: number; letterSpacingPx: number; lineHeightPx: number | 'auto';
  paragraphSpacing: number; align: 'left' | 'center' | 'right' | 'justify';
  case: 'original' | 'upper' | 'lower' | 'title'; decoration: 'none' | 'underline' | 'strikethrough';
  fills: Paint[]; stroke: StrokeSpec | null;
}
export interface FontRef {
  id: FontId; family: string; style: string; weight: number; italic: boolean; postScriptName: string | null;
  resolved?: { file: string; psName: string; matchStage: 1 | 2 | 3 | 4 | 5; metrics: FontMetrics; aeCandidates: string[] };
}
export interface Asset { id: AssetId; kind: 'image' | 'font' | 'preset'; path: string; sha256: string; mime: string; w?: number; h?: number }
```

Extension carriers are typed and namespaced, never free-form at the top level. `FigmaNodeExt` holds `nodeId, fileKey, version, figmaType, componentId, layoutMode, constraints, exportSettings, unknownFields` (any REST field the adapter did not understand is kept verbatim, so nothing is lost silently). `AeNodeExt` holds `label, comment, shy, guide, collapse, folder, markers[], layerStyles[], rawEffects[] ({matchName, params}), expressions ({path: string}), layerId (filled after a build), matte override`. Expressions and raw effects are only honoured when the Scene's `meta.generator` is `figae-motion` or `figae-ae-export`, never for Figma- or Lottie-sourced data (Section 4.15). Scene -> Lottie writes the whole `ext` subtree into `meta.custom.figae` (spec-sanctioned, ignored by lottie-web per the grep in the lottie-spec digest) so a Lottie that came from figae re-imports losslessly; foreign Lottie simply has none.

### 3.3 Tracks (`src/tracks/types.ts`)

```ts
export interface Track {
  id: string; target: NodeId; property: PropertyPath;
  keys: Keyframe[];                                // always materialised; ascending t; >= 1 key
  source?: CurveSource;                            // kept so Claude can re-tune after baking
  separate?: boolean;                              // vector property animated per dimension (AE dimensionsSeparated)
}
export type PropertyPath =
  | 'transform.position' | 'transform.rotation' | 'transform.scale' | 'transform.pivot' | 'opacity'
  | `fills[${number}].color` | `fills[${number}].opacity` | `stroke.weight` | `stroke.paints[${number}].color`
  | 'geometry.paths' | 'geometry.radii' | 'size' | `effects[${number}].radius` | `effects[${number}].offset`
  | 'text.content' | 'text.style.letterSpacingPx' | 'timing.timeRemap'
  | 'trim.start' | 'trim.end' | 'trim.offset';     // trim is an authored-only operator on shape nodes
export interface Keyframe {
  t: number; v: number | number[] | RGB | BezierPath[] | string;
  o?: Handle; i?: Handle;                          // Lottie convention: x time fraction [0,1], y value fraction (overshoot allowed)
  hold?: boolean; to?: Vec2; ti?: Vec2;            // spatial tangents relative to v, position only
}
export interface Handle { x: number | number[]; y: number | number[] }
export type CurveSource =
  | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'penner'; name: PennerName }            // easings.net table; elastic and bounce are bake-only
  | { kind: 'spring'; mass: number; stiffness: number; damping: number; velocity: number; settleEps: number }
  | { kind: 'baked'; origin: 'ae-expression' | 'figma-spring' | 'lottie-dense' | 'spring' };
```

Static values stay on the node; a Track overrides the node's value over time. The evaluator (`tracks/eval.ts`) returns a flattened Scene for frame f (used by the SVG renderer and by `figae diff --frame`). Ease math lives in `tracks/ease.ts`, a pure module with no imports, authored in ES3-compatible syntax so the same file is bundled into the AE export runtime and unit-tested in Node; it implements the Bodymovin forward formulas and the exact inverse from the ae-keyframes-math digest (influence = o.x*100, speed = o.y*d/(o.x*dur), spatial speed along the 200-sample polyline length, COLOR delta x255, SHAPE average speed 1 gated by probe P2).

### 3.4 Validation

`src/ir/schema.ts` defines zod schemas; `figae scene validate` runs schema plus invariants: tree is acyclic with unique ids and one root; every `maskedBy` points to an earlier sibling with `mask` set; tangent arrays match vertex counts; animated `geometry.paths` keys have equal vertex counts; keys ascend and handle x lies in [0,1]; tracks target an existing node whose type owns the property; fonts and assets referenced exist; `--strict` checks asset files on disk by sha256. Figma-sourced scenes additionally pass the AABB check from followup-5: the chained matrix times `size` must reproduce `absoluteBoundingBox` within 0.05 px, failing above 0.5 px. The JSON Schema is generated into `schema/scene.v1.json` for editors and for documentation.

## 4. Positions on the hard problems

### 4.1 Gradients (evidence: likely, probe P1)

Static gradient colours go into AE through generated `.ffx` presets, one file per paint, built in Node by `adapters/ae/presets/ffx.ts` (a port of followup-1's `gen_ffx.py`, which reproduces AEUX's CC 2014 template byte for byte). The `tdsp` path is tailored to the real structure (group index and G-Fill or G-Stroke index within `ADBE Vectors Group`), alpha stops mirror colour stop locations with midpoint 0.5, paint opacity goes to `ADBE Vector Fill Opacity`. Presets are written next to the `.jsx` at build time, so the runtime never writes files and the write-files preference is irrelevant. The runtime applies them with the AEUX ritual: comp open in viewer, `app.activeViewer.setActive()`, deselect all layers and properties, set Type, Start, End and HiLite via `setValue`, select only the target paint group, `layer.applyPreset(file)`, deselect, and treat a grown `comp.numLayers` as the failure signature and roll back via the undo group. Angular and diamond gradients are rasterised: the Scene -> SVG renderer draws them locally (no Figma call), resvg produces the PNG, and the node becomes an ImageNode matted by its own geometry. Animated gradient colours are not expressible in v1; the motion API offers `crossfadeGradient()`, which duplicates the group and animates the two fill opacities; the report records it. Linear and radial start and end come from `gradientHandlePositions` scaled by `size` into node-local px (handle semantics are "likely" in the figma-rest digest); elliptical radials become a scaled shape group with the stroke moved to a sibling group so stroke width is not distorted. Probe P1 (`probes/p1-gradient-ffx-matrix.jsx`) runs the matrix the follow-up specified (fill at index 1 and 2, G-Stroke, wrong tdix on purpose, preset applied behind another app) on 26.5 and saves the project so the `.aep` text can be scanned for the stops.

### 4.2 Inside and outside strokes (evidence: verified on Figma's model, likely on AE pixels, probe P5)

The Scene stores `stroke.align` and the AE adapter lowers it exactly the way Figma renders: the path stroked at 2x weight, clipped by the fill geometry. INSIDE on a node that owns its layer: one shape group [path, 2x stroke] plus a layer mask (`ADBE Mask Atom`, mode Add, path = fill geometry in layer space). OUTSIDE: a separate stroke-only layer with an `ALPHA_INVERTED` track matte from the fill layer, or, when the fill is opaque with normal blending, the cheaper same-layer form with the Fill listed above the Stroke. `strokeGeometry` is never treated as the inside or outside region (it is centre-aligned at nominal weight, followup-2); it is kept in `ext.figma` for the explicit `--expand-strokes` option and for the arrow and washi caps AE cannot draw. Offset Paths and Merge Paths are not used for alignment. Scene -> Lottie emits `masksProperties` mode `a` with `inv` for the same construction, which lottie-web 5.13 and Skottie both honour; Scene -> SVG emits the `<mask>` form. Dash offset is set to half the first dash (Figma's half-dash start). P5 builds rect, open path and dashed path at INSIDE and OUTSIDE, saves frames, and diffs them against the Figma PNG export to settle the dash-offset sign and the mask origin.

### 4.3 Text placement and fonts (evidence: Figma side verified, AE side likely, probe P3)

The Figma side is solved: `ir/text-metrics.ts` predicts line height and baselines with the verified half-leading model (hhea metrics only, line height rounded to whole px, first baseline = roundHalfUp(blockTop + (L - (asc + desc))/2 + asc)), cross-checked against `absoluteRenderBounds` at import. The AE side uses the recipe that needs no AE ascent metric: create point text for `widthAndHeight` auto-resize and box text otherwise, set `text` first (with `\r` paragraph breaks and U+0003 forced breaks), then whole-document attributes with explicit px leading and `autoLeading = false`, then `characterRange` runs on 24.3+, one `setValue`, then re-read `baselineLocs` and solve `position = figmaBaseline - (baselineLocs - anchor)`. On 24.6+ the box variant first tries `boxFirstBaselineAlignmentMinimum` = Figma's first-baseline offset and falls back to the baselineLocs nudge. Fonts: `fonts/index.ts` scans the user-readable font folders on macOS and Windows (including the Adobe Fonts livetype cache and per-user Windows fonts), parses name, OS/2, hhea and fvar with fontkit, and `fonts/match.ts` runs the five-stage match from followup-4 (nameID 6, exact family and subfamily, normalised synonyms, nearest weight and italic bit, variable instances) generating TN5902 candidates. The `.jsx` resolves at runtime through `app.fonts.getFontsByPostScriptName -> getFontsByFamilyNameAndStyleName -> familyPrefix + postScriptNameForDesignVector`, assigns `textDocument.fontObject`, never the string setter, and asserts `missingOrSubstitutedFonts` is empty, writing the result into the evidence log. `figae fonts doctor` prints the match stage, file and candidates for every TypeStyle before anyone animates. Tracking is `letterSpacingPx / size * 1000` (the only formula with evidence; AEUX's 3.9 factor is rejected). P3 is the existing `ae_text_metrics_probe.jsx`, run on 24.0, 24.6 and 26.5, with its JSON committed as fixtures.

### 4.4 Transform decomposition (evidence: verified)

The adapter stores the direct-parent 2x3 matrix. The AE lowering never uses Figma's `rotation` scalar. With the layer anchor at the node centre c (animator-friendly, and exact because REST matrices have unit axes): position = M·c, and if det > 0 then rotation = atan2(m10, m00) and scale = [1, 1]; if det < 0 choose between scale [-1, 1] with rotation atan2(-m10, -m00) and scale [1, -1] with rotation atan2(m10, m00) by the smaller absolute rotation. Skew (|m00·m01 + m10·m11| > 1e-3) or non-unit axes bake the matrix into the geometry and leave the layer transform at identity. Group children keep their own direct-parent matrices because the AE group layer is a parent (Section 4.6), so nothing is pre-multiplied unless a group is flattened. The AEUX asin heuristic is not ported. The fixture file `CJPPf3LE3pSL703NxzaEV0` from followup-5 is the regression asset once a token exists.

### 4.5 Group opacity (evidence: likely on AE, probe P4)

Scene semantics are atomic (Figma and Lottie agree). The shared isolation planner (`adapters/plan/isolation.ts`, used by both the AE and Lottie adapters) decides per container: a group with opacity < 1 and more than one visible child becomes a precomp with Collapse Transformations off and layer Opacity; a group with one child folds the opacity into that child's layer; a container that becomes a single shape layer uses layer Opacity. `ADBE Vector Group Opacity` is never used for group opacity in v1. P4 (`probes/p4-group-opacity.jsx`) renders two overlapping 50% fills inside one group at 50% group opacity and saves the frame; if AE composites atomically the planner gains a cheaper option, otherwise the rule stands.

### 4.6 Masks and mattes (evidence: verified API, likely on sharing, probe P10)

A mask node applies to its later siblings. If exactly one sibling is masked, the adapter calls `setTrackMatte(matteLayer, type)` on it (23.0+ API; 24-26 all have it) and places the matte layer directly above, shy, label Aqua, named after the Figma node. If several siblings are masked they are precomposed first so one matte serves one layer; the precomp is sized to the union bounds. ALPHA and VECTOR map to `TrackMatteType.ALPHA`, LUMINANCE to `LUMA`. Nested groups among the masked siblings are inside the precomp, which matches Figma's "everything above the mask in this parent" rule. Lottie gets `tt` plus `tp` with the `td` layer directly above (so legacy and current players agree); the SVG renderer emits `<mask>` with `mask-type`. The mask node's own effects and strokes are dropped from the matte and reported. P10 checks whether one matte may serve several non-adjacent layers on 26.5 (unverified) so the precomp step can be relaxed later.

### 4.7 Clipping and Collapse Transformations (evidence: verified from vendor docs)

Rule table, applied by the same planner: a frame with `clipsContent` becomes a precomp with CT off (clips, atomic opacity, rasterises at precomp size; the report warns when the precomp is later scaled above 100%). A non-clipping frame, component or instance becomes a precomp with CT on (pixel sharp, pass-through blending) unless it has opacity < 1, a non-normal blend mode, effects or a mask, which force CT off. A plain group (opacity 1, no effects, normal or pass-through blend, no clip, not masked) becomes a guide shape layer parent (an invisible rectangle of the group bounds so it is selectable, `guideLayer = true`, shy, comment `figae:group`), children parented with `setParentWithJump`. `--profile flat` pre-multiplies plain groups away for icon work, and `--profile lottie-safe` precomps only where Lottie needs isolation. A clipping frame with pass-through children cannot satisfy both settings; clipping wins and the report says so.

### 4.8 Image crop modes (evidence: likely, Figma-side check F1, AE probe P8)

Image paints are not rasterised by default; the original bitmap is fetched once from `GET /v1/files/:key/images` and becomes footage. The adapter computes `placement` (image px -> node-local px): FILL scales by max(W/iw, H/ih) and centres, FIT by min(...) and centres, STRETCH applies `imageTransform` (interpreted as the normalised unit square mapped onto the node box; this is the one unverified mapping and F1 compares it against the SVG export's `<pattern><use transform>` for the same node, costing one Tier 1 image call or one manual export), TILE scales by `scalingFactor` and repeats. Paint rotation is applied about the node centre after scaling (order unverified, also covered by F1). AE lowering: footage layer with scale, rotation and position from `placement`, matted by the node geometry (alpha matte) or, for an unrotated rectangle, cropped by a precomp; TILE uses the Motion Tile effect (`ADBE Tile`), whose parameter indices P8 freezes by iterating matchnames. Non-rectangular or filtered images fall back to rasterising the node via the local SVG renderer.

### 4.9 Easing, springs and baking (evidence: formulas verified, SHAPE and COLOR units likely, probe P2)

Claude authors motion against the Tracks model with cubic handles in Lottie convention. `tracks/bake.ts` materialises every `CurveSource` before export: cubic and Penner names stay single-segment handles (easings.net table), elastic and bounce are sampled, and springs use the closed-form damped harmonic oscillator (under-, critically- and over-damped branches) sampled once per frame from the key's time until |x| and |x'| stay under `settleEps` for 3 frames, emitted as LINEAR keys with Bodymovin's collinear-key pruning. Figma spring presets map directly onto mass, stiffness and damping. The AE lowering (`adapters/ae/lower-keys.ts`) converts handles to `KeyframeEase` with the inverse formulas, clamps influence to [0.1, 100], writes true linear segments as LINEAR interpolation and holds as HOLD, pads Scale to three eases, and for position checks the spatial constraints (one shared ease, 0 <= o.y <= 1, 0 <= i.y <= 1); when they fail it sets `dimensionsSeparated` and keyframes `ADBE Position_0/1` as OneD, or bakes when `separate` is false. The runtime follows the verified order (all keys via `setValuesAtTimes`, then interpolation, then clear auto and continuous flags, then eases, then spatial tangents and roving off, then re-assert types, then read back `keyTime` and verify `Math.round(keyTime·fps)`). P2 (`probes/p2-ease-units.jsx`) dumps eases on Opacity, Position, Scale, Fill Color, Mask Path and Source Text so SHAPE and COLOR speed units are frozen before path and colour animation ship.

### 4.10 ES3 payload size and build throughput (evidence: likely, probe P6)

The build emits `<name>.jsx` (runtime, about 60 KB) and `<name>.data.jsx` (`var __FIGAE_DATA = {...};`), pretty-printed with one record per line and no line over 4,000 characters, loaded with `#include` resolved relative to `File($.fileName).parent`, never `json2.parse` and never `$.evalFile` with its 10 s timeout. Numbers are quantised (paths to 3 decimals, transforms to 3, colours to 4); identical paths are deduplicated into a shared table referenced by index. Above 5 MB of data the emitter splits per comp into `<name>.data.N.jsx` files that the runtime includes in sequence, and `--single-file` concatenates everything for hand-carry. The runtime traverses iteratively with an explicit stack, re-fetches indexed-group children by `propertyIndex` after every `addProperty`, shows a palette progress bar updated every 10 layers, wraps the build in one undo group with `beginSuppressDialogs`, and on exception ends the undo group, writes the failing record id into the log and alerts, so a half-built comp is one Undo away from clean. P6 times 1, 5, 20 and 50 MB literals and per-layer, per-preset and per-text costs on 26.5 (macOS now, Windows when Peter is on one) so the chunk size and the predicted build time printed by `figae build ae` rest on measurements.

### 4.11 Preview fidelity and backend choice (evidence: verified for backend capabilities)

Three backends behind `render/backend.ts: renderFrames(scene, {frames, scale}) -> AsyncIterable<{frame, png}>`. (1) `svg` (default): evaluate tracks at frame f, serialise Scene -> SVG, rasterise with `@resvg/resvg-js` (native prebuilt via optional dependencies) or `@resvg/resvg-wasm` (pure WASM fallback), fonts supplied from the resolved font files so metrics match the AE prediction. It draws everything the Scene can express except background blur (reported as "preview approximates: not blurred"). (2) `lottie-web`: Scene -> Lottie, inlined `lottie.min.js` 5.13.0 (vendored) in the system Chrome or Edge through `puppeteer-core` with the deterministic flags, used for Lottie hand-off parity and for the scrubbable `preview.html`; the launcher probes the browser with a 5 s timeout and names the enterprise policies when it fails. (3) `skottie`: `@napi-rs/canvas` LottieAnimation for imported foreign Lottie only. Every render writes `manifest.json` with the backend, the fidelity report and the frame list, so Claude knows which caveats apply when it reads the contact sheet. `preview.html` has two modes: a PNG-sequence scrubber from the svg backend (exact) and the live lottie-web player (what a Lottie consumer sees), with a layer list from the Scene. Which preview to trust before sending to AE: the svg backend, because it is the only one calibrated against AE frames (Section 7) and the only one that draws inside strokes, booleans and per-run text.

### 4.12 Figma rate limits and caching (evidence: verified)

`adapters/figma/rest-client.ts` makes at most one Tier 1 call per pull (`GET /v1/files/:key/nodes?ids=<all frames>&geometry=paths`), one Tier 2 call per file (`/images` imageRef map, cached 14 days) and one Tier 3 call (`/meta`) before every Tier 1 call to skip the fetch when `file.version` is unchanged. Node JSON is cached under `.figae/cache/<fileKey>/<version>/nodes-<sha of ids>.json`, renders for 30 days. A ledger at `~/.figae/ledger.json` keyed by (user id from `/v1/me`, plan key or tier, month) counts before sending, caps at 6 Tier 1 calls unless the seat is known to be Dev or Full (from a persisted 429 header set, `whoami` through the Figma MCP when Claude Code has it, or `--assume-seat`), and never auto-retries Tier 1 when `X-Figma-Rate-Limit-Type` is `low`. `GET /v1/images` is only called with `--rasterize` and then once for all ids. When the budget is gone the ladder is: Figma MCP `download_assets` SVG, manual UI SVG export with ids on and outline text off (imported through the SVG adapter, which records that node ids, auto-layout and component identity are absent), and manual PNG plates. The `.fig` local-copy reader is deferred to v2. The PAT is read from `FIGMA_TOKEN` or `--token-file`, never from an argument, and the scopes documented are `file_content:read`, `file_metadata:read`, `current_user:read`.

### 4.13 Round trip and human-edit preservation (evidence: API verified, evidence paths unverified, probe P7)

Identity is written three ways on every AE layer: `layer.comment = "figae:<nodeId>"`, a 0 s marker whose parameters hold `{nodeId, fileKey, url}`, and the AE `Layer.id` captured into `build/<name>/manifest.json` by the build itself (the runtime writes it into the evidence log). `ae-export.jsx` (ES3, shares `tracks/ease.ts`) walks a comp and writes a Scene directly, not Lottie: transforms, shape contents by matchname, masks, mattes, text documents, keyframes with handles converted by the forward formulas, markers, comments and labels, with gradient colours left as the last values figae sent (Grad Colors cannot be read; the node id lets Node restore them). Output goes to a file when the write-files preference is on; when it is off the script stores the JSON in `app.project.xmpPacket` and calls `app.project.save(File)`, and `figae import ae` extracts the packet from the `.aep` (RIFX text chunk). Whether `save(File)` works with the preference off is unverified; P7 tests it along with `saveFrameToPng`. Merge (`adapters/ae/merge.ts`) is a three-way, id-keyed merge of base (the Scene last sent), AE export and the new Figma Scene: tracks and AE-only ext always come from AE; geometry, paints and text come from Figma unless the AE export changed them, in which case AE wins and the report lists the conflict; new Figma nodes are added; nodes gone from Figma are hidden, never deleted; layers the human renamed still match by comment or marker, and layers they precomposed are matched inside the new comp. `figae build ae --update manifest.json` emits an update plan that sets values in place by `layerByID`, skips keyframed properties (setValue throws on them) and lists them, instead of creating "Frame 2".

### 4.14 Verification without and with live AE (evidence: verified for the Node tooling)

Without AE: unit tests on every pure module with `node:test`; golden fixtures (REST JSON, Figma SVG samples, Lottie samples, scenes) with snapshot `.jsx` output; ES3 gates on the runtime, the export runtime and every emitted `.data.jsx` (`acorn.parse(src, {ecmaVersion: 3, allowReserved: 'never'})` plus ESLint `eslint-plugin-es-x` `restrict-to-es3` with an AE globals allowlist); TypeScript `noEmit` with `types-for-adobe/AfterEffects/24.0` for the runtime; a repo-owned fake AE object model (`test/fake-ae/`) that runs the generated bundle in a `vm` context with no `JSON` global, records every call, validates matchnames against a table generated from the docsforadobe matchname pages, enforces the indexed-group invalidation rule, rejects wrong value shapes and selection-dependent calls without a selection, and asserts version gates. Visual: `figae render` of the svg backend versus lottie-web with `pixelmatch`, gated per fixture. With AE: `figae probe run <name>` executes a probe through `osascript` JXA `doscriptfile` on the Mac (or `afterfx.exe -r` on Windows with AE already open), and every normal build writes `evidence/` next to the `.jsx`: `log.json` (app.version, `$.os`, preference state, per-layer timings, font report, layer ids), `frame-<n>.png` from `comp.saveFrameToPng` at 8 bpc for the frames Claude asked for, and the saved `.aep`. `figae verify build/<name>` checks the bundle, diffs the AE frames against the svg backend and records the measured error so the renderer's trust level is a number, not a feeling.

### 4.15 Security of payload strings (evidence: verified by construction)

`adapters/ae/emit.ts` is the only code that turns data into ExtendScript source. It writes every string double-quoted with `"`, `\`, control characters, U+2028, U+2029 and all non-ASCII as `\uXXXX`, rewrites `</` as `<\/` and `*/` as `*\/`, quotes every object key, rejects non-finite numbers, and emits no identifiers from data. Fuzz tests feed layer names containing quotes, comment terminators, script tags, NUL and lone surrogates and assert the literal parses with acorn ES3 to the same value. File names come from `safeName()` (allowlist `[A-Za-z0-9._-]`, 60 characters, node id suffix) and the runtime only joins them under `File($.fileName).parent`. The runtime never calls `eval` on a data string; expressions are applied only when `meta.generator` is figae's own motion or export generator and `--allow-expressions` is passed, and they are listed in the report. Figma node ids are validated against `^I?\d+:\d+(;\d+:\d+)*$` before they reach a URL, and URLs are built with `URLSearchParams`.

## 5. The three workflows

Workflow 1, Figma -> AE: `figae figma pull <url> --nodes 1:2` (meta check, one nodes call, images map, cache, ledger) -> `figae import figma` (REST JSON -> Scene: direct-parent matrices, paints, strokes with align, text with predicted metrics and resolved fonts, masks resolved to `maskedBy`, booleans with flattened geometry, image placements, unknown fields parked in `ext.figma`) -> `figae scene validate --strict` -> `figae render --frames 0 --backend svg` (Claude looks at the PNG) -> `figae build ae scene.json -o build/Home` (planner decides precomps, guide groups, mattes, stroke constructions and presets; lower converts units; emit writes `Home.jsx`, `Home.data.jsx`, `assets/` with footage and `.ffx`, `report.md`, `manifest.json`) -> Peter runs the `.jsx` from File > Scripts -> `evidence/` comes back -> `figae verify build/Home`.

Workflow 2, Claude animates -> AE: `figae motion run anim.ts -i Home.scene.json -o Home.anim.scene.json` where `anim.ts` (plain TypeScript, executed by Node's built-in type stripping) uses the motion API: `const s = scene(); s.select('Card/Title').animate('opacity', [{t: 0, v: 0}, {t: 12, v: 1, ease: ease.outCubic}]); s.selectAll('List/Item*').stagger(3, el => el.spring('transform.position', {to: [...], stiffness: 180, damping: 14}))` -> `figae bake` (materialises springs, elastic and bounce) -> `figae render --every 6 --sheet --gif` and `figae preview --open` (contact sheet, GIF and scrubber for Claude and Peter) -> iterate -> `figae build ae` (keys lowered to KeyframeEase with the inverse formulas, springs as dense LINEAR keys, spatial constraints handled) -> AE shows real keyframes and eases for human refinement.

Workflow 3, Figma -> Claude motion -> AE -> back: Workflow 1 then 2, then after human edits in AE: Peter runs `build/Home/ae-export.jsx` -> `Home.ae.scene.json` (or the `.aep` with the XMP packet) -> `figae import ae` -> `figae merge --base Home.anim.scene.json --ae Home.ae.scene.json [--figma Home.v2.scene.json]` -> Claude continues against the merged Scene -> `figae build ae --update build/Home/manifest.json` writes an update `.jsx` that changes values in place and leaves human keyframes alone.

## 6. Repository layout

```
figae/
  package.json                 single package, Node >= 22.18, "bin": {"figae": "bin/figae.js"}
  bin/figae.js                 tiny loader that requires dist/figae.cjs
  dist/figae.cjs               committed esbuild bundle of src/ (pure JS deps inlined; native and wasm deps optional at runtime)
  dist/ae/                     committed ES3 runtime bundle (runtime.jsx, export.jsx, json2.jsx) regenerated by `npm run build:ae`
  src/cli/                     one file per command, node:util parseArgs
  src/ir/                      types.ts, schema.ts (zod), validate.ts, walk.ts, matrix.ts, geometry.ts (rect/ellipse/polystar to bezier), text-metrics.ts
  src/tracks/                  types.ts, ease.ts (ES3-safe, shared with AE), penner.ts, spring.ts, bake.ts, eval.ts
  src/motion/                  authoring API: scene(), select(), animate(), stagger(), spring(), timeline helpers
  src/adapters/plan/           isolation.ts (precomp, guide group, matte decisions shared by AE and Lottie)
  src/adapters/figma/          rest-client.ts, cache.ts, ledger.ts, to-scene.ts, paints.ts, strokes.ts, text.ts, images.ts, transforms.ts
  src/adapters/svg/            parse.ts, figma-dialect.ts, to-scene.ts, from-scene.ts (also the renderer's serialiser)
  src/adapters/lottie/         to-scene.ts, from-scene.ts, dialect.ts (Bodymovin 5.12.2 profile), fonts.ts (chars[] generation, v2)
  src/adapters/ae/             lower.ts, lower-keys.ts, plan.ts (BuildPlan types), emit.ts, naming.ts, text-place.ts, fonts-runtime-plan.ts, merge.ts, from-export.ts, presets/ffx.ts
  src/adapters/ae/runtime/     hand-written ES3: main.jsx, comp.jsx, shape.jsx, text.jsx, footage.jsx, keys.jsx, matte.jsx, preset.jsx, evidence.jsx, ui.jsx
  src/adapters/ae/export/      hand-written ES3: ae-export.jsx walker and Scene writer
  src/fonts/                   index.ts (folder scan), match.ts, metrics.ts, doctor.ts
  src/render/                  backend.ts, svg-backend.ts, lottie-web-backend.ts, skottie-backend.ts, encode/{png,sheet,gif,mp4}.ts, player/template.html
  src/report/                  fidelity-report.ts (json + markdown)
  schema/scene.v1.json         generated JSON Schema
  vendor/                      lottie.min.js 5.13.0 (MIT), json2.js (public domain), AEUX NOTICE and template constants (Apache-2.0)
  fixtures/                    figma/ (REST JSON incl. the followup-5 fixture), svg/, lottie/ (minimal.json), scenes/, fonts/ (OFL files), ae/ (probe outputs)
  test/                        unit/, golden/, es3/, fake-ae/ (object model, matchname table, vm harness), visual/
  probes/                      p1-gradient-ffx-matrix.jsx ... p10-matte-sharing.jsx, README with expected outputs
  docs/                        ir.md, ae-mapping.md, conventions.md, figma-budget.md, probes.md, security.md
  CLAUDE.md                    the Claude workflow: commands, what to read, what to look at, what to ask Peter to run
```

## 7. CLI

- `figae figma pull <url|key> --nodes <ids> [--version <id>] [--rasterize] [--assume-seat view|collab|dev|full] [--token-file p]`: reads `FIGMA_TOKEN`; writes cache and ledger; prints the remaining Tier 1 budget.
- `figae import figma <cacheRef|url> -o x.scene.json [--fonts-dir d]`: REST JSON to Scene, resolves fonts, writes `x.assets/`.
- `figae import svg in.svg -o x.scene.json [--dialect figma|generic]`, `figae import lottie in.json -o x.scene.json`, `figae import ae export.scene.json|project.aep -o x.scene.json`.
- `figae scene validate x.scene.json [--strict]`, `figae scene inspect x.scene.json [--tree|--fonts|--losses]`, `figae scene diff a b [--frame n]`.
- `figae fonts doctor x.scene.json`, `figae fonts index [--rebuild]`.
- `figae motion run anim.ts -i x.scene.json -o y.scene.json`, `figae bake y.scene.json [-o z]`.
- `figae render x.scene.json --frames 0,12 | --every n | --all --out dir [--backend svg|lottie-web|skottie] [--scale 2] [--sheet] [--gif] [--mp4]`: PNGs, `manifest.json`, optional contact sheet, GIF (gifenc) and MP4 (h264-mp4-encoder).
- `figae preview x.scene.json [--open] [--port 0] [--artifact]`: writes `preview.html` (inlined lottie-web and PNG strip), serves on 127.0.0.1.
- `figae export lottie x.scene.json -o out.json [--profile preview|handoff]`, `figae export svg x.scene.json --frame 0 -o out.svg`.
- `figae build ae x.scene.json -o build/<name> [--profile neat|flat|lottie-safe] [--fps 30] [--single-file] [--update manifest.json] [--allow-expressions] [--evidence-frames 0,30]`: writes `.jsx`, `.data.jsx`, `assets/`, `ae-export.jsx`, `report.md`, `manifest.json`.
- `figae ae run <file.jsx>`: launches via osascript JXA on macOS or `afterfx.exe -r` on Windows when AE is already open; otherwise prints the File > Scripts instructions.
- `figae merge --base a --ae b [--figma c] -o d`, `figae verify build/<name>`, `figae probe list|run <name>`, `figae doctor` (Node version, optional deps present, browser policy, font folders, proxy variables).

## 8. Dependencies

Runtime, bundled into `dist/figae.cjs`: `zod@4.1.12` (schema and JSON Schema; version is my best knowledge, pin at lockfile time), `@xmldom/xmldom@0.9.12`, `svg-pathdata@9.0.0`, `transformation-matrix@3.1.0`, `fontkit@2.0.4`, `pngjs@7.0.0`, `pixelmatch@7.1.0`, `gifenc@1.0.3`. Optional at runtime (listed in `optionalDependencies`, probed, never required for the AE path): `@resvg/resvg-js@2.6.2` (native, prebuilt via npm optional deps) with `@resvg/resvg-wasm@2.6.2` as the pure-WASM fallback that always works, `puppeteer-core@25.16.0` plus `@puppeteer/browsers@3.2.6` (system Chrome or Edge, no download), `@napi-rs/canvas@1.0.13` (Skottie for foreign Lottie), `h264-mp4-encoder@1.0.12` (MP4 without ffmpeg; the CLI prefers `/opt/homebrew/bin/ffmpeg` when present), `sharp@0.35.5` (faster contact sheets; pngjs is the fallback). Vendored: `lottie-web@5.13.0` `lottie.min.js` (MIT), `json2.js` (public domain), AEUX `.ffx` head/beso/tdb4 constants and the NOTICE (Apache-2.0). Dev only: `typescript@7.0.2` (noEmit type checks; never the emitter), `types-for-adobe@7.2.6`, `esbuild@0.25.10` (bundling `src/` to CJS; the AE runtime is concatenated, not transpiled), `acorn@8.19.0`, `eslint@10.13.0`, `eslint-plugin-es-x@10.1.0`. Babel is not used: the AE code is hand-written ES3. Excluded on licence or install grounds: `@napi-rs/webcodecs` and `@ffmpeg/core` (GPL), `python-lottie` (AGPL, format reference only), `canvas`/`node-canvas` (install-time downloads), `@ffmpeg/ffmpeg` (browser only). The corporate machine needs Node >= 22.18 and git; `dist/figae.cjs` plus `dist/ae/` run without `npm install`, and `figae doctor` says which optional backends are missing.

## 9. Verification strategy

1. Unit tests (`node:test`) for matrix decomposition (the 144 rotation x flip cases), AABB reconstruction, bezier conversion of primitives, ease forward and inverse round trips within 1e-3 (Easy Ease, linear, the easings.net table, overshoot), spring sampling against the closed form, text metric prediction against the 35-node Figma measurements, font matching against a fixture font set, the ES3 literal serialiser (fuzzed), ledger and cache logic with a mocked REST server.
2. Golden tests: fixture Scene -> `.jsx` snapshot, Scene -> Lottie snapshot played headlessly by lottie-web when Chrome is present (zero console errors, expected frame count), Scene -> SVG -> resvg PNG compared with pixelmatch to committed references.
3. ES3 gates in CI on `dist/ae/*.jsx` and on every generated `.data.jsx` in the golden set.
4. Fake AE: the generated bundle runs in `vm` against `test/fake-ae/` which implements app, project, items, comps, layers, property groups and the matchname table; it fails on unknown matchnames, wrong value shapes, `setValue` on keyframed properties, `addProperty` reference reuse, selection-dependent calls with nothing selected, and calls above the declared `--min-ae`.
5. Live AE (development Mac now, corporate machines later): `figae probe run` for P1-P10, outputs committed under `fixtures/ae/<version>/`; every build's `evidence/` bundle; `figae verify` diffing AE frames against the svg backend and recording the error.
6. Figma-side checks that cost no AE: F1 image placement versus SVG `<pattern>`, F2 gradient handles versus SVG gradient attributes, run once when a token exists and frozen as fixtures.

## 10. Phasing

v1 ships: `ir`, `tracks`, `motion`, Figma REST import with cache and ledger, Figma-dialect SVG import, AE build (shapes with parametric rect and ellipse, paths, booleans via Merge Paths up to depth 2 else flattened, fills, strokes with alignment, static gradients via `.ffx`, text with runs, footage with FILL, FIT and STRETCH, guide groups, precomps with the CT rules, mattes, drop shadow, layer blur, inner shadow via layer style preset, background blur via adjustment duplicate, markers, comments, folders, labels, evidence bundle), svg render backend with sheet and GIF, Lottie export in the preview profile with `preview.html` and the lottie-web backend, `ae-export.jsx` and `import ae`, three-way merge and update builds. Deferred to v2: foreign Lottie import beyond the figae dialect, Skottie backend, text animators and range selectors, TILE images, animated gradient crossfade helper, `chars[]` glyph export, the `.fig` kiwi reader, Figma MCP motion import, `.aep` RIFX reading, native SVG import on AE 26.2+, variable font axes. Build order: `ir` and validation -> `tracks` and ease math with tests -> `adapters/figma` against fixtures -> `adapters/ae` lower, emit, runtime and fake AE (first live probe session P1, P2, P3, P6, P7 happens here) -> `render/svg` -> `motion` and bake -> Lottie export, player and lottie-web backend -> AE export, import and merge -> SVG import -> report polish and CLAUDE.md.

## 11. Risks

Gradient presets remain the single undocumented dependency; if P1 shows 26.5 rejects CC 2014 bytes, the fallback is capturing a fresh preset from 26.5 and re-deriving the constants, and the raster path keeps builds working meanwhile. The svg backend's trust depends on calibration against AE frames that only Peter's Mac can produce; until P7 confirms `saveFrameToPng` and `save(File)` without the write preference, corporate evidence may be limited to the log. Font absence on corporate machines is detected, not solved; builds gate on the font report. The xmpPacket export path is an untested idea and may fall back to the write preference. Figma schema churn (untyped 2026 fields) is parked in `ext.figma.unknownFields` and rasterised, which keeps imports alive but not faithful. Layer counts can still explode on complex frames; the `flat` profile and the `*` rasterise prefix are the controls, and the report prints the layer count before the user opens AE. Three-way merge conflicts need rules that will only be right after a few real round trips.
