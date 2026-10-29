# Phase 1 requests from src/figma (importer, normalize, REST client, importMotion)

No new npm dependencies: src/figma uses ajv, svg-pathdata 9.0.0 (path parsing), undici (lazy, the proxy agent and fetch) and
node builtins, all installed.

## For the wiring step and the CLI owner

1. **importFigma is asynchronous.** The section 4 table lists `importFigma(scene, opts): AeirProject`, but the importer runs
   the two-phase rasterize protocol itself and `raster.rasterizePaint` returns a Promise, so the export is
   `importFigma(scene, opts?: Partial<FigmaImportOptions>, deps?: FigmaDeps): Promise<AeirProject>`. `aeb import figma` must
   `await` it. Please amend the section 4 row (and the commands doc if it states the signature).
2. **Extra import options** (src/figma/types.ts `FigmaImportOptions`, all optional): `assetDir` (where local rasters are
   written; the CLI should pass `work/<name>.assets/`), `created` (meta.created, for goldens), `keepEmpty` and `keep`
   (`--keep-empty`, `--keep`; passed through to the planner), `noBoxSafety` (`--no-box-safety`), `name`, `motionMap`,
   `rasterScale` (`--raster-scale`). `reference` is used as in ImportOptions; `''` omits a dump's exportPng plate.
3. **normalize returns the scene only**, as the contract says; its report lines are read with `sceneReport(scene)` (importFigma
   folds them into doc.report) or collected through `opts.report`. Fatal conditions throw `FigmaError` with `.code`
   (MCP_DUMP_UNKNOWN, MCP_DUMP_STALE, MCP_DUMP_INCOMPLETE, FIGMA_NODE_ID_INVALID, INPUT_UNREADABLE, ...) and `.items`.
   `normalize(dir)` reads an MCP dump directory, `normalize(file)` a REST nodes or file response (images.json and img/ resolved
   beside it, the file key inferred from `.aeb/cache/figma/<key>/...`), `normalize(object, { fileKey })` an in-memory payload.
4. **fetch** is exported as `fetch(opts: FetchOptions, deps?: RestDeps): Promise<FetchResult>`; `deps.report` collects report
   lines (FetchResult has no report field). Ledger helpers for `aeb figma ledger`: `ledgerStatus`, `mcpAdd`, `mcpCheck`,
   `parsePlanInfo`. The `--use-system-ca` re-exec of 9.3 is not in this module: the CLI command must re-exec Node itself;
   `--ca-file` and `NODE_EXTRA_CA_CERTS` are honored by the module.
5. **docs/report-codes.md**: rows in docs/dev-notes/phase1-codes-figma.md. test/report-codes.test.ts misses calls whose
   first argument is not the level (`report(ctx, 'warn', 'CODE')`, `reportOnce(ctx, key, ...)`); consider extending the scan.
