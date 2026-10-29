# Phase 1 open issues (raw)

Every open issue the Phase 1 agents reported, in the order they finished (module agents, wiring, capture, integration, two fix rounds). Many were fixed by later agents; the closeout triage verifies each against the code. Review findings are in the workflow journal; the fix rounds report on them.

## figma extract (src/figma/extract/, src/figma/extract.plugin.js, src/figma/mcp.ts) (done)

- The CLI (src/cli/figma-mcp.ts) still has its own banner and refuses --next. The wiring step should switch it to mcpScript, nextStep and recordReply. This is in phase1-requests-figma-extract.md, and the README's paste loop describes the wired behaviour.
- The includeHidden default disagrees: the CLI flag makes it false by default, while the section 9.2 banner example and DEFAULT_ARGS say true. Someone needs to pick one.
- The DumpNode winding enum lacks NONE, so open subpaths are parked in unknown.*None until src/ir/types.ts and dump.schema.json are widened (request filed with the ir owner).
- AebPlan.args does not record variables, so nextStep takes it as an option. Nodes and image replies carry no args field, so the 'args match' staleness check can only compare planHash, fileKey and extractor.
- The section 9.2 CI check that the mock reproduces the committed fixture dump (test/fixtures/figma/mcp/root/) cannot be written until the capture step commits that fixture.
- Not verified against live Figma: the use_figma response size cap, timeout, whether the newer getStyledTextSegments fields are accepted, the Motion field shapes, and whether the `in` checks behave on real node proxies the way penpot's code implies. The first real capture will test these.
- Image hashes in vectorNetwork region fills are not collected by the plan op. nextStep adds any hashes it finds in saved node fills, strokes and segments, but not in vectorNetwork, so those images are never requested.
- Docs: the rows for the new codes are in docs/dev-notes/phase1-codes-figma-extract.md, waiting to be merged into docs/report-codes.md. scripts/build-extract.mjs's comment names `aeb figma mcp-script` (the command is `aeb figma mcp`); cosmetic, and mcpScript strips that comment.

## runtime (done)

- test/report-codes.test.ts fails until the wiring step merges the FOOTAGE_SIZE_MISMATCH row from docs/dev-notes/phase1-codes-runtime.md (the same file also gives revised meanings for LAYER_SKIPPED, EFFECT_SKIPPED, ASSET_MISSING, COMMAND_UNVERIFIED, FONT_SUBSTITUTED and TEXT_BASELINE_READBACK). The other undocumented codes in that test come from other modules.
- After Effects was not launched, so nothing here has run on 26.5. Unmeasured and modeled pessimistically: whether executeCommand reaches a comp that is not open in the viewer (P12), whether the style commands toggle when run twice (the runtime checks enabled first), whether alphaMode can be set on a source without alpha, and how CENTER and BOTTOM box text reads back.
- exportScale: the runtime does not compute 100*pixelScale/exportScale. It writes FootageLayer.transform.scale as given and only checks the imported pixel size. The importer and planner have to fold the factor (and footage-pixel anchors) into the IR; this is requested in phase1-requests-runtime.md.
- Export differences against expected.export.json that need build or fake-ae changes: a track-matte source reads enabled false (measured p10, not modeled in expected); the exporter writes text runs as full style segments while expected keeps the IR's sparse runs; the crop-matte fallback when the planner leaves L.matte unset; and the needs-human and AEB FAILED AT comp markers the runtime adds.
- The Mask Atom attributes (maskMode, inverted, locked) are only exported when AEB_EXPORT.groupAttrs is true, because ExportDoc.PropertyGroup has no attrs field yet. The ir owner has to add the field and the build has to set the flag.
- Gradient preset fallback: the runtime disables the failed G-Fill or G-Stroke and appends the first-stop stand-in at the end of the paint's own group. The spec only says the G-Fill is left; this is my reading, and the stand-in can sit below a later paint in the same group.
- Conservative mode (no measured calibration entry) now skips all box text alignment members (the pin, vertical alignment and auto-fit) and places box text by the readback solve. assumeDefaults restores them. This changes behavior at 24.6 and 25.1.
- dist/runtime is owned by the scaffold and was not rebuilt; `npm run build` is needed to sync it with runtime/dist. Text animators (Phase 2), update mode and delta export (Phase 3) are still not implemented.

## fonts (src/fonts, fonts/vendor) (done)

