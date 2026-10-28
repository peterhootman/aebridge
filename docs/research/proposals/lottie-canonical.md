# lottiebridge: a Lottie-canonical architecture for the plugin-free Figma to After Effects bridge

Angle: LOTTIE-CANONICAL. One interchange format, Lottie JSON in the Bodymovin 5.12.2 dialect, carrying a declared extension namespace (`x-lb`) for everything Lottie cannot say. Every pipeline reads and writes that one file.

Evidence tags follow the research: **verified** (read in source or docs, or measured), **likely** (inferred from production code), **unverified** (nobody has run it on After Effects 24 to 26.5). Where a decision rests on an unverified claim, the live AE probe that settles it is named; all probes live in `probes/` and their results are committed as fixtures.

## 1. Thesis: why Lottie-canonical wins

The scene has three consumers: the preview renderers (lottie-web, Skottie, ThorVG), the AE builder (.jsx), and Claude's motion authoring API. Lottie is the native language of the first, is the de facto output of AE (Bodymovin's exporter is the reference definition of AE keyframe semantics, verified), and is small enough for Claude to read and patch directly. A custom AE-shaped IR would need its own renderer or a lossy Lottie export before anything could be seen; Lottie-canonical means the preview shows the exact bytes the AE builder consumes.

The known gap (mixed text runs, box text alignment, stroke alignment, background blur, inner shadow, PASS_THROUGH, corner smoothing, AE labels, folders, comments, Figma node ids) is closed in three ways, in this order:

