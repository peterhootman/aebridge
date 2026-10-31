# Phase 2 integration notes

What the wiring step changed outside `src/cli/`, and why. Base 420485e. Nothing here ran on After Effects; the fake is the only evidence. Everything ran on macOS with Node 25.9.

## Cross-module edits

| File | Change | Why, from where | Test |
|---|---|---|---|
| `src/ae/evidence.ts` | `TEXT_ANIMATOR_FAILED: 'error'` and `EASE_SPEED_READBACK: 'warn'` in `RUNTIME_WARNING_LEVELS` | phase2-requests-runtime-keys.md; an unlisted code ingests as warn | `test/report-codes.test.ts` |
| `src/motion/handles/property.ts` | `springFrom` carries `unverified`; `.keys()` keeps the track's `expression` | phase2-requests-motion-compile.md items 1 and 2 | `test/motion/api.test.ts` |
| `src/motion/handles/layer.ts` | `paintHolder` on a precomp layer takes the top-level layer of role `bg` or `framestroke` of its nested comp, and targets key at that comp (`compOf`); `cropGuard` sets the isolate hint for a stroke-fallback matte; `morphTo` converts times at the holder's comp | phase2-requests-plan-isolate.md, "For motion-api" items 2 and 3. The example still cannot re-run on its own output: its own `parentTo` makes `sel('Card/List/Item 1')` unresolvable, which is the script's doing | `test/motion/api.test.ts` |
| `src/motion/run.ts` | A `MotionError` from `finishMotion` already carries the report; it is no longer appended to itself | Found here: every item of a lint refusal came out twice | `test/motion/exit.test.ts` |
| `src/build/build-doc.ts` | `strip` deletes `unbaked`; `springMarkers` writes one marker per run of `baked.source.runs` | phase2-requests-motion-compile.md items 3 and 4 | `src/build/motion.test.ts` |
| `src/shared/bounds.ts` | `sampleTrack` honours `ae.interpOut === 'HOLD'`; ae-only handles are recovered in spatial and SHAPE speed units; the same for keyed paths | phase2-requests-lottie-render.md section 3, no owner in the partition. Curved Position (spatial tangents) is left: the motion API writes none, so it waits for Phase 3 round trips | `src/shared/bounds.test.ts` |
| `src/cli/report.ts` | `OWNED_STAGES.motion`: `plan`, `validate`, so a rerun replaces what the last one said | A rerun with no promotion would otherwise keep stale plan items | by reading; `test/motion/exit.test.ts` runs reruns |
| `src/cli/render.ts` | `referenceFit` reads render bounds through `figmaSource`, so a motion document keeps them | P2-22 names this reader; nothing had changed it | `test/motion/exit.test.ts` |
| `src/cli/render.ts` | The patch of phase2-requests-lottie-render.md section 1, applied clean. `textFills` and `textEm` had no caller left and are removed | | `src/cli/*.test.ts`, `test/motion/exit.test.ts` |
| `src/cli/phase1.test.ts`, `test/figma/preview-integration.test.ts` | The three edits of phase2-requests-lottie-render.md section 2 | Skottie-native promotion and the tracking fix are real behaviour changes | those tests |
| `probes/ae-26.5-macos/scripts/p16_motion.jsx` | Case a prints `String(1/30)` and two more; case b adds a speed above 5000; case g tries a SHAPE property. Written, not run | phase2-requests-export-fake.md and phase2-requests-motion-compile.md | ES3 gate only |
| `docs/dev-notes/phase2-live-cases.md` | Five new rows under "Not p16", one row corrected | phase2-requests-build-motion.md, phase2-requests-plan-isolate.md, phase2-requests-lottie-render.md section 5 | |
| `docs/ARCHITECTURE.md` | The 5.4 rows and status, the Phase 2 paragraph of section 13, new section 21 | The contract's "wire folds them back". Section 21 is a record by clause, not a rewrite of each clause | |

## Checked, no change needed

- **`src/lottie/project.ts` `tm` on a nested comp at another rate** (phase2-requests-build-motion.md item 3). The IR value is a nested frame, `tm` is that divided by the root rate, and players multiply by the root rate, which lands on the nested comp's key times, which the projection leaves as they are. A nested comp at another rate is already `IR_LOTTIE_UNSUPPORTED`, feature `compFps`.
- **Plan items twice in `doc.report`** (phase2-requests-plan-isolate.md). Fixed before this step: `runScript` replaces the report. `test/motion/exit.test.ts` pins one `ISOLATE_AUTO` per promotion.
- **Goldens.** The four `test/fake-ae/goldens` files moved by other modules were read: three are the fake clock's `NN ms` in the palette text and one is the `key-at-comp-end` trap entry on the tiny bundle, as their owners reported. None was regenerated here and they pass.

## Left open on purpose

- `figmaSpring` tracks get no spring marker (phase2-requests-build-motion.md item 2). Nothing in workflow 1 asks for one, and Phase 3's drop rule would have to match.
- `--tint-substituted` stays `FLAG_NOT_SUPPORTED`: no Phase 2 module or this task names it.
- `calibration.json`'s note on `effects.aeBlurSigmaFactor@default` still says no code reads it, and `src/lottie/project.ts` now does. Root file: see `phase2-requests-wire.md`.