- docs/report-codes.md needs the 7 new rows plus the stage `fonts` added to FONT_SUBSTITUTED (docs/dev-notes/phase1-codes-fonts.md); until then test/report-codes.test.ts flags these codes.
- CLI `aeb fonts doctor` is still `missing(...)` in src/cli/handlers.ts; the wiring step should call doctor(doc, run) and write report.json and report.md (request 2).
- The spec names test/fonts/ae-baseline.test.ts and dist/vendor/ for the fonts; they live at src/fonts/ae-baseline.test.ts and fonts/vendor/. If dist/aeb.cjs is ever shipped outside the repo, scripts/build-dist.mjs must copy fonts/vendor beside it, or users set AEB_FONTS_VENDOR_DIR. The NOTICE font line and spec section 14 should name the versions and path.
- fonts/vendor adds 14 MB to the repo: 30 static TTFs plus the Inter variable fonts (1.8 MB, kept for the variable-stage tests).
- Inter 4.1 now sits in ~/Library/Fonts (installed 13:31 by another session or the user, not this task), so the premise that Inter is missing in After Effects no longer holds on this Mac. AE will find Inter after it rescans its fonts.
- Running the tests before one was switched to cacheFile null wrote ~/.aeb/font-index.json, the CLI's default cache. It is harmless; delete it to force a cold rebuild.
- Only the fonts this Mac ships were verified against Paradoximus's table (4 of 11: Arial, Times New Roman, Georgia, Verdana). Probe P3 (live AE) is still needed for the other faces and for auto width, auto height, CENTER overflow and line height Auto.
- The arbitrary-instance PostScript name does not apply TN5902's hashed form for names over 63 characters.
- predictLines is a simple greedy wrapper: Figma's rule for breaking an overlong word is unknown.

## render + raster (src/render/, src/raster/) (done)

