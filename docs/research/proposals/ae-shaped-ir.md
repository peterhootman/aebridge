# Proposal: `aebridge`, an AE-shaped IR with a thin ExtendScript interpreter

Angle: the canonical format is not Lottie. It is a JSON document that mirrors After Effects' own object model (project, folders, footage, comps, layers, property groups addressed by matchName, keyframes stored exactly as the AE API stores them). Figma, SVG and Lottie are importers into that model. The `.jsx` that runs inside AE is a generic interpreter of the model, not a converter. Lottie is produced only as a projection for preview and rendering, with a fidelity report attached.

Repo `aebridge`, CLI `aeb`, IR file extension `.aeir.json`.

## 1. Why an AE-shaped IR wins

Everything hard in this bridge is hard because an intermediate format cannot say what AE needs to hear. Lottie has one text style per document (Figma has per-character runs, AE has `characterRange` on 24.3+). Lottie normalizes each ease to a unit square per segment, so a zero-delta segment loses its ease (Bodymovin substitutes 1 for |d| < 1e-7), spatial overshoot is unrepresentable, and `speed`/`influence` must be reconstructed by division. Lottie has no folders, labels, comments, marker parameters, `dimensionsSeparated`, collapse transformations, layer styles, or `Custom` values (gradient colors). Each of those is something "neat, editable, animation-ready" depends on, and each is where a Lottie-canonical design would drop data or invent an extension namespace that lottie-web ignores and the `.jsx` special-cases anyway.

An AE-shaped IR removes the lossy hop. The importer does the semantic work once, in Node, under tests: `relativeTransform` becomes Anchor/Position/Rotation/Scale, inside strokes become the 2x-stroke-plus-mask construction, group opacity becomes a precomp with Collapse Transformations off. The `.jsx` sets literal values on literal matchNames. The exporter reads the same tree back into the same shape, so human edits survive. Claude authors through an alias layer; the compiler converts cubic handles into `KeyframeEase(speed, influence)` in Node, where the math is unit-tested; the `.jsx` never computes.

What it costs:

1. Lottie export is a projection with known losses, so previews need a fidelity report and a backend chosen per feature set.
2. Two importers and one exporter must agree on AE semantics; the matchName table and the fake AE object model are that contract and must track AE releases.
3. Claude must think in AE vocabulary; the `motion` API hides matchNames behind aliases (`position`, `opacity`, `path`, `fill.color`).
4. The Lottie importer is Bodymovin's importer re-implemented in Node (about 1,200 lines from MIT source).

Every lossy conversion now sits at a boundary the user already accepts as lossy (preview), never on the path to AE.

## 2. The intermediate representation

### 2.1 Shape of the document

One `.aeir.json` is a whole project. Times are frames (fractional allowed for AE-sourced sub-frame keys) with the frame rate on the comp; the interpreter converts with `frame / comp.frameRate`. Values are AE values in AE units: pixels, degrees, percent, 0..1 colors, positions in the parent layer's space, paths as AE `Shape` objects (tangents relative to each vertex, as in Lottie `v/i/o`). Property trees are ordered, so indexed groups (shape Contents, Masks, Effects, Dashes) round-trip in insertion order.

