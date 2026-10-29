# Phase 1 preview integration (Figma to preview half of the exit)

Date: 2026-10-28. Scope: every captured MCP frame under `test/fixtures/figma/mcp/` run through the CLI (`AEB_DEV=1`):
`aeb import figma <dir> --source mcp`, `aeb validate`, `aeb fonts doctor`, `aeb render --frames 0 --compare` against
`test/fixtures/figma/screens/<frame>@1x.png` and `@2x.png`; every REST, SVG and Lottie fixture imported and validated;
`npm run check` and `npm run build` twice. After Effects was not launched. The new committed test
`test/figma/preview-integration.test.ts` repeats the frame checks on every run.

## Results per frame

Layer counts are over every comp. AABB is the lint cross-check of 3.5 (comp-space box against `absoluteBoundingBox`);
"node box" rows are shapes whose drawn geometry legitimately differs from Figma's box (baked star or arc, a stroke outline
baked as a fill, a LINE on its stroke centreline) and whose node box through the transform chain was checked instead
(`AABB_NODE_BOX`, info). Compare scores are the per-layer diff ratio inside each main-comp layer's rect (gate 0.02).

| Frame | Comps | Layers (precomp layers) | AABB checked / unchecked | Max AABB error | Compare 1x | Compare 2x |
|---|---:|---:|---:|---:|---|---|
| Root (1:2, research dump) | 1 | 18 (0) | 17 / 0 | below 0.0001 px | no reference PNG captured | no reference |
| UI Card (6:5) | 14 | 64 (13) | 38 (4 node box) / 17 | below 0.0001 px | 19 of 24 layers pass | 23 of 24 pass |
| Feature Grid (7:4) | 13 | 39 (12) | 23 (3 node box) / 4 | below 0.0001 px | 5 of 5 pass | 5 of 5 pass |
| Motion (9:4), last frame | 3 | 9 (2) | 1 / 6 | below 0.0001 px | 3 of 4 pass | 4 of 4 pass |

The global 16 px window gate fails on every frame (UI Card 121/28 at 1x, 216/56 at 2x; Feature Grid 85/28, 128/56;
Motion 103/28, 135/56). The worst windows are text glyph edges and, on the UI Card, the transparent rounded corners.

Unchecked AABB layers are point text (the static check cannot size point text), precomp layers whose planner-made
origin has no Figma box, and layers inside precomps whose comp carries no Figma box. Text placement was measured on the
renders instead: the ink centroid of every text layer lands within 0.2 px vertically of Figma's and within 0.9 px
horizontally. The horizontal spread is font width (below).

### Per-layer compare (UI Card)

| Layer | 1x | 2x | Cause of the difference |
|---|---:|---:|---|
| Header 6:14 (name, two-run subtitle) | 3.31% | 2.40% fail | `TEXT_RUNS_PREVIEW`: the subtitle's Regular gray run is drawn in the base Bold purple |
| Progress Header 6:51 (text) | 4.67% | 1.31% | text rasterization and font version (see below) |
| Badge New Rotated 15 6:9 (text) | 4.58% | 1.69% | same; letter spacing 6% on Inter 4.1 is 1 px wider than Figma's |
| Glass Chip 6:11 (text) | 3.77% | 0.52% | same, plus `IR_LOTTIE_UNSUPPORTED`: the background-blur adjustment layer has no Lottie form |
| Stats Bar 6:21 (six texts) | 2.25% | 1.55% | text rasterization and font version |
| Button Glow 6:56 | 1.22% | 1.10% | `CALIBRATION_DEFAULT` blurMultiplier 4 (see below) |
| Tile Bg Dashed 6:40 | 0.30% | 0.42% | `STROKE_DASH_APPROX` |
| Tile Bg Inner Shadow 6:43 | 0% | 0% | `BACKEND_CANNOT_SHOW` (layer style, partial on CanvasKit) |
| every other layer | 0 to 1.67% | 0 to 0.77% | |

The card's rounded corners hold Figma's drop shadow, which is not built (`FRAME_EFFECT_APPROX`: effects on a top-level
frame are outside its comp). The reference export covers the shadow margin (424 x 584 at 1x, the frame at 32, 20), so the
compare uses the export cropped to the frame. Feature Grid and Motion need no crop.

### Explained differences that have no report code

- **Font version.** This Mac has Inter 4.1 installed (byte-identical to fonts/vendor), and Figma lays out a slightly
  different Inter. The ink of "Every version, kept safe." at 12 px starts at the same offset (1.055 against 1.057 px) but
  is 137.51 px wide against Figma's 136.97 px. "72%" is 24.78 against 23.13 px. Feature Grid's tile body therefore wraps
  in the preview, and would wrap in AE: 139.5 px of advance in a 139 px box. This is now reported (`TEXT_REFLOW_RISK`
  warn, below).
- **Text rasterization.** Figma draws glyphs heavier, with different sub-pixel placement: Bold ink mass is about 10%
  higher. At 2x this stays inside the per-layer gate. At 1x small text fails it by 2 to 5%.
- **Blur size.** Figma's layer blur radius 14 measures as sigma about 5 px on the export. The IR's blurriness of 56
  (radius x the AEUX default multiplier 4) renders as sigma about 16.8 px on Skottie, which uses 0.3 x blurriness, the
  lottie-web convention. If AE matches that convention, the multiplier should be about 1.25, not 4. The import reports
  `CALIBRATION_DEFAULT`, and probe P10 has to measure it.
- **Motion.** Figma's export is the resting state. Frame 0 of the import is the animation start (card transparent and
  48 px lower, badge at 20%), so the Motion frame is compared at its last frame. The CLI's `--compare` always uses frame
  0, so the scratch compare and the committed test call `render.compare` directly. `get_motion_context` animation styles
  (the caption's Opacity style) are not in `node.animations`, so the caption is static (`MOTION_IMPORT_REJECTED`
  covers the one track that was read).

