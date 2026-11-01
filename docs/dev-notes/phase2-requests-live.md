
## From preview-eye (looking at the sheets, 2026-10-31)

Everything below came from running the section 7 example and a real UI Card entrance through `aeb motion run` and `aeb render`, then opening the sheets. None of it is in a path preview-eye may edit. Most urgent first.

1. **`src/cli/motion.ts` or `src/cli/files.ts`, a build that loses the image.** `aeb motion run s.ts --scene work/x/ui-card.aeir.json -o work/x/out/e.aeir.json` rewrites `Asset.path` to `../ui-card.assets/<hash>.png` (`followAssets`, section 21 item 4). The render finds it, then `aeb build ae work/x/out/e.aeir.json` says `ASSET_PATH_UNSAFE`, "lies outside the asset root", exit 1, and the runtime would import a placeholder. So item 4 only works for the preview. With `-o` beside the scene the build is `ok`. Either copy the assets into the output's folder, or have the build accept a path that `followAssets` wrote. The section 7 example hides this: its scene has no image.
   **Status: done by motion-fixes.** `aeb motion run` and `aeb motion unbake` copy an image that would land outside the output's folder tree into `<output>.assets/` (`followAssets`, section 21 item 44). The build guard is untouched.
2. **`src/motion/layers.ts`, `parentTo` through an animated chain (P2-17).** The example's last move, `items.each(it => it.parentTo(ctrl))`, rebases at frame 0, where Card sits 40 px below its rest. So every item stays 40 px low for the whole comp: `aeb ls` puts Item 1 at comp 200,424 against the design's 200,384, and on every tile from frame 20 Item 4 hangs 20 px below the card (548..588 against a card ending at 568). The warning is true, but it does not say where the layer ends up. Ask: rebase against the ancestors' rest instead of frame 0, since an entrance is judged by where it lands, or at the least put the offset in `PARENT_REBASE_ANIMATED`: "ends 40 px from where the design has it". That is a ruling to change, so it is yours to record.
   **Status: done by motion-fixes.** Ruling L-10, section 21 item 43: `parentTo(h, { at? })` rebases at the frame the chains land on, and `PARENT_REBASE_ANIMATED` states the frame and the distance.
3. **`src/motion/run.ts`, `keysPastEnd`.** `MOTION_KEY_PAST_END` has no script line and no advice, and the task wants both. It is a warn by P2-21 and I left it one: a key past the end is legal in AE. Wanted: the line, and "the comp ends at frame 60, lengthen it with comp.duration or end the keys there". The line has to be caught at the verb (`commit` in `handles/property.ts` can read it from a stack, as the loader does) and handed over, since the check runs at the end so that `comp.duration` anywhere in a script counts.
   **Status: done by motion-fixes.** `MOTION_KEY_PAST_END` carries the line and the advice, stays a warn (section 21 item 45).
4. **`src/cli/motion.ts`, warnings on the terminal.** `aeb motion run` prints `ok | 5 warn, 21 info` and no warning. Every `warn` row belongs on stdout: Claude reads the command's output first, and all four rows of `PARENT_REBASE_ANIMATED` were one `report.md` away.
   **Status: done by motion-fixes.** Every warn row prints on stdout as `warn CODE: message`.
5. **`src/cli/ls.ts` and the command table, `aeb ls`.** Its help and `docs/commands.md` say it writes nothing, and it writes `report.json` and `report.md` beside the IR, so `aeb ls test/fixtures/ir/motion-example.aeir.json`, the first command of workflow 2, litters a committed fixture folder (`git status` showed both; I removed them). A read-only command should write no report.
   **Status: done by motion-fixes.** `aeb ls` and `aeb validate` write no report (section 21 item 44), and `CLAUDE.md` now says so.
6. **`src/ir/types.ts`, `PathHandle.morphTo`.** Add `inPlace?: boolean` to its options; `handles/layer.ts` reads it through a cast until then. Fold into 7.4 and section 21: `{ inPlace: true }` centres the target on the source before step 3, and `MORPH_TRAVELS` (info) says when a morph without it moves further than the source is wide. 7.4 step 1 stays as written for the default. Heart to star on the UI Card ended on top of the star tile, 66 px away, which is what 7.4 asks for and nobody wants.
   **Status: done by motion-fixes.** `inPlace?: boolean` is on the type, the cast is gone, and 7.4 and section 21 item 45 carry it.
7. **`test/motion/api.test.ts` or `test/motion/loader.test.ts`.** The boundary lost `MOTION_EASE_UNKNOWN` for every real script: the Proxy in `src/motion/ease.ts` was copied into a plain surface, so `ease: ease.outQuintic` was a straight line with exit 0, and `ease.test.ts` only tested the host object. Fixed in `handles/boundary.ts` and held by `test/backends/preview-eye.test.ts`. The motion tests may want their own copy of that case.
   **Status: done by motion-fixes.** The case is in `test/motion/loader.test.ts`.
8. **Spec, section 7.2.** Name that API objects are strict: reading a name an object does not have refuses at that line (`PROPERTY_NOT_ANIMATABLE` on a layer handle, `MOTION_SCRIPT_INVALID` elsewhere, `MOTION_EASE_UNKNOWN` on `ease`).
   **Status: done by motion-fixes.** 7.2 now has the strict-objects clause.