```ts
export interface AeirProject {
  aeir: 1; id: string;
  meta: { name: string; fps: number; density: 1 | 2 | 3; sources: SourceRef[]; tool: string };
  folders: AeirFolder[]; footage: AeirFootage[]; comps: AeirComp[];
  root: string; defs: Record<string, AeirShapePath>;   // main comp id; geometry deduplicated by hash
}
export interface AeirFolder { id: string; name: string; parent?: string; label?: number; comment?: string }
export interface AeirFootage {
  id: string; name: string; folder?: string; comment?: string;
  source:
    | { kind: 'file'; path: string; width: number; height: number; alphaMode: 'STRAIGHT' | 'PREMULTIPLIED' | 'IGNORE' }
    | { kind: 'solid'; color: Rgb; width: number; height: number }
    | { kind: 'placeholder'; width: number; height: number };
  origin?: Origin;
}
export interface AeirComp {
  id: string; name: string; folder?: string; comment?: string; label?: number;
  width: number; height: number; frameRate: number; durationFrames: number;
  bgColor: Rgb; workArea?: [number, number]; hideShyLayers?: boolean;
  markers?: AeirMarker[];
  layers: AeirLayer[];                       // layers[0] is AE index 1 (top)
  origin?: Origin;
}
export type LayerKind = 'shape' | 'text' | 'footage' | 'solid' | 'null' | 'precomp' | 'adjustment';
export interface AeirLayer {
  id: string; name: string; kind: LayerKind;
  source?: string; parent?: string;          // footage or comp id; parent layer id
  inFrame: number; outFrame: number; startFrame: number; stretch?: number;
  flags: { enabled?: boolean; shy?: boolean; locked?: boolean; solo?: boolean; guide?: boolean;
           collapseTransformation?: boolean; motionBlur?: boolean; adjustment?: boolean };
  blendingMode?: AeBlendingMode; label?: number; comment?: string;
  trackMatte?: { layer: string; type: 'ALPHA' | 'ALPHA_INVERTED' | 'LUMA' | 'LUMA_INVERTED' };
  props: AeirPropertyGroup;                  // whole tree: ADBE Transform Group, ADBE Root Vectors Group, ...
  markers?: AeirMarker[]; resolve?: ResolveDirective[]; origin?: Origin;
}
export interface AeirPropertyGroup { mn: string; name?: string; enabled?: boolean; children: (AeirPropertyGroup | AeirProperty)[] }
export interface AeirProperty {
  mn: string;
  type: 'OneD' | 'TwoD' | 'TwoDSpatial' | 'ThreeD' | 'Color' | 'Shape' | 'TextDocument' | 'LayerIndex' | 'MaskIndex' | 'Custom';
  value?: AeValue; keys?: AeirKeyframe[]; expression?: string; separated?: boolean;
}
export interface AeirKeyframe {
  t: number; v: AeValue;
  interpIn: 'LINEAR' | 'BEZIER' | 'HOLD'; interpOut: 'LINEAR' | 'BEZIER' | 'HOLD';
  easeIn?: KeyframeEase[]; easeOut?: KeyframeEase[]; tanIn?: number[]; tanOut?: number[];
  roving?: boolean; temporalContinuous?: boolean; temporalAutoBezier?: boolean;
  spatialContinuous?: boolean; spatialAutoBezier?: boolean;
  baked?: { fn: 'spring' | 'bounce' | 'elastic' | 'custom'; params: Record<string, number>; from: number; to: number };
}
export interface KeyframeEase { speed: number; influence: number }     // AE units, influence 0.1..100
export type AeValue = number | number[] | AeirShapePath | AeirTextDocument | AeirGradientColors | { ref: string };
export interface AeirShapePath { closed: boolean; v: [number, number][]; i: [number, number][]; o: [number, number][] }
export interface AeirGradientColors { color: { pos: number; mid: number; rgb: Rgb }[]; alpha: { pos: number; mid: number; a: number }[] }
export interface AeirTextDocument {
  text: string;
  font: { candidates: string[]; family: string; style: string; weight: number; italic: boolean };
  fontSize: number; fill?: Rgb; stroke?: { color: Rgb; width: number; overFill: boolean };
  tracking: number; leading: number | null; baselineShift?: number;
  justification: 'LEFT' | 'RIGHT' | 'CENTER' | 'FULL_LAST_LEFT' | 'FULL_LAST_RIGHT' | 'FULL_LAST_CENTER' | 'FULL';
  caps?: 'NORMAL' | 'ALL' | 'SMALL'; spaceAfter?: number;
  box?: { size: [number, number]; verticalAlign?: 'TOP' | 'CENTER' | 'BOTTOM'; firstBaselineMin?: number; autoFit?: 'NONE' | 'HEIGHT' };
  runs?: { start: number; end: number; style: Partial<Pick<AeirTextDocument, 'font' | 'fontSize' | 'fill' | 'tracking' | 'caps'>> }[];
}
export interface AeirMarker { t: number; comment: string; duration?: number; label?: number; params?: Record<string, string> }
export interface Origin {
  figma?: { fileKey: string; nodeId: string; version: string; type: string; strokeAlign?: 'INSIDE' | 'OUTSIDE' | 'CENTER';
            paint?: unknown; flattenedPath?: AeirShapePath; role?: 'node' | 'matte' | 'crop' | 'stroke' | 'group' | 'bg' };
  lottie?: { ind: number; path: string };
  svg?: { id: string; xpath: string };
}
export type ResolveDirective = { kind: 'textBaseline'; x: number; y: number } | { kind: 'fontByCandidates' };
```

### 2.2 AE-only and Figma-only data

AE-only data is native: labels, comments, folders, markers with `params`, guide and shy flags, collapse transformations, `trackMatte` by reference, `dimensionsSeparated`, expressions, layer styles as ordinary groups under `ADBE Layer Styles`. Nothing is an extension.

Figma-only data lives in `origin.figma` on every layer, comp and footage item: provenance (file key, node id, version) for the round trip, and the source semantics the AE construction approximates (`strokeAlign`, the raw `paint` for anything rasterized, the boolean's `flattenedPath` from Figma's resolved `fillGeometry` because lottie-web never renders merge paths, and `role` to tell helper layers from design nodes). The interpreter never reads `origin`; importers, merge and reports do.

`Custom` exists for one property, `ADBE Vector Grad Colors`, which script cannot read or write (verified). The IR stores stops, the build turns them into `.ffx` files, the exporter marks the property unreadable and the merge treats it as human-owned.

### 2.3 Validation

Three layers, all in Node, before any `.jsx` exists: `src/ir/schema.json` (JSON Schema, ajv) for structure; `src/ir/matchnames.json`, a checked-in table mapping every matchName the runtime may touch to container kind, parent, value type, range, minimum AE version and keyability, seeded from the docsforadobe pages and `types-for-adobe` 7.2.6 and frozen from live enumeration on AE 26.5 (probe P6 iterates `property(i).matchName`); and `src/ir/lint.ts` with an `ae` profile (matte in same comp, parent cycles, indexed-group order, runs inside the string, two vertices minimum) and a `lottie-safe` profile that flags what the projection loses.

## 3. Workflows and data flow

### 3.1 Figma design to After Effects

1. `aeb figma fetch <fileKey> --nodes 12:34,56:78`: one Tier 3 `GET /v1/files/:key/meta` (version check), one Tier 1 `GET /v1/files/:key/nodes?ids=...&geometry=paths` for all frames, one Tier 2 `GET /v1/files/:key/images` for the imageRef map, image bytes. Cached under `.aeb/cache/figma/<fileKey>/<version>/`; output `figma/<fileKey>.<version>.nodes.json`.
2. `aeb import figma ... --out scene.aeir.json --source rest`: `src/figma/normalize.ts` (direct-parent matrices, id normalization, AABB verification) then `src/figma/import.ts`. Writes `scene.aeir.json`, `assets/img_<id>.png`, `fonts.json`.
3. `aeb validate` and `aeb fonts doctor`.
4. `aeb build ae scene.aeir.json --out out/scene/` writes `scene.jsx` (entry), `scene.data.00.jsx` (IR as a JS object literal, chunked), `lib/aeb-runtime.jsx`, `lib/json2.jsx`, `ffx/<hash>.ffx` per gradient, `assets/`, `aeb-export.jsx`, `REPORT.md` (layer count, precomps and why, rasterized nodes, unresolved fonts, lottie-safe findings).
5. The user runs `scene.jsx` from File > Scripts > Run Script File (or `aeb ae run` on a Mac with AE). The runtime builds inside one undo group, saves `scene.aep` beside the script, and writes `evidence/run-<ts>.json` when the write preference allows.

