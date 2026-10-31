# Phase 2 requests: wire

Things the wiring step may not edit itself, for whoever owns the root files.

1. **`bin/aeb.js`, the `.ts` warning.** On a Node whose `module.stripTypeScriptTypes` is experimental (25.9 here), `aeb motion run` on a `.ts` script prints `ExperimentalWarning` on stderr once. It is harmless and it is not in the JSON. To silence it, `bin/aeb.js` would pass `--disable-warning=ExperimentalWarning`; nothing process-wide belongs in the CLI module. Left printing.
2. **`calibration.json`.** The note on `effects.aeBlurSigmaFactor@default` says "no code reads it"; `src/lottie/project.ts` now reads the 26.5-mac value.
3. **`CLAUDE.md`.** Workflow 2 and the verification loop need the wording below. It is proposed in the wiring result as well.

   In "The three workflows", item 2, after `aeb build ae`: "Pass `--frames 0,15,30` to save the frames `aeb verify --against ae` will judge. After the animator's AE run, `aeb ae run <bundle>/aeb-export.jsx` then `aeb motion verify <bundle>`: its exit status is the Phase 2 gate, and it fails when nothing was compared."

   In "Before trusting a build on a new After Effects version": add `p16_motion` to the probe list once it has run on 26.5.
4. **CI.** `.github/` needs no change: `test/motion/exit.test.ts` is picked up by the `test/**/*.test.ts` glob, and picks `example.js` where Node has no `stripTypeScriptTypes`.
