# Phase 1 report codes: build (src/build)

Rows for docs/report-codes.md, for the wiring step to merge. New codes first, then existing rows whose Level, Stage or
Meaning the Phase 1 build changes (replace the row with the one here).

## New codes

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `PLAN_APPLIED` | info | build | planIsolation (stage build) returned decisions and every one was applied through the planner's applyPlan; the message counts them by kind and `data` lists id, kind, target and reason. The planner's own report lines (stage plan) follow it in the build report | Nothing; the decisions are recorded in the snapshot's doc.plan |
| `PLAN_APPLY_FAILED` | error | build | planIsolation or applyPlan threw at build time (`data` lists the decisions); nothing was written | Read the planner error; re-run the import so the plan is materialized there, then build again |
| `COMP_UNREACHABLE` | info | build | A comp is not reached from the main comp through any precomp layer: it is built and filed but the exporter never reads it back | Nothing, or delete the comp from the IR if it is not wanted |
| `MARKER_MOVED` | warn | build | An IR marker sat on a frame another marker already holds (the emitter's frame-0 `aeb` identity marker, or an earlier IR marker); AE keeps one marker per time, so it moved to the next free frame (`data`: from, to, comment) | Move the marker in the IR off frame 0 (and off other markers' frames) if its time matters |
| `ASSET_SIZE_MISMATCH` | warn | build | An image file's pixel size (PNG, JPEG, GIF or WebP header) differs from `Asset.w` and `Asset.h`; the footage Scale (100 * pixelScale / exportScale) assumes the IR size, so the layer would sit at the wrong size | Re-import or re-export the image so the IR records the file actually used |

## Existing codes the build now emits or whose meaning changed

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `BUILD_PLAN_DRIFT` | error | build | planIsolation at stage build returned a decision of a kind outside section 3.2, or a rasterize or frameFootage decision whose asset was never made (the two-phase protocol of 3.2 runs at import); every known kind is applied (PLAN_APPLIED); nothing was written | Re-run the import or the motion pass so the plan is materialized there, then build again |
| `STRICT_PROBES` | error | build | (`--strict-probes`) the target AE version has no measured calibration entry, or the document needs a feature the target would skip in conservative mode (a layer style without a measured command id, the 24.6 box alignment members); the refusal lists them; nothing was written | Run the probes on that machine and `aeb probe ingest`, or drop --strict-probes |
| `LAYER_STYLE_SKIPPED` | needs-human | build, evidence (run.json) | A layer style is not applied: its command id is not measured for the target or the running AE (build predicts it for the target, the runtime decides by the live version), or the readback failed twice (6.6); the runtime adds a needs-human comp marker unless --assume-defaults | Apply the style by hand (the needs-human marker names it), or run the probes on that AE |
| `FONT_SUBSTITUTED` | info, warn | build, evidence, evidence (run.json) | build: a text font did not resolve on the builder's machine (warn, `resolved.stage` unresolved) or was never resolved (info, no `resolved`), so After Effects may substitute it; evidence: a text layer's font status is substitute or missing in the run | Install the font where AE runs, or accept the substitution; `aeb fonts doctor` lists candidates |
| `TEXT_BASELINE_READBACK` | info, needs-human, warn | build, evidence (run.json) | build: box text on a 24.6+ target without a measured entry is placed by the baselineLocs readback because the runtime leaves the box alignment members unset (needs-human; info under --assume-defaults, which writes them); runtime: the baseline read back differs from the predicted pin and the anchor's y was corrected (10.13) | Nothing unless the text is off; run the probes on that AE so the pin is written |
| `CALIBRATION_DEFAULT` | warn | build, evidence, doctor, evidence (run.json) | No measured calibration entry for the target or the running AE version (the default entry and conservative mode are used, 6.7); build also reports values emitted with a default calibration on a measured target (styles.shadowOpacityScale for layer-style shadows) and the importer's assumed multipliers (`calibration.assumed`, effects.blurMultiplier and the like) | Run the probes on that machine and `aeb probe ingest`; P10 measures the style and blur scales |
| `CHUNK_OVERSIZE` | warn | build | One chunk is above runtime.chunkBytes: a single layer or path definition alone exceeds the budget, or chunk 00's header (meta, folders, footage, fonts, assets, presets) does; still under the 1 MB gate limit | Expect a slower chunk load (1.5 s per MB, measured p08); split the layer if it matters |
| `PLAN_SKIPPED` | warn | build | src/plan is not available (or the caller passed planner: null), so planIsolation (stage build) did not run: CT and isolation are not re-checked and the document is emitted as imported | Nothing once src/plan is present; the CLI loads it |

Codes passed through unchanged: the planner's own report lines (stage plan, documented by the plan module's
phase1-codes-plan.md) appear in the build report after PLAN_APPLIED.