6. **docs/figma-motion-map.json** (section 5.3) is not written (docs/ is not this module's). `DEFAULT_MOTION_MAP` in
   src/figma/motion.ts is the map, derived from test/fixtures/figma/motion/ (verified: easing applies to the arriving key,
   beziers read back with every easing, translations are offsets, SCALE_XY is a VECTOR, CUSTOM_SPRING is the
   duration-normalized spring with envelope exp(-7.4137 u) reproducing get_motion_context's linear() list within 1e-3).
   Whoever owns docs can serialize it.

## For src/ir (types, schema, lint)

7. **`FigmaScene.nodes: DocumentNode[]` is the wrong type.** `@figma/rest-api-spec`'s DocumentNode is the DOCUMENT root
   (`type: 'DOCUMENT'`, `scrollBehavior` required, children CanvasNode), so src/figma/scene.schema.json rejects every scene
   normalize produces (a FRAME root, older REST responses without scrollBehavior or absoluteRenderBounds, MCP-translated
   nodes). Please type it as a loose node (`SubcanvasNode | DocumentNode | CanvasNode`, or an own `FigmaNode` with only id,
   name, type required and additional properties allowed) and regenerate the schema. Until then normalize does not
   validate its output against scene.schema.json (it validates every dump reply against dump.schema.json).
8. **`FigmaMotionMap`** is named in the section 4 contract but not defined in types.ts; it is defined and exported by
   src/figma/motion.ts. Move it to types.ts if another module needs it.
9. **The lint AABB check reports errors on correct imports, and buildAe then refuses the document** (`IR_INVALID: lint found
   N error(s)`; seen on vlc_nesting2 and flutter_example_response, while the MCP research dump, which has no text, builds
   clean) (src/ir/lint.ts `localRect` compares path extents with the
   node's size box). Cases seen on the REST fixtures and documented in src/figma/import.test.ts `explainedAabb`:
   - text (the most common case: every auto-height box gets the safety extension): `doc.box.size` includes the fixed-box
     safety extension of 10.13 (the runtime reads the AE box from it), so the lint's box is `place.predicted.boxSafetyPx`
     too tall; in localRect use `h = doc.box.size[1] - (layer.place?.predicted.boxSafetyPx ?? 0)`;
   - REGULAR_POLYGON, STAR and ELLIPSE arcs baked from fillGeometry: the path lies inside the node box;
   - a rotated rounded rectangle baked as a path (unequal radii or skew): the rounded corners sit inside the rotated box;
   - an elliptical radial gradient group (10.12): lint takes the AABB of the inner path's AABB through the group's rotation,
     which over-estimates; transforming the path itself would be exact;
   - a STROKE_BAKED layer (strokeGeometry as a filled path): the outline extends half a stroke past the box.
   Suggested fix: for shape layers whose origin is Figma, compare the transformed node box `[0, 0, 2 * anchor]` (the
   importer's convention, anchor = [w/2, h/2] in layer px) instead of the geometry extents. The importer's own check
   (src/figma/aabb.ts, chained matrices against absoluteBoundingBox) is exact: 0.0016 px worst over the 493 fixture nodes.

## For src/plan

The importer writes the planner's input contract of src/plan/model.ts (containers as role 'group' layers with their frame
geometry and paints, the `■ BG` holder, leaf opacity on the layer, plain strokes with origin.figma.strokeAlign, image and
raster paints as fill items carrying origin.figma.paint). Observations from running every fixture through it:

10. **Crop mattes of footage.** planCrops builds a crop matte with `copiedTransform(consumer)` (the footage layer's own
    transform) holding the node-space crop path. A footage layer's transform maps image pixels into its parent (anchor at
    the image centre in image px, Scale = image scale x 100, the convention runtime/src/builder/70-footage.jsx and
    src/build/fixture-phase1.ts use: "the footage layer's Scale is the IR's transform.scale, written as given"), so the
    matte lands wrong whenever placement is not identity. The importer therefore builds image crops itself (a `» name crop`
    matte with the node's transform, helperOf the image, parent the image's parent) and sets `crop.matteLayer`, which
    planCrops skips. The same mismatch affects applyRasterize and applyFrameFootage: they keep the holder's node transform
    (anchor [w/2, h/2], Scale 100) on a footage layer whose pixels are `exportScale` times larger, which the runtime will
    show at the wrong size.
11. **Angular or diamond fills on containers** are not rasterized (planPaintRasters only looks at role 'content' leaves);
    the importer reports GRADIENT_RASTERIZED at level loss and leaves a first-stop fill.
12. `itemReverseZIndex` and `layoutPositioning` are left in `origin.figma.unknownFields` because maskSets reads the reversed
    stack from there.
13. rasterize decisions carry `paint` as an array of raw paints and `size` in comp px; the importer calls
    `rasterizePaint(paint, path, size, scale, { images })` and records `exportScale = scale * pixelScale` on the asset.
    frameFootage decisions get a plate of the frame's fills (the image paints and every fill below the topmost image, all of
    them when no bgLayer is planned) rasterized at `rasterScale / pixelScale` per comp px.

## For src/shared

14. **`bounds()` and footage layers.** `layerExtent` maps footage pixels through `crop.placement` into the layer's local
    space and then applies the layer transform; with the runtime's convention (the transform already maps image pixels)
    this applies the image scale twice. The planner sizes isolation precomps with bounds(), so a precomp holding a scaled
    image is mis-sized. Either drop the placement step for footage or settle the FootageLayer transform convention in 3.1.

## For the extractor (src/figma/extract/) and the capture step

15. normalize handles the ancestors that ride along in every nodes reply (it keeps the richest copy, since exportPng and
    the motion fields travel with one of them) and synthesizes a root only when none arrived (MCP_ROOT_SYNTHESIZED).
16. Extractor warning strings are forwarded as report items under their own code (`<CODE> [<node id>] <detail>`), with
    levels: FIGMA_PLATFORM_ERROR, MCP_GEOMETRY_DROPPED, MCP_REPLY_TRIMMED loss; MOTION_API_UNAVAILABLE, MCP_NODE_MISSING,
    MCP_TEXT_*, MCP_FONT_LOAD_FAILED, MCP_RASTER_FAILED warn; anything else info. The extractor owns their rows.
17. At the time of writing only `test/fixtures/figma/mcp/root/` is a complete dump (it imports with every layer on its
    absoluteTransform within 1e-3 px, schema-valid and lint-clean); `ui-card/` and `feature-grid/` hold a plan only and
    `motion/` a plan and one reply, so the ui-card import (fonts, images, masks, instances, motion on the MCP path) is
    untested against a real dump. src/figma/normalize.test.ts normalizes every directory under mcp/ that has a plan.json.
