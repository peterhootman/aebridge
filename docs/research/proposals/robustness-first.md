# Gangway: a robustness-first architecture for the plugin-free Figma to After Effects bridge

Proposal angle: locked-down machine first. Every module is designed from its failure mode on a corporate Mac or Windows box with no admin rights, no native addons, a TLS-inspecting proxy, a Figma Tier 1 budget of 20 requests per month (often 6 in practice), missing design fonts, Chrome remote debugging disabled, the After Effects preference "Allow Scripts to Write Files and Access Network" off, and AE versions drifting between 24 and 26. The repo is called `gangway` (the plank you carry cargo over by hand when the dock is closed), CLI `gangway`, prebuilt bundle `dist/gangway.cjs`.

Evidence conventions in this document: "verified" means the research digest tags the underlying fact verified; "likely" means source-code or vendor evidence without a live run; "unverified" means a live AE probe must settle it, and the probe is named.

## 1. The position in one paragraph

The canonical interchange format is NOT Lottie. It is a repo-owned, AE-shaped scene document (`SceneDoc`, suffix `.scene.json`, JSON Schema validated) whose numeric conventions are deliberately Lottie's (frames for time, bezier tangents relative to vertices, 0..1 colours, degrees, percent, the Bodymovin keyframe and ease handle model). Lottie is one deterministic projection of the SceneDoc, used for preview and interop, and it carries a loss list every time it is produced. The AE builder consumes the SceneDoc directly, so AE-only data (folders, labels, comments, box-text controls, per-character style runs, stroke alignment constructions, inner shadows, background blur, PASS_THROUGH flags, Figma identity) never passes through a format whose players treat unknown keys inconsistently (lottie-web ignores them, verified; Skottie and ThorVG unverified). Every input (Figma REST, Claude's Figma MCP dumps, a saved `.fig`, a UI SVG export with optional per-layer PNGs, a reference PNG, any Lottie) lifts into the same SceneDoc, so the builder, preview, motion API and round trip see one model however degraded the input was. Every stage emits `report.json` and `report.md` listing what was lost, what cannot be previewed, what needs a human and which fallback is in use, and the CLI prints a one-line degradation banner on every run.

## 2. Failure modes and the design response

| Failure mode | Design response |
|---|---|
| No admin, no native addons | Committed `dist/gangway.cjs` (pure JS), `vendor/canvaskit/` (pure WASM) and `vendor/lottie/lottie.min.js` run with `git clone` and Node 20, no `npm install`. Native speedups are optionalDependencies. A `.jsx` is text interpreted in-process by AE, not an executable for AppLocker purposes (likely). |
| TLS-inspecting proxy | The Figma client uses undici `EnvHttpProxyAgent` (`HTTPS_PROXY`, `NO_PROXY`), `NODE_EXTRA_CA_CERTS` and `--ca-file`; `gangway doctor --figma` makes one Tier 3 call and prints the proxy and certificate diagnosis. Nothing else touches the network; every runtime asset is vendored. |
| Figma Tier 1 budget 20/month (6 in practice) | One `GET /v1/files/:key/nodes?ids=<all frames>&geometry=paths` per batch behind a Tier 3 `/meta` version gate and a ledger capped at 6 when the seat is unknown; never whole-file or `GET /v1/images` calls by default; four zero-API inputs (MCP dumps, `.fig`, SVG, PNG). |
| Missing fonts | A Node font index from file scans feeds preview, baseline math and the `.jsx`; the script resolves to a `FontObject` and asserts `isSubstitute === false`; missing fonts are warnings with an outline-from-`fillGeometry` fallback, never silent substitution. |
| Chrome remote debugging disabled | Default preview is Skottie (vendored CanvasKit WASM, `@napi-rs/canvas` when installed); lottie-web in the system browser is opt-in with a 5 s launch probe, and its absence is reported, not fatal. |
| "Allow Scripts to Write Files" off | The build `.jsx` never writes: `.ffx` presets are generated offline and shipped. Evidence comes from a ScriptUI report palette with selectable text, `app.project.save(File)` (believed ungated, probe P6) and `comp.saveFrameToPng` (undocumented, probe P6); with the pref on the script also writes `EVIDENCE/` files. |
| AE 24 to 26 drift | A `caps` table from `parseFloat(app.version)`; every 24.x+ feature has a fallback; enums compared by name; `.aep` generated on the user's machine, never shipped. |
| Windows and macOS | Launch recipes (`osascript` JXA, `AfterFX.exe -r`) are conveniences; the guaranteed entry is File > Scripts > Run Script File; platform differences live in `platform.ts` and `ae/runtime/10-caps.jsx`. |
| Half-built comps | New project by default, one undo group per comp; on exception the script stops, leaves a comp marker `GANGWAY FAILED AT <step>` and shows the report. |
| Carrying results back | Every build is a self-describing `handoff/<buildId>/` folder with `README-RUN.txt` and an empty `EVIDENCE/`; `gangway evidence ingest` parses what the human puts there. |

## 3. The intermediate representation

### 3.1 Why a custom IR and not Lottie plus extensions

Lottie cannot express mixed-style text runs, box text vertical alignment, underline, stroke alignment, background blur, inner shadow beyond `sy` (ignored by lottie-web anyway), PASS_THROUGH, corner smoothing, folders, labels, comments or markers with parameters; it flattens hierarchy into parent indices and precomp assets; and its players disagree on group opacity and merge paths. Extension keys would be safe in lottie-web (verified) but are unverified in Skottie and ThorVG, and the AE builder would have to reconstruct AE structure from a flat list. A small custom tree keeps AE structure explicit and makes the Lottie projection a pure function with a loss list; the cost is `project/lottie.ts` plus `import/lottie.ts`, both of which a Lottie-canonical design would need anyway.

### 3.2 Core types (TypeScript, `src/ir/types.ts`)

