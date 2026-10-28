# xsheet: a plugin-free Figma to After Effects bridge, designed from the timeline backwards

Proposal angle: the animator's and the orchestrator's experience. Every decision answers one of two questions: what does the After Effects project look like the moment the script finishes, and what does Claude type to make motion happen and trust what it sees before sending it. The internal format serves those answers.

The name is the exposure sheet (x-sheet), the document a director and an animator share. The CLI is `xsheet`.

Evidence tags (`verified`, `likely`, `unverified`) follow the research digest. Where a decision rests on a `likely` or `unverified` claim, the live probe that settles it is named. After Effects 2026 (26.5) is installed on the development Mac, so the probe set is runnable now.

## 1. Summary

xsheet is one npm package with a committed single-file CLI (`dist/xsheet.cjs`) and a hand-written ES3 runtime (`ae/runtime.jsx`, `ae/export.jsx`) that After Effects runs from File > Scripts > Run Script File. Nothing is installed on either side. Figma is read through the REST API with `geometry=paths` (lossless scene, node ids, names, stroke alignment, typed paints), through SVG exports when there is no token, or through the Figma MCP tools Claude already has. The canonical document is an AE-shaped scene file (`scene.json`): comps, folders, layers with names and labels, properties in AE vocabulary, keyframes with cubic handles. Lottie is derived from it for previews and accepted as an input; it is never the source of truth, because Lottie cannot carry text style runs, stroke alignment, labels, folders, comments, shared mattes or baked-track provenance, and because the ES3 runtime is far simpler when the payload already speaks AE.

The build emits `build.jsx`, `data/*.jsx` object-literal payloads (one per comp, every string through one escaping function), offline-generated gradient `.ffx` presets and `assets/` footage. In AE the result is one comp per Figma frame in its own folder, Figma names verbatim, stacking preserved, anchors at visual centers, role-based labels, node ids in layer comments, Claude's cues as comp markers, helpers shy. Claude authors motion in a small TypeScript API (selectors by name, path glob or node id; keyframes in frames; Penner eases, springs, staggers; automatic baking where AE cannot represent a curve), previews with contact sheets from Skottie (zero install) or lottie-web in the system Chrome (acceptance), reads a fidelity report of what the preview cannot show, then builds. AE edits flow back through `export.jsx` in the same scene format; a three-way merge keyed on node ids keeps keyframes and renames, never deletes, and an update build changes layers in place. Verification has five levels: unit tests on the math, an ES3 gate on every emitted file, a Node fake of the AE object model that executes the real `.jsx`, pixel diffs against Figma's renders, and a live AE evidence bundle Claude reads.

## 2. The animator's contract: what AE looks like after import

This is the specification the rest of the design serves; the fake object model and the live evidence dump both check it.

