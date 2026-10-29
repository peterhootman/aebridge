# Phase 1 requests and notes from src/render

## No new npm dependencies

Required: pngjs 7.0.0, pixelmatch 8.0.0, gifenc 1.0.3 (all in `dependencies`). Optional, probed at runtime and
never required: @napi-rs/canvas 1.0.13 (skottie-native), puppeteer-core 25.16.0 and @puppeteer/browsers 3.2.6
(browser), h264-mp4-encoder 1.0.12 (MP4 without ffmpeg), odiff-bin 4.5.0 (`--diff-engine odiff`). Optional
packages are resolved with createRequire from the module file (or `__filename` in dist/aeb.cjs) and loaded with a
dynamic import of the resolved file URL (src/render/optional.ts), so esbuild never inlines them and tsc never
needs their types. pngjs and gifenc ship no `.d.ts`: they are imported under one `@ts-ignore` each and typed by a
local interface (src/render/pixels.ts, src/render/gif.ts). Adding `@types/pngjs` to devDependencies would let
those two lines go, but nothing requires it.

## Report codes

Rows are in docs/dev-notes/phase1-codes-render.md (and phase1-codes-raster.md for src/raster). Until they are
merged, test/report-codes.test.ts fails for these codes only.

## src/canvaskit (owner: scaffold)

1. CanvasKit prints to stderr through emscripten's default print/printErr: `failed to open <0> as a font` for every
   non-font asset (CanvasKit feeds every asset to its font manager) and `Could not find <p>` for a missing image.
   Please let `loadCanvasKit()` pass `print`/`printErr` to CanvasKitInit (route to a debug log, or collect into a
   buffer the render module can turn into report items) so `aeb render` output stays clean.
2. src/canvaskit/types.ts lacks the members src/raster calls: `Path.MakeFromCmds`, `MOVE_VERB`, `LINE_VERB`,
   `CUBIC_VERB`, `CLOSE_VERB`, `FillType`, `ClipOp`, `Paint` (setShader, setColor, setBlendMode, setAlphaf,
   setAntiAlias), `BlendMode`, `MakeImage`, `MakeImageFromEncoded`, `FilterMode`, `MipmapMode`,
   `SkCanvas.clipPath`, `concat`, `drawImageRectOptions`, `Image.makeShaderOptions`. Raster reaches them through
   the index signature with local casts today; typed members would remove the casts.
3. Measured on canvaskit-wasm 0.42.0 (2026-10-28): `Path` is immutable (no moveTo/cubicTo; use
   `Path.MakeFromCmds` or `PathBuilder`); `Shader.MakeSweepGradient` exists and honors a local matrix (the R1
   question); `e: 1` data-URL image assets decode under MakeManagedAnimation (the other R1 question), so the
   projection may keep data URLs if it prefers, though render also accepts `p`-keyed bytes.

## ARCHITECTURE notes (for whoever owns the spec)

- Section 8, skottie-native fonts: on @napi-rs/canvas 1.0.13 neither `GlobalFonts.register(bytes, alias)` nor a
  file `fPath` under `resourcePath` reached its Skottie (it fell back to system fonts). A `data:` URL in
  `fonts.list[].fPath` with `origin: 3` works, so the backend sets that for every served face. The spec's
  "fonts via resourcePath" should read "fonts via fPath data URLs".
- Frames are relative to the Lottie in-point on all three backends (Skottie seekFrame, lottie-web
  goToAndStop(f, true)); a projection that writes `ip: 0` makes them comp frames.
- compare(a, b, ...): `a` is the reference (Figma PNG or AE evidence frame), `b` the candidate (the preview render),
  which is the order that makes pixelmatch's `diffColorAlt` mean "darker in the candidate". `CompareResult.pass`
  is the windowed global gate AND every layer within `layerRatio`. `global` is differing pixels over unmasked
  pixels. `masked` rects use the same comp-pixel space as layer rects. Extra option `background` (the comp
  color both images are composited over, default white) and `windowSize` (default 16).
- COMPARE_LAYER_DIFF is emitted at level warn by `compareReport(result, stage)`; `aeb verify` may raise it to error.
- renderFrames returns a RenderStream: the AsyncIterable of the contract plus `report`, `choice` (BackendChoice),
  `engine`, `width` and `height`, filled once iteration starts. pickBackend takes an optional third argument
  `{ availability, fidelity, browserPath }`; `fidelity` is where the lottie module's `fidelity(lottie, backend)`
  plugs in (the built-in table in backend.ts is used until then; docs/fidelity.json is not read by render).
- The 5x7 bitmap font has no lower case, so contact-sheet labels and headers print in capitals (`15  0.50S`).

## CLI wiring (src/cli owner)

`aeb render`: project to Lottie (src/lottie), `renderFrames(lottie, { frames, scale, fonts, assets, backend })`,
write `frames/<n>.png`; `sheet(frames, { fps, title, backend: choice.backend, fidelityCount: choice.losses.length,
fallbackTextLayers: planFonts(lottie, fonts).fallbackTextLayers })` to contact.png; `gif(frames)` to motion.gif;
`mp4(frames, { out, fps })` (report its items); `renderManifest(stream, lottie, frames, scale)` to manifest.json;
`--compare <png>`: `compare(refPng, framePng, layers, masked, { threshold, scale, maxWindowDiff, layerRatio,
engine, resample, outDir })` with layer rects from `shared.bounds(doc, comp, layer, { space: 'comp', effects: true })`
(or `origin.figma.absoluteBoundingBox` against Figma) and masked rects from FONT_SUBSTITUTED text layers, raster
plates and `--ignore`, then `compareReport(result, 'render')`. A thrown RenderError or CompareError becomes a
report item through `errorItem(err, stage)`. `aeb preview`: `previewHtml(lottie, { fonts, assets, title })`, and
`--serve` calls `serve(dir, port)`.

## Not done in this module (Phase 1 scope gaps)

- `--tint-substituted` (coloring substituted glyphs) is not implemented in render.
- The section 8 preview contract rule over `test/backends/*` fixtures and the `test/backends/missing-font/`
  fixture are not created (render.test.ts checks canvaskit, skottie-native and browser against a geometric model of
  the minimal fixture and against each other through compare(), which is the same check on one fixture).
- sharp is never used for labels; the built-in font is always used.
