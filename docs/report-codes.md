# Report codes

Every `ReportItem.code` the CLI can emit, with its level, the stage that emits it and what to do about it. CI fails when the source emits a code that is not listed here, and module owners add their rows in the same change that adds the code. Seeded from docs/ARCHITECTURE.md (section 3.4 and wherever a code is introduced); levels and remedies are filled in as modules land. `test/report-codes.test.ts` (in `npm test`) scans src/, runtime/src and runtime/lib for emitted codes and fails on a code without a row or an emitted code with a blank Level, Stage or Meaning. Stage `evidence (run.json)` means the runtime writes the code into run.json.warnings and `aeb evidence ingest` reports it.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `AABB_MISMATCH` | warn, error | validate, import | The layer's comp-space box differs from origin.figma.absoluteBoundingBox: warn above 0.05 px, error above 0.5 px (the layer gets a needs-human marker) | Check the transform chain; re-import with --strict to refuse |
| `AABB_UNCHECKED` | info | validate, import | A Figma-sourced layer whose box or Figma box could not be compared (keyed transform, null bounds) | Nothing |
| `AE_VERSION_ABOVE_TARGET` | warn | validate | (`--target-ae`) the document uses a matchName whose minimum After Effects version (src/ae/matchnames.json) is above the target | Drop the feature or raise the target |
| `ARC_BAKED` | | | | |
| `ASSET_MISSING` | error, needs-human | build, evidence (run.json) | An image asset file was not found under the asset root (build), or a file the manifest lists under assets or presets is missing from the bundle (runtime); a placeholder or a needs-human marker stands in | Re-export the image or fix `Asset.path`; copy the whole handoff folder |
| `ASSET_SHA_MISMATCH` | warn | build | An image file's sha256 differs from `Asset.sha256`; the file's own hash names it in the bundle | Re-import so the IR records the file actually used |
| `BACKEND_CANNOT_SHOW` | | | | |
| `BAKED_TRACK` | | | | |
| `BUDGET_BLOCKED` | | | | |
| `BUDGET_SPLIT_REQUIRED` | | | | |
| `BUILD_DIR_NOT_EMPTY` | error | build | The handoff folder already holds files; builds never overwrite an earlier bundle | Pick the next handoff/<name>-<nn> (the default without -o) |
| `BUILD_FAILED_AT` | error | evidence (run.json), ae | A layer step or the whole run failed: run.json records `{ step, error, line }` and a comp marker `AEB FAILED AT <id>/<step>` (layer), or the status line `aebridge ... STOPPED at <step>` that `aeb ae run` reports (fatal) | Read the step and error; fix the IR or the bundle and rebuild |
| `BUILD_ID_MISMATCH` | error | evidence, ae | run.json or the export belongs to another build than the bundle or the `--build` snapshot | Ingest the evidence beside the bundle it came from |
| `BUILD_OPTIONS` | error | build | buildAe was called without an output folder or with a malformed buildId | Pass -o handoff/<name>-<nn>; library callers pass opts.out |
| `BUILD_PLAN_DRIFT` | error | build | planIsolation at stage build returned a decision other than `ctOff` (3.2): the plan materialized in the IR is stale; nothing was written | Re-run the import or the motion pass so the plan is applied there, then build again |
| `BUNDLE_LOCATED_BY_HAND` | info | evidence (run.json) | The bundle folder or a chunk was not next to the runtime and was picked in a file dialog | Keep the handoff folder together |
| `CALIBRATION_DEFAULT` | warn | build, evidence, doctor, evidence (run.json) | No measured calibration entry for the target or the running AE version: the default entry and conservative mode are used (6.7) | Run the probes on that machine and `aeb probe ingest` |
| `CANVASKIT_INIT_FAILED` | error | render, doctor | The vendored CanvasKit failed to initialize | Reinstall; check the Node version against `aeb doctor` |
| `CANVASKIT_MISSING` | error | render, doctor | canvaskit.js and canvaskit.wasm were not found in dist/vendor or AEB_VENDOR_DIR | Restore dist/vendor from git or set AEB_VENDOR_DIR |
| `CHECKSUM_MISMATCH` | warn | evidence | A data chunk on disk differs from the manifest (bytes, sha8 or sha256): the folder was edited or converted after the build | Rebuild, and copy the handoff folder as is (no line-ending conversion) |
| `CHUNK_OVERSIZE` | warn | build | One layer alone exceeds runtime.chunkBytes, so its chunk is above 256 KB (still under the 1 MB gate limit) | Expect a slower chunk load (1.5 s per MB, measured p08); split the layer if it matters |
| `CLIP_PRECOMP` | | | | |
| `CLI_USAGE` | error | any | Unknown command or flag, a flag value outside its choices, or the wrong number of positional arguments; nothing ran (exit 2) | Run `aeb <command> --help` and fix the invocation |
| `COLOR_PROFILE_ASSUMED` | | | | |
| `COLOR_PROFILE_P3` | | | | |
| `COMMAND_FAILED` | error | any | An unexpected exception inside a command (exit 2), or `aeb ae run` returning a nonzero launcher exit | Rerun with AEB_DEBUG=1 for the stack; for ae run read the launcher stderr in `data` |
| `COMMAND_UNVERIFIED` | warn | evidence | An executeCommand id did not verify by readback, even after opening the comp in the viewer; the fallback was used | Nothing unless styles are missing; rerun the probes on that machine |
| `COMPARE_LAYER_DIFF` | | | | |
| `COMPARE_SIZE_MISMATCH` | | | | |
| `COMPONENT_NOT_SHARED` | | | | |
| `COMP_CROPPED_LAYERS` | | | | |
| `CROP_MOVES_WITH_LAYER` | | | | |
| `CT_FORCED_OFF` | | | | |
| `DOCTOR_AE` | info | doctor | After Effects installs found on disk with version and build; with `--ae` the launcher prerequisites (osascript, the launch lock, committed probe results) | Nothing; informational. A missing install only means a human runs the .jsx |
| `DOCTOR_FIGMA` | info | doctor | (`--figma`) FIGMA_TOKEN presence (never the value), proxy and CA environment, `--use-system-ca` support; the Tier 3 /meta probe waits for src/figma (Phase 1) | Follow section 9.3 for proxies and certificates |
| `DOCTOR_NODE` | info or error | doctor | Node version against the 22.12 floor | Install Node 22.12 or newer |
| `DOCTOR_PACKAGES` | info or warn | doctor | Declared versus installed package versions; warn when a dependency is missing or differs | `npm ci` |
| `DOCTOR_VENDOR` | info, warn or error | doctor | Whether dist/vendor holds canvaskit.js, canvaskit.wasm and lottie.min.js | Restore dist/vendor from git or set AEB_VENDOR_DIR |
| `EASE_ARITY_ADJUSTED` | info | evidence, evidence (run.json) | The ease list length differed from the live propertyValueType arity; the runtime padded or trimmed it | Regenerate the ae block with compileAe |
| `EFFECT_SKIPPED` | needs-human | evidence (run.json) | An effect kind the 90-effects stub does not add (setMatte, motionTile, raw); a `needs-human:` comp marker names it | Add the effect by hand in AE |
| `EMPTY_NODE_SKIPPED` | | | | |
| `EVIDENCE_CHANNEL` | info, warn | evidence, ae, evidence (run.json) | Which channel run.json or an export came from (info); an older copy in the other channel disagrees, EVIDENCE/ is missing so run-NN.aep went to the bundle root, or `--no-evidence-aep` with the preference off left run.json in the palette only (warn) | Nothing for info; for warn, keep EVIDENCE/ in the folder and read the palette text |
| `EVIDENCE_CHUNK_CONFLICT` | error | ae | One chunk index or the END marker appears twice with different text | Rerun the exporter into a fresh project save |
| `EVIDENCE_CHUNK_MISSING` | error | ae | The END count and the chunks found disagree (indices listed) | Rerun the exporter; check for a split export-<nn>.<k>.aep part that is missing |
| `EVIDENCE_CHUNK_UNPARSABLE` | error | ae | A folder name starting with AEB: does not have the `AEB:<name>:<index>:<chunk>` shape | Rerun the exporter; do not rename the evidence folders |
| `EVIDENCE_END_MISSING` | error | ae | A channel has chunks but no END marker: the script did not finish writing | Rerun the exporter and let it finish |
| `EVIDENCE_FRAMES_MANUAL` | info | evidence, evidence (run.json) | A frame was accepted by name: hand-saved, or not recorded by the runtime | Nothing |
| `EVIDENCE_FRAME_MISSING` | error | evidence | A frame listed in run.json (after the 30 s wait) or in the manifest's options.frames is not in EVIDENCE/ | Save it with Composition > Save Frame As under that name (README-RUN.txt lists the time), then ingest again |
| `EVIDENCE_FRAME_STALE` | warn | evidence | A frame file is older than this run (from an earlier run of the same bundle) and is not compared | Save the frame again with Composition > Save Frame As, then ingest again |
| `EVIDENCE_JSON_INVALID` | error, warn | evidence | The run payload is not JSON or not a RunJson (error), or lacks some RunJson fields (warn, those checks are skipped) | Check the runtime version that wrote it |
| `EVIDENCE_LAYER_FAILED` | error | evidence | run.json marks a layer failed (`data` is step, error, line) | Fix the cause and rebuild |
| `EVIDENCE_LAYER_MISSING` | error | evidence | A layer in the build's expected.export.json is absent from run.json (or from a full export carried in the evidence) | It was never built; read the failures in summary.md |
| `EVIDENCE_LAYER_ORDER` | warn | evidence | A full export's layer order differs from the build | Check mattes and stacking |
| `EVIDENCE_LAYER_RENAMED` | info | evidence | A full export names a layer differently from the build | Nothing; identity is the token |
| `EVIDENCE_LAYER_UNEXPECTED` | warn | evidence | run.json or the export holds a layer the build does not | Probably a stale project or a human-added layer |
| `EVIDENCE_MANIFEST_MISSING` | warn | evidence | The bundle has no manifest.json and no *.manifest.jsx, so the build id and checksums cannot be checked | Ingest the folder the build wrote |
| `EVIDENCE_RUN_MISSING` | error | evidence | No EVIDENCE/ folder, no run.json and no run-<nn>.aep, or the run channel cannot be reassembled (`data.reason` is the RIFX reason: EVIDENCE_CHUNK_MISSING, EVIDENCE_END_MISSING, ...) | Run the bundle (or let it finish); a channel with a missing chunk means the save was interrupted |
| `EVIDENCE_SPLIT` | info | evidence | The run or export payload was above runtime.evidenceMaxBytes and was saved as part files <name>-<nn>.<k>.aep, each a complete channel; they were read one by one and joined | Nothing |
| `EVIDENCE_SUMMARY_MISMATCH` | warn | evidence | run.json's summary disagrees with its own records or the build (counts, chunks the runtime did not record loading) | Look for a runtime that stopped early |
| `EXPORT_MISSING` | error | ae | The .aep given to aeb ae ingest holds no AEB: or PROBE: channel payload (a project saved without running the exporter) | Run aeb-export.jsx from the newest handoff folder and pass the export-<nn>.aep it saves |
| `EXPRESSION_DROPPED` | warn | build, evidence (run.json) | An expression was not emitted: no --allow-expressions, a source other than motion or ae, not ES3, or a reference outside the AE expression globals; the IR and the build snapshot keep it | Pass --allow-expressions from a motion or ae source, or rewrite the expression |
| `EXPRESSION_KEPT` | | | | |
| `EXPRESSION_OVERRIDES_KEYS` | | | | |
| `FIGMA_PLATFORM_ERROR` | | | | |
| `FIGMA_TOKEN` | | | | |
| `FLIP_SIGN_CHANGED` | warn | validate | A scale key changes the sign of an axis (a flip AE interpolates through zero) | Check the flip is intended |
| `FONT_SUBSTITUTED` | warn | evidence, evidence (run.json) | A text layer's font status is substitute or missing in the run | Install the font or accept the substitution; `aeb fonts doctor` lists candidates |
| `FONT_SYNC_FROZEN` | info, warn | evidence, evidence (run.json) | Adobe Fonts sync was frozen for the build on 24.6+ and restored afterwards (info), or not restored (warn) | For warn, turn font sync back on in AE |
| `FRAME_BG_OMITTED` | | | | |
| `FRAME_EFFECT_APPROX` | | | | |
| `FRAME_PAINTS_SPLIT` | | | | |
| `FRAME_STROKE_ORDER` | | | | |
| `GRADIENT_ANIM_REJECTED` | | | | |
| `GRADIENT_BLOB_UNPARSED` | error | ae | A prop.map gradient blob could not be parsed | Report the file; the stops fall back to the walker's readback |
| `GRADIENT_PRESET_FAILED` | error | evidence, evidence (run.json) | applyPreset hit one of the two failure signatures of 6.6 (a new layer, or a new group); the stray item was removed and a solid fill of the first stop stands in | Apply presets/<sha>.ffx by hand (the needs-human marker names it) |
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
| `INPUT_UNREADABLE` | error | any | The input file or folder does not exist, cannot be read, or is not JSON (exit 2) | Check the path; regenerate the file |
| `IR_DANGLING_REF` | error | validate | `parent`, `helperOf`, `matte.source`, `crop.matteLayer`, a Set Matte source, a footage, comp, folder, font or asset reference that resolves to nothing | Point the reference at an existing id in the same comp or list |
| `IR_DUPLICATE_ID` | error | validate | An id used twice in its scope (layers within a comp, items and masks within a layer, folders, footage, comps, fonts, assets) | Mint a new id for one of them; ids are the one field every stage must preserve |
| `IR_EASE_ARITY` | error | validate | An `ae` ease list whose length is not the property's arity (1 for OneD, COLOR, SHAPE and spatial, 2 for TwoD, 3 for ThreeD, section 6.5) | Regenerate the `ae` block with `compileAe` |
| `IR_EMITTER_MARK` | error | validate, build | An identity token line (`^aeb:(fig\|cl\|ae):`) heads a layer, comp or folder comment, or a frame-0 marker named `aeb` is in the IR: both are emitter-only (11.2) | Remove them from the IR; toBuildDoc writes them |
| `IR_GROUP_ORDER` | error | validate | Indexed matchName siblings in an `extra` tree (Dash 1, Dash 2, ...) out of insertion order | Keep AE's insertion order; the runtime addProperty()s them in sequence |
| `IR_HANDLE_RANGE` | error | validate | A cubic handle `x` is outside [0, 1] | Clamp the time fraction; `y` may overshoot |
| `IR_INFLUENCE_RANGE` | error | validate | An `ae` ease influence outside [0.1, 100] (AE rejects 0, 0.01 and 101, measured p04) | Clamp; `shared.compileAe` already does |
| `IR_INVALID` | error | build | buildAe refused the document: validation or lint errors (`data` and the report carry them); nothing was written | Run `aeb validate` and fix the errors, or pass --force to build anyway |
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
| `KEYS_MERGED` | info | build, merge | An update op merges keys into a property the human also keyed (11.4) | Check the merged keys in AE |
| `KEYS_REPLACED` | info | build | An update op replaces the keys of a property (11.4) | Nothing |
| `KEY_NO_EASE` | error | validate | A key with neither handles nor an ae block; buildAe prevents it by calling compileAe first | Run the motion pass or compileAe |
| `LAUNCH_BUSY` | error | ae, probe | Another aeb launch holds ~/.aeb/launch.lock, a timed-out run is still running in AE, or an osascript DoScriptFile process is alive; nothing was sent | Wait for the running script to finish (never kill osascript); after a timeout, `aeb ae run --clear-lock` once AE shows the script has finished |
| `LAUNCH_FAILED` | error | ae | The launcher could not start: no such script or bundle folder, no way to tell the bundle's entry, osascript or AfterFX.exe would not start, AfterFX.exe not found, AE's main window never appeared (Windows), or not macOS/Windows | Pass the entry .jsx itself or `--ae-path`; nothing was sent to After Effects |
| `LAUNCH_TIMEOUT` | error | ae | The AppleEvent timed out (-1712) while AE kept running the script; the lock is kept so no second script can be sent | Wait for the run's evidence, then `aeb evidence ingest`; use --clear-lock only once AE is idle |
| `LAYER_SKIPPED` | needs-human | evidence (run.json) | A layer kind this runtime does not build yet (footage until 70-footage lands); a `needs-human:` comp marker names it | Import the footage by hand, or wait for the footage section |
| `LAYER_STYLE_SKIPPED` | needs-human | evidence (run.json) | A layer style was not applied: its command ids are not measured for this AE, or the readback failed twice (6.6) | Apply the style by hand (the needs-human marker names it) |
| `MATTE_PRECOMP` | info | evidence (run.json), plan | A matte shared by several consumers was precomposed (10.10) | Nothing |
| `MCP_CALL_BUDGET` | | | | |
| `MCP_DUMP_INCOMPLETE` | | | | |
| `MCP_DUMP_SPLIT` | | | | |
| `MCP_DUMP_STALE` | | | | |
| `MCP_DUMP_UNKNOWN` | | | | |
| `MCP_IMAGE_OMITTED` | | | | |
| `MODULE_UNAVAILABLE` | error | ae | Part of the command could not run because a later-phase module is missing (aeb ae ingest decodes the .aep but cannot type it without roundtrip.readExport) | Use the decoded payload files the report lists; the IR step lands in Phase 3 |
| `MORPH_SUBPATH_MISMATCH` | | | | |
| `MOTION_API_UNAVAILABLE` | | | | |
| `MOTION_IMPORT_REJECTED` | | | | |
| `MOTION_SCRIPT_INVALID` | | | | |
| `MOTION_TS_UNSUPPORTED` | | | | |
| `NODE_EXTRA_CA_CERTS` | | | | |
| `NODE_OPTIONS` | | | | |
| `NODE_REMOVED` | | | | |
| `NOT_IMPLEMENTED` | error | any | The command (or one of its flags) needs a module this build does not have yet; the message names the module and its phase (exit 2) | Use the alternative the message names, or wait for that phase |
| `NO_PROXY` | | | | |
| `NO_VALUE` | | | | |
| `PASS_THROUGH_AS_NORMAL` | | | | |
| `PATH_REJECTED` | error | build | An emitted path failed the path lint of 3.1 (forbidden characters, a trailing dot or space, over 200 bytes); nothing was written | Report it: emitted names come from slugs and fixed lists, never from data |
| `PLAN_SKIPPED` | warn | build | src/plan is not available, so planIsolation (stage build) did not run: CT and isolation are not re-checked and the document is emitted as imported | Expected until the plan module lands; then nothing to do |
| `PNG_CORRUPT` | error | evidence, render | A PNG frame fails its CRC or zlib check | Save the frame again |
| `PNG_NOT_PNG` | error | evidence, render | A file named as a PNG frame is not a PNG | Save the frame again as PNG |
| `PNG_TRUNCATED` | error | evidence, render | A PNG frame ends early (the asynchronous write had not finished, or the copy was cut) | Wait, or save the frame again |
| `PNG_UNSUPPORTED` | error | evidence, render | A PNG layout the reader does not decode (for example interlaced or 16-bit palette) | Save the frame from AE at 8 bpc |
| `POLYSTAR_BAKED` | | | | |
| `PREF_UNKNOWN` | info | evidence, doctor, evidence (run.json) | The scripting write preference could not be read (the runtime settled it with a probe file), or cannot be read from Node | Nothing; the preference is assumed off |
| `PRESET_PLACEHOLDER` | error | build | A generated .ffx still carries the AEUX rampPoint placeholder text (AE would silently render the default gradient); nothing was written | Report it; genFfx must substitute every stop |
| `PRESET_UNRESOLVED` | error | build | A preset listed in the BuildDoc has no gradient paint to regenerate it from | Report it; toBuildDoc and the preset list disagree |
| `PROBE_FAILED` | error, warn | probe | A probe saved no `.aep`, its PROBE: channel could not be read back, it carried no `app_version` (warn), or osascript exited nonzero (warn); later probes of the same name are not launched | Read the osascript output in `data`; rerun after fixing; the staging folder is kept for inspection |
| `PROBE_INGEST` | info | probe | The ingest summary per target: how many calibration.json entries and matchnames.json rows the committed results confirm, and what was (or with --dry-run would be) written for a new target | Read probes/results/<target>/ingest-report.json; commit the edited tables |
| `PROBE_RESULT` | info | probe | Where a probe's outputs were filed (`probes/results/<version>-<os>/`) | Commit them |
| `PROBE_RESULT_MISSING` | info | probe | A results file a check needs is not committed | Rerun that probe or accept the row as unchecked |
| `PROBE_ROW_CONTRADICTED` | warn | probe | An existing calibration.json entry or matchnames.json row disagrees with the committed probe results (`data` has the derived value); ingest never overwrites an existing measured entry | Fix the table or rerun the probe |
| `PROJECT_EXISTS` | warn | evidence (run.json) | <name>.aep already exists in the handoff folder (an earlier run the animator may keep working in), so this run saved <name>-<k>.aep and left it untouched; run.json.projectPath names the file used | Nothing; open the newer project, or build a new handoff folder |
| `PROPERTY_NOT_EMITTED` | info | build | A typed IR field has no After Effects property (repeater skew, skewAxis and opacity; blend on items other than groups and paints; a style blend name), so it is not built or exported | None; the field stays in the IR |
| `PROXY_AUTH_UNSUPPORTED` | | | | |
| `RIFX_BAD_MAGIC` | error | ae | The file is not a RIFX (After Effects) project | Pass the saved export-<nn>.aep |
| `ROLLBACK_BY_DELETE` | info | evidence (run.json) | With --rollback a failed build removed every item and layer it created | Fix the failure and run again |
| `RUNTIME_MISSING` | error | build | runtime/dist (or one of its lib files, or aeb-export.jsx) was not found; the build is refused before anything is written | Run `npm run build` (build:runtime) or set AEB_RUNTIME_DIR, and build again |
| `SCHEMA_INVALID` | error | validate | The document does not match src/ir/schema.json; `at` is the failing JSON pointer, `data` the ajv keyword and params | Fix the field named; for a union the message names the branch the `kind` selected |
| `SCRIPT_NOT_RUN` | error | ae | osascript exited 0 but AE answered DoScriptFile with something other than `0` (`1` when it refused the script, usually because a modal such as the second-script or a parse-error dialog is open) | Look at AE, dismiss the dialog by hand, then run again |
| `SCRIPT_PARSE_ERROR` | error | ae, build, probe | A .jsx (or a chunk, the manifest, the exporter config, or the entry's resolved includes) failed the ES3 gate of 6.9; nothing was sent to AE or written | Fix the file named at line and column; generated files point at a build bug |
| `SINGLE_FILE_TOO_LARGE` | | | | |
| `SKEW_BAKED` | | | | |
| `SNAPSHOT_MISSING` | warn | evidence, ae | No expected.export.json or snapshot for the build id: the per-layer comparison or the identity resolution is skipped or low confidence | Keep .aeb/builds/<buildId>/ or the bundle's expected.export.json; pass --build |
| `SPLIT_CHARS` | | | | |
| `SPRING_CLIPPED` | | | | |
| `SPRING_PRESET_UNVERIFIED` | | | | |
| `SPRING_SETTLED` | | | | |
| `SQUIRCLE_BAKED` | | | | |
| `SQUIRCLE_MISMATCH` | | | | |
| `SQUIRCLE_REGEN` | | | | |
| `SQUIRCLE_RULE_UNVERIFIED` | | | | |
| `STRICT_PROBES` | error | build | (`--strict-probes`) the target AE version has no measured calibration entry; nothing was written | Run the probes on that machine and `aeb probe ingest`, or drop --strict-probes |
| `STROKE_ALIGN_CENTERED` | | | | |
| `STROKE_BAKED` | | | | |
| `STROKE_COVER_TRICK` | | | | |
| `STROKE_MASK_COMPOUND` | | | | |
| `STROKE_MASK_STATIC` | | | | |
| `STROKE_NEEDS_OWN_LAYER` | | | | |
| `STROKE_PER_SIDE` | | | | |
| `SVG_IMPORT_FALLBACK` | | | | |
| `SVG_STRING` | | | | |
| `TEXT_ANCHOR_LOCKED` | error, warn | validate, evidence (run.json) | Keys on a text layer's anchor (importer-owned pivot, 3.1), or the runtime ignored such keys | Animate position instead |
| `TEXT_ASTRAL_REPLACED` | | | | |
| `TEXT_BASELINE_READBACK` | warn | evidence (run.json) | The text baseline read back differs from the predicted pin; the runtime corrected the anchor's y (10.13) | Nothing unless the text is off; check the font |
| `TEXT_DOCUMENT` | | | | |
| `TEXT_HOLD_ONLY` | error | validate | A text document key that is not a hold key (AE allows only HOLD on TEXT_DOCUMENT, measured p04) | Make every text document key `hold` |
| `TEXT_LINE_SEPARATOR_REPLACED` | warn | build | U+2028 or U+2029 written as U+FFFD (ExtendScript reads U+2028 as a line terminator even in a string, measured) | Use a line feed or a paragraph break instead |
| `TEXT_LIST_DROPPED` | | | | |
| `TEXT_REFLOW_RISK` | | | | |
| `TEXT_RUNS_PREVIEW` | | | | |
| `TEXT_RUNS_SKIPPED` | warn | evidence (run.json) | Styled runs on an AE below 24.3 (no `characterRange`); the text keeps the document style | Run on AE 24.3+ or restyle by hand |
| `TEXT_TRUNCATION_DROPPED` | | | | |
| `TIME_ROUNDED` | | | | |
| `UNKNOWN_NODE_TYPE` | | | | |
| `UPDATE_PLAN_STUB` | info | build | updatePlan is the Phase 3 stub and planned no ops | Update builds arrive in Phase 3 |
| `UPDATE_UNSUPPORTED` | error | build | `--update` builds arrive in Phase 3 (11.4) | Build a new handoff folder |
