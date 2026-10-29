# Phase 1 requests and notes from the fake AE (test/fake-ae/)

No new npm dependencies (the SVG reader of `model/media.ts` uses svg-pathdata 9.0.0, already a dependency). No root-file
changes. The fake emits no report codes, so there is no `phase1-codes-fake-ae.md`.

## What the fake now models for Phase 1

- Precomp layers: span their composition (`layers.add(comp, duration)` ignores the duration, as the scripting guide says
  for composition layers), `canSetCollapseTransformation` true; a comp is refused inside itself or inside any comp it
  already contains (`precomp-cycle`, likely).
- `collapseTransformation`: settable on precomp, shape and text layers and on vector footage (an SVG footage layer read
  true, measured p11); raster footage, solids, adjustment layers and nulls refuse it (`collapse-not-settable`, likely).
- `importFile(ImportOptions)`: PNG size and alpha channel from the header (`footage-from-header`: STRAIGHT with alpha,
  IGNORE and `hasAlpha` false without, likely); `canImportAs` by importer family (SVG measured p11: FOOTAGE and
  COMP_CROPPED_LAYERS); setting `importAs` to a refused type throws (`import-as-refused`, likely);
  COMP_CROPPED_LAYERS returns null and adds the shape comp (`import-comp-cropped-null`, measured p11);
  `executeCommand(3973)` Create Shapes from Vector Layer (`shapes-from-vector-layer`, measured p11). The p11 probe now
  replays in the fake with no exceptions (`probe-replay.test.ts`).
- Footage layers have 15 top-level properties (count measured p11; the four extra matchNames are likely).
- `addNull()` gives the null a 100 x 100 white solid source in a root `Solids` folder (`null-solid-source`, likely).
- `applyPreset` records the stops it parsed from the `.ffx` (src/ae/rifx.ts `parsePropMap`) on the receiving
  `ADBE Vector Grad Colors` (`GradState.stops`, sorted); a keyed stream no preset wrote saves AE's default white to black
  blob (measured p02, L_probe0). The p02 replay's saved project now carries exactly the 23 blobs AE 26.5 saved.
- `AlphaMode` numbers follow types-for-adobe (STRAIGHT 5412 measured p11, IGNORE 5413, PREMULTIPLIED 5414).
- `obj.constructor` reads the AE class (`item.mainSource.constructor.name` is `FileSource`, as p11 read it).
- `compareExports`: comp markers whose comment starts with `needs-human:` or `AEB FAILED AT` are left out unless expected
  lists the same comment (runtime request fake-ae 2), and text documents compare their runs per character (runtime
  request fake-ae 1), so sparse IR overrides and the exporter's full partition compare equal.

## runtime

1. Nulls now behave like AE's: `addNull()` creates a `Null N` solid item in a root `Solids` folder. `70-footage`'s
   `tidySolidsFolder` only runs for solid layers, so a build with nulls leaves that root folder in the project; file the
   null's `source` into the frame's `Solids` folder (10.1) the same way solids are, or tidy the root folder after the
   last layer.
2. Checked on 2026-10-28 with a scratch script (not committed): `buildAe(phase1Fixture())` with PNG assets (one left
   missing) run through `runBundle` at 26.5, 25.1, 24.6 and 24.0: 16 built, 0 failed, 0 violations, 0 uncaught,
   0 internal errors, 0 unmodeled members at every version. At 26.5 the only export differences are the two build
   items below; at 25.1, 24.6 and 24.0 the layer styles are skipped by conservative mode (expected was built for 26.5).
3. To run that check the fake needed `runtime/dist`; `npm run build:runtime` was run once on 2026-10-28, regenerating
   `runtime/dist/*.jsx` from the runtime sources as they were at that moment. Rebuild from your own state before
   committing.

## build (expected.export.json)

The two differences the Phase 1 fixture still shows at 26.5 are the ones the runtime already reported (build item 2):
a track-matte source reads `flags.enabled: false` (measured p10), and an image cropped by matte reads `flags.matte` from
`crop.matteLayer`. Both are AE or runtime behavior expected does not model yet.

## P12 candidates (behaviors the fake assumes without a measurement)

`null-solid-source`, the IGNORE alpha default of a PNG without alpha, `collapse-not-settable` on solids and raster
footage, `import-as-refused` at set time (versus at importFile), the `precomp-cycle` wording, the names of a footage
layer's four extra top-level groups, and the frame rate and duration of a COMP_CROPPED_LAYERS comp (30 fps and 5 s in
the fake).
