# Phase 1 requests from the fonts module (src/fonts, fonts/vendor)

## For the wiring step

1. **Report codes.** Merge the rows in `docs/dev-notes/phase1-codes-fonts.md` into `docs/report-codes.md`
   (seven new codes, and the stage `fonts` added to `FONT_SUBSTITUTED`).
2. **CLI `aeb fonts doctor <ir> [--run run.json]`** (`src/cli/handlers.ts` still maps it to `missing(...)`): read
   the IR, read `--run` as a `RunJson` when given, call `doctor(doc, run)` from `src/fonts/index.ts`, write
   `report.json` / `report.md` beside the IR. Every item is at stage `fonts`; the worst level is `warn`, so the
   command should exit 0 unless the IR cannot be read. `DoctorOptions.rematch` (re-run the matcher even for fonts
   the IR already resolved) could be a `--rematch` flag; it is not in docs/commands.md today.
3. **Test location.** Section 4 names `test/fonts/ae-baseline.test.ts`; the test lives in the module directory as
   `src/fonts/ae-baseline.test.ts` (this task's paths were `src/fonts/` and `fonts/vendor/`). `npm test` picks it
   up either way; move it or update the spec sentence.
4. **Vendored font location.** Section 14 says the two OFL fonts sit under `dist/vendor/`; this phase put them
   under `fonts/vendor/` (task instruction) with `fonts/vendor/SOURCES.md`. `src/fonts/vendor.ts` finds the folder
   from `src/fonts` (two levels up) or from `dist/aeb.cjs` (any ancestor's `fonts/vendor`), or from
   `$AEB_FONTS_VENDOR_DIR`. If `dist/aeb.cjs` is ever shipped without the repo, `scripts/build-dist.mjs` needs to
   copy `fonts/vendor` beside it (and `package.json` `files`, if one is added, must include it). Update the
   section 14 sentence and NOTICE's font line (Inter 4.1 from rsms/inter, Roboto 3.016 from
   googlefonts/roboto-3-classic, both OFL 1.1, under fonts/vendor/).
5. **Size.** fonts/vendor is 14 MB: 18 static Inter faces plus the two Inter variable fonts, and 12 static Roboto
   faces (hinted build). The variable Inter is there for the matcher's stage 5 tests; drop it if the size matters
   and the stage-5 tests switch to a system variable font.

## For the ir owner (src/ir/types.ts)

6. Document the units of `FontRef.resolved.metrics`: font units of the face (`upm` per em), hhea values (Figma
   lays text out with hhea only), `desc` a positive distance below the baseline (`-hhea.descender`).
7. Document `stage: 'unresolved'`: `match()` never returns undefined. An unresolved font comes back with `file`,
   `faceIndex` and `metrics` of the vendored fallback face (what the preview draws) and `psName` / `candidates`
   of the requested font (what After Effects is asked for), so the runtime still tries the real names.
8. `FontIndex.faces` is returned as a superset (`IndexedFace` in `src/fonts/scan.ts`: legacy names, TN5902 prefix,
   usWeightClass, width class, hidden flag, format, source folder, fvar axes and named instances). No change
   needed unless another module should type against it.

## For the figma importer (src/figma)

9. `figmaBaselines(node, font)` returns `lines` as the line count (the shape `src/figma/types.ts` declares) plus
   `lineCount` (same), `baselines` (every line, px below the box top), `contentHeight`, `blockTop`, `asc`, `desc`,
   `autoL`, `metricsAgree` (Figma's AUTO `lineHeightPx` against the resolved face's hhea AUTO: false means Figma
   used another face or version) and `linesEstimated` (a fixed box whose count came from hard breaks only).
   `font` may be undefined: the vendored fallback for `node.style` supplies the metrics. For fixed boxes the
   count comes from, in order: `opts.lineStarts` (pass `predictLines(...).lineStarts`), `opts.lineCount`,
   `node.aebMeasured.contentHeight`, the hard breaks. `textAutoResize` is read from the node or from `node.style`.
10. `predictLines(text, font, size, {width, letterSpacing})` is the fontkit wrap prediction for
    `TEXT_REFLOW_RISK` (greedy on spaces, an overlong word broken per character).
11. `aeFirstBaseline(font, size).fromBoxTop` is the seed for `TextPlacement.predicted.aeFirstBaselineFromTop`; the
    10.13 cross-check of `aebMeasured.aeAscent` against it (difference above 0.5 px reported with
    `FONT_SUBSTITUTED` data) belongs in the importer.

## For render and lottie

12. `renderFonts(doc)` returns one `RenderFontEx` per `doc.fonts` entry (`RenderFont` plus `psName`,
    `facePsName`, `faceFamily`, `faceStyle`, `weight`, `italic`, `substituted`, `file`, `faceIndex`, `variation`,
    `ascent` = 100 * hhea ascender / upm for `fonts.list`, `upm`). `bytes` always hold exactly one face: a face of
    a TrueType collection (Helvetica Bold from Helvetica.ttc) is cut out as a standalone sfnt, because CanvasKit
    and FontFace load the first face of a collection only. For a variable instance the bytes are the whole
    variable font and `variation` holds the coordinates; `openFace(bytes, { variation })` gives the fontkit face
    for `chars[]`. `substituted` drives the contact-sheet "N text layers in fallback font" count and the compare
    ignore mask.

## Environment note (this Mac)

13. `~/Library/Fonts` holds the 18 static Inter 4.1 faces (byte-identical to fonts/vendor/inter, files dated
    2026-10-28 13:31). This task did not put them there; another session or the user did, during this phase. The
    task's premise "Inter is not installed" therefore no longer holds on this machine: the index finds Inter
    (stage `ps` for `Inter-Bold`), and After Effects will too once it rescans its fonts. No test depends on Inter
    being present or absent on the machine; the unresolved-font tests use invented families.
