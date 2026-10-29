# Phase 1 requests and contract notes: build (src/build)

What the Phase 1 build changed in the BuildDoc and in expected.export.json, what other owners need to know, and the
requests the build engineer could not do inside src/build. No new npm dependencies.

## The BuildDoc (src/ir/types.ts `BuildDoc`, unchanged as a type)

No field was added to the BuildDoc type; every Phase 1 change is a rule about what the existing fields hold.

1. **Comp order.** `comps[0]` stays the main comp. The comps it reaches through precomp layers follow in dependency
   order (a comp after every comp its precomp layers use: depth-first, children first, in layer order), then the comps
   nothing reaches, in IR order (reported `COMP_UNREACHABLE`). The runtime creates every comp item before building any
   layer, so the order only decides which comp's layers are built first. `compBuildOrder()` is exported from
   src/build/index.ts. The fixture's order is `[main, inner (nested in clip), clip, button, orphan]`.
2. **Crop masks.** A footage layer whose `crop.by` is `'mask'` carries the crop as a real `Mask` appended after its own
   masks: `{ id: '<layer id>#crop', name: 'crop', mode: 'ADD', inverted: false, path: { k: { ref } }, opacity 100,
   feather [0, 0], expansion 0, derivedFrom: 'crop' }` (path = `crop.maskPath`, footage pixel space, in `defs`). Not
   added when the layer already has a mask with `derivedFrom: 'crop'`. `crop.maskPath` stays too. runtime/70-footage
   `footageCrop` already skips its own synthesis when such a mask exists, so AE gets exactly one crop mask either way.
3. **Fonts.** `FontRef.resolved.file` is reduced to its base name (`Helvetica.ttc`): chunks travel to the animator's
   machine and the runtime reads only `psName` and `candidates`.
4. **Assets.** Only `kind: 'image'` assets are in `BuildDoc.assets` (font and preset assets are files on the builder's
   disk; fonts never ship, presets are regenerated and listed in `presets`). Two image assets with the same content keep
   their own ids but point at one bundle file, which the manifest lists once. `exportScale`, `w` and `h` travel as given.
5. **Markers.** AE keeps one marker per time. An IR marker on a frame an earlier marker holds (the frame-0 `aeb`
   identity marker on every layer and comp, or another IR marker) moves to the next free frame and the build reports
   `MARKER_MOVED`. The list order is the `aeb` marker, then the IR markers in IR order.
6. **Authoring fields in raw params.** The strip of authoring fields (origin, authored, baked, easeIn/easeOut handles,
   to, ti) now also walks raw effect and raw style `params` arrays; only marker `params` objects (free-form strings,
   possibly named `expression` or `origin`) are skipped.
7. **Plan decisions.** `buildAe` calls `planIsolation(stage 'build')` and applies every known kind through the
   planner's `applyPlan` (features.ts `planAtBuild`, `PLAN_KINDS`); an unknown kind, or a `rasterize` / `frameFootage`
   decision without its asset, is `BUILD_PLAN_DRIFT`; a planner that throws is `PLAN_APPLY_FAILED`. The planner's report
   lines (stage plan) are copied into the build report after a `PLAN_APPLIED` summary. With the current src/plan,
   `STAGE_KINDS.build` is `ctOff` only, so the outcome equals section 3.2 on every document.
   **Spec deviation (task directive):** section 3.2 says buildAe "applies only ctOff ... and refuses with
   BUILD_PLAN_DRIFT when any other kind comes back". The Phase 1 task asked for every kind to be applied with
   BUILD_PLAN_DRIFT kept for unknown kinds. The spec owner should either update 3.2 or ask the build to restore the
   ctOff-only refusal (one filter in features.ts `planAtBuild`).

## expected.export.json (the contract with the exporter and the fake AE)

Built by src/build/expected.ts and leaves.ts. With the current runtime/dist, the full Phase 1 fixture
(src/build/fixture-phase1.ts) built for each of 24.0, 24.6, 25.1 and 26.5 and run in test/fake-ae at that version
compares with **0 differences** (32 layers, 0 failures, 0 violations), also with 4096-byte chunks (15 chunks, the main
comp split by layer ranges, defs spilled). Rules the expected document now follows:

1. `ExportLayer.source` is filled (the exporter's 20-walk form): shape, text, null; `{ kind: 'precomp', comp }`; solid
   and adjustment with `color`, `width`, `height` from the solid Footage; footage with the Footage `name` and its
   `source.width` / `height`.
2. A layer that is another layer's track matte has `flags.enabled` and `props.enabled` false (setTrackMatte switches the
   matte off, measured p10).
3. `identity.comment` joins the human's lines with `\r` (the exporter's `splitComment`).
4. Comp and layer markers are listed in time order (AE reads them back sorted).
5. Keyed rows the emitter rescales carry rescaled ease speeds: time remap (frames to seconds, speed / fps) and the
   emitter-applied calibration rows (Drop Shadow opacity x 255, Fill effect opacity, layer-style opacity scale).
