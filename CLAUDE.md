# CLAUDE.md: how Claude Code drives aebridge

aebridge is a plugin-free bridge between Figma and Adobe After Effects. The only code that runs inside
After Effects is a plain `.jsx` script (File > Scripts > Run Script File); Figma is read through the Figma
MCP server, the REST API or a manual export. `docs/ARCHITECTURE.md` is the build specification and wins
over anything written here; `docs/commands.md` is the command reference; `docs/report-codes.md` explains
every warning the tools emit.

## House rules

- No em dashes anywhere: code comments, docs, commit messages, generated text. Use commas, colons, parentheses.
- Node-side code is TypeScript run through Node's type stripping: relative imports use explicit `.ts`
  extensions, no `enum`, no parameter properties, no decorators (`erasableSyntaxOnly`). Tests use `node:test`.
- `runtime/` and everything emitted into After Effects is ECMAScript 3 ExtendScript: `var` only, function
  expressions, no `JSON`, no array extras outside `runtime/lib`, quoted keyword keys, no trailing commas, pure
  ASCII with `\uXXXX` escapes, no U+2028/U+2029 even escaped, no `console`. `npm run es3-gate` enforces it.
- Root files (`package.json`, lockfile, `tsconfig*.json`, `eslint.config.js`, CI, `scripts/`, `bin/`) belong
  to the scaffold; module owners work inside their own directory from `docs/ARCHITECTURE.md` section 4.
  The build scripts the spec names as `scripts/build-dist.ts`, `scripts/build-runtime.ts` and
  `scripts/build-extract.ts` are implemented as `scripts/*.mjs` (plain ESM, so they run on Node 22 without
  flags); `npm run build` runs all three.
- Every CLI command writes `report.json` and `report.md` beside its output and accepts `--json`; a new report
  code goes into `docs/report-codes.md` in the same change.
- Never launch two After Effects scripts at once, never kill `osascript` to bound a run, never use
  `with override`, always parse a `.jsx` with the ES3 gate before launching it (a parse error pops a modal in
  AE that no script can suppress). `aeb ae run` does all of this; do not bypass it.
- The AE preference "Allow Scripts to Write Files and Access Network" is assumed OFF. Evidence comes back as
  saved `.aep` files (text smuggled in item names), PNG frames from `saveFrameToPng`, and `run.json` through
  that channel; never design a step that needs the preference.

## The three workflows (commands in docs/commands.md)

1. **Figma to After Effects.** Prefer the token-free path: `aeb figma mcp` prints the Plugin-API script
   with its `var AEB_ARGS={...};` banner; paste it into the Figma MCP `use_figma` tool (op `plan`, then
   `nodes` per chunk, then `image` per hash), save each JSON reply where the printed instructions say, and
   call `aeb figma mcp --next` until it reports the dump complete; then `aeb import figma <dir> --source mcp
   -o work/<name>.aeir.json`, `aeb fonts doctor`, `aeb validate`, `aeb render --frames 0 --compare <png>`
   (the Figma screenshot from `get_screenshot`), `aeb build ae -o handoff/<name>-01`, then the human runs
   `handoff/<name>-01/<name>.jsx` (or `aeb ae run` on a Mac with AE) and `aeb evidence ingest handoff/<name>-01
   --preview none --figma <png>`, whose exit status is the Phase 1 gate (without `--figma` the AE frame is not judged against Figma).
   REST (`aeb figma fetch`) needs `FIGMA_TOKEN` and spends a monthly Tier 1 budget that can be as low as
   6 requests; `aeb figma ledger` shows it. Manual SVG or PNG exports go through `aeb import svg` / `png`.
2. **Claude animates in code.** `aeb ls <ir>` to see selectors, write `motion/<name>.ts` against the API in
   `docs/ARCHITECTURE.md` section 7, `aeb motion run`, `aeb render --every 5 --sheet --gif` and read
   `contact.png` together with `fidelity.md` (it lists what the preview cannot show), iterate, `aeb build ae`.
3. **Round trip.** The animator runs `aeb-export.jsx` from the newest handoff folder; `aeb ae ingest` reads
   the saved `.aep` (or JSON, or pasted pages), `aeb merge --base <build-dir> --ae <ir> --next <ir>`, then
   `aeb build ae --update <build-dir>` writes an update script that never deletes the human's work.

## Install Inter 3.19, not 4.x

Any machine that opens the After Effects project needs Inter 3.19 (https://github.com/rsms/inter/releases/tag/v3.19, the
static faces in `Inter Desktop/`, also in `fonts/vendor/inter/`): Figma's server-side Inter is 3.19
(`docs/research/figma-inter-build.md`) and After Effects sets text with the installed face. Inter 4.x still builds, but a
short string lands up to 1.65 px wider or narrower than in Figma, which `aeb fonts doctor` flags as `FONT_BUILD_MISMATCH` and
the importer as `FONT_METRICS_DIFFER`; with no Inter, After Effects substitutes another font (`FONT_SUBSTITUTED`). After
changing the faces, restart After Effects and import again. Never install `fonts/vendor/inter-variable-4.1/`: those two files
are test fixtures.

## Before trusting a build on a new After Effects version

Run every probe marked DONE in `docs/ARCHITECTURE.md` section 16 on that machine (`aeb probe run p01 p02 p03 p04 p05
p06 p07 p08 p10 p11 p12`, then `p13_blur_shadow p14_bgblur_alpha p15_bgblur_kernel` for the blur and shadow calibration P10,
whose fitting and `calibration.json` steps section 16 lists) and commit the results under `probes/results/<version>-<os>/`
(26.5 on macOS is already measured). Without results, builds run in
conservative mode and mark calibrated features `needs-human`; `--strict-probes` refuses instead.

## Verification loop for any change

`npm run check` (typecheck, lint, ES3 gate, tests) then `npm run build` and confirm `git status` is clean
for `dist/`, `runtime/dist/` and `src/figma/extract.plugin.js` (CI asserts byte-identical rebuilds). For
AE-side changes, build the Phase 0 fixture (`test/fixtures/ir/phase0.aeir.json`) and run it through
`test/fake-ae` and, on a Mac with AE, `aeb ae run` followed by `aeb evidence ingest`.
