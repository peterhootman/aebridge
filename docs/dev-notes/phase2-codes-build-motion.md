# Phase 2 report codes: build-motion

New rows for `docs/report-codes.md`, for the wiring step to merge.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `KEY_INCOMPLETE` | error | build | A key lacks what the runtime reads, and neither the schema nor lint can tell: a value of the wrong shape for its property (an animator property's type allows any vector, so `[1, 2]` on Tracking passes both), a BEZIER side with no ease on a raw effect or `extra` track, a text document key that is not HOLD, or no `ae` block at all, which means a stage skipped compileAe. One item per track, naming the first bad key and how many there are; buildAe refuses unless BuildOptions.force | Fix the motion script or the importer that wrote the key; rerun `aeb motion run` |
| `TRACK_NOT_EMITTED` | error | build | A keyed track would never reach After Effects: a keyed `extra` property of a type the runtime does not write (LayerIndex, MaskIndex, Custom, NoValue, TextDocument), or a track no property leaf covers, so expected.export.json would not hold it and the fake could not see it dropped. buildAe refuses unless BuildOptions.force. The static form of a field with no property stays the info `PROPERTY_NOT_EMITTED` | Remove the keys, or give the value a static form; a track no leaf covers is a build bug, report it |

Amended rows:

| Code | Change |
|---|---|
| `CHUNK_OVERSIZE` | Level becomes `warn, error`. error, build: one chunk is above the 1 MB the ES3 gate takes; a chunk past that was refused before as `SCRIPT_PARSE_ERROR`, which named no layer and nothing had failed to parse. The refusal names the heaviest layer and its key count. What to do, error: bake every second frame (`bake({ every: 2, smooth: true })`), shorten the track, or split the animation across layers. A key set is never split across chunks, so one layer past 1 MB cannot be built |
| `MARKER_MOVED` | No new level. Say that the spring marker of 5.2 step 5 is `info`, like the importer's `needs-human:` notes: a spring from frame 0 lands on the identity marker by construction |
