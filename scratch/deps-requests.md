# Cross-module requests

## ir: no new npm dependencies

The ir module uses only what is installed: ajv 8.20.0 (2020-12 build), ulid 3.0.2, ts-json-schema-generator 2.9.0 (dev, gen-schema.ts only), node:crypto for uuid5.

## ir: rows requested for docs/report-codes.md (docs is owned by the scaffold step)

These codes are emitted by src/ir/validate.ts and src/ir/lint.ts (stage `validate`, or the stage the caller passes) and are not yet listed in docs/report-codes.md. The codes TEXT_ANCHOR_LOCKED, TEXT_HOLD_ONLY, KEY_NO_EASE, FLIP_SIGN_CHANGED, AABB_UNCHECKED and AABB_MISMATCH are already listed and are emitted by lint as the spec describes.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `SCHEMA_INVALID` | error | validate | The document does not match src/ir/schema.json; `at` is the failing JSON pointer, `data` the ajv keyword and params | Fix the field named; for a union the message names the branch the `kind` selected |
| `IR_DUPLICATE_ID` | error | validate | An id used twice in its scope (layers within a comp, items and masks within a layer, folders, footage, comps, fonts, assets) | Mint a new id for one of them; ids are the one field every stage must preserve |
| `IR_DANGLING_REF` | error | validate | `parent`, `helperOf`, `matte.source`, `crop.matteLayer`, a Set Matte source, a footage, comp, folder, font or asset reference that resolves to nothing | Point the reference at an existing id in the same comp or list |
| `IR_REF_CYCLE` | error | validate | A parent chain, folder chain or precomp graph loops | Break the loop |
| `IR_MATTE_ORDER` | error | validate | A track matte is not above its consumer (layers[0] is the top) | Move the matte directly above its first consumer (10.10) |
| `IR_KEY_ORDER` | error | validate | Keyframe times are not strictly ascending | Sort the keys by `t`; two keys never share a frame |
| `IR_HANDLE_RANGE` | error | validate | A cubic handle `x` is outside [0, 1] | Clamp the time fraction; `y` may overshoot |
| `IR_PATH_LENGTHS` | error | validate | A BezierPath whose `v`, `i` and `o` lengths differ | Give every vertex an in and an out tangent (zero vectors for corners) |
| `IR_PATH_TOO_SHORT` | error | validate | A BezierPath with fewer than two vertices | Drop the path or add vertices |
| `IR_PATH_VERTEX_COUNT` | error | validate | Animated path keys with different vertex counts | Equalize through the morph helper of section 7.4 |
| `IR_NAN` | error | validate | A NaN or infinite number anywhere in the document | Find the computation that produced it; JSON cannot carry it |
| `IR_TEXT_RUN_RANGE` | error | validate | A text run outside the string or spanning the final `\r` | Re-index the runs after any text edit |
| `IR_GROUP_ORDER` | error | validate | Indexed matchName siblings in an `extra` tree (Dash 1, Dash 2, ...) out of insertion order | Keep AE's insertion order; the runtime addProperty()s them in sequence |
| `IR_MASK_MODES` | error | validate | A mask list with `derivedFrom: 'fillGeometry'` without the ADD and SUBTRACT pattern of 10.11 (or, on a `strokeTrick: 'helper'` layer, the ADD-inverted outer plus ADD holes pattern) | Rebuild the mask list through the planner |
| `IR_INFLUENCE_RANGE` | error | validate | An `ae` ease influence outside [0.1, 100] (AE rejects 0, 0.01 and 101, measured p04) | Clamp; `shared.compileAe` already does |
| `IR_EASE_ARITY` | error | validate | An `ae` ease list whose length is not the property's arity (1 for OneD, COLOR, SHAPE and spatial, 2 for TwoD, 3 for ThreeD, section 6.5) | Regenerate the `ae` block with `compileAe` |
| `IR_LOTTIE_UNSUPPORTED` | loss | validate | (`--lottie-safe`) a blend mode without a Lottie `bm`, a layer style, a raw matchName tree, a Set Matte, Motion Tile or raw effect, or an expression | Expect the preview to omit it; the AE build keeps it |