Project panel. One folder per Figma frame, named after the frame (`/`, `\`, `:` become `-`), holding the main comp of the same name and subfolders `Precomps`, `Footage`, `Reference`. Re-importing a frame reuses its folder.

Comp. Size = frame size times an integer `--scale` (default 1), 30 fps and 5 s by default (`--fps 60` for device-rate work), work area = duration, `bgColor` = frame fill, `hideShyLayers` on. A locked `■ BG` rectangle carries the frame fill so renders are not transparent (verified AEUX and Overlord convention). A comp marker at frame 0 named `xsheet` carries `fileKey`, `version` and `buildId` as marker parameters (verified API).

Layers. Every top-level child of the frame is a layer; stacking is preserved (last child = layer 1). Names are the Figma names, deduplicated only on collision within a comp (`Name (2)`). Helper layers wear a glyph prefix: `▽ ` group handles, `▨ ` mattes, `» ` importer-added helpers (outer-stroke copies, background-blur duplicates), `⌧ ` reference plates. Labels are by role: shapes Blue (8), text Yellow (2), footage Pink (4), group handles Lavender (5), precomps Sandstone (15), mattes Aqua (3), helpers Peach (6), BG and reference Dark Green (16), Red (1) for layers whose Figma node was removed. Helpers and mattes are shy.

Identity. The first line of each layer's comment is `xsheet:fig:12:34` (`xsheet:cl:<uuid>` for layers Claude created, `xsheet:ae:<layer.id>` for layers a human added). Humans may append notes below; the exporter parses only the token. Markers are reserved for what an animator wants to see: Claude's cues as comp markers with durations, and `removed in Figma` or `conflict` flags.

Anchors and transforms. Shape paths are written in node-local coordinates exactly as `fillGeometry` gives them, so the layer origin is the node's top-left and the anchor is `[w/2, h/2]`. Position is the node center in the parent's space; rotation and scale come from the determinant-based decomposition of `relativeTransform` (verified on 493 nodes); skew is baked into vertices. Text anchors sit at the ink or box center after the baseline solve (6.3). Dimensions are not separated.

Group policy. A GROUP or non-clipping FRAME becomes a `▽ name` guide shape layer (invisible-fill rectangle of the group bounds, eyeball off, guide, shy) parenting its children with `setParentWithJump`: one timeline plus a handle for group motion. Groups flatten only under the layer budget or when the designer prefixes a name with `+` (combine into one shape layer) or `*` (rasterize). Precomps exist only where AE needs isolation: a `clipsContent` FRAME whose children actually spill past its bounds, a masked set whose siblings include containers, a group with opacity below 100 and several children, group-level effects, a non-normal group blend, or an explicit `precomp:` selector. Precomps are sized to the node bounds, run the comp duration, and have Collapse Transformations off (verified Overlord rule). INSTANCE and COMPONENT nodes inline as groups; `precomp: ['Button/*']` opts them in, with the component id in the precomp comment.

Masks. A Figma mask node becomes a `▨ name` matte layer directly above the first masked sibling, shy, eyeball off; every masked sibling gets `setTrackMatte(matte, ALPHA | LUMA)` (AE 23+, verified). One matte serves all siblings.

Text. Editable text, never outlines, unless a font is unresolved and `--outline-missing` is set. Box text for `textAutoResize` NONE and HEIGHT, point text for WIDTH_AND_HEIGHT. Explicit leading, tracking as `letterSpacingPx / fontSize * 1000` (the only formula with evidence), `\r` paragraph breaks, U+0003 soft breaks, `spaceAfter` for paragraph spacing, per-character runs via `characterRange` on 24.3+.

Footage. Image fills keep the original bitmap where the crop is reproducible (FILL, FIT, STRETCH on rectangles), rasterized otherwise, imported with straight alpha, renamed, filed in `Footage`.

Budget. Warn at 150 layers per comp, apply combine and precomp policies at 400, refuse above 1000 without `--force`; the report says what was collapsed and why.

## 3. The orchestrator's contract: what Claude types

Claude's loop: pull, import, look, animate, look again, build, run (human, or Claude on the dev Mac), read the evidence, merge, repeat. Every step is one CLI command that writes files Claude reads with ordinary tools.

`xsheet ls scene.json` prints a tree with path, id, type, bounds and role (`▽ Card  #12:34  group  24,120 342x200`), so selectors can be written without reading the JSON.

The motion file. Claude writes `motion/onboarding.ts` (plain JS also works) and runs `xsheet motion motion/onboarding.ts --scene scene.json -o scene.anim.json`:

```ts
import { motion, ease, spring, stagger } from 'xsheet/motion';

export default motion('Onboarding', ({ comp, sel, cue }) => {
  comp.fps(30).duration('2s');

  const card = sel('Card');                       // unique Figma name in this comp, else an error listing matches
  const items = sel('Card/List/Item *');          // glob over the layer path
  const hero = sel('#12:50');                     // Figma node id

  card.position.from([0, 40], { relative: true }).to({ at: 0, dur: 18, ease: ease.outQuint });
  card.opacity.keys([[0, 0], [18, 100]], { ease: ease.outCubic });
  items.each((it, i) => it.scale.from(80).to(100, { at: stagger(i, 3), dur: 14, ease: spring.bouncy }));
  hero.scale.keys([[0, 108], [60, 100]], { ease: ease.linear });
  card.fill(0).color.keys([[0, '#2E5BFF'], [30, '#1B3FCC']]);

  cue('intro', 0, 30);                            // becomes a comp marker with duration
});
```

Selectors: `sel(name)` by Figma name within the comp, `A/B/C` paths, `*` globs, `#id` node ids, role filters `:text`, `:image`, `:group`, `:shape`, and `within(sel)`; ambiguity is an error with the candidate list. Property handles cover transform (`position`, `anchor`, `scale`, `rotation`, `opacity`), shape contents (`path(n)`, `fill(n).color`, `stroke(n).width`, `trim.start`, `rect(n).roundness` and the rest), gradient `start` and `end` (colors stay static, 6.1), text (`text.doc` with hold keys, `text.tracking`, `text.opacity` and `text.position` through a text animator), effects by display name (`effect('Drop Shadow').distance`), and `marker(frame, name)`.

Keyframe operations: `.keys([[frame, value, ease?], ...])`, `.from(v).to(v, {at, dur, ease})`, `.hold(frame, value)`, `.bake(fn, {from, to})`. Time is in frames; `'500ms'` and `'0.5s'` convert at the comp fps and the report lists rounding above a quarter frame (Figma Motion times are milliseconds).

Eases: `ease.<penner>` (the easings.net table), `ease.cubic(x1, y1, x2, y2)`, `ease.ae(speedIn, influenceIn, speedOut, influenceOut)`, `ease.aeEasyEase`. Springs: `spring.gentle | quick | bouncy | slow` (Figma presets), `spring({ stiffness, damping, mass })`, `spring.bounce(b)` for Figma's custom spring. Anything that is not a single cubic (springs, bounce, elastic, overshooting spatial moves, multi-hump curves) bakes automatically to one LINEAR key per frame, and the track records `baked: { kind, params, from, to }` so a later edit can re-fit instead of guessing. `--bake-smooth` bakes every second frame with auto-bezier handles for hand-editable results.

Groups and opacity. Animating `opacity` on a group handle with several children triggers `isolate: 'auto'`: the build promotes that group to a precomp (CT off) so the fade is atomic; the report says so, and `isolate: false` keeps per-child fan-out.

Preview and trust. `xsheet render scene.anim.json --every 5 --out preview/` writes `frames/*.png`, `contact.png` (labeled tiles, backend badge), `anim.gif`, `manifest.json` and `fidelity.md`. The fidelity report is the heart of trust: for the chosen backend it lists every feature the preview cannot show or shows differently (merge paths on lottie-web, layer styles and background blur everywhere, shared mattes and text animators on Skottie, substituted fonts), the baked-track count, the font table, and the AE-only differences the animator will see. `xsheet preview` serves a scrubbable `preview.html` (lottie-web inlined, layer toggles, frame counter) on localhost; the same file publishes as an artifact.

## 4. The Scene IR

`scene.json` is the single canonical document, AE-shaped because the ES3 runtime walks it directly and the exporter writes it back in the same vocabulary. The schema is zod 4 (`src/scene/schema.ts`); `schema/scene.schema.json` is generated from it. Validation runs on every read and write.

```ts
export interface Scene {
  xsheet: 1;                                  // format version
  meta: { generator: string; created: string; source?: Source; buildId?: string };
  comps: Comp[];                              // comps[0] is the main comp
  assets: Asset[];                            // { id, name, file, width, height, alpha: 'straight'|'premultiplied' }
  fonts: FontRef[];                           // { id, family, style, weight, italic, postScriptName, file?, metrics?, status }
  report: Diagnostic[];                       // import and build warnings, machine readable
}

export type Source =
  | { kind: 'figma'; fileKey: string; nodeId: string; version: string; transformSpace: 'parent' | 'container' }
  | { kind: 'svg'; file: string } | { kind: 'lottie'; file: string } | { kind: 'ae'; project: string; appVersion: string };

export interface Comp {
  id: string; name: string; folder: string[]; width: number; height: number; fps: number;
  duration: number;                           // frames
  bg: RGB; layers: Layer[]; markers: Marker[]; collapse?: boolean; origin?: Origin;
}

export type Layer = ShapeLayer | TextLayer | ImageLayer | PrecompLayer | NullLayer | SolidLayer;

export interface LayerBase {
  id: string;                                 // 'fig:12:34' | 'cl:<uuid>' | 'ae:<layer.id>'
  name: string; figmaName?: string;           // figmaName kept when a human renamed the layer
  label: Label; comment?: string; parent?: string; guide?: boolean; shy?: boolean; locked?: boolean;
  enabled: boolean; blend: BlendMode; inFrame: number; outFrame: number; startFrame: number;
  transform: Transform; opacity: Animatable<number>;
  matte?: { source: string; type: 'alpha' | 'alphaInverted' | 'luma' | 'lumaInverted' };
  masks: Mask[]; effects: Effect[]; styles: LayerStyle[]; markers: Marker[];
  origin?: Origin;                            // provenance: Figma node type, strokeAlign, cornerSmoothing, instance ids
}

export interface Transform {
  anchor: Animatable<Vec2>; position: Animatable<Vec2> | { separated: true; x: Animatable<number>; y: Animatable<number> };
  scale: Animatable<Vec2>; rotation: Animatable<number>;
}

export type Animatable<T> = { static: T } | { keys: Keyframe<T>[]; baked?: BakeInfo; expression?: string };

export interface Keyframe<T> {
  frame: number; value: T;
  out?: Handle; in?: Handle;                  // cubic handles, Lottie convention: x in [0,1], y free
  hold?: boolean; to?: Vec2; ti?: Vec2;       // spatial tangents, relative to the value
  aeEase?: { in: AeEase[]; out: AeEase[] };   // raw { speed, influence } as read back by export.jsx
}

export type ShapeItem = Group | Path | Rect | Ellipse | Polystar | Fill | GradientFill | Stroke | GradientStroke
  | TrimPaths | RoundCorners | MergePaths | OffsetPaths | Repeater;

export interface BezierPath { closed: boolean; v: Vec2[]; i: Vec2[]; o: Vec2[] }   // tangents relative to vertices (AE and Lottie)

export interface TextDocument {
  text: string;                               // '\r' paragraphs, '\u0003' soft breaks
  font: string; size: number; fill: RGB; stroke?: { color: RGB; width: number };
  tracking: number; leading: number; justify: Justify; caps?: 'all' | 'small';
  baselineShift?: number; runs?: StyleRun[];  // per-character overrides, applied with characterRange on AE 24.3+
  box?: { size: Vec2; vAlign: 'top' | 'center' | 'bottom'; firstBaseline?: number; autoFit?: boolean };
}
```

Figma-only facts (node type, `strokeAlign`, `cornerSmoothing`, image `scaleMode`, auto-layout flags, component ids) live in `origin`, so emitters need not know Figma. AE-only facts (label, folder, comment, guide, shy, collapse, effects, layer styles, markers) are first-class because this is an AE document. `toLottie(scene)` is a pure function that drops what Lottie cannot express and records each drop in the fidelity report; `fromLottie(json)` uses lottie-web semantics as reference. Numbers are rounded on write (paths and transforms to 3 decimals, times to integers) so diffs stay readable and payloads small.

## 5. The three workflows

### 5.1 Figma design to After Effects

1. `xsheet pull figma <url>` checks `GET /v1/files/:key/meta` (Tier 3) for `version`; only if new, it spends one Tier 1 call `GET /v1/files/:key/nodes?ids=<all wanted frames>&geometry=paths` and one Tier 2 call for the image-fill map. Responses cache under `.xsheet/cache/figma/<fileKey>/<version>/`; the ledger counts before sending and refuses past the cap.
2. `xsheet import figma <cached json> -o scene.json` runs `src/figma/*` (transforms with the AABB self-check, paints, strokes, text, effects, masks, image crops, precomp and group policy, naming, labels, fonts) and writes `scene.json`, `assets/`, `scene.report.md`.
3. `xsheet render scene.json --every 10` produces a contact sheet; `--compare figma.png` (from MCP `download_assets`, or `GET /v1/images` if budget allows) gives a diff score.
4. `xsheet build ae scene.json -o out/onboarding/` writes `build.jsx`, `data/onboarding.data.jsx`, `presets/*.ffx`, `assets/`, `export.jsx`, `evidence.jsx`, `README.txt`. `xsheet verify out/onboarding/` runs the ES3 gate and the fake AE model.
5. The human runs `build.jsx` from File > Scripts (or Claude runs `xsheet ae run` on the dev Mac): progress palette, one undo group per comp, `onboarding.aep` saved beside the script, a closing alert with layer count, substituted fonts and warnings. `xsheet ae evidence` collects the tree dump and frames.

### 5.2 Claude animates in code to After Effects

1. `xsheet ls scene.json` for names and ids.
2. Write `motion/onboarding.ts`; `xsheet motion` evaluates it in-process (Claude's own code), resolves selectors, converts eases, bakes what must be baked, and writes `scene.anim.json` plus a motion report (baked tracks, rounded times, isolated groups).
3. `xsheet render --all --gif` and `xsheet preview`; read `fidelity.md`.
4. `xsheet build ae scene.anim.json`: the runtime creates keyframes in the verified order (`setValuesAtTimes`, interpolation types, clear auto flags, temporal eases, spatial tangents, roving off, re-assert types, read `keyTime` back against `frame / fps`). Real keyframes, real eases, holds, dimension separation only when per-dimension eases demand it.
5. Evidence as above; on the dev Mac `xsheet render --compare evidence/<id>/frames` diffs AE frames against the preview.

### 5.3 Figma assets, Claude motion, AE, and back

Steps 5.1 then 5.2, then the animator edits in AE (retimes, adds layers, renames, precomposes) and runs `export.jsx` (shipped in the build folder; `xsheet ae export` on the dev Mac), which writes `scene.ae.json`: same schema, `aeEase` raw data on keys, ids from comment tokens, `ae:<layer.id>` for new layers, comp paths for precomposed layers. `xsheet merge --base .xsheet/builds/<buildId>/scene.json --ours scene.anim.json --theirs scene.ae.json -o scene.merged.json` applies the rules in 6.13, and `xsheet build ae scene.merged.json --update` emits a script that finds layers by token, changes static values in place, adds new layers, flags removed ones and never deletes. Claude continues from `scene.merged.json`.

## 6. Hard problems: decisions

### 6.1 Gradients

Generate every gradient `.ffx` offline in Node, per fill or stroke, with the `tdsp` path tailored to the real structure (`tdix` = property index minus one of the group and of the G-Fill or G-Stroke, `tdmn` = the real matchName), using the CC 2014 head, beso and tdb4 constants AEUX shipped for six years, which `tools/gen_ffx.py` reproduces byte-for-byte from `template_grad2.ffx` (verified); `src/ae/ffx.ts` is a direct port with a byte-equality test. Figma stops map to AE's two lists, Color `[pos, 0.5, r, g, b, 1.0]` and Alpha `[pos, 0.5, a]`; paint opacity goes to `ADBE Vector Fill Opacity`. The runtime's apply sequence is fixed: open the comp in the viewer, `app.activeViewer.setActive()`, deselect everything, set Type, Start, End and Opacity with `setValue`, select only the target group, `layer.applyPreset(file)`, deselect; `comp.numLayers` growing means nothing was selected and the layer rolls back with a diagnostic. The script never writes the `.ffx`, so the write-files preference is irrelevant.

Fallbacks: angular and diamond gradients rasterize (Figma `GET /v1/images` when budget allows, else `@resvg/resvg-js` over the SVG export) as footage matted by the shape, and the report names them. Animated gradient colors are out of scope in v1: Claude may animate Start, End, Highlight and Opacity or crossfade two groups; `fill(n).colors.keys(...)` is rejected with that explanation.

Rests on: `likely` that AE writes the preset into the selected group regardless of index, `likely` that 26.5 loads CC 2014 bytes. Probe `probes/gradient-matrix.jsx`: build Group 1 and Group 2 with `[Path, Stroke, G-Fill]`, `[Path, G-Fill]`, `[Path, G-Stroke]`, apply generated 2-stop and 7-stop files with correct and deliberately wrong `tdix`, save, and parse the `.aep` for `ADBE Vector Grad Colors` followed by `<prop.map` to see which slot took the stops.

### 6.2 Inside and outside strokes

Use Figma's own model (verified from Figma's docs): the `fillGeometry` path stroked at twice the weight and clipped by the fill. `strokeGeometry` is never an alignment region (verified: centered outline at nominal weight). INSIDE: a same-layer mask (`ADBE Mask Atom`, mode ADD, path = fillGeometry) with the stroke at 2x; the mask also clips the fill, a no-op since they coincide, and effects render after masks so drop shadows survive. OUTSIDE with an opaque normal-blend fill: the fill is listed above the 2x stroke, covering the inner half. OUTSIDE otherwise: a `» name (outer stroke)` helper holding only the 2x stroke under an inverted mask, parented to the node. CENTER: a plain stroke. Caps, joins, miter limit `1/sin(angle/2)` and dashes map 1:1; dash offset = half the first dash to match Figma's half-dash start (`likely`). The group transform is identity and the path is in layer space, so the mask path equals the fill path exactly. In Lottie these are `masksProperties` mode `a` with `inv`, implemented by lottie-web and Skottie (verified). Offset Paths and Merge Paths are not used (Merge cannot clip a rendered stroke; Offset is approximate and direction-dependent). Probe `probes/strokes.jsx`: rectangle, open and dashed paths, INSIDE and OUTSIDE, frames diffed against Figma's PNG export.

### 6.3 Text placement and fonts

Figma side (verified by 35 live measurements): `L = roundHalfUp(lineHeightPx)` with AUTO from hhea, half-leading model, first baseline `= boxTop + roundHalfUp(blockTop + (L - (asc + desc)) / 2 + asc)`, paragraph spacing after `\n` only. `src/figma/text.ts` computes every baseline from the resolved font with fontkit and cross-checks the predicted ink top against `absoluteRenderBounds` within 0.1 px, falling back to render bounds plus glyph boxes otherwise.

AE side, the universal recipe needing no AE metric: `addText` or `addBoxText([w, h], text)`, set `td.text` first, then document attributes with `autoLeading = false` and `leading = L`, then runs, one `setValue`, re-read `prop.value`, solve `position = target - (baselineLocs[0..1] - anchor)`; the anchor then moves to the box or ink center and position is re-solved. On 24.6+ `boxFirstBaselineAlignmentMinimum` is tried first and the solve verifies. Underline and strikethrough become a companion shape sized from `baselineLocs`; gradient and image text fills become a text matte; truncation and lists are reported.

Fonts: a three-stage resolver (`src/fonts/`) indexes user-readable font folders and the Adobe Fonts cache on both platforms, parses name, OS/2, hhea and fvar with fontkit, and matches the TypeStyle by PostScript name, then family and subfamily, normalized synonyms, weight class and italic, then variable-font instances with TN5902 candidates; `xsheet fonts doctor` prints the result per style. The runtime resolves with `getFontsByPostScriptName`, then family and style, then `postScriptNameForDesignVector`, assigns `textDocument.fontObject` (never the string setter, which substitutes silently), and asserts `app.fonts.missingOrSubstitutedFonts` is empty. Previews use `chars[]` glyph outlines from the resolved file so every backend draws the same shapes.

Rests on: `likely` point-text origin and `boxTextPos` semantics, `unverified` guide sentence about leading. Probe: `research/followup-3/tools/ae_text_metrics_probe.jsx` runs unchanged on 26.5; results committed under `probes/results/`.

### 6.4 Transform decomposition

Verified: REST `relativeTransform` chains through every ancestor including GROUP and BOOLEAN_OPERATION; Plugin API and MCP matrices chain only through FRAME, COMPONENT, INSTANCE and CANVAS. The source records `transformSpace` and the importer branches on it. Decomposition: `det > 0`: rotation `atan2(m10, m00)`, scale `[100, 100]`; `det < 0`: choose between scale `[-100, 100]` with `atan2(-m10, -m00)` and `[100, -100]` with `atan2(m10, m00)` by smaller absolute rotation. The REST `rotation` scalar is never used. Skew and non-unit axes bake into vertices. Every import recomputes `absoluteBoundingBox` from the chain and `size`, warns above 0.05 px and fails above 0.5. AEUX's asin heuristic is not ported.

### 6.5 Group opacity

Figma group opacity never lands on `ADBE Vector Group Opacity` or a guide layer. One child: push the opacity onto the child. Several children: precomp with CT off and opacity on the precomp layer. This is correct whether AE's shape-group opacity is atomic or per paint (`likely` per paint, untested). Probe `probes/group-opacity.jsx`: two overlapping fills in a 50% group, frame saved; if atomic, the `+` combine path can use group opacity instead of a precomp.

### 6.6 Masks and mattes

Shared matte with `setTrackMatte` on AE 23+ (verified), matte directly above the first masked sibling so legacy readers and the Lottie export (`td` on the matte, `tt` and `tp` on each masked layer) agree; below 23 the matte duplicates per sibling as in AEUX. A masked set precomps only when the mask has its own effects or opacity below 100, or when a masked sibling is a container. Shared mattes are marked `uncertain on Skottie` in the fidelity report; `fixtures/features/shared-matte.json` is rendered by every backend in CI and compared with lottie-web.

### 6.7 Clipping and Collapse Transformations

A clipping frame precomps with CT off only when children spill past its bounds (0.5 px tolerance); otherwise it is a group handle and nothing is lost. The importer never turns CT on. PASS_THROUGH on a clipping frame cannot be honored with the clip; the clip wins and the report says so. Each precomp gets a one-line reason in the report so the animator can toggle CT knowingly.

### 6.8 Image crop modes

On RECTANGLE nodes with a single IMAGE paint, keep the bitmap: FILL = cover, centered; FIT = contain, centered; STRETCH = `imageTransform` decomposed into scale, rotation and position; the (rounded) rectangle becomes a same-layer mask on the footage layer, so the animator can still slide the image inside its crop. TILE, paint `rotation`, `filters` and image paints on non-rectangles rasterize and are reported. The centering rule is `likely`; it is verified against the SVG export's `<pattern><use transform>` in a fixture test, not against AE.

### 6.9 Easing math, springs and baking

One pure module `src/motion/ease.ts`, with a hand-written ES3 twin in the runtime sharing the same test vectors, implements Bodymovin's `keyframeHelper.jsx` formulas and their inverse: `influenceOut = o.x * 100`, `influenceIn = (1 - i.x) * 100`, `speedOut = o.y * d / (o.x * dur)`, `speedIn = (1 - i.y) * d / ((1 - i.x) * dur)`, color deltas scaled by 255, spatial keys using the cubic path length with influence pre-clamped so y stays in [0, 1]. Handle x is clamped to [0.01, 0.99] for BEZIER keys; linear segments emit LINEAR; holds emit HOLD. Per-dimension position eases separate dimensions; spatial overshoot bakes. Springs use the closed-form damped oscillator (`stiffness`, `damping`, `mass`, initial velocity); Figma's presets are tabulated; Figma's custom `bounce` maps to a damping ratio, flagged `unverified` until a Figma Motion Lottie export of the same spring is diffed against it. Baked tracks are LINEAR keys per frame, zero spatial tangents, roving off, collinear keys dropped, provenance kept.

Rests on: `unverified` SHAPE and COLOR speed units and whether `setTemporalEaseAtKey` flips LINEAR keys to BEZIER. Probe `probes/ease-units.jsx`: Opacity, Position, Scale, Fill Color, Mask Path and Source Text keys with known eases; dump `keyInTemporalEase`, interpolation types and `keyTime` readbacks at 23.976, 29.97 and 30 fps.

### 6.10 ES3 payload size and build throughput

The payload is a JS object literal, not JSON text: `data/<comp>.data.jsx` holding `var XSHEET_DATA_<n> = { ... };`, one property per line, no line over 1000 characters (the 65k-character choke is `likely` and cheap to avoid), numbers rounded, reserved-word keys quoted, no trailing commas. `build.jsx` is the runtime followed by `#include` lines per data file resolved relative to `File($.fileName).parent`; `--single-file` concatenates everything. The runtime is iterative (explicit stacks), finishes each indexed-group child before adding the next sibling (addProperty invalidates references), and updates a ScriptUI palette every 10 layers. Each comp is one undo group; an exception removes the half-built comp and folder and rethrows with the layer path. The layer budget (section 2) and a predicted build time in the report guard throughput.

Rests on: `unverified` literal size limits and per-layer cost. Probe `probes/payload-size.jsx`: load 1, 5, 20 and 50 MB literals with and without line breaks; time 300 shape layers, 50 gradient presets and 50 text layers.

### 6.11 Preview fidelity and backend choice

`src/preview/render.ts` exposes `renderFrames(lottie, opts) -> AsyncIterable<{frame, png}>` with two shipped backends: `skottie` (`@napi-rs/canvas` `LottieAnimation`, prebuilt via npm optionalDependencies, no browser, system fonts plus embedded glyphs) as default because it works without admin or downloads, and `browser` (lottie-web 5.13.0 inlined into a page driven by `puppeteer-core` in the installed Chrome or Edge, found with `@puppeteer/browsers`, 5 s launch timeout, temp `--user-data-dir`) as the acceptance backend, being the Bodymovin reference. `canvaskit-wasm` is an optional third where the native binary is blocked. The backend name is stamped on every contact sheet. `src/preview/support-matrix.ts` is a hand-maintained per-backend table (merge paths, layer styles, background blur, inner shadow, `tp` and luma mattes, blend modes, text animators, expressions, group opacity) with evidence tags, seeded from the research and corrected by a CI job that renders `fixtures/features/*.json` on each backend and diffs against lottie-web. `fidelity.md` is computed from the scene's feature usage against that table plus the font table and baked-track list.

### 6.12 Figma rate limits and caching

Verified limits drive the rules: never call `GET /v1/files/:key` or `GET /v1/images` by default; one `nodes?geometry=paths` call per pull with every wanted frame comma-joined; version-gated through `/meta`; image-fill map cached 14 days, renders 30; responses cached by `{fileKey, version, ids, geometry}`. The ledger caps Tier 1 at 6 per month unless `--seat dev|full --plan pro|org|enterprise` is passed; Claude reads seat and plan from the MCP `whoami` tool (exempt from limits) and passes them on, since the CLI cannot call MCP. 429 headers persist as the detected tier; Tier 1 is never auto-retried. Fallbacks in order: MCP `get_metadata` plus `download_assets` SVG into `import svg`; manual UI SVG export with ids; manual PNG as a reference plate. `.fig` decoding is deferred. PAT scopes: `file_content:read`, `file_metadata:read`, `current_user:read`, with the 90-day expiry documented.

### 6.13 Round trip and human-edit preservation

Identity is the comment token; names are not identity. `export.jsx` walks the comp (layers, masks, effects, shape contents, text documents, keys with raw eases, spatial tangents, interpolation types, markers) and writes `scene.ae.json`. If the write-files preference is off, it shows the JSON in a ScriptUI field and `xsheet ae paste` reads the file the user saves; the CLI explains the preference is a per-user checkbox needing no admin. `xsheet merge` is a three-way merge against the build snapshot:

- Layers match by id. Human-added layers are kept with `ae:` ids. New Figma layers are added at the right stack position. Layers gone from Figma are kept, disabled, labeled Red, marked `removed in Figma`. Layers the human deleted stay deleted and are listed.
- Per property: changed only in AE wins; changed only in the import wins; changed in both: keyframes win if either side has keys, otherwise the import wins and a `conflict` marker carries both values.
- Human renames win (`figmaName` keeps the Figma name). Human precomposes and reparents win; the exporter records comp paths and the update build follows them.
- `build ae --update` indexes every layer by token across the project, sets static values only on properties without keyframes (AE refuses `setValue` on keyed properties, so those are reported, not touched), updates paths and text, adds new layers, removes nothing.

If a human clears a comment, the exporter falls back to `layer.id` (persistent since AE 22, verified) via the snapshot's recorded ids, then to name, with a `low confidence` flag.

### 6.14 Verification without and with live AE

The five levels are specified in section 10. The decision here: nothing in the emitter depends on a `likely` table (effect parameter indexes, command ids, blur multipliers, drop-shadow opacity scale) until `probes/results/<version>.json` exists for the target AE version; the emitter refuses otherwise unless `--assume-defaults` is passed. Rests on: `likely` that `app.project.save` and `saveFrameToPng` work with the write preference off. Probe `probes/evidence.jsx` with the preference off.

### 6.15 Security of payload strings

Every string reaching a `.jsx` passes through `src/ae/literal.ts`, which emits a double-quoted ES3 literal with `"`, `\`, all control characters, U+2028, U+2029, every non-ASCII code point and the sequences `</`, `*/` and `<!--` escaped as `\uXXXX`; nothing is ever concatenated into code. Data files contain exactly one `var` assignment and no calls. Asset and preset names are `slug(name) + '-' + nodeIdSuffix` restricted to `[A-Za-z0-9_-]`, capped at 80 characters; the runtime resolves them only inside `File($.fileName).parent` and asserts the resolved parent equals the build folder. Expressions pass only with `--allow-expressions`, escaped the same way. The runtime never evaluates content strings. The fake AE model runs a hostile-name corpus (`"); alert(1); //`, `../../x`, U+2028 inside names, 40 KB names) in CI.

## 7. Repository layout

```
xsheet/
  package.json                 single package; "bin": { "xsheet": "bin/xsheet.js" }
  bin/xsheet.js                loads dist/xsheet.cjs
  dist/xsheet.cjs              committed esbuild bundle of src/ so a work machine needs no npm install
  dist/ae/                     committed copies of ae/*.jsx that the emitter inlines at build time
  ae/runtime.jsx               hand-written ES3 builder: project, comps, shapes, text, footage, keys, presets, update mode
  ae/export.jsx                hand-written ES3 walker that writes scene.ae.json (or shows it for copy-paste)
  ae/evidence.jsx              save project, saveFrameToPng, tree dump
  ae/lib/es3-shim.jsx          trimmed indexOf/map/forEach/keys/trim polyfills (MIT, from extendscript-es5-shim)
  ae/lib/json2.jsx             stringify only, for export (public domain)
  ae/tsconfig.json             noEmit, noLib, types-for-adobe 24.0 reference: editor checking of the .jsx sources
  src/cli/                     arg parsing and one file per command
  src/scene/                   schema.ts (zod 4, inferred types), ids.ts, select.ts (selector grammar), diff.ts, merge.ts, ls.ts
  src/figma/                   rest.ts (ledger, cache, 429), to-scene.ts, transform.ts, paints.ts, strokes.ts, text.ts, images.ts, effects.ts, policy.ts, naming.ts
  src/svg/                     @xmldom parse, Figma dialect recognizer, to-scene.ts
  src/lottie/                  to-lottie.ts (Bodymovin 5.12.2 dialect), from-lottie.ts, glyphs.ts (chars[] via fontkit)
  src/motion/                  api.ts (authoring API), ease.ts (shared math), spring.ts, stagger.ts, bake.ts, time.ts
  src/fonts/                   index.ts (folder scan and table parse), match.ts, metrics.ts, doctor.ts
  src/ae/                      emit.ts (scene to build.jsx and data/*.jsx), literal.ts, ffx.ts, matchnames.ts, update-plan.ts, version-gates.ts
  src/preview/                 render.ts (backend interface), skottie.ts, browser.ts, canvaskit.ts, contact.ts, gif.ts, html.ts, fidelity.ts, support-matrix.ts
  src/verify/                  ae-fake/ (the fake object model), es3-gate.ts, pixeldiff.ts, evidence.ts
  src/ae-live/                 run.ts (osascript JXA / afterfx -r), probe.ts
  vendor/lottie.min.js         lottie-web 5.13.0 (MIT), inlined into previews
  vendor/NOTICE                AEUX Apache-2.0 notice for the .ffx constants; Bodymovin MIT for the ease formulas
  probes/*.jsx                 gradient-matrix, strokes, group-opacity, ease-units, payload-size, evidence, blur, cmdids, text-metrics
  probes/results/              committed JSON per AE version; read by the emitter to freeze tables
  fixtures/figma/              REST responses (8 public fixtures plus CJPPf3LE3pSL703NxzaEV0 once a token exists)
  fixtures/svg/ lottie/ fonts/ (OFL) features/ (per-feature Lottie files for the support matrix) hostile-names.json
  test/                        vitest suites mirroring src/
  schema/scene.schema.json     generated by `xsheet schema`
  docs/                        conventions.md (section 2 as a checklist), motion-api.md, round-trip.md, corporate-setup.md, probes.md
  CLAUDE.md                    the loop in section 3, the commands, the rules (no em dashes, budget flags, probe-before-trust)
  README.md
```

## 8. CLI

- `xsheet pull figma <url|fileKey> --node <id>[,<id>] [--version <id>] [--seat view|collab|dev|full] [--plan starter|pro|org|enterprise] [--token-env FIGMA_TOKEN]`: reads `/meta`, then nodes and image fills if the version changed; writes the cache and prints the remaining Tier 1 budget.
- `xsheet import figma <nodes.json|url> -o scene.json [--fps 30] [--duration 5s] [--scale 1] [--precomp <sel>...] [--combine <sel>...] [--split <sel>...] [--rasterize <sel>...] [--outline-missing]`: writes `scene.json`, `assets/`, `scene.report.md`.
- `xsheet import svg <file.svg> -o scene.json`; `xsheet import lottie <file.json> -o scene.json`.
- `xsheet import figma-motion <motion.json> --scene scene.json -o scene.anim.json`: maps MCP `get_motion_context` keyframe bindings (or `use_figma` track dumps) onto layers by node id.
- `xsheet ls scene.json [--json]`; `xsheet fonts index [--rebuild]`; `xsheet fonts doctor scene.json`.
- `xsheet motion <file.ts|.js> --scene scene.json -o scene.anim.json [--bake-smooth]`.
- `xsheet render <scene> [--frames 0,15,30 | --every N | --all] [--backend auto|skottie|browser|canvaskit] [--scale 1] [--gif] [--mp4] [--compare <png|dir>] --out preview/`: frames, `contact.png`, `anim.gif`, `manifest.json`, `fidelity.md`, diffs.
- `xsheet preview <scene> [--port 4321] [--write-only]`: writes and serves `preview.html`.
- `xsheet build ae <scene> -o out/<name>/ [--single-file] [--update] [--ae-version 26.5] [--allow-expressions] [--assume-defaults]`: writes `build.jsx`, `data/`, `presets/`, `assets/`, `export.jsx`, `evidence.jsx`, `README.txt`, and the snapshot under `.xsheet/builds/<buildId>/`.
- `xsheet verify out/<name>/ [--es3] [--fake] [--all]`: runs the gates; prints the fake model's tree diff.
- `xsheet ae run <jsx>`; `xsheet ae export --comp <name> -o scene.ae.json`; `xsheet ae paste -o scene.ae.json`; `xsheet ae evidence out/<name>/ --frames 0,30,60`; `xsheet ae probe all|<name>`.
- `xsheet merge --base <snapshot> --ours <scene> --theirs <scene.ae.json> -o scene.merged.json [--report merge.md]`; `xsheet diff a.json b.json`.
- `xsheet doctor`: Node, Chrome or Edge, AE path, write-preference status from the last evidence run, font index age, token presence, ledger state. `xsheet schema`: emits `schema/scene.schema.json`.

## 9. Dependencies

Runtime, bundled into `dist/xsheet.cjs` (versions from the research as of 2026-10-27; items marked `pin at scaffold` were not surveyed): `zod` 4.1.x (pin at scaffold) for the schema and types; `svg-pathdata@9.0.0` for path normalization (`toAbs`, `normalizeHVZ`, `normalizeST`, `qtToC`, `aToC`); `@xmldom/xmldom@0.9.12` for SVG DOM; `transformation-matrix@3.1.0` for SVG CTMs (the REST 2x3 math is hand-written); `fontkit@2.0.4` for font tables, variable instances, glyph outlines and advances; `pngjs@7.0.0` for PNG I/O and fallback contact sheets (tiles plus a built-in bitmap digit font); `pixelmatch@7.1.0` for frame diffs; `gifenc@1.0.3` for GIF; `acorn@8.19.0` for the ES3 gate inside `xsheet verify`.

Optional (`optionalDependencies`, probed at runtime, never required): `@napi-rs/canvas@1.0.13` (Skottie frames, labeled contact sheets), `canvaskit-wasm@0.42.0` (pure WASM fallback), `puppeteer-core` 24.x (pin at scaffold) with `@puppeteer/browsers` for the browser backend, `@resvg/resvg-js@2.6.2` for Figma SVG reference renders. MP4 uses a system `ffmpeg` when present; nothing GPL ships.

Dev only: `typescript@7.0.2` (type checking; never the emitter), `types-for-adobe@7.2.6` (AfterEffects 24.0 and 26.0 typings for `ae/` and the fake model's skeleton), `esbuild` 0.25.x (pin at scaffold; bundles `src/` to `dist/xsheet.cjs`), `eslint@10.13.0` with `eslint-plugin-es-x@10.1.0` (`restrict-to-es3`), `vitest` (pin at scaffold).

Vendored with attribution: `lottie-web@5.13.0` `lottie.min.js` (MIT); `json2.js` stringify (public domain); a trimmed `extendscript-es5-shim` subset (MIT); AEUX's RIFX constants (Apache-2.0, NOTICE kept); Bodymovin's ease formulas (MIT) reimplemented. python-lottie and Glaxnimate are reference-only (AGPL, GPL). The ES3 runtime is hand-written, so Babel is not in the toolchain.

## 10. Verification strategy

Unit (vitest, every commit): transform decomposition on the committed REST fixtures (every node reconstructs `absoluteBoundingBox` within 0.05 px; the 144 rotation and flip cases); baselines on the 35 measured text nodes; ease round trips (Easy Ease, linear, the easings.net table, overshoot y) within 1e-3 against the Bodymovin formulas; spring sampling against a reference integrator; `.ffx` generation reproducing `template_grad2` byte for byte; path normalization on Figma SVG samples; font matching on the OFL fixtures including a variable font; the selector grammar; merge rules on synthetic three-way cases; `literal()` on the hostile corpus.

ES3 gate: `ae/*.jsx`, `dist/ae/`, and every emitted `build.jsx` and `data/*.jsx` in the fixtures pass `acorn` ecmaVersion 3 with `allowReserved: 'never'` and ESLint `restrict-to-es3`, AE globals allowlisted.

Fake AE (every commit): `src/verify/ae-fake/` executes the emitted script in `node:vm` with `#include` resolved. It implements `app`, `Project`, `CompItem`, `Layer`, `PropertyGroup`, `Property`, `Shape`, `TextDocument`, `KeyframeEase`, `File` and `Folder` far enough to run the runtime end to end, and enforces reference invalidation after `addProperty` on indexed groups, selection semantics for `applyPreset` and `executeCommand`, a matchName table generated from the docs clone with value types and arity, version gating by simulated `app.version` (24.0, 24.6, 26.5), no global `JSON` and no array extras beyond the shim. The resulting tree must equal the scene (names, order, labels, comments, parents, mattes, key counts, interpolation types, eases).

Visual (every commit on Skottie; nightly on the browser backend): feature fixtures rendered per backend and diffed; Figma fixtures rendered from the scene and diffed with `pixelmatch` against resvg of the Figma SVG export, thresholds per fixture.

Live AE (on demand on the dev Mac; once per AE version elsewhere): `xsheet ae run` launches through `osascript` JXA `doscriptfile` (macOS) or `afterfx.exe -r` with AE open (Windows). `xsheet ae evidence` runs `evidence.jsx` (8 bpc, `app.project.save(File)`, `comp.saveFrameToPng` for requested frames, a tree dump through the exporter's walker) into `evidence/<buildId>/`, and `xsheet render --compare` diffs AE frames against preview frames. `xsheet ae probe all` runs the named probes and commits `probes/results/<version>.json`; CLAUDE.md requires that once per AE version before trusting gradient, text, ease or blur tables.

## 11. Phasing

Phase 0, foundations: scene schema, `literal.ts`, `ls`, the ES3 runtime skeleton (project, folders, comps, shape layers with path, rect, ellipse, fill, stroke, transform, labels, comments, markers, BG), `emit.ts`, the ES3 gate, the fake AE model, `xsheet ae run`, `evidence.jsx`, the probe set, and a first live run on 26.5 to freeze tables. Deliverable: a hand-written scene becomes a correct, orderly AE project; probe results committed.

Phase 1, workflow 1: Figma REST with ledger and cache, the importer (transforms, paints, gradient presets, strokes with alignment, masks, clipping policy, image crops, effects), fonts index and doctor, text with the baseline solve, Lottie export, Skottie render, contact sheets, fidelity report, `preview.html`. Deliverable: the research fixture file imports end to end and matches Figma's PNG within threshold.

Phase 2, workflow 2: the motion API, ease and spring modules, baking, staggers, cues, keyframe emission in the runtime, animation entries in the fidelity report, GIF output, the browser backend. Deliverable: a Claude-authored animation builds with real eases and holds, verified by the fake model and live evidence.

Phase 3, workflow 3: `export.jsx`, `merge`, `build ae --update`, `import figma-motion`, `import lottie`. Deliverable: edit in AE, export, merge, rebuild in place with keyframes intact.

Phase 4, breadth: `import svg` as the no-token path, the `canvaskit` backend, text animators beyond opacity, position and tracking, TILE and image filters, shared precomps per component, `.fig` decoding, a UXP emitter when AE 27 ships. Deferred from v1: animated gradient colors, py-aep, headless Bodymovin, aerender.

## 12. Risks

- Gradient presets depend on an undocumented binary format and selection semantics; if 26.5 rejects the CC 2014 bytes, a fresh preset is captured from AE and diffed with `walk_rifx.py`, and until then gradients rasterize with a loud report.
- Shape-group opacity, SHAPE and COLOR ease units, text origin details, blur multipliers and the drop-shadow opacity scale are `likely` or `unverified`; the design routes around the first (precomps) and freezes the rest from probes before relying on them.
- One careless pull can exhaust the monthly Tier 1 budget on view seats and Starter files; the ledger, version gating and the MCP SVG fallback exist for this.
- Missing fonts on work machines mean silent substitution in AE and wrong preview metrics; the resolver, `fonts doctor`, `fontObject` assignment and the post-build assertion make it loud, with `--outline-missing` as the escape hatch.
- Preview and AE can disagree on layer styles, background blur, merge paths and shared mattes; the fidelity report names each instance and the browser backend is the acceptance pass.
- Layer-count explosion from every-element-a-layer plus helpers; the budget, combine and precomp policies and the `+` and `*` prefixes contain it, and the report explains every collapse.
- Round-trip identity lives in a comment a human can clear; the exporter falls back to `layer.id` and name with a confidence flag, and the merge never deletes.
- The write-files preference may be off on locked machines; the build never needs it, export has a copy-paste fallback, and evidence relies on `app.project.save` and `saveFrameToPng` being exempt, which the evidence probe confirms.
- Corporate npm policy may block native optional dependencies; the committed bundle, `pngjs` contact sheets and the `canvaskit` WASM backend keep previews working with nothing native.
- AE version drift across machines (23 for `setTrackMatte`, 24.3 for `characterRange`, 24.6 for box text controls); every call is gated on `parseFloat(app.version)` and the build log records the version, so failures elsewhere are diagnosable from the evidence bundle.
