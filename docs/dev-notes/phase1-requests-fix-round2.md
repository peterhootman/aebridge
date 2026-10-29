# Phase 1 fix round 2: requests for the spec owner and others

Each item names the sections to amend and the evidence. Code that implements a request is already in the tree unless
the item says otherwise.

## For the spec owner (docs/ARCHITECTURE.md)

1. **12.7, window gate wording.** pixelmatch 8.0.0 with `windowSize` returns the largest count of differing pixels in any
   16 x 16 window (node_modules/pixelmatch/index.js, README), and compare.ts `maxWindowCount` implements the same. Replace
   "returns the number of differing 16-pixel windows" with: "returns the largest count of differing pixels in any 16 x 16
   window; the frame passes when it is at or below maxWindowDiff". Recalibrating the gate (round 1 item 5) needs this
   meaning.
2. **12.7, raster plates.** "Mask every raster plate" made a full-frame reference plate (import svg --reference, import
   png, a dump's exportPng) mask the whole frame, so every compare passed on any image. Plates are now neither masked nor
   scored. Amend: "a plate is masked only when it is drawn in exactly one of the two images".
3. **12.7 and 12.5, unmeasured and gated.** `CompareResult.layers[].pass` and `geometry[].pass` are `boolean | null`: null
   is not measured (every pixel masked, outside the frame, covering most of the frame, mostly masked) or measured and not
   gated (BACKEND_CANNOT_SHOW at warn, the backend draws the feature differently); `note` says which, and
   `CompareResult.checked` counts what was gated. COMPARE_UNCHECKED (info) lists them, and one COMPARE_FAILED (error) is
   written whenever `pass` is false, so render --compare, verify and evidence ingest exit 1 on a failed gate. Masks cover
   only what the flagged layer owns: a background blur's node region minus the leaves drawn above it (`masked[].holes`),
   the ring of a layer style, a collapsed text run's own text. The geometric check adds a sub-pixel ink-span gate (a
   symmetric grow or shrink by 1.5 px fails at 1x). Rects are taken at the compared frame (`--compare-frame`, and each
   evidence frame's own number).
4. **Sections 8 and 3.2, compare.json.** compare.json is always one CompareResult: several frames write
   `frame-<n>/compare.json` (verify) or `EVIDENCE/compare-<n>/compare.json` and `EVIDENCE/verify-figma/compare.json`
   (evidence ingest), and the index is `compare-index.json` with paths relative to its folder (nothing absolute travels
   with the handoff). The verify `--json` payload for several frames stays `{ frames: [{ frame, result }] }`.
5. **Section 8 and 12.5, the AE-to-Figma link.** New: `aeb verify <ir> --against figma <png> --candidate <EVIDENCE/frame-n.png>`
   and `aeb evidence ingest <dir> --figma <png> [--compare-frame n|last]`. The AE frame is unmatted from the comp
   background (AE writes saveFrameToPng frames matted against it, docs/research/ae-26.5-phase1-measurements.md M4) and
   only substituted text and --ignore are masked, so the features only AE draws (background blur, inner shadow, styled
   runs, CT-on component precomps) are finally compared with Figma. Proposal for the Phase 1 exit row: "AE evidence frames
   within threshold of the Figma export (evidence ingest --figma), every layer within the per-layer and geometry gates",
   with the window gate decision of round 1 item 5 still open (UI Card AE vs Figma: window 99 / 28, three 1x text layers).
6. **Section 4, ae row.** `ingestEvidence(dir)` compares through the injected `compareFrames` hook (render.compare in the
   CLI); without a hook it now says so (EVIDENCE_COMPARE_SKIPPED, warn, also in summary.md). The preview folder defaults
   to ./preview, then preview/<bundle name without -NN>.
7. **Section 3.4, levels.** run.json warnings are reported at their documented level (src/ae/evidence.ts
   RUNTIME_WARNING_LEVELS: BUILD_FAILED_AT error, EFFECT_SKIPPED, LAYER_SKIPPED, LAYER_STYLE_SKIPPED and ASSET_MISSING
   needs-human, TEXT_REFLOW_RISK error). test/report-codes.test.ts now checks that an emitted level is one its row lists,
   scans the runtime's AEB.error codes too, and fails on an empty Level cell (later-phase codes moved to a Reserved list).
8. **Sections 9.2, 13 and 16 (F1), the research dump's TEXT node.** The committed Root dump was not extended with a TEXT
   node of two styled runs. The UI Card capture's 6:20 ("Subtitle Two Runs", Bold purple and Regular gray) stands for it:
   getStyledTextSegments, the run import, the projection's TEXT_RUNS_PREVIEW and the 26.5 characterRange build were all
   exercised on it (live run handoff/ui-card-03 and -04). Record the substitution, or add the node to Root on the next
   capture that spends budget.
9. **Section 9.2 and 12.1, the extractor reproduction.** test/figma/extract-reproduce.test.ts rebuilds a mock Plugin API
   document from each committed capture (root, ui-card, feature-grid, motion) and runs the built extract.plugin.js through
   plan, every nodes reply (splits included) and the image reply with the captured args: all four reproduce. Reply sizes
   are now UTF-8 bytes (the captures were sized in UTF-16 units; equal for ASCII replies); the `chars` field keeps its
   name and now holds bytes.
10. **Section 9.3, Node floor.** undici 8.12.3 needs Node 22.19 (engines; it calls Promise.withResolvers). Commands that
   reach api.figma.com now refuse below 22.19 (NODE_TOO_OLD); a configured proxy without a loadable undici is
   PROXY_CONFIG_INVALID instead of a silent direct connection. Either state Node 22.19 for the REST path in section 14 or
   pin undici 7.x (a package.json change, scaffold owner).
11. **Section 6.10, the launch lock.** The lock is at `<account home>/.aeb/launch.lock` (os.userInfo), which AEB_HOME and a
   redirected HOME do not move; the AEB_HOME copy is still read. Document that AEB_HOME relocates the token, ledger and
   font index, never the AE lock.
12. **Section 10.3, comp names.** Comps are named after the node's Figma name (not the flat stack's collision suffix),
   colliding comp names are numbered in Figma child order, helpers inside a comp lose the suffix, and a shared component
   comp is named after the component node when it is in the scene (COMPONENT_PRECOMP lists which shared-comp layer each
   of an instance's nodes resolves to). The component name from the REST `components` map (a component outside the
   scene) is not read yet.
