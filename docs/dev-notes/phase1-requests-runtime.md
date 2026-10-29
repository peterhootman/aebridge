# Phase 1 requests from the runtime (runtime/, test/runtime/)

No new npm dependencies. No root-file changes needed. Everything below is a request to another owner; the runtime
side is already implemented defensively (an absent field or flag keeps the Phase 0 behavior).

## How this was checked

Besides `test/runtime/` (the vm mock), the Phase 1 fixture (`test/runtime/phase1-fixture.ts`) was built with the real
`buildAe` (PNG assets written to a temp asset root, one asset left missing on purpose) and run through
`test/fake-ae` `runBundle` at 26.5, 25.1, 24.6 and 24.0, then `compareExports` against `expected.export.json`
(scratch script, not committed). Result at every version: 16 layers built, 0 failed, 0 violations, 0 uncaught,
0 internal errors, 0 unmodeled members. The export differences that remain are listed under build and fake-ae below;
none of them is a runtime defect.

## ir (src/ir/types.ts, export.schema.json)

1. **ExportDoc `PropertyGroup.attrs`** (new, optional). Mask Atom attributes are not properties, so the exporter
   cannot write them into `children`, and the committed schema is closed. Requested shape:

   ```ts
   export interface PropertyGroup {
     mn: string;
     name?: string;
     enabled?: boolean;
     // group attributes that are not properties; written for ADBE Mask Atom only:
     // { maskMode: 'NONE' | 'ADD' | 'SUBTRACT' | 'INTERSECT' | 'LIGHTEN' | 'DARKEN' | 'DIFFERENCE', inverted: boolean, locked: boolean }
     attrs?: Record<string, string | number | boolean>;
     children: (PropertyGroup | RawProperty)[];
   }
   ```

   Runtime side: `aeb-export.jsx` writes `attrs` on `ADBE Mask Atom` groups only when `AEB_EXPORT.groupAttrs === true`
   (30-props, 99-main); absent or false, the export stays inside today's schema. readExport then maps `attrs.maskMode`,
   `attrs.inverted`, `attrs.locked` to `Mask.mode`, `Mask.inverted`, `Mask.locked`.

2. RunJson: no change. The runtime writes the Phase 1 evidence into the existing fields (`presets[]` with n0, n1, g0,
   g1 per apply; `commands[]` with id, token, verified, retriedInViewer per menu command; warnings).

## build (src/build)

1. **`aeb-export.config.jsx`: add `groupAttrs: true`** once `PropertyGroup.attrs` is in export.schema.json (item ir.1).
   Shape: `var AEB_EXPORT = { buildId, manifest, scope, full, channel, groupAttrs: true };`.
2. **expected.export.json gaps found by the integration run** (each is AE behavior or a runtime fallback the expected
   tree does not model yet):
   - A layer that is a track-matte source reads `flags.enabled: false`: setTrackMatte switches the matte's video off by
     itself (measured p10, 10.10). Expected should say `enabled: false` for every layer some `matte.source` (or a
     `crop.matteLayer` used as a matte, item 3) names.
   - Text runs: the exporter reads runs at every style boundary with all four fields (`font`, `size`, `fill`,
     `tracking`), including the segments in the document's own style (11.1, and the Phase 0 runtime test "styled
     runs"); expected keeps the IR's sparse overrides (`[{ start: 0, end: 5, font: 'Inter-Bold' }]`). Either expand the
     expected runs to the full segmentation (document style filled in, PostScript names as today), or compare runs per
     character (fake-ae item 1).
   - Comp markers the runtime adds on purpose (`needs-human: ...` for a missing footage file, a skipped layer style, a
     failed preset, a Set Matte source that was not built; `AEB FAILED AT ...`) are absent from expected. Comparing them
     out is the fake's call (fake-ae item 2); expected cannot know them.
   - `ADBE Vector Grad Colors` now exports `value: null` (11.1 "stops: null"), which expected already writes.
3. Contract notes the runtime relies on (no change requested, written down so they stay true): `BuildDoc.presets[].file`
   and `Asset.path` are bundle-relative (`presets/<sha>.ffx`, `assets/img_<sha16>.<ext>`), and `GradientFillItem.preset`
   is the preset sha; the calibration literal keeps `commands.deselectAll`, `commands.layerStyles` (nine ids in
   `LAYER_STYLE_ORDER`) and lists `commands.layerStyles` in `measured` only when all nine are measured;
   `styleShadowOpacityScale: null` makes the runtime use 100.

## plan and figma (the IR the runtime receives)

1. **Footage scale**: `FootageLayer.transform.scale` must already hold the final AE Scale, `100 * pixelScale /
   exportScale` folded in (10.14, decisions row Raster export scale), and `transform.anchor` is in footage pixels (the
   layer's own space is the image's pixel grid). The runtime writes them as given and never infers a scale from the
   footage's pixel size; it only checks that the imported pixel size equals `Footage.source.width/height`
   (`FOOTAGE_SIZE_MISMATCH` otherwise).
2. **Crop by matte**: set `L.matte = { source: <crop layer id>, type: 'ALPHA' }` on the image layer as well as
   `crop.matteLayer`. The runtime falls back to `crop.matteLayer` (ALPHA) when `L.matte` is absent, but expected
   (build item 2) only sees `L.matte`.
3. **Crop by mask**: `crop.maskPath` (footage pixel space) is turned into an ADD mask named `crop` unless the layer
   already has a mask with `derivedFrom: 'crop'`; emitting that mask in `L.masks` is equally fine and avoids the
   runtime-side mask that expected does not list.
4. **Set Matte**: `{ kind: 'setMatte', source }` names a layer id in the same comp; the runtime writes its layer index
   after the whole stack exists.
5. **Solids**: layers that share one `Footage` of kind `solid` share one solid item; file it under the frame's
   `Solids` folder (`Footage.folder`). Null layers need no Footage.
6. **Layer styles**: `blend` on a style is not written (no measured integer, P10); everything else of
   `dropShadow` and `innerShadow` is. Raw styles name their group (`outerGlow/enabled`, ...) and the command comes
   from the group prefix.
7. **Gradients**: stops stay in the BuildDoc (`stops`); on a failed preset the runtime uses the stop with the lowest
   `pos` (and the lowest-`pos` alpha) for the solid stand-in, so unsorted stops are fine.

## fake-ae (test/fake-ae)

1. `compareExports` on text documents: see build item 2 (runs). A per-character comparison would accept both forms.
2. Comp markers whose comment starts with `needs-human:` or `AEB FAILED AT` are runtime notes, not build output.
3. Observed and fine: with `command-inactive-comp` (pessimistic) the first Deselect All of each comp fails its readback,
   so the runtime opens that comp in the viewer once and retries (`retriedInViewer: true` in run.json.commands); the
   rest of that comp builds with it open.
4. Phase 0 goldens are unchanged by this work (phase0-26.5.calls, timing-26.5.calls): every new path is gated on data
   the Phase 0 fixture does not carry.