- Not implemented: `--tint-substituted` (coloring substituted glyphs).
- Not created: the section 8 preview-contract CI over test/backends/* and the test/backends/missing-font/ fixture. Cross-backend agreement is tested on minimal.json only.
- pickBackend uses a built-in feature table until the lottie module's fidelity() is passed in through RenderOptions.fidelity or pickBackend's third argument; render never reads docs/fidelity.json.
- CanvasKit's emscripten stderr noise ('failed to open <0> as a font', 'Could not find <p>') leaks to the console. Request filed for src/canvaskit to take print/printErr hooks. src/canvaskit/types.ts also lacks members raster uses (Path.MakeFromCmds, Paint, BlendMode, MakeImage and others), which raster reaches through casts.
- Unverified in raster: the direction of the STRETCH imageTransform (fixture F1), the unit of a PATTERN paint's spacing (taken as node units), the hexagonal row offset, and premultiplied versus straight gradient interpolation. IMAGE paint filters are ignored.
- The diamond gradient is computed per pixel in JS, not with a Skia shader.
- Decisions the spec owner should confirm (written up in phase1-requests-render.md): compare's argument order (a = reference, b = candidate); CompareResult.pass = global gate AND every layer passes; COMPARE_LAYER_DIFF at level warn; renderFrames returns a RenderStream with extra fields.
- skottie-native loads fonts through data: URLs in fPath (origin 3), not resourcePath, because the spec's resourcePath route was measured not to work; the spec text should be updated.
- The FONT_SUBSTITUTED row in docs/report-codes.md needs its Stage column extended with render and preview. The blank rows BACKEND_CANNOT_SHOW, COMPARE_LAYER_DIFF and COMPARE_SIZE_MISMATCH need the filled versions from phase1-codes-render.md.
- Contact-sheet labels and headers print in capitals because the 5x7 font has no lowercase. sharp is never used for labels.

## figma-fixtures (test/fixtures/figma: screens/, motion/, README.md) (done)

- The two FILL button instances come out 152.5 and 155.5 wide, not equal. Figma still counts the 1.5px INSIDE stroke on 6:60 when sharing FILL space, even after strokesIncludedInLayout=false (heights did equalize at 41). I left this as Figma's real layout output and documented it.
- get_metadata (screens/page-metadata.xml) leaves out the children of the five tile groups, of the SVG icon frames, and of the whole Motion frame, and prints groups as <frame>. Anything that needs the full tree must use a use_figma dump (test/fixtures/figma/mcp/), not this XML.
- Server-side renders (download_assets, and by inference get_screenshot, which I did not test directly) composite transparent pixels onto canvas gray #F5F5F5. aeb render --compare against a get_screenshot PNG must mask or flatten transparency, and the UI Card's 32px shadow margin differs entirely.
- get_motion_context gives only CSS and motion.dev snippets, not raw keyframes. Raw tracks are in motion/plugin-keyframes.json, an extra file the task did not name. Animation styles (the caption's Opacity style) are not materialized in node.animations; only get_motion_context resolves them.
- Deleting the temporary staging frame (11:4) leaves the six exported PNG images in the file's image storage. They are unreferenced and harmless.
- Feature Grid tiles are plain frames, not component instances, chosen on purpose to keep the second import case simple (the figma-generate-design skill would otherwise componentize them). Design-system discovery was skipped because this is a scratch fixture file with no library.
- No report codes were emitted and no requests file was needed.

## fake-ae (test/fake-ae/) (done)

- Behaviors modeled without a measurement (P12 candidates): the null's solid source in a root Solids folder, IGNORE as the alpha default for a PNG without alpha, collapseTransformation refused on solids, nulls and raster footage, importAs refused when it is set (rather than only at importFile), the precomp-cycle wording, the names of a footage layer's four extra top-level groups (only the count of 15 is measured), and the 30 fps / 5 s of a COMP_CROPPED_LAYERS comp.
- Runtime: addNull now leaves 'Null N' solids in a root Solids folder, as AE does. 70-footage tidySolidsFolder covers solid layers only, so nulls need the same filing (written in docs/dev-notes/phase1-requests-fake-ae.md).
- To run the fixture check I ran npm run build:runtime once, which regenerated runtime/dist/*.jsx (the runtime module's output) from runtime/src as it stood at that moment. The runtime owner should rebuild from their own state before committing.
- expected.export.json still differs from the fake's export on two points at 26.5: a matte source reads flags.enabled false, and a crop-by-matte image reads flags.matte. Both were already reported by the runtime owner and belong to the build module.
- The SVG reader ignores transforms, rect rx/ry, paint servers and CSS classes (listed as unmodeled when met). This is enough for the probe SVG and the fallback path, not for arbitrary SVGs.

## build (src/build/), Phase 1 (done)

- Spec deviation: section 3.2 says buildAe applies only ctOff and refuses any other kind with BUILD_PLAN_DRIFT. Per the task, every known kind is now applied, and BUILD_PLAN_DRIFT covers only unknown kinds and two-phase decisions without their asset. The spec owner should update 3.2 or ask for the one-line filter in features.ts planAtBuild to be restored.
- Report-code rows for 5 new codes and 8 changed rows (BUILD_PLAN_DRIFT, STRICT_PROBES, LAYER_STYLE_SKIPPED, FONT_SUBSTITUTED, TEXT_BASELINE_READBACK, CALIBRATION_DEFAULT, CHUNK_OVERSIZE, PLAN_SKIPPED) are in docs/dev-notes/phase1-codes-build.md and still need merging into docs/report-codes.md. Until then test/report-codes.test.ts fails on them.
- The fake AE comparison of the full Phase 1 fixture is not a committed test in src/build, because it depends on runtime/dist, which another engineer is editing. I suggested to the fake-ae owner that phase1Fixture() become a golden there.
- expected.export.json predicts two runtime note texts: the conservative style skip in 90-effects styleSkipped and the missing-asset placeholder note in 70-footage. If the runtime changes either text or the note placement, src/build/expected.ts predictedNotes must change with it. Notes from failures (AEB FAILED AT and other needs-human notes) are not predicted and would show as a marker-count difference in compare.ts.
- The fake AE sizes non-PNG footage as 100x100 (FOOTAGE_SIZE_MISMATCH for the fixture's JPEG). This is a fake-ae limitation, requested in the dev note. compare.ts also does not yet compare ExportLayer.source.
- Mask attributes (mode, inverted, locked) are not in expected.export.json, because ExportDoc's PropertyGroup has no attrs field yet. This waits on the ir and runtime owners.
- Not verified and existing before this phase: keys inside `extra` PropertyGroup trees lose their easing handles in the BuildDoc, and whether compileAe writes ae blocks there was not checked.
- I did not launch After Effects (the task did not allow it). Everything here is verified only in Node and in the fake AE.

## lottie (done)

- docs/report-codes.md needs the rows in docs/dev-notes/phase1-codes-lottie.md. Five codes are new (LOTTIE_INVALID, LOTTIE_IMPORT_UNSUPPORTED, LOTTIE_IMPORT_REPAIRED, LOTTIE_ASSET_UNREAD, GLYPHS_MISSING). Six existing rows are empty and need filling (BACKEND_CANNOT_SHOW, EXPRESSION_KEPT, GRADIENT_ANIM_REJECTED, CT_FORCED_OFF, BAKED_TRACK, TEXT_RUNS_PREVIEW). IR_LOTTIE_UNSUPPORTED, EXPRESSION_DROPPED and FONT_SUBSTITUTED gain stage 'project'. Until then test/report-codes.test.ts fails for these codes.
- The skottie-native cells in docs/fidelity.json are 'likely' and the browser cells come from reading lottie-web's source; only the canvaskit column is measured. The render owner can measure the others with runProbes(renderFn).
- The render module currently uses its own built-in fidelity table (src/render/backend.ts) and does not read docs/fidelity.json. It should plug in lottie.fidelity and scanFeatures. It also needs to put font bytes under the fontAssets fName keys when glyphs are off or missing.
- Bodymovin 4.x legacy files in the corpus render differently from their originals on CanvasKit after the round trip. Whether Skottie's legacy handling or the importer is right could not be checked without a lottie-web run.
- Animated gradient stops keep only the first key (GRADIENT_ANIM_REJECTED), and text animator selector amount, ease and randomize are not in the IR. Both are reported as import losses, by design for v1.
- The spec names test/render/glyphs.test.ts and test/backends/group-opacity/, but those checks live in src/lottie (glyphs.test.ts, probes.ts, project.test.ts) because the test/ directories belong to other owners.
- dist/aeb.cjs bundles docs/fidelity.json, so npm run build must be rerun before the CI byte-identical check passes once src/lottie is wired into the CLI.
- The spec owner should update section 8: chars[] conventions are now measured; add the CanvasKit composition-glyph rule; layer styles are partial and mask expansion is not drawn on CanvasKit; group opacity R1 is done.

## svg (src/svg) (done)

- test/report-codes.test.ts fails until docs/dev-notes/phase1-codes-svg.md is merged into docs/report-codes.md: 25 new rows (24 SVG_* plus BACKGROUND_BLUR_ADJUSTMENT) and stage `svg` on 12 existing rows, several of which are blank today.
- The CLI command `aeb import svg` is still mapped to `missing(...)` in src/cli/handlers.ts; the wiring step needs to call importSvg (details in phase1-requests-svg.md). Optional `--force` and `--flatten-plain-groups` flags are not in the command table.
- Planner bug (src/plan/apply.ts, bundle branch of precompose): a member's track matte from outside the bundle is dropped and never moved onto the new precomp layer. It showed up on ignite005 (an inner-shadow leaf inside a masked group) before my workaround.
- Planner rule: a leaf whose helpers include an adjustment-layer bgblur plate is isolated when the leaf has effects, blend or opacity, so the plate blurs nothing inside the precomp. As a workaround the svg importer drops helperOf on such plates (keeps parent) and warns if a plate still ends at the bottom of a precomp. The planner should exempt role 'bgblur'.
- `--rasters` is reported as SVG_RASTERS_UNUSED and not implemented. The planner's rasterize/frameFootage decisions are reported as SVG_RASTER_DEFERRED and left vector, because importSvg is synchronous and raster.rasterizePaint is asynchronous.
- Convention question for the ir owner: footage layer transforms are written in AE's own terms (image-pixel layer space) with ImageCrop.placement set to identity; types.ts does not say which convention is intended.
- Blur multipliers (x4 layer blur, x2 background blur) and shadow softness (x1) are calibration defaults until probe P10 runs, so every blur and shadow size is assumed, not measured.
- Lines of one SVG text that start at different x become separate point-text layers (center/right alignment cannot be recovered from SVG); gradient text fills use their first stop.
- The task note says Inter is not installed, but Inter is installed in ~/Library/Fonts on this Mac and fonts.match resolves it. Tests use the vendored font index so they do not depend on the machine.
- Observation for the render/lottie owners, not verified further: in the canvaskit preview, white-to-transparent gradient bars on ignite008 render brighter than resvg draws them. The IR alpha stops are correct (0.36 to 0), so this looks like a projection/renderer gradient-alpha issue.

## plan (src/plan/) (done)

- test/report-codes.test.ts fails until docs/dev-notes/phase1-codes-plan.md is merged: 21 existing blank or narrower rows filled, 19 new codes including the 4 PlanError codes.
- Spec deviations to fold into ARCHITECTURE.md (listed in phase1-requests-plan.md): `+` combine refuses INSIDE strokes; the OUTSIDE complement mask set covers only one outer subpath with holes, so 10.11's 'deeper nesting alternates again' has no ADD-only realization and other shapes use the duplicated-fill matte; frameFootage without an asset uses placeholder footage instead of throwing; the layer budget refusal is checked before the combine policy; PASS_THROUGH_AS_NORMAL is reported only when observable; FRAME_BG_OMITTED comes from guide or skip materialization.
- The layer budget's warn threshold (150) has no decision kind to carry it, so planIsolation cannot report it; the CLI dry-run banner should print it.
- The importers disagree on crop.placement (src/svg writes identity, src/figma writes image px to node px), and shared.bounds() applies placement on top of a transform that already carries it. The planner measures footage itself and depends on placement only in one crop-region fallback. ir and shared owners should settle the convention in types.ts and bounds.ts.
- Shared component comps are named after the first instance (the component's own name is not in the IR). The comp id is derived in applyPlan from componentId plus a subtree signature, because the precomp decision has no comp-id field.
- Nothing was pixel-checked in After Effects (no AE launch was allowed). The constructions rest on probes p05, p10 and p12, but the per-side bands, coverInner, the complement masks and isolation-precomp sizing are verified only structurally and through lint's AABB checks. The fake-AE goldens the spec names (faded-panned-crop, OUTSIDE ring) belong to test/fake-ae and were not added.
- A raster plate for an unbuildable gradient is placed below its shape whatever the paint order. Isolation precomp sizing pads text by 1 em because point-text ink is predicted, not measured.
- Edge case: a ctOff whose identical id is already in doc.plan is not re-emitted (3.2 idempotence), so CT re-enabled by a human after an earlier ctOff would not be forced off again at build.
- src/build's createRequire loader works with src/plan on Node 25 and the build tests pass with the planner present; a static import is still the cleaner wiring for the bundled CLI.

## figma (src/figma/ except extract/ and mcp.ts): normalize, importFigma, importMotion, REST client with ledger/cache/proxy (partial)

- Blocks REST builds: src/ir/lint.ts reports AABB_MISMATCH errors on correct imports, so buildAe refuses them (IR_INVALID). Cases: text boxes, where box.size includes the 10.13 safety extension (most text imports hit this); baked stars, polygons and arcs; rotated rounded paths; elliptical-gradient groups; baked stroke outlines. The fix is requested in phase1-requests-figma.md item 9; the importer's own chained-matrix AABB check is exact.
- src/figma/scene.schema.json is generated from FigmaScene.nodes typed as the REST DocumentNode (the DOCUMENT root), so it rejects every real scene. normalize does not check its output against it; an ir type change is requested.
- importFigma returns Promise<AeirProject> (rasterizePaint is async), unlike the synchronous signature in the section 4 table; the CLI must await it.
- Cross-module mismatch on how a footage layer's transform is read. The runtime and the build fixture treat it as mapping image pixels; src/plan (cropMatte, applyRasterize, applyFrameFootage) and shared.bounds read it as node space. The importer builds its own image crops with crop.matteLayer set so the planner skips them, but the planner's raster plates and frame footage may land at the wrong size in AE (requests items 10 and 14).
- Angular or diamond fills on containers are not rasterized: the planner only rasterizes leaf paints, so a first-stop fill stands in and GRADIENT_RASTERIZED is reported as a loss.
- The ui-card, feature-grid and motion MCP dumps under test/fixtures/figma/mcp/ were still incomplete when I checked (plan only, or one reply), so importing the UI Card through the MCP path (fonts, images, masks, instances, Motion on real dump data) is untested. Only the research root dump is verified.
- Figma Motion: ROTATION and the named spring presets (GENTLE, QUICK, BOUNCY, SLOW) are not covered by the fixture and carry MOTION_MAPPING_UNVERIFIED or SPRING_PRESET_UNVERIFIED. CUSTOM_SPRING is verified only at bounce 0.45. docs/figma-motion-map.json was not written: DEFAULT_MOTION_MAP in motion.ts is the map.
- Not implemented: --hard-wrap (HARD_WRAP_SKIPPED); text underline and strikethrough helper shapes (decoration is recorded on runs); the Motion Tile repeat for TILE images (one tile, IMAGE_TILE_SINGLE); image filters (IMAGE_FILTERS_DROPPED); fetch --rasters (FIGMA_RASTERS_DEFERRED); the --use-system-ca re-exec (left to the CLI); live checks of the undici proxy and CA path (only mocked fetch was tested).
- Report codes: the new rows (and fills for existing empty rows) are in docs/dev-notes/phase1-codes-figma.md. test/report-codes.test.ts misses codes emitted as report(ctx, level, code), so its failure list understates what src/figma emits.

## wire (done)

- `aeb figma mcp` crashes inside a CJS bundle (dist/aeb.cjs): src/figma/mcp.ts computes SCRIPT_PATH from import.meta.dirname when the module loads, and esbuild leaves import.meta empty, so it throws 'The "path" argument must be of type string'. The CLI already passes scriptPath, so only that default needs a guard. Requested from the figma extract owner in phase1-requests-wire.md.
- dist/aeb.cjs was not rebuilt (dist/ belongs to the scaffold): `npm run build` must run before the CI byte-identical check passes. A dist/aeb.cjs shipped outside the repo also needs AEB_VENDOR_DIR (CanvasKit, lottie-web) and the fonts/vendor folder beside it.
- src/figma/deps.ts loadDeps throws inside the bundle (new URL(spec, import.meta.url)). The CLI does not use it any more, but library callers inside the bundle would hit it.
- Spec deviations to fold into ARCHITECTURE.md sections 5.4 and 9.2 (details in docs/dev-notes/phase1-requests-wire.md): hidden nodes dumped by default plus a new --skip-hidden flag; new --record flag on figma mcp; new --force and --flatten-plain-groups on import svg; Asset.path relative to the IR's folder; import png goes through importSvg, so meta.source.kind is 'svg'; verify --against ae returns { frames } for several frames; preview always writes preview/preview.html under the working directory.
- Not implemented in the modules, so the CLI reports FLAG_NOT_SUPPORTED: aeb import figma --outline-missing and --fallback svg, aeb render --tint-substituted.
- aeb evidence ingest compares frames on the global gate only: it has no IR for per-layer rects. aeb verify --against ae gives the per-layer scan.
- test/report-codes.test.ts (not owned by this step) misses codes emitted as report(ctx, level, code) in src/figma. Their rows are merged anyway.
- Not verified live: aeb figma fetch against the real Figma API (only the no-token error and --dry-run were run), and aeb preview --serve held open (the test closes it straight away through AEB_SERVE_ONCE=1).
- aeb figma ledger writes report.json and report.md into ~/.aeb beside the ledger, as the report contract places them; a bundle smoke run created them in the real ~/.aeb and I deleted them. ~/.aeb/font-index.json, written by the fonts module's default cache, was left in place.
- The phase1-codes-*.md dev notes are merged and can be deleted after review. Some old rows with blank cells remain for codes no source emits (HTTPS_PROXY, NODE_OPTIONS, TEXT_DOCUMENT and others); the report-codes test does not require them.

## capture (done)

- No mock test covers the cold-page image path: test/figma/mock-plugin-api.ts resolves every hash immediately. A case where getImageByHash returns null until the root page is switched would lock in the image.ts fix. test/figma/ is outside this module's paths.
- The plan and nodes replies were captured with the extractor build before the image.ts fix; only the image reply uses the rebuilt script. Re-capture if the fixtures must come from a single build.
- capture.ts record reads the Claude Code agent transcript, so a human reproduces the capture through `aeb figma mcp` and saves replies manually.
- These fixtures exercise no exportPng rasters (rasterIds empty), no omitted:'size' image and no variables:true dump.
- The reply `chars` field is a few characters below the true serialized length. It is minor, but consumers should not treat it as exact.

## preview-integration (partial)

- Root (1:2) has no reference PNG in test/fixtures/figma/screens/, so it was imported and validated (AABB under 0.0001 px) but never pixel-compared.
- The global 16 px window gate fails on every compared frame (UI Card 121/28 and 216/56, Feature Grid 85/28 and 128/56, Motion 103/28 and 135/56). The causes are text rasterization differences (Figma's glyph stems are heavier, with other sub-pixel placement) and, on the UI Card, the drop shadow showing in the rounded corners (FRAME_EFFECT_APPROX). The gate needs recalibrating on Figma exports (12.7 already flags this for R1), or text should be masked at the window gate.
- At 1x, five UI Card layers (Progress Header 4.67%, Badge 4.58%, Glass Chip 3.77%, Header 3.31%, Stats Bar 2.25%) and the Motion Card (2.26%) fail the per-layer gate. The cause is text rasterization plus a font-version difference: Figma's Inter is not Inter 4.1, and string widths differ by up to 1.6 px. No report code covers this. At 2x everything passes except the UI Card Header (TEXT_RUNS_PREVIEW).
- Feature Grid tile body 7:23 wraps onto two lines in the preview, and would in AE too: Inter 4.1 needs 139.5 px of advance in a 139 px box. It is now reported as TEXT_REFLOW_RISK (warn) but not fixed. A sub-pixel box widening needs a TextPlacement field (ir owner) so lint can subtract it.
- The blurMultiplier default of 4 renders about three times blurrier than Figma on Skottie (sigma = 0.3 x blurriness): Figma's radius 14 measures as sigma about 5 px. Probe P10 must measure AE's own conversion; calibration.json was not edited.
- aeb render --compare and aeb verify always compare frame 0. A Figma Motion export is the resting state, so the Motion frame was compared at frame 59 through a scratch script and the committed test. A --compare-frame flag is requested from the spec owner.
- Inter 4.1 is installed on this Mac, so the import and the doctor report FONT_RESOLVED there. The FONT_SUBSTITUTED path was only exercised by pointing HOME at an empty folder.
- --backend browser (lottie-web) drew no box text for the UI Card. Auto no longer picks the browser for Figma scenes, but the browser backend's text path needs investigating by the render owner.
- Spec updates are requested in docs/dev-notes/phase1-integration-notes.md: the Figma LINE stroke convention (stroke on the -y side, caps inside the length), Figma's per-segment dash fitting (STROKE_DASH_APPROX), and the auto backend rule now driven by the measured fidelity table.
- AABB lint still leaves point text and layers inside precomps without a Figma box unchecked (17 on the UI Card, 4 on Feature Grid, 6 on Motion).
- npm run build regenerated runtime/dist from the current runtime/src, which is the runtime owner's in-progress state. After Effects was not launched, so nothing was verified on 26.5.

## ae-integration (partial)

- UI Card's rounded corners (radius 24, smoothing 0.6) are not clipped in AE or in the preview, because the top-level frame becomes the main comp, which is a plain rectangle, so the banner gradient fills the square corners. It is now reported as the new loss code FRAME_CORNERS_UNCLIPPED. A fix needs an importer or planner decision (for example a Stencil Alpha layer at the top of the comp, or a rounded track matte over the children) plus a Lottie projection for it.
- Three UI Card text layers fail the 0.02 per-layer gate at 1x against Figma: Badge 6:9 5.20%, Progress Header 6:51 3.10%, Header 6:14 2.44%. Against the preview, Glass Chip 6:11 also fails (2.19%), because the preview cannot draw the background-blur adjustment layer. Text placement itself is right (ink boxes identical, centroids within 0.4 px); the misses come from 1x glyph rasterization and the Inter version difference. The 16 px window gate (28) fails on UI Card (121) and Feature Grid (56) for the same reason. The gate needs recalibrating for text, or text should be masked at the window gate.
- Calibration was not changed (calibration.json is off-limits). This run measured AE blur sigma as 0.2625 x blurriness against Figma sigma of about 6.45 for radius 14, so effects.blurMultiplier should be about 1.75 instead of the default 4. Until it changes, every layer blur in AE is roughly twice as soft as Figma's (still reported as CALIBRATION_DEFAULT). bgBlurMultiplier, shadowSoftnessMultiplier and shadowOpacityScale were not measured.
- Root (1:2) has no Figma reference PNG, so it was compared only against the preview (identical: global 0, window 0) and checked through validate's AABB check (under 0.0001 px).
- Offset Paths Miter Limit is now written before Line Join on the assumption that AE hides it the same way as on strokes; that is not measured, and the fake models the trap for Stroke and G-Stroke only.
- The text box widening (new optional field TextPlacement.predicted.boxWidenPx in src/ir/types.ts, schemas regenerated) and the repeatEdge change in src/figma, src/svg and src/lottie were made outside the step's own module and should be reviewed by the ir, figma, svg and lottie owners. The spec text (10.13 text placement, the Lottie effects mapping) should mention both.
- --backend browser and the Motion frame were not part of this step. Motion (9:4) was not built for AE; the task named only UI Card, Feature Grid and Root.
- The evidence lives under handoff/*-0N, which is gitignored. The scratch scripts used for the fake run, the Figma compare, ink centroids, the blur fit and the gradient check are not committed; they are in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/aeint/.

## fix-round-1 (partial)

- Research fixture REST twin (finding 17) not fetched: it needs one Tier 1 REST call with the user's token; spending the user's budget is left to them. The Phase 1 exit row stays open.
- The nine section 12.3 prior-art fixtures need Figma captures (MCP and REST budget) and are not created; test/backends/group-opacity was not created. The seven 12.2 fake-AE goldens and test/backends/missing-font were added. A spec request asks to schedule the rest.
- Phase 1 exit (finding 24) still partial. The window gate fails on text-bearing frames; a spec decision on masking text at the gate is requested. Layer blur calibration (blurMultiplier) is still the default; three measurements disagree and P10 is needed. The live AE FONT_SUBSTITUTED path is unexercised because Inter 4.1 is in ~/Library/Fonts and removing it would change the user's system.
- fonts/vendor/ is still untracked in git and must be committed together with the dist font subset; dist now copies Inter and Roboto faces from it.
- The browser backend (lottie-web) draws no text for a substituted face (todo test) and no box text on the UI Card; fidelity.json now marks box text on the browser as 'no'.
- The glass chip's partly transparent interior pixels in AE frames persist (1453 px). The plate grown by three sigmas did not change them; the cause is unknown.
- Minor findings deferred: point-text justification from auto layout (needs extractor fields and a re-capture); the fontkit-versus-Figma ink and aeAscent cross-check; the font-index cache for the Windows registry (AEB_NO_REGISTRY=1 added instead); the 1 to 3 px clipping-frame size rule and the zero-area clip skip; manifest options.finalAlert and the probe-results path; mergePathShapes is not wired into combine or SVG.
- AE behaviours this round relied on are recorded only in the notes, with no committed probe: AE's blur sigma factor of 0.2625 and the effect of Repeat Edge Pixels on shape layers.
- scripts/ was edited for build wiring (fileURLToPath roots, the ES3 gate failing on zero files, build-extract exit code and banner, build-dist copying the extractor and fonts); the changes are listed in phase1-integration-notes.md for the scaffold owner.

## fix-round-2 (partial)

- Not built, documented in the FRAME_CORNERS_MATTE row and requested (item 13): the rounded root clip still leaves a 1 px pale fringe on the corners. The fix is a Stencil Alpha layer or a precomp with a layer mask; it needs planner, runtime and projection changes plus a live run of its own.
- Reported, not fixed: the glass chip interior alpha deficit. EVIDENCE_ALPHA_HOLE now flags 1,453 px at alpha 250 to 254. The AE probe that would explain it was not run, because this round allows one live script. Requested as item 16.
- calibration.json was not edited because it is outside this round's files. effects.aeBlurSigmaFactor@26.5-mac=0.2625 is requested, and the code reads the key once it exists. effects.blurMultiplier stays at the default 4; 1.75 is filed as the measured candidate. Until P10 runs, the glow 6:56 fails the AE-vs-Figma geometry check.
- Root and Feature Grid were rebuilt with the current tree and passed the fake AE at four versions, but only the UI Card ran live this round. The newest live evidence for Root (root-02) and Feature Grid (feature-grid-03) predates fix round 1, as the integration notes say.
- Phase 1 exit stays partial. The 16 px window gate fails on 1x text in every compare (UI Card AE vs Figma 99/28; layers 6:9, 6:51 and 6:14 are 1x text). The decision on masking text at the window gate (round 1 item 5) is still open. The subtitle 6:20 sits 1.35 px off because Inter 4.1 is wider than Figma's Inter.
- The two-run TEXT node was not added to the Root dump. UI Card 6:20 stands in for it (request item 8).
- The saveFrameToPng matte behaviour is recorded in docs/research/ae-26.5-phase1-measurements.md M4, but not as a probe row in probes/ae-26.5-macos/REPORT.md, which is outside this round's files.
- Shared component comps are named after the component only when the component node is in the scene; the REST components map name is not read yet.
- fitBoxText counts no ink band for an empty paragraph, so it can undercount lines (not fixed). The browser backend's line breaks are not fitted.
- On Node 20 the REST path (undici 8.12.3 needs 22.19) now refuses with NODE_TOO_OLD. Pinning undici 7.x would need a package.json change by the scaffold owner (request item 10).
- Spec owner needs to amend sections 12.7, 8, 3.2, 4, 5.4, 6.10, 9.2, 9.3 and 10.3 per docs/dev-notes/phase1-requests-fix-round2.md. That includes the AE-vs-Figma exit row and the CompareResult `pass: boolean | null` contract change.
