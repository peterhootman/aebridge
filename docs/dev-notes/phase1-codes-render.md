# Report codes emitted by src/render (Phase 1)

Rows for docs/report-codes.md. Stage is the calling command for library items (`render`, `preview`, `verify`,
`evidence`); src/render defaults to `render` and previewHtml uses `preview`. Three rows already exist with blank
columns (`BACKEND_CANNOT_SHOW`, `COMPARE_LAYER_DIFF`, `COMPARE_SIZE_MISMATCH`): replace them with the rows below.
`FONT_SUBSTITUTED` already has a row (stage `evidence, evidence (run.json)`): add `render, preview` to its Stage
column and extend its Meaning with the render sense given at the end of this file.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `BACKEND_CANNOT_SHOW` | loss | render | The chosen preview backend cannot show a feature the scene uses (`data.feature`, `data.layers`): layer styles on every backend; expressions, text animators, `tp` mattes and effects 20 to 35 on Skottie (canvaskit, skottie-native) until measured; merge paths on lottie-web (browser). From the lottie module's fidelity() when it is passed in, else the built-in table in src/render/backend.ts | Read fidelity.md before blaming the scene; check the feature in After Effects or on the backend that shows it (`--backend browser` for expressions) |
| `BACKEND_FALLBACK` | warn | render | The requested or auto-selected backend was unavailable (no @napi-rs/canvas, no puppeteer-core, no Chrome or Edge, or the browser did not start within 5 s; the message names the enterprise policies RemoteDebuggingAllowed, DeveloperToolsAvailability and HeadlessModeEnabled) and the frames were rendered on canvaskit | Install the optional package or browser, set AEB_CHROME, or accept canvaskit; the BACKEND_CANNOT_SHOW list now describes canvaskit |
| `RENDER_BACKEND_FAILED` | error | render | An optional backend failed to start; renderFrames catches it and reports BACKEND_FALLBACK, so it reaches a report only from a direct backend call (or when a render stream is iterated twice) | Read the message; rerun with `--backend canvaskit` |
| `RENDER_LOTTIE_INVALID` | error | render, preview | The Lottie input is not JSON, lacks w, h, fr, ip, op or layers, has an empty size, or CanvasKit / @napi-rs/canvas could not build an animation from it | Regenerate the projection (`--keep-lottie` keeps the file for inspection) |
| `RENDER_FRAME_INVALID` | error | render | A requested frame is not a finite number, or the scale is not positive | Fix `--frames` or `--scale` |
| `RENDER_ASSET_MISSING` | warn | render | An image asset's `p` name is neither a data URL nor present in the asset map, so the layer renders as nothing | Check the projection's asset names against the files under assets/ |
| `RENDER_TEXT_NO_FONT` | warn | render, preview | The scene has text layers and no font bytes were supplied at all: CanvasKit and skottie-native draw nothing for them and the browser substitutes a system face silently | Run `aeb fonts doctor`; render passes the resolved faces plus the vendored fallback |
| `RENDER_MP4_SKIPPED` | info | render | No MP4 was written: no system ffmpeg (PATH, the Homebrew prefixes or AEB_FFMPEG) and the optional h264-mp4-encoder is not installed | Install ffmpeg or `npm i h264-mp4-encoder`; contact.png and motion.gif are unaffected |
| `RENDER_MP4_FAILED` | warn | render | ffmpeg or h264-mp4-encoder ran and failed (the message carries its stderr); the next encoder is tried | Read the message; check that ffmpeg has libx264 |
| `COMPARE_SIZE_MISMATCH` | error | render, verify, evidence | The reference and candidate PNGs differ in size and `--resample` was not given (`data.reference`, `data.candidate`); compare never scales silently | Render again at the reference's integer multiple of the comp size (`scale` records it), or pass `--resample` knowingly |
| `COMPARE_LAYER_DIFF` | warn | render, verify, evidence | A layer's diff ratio inside its rect (differing pixels over unmasked pixels) exceeds `--layer-ratio` (0.02); `data` has ratio, diffPixels, diffBBox and the crop path | Open crops/<layer>.png (reference, candidate, diff side by side); a 1 to 2 px band is a placement error, a filled box a missing feature |
| `COMPARE_WINDOW_DIFF` | warn | render, verify, evidence | The windowed global gate failed: some 16x16 window holds more differing pixels than `--max-window-diff` (28 x pixelScale) | Read diff.png; the per-layer list names the worst layers |
| `COMPARE_RESAMPLED` | info | render, verify, evidence | `--resample` box-filtered the candidate to the reference size; one-pixel errors may be hidden | Prefer a re-render at the reference's scale |
| `COMPARE_DECODE_FAILED` | error | render, verify, evidence | A compare input is not a PNG or pngjs could not decode it | Re-export the reference as PNG |
| `COMPARE_ENGINE_UNAVAILABLE` | error | render, verify, evidence | `--diff-engine odiff` was asked for and odiff-bin is not installed, cannot run (Gatekeeper, AppLocker) or exited abnormally | Use the default `--diff-engine pixelmatch` |

FONT_SUBSTITUTED, render sense (level warn, stages render and preview): a fonts.list face had no RenderFont by id,
family plus style, or `Family-Style` name, and is drawn with the same family in another style or with the first
supplied (fallback) font; `data.face` names the face and `data.used` the font id. The contact-sheet header's
`N text layers in fallback font` counts the affected layers (planFonts().fallbackTextLayers).