6. Text documents are in the 50-text `textOut` form for the target version: `font` as the first runtime candidate
   (resolved.candidates[0], resolved.psName, postScriptName, Family-Style); `caps`, `spaceAfter`, `spaceBefore` from 24.0
   when the IR has them; `box` = `{ size, vAlign }` plus `firstBaselineFromTop` (when pinned) and `autoFit` only on 24.6+
   with the box members written (a measured target or assumeDefaults), `vAlign` 'TOP' otherwise; `runs` from 24.3 as AE's
   partition of the text (up to the final `\r`) into maximal ranges of one style over font, size, fill and tracking, `[]`
   when one range covers it, `[]` below 24.3. Document-level font, size, fill or tracking that a run overrides at the
   first character are left out (AE reports a mixed document's attribute from the first character on some versions).
7. A box text layer's anchor is the one 60-text computes, `[jx, -h/2 + pin]`, when the first baseline is pinned (24.6+,
   box members written, vAlign TOP); otherwise the readback solve sets it and the anchor leaf is left out.
8. Layer styles whose command id is not measured for the target (conservative mode) are left out. The comp's markers
   include the runtime notes the build can predict, on the first free frames from 1 in build order (layers bottom to
   top): for a footage layer whose asset file the bundle lacks (ASSET_MISSING),
   `needs-human: replace the placeholder under <layer name> with <footage name> (<asset path> is missing from the
   handoff folder)`; then for each skipped style, `needs-human: add the <style> layer style to <layer name>` (none with
   assumeDefaults). Checked in the fake: the fixture with its reference plate removed compares with 0 diffs at 25.1 and
   26.5.
9. Comps: comps[0] and the comps it reaches (the exporter's roots are the active comp, which 95-finalize opens).

## Requests to the runtime owner (runtime/)

- The style-skip note text in 90-effects `styleSkipped` (`'needs-human: add the ' + name + ' layer style to ' +
  L.name`), the placeholder note of 70-footage `footageLayer` with the `footageFile` reason (`a.path + ' is missing
  from the handoff folder'`), the build order (layers bottom to top, the footage note before the layer's styles) and
  the noteMarker placement (first free frame from 1) are now part of the expected export (src/build/expected.ts
  `predictedNotes`, `compMarkersWithNotes`). Change them together with that file, or tell the build owner.
- The crop mask now arrives in the BuildDoc (rule 2 above); 70-footage's own synthesis is a fallback for older payloads.
- Mask Atom attributes (mode, inverted, locked) are not in expected.export.json: ExportDoc's PropertyGroup has no field
  for them. When `attrs` lands in the type (your phase1-requests-runtime.md), the build can add
  `attrs: { maskMode, inverted, locked }` to expected Mask Atom groups and set `groupAttrs: true` in
  aeb-export.config.jsx; say which and it is one change in expected.ts and manifest.ts.

## Requests to the fake-ae owner (test/fake-ae/)

- The fake sizes a non-PNG footage file as 100x100 (the fixture's JPEG gives FOOTAGE_SIZE_MISMATCH in run.json). Read
  JPEG, GIF and WebP headers too; src/build/features.ts `imageSize(bytes)` does it and may be imported.
- compare.ts does not compare `ExportLayer.source` yet; the build now writes it (rule 1).
- Suggested golden: `phase1Fixture()` from src/build/fixture-phase1.ts returns `{ doc, files }` (write `files` under an
  asset root and pass `assetRoot`); built per version and run at that version it compares with 0 diffs today.
- compare.ts requires equal marker array lengths. The build predicts the conservative style-skip notes and the
  missing-asset placeholder notes; failure notes (`AEB FAILED AT`, other `needs-human:`) are not predictable and would
  show as a length difference.

## Requests to the cli owner (src/cli/)

- New BuildOptions: `components` (the planner's component policy at build time, default 'shared') and `planner: null`
  (skip planning, PLAN_SKIPPED). `assumeDefaults` now also shapes expected.export.json (pass the flag through, as today).
- `--strict-probes` now also refuses on a measured target when the document needs a feature that target skips (lists
  them in the BuildError report).

## Requests to the ir owner (src/ir/)

- None required. Optional: note rules 1 to 5 of the BuildDoc section in the `BuildDoc` comment in types.ts.

## Requests to the importer owners (src/figma, src/svg, src/lottie)

- A box text layer's static anchor should be `[jx, -h/2 + firstBaselineFromTop]` (10.13), the value the runtime writes
  when it pins the baseline; the build's fingerprints and expected export use the computed value whenever it pins.
- Keep IR markers off frame 0 on layers and comps (the emitter's `aeb` marker lives there); the build moves them and
  reports MARKER_MOVED.
- Image assets: set `w`, `h` to the file's pixel size; the build checks it against the PNG, JPEG, GIF or WebP header
  (ASSET_SIZE_MISMATCH).

## Requests to the scaffold / docs owner

- Merge docs/dev-notes/phase1-codes-build.md into docs/report-codes.md (five new codes, eight changed rows).
- Section 3.2 (plan at build time), see the spec deviation above.
- Section 6.3 could name the BuildDoc rules 1, 2 and 5 (comp order, crop masks, marker collisions).

## The .ffx golden

Unchanged from Phase 0 and still passing: src/build/ffx.test.ts reproduces probes/ae-26.5-macos/data/b2.ffx byte for
byte through `genFfx` (CC 2014 head and the AEUX path template with the stops substituted) and all sixteen generated
probe presets through `buildFfx`. phase1.test.ts adds the per-paint check on a full build: one file per distinct stop
list and paint kind (3 files for 4 paints), no placeholder text, the stops read back through src/ae/rifx.ts within the
file's 8-decimal precision, and the G-Stroke path for stroke presets.