1. **Express it natively in Lottie whenever a faithful native construction exists**, even one a designer would not draw by hand: inside strokes become a 2x stroke clipped by a mask (Figma's own rendering model, verified); elliptical radial gradients become a circular gradient in a scaled sub-group; group opacity over overlapping children becomes a precomp layer. The preview is faithful by construction and the AE builder invents nothing.
2. **Carry intent in `x-lb`** so the AE builder can pick the orderly AE construction (same-layer mask rather than a matte pair) and so round trips keep identity. `x-lb` never changes rendering.
3. **Record every drop in `meta.custom["x-lb"].loss`** so "neat but wrong" cannot happen silently; `lb inspect` prints the loss list and the per-backend fidelity table before anyone trusts a preview.

AE-only constructs with no renderable shape (adjustment layers, layer styles beyond `sy`, expressions as source of truth) live only in `x-lb.ae`, flagged "AE-side, not previewable".

## 2. The canonical file

### 2.1 Dialect rules

Every writer in the repo (Figma importer, SVG importer, Lottie normalizer, motion API, AE exporter) emits exactly this profile, enforced by `lb validate`:

- `v: "5.12.2"`, root `w h fr ip op nm ddd:0`, `assets`, `layers`, `fonts.list`, `markers`, `meta.custom["x-lb"]`.
- Every layer has `ind` (unique, dense), `nm`, `ip`, `op`, `st:0`, `sr:1`, full `ks` (a, p, s, r, o). lottie-web NaNs on a missing `st` (verified).
- Modern keyframes only: `{t,s,i,o}` with a `{t,s}` tail, holds as `h:1`, no `e`. Per-dimension `i/o` arrays for scalars, vectors and colors; scalar handles plus `to/ti` for position and shape keys (Bodymovin convention, verified). Handle x in [0.01, 0.99]; true linear segments as `o={x:0,y:0}`, `i={x:1,y:1}`.
- Every `gr` ends with a `tr`; every `fl`/`st`/`gf`/`gs` has `o`; masks carry `o`, `x`, `inv`, `mode`: the fields lottie-web dereferences unconditionally (verified).
- Track mattes: the `td:1` layer sits directly above its single `tt` layer, which also carries `tp`, so legacy players, lottie-web 5.10+ and Skottie all resolve it (see 5.6).
- Path tangents relative to vertices (`v/i/o`), identical to AE `Shape.inTangents/outTangents` (verified), so the AE builder never converts.
- No `mm`, `op`, `tw`, `zz`, mask modes `l/d/f`, or mask expansion unless the user opts in: lottie-web never renders `mm`/`tw` and Skottie ignores expansion (verified). Opt-in sets a fidelity flag.
- Images as assets with `e:1` data URLs (self-contained preview, verified); `lb build ae` materialises them into `assets/images/`.
- Text as `ty 5` with `fonts.list` entries that always set `fWeight` (lottie-web parses only a few style words, verified) and `ascent = 100 * firstBaselineOffsetPx / fontSize` (lottie-web places the first baseline at `ps[1] + ascent*size/100`, verified).
- Times in frames, `fr` from the build options (default 30), `op` exclusive.

### 2.2 The `x-lb` namespace

Placement rule: one key `"x-lb"` may appear on the root `meta.custom`, on any layer, shape item, property object (`{a,k}`), text document `s`, and asset. The hyphen is deliberate: every Lottie key is `[a-z0-9]+`, so `x-lb` can never collide with a current or future field. lottie-web ignores unknown keys everywhere it was grepped (verified) and the lottie-spec explicitly allows unknown layer and shape types (verified). Skottie and ThorVG tolerance of unknown keys is **unverified**: `test/render/unknown-keys.test.ts` renders `fixtures/lottie/x-lb-saturated.json` with every backend and fails on any logger error; it runs first in phase 0.

The schema is authored once in zod (`src/ext/xlb.ts`), exported to `schema/x-lb.schema.json`, with `additionalProperties: false` inside `x-lb` only; outside it unknown keys are permitted so third-party Lottie survives normalization untouched.

```ts
// src/ext/xlb.ts (types shown as TS; the zod schemas are the source)
export interface DocExt {
  v: 1;
  src: { kind: 'figma'|'svg'|'lottie'|'motion'|'ae'; fileKey?: string; version?: string; nodeIds?: string[]; url?: string; hash: string };
  build: { fps: number; scale: 1|2|3; options: Record<string, string|number|boolean> };
  fonts: Record<string, FontRes>;             // keyed by fonts.list[].fName
  loss: LossEntry[];                          // every dropped or approximated feature
  ae?: { folders: string[]; appVersion?: string; projectPath?: string; builtHash?: string };
}
export interface FontRes { psName: string; family: string; style: string; weight: number; italic: boolean; file?: string;
  stage: 'ps'|'exact'|'normalized'|'weight'|'variable'|'missing';
  metrics?: { upm: number; asc: number; desc: number; lineGap: number; capHeight: number } }
export interface LossEntry { at: string; code: string; msg: string; data?: unknown }   // at = JSON pointer

export interface LayerExt {
  figma?: { id: string; type: string; name: string; componentId?: string; clipsContent?: boolean; blendMode?: string;
            isMask?: boolean; maskType?: 'ALPHA'|'VECTOR'|'LUMINANCE'; effects?: FigmaEffect[]; bounds: Rect };
  ae?: { id?: number; comment?: string; label?: number; folder?: string; role?: 'content'|'group'|'matte'|'bg'|'ref'|'adjust';
         guide?: { w: number; h: number }; shy?: boolean; locked?: boolean; collapse?: boolean; dimensionsSeparated?: boolean;
         matte?: { type: 1|2|3|4; of: string }; effects?: AeEffect[]; styles?: AeStyle[]; markers?: AeMarker[] };
  text?: TextExt; image?: ImageExt;
}
export interface AeEffect { mn: string; params: Record<string, number|number[]|boolean>; origin?: string } // mn = 'ADBE Gaussian Blur 2'
export interface AeStyle  { kind: 'innerShadow'|'dropShadow'|'stroke'|'colorOverlay'; params: Record<string, number|number[]> }
export interface TextExt { kind: 'point'|'box'; autoResize: 'NONE'|'WIDTH_AND_HEIGHT'|'HEIGHT'; vAlign: 'TOP'|'CENTER'|'BOTTOM';
  firstBaselinePx: number; leadingPx: number; paragraphSpacing: number; runs: TextRun[]; hardWrapped: boolean; original: string }
export interface TextRun { s: number; e: number; f?: string; fs?: number; fc?: number[]; tr?: number; caps?: 0|1|2;
  deco?: 'UNDERLINE'|'STRIKETHROUGH'; ls?: number }
export interface ImageExt { imageRef: string; scaleMode: 'FILL'|'FIT'|'STRETCH'|'TILE'; imageTransform?: number[][];
  scalingFactor?: number; rotation?: number; filters?: Record<string, number>; crop: 'matte'|'none'|'raster' }
export interface ShapeExt { figma?: { nodeId: string; paint?: number; strokeAlign?: 'INSIDE'|'OUTSIDE'|'CENTER';
  gradient?: { type: string; handles: Vec2[]; ellipse?: { rx: number; ry: number; angle: number } };
  boolean?: 'UNION'|'SUBTRACT'|'INTERSECT'|'EXCLUDE'; cornerSmoothing?: number }; ae?: { blend?: number } }
export interface PropExt { motion?: { kind: 'spring'|'penner'|'cubic'|'baked'|'hold'; params?: Record<string, number|string>;
  authored?: AuthoredKey[] } }   // the pre-bake description, so code edits regenerate from parameters
```

Identity: `LayerExt.figma.id` (Figma node id, instance-qualified ids kept intact) and `LayerExt.ae.id` (AE `Layer.id`, 22.0+, verified persistent) are the two keys the merge uses. The AE builder writes `figma:<id>` into `Layer.comment` and a 0 s layer marker with `setParameters({nodeId, fileKey, url})` (both verified APIs); the AE exporter reads them back.

### 2.3 Core Lottie types

```ts
// src/lottie/types.ts (subset)
export type Vec2 = [number, number];
export interface Keyframe<T> { t: number; s: T; i?: Handle; o?: Handle; h?: 1; to?: Vec2; ti?: Vec2 }
export type Prop<T> = { a: 0; k: T; ix?: number; x?: string; 'x-lb'?: PropExt }
                    | { a: 1; k: Keyframe<T>[]; ix?: number; x?: string; 'x-lb'?: PropExt };
export interface Bezier { c: boolean; v: Vec2[]; i: Vec2[]; o: Vec2[] }
export interface LayerBase { ind: number; nm: string; parent?: number; ip: number; op: number; st: number; sr: number;
  ks: Transform; bm?: number; hd?: boolean; tt?: 1|2|3|4; tp?: number; td?: 1;
  masksProperties?: Mask[]; ef?: Effect[]; sy?: LayerStyle[]; 'x-lb'?: LayerExt }
export type Layer = PrecompLayer|SolidLayer|ImageLayer|NullLayer|ShapeLayer|TextLayer;   // ty 0,1,2,3,4,5
export interface LottieDoc { v: '5.12.2'; fr: number; ip: number; op: number; w: number; h: number; nm: string; ddd: 0;
  assets: Asset[]; layers: Layer[]; fonts: { list: Font[] }; chars?: Char[]; markers: Marker[];
  meta: { g: string; custom: { 'x-lb': DocExt } } }
```

`src/lottie/walk.ts` is the one visitor over layers, precomp assets, shapes and properties that validation, selectors, the fidelity scan, the serializer and the merge all use.

### 2.4 Validation

`lb validate` runs three gates: the vendored lottie-docs JSON Schema with `ajv` (structure), the `x-lb` zod schema (extension), and semantic lints from `src/lottie/lint.ts`: unique `ind`, resolvable `parent` and `tp`, ascending keyframe `t`, equal vertex counts across bezier keyframes, `td` directly above its `tt`, referenced fonts and image `refId`s present, handle x in range. Lints use the `LossEntry` shape so every report reads alike.

## 3. Modules and repository layout

```
lottiebridge/
  package.json          one npm package; "bin": {"lb": "dist/lb.cjs"}
  CLAUDE.md             the Claude workflow: commands, file locations, how to read reports and contact sheets
  README.md             environment tiers (REST token / Figma MCP / manual export) and the three .jsx launch paths
  NOTICE                Apache-2.0 attribution for AEUX-derived .ffx constants; MIT for json2 and Bodymovin math
  dist/lb.cjs           prebuilt single-file CLI (esbuild bundle, pure JS, lottie.min.js inlined); committed
  dist/canvaskit.wasm   8.2 MB Skottie WASM, committed so render works with zero npm install
  schema/               lottie-5.12.2.schema.json (vendored lottie-docs), x-lb.schema.json (generated from zod)
  src/cli/              commander parsing, output formatting, exit codes
  src/lottie/           types, walk, validate, lint, normalize, ids, select
  src/ext/              xlb.ts (zod source of truth), loss.ts, fidelity.ts (per-backend feature scan)
  src/figma/            client (REST), budget (ledger), cache, transform, geometry, paints, strokes, text, effects,
                        masks, images, to-lottie (orchestrator), from-svg-export (fallback)
  src/svg/              parse (xmldom), path (svg-pathdata), style, defs, to-lottie
  src/fonts/            scan (OS folders, Adobe CoreSync, Windows registry), match (5 stages), metrics, lottie-fonts, glyphs, doctor
  src/motion/           index (public API), scene, select, keys, ease, spring, stagger, bake, time
  src/shared/           ease-math.js (ES3-safe, used verbatim by the .jsx runtime), matrix, color, round
  src/render/           backend (interface + probe order), skottie-native, skottie-wasm, browser, encode, sheet, diff
  src/preview/          template.html, serve (node:http on 127.0.0.1), artifact (single-file export)
  src/ae/               build, payload (the ES3 serializer and security boundary), ffx (RIFX generator), assets,
                        launch (osascript / afterfx -r), evidence (reads what a run left behind)
  src/ae/runtime/       hand-written ES3: main, polyfill, json2, log, ui, project, comp, layers, shapes, paths,
                        gradient, text, fonts, keys, masks, mattes, effects, styles, images, markers, export, ease-math
  src/roundtrip/        import-ae (exporter output to canonical), merge (three-way), identity
  src/aefake/           Node fake AE object model + matchnames.json (name, value type, range, minVersion) + vm host
  probes/               ES3 scripts for live AE; each writes probe-<name>-<appVersion>.json
  fixtures/             figma/ (REST responses), svg/, lottie/, fonts/ (OFL), ae-probes/, golden/ (png)
  test/                 unit/, es3/, aefake/, render/, roundtrip/, cli/
  tools/                build.ts (esbuild), gen-schema.ts, walk-rifx.ts, import-probe-results.ts
  docs/                 format.md (dialect + x-lb), conventions.md (AE output rules), probes.md, workflows.md, fidelity.md
```

AE runtime code is hand-written ES3 (neither TypeScript nor esbuild can emit ES3 any more, verified), type-checked with `tsc --noEmit` against `types-for-adobe` 7.2.6 at the 24.0 surface. `src/shared/ease-math.js` is written in the ES3 subset and consumed by both sides, so the forward and inverse ease math is one implementation.

## 4. The three workflows

### 4.1 Figma design to After Effects

1. `lb import figma <url> --nodes 12:34,56:78 --out work/scene.lottie.json`. `figma/budget.ts` checks the ledger, calls `GET /v1/files/:key/meta` (Tier 3) for `version`, serves from `.lb-cache/figma/<key>/<version>/` when unchanged, else makes one `GET /v1/files/:key/nodes?ids=...&geometry=paths` (the single Tier 1 call) and one `GET /v1/files/:key/images` (Tier 2) when IMAGE paints exist. Angular/diamond gradients, TILE images, PATTERN/NOISE/TEXTURE and untyped node kinds share one batched `GET /v1/images` only if present.
2. `figma/to-lottie.ts` walks the tree bottom-to-top, decomposes transforms (5.4), builds one Lottie layer per Figma node (5.5 to 5.8 decide layer, precomp or null parent), writes `x-lb` identity and the loss list, resolves fonts (5.3) and emits `fonts.list` plus `x-lb.fonts`. The CLI prints the loss list and the fidelity table.
3. `lb render work/scene.lottie.json --frames 0 --sheet` gives Claude a PNG to compare with the Figma screenshot (MCP `get_screenshot` or UI export); `lb diff` scores it.
4. `lb build ae work/scene.lottie.json --out build/scene/` writes `scene.jsx`, `scene.data.jsx`, `assets/images/*.png`, `assets/ffx/*.ffx`, `manifest.json`, `README.txt`. `lb ae run` launches it on the dev Mac; on a corporate machine the user runs File > Scripts > Run Script File. The script builds folders `<Frame>/{Precomps,Images,Solids}`, the comp, every layer with labels, comments and markers, then `app.project.save(File)` next to the script and the evidence bundle (8.4).

### 4.2 Claude animates in code

1. Claude writes `motion/intro.ts` against `lottiebridge/motion` (Node 25 runs TypeScript directly; `lb motion run` wraps older Node). The API edits the canonical file in memory: `const s = await Scene.open('work/scene.lottie.json'); s.layer('Card/Title').animate('o', [{t:0,v:0},{t:12,v:100,ease:ease.outCubic}]); s.layers('List/Item*').stagger(3).animate('p', ...); s.layer('Fab').animate('s', spring({stiffness:180, damping:12}).to([100,100]), {bake:true}); await s.save('work/anim.lottie.json');`
2. `motion/keys.ts` writes Bodymovin-shaped keyframes and stores the authored description in `PropExt.motion`, so a later code edit regenerates from parameters, not from baked keys. `bake.ts` samples springs, elastic and bounce one LINEAR key per frame, drops collinear keys with Bodymovin's tolerances (verified), zeroes spatial tangents and marks `kind:'baked'`.
3. `lb preview work/anim.lottie.json --open` serves `preview.html` (lottie-web inlined, scrubber, layer toggles, frame counter) on 127.0.0.1 and can publish the same file as a Claude Artifact (under 16 MB, verified). `lb render ... --frames every:5 --sheet --gif` writes labelled contact sheets and a GIF for Claude's visual loop; the manifest names the backend and the fidelity caveats.
4. `lb build ae work/anim.lottie.json` emits the same .jsx family; `keys.jsx` creates every key with `setValuesAtTimes`, then interpolation types, then temporal eases via the shared inverse math, then spatial tangents with roving off, then re-asserts types and reads `keyTime` back (the research-recommended order). Springs arrive as dense LINEAR keys with a layer marker naming the spring parameters.

### 4.3 Figma assets, Claude motion, AE, and back

Steps 4.1 then 4.2, then the return path: `lb export ae --comp "Hero" --out work/ae-export.json` writes `ae-export.jsx` for that comp; the user runs it in AE. `export.jsx` walks the comp with the forward ease math from `ease-math.js`, reads `Layer.comment` and markers for identity, reads gradient stops by scanning the saved .aep text (Bodymovin's technique, verified; the 26.0 grayscale report makes it **unverified on 26.x**, probe `probe-aep-gradient.jsx`), and writes canonical JSON with `src.kind:'ae'`. Writing needs the per-user "Allow Scripts to Write Files" preference (verified, no admin); when it is off the script shows the JSON in a ScriptUI edittext for copy-paste and says why. `lb merge --base work/anim.lottie.json --theirs work/ae-export.json --ours work/scene-v2.lottie.json --out work/anim-v2.lottie.json` applies the rules in 5.13 and Claude continues from the merged file.

## 5. Positions on the hard problems

### 5.1 Gradients

Canonical: `gf`/`gs` with `g.p` = stop count, flat `[pos,r,g,b]*p` followed by `[pos,a]` pairs when any stop has alpha (verified format). Players render this natively.

AE: `ADBE Vector Grad Colors` is `CUSTOM_VALUE` and unscriptable through 26.5 (verified). `build ae` generates one RIFX `FaFX` preset per distinct (stop list, group index, fill index, G-Fill or G-Stroke) into `assets/ffx/<hash>.ffx` with `ae/ffx.ts`, a port of `tools/gen_ffx.py`, which reproduces AEUX's template bytes exactly (verified) and writes the real `tdix` path per structure, so the mismatched-slot question disappears. Alpha goes to the separate Alpha Stops list with midpoint 0.5 (verified XML schema); paint opacity goes to `ADBE Vector Fill Opacity`. `gradient.jsx` sets Type, Start and End with `setValue` (scriptable, verified), opens the comp in a viewer, deselects every layer and property, selects only the target group, calls `layer.applyPreset(file)`, then checks that `comp.numLayers` did not grow (the "nothing selected, new solid" signature). Prebuilt files mean the write-files preference is never needed (verified). Elliptical radial gradients: circular `gf` inside a nested `gr` whose `tr` carries scale `[100, 100*ry/rx]` and the major-axis rotation, with the path pre-multiplied by the inverse so geometry is unchanged; strokes stay in a sibling group at identity. Angular and diamond: rasterised via `GET /v1/images` to an image layer matted by the fill path, paint kept in `ShapeExt.figma.gradient` (loss code `GRADIENT_RASTERISED`). Animated gradient colors: first keyframe only (`GRADIENT_ANIM_DROPPED`; an .ffx with GCky blobs is a phase 3 experiment).

Evidence: preset loading on 24 to 26.5 is **likely**; `probe-gradient-ffx.jsx` builds the research's structure matrix, applies generated 2- and 7-stop files, saves, and `tools/walk-rifx.ts` confirms the `<prop.map>` landed in the right stream. Runtime fallback when `applyPreset` fails: keep the G-Fill with Type/Start/End set, add a red layer marker listing the stops, log it; `--gradient-fallback raster` swaps in a PNG instead.

### 5.2 Inside and outside strokes

`strokeGeometry` is always the centred outline at nominal weight (verified from Figma's typings), so it is never used as the alignment region. The canonical construction is Figma's own model (verified): the fill path stroked at 2x weight, clipped by the fill geometry. INSIDE: a dedicated shape layer holding only the 2x stroke plus `masksProperties:[{mode:'a', pt: fillGeometry}]`; OUTSIDE: the same with `inv:true`, or, when the fill is opaque with NORMAL blend, the fill listed above the stroke in one group (no mask). CENTER: a plain `st`. Dash offset `d/2` mirrors Figma's half-dash start (verified). Caps `NONE/ROUND/SQUARE` to `lc 1/2/3`, joins `MITER/ROUND/BEVEL` to `lj 1/2/3`, miter limit `1/sin(strokeMiterAngle/2)` (verified). Arrow and washi caps bake `strokeGeometry` as a fill (`STROKE_BAKED`).

AE builds exactly that: a stroke-only shape layer with an `ADBE Mask Atom` (ADD, inverted for OUTSIDE) parented to the fill layer; `x-lb.figma.strokeAlign` keeps the enum. Offset Paths and Merge Paths are never used for alignment (lottie-web ignores `mm`, verified; Offset is approximate and direction dependent, likely). Mask coordinates on shape layers are layer pixels from the top-left (verified) while shape paths are anchored at the layer origin (likely): `probe-stroke-align.jsx` builds rect, open and dashed paths INSIDE and OUTSIDE, saves a frame, and the diff against Figma's PNG settles the origin and the dash-offset sign.

### 5.3 Text placement and fonts

Figma's model is verified by measurement: hhea metrics, whole-pixel line height, half-leading, snapped baseline, `firstBaselinePx = round(blockTop + (L - (asc+desc))/2 + asc)`. `fonts/metrics.ts` computes it from the resolved font file and cross-checks `absoluteRenderBounds` (0.1 px) at import; failures fall back to render bounds plus glyph boxes with loss code `TEXT_METRIC_FALLBACK`.

Canonical: `ty 5`, `ks.a=[0,0]`, `ks.p` = box top-left in parent space, `ps=[0,0]`, `sz=[w,h]` for box text, `lh = L`, `tr = letterSpacingPx/fontSize*1000` (the only formula with evidence; AEUX's 3.9 factor is rejected), `j` from `textAlignHorizontal`, `\r` paragraph breaks, `ca` for caps, `fonts.list[].ascent` from `firstBaselinePx`. Mixed runs: base style in `s`, overrides in `TextExt.runs` (loss code `TEXT_RUNS_PREVIEW`). Underline and strikethrough: a companion shape layer sized from metrics plus `deco` in the run. Figma exposes no wrapped lines, so `--hard-wrap` (default on) computes wraps from fontkit advance widths, inserts U+0003 forced breaks for AE and `\r` for Lottie, and warns when the predicted line count differs from `round(renderBounds.h / L)`.

AE (`text.jsx`): resolve a `FontObject` first (`getFontsByPostScriptName`, then family and style, then variable-font `postScriptNameForDesignVector`), never a bare `td.font` string (silent substitute, verified); set `td.text` first, then whole-document attributes with `autoLeading=false` and explicit leading, then `characterRange` runs on 24.3+, one `setValue`, then re-read `baselineLocs` and solve `position = target - (baselineLocs - anchor)`, which never needs AE's ascent metric. On 24.6+ `boxVerticalAlignment` and `boxFirstBaselineAlignmentMinimum` are set first and the baselineLocs solve is the check. Missing fonts stop the build at `lb fonts doctor` unless `--allow-substitutes`; the .jsx asserts `app.fonts.missingOrSubstitutedFonts.length === 0`. Preview fonts: `origin 3` with a `data:` fPath under `--embed-fonts`, else the preview server registers each face with the FontFace API so the browser cannot synthesise weight; `--glyphs` writes `chars[]` from fontkit (Bodymovin's exact `chars` conventions are **unverified**; `test/render/glyphs.test.ts` compares glyph and font renders of one string).

The AE side of the baseline model is **likely**: `probes/probe-text-metrics.jsx` (the research's `ae_text_metrics_probe.jsx`, font list parameterised) closes `\n` vs `\r`, `leading` vs `autoLeading`, the two-argument `addBoxText` and the `boxFirstBaselineAlignmentMinimum` semantics per version.

### 5.4 Transform decomposition

Verified on 493 nodes: REST `relativeTransform` chains through every ancestor including GROUP and BOOLEAN_OPERATION; the Plugin API (MCP `use_figma`) is container-relative. `figma/transform.ts` takes `transformSpace: 'parent'|'container'` from the source adapter and asserts the reconstructed `absoluteBoundingBox` within 0.05 px (fail above 0.5 px). Decomposition with the anchor at the visual centre: `ks.a=[w/2,h/2]`, `ks.p = M*(w/2,h/2)`; det>0: `r = atan2(m10,m00)` degrees, `s=[100,100]`; det<0: the flip and rotation pair with the smaller |rotation| (verified on 144 cases). Paths stay in node-local coordinates from `fillGeometry`, so rigid nodes need no vertex math. Skew or non-unit axes (present on REST LINE nodes, verified): bake the linear part into vertices with `r=0`, `s=[100,100]` (`SKEW_BAKED`). The REST `rotation` scalar is never read; AEUX's asin heuristic is not ported.

### 5.5 Group opacity

Lottie `gr.tr.o` is atomic in lottie-web and the spec (verified); AE's `ADBE Vector Group Opacity` is widely reported per paint (**likely**). Rule: the Figma importer never emits `gr.tr.o < 100`. A GROUP or FRAME with opacity < 1 whose children overlap, or that has effects or a non-NORMAL blend, becomes a precomp layer (`ty 0`) with `ks.o`, atomic in every player and in AE with Collapse Transformations off (verified). Single-child or non-overlapping groups push opacity onto the child's `ks.o`. For third-party Lottie containing `gr.tr.o < 100` the AE builder writes Group Opacity and the fidelity scan flags `GROUP_OPACITY_PER_PAINT`. `probe-group-opacity.jsx` renders two overlapping fills in a 50 percent group; if AE is atomic the flag is retired.

### 5.6 Masks and mattes

Figma masks apply to all siblings above them; AE mattes are per layer; Skottie and ThorVG support of `tp` is **unverified**. Rule: the siblings above a mask node become one precomp layer (`▨ <mask name> (masked)`), the mask node becomes a `td:1` layer directly above it, and the precomp carries `tt` (ALPHA and VECTOR to 1, LUMINANCE to 3) plus `tp`. One matte serves one layer in every player, and AE gets `setTrackMatte(matte, type)` on 23+ (verified) with the matte kept directly above, shy and `enabled=false` so projects read cleanly. VECTOR masks ignore the mask node's own opacity (verified): the matte layer's fills are normalised to opaque. A mask with a single sibling skips the precomp. `test/render/mattes.test.ts` renders alpha, luma and inverted mattes on all backends against lottie-web.

### 5.7 Clipping and Collapse Transformations

lottie-web always clips a precomp to `w/h` (verified) and AE clips only with CT off (verified, Overlord docs). So `clipsContent:true` frames become precomps with `w/h` = frame size and `ae.collapse:false`; isolation precomps (5.5, 5.6, components) are sized to the union of frame bounds and children's render bounds so nothing clips in either world, also `collapse:false`. A non-clipping GROUP or FRAME needing no isolation becomes a `ty 3` null parent with `ae.guide:{w,h}`, which the AE builder renders as a guide shape layer with a selectable invisible rectangle (AEUX convention, verified) rather than a bare null. PASS_THROUGH has no exact AE equivalent; it is kept in `figma.blendMode` and treated as NORMAL (`PASS_THROUGH_AS_NORMAL`). The generator never turns CT on; softness from CT-off rasterisation is documented, not fought.

### 5.8 Image crop modes

Original bitmaps are kept (`GET /v1/files/:key/images`, 14-day URLs, verified) instead of rasterising the node. FILL: cover scale, centred, `ks.a` at the image centre; FIT: contain scale. The crop is always a `td` shape layer carrying the node's fill geometry (one rule for rounded rects, ellipses and vectors). STRETCH: `imageTransform` decomposed into `p/s/r/sk` (its direction and unit space are **unverified**; `test/unit/image-transform.test.ts` compares the result with the SVG export's `<pattern><use transform>`, no AE needed). TILE and non-default `filters`: rasterise (`IMAGE_TILE_RASTERISED`, `IMAGE_FILTERS_RASTERISED`), parameters kept in `ImageExt`. Paint rotation maps to `ks.r`. AE: footage imported with `alphaMode = STRAIGHT` (verified), added with `comp.layers.add(item, comp.duration)`, matte via `setTrackMatte`.

### 5.9 Easing math, springs, baking

One pure module, `src/shared/ease-math.js`, implements Bodymovin's forward formulas and the verified inverse: `influenceOut = clamp(o.x*100, 0.1, 100)`, `influenceIn = clamp((1-i.x)*100, 0.1, 100)`, `speedOut = d ? o.y*d/((influenceOut/100)*dur) : 0`, `speedIn = d ? (1-i.y)*d/((influenceIn/100)*dur) : 0`, COLOR deltas scaled by 255, spatial keys via the 200-sample curve length. Unit tests round-trip Easy Ease, linear, the easings.net table and overshoot pairs within 1e-3. Penner families map to single cubic beziers (verified table). Position easing stays on the joint spatial property only when `0<=o.y<=1`, `0<=i.y<=1` and both dimensions share one ease; otherwise `p.s:true` split properties with `ae.dimensionsSeparated:true`. Springs (`motion/spring.ts`: damped oscillator with stiffness, damping, mass, initial velocity, settle threshold), elastic and bounce are baked at `fr` with Bodymovin's collinear-drop tolerances. SHAPE and COLOR ease units are **unverified** (Bodymovin's avg-speed=1 assumption): `probe-ease-units.jsx` keys Opacity, Position, Scale, Fill Color, Mask Path and Source Text with known eases and dumps the readbacks; until it runs, shape and color keys are emitted LINEAR with a fidelity note.

### 5.10 ES3 payload size and build throughput

The .jsx is a pair: `scene.jsx` (runtime, about 60 KB) and `scene.data.jsx` (`var __LB_DATA = {...};`), loaded by `#include` with an `eval(File.read())` fallback (orders of magnitude faster than json2, verified anecdotally). `--single-file` concatenates. The serializer breaks lines at least every 2 KB (the 65k-character line choke is likely), rounds vertices to 3 decimals, and never emits trailing commas or unquoted keyword keys (ES3 grammar, verified). The runtime traverses iteratively with explicit stacks (recursion limits unknown), finishes each indexed-group child before adding the next sibling (reference invalidation, verified), and shows a palette progress bar with `win.update()`. Budgets until measured: warn above 8 MB of data, refuse above 40 MB and suggest `--split-frames`. `probe-throughput.jsx` times 50, 300 and 1000 shape layers plus 50 gradient presets and 100 text layers, and loads 1 to 50 MB data files with and without line breaks; its numbers become the predicted build time `lb build ae` prints.

### 5.11 Preview fidelity and backend choice

`render/backend.ts` exposes `renderFrames(doc, {frames, scale, fontsDir}) -> AsyncIterable<{frame, png}>` with three backends: `skottie-native` (@napi-rs/canvas, prebuilt via optionalDependencies, no browser, system font fallback, verified API), `skottie-wasm` (canvaskit-wasm full build committed in `dist/`, fonts from the assets map, verified API), `browser` (lottie-web 5.13.0 in installed Chrome or Edge via puppeteer-core, 5 s launch timeout, verified flags). Default order: skottie-native, skottie-wasm; `browser` is chosen automatically when the fidelity scan finds expressions, `tp` (until verified), text animators or effects 20-25/28/29/35, and is the acceptance reference in CI. `ext/fidelity.ts` scans for `mm`, `sy`, `bm>15`, `ef` types, `tp`, luma mattes, `chars`, expressions and `x-lb.ae.*` items and prints a per-backend table ("inner shadow: AE only", "merge paths: Skottie/ThorVG only"). Every render manifest records backend, version and that table, so a backend gap is never mistaken for a scene bug. ThorVG (dotlottie-web) is phase 3, data-URL WASM only.

### 5.12 Figma rate limits and caching

Tier 1 may be 20 requests per month (verified). `figma/budget.ts` keeps a ledger at `~/.lottiebridge/figma-ledger.json` keyed by (`/v1/me` id, plan or seat, month), counts before sending, caps at 6 by default, honours `--seat` and `--plan`, persists 429 headers, never auto-retries Tier 1 when `X-Figma-Rate-Limit-Type: low`, and prints the remaining count on every run. Claude runs the MCP `whoami` (exempt) before an import and passes the seat. The cache key is `{fileKey, version, sorted ids, geometry, depth}`; image-fill maps live 14 days, renders 30. All frames of a session share one comma-joined `nodes` call; the whole-file endpoint is never called. Zero-budget inputs: `--from-json <saved REST response>`, `lb import svg` (UI export with id attribute), MCP `download_assets` SVGs, and the user's own Lottie export from Figma Motion (`lb import lottie`).

### 5.13 Round trip and human-edit preservation

Identity lives in three places that survive precompose and rename: `Layer.comment` (`figma:<id>`), the 0 s marker parameters, and `Layer.id`. `roundtrip/merge.ts` is a three-way merge over canonical files: base (last built, hash in `DocExt.src.hash` and in the comp marker), theirs (AE export), ours (new import or new motion). Rules: (1) a layer matches by Figma id, else by AE id; (2) any property keyframed in theirs wins wholesale, eases included; (3) static properties take ours unless theirs changed them from base (conflict listed, theirs kept); (4) layers deleted in ours are hidden (`hd:true`, `NODE_REMOVED`), never removed; (5) AE-only layers are kept with `src:'ae'`; (6) `x-lb.ae` fields (labels, comments, folders, shy, CT) always take theirs. The report lists every conflict with JSON pointers. The exporter is our own ES3 `export.jsx` modelled on `keyframeHelper.jsx` rather than a headless Bodymovin (unproven, panel round-trips); it covers transforms, shapes, text documents, masks, mattes, markers, precomps and images, and reads gradients from the saved .aep (`probe-aep-gradient.jsx` on 26.x).

### 5.14 Verification without and with live AE

See section 8. In short: ES3 gates on every file, an in-repo fake AE object model that enforces the matchname table and the invalidation rules, render tests across backends, and on the dev Mac (AE 26.5 is installed, brief addendum) a live harness that runs probes and builds via `osascript` JXA and diffs `saveFrameToPng` output against preview frames. `saveFrameToPng` is undocumented but used since 2021 (likely); `probe-save-pref.jsx` confirms it and `app.project.save(File)` with the write-files preference off.

### 5.15 Security of payload strings

The data file is code that AE evaluates with full file and network access, so `ae/payload.ts` is the trust boundary: every string is JSON-quoted with everything outside printable ASCII escaped as `\uXXXX`, including U+2028, U+2029, `<`, `/` after `<` and `*/`; numbers must be finite; keys are always quoted; no value is ever concatenated into code. Figma names cap at 255 characters. File names derive from `[A-Za-z0-9._-]` plus the node id with `:` replaced by `-`, and every asset path must resolve under the build folder. The runtime never evaluates payload strings (no `eval`, `Function` or E4X on data). Lottie expressions (`x`) are third-party code: `build ae` drops them by default (`EXPRESSION_DROPPED`); `--expressions on` writes them to `prop.expression` after an acorn syntax check and prints each one. The exporter writes only to the path it was given. Figma REST responses are untrusted on the Node side too (zod-parsed at the boundary, unknown node types logged).

## 6. CLI

All commands read and write canonical files unless stated; `--json` prints machine-readable results for Claude.

- `lb import figma <url|fileKey> --nodes <ids> [--token ENV] [--seat ...] [--plan ...] [--version id] [--from-json file] [--fps 30] [--duration 5] [--scale 1|2|3] [--components precomp|group] [--booleans flatten|merge] [--images keep|raster] [--text editable|outline] [--hard-wrap] --out scene.lottie.json`: writes the canonical file plus `<out>.report.json` (loss, fidelity, fonts, budget).
- `lb import svg <file> --out ...`; `lb import lottie <file> --out ...` (normalise and validate, unknown keys kept).
- `lb validate <file>`; `lb inspect <file> [--tree] [--layer <sel>] [--loss] [--fidelity]`; `lb select <file> "<glob or node id>"`.
- `lb fonts index [--rebuild]`; `lb fonts doctor <file>` (match stage, file, PostScript name, TN5902 candidates per TypeStyle).
- `lb motion run <script.ts> [--in] [--out]`; `lb motion bake <file> [--props sel]`; `lb motion unbake <file>` (restores authored keys from `PropExt.motion`).
- `lb preview <file> [--port 0] [--open] [--artifact out.html]`.
- `lb render <file> --frames all|0,12,24|every:5 [--backend auto|skottie|wasm|browser] [--scale] [--out dir] [--sheet [cols]] [--gif] [--mp4]`: PNGs, `manifest.json`, optional sheet, GIF, MP4.
- `lb diff <a.png> <b.png> [--threshold]`; `lb verify <file> --against <dir>` (render and diff frame by frame).
- `lb build ae <file> --out dir [--single-file] [--evidence] [--expressions off|on] [--gradient-fallback marker|raster] [--split-frames n] [--ae-version 24|25|26]`.
- `lb ae run <jsx> [--app "Adobe After Effects 2026"]`; `lb ae evidence <dir>`; `lb ae probe <name|all>` (runs `probes/*.jsx`, imports results into `fixtures/ae-probes/`).
- `lb export ae --comp <name> --out <json>`; `lb import ae <json> --out <canonical>`; `lb merge --base a --theirs b --ours c --out d`.
- `lb figma budget`; `lb doctor` (Node version, optional natives, Chrome/Edge, AE, proxy env, font index).

## 7. Dependencies

Runtime, bundled into `dist/lb.cjs` (pure JS): `commander@14.0.1` (CLI), `zod@4.1.12` (x-lb schema, types, JSON Schema export), `ajv@8.17.1` (Lottie schema), `svg-pathdata@9.0.0` (path normalisation), `@xmldom/xmldom@0.9.12` (SVG DOM), `transformation-matrix@3.1.0` (CTM math), `fontkit@2.0.4` (font tables, metrics, layout, variable instances), `pngjs@7.0.0` (contact sheets when sharp is absent), `gifenc@1.0.3` (GIF), `pixelmatch@7.1.0` (diffs). Vendored, not npm: `lottie-web@5.13.0` `lottie.min.js` (MIT, inlined into the preview template and the browser backend), `json2.js` (public domain, small stringify only), a trimmed `extendscript-es5-shim` subset (MIT), AEUX's RIFX head/beso/tdb4 constants (Apache-2.0, NOTICE kept), `canvaskit-wasm@0.42.0` full build (BSD-3, committed in `dist/`).

Optional (`optionalDependencies`, present only after `npm install`): `@napi-rs/canvas@1.0.13` (native Skottie, prebuilt, no postinstall), `sharp@0.35.5` (fast sheets, animated WebP/GIF), `puppeteer-core@25.16.0` (browser backend, Node 22.12+), `h264-mp4-encoder@1.0.12` (MP4 without ffmpeg; the dev Mac's ffmpeg is used when present).

Dev only: `typescript@5.9.3` (noEmit), `types-for-adobe@7.2.6`, `esbuild@0.25.11`, `vitest@3.2.4`, `acorn@8.19.0`, `eslint@10.13.0` with `eslint-plugin-es-x@10.1.0` (ES3 gate), `@resvg/resvg-js@2.6.2` (SVG reference rasteriser). Excluded on purpose: `@ffmpeg/ffmpeg` (browser-only, GPL core), `@napi-rs/webcodecs` (GPL binaries), `node-canvas` (install-time downloads), `python-lottie` and Glaxnimate code (AGPL/GPL, format reference only), `svgo` (destroys structure).

Node: `engines >= 22.12`; `dist/lb.cjs` runs on Node 20 for everything except the browser backend.

## 8. Verification

### 8.1 Static gates (CI, every commit)
`acorn.parse(src, {ecmaVersion: 3, allowReserved: 'never'})` plus ESLint `restrict-to-es3` over `src/ae/runtime/**`, `src/shared/ease-math.js`, `probes/**`, and over every generated `.jsx` in the test matrix, with an allowlist of AE globals. `tsc --noEmit` on the Node code and on the runtime (via `types-for-adobe` 24.0 plus our declarations). Schema generation is checked in and diffed.

### 8.2 Unit tests (vitest)
Ease math round trips (1e-3); transform decomposition against the 144-case table and the fixture file `CJPPf3LE3pSL703NxzaEV0` (expected matrices from the research); fillGeometry parsing against resvg renders; text metric predictions against the 35 measured nodes; gradient `.ffx` bytes against AEUX's `template_grad2`; payload serializer fuzzing (every string in a 10k corpus must survive `acorn` ES3 parse and `node:vm` evaluation unchanged); budget ledger with mocked 429s; merge rules on hand-built triples.

### 8.3 Fake AE model
`src/aefake` implements the DOM subset the runtime uses: `app`, `project`, items and folders, comps, layer collections, `PropertyGroup.addProperty` with the invalidation rule (an indexed-group child reference becomes invalid once a sibling is added; using it throws), `matchnames.json` (name, `PropertyValueType`, value shape, range, minVersion, derived from the docs' matchname pages and `types-for-adobe`), `setValue` type checks and a throw on keyed properties, `applyPreset` requiring an open viewer and exactly one selected property, `executeCommand` requiring a selection for 9000-9008, a configurable `app.version`, no `JSON` global, no ES5 array methods unless the script polyfilled them. Generated scripts run in `node:vm` with `#include` resolved; tests assert golden call logs and the resulting fake project tree for every fixture at `app.version` 24.0, 24.6, 25.1 and 26.5.

### 8.4 Live AE (dev Mac, AE 26.5)
`lb ae probe all` runs `probes/*.jsx` via `osascript` JXA and commits `fixtures/ae-probes/26.5.json`; the AE builder reads these fixtures to pick code paths (SHAPE ease units, `boxFirstBaselineAlignmentMinimum` semantics, preset acceptance). `lb build ae --evidence` adds `app.project.save(File)` next to the script, `comp.saveFrameToPng` at 8 bpc for the frames listed in `manifest.json`, a plain-text log (written when the preference is on, else shown in an alert), and the counters that matter for remote debugging (`app.version`, `$.os`, preference state, `numLayers` around each preset). `lb verify build/scene --against renders/` pixel-diffs AE frames against preview frames with per-feature thresholds. Diffs of the Figma PNG export against both are the acceptance test for workflow 1. Corporate machines send the same bundle back as a zip, and `lb ae evidence` reads it.

### 8.5 Render matrix
`test/render/` renders `fixtures/lottie/*.json` (mattes, luma, unknown keys, text, gradients, masks, booleans) with every backend available on the CI machine and compares with lottie-web in headless Chrome when present; the resulting support table is written to `docs/fidelity.md` and read by `ext/fidelity.ts` at runtime.

## 9. Phasing

Phase 0 (foundation): canonical types, zod `x-lb`, validate/lint/walk/select, `ease-math.js` with tests, ES3 gates, `aefake` skeleton, `dist/lb.cjs` build, and the probe set written and run once on the dev Mac (gradient, text, ease units, group opacity, save-pref, throughput, stroke-align, unknown keys in Skottie).

Phase 1 (workflow 1): `import figma` (REST, `--from-json`, budget, cache), fonts index/match/doctor, `build ae` for shapes, text, images, masks, mattes, precomps, gradients via .ffx, labels, folders, comments, markers, evidence bundle, `ae run`; `render` with both Skottie backends; `preview`; `inspect`. Acceptance: a fixture frame matches from Figma PNG to AE frame within threshold.

Phase 2 (workflow 2): motion API (selectors, keys, Penner, cubic, springs, stagger, bake/unbake), browser backend, contact sheets, GIF/MP4, Artifact export, keyframe emission with spatial tangents and separated dimensions, text animators (`t.a[]` to `ADBE Text Animator` and selectors; matchnames beyond the documented set come from a probe), effects 25 and 29.

Phase 3 (workflow 3): `export.jsx`, `import ae`, `merge`, .aep gradient readback, `import svg`, instance sharing by `componentId`, ThorVG backend, keyed-gradient .ffx experiment, `.fig` offline reader, AE 26.2+ scripted SVG import for icon-only comps.

Inside each phase the build order follows the data flow: types and validation, readers, writers, renderers, then the AE builder, so each stage is tested against fixtures before the next exists.

## 10. Risks

- Gradient presets are the one undocumented-binary dependency; if 26.5 rejects the CC-2014 header constants, a fresh preset is captured from 26.5 and diffed with `walk-rifx.ts` (already in the probe plan).
- Skottie or ThorVG could warn or drop content on `x-lb` keys; the first phase-0 test finds out, and the fallback is `normalize --strip-ext` for the render path, never a format change.
- Shape-group opacity in AE and Skottie `tp` support are unverified; the design relies on neither, at the cost of a few extra precomp layers.
- Text reflow: AE's composer can wrap differently from the fontkit prediction for complex scripts or justified text; hard breaks reduce the risk and the evidence diff reports what remains.
- Figma budget exhaustion mid-session leaves only manual paths; the ledger, cache and `--from-json` exist for this, but a View seat on a Starter file is a 6-call month.
- Corporate Node restrictions (no optional natives, proxy inspection) push everything onto the WASM renderer and the prebuilt bundle; if Node itself is blocked the bridge collapses to hand-carried files, as any design would.
- The round trip depends on the write-files preference and on `.aep` gradient parsing that reportedly broke on 26.0; the exporter degrades to a loss entry rather than failing.
- Layer-count growth from stroke layers, matte precomps and crop mattes can make large frames noisy; `--images raster`, `--booleans flatten` and the `*` rasterise prefix are the controls, and `inspect --tree` shows the count before a build.
- ExtendScript payload and recursion limits are unmeasured; the iterative runtime, the chunked data file and the throughput probe bound them before real frames hit them.
- Version drift across AE 24 to 26.5 is handled by `parseFloat(app.version)` gates and per-version probe fixtures; a version with no probe results runs in a conservative mode (no layer styles, no box alignment properties, matte duplicated above).
