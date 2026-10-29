# Phase 1 closeout: blur and shadow calibration (probe P10, prepared)

Update: the AE half ran on 2026-10-28 (docs/dev-notes/phase1-closeout-ae.md section 1, probes/ae-26.5-macos/REPORT.md
sections 13 and 14); calibration.json carries the measured `@26.5-mac` entries. The background-blur construction this note
describes (Gaussian Blur 2 with Repeat Edge Pixels on) was replaced by Gaussian Blur (Legacy) after probes p14 and p15.

Date: 2026-10-28. Scope: the Figma half of probe P10 (ARCHITECTURE section 16) and everything the After Effects half
needs, so the AE lane can run one script and read the multipliers. After Effects was not launched for this step.
calibration.json was not edited: the keys below are filled from the AE run.

What is in the tree:

| Path | What |
|---|---|
| Figma file `CJPPf3LE3pSL703NxzaEV0`, page "aebridge fixtures", frame **Calibration `55:4`** (x 1560, y 200, 900 x 520, white, clips) | the calibration fixture (new frame; the Phase 1 frames were not touched) |
| `test/fixtures/figma/screens/calibration@1x.png`, `calibration@2x.png` | `exportAsync` PNG of `55:4` at scale 1 (900 x 520) and 2 (1800 x 1040), read back in base64 chunks and checked by length and checksum |
| `test/fixtures/figma/mcp/calibration/plan.json`, `nodes-1.json` | the MCP dump from the committed extractor (`aeb-extract 2.0`, planHash `4618d174`), every reply validated by `recordReply`; `capture.ts status` reports it complete (22 nodes covered, nothing lost); `capture.ts` knows the slug `calibration` |
| `probes/ae-26.5-macos/fit-p13.mjs` | the fitter: `figma` (Figma side), `ae` (AE side and the multipliers), `selftest` (synthetic recovery) |
| `probes/ae-26.5-macos/data/p13_figma_fits.json` | the Figma fits below (written by `fit-p13.mjs figma`) |
| `probes/ae-26.5-macos/scripts/p13_blur_shadow.jsx` | the AE probe (ES3, the folder evidence channel of `evidence.jsx`, `saveFrameToPng` at 8 bpc, frames 0 and 1 of every comp) |
| `test/fake-ae/p13-probe.test.ts` | the probe passes the launcher gate in probe mode and runs in the fake (no error, 47 cases, 94 frames, every layer style switched on); the Figma fits cover every effect node |

The probe is named p13 because `p10_trackmatte` to `p12_misc` already exist in the 26.5 suite; it is the P10 row of
section 16 (the P13 row there, render checks, is a different probe).

## The Figma fixture (node ids)

All squares are 80 x 80 with fill #202020 (the inner-shadow square is #D9D9D9). Positions are in the frame.

| Node | Name | Position | Effect |
|---|---|---|---|
| `55:5` .. `55:9` | Layer Blur r2, r4, r8, r16, r32 | x 50, 220, 390, 560, 730; y 50 | LAYER_BLUR, radius 2, 4, 8, 16, 32 |
| `55:10` .. `55:13` | Drop Shadow r4, r8, r16, r24 y8 a50 | x 50, 220, 390, 560; y 210 | DROP_SHADOW black alpha 0.5, offset (0, 8), radius 4, 8, 16, 24, spread 0 |
| `55:14` | Drop Shadow r8 y8 a50 spread6 | x 730, y 210 | DROP_SHADOW as above, radius 8, spread 6 |
| `55:15` | Inner Shadow r8 x4 y4 a50 | x 50, y 380 | INNER_SHADOW black alpha 0.5, offset (4, 4), radius 8, spread 0 |
| `55:24` (`55:16` .. `55:23`) | Stripes 40px pitch 80 | bars 40 x 140 at x 220 + 80 k, y 360 | none (the backdrop) |
| `55:25` | Background Blur r12 fill white a20 | x 400, y 400, 320 x 70 | BACKGROUND_BLUR radius 12, fill white at 20% |

