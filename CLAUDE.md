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
- No script in After Effects grows an array, or an object used as a list, past 10,000 members: past that every read
  and write pays for all of them (p26, p28, `probes/ae-26.5-macos/REPORT.md` section 17), and that shape cost the ease
  matrix 46 minutes. Build text in a short string and flush it to a list. No gate can see this, since an array's length
  is not in the source: `ARRAY_TOO_LONG` in the fake (`test/fake-ae/long-array.test.ts`) is the offline guard.
- Root files (`package.json`, lockfile, `tsconfig*.json`, `eslint.config.js`, CI, `scripts/`, `bin/`) belong
  to the scaffold; module owners work inside their own directory from `docs/ARCHITECTURE.md` section 4.
  The build scripts the spec names as `scripts/build-dist.ts`, `scripts/build-runtime.ts` and
  `scripts/build-extract.ts` are implemented as `scripts/*.mjs` (plain ESM, so they run on Node 22 without
  flags); `npm run build` runs all three.
- Every CLI command writes `report.json` and `report.md` beside its output (`aeb ls`, `aeb validate`, `aeb diff` and
  `aeb ae clear-lock` have no output folder and write none) and accepts `--json`; a new report code goes into `docs/report-codes.md` in the same change.
  `report.md` names its document on its third line, and a command on another document starts both files fresh.
- Never launch two After Effects scripts at once, never kill `osascript` to bound a run, never use
  `with override`, always parse a `.jsx` with the ES3 gate before launching it (a parse error pops a modal in
  AE that no script can suppress). `aeb ae run` does all of this; do not bypass it. When AE does not answer, the script may be
  running or may never have started: look for a modal and wake the display (a locked Mac held every AppleEvent for hours until its display came on), and `aeb ae clear-lock` frees the lock once AE is idle, launching nothing.
- The AE preference "Allow Scripts to Write Files and Access Network" is assumed OFF. Evidence comes back as
  saved `.aep` files (text smuggled in item names), PNG frames from `saveFrameToPng`, and `run.json` through
  that channel; never design a step that needs the preference.

## The three workflows (commands in docs/commands.md)

`aeb` below means `node bin/aeb.js` from the clone, or an alias to it: nothing puts it on PATH, and no `npm install` is needed.

1. **Figma to After Effects.** Prefer the token-free path: `aeb figma mcp <dump-dir> --file-key <key> --roots <ids>` prints the
   Plugin-API script with its `var AEB_ARGS={...};` banner; paste it into the Figma MCP `use_figma` tool (op `plan`, then
   `nodes` per chunk, then `image` per hash), save each JSON reply where the printed instructions say, and
   call `aeb figma mcp <dump-dir> --next` until it reports the dump complete; then `aeb import figma <dir> --source mcp
   -o work/<name>.aeir.json`, `aeb fonts doctor`, `aeb validate`, `aeb render --frames 0 --compare <png>`
   (the Figma screenshot from `get_screenshot`), `aeb build ae -o handoff/<name>-01`, then the human runs
   `handoff/<name>-01/<name>.jsx` (or `aeb ae run` on a Mac with AE) and `aeb evidence ingest handoff/<name>-01
   --preview none --figma <png>`, whose exit status is the Phase 1 gate (without `--figma` the AE frame is not judged against Figma).
   A Figma frame with an entrance shows the design at its end, not at frame 0: add `--compare-frame last` to both of those. A failed
   compare names that flag when keys have not come to rest on the frame it read.
   REST (`aeb figma fetch`) needs `FIGMA_TOKEN` and spends a monthly Tier 1 budget that can be as low as
   6 requests; `aeb figma ledger` shows it. Manual SVG or PNG exports go through `aeb import svg` / `png`.
