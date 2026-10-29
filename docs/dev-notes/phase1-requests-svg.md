# Phase 1 requests from the svg module (src/svg)

No new npm dependencies: the module uses @xmldom/xmldom 0.9.12, svg-pathdata 9.0.0 and transformation-matrix 3.1.0
(installed), plus src/ir, src/shared, src/fonts, src/plan and src/calibration.ts.

## For the wiring step

1. **Report codes.** Merge `docs/dev-notes/phase1-codes-svg.md` into `docs/report-codes.md`: 24 new `SVG_*` and
   `BACKGROUND_BLUR_ADJUSTMENT` rows, and stage `svg` (plus the filled Level, Meaning and What to do) on twelve existing
   rows (`EMPTY_NODE_SKIPPED`, `HIDDEN_NODE`, `SKEW_BAKED`, `GROUP_OPACITY_INLINE`, `GROUP_OPACITY_PRECOMP`,
   `ISOLATION_PRECOMP`, `MATTE_PRECOMP`, `FRAME_EFFECT_APPROX`, `CALIBRATION_DEFAULT`, `FONT_SUBSTITUTED`,
   `TEXT_ASTRAL_REPLACED`, `TEXT_LINE_SEPARATOR_REPLACED`). `ISOLATION_PRECOMP` is also the planner's code; its row
   should list both stages.
2. **CLI `aeb import svg <file.svg> -o <ir>`** (`src/cli/handlers.ts` still maps it to `missing(...)`): read the file as
   UTF-8, call `importSvg(text, { ...SVG_DEFAULTS, file, assetDir: <ir dir>/<name>.assets, pixelScale: --scale,
   fps: --fps, durationFrames: --duration, reference: --reference, rasters: --rasters })` from `src/svg/index.ts`,
   write the IR and `report.json` / `report.md` from `doc.report` (stages `svg` and `plan`). `SvgImportError` carries
   `code` (`SVG_PARSE_ERROR`, `SVG_NOT_SVG`, `SVG_TOO_LARGE`, `SVG_TOO_COMPLEX`) and `report` (every item gathered
   before the refusal) for the error report. `importSvgDetailed` returns the decoded images as a path to bytes map
   instead of writing them, if the CLI prefers to write files itself. Two flags the import honors but the command
   table lacks: `--force` (the layer refuse budget, through the planner) and `--flatten-plain-groups` (no guide
   handles for plain named groups); add them to `aeb import svg` in `src/cli/commands.ts` and docs/commands.md if
   wanted.
3. **NOTICE.** The penpot line should also name the SVG shadow filter recovery (the SourceAlpha chain split and the
   color-matrix indices of `extractShadows.ts` 6-134), ported in our own words over the DOM in `src/svg/filters.ts`.

## For the plan owner (src/plan)

4. **A bundle precomp drops the primary's track matte.** `precompose` (apply.ts, non-container branch) removes a
   member's matte whose source is outside the bundle (reported `MATTE_PRECOMP` warn) but never puts that matte on the
   new precomp layer (the container branch does copy `tgt.matte`). A leaf that is the consumer of a mask and gets an
   isolation precomp (opacity, effects or blend plus a non-matte helper) therefore ends up unmasked. Copy
   `tgt.matte` to `pl.matte` in the bundle branch too.
5. **Adjustment-layer helpers must not be isolated.** `planLeaves` precomposes a leaf whose bundle has non-matte
   helpers when the leaf fades, blends or carries effects. A background-blur plate (`role: 'bgblur'`, an adjustment
   layer, section 10.15) inside that precomp has nothing below it and blurs nothing. Exempt `role: 'bgblur'` helpers
   from `bundle().nonMatte` (they follow the primary through `parent` already). Until then the svg importer drops
   `helperOf` (keeps `parent`) on a plate whose node has effects, styles, a blend or layer opacity, and reports
   `BACKGROUND_BLUR_ADJUSTMENT` warn if a plate still ends at the bottom of a precomp. The Figma importer will meet
   the same case (a card with background blur and a drop shadow).
6. **One decision-id formula.** The svg importer records the decisions it materializes itself (`precomp`, `guide`,
   `matte`, `crop`, `stroke`) in `doc.plan` with `sha256(kind + target + JSON.stringify(params))`, the section 3.2
   wording; the planner uses `decisionId` (newline-separated, canonical JSON). Nothing breaks (the once-per-target
   kinds are matched by target), but exporting `decisionId` from `src/plan/index.ts` would let importers use the
   planner's formula. The reasons used are the planner's codes (`GROUP_GUIDE`, `MASK_MATTE`, `IMAGE_CROP`,
   `ISOLATION_PRECOMP`, `MATTE_PRECOMP`, `GROUP_OPACITY_PRECOMP`) plus `SVG_STROKE_ALIGN_RECOVERED`.
7. **What the planner sees from an SVG document.** No `origin.figma` anywhere (so no clips, mask sets, strokes or
   frame paints are planned from Figma fields); `▽` guide handles (`role: 'group'`, `ae.guide`) whose children are
   parented and already have a recorded `guide` decision; precomp layers with `ae.collapse = false`; crop mattes with
   `crop.matteLayer` set; mattes as `role: 'matte'`, with `helperOf` only when they serve one layer. On the 19 dialect
   fixtures the planner adds only `helperBundle` decisions (and one isolation precomp before item 5's workaround).

## For the ir owner (src/ir/types.ts)

8. **Footage placement convention.** The svg importer writes a footage layer's transform in After Effects' own terms
   (layer space = image pixels: anchor at the image center, scale = image px to comp px, rotation and flip), which is
   what `runtime/src/builder/70-footage.jsx` writes as given, and sets `crop.placement` to the identity, so
   `shared.bounds` (which maps the image corners through `crop.placement`, then the layer transform) agrees. If
   `ImageCrop.placement` is meant as "image px to the primary node's layer space" with the layer transform being the
   node's, say so in types.ts; the runtime would then need to compose the two.
9. **SvgOptions.** The svg module adds optional `file`, `name`, `assetDir`, `created`, `fontIndex` and `plan` in its
   own `SvgImportOptions` (extends `SvgOptions`); no change to types.ts is needed unless the CLI types against them.

## Known limits (reported, not silent)

10. `--rasters <dir>` is accepted and reported `SVG_RASTERS_UNUSED`; planner `rasterize` and `frameFootage` decisions
    are reported `SVG_RASTER_DEFERRED` and left vector, because `importSvg` is synchronous and the raster module's
    `rasterizePaint` is asynchronous. An `importSvgAsync` (or a CLI-level two-phase step) can add both later.
11. SVG text becomes point text only (an SVG has no text box); lines that start at different x are separate layers
    (`SVG_TEXT_LINES_SPLIT`). Gradient text fills fall back to the first stop color. Text predictions in
    `TextPlacement.predicted` come from the resolved face's hhea metrics and `fonts.aeFirstBaseline`; the runtime does
    not read them for point text.
12. Tests live beside the module (`src/svg/import.test.ts`, `src/svg/units.test.ts`); `npm test` picks them up.