Capture note: the dump was taken with one `plan` op and one `nodes` op that names all 13 top-level children (the
`nextStep` text with `ids` set to every pending id, built by `mcpScript`; 26,762 bytes, under the 40,000 cap). The
reply is the same protocol reply the per-child loop would have produced, and `recordReply` validated it. The
`use_figma` tool drops the paste text's trailing newline, so `capture.ts record`'s exact-text match refuses the call
by one character; the replies were recorded with `recordReply` directly.

## Figma measurements

Model (fit-p13.mjs): each effect is a separable Gaussian of a rectangle, integrated over each pixel, fitted by least
squares over a window around the node (blur and drop shadow: the node plus 44 px, the node's own pixels excluded for
the shadow; inner shadow: the node's interior; background blur: the mean of the panel's middle rows, 12 px in from
each side, against the stripes blurred). Sigma is in 1x pixels. The fitter recovers synthetic sigmas from 0.3 to 12 px
within 2% at 1x and 2x (`node probes/ae-26.5-macos/fit-p13.mjs selftest`).

| Node | Effect | Radius | sigma 1x | sigma 2x | sigma / radius | Peak (A) | Offset fitted (1x) | rms |
|---|---|---:|---:|---:|---:|---:|---|---:|
| 55:5 | layer blur | 2 | 0.841 | 0.850 | 0.423 | 1.000 | | 0.0016 |
| 55:6 | layer blur | 4 | 1.700 | 1.702 | 0.425 | 1.001 | | 0.0024 |
| 55:7 | layer blur | 8 | 3.405 | 3.407 | 0.426 | 1.002 | | 0.0032 |
| 55:8 | layer blur | 16 | 6.830 | 6.830 | 0.427 | 1.004 | | 0.0043 |
| 55:9 | layer blur | 32 | 13.814 | 13.814 | 0.432 | 1.016 | | 0.0052 |
| 55:10 | drop shadow | 4 | 1.690 | 1.682 | 0.422 | 0.500 | (0.00, 7.99) | 0.0010 |
| 55:11 | drop shadow | 8 | 3.365 | 3.368 | 0.421 | 0.498 | (0.00, 7.97) | 0.0015 |
| 55:12 | drop shadow | 16 | 6.709 | 6.711 | 0.419 | 0.494 | (-0.01, 8.04) | 0.0022 |
| 55:13 | drop shadow | 24 | 10.054 | 10.050 | 0.419 | 0.496 | (0.02, 8.04) | 0.0026 |
| 55:14 | drop shadow, spread 6 | 8 | 3.376 | 3.376 | 0.422 | 0.498 | (0.00, 7.99) | 0.0021 |
| 55:15 | inner shadow | 8 | 3.260 | 3.288 | 0.409 | 0.480 | (4.15, 4.17) | 0.0025 |
| 55:25 | background blur | 12 | 5.179 | 5.188 | 0.432 | b = -179.5 (expected -178.4) | | 0.84 (0..255) |

Findings:

- **Figma's blur radius is about 2.35 sigma**, the same for the layer blur, the drop shadow and the background blur
  (sigma = 0.425 x radius, 0.419 to 0.432 over radii 2 to 32), identical at 1x and 2x (the export renders the blur
  at the export scale, sigma scales with it). The dump's `absoluteRenderBounds` grow by exactly the radius on each side
  (r2: 84 x 84, r32: 144 x 144; drop shadow r4: x - 4, y + 8 + 4), so Figma truncates its kernel at the radius; the
  residuals (rms 0.2% to 0.5% of full scale) show no systematic departure from a Gaussian below r16, and r32's peak of
  1.016 is the truncated kernel's slightly heavier centre.
