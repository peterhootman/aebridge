# Phase 2 requests and deviations: build-motion

What src/build did beyond or differently from `phase2-contracts.md`, and what it needs from others. Nothing here ran on After Effects: the fake is the only evidence.

## Deviations from the contract

1. **P2-23 marker level.** The contract says the spring marker moves "like any marker (`MARKER_MOVED`)". It does, at level `info` instead of `warn`, the level the importer's own frame-0 notes get. A spring from frame 0 lands on the identity marker by construction, and four items in the example would otherwise warn on every build. `OWN_MARKER` in `build-doc.ts`.
2. **`figmaSpring` tracks get no marker.** P2-23 defines the comment from `kind: 'spring'` only. `authored.kind === 'figmaSpring'` holds a preset and maybe a bounce, not k, c and m, so Figma Motion springs arrive without one. 5.2 step 5 reads as workflow 2. Decide whether workflow 1 wants a `spring preset=...` form; Phase 3's drop rule would have to match it.

## Additions the contract did not ask for, each with a test

3. **Time remap on a nested comp at another frame rate.** 7.6 says the IR holds frames of the nested comp. The runtime (`45-layer.jsx` `writeTimeRemap`) and `leaves.ts` both divide by the rate of the comp the layer sits in, so a 15 fps nested comp in a 30 fps host read half its time. `toBuildDoc` now rescales the values and speeds into host frames, with no runtime change. Unaffected when the rates match, which is every document the importer writes. This answers the question in `phase2-requests-runtime-keys.md`. **Do not also change `writeTimeRemap` or the `leaves.ts` division to the nested rate: they stay on the host rate on purpose, and changing either would scale twice.** The row in `phase2-live-cases.md` ("all divide by the container's rate") now reads true of the code and no longer of the result, and the case is covered in the fake by `src/build/motion.test.ts`, so it can leave the live list once one run on AE agrees. **lottie-render:** `src/lottie/project.ts:355` divides `tm` by the root rate too; check it against a nested comp at another rate, since this fix covers the AE side only.
4. **A box anchor from a keyed document.** `leaves.ts` only predicted the runtime's computed anchor for a static document, so expected held the IR's anchor for a keyed one and the runtime wrote another. It now reads the first key, as `60-text textFirstDoc` does. `features.ts` counts keyed box text the same way.
5. **A motion script's absolute path stays out of the bundle.** `meta.source.script`, its `from` chain and `createdBy.script` are reduced to the base name when absolute, like `FontRef.resolved.file`: the chunks travel to another machine. A relative path stays. The IR and the snapshot keep the full path.
6. **`unplannedFigma` follows `from`.** A motion pass over an unplanned import is still refused as `BUILD_UNPLANNED`.
7. **A chunk past 1 MB** is `CHUNK_OVERSIZE` at level error, by layer name (codes file).

## Requests

8. **wire:** merge `phase2-codes-build-motion.md`. Until then `test/report-codes.test.ts` fails for `KEY_INCOMPLETE`, `TRACK_NOT_EMITTED` and the `CHUNK_OVERSIZE` level, along with other modules' codes.
9. **wire:** `src/cli/phase1.test.ts:105` expects backend `canvaskit`; `auto` now returns `skottie-native` from lottie-render's work. Not from src/build, and it fails today.
10. **Phase 3 `readExport`:** drop a layer marker whose comment matches `/^spring k=/`. A marker in the IR with the same comment also stands in for the derived one on a rebuild, so one that survives does not double.
11. **Overlap with lint, resolved.** `src/ir/lint.ts` gained `IR_KEY_EMPTY`, `IR_TRACK_UNMAPPED` and `IR_TRACK_NOT_KEYABLE` during this work, and those run first. `keyIssues` had the same three checks; I removed them from it, so one fault has one code. It keeps only what lint cannot see. Lint does not walk `extra` trees or judge a value's shape by its row, and I did not change lint.

## Limits, on purpose

12. **A layer is the smallest chunk unit.** The runtime's `mergeChunk` joins comps by layer range and has no form for joining one property's keys, so a key set is never split. Measured on the fixture: about 326 chars per spatial key, so a layer up to 256 KB is about 800 keys, up to 1 MB about 3,000 (a 996,767 byte chunk built at 3,000, refused at 4,000). 200 layers of 300 keys needs 101 chunks, largest 219,822 bytes, none oversize. Passing 1 MB on one layer would need a key-level continuation in `runtime/src/builder/30-locate.jsx`, not worth it for the exit.
13. **`REPORT.md`'s predicted time has no per-key rate.** `predict` counts layers, presets and payload MB; key writes are unmeasured. The stress bundle's prediction is a lower bound.

## Unmeasured on AE, what this module's output relies on

Named by their keys in `docs/dev-notes/phase2-live-cases.md`. None of these has run.

- `a_number_channel`, `b_stored_precision`: a 17-digit speed literal in a chunk evaluates to the same double in ExtendScript. The chunks hold `String(n)`, exact on Node.
- `c_one_sided_hold`: a one-sided HOLD key keeps the BEZIER side's ease.
- `e_comp_end`: `setValuesAtTimes` at exactly the comp end. The example keys frame 60 of 60.
- `f_text_animators`: keys on animator properties and on selector Start, End and Offset, and whether the Index triple is writable.
- `l_text_keys`: keyed text documents through `setValuesAtTimes`. `m_gradient_keys`: keyed Start and End with a preset. `o_marker_stretch`: a spring marker on a stretched layer.
- `i_channel_size`: the live export channel at this payload size.

Two cases the list does not hold, proposed for runtime-keys to add:

- **A bundle of more than 100 chunks.** `AEB_DATA_100` passes the runtime's regex and the fake, and p08 measured single literals up to 5 MB. Nobody has loaded 20 MB across 101 chunks in AE, for time or memory.
- **Keys on a layer with a non-zero startTime or a stretch.** expected holds composition seconds, and whether `keyTime` reads composition time there is still the open P12 item from the header of `45-layer.jsx`. `o_marker_stretch` covers markers, not keys, and no fixture in this module has such a layer.
