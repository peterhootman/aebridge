# Phase 2 requests: wire

Things the wiring step may not edit itself, for whoever owns the root files.

1. **`bin/aeb.js`, the `.ts` warning.** On a Node whose `module.stripTypeScriptTypes` is experimental (25.9 here), `aeb motion run` on a `.ts` script prints `ExperimentalWarning` on stderr once. It is harmless and it is not in the JSON. To silence it, `bin/aeb.js` would pass `--disable-warning=ExperimentalWarning`; nothing process-wide belongs in the CLI module. Left printing.
   **Status: done, no change needed.** On Node 25.9 `aeb motion run test/motion/example.ts` prints no `ExperimentalWarning`, on the source path (`AEB_DEV=1`) and on `dist/aeb.cjs`: stderr held only the command's one summary line. `src/motion/loader.ts` filters it around the strip, so `bin/aeb.js` is unchanged, and nothing process-wide went in.
2. **`calibration.json`.** The note on `effects.aeBlurSigmaFactor@default` says "no code reads it"; `src/lottie/project.ts` now reads the 26.5-mac value.
   **Status: done, note text only.** The note now says `src/lottie/project.ts` reads the 26.5-mac value, never this default, and that bounds read neither. The file's sha256 moved from 32720a87 to daa80357 and `tableDigest()` from 71dc8248 to 617cc7bb. The first is what `test/fixtures/ir/ease-matrix.aeir.json` holds, the second what `test/fixtures/ir/motion-example.aeir.json` holds. Neither fixture was regenerated: every fixture already holds some older hash (`phase0` and the backend scenes hold 622531ef), nothing compares them, and both `--check`s and `ease-matrix.test.ts` set the hash aside. Build goldens do not move, since `calibrationEntry` carries values and no notes. `dist/aeb.cjs` embeds the note, so the next build moves it. `docs/ARCHITECTURE.md` near the calibration keys said the same and is corrected.
3. **`CLAUDE.md`.** Workflow 2 and the verification loop need the wording below. It is proposed in the wiring result as well.

   In "The three workflows", item 2, after `aeb build ae`: "Pass `--frames 0,15,30` to save the frames `aeb verify --against ae` will judge. After the animator's AE run, `aeb ae run <bundle>/aeb-export.jsx` then `aeb motion verify <bundle>`: its exit status is the Phase 2 gate, and it fails when nothing was compared."

   In "Before trusting a build on a new After Effects version": add `p16_motion` to the probe list once it has run on 26.5.

   **Status: done.** Workflow 2 carries the wording above, and the verification loop gained the export and verify steps. The probe list goes further than `p16_motion`: `p16 p17 p19 p20 p30`, by the last column of the p16 to p31 table in section 16, then the ease matrix through `aeb motion verify`.
4. **CI.** `.github/` needs no change: `test/motion/exit.test.ts` is picked up by the `test/**/*.test.ts` glob, and picks `example.js` where Node has no `stripTypeScriptTypes`.
   **Status: no change, as written.**