- **The round 1 and M3 glow fits (sigma 5.5 to 6.6 px for radius 14) bracket this**: 0.425 x 14 = 5.95 px. With M3's
  AE factor (sigma = 0.2625 x blurriness) the layer-blur multiplier would be 0.426 / 0.2625 = **1.62** (M3's candidate was
  1.75, fitted on a rounded glow over other content), and the background-blur multiplier 0.432 / 0.2625 = **1.65**
  (default 2). These are predictions; the AE run measures AE's own curve on this fixture.
- **Drop shadow opacity is the colour's alpha** (peak 0.494 to 0.500 for alpha 0.5), the offset is exact (y 7.97 to
  8.04), and **spread is a dilation before the blur**: with the spread left free, 55:14 fits spread 5.96 at the same
  sigma as the r8 shadow (3.40 against 3.37), and the spread-0 shadows fit spread within 0.1 px of 0.
- **Inner shadow**: sigma 0.41 x radius, peak 0.48 (slightly under the alpha), offset fitted 4.15 to 4.17 for (4, 4);
  spread fitted free is -0.07. The 0.15 px offset excess and the 4% peak deficit are recorded, not explained; the AE
  inner-shadow fit goes through the same model, so the size multiplier compares like with like.
- **Background blur**: the panel's interior is 0.8 x blurred backdrop + 0.2 x white (b = -179.5 against 0.8 x (32 - 255)
  = -178.4), sigma 0.432 x radius. The bars at x 380 to 420 and 700 to 740 straddle the panel's edges, so this fixture
  does not show whether Figma samples the backdrop beyond the node or clamps at its edge; the fit leaves out 12 px on
  each side.

## The After Effects probe (p13_blur_shadow.jsx)

One comp per case so no tail reaches another case: 320 x 320 with a white solid at the bottom and the 80 x 80 square
centred (rect 120, 120, 80, 80), or 900 x 200 for the background blur (the Figma stripes and panel geometry). Every
comp is saved at frames 0 and 1 (`saveFrameToPng`, 8 bpc; the two frames are the same static scene, a difference
means an incomplete asynchronous write). 47 cases, 94 PNGs, one `.aep` with the payload in the folder channel.