13. **Section 10.2 and 10.8, the rounded root clip.** FRAME_CORNERS_MATTE leaves a 1 px pale fringe on the corners (two
   coincident anti-aliased squircle edges: the matte and `■ BG`; measured at UI Card pixel 12, 2). Proposal: clip the
   composite once (a top `▨ <frame> corners` layer with blend STENCIL_ALPHA, or the main frame built as a precomp with the
   squircle as its layer mask, the 10.8 nested rule) and make `■ BG` a plain rectangle; the Lottie projection keeps the
   tp mattes or emits the precomp and mask. Not implemented in this round: it changes the planner, the runtime and the
   projection together and needs a live run of its own. Documented in the FRAME_CORNERS_MATTE row.

## For calibration (calibration.json is outside this round's files)

14. Add `effects.aeBlurSigmaFactor@26.5-mac` = 0.2625, basis run (docs/research/ae-26.5-phase1-measurements.md M3);
    src/figma/effects.ts `aeBlurSigmaFactor()` reads it when present and uses the measured value until then.
15. Record 1.75 as the measured candidate for `effects.blurMultiplier` (AE sigma 0.2625 x blurriness against Figma's
    radius-14 export at sigma about 6.45 px). Keep CALIBRATION_DEFAULT until P10 measures it on a dedicated fixture
    (several radii on a flat background, one fitting method); the UI Card glow 6:56 fails the AE-vs-Figma geometry by
    10 to 16 px of ink edge until then.

## For a probe run (After Effects, one script)

16. **Glass chip alpha (M5).** One AE run: an adjustment layer with Gaussian Blur over an opaque solid, toggling the
    mask, the track matte, parenting and Repeat Edge Pixels, reading the frame alpha. Evidence ingest now reports the
    deficit (EVIDENCE_ALPHA_HOLE, 1,453 px at alpha 250 to 254 on handoff/ui-card-04). Fold the answer into the
    background-blur construction (for example a comp-sized adjustment solid, or no track matte on it).
17. **saveFrameToPng matte (M4)** as a probe row in the P12 area of probes/ae-26.5-macos/REPORT.md (outside this round's
    files): transparent pixels carry the comp background, partly transparent ones are matted against it.

## For the render owner

18. The browser backend drew no text because `pageDocument` renamed a face's fFamily to the page font but left chars[]
    under the old family (fixed in src/render/assets.ts; docs/fidelity.json box-text browser is now partial, measured, and
    test/backends/missing-font.test.ts fails CI again when the browser draws nothing). Line breaks on lottie-web are not
    fitted (render.fitBoxText runs on Skottie only). An empty paragraph draws no ink band, so fitBoxText can undercount
    the lines of a text with blank lines (not fixed).