### Fonts doctor

On this Mac every Inter face resolves (`FONT_RESOLVED`, Inter 4.1 in `~/Library/Fonts`, installed by another session or
the user at 13:31). The task's premise that Inter is missing no longer holds here. The missing-font path was exercised
with `HOME` pointed at an empty folder, so the scan did not see `~/Library/Fonts`. The import reported
`FONT_SUBSTITUTED` for each of the four faces. `aeb fonts doctor` reported `FONT_SUBSTITUTED` at warn with the fallback
named (it says to install Inter from `fonts/vendor/inter/Inter-*.ttf`, and the preview draws the vendored face). The
compare masked the 14 substituted text layers at their main-comp rects, and every UI Card layer then passed at 1x. The
committed test covers the nested masking with a forced substitution set.

## Fixes made (cross-module changes)

| Module | File | Defect found on the renders | Change |
|---|---|---|---|
| figma | `src/figma/paint.ts` | The UI Card banner gradient ran the wrong way: AE's isolines are perpendicular to End - Start, Figma's run along the width handle, and the two differ once normalized handles are scaled by a non-square size | New `linearEnd(h0, h1, h2)`: End is the foot of h1 on the normal to Figma's isolines; fills and strokes |
| figma | `src/figma/shape.ts` | Progress bars were 3 px low and 3 px long: Figma draws a LINE's stroke on the -y side whatever strokeAlign says, with ROUND and SQUARE caps inside the length (every LINE in the REST fixtures agrees) | The LINE path is the centreline of strokeGeometry, with x inset by half the weight for ROUND or SQUARE caps |
| figma | `src/figma/shape.ts`, `paint.ts` | The dash phase on the dashed tile was wrong: AE's parametric Rect starts at another corner, and Figma fits the pattern per segment with half dashes on the corners | A dashed rectangle or ellipse keeps Figma's fillGeometry path, the stroke gets Offset = dash / 2, and `STROKE_DASH_APPROX` (loss) is reported. 6:40 went from 3.89% to 0.30% |
| figma | `src/figma/motion.ts` | Motion card texts were visible at frame 0: the OPACITY track went onto the frame's paint group, and the planner then split it into the bg layer, away from the children | A container (role 'group') carries the OPACITY track on the layer, so it lands on the precomp. Leaves keep group opacity |
| figma | `src/figma/text.ts`, `deps.ts` | Feature Grid's tile body wrapped silently: `predictLines` was declared but never called | Box text compares the fontkit wrap prediction at the box width with Figma's line count; `TEXT_REFLOW_RISK` warn on a mismatch |
| figma | `src/figma/mcp.ts`, `deps.ts` | `aeb figma mcp` crashed inside dist/aeb.cjs (import.meta empty) | `SCRIPT_PATH` falls back to `__dirname`; `loadDeps` resolves nothing instead of throwing |
| cli | `src/cli/import.ts` | Importing a dump wrote `img/` into the dump folder (into the committed fixture) | MCP images decode into the IR's `<name>.assets/`; a dry run uses a temp folder it removes |
| cli | `src/cli/import.ts` | `predictLines` was not passed to importFigma | Passed with the other font functions |
| cli | `src/cli/render.ts` | A 2x reference failed `COMPARE_SIZE_MISMATCH` (section 8 says re-render) | `referenceMultiple` detects an integer multiple; render and `verify --against figma` re-render frame 0 at it, `scale` and `maxWindowDiff` follow; `compare-frame-0000@<k>x.png` is written |
| cli | `src/cli/render.ts` | `FONT_SUBSTITUTED` masks covered main-comp text only, and Figma text sits in precomps | Nested text rects are mapped through the precomp chain into the main comp |
| render | `src/render/backend.ts` | `--backend auto` picked the browser for every Figma scene (tp mattes, effects 20 to 35), where no box text drew at all | With the lottie module's measured fidelity table, auto picks the browser only when it has strictly fewer losses for the scene. The built-in table path is unchanged |
| lottie | `src/lottie/project.ts` | The button glow drew as a sharp plate: Skottie clamps a Repeat Edge Pixels blur to the shape's bounds, while AE gives shape layers comp-sized bounds | Shape and text layers project Repeat Edge Pixels off |
| ir | `src/ir/lint.ts` | `AABB_MISMATCH` errors on correct imports made validate fail (requests item 9 of phase1-requests-figma.md) | The box text height drops `boxSafetyPx`. Merge Paths combine the rects above them (SUBTRACT keeps the first, INTERSECT the overlap). A Figma shape layer whose geometry differs from the box is checked by its node box (2 x anchor) through the chain, `AABB_NODE_BOX` info. A curved outline inside a skewed or rotated box is info |
| docs | `docs/report-codes.md` | | Rows for `AABB_NODE_BOX` and `STROKE_DASH_APPROX`; the `TEXT_REFLOW_RISK` meaning now covers the wrap prediction |

Tests added: `src/figma/integration-fixes.test.ts` (5), `src/ir/lint-aabb.test.ts` (3), `test/figma/preview-integration.test.ts`
(5, end to end on the captured dumps at 2x), one projection test in `src/lottie/project.test.ts` (the blur control case:
with the checkbox on, Skottie leaves alpha 0 eight pixels below the rect) and one in `src/render/render.test.ts`
(auto with the measured table). Motion tests in `src/figma/motion.test.ts` now expect the container's OPACITY on the
layer.

## Other fixtures through the CLI

- REST, `aeb import figma <file> --source rest` then `aeb validate`: the eight nodes or file responses import with 0
  validate errors; the largest AABB error is 0.0007 px (waha3). `keifukumori_props.json` is a property catalogue, not
  a nodes response, and is refused with `MCP_DUMP_UNKNOWN` as intended. Before the lint fix, flutter_example_response
  failed on a skewed rounded rectangle (0.826 px). Its outline is inside the skewed box, now reported at info.