9. **Spec, section 8.** `aeb render` now lists keyed layers that leave a comp nested without collapse under "Cut by a comp edge" in `fidelity.md`, with `MOTION_CLIPPED_BY_COMP` (warn). The sheet header counts the rows of `fidelity.md`, not only the backend's losses: it said `FIDELITY 0` over a file with one row, and `FIDELITY 1` over one with six.
   **Status: done by motion-fixes.** Section 8 has "Cut by a comp edge" and the sheet's count.

Verbs I reached for that do not exist, for a later phase:

- **A text range.** `text.opacity` and `text.position` act on the whole line, since P2-25 fixes one full-range selector, so the classic character-by-character reveal cannot be written. p16 f keyed Percent Start, so `text.range.start.keys(...)` has a measured base. **Status: not this phase.** Listed in section 21's deferred paragraph.
- **Letting a frame stop clipping.** Header and Stats Bar are clipped Figma frames, so an Avatar spring lost 5.9 px and a 16 px slide in the stats lost its labels. The only way out in a script is to keep the move small. `isolate` does not help: that comp is the clip. A `sel('Header:precomp').unclip()`, or a way to grow a clip comp around its keys, would let an overshoot live. **Status: not this phase.** Listed in section 21's deferred paragraph.
- **`--every` with the last frame.** `--every 5` on 60 frames stops at 55, so the sheet never shows where an entrance lands. A sheet should end on the last frame; `--frames 59` is the workaround. **Status: done.** `aeb render --every n` ends on the last frame, through `sampleFrames(doc, { every, last: true })` in `src/render/frames.ts` ("From motion-fixes" item 4).

Small things that are as specified, and worth knowing:

(No action wanted on these three; the Spinner note was taken up by motion-fixes, whose scene keys the dot, section 21 item 45.)

- `cue('x', 0, 60)` always warns `MARKER_MOVED` to frame 1 at build, because the identity marker holds frame 0. The section 7 example does this too.
- The Spinner in `test/fixtures/ir/motion-example.aeir.json` has nothing keyed inside, so its time remap cannot show on a sheet. With the dot keyed round the ring in a private script the remap plays as `inOutSine` says (`work/live-eye/spin/dots.png`). Keying the dot in the fixture would make the example's line visible.
- The section 7 example holds no Back ease. Only the ease matrix does. The UI Card script uses `ease.outBack` on scale, rotation and separated position, so its sheet is where Back was looked at.

## From live-probes (2026-10-31, p16 to p20)

None of these is in a path live-probes may edit, and none blocks the exit.

1. **`src/shared/ease.ts`, the comment on `DEFAULT_INFLUENCE`.** It says AE reports 16.667; p04 rounded to 3 decimals and the digits are 16.666666666999998 (p17 `b_values`). The value `100 / 6` passes at the readback tier and can stay. Also the comment on `handlesToAe` and the matching line in `src/shared/compile.ts`.
   **Status: done by motion-fixes.** `ease.ts` gives 16.666666666999998, `compile.ts` says 100 / 6.
