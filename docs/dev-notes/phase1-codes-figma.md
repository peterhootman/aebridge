# Report codes emitted by src/figma (importer, normalize, REST client, importMotion)

Rows for docs/report-codes.md. "New" rows are codes the table does not have yet; "Fill" rows are codes that already have an
empty row in the table; "Update" rows are filled rows whose Level or Stage list should gain what src/figma emits. Stages:
`import` (importFigma and importMotion), `figma` (normalize, library callers), `fetch` (the REST client).

Note for the wiring step: test/report-codes.test.ts only scans calls whose first argument is the level. The importer emits
through `report(ctx, level, code, ...)` and `reportOnce(ctx, key, level, code, ...)`, and normalize through
`item(level, ...)` with a computed level for MCP_DUMP_SPLIT, so the scanner misses most of these; the rows are needed anyway.

## New

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `AABB_RETRY` | info | import | The AABB check failed above 0.5 px under the REST direct-parent rule, so importFigma re-normalized once with the container rule; the message says which rule was kept (SourceInfo.transformSpace records it) | Nothing; if the container rule was kept, report the payload (REST is documented as direct-parent) |
| `BG_BLUR_ADJUSTMENT` | info | import | A BACKGROUND_BLUR became a `» name bg blur` adjustment layer parented to the node, masked by its fill region, with Gaussian Blur and a marker (10.15) | Check the blur amount against Figma; the multiplier is a calibration default until P10 |
| `BOOLEAN_FLATTENED` | loss | import | A BOOLEAN_OPERATION was built from Figma's resolved path instead of live operands plus Merge Paths: an operand is stroke-only (Figma outlines its stroke) or the operands carry no geometry | The shape is exact but its operands are no longer editable; rebuild the boolean in AE if it must animate |
| `COMP_SIZE_ROUNDED` | info | import | The frame size times pixelScale is not whole pixels; the comp size was rounded (10.2) | Nothing; use a scale that makes the frame whole if the half pixel matters |
| `EFFECT_DROPPED` | loss | import | An effect with no AE construction (TEXTURE, NOISE, GLASS, a progressive blur drawn uniform, a background blur behind text) | Rebuild it by hand in AE or rasterize the node (`*` prefix) |
| `FIGMA_DRY_RUN` | info | fetch | `--dry-run`: the Tier 1, 2 and 3 calls the fetch would spend and what the cache already holds | Run without --dry-run to spend them |
| `FIGMA_FILE_KEY_ASSUMED` | info | figma | A REST response carries no file key and none was given or found in the cache path; the scene uses `local` | Pass the file key (or import from the fetch cache) so identity markers name the file |
| `FIGMA_FILE_KEY_INVALID` | error | fetch, figma | The file key or Figma URL could not be read | Pass the key from the file URL (`/design/<key>/`) |
| `FIGMA_HTTP_ERROR` | error | fetch | A REST call failed (network error, non-JSON body, 404 or another unexpected status); the token is redacted from the message | Check the key, the token's access to the file, and the network; retry |
| `FIGMA_NODE_ID_INVALID` | error | fetch, figma | A node id is not `12:34`, `12-34` or `I12:3;4:5` (validated before any URL is built) | Copy the id from the Figma URL's node-id or from get_metadata |
| `FIGMA_NODE_MISSING` | warn, error | fetch, figma, import | A requested node came back null (deleted, missing or unrenderable), or the scene holds no node at all (error) | Check the id in Figma; refetch |
| `FIGMA_RASTERS_DEFERRED` | info | fetch | `--rasters` needs the node ids an import flagged; nothing was rendered by GET /v1/images in this call | Import first, then fetch again with the listed ids |
| `FIGMA_SCENE_INVALID` | error | import | importFigma was given something that is not a FigmaScene, or a transformSpace other than parent or container | Run normalize on the payload first |
| `GEOMETRY_MISSING` | loss | import | A shape node carries no fillGeometry (a REST response fetched without geometry=paths, or a dump without geometry); its bounding box stands in | Fetch with geometry=paths or use the MCP dump |
| `GEOMETRY_UNPARSABLE` | loss | import | A fillGeometry, strokeGeometry or vectorPaths entry is not a path the parser understands and was dropped | Report the node; the rest of its geometry is kept |
| `HARD_WRAP_SKIPPED` | warn | import | `--hard-wrap` was asked for, but the importer does not compute composed line breaks yet; the text wraps in AE | Drop --hard-wrap, or break the lines in Figma |
| `IMAGE_FILTERS_DROPPED` | loss | import | An IMAGE paint's filters (exposure, contrast, ...) are not applied to the footage | Apply the adjustment in AE, or rasterize the node |
| `IMAGE_TILE_SINGLE` | loss | import | A TILE image is placed as one tile at its scalingFactor; the repeat (ADBE Tile) waits for probe P9 | Add Motion Tile by hand, or rasterize the node |
| `MCP_DUMP_WARNING` | info | figma | An extractor warning without a code of its own, or a mime that differs from the image bytes | Nothing unless the import looks wrong |
| `MCP_ROOT_SYNTHESIZED` | warn | figma | A plan root has no DumpNode in any reply; its box is the union of its children and its frame paints and clip are unknown | Re-dump: every nodes reply should carry its ancestor chain up to the root |
| `MOTION_MAPPING_UNVERIFIED` | warn | import | A Figma Motion property no fixture covers (ROTATION) was imported with the map's assumed target and sign | Check the motion in AE; capture a fixture with that property |
| `MOTION_TIMELINE` | info | import | A Figma Motion timeline set the comp's duration and work area (seconds times fps) | Nothing |
| `PAINT_ORDER_APPROX` | loss, info | import | An image fill beside other fills or strokes is a separate footage layer, so its order against those paints is approximated | Check the stacking in AE |
| `PAINT_UNSUPPORTED` | loss | import | A paint type with no AE construction (EMOJI, VIDEO, PATTERN, an image fill on a boolean) | Rasterize the node or rebuild the paint |
| `PLAN_FAILED` | error | import | planIsolation or applyPlan threw (the message carries the plan code, for example LAYER_BUDGET_REFUSED); the document is left unplanned | Fix the cause the message names (--force for the layer budget), or report the plan error |
| `PROXY_AUTH_REQUIRED` | error | fetch | The proxy answered 407 without naming NTLM or Negotiate (or the tunnel failed with 407) | Set HTTPS_PROXY=https://user:pass@host:port (the token never travels in a URL), or use the MCP dump |
| `RATE_LIMITED` | error, info | fetch | Figma answered 429 and the call was not retried (Tier 1 of type low, or Retry-After above the wait cap); info lines carry the upgrade link | Wait for the limit to reset, use the MCP dump, or pass --plan-info for a paid seat |
| `SHADOW_SPREAD_DROPPED` | loss | import | A drop shadow's spread has no equivalent on the ADBE Drop Shadow effect | Add a Drop Shadow layer style with spread by hand if it matters |
| `TEXT_LIST_SYNTHESIZED` | info | import | List bullets or numbers were written into the string from lineTypes and lineIndentations (10.13) | Nothing; edit the markers as text in AE |
| `TEXT_PAINT_APPROX` | loss | import | A text fill or stroke AE cannot draw as Figma does (gradient, image or stacked fills drawn with one color; INSIDE or stacked text strokes) | Use a text matte or effect in AE if it matters |

