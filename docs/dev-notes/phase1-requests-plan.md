# Phase 1 notes and requests from src/plan

src/plan delivers the section 4 contract: `planIsolation(doc, opts): PlanDecision[]` and `applyPlan(doc, decisions):
AeirProject`, from `src/plan/index.ts`. Extra exports: `PlannerOptions` (PlanOptions plus the optional import flags
`keepEmpty`, `keep`, `rasterScale`, which `ImportOptions` callers pass straight through), `STAGE_KINDS`, `ctViolation`
(the CT rule), `decisionId` (the id formula, for importers that record their own decisions), `PlanError` (codes `PLAN_ASSET_MISSING`, `PLAN_TARGET_MISSING`, `PLAN_INVALID_DECISION`,
`LAYER_BUDGET_REFUSED`) and `PLAN_CODES`. Report-code rows: phase1-codes-plan.md.

## How it works

- planIsolation clones the document and, every time a rule needs a decision, emits it and applies it to the clone at once
  (simulation), so later rules see what earlier ones made. applyPlan(doc, decisions) on the real document reproduces the
  clone. Nothing reads the clock or a random source: new layers, comps, folders and footage get `cl:` ids derived from a
  sha256 of what they are for (ULID-shaped, isClId accepts them); decision ids are sha256(kind, target, canonical params as
  emitted, before a caller fills an asset id).
- Idempotence (3.2): a decision whose id is in doc.plan is never re-emitted; the kinds that materialize once per target
  (precomp, clipPrecomp, mattePrecomp, guide, stroke, crop, skip, framePaints, frameFootage, rasterize, combine, flatten)
  are never emitted twice for one target; every rule reads the materialized state. Tested:
  planIsolation(applyPlan(doc, planIsolation(doc))) is [] at every stage, applyPlan with a list already in doc.plan
  returns the document unchanged, and planning twice gives equal lists.
- Stages: `import` may emit every kind; `motion` only precomp (layers with `isolate: 'auto' | 'precomp'`, and a guide
  handle whose opacity a motion pass animated), ctOff, helperBundle and groupOpacity; `build` only ctOff.
- Order at import: no-paint skips; `--flatten-plain-groups`; `+` combines; the layer budget; `*` rasters and unbuildable
  paints; frame paints and image-filled frames; stroke constructions; image crops; helper bundles; then per container from
  the deepest out: leaf opacity (group opacity or bundle precomp), mask sets and mattes, the container's own clip precomp,
  isolation or component precomp, matte precomp or guide; last the CT rule on precomp layers that already existed.

## What build must do with each decision kind

applyPlan materializes every decision into ordinary IR fields, so build never interprets doc.plan: it emits the IR. At
stage build planIsolation returns only `ctOff` (CT_FORCED_OFF); build applies the list through applyPlan and emits the
result. (src/build/features.ts planAtBuild applies every known kind through applyPlan; that is compatible, since only
ctOff comes back.) What each kind leaves in the IR, which the emitter and runtime must build:

| Kind | What applyPlan leaves | What build emits |
|---|---|---|
| `ctOff` | `ae.collapse` deleted on the precomp layer | nothing for CT (collapseTransformation is written only when `ae.collapse === true`) |
| `precomp` | a new comp in `doc.comps` (whole-pixel size, `folder` = the `Precomps` folder under the main comp's folder, `origin.figma.absoluteBoundingBox` = the Figma box of its (0, 0) when the lifted space is only translated); the members moved into it in stack order, re-based by `-offset`; one `PrecompLayer` where the topmost member was: for a container the container's id, name, parent, transform (anchor replaced so the pivot stays put), opacity, blend, effects and matte; for a bundle a new `cl:` id with anchor at the comp centre and position = offset + centre; `ae.collapse: true` only when params.ct; component comps are shared by identical instances (two precomp layers naming one comp) | the new comp (appended to doc.comps; the runtime creates every comp up front in 40-project, so the order does not matter) and the precomp layer with `comp` and `ae.collapse` |
| `clipPrecomp` | as precomp with offset 0, size = the frame size ceiled to whole pixels, anchor = exact half size, CT off, and when the frame is rounded one mask `{ mode: 'ADD', derivedFrom: 'clip', id: '<layer>#clip' }` on the precomp layer | the mask like any other |
| `mattePrecomp` | as precomp (sized like an isolation precomp), plus `matte` on the precomp layer | as precomp, then the track matte |
| `matte` | the mask layer renamed `▨ <name>`, role `matte`, shy, label 3, moved directly above its top-most consumer; `matte: { source, type }` on every consumer; a VECTOR mask's paints opaque, its opacity 100 and effects removed | `setTrackMatte` per consumer after the whole comp exists (one matte, many consumers, measured p10); leave the matte's `enabled` alone |
| `guide` | the container as a shape layer `▽ <name>`: one group with a rectangle `rect` and a fill at opacity 0, `ae.guide`, `ae.enabled: false`, `ae.shy`, label 5, opacity 100; children keep `parent` | as any shape layer; parenting with setParentWithJump |
| `framePaints` | `» <frame> bg` (role bg, label 16, helperOf and parent the frame, identity transform) directly below the frame's bottom-most descendant; `» <frame> stroke` (role framestroke, label 6) directly above its top-most descendant (the main frame: index 0); the frame's paints moved out of its contents | as shape layers |
| `frameFootage` | a `Footage` (`file`, or `placeholder` when the asset is missing) and a footage layer `» <frame> bg` at the bottom of the frame's range whose transform maps image pixels to the frame (Scale = 100 * pixelScale / exportScale), `crop: { mode: 'STRETCH', placement, by: 'matte', maskPath, matteLayer }` and `matte`, the crop matte `» <frame> crop` above it, and (bgLayer) `» <frame> fill` above that with the non-image fills; on the main frame the `■ BG` holder itself becomes the footage layer | footage import and the layer; the crop by its track matte |
| `crop` | by matte: `» <name> crop` (role crop, label 3, shy, helperOf the image, parent = the image's parent, the image's frame-0 transform, the crop region in image pixels) directly above the image, `crop.matteLayer` and `matte: { source, type: 'ALPHA' }` on the image; by mask: `crop.maskPath` filled (image pixels), no `masks` entry; none: nothing | matte: the track matte; mask: one ADD mask from `crop.maskPath` (runtime request 3 already does this) |
| `stroke` | a-mask: stroke widths doubled (keys and `ae` speeds scaled), masks `derivedFrom: 'fillGeometry'` appended, `origin.figma.strokeTrick: 'mask'`, or with no masks a `▨ <name> fill` matte above the layer (ALPHA); coverInner: fills listed before strokes in each group, widths doubled; a-helper: `» <name> stroke` (role stroke, parent and helperOf the primary, identity transform, complement masks, `strokeTrick: 'helper'`) directly above the primary, the primary without strokes (stroke-only nodes: masks on the layer itself); per-side: `» <name> border` with filled band rectangles and masks; center: nothing | masks and contents as any layer |
| `groupOpacity` | the layer's opacity track moved onto its root group's `transform.opacity` (a wrapper group `<layer>#opacity` when the root group already fades), layer opacity 100 | ADBE Vector Group Opacity |
| `helperBundle` | `helperOf` (and a missing `parent`) on the listed helpers | nothing beyond the fields |
| `skip` | the layer (and descendants) removed, mattes naming it dropped | nothing |
| `rasterize` | requires `params.assetId` (PLAN_ASSET_MISSING otherwise). Whole node (`paint: null`): the layer replaced by a footage layer with the node's id (subtree removed, effects removed because the export carries them), transform in image pixels, `crop: { mode: 'STRETCH', placement, by: 'none' }`. Paint: the layer replaced by footage plus a `» <name> crop` matte when the paint was its only paint, else a `» <name> fill` plate (helper, parent the primary) below the primary with its crop matte | as footage and track mattes |
| `combine` | coverInner: the container replaced by one shape layer (same id, role content, label 8), one shape group per member with the member's transform and opacity; refuse: nothing | as any shape layer |
| `flatten` | the group removed, its children re-parented to its parent and translated by its offset | nothing |

Footage convention used everywhere above (runtime request "plan and figma" 1, and what src/figma does): a footage layer's
own space is the image's pixel grid; its transform carries the placement and the export scale; `crop.placement` (image px
to node px) and `crop.maskPath` (image px) describe the same mapping.