- SVG, `aeb import svg` then `aeb validate`: all 19 files under `test/fixtures/svg/figma/` import, with 0 errors.
- Lottie, `aeb import lottie test/fixtures/lottie/minimal.json` then `aeb validate`: 0 errors.

## Check and build

- `npm run check` passes: 772 tests, 771 pass, 0 fail, 1 skipped (`p02_gradients.aep` is not committed, as before).
- `npm run build` was run twice. The 13 outputs (dist/aeb.cjs, dist/runtime, runtime/dist, src/figma/extract.plugin.js)
  are byte-identical across the two runs. The build also rewrote runtime/dist from the current runtime/src.
- The rebuilt bundle runs `aeb figma mcp` (it crashed before), `import figma`, `validate` and `render --compare` at 2x.

## Requests and open items

- **Spec owner (section 8 and 12.7).** `--compare` compares frame 0 only, and a Figma Motion frame's export is the
  resting state. Add `--compare-frame n` (or `last`) to `aeb render` and `aeb verify`.
- **Spec owner.** Document the Figma LINE convention (stroke on the -y side, caps inside the length) and Figma's
  per-segment dash fitting in sections 10.6 and 10.11.
- **Calibration.** On the preview, blurMultiplier 4 is about three times too blurry under Skottie's 0.3 x blurriness
  sigma. P10 must measure AE's own conversion before the default changes (calibration.json was not edited).
- **Spec owner.** The global window gate (28 x scale) fails on every Figma frame because of text rasterization alone.
  Either recalibrate it on Figma exports (section 12.7 already flags it for R1), or mask text at the window gate the way
  substituted fonts are masked.
- **Font version.** Figma's Inter is not Inter 4.1: same left bearings, but advances differ by up to 1.6 px per short
  string. An option to vendor or pin Figma's Inter build would make text pixel-comparable. The new `TEXT_REFLOW_RISK`
  warn names the boxes where it changes the line count.
- **ir owner.** Box text widening (not done): AE's composer will wrap the Feature Grid body as the preview does. A
  sub-pixel box widening when the fontkit prediction overflows Figma's box by under 1 px would keep Figma's lines in AE.
  It needs a placement field so lint can subtract it, like `boxSafetyPx`.
- **Lint gaps.** Point text, and layers inside precomps whose comp carries no Figma box, stay `AABB_UNCHECKED`. The
  render-side text measurement covers them for now.
- **Browser backend.** On lottie-web the UI Card drew no box text at all (seen when auto picked the browser). Auto no
  longer picks it for Figma scenes, but `--backend browser` text needs a look by the render owner.

# Phase 1 After Effects integration (AE half of the exit)

Date: 2026-10-28, AE 26.5x89 on macOS 26.5.1, launched only through `node bin/aeb.js ae run <bundle> --timeout 900`,
one script at a time (7 launches, every one exit 0, no modal). Inter 4.1 is installed in `~/Library/Fonts` (not by this
step), so AE found every Inter face (`Inter-* (found)` in run.json, 0 substituted fonts); the fake AE, which does not
know Inter, reports `FONT_SUBSTITUTED` for every text layer with the PostScript name kept, which is the missing-font
path. Per frame: `aeb import figma test/fixtures/figma/mcp/<frame> --source mcp -o work/<frame>.aeir.json`, `aeb
validate`, `aeb render -o preview/<frame> --frames 0,59`, `aeb build ae -o handoff/<frame>-NN`, `node
scripts/es3-gate.mjs` on the bundle (0 problems every time), the fake AE (`runBundle` at 26.5x89, then
`compareExports(actual, expected.export.json)`: 0 diffs, 0 violations on every final bundle), `aeb ae run`, `aeb
evidence ingest --preview preview/<frame>`, `aeb verify --against ae <EVIDENCE>`, and a scratch compare of the AE frame
against the Figma 1x export (cropped to the frame for the UI Card, 32, 20) with the same per-layer rects.

## Results (final bundles)

| Frame | Bundle | Layers built / failed | needs-human | AE build ms (run.json) | Gradients (rifx vs IR) | AE vs preview (per layer) | AE vs Figma 1x (per layer) |
|---|---|---:|---:|---:|---|---|---|
| Root 1:2 | handoff/root-02 | 18 / 0 | 0 | 350 | none in the frame | 15 of 15, global 0, window 0 (pass) | no Figma reference PNG |
| UI Card 6:5 | handoff/ui-card-02 | 64 / 0 | 0 | 970 | 2 of 2 equal, worst 2e-8 | 20 of 24, global 0.0076, window 112 | 21 of 24, global 0.0075, window 121 |
| Feature Grid 7:4 | handoff/feature-grid-03 | 39 / 0 | 0 | 447 | none in the frame | 5 of 5, global 0.0076, window 62 | 5 of 5, global 0.0068, window 56 |

