# Phase 2 requests from export-fake

No new report codes from this module, so there is no `phase2-codes-export-fake.md`.

## For wire

1. **`aeb motion verify` should pass `run` to `checkEases`.** `EaseCheckInput` gained an optional `run?: RunJson`. With it, a roving key's exported time is checked against `run.json.layers[token].rovingTimes`. Without it nothing can judge that time and the row stays in `skipped`. Read it the way `aeb evidence ingest` does, from the newest `EVIDENCE/run-<nn>.aep`.
2. **`pass` is false on a document with no keyed track**, so a gate that compared nothing never reads as passed. `aeb motion verify` on a static scene therefore exits 1. If that should be a different message, key it on `result.tracks === 0`.
3. `test/fake-ae/test-helpers.ts` exports `buildAndRun(doc, { buildId, run, patch })`: build into a temp folder, `runBundle`, and the parsed `snapshot` and `expected`, with `cleanup()`. `test/motion/exit.test.ts` can use it.
4. `compareExports` reports a roving key's `t` as a diff, because `expected.export.json` holds the advisory IR time. The matrix test expects that one diff. The section 7 example has no roving key.
5. `aeb validate <file>` writes `report.json` and `report.md` beside its input. Run on a committed fixture, it dirties `test/fixtures/ir/`. I removed the two files mine left there. Worth knowing for the exit script, which should not validate in place.
6. Fold into `docs/ARCHITECTURE.md` and P2-3: the channel is 15 significant digits and 14 decimals, see the deviation below. Section 12 item 2 can name `test/fake-ae/call-order.test.ts`, which breaks the bundle on purpose.

## For runtime-keys (`probes/ae-26.5-macos/scripts/p16_motion.jsx`)

Case a should print `String(1/30)`, `String(1/3)` and `String(1/3000000)`. `caseA` has `1/3` and a large number, and the number below 1 is the one that matters now. See the deviation below: the rule is inferred from `p04_ease.json`, where the only numbers below 1 with many digits are near 0.03 and 0.00004. The range 0.1 to 1 and the switch to exponents (`-3e-7` is the only sample) are not measured.

## Deviations from the contract

| Where | Contract | Done | Why |
|---|---|---|---|
| P2-3, `eq15`, `channelPrecision` | Equality after `toPrecision(15)` | Equality after cutting to 15 significant digits **and 14 decimals** | Measured: `evidence.jsx` prints numbers with `String(v)`, and `p04_ease.json` reads `0.03336670003337`, `0.03333333333333`, `0.04170837504171`, `0.01666666666667` (13 significant digits) and `0.00004170837508` (10), next to `29.9700012207031` and `667.334000667334` (15). With `toPrecision(15)` every long speed below 1 would fail the bit tier on live AE and pass on the fake: the time remap `ae` cell's 12.5 / 30 prints as `0.41666666666667`, for one. `test/motion/check.test.ts` pins the five `frameDuration_read` values |
| Section 4, skipped rows | `t` and eases on the roving key | Also the side of each neighbour that faces it, and `rovingTime` as a row name | runtime-keys' request: p04 `roving_firstKey` reads an influence nobody set. Which step does it is p16 h |
| Section 4, what is compared | A speed on a BEZIER side is tier bit | On an auto-Bezier key it is tier readback, and the handle is skipped | The contract's Smooth bake row says "speed readback". AE replaces the speed on such a key (p04 `flags_set_true`) |
| Section 4, the matrix | "A column stands for its whole family" with a spread given for cubic and Back | Elastic and Bounce on the non-1D rows run `outElastic` and `outBounce` only | 6 bakes on 14 rows would add about 0.7 MB to an export that is already 8,559 folders |
| Section 4, Smooth bake | P2-24 gives the slope | End keys use the one-sided slope, in the block and in the fake | Unmeasured, trap `auto-bezier-end-key`, p16 g |
| Section 4, extra rows | The listed nine | Added `Morph`, `Selector Percent Start`, `Selector Index Start` | The audit row "Morph in the projection and the fake" and the task's "text animators and selectors". The Index row is what makes the Units-first order of P2-25 a test |
| `buildEaseMatrix()` | Writes keys and handles | Returns the document after `compileKeys` | The fixture is then what `aeb motion run` writes and `aeb validate` passes on it (uncompiled keys are `KEY_NO_EASE`). The file is 1.25 MB, on one line |
| Exporter | The task says to make it read back every key kind | No source change in `runtime/src/export` or `runtime/lib` | The audit found nothing missing: every kind round-trips through the matrix, and `test/fake-ae/call-order.test.ts` shows each read is load-bearing. Reported rather than padded |

## The goldens that moved, and why

| File | Change | Reason |
|---|---|---|
| `phase0-26.5.calls.json`, `timing-26.5.calls.json`, `p1-faded-panned-crop-26.5.calls.json` | The `NN ms` in the report palette text | The fake's clock ticks per call, and runtime-keys' fuller readback in `80-keys.jsx` makes more calls. No call was added or removed from these logs by this module |
| `tiny-26.5.calls.json` | One `key-at-comp-end` trap entry | The tiny bundle keys Position at exactly 2 s of a 2 s comp, and the new trap records it |

The palette numbers move with any further change to the runtime's call count, so wire should expect to regenerate those three once more, after reading the diff.

## What the live stage needs to know about the matrix

- Export: 1.71 M characters, 8,559 folders, 4 part files. The most ever carried live is 182 folders. The section 7 example first, then the matrix once p16 i has a folder rate.
- Each assumption is a trap in `test/fake-ae/traps.json` with its evidence tag and the p16 letter that settles it. After a live run, a failing row in `ease-check.json` should map to one of them. If it does not, the fake is wrong in a way nobody listed.
