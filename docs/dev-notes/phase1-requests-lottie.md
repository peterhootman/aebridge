# Phase 1 requests and notes: lottie module

## No new npm dependencies

src/lottie uses fontkit 2.0.4 (installed; typed through `src/fonts/fontkit.d.ts`, which src/lottie/glyphs.ts relies on, so keep
that declaration), src/canvaskit for the tests, and node builtins. `src/lottie/fidelity.ts` imports `docs/fidelity.json`
with a JSON import attribute, so esbuild inlines the table into `dist/aeb.cjs`: rerun `npm run build` whenever the JSON
changes or the CI byte-identical check fails.

## Report codes

Rows are in `docs/dev-notes/phase1-codes-lottie.md` (5 new codes, 6 existing empty rows to fill, 3 filled rows whose Stage
gains `project`).

## Scaffold (package.json / CI)

- Optional: add `node --experimental-strip-types src/lottie/fidelity-md.ts` (check mode, exit 1 when stale) to
  `npm run check`. `src/lottie/fidelity.test.ts` already fails when `docs/fidelity.md` differs from the JSON, so CI is
  covered without it.

## render module

- `project(doc, opts)` returns `{ lottie, report, files, fontAssets }`. `files` maps every image `p` the projection wrote
  (`<asset id>.<ext>`, `u: ''`, `e: 0`) to `Asset.path`; fill the asset map under exactly those keys. `fontAssets` maps each
  `fonts.list` fName to its FontRef id: put the face bytes under that fName key too (CanvasKit feeds every asset to its font
  manager and matches by family), which is what draws text when chars[] is off (`glyphs: false`) or a face is missing.
- Pass the RenderFont records (`fonts.renderFonts(doc)`) as `opts.fonts`; the projection reads the RenderFontEx extras
  `substituted`, `ascent`, `variation`, `psName` and `facePsName` when present (duck typed, never required). Please keep those
  field names.
- Measured on CanvasKit 0.42 (2026-10-28): Skottie resolves native typefaces before chars[] and its last-resort typeface
  counts as resolved, so chars[] alone draws nothing. Skottie prefers embedded glyphs when any chars[] entry is a
  composition glyph (`t: 1`), so the projection appends one empty composition glyph (family `__aeb`, comp asset
  `__aeb_glyph_marker`, exported as GLYPH_MARKER_COMP). Skottie logs "Font not found (__aeb, __aeb)" for it; that line is
  expected. lottie-web never matches the marker and resolves its empty comp. With the marker, chars[] outlines render
  pixel-identical to CanvasKit drawing Helvetica natively, and the Phase 0 text lands within 1 px of the AE 26.5 evidence
  frame (preview ink x 123..309, y 134..167; AE x 123..309, y 135..167).
- R1 result: data URL images (`e: 1`) decode on CanvasKit (probe `image:dataurl`). The projection still defaults to named
  assets as section 8 says; `opts.images: 'dataUrl'` with `opts.assetBytes` inlines them (preview.html, browser backend).
- Expressions are dropped by default (`EXPRESSION_DROPPED`), matching lint's `lottie-safe` profile; pass
  `expressions: true` when the browser backend should evaluate a foreign Lottie's expressions (section 8 probe order).
- `fidelity(lottie, backend)` puts the IR layer id in `at` (from `ln`) so `compare` can mask that layer's rect.
  `project(doc, { backend })` appends the same items.
- `runProbes(render, ctx)` (src/lottie/probes.ts) runs the feature probes behind `docs/fidelity.json` on any backend with a
  RenderFn; the skottie-native and browser columns are `likely` or `verified` from source, not measured. Running the probes
  there and updating the JSON (then `src/lottie/fidelity-md.ts --write`) is the way to measure them.
- CanvasKit prints "failed to open <0> as a font" to stdout for every non-font asset (it tries each asset as a font); that is
  CanvasKit's own logging, harmless.

- Measured Skottie quirk (CanvasKit 0.42): a `td` matte layer with an explicit `"hd": false` is drawn as well as used as a
  matte (absent or true is correct). Bodymovin 5.9 writes `hd: false` on every layer, so foreign files rendered as-is on
  CanvasKit show their mattes; the projection never writes `hd: false` on a layer. Row `matte-hd-false` in
  docs/fidelity.json, probe `matte:td-hd-false`.

## Corpus check (2026-10-28, not committed: the files are research clones in the scratchpad)

importLottie, project, fidelity and a CanvasKit frame ran over the 647 Lottie files in the research clones (lottie-web
demos and tests, lottie-docs examples, lottie-spec tests, Bodymovin, dotlottie-web and puppeteer-lottie fixtures): 0
crashes, 647 schema-valid IR documents, 647 frames rendered. Of 210 files without text or external images, 185 render
pixel-identical on CanvasKit after importLottie then project (mid frame, tolerance 8 per channel). The others: reported
losses (animated gradient stops, 3D and camera, auto-orient, pucker and bloat, an intentionally invalid file), Skottie
quirks in the source files (explicit `hd: false` on mattes, a dash array listing the offset first, which Skottie reads
as the last entry), and Bodymovin 4.x legacy files whose Skottie rendering could not be checked against lottie-web here.
A committed corpus test needs a vendored set of files (fixtures owner).

