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

## ae (launcher, probe runner and ingest, evidence ingest): no new npm dependencies

src/ae/launch.ts, gate.ts, probe.ts and evidence.ts use only acorn 8.19.0 (installed) and node builtins.

## ae: rows requested for docs/report-codes.md (docs is owned by the scaffold step)

New codes emitted by src/ae (stage `ae` for the launcher's thrown LaunchError items, `probe` for probe.ts, `evidence` for evidence.ts). EVIDENCE_RUN_MISSING, EVIDENCE_JSON_INVALID and EVIDENCE_FRAME_MISSING are also emitted by src/cli/evidence.ts with the same meaning and level, so one row each serves both.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `LAUNCH_FAILED` | error | ae | The launcher could not start: no such script or bundle folder, no way to tell the bundle's entry, osascript or AfterFX.exe would not start, AfterFX.exe not found, AE's main window never appeared (Windows), or not macOS/Windows | Pass the entry .jsx itself or `--ae-path`; nothing was sent to After Effects |
| `PROBE_FAILED` | error, warn | probe | A probe saved no `.aep`, its PROBE: channel could not be read back, it carried no `app_version` (warn), or osascript exited nonzero (warn); later probes of the same name are not launched | Read the osascript output in `data`; rerun after fixing; the staging folder is kept for inspection |
| `PROBE_RESULT` | info | probe | Where a probe's outputs were filed (`probes/results/<version>-<os>/`) | Commit them |
| `PROBE_INGEST` | info | probe | The ingest summary: how many calibration.json entries and matchnames.json rows the committed results confirm | Read `ingest-report.json` |
| `PROBE_ROW_CONTRADICTED` | warn | probe | A calibration.json entry or matchnames.json row disagrees with the committed probe results (`data` has the derived value) | Fix the table or rerun the probe; ingest never edits either file |
| `PROBE_RESULT_MISSING` | info | probe | A results file a check needs is not committed | Rerun that probe or accept the row as unchecked |
| `EVIDENCE_RUN_MISSING` | error | evidence | No EVIDENCE/ folder, no run.json and no run-<nn>.aep, or the run channel cannot be reassembled (`data.reason` is the RIFX reason: EVIDENCE_CHUNK_MISSING, EVIDENCE_END_MISSING, ...) | Run the bundle (or let it finish); a channel with a missing chunk means the save was interrupted |
| `EVIDENCE_JSON_INVALID` | error, warn | evidence | The run payload is not JSON or not a RunJson (error), or lacks some RunJson fields (warn, those checks are skipped) | Check the runtime version that wrote it |
| `EVIDENCE_MANIFEST_MISSING` | warn | evidence | The bundle has no manifest.json and no *.manifest.jsx, so the build id and checksums cannot be checked | Ingest the folder the build wrote |
| `EVIDENCE_LAYER_MISSING` | error | evidence | A layer in the build's expected.export.json is absent from run.json (or from a full export carried in the evidence) | It was never built; read the failures in summary.md |
| `EVIDENCE_LAYER_FAILED` | error | evidence | run.json marks a layer failed (`data` is step, error, line) | Fix the cause and rebuild |
| `EVIDENCE_LAYER_UNEXPECTED` | warn | evidence | run.json or the export holds a layer the build does not | Probably a stale project or a human-added layer |
| `EVIDENCE_LAYER_RENAMED` | info | evidence | A full export names a layer differently from the build | Nothing; identity is the token |
| `EVIDENCE_LAYER_ORDER` | warn | evidence | A full export's layer order differs from the build | Check mattes and stacking |
| `EVIDENCE_SUMMARY_MISMATCH` | warn | evidence | run.json's summary disagrees with its own records or the build (counts, chunks the runtime did not record loading) | Look for a runtime that stopped early |
| `EVIDENCE_FRAME_MISSING` | error | evidence | A frame listed in run.json (after the 30 s wait) or in the manifest's options.frames is not in EVIDENCE/ | Save it with Composition > Save Frame As under that name (README-RUN.txt lists the time), then ingest again |

Existing rows src/ae/evidence.ts also emits (stage `evidence`), with the meaning used: `EVIDENCE_CHANNEL` (info: which channel run.json came from; warn: an older copy in the other channel disagrees), `EVIDENCE_SPLIT` (info: run evidence reassembled from part files), `EVIDENCE_FRAMES_MANUAL` (info: a frame accepted by name, hand-saved or not recorded by the runtime), `SNAPSHOT_MISSING` (warn: no expected.export.json found in the bundle, the manifest's snapshot folder or `.aeb/builds/<buildId>/`), `BUILD_ID_MISMATCH` (error: run.json's buildId is not the bundle's), `CHECKSUM_MISMATCH` (warn: a chunk on disk differs from manifest bytes, sha8 or sha256), `CALIBRATION_DEFAULT` (warn: the run used the default calibration entry), `PREF_UNKNOWN` (info), `FONT_SUBSTITUTED` (warn: a text layer's font status is substitute or missing), `GRADIENT_PRESET_FAILED` (error: numLayers + 1, nothing selected; Root Vectors numProperties + 1, only the layer selected), `COMMAND_UNVERIFIED` (warn), `EASE_ARITY_ADJUSTED` (info), `FONT_SYNC_FROZEN` (info when restored, warn when not). run.json's own `warnings[]` codes are passed through at level warn. `LAUNCH_BUSY` and `SCRIPT_PARSE_ERROR` (stage `ae`, level error) are the LaunchError items of src/ae/launch.ts; when a refusal happens inside probe() the same item is reported with stage `probe`.

## ae: lock file name

The task named the lock `~/.aeb/ae.lock`; ARCHITECTURE 6.10 rule 2 says `~/.aeb/launch.lock`. src/ae/launch.ts uses `~/.aeb/ae.lock` (defaultLockFile, overridable through RunOptions.lockFile). Whoever owns the spec or docs should pick one; the launcher also refuses while any osascript DoScriptFile process is alive, so a run.sh launch and an aeb launch cannot overlap whichever name wins.

## cli: no new npm dependencies

src/cli uses node:util parseArgs, node:fs and the module indexes (ir, shared, ae, build, canvaskit, calibration). Nothing new is needed.

## cli: scaffold changes requested (scripts/, package.json and docs/ belong to the scaffold)

1. package.json `docs:commands` runs `scripts/check-docs.ts`, which does not exist. The checker is `src/cli/check-docs.ts` (scripts/ is off limits to module owners). Repoint it to `node --experimental-strip-types src/cli/check-docs.ts` (exit 1 when docs/commands.md drifts from the parseArgs definitions; `--write` regenerates the file; `--out <file>` writes the rendering elsewhere). Consider adding it to `npm run check` and CI.
2. docs/commands.md: the 24 table rows the definitions render are byte-identical to the committed rows. Only the preamble (line 3) differs, because the committed one says "at scaffold time" and names scripts/check-docs.ts. Run `node --experimental-strip-types src/cli/check-docs.ts --write` once and commit; after that `docs:commands` passes.
3. dist/aeb.cjs is the placeholder bundle of the old src/cli/index.ts. `npm run build` must be rerun and dist/ committed, otherwise `aeb` without AEB_DEV=1 still prints the placeholder line and the CI byte-identical check fails. A CJS bundle of the new CLI was built in the scratchpad with the same esbuild settings as scripts/build-dist.mjs and ran validate, ls, build ae, ae ingest and evidence ingest correctly; esbuild prints the harmless empty-import-meta warning for src/cli/paths.ts (as it already does for src/canvaskit/load.ts and src/build/build.ts).

## cli: rows requested for docs/report-codes.md

Codes src/cli emits itself (stage = the command's stage of section 3.4; `doctor` for aeb doctor):

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `CLI_USAGE` | error | any | Unknown command or flag, a flag value outside its choices, or the wrong number of positional arguments; nothing ran (exit 2) | Run `aeb <command> --help` and fix the invocation |
| `NOT_IMPLEMENTED` | error | any | The command (or one of its flags) needs a module this build does not have yet; the message names the module and its phase (exit 2) | Use the alternative the message names, or wait for that phase |
| `MODULE_UNAVAILABLE` | error | ae | Part of the command could not run because a later-phase module is missing (aeb ae ingest decodes the .aep but cannot type it into an IR without roundtrip.readExport) | Use the decoded payload files the report lists; the IR step lands in Phase 3 |
| `INPUT_UNREADABLE` | error | any | The input file or folder does not exist, cannot be read, or is not JSON (exit 2) | Check the path; regenerate the file |
| `COMMAND_FAILED` | error | any | An unexpected exception inside a command (exit 2), or `aeb ae run` returning a nonzero launcher exit | Rerun with AEB_DEBUG=1 for the stack; for ae run read the launcher stderr in `data` |
| `AE_VERSION_ABOVE_TARGET` | warn | validate | (`--target-ae`) the document uses a matchName whose minimum After Effects version (src/ae/matchnames.json) is above the target | Drop the feature or raise the target |
| `DOCTOR_NODE` | info or error | doctor | Node version against the 22.12 floor | Install Node 22.12 or newer |
| `DOCTOR_PACKAGES` | info or warn | doctor | Declared versus installed package versions; warn when a dependency is missing or differs | `npm ci` |
| `DOCTOR_VENDOR` | info, warn or error | doctor | Whether dist/vendor holds canvaskit.js, canvaskit.wasm and lottie.min.js | Restore dist/vendor from git or set AEB_VENDOR_DIR |
| `DOCTOR_AE` | info | doctor | After Effects installs found on disk with version and build; with `--ae` the launcher prerequisites (osascript, the launch lock, committed probe results) | Nothing; informational. A missing install only means a human runs the .jsx |
| `DOCTOR_FIGMA` | info | doctor | (`--figma`) FIGMA_TOKEN presence (never the value), proxy and CA environment, `--use-system-ca` support; the Tier 3 /meta probe waits for src/figma (Phase 1) | Follow section 9.3 for proxies and certificates |

Codes aeb ae ingest emits for an .aep it cannot read (the RifxError codes of src/ae/rifx.ts passed through as items, EVIDENCE_JSON_INVALID as the evidence reader of src/ae/evidence.ts uses it, and EXPORT_MISSING):

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `RIFX_BAD_MAGIC` | error | ae | The file is not a RIFX (After Effects) project | Pass the saved export-<nn>.aep |
| `EVIDENCE_CHUNK_UNPARSABLE` | error | ae | A folder name starting with AEB: does not have the `AEB:<name>:<index>:<chunk>` shape | Rerun the exporter; do not rename the evidence folders |
| `EVIDENCE_END_MISSING` | error | ae | A channel has chunks but no END marker: the script did not finish writing | Rerun the exporter and let it finish |
| `EVIDENCE_CHUNK_MISSING` | error | ae | The END count and the chunks found disagree (indices listed) | Rerun the exporter; check for a split export-<nn>.<k>.aep part that is missing |
| `EVIDENCE_CHUNK_CONFLICT` | error | ae | One chunk index or the END marker appears twice with different text | Rerun the exporter into a fresh project save |
| `GRADIENT_BLOB_UNPARSED` | error | ae | A prop.map gradient blob could not be parsed | Report the file; the stops fall back to the walker's readback |
| `EXPORT_MISSING` | error | ae | The .aep given to aeb ae ingest holds no AEB: or PROBE: channel payload (a project saved without running the exporter) | Run aeb-export.jsx from the newest handoff folder and pass the export-<nn>.aep it saves |
| `EVIDENCE_JSON_INVALID` | error | ae, evidence | A channel payload is not JSON, or JSON of the wrong shape (an ExportDoc needs `aebExport: 1`) | Rerun the exporter; pasted pages go through roundtrip.ingest (Phase 3) |

Existing codes the CLI also emits: `EVIDENCE_CHANNEL` (info, ae: which channel and files a payload came from), `SNAPSHOT_MISSING` and `BUILD_ID_MISMATCH` (ae ingest), `PREF_UNKNOWN` and `CALIBRATION_DEFAULT` (doctor: an installed AE version with no measured calibration entry). `build ae` passes buildAe's report and BuildError codes through unchanged (`BUILD_DIR_NOT_EMPTY`, `PLAN_SKIPPED`, ...), and `evidence ingest`, `ae run` and `probe` pass the ae module's items through; those owners document their codes.

## build: rows requested for docs/report-codes.md (docs is owned by the scaffold step)

Emitted by src/build (stage `build`) and not yet listed. Codes the build also emits that are already listed: CALIBRATION_DEFAULT, EXPRESSION_DROPPED, TEXT_LINE_SEPARATOR_REPLACED, SCRIPT_PARSE_ERROR (every ES3 gate failure, `data` carries line and column), plus the validate and lint codes it passes through.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `PLAN_SKIPPED` | info | build | src/plan was not available, so planIsolation (stage build) did not run and the document was emitted as imported | Expected until the plan module lands; then nothing to do |
| `RUNTIME_MISSING` | error | build | runtime/dist (or one of its lib files, or aeb-export.jsx at warn level) was not found, so the bundle's entry includes files that are not in the folder | Run `npm run build` (build:runtime) and build again |
| `ASSET_MISSING` | error | build | An image asset's file was not found under the asset root; the runtime imports a placeholder | Re-export the image or fix `Asset.path` |
| `ASSET_SHA_MISMATCH` | warn | build | An image file's sha256 differs from `Asset.sha256`; the file's own hash names it in the bundle | Re-import so the IR records the file actually used |
| `CHUNK_OVERSIZE` | warn | build | One layer alone exceeds runtime.chunkBytes, so its chunk is above 256 KB (still under the 1 MB gate limit) | Expect a slower chunk load (1.5 s per MB measured p08); split the layer if it matters |
| `PROPERTY_NOT_EMITTED` | info | build | A typed IR field has no After Effects property (repeater skew, skewAxis and opacity; blend on items other than groups and paints; a style blend name), so it is not built or exported | None; the field stays in the IR; narrow the IR type to retire it |
| `UPDATE_PLAN_STUB` | info | build | updatePlan is the Phase 3 stub and planned no ops | Update builds arrive in Phase 3 |

BuildError codes thrown by buildAe before anything is written (the CLI maps them to an error report): IR_INVALID (validate or lint errors; `report` carries them), BUILD_DIR_NOT_EMPTY, UPDATE_UNSUPPORTED (Phase 3), STRICT_PROBES, SCRIPT_PARSE_ERROR (an emitted or copied .jsx failed the gate), PATH_REJECTED, PRESET_UNRESOLVED, PRESET_PLACEHOLDER, BUILD_OPTIONS. If the CI doc grep scans thrown codes too, these need rows.

## build: notes for other owners

- runtime: the chunk shape is ARCHITECTURE 6.3 plus two documented additions: chunk 00 also carries the BuildDoc header (aeir, buildId, aeTarget, pixelScale) and, when `defs` does not fit in chunk 00, the remainder spills into `{ defs: {...} }` chunks placed before the first comp chunk; merge `defs` from every chunk before building. Long strings are split as `"..." + "..."` across lines (ES3 has no line continuation). AEB_MANIFEST.options also carries `frames` (the evidence frames of comps[0], default 0 and the last frame), since 6.8 does not say where the frame list lives. Static paths are `{ k: { ref } }` into defs. Layer identity tokens are the first line of `ae.comment` (separator '\n'); the frame-0 `aeb` layer and comp markers are in the payload, `protected: true`.
- runtime: buildAe gates every copied runtime file and refuses to write a bundle when one fails (an earlier runtime/dist had a raw non-ASCII byte in lib/es3-shim.jsx and `m.protected`, an ES3 future reserved word, in aeb-runtime.jsx; both fixed by 2026-10-28, and a Phase 0 build against the current runtime/dist is gate-clean).
- scaffold: scripts/build-dist.mjs copies only runtime/dist/*.jsx to dist/runtime/, not runtime/dist/lib/, so a bundled CLI finds no lib files (RUNTIME_MISSING).
- ae (launcher): section 6.9 says the launcher runs src/build/ast-gate.ts; src/ae/gate.ts is a separate implementation. astGate and resolveIncludes are exported from src/build/index.ts for that use.
- fake-ae: expected.export.json is documented in src/build/expected.ts (tree shape, AE-native units, identity.layerId 0, marker times in seconds). unchunk() in src/build/chunk.ts is the Node model of the runtime's chunk assembly.
- test fixtures: fingerprint vectors are pinned inline in src/build/fingerprint.test.ts; test/fixtures/fingerprint-vectors.json (named in 3.2) is still to be committed by the fixtures owner.
- plan: buildAe loads src/plan/index.ts through createRequire when the file exists and skips with PLAN_SKIPPED otherwise; once src/plan lands, a static import is better (the bundled CLI resolves ../plan relative to dist/ and never finds it).

## runtime: rows requested for docs/report-codes.md

The runtime writes these codes into `run.json.warnings` (records `{ type, code, layerName, token, detail }`,
section 6.4). Codes the runtime also emits that are already listed: BUILD_FAILED_AT, CALIBRATION_DEFAULT,
PREF_UNKNOWN, FONT_SYNC_FROZEN, FONT_SUBSTITUTED, TEXT_BASELINE_READBACK, TEXT_ANCHOR_LOCKED,
EASE_ARITY_ADJUSTED, EXPRESSION_DROPPED, GRADIENT_PRESET_FAILED, LAYER_STYLE_SKIPPED, MATTE_PRECOMP,
EVIDENCE_FRAMES_MANUAL, EVIDENCE_CHANNEL, EVIDENCE_SPLIT (report palette line), ROLLBACK_BY_DELETE; and
IR_INFLUENCE_RANGE (requested by ir above; the runtime clamps a stray influence and reports it).

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `LAYER_SKIPPED` | needs-human | build (runtime) | A layer kind this runtime does not build yet (footage until 70-footage lands); a `needs-human:` comp marker names it | Import the footage by hand, or wait for the footage section |
| `EFFECT_SKIPPED` | needs-human | build (runtime) | An effect kind the 90-effects stub does not add (setMatte, motionTile, raw); a `needs-human:` comp marker names it | Add the effect by hand in AE |
| `TEXT_RUNS_SKIPPED` | warn | build (runtime) | Styled runs on an AE below 24.3 (no `characterRange`); the text keeps the document style | Run on AE 24.3+ or restyle by hand |
| `BUNDLE_LOCATED_BY_HAND` | info | build (runtime) | The bundle folder or a chunk was not next to the runtime and was picked in a file dialog | Keep the handoff folder together |
| `ASSET_MISSING` | needs-human | build (runtime) | A file the manifest lists under `assets` or `presets` is missing from the bundle | Rebuild or copy the file into the handoff folder |

## runtime: requests to the scaffold

- `npm test` globs `test/**/*.test.ts` and `src/**/*.test.ts` only. The runtime's tests live in
  `runtime/test/*.test.ts` (they execute runtime/dist/*.jsx in node:vm against `runtime/test/mock-ae.ts`);
  please add `"runtime/test/**/*.test.ts"` to the test script, and `runtime/test/**/*.ts` to the root
  tsconfig `include` (it currently excludes `runtime/**`, which should stay excluded for the `.jsx` files).
  They type-check cleanly today with a tsconfig that extends the root one and includes `runtime/test/*.ts`.
- They load `runtime/dist/`, so CI must run `npm run build:runtime` before them (the check job already builds
  after the tests; the tests need the build first, or a pretest step).

## runtime: requests to the build module

- Write `EVIDENCE/` into every bundle. The runtime tries `Folder.create()` but with the write preference off
  that may be refused (not measured); without the folder no frame and no `run-<nn>.aep` can be written.
- Evidence frames: the runtime saves `AEB_MANIFEST.options.frames` (an optional array of frame numbers of the
  main comp) and, when absent, the first and the last frame (`0` and `durationFrames - 1`). `README-RUN.txt`
  must list the same frames. `options.frames` and `options.finalAlert` (default false: no modal alert) are
  two optional fields beyond the manifest of section 6.1.
- The entry script: `#include` `lib/aeb-stringify.jsx`, `lib/aeb-evidence.jsx` (and `lib/es3-shim.jsx` if
  wanted), `lib/aeb-runtime.jsx` and `<name>.manifest.jsx`, then `AEB.main(AEB_MANIFEST);`. The runtime
  reloads the two libs itself with `$.evalFile` when they are missing.
- Do not pre-scale in the payload: the runtime converts precomp `timeRemap` values from frames to seconds and
  effect opacities from the IR's 0..1 to the effect range (Drop Shadow 255 from
  `calibration.dropShadowOpacityScale` or the measured 255; Fill 1), and scales the matching ease speeds.
- `TextDocument.box.size` is used as the AE box (the fixed-box safety extension of 10.13 must already be in
  it); `TextPlacement.predicted.firstBaselineFromTop` (or `box.firstBaselineFromTop`) is the pin on 24.6+.
- `run.json` carries three fields beyond `RunJson`: `chunks[].sha8` (printed per 6.1), `fontsProject`
  (`{ missingOrSubstituted, used }` PostScript names) and `fatal` (`{ step, error, line }` when the run
  stopped early). `ExportLayer` carries two beyond the type: `source` (`{ kind: shape | text | null | solid |
  adjustment | precomp | footage | camera | light | other, comp?, ... }`) and `markers` (layer markers,
  times in seconds); comp and layer marker times in an ExportDoc are seconds (AE-native), not frames.

## fake-ae: notes for the ir and runtime owners (no new npm dependencies)

The fake AE (test/fake-ae/) uses only installed packages: acorn (the ES3 parse that stands in for AE's modal), ajv and
ts-json-schema-generator (tests only, to validate run.json and the ExportDoc against src/ir/types.ts).

- RunJson (src/ir/types.ts) does not declare two fields the runtime writes: `chunks[].sha8` (6.1 says the sha8 is printed
  in run.json) and `fontsProject` (6.8's missingOrSubstitutedFonts and usedFonts). The Phase 0 test in
  test/fake-ae/phase0.test.ts validates run.json with additional properties allowed and prints the undeclared fields as a
  test diagnostic; add them to RunJson (or drop them from the runtime) and the strict check can be used there too.
- `CallLog` (the `calls` of runJsx, section 4) is defined in test/fake-ae/types.ts; move it to src/ir/types.ts if another
  module should type against it.
- The behaviors the fake assumes without a measurement (evidence `likely`, `documented` or `pessimistic` in
  test/fake-ae/traps.json) are the P12 candidates: executeCommand against an inactive comp does nothing, File.remove and
  Folder.create refused with the preference off, a new layer becomes the only selected layer, style groups cannot be
  enabled directly, Position_0/_1 refuse writes while joined, setValue(string) and TextDocument.text reset runs.

## integrator (Phase 0): requests to the scaffold

- scripts/build-dist.mjs copies runtime/dist/*.jsx to dist/runtime/ but not runtime/dist/lib/*.jsx. The bundled
  CLI now skips that incomplete folder (src/build/build.ts findRuntimeDir) and uses the repo's runtime/dist, so
  `node bin/aeb.js build ae` works from a clone that has runtime/dist committed. Copying lib/ too (to
  dist/runtime/lib/) would make dist/ self-contained.

## Phase 0 fixer (2026-10-28): requests to the scaffold owner (root files, scripts/, bin/, CI, probes/)

No new npm dependencies. Each item below is a review finding the fixer could not close inside src/, runtime/, test/ or docs/.

1. **scripts/build-dist.mjs: copy `runtime/dist/lib/*.jsx` to `dist/runtime/lib/`** (line 60 copies only `runtime/dist/*.jsx`). Until then the bundled CLI skips the incomplete `dist/runtime/` and uses the clone's `runtime/dist` (src/build/build.ts runtimeCandidates), so `dist/aeb.cjs` outside a clone refuses with RUNTIME_MISSING. Then commit `runtime/` (src, lib, dist), `dist/runtime/` and the rebuilt `dist/aeb.cjs` together, so a plain clone and the CI byte-identical rebuild both work.
2. **package.json `docs:commands`**: point it at `node --experimental-strip-types src/cli/check-docs.ts` (scripts/check-docs.ts does not exist) and add it to `npm run check` and CI. docs/commands.md was regenerated with `--write` and matches the parseArgs definitions now.
3. **Runtime tests**: the earlier request is settled by moving them: `runtime/test/*.ts` now live in `test/runtime/` (runtime.test.ts, tables.test.ts, bundle.ts, mock-ae.ts), so the existing `test/**/*.test.ts` glob runs them and the root tsconfig type-checks them. They read the committed `runtime/dist/`, so CI must either keep `runtime/dist` committed (the plan) or run `npm run build:runtime` before `npm test`.
4. **bin/aeb.js: apply the 22.12 floor only on the development branch** (type stripping). With `dist/aeb.cjs` present, require Node 20 (section 14; esbuild targets node20) and let the browser backend and `.ts` motion scripts check for themselves.
5. **scripts/es3-gate.mjs**: reuse the gate of src/build/ast-gate.ts (run it under `--experimental-strip-types`) or port its rules: the trailing-comma token scan (`var a = [1, 2,];` passes today), the literal-only check on `*.data.*.jsx`, `*.manifest.jsx` and `aeb-export.config.jsx`, stripping `// @include`, and fix the header that lists `.indexOf(` as rejected. Section 6.9 also asks for a runtime tsconfig (allowJs, checkJs, types-for-adobe) over `runtime/src/**/*.jsx` in `npm run check`.
6. **scripts/build-runtime.mjs: inject the matchName table** (section 4: the runtime depends on "matchnames (table copied at build)"): emit the typed-map forward table, the vector blend table and the arity column as one ES3 literal (for example `runtime/dist/lib/aeb-table.jsx`, gate-checked) for 50-shape, 45-layer, 90-effects and export/30-props to read. Until then `test/runtime/tables.test.ts` asserts AEB.SHAPE_ITEMS, the group and repeater transform tables and AEB.VECTOR_BLEND equal typed-map.ts and enums.json entry by entry.
7. **probes/: move (or symlink) the committed 26.5 suite results to `probes/results/26.5-mac/`** as section 4 says. `aeb probe ingest` reads every `probes/results/<target>/` folder that holds probe results and falls back to `probes/ae-26.5-macos/results` for 26.5-mac until the move.
8. **calibration.json** (root file, not edited): `runtime.chunkBytes`, `runtime.lineChars`, `runtime.evidenceMaxBytes`, `runtime.maxDepth` and `runtime.msPerPresetCommand` at 26.5-mac are tagged measured with basis inferred or bound. src/calibration.ts now reads them as unmeasured (`isMeasured`: tag measured AND basis run or lookup), so they leave the AEB_MANIFEST measured list; retagging them `default` in the file (keeping basis and source) would make the file say the same thing.