UI Card layers failing the 0.02 gate, AE vs Figma: Badge 6:9 5.20%, Progress Header 6:51 3.10%, Header 6:14 2.44% (AE vs
preview adds Glass Chip 6:11 2.19%, whose preview loses the background-blur adjustment layer, IR_LOTTIE_UNSUPPORTED).
All three are text layers whose ink lands where Figma's does: ink bounding boxes are identical to the pixel and ink
centroids are within 0.4 px (Name 0.06, subtitle 0.0 vertical, stat values 0.3 to 0.4 vertical, badge 0.3, progress
label 0.01). The ratios come from glyph rasterization at 1x (sub-pixel glyph placement and stem weight differ; AE's ink mass is 2 to 7% above
Figma's on the measured texts, Skottie's 10 to 19% below) and the font version (Figma's Inter is not Inter 4.1: "72%" is 1.6 px wider).
In AE the subtitle's two styled runs land (Bold purple "Product Designer", Regular gray "at Northwind"), unlike the
preview (TEXT_RUNS_PREVIEW). The global 16 px window gate fails on every text-bearing frame for the same reason, as the
preview half found. Masks and mattes (circle-masked avatar, the shared matte), INSIDE, OUTSIDE and per-side strokes, the
boolean subtract, star, arc, round-capped lines, the inner shadow (layer style through the 26.5 command ids), the 50%
group opacity precomp and the rotated badge all score 0.00 to 1.37% against Figma.

## Defects found on the live runs and fixed

| Run | Defect (measured in AE 26.5) | Fix |
|---|---|---|
| feature-grid-01 | 3 of 39 layers FAILED (the SVG icon strokes 7:8, 7:14, 7:21): `setValue` on ADBE Vector Stroke Miter Limit throws "the property or a parent property is hidden" once Line Join is Round or Bevel. The fake did not model it, so the fake run had said 39 / 0 | `runtime/src/builder/50-shape.jsx`: Miter Limit is written before Line Join in the Stroke, G-Stroke, Offset Paths and gradient-fallback tables (a new stroke starts at Miter, and the value survives the join change). Fake: new measured trap `miter-hidden-without-miter-join` in `test/fake-ae/model/props.ts` and `traps.json`, with a traps test; the -01 bundle now fails the same 3 layers in the fake. Goldens phase0-26.5.calls and timing-26.5.calls updated (only the order of those two setValue calls changed) |
| ui-card-01 | The button glow 6:56 (Figma layer blur 14) was a sharp-edged plate: with Repeat Edge Pixels on, AE 26.5 clamps a shape layer's Gaussian Blur to the shape's own bounds, exactly as Skottie does. The projection's assumption that AE gives shape layers comp-sized blur bounds was wrong | `src/figma/effects.ts` (and `src/svg/lower.ts` for SVG layer blurs): a layer blur sets `repeatEdge: false` (Figma's blur spreads past the node). The background-blur adjustment layer keeps it on. `src/lottie/project.ts` now projects the checkbox as the IR says, so the preview shows what AE shows; the projection test covers both states. 6:56 went from 3.39% to passing against Figma |
| feature-grid-01/02 | The tile body 7:23 wrapped onto two lines in AE ("Every version, kept / safe."), Figma has one: Inter 4.1 needs 139.5 px in Figma's 139 px box (TEXT_REFLOW_RISK warn from the preview half) | `src/figma/text.ts`: when the fontkit prediction breaks more lines than Figma laid out, the box is widened by the smallest 0.25 px step up to 2 px that restores Figma's line count, plus one step of headroom (0.75 px here), away from the justification side; `TextPlacement.predicted.boxWidenPx` (new optional field, `src/ir/types.ts`, schemas regenerated) records it and `src/ir/lint.ts` subtracts it from the box width, as it does `boxSafetyPx`. TEXT_REFLOW_RISK is now info with `data.widened`; warn stays for a gap over 2 px. feature-grid-03: 7:23 is one line in AE (run.json lines 1), every Feature Grid layer passes against Figma |
| bundled CLI | `node bin/aeb.js build ae` from dist/aeb.cjs reported PLAN_SKIPPED: buildAe's createRequire probe looks for src/plan beside the bundle | `src/cli/build.ts` passes `{ planIsolation, applyPlan }` from a static import of src/plan; the dev path output is unchanged (expected.export.json identical) |

Also reported, not fixed (new code `FRAME_CORNERS_UNCLIPPED`, loss, `src/figma/import.ts`, row in docs/report-codes.md):
a clipping top-level frame with rounded corners (the UI Card, radius 24, smoothing 0.6) becomes the main comp, which is
the frame's rectangle, so the banner gradient fills the card's square corners in AE and in the preview. Nested clipping
frames get the corner mask on their clip precomp layer (10.8); the main comp has no precomp layer to carry it. A fix
needs an importer or planner decision (a top Stencil Alpha layer, or a rounded track matte over the children) plus a
Lottie projection for it; the per-layer compare does not see it because the corner pixels sit outside every layer rect
but the banner's.

## Measured on this run (calibration requests; calibration.json not edited)

- **Layer blur.** On the 6:56 glow row below the button, AE's Gaussian Blur at blurriness 56 fits an edge sigma of 14.7 px
  (0.2625 x blurriness); Skottie's preview fits 15.5 px (0.3 x, the lottie-web rule), Figma's radius 14 fits 6.3 to 6.6 px.
  So `effects.blurMultiplier` should be about 6.45 / 14 / 0.2625 = 1.75 for AE, not the AEUX default 4 (still reported
  CALIBRATION_DEFAULT). The preview is about 6% blurrier than AE at the same blurriness.
- **Repeat Edge Pixels on shape layers** clamps the blur to the shape's content bounds (above). This also corrects the
  projection comment the preview half wrote.
- **Miter Limit is hidden** unless Line Join is Miter (above), on Stroke; Offset Paths is assumed the same and written in
  the same order, unmeasured.

## Evidence

handoff/root-01, root-02, ui-card-01, ui-card-02, feature-grid-01, feature-grid-02, feature-grid-03 (gitignored), each with
`EVIDENCE/frame-0.png`, `frame-59.png`, `run-01.aep`, `summary.md`, `compare.json` (against the preview), and
`verify-ae/` from `aeb verify --against ae`; ui-card-01, ui-card-02 and feature-grid-03 also hold `verify-figma/`
(`compare.json`, `diff.png`, `figma-ref.png`, crops). The scratch scripts used for the fake run, the Figma compare,
the ink centroids, the blur fit and the gradient check are not committed.

## Check and build

`npm run check` passes (774 tests, 773 pass, 0 fail, 1 skipped as before). `npm run build` was run twice; dist/aeb.cjs,
dist/runtime, runtime/dist and src/figma/extract.plugin.js are byte-identical across the runs.