## CLI (`aeb import lottie`)

- Call `importLottieWithFiles(text, { file, readFile })`: write `files` (decoded embedded images, `img_<sha16>.<ext>`)
  beside the IR, and pass `readFile` that reads `u + p` relative to the Lottie file so external images get a sha256. Catch
  `LottieError` (code `LOTTIE_INVALID`).
- Font resolution is not done at import (the fonts module owns it): imported FontRefs carry the Lottie fName as
  `postScriptName`, the first family of a CSS stack as `family`, and `fStyle`; `aeb fonts doctor` resolves them and reports
  FONT_SUBSTITUTED.

## Spec owner (docs/ARCHITECTURE.md)

- Section 8 Text: the chars[] conventions are now measured, not likely (src/lottie/glyphs.test.ts compares the outlines with
  fontkit's path and CanvasKit's native render). Add the composition-glyph marker rule above.
- Section 8 Fidelity: two corrections from measurement on CanvasKit: layer styles are drawn (drop shadow, parity with AE not
  measured, so `partial`), and mask expansion is not drawn (`no`). Merge paths, `tp` mattes, text animators (opacity) and the
  box-text baseline rule are drawn by CanvasKit, so the "until measured on Skottie" clauses can go.
- Section 8 Group opacity: R1 is done for CanvasKit: the p05 case A geometry gives 255,127,127 (atomic, as AE).
- Section 3.1 ids: importLottie names comps `lt:comp:root` and `lt:comp:<asset id>`, footage `lt:footage:<asset id>` and
  `lt:solid:<compIndex>:<ind>`, fonts `font:<fName>`, embedded images `img_<sha16>`; layer ids follow ids.ts
  (`lt:<compIndex>:<ind>`, precomp compIndex = its index in `assets` + 1, so the root is 0).
- Section 8 names `test/render/glyphs.test.ts` and `test/backends/group-opacity/`; those directories belong to other owners,
  so the glyph check lives in `src/lottie/glyphs.test.ts` and the p05 group-opacity check in `src/lottie/probes.ts`
  (probe `shape:group-opacity`) and `src/lottie/project.test.ts`.

## Decisions taken in the projection (for reviewers)

- A matte source directly above its first consumer becomes that consumer's `td` layer; every other consumer gets a `td`
  copy inserted directly above it (fresh `ind`, `tp` set too); a source serving no adjacent consumer is emitted hidden so
  layers parented to it keep their parent.
- Guide layers, disabled layers and non-solo layers when a comp has solo layers are emitted with `hd: true`.
- Text space follows 10.13: point text pivots on its origin; box text has its box centred on the origin and its anchor
  at `[jx, -h/2 + firstBaselineFromTop]`. The projection writes `ps = [-w/2, -h/2 + firstBaselineFromTop - ascent * size / 100]`
  and `sz[1]` keeping the box bottom at `h/2`, so the Lottie first baseline lands on the anchor's y; the ascent is the
  drawn face's `100 * hhea ascender / upm` (RenderFontEx.ascent, else fontkit, else resolved metrics, else 75). Measured:
  both CanvasKit and lottie-web put the first baseline at `ps[1] + ascent * size / 100`. importLottie shifts Lottie text
  space by the box centre and moves the anchor onto the pivot, compensating the position through the static rotation and
  scale (a keyed anchor, rotation or scale makes that impossible: `LOTTIE_IMPORT_UNSUPPORTED` feature `textPivot`).
  This answers the build owner's request (phase1-requests-build.md, importer owners, first bullet).
- Precomps are always projected with CT-off semantics; `ae.collapse: true` is reported; the planner is not rerun (at stage
  build it only returns ctOff, whose effect Lottie already has). doc.plan ctOff decisions are listed as CT_FORCED_OFF.
- Keys with handles use them; keys with only an `ae` block get handles from `shared.aeToHandles`; a missing side is the
  diagonal default (1/6, 5/6), the same default `shared.handlesToAe` assumes.
- Text animator `lineSpacing` (TwoD in the IR) projects its vertical component to Lottie `ls`.

## Answers to the build owner's importer requests (phase1-requests-build.md)

- Box text anchor `[jx, -h/2 + firstBaselineFromTop]`: done in importLottie (see the text-space decision above).
- Markers on frame 0: importLottie keeps Lottie marker times as they are (test/fixtures/lottie/minimal.json has `intro`
  at frame 0), so the build's MARKER_MOVED applies to them; moving a marker in the importer would change its timing.
- Image `w`, `h`: taken from the Lottie image asset, which Bodymovin writes as the image's pixel size; the bytes are not
  decoded to confirm it.

## docs/fidelity.json is edited by hand

The first version was generated by a one-off script; from now on the JSON is the source. After editing it run
`node --experimental-strip-types src/lottie/fidelity-md.ts --write`; `src/lottie/probes.test.ts` fails when a `measured`
canvaskit cell no longer matches CanvasKit.