```ts
export interface SceneDoc {
  format: 'gangway.scene'; version: 1; id: string;
  source: SourceInfo;                       // kind, fileKey, fileVersion, fidelity, transformSpace 'parent' (REST) or 'container' (Plugin API)
  settings: { fps: number; durationFrames: number; pixelScale: 1 | 2 | 3; colorSpace: 'srgb' };
  comps: Comp[];                            // comps[0] is the main comp, precomps follow
  assets: ImageAsset[]; fonts: FontRef[]; report: Report;
}
export interface Comp { id: string; name: string; width: number; height: number; bgColor?: RGB;
  folder: string[]; layers: Layer[]; identity: Identity; markers: Marker[] }   // layers[0] is AE layer 1
export type Layer = ShapeLayer | TextLayer | ImageLayer | PrecompLayer | NullLayer | SolidLayer | AdjustmentLayer;
export interface LayerBase {
  id: string; name: string; identity: Identity; parentId?: string;
  transform: Transform; opacity: Animated<number>; blendMode: BlendMode;
  inPoint: number; outPoint: number; startTime: number;
  matte?: { sourceLayerId: string; type: 'alpha' | 'alphaInverted' | 'luma' | 'lumaInverted' };
  masks: Mask[]; effects: Effect[]; layerStyles: LayerStyle[];
  ae: { label: number; shy: boolean; guide: boolean; locked: boolean; comment: string; collapseTransformations?: boolean };
  figma?: FigmaOnly;                        // carried for round trips, never required
}
export interface ShapeLayer extends LayerBase { kind: 'shape'; contents: ShapeItem[] }
export interface TextLayer extends LayerBase { kind: 'text'; doc: TextDoc; animators: TextAnimator[] }
export interface ImageLayer extends LayerBase { kind: 'image'; assetId: string; crop?: ImageCrop }
export interface PrecompLayer extends LayerBase { kind: 'precomp'; compId: string; timeRemap?: Animated<number> }
export interface Transform { anchor: Animated<Vec2>; scale: Animated<Vec2>; rotation: Animated<number>; skew?: Animated<number>;
  position: Animated<Vec2> | { separated: true; x: Animated<number>; y: Animated<number> } }
export type Animated<T> = { static: T } | { keys: Keyframe<T>[]; baked?: boolean };
export interface Keyframe<T> { t: number; v: T;                             // t is an integer frame
  ease?: { out: Handle | Handle[]; in: Handle | Handle[] };                  // Lottie o/i: scalar for spatial keys, per-dimension otherwise
  hold?: boolean; spatial?: { to: Vec2; ti: Vec2 } }
export type ShapeItem = ShapeGroup | PathItem | RectItem | EllipseItem | FillItem | StrokeItem
  | GradientFillItem | GradientStrokeItem | MergeItem | TrimItem | RoundCornersItem | RepeaterItem;
export interface ShapeGroup { kind: 'group'; name: string; items: ShapeItem[]; transform: ShapeTransform;
  clip?: { by: 'mask' | 'matte'; pathRef: string } }                        // explicit stroke-alignment construction
export interface PathItem { kind: 'path'; name: string; geometry: Animated<BezierPath>; direction: 1 | -1 }
export interface BezierPath { closed: boolean; v: Vec2[]; i: Vec2[]; o: Vec2[] }   // tangents relative to vertices
export interface GradientFillItem { kind: 'gradientFill'; type: 'linear' | 'radial'; start: Animated<Vec2>; end: Animated<Vec2>;
  stops: { color: number[][]; alpha: number[][] }; opacity: Animated<number>; presetId?: string }   // presetId names the .ffx
export interface TextDoc { text: string;                                    // '\r' paragraph, '\u0003' forced line break
  kind: 'point' | 'box'; box?: { w: number; h: number }; font: FontRef; size: number; fill: RGB;
  tracking: number; leading: number; justification: 0 | 1 | 2 | 3 | 4 | 5 | 6; vAlign?: 'top' | 'center' | 'bottom';
  runs: StyleRun[];                                                         // per-character overrides, AE 24.3+ characterRange
  placement: { figmaBaseline?: Vec2; figmaBox?: Rect } }                   // what the .jsx solves position against
export interface FontRef { psName: string; family: string; style: string; weight: number; italic: boolean; file?: string;
  resolvedBy?: 'psname' | 'family-style' | 'normalized' | 'weight' | 'variable' | 'unresolved'; metrics?: FontMetrics }
export interface Identity { stableId: string; figmaNodeId?: string; figmaType?: string; aeLayerId?: number; url?: string }
export interface ReportItem { level: 'info' | 'warn' | 'loss' | 'needs-human' | 'error'; code: string; stage: string; message: string; fallback?: string }
```

### 3.3 How AE-only and Figma-only data is carried

AE-only data lives in typed fields (`ae`, `layerStyles`, `effects`, `TextDoc.runs`, `vAlign`, `ShapeGroup.clip`, `Comp.folder`), so the Lottie projection knows exactly what it drops and names each loss. Figma-only data that matters for round trips (node type, component id, constraints, auto-layout flags, `strokeAlign`, `cornerSmoothing`, paint-level blend modes) lives in `figma?: FigmaOnly` and passes through untouched. `Identity.stableId` is the one field every stage must preserve: it is written into `Layer.comment` as `gw:<stableId>` and into a 0-second layer marker with parameters `{nodeId, fileKey, url}` (markers survive precompose, comments survive renames).

### 3.4 Validation

`schemas/scene.schema.json` (JSON Schema 2020-12, generated from the TypeScript types at dev time and committed) is validated with ajv on every read and write. `src/ir/lint.ts` checks the invariants the schema cannot: unique ids, resolvable parents, matte sources in the same comp and above the target, sorted integer-frame keyframes, bezier handle x within [0.01, 0.99], equal-length `v/i/o`, no NaN, normalized text, and the absolute-bounds cross-check for Figma-sourced layers (within 0.05 px, failure above 0.5 px). The Lottie projection is checked against the lottie-docs schema in tests only; the vendored players are the runtime truth.

