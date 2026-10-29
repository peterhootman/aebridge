# Phase 1 report codes: lottie module

Rows for docs/report-codes.md, for the wiring step to merge. Stages: `import` (importLottie, `aeb import lottie`), `project`
(project() and its chars[] build, called by `aeb render` and `aeb preview`), `render` (fidelity(), called by the render module).

## New codes

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `LOTTIE_INVALID` | error | import | The input is not JSON, not an object, or lacks a numeric `w`, `h`, `fr` or `op` or a `layers` array; importLottie throws a LottieError and nothing is imported | Pass a Bodymovin, Figma or LottieFiles `.json` export; unzip a `.lottie` first |
| `LOTTIE_IMPORT_UNSUPPORTED` | loss | import | A Lottie feature the IR has no place for was dropped or approximated (`data.feature`): camera, audio, data and unknown layer types (imported as nulls so children keep their parent), 3D (`ddd`, z position, x and y rotation), auto-orient, layer skew, disabled effects and effects with neither a typed kind nor a matchName, layer styles other than drop and inner shadow, shape items outside the IR kinds (twist, pucker and bloat, zig zag), text on a path, anchor point grouping, range selector amount, ease, smoothness and randomize, text animator properties the IR animator lacks, unknown blend or matte types, a matte below its consumer, a missing precomp or image asset, a precomp that contains itself, keyed box position or size on text, a text layer whose keyed anchor, rotation or scale stops the anchor moving onto the first-baseline pivot (`textPivot`), an animated value for a static IR field (the first key is used), and a curved position path whose overshooting or per-dimension handles force separated dimensions in AE (`spatialCurve`: the curve is dropped) | Expect the After Effects build to lack it; recreate it by hand in AE when it matters |
| `LOTTIE_IMPORT_REPAIRED` | info, warn | import | The importer repaired something lottie-web tolerates: a missing or duplicate `ind` (reassigned, warn), a parent outside the comp (unparented, warn), keyframes without a value or with a non-finite or non-ascending time (dropped, warn), an unreadable value (default used, warn), a text font missing from `fonts.list` (a font entry is made from the name, warn), box text whose font has no `ascent` (baseline at the box top, warn), a `td` matte nobody uses (disabled, as lottie-web never draws it, info), a precomp asset with its own `fr` (info), a solid with no readable colour (`sc`; imported as a null, warn) | Usually nothing; check the named layer when the motion looks wrong |
| `LOTTIE_ASSET_UNREAD` | warn | import | An external image (`u` + `p`) was not read, so its IR asset has an empty sha256 | Keep the image beside the Lottie file and import again (the CLI passes a reader relative to the file) |
| `GLYPHS_MISSING` | warn | project | A text layer has no chars[] outlines: no RenderFont was given for its font, the font bytes could not be parsed, or the face lacks glyphs for some characters (`data.chars`). CanvasKit then draws that text only from font bytes in the asset map, and nothing without them | Run `aeb fonts doctor`; render passes `doc.fonts[].resolved` faces (or the vendored fallback) as RenderFonts |

## Existing rows to fill or extend

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `BACKEND_CANNOT_SHOW` | loss, warn | render | (lottie.fidelity) A feature of the projected Lottie the chosen backend cannot show (loss) or shows differently or has not been measured on (warn), per `docs/fidelity.json`; `at` is the IR layer id (the projection writes it into `ln`), `data` names the feature, backend, level and evidence | Read `fidelity.md`; pick another backend with `--backend`, or accept the gap; the per-layer compare masks that layer |
| `EXPRESSION_KEPT` | info | import, merge | An expression (a Lottie `x` on import, an AE expression on merge) is kept in the IR untouched | Builds emit it only with `--allow-expressions` from a motion or ae source (section 15) |
| `GRADIENT_ANIM_REJECTED` | loss | import | Animated gradient stops: the first key's stops are kept, because `ADBE Vector Grad Colors` cannot be set from a script in v1 | Animate the gradient by hand in AE (v1.1 experiment) |
| `CT_FORCED_OFF` | info | project | A precomp whose collapse transformations the planner forced off (a `ctOff` decision in `doc.plan`), listed for `fidelity.md` (section 8) | Nothing; Lottie precomps always render that way |
| `BAKED_TRACK` | info | project | A keyed track carrying BakeInfo (spring, bounce, elastic, overshoot or dense foreign keys), listed for `fidelity.md`; the preview plays the baked keys | Nothing; unbake in the motion API to edit the curve |
| `TEXT_RUNS_PREVIEW` | info | project | A text layer with styled runs is drawn in its base style in the preview (Lottie text documents have no runs) | Check the runs in AE (characterRange on 24.3+) |

The plan, motion, merge or render owners may emit some of these codes too (CT_FORCED_OFF, BAKED_TRACK, EXPRESSION_KEPT); merge the stage lists rather than replacing them.

## Existing filled rows whose Stage gains `project`

| Code | Change |
|---|---|
| `IR_LOTTIE_UNSUPPORTED` | Stage `validate, project`. Meaning gains the projection's list: a blend mode without a Lottie `bm`, raw layer styles, raw matchName trees (`extra`), Set Matte, Motion Tile and raw effects, adjustment layers (projected as nulls), placeholder or missing footage, mask feather, gradient stop midpoints other than 50% (drawn as an extra stop), motion blur, collapse transformations on a precomp, comps at a frame rate other than the root's, paragraph space before and after, text animators with more than one selector or a mode other than Add, premultiplied footage, image bytes missing in data-URL mode |
| `EXPRESSION_DROPPED` | Stage `build, evidence (run.json), project`. The projection leaves an expression out unless `ProjectOptions.expressions` is true (the preview never runs third-party code unasked) |
| `FONT_SUBSTITUTED` | Stage `evidence, evidence (run.json), project`. In the projection: the RenderFont drawn for a text layer's font is a fallback face (the fonts module's `substituted` flag, a FontRef resolved at stage `unresolved`, or a RenderFont of another family) |