| Group | Cases | What is written |
|---|---|---|
| blur | blurriness 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64 | `ADBE Gaussian Blur 2`, dimensions 1, Repeat Edge Pixels **off** (the importer's layer-blur rule, M2) |
| bgblur | blurriness 8, 12, 16, 20, 24, 32, 48 | the runtime's construction: adjustment solid grown by ceil(3 x 0.2625 x blurriness), mask (Add) of the panel region, Gaussian Blur with Repeat Edge Pixels **on**, the 20% white panel fill above, the stripes below (not parented, positioned directly) |
| fxshadow | softness 2, 4, 8, 12, 16, 24, 32, 48, 64 | `ADBE Drop Shadow`, black, raw opacity 127.5 (0..255), direction 180, distance 8, shadow only off |
| fxshadow-opacity | softness 16 at raw 255 | the same, checks the opacity scale is linear |
| styleshadow | size 2, 4, 8, 12, 16, 24, 32, 48 | Drop Shadow layer style via `executeCommand(9000)`: black, useGlobalAngle 0, angle 90, distance 8, spread 0, opacity 50 |
| styleshadow-opacity | size 16, opacity 100 and 25 | the opacity scale of the style |
| styleshadow-spread | size 14 spread 43, size 8 spread 50 | Spread (chokeMatte), compared with Figma's spread 6 |
| styleinner | size 2, 4, 6, 8, 12, 16, 24 on a #D9D9D9 square | Inner Shadow layer style via `executeCommand(9001)`: angle 135, distance 5.6569, choke 0, opacity 50 |

The payload also carries every written parameter read back, each style's execute and enabled readback (with the
runtime's one retry), the layer-style parameter defaults and ranges (`styleReadback`), `os` and `bitsPerChannel`.

## Run instructions (AE lane)

1. Nothing else may be running in After Effects (one script machine-wide; the launcher's lock refuses a second one).
   Leave AE open on 26.5; the probe closes the current project without saving (as every probe does) and makes a new one.
2. Gate the script (the launcher gates it again before launching):
   `node scripts/es3-gate.mjs probes/ae-26.5-macos/scripts/p13_blur_shadow.jsx` (expect 0 problems).
3. Run it through the launcher (stages the script with `evidence.jsx` pointed at a temp folder, launches once, waits,
   reads the saved `.aep` back and files everything under `probes/results/26.5-mac/`):
   `node bin/aeb.js probe run p13_blur_shadow`
   Expect `p13_blur_shadow: ok (1 script)`, about 47 comps rendered twice (well under a minute on the Phase 1 machine).
   On a failure the staging folder is kept and named in the report; do not relaunch until the report is read.
4. Check `probes/results/26.5-mac/p13_blur_shadow.json`: no `ERROR_*` keys, 47 `cases`, every `style.enabled` true,
   and the 94 `p13_*_f0.png` / `_f1.png` files beside it (`png_files_at_end` lists their sizes).
5. Fit: `node probes/ae-26.5-macos/fit-p13.mjs ae` (about 35 s). It writes `probes/results/26.5-mac/p13_fit.json` and
   prints the measured values of:
   - `effects.blurMultiplier` (layer blur, Figma radius to blurriness; predicted 1.62),
   - `effects.aeBlurSigmaFactor` (AE sigma per blurriness; M3 measured 0.2625 on the UI Card glow),
   - `effects.bgBlurMultiplier` (background blur through the adjustment construction; predicted 1.65 if the
     construction blurs like a layer blur),
   - `effects.shadowSoftnessMultiplier` (Drop Shadow effect softness per Figma radius),
   - `effects.dropShadowOpacityScale` (raw opacity per unit of IR alpha that reproduces Figma's peak; 255 confirms p06),
   - `styles.shadowOpacityScale` (layer-style opacity per unit of IR alpha; 100 means percent),
   - `styles.dropShadowSizeMultiplier` and `styles.innerShadowSizeMultiplier` (layer-style Size per Figma radius;
     proposed new keys: src/figma/effects.ts sizes the inner-shadow style with `effects.shadowSoftnessMultiplier` today),
   and the checks: the fitted shadow offsets (the sign of direction 180 and angle 90 / 135), the spread comparison,
   the frame-0 against frame-1 sigma difference per case, and the minimum alpha inside the background-blur panel (M5).
6. Commit the results folder files (`p13_blur_shadow.json`, `.aep`, PNGs, `p13_fit.json`); a calibration owner then adds
   the measured `@26.5-mac` entries to calibration.json with `basis: run`, `probe: p13_blur_shadow (P10)` and the
   `p13_fit.json` source, which ends CALIBRATION_DEFAULT for those keys.

The fit was exercised end to end without AE: the probe ran in the fake (`test/fake-ae/p13-probe.test.ts`), its
payload was combined with synthetic frames rendered from known AE laws (sigma 0.2625 x blurriness, 0.3 x softness,
0.35 x size, opacity linear), and `fit-p13.mjs ae` returned blur 1.623 (expected 0.426 / 0.2625 = 1.62), background
blur 1.649 (1.65), softness 1.402 (1.40), effect opacity scale 253.9 (255 x 0.4964 / 0.5), style opacity 99.5, style
sizes 1.200 and 1.171, offsets 8.0, and the spread cases' dilation 6.03 and 4.00 (size x spread / 100).

## Not covered here (still open in P10)

- Container shadows with translucent children and `showShadowBehindNode` false (FRAME_EFFECT_APPROX), the direction
  origin for offsets other than (0, 8) and (4, 4), and a P3-exported Figma PNG against the AE frame.
- The layer-style blend mode integer (the probe reads `mode2`'s default but writes none; black shadows over white make
  Multiply and Normal identical here).
- D4's frame-level shadow (FRAME_EFFECT_OUTSIDE_COMP) needs no calibration: the frame's own drop shadow stays off the
  comp. The Calibration frame has no frame effect, so its exports need no render-bounds crop.