### 3.2 Claude animates in code

1. Claude writes `anim.ts` against the authoring API: `scene.layer('Button').position.keys([{t:0, v:[100,200]}, {t:18, v:[100,120], ease:'easeOutQuint'}])`, `scene.layers(/^Card/).stagger(3, l => l.opacity.fromTo(0, 100, 'easeOut'))`, `scene.layer('Dot').scale.spring({to:[100,100], bounce:0.4, duration:30})`.
2. `aeb motion run anim.ts --scene scene.aeir.json --out scene.anim.aeir.json` runs the script in Node (native type stripping on 23.6+), compiles handles to `KeyframeEase`, bakes springs, emits a new IR.
3. `aeb export lottie ... --glyphs` projects to the Lottie 5.12.2 dialect with `chars[]` glyphs from local fonts and writes `fidelity.json`.
4. `aeb render --sheet 24 --gif` renders frames with Skottie plus a labeled contact sheet and GIF for Claude to read; `aeb preview` serves a scrubbable HTML player on 127.0.0.1, publishable as an Artifact.
5. Iterate, then `aeb build ae`. The `.jsx` sets keyframes in the verified order: create all keys, set interpolation, clear auto flags, set temporal ease, set spatial tangents, roving off, re-assert interpolation, read `keyTime` back to verify frame placement.

### 3.3 Figma to Claude to AE and back

Steps 3.1 and 3.2, then:

1. The human refines in AE. Every layer carries `aeb:id=<id>` in `Layer.comment` and in a 0-frame marker's parameters; comps carry it in `CompItem.comment`; the evidence log maps aeb ids to `Layer.id` (AE 22+).
2. `aeb ae export --comp "Home" --out scene.ae.aeir.json` runs a driver around `aeb-export.jsx`, which reads every layer's property tree generically by matchName (same table), keys with eases and tangents, text documents, masks, mattes, markers, and writes the IR. It needs "Allow Scripts to Write Files and Access Network" (user-level, no admin); the driver detects it, opens the panel with `app.executeCommand(3131)` and explains.
3. `aeb merge --base scene.anim.aeir.json --ae scene.ae.aeir.json --claude scene.next.aeir.json --out merged.aeir.json`: three-way, property-level, keyed by aeb ids. Human keyframes win on properties both sides touched unless `--prefer claude`; layers added in AE are kept; layers deleted in AE stay deleted and are listed; `Custom` values are never overwritten; AE renames are kept.
4. `aeb build ae merged.aeir.json --update scene.ae.aeir.json` emits a script that mutates the open project in place: match by comment id, apply property diffs, add missing layers, never remove, report what it could not match.

Figma Motion keyframes are absent from REST (verified). With the Figma MCP, Claude saves `get_motion_context` output and runs `aeb import figma-motion motion.json --scene scene.aeir.json` (presets to the cubic table, springs baked, HOLD to hold keys, `timelineCohorts` to comp duration). A Lottie exported from Figma's UI goes through `aeb import lottie`.

## 4. The hard problems, decided

### 4.1 Gradients

The IR stores stops; `aeb build` generates one `.ffx` per distinct gradient and structure (`src/build/ffx.ts`, a port of the research's `gen_ffx.py`, which reproduces AEUX's `template_grad2` RIFX body byte for byte and emits N-stop files with the `tdix` path computed from the real group and fill/stroke indices). The runtime applies it with the selection protocol: `comp.openInViewer()`, `app.activeViewer.setActive()`, deselect everything, set Type/Start/End/Opacity by `setValue`, select only the G-Fill or G-Stroke group, `layer.applyPreset(file)`, deselect. Growth in `comp.numLayers` (nothing selected creates a solid) triggers rollback of that layer plus a report entry. Figma per-stop alpha goes to the separate Alpha Stops list at the same locations with midpoint 0.5; paint opacity goes to Fill Opacity. Angular and diamond gradients, and gradients over 16 stops, are rasterized through the Figma images endpoint and placed as footage matted by the shape, paint kept in `origin.figma.paint`. The validator rejects animated gradient colors in v1; Claude animates Start, End, Highlight and Opacity, or cross-fades duplicate groups.

Evidence: structural-slot tolerance is likely (AEUX only). Probe P1 (`probes/p01-gradient-ffx.jsx`) builds the research's matrix (group order, G-Fill and G-Stroke, 2 and 7 stops, wrong tdix, AE not frontmost via osascript) on the dev Mac's AE 26.5, saves the project, and Node scans the `.aep` for `<prop.map` after `ADBE Vector Grad Colors`.

### 4.2 Inside and outside strokes

