# Phase 1 requests from the wiring step (src/cli, docs/report-codes.md, docs/commands.md)

The Phase 1 commands are wired: `aeb figma mcp` (explicit ops, `--next`, `--record`), `aeb figma fetch`, `aeb figma ledger`,
`aeb import figma | svg | lottie | png`, `aeb fonts doctor`, `aeb render`, `aeb preview`, `aeb verify`, and the frame compare
inside `aeb evidence ingest`. Every `docs/dev-notes/phase1-codes-*.md` table is merged into `docs/report-codes.md` (rows
sorted, conflicting meanings rewritten into one row per code, stages and levels unioned), and `docs/commands.md` is
regenerated. The dev-notes code files can be deleted once reviewed.

## For the figma extract owner (src/figma/mcp.ts): blocks `aeb figma mcp` in dist/aeb.cjs

`export const SCRIPT_PATH = path.join(import.meta.dirname, 'extract.plugin.js')` runs at module load. esbuild's CJS
bundle empties `import.meta`, so loading src/figma/mcp.ts inside dist/aeb.cjs throws `The "path" argument must be of type
string. Received undefined` (measured with an esbuild bundle of src/cli/index.ts). The CLI already passes `scriptPath`
explicitly to `mcpScript` and `nextStep` and loads the module lazily, so only the default needs guarding, for example
`const here = typeof import.meta.dirname === 'string' ? import.meta.dirname : typeof __dirname === 'string' ? __dirname : '';`
or computing the default inside `extractorText`. Every other Phase 1 command ran from the bundle (with
`AEB_VENDOR_DIR` pointing at dist/vendor when the bundle sits outside the repo).

## For the figma owner (src/figma/deps.ts)

`loadDeps` builds `new URL('../plan/index.ts', import.meta.url)`, which throws in the CJS bundle before its try/catch. The
CLI no longer depends on it: `aeb import figma` passes plan, fonts and raster functions to `importFigma` as `FigmaDeps`.
Library callers inside the bundle would still hit it.

## For the scaffold owner

- `npm run build` was not run (dist/ is scaffold-owned): dist/aeb.cjs is stale against src/cli until it is, and the CI
  byte-identical check will say so. The fonts owner's note applies too: a dist/aeb.cjs shipped outside the repo needs
  fonts/vendor beside it or `AEB_FONTS_VENDOR_DIR`.
- test/report-codes.test.ts misses codes emitted as `report(ctx, level, code)` and `reportOnce(ctx, key, level, code)`
  (src/figma). The merged rows cover them anyway; extending the scan would catch the next ones.

## For the spec owner (docs/ARCHITECTURE.md sections 5 and 9.2)

Decisions taken while wiring, each visible in docs/commands.md:

1. `aeb figma mcp`: hidden nodes are dumped by default (`includeHidden: true`, as the 9.2 banner example and
   `DEFAULT_ARGS` say), so `--include-hidden` is documented as the default and a new `--skip-hidden` leaves them out.
   The table's boolean `--include-hidden` implied false; the import builds hidden nodes disabled (10.20), which needs them
   in the dump.
2. `aeb figma mcp --record <reply.json>` (new, implies `--next`): calls `recordReply` (schema check, staleness, the
   protocol file name, the images cache) and prints the next step, so the loop needs no hand-saving. Saving by hand under
   the printed name still works. The `--json` payload carries `save` (where the reply goes) and, after `--record`,
   `recorded`; `complete` carries `lost`.
3. `aeb import svg` gains `--force` and `--flatten-plain-groups` (the svg owner's request).
4. Asset.path is written relative to the IR's folder (`work/home.assets/img_<sha16>.png` is stored as
   `home.assets/img_<sha16>.png`); render, preview, verify and `aeb build ae` resolve relative paths against the IR's
   folder first and the working directory second (documents written before Phase 1).
5. `aeb import png` wraps the PNG in a one-image SVG and imports it through `importSvg` with the same PNG as
   `--reference`, so the result is one footage layer plus the locked guide plate at the PNG's pixel size
   (`--scale n` sets `meta.pixelScale` and the asset's export scale). `SourceInfo` has no png kind, so `meta.source` is
   `{ kind: 'svg', file: <the png>, sha256: <the png's> }`. A `png` source kind would be cleaner.
6. `aeb render` writes `frames/frame-<nnnn>.png`, `manifest.json` and a per-render `fidelity.md` (the backend's losses
   plus the projection's non-info items) every time; renders at scale 1 (comp pixels already include pixelScale) and
   passes `maxWindowDiff = 28 x meta.pixelScale` unless `--max-window-diff` is given. `--compare` adds frame 0 when the
   frame list lacks it. Layer rects come from `shared.bounds(..., { space: 'comp', effects: true })` over the main comp's
   enabled non-guide, non-matte layers; text layers whose font is substituted are masked (`FONT_SUBSTITUTED`).
7. `aeb preview` always writes `preview/preview.html` under the working directory (the table has no `-o`);
   `--artifact` writes the same single file elsewhere. Fonts are embedded only with `--embed-fonts` (text draws from the
   chars[] outlines otherwise, reported `PREVIEW_FONTS_NOT_EMBEDDED`).
8. `aeb verify --against ae <dir>` compares every `frame-<n>.png` in the folder with the preview of frame n; with more
   than one frame the payload is `{ frames: [{ frame, result }] }` and each frame's diff goes to `<out>/frame-<n>/`.
9. `aeb evidence ingest` compares when `--preview dir` is given or `./preview/frames/` exists: each AE frame (reference)
   against `<preview>/frames/frame-<nnnn>.png`, global gate only (no IR at hand for layer rects), results in
   `EVIDENCE/compare.json`, diffs in `EVIDENCE/compare-<n>/`.
10. `aeb import figma --dry-run` prints the payload banner (scene counts against 500 nodes, 4 MB, 80 images, 150 texts,
    250 vectors, depth 24, plus the layer budget's warn threshold 150) as `IMPORT_DRY_RUN` and `PAYLOAD_THRESHOLD` items;
    its report goes beside `-o` or into the working directory, never into the input's folder.
11. `aeb import figma <url>` reads the REST cache only (the newest `.aeb/cache/figma/<key>/<version>/nodes-<sha>.json`
    for the URL's node ids) and fails with `BUDGET_BLOCKED` unless `--fetch` is passed, as 5.1 path B says.
12. Not implemented, reported as `FLAG_NOT_SUPPORTED` rather than silently ignored: `aeb import figma --outline-missing`
    and `--fallback svg` (neither exists in src/figma), `aeb render --tint-substituted` (not in src/render).
13. The workflow text names `--frame ids` and `--dir` for `aeb figma mcp`; the command keeps the table's form
    (`<dump-dir>` positional, `--roots ids`).
14. `aeb figma ledger` resolves the ledger user from the token (`FIGMA_TOKEN` or `~/.aeb/token`), else the only user the
    ledger knows, else `unknown`; `AEB_HOME` overrides the home folder (tests use it through HOME). Its report goes
    beside the ledger in `~/.aeb/`.