# Phase 1 fix round 1

Date: 2026-10-28. Scope: the round 1 review findings (silent-wrong fidelity, spec conformance, correctness and tests,
locked-down machines and security). Spec requests the round raised are in `docs/dev-notes/phase1-requests-fix-round1.md`.
Report code rows were merged straight into `docs/report-codes.md` (malformed rows rewritten, merge notes stripped, and
`test/report-codes.test.ts` now checks the Level cells and scans `report(ctx, level, code)` calls).

## Scaffold changes (scripts/, build wiring only)

- `scripts/es3-gate.mjs`, `build-runtime.mjs`, `build-dist.mjs`, `build-extract.mjs`: the repo root comes from
  `fileURLToPath(import.meta.url)` (URL.pathname gave `D:\D:\...` on Windows, so the gate checked 0 files and passed).
  The gate exits 1 when the default `runtime/` target is missing or no `.jsx` was found; build-extract exits 1 when its
  entry is missing; its banner names `aeb figma mcp` (it said `aeb figma mcp-script`).
- `scripts/build-dist.mjs` copies `src/figma/extract.plugin.js` and the common Inter and Roboto weights (Regular, Italic,
  Medium, Bold, BoldItalic, Inter SemiBold, OFL texts, SOURCES.md) into `dist/`, so a copied `dist/` imports Figma frames.
  `fonts/vendor/` itself is still untracked in git and has to be committed with this change.

## What changed, by finding

- Text readback: `runtime/src/builder/60-text.jsx` warns `TEXT_REFLOW_RISK` when AE's `composedLineCount` differs from
  `place.predicted.lineCount`; `src/ae/evidence.ts` loads the build snapshot and reports `TEXT_REFLOW_RISK` at error and
  `TEXT_BASELINE_READBACK` (first baseline more than 0.5 px off Figma's) per text layer. A fake-AE test edits a prediction
  and checks both sides (`test/fake-ae/phase1-bundles.test.ts`).
- Compare: `render.compare` gains a per-leaf geometric check (ink bbox and ink-weighted centroid against the colour around
  the leaf, nested layers mapped through the precomp chain, text leaves masked out of shape leaves and gated apart:
  shapes 0.5 px centroid and 1 px edges, text 1 px and 2 px, plus one frame pixel), `COMPARE_GEOMETRY`. includeAA stays
  false: the geometric check is what catches 1 to 2 px shifts, reflow and blur size. Masks now cover substituted text,
  BACKEND_CANNOT_SHOW layers (the background-blur adjustment at its node's rect, collapsed text runs, partial layer
  styles), reference plates and `--ignore`; both images composite over the comp background (or `--reference-bg`). A
  render-bounds export is cropped from `meta.source.renderBounds` (`COMPARE_REFERENCE_CROPPED`), `--compare-frame n|last`
  picks the frame, and `aeb verify` takes `--backend` (the 2x re-render used to ignore it). Evidence ingest builds the
  same rects and masks from the build snapshot and gates the window at 28 x pixelScale.
- Preview line breaks: `render.fitBoxText` asks Skottie itself (the text drawn alone at a large leading, ink bands
  counted) and widens a box up to 2 px until it keeps the predicted lines; `TEXT_REFLOW_RISK` lists it in `fidelity.md`.
  Feature Grid 7:23 now keeps one line in the preview (it needed 0.75 px beyond the AE widening).
- Rounded clipping root: the importer adds a `▨ <frame> corners` matte and the planner makes it the shared track matte of
  every main-comp layer it clips (`FRAME_CORNERS_MATTE`; a layer with its own matte is `FRAME_CORNERS_UNCLIPPED`). The UI
  Card's square corners are gone in the preview and in AE (frame checked by eye on the live run).
- Lint: the node-box fallback applies only to geometry the importer marked baked (`origin.figma.geometryBaked`, with the
  stroke weight), and the geometry must lie inside the node box grown by the widest stroke; shapes are bounded by their
  transformed curves; point text is checked by its pivot and top edge (unless rotated); comps without a Figma box are
  anchored through their single holder precomp layer. Unchecked layers: UI Card 17 to 4, Feature Grid 4 to 0.
- Importer and planner: a failed plan writes `<name>.failed.aeir.json` only and `aeb build ae` refuses an unplanned
  Figma document (`BUILD_UNPLANNED`); the build-stage planner re-checks the refuse budget; `LAYER_BUDGET_WARN` with the
  predicted build time; `FIGMA_TOO_DEEP` past 512 levels; rotated text no longer reads its line count from axis-aligned
  render bounds; names suffixed by a collision are named again inside the comp they end up in; a per-side frame border
  helper is `» name border`; a shape with a shadow keeps its opacity on the layer; several drop shadows report
  `SHADOW_STACKED`; elliptical radial gradients use the SVD axes; a background-blur plate is grown by three sigmas and its
  note moved to the layer comment; a top-level frame's dropped opacity is a loss.
- `--fallback svg`: the extractor has an `svg` op (SVG_STRING with the 9.2 options), `aeb figma mcp --next --fallback
  svg` requests it for nodes of types the importer cannot build, normalize carries `scene.svgs`, and `aeb import figma
  --fallback svg` builds those nodes through importSvg as a group (`SVG_IMPORT_FALLBACK`). MCP only; REST reports
  FLAG_NOT_SUPPORTED.
- Motion: `AebMotion` is typed (open objects, every keyframe field optional in the dump), `FigmaMotionMap` lives in
  `src/ir/types.ts`, `docs/figma-motion-map.json` is the map importMotion reads and a test pins it to the code oracle.
- Contracts: `FigmaScene.nodes` is a loose `FigmaSceneNode` and every REST and MCP fixture's normalized scene validates
  against `src/figma/scene.schema.json`; image hashes are a pattern-checked `FigmaImageHash`; `shared.mergePathShapes` is
  ported (nested EVENODD parity, 2000 points, no crossings); combine keeps one group per member with its own fill rule,
  so it has no need of it, and src/svg has no sibling-collapse step to call it from.
- MCP: defaults are maxChars 40000 and imageMaxBytes 34000 under the measured ~48,000-byte reply cap; `aeb figma mcp
  --next` and `aeb figma ledger --dump` refuse with `MCP_CALL_BUDGET` (`--plan-info` names the seat).
- Network and machines: scheme-less `HTTPS_PROXY` values work, the proxy settings come from the passed env, a refused
  proxy value is `PROXY_CONFIG_INVALID`; a CONNECT answered 407 is classified by one raw CONNECT (tested against a local
  407 NTLM responder with the real undici fetch); TLS trust failures are `FIGMA_TLS_UNTRUSTED` with the export command;
  network commands re-run Node with `--use-system-ca` when it is supported; `aebHome()` puts the token, ledger, font index
  and launch lock in one folder; `aeb doctor --figma` reads the token file, the effective proxy and runs `/meta` with
  `--file`; the Windows registry read survives Constrained Language Mode (`AEB_NO_REGISTRY=1` skips it).
- Security: Lottie image paths must stay inside the Lottie's folder (copied into the IR's assets), `aeb build ae`
  refuses an asset outside the asset root (`ASSET_PATH_UNSAFE`); dump hashes and REST imageRefs become file names only
  through `safeChild` (`FIGMA_UNSAFE_NAME`); comp, footage and folder names in the evidence-channel form are neutralized
  (`CHANNEL_NAME_NEUTRALIZED`); the preview server answers only its own Host names; a static test keeps the extractor
  read-only and offline.
