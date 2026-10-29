# Phase 1 report codes from the runtime

New code (emitted by `runtime/src/builder/70-footage.jsx` into `run.json.warnings`):

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `FOOTAGE_SIZE_MISMATCH` | warn | evidence (run.json) | An imported image's pixel size differs from `Footage.source.width` and `height`; the layer's Scale was written from the IR (which assumes the measured size), so the image sits at the wrong size | Re-export the image at the scale the IR records (`Asset.exportScale`), or re-import so the IR measures the file actually shipped |

Existing rows whose meaning the Phase 1 runtime changes (replace the Meaning and What to do cells):

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `LAYER_SKIPPED` | needs-human | evidence (run.json) | A layer kind the runtime does not know (footage, solid, adjustment, null, precomp, shape and text are all built now); a `needs-human:` comp marker names it | Build the layer by hand; report the kind |
| `EFFECT_SKIPPED` | needs-human | evidence (run.json) | An effect kind the runtime has no table row for, or a raw effect whose matchName AE refused to add; a `needs-human:` comp marker names it | Add the effect by hand in AE |
| `ASSET_MISSING` | error, needs-human | build, evidence (run.json) | An image asset file was not found under the asset root (build), or a file the manifest lists under assets or presets is missing from the bundle (runtime): a missing image is imported as a placeholder of the same size with a `needs-human:` marker in every comp that uses it, a missing preset fails that gradient (GRADIENT_PRESET_FAILED) | Re-export the image or fix `Asset.path`; copy the whole handoff folder |
| `COMMAND_UNVERIFIED` | warn | evidence (run.json) | A menu command (Deselect All before and after a gradient preset or a layer style) did not verify by readback even after opening the comp in the viewer, or the calibration entry in use has no measured Deselect All id; the per-item deselect loop was used instead | Nothing unless presets or styles are missing; rerun the probes on that machine |
| `FONT_SUBSTITUTED` | warn | evidence, evidence (run.json) | A text layer's font, or the font of one of its styled runs, is missing or a substitute in the run; the PostScript name is kept, so the text resolves once the face is installed | Install the font or accept the substitution; `aeb fonts doctor` lists candidates |
| `TEXT_BASELINE_READBACK` | warn | evidence (run.json) | The box text's first baseline was placed by the readback solve (below 24.6, CENTER or BOTTOM boxes, or any box on a target without a measured calibration entry, where the alignment members are not written), or a pinned baseline reads back off the prediction by more than 0.5 px | Nothing unless the text is off; check the font |