2. **`test/fixtures/ir/ease-matrix.aeir.json` was regenerated** by `node --experimental-strip-types --no-warnings test/motion/build-ease-matrix.ts`, since the generator changed (Back on COLOR and Animator Fill bakes, the smooth row's ends, the asymmetric row moved to an interior key). The path is not in this module's list; the export-fake row of the contract owns it and `--check` passes.
   **Status: noted, nothing to do.** The test agent owns the fixture.
3. **`src/ae/matchnames.json`, `ADBE Text Tracking Type`.** The row is a name AE does not have: p06 tried to add it and could not, which the table read as "not addable". The real sibling is `ADBE Text Track Type` (p16 `props_order`, p17 reads it). The row is `unconfirmed` and nothing writes it, so it is harmless; `src/ir/types.ts:602` and `src/ae/matchnames.test.ts` repeat the name. Left alone so the ingest counts do not move in this stage.
   **Status: done by motion-fixes and export-cost.** The row is `ADBE Text Track Type`; `probes/results/26.5-mac/ingest-report.json` is regenerated ("From motion-fixes" item 5).
4. **Spec 6.5.** Section 21 items 30 to 40 record the corrections, and 6.5 itself still reads as it did (step 1 "clear first", step 5 "likely", step 8). Whoever folds section 21 back should take step 1 from L-7.
   **Status: done by motion-fixes.** 6.5 carries L-7, L-9 and items 13 and 30 to 37.
5. **`src/cli/motion.ts` line 265** passes `channelPrecision(found.doc)`. That is still right, the function now leaves speeds and influences whole, so nothing to change; noted because the comment in `aeb motion verify` may still say eq15.
   **Status: done.** The comment in `aeb motion verify` no longer read eq15, it read P2-3; it now also says `channelPrecision` leaves speeds and influences whole (L-1). The call is unchanged.

## From live-exit (2026-10-31, the first live bundles)

None of these is in a path live-exit may edit. The first two are why `aeb verify --against ae` exits 1 on the section 7 example with a picture that is right; `phase2-exit-evidence.md` holds the readings.

1. **`src/lottie`, the preview draws no kerning.** The `chars[]` path places each glyph at the previous one's advance. Nothing under `src/lottie` or `src/render` mentions kerning. Inter 3.19 Bold kerns "Today" by 1.99 px at 20 px (fontkit: 59.68 kerned, 61.67 not, T to o is -1.59), and AE and Figma apply it. Measured on the frames: AE's ink runs at frame 20 are `[40,62],[65,75],[77,86],[88,98]`, the preview's `[41,52],[54,64],[67,76],[79,88],[90,100]`, so every glyph after the T sits 2 px right at every frame. "Home" kerns by exactly 0 and matches; "$12.00" kerns by 0.36. This fails `Card title` (`the ink moved 1.65 px`, gate 0.75) on 10 of 14 frames, and because a failed text keeps its pixels it also fails the window gate (80 of 28). The fix belongs in the projection: per-glyph positions from GPOS, or a `fidelity.md` row and a known-difference allowance if that is out of reach. The AE frame is the correct one, so the gate is right to complain and must not be loosened to hide it.
   **Status: done by preview-parity.** Section 8 and section 21 item 49: the preview carries kerning in `chars[]`.
2. **`src/render/compare.ts`, `leafGeometry` measures what sits on top of a layer.** `Header bar` (`fig:12:11`, 400 x 64) fails `ink centroid moved 1.857 px` with all four edges at 0, on the frames its fade is running. The real function with the Menu and Home glyph box masked reads `[0,0]` and passes on 8 of 8 frames, so the bar is pixel-identical and the centroid is glyph rasterization (AE's glyphs carry about 13 percent more ink, `inkRatio` 1.13) weighted against a plate. `--ignore` does not reach this: the masked pixels must be the text's own, as the text gate already excludes them from the pixel scores. A plate whose edges all read 0 and whose only difference is inside another layer's rect should not fail on its centroid.
   **Status: done by preview-parity.** Ruling L-11, section 21 item 50. The readings named here are in `work/parity/notes.md` and in L-11; `phase2-exit-evidence.md`, which the section's opening names, does not exist, and the live stage writes it.
3. **`scripts/es3-gate.mjs` duplicates the chunk rule of `src/build/ast-gate.ts`.** No change needed, and worth keeping: it refused the first version of the L-9 fix, which wrote `m/2^k` in a chunk and ran fine on AE, and that refusal led to the better design. Noted because the two can drift: `aeb ae run` only runs the second one, so a bundle that one gate refuses still launches.
   **Status: no change, as asked.** `aeb ae run` still runs only `src/build/ast-gate.ts`.

## From motion-fixes (2026-10-31)

None of these is in a path motion-fixes may edit. The first one leaves tests red until it is applied.

1. **`test/runtime/mock-ae.ts` lines 875 and 877, `test/runtime/keys.test.ts` line 409, `test/fake-ae/model/props.ts` lines 46 and 378: the row `ADBE Text Tracking Type` is now AE's real `ADBE Text Track Type`.** The name AE does not have is gone from `src/ae/matchnames.json`, so the mock's `instantiate('ADBE Text Tracking Type')` throws `mock: no matchnames row`, in every test that adds a Tracking Amount. Replace the name in all five lines, and take out the two uses of "not addable" with it: nothing measured it, p06 asked for a name that does not exist. In `props.ts` line 46 the row is the one `ANIMATOR_PROPS` already lists as a stub, and `case 'ADBE Text Tracking Type': return 1` becomes the row's own default 1. `src/ae/probe.test.ts` line 141 keeps the old name on purpose: it reads the committed p06 table, which is a record of what p06 asked.
   **Status: done by export-cost ("From export-cost" item 6).**
2. **`CLAUDE.md` line 22.** "Every CLI command writes `report.json` and `report.md` beside its output" no longer holds for `aeb ls` and `aeb validate`. Add "(`aeb ls` and `aeb validate` have no output folder and write none)".
   **Status: done.** The house rule now carries the wording asked for.
3. **`src/build/fixture-motion.ts` line 133.** The comment names P2-17. Its hand-written numbers `[p[0] + 40, p[1] + 364]` already are the landing, so they are right under L-10 and only the comment wants the new ruling.
   **Status: done.** The comment names L-10; the numbers are unchanged.
4. **`src/render/frames.ts`.** `sampleFrames({ every })` stays "every n-th" (its test in `src/render/render.test.ts` pins that), and `src/cli/render.ts` adds the last frame, since `src/render` is not in this module's paths. A cleaner home would be `sampleFrames` itself with a `last: true` option.
   **Status: done.** `sampleFrames` takes `last: true`, `src/render/render.test.ts` holds it, and `src/cli/render.ts` is one call instead of three lines. `every` alone still means every n-th.
5. **`probes/results/26.5-mac/ingest-report.json` is one row behind.** It was written before the row changed and still counts `ADBE Text Tracking Type` as unconfirmed. `aeb probe ingest` regenerates it; it does not launch After Effects, but it is not in this module's paths.
   **Status: done.** `AEB_DEV=1 node bin/aeb.js probe ingest`, which launches nothing and wrote no measured entry (`writes` empty, so `calibration.json` and `matchnames.json` did not move): matchnames 355 confirmed, 2 consistent, 2 unconfirmed, 0 contradicted, 5 unchecked, with p16 to p25 now among the results. The one warn, `gradients.applyPresetMs@26.5-mac`, is older than this stage.

## From preview-parity (2026-10-31)

Items 1 and 2 of "From live-exit" are done. `aeb verify --against ae` on a copy of `handoff/motion-example-03` exits 0 on all 14 frames on the default backend (skottie-native), and exits 1 on the browser backend on item 4 below. Readings in `work/parity/notes.md`, which is gitignored; what matters is repeated here.

1. **Spec, section 8 and section 21.** Wanted as an item: the preview carries kerning in `chars[]`. A glyph that kerns against the next one in a text gets its own entry under a private-use code point, same outline, kerned advance, and the document's `t` names it, because Skottie and lottie-web read no kerning from `chars[]` and tracking adds to `w` in both. `Char.of` says what it draws and `importLottie` reads it back, so a kept Lottie (`--keep-lottie`) holds private-use code points in `t` and still imports as the text. A space stays a space, because both engines break lines on it. `TEXT_KERN_LIMIT` is new. Text in small caps stays unkerned.
   **Status: done.** Section 8, Text, and section 21 item 49.
2. **Spec, section 8 "Pixel compare", or 12.7.** Wanted as an item: when only a shape leaf's centroid fails, the leaf is read again without what is drawn above it, and passes if that reading passes with all four edges at exactly 0. No gate number moved, and `GEOMETRY_GATES` stands. `opts.leaves` running top of the stack first is now load-bearing; `compareRects` has always built it that way.
   **Status: done, as a ruling.** L-11 in `phase2-contracts.md` section 2, section 21 item 50, and one clause in 12.7, with the readings and the hole check.
3. **Item 2 of "From live-exit" named half of the cause, which changed the fix.** Masking the text was not enough, and `shapeIgnore` already held the glyph pixels: Header bar read 2.796 px that way on frame 12. The other half is `Menu`, a shape leaf drawn above the bar. With the glyphs and Menu's rect masked it reads `0, 0`. The real reason it is so sensitive: the bar is cut by the frame on three sides, so `ringColor` reads the bar's own colour as the colour around it, the plate has no ink, and the centroid weighs Menu, the text and the two rows of backdrop under the bar. So the second reading masks the text's own ink and also the rects of the shape leaves above that have a verdict, not only text. `ringColor` is unchanged. Reading the ring only outside the leaf's rect would make such a plate measurable at all, and it would move other verdicts, so it wants its own look.
   **Status: folded into L-11.** `ringColor` outside the rect is in section 21's deferred paragraph.
4. **Browser backend, `Menu`, one row at a hairline tip.** On the browser, frames 18 to 59 fail with `Menu` (`fig:12:20`) ink span -1.045 to -1.072 px high against the gate of 1, centroid -0.11. It is not position: the last path is the same numbers in the IR and the Lottie, and the X's bottom tip reads 148 in AE, 130 on Skottie, 120 on the browser, with ink starting at 123.5. A tip thinner than a pixel rasterizes differently. No gate was touched. `auto` picks Skottie here, so the exit command does not meet this, but `--backend browser` exits 1.
   **Status: recorded, open.** Section 21 item 50 and section 13. No gate was touched; `src/render` is not this stage's path for me, and the default backend does not meet it.
5. **`ca` in lottie-web.** `grep -c '\.ca\b' dist/vendor/lottie.min.js` is 0, so lottie-web 5.13.0 reads no `ca` at all, and all caps text is drawn as typed on the browser backend, though `lottieWebLines` in `src/render/text-fit.ts` upper-cases for it. A kerned all-caps text is upper-cased by the projection, so it now draws as AE does and an unkerned one does not. Worth a `fidelity.md` row, or upper-casing every all-caps string in `textDoc`. Not done here.
   **Status: done by reconcile.** `drawnText` upper-cases every all-caps document ("From reconcile" item 1); section 8 and section 21 item 62 say so, and it left the deferred paragraph.
6. **`test/backends/preview-eye.test.ts`, two tests fail, not from this work.** "a keyed layer past the edge of a nested comp..." and "what overhangs at rest...". Whoever edited `test/fixtures/ir/motion-example.aeir.json` keyed Spinner dot's rotation (0 to 360 over 30 frames) and moved its position from 4 to 18, uncommitted at the time of this run. `orbit()` keys the dot's position and keeps that rotation, so `clippedByComp` now lists it where the test expects nothing (`from 0, to 21, by 12`). `src/render/motion-rects.ts` is untouched. Either `orbit()` clears the rotation, or the expected rows move; left to the fixture's owner.
   **Status: handed to the test agent's paths; I did not touch them, see the module result.**

## From export-cost (2026-10-31)

Nothing here blocks the exit. None of it is in a path export-cost may edit.

1. **`CLAUDE.md`, house rules, the ES3 line.** Add: no script in After Effects may grow an array, or an object used as a list, past 10,000 members; past that every read and write pays for all of them (p26, p28, `probes/ae-26.5-macos/REPORT.md` section 17), and that shape cost the ease matrix 46 minutes. Build text in a short string and flush it to a list. Spec section 21 and the fake carry it; the rule belongs beside the other ES3 rules too.
   **Status: done.** The rule sits beside the ES3 rules, with the note that no gate can see it.
2. **`src/cli/motion.ts` or `aeb ae ingest`.** `ExportDoc.timing` is written and nothing prints it. A line like `export: read 5.0 s, serialize 2.7 s, slowest layer X 297 ms` in `aeb motion verify` or the ingest output would save opening the channel by hand (`work/export-cost/timing.ts` does it for now).
   **Status: done.** `aeb motion verify` and `aeb ae ingest` print the line through `exportTimingLine` in `src/cli/evidence.ts`. On `handoff/ease-matrix-04`: `export: read 2.9 s, serialize 5.6 s, slowest layer 2D Rect Size outElastic 183 ms`. Section 21 item 51.
3. **`aeb ae run`, its time.** The number it prints starts when osascript does, so it includes the wait for After Effects to reach the script: 23 s of a 42 s launch on a project just built, and a stall of about 10 s at the script's first change to the project. `timing.startedAt` separates the wait from the run; the launcher's line could say so.
   **Status: done, not yet seen on a live run.** `RunResult.launchedAt` is the wall clock at the launch, and `exportRunTiming` in `src/cli/ae.ts` splits `ms` at `timing.startedAt` for `aeb-export.jsx`, in the line and as `waitMs` and `runMs` in the payload. An export this launch did not write splits nothing. Tested with a hand-written export (`src/cli/export-timing.test.ts`); After Effects was not launched.
4. **`scripts/es3-gate.mjs` and `src/build/ast-gate.ts`.** A static rule for this pattern was not attempted: an array's length is not in the source. The offline guard is `ARRAY_TOO_LONG` in the fake (`test/fake-ae/long-array.test.ts`).
   **Status: no change.** `CLAUDE.md` now says the guard is the fake's.
5. **The session's state check.** `state.jsx` writes nothing when the open project has no comp, and `saveFrameToPng` finishes after the script returns, so an `ls` straight after it can miss the file (it did, once, at the start of this stage). A blocked `File.open("w")` leaves a 0-byte file whose name can carry the same text (p01), which is how a project with no comp was read here.
   **Status: noted, no change.** `state.jsx` is not in the repo, it was a throwaway under `aestate/`.
6. **Done from "From motion-fixes" item 1.** `ADBE Text Track Type` is in `test/runtime/mock-ae.ts`, `test/runtime/keys.test.ts` and `test/fake-ae/model/props.ts`, "not addable" is gone from the mock and from `runtime/src/builder/62-animators.jsx`, and the `case` in `props.ts` went since the row carries default 1.
   **Status: done.**
7. **The builder's data after a run.** p27 walked the matrix with every object kept in 3.9 s, and a real export of the same project with the same objects kept took 33 s; the difference was never pinned down. AE's engine keeps globals between runs, so the build's data chunks may still be alive when the exporter starts, and the export now holds so little that it no longer matters to it. Worth a look if anything else allocates heavily in the same session as a build: nulling `AEB_DATA_*` at the end of a run is the cheap test.
   **Status: open.** Listed in section 21's deferred paragraph. `runtime/` is not my path this stage, and testing it needs a live run.
8. **`runtime/src/builder/20-log.jsx`, its header.** It blames ScriptUI palettes for the transparent windows AE holds until it quits. At 11:01 AE held 49 native `Save Project` and 18 native `Executing Script <file>...` windows after unattended runs that opened no palette, so those windows are AE's own, one per save and one per script (`REPORT.md` section 17). The `AEB.ui` slots are still right for palettes, but the comment's cause should change, and the channel's one save per part adds to the pile. The file was left alone so the code the matrix ran on stays the code that ran.
   **Status: done.** The header now says the windows are AE's own, one per save and one per script (`REPORT.md` section 17), and that whether `close()` releases a palette was never measured. The `AEB.ui` slots stay. Comment only; `runtime/dist` carries it after the next build.

## From reconcile (2026-10-31)

None of these is in a path reconcile may edit. Nothing here blocks the exit.

1. **Status: done.** Section 8 and section 21 item 62. **Spec, section 8 and section 21.** Wanted as an item: all caps go into the string. lottie-web reads no `ca` (`grep -c '\.ca\b' dist/vendor/lottie.min.js` is 0), so `drawnText` in `src/lottie/glyphs.ts` upper-cases every all-caps document, kerned or not, and `ca` stays 1 for the engines that read it and for `importLottie`. A new private `typed` on the text document holds the string as typed, written only when upper-casing changed it, and `importLottie` reads it back, so a kept Lottie comes back as `Today` with caps ALL and not as `TODAY`. Small caps stay as typed with `ca` 2. `lottieWebLines` no longer applies `ca`, since the engine it copies does not, so its assertion in `src/render/text-fit.test.ts` went from 2 lines to 1.
2. **Status: done.** Section 21 item 62. **Spec, section 8.** Wanted as an item: `docs/fidelity.json` has a row `ir:hairline-tip` for Menu's tip. It is an `ir:` key on purpose: nothing detects it, because a row the scan finds is masked, and this failure has to stay a failure on `--backend browser`. Its cells say `unverified` because no committed test renders it; the numbers come from `work/parity`.
3. **`src/render/frames.ts`, the fall-through.** A requested `--backend browser` whose Chrome misses the launch budget falls through to CanvasKit with one warn row, `BACKEND_FALLBACK`. That is how 'lottieWebLines agrees with lottie-web in the page' read 0 ink bands at a load of 400 to 800: 30 s of launch budget, a fall-through, and CanvasKit draws that document blank because its chars[] has no composition glyph. The test now asserts `stream.choice.backend` and its guard is 300 s. The product budget is still 5 s, so `aeb verify --against ae --backend browser` on a busy machine can judge CanvasKit frames under a browser request. Whether a backend the user named should refuse rather than fall through is a question for the owner of that file.
4. **`src/render/backends/browser.ts`.** The page's 30 s and the protocol's 60 s now follow a larger `launchTimeoutMs`, or a larger guard in a test would still fall through on a slow page. A caller that passes nothing gets the same numbers as before.
5. **`src/build/fixture-motion.ts` line 133.** "From motion-fixes" item 3. **Status: done.** The comment names L-10.
6. **`src/motion/loader.ts`, the 30 s budget.** It is wall clock and left alone, because P2-19 and section 21 item 15 name it. Nothing failed on it in the 52-minute run. A script that ran near it on a quiet machine would fail at load 400.
   **Status: done.** The budget stands; the message and the `MOTION_SCRIPT_INVALID` row now say it is wall clock and to run it again on a free machine before changing the script.

## From the fix stage after the canary (2026-10-31)

Requests for files this stage may not edit.

1. **`CLAUDE.md`, workflow 2 and the verification loop.** Two lines would keep them true: `aeb evidence ingest` leaves `EVIDENCE/run.decoded.json` on the folder channel (the task texts and `phase2-live-cases.md` have been saying "read run.json", which is no file there), and `parentTo` needs no `{ at: 0 }` for an exit any more (L-23). **Status: done.** Workflow 2 in `CLAUDE.md` says both, uncommitted at the time of this note.
2. **`.github/` workflow timeouts.** From the review of 5f2a2ee: the fake's `SCRIPT_GUARD_MS` grew from 120 s to 1800 s, and no job sets `timeout-minutes`, so a hang in the fake now costs 30 minutes of a runner. **Status: done.** `.github/workflows/ci.yml` carries `timeout-minutes: 30`, uncommitted at the time of this note.

## From the live-cases stage (2026-10-31)

1. **`CLAUDE.md`, "Before trusting a build on a new After Effects version".** It names p16 to p31. p32 to p36 joined them: `p33_keytime` holds the key time model the fake runs on, so a new AE version should run it, and the others are diagnoses. **Status: done.** `CLAUDE.md` names p33 and p18 to p36, uncommitted at the time of this note.
2. **`aeb-export.jsx` on the wrong project.** Run with a project open that holds none of the build's comps, it exits 0, writes no `export-*.aep` and `aeb ae run` still prints `next: aeb motion verify`, whose answer is `EXPORT_MISSING`. Seen once, after a probe closed the bundle's project. Harmless and confusing: the notes go to a palette an unattended run does not open. **Status: done by polish.** `RUN_NO_EVIDENCE`, exit 1, no `next:` line, and the reason comes back in the name of an empty file (section 6.10 rule 9, 6.8). Run through the fake; a live run of the two refusals is still wanted.

## From live-exit, the exit run (2026-10-31)

None of these is in a path live-exit may edit, and none blocks the exit, which passed (`phase2-exit-evidence.md` under "Exit").

1. **`README.md`, the Status line.** It says Phase 2 "is built and awaits its last live run on After Effects 26.5". True now: Phase 2's exit criterion is met on 26.5 as of 2026-10-31, with Phase 3 not built. Wanted once the tree is committed: that sentence, pointing at `docs/ARCHITECTURE.md` section 13, and the commit named in place of "5f2a2ee with uncommitted changes" in section 13's Status and in the evidence file's table.
2. **`runtime/src/export/20-walk.jsx`, `exportTimingLine`.** `handoff/motion-example-20`'s export printed `read -0.6 s, serialize 1.8 s`: `timing.walkMs` -554, summed from `new Date().getTime()` differences, so the clock a script sees inside AE stepped back during the walk. Cause not found, seen once in the 2 exports of this run, and the launcher's own 5323 ms is not touched. No gate reads it. It wants a look before anyone trusts the split on a short export; a clamp would only hide it.
   **Status: done by polish, on the fake.** The times come from `$.hiresTimer` (`AEB.X.clock`, section 21 item 83), and a negative field is left off the line with the raw number kept in the JSON. Cause of the step not found. That `$.hiresTimer` does not step back on 26.5 is not measured.
3. **The matrix has no row for keyed dashes or a keyed gradient.** p16 k and m measured them and they are in the contract's list, but `grep` finds neither in `test/motion/build-ease-matrix.ts`, so no real build has been through the gate with them. Adding rows changes the fixture, so it wants a new live run.
   **Status: done by polish, on the fake; the live run is open.** 37 short rows, 797 cells, every kind of key the API can write (section 21 item 82, contract section 4, which also lists what has no row and why). Fixture regenerated, the 427 old layers byte-identical.

## From polish (2026-10-31)

None of these is in a path polish may edit. Nothing here blocks the exit.

1. **`src/build/leaves.ts`, a raw effect's colour in `expected`.** The raw branch writes `k.v` and `v.k` as they stand, where the typed path pads through `nativeValue` (`if (type === 'Color') return pad(v, row.dims, 1)`). A script that hands a raw Color handle a triple, which `effect('ADBE Fill')['ADBE Fill-0002'].keys([[0, [1, 0, 0]], ...])` accepts, leaves `[r, g, b]` in `expected.export.json`, AE reads `[r, g, b, 1]`, and `aeb motion verify` fails `v` on a build that is right. The fake showed it: the `Raw Color` row with triples fails `v` on 135 of 135 keys (`work/polish/rawcolor.ts`). Wanted: pad a Color row's values and keys in that branch, and then the matrix row can go back to a triple. The row uses RGBA until then, the form a read-back carries. **Status: done by repair.** `read` in the raw branch pads a Color triple, `test/motion/raw-effect-keys.test.ts`. The matrix row stays RGBA until the next fixture change.
2. **`src/motion/compile.ts`, `rangeOf`.** It reads through `toMatchPath`, which has no row for `/effects/<i>/params/<j>/value`, so a raw param has no range and a baked overshoot on one is not clamped (`BAKE_VALUE_CLAMPED`). `trackInfoOf` in `src/ae/track-info.ts` now resolves those pointers through `matchNameOf`; exporting it and reading it here is one line. **Status: done by repair.** The raw path takes no emitter scale, since a raw param holds AE's units.
3. **`CLAUDE.md`, workflow 2.** One line: `aeb ae run` exits 1 with `RUN_NO_EVIDENCE` when a bundle or `aeb-export.jsx` left no evidence, and `EVIDENCE/stopped-<ms>-<why>.txt` says why in its name. **Status: done, 2026-11-01.**
4. **A live run, after this stage's commit.** The four readings nothing else can give, none of which launched here: the new matrix (797 cells, about 1.8 times the export text, so expect `aeb motion verify` near 6 minutes of export where it took 214.7 s); a build refused by an open project with unsaved changes; `aeb-export.jsx` with another project open (both should leave `stopped-*.txt`, and `aeb ae run` should exit 1); and whether `timing.walkMs` reads sensibly from `$.hiresTimer`. **Status: done, 2026-11-01.**

## From repair, the last stage (2026-10-31)

Requests for files this stage may not edit.

1. **`CLAUDE.md`, workflow 2, the `parentTo` sentence.** "`parentTo` rebases where the chains come to rest, so an exit needs no `{ at: 0 }`" stays true, and an exit on a new rig now is one too (L-30). One clause would keep it whole: a chain that holds no design, waits and then moves once refuses, asking for `{ at }`. **Status: done, 2026-11-01.**
2. **`README.md`.** Nothing new. The Status line request of "From live-exit" still stands. **Status: done, 2026-11-01.**

## From live-close, the closing run (2026-10-31)

Requests for files this stage may not edit. Nothing here blocks the exit.

1. **`CLAUDE.md`, workflow 2.** Polish's request still stands and is now measured on AE: `aeb ae run` exits 1 with `RUN_NO_EVIDENCE` when a bundle or `aeb-export.jsx` left no evidence, and `EVIDENCE/stopped-<ms>-<why>.txt` says why in its name. Both refusals ran on 26.5 (`phase2-exit-evidence.md`, closing step 2). With another project's comp in the viewer the exporter does export it, exit 0, and `aeb motion verify` answers with the two build ids, so one clause: "another project open" is caught there, not here. **Status: done, 2026-11-01.**
2. **`CLAUDE.md`, workflow 2, one more clause.** Repair's L-30 request stands. L-37 wants a neighbour: a time remap value stays within 0 and the nested comp's length, because After Effects fails the layer on anything else, and the last frame with a picture is the end less one. **Status: done, 2026-11-01.**
3. **`README.md`.** The Status line request of "From live-exit" still stands. **Status: done, 2026-11-01.**
4. **`docs/fidelity.json`, a row for a collapsed-off precomp at a fractional position.** The rig bundles fail on it, `phase2-live-cases.md` under "Answered by the closing run": a tile's 1 px hairline at y 35.14 reads rows 238 / 251 in AE and 244 / 250 in the preview, centroid 0.525 to 0.751 px. It belongs beside `promoted-scale`. Not done here, because a row is a claim about three engines and only AE and Skottie were read. **Status: open.**
5. **`src/render/compare.ts`, a faint plate fading.** `handoff/lc-fade-ctl-01`: the white card plate on the near-white page at 70 and 30 percent reads centroid -0.142, 1.47 and 4.166, 2.366 px, with the window at 0 and 1 of 28, so `aeb verify --against ae` exits 1 on a right picture. The plate's contrast is about 0.04 before the fade, and the `INK` rule of L-26 reads the span only. Left alone: it wants a ruling, not a tweak, and the exit does not meet it. **Status: open.**
6. **`CLAUDE.md`, "Before trusting a build on a new After Effects version".** The list wants `p37_point_speed`: the build now divides speeds by what it measured (L-38), and a version that changes it would draw the wrong curve with the bit tier passing. The matrix's LINEAR rows on `Tile Center` would catch it, by luck. **Status: done, 2026-11-01.**

## From played-gate, the played tier (2026-11-01)

Requests for files this stage may not edit. Nothing here blocks the exit.

1. **`CLAUDE.md`, workflow 2 and "Before trusting a build on a new After Effects version".** Three clauses. `aeb motion verify` now holds what After Effects plays to the IR's curve (L-39), so an export made before this tier fails with `played`, `none`: run `aeb-export.jsx` again. The list of probes wants `p37_point_speed` (the live-close request stands) and `p40_control_params`, since the build now also divides speeds on a stretched layer (L-40), and a version that changes either would draw the wrong curve; the played tier would say so on the matrix's Tile Center rows, and on a stretched layer only if a document holds one. **Status: done in part, 2026-11-01.** `p37` is on the list. `p40` stays off it: section 16 says no, since no row of `matchnames.json` has a 3D point, so no build keys one yet. The clause about running `aeb-export.jsx` again was wrong on an older bundle, L-48 corrected it, and `CLAUDE.md` carries the correction.
2. **`package.json`, or a fixture.** The matrix holds no stretched layer, no offset layer and no rate but 30, so `aeb motion verify` on it cannot catch a regression of L-40 on After Effects. `work/played/subset.ts` makes those documents; adding a stretched row to `test/motion/build-ease-matrix.ts` changes the fixture, the live numbers and the matrix's row table, so it wants a round of its own. **Status: open.**
3. **A reading no document here took.** A negative stretch, and footage under an effect's Point param: `trackSpeedUnit` leaves the first at 1, and `pointSpeedUnit` takes the second for a solid. A Lottie import with `sr` below 0 reaches the first. **Status: open.**

## From repair, the fourth round (2026-11-01)

Requests for files this stage may not edit. Nothing here blocks the exit.

1. **`CLAUDE.md`, workflow 2, `--frames`.** "Pass `--frames 0,15,30`" sits after the `aeb motion run` sentences, and `--frames` is a flag of `aeb build ae`; `aeb motion run` answers `CLI_USAGE`. Wanted: "`aeb build ae --frames 0,15,30`". **Status: done, 2026-11-01.**
2. **`CLAUDE.md`, workflow 2, four clauses.** `from(v).to({ at, dur })` ends on what the track holds at the end of the segment, so an imported entrance can be re-timed with the section 7 idiom (L-41). `font` in `comp.add.text` is a name such as `'Inter Semi Bold'`, and `aeb ls` ends with the ids (L-45). An effect's `opacity` runs from 0 to 1 (L-44). A precomp's `duplicate` shares its comp, `PRECOMP_SHARED` (L-46). **Status: done, 2026-11-01.**
3. **`test/motion/build-ease-matrix.ts`.** Played-gate's request stands, and one row joins it: no row keys a squircle's size, so `aeb motion verify` on the matrix cannot catch a regression of L-42. It changes the fixture, so it wants a live run of its own. **Status: open.**

## From repair, the fifth round (2026-11-01)

Requests for files this stage may not edit. Nothing here blocks the exit.

1. **`CLAUDE.md`, workflow 2, a correction to what played-gate asked for.** Its request 1 says an export made before the played tier fails with `played`, `none`: "run `aeb-export.jsx` again". That does not work on such a bundle, which carries its own older exporter (L-48). Wanted in its place: `aeb motion verify` says `EASE_READINGS_MISSING` when an export holds no readings, and the answer is `aeb build ae`, run the new bundle, then its `aeb-export.jsx`. **Status: done, 2026-11-01.**
2. **`test/motion/build-ease-matrix.ts`.** Played-gate's request for a stretched row stands. `test/motion/build-off-grid-case.ts` covers its short segments as a document of its own, without moving the matrix's fixture or live numbers, so what is left of that request is the matrix's own rows. **Status: open.**

## From live-final, the final run (2026-11-01)

Requests for files this stage may not edit. Nothing here blocks the exit.

1. **`README.md` and `CLAUDE.md`.** Every open request above stands. Nothing new is wanted in `CLAUDE.md` for L-49 or L-50. **Status: done, 2026-11-01.**
2. **`docs/fidelity.json`.** Live-close's requests 4 and 5 stand, with two more readings: `handoff/final-retime-02` frame 6, the card plate at 33 percent on a near-white page, centroid 0.885 px, and `handoff/final-tr2-02` frame 80, a CT-off precomp mid-move and scaled, centroid 0.634 px, one edge at 1. Both pictures are right, and `aeb verify --against ae` exits 1 on them. **Status: open.**
3. **Section 13's Status line and the evidence file's table** read "1535e4a with uncommitted changes" and wait for the commit's name. **Status: done, 2026-11-01: 0100dca.**