- Fonts: missing vendored faces no longer throw: built-in reference metrics and `FONT_FALLBACK_MISSING`; the
  FONT_SUBSTITUTED message names the vendored face the preview draws.

## Numbers after the round (preview against Figma, CLI `aeb render --compare` on the raw exports)

| Frame | Scale | Window | Layers failing (of) | Geometry failing (of leaves) |
|---|---:|---:|---|---|
| UI Card | 1x | 71 / 28 (was 121) | 6:51, 6:9, 6:21 text (24) | 6:56 glow (41) |
| UI Card | 2x | 130 / 56 (was 216) | none (24) | 6:56 glow (41) |
| Feature Grid | 1x | 85 / 28 | none (5) | none (27) |
| Feature Grid | 2x | 126 / 56 | none (5) | none (27) |

With every text leaf masked (grown by 2 px for the font build), the UI Card window at 2x is 101 / 56 with the glow and
26 / 56 without it: the remaining window failure is the uncalibrated layer blur (blurMultiplier 4), which the geometric
check also names; the corners no longer contribute. Feature Grid's window is 0 with text masked. The window gate is
therefore left as specified; the request file asks for a decision on masking text at the window gate.

## Live After Effects run (one script, AE 26.5x89)

`handoff/ui-card-03` (built with the corner matte, the grown background-blur plate and the readback check): fake AE 65
built, 0 failed, 0 violations, 0 export diffs; `aeb ae run` exit 0 in 1.8 s; `aeb evidence ingest --preview
preview/ui-card`: no error, no TEXT_REFLOW_RISK or TEXT_BASELINE_READBACK (every composed line count equals the
prediction), the per-layer compare against the preview now runs (24 layers, 41 leaves, 3 masks): 0 geometry failures,
layers 6:9 (7.86%) and 6:51 (4.33%) differ (1x text rasterization, AE against Skottie), window 111 / 28. The frame shows
the card's rounded top corners clipped. The glass chip's partly transparent interior pixels (alpha 250 to 254) remain:
1453 px against 1524 before the plate was grown, so the plate size is not their cause; it is open.

# Phase 1 fix round 2

Date: 2026-10-28. Scope: the round 2 review (silent-wrong fidelity, spec conformance, correctness and tests, locked-down
machines and security). Spec, calibration and probe requests are in `docs/dev-notes/phase1-requests-fix-round2.md`;
report-code rows were merged straight into `docs/report-codes.md`; the measured AE behaviours the code relies on are
committed in `docs/research/ae-26.5-phase1-measurements.md`.

## Scaffold change (scripts/, build wiring only)

