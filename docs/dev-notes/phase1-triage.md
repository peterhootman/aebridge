# Phase 1 closeout triage

Date: 2026-10-28. Scope: every item of `docs/dev-notes/phase1-open-issues.md` (145 raw items from 25 agents, numbered
below in file order, section letter plus position) and the items of the `phase1-requests-*.md` files that the raw list
does not already carry. Each verdict was checked against the tree as it stood during the closeout, with other engineers
working on the rounded corners (D2), the compare gate and text verdicts (D1), blur, shadow and glass-chip calibration (AE
lane) and CI at the same time; their areas are marked "owned" and were not touched here.

Verdicts:

- **fixed**: fixed by an earlier round (evidence names the code or test);
- **fixed (triage)**: fixed in this closeout (listed under "Changes made" with its test);
- **owned**: in an area another closeout engineer holds (corners, gate, AE lane, CI) or the spec owner;
- **deferred (phase / owner)**: still open, outside what can be done safely now, with the reason;
- **by design**: a documented decision, not a defect;
- **obsolete**: no longer true (superseded, informational, or the environment changed).

## Changes made in this triage

| Change | Files | Test |
|---|---|---|
| An MCP dump's open, stroke-only subpaths (`windingRule: 'NONE'`, parked by the extractor in `unknown.vectorPathsNone` because the dump schema lacks NONE) return to `vectorPaths` at their original index, so the 9.2 VECTOR reconciliation sees them. Six captured vectors (UI Card 6:8 back arrow, Motion 9:9 check, Feature Grid 7:15, 7:27, 7:28, and 7:14's closed NONE path) were imported as `STROKE_BAKED` outlines filled as shapes; they are now editable stroked paths (Round caps, the Figma weight). The preview-integration suite still passes at 2x on every frame | `src/figma/normalize.ts` (`vectorPathsOf`) | `src/figma/triage.test.ts` (first test), `test/figma/preview-integration.test.ts` |
| A shared component comp is named after the main component from the REST `components` map when the COMPONENT node is not in the scene. normalize records the name on the instance (`componentName`, kept by the importer in `origin.figma.unknownFields`, so no IR type change), the planner's `componentName()` falls back to it | `src/figma/normalize.ts`, `src/plan/apply.ts` (`componentName`) | `src/figma/triage.test.ts` (second test) |
| `shared.bounds()` no longer applies `crop.placement` on top of a footage layer's transform. Every producer (src/figma `imageLayers` and `rasterLayer`, src/svg, src/plan `applyRasterize` and `applyFrameFootage`), the Lottie projection and `runtime/70-footage` treat the footage layer's own space as the image's pixel grid with the placement folded into the transform, so bounds scaled and offset a placed image twice (it went unnoticed because every captured image has an identity placement). The `ImageCrop.placement` comment in `src/ir/types.ts` now states the convention (a `//` comment, but `src/ir/run.schema.json` embeds character offsets of `types.ts`, so the schemas were regenerated in the shared tree) | `src/shared/bounds.ts`, `src/shared/bounds.test.ts`, `src/ir/types.ts` | `src/shared/bounds.test.ts` |
| `render.fitBoxText` counted ink bands, so an empty paragraph (no ink) made it undercount lines and miss a wrap; an accent drawn as its own band could overcount. The count now comes from the first and last band positions at the probe's leading plus the leading and trailing blank paragraphs read from the text (`composedLines`) | `src/render/text-fit.ts` | `src/render/text-fit.test.ts` (unit cases and a CanvasKit case on the Feature Grid tile body with a blank line: a prediction of 2 is now a `TEXT_REFLOW_RISK` warn with 3 lines, before it was silent) |
| The fake AE sizes JPEG, GIF and WebP footage from their headers (it imported every non-PNG as 100 x 100, which made the Phase 1 fixture's JPEG report `FOOTAGE_SIZE_MISMATCH`) | `test/fake-ae/model/media.ts` (`rasterInfo`), `test/fake-ae/model/items.ts`, `test/fake-ae/traps.json` (`footage-from-header` text) | `test/fake-ae/traps.test.ts` (JPEG, GIF, WebP case) |
| `compareExports` compares `ExportLayer.source` when the expected export lists it (the build has predicted it since Phase 1; the fixture and bundle goldens still compare with 0 differences) | `test/fake-ae/compare.ts` | `test/fake-ae/compare.test.ts` |
| The fake models Offset Paths hiding Miter Limit once Line Join is not Miter (trap `offset-miter-hidden-without-miter-join`, evidence `pessimistic`), so a regression in the runtime's write order fails in the fake | `test/fake-ae/model/props.ts`, `test/fake-ae/traps.json` | `test/fake-ae/traps.test.ts` |
| `AEB_MANIFEST.options.finalAlert` (6.1) is written, default false, with a `BuildOptions.finalAlert` | `src/build/manifest.ts`, `src/build/build.ts`, `src/build/build.test.ts` | `src/build/build.test.ts` |
| A mock test for the cold-page image path: `getImageByHash` returns null until the plan root's page is loaded; the image op loads the root pages and asks again, and without roots reports `omitted: 'missing'` | `test/figma/extract-plugin.test.ts` | itself |
| NOTICE names the vendored font versions and folder (Inter 4.1, Roboto 3.016, `fonts/vendor/`, copied to `dist/fonts/vendor/`) and the penpot line names the SVG shadow filter recovery used in `src/svg/filters.ts` | `NOTICE` | n/a |
| The `saveFrameToPng` matte measurement (M4) is recorded as row 12 (f) of the probe report | `probes/ae-26.5-macos/REPORT.md` | n/a |

No new report code was added. `dist/aeb.cjs` bundles the changed sources, so `npm run build` has to run at integration
(the shared tree holds other engineers' work in progress, so it was not run here).

## The raw list (phase1-open-issues.md)

### A. figma extract

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| A1 | `aeb figma mcp` has its own banner and refuses `--next` | fixed | `src/cli/handlers.ts` (`figma mcp` on mcpScript, nextStep, recordReply), `src/cli/figma.ts` | |
| A2 | `includeHidden` default disagrees | fixed | `src/figma/mcp.ts:66` (true), `src/cli/figma.ts:84` (`--skip-hidden`) | |
| A3 | DumpNode winding lacks NONE; open subpaths parked in `unknown.*None` | fixed (triage), consumer side | `src/figma/normalize.ts:592` `vectorPathsOf`; `src/figma/triage.test.ts` | The parked subpaths now reach the importer. Widening `windingRule` in `src/ir/types.ts:934-938` and `dump.schema.json` is deferred (Phase 2, ir and extract owners): it changes the extractor's output, and `test/figma/extract-reproduce.test.ts` reproduces the committed captures byte for byte, so it needs a re-capture |
| A4 | `AebPlan.args` lacks `variables`; nodes and image replies carry no args | deferred (Phase 2, ir and extract owners) | `src/ir/types.ts:866` | Adding the field changes the plan reply and breaks the capture reproduction until a re-capture. Staleness by planHash, fileKey and extractor is the working design; the spec owner should record it in 9.2 |
| A5 | CI check that the mock reproduces the committed dump | fixed | `test/figma/extract-reproduce.test.ts` (root, ui-card, feature-grid, motion) | |
| A6 | Reply cap, timeout, newer segment fields, Motion shapes not verified live | obsolete | `docs/dev-notes/phase1-capture-notes.md` (48,000-byte cap, `MCP_MAX_CHARS` 40000), UI Card 6:20 runs, the motion capture | Answered by the Phase 1 capture |
| A7 | Image hashes in `vectorNetwork` region fills never requested | deferred (Phase 2, figma owner) | `src/figma/mcp.ts:262`; no region-fill reader in `src/figma/shape.ts` or `paint.ts` | Region fills are not imported at all yet, so their images would be unused; collect the hashes together with the region-fill import |
| A8 | Code rows in a dev note; build-extract comment names `mcp-script` | fixed | `docs/report-codes.md` (MCP_* rows); `scripts/build-extract.mjs` | |

### B. runtime

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| B1 | `FOOTAGE_SIZE_MISMATCH` and revised runtime rows unmerged | fixed | `docs/report-codes.md`; `test/report-codes.test.ts` | |
| B2 | AE never launched; unmeasured behaviors modeled pessimistically | obsolete in part; rest deferred (next probe run, AE lane) | live 26.5 runs, `docs/dev-notes/phase1-integration-notes.md` AE half | executeCommand on a comp not in the viewer, style commands run twice, alphaMode on a source without alpha, CENTER and BOTTOM box readback stay P12 candidates |
| B3 | exportScale not folded by the importer and planner | fixed | `src/figma/image.ts:186-190` (Scale = 100 x pixelScale / exportScale); `src/plan/apply.ts` `applyRasterize`, `applyFrameFootage` (`transformOf(node x placement)`) | |
| B4 | expected.export.json gaps: matte source enabled false, full text runs, crop-matte fallback, runtime notes | fixed | `src/build/expected.ts:109` `matteSources`; `test/fake-ae/compare.ts` `RUNTIME_NOTE`, `perChar`; the planner sets `matte` on crops; `test/fake-ae/phase1-bundles.test.ts` (0 diffs) | |
| B5 | Mask Atom attributes exported only with `groupAttrs` (no `PropertyGroup.attrs`) | deferred (Phase 3, round trip) | `runtime/src/export/30-props.jsx:96`; `src/ir/types.ts` ExportDoc | Export is workflow 3 |
| B6 | Gradient preset fallback places the stand-in at the end of the paint's group | owned (spec owner) | runtime 90-effects | A reading of the spec, no measured defect |
| B7 | Conservative mode skips box text alignment members | by design | runtime 60-text; `assumeDefaults` restores them | Spec owner to record the 24.6 and 25.1 behavior |
| B8 | dist/runtime not rebuilt; animators, update mode, delta export missing | obsolete; Phase 2 and 3 | `npm run build` ran at integration | Text animators are Phase 2; update and delta export Phase 3 |

### C. fonts

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| C1 | Seven rows and stage `fonts` unmerged | fixed | `docs/report-codes.md:130` | |
| C2 | `aeb fonts doctor` still `missing(...)` | fixed | `src/cli/handlers.ts` (`fonts doctor` ready), `src/cli/fonts.ts` | |
| C3 | Test location, `fonts/vendor` vs `dist/vendor`, NOTICE and section 14 | fixed (triage) for NOTICE; fixed for dist; owned (spec owner) for the spec text | `NOTICE`; `scripts/build-dist.mjs:79-85` copies `fonts/vendor` | Sections 4 and 14 should name `src/fonts/ae-baseline.test.ts` and `fonts/vendor/` |
| C4 | fonts/vendor adds 14 MB | by design | `fonts/vendor/SOURCES.md` | The variable Inter serves the stage-5 tests |
| C5 | Inter 4.1 sits in ~/Library/Fonts | obsolete as a defect; consequence deferred | | The live AE `FONT_SUBSTITUTED` path is unexercised (the fake exercises it on every run); it needs a machine without Inter, not a change to this Mac |
| C6 | Tests wrote ~/.aeb/font-index.json | obsolete | | Harmless cache |
| C7 | Only 4 of 11 faces checked against Paradoximus's table; P3 needed | deferred (next probe run, AE lane) | `src/fonts/ae-baseline.test.ts` | |
| C8 | TN5902 hashed PostScript name above 63 characters not applied | deferred (Phase 2, fonts owner) | `src/fonts/names.ts:192` `tn5902Arbitrary` | The exact hashing rule is not in the research clones; implementing it from memory would be a guess |
| C9 | `predictLines` overlong-word rule unknown | deferred (Phase 2) | `src/fonts/baseline.ts` | Needs a Figma measurement |

### D. render and raster

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| D1 | `--tint-substituted` not implemented | deferred (Phase 2, render owner) | `src/cli/render.ts` reports `FLAG_NOT_SUPPORTED` | Fix round 1 item 10 asks to schedule it |
| D2 | Preview contract CI over `test/backends/*`, `missing-font` fixture | fixed in part; rest deferred (Phase 2) | `test/backends/missing-font.test.ts` | `test/backends/group-opacity/` waits on the browser text path (fix round 1 item 10) |
| D3 | `pickBackend` uses a built-in table | fixed | `src/cli/render.ts:93` passes `lottie.fidelity`; `src/render/backend.ts:71-76` | |
| D4 | CanvasKit stderr noise; missing members in `src/canvaskit/types.ts` | deferred (Phase 2, render and scaffold owners) | `dist/vendor/canvaskit.js`: `var Ka=console.log.bind(console),La=console.error.bind(console)` | This emscripten build binds the console directly and reads no `print`/`printErr`, so `loadCanvasKit` cannot route it; it needs a console wrapper around the Skottie calls or another build. The type members are cosmetic (local casts work) |
| D5 | Raster unverified: STRETCH direction, PATTERN spacing, hexagonal offset, premultiplied gradients; IMAGE filters ignored | deferred (Phase 2) | `src/raster/raster.ts`; `IMAGE_FILTERS_DROPPED` | Needs fixture F1 and a Figma capture |
| D6 | Diamond gradient per pixel in JS | by design | `src/raster/raster.ts` | Skia has no diamond shader |
| D7 | compare argument order, `pass`, COMPARE_LAYER_DIFF level, RenderStream extras | owned (spec owner; gate engineer for CompareResult) | `docs/dev-notes/phase1-requests-render.md` | |
| D8 | skottie-native fonts through data URLs, not resourcePath | owned (spec owner) | `src/render/backends/` | Section 8 text |
| D9 | FONT_SUBSTITUTED stage, blank BACKEND_CANNOT_SHOW and compare rows | fixed | `docs/report-codes.md:17, 61, 130`; the report-codes test rejects an empty Level cell | |
| D10 | Contact-sheet labels in capitals | deferred (Phase 2, cosmetic) | `src/render/sheet.ts` 5x7 font | |

### E. figma fixtures

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| E1 | FILL buttons 152.5 and 155.5 wide | obsolete | `test/fixtures/figma/README.md` | Figma's own layout, documented |
| E2 | get_metadata leaves out children | obsolete | | The use_figma dumps carry the tree |
| E3 | Server renders on #F5F5F5; the UI Card shadow margin | fixed (D4 crop owned by the gate engineer) | `--reference-bg` (`src/cli/commands.ts:73`), `COMPARE_REFERENCE_CROPPED` from `SourceInfo.renderBounds` | |
| E4 | get_motion_context gives CSS only; animation styles not in `node.animations` | deferred (Phase 3, Figma motion) | `MOTION_IMPORT_REJECTED` on the caption | |
| E5 | Staging images left in the file's storage | obsolete | | Harmless |
| E6 | Feature Grid tiles are plain frames | by design | | |
| E7 | No report codes, no requests | obsolete | | |

### F. fake AE

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| F1 | P12 candidates modeled without a measurement | deferred (next probe run, AE lane) | `test/fake-ae/traps.json` (evidence `likely`) | |
| F2 | `addNull` leaves `Null N` solids in a root Solids folder; the runtime tidies solids only | deferred (Phase 2, runtime owner) | `runtime/src/builder/45-layer.jsx:76`; `70-footage.jsx:161` `tidySolidsFolder` | No Phase 1 import emits a null layer (0 in all four captured frames), the runtime is being edited by the corners and AE-lane engineers, and the change needs a live run; nulls arrive with motion parenting in Phase 2 |
| F3 | runtime/dist regenerated from in-progress sources | obsolete | | |
| F4 | expected.export.json differs on matte flags | fixed | as B4 | |
| F5 | The fake's SVG reader ignores transforms, rx/ry, paint servers, classes | deferred (probe fallback only) | `test/fake-ae/model/media.ts` | Reported as unmodeled when met |

### G. build

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| G1 | Section 3.2 deviation: every known kind applied at build | owned (spec owner) | `src/build/features.ts` `planAtBuild` | Only ctOff comes back at stage build, so the outcome equals 3.2 |
| G2 | Five new codes and eight changed rows unmerged | fixed | `docs/report-codes.md` | |
| G3 | The full Phase 1 fixture is not a committed fake golden | fixed | `test/fake-ae/phase1-bundles.test.ts` | |
| G4 | `predictedNotes` couples expected.ts to runtime note texts | by design | `src/build/expected.ts` | Documented in phase1-requests-build.md |
| G5 | The fake sizes non-PNG footage 100 x 100; compare.ts ignores `ExportLayer.source` | fixed (triage) | `test/fake-ae/model/media.ts:79`; `test/fake-ae/compare.ts:190` | Tests in `traps.test.ts` and `compare.test.ts` |
| G6 | Mask attributes not in expected.export.json | deferred (Phase 3) | as B5 | |
| G7 | Keys inside `extra` PropertyGroup trees may lose their easing handles | deferred (Phase 2, motion) | | Unverified and pre-existing; static Phase 1 imports carry no keyed extra trees |
| G8 | AE not launched | obsolete | live runs | |

### H. lottie

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| H1 | Five new codes, six empty rows, three stages | fixed | `docs/report-codes.md` | |
| H2 | skottie-native and browser cells of docs/fidelity.json not measured | deferred (Phase 2, render owner) | `docs/fidelity.json` (box text on the browser now measured partial) | `runProbes` on those backends |
| H3 | render does not read `lottie.fidelity`; font bytes not under the fName keys | fixed | `src/cli/render.ts:87` (`fontAssets`), `:93` | |
| H4 | Bodymovin 4.x legacy files render differently after the round trip | deferred (Phase 2) | | Needs a lottie-web comparison |
| H5 | Animated gradient stops keep the first key; animator selector fields missing | by design (v1 losses) | `GRADIENT_ANIM_REJECTED` | Text animators are Phase 2 |
| H6 | `test/render/glyphs.test.ts` and `test/backends/group-opacity/` live in src/lottie | owned (spec owner) | `src/lottie/glyphs.test.ts`, `src/lottie/probes.ts` | |
| H7 | dist bundles docs/fidelity.json | obsolete | | `npm run build` regenerates it |
| H8 | Section 8 updates (chars[] measured, composition-glyph rule, layer styles partial, mask expansion, R1) | owned (spec owner) | | |

### I. svg

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| I1 | 25 rows and stage `svg` unmerged | fixed | `docs/report-codes.md` | |
| I2 | `aeb import svg` still `missing(...)` | fixed | `src/cli/handlers.ts` (`import svg` ready) | |
| I3 | Bundle precomp drops the primary's outside track matte | fixed | `src/plan/apply.ts` (`outsideMatte` moved onto the precomp layer) | |
| I4 | Background-blur plates isolated with their node | fixed | `src/plan/planner.ts:528`, `src/plan/model.ts:347`; `src/svg/lower.ts:778` keeps `helperOf` again | |
| I5 | `--rasters` unused; rasterize and frameFootage deferred to vector | deferred (Phase 2, svg owner) | `SVG_RASTERS_UNUSED`, `SVG_RASTER_DEFERRED` | `importSvg` is synchronous, the raster module asynchronous |
| I6 | Footage transform convention question | fixed (triage) | `src/ir/types.ts` `ImageCrop.placement` comment; `src/shared/bounds.ts:319` | Spec owner to fold the convention into 3.1 |
| I7 | Blur multipliers and shadow softness are calibration defaults | owned (AE lane) | | |
| I8 | SVG text lines split into point texts; gradient text uses its first stop | by design (reported) | `SVG_TEXT_LINES_SPLIT` | |
| I9 | Inter is installed after all | obsolete | | |
| I10 | ignite008 white-to-transparent bars brighter on CanvasKit than resvg | deferred (Phase 2, render owner) | | Same premultiplied-interpolation question as D5 |

### J. plan

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| J1 | 21 rows filled, 19 new codes unmerged | fixed | `docs/report-codes.md` | |
| J2 | Spec deviations (combine, OUTSIDE masks, frameFootage placeholder, budget order, PASS_THROUGH, FRAME_BG_OMITTED) | owned (spec owner) | `docs/dev-notes/phase1-requests-plan.md` | |
| J3 | The layer budget's warn threshold has no carrier | fixed | `src/cli/import.ts:167` (`PAYLOAD_THRESHOLD` in the dry-run banner) | |
| J4 | Importers disagree on `crop.placement`; `bounds()` applies it on top of the transform | fixed (triage) | `src/shared/bounds.ts:319`; src/svg writes identity, src/figma image px to node px, both now consistent with bounds | |
| J5 | Shared component comps named after the first instance | fixed (component node in scene, earlier); fixed (triage) for REST; MCP part deferred | `src/plan/apply.ts:104`, `src/figma/normalize.ts:180` | An MCP dump without the COMPONENT node still names the comp after the instance: the extractor would have to dump `mainComponent.name`, which needs a re-capture (Phase 2) |
| J6 | Nothing pixel-checked in AE; fake goldens faded-panned-crop and OUTSIDE ring missing | fixed | live runs; `test/fake-ae/goldens/p1-faded-panned-crop-26.5.calls.json`, `p1-ring-outside-26.5.calls.json` | |
| J7 | A raster plate sits below its shape whatever the paint order; isolation pads text by 1 em | deferred (Phase 2, plan owner) | `src/plan/apply.ts` (`applyRasterize`, plate inserted below the primary) | Only an unbuildable paint above another fill on the same leaf is affected; none in the captures |
| J8 | A ctOff whose id is already in doc.plan is not re-emitted | by design (3.2 idempotence) | | Spec owner may revisit |
| J9 | createRequire loader instead of a static import | fixed | `src/cli/build.ts` passes `{ planIsolation, applyPlan }` | |

### K. figma

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| K1 | Lint AABB errors on correct imports block REST builds | fixed | `src/ir/lint.ts` (`AABB_NODE_BOX`, boxSafetyPx), `src/ir/lint-aabb.test.ts` | |
| K2 | `scene.schema.json` typed on DocumentNode | fixed | `src/ir/types.ts:834` `FigmaSceneNode`; `src/figma/normalize.test.ts:207` checks conformance | |
| K3 | `importFigma` returns a Promise | fixed (CLI awaits); owned (spec owner) for section 4 | | |
| K4 | Footage transform read as node space by plan and bounds | fixed (planner earlier), fixed (triage) for bounds | as J4 | |
| K5 | Angular or diamond fills on containers not rasterized | deferred (Phase 2, plan owner) | `GRADIENT_RASTERIZED` loss | The planner rasterizes leaf paints before it splits frame paints into `» bg`; reordering is a planner change |
| K6 | ui-card, feature-grid, motion dumps incomplete | obsolete | `test/figma/preview-integration.test.ts` imports all four | |
| K7 | Motion ROTATION and spring presets unverified; docs/figma-motion-map.json not written | deferred (Phase 3, Figma motion) | `src/figma/motion.ts` `DEFAULT_MOTION_MAP` | Needs a Motion capture |
| K8 | Not implemented: --hard-wrap, decorations, Tile repeat, image filters, fetch --rasters, --use-system-ca, live proxy | fixed for `--use-system-ca` (`src/cli/system-ca.ts`); rest deferred (Phase 2) | each reports its code | Fix round 1 item 10 |
| K9 | report-codes test misses `report(ctx, level, code)` | fixed | `test/report-codes.test.ts` (second pattern) | |

### L. wire

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| L1 | `aeb figma mcp` crashes in dist/aeb.cjs | fixed | `src/figma/mcp.ts:27` | |
| L2 | dist not rebuilt; AEB_VENDOR_DIR and fonts beside a shipped bundle | fixed | `scripts/build-dist.mjs` copies fonts and the extractor | This triage's source changes need `npm run build` at integration |
| L3 | `loadDeps` throws in the bundle | fixed | `src/figma/deps.ts:32-34` | |
| L4 | Spec deviations for 5.4 and 9.2 | owned (spec owner) | `docs/dev-notes/phase1-requests-wire.md` | |
| L5 | `--outline-missing`, `--fallback svg`, `--tint-substituted` not implemented | fixed for `--fallback svg` (`src/cli/import.ts:186`); rest deferred (Phase 2) | | |
| L6 | evidence ingest compares on the global gate only | fixed | `src/cli/render.ts` `evidenceCompareHook` (IR from the build snapshot; `EVIDENCE_COMPARE_GLOBAL_ONLY` only without one) | |
| L7 | report-codes test misses `report(ctx, ...)` | fixed | as K9 | |
| L8 | `aeb figma fetch` and `aeb preview --serve` not run live | deferred (the user) | | A live fetch spends the user's Tier 1 budget and needs their token |
| L9 | `aeb figma ledger` writes its report into ~/.aeb | by design | report contract | |
| L10 | phase1-codes-*.md can be deleted; blank rows for unemitted codes | fixed for the rows; owned (spec owner) for deleting the notes | | Delete at the Phase 1 commit |

### M. capture

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| M1 | No mock test of the cold-page image path | fixed (triage) | `test/figma/extract-plugin.test.ts:321` | |
| M2 | Plan and nodes captured before the image fix | obsolete | `test/figma/extract-reproduce.test.ts` reproduces every reply with the current extractor | |
| M3 | capture.ts record reads the agent transcript | by design | `aeb figma mcp --record` (`src/cli/commands.ts:119`) | |
| M4 | No exportPng raster, omitted size or variables dump in the fixtures | deferred (Phase 2) | | Needs capture budget (12.3 fixtures) |
| M5 | Reply `chars` below the true length | fixed | fix round 2 item 9 (UTF-8 bytes) | |

### N. preview integration

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| N1 | Root has no reference PNG | deferred (the user's MCP budget) | `test/fixtures/figma/screens/` | A get_screenshot of the research file; Root is compared with the preview only |
| N2 | 16 px window gate fails on every frame | owned (gate engineer, D1) | | |
| N3 | 1x text layers fail the per-layer gate | owned (gate engineer, D1) | | |
| N4 | Feature Grid 7:23 wraps | fixed | `TextPlacement.predicted.boxWidenPx`, `src/figma/text.ts`; feature-grid-03 one line live | |
| N5 | blurMultiplier 4 too blurry | owned (AE lane) | | |
| N6 | `--compare-frame` needed | fixed | `src/cli/commands.ts:74` | |
| N7 | FONT_SUBSTITUTED path only exercised with HOME redirected | deferred | as C5 | |
| N8 | `--backend browser` draws no box text | fixed (face family, fix round 2 item 18; the missing-font test fails CI when the browser draws nothing); line breaks deferred (Phase 2, render owner) | `src/render/assets.ts`; `test/backends/missing-font.test.ts:66` | `fitBoxText` probes Skottie only; fitting lottie-web needs a puppeteer probe per box, and auto never picks the browser for Figma scenes |
| N9 | Spec updates: LINE convention, dash fitting, auto backend rule | owned (spec owner) | | |
| N10 | AABB lint leaves point text and boxless precomp members unchecked | fixed in part (fix round 1 item 8); rest deferred (Phase 2, ir owner) | `aeb validate` on the UI Card: 4 `AABB_UNCHECKED` (two instance holders with null Figma boxes, the avatar footage the static check does not model, the rotated badge's point text) | |
| N11 | runtime/dist regenerated; AE not launched | obsolete | | |

### O. AE integration

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| O1 | UI Card rounded corners not clipped (FRAME_CORNERS_UNCLIPPED) | owned (corners engineer, D2) | | |
| O2 | Three UI Card text layers fail the 0.02 gate; window gate | owned (gate engineer, D1) | | |
| O3 | blurMultiplier measured as 1.75 | owned (AE lane) | | |
| O4 | Root has no Figma reference | deferred | as N1 | |
| O5 | Offset Paths Miter Limit written before Line Join on an unmeasured assumption | fixed (triage) as far as Node can: mitigated, measurement deferred (next probe run) | `runtime/src/builder/50-shape.jsx:112-114` writes miterLimit before join; Offset Line Join default 1 (Miter) measured, `src/ae/matchnames.json:122`; fake trap `offset-miter-hidden-without-miter-join`, `test/fake-ae/model/props.ts` | The order is right whether or not AE hides the property (the join still holds Miter when the limit is written). No Phase 1 Figma import emits Offset Paths (only Lottie import does) |
| O6 | boxWidenPx and repeatEdge made outside the step's module | obsolete as a review item; owned (spec owner) for 10.13 and the Lottie effects text | fix rounds 1 and 2, `src/figma/integration-fixes.test.ts`, `src/lottie/project.test.ts` | |
| O7 | `--backend browser` and the Motion frame not built in AE | deferred (AE lane or the closeout live run) | | Motion 9:4 has no live AE run; this triage may not launch AE |
| O8 | Evidence gitignored; scratch scripts not committed | obsolete | | Informational |

### P. fix round 1

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| P1 | Research fixture REST twin not fetched | deferred (the user's budget) | | |
| P2 | Nine 12.3 prior-art fixtures and test/backends/group-opacity not created | deferred (Phase 2, spec owner to schedule) | | |
| P3 | Phase 1 exit partial (window gate, blur, live FONT_SUBSTITUTED) | owned (gate engineer, AE lane); C5 for fonts | | |
| P4 | fonts/vendor untracked | fixed | `git ls-files fonts/vendor` (35 files) | |
| P5 | lottie-web draws no text for a substituted face, no box text on the UI Card | fixed | `src/render/assets.ts`; `test/backends/missing-font.test.ts` (no longer todo) | |
| P6 | Glass chip interior alpha | owned (AE lane) | | |
| P7 | Minor findings: point-text justification, fontkit-vs-Figma ink, Windows font cache, 1 to 3 px clip rule and zero-area clip skip, finalAlert and probe-results path, mergePathShapes unwired | fixed (triage) for `finalAlert` (`src/build/manifest.ts:40`, `src/build/build.ts:517`); probe-results path owned (spec owner: section 6.1 names `probes/results/26.5-mac`, where only ingest-report.json lives); the rest deferred (Phase 2) | | Point-text justification needs `primaryAxisAlignItems` in a new capture |
| P8 | AE behaviors (blur factor 0.2625, Repeat Edge Pixels on shapes) only in notes | owned (AE lane, probe rows); M4 recorded (triage) | `probes/ae-26.5-macos/REPORT.md` row 12 (f) | |
| P9 | scripts/ edits listed for the scaffold owner | obsolete | | |

### Q. fix round 2

| # | Item | Verdict | Evidence | Action or reason |
|---|---|---|---|---|
| Q1 | Rounded root clip leaves a 1 px fringe | owned (corners engineer, D2) | | |
| Q2 | Glass chip alpha deficit (EVIDENCE_ALPHA_HOLE) | owned (AE lane) | | |
| Q3 | calibration.json not edited (aeBlurSigmaFactor, blurMultiplier) | owned (AE lane) | | |
| Q4 | Root and Feature Grid live evidence predates fix round 1 | deferred (AE lane or the closeout live run) | `handoff/root-02`, `handoff/feature-grid-03` | Needs AE launches; the six vectors of A3 changed construction too, so the next live run of UI Card, Feature Grid and Motion should confirm them |
| Q5 | Window gate fails on 1x text; subtitle 6:20 1.35 px off | owned (gate engineer, D1) | | |
| Q6 | Two-run TEXT node not added to the Root dump | deferred (the next budgeted capture); owned (spec owner) to record the 6:20 substitution | | |
| Q7 | M4 not a probe row | fixed (triage) | `probes/ae-26.5-macos/REPORT.md` row 12 (f) | |
| Q8 | Shared component comps: REST components map name not read | fixed (triage) | as J5 | |
| Q9 | fitBoxText undercounts with an empty paragraph; browser line breaks not fitted | fixed (triage) for the empty paragraph; browser deferred | `src/render/text-fit.ts:68` `composedLines`; `src/render/text-fit.test.ts` | as N8 |
| Q10 | Node 20 refuses the REST path (undici 8.12.3 needs 22.19) | closed by decision D3 | `NODE_TOO_OLD` (`src/cli/main.ts`) | No undici downgrade; the spec owner states Node 22.19 for the REST path in section 14 |
| Q11 | Spec amendments for 12.7, 8, 3.2, 4, 5.4, 6.10, 9.2, 9.3, 10.3 | owned (spec owner) | `docs/dev-notes/phase1-requests-fix-round2.md` | |

Tally of the 145, each row counted once by the first word of its verdict: 47 fixed by earlier rounds, 11 fixed (or, for
O5, mitigated) in this triage (A3, C3, G5, I6, J4, M1, O5, P7, Q7, Q8, Q9; J5 and K4 are also partly fixed here), 24
owned by another closeout engineer or the spec owner, 33 deferred with a phase or owner, 10 by design, 19 obsolete and 1
closed by decision D3 (Q10).

## Request-file items not in the raw list

Items already covered above are not repeated (for example every "merge the codes" request is D9 or its section's row 1).

| File | Item | Verdict | Evidence or reason |
|---|---|---|---|
| requests-figma-extract | `normalize` dump shape notes (ancestors, motion, unknown fields) | fixed (consistent) | `src/figma/normalize.ts` keeps the richest ancestor copy; `MCP_ROOT_SYNTHESIZED` only for an incomplete dump |
| requests-runtime | ir 1 `PropertyGroup.attrs`; build 1 `groupAttrs: true` | deferred (Phase 3) | as B5 |
| requests-runtime | plan and figma 1 to 7 (footage scale, crop by matte and mask, setMatte, solids, styles, stops) | fixed | B3, B4; build rule 2 emits the crop mask (`src/build`); solids share one item |
| requests-figma | 2 extra import options passed by the CLI | fixed | `src/cli/import.ts` passes assetDir, keep, keepEmpty, noBoxSafety, rasterScale |
| requests-figma | 6 docs/figma-motion-map.json; 8 `FigmaMotionMap` in types.ts | deferred (Phase 3) | `DEFAULT_MOTION_MAP` is the map; nothing outside src/figma types against it |
| requests-figma | 12 `itemReverseZIndex` and `layoutPositioning` in `unknownFields` | deferred (Phase 2, ir owner) | Works through `unknownFields`; typing them is an IR change |
| requests-figma | 13, 15, 16 rasterize protocol, ancestors, extractor warning levels | fixed (informational, consistent) | |
| requests-plan | ir (a) `itemReverseZIndex`, `maskedBy` on Origin.figma; (c) skip AABB on precomp layers | deferred (Phase 2, ir owner) | as above; deviation 8 covers (c) |
| requests-plan | figma (a) STROKE_ALIGN_CENTERED beside an elliptical gradient no longer true | fixed | the planner takes the group geometry |
| requests-build | importers: box text anchor, markers off frame 0, image w and h | fixed | lottie answers in phase1-requests-lottie.md; `MARKER_MOVED`; `ASSET_SIZE_MISMATCH` |
| requests-build | CLI: `components` and `planner: null` build options | by design | stage build returns only ctOff, so the policy has no effect at build |
| requests-build | compare.ts marker array lengths with failure notes | fixed | `RUNTIME_NOTE` filter in `test/fake-ae/compare.ts` |
| requests-fake-ae | runtime 1 null solids | deferred (Phase 2) | F2 |
| requests-fonts | 2 `--rematch` flag | deferred (Phase 2) | `DoctorOptions.rematch` exists; no command-table entry yet |
| requests-fonts | 6, 7, 8 document metrics units, `stage: 'unresolved'`, `FontIndex.faces` superset in types.ts | deferred (ir owner) | Comments only, but every `types.ts` edit regenerates the schemas (they embed character offsets); bundle with the next ir change |
| requests-fonts | 9 to 12 importer and render use of the fonts API | fixed | `predictLines` passed by the CLI; `renderFonts` fields used by the projection |
| requests-lottie | optional fidelity-md check in `npm run check` | by design | `src/lottie/fidelity.test.ts` already fails on a stale docs/fidelity.md |
| requests-lottie | committed Lottie corpus test | deferred (fixtures owner) | Needs a vendored corpus |
| requests-raster | contract extensions and unverified items | fixed (contract) / deferred (D5) | |
| requests-render | 1 print/printErr hooks; 2 types members; 3 measured notes | deferred (D4); informational | |
| requests-svg | 3 NOTICE line for the SVG shadow filter recovery | fixed (triage) | `NOTICE` penpot line |
| requests-svg | 8 footage placement convention | fixed (triage) | I6 |
| requests-svg | 9 `SvgImportOptions` extras | by design | no types.ts change needed |
| requests-svg | 10 `--rasters` and `SVG_RASTER_DEFERRED` | deferred (Phase 2) | I5 |
| requests-wire | 13, 14 `--frame`/`--dir` naming, ledger user resolution | by design | docs/commands.md |
| requests-fix-round1 | 12 manifest `finalAlert` and `probeResults` path | fixed (triage) / owned (spec owner) | P7 |
| requests-fix-round2 | 14, 15 calibration keys; 16, 17 probe runs | owned (AE lane); 17 fixed (triage) as Q7 | |

## Verification

- `npm run check` on the shared tree (other engineers' work in progress included): typecheck, lint, ES3 gate, docs
  check and 907 tests, 906 pass, 0 fail, 1 skipped (`p02_gradients.aep` is not committed, as before).
- The triage changes alone, applied to a copy of HEAD (`git archive HEAD` plus only this triage's hunks, schemas
  regenerated for the `types.ts` comment): `npm test` 887 tests, 886 pass, 0 fail, 1 skipped. On that copy
  `test/figma/preview-integration.test.ts` (UI Card, Feature Grid, Motion against Figma at 2x, Root AABB) passes with
  the six vectors of A3 built as strokes.
- After Effects was not launched. `npm run build` was not run (see "Changes made").