Construction (a), Figma's own model (verified from its docs and SVG exporter). `strokeGeometry` is never used as the inside or outside region (it is the centered outline at nominal weight). INSIDE: stroke at 2x weight in the group, clipped by a layer mask (`ADBE Mask Atom`, mode ADD, path = `fillGeometry` in layer space) on the node's own layer. OUTSIDE with an opaque fill and normal blending: the fill is listed above the 2x stroke, no mask. OUTSIDE otherwise: a stroke-only sibling layer `"<name> (stroke)"` with an inverted mask. CENTER: nominal weight. Caps, joins and dashes map 1:1 (`lc`/`lj` 1..3, miter limit 1/sin(angle/2), dash offset d/2 for Figma's half-dash start). Offset Paths and Merge Paths are not used (Offset is approximate and direction-dependent; Merge cannot clip a stroke). The Lottie projection emits `masksProperties` mode `a`, implemented by lottie-web and Skottie.

Evidence: verified on the Figma side; the mask-versus-shape coordinate origin on shape layers and the dash-offset sign are likely. Probe P2 builds rect, open path and dashed path with INSIDE and OUTSIDE strokes, saves frames with `saveFrameToPng` at 8 bpc, and `aeb verify` diffs against Figma's PNG export.

### 4.3 Text placement and fonts

Editable text, never outlines by default. Point text for `WIDTH_AND_HEIGHT` auto-resize, box text otherwise. Leading is explicit (Figma's rounded L; `autoLeading = false` in the same TextDocument before `setValue`). Paragraph breaks are `\r`, Figma U+2028 becomes `\u0003`, `spaceAfter` carries `paragraphSpacing`. Tracking is `letterSpacingPx / fontSize * 1000` (the only formula with evidence; AEUX's 3.9 multiplier is wrong away from 16 px). Placement is a `resolve` directive: the runtime creates the layer, sets the document, re-reads `baselineLocs`, and solves `position = target - (baselineLocs - anchor)`; on 24.6+ box text also sets `boxFirstBaselineAlignmentMinimum` to Figma's first-baseline offset and `boxVerticalAlignment`. The Figma baseline model (hhea metrics, rounded line height, half-leading, whole-pixel baselines) is verified by live measurement and lives in `src/fonts/metrics.ts`, so the preview uses the same baselines.

Fonts: `aeb fonts index` scans user-readable font folders on macOS and Windows (Adobe Fonts caches included) and parses name, OS/2, hhea and fvar with fontkit; `src/fonts/match.ts` runs the five-stage matcher (PostScript name, exact family+style, normalized synonyms, weight class, variable instances) and writes TN5902 candidates into the IR. The runtime resolves with `getFontsByPostScriptName`, then `getFontsByFamilyNameAndStyleName`, then the design-vector path, assigns `textDocument.fontObject` (the string setter substitutes silently), and logs `isSubstitute` and `missingOrSubstitutedFonts`. `aeb fonts doctor` reports unresolved styles before anything reaches AE; `--strict-fonts` fails the build.

Evidence: the AE box-text origin and the `leading` versus `autoLeading` behavior are likely. Probe P3 is the research's `ae_text_metrics_probe.jsx`, committed under `probes/`; its JSON output becomes a fixture.

### 4.4 Transform decomposition

The normalizer chains `relativeTransform` through every ancestor for REST data (verified on 493 of 493 nodes) and only through FRAME/COMPONENT/INSTANCE/CANVAS for Plugin-API or MCP data; `transformSpace` is a property of the source, asserted in tests. Decomposition is the det-based formula (verified on all 144 rotation-by-flip cases): det > 0 gives Rotation `atan2(m10, m00)`, Scale [100,100]; det < 0 picks the flip axis with the smaller |rotation|. The REST `rotation` scalar is never used. Geometry stays node-local, the anchor is `[w/2, h/2]`, Position is `M * (w/2, h/2)` in the parent's space, which is AE's parent-space convention once groups become parent nulls under the same rule. Skew and non-unit axes are baked into vertices. Every import recomputes each node's AABB from the chain and compares to `absoluteBoundingBox` (warn above 0.05 px, fail above 0.5 px). AEUX's asin heuristic is not ported.

### 4.5 Group opacity

A Figma GROUP or FRAME with opacity below 1 and more than one visible child becomes a precomp with Collapse Transformations off, opacity on the precomp layer (atomic compositing of nested comps with CT off is verified). With one visible child the opacity multiplies into that child's layer Opacity. Figma group opacity is never written to `ADBE Vector Group Opacity`; that property stays available for Claude-authored motion, and the `lottie-safe` lint warns that lottie-web composites it atomically while AE is believed (likely) to apply it per paint. Probe P4 settles the AE side with two overlapping 50% fills.

### 4.6 Masks and mattes

A Figma `isMask` node becomes a matte layer `"<name> (matte)"` placed directly above the first consumer, and every masked sibling gets `trackMatte = { layer, type }` applied with `setTrackMatte` (AE 23+, verified, one matte serves many layers). VECTOR and ALPHA map to ALPHA, LUMINANCE to LUMA. When masked siblings are not contiguous or carry their own mattes, the masked set is precomped so one matte serves one layer. The Lottie projection emits `tt`/`tp` and duplicates the matte above each consumer so players without `tp` agree with AE.

### 4.7 Clipping and Collapse Transformations

A FRAME with `clipsContent` becomes a precomp sized to the frame with CT off (clipping and atomic opacity hold); its own fill, stroke and radius become a bottom rectangle layer named after the frame with `role: 'bg'`. COMPONENT, INSTANCE and non-clipping FRAME containers become precomps with CT on only when opacity is 1, no effects, NORMAL or PASS_THROUGH blend; otherwise CT off. Non-clipping GROUPs become parent null layers (anchor at group center, guide, shy), keeping one timeline, unless they need isolation (opacity, effects, non-normal blend), in which case they precomp with CT off. `REPORT.md` lists every precomp with its CT setting and reason, because CT off rasterizes at precomp size and softens when scaled.

### 4.8 Image crop modes

Keep the original bitmap. `imageRef` bytes are imported as footage with `alphaMode = STRAIGHT`; FILL is scale-to-cover and FIT scale-to-contain, both centered, with the node's fill geometry as an ALPHA matte layer `"<name> (crop)"`. Rotated, filtered, STRETCH and TILE paints are rasterized through one Figma images call at project density and placed as footage matted by the shape, paint kept in `origin.figma.paint`. STRETCH and TILE semantics are unverified; the open question is Figma-side, so the probe is a fixture file with each mode compared against Figma's SVG `<pattern><use transform>` output, not an AE probe. No surveyed tool keeps the bitmap; this is the main fidelity gain over AEUX and Overlord.

### 4.9 Easing math, springs included

One pure module `src/shared/ease.js`, written in the ES3 subset so the same file is bundled into the runtime and imported by Node, implements Bodymovin's forward formulas and the inverse confirmed against Bodymovin's importer (`influenceOut = o.x*100`, `speedOut = o.y*d/(o.x*dur)`, spatial variants over the 200-sample cubic length). The authoring API accepts named Penner eases (easings.net table), raw cubic handles, AE Easy Ease (influence 33.33, speed 0) and springs. The compiler runs in Node: handles become `KeyframeEase` per dimension, influence clamped to [1, 99]; linear segments become LINEAR with no ease; holds become HOLD. Position keys get spatial tangents (`to`/`ti`, zero for straight lines) and a scalar ease when all dimensions share one ease with `0 <= y <= 1`; otherwise the property is separated (`dimensionsSeparated = true`, keys on `ADBE Position_0/_1`). Springs, bounces, elastic and multi-hump curves are baked to one LINEAR key per frame (zero spatial tangents, roving off, collinear keys dropped) and carry `baked: { fn, params, from, to }` so Claude can re-parameterize and the projection emits the same dense keys. The `.jsx` only calls `setTemporalEaseAtKey` with literal numbers.

Evidence: formulas verified; SHAPE and COLOR speed units and whether `setTemporalEaseAtKey` flips a LINEAR key to BEZIER are unverified. Probe P5 is the research's `probe-ease-units.jsx` (Opacity, Position, Scale, Fill Color, Mask Path, Source Text with known eases, dumping `keyInTemporalEase`, interpolation types and `keyTime`). Until it runs, COLOR uses delta times 255 and SHAPE average speed 1, both behind a flag.

### 4.10 ES3 payload size and build throughput

The payload is a JS object literal (`var __AEB_DATA = {...};`), pretty-printed with no line over 2,000 characters (the 65k-per-line choke is an InDesign report, likely, cheap to avoid), split into `scene.data.NN.jsx` chunks of at most 4 MB, pulled in with `#include` from the entry and, if that fails, `eval(File.read())` with UTF-8 encoding. `json2.jsx` is bundled only for `stringify` in the exporter; the importer never parses JSON text. Geometry is compacted (3-decimal rounding, no trailing zeros, instances deduplicated through `defs` and expanded at build time). The runtime builds inside `beginUndoGroup` and `beginSuppressDialogs`, updates a ScriptUI progress palette every 10 layers, logs per-layer timing, and saves at the end. `REPORT.md` warns above 300 layers and points to the `*` rasterize and `=` combine prefixes (Overlord's single-layer icon mode). Probe P7 measures load time against payload size (1, 5, 20, 50 MB) and per-layer, per-gradient and per-text cost on 26.5 so chunk size and layer budget become numbers.

### 4.11 Preview fidelity and backend choice

Default render backend: `skottie-native` (`@napi-rs/canvas` 1.0.13 `LottieAnimation`), because it needs no browser, no remote-debugging policy and no network, renders merge paths, and accepts embedded glyphs and data: images. `canvaskit-wasm` 0.42.0 (`bin/full`, vendored) is the fallback when optional native dependencies are blocked. The browser backend (`lottie-web` 5.13.0 in the installed Chrome or Edge via `puppeteer-core` 24.43.1) is opt-in with `--backend browser` and is the reference when expressions are present, which the bridge never generates. The interactive preview is one self-contained `preview.html` (lottie-web inlined, scrubber, layer list, fidelity banner) served on 127.0.0.1 and publishable as an Artifact. `aeb export lottie` writes `fidelity.json` listing every feature the projection dropped or approximated (layer styles, Custom values, per-paint group opacity, mixed-ease separated dimensions, background blur, text runs collapsed to the first run); `aeb render` records the backend in the frame manifest. Booleans preview correctly because the projection uses Figma's flattened `fillGeometry` from `origin.figma.flattenedPath` while AE gets live Merge Paths; Claude-authored booleans fall back to Skottie, which renders `mm`.

### 4.12 Figma rate limits and caching

Tier 1 is treated as a monthly budget. A ledger at `~/.aeb/figma-ledger.json` is keyed by `/v1/me` user id, plan key and month; the cap defaults to 6 Tier 1 calls per month (Figma states 20 but warns the real figure may be far lower) and rises when Claude passes `--plan pro --seat full` from the MCP `whoami` result (the only call that reveals plan and seat without spending Tier 1) or a persisted 429 header set proves a higher tier. Every Tier 1 call is preceded by the Tier 3 `/meta` version check and skipped when the cached version matches; node JSON is cached by `{fileKey, version, sorted ids, geometry}`, the image-fills map for 14 days, renders for 30. All frames go in one comma-joined `ids` list; `GET /v1/files/:key` and `GET /v1/images` are never called by default. The count is written before the request (a 429 still consumes), Tier 1 is never auto-retried when `X-Figma-Rate-Limit-Type` is `low`, and the upgrade link is printed. Fallbacks when the budget is gone: `aeb import figma-mcp` (Claude saves `get_design_context` and `use_figma` node dumps; `transformSpace: 'container'`), `aeb import svg` (UI export, id attributes on, outline text off), per-layer PNG reference plates. The `.fig` kiwi reader is deferred to v2.

### 4.13 Round trip and human-edit preservation

Identity by id, never by name (section 3.3). The exporter captures the whole property tree generically, so eases, tangents, roving and interpolation types round-trip exactly as AE stored them; the only unreadable values are `Custom`, which the merge marks human-owned. Update builds never delete, never touch properties the human changed unless told to, and insert new layers relative to matched neighbors. Precompose and rename in AE are survivable because comment and marker travel with the layer. A headless Bodymovin is not used for AE to Lottie: unproven, its gradient read broke on 26.0, and the IR exporter is smaller and reads what the IR needs. The exporter's write needs the scripting preference; on a machine where the user will not enable it, the fallback is `app.project.save` plus a Node RIFX reader, deferred to v2 and tracked as a risk.

### 4.14 Verification without and with live AE

Without AE (CI, every commit): `node:test` unit suites; schema and matchName validation; the ES3 gate (`acorn.parse(src, {ecmaVersion: 3, allowReserved: 'never'})` plus ESLint 10 with `eslint-plugin-es-x` `restrict-to-es3`) on the runtime, the exporter and every generated fixture `.jsx`; the fake AE (`test/fake-ae/`) running the real runtime in `node:vm` against every fixture IR with no `JSON` global, enforcing matchName and value-type rules, throwing on references left stale by `addProperty` on indexed groups, modeling `applyPreset` as "selected layers only, new solid when none", refusing `setValue` on keyed properties, and producing a call log compared to golden snapshots; `@resvg/resvg-js` renders of the IR's SVG projection diffed against Figma's PNG export with `pixelmatch`.

With AE (the dev Mac has 26.5): `aeb ae run` launches a script through `osascript -l JavaScript` (`doscriptfile`, AppleScript form as fallback), waits for the evidence file and collects it; `aeb probe P1..P7` runs the probes and commits their JSON and PNG results under `probes/results/` as fixtures the unit tests assert against; `aeb verify --against ae` renders the same frames through Skottie and through `comp.saveFrameToPng` (8 bpc, after `openInViewer`) and diffs them, so preview-versus-AE divergence is measured per scene. The evidence bundle written by every build (app version, `$.version`, OS, preference state, substituted fonts, layer count, timings, errors, aeb id to `Layer.id` map) is what a corporate user sends back; with the write preference off the script ends with an alert carrying the same summary for a screenshot.

### 4.15 Security of payload strings

The data file is data, provably. Every string passes through one `jsString()` that escapes backslashes, both quotes, all control characters, U+2028 and U+2029, and every non-ASCII code point as `\uXXXX`, so the file is pure ASCII; keys are always quoted; numbers must be finite. After emission, `src/build/ast-gate.ts` parses the data file with acorn at `ecmaVersion: 3` and asserts it is exactly one `var` declaration whose initializer contains only object, array and literal nodes (unary minus on numeric literals allowed), so no Figma string can land in a code position. File names derive from ids (`img_<id>.png`, `<hash>.ffx`), never from node names; the runtime resolves assets only under its own folder and rejects `..` or absolute prefixes; `expression` strings are rejected unless `--allow-expressions`, because expressions execute in AE. Presets come only from the bundle's `ffx/` folder; the runtime writes nothing except the evidence log and exporter output.

## 5. Repository layout

```
aebridge/
  package.json              "aebridge", bin "aeb", node >= 22.12, ESM
  tsconfig.json             Node-side TypeScript
  tsconfig.runtime.json     noEmit checkJs of runtime/ against types-for-adobe AfterEffects/24.0
  eslint.config.js          ES3 flat config for runtime/ and generated fixtures
  CLAUDE.md                 the Claude workflow
  README.md                 setup, launch paths, Figma budget
  LICENSES/                 AEUX NOTICE, Bodymovin MIT, json2, others
  bin/aeb.js                CLI entry
  dist/aeb.cjs              committed single-file CLI bundle, no npm install needed
  dist/vendor/              committed canvaskit.wasm and lottie.min.js
  dist/runtime/             committed aeb-runtime.jsx, aeb-export.jsx, json2.jsx, es3-shim.jsx
  src/cli/                  argument parser, one file per subcommand
  src/ir/types.ts           the interfaces from section 2
  src/ir/schema.json        JSON Schema for .aeir.json
  src/ir/matchnames.json    matchName table: container, parent, type, range, min version, keyable
  src/ir/validate.ts        schema + table validation, lint profiles
  src/ir/ids.ts             stable ids, defs dedupe
  src/shared/ease.js        ES3-subset ease math shared by Node and runtime
  src/shared/bezier.js      cubic length and arc-length sampling
  src/figma/rest.ts         REST client: ledger, cache, version check, 429 handling
  src/figma/normalize.ts    REST and MCP payloads to one FigmaScene, direct-parent matrices, AABB check
  src/figma/import.ts       FigmaScene to IR: layer and precomp policy, naming, folders, labels
  src/figma/transform.ts    det-based decomposition, skew baking
  src/figma/paints.ts       solid, gradient, image crop modes, rasterize policy
  src/figma/strokes.ts      alignment constructions, caps, joins, dashes
  src/figma/text.ts         TypeStyle to TextDocument, runs, baseline targets
  src/figma/effects.ts      shadow, blur, inner shadow, background blur
  src/figma/masks.ts        isMask to mattes, precomp decision for masked sets
  src/figma/motion.ts       get_motion_context JSON to keyframes
  src/svg/parse.ts          xmldom + svg-pathdata pipeline
  src/svg/import.ts         SVG scene to IR, Figma dialect recognizers
  src/lottie/import.ts      Lottie to IR (Bodymovin importer semantics)
  src/lottie/export.ts      IR to Lottie projection + fidelity.json
  src/lottie/chars.ts       chars[] glyph outlines from local fonts
  src/motion/api.ts         authoring API: selectors, aliases, keys, eases, stagger, spring
  src/motion/compile.ts     handles to KeyframeEase, spatial vs separated, baking
  src/fonts/index.ts        font folder scan, fontkit parse, cache
  src/fonts/match.ts        five-stage TypeStyle matcher, TN5902 candidates
  src/fonts/metrics.ts      Figma baseline model, AE leading, Lottie ascent
  src/build/emit.ts         IR to entry .jsx, chunked data, assets, ffx, REPORT.md
  src/build/escape.ts       jsString and number emission
  src/build/ast-gate.ts     acorn literal-only gate
  src/build/ffx.ts          gradient .ffx generator
  src/render/backends/      skottie-native.ts, canvaskit.ts, browser.ts behind renderFrames()
  src/render/frames.ts      frame loop, manifest, PNGs
  src/render/sheet.ts       contact sheet, GIF, MP4
  src/render/preview.ts     preview.html and local server
  src/roundtrip/read.ts     AE export JSON to IR
  src/roundtrip/merge.ts    three-way property merge
  src/roundtrip/diff.ts     IR diff
  src/ae/run.ts             osascript / AfterFX.exe launchers, evidence, probe runner
  runtime/aeb-runtime.jsx   hand-written ES3 interpreter
  runtime/aeb-export.jsx    hand-written ES3 walker, AE to IR
  runtime/lib/              json2.jsx, es3-shim.jsx, ease.js (copied at build)
  runtime/ui/progress.jsx   ScriptUI progress palette
  probes/                   p01..p07 .jsx and results/<name>.<version>.json
  test/unit/                ease, transform, paths, ffx bytes, text metrics, escaping, ledger
  test/fake-ae/             Node model of app, project, items, layers, property groups
  test/fixtures/            Figma JSON, SVGs, Lottie, IR goldens, call-log snapshots
  test/visual/              resvg and AE frame diffs
  docs/ir.md                the IR for Claude: matchNames, units, conventions
  docs/conventions.md       naming, folders, labels, anchors, precomp rules
  docs/figma-budget.md      ledger, caching, fallbacks
  docs/launch.md            launch paths, write preference, evidence
  docs/fidelity.md          what the projection and backends cannot show
  examples/                 fixture frame, IR, motion script, built bundle
```

## 6. CLI

- `aeb doctor`: environment report (Node, AE path, browser, optional deps, Figma token).
- `aeb figma fetch <fileKey> --nodes <ids> [--version <id>] [--images] [--plan <tier> --seat <seat>] [--cap <n>]`: reads ledger and cache, writes `figma/<fileKey>.<version>.nodes.json` and image bytes.
- `aeb import figma <nodes.json> --out <ir> [--source rest|mcp] [--fps 30] [--duration 5] [--density 1|2|3] [--groups null|precomp] [--images editable|raster] [--booleans live|flatten] [--rasterize-prefix '*'] [--combine-prefix '='] [--reference-plate]`: reads node JSON and the font index, writes IR, `fonts.json`, assets.
- `aeb import svg <file> --out <ir>`, `aeb import lottie <file> --out <ir>`, `aeb import figma-motion <motion.json> --scene <ir> --out <ir>`.
- `aeb fonts index [--rebuild]` writes `~/.aeb/fonts-index.json`; `aeb fonts doctor <ir>` prints match stage, file and candidates per style.
- `aeb validate <ir> [--lottie-safe] [--target-ae 24.0]`.
- `aeb motion run <script.ts> --scene <ir> --out <ir>`.
- `aeb export lottie <ir> --out <json> [--glyphs|--no-glyphs]`: writes the Lottie file and `fidelity.json`.
- `aeb preview <ir> [--port 8731] [--open]`: writes `preview/preview.html`, serves on 127.0.0.1.
- `aeb render <ir> --out <dir> [--frames 0-59|all] [--step 1] [--scale 1] [--backend auto|skottie|canvaskit|browser] [--sheet 24] [--gif] [--mp4]`: writes frames, `manifest.json`, `sheet.png`, optional GIF and MP4.
- `aeb build ae <ir> --out <dir> [--single-file] [--chunk-mb 4] [--gradients ffx|ramp|png] [--allow-expressions] [--strict-fonts] [--update <ae.aeir.json>] [--save <name.aep>]`: writes the `.jsx` bundle and `REPORT.md`.
- `aeb ae run <script.jsx> [--app "Adobe After Effects 2026"] [--timeout 600] [--evidence <dir>]`; `aeb ae export --comp <name> --out <ir>`.
- `aeb merge --base <ir> --ae <ir> --claude <ir> --out <ir> [--prefer ae|claude]`; `aeb diff <ir> <ir>`.
- `aeb verify <ir> --against figma <png-dir> | ae <frames-dir> [--threshold 0.02]`: writes `verify/<name>.diff.png` and a score.
- `aeb probe <P1..P7>`: runs a probe through `aeb ae run`, stores `probes/results/`.

## 7. Dependencies

(r) = confirmed on npm by the research on 2026-10-27; (k) = prior knowledge, confirm at install.

Runtime, bundled into `dist/aeb.cjs`: `@xmldom/xmldom` 0.9.12 (r) SVG parsing; `svg-pathdata` 9.0.0 (r) path normalization; `transformation-matrix` 3.1.0 (r) CTMs; `fontkit` 2.0.4 (r) font tables, metrics, glyph outlines; `acorn` 8.19.0 (r) ES3 and AST gates; `ajv` 8.17.1 (k) schema validation; `gifenc` 1.0.3 (r) and `pngjs` 7.0.0 (r) GIF and PNG without native code; `pixelmatch` 6.0.0 (k) diffs; `lottie-web` 5.13.0 (r) vendored for preview and the browser backend.

Optional (`optionalDependencies`, every feature degrades without them): `@napi-rs/canvas` 1.0.13 (r) Skottie native backend, prebuilt, no postinstall; `sharp` 0.35.5 (r) faster contact sheets; `canvaskit-wasm` 0.42.0 (r) WASM Skottie fallback, also committed under `dist/vendor/`; `puppeteer-core` 24.43.1 (r, Node >= 18, downloads nothing) browser backend, executable located by a platform path table; `h264-mp4-encoder` 1.0.12 (r) MP4 without ffmpeg or GPL; `@resvg/resvg-js` 2.6.2 (r) reference rasterizer.

Development: `typescript` 7.0.2 (r) for type-checking only, never emitting ES3; `types-for-adobe` 7.2.6 (r); `eslint` 10.13.0 (r); `eslint-plugin-es-x` 10.1.0 (r); `esbuild` 0.27.0 (k) bundler for `dist/aeb.cjs` only; `@figma/rest-api-spec` 0.46.0 (r).

Vendored source: `json2.jsx` (public domain), trimmed pieces of `extendscript-es5-shim` 0.3.1 (MIT), AEUX's RIFX constants and inner-shadow `.ffx` template (Apache-2.0, NOTICE kept), Bodymovin's ease formulas and importer semantics re-implemented from MIT source. Excluded: `svgo`, `paper`, `node-canvas`, `@ffmpeg/ffmpeg`, `@napi-rs/webcodecs` (GPL), `py-aep` and `python-lottie` (reference only), Babel. Tests use `node:test`; motion scripts use Node's native type stripping (default on 23.6+, the dev Mac has 25.9; `--experimental-strip-types` on 22.x).

## 8. Phasing

Phase 0, the contract (first week): `src/ir` types, schema and matchName table; `runtime/aeb-runtime.jsx` building one comp with one shape layer and one keyed property; the fake AE; the ES3 gates; `aeb ae run`; probes P1 (gradient), P3 (text metrics), P4 (group opacity), P5 (ease units) and P6 (effect parameter enumeration) run on the dev Mac's AE 26.5 and committed as fixtures. Nothing downstream rests on unverified behavior after this week.

Phase 1, workflow 1: `src/figma` (REST client, normalize, import for all node types, gradients through `.ffx`, text with font resolution, images, masks, precomp policy, effects), `src/svg`, `src/build`, `REPORT.md`, `aeb verify --against figma`. Exit: the fixture frame builds on 26.5 with every layer within 0.5 px of Figma and no substituted fonts.

Phase 2, workflow 2: `src/shared/ease.js`, `src/motion`, `src/lottie/export.ts` with `chars[]`, `src/render` (Skottie native, CanvasKit fallback, browser opt-in), contact sheets and GIF, `preview.html`, `aeb verify --against ae`. Exit: a motion script with Penner eases, a stagger and a baked spring round-trips `aeb build` then `aeb ae export` with eases equal to 1e-3.

Phase 3, workflow 3: `runtime/aeb-export.jsx`, `src/roundtrip`, `aeb build --update`, `src/lottie/import.ts`, `aeb import figma-mcp`, `aeb import figma-motion`. Exit: a human edit in AE (moved keyframe, renamed layer, added layer) survives merge with a new Claude pass and an update build.

Deferred: animated gradient colors (GCky keyframe records in `.ffx`, experiment only), text animators (1.5, after P6 freezes the selector matchNames), layer styles beyond inner shadow, the `.fig` kiwi reader, a Node RIFX `.aep` reader for machines that refuse the write preference, AE native SVG import on 26.2+ as an accelerator, a UXP emitter when AE 27 ships it, 3D layers.

Module build order: `ir`, `shared/ease`, `runtime`, `fake-ae`, `build`, `figma/normalize` and `figma/import`, `fonts`, `svg`, `lottie/export`, `render`, `motion`, `lottie/import`, `roundtrip`.

## 9. Risks

- Gradient `.ffx` application may be stricter than AEUX's evidence suggests, or the CC 2014 bytes may stop loading on a future AE; mitigated by per-structure paths, the numLayers check, the `ramp` and `png` fallbacks, and P1 re-run per AE release.
- The Tier 1 monthly budget makes mistakes expensive; mitigated by the ledger, version-gated fetches, a conservative cap and the MCP and SVG fallbacks, but a user who ignores the cap can still lose a month.
- The exporter needs the write preference; a locked-down user who will not toggle it has no round trip until the `.aep` reader ships.
- Preview and AE still disagree on layer styles, background blur, per-paint group opacity and substituted fonts; mitigated by `fidelity.json`, `aeb verify --against ae`, and Claude reading the fidelity report before judging a render.
- AE's composer wraps box text differently from Figma; mitigated by explicit breaks, measured boxes and `fonts doctor`, but long paragraphs can still reflow.
- Layer-count explosion from every-node-a-layer plus helpers (mattes, crops, stroke siblings, group nulls); mitigated by the `*` and `=` prefixes, null-based groups, shared mattes via `setTrackMatte`, and the report's budget.
- The matchName table and the fake AE are a model of AE, not AE; a wrong entry passes CI and fails live. Mitigated by freezing the table from live enumeration (P6) and keeping `aeb probe` cheap to re-run.
- Node and npm on corporate machines are assumed; the committed `dist/aeb.cjs` plus vendored WASM covers the no-install case for everything except the fastest render backend.
- Figma schema churn (untyped `transformModifiers`, `variableWidthPoints`, `TEXT_PATH`, PATTERN, TEXTURE, NOISE) is handled by logging unknowns and rasterizing: imports stay alive but those nodes are not editable.
- Licensing: AEUX constants and the inner-shadow preset are Apache-2.0 and need the NOTICE; nothing GPL or AGPL is vendored.