- `scripts/es3-gate.mjs`: a file is exempt from the console, JSON and ES5-array guards only when a folder named `lib` sits
  below the gated target (the folder passed, or the file's own folder), never because an ancestor of the clone is named
  lib. src/build/ast-gate.ts `gateKind(file, root)` follows the same rule (the launcher passes the bundle folder).

## The compare, end to end

- Rects at the compared frame (shared.bounds `at`, which now samples animated parents too; nested layers through
  `layerMatrix` at that frame). Motion at `--compare-frame last`: the card rect is centred on y 133 and the badge is 44 x 44;
  the two real differences that now show are the body text 3 px wider in the preview (font version) and the card shadow
  centroid 0.5 px off (blur calibration).
- Reference plates are neither masked nor scored (a full-frame plate had masked every compare). Masks cover only the
  flagged layer's own pixels; warn-level BACKEND_CANNOT_SHOW is measured and not gated; unmeasured layers and leaves are
  pass null with a note, listed by COMPARE_UNCHECKED; a failed gate is COMPARE_FAILED (error), so render --compare,
  verify and evidence ingest exit 1. A sub-pixel ink-span gate catches symmetric grow and shrink.
- AE frames are unmatted from the comp background before the compare (measured M4). `aeb verify --against figma <png>
  --candidate <AE frame>` and `aeb evidence ingest --figma <png>` compare AE with Figma directly, with no preview masks.
- compare.json is one CompareResult per compare; compare-index.json lists them with relative paths. report.md starts with
  the five worst layers (COMPARE_SUMMARY); the render manifest records FONT_SUBSTITUTED, the backend's support cells and
  the contact sheet's fallback header (which now counts substituted IR text layers).
- The browser backend draws text again: chars[] follow their face's page family (src/render/assets.ts). The missing-font
  browser case is a real test, and docs/fidelity.json box-text browser is partial (measured).

## Results with the current tree

| Frame | Bundle | Fake AE 26.5 (built / failed / violations / export diffs) | Fake at 25.1, 24.6, 24.0 | Live AE 26.5 |
|---|---|---|---|---|
| Root 1:2 | handoff/root-03 | 18 / 0 / 0 / 0 | 18 built, 0 failed, 0 violations each | not run this round (one live script per round); handoff/root-02 predates fix round 1 |
| UI Card 6:5 | handoff/ui-card-04 | 65 / 0 / 0 / 0 | 65 built, 0 failed; 24.0 adds TEXT_RUNS_SKIPPED | run once: exit 0 in 1.9 s |
| Feature Grid 7:4 | handoff/feature-grid-04 | 40 / 0 / 0 / 0 | 40 built, 0 failed | not run this round; handoff/feature-grid-03 predates fix round 1 |

UI Card live run (handoff/ui-card-04), `aeb evidence ingest --figma test/fixtures/figma/screens/ui-card@1x.png`:

- AE against the preview (frames 0 and 59): 23 of 24 layers and 38 of 41 leaves checked (6:43 measured and ungated, the
  subtitle 6:20 mostly masked as a collapsed run, ■ BG covers the frame). Failing: window 111 / 28; layers 6:9 7.86%,
  6:51 4.33% (1x text rasterization, AE against Skottie) and 6:11 2.22% (the glass chip, now measured outside the blur
  plate's own pixels: the preview has no background blur); one leaf, the rotated badge's bg (ink height 1.3 px, AE and
  Skottie anti-alias the rotated rounded corners differently; it passes against Figma).
- AE against Figma (frame 0, no preview masks): 24 of 24 layers and 40 of 41 leaves checked. Failing: window 99 / 28;
  layers 6:9 5.20%, 6:51 3.10%, 6:14 2.44% (1x text); leaves 6:56 (the glow: blurMultiplier 4 is a default, edges 10 and
  16 px inside Figma's) and 6:20 (the two-run subtitle's ink centroid 1.35 px right: Inter 4.1 is wider than Figma's
  Inter). The inner shadow 6:43, the glass chip and the CT-on component precomps pass against Figma.
- EVIDENCE_ALPHA_HOLE: 1,453 pixels inside the card's opaque background at alpha 250 to 254, all under the glass chip
  6:11 (M5, open; probe requested).
- No TEXT_REFLOW_RISK or TEXT_BASELINE_READBACK error; run.json warnings now carry their documented levels.

The Phase 1 exit therefore stays partial: the window gate fails on 1x text everywhere (round 1 item 5), the glow waits on
P10, and Root and Feature Grid have current-tree fake runs only. Feature Grid's older live frame (handoff/feature-grid-03,
pre round 1) against Figma with the current IR: 5 of 5 layers and 26 of 27 leaves pass, window 56 / 28.

## Not done in this round

- The single-clip root (Stencil Alpha or a precomp with a layer mask) for the corner fringe: documented, requested.
- The glass chip alpha probe and the saveFrameToPng probe row: need an AE run of their own and the probes/ folder.
- calibration.json keys (aeBlurSigmaFactor, the blurMultiplier candidate): requested; the code reads the key when present.
- The component name from the REST `components` map when the component is outside the scene.
- fitBoxText counts no ink band for an empty paragraph.

# Phase 1 closeout: text gated on geometry (D1) and the frame's outer shadow (D4)

Date: 2026-10-28. Scope: decisions D1 and D4 of the spec owner in the compare and the importer. After Effects was not
launched: every AE number below comes from the existing evidence (handoff/ui-card-04, handoff/feature-grid-03) through
`aeb evidence ingest --figma` and `aeb verify --against figma --candidate`. "Before" is the tree at the start of this
step (fix round 2), "after" is this change; both ran the same IR for the preview rows (the corners work landing in
parallel does not touch these numbers: the per-layer compare cannot see the corner pixels).

## What changed

- `src/render/compare.ts`: each text leaf gets a D1 verdict before any pixel score (`CompareResult.text`, gates in
  `TEXT_GATES`): every ink-bbox edge within 1 comp px (2 frame px at 2x), the ink centroid within 0.75 comp px on each
  axis, and the same number of lines (ink bands: runs of rows whose strongest ink reaches 0.35 of the leaf's strongest,
  so faint anti-aliased rows between tight lines do not join them). A passing text leaf's ink in either image, grown by
  round(scale) frame pixels, leaves the scoring mask: the per-layer ratio, the global score and the window gate no longer
  see glyph rasterization. A failing text leaf keeps its pixels, fails the compare, and COMPARE_FAILED names it with the
  reason (`data.text`); COMPARE_GEOMETRY carries the detail; COMPARE_TEXT_GEOMETRY (info, new) counts the verdicts and
  the excluded pixels. `geometry[]` now holds shape leaves only. `--text-pixels` (render, verify, evidence ingest) keeps
  the passing text in the scores for inspecting rasterization; the verdicts are gated either way.
- The gated centroid is the ink footprint's (each column and row weighted by its strongest ink), not the ink mass's. The
  mass centroid is still reported (`massCentroid`). Reason, measured on UI Card 6:20 (Bold purple "Product Designer" beside
  Regular gray "at Northwind"): AE and Figma draw the same glyphs at the same places (identical run colours 109,74,255 and
  107,104,128; ink bbox within 1 px), but AE draws the Regular run about 6% heavier (399 against 376 ink pixels) and the
  Bold run about 1% heavier, so the mass centroid moves 1.345 px right with no glyph moved. The footprint centroid moves
  0.572 px. On synthetic glyphs, stems 0.2 px heavier in one run move the mass centroid 1.53 px and the footprint 0.40 px.
- `src/figma/import.ts`: a top-level frame's drop shadow is FRAME_EFFECT_OUTSIDE_COMP (info, new) once per frame, with
  the effect parameters and the padding it adds (absoluteRenderBounds against absoluteBoundingBox; UI Card: offset 0, 12,
  radius 32, colour 23, 18, 58 at 18%, padding 32, 20, 32, 44), and stays off the main comp (it never was built; the
  loss line that said so is gone). The frame's other effects (inner shadow, blurs) stay FRAME_EFFECT_APPROX (loss). The
  D4 crop already existed (referenceFit from `meta.source.renderBounds`, which the importer takes from the same two
  boxes); COMPARE_REFERENCE_CROPPED now names the cause.
- `src/ae/evidence.ts`: summary.md lists every text layer that did not pass on geometry, per compare, with the reason.
  `src/cli/render.ts` adds the text count to every one-line compare summary and to EVIDENCE_FRAME_COMPARED data.
- Tests: `src/render/compare-text.test.ts` (synthetic glyph runs: 0.5 px passes and leaves the scores, 2 px fails with
  the reason in COMPARE_FAILED, an extra line fails, a heavier run moves the mass but not the footprint, 1.2 frame px
  passes at 2x and fails at 1x, masked and empty text is unmeasured, the band count), `compare-gates.test.ts` and
  `test/figma/preview-integration.test.ts` read text from `CompareResult.text`.

## Before and after

| Compare | Before | After |
|---|---|---|
| AE vs Figma, UI Card (ui-card-04 frame 0, 1x) | FAIL: window 99/28; layers 6:9 5.20%, 6:51 3.10%, 6:14 2.44%; leaves 6:56 (glow), 6:20 (text, mass centroid 1.345 px) | FAIL: window 33/28 (the glow row, y 488); 0 failing layers; 14 of 14 text pass (worst footprint centroid 0.676 px on 6:30, worst bbox edge 1 px); leaf 6:56 (glow) |
| AE vs Figma, Feature Grid (feature-grid-03 frame 0, 1x) | FAIL: window 56/28, nothing else | pass: window 0/28, 8 of 8 text pass |
| AE vs preview, UI Card (ui-card-04 frames 0 and 59) | FAIL: window 111/28; layers 6:9 7.86%, 6:51 4.33%, 6:11 2.22%; leaf badge bg | FAIL: window 9/28; 0 failing layers; 13 of 13 measured text pass (6:20 masked: collapsed runs); leaf badge bg (cl:3AN66RMXJJ1WSKCENTPAZ840RH, AE and Skottie anti-alias the rotated corners differently, known) |
| AE vs preview, Feature Grid (feature-grid-03 frames 0 and 59) | FAIL: window 62/28 | pass: window 0/28, 8 of 8 text |
| Preview vs Figma, UI Card 1x | FAIL: window 71/28; layers 6:51 4.65%, 6:9 4.58%, 6:11 3.71%, 6:21 2.25%; leaf 6:56 | FAIL: window 56/28 (the stats bar, on 6:30); 0 failing layers; 11 of 14 text pass: 6:30 (footprint centroid 1.03 px) and 6:27 (0.92 px) fail, 6:20 masked; leaf 6:56 |
| Preview vs Figma, UI Card 2x | FAIL: window 130/56; leaf 6:56 | FAIL: window 101/56 (the glow); 12 of 14 text pass: 6:26 fails (right edge 1.5 px), 6:20 masked; leaf 6:56 |
| Preview vs Figma, Feature Grid 1x | FAIL: window 85/28 | FAIL: window 62/28 (tile 7:18, on 7:23); 6 of 8 text pass: 7:23 and 7:17 fail (right edge 2 px) |
| Preview vs Figma, Feature Grid 2x | FAIL: window 126/56 | FAIL: window 111/56 (on 7:23); 7 of 8 text pass: 7:23 fails (right edge 1.5 px) |

`aeb verify --against figma --candidate` with a fresh import of the current tree gives the same AE rows (UI Card window
33/28, 14 of 14 text; Feature Grid pass, 8 of 8 text). `aeb evidence ingest handoff/feature-grid-03 --figma` now exits 0
(its EVIDENCE_ALPHA_HOLE warn, 268 corner pixels at alpha 0 in a bundle built before the corner work, is unchanged).

So the After Effects text passes on geometry everywhere, and what remains against Figma is the glow (6:56, blur
calibration, P10), the corners (the parallel corners change; not visible to the per-layer compare) and the glass chip
alpha (EVIDENCE_ALPHA_HOLE, 1,453 px, M5). The text that still fails is on the preview only, and only on its right ink
edge or its centroid along x: Skottie lays Inter 4.1 out wider than Figma (the font version difference of the preview
notes, "72%" 1.6 px wider); After Effects lays the same strings out within 1 px of Figma. These are real preview
differences and the gate reports them.

## Open

- Once a text leaf passes its geometry its pixels are no longer scored, so a text drawn in the wrong colour with the
  right geometry would pass (the ink is measured against the colour around the leaf, so a missing or invisible text still
  fails). D1 names no colour condition; a colour check on the ink (for example the ink-weighted mean colour) would need a
  spec decision.
- The footprint centroid (rather than the ink-mass centroid) is this step's reading of "ink centroid" in D1, for the
  reason measured above; section 12.7 should say which.
- `npm run build` was not run in this step: other changes are in flight in the shared tree (src/plan, src/lottie) and a
  build would bake them into dist/. dist/aeb.cjs is stale against src/ until the next build.