## 4. Inputs: the fallback ladder as first-class modules

1. `import figma` (REST, `geometry=paths`): the lossless path. Per batch: one `GET /v1/files/:key/meta` (Tier 3, version gate), one `GET /v1/files/:key/nodes?ids=<comma-joined frames>&geometry=paths` (Tier 1), one `GET /v1/files/:key/images` (Tier 2, image bytes, 14-day URLs). `GET /v1/images` (Tier 1) only with `--rasters`, for nodes the mapper flags as unrepresentable (angular and diamond gradients, PATTERN, TEXTURE, NOISE, image filters). Cache under `.gangway/cache/figma/<fileKey>/<version>/` (images 14 days, renders 30). Ledger `.gangway/ledger.json` keyed by `(userId from /v1/me, planKey or 'unknown', YYYY-MM)`, counted before sending, cap 6 unless `--plan-info whoami.json` (from Claude's MCP `whoami`) or `--assume-seat dev|full` raises it; 429 headers are persisted and Tier 1 is never auto-retried when `X-Figma-Rate-Limit-Type: low`. All verified.
2. `import mcp-dump <dir>`: Claude runs the Figma MCP tools on the dev machine (`get_metadata`, `download_assets`, `get_motion_context`, and `use_figma` with the repo's `figma/plugin-dump.js`, a Plugin API script that writes the subtree as REST-shaped JSON with `fillGeometry`, `strokeGeometry`, `relativeTransform` and Motion keyframe tracks) and saves the outputs; the CLI lifts them with `transformSpace: 'container'` (verified Plugin API chaining rule). Whether the MCP budget is separate from REST is unverified; a one-time live check is scheduled in phase 1.
3. `import fig <file.fig>`: File > Save local copy, zero API calls, full node graph. The `.fig` is a zip whose `canvas.fig` holds a kiwi binary schema and the node data, each raw-deflate or zstd compressed (verified from fig2sketch's `kiwi.py`). The Node port uses `kiwi-schema` 0.5.0 plus `zlib.inflateRawSync` and `zlib.zstdDecompressSync`; `src/import/fig/mapper.ts` maps `nodeChanges` with `{sessionID, localID}` GUIDs onto the REST node shape. The mapper is the unverified part (reverse-engineered schema), so it ships in phase 2 behind the same fixture tests as the REST mapper.
4. `import svg <frame.svg> [--rasters dir]`: the UI export with "Include id attribute" on, "Outline text" off, "Simplify stroke" on, parsed with the researched pipeline (xmldom, svg-pathdata normalization, CTM composition, Figma dialect recognizers for `mask0_`, `clip0_`, `paint0_linear/radial`, `pattern0_`, `filter0_d/_i/_f/_b`). `--rasters` places per-layer PNG exports as image layers by matching file names to SVG element ids and using those elements' bounds, which turns Figma's bulk PNG export into a layered input. Losses are explicit: no node ids (stableId becomes uuid v5 of file name plus id path), no stroke alignment, no auto-layout, no component identity, text outlined unless the font is local.
5. `import png <frame.png>`: a reference plate, one image layer at 50% opacity as a guide, so animation can be blocked out and re-linked to a vector import by name later.
6. `import lottie <file.json|.lottie>`: any Lottie (Figma Motion export, LottieFiles, Bodymovin), lifted with lottie-web semantics (tangents, `tp` mattes, gradients, `tm`), dense keys kept and marked `baked: true`, unknown layer types reported.

## 5. The three workflows

### 5.1 Figma design to After Effects

`gangway import figma <url> --nodes 12:34` (or any ladder input) writes `work/home.scene.json`, `assets/` and `report.md`. `gangway build ae work/home.scene.json --out handoff/home-01` writes `build.jsx`, `build.data-00.jsx ... NN`, `build.manifest.jsx`, `presets/*.ffx`, `assets/*.png`, `README-RUN.txt` and an empty `EVIDENCE/`. The human runs `build.jsx` from File > Scripts > Run Script File (or `gangway ae run handoff/home-01` where osascript or `AfterFX.exe -r` works). AE shows a progress palette, then the report palette; the human saves the project. The result: one comp per Figma frame in a folder named after it with `Precomps`, `Images` and `Solids` subfolders, shape layers with bezier paths, editable text, footage images with crop constructions, precomps for isolation cases, guide group layers for transformed groups, labels by role, markers and comments carrying identity.

### 5.2 Claude animates in code

Claude writes `motion/home-intro.ts` against the `gangway/motion` API (`scene.layer('Hero Card')`, `tween`, `ease('easeOutCubic')`, `spring({stiffness, damping, mass})`, `stagger`, `hold`) and runs `gangway motion run motion/home-intro.ts --scene work/home.scene.json --out work/home-intro.scene.json`. `gangway render work/home-intro.scene.json --contact 16 --gif` writes `preview/contact.png`, `preview/motion.gif` and `preview/manifest.json` naming the backend and the features it cannot show. Claude reads the PNG and GIF, iterates, then `gangway preview --artifact` publishes the scrubbable HTML player (vendored lottie-web inlined) for a phone check. `gangway build ae` then emits real keyframes: cubic eases as `KeyframeEase` through the exact Bodymovin inverse, springs and bounces baked one LINEAR key per frame, holds as HOLD, spatial moves with tangents, separated position dimensions when per-axis eases or overshoot require it.

### 5.3 Figma assets, Claude animation, AE, and back

Workflows 1 and 2 chained, plus `gangway build ae --export`, which adds `export.jsx` to the handoff. After editing in AE the human runs `export.jsx`; it walks the comps, matches layers by `gw:<stableId>` comments and markers, and emits a SceneDoc (not Lottie) through the vendored json2 stringify: to `EVIDENCE/export.scene.json` when the write pref is on, otherwise into a ScriptUI EditText palette for copy-and-paste into `gangway ae ingest --paste`. `gangway scene merge --base work/home-intro.scene.json --ae EVIDENCE/export.scene.json --figma work/home-v2.scene.json` merges three ways by stableId: AE keyframes and human-added layers win, Figma geometry and text win for unkeyed properties, new Figma nodes are added, deleted Figma nodes are hidden and labelled, never removed. `gangway build ae --update` emits a `.jsx` that patches the open project by identity instead of rebuilding.

## 6. Positions on the hard problems

1. **Gradients.** Every `.ffx` is generated offline in Node (`src/ae/ffx.ts`, a port of `gen_ffx.py`, which reproduces AEUX's `template_grad2` byte for byte) with `tdix`/`tdmn` tailored to the real group and paint indices, one file per gradient, shipped in `presets/`. The `.jsx` sets Type, Start, End and Opacity by `setValue`, opens the comp in a viewer, deselects everything, selects only the paint group, calls `layer.applyPreset(File)`, and treats `comp.numLayers` growing as the no-selection failure: it removes the stray solid, leaves a solid fill of the first stop, adds a marker `needs-human: apply presets/<id>.ffx` and reports it. Angular and diamond gradients become PNG footage with `--rasters`, otherwise a solid average colour plus a loss entry; animated gradient colours are out of scope (Start, End and Opacity still animate). Evidence: likely (AEUX shipped it for six years, used on 24.4); loading on 26.5 and behaviour when AE is not frontmost are unverified. Probe P1 (group and paint indices 1 and 2, G-Stroke, pre-set points, 2 and 7 stops, CC 2014 bytes, launched via osascript without `activate`) runs on the dev Mac's 26.5 before any user build depends on it.
2. **Inside and outside strokes.** Figma's own construction: the fill path stroked at 2x weight, clipped by the fill geometry. INSIDE on a node alone on its layer: same-layer mask (Add, path = fillGeometry), otherwise an ALPHA matte via `setTrackMatte`. OUTSIDE: fill listed above the stroke when the fill is opaque with normal blending, else a stroke-only layer with an inverted mask. CENTER: plain stroke. `strokeGeometry` is never the inside/outside region (verified: centre-aligned at nominal weight); Offset Paths and Merge Paths are not used for alignment (direction-dependent, player-divergent); arrow caps and newer stroke types bake `strokeGeometry` as a fill with a loss entry; dash offset d/2 mimics Figma's half-dash start (likely; probe P8 image-diffs rect, open and dashed paths against Figma's PNG).
3. **Text placement and fonts.** Point text for `WIDTH_AND_HEIGHT`, box text otherwise. Node computes Figma's first baseline from the resolved font with the verified hhea half-leading model into `TextDoc.placement`. The `.jsx` factory sets `text` first, explicit `leading` with `autoLeading = false`, document attributes, `characterRange` runs on 24.3+, one `setValue`, then re-reads `baselineLocs` and solves `position = target - (baselineLocs - anchor)`; on 24.6+ box text also sets `boxFirstBaselineAlignmentMinimum` and `boxVerticalAlignment`. `src/fonts/` scans the researched folders on both platforms (Adobe Fonts caches and per-user Windows fonts included), matches in the five documented stages, and `fonts doctor` prints each match stage; the `.jsx` resolves through `app.fonts`, assigns `fontObject` (never the string setter) and reports `missingOrSubstitutedFonts`; `--outline-missing` substitutes the Figma `fillGeometry` outline. Figma side verified, AE side likely; probe P3 is the existing `ae_text_metrics_probe.jsx`, results committed as fixtures.
4. **Transform decomposition.** The det-based rule from followup-5 (verified on 493 REST nodes and 144 simulated cases): REST matrices chain through every ancestor, Plugin API/MCP matrices only through containers, recorded in `transformSpace`. Rotation = `atan2(m10, m00)` for det > 0; for det < 0 the flip encoding with the smaller |rotation|; the REST `rotation` scalar is never used; skew and non-unit axes bake into vertices. Leaf layers get a centred anchor. Every import re-derives `absoluteBoundingBox` and fails above 0.5 px.
5. **Group opacity.** Never on a guide group layer. A GROUP or FRAME with opacity < 1 and several children becomes a precomp with Collapse Transformations off and layer Opacity; with one child the opacity multiplies into the child. `ADBE Vector Group Opacity` is not used for Figma groups, and the Lottie projection emits the same precomp, so Skottie, lottie-web and AE agree by construction. The AE per-paint claim is likely but untested; probe P5 (two overlapping fills at 50% in one group, `saveFrameToPng`, pixel check) decides whether a single-shape-layer optimisation is ever allowed.
6. **Masks and mattes.** Figma `isMask` applies to the siblings above it. One masked sibling: `setTrackMatte(matteLayer, ALPHA|LUMA)` (AE 23+, so always), matte directly above, `enabled = false`, shy; several: the set is precomped as `<mask name> masked` with one matte inside. VECTOR masks become a shape layer from the mask's fill geometry with an opaque fill. Lottie projection: `tt`, `tp`, `td`, matte directly above. The API is verified; Skottie's `tp` handling is unverified and covered by the backend matrix tests.
7. **Clipping and Collapse Transformations.** A precomp gets CT ON only when it has no `clipsContent`, opacity 1, NORMAL or PASS_THROUGH blend, no effects and no mattes crossing its boundary; otherwise CT OFF, clipping wins over pass-through, and the loss is reported. Precomps exist only for isolation (clipsContent, opacity < 1 with several children, non-normal blend, group effects, masks with several targets, COMPONENT/INSTANCE); transformed plain groups become guide group layers; untransformed plain groups are flattened unless `--keep-groups`.
8. **Image crop modes.** The original bitmap from `GET /v1/files/:key/images` is kept whenever the IMAGE paint sits on a rectangle: FILL scales to cover, centred; FIT scales to contain, centred; STRETCH applies `imageTransform` as position, scale and rotation; TILE uses Motion Tile with `scalingFactor`; paint `rotation` applies before the crop; the crop is a shape alpha matte (or the precomp bounds). Non-rectangular shapes use the shape as an alpha matte. Image `filters` fall back to `--rasters` or a loss entry. Field semantics verified; centring and transform direction likely, unit-tested against the SVG export's `<pattern><use transform>` for the same nodes; probe P9 confirms the AE construction.
9. **Easing math including springs.** One pure ES3-safe module `src/motion/ease.js`, shared by Node and the `.jsx`, implements Bodymovin's forward formulas and exact inverse (verified against keyframeHelper.jsx and the Bodymovin importer) with 1e-3 round-trip tests. Penner families use the easings.net cubic table, x clamped to [0.01, 0.99]. Springs are a damped harmonic oscillator (`{mass, stiffness, damping, initialVelocity}` or `{duration, bounce}` mapped to damping ratio) sampled per frame into `baked: true` keys (one LINEAR key per frame, collinear keys dropped, zero spatial tangents, roving off). Figma's Gentle/Quick/Bouncy/Slow presets have no published parameters: sampled keys from a Figma Lottie export are kept; a bare preset name uses placeholder parameters and is reported as `unverified spring preset`. Position overshoot or per-axis eases switch the property to separated dimensions (`ADBE Position_0/_1`, Lottie `p.s`). SHAPE and COLOR ease units follow Bodymovin, unverified; probe P2 dumps `keyInTemporalEase` for six property types and checks the LINEAR to BEZIER switch.
10. **ES3 payload size and build throughput.** The runtime is hand-written ES3 in `ae/runtime/*.jsx`, type-checked only (TypeScript 7 `noEmit`, types-for-adobe 7.2.6, AfterEffects/24.0). The payload is a JS object literal split into `build.data-NN.jsx` chunks of at most 1.5 MB with no line over 4,000 characters (the 65k-character choke is likely, not AE-specific), each registered as `GW.chunk(NN, {...})` and loaded with `eval(new File(path).read())` at `encoding = 'UTF-8'` (never `$.evalFile`, never json2 parse) after checking `file.length` against `build.manifest.jsx`; `--single-file` concatenates everything. Traversal is iterative, numbers are quantized to 3 decimals, paths over 2,000 vertices are reported, a progress palette updates every 10 layers, and `--layer-budget` (default 400) works with Overlord-style `--combine` for icon groups and `--rasterize` or the `*` prefix for PNG footage. Limits unverified; probe P4 measures 1 to 50 MB literals, the line choke, recursion depth and seconds per shape, text and gradient on 26.5, then the defaults are frozen.
11. **Preview fidelity and backend.** Default `skottie-wasm` (vendored CanvasKit 0.42.0, fonts as bytes from the index), promoted to `skottie-native` (`@napi-rs/canvas` 1.0.13, same engine) when installed; `browser` (lottie-web 5.13.0 in system Chrome or Edge via puppeteer-core) opt-in as the Bodymovin reference. The Lottie projection is written for Skottie agreement: booleans project as Figma's booleaned `fillGeometry` rather than `mm`, group opacity as precomps, strokes as the explicit clip constructions. `preview/manifest.json` records the backend and the per-scene "not previewable" list (layer styles, background blur, inner shadow, AE effects outside Lottie's 20 to 35 set, text animators until phase 3). `test/backends/` renders support-matrix animations (mm, tp, luma, blend modes, chars, group opacity) on every backend with pixelmatch, so the matrix is measured rather than assumed.
12. **Figma rate limits and caching.** Section 4: ledger, `/meta` gate, cache by version, batched ids, no whole-file or images calls by default, persisted 429 headers, `--dry-run`, and four zero-API inputs. Verified.
13. **Round trip and human edits.** Identity in comment and marker; the repo's own `export.jsx` (modelled on keyframeHelper.jsx, not the blocked Bodymovin CEP core whose 26.0 gradient read broke); three-way merge by stableId; never delete; keyed properties never overwritten by geometry updates; gradient colours cannot be read back by script (verified), so they round-trip as unchanged unless a different preset was applied. With the write pref off the exporter shows its JSON in a ScriptUI EditText for `--paste` ingest; `system.callSystem` to `pbcopy` or `clip` is tried first and is unverified under the pref (probe P6).
14. **Verification without and with live AE.** Section 10.
15. **Security of payload strings.** Section 9.

## 7. The AE side in detail

**Runtime layout** (`ae/runtime/`, concatenated in order by `src/ae/bundle.ts`): `00-prelude.jsx` (minimal polyfills from extendscript-es5-shim, nothing eval-based), `10-caps.jsx` (`app.version`, `$.os`, write-pref state, feature flags by name), `20-log.jsx` (text buffer, progress palette, report palette with selectable EditText, final `alert`), `30-project.jsx` (new project, folders, comps, markers), `40-shape.jsx` (one Shape routine for mask and shape paths with relative tangents, groups, paints, merge, round corners, gradients via preset with failure detection), `50-text.jsx` (text factory, font cascade, placement solve), `60-footage.jsx` (import, straight alpha, crop constructions, placeholders), `70-keys.jsx` (the shared `ease.js` plus the fixed order: `setValuesAtTimes`, interpolation types, clear auto and continuous flags, temporal eases, spatial tangents, roving off, re-assert types, read back `keyTime`), `80-mattes.jsx`, `90-effects.jsx` (Drop Shadow, Gaussian Blur 2, background-blur adjustment duplicate; multipliers from `calibration.json`, AEUX defaults until probe P10), `95-finalize.jsx` (shy layers, work area, labels, optional `app.project.save`), `99-main.jsx` (manifest check, chunk loader, dispatcher, undo groups, failure marker). Every property is addressed by matchName, and after any `addProperty` on an indexed group references are re-fetched by `propertyIndex`.

**Build conventions**: comp per top-level frame, size times `pixelScale`, `bgColor` = frame fill plus a locked `BG` rectangle layer; Figma order preserved; names verbatim with `/ \ :` replaced by `-` and in-comp duplicates suffixed; labels by role (text Yellow, images Pink, groups Lavender, precomps Sandstone, mattes Aqua, BG Dark Green); 30 fps and 5 s by default (`--fps 60` for device-rate or Figma Motion sources, ms rounded to frames); `dimensionsSeparated` false unless the ease model requires it; `hideShyLayers` on; a 50% reference PNG guide layer when a Figma render or UI PNG exists.

**Evidence with the pref off**: the report palette shows the full report (copyable) and offers "Save project as" (`app.project.save(new File(path))`, believed ungated since it is not a File-object write, probe P6) and "Save frame PNG" (`comp.saveFrameToPng` at 8 bpc, undocumented, gating unknown, probe P6). `README-RUN.txt` tells the human to paste the palette text into `EVIDENCE/report.txt`, save the `.aep` and PNGs into `EVIDENCE/`, screenshot the timeline, and zip the folder. With the pref on, `95-finalize.jsx` writes `EVIDENCE/report.json`, `EVIDENCE/frames/*.png` and the project itself.

**Launch**: scripted but optional: macOS `osascript -l JavaScript` with `doscriptfile` (works on 2025+, AppleScript form as fallback), Windows `AfterFX.exe -r` with AE already open. Never aerender, never a headless promise.

## 8. Motion authoring API (`src/motion/`)

A small TypeScript API over the SceneDoc: `openScene(path)`, selectors (`layer(name|stableId|regex)`, `layers(pred)`, `comp(name)`), property paths (`'transform.position'`, `'transform.scale'`, `'opacity'`, `'contents.Group 1.fill.color'`, `'doc.tracking'`), `at(frame)`, `tween(prop, from, to, {start, duration, ease})`, `keys(prop, [{t, v, ease}])`, `hold()`, `stagger(layers, offsetFrames, fn)`, `spring(params)` (returns a sampler that `tween` bakes), `trim(path, start, end)`, `markers`. Scripts run under `gangway motion run` inside a Node `vm` with only the API in scope and write a new SceneDoc; the API refuses to animate properties the AE builder cannot keyframe (gradient colours, box text size on 24.x) with a clear error that names the alternative. All times are integer frames; the API never writes sub-frame keys.

## 9. Security of payload strings

Figma layer names, text, font names and image names are attacker-controlled relative to the `.jsx` evaluator. `src/ae/serialize.ts` emits only JSON-shaped literals: every key is quoted, every string character outside `[A-Za-z0-9 _.,:;!?()%+=@#&-]` becomes a `\uXXXX` escape (covering quotes, backslashes, `<`, `/`, `*`, newlines, U+2028, U+2029 and all non-ASCII, which also sidesteps the UTF-8 BOM and `$.appEncoding` problems), numbers are validated finite and formatted plainly, and no identifier or code fragment is ever derived from input. The runtime calls `eval` only on chunk files named in the manifest with matching byte lengths and an FNV-1a hash computed in ES3. Asset file names are `<slug>_<nodeId>.png` with the slug reduced to `[a-z0-9-]`, and every asset path is resolved in Node and checked to stay under `assets/` before it is written into the manifest; the runtime never joins user strings into paths. The preview HTML embeds JSON with `</script` and U+2028/2029 escaped. The CLI treats downloaded SVG and `.fig` files as untrusted: the SVG parser strips scripts and external hrefs, and the `.fig` decoder runs with size caps.

## 10. Verification

**Unit tests** (`node --test`, no framework dependency): ease forward and inverse round trips including negative and overshoot handles; the 144-case rotation and flip decomposition plus the 8 REST fixtures from followup-5; the verified 35-node text baseline data from followup-3 as fixtures for the Figma baseline model; `ffx.ts` byte-for-byte against the seven AEUX templates (vendored with NOTICE); serializer escaping fuzz over every code point class and injection corpora; ledger and cache behaviour against a mocked fetch (429 headers, version gate, cap); SVG dialect fixtures; image crop math against SVG `<pattern>` transforms; schema validation of every fixture SceneDoc and of every Lottie projection against the lottie-docs schema.

**Fake AE object model** (`test/fake-ae/`): a recording implementation of `app`, `Project`, items, layers, `PropertyGroup` and `Property` driven by `ae/matchnames.json` (generated by `scripts/gen-matchnames.ts` from the cloned docsforadobe pages, with value types and ranges). It runs generated `.jsx` in a `vm` context with no `JSON`, no ES5 array methods and no getters, so ES3 slips fail here first, and it simulates the known traps: stale references after `addProperty` on an indexed group, `applyPreset` with nothing selected adding a solid, `setValue` on a keyframed property, text `setValue` order, one-vertex shapes, wrong value shapes, and app.version profiles 24.0, 24.6, 25.3 and 26.5. Every live-probe result is folded back into it as a fixture.

**ES3 gates in CI**: `acorn.parse(src, {ecmaVersion: 3, allowReserved: 'never'})` on the concatenated runtime and on every generated `.jsx` fixture; ESLint 10 flat config with `eslint-plugin-es-x` `restrict-to-es3` and an ExtendScript globals allowlist; a regex guard rejecting `JSON.`, `Object.keys`, `.map(` and `.forEach(` outside the prelude; line-length and chunk-size assertions on generated payloads; a check that `dist/gangway.cjs` embeds the current runtime byte for byte.

**Live AE probes** (`probes/`, run on the dev Mac's AE 26.5 now and by Peter on 24.x and 25.x later; results committed under `probes/results/<version>-<os>/`): P1 gradient matrix; P2 ease units and LINEAR to BEZIER; P3 text metrics (existing script); P4 payload limits and timings; P5 shape-group opacity pixels; P6 evidence gating (`project.save`, `saveFrameToPng`, `callSystem` with the pref off); P7 command ids and hidden layer-style ids; P8 stroke alignment pixel diff against Figma PNG; P9 image crop constructions; P10 blur and shadow calibration; P11 preset bytes on 26.5 and osascript-without-activate behaviour. `gangway probe run` launches via osascript and `gangway probe ingest` folds the JSON into fixtures and `calibration.json`.

**Visual diffs**: for static imports, the SVG rasterized by resvg-js (dev dependency) against the Skottie preview; on a machine with AE, `saveFrameToPng` frames against preview frames with pixelmatch at per-feature thresholds; diff PNGs are written for Claude to read.

**Evidence bundles**: `gangway evidence ingest handoff/<id>` parses `EVIDENCE/report.txt` (a line format with a trailing checksum so paste errors are detected), compares the reported layer list, font list and failure markers with the build manifest, image-diffs any `frame-*.png` against the preview, and writes `EVIDENCE/summary.md` for Claude.

## 11. Repository layout

```
gangway/
  CLAUDE.md                 Claude's workflow and how to read reports and evidence
  README.md                 locked-down setup, Figma access tiers, fallback ladder
  package.json              node >= 20, pinned deps, optionalDependencies
  dist/gangway.cjs          committed single-file CLI bundle, no npm install needed
  vendor/lottie/            lottie-web 5.13.0 (MIT), inlined into the player
  vendor/canvaskit/         canvaskit-wasm 0.42.0 full build (BSD-3), zero-install Skottie
  vendor/json2/json2.jsx    public-domain stringify for export.jsx
  vendor/aeux/              CC 2014 gradient .ffx fixtures, NOTICE (Apache-2.0)
  schemas/scene.schema.json generated SceneDoc JSON Schema
  calibration.json          blur, shadow and spring constants from probes
  src/cli/                  parseArgs commands, degradation banner, report printers
  src/ir/                   types, lint, identity, diff, three-way merge
  src/import/figma/         REST client, ledger, cache, mapper, decomposition, images
  src/import/mcp/           lifts saved MCP outputs and plugin-dump.js JSON
  src/import/fig/           zip + kiwi decoder, nodeChanges mapper (phase 2)
  src/import/svg/           xmldom parse, Figma dialect recognizers, CTM, rasters-by-id
  src/import/png/           reference plate import
  src/import/lottie/        Lottie lift with lottie-web semantics
  src/fonts/                font index, matcher, metrics, doctor
  src/text/                 Figma baseline model, normalization, style runs
  src/motion/               ease.js (ES3-safe, shared), spring, authoring API, vm runner
  src/project/lottie.ts     SceneDoc to Lottie projection with loss list
  src/preview/              backends, frames, contact sheet, gif, player.html
  src/ae/                   serialize, chunker, ffx generator, runtime bundler, manifest, launch
  src/evidence/             report.txt parser, evidence ingest, pixel diff
  ae/runtime/*.jsx          hand-written ES3 runtime, numbered load order
  ae/export/export.jsx      AE to SceneDoc exporter with EditText fallback
  ae/matchnames.json        generated matchName table with value types
  figma/plugin-dump.js      Plugin API script for the MCP use_figma tool
  probes/                   P1..P11 probes, runner, results/<version>-<os>/
  test/fake-ae/             recording fake object model with trap simulation
  test/backends/            support-matrix animations and expected pixels
  test/fixtures/            REST JSON, SVG exports, open fonts, SceneDocs, Lottie samples
  test/*.test.ts            unit tests, node --test via tsx
  scripts/                  build-dist, vendor refresh, gen-matchnames, gen-schema, es3-gate
  docs/                     conventions, report codes, handoff README template, probe protocol
```

## 12. CLI

Every command accepts `--json`, `--out <path>` and `--quiet`, prints the degradation banner, and writes `report.json` and `report.md` beside its output.

- `gangway doctor [--figma] [--fonts] [--preview] [--ae]`: no Figma traffic unless `--figma` (one Tier 3 `/meta` call); reports Node version, proxy and CA result, ledger state, font index, preview backends (wasm always, native and browser probed), ffmpeg, AE install, osascript or AfterFX availability; writes `doctor.json`.
- `gangway figma budget [--plan-info whoami.json] [--assume-seat view|collab|dev|full] [--assume-plan starter|pro|org|enterprise]`: reads and updates `.gangway/ledger.json`.
- `gangway import figma <url|fileKey> --nodes <ids> [--version <id>] [--rasters] [--scale 1|2|3] [--fps 30] [--dry-run]`: token from `FIGMA_TOKEN` or `.gangway/token` (mode 600); writes `<name>.scene.json` and `assets/`.
- `gangway import mcp-dump <dir>` | `import fig <file> --node <id|name>` | `import svg <file> [--rasters <dir>] [--reference <png>]` | `import png <file>` | `import lottie <file>`: each writes a SceneDoc and report.
- `gangway scene validate|inspect|diff <a> <b>|merge --base --ae --figma`: `merge` writes the merged doc and a merge report.
- `gangway fonts index [--rebuild]` | `fonts doctor <scene>` | `fonts resolve "<family>" "<style>"`: reads font folders, writes `.gangway/fonts.index.json`.
- `gangway motion run <script> --scene <in> --out <out>`: runs the script in a vm, writes the animated SceneDoc.
- `gangway preview <scene> [--serve [--port]] [--artifact] [--backend wasm|native|browser]`: writes `preview/player.html`; `--serve` uses node:http on 127.0.0.1.
- `gangway render <scene> [--frames 0-149] [--step n] [--contact 16] [--gif] [--mp4] [--scale 1] [--backend]`: writes `preview/frames/*.png`, `contact.png`, `motion.gif`, `manifest.json`.
- `gangway build ae <scene> --out <handoff> [--single-file] [--chunk-bytes 1500000] [--ae-min 24.0] [--layer-budget 400] [--combine <glob>] [--rasterize <glob>] [--outline-missing] [--export] [--update <previous.scene.json>] [--save-as <path>]`: writes the handoff folder of section 5.1.
- `gangway ae run <handoff>` (launch via osascript or AfterFX, else print manual steps) | `ae ingest <export.scene.json> | --paste` (validate an exporter payload) | `evidence ingest <handoff>` (reads `EVIDENCE/`, writes `summary.md` and diff PNGs) | `probe list|build|run|ingest` (runs probes, updates `calibration.json` and fake-AE fixtures).

## 13. Dependencies

Bundled into `dist/gangway.cjs` (all permissive, pure JS): `svg-pathdata` 9.0.0 (path normalization), `@xmldom/xmldom` 0.9.12 (XML DOM), `transformation-matrix` 3.1.0 (CTM), `fontkit` 2.0.4 (font tables, metrics, variable instances), `ajv` 8.20.0 (schema validation), `pngjs` 7.0.0 (PNG decode/encode, contact sheets composed in-process), `pixelmatch` 8.0.0 (diffs), `gifenc` 1.0.3 (GIF), `kiwi-schema` 0.5.0 (.fig decoding, phase 2), `undici` 8.12.3 (`EnvHttpProxyAgent`; Node's bundled undici is not importable by name). CLI parsing uses `node:util` `parseArgs`; no commander.

Vendored, committed: `lottie-web` 5.13.0 (`lottie.min.js`, MIT), `canvaskit-wasm` 0.42.0 `bin/full` (BSD-3, 8.3 MB), `json2.jsx` (public domain), AEUX `.ffx` templates (Apache-2.0, fixtures only).

optionalDependencies (speed or extra fidelity, never required): `@napi-rs/canvas` 1.0.13 (native Skottie, prebuilt via optional platform packages, no postinstall), `puppeteer-core` 25.16.0 (browser backend; requires Node 22.12+, so Node 20 users simply lack this backend).

devDependencies: `typescript` 7.0.2 (type-check only), `types-for-adobe` 7.2.6, `esbuild` 0.28.2 (dist bundle), `acorn` 8.19.0 and `eslint` 10 with `eslint-plugin-es-x` 10.1.0 (ES3 gates), `tsx` (test runner glue), `@figma/rest-api-spec` 0.46.0 (types), `@resvg/resvg-js` 2.6.2 (SVG reference rasters in tests), `ts-json-schema-generator` (schema). MP4 output calls `ffmpeg` on PATH when present and is otherwise skipped with a notice; no GPL binaries are ever depended on. Excluded on purpose: `sharp` (native, unnecessary), `@ffmpeg/ffmpeg` (browser-only, GPL core), `@napi-rs/webcodecs` (GPL binaries), `python-lottie` (AGPL, reference only), `svgo` preset-default (destroys structure).

## 14. Phasing

**v1**: SceneDoc, schema, lint, serializer; `ease.js`; ES3 runtime, fake AE, ES3 gates; `build ae` for static scenes (parametric rects and ellipses, paths, fills, strokes with alignment constructions, gradients via shipped `.ffx`, text with placement solve and font resolution, images with crop modes, precomps, guide groups, mattes, Drop Shadow and Gaussian Blur, labels, markers, folders, failure markers, report palette); `import figma` with ledger and cache; `import svg` with rasters-by-id; `import lottie`; the Lottie projection; `preview` and `render` on vendored Skottie with the browser backend opt-in; the `motion` API with cubic eases, holds, staggers and baked springs; keyframes in `build ae`; `doctor`; `evidence ingest`; probes P1 to P6 run on the dev Mac and folded in; `CLAUDE.md`.

**v1.1**: `import fig`; `import mcp-dump` and `figma/plugin-dump.js` with Motion tracks; `export.jsx`, `ae ingest`, `scene merge`, `build ae --update`; probes P7 to P11; backend support-matrix tests; background-blur adjustment duplicates; inner shadow via hidden command ids once P7 confirms them.

**v2**: text animators and range selectors; keyframed gradient experiments (`tdb4` animated byte, `GCky` blobs); a minimal RIFX `.aep` reader for evidence ingest; AE 26.2+ native SVG import as an optional accelerator; Claude Artifact publishing of the player from the CLI.

Build order inside v1: IR and serializer, then `ease.js` with tests, then the ES3 runtime skeleton and fake AE (so every later AE feature lands with a trap test), then the static builder, the Figma client and mapper, SVG, projection and preview, motion and keyframes, gradients and images, doctor and evidence, with probes interleaved as each feature exists.

## 15. Risks

- The gradient preset mechanism is undocumented binary behaviour; if 26.5 rejects the CC 2014 chunk conventions, v1 ships with the solid-colour fallback and hand-applied presets until a preset captured from 26.5 is diffed and the generator updated.
- A wrong `--nodes` list costs a sixth of the monthly Figma budget; `--dry-run` and the ledger are the only defences, so the `.fig` path must not slip past v1.1.
- Skottie and lottie-web disagree on several features; the "not previewable" list must stay honest or AE will surprise the human.
- AE's composer wraps box text differently from Figma; explicit breaks and measured boxes reduce the risk, and missing fonts on work machines remain the most common cause of wrong previews.
- Payload limits and build times are unmeasured; the layer budget and combine rules may need tuning after P4.
- The `.fig` schema is reverse-engineered and may change; the mapper must fail loudly on unknown node kinds.
- Round trips depend on comments and markers surviving human edits; the merge must tolerate and report unmatched layers.
- Hidden command ids and `saveFrameToPng` are community knowledge; features built on them stay optional with fallbacks.
- Corporate npm mirrors may block optionalDependencies, so CI must exercise the vendored WASM backend, not only the native one.
- License hygiene: AEUX fixtures carry a NOTICE, GPL and AGPL code is reference-only, and embedding corporate fonts in previews or artifacts is opt-in.