## Fill (rows that exist empty)

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `ARC_BAKED` | info | import | An ELLIPSE with an arc or an inner radius was baked from fillGeometry as a path (10.6) | Animate it as a path, or with Trim Paths on a rebuilt ellipse |
| `BUDGET_BLOCKED` | error | fetch | A REST fetch would exceed the monthly Tier 1 cap (6 unless --plan-info or --seat/--plan proves more), or the nodes are not cached and --fetch was not passed | Use the MCP dump (aeb figma mcp), pass --plan-info whoami.json, or pass --fetch to spend budget |
| `BUDGET_SPLIT_REQUIRED` | error | fetch | Figma answered 400 Request too large or 504; nothing was retried and the message prints the split plan (one Tier 1 call per part) | Fetch the parts the plan lists, one call each |
| `COLOR_PROFILE_ASSUMED` | info | import | A REST import has no color profile; colors are treated as sRGB (3.1) | Nothing, unless the file is Display P3 |
| `COLOR_PROFILE_P3` | warn | import | The MCP dump says the document is Display P3; values pass through unconverted (3.1) | Expect a color shift against an sRGB reference, or convert the file in Figma |
| `EMPTY_NODE_SKIPPED` | info | import, plan | A node that paints nothing produced no layer (10.21): an empty TEXT at import, unpainted nodes in the planner | Pass --keep-empty or --keep <name> when a script will animate it |
| `FIGMA_PLATFORM_ERROR` | loss | figma, import | The Plugin API threw while the extractor read a node (one of penpot's three platform signatures, or another read error); the walk continued without that field | Dump that top-level child on its own, or page by page |
| `FIGMA_TOKEN` | error, warn | fetch | No Figma token (FIGMA_TOKEN or ~/.aeb/token), an invalid or expired one (GET /v1/me failed), or (warn) a token file other users can read | Create a PAT (Settings > Security, 90 days) with file_content:read, file_metadata:read, current_user:read; chmod 600 the file; or use the MCP dump |
| `FRAME_EFFECT_APPROX` | info, loss | import | Effects on a container wait for its isolation precomp; showShadowBehindNode is off; several layer blurs stack; effects or opacity on a top-level frame are outside its comp (loss) | Check the shadow in AE; move frame-level effects onto a parent frame |
| `GRADIENT_RASTERIZED` | info, loss | import | An angular, diamond or over-16-stop gradient is rasterized locally (planner decision); loss when the raster failed or the paint is on a container, a stroke, or an elliptical radial on a boolean (drawn with its first stop or circular) | Check the plate; for a loss, rebuild the gradient by hand |
| `HIDDEN_NODE` | info | import | A node hidden in Figma was built disabled and shy with label 16 (10.20); a hidden mask builds no layer | Turn it on in AE if needed; --skip-hidden drops hidden nodes |
| `IMAGE_RASTERIZED` | info, loss, warn | import | The image-filled frame plate of 10.22 was rasterized locally; loss when a raster (whole-node `*` export, frame plate) could not be made | For a whole-node raster dump the node with rasterIds or fetch with --rasters |
| `MCP_CALL_BUDGET` | error | figma | The MCP dump needs more use_figma calls than the ledger has left this month (or today on paid seats) | Wait, dump fewer frames, or raise maxChars so frames fit in fewer calls |
| `MCP_DUMP_INCOMPLETE` | error | figma | Top-level ids, split children or image hashes of plan.json have no reply in the dump directory | Run aeb figma mcp --next until it prints complete |
| `MCP_DUMP_SPLIT` | info, loss | figma | A nodes reply exceeded maxChars and was split into its children (info); a single node that alone exceeds it was not dumped (loss) | For the loss, raise maxChars or export that node as SVG (--fallback svg) |
| `MCP_DUMP_STALE` | error, warn | figma | A dump file's planHash differs from plan.json's (the Figma file changed between calls); warn when only the file key differs | Start again from the plan op |
| `MCP_DUMP_UNKNOWN` | error | figma | A dump file does not match dump.schema.json, the directory holds no plan.json, or the payload is neither REST nor a dump | Save the use_figma reply verbatim under the name aeb figma mcp printed |
| `MCP_IMAGE_OMITTED` | warn | figma | An image was omitted by the extractor (over imageMaxBytes, or missing); a placeholder footage stands in | Fetch that hash with download_assets or REST and put it in the images cache |
| `MOTION_IMPORT_REJECTED` | warn | import | A Figma Motion track was not imported; the message names the field (unmapped property, value type, operation, variable-bound easing, a node without a layer, or an unverified map) | Animate that property in code (workflow 2) or extend the motion map from a fixture |
| `POLYSTAR_BAKED` | info | import | A REGULAR_POLYGON or STAR was baked from fillGeometry (no P13 orientation result on any target, conservative mode) | Animate it as a path |
| `PROXY_AUTH_UNSUPPORTED` | error | fetch | The proxy answered 407 with Proxy-Authenticate NTLM or Negotiate, which undici cannot do | Use the MCP dump (aeb help mcp) or a UI export (aeb import svg) |
| `SKEW_BAKED` | info, loss | import | A node's matrix holds skew or non-unit axes: its linear part was baked into the vertices with an identity layer transform (info); text and footage cannot be baked, so their orthonormal part is used (loss) | Nothing for shapes; check skewed text or images in AE |
| `SPRING_CLIPPED` | info | import | A sampled Figma spring was clipped at the next key or the comp end before it settled | Lengthen the gap or the comp if the tail matters |
| `SPRING_PRESET_UNVERIFIED` | warn | import | A Figma spring was sampled with parameters no fixture verified: a named preset (calibration.json placeholders) or a CUSTOM_SPRING bounce other than 0.45 | Compare with Figma's Lottie export; capture a fixture with that preset |
| `SPRING_SETTLED` | info | import | A sampled Figma spring settled; it was baked as LINEAR keys up to that frame | Nothing |
| `SQUIRCLE_BAKED` | info | import | A rectangle with corner smoothing or unequal radii was baked from fillGeometry with a squircle block (10.6) | Animate size, radii or smoothing through rect(n) in the motion API |
| `SQUIRCLE_MISMATCH` | warn | import | shared.squirclePath differs from Figma's fillGeometry by more than 1e-3 px (the message gives the distance) | Report the node; the import keeps Figma's geometry |
| `SQUIRCLE_RULE_UNVERIFIED` | info | import | Unequal radii with smoothing: the per-corner budget rule is unverified until probe F-SQ1 | Nothing until F-SQ1 |
| `STROKE_ALIGN_CENTERED` | info, loss | import, plan | An INSIDE or OUTSIDE stroke on an open path or empty fill geometry is drawn centred; loss when a stroke shares a node with an elliptical gradient group | Nothing for open paths; split the paints in Figma for the loss case |
| `STROKE_BAKED` | info | import | No fill or vector geometry, so the centred strokeGeometry was baked as a filled path; or a stroke cap AE cannot draw (arrows) was baked as a filled helper | Animate it as a filled path |
| `TEXT_ASTRAL_REPLACED` | warn | import | Characters outside the BMP (emoji) were replaced by U+FFFD and the runs re-indexed, until P12 shows AE keeps them | Retype them in AE |
| `TEXT_REFLOW_RISK` | info, warn | import | info: a fixed box within one line of its content grows by one leading so AE's composer cannot drop a line; warn: the predicted line count differs from Figma's rendered count | Check the wrap in AE; --no-box-safety for pixel comparisons |
| `TEXT_TRUNCATION_DROPPED` | loss | import | Figma truncates this text with an ellipsis; AE shows the full string | Shorten the string or clip it with a mask in AE |
| `TIME_ROUNDED` | info | import | Figma Motion keyframe times moved more than a quarter frame to land on a frame | Use --fps 60 for device-rate motion |
| `UNKNOWN_NODE_TYPE` | loss | import | A node type the importer does not know (FigJam types, TEXT_PATH, ...): built as a group when it has children, from its geometry when it has some, else skipped | Convert it in Figma or export it as SVG |

## Update (filled rows: add these levels or stages)

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `AABB_MISMATCH` | warn, error | validate, import, figma | (add `figma`) normalize also reports a dump whose relativeTransform agrees with neither the composed matrix nor the container rule | As before |
| `ASSET_MISSING` | warn, error, needs-human | build, evidence (run.json), import, fetch, figma | (add) an image ref without a local file at import (a placeholder footage stands in), or one the fetch could not download | Fetch the image (aeb figma fetch) or fix the path |
| `CALIBRATION_DEFAULT` | warn | build, evidence, doctor, evidence (run.json), import | (add `import`) a blur or shadow multiplier used at import is the default entry | As before |
| `FONT_SUBSTITUTED` | warn | evidence, evidence (run.json), import | (add `import`) a face did not resolve to a local font file; the preview uses the vendored fallback and AE will substitute it unless installed | Install the font or accept the substitution; aeb fonts doctor lists candidates |
| `MODULE_UNAVAILABLE` | error, warn | ae, import | (add `import`, warn) src/plan, src/fonts or src/raster could not be loaded during importFigma | Expected only while modules are missing |
| `PLAN_SKIPPED` | warn | build, import | (add `import`) the planner was not available, so the imported document is left unplanned | As before |