## Input contract for importers (src/plan/model.ts header; src/figma and src/svg already follow it)

- One comp per root frame, a flat AE stack (`layers[0]` on top). A Figma container (GROUP, FRAME, SECTION, COMPONENT,
  COMPONENT_SET, INSTANCE) is a layer with role `group` (kind shape or null) whose children carry `parent` = its id and
  positions in its local space (origin at the node's top-left, anchor [w/2, h/2]). Its own fills and strokes are its
  `contents` (one group with the frame geometry and the paint items; the geometry is there even without paints, so clip
  masks and guides can be built). Where the container sits in the stack does not matter; the planner places frame
  helpers by the range of its descendants.
- The main frame's paints: a role `bg` layer whose origin.figma.nodeId is the comp's node id (`■ BG`), at the bottom.
- A leaf node is one role `content` layer; node opacity is the layer's `opacity`; strokes at the Figma weight as plain
  strokes, `origin.figma.strokeAlign` naming the alignment (frame strokes default to INSIDE); `individualStrokeWeights`,
  `cornerRadii`, `cornerSmoothing`, `isMask`, `maskType`, `clipsContent`, `componentId`, `overrides`, `blendMode` in
  origin.figma; `flattenedPath` for booleans (used for INSIDE and OUTSIDE masks when the contents hold merge items).
- An image fill on a container or on `■ BG`, and an angular, diamond or over-16-stop gradient on a leaf, are fill items
  whose `origin.figma.paint` is the raw paint (the planner emits frameFootage and rasterize for them).
- Children are stacked in Figma's drawing order: reversed for `itemReverseZIndex` (10.23). The mask sibling rule reads the
  Figma child order from the stack and `origin.figma.unknownFields.itemReverseZIndex` on the container.
- Importer helpers carry `helperOf` (and `parent` per the decisions row Importer helper layers); background-blur plates
  are role `bgblur` adjustment layers parented to their node: the planner keeps them out of bundle and container precomps.
- `--keep` selectors are passed as `opts.keep`: a layer name, `#<nodeId>`, or a layer id (`fig:`, `cl:`, ...).
- Hidden containers: AE parenting does not hide children, so the importer disables a hidden container's descendants
  itself (src/figma markHidden does); the planner does not propagate visibility.

## Deviations from the specification (to fold into ARCHITECTURE.md)

1. `+` combine (10.7) refuses a member with an INSIDE stroke (STROKE_NEEDS_OWN_LAYER) instead of converting it to
   fill-above-stroke: a 2x stroke under an opaque fill shows only its outer half, which renders an OUTSIDE stroke. OUTSIDE
   strokes on opaque NORMAL fills are converted.
2. The OUTSIDE complement mask set (10.11) is built only for one outer subpath with holes. Two outer subpaths ADD-inverted
   union to the whole plane, and an island inside a hole needs a SUBTRACT, which lint rejects on a helper (IR_MASK_MODES);
   those topologies, like ambiguous containment, use the duplicated-fill matte (ALPHA_INVERTED) with STROKE_MASK_COMPOUND.
   "Deeper nesting alternates again" in 10.11 has no ADD-only realization.
3. frameFootage (10.22): `bgLayer` is set only when every non-image fill sits above the image fills; otherwise the raster
   carries every fill (a solid under a transparent image would otherwise cover it). src/figma rasterizes accordingly.
4. frameFootage without an asset is materialized on placeholder footage with an IMAGE_RASTERIZED loss line instead of
   throwing (only `rasterize` throws, as 3.2 says): a failed frame raster then does not leave the whole import unplanned.
5. The layer budget (10.18): the refusal is judged on what the import would build (after skips and requested `+`
   combines) before the combine policy runs; the combine policy combines vector-only groups deepest first until the comp
   fits. The warn threshold has no decision kind to carry it: the CLI's dry-run banner should print it.
6. Masks (10.10): the sibling sets are disjoint (penpot's rule), so "a consumer with more than one mask node below it"
   cannot arise; what does arise is a consumer that already carries a track matte (an image crop, a stroke fallback) or is
   a container, and those are precomposed (MATTE_PRECOMP). Container consumers are always precomposed, not matted layer
   by layer, so partial-alpha masks composite exactly.
7. PASS_THROUGH_AS_NORMAL is reported only when it is observable: a pass-through container that became a CT-off precomp
   holding a blended layer. A guide handle keeps pass-through semantics (its children blend with the backdrop directly).
8. Precomp layers whose comp is larger than the node by design (isolation precomps include render bounds; clip precomps
   are whole pixels) drop `origin.figma.absoluteBoundingBox` so lint's AABB check does not compare the union with the
   node's box; the members inside are still checked against the precomp's comp box.
9. Shared component comps (`--components shared`): the `precomp` decision has no comp id, so applyPlan derives it from
   the componentId and a signature of the members' normalized subtree; the planner gives the first instance
   COMPONENT_PRECOMP and an instance whose signature differs COMPONENT_NOT_SHARED. The shared comp is named after the
   first instance (the component's own name is not in the IR).
10. FRAME_BG_OMITTED for a non-clipping frame without fills is reported when its guide is made; for the main frame it is
    the reason of the `skip` of the empty `■ BG` holder.

## Requests

- **ir**: (a) type `itemReverseZIndex?: boolean` and `maskedBy?: string` on `Origin.figma` (now read from
  `unknownFields.itemReverseZIndex`; the planner computes the sibling sets itself); (b) lint IR_MASK_MODES: see deviation
  2, no change needed if the spec text is updated; (c) consider skipping the AABB check on precomp layers instead of
  relying on deviation 8.
- **shared**: `bounds()` maps a footage layer's corners through `crop.placement` and then through the layer transform.
  Under the footage convention the runtime and src/figma use (the transform already carries the placement) that applies
  the placement twice; plan measures footage itself (`[0, 0, source.width, source.height]` padded by effects). bounds()
  should drop the placement (or the convention should be written into 3.1 one way or the other).
- **build**: nothing required; stage build returns only ctOff. loadPlanner's createRequire of `src/plan/index.ts` works on
  Node 25 (require of an ES module with type stripping); a static import remains the cleaner wiring for the bundled CLI.
- **figma**: (a) the STROKE_ALIGN_CENTERED loss for a stroke beside an elliptical gradient is no longer true: the planner
  takes the geometry of the group that holds the stroke, so INSIDE and OUTSIDE get construction (a) there too; (b) a
  frameFootage decision without an asset can be applied (deviation 4); (c) GRADIENT_RASTERIZED on container fills stays
  the importer's (the planner rasterizes leaf paints and frame image fills only).
- **svg** (answers to phase1-requests-svg.md items 4 to 6): 4, a bundle precomp now hands its primary's outside track
  matte to the precomp layer (tested at the motion stage); 5, background-blur plates (role `bgblur`, adjustment) are not
  counted as non-matte helpers and stay out of bundle and container precomps, re-hung where they rendered, so the
  `helperOf` workaround can go; 6, `decisionId` is exported from src/plan/index.ts.
- **ir, footage placement** (also svg item 8): the importers disagree on `crop.placement`: src/svg writes the identity,
  src/figma writes image px to node px (scaled to comp px). Both write the transform in image pixels, which is what the
  runtime builds. The planner does not depend on the choice except in one fallback: a `crop` decision on a footage layer
  without `crop.maskPath` takes the node rectangle from origin.figma's box through the inverse placement (the src/figma
  meaning); without an origin box it crops to the full image. types.ts should say which meaning `placement` has.
- **report codes**: merge phase1-codes-plan.md into docs/report-codes.md (21 existing rows filled or refined, 19 new).