2. **Claude animates in code.** `aeb ls <ir>` to see selectors, write `motion/<name>.ts` against the API in
   `docs/ARCHITECTURE.md` section 7, `aeb motion run`, `aeb render --every 5 --sheet --gif` and read
   `contact.png` together with `fidelity.md` (it lists what the preview cannot show), iterate, `aeb build ae`. A script runs
   from the imported scene each time: `--scene` on its own output stacks on its keys (`MOTION_SCENE_RERUN`). A motion script
   is code run with the user's rights, `node:vm` contains nothing, so run only a script you would run as Node. On Node below 22.13 a
   `.ts` script fails with `MOTION_TS_UNSUPPORTED`: write it as `.js` with the same import line.
   `aeb build ae --frames 0,15,30` saves the frames `aeb verify --against ae` will judge. After the animator's AE run,
   `aeb ae run <bundle>/aeb-export.jsx` then `aeb motion verify <bundle>`: its exit status is the Phase 2 gate, and it
   fails when nothing was compared.
   `aeb evidence ingest` leaves what the run recorded in `EVIDENCE/run.decoded.json`. `parentTo` rebases where the chains come to
   rest. A chain that starts on the design and leaves the comp needs no `{ at }`. One that starts on it and stays on the comp reads as a
   move and lands at its end, so a small exit passes `{ at: 0 }`. One that never holds the design cannot say which you mean, so it refuses
   and asks: `{ at: 0 }` keeps the design at frame 0 for an exit, the landing frame lands on it for an entrance.
   A per-character reveal is `text.opacity.set(0)` with `text.range.start` keyed 0 to 100.
   A time remap value stays within 0 and the nested
   comp's length (`IR_VALUE_RANGE`), because After Effects fails the layer on anything else, and the last frame with a picture is the
   end less one. `aeb ae run` exits 1 with `RUN_NO_EVIDENCE` when a bundle or the exporter left no evidence, and
   `EVIDENCE/stopped-<ms>-<why>.txt` says why in its name.
   `aeb motion verify` holds what After Effects plays to the curve the script asked for (the tier `played`). An export with no readings
   fails with `EASE_READINGS_MISSING`, and a bundle carries its own exporter, so the answer is `aeb build ae`, run the new bundle, then
   its `aeb-export.jsx`. Another project's comp in the viewer still exports, and `aeb motion verify` then names the two build ids.
   It also holds every expression by its text, keyed or static: a stray, changed, removed or disabled one fails, and what an expression
   computes is the author's. An expression on Source Text is dropped with `EXPRESSION_DROPPED`, because the runtime writes none there.
   To re-time an imported entrance use `.keys()`, which replaces the track. `from(v).to({ at, dur })` writes only its own segment, ends
   on what the track holds at its end, and leaves the keys around it, so one that starts after the entrance has landed plays it twice
   (`MOTION_FROM_JUMPS`).
   `font` in `comp.add.text` is a name such as `'Inter Semi Bold'`, and `aeb ls` ends with the ids. An effect's `opacity` runs from 0 to 1,
   unlike every other opacity, and a value outside that refuses at the verb. A precomp's `duplicate` shares its comp (`PRECOMP_SHARED`), so
   an edit inside one shows in all of them.
3. **Round trip (Phase 3, not built yet).** Only the first step exists. The animator runs `aeb-export.jsx` from the
   newest handoff folder, and `aeb ae ingest` decodes the saved `.aep` to JSON beside it, then stops at exit 1 with
   `MODULE_UNAVAILABLE`, because typing an export into an IR is `readExport`. `aeb merge` answers `NOT_IMPLEMENTED` and
   `aeb build ae --update` answers `UPDATE_UNSUPPORTED`. The plan (`docs/ARCHITECTURE.md` section 11): `aeb ae ingest`
   types the export (pasted pages too), `aeb merge --base <build-dir> --ae <ir> --next <ir>`, then `aeb build ae --update
   <build-dir>` writes an update script that never deletes the human's work.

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
whose fitting and `calibration.json` steps section 16 lists), then `p16 p17 p19 p20 p30 p33 p37` for what the keyframe code and the
exporter rely on (with AE free and the open project saved: they close it unsaved). The other probes from p18 to p40 are
diagnoses of one finding or one cost, and section 16 says which symptom each answers; none of them is needed for a new
version. Then build the ease matrix and run the six steps of `docs/dev-notes/phase2-contracts.md` section 4 on it: `aeb
motion verify` is what proves the keys. Commit the results under `probes/results/<version>-<os>/` (26.5 on macOS is already
measured). Without results, builds run in conservative mode and mark calibrated features `needs-human`; `--strict-probes`
refuses instead.

## Verification loop for any change

`npm run check` (typecheck, lint, ES3 gate, tests) then `npm run build` and confirm `git status` is clean
for `dist/`, `runtime/dist/` and `src/figma/extract.plugin.js` (CI asserts byte-identical rebuilds). `bin/aeb.js` runs the committed
`dist/aeb.cjs`, so a change under `src/` shows only after `npm run build`, or with `AEB_DEV=1`. For
AE-side changes, build the Phase 0 fixture (`test/fixtures/ir/phase0.aeir.json`) and run it through
`test/fake-ae` and, on a Mac with AE, `aeb ae run` followed by `aeb evidence ingest`. For keyframe or exporter changes,
also `aeb ae run <bundle>/aeb-export.jsx` and `aeb motion verify <bundle>` on the section 7 example and the ease matrix.
