# Report codes

Every `ReportItem.code` the CLI can emit, with its level, the stage that emits it and what to do about it. CI fails when the source emits a code that is not listed here, and module owners add their rows in the same change that adds the code. Seeded from docs/ARCHITECTURE.md (section 3.4 and wherever a code is introduced); levels and remedies are filled in as modules land.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `AABB_MISMATCH` | | | | |
| `AABB_UNCHECKED` | | | | |
| `ARC_BAKED` | | | | |
| `BACKEND_CANNOT_SHOW` | | | | |
| `BAKED_TRACK` | | | | |
| `BUDGET_BLOCKED` | | | | |
| `BUDGET_SPLIT_REQUIRED` | | | | |
| `BUILD_FAILED_AT` | | | | |
| `BUILD_ID_MISMATCH` | | | | |
| `BUILD_PLAN_DRIFT` | | | | |
| `CALIBRATION_DEFAULT` | | | | |
| `CHECKSUM_MISMATCH` | | | | |
| `CLIP_PRECOMP` | | | | |
| `COLOR_PROFILE_ASSUMED` | | | | |
| `COLOR_PROFILE_P3` | | | | |
| `COMMAND_UNVERIFIED` | | | | |
| `COMPARE_LAYER_DIFF` | | | | |
| `COMPARE_SIZE_MISMATCH` | | | | |
| `COMPONENT_NOT_SHARED` | | | | |
| `COMP_CROPPED_LAYERS` | | | | |
| `CROP_MOVES_WITH_LAYER` | | | | |
| `CT_FORCED_OFF` | | | | |
| `EASE_ARITY_ADJUSTED` | | | | |
| `EMPTY_NODE_SKIPPED` | | | | |
| `EVIDENCE_CHANNEL` | | | | |
| `EVIDENCE_FRAMES_MANUAL` | | | | |
| `EVIDENCE_SPLIT` | | | | |
| `EXPRESSION_DROPPED` | | | | |
| `EXPRESSION_KEPT` | | | | |
| `EXPRESSION_OVERRIDES_KEYS` | | | | |
| `FIGMA_PLATFORM_ERROR` | | | | |
| `FIGMA_TOKEN` | | | | |
| `FLIP_SIGN_CHANGED` | | | | |
| `FONT_SUBSTITUTED` | | | | |
| `FONT_SYNC_FROZEN` | | | | |
| `FRAME_BG_OMITTED` | | | | |
| `FRAME_EFFECT_APPROX` | | | | |
| `FRAME_PAINTS_SPLIT` | | | | |
| `FRAME_STROKE_ORDER` | | | | |
| `GRADIENT_ANIM_REJECTED` | | | | |
| `GRADIENT_PRESET_FAILED` | | | | |
| `GRADIENT_RASTERIZED` | | | | |
| `GROUP_OPACITY_INLINE` | | | | |
| `GROUP_OPACITY_PRECOMP` | | | | |
| `HIDDEN_NODE` | | | | |
| `HTTPS_PROXY` | | | | |
| `HUMAN_KEYS_KEPT` | | | | |
| `HUMAN_KEYS_OVERRIDDEN` | | | | |
| `HUMAN_TRACK` | | | | |
| `IDENTITY_LOW_CONFIDENCE` | | | | |
| `IMAGE_RASTERIZED` | | | | |
| `IR_DANGLING_REF` | error | validate | `parent`, `helperOf`, `matte.source`, `crop.matteLayer`, a Set Matte source, a footage, comp, folder, font or asset reference that resolves to nothing | Point the reference at an existing id in the same comp or list |
| `IR_DUPLICATE_ID` | error | validate | An id used twice in its scope (layers within a comp, items and masks within a layer, folders, footage, comps, fonts, assets) | Mint a new id for one of them; ids are the one field every stage must preserve |
| `IR_EASE_ARITY` | error | validate | An `ae` ease list whose length is not the property's arity (1 for OneD, COLOR, SHAPE and spatial, 2 for TwoD, 3 for ThreeD, section 6.5) | Regenerate the `ae` block with `compileAe` |
| `IR_GROUP_ORDER` | error | validate | Indexed matchName siblings in an `extra` tree (Dash 1, Dash 2, ...) out of insertion order | Keep AE's insertion order; the runtime addProperty()s them in sequence |
| `IR_HANDLE_RANGE` | error | validate | A cubic handle `x` is outside [0, 1] | Clamp the time fraction; `y` may overshoot |
| `IR_INFLUENCE_RANGE` | error | validate | An `ae` ease influence outside [0.1, 100] (AE rejects 0, 0.01 and 101, measured p04) | Clamp; `shared.compileAe` already does |
| `IR_KEY_ORDER` | error | validate | Keyframe times are not strictly ascending | Sort the keys by `t`; two keys never share a frame |
| `IR_LOTTIE_UNSUPPORTED` | loss | validate | (`--lottie-safe`) a blend mode without a Lottie `bm`, a layer style, a raw matchName tree, a Set Matte, Motion Tile or raw effect, or an expression | Expect the preview to omit it; the AE build keeps it |
| `IR_MASK_MODES` | error | validate | A mask list with `derivedFrom: 'fillGeometry'` without the ADD and SUBTRACT pattern of 10.11 (or, on a `strokeTrick: 'helper'` layer, the ADD-inverted outer plus ADD holes pattern) | Rebuild the mask list through the planner |
| `IR_MATTE_ORDER` | error | validate | A track matte is not above its consumer (layers[0] is the top) | Move the matte directly above its first consumer (10.10) |
| `IR_NAN` | error | validate | A NaN or infinite number anywhere in the document | Find the computation that produced it; JSON cannot carry it |
| `IR_PATH_LENGTHS` | error | validate | A BezierPath whose `v`, `i` and `o` lengths differ | Give every vertex an in and an out tangent (zero vectors for corners) |
| `IR_PATH_TOO_SHORT` | error | validate | A BezierPath with fewer than two vertices | Drop the path or add vertices |
| `IR_PATH_VERTEX_COUNT` | error | validate | Animated path keys with different vertex counts | Equalize through the morph helper of section 7.4 |
| `IR_REF_CYCLE` | error | validate | A parent chain, folder chain or precomp graph loops | Break the loop |
| `IR_TEXT_RUN_RANGE` | error | validate | A text run outside the string or spanning the final `\r` | Re-index the runs after any text edit |
| `ISOLATE_AUTO` | | | | |
| `JSON_REST_V1` | | | | |
| `KEYED_NOT_UPDATED` | | | | |
| `KEYS_MERGED` | | | | |
| `KEYS_REPLACED` | | | | |
| `KEY_NO_EASE` | | | | |
| `LAUNCH_BUSY` | | | | |
| `LAYER_STYLE_SKIPPED` | | | | |
| `MATTE_PRECOMP` | | | | |
| `MCP_CALL_BUDGET` | | | | |
| `MCP_DUMP_INCOMPLETE` | | | | |
| `MCP_DUMP_SPLIT` | | | | |
| `MCP_DUMP_STALE` | | | | |
| `MCP_DUMP_UNKNOWN` | | | | |
| `MCP_IMAGE_OMITTED` | | | | |
| `MORPH_SUBPATH_MISMATCH` | | | | |
| `MOTION_API_UNAVAILABLE` | | | | |
| `MOTION_IMPORT_REJECTED` | | | | |
| `MOTION_SCRIPT_INVALID` | | | | |
| `MOTION_TS_UNSUPPORTED` | | | | |
| `NODE_EXTRA_CA_CERTS` | | | | |
| `NODE_OPTIONS` | | | | |
| `NODE_REMOVED` | | | | |
| `NO_PROXY` | | | | |
| `NO_VALUE` | | | | |
| `PASS_THROUGH_AS_NORMAL` | | | | |
| `POLYSTAR_BAKED` | | | | |
| `PREF_UNKNOWN` | | | | |
| `PROXY_AUTH_UNSUPPORTED` | | | | |
| `ROLLBACK_BY_DELETE` | | | | |
| `SCHEMA_INVALID` | error | validate | The document does not match src/ir/schema.json; `at` is the failing JSON pointer, `data` the ajv keyword and params | Fix the field named; for a union the message names the branch the `kind` selected |
| `SCRIPT_PARSE_ERROR` | | | | |
| `SINGLE_FILE_TOO_LARGE` | | | | |
| `SKEW_BAKED` | | | | |
| `SNAPSHOT_MISSING` | | | | |
| `SPLIT_CHARS` | | | | |
| `SPRING_CLIPPED` | | | | |
| `SPRING_PRESET_UNVERIFIED` | | | | |
| `SPRING_SETTLED` | | | | |
| `SQUIRCLE_BAKED` | | | | |
| `SQUIRCLE_MISMATCH` | | | | |
| `SQUIRCLE_REGEN` | | | | |
| `SQUIRCLE_RULE_UNVERIFIED` | | | | |
| `STROKE_ALIGN_CENTERED` | | | | |
| `STROKE_BAKED` | | | | |
| `STROKE_COVER_TRICK` | | | | |
| `STROKE_MASK_COMPOUND` | | | | |
| `STROKE_MASK_STATIC` | | | | |
| `STROKE_NEEDS_OWN_LAYER` | | | | |
| `STROKE_PER_SIDE` | | | | |
| `SVG_IMPORT_FALLBACK` | | | | |
| `SVG_STRING` | | | | |
| `TEXT_ANCHOR_LOCKED` | | | | |
| `TEXT_ASTRAL_REPLACED` | | | | |
| `TEXT_BASELINE_READBACK` | | | | |
| `TEXT_DOCUMENT` | | | | |
| `TEXT_HOLD_ONLY` | | | | |
| `TEXT_LINE_SEPARATOR_REPLACED` | | | | |
| `TEXT_LIST_DROPPED` | | | | |
| `TEXT_REFLOW_RISK` | | | | |
| `TEXT_RUNS_PREVIEW` | | | | |
| `TEXT_TRUNCATION_DROPPED` | | | | |
| `TIME_ROUNDED` | | | | |
| `UNKNOWN_NODE_TYPE` | | | | |
