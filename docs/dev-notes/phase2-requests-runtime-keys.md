# Phase 2 requests from runtime-keys

## For whoever owns `src/ae/evidence.ts` (not in any partition row; wire by default)

Add to `RUNTIME_WARNING_LEVELS`: `TEXT_ANIMATOR_FAILED: 'error'` and `EASE_SPEED_READBACK: 'warn'`. An unlisted code ingests as `warn`, so without this a failed animator is only an error through the `BUILD_FAILED_AT` beside it. `test/report-codes.test.ts` checks ingest levels against the row in `docs/report-codes.md`.

## For export-fake (`src/motion/check.ts`, `test/fake-ae`)

1. **`checkEases` must not compare the side of a key that faces a roving key.** Contract section 4 skips `t` and eases on the roving key itself. p04 shows more moves: `position.roving_firstKey` reads key 1's out ease as `[300, 19.637]`, set as `[300, 100]`, after key 2 roved. So key k-1's `easeOut` and key k+1's `easeIn` are AE's. The runtime skips both sides in its readback (`AEB.isRoving`). The Roving row of the matrix passes on the fake only because the fake leaves the neighbours alone; on AE that row would fail the bit tier. Which step changes them is p16 h.
2. The fake does not model that neighbour change, and `setTemporalContinuousAtKey(k, true)` leaves unequal speeds alone there. `test/runtime/mock-ae.ts` models both, the second pessimistically. If the fake should too, the behaviours and evidence are in `phase2-live-cases.md`.
3. Text animator rows of the matrix can start: `AEB.writeAnimators` is in, and the every-track document (`test/runtime/keys-fixture.ts`) goes through `buildAe`, `runBundle` and `compareExports` with 0 diffs (`test/runtime/keys.test.ts`).

## For build-motion, lottie-render (a question, no change needed for the exit)

`leaves.ts` `valueScale`, the runtime's `writeTimeRemap` and `src/lottie/project.ts` all convert time remap values with the **containing** comp's rate, while 7.6 and `PrecompLayer.timeRemap` say the values are frames of the **nested** comp. All three agree, so the exit passes. They are wrong only when the two comps differ in fps, which no fixture does and `comp.fps()` rescales only together. Left as it is so the emitter and `expected` stay in step; if it changes, change all three in one pass (`AEB.writeTimeRemap` reads `ctx.compIR[L.comp].fps`).

## For wire: fold back into `docs/ARCHITECTURE.md`

- 6.2: a new section `62-animators`, written after the text placement.
- 6.5 step 5: `setTemporalContinuousAtKey(k, true)` is written when the block says true (a new key reads false, p04), followed by a second `setTemporalEaseAtKey`; `setTemporalAutoBezierAtKey` comes last, after the one-sided HOLD.
- 6.5 step 3: the key count is read right after `setValuesAtTimes`.
- 6.5 step 8: the readback covers both interpolation types on every key with a HOLD or BEZIER side (a HOLD in side is not judged), and every ease entry on every BEZIER side, influence failing the layer and speed warning with `EASE_SPEED_READBACK`; the side facing a roving key and the eases of an auto-Bezier key are not compared.
- 6.6: static Type, Start and End go before the preset; keyed Start and End go after it.
- 10 (text) or 3.2: a static selector value equal to p06's default is not written.

## Deviations from the contract or the spec

| Where | Contract or spec | Done | Why |
|---|---|---|---|
| Section 8 lists only `TEXT_ANIMATOR_FAILED` for this module | | `EASE_SPEED_READBACK` added | Reading the speed costs nothing on an eased key, and it gives the live stage the answer to p16 d in `run.json`, but failing a layer on a clamp nobody has measured would hide the rest of that layer from the exit |
| 6.5 step 8 | Time and one influence | Types, and every entry of both sides | "A mismatch is a layer failure": a one-sided HOLD that lost its ease only shows on the side the old code did not always read |
| 6.2, 6.6 | Start and End before the preset | Only static ones | p02 G2 measured values surviving a preset, not keys |
| P2-25 | "It writes Units before Start and End" | Yes, and static values equal to p06's defaults are skipped | The exit's full-range selector then writes nothing unmeasured beyond `addProperty` |
| Task text names `runtime/lib/` | | Nothing changed there | Contract section 6 gives `runtime/lib/**` to export-fake and nothing here needed it |
| Task paths | `p16_motion.jsx` is not named in the task | Written | Contract section 6 and 7 assign it to this module, "written, not run" |
