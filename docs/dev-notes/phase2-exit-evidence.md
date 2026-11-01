# Phase 2 exit evidence

## Canary on 5f2a2ee

First run of commit 5f2a2ee on the real engine, 2026-10-31. Not the exit. Run from a frozen copy with no node_modules, so
`dist/` stands alone: `git archive 5f2a2ee` into
`/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/canary/repo`,
every command `node bin/aeb.js` with that cwd (written below as `<repo>`). Node v25.9.0, AE 26.5 macOS.

### Step 1, state check

`node bin/aeb.js ae run <scratchpad>/aestate/state.jsx` at 15:43:55: exit 0 after 1814 ms (13.9 s wall, load 53). `ls aestate | grep state_` printed nothing, so an untitled project with no comp, as the task predicted. `~/.aeb/launch.lock` was absent before the run. The new `count windows` check passed on a fresh AE. Clear to go on.

### Step 2, section 7 example, six steps

Bundle: `<repo>/handoff/motion-example-01`, build 01M6A25Q78SXVEZBX31866A6YQ.

- `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json`: exit 0, 5 warn, 24 info. Warns: PARENT_REBASE_ANIMATED on Items 1 to 4 (L-10, expected), ISOLATE_INTERLEAVED on Card.
- `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-01`: exit 0, 4 info. The build's own lines name the export step: `then the ease gate: aeb ae run handoff/motion-example-01/aeb-export.jsx, then aeb motion verify handoff/motion-example-01`. README-RUN.txt has a section THE EASE GATE naming `aeb-export.jsx` then `aeb motion verify <this folder>`. Both good.
- `aeb ae run handoff/motion-example-01`: exit 0 after 3446 ms, script time 1256 ms (`run.summary.ms`).
- `aeb evidence ingest handoff/motion-example-01 --preview none`: exit 0, 1 warn (EVIDENCE_COMPARE_SKIPPED, expected with `--preview none`), 2 info. AE 26.5x89, write pref off, channel folders.
- run.json (decoded from run-01.aep; ingest writes no run.json on disk, so `aeb` itself does not leave a file to read, and I decoded it with `src/ae/rifx.ts` from the frozen copy): 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted fonts. `layers[*].failed` absent on all 23. `warnings` holds exactly one row, FONT_SYNC_FROZEN. No TEXT_ANIMATOR_FAILED, no EASE_SPEED_READBACK, so none to explain. `easeArityAdjusted` empty, `commands` empty.
- `aeb ae run handoff/motion-example-01/aeb-export.jsx`: exit 0 after 9000 ms. The wait split, first time on a real run: `(1296 ms until After Effects reached the script, 7704 ms running it)`, then `export: read 0.3 s, serialize 0.6 s, slowest layer » Card bg 69 ms`. The next line was `next: aeb motion verify handoff/motion-example-01`, correct. export-01.aep 932,756 bytes, one part.
- `aeb motion verify handoff/motion-example-01`: exit 0. `ease round trip: pass (19 track(s), 171 key(s), 2943 comparisons (190 bit, 16 handle, 1962 readback, 775 exact), 1 skipped)`, same `export:` timing line. ease-check.json: tracks 19, keys 171, compared 2943, failures 0, uncompared 0, pass true. The 1 skip: `/transform/rotation` key 0, field handle, "no handles: an authored ae key, the bit tier covers it" (`hero.rotation` with `ease.ae`, expected).

Section 7 example gate: PASS on 5f2a2ee, `<repo>/handoff/motion-example-01`.

### Step 3, frames

Frames: 0,6,12,15,18,24,30,36,42,45,48,54,59 (13 across the 60-frame comp).

Commands: `aeb render work/motion-example.aeir.json -o work/motion-example-preview --frames <list>` (exit 0, degraded, 1 loss: `IR_LOTTIE_UNSUPPORTED` Spinner collapse, on `canvaskit`, "auto: Skottie through the vendored CanvasKit; no browser backend to compare"; the frozen copy has no node_modules, so this is what a work machine gets); `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-02 --frames <list>` (exit 0, build 01M6A2BKF38Z7K8W4DHP3NSYY8); `aeb ae run handoff/motion-example-02` (exit 0 after 3689 ms, script 2183 ms, 13 frames written, 0 failed, one warning FONT_SYNC_FROZEN); `aeb evidence ingest ... --preview none` (exit 0); `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-02/EVIDENCE -o work/motion-example-verify`: **exit 1, 2 of 13 frames fail**, 2 error, 1 loss, 2 warn, 32 info.

| Frame | Verdict | Global / window | Failing layers | Leaves checked | Text pass | Worst leaf reading | Spinner dot centroid, edges |
|---|---|---|---|---|---|---|---|
| 0 | pass | 0 / 0 of 28 | 0 | 12 of 14 | 1 of 3 (Card title, Card price have no ink at opacity 0) | Header bar centroid 0.609, 0.123 | 0, -0.044; 0 0 0 0 |
| 6 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 1.632, 0.337 | 0, -0.029; 0 0 0 0 |
| 12 | **FAIL** | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Spinner dot, ink span +1.025, 0.123 against gate 1 | -0.078, -0.042; -1 0 0 0 |
| 15 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 2.599, 0.485 | -0.008, 0.023; 0 0 0 0 |
| 18 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 2.603, 0.484 | 0.008, 0.07; 0 0 0 0 |
| 24 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 1.507, -0.138 | 0.019, -0.076; 0 -1 0 0 |
| 30 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 (Header title has no ink, faded out) | Menu -0.104, -0.053 | 0.002, -0.003; 0 0 0 0 |
| 36 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.104, -0.053 | -0.026, -0.078; 0 -1 0 0 |
| 42 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.104, -0.053 | -0.009, 0.071; 0 0 0 0 |
| 45 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.104, -0.053 | 0.001, 0.024; 0 0 0 0 |
| 48 | **FAIL** | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Spinner dot, ink span +1.018, 0.123 against gate 1 | 0.067, -0.034; 0 0 1 0 |
| 54 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.104, -0.053 | 0.001, -0.074; 0 0 0 0 |
| 59 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.104, -0.053 | -0.007, -0.077; 0 0 0 0 |

Header bar's 1.5 to 2.6 px centroid is the L-11 reading (plate cut by the frame, passes masked, edges 0). Not gated on any frame: the BG plate and Dim (cover most of the frame).

**The failure, frames 12 and 48, `fig:I12:60;12:63` Spinner dot, `COMPARE_GEOMETRY` / `COMPARE_FAILED`, bundle `<repo>/handoff/motion-example-02`.** Cause found, and it is not the dot. A dot turned 34 degrees (frame 12, mirrored on 48: inOutSine is symmetric) has a rotated bbox near 11 px, grown 2 px, so the leaf's rect reaches rows 700 and 701, the ring's top rim against the page. `ringColor` is the ring's colour, so the page and the rim count as ink of the dot. The dot's own pixels agree to about 0.1 px of coverage. Re-deriving `subExtent` by hand on rect 201,700,15,15 with INK 0.1 gives ref (AE) 12.233, cand (preview) 13.258, difference 1.025, the number the report prints: leftmost columns 0.02 0.07 0.15 in AE against 0.10 0.16 0.23 in the preview, so the rim crosses INK one column further left in the preview. On row 700 AE has R 155 at x 204 (coverage 0.51 where the circle's exact coverage is 0.49) and the preview 135 (0.33), so AE is the one that is right there and CanvasKit's rim is thin. No build defect and nothing AE gets wrong. It is a leaf gate measuring a neighbour's rim, on a span gate that has no quantization pixel. Left for the fix stage: no gate moved here.

Frames looked at (enlarged side by side, AE left, preview right; each matches): frame 30 Spinner (8x) dot at the bottom, half a turn, the inOutSine remap on a frame; frame 12 Spinner (8x) dot upper right in both; frame 18 and frame 59 whole comp. This answers the phase2-live-cases row "CT on with a keyed time remap": with `collapse: true` AE honours the keyed remap on Spinner, the dot's centroid agrees within 0.08 px on all 13 frames.
Files: `<scratchpad>/canary/sbs-30-spinner.png`, `sbs-12.png`, `sbs-18.png`, `sbs-59.png`.

### Step 4, ease matrix

Bundle `<repo>/handoff/ease-matrix-01`, build 01M6A2TSCJQDB1V92YGXMBM8YK, 7.7 MB. `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-01`: exit 0, 32 info. `aeb ae run handoff/ease-matrix-01` at 15:57:22: exit 0 after 21563 ms, script 12050 ms. Evidence ingest exit 0 with `--preview none`. run.json: 367 layers, 367 built, 0 failed, 0 skipped, 83 text, warnings only FONT_SYNC_FROZEN, no TEXT_ANIMATOR_FAILED, no EASE_SPEED_READBACK, no KEY_READBACK.

`aeb ae run handoff/ease-matrix-01/aeb-export.jsx` at 15:59:49: exit 0 after **124,504 ms** (`2458 ms until After Effects reached the script, 122046 ms running it`), `export: read 3.5 s, serialize 7.1 s, slowest layer 2D Rect Size outElastic 63 ms`, next line `next: aeb motion verify handoff/ease-matrix-01`. 2,159,018 characters, 5 parts of 7.09, 7.09, 7.09, 7.09, 6.21 MB. Last save less `startedAt` is 120.5 s, so the channel is 109.9 s (120.5 less 3.5 and 7.1). Load average 44 to 50.

Against 74.6 s (read 2.9, serialize 5.6, channel 66.1) that is 1.63 times slower, and the channel is what moved: read and serialize are up 21 to 27 percent, the channel 66 percent. Part saves landed at +26, +54, +82, +110, +120 s from `startedAt`: about 16 s for the first part, 28 s for each next one, which also removes the 2,622 folders before it, 11 s for the short last part. Unattended, `AEB.X.progress` returns at once, so the palette added in items 48 and 63 is not the obvious cause. Part spacing on the older bundles, by file mtime: ease-matrix-02 18, 17, 18, 8 s (load about 400), -03 20, 21, 25, 10 s, -04 21, 16, 11, 4 s; here 27, 28, 28, 11 s, so every part is slower, not one. The other new thing is the bundle's place, `/private/tmp` where those ran from `handoff/` in the repo. One reading on a machine I do not control: the cause is not established, but the 75 s figure did not repeat. It is a wall clock on a loaded machine, not a failure.

`aeb motion verify handoff/ease-matrix-01`: exit 0, `EASE_ROUNDTRIP_OK`: `ease round trip: pass (389 track(s), 3500 key(s), 47358 comparisons (7580 bit, 1032 handle, 21464 readback, 17282 exact), 83 skipped)`. ease-check.json: failures 0, uncompared 0, pass true. No row failed. The same counts as ease-matrix-02 in `probes/ae-26.5-macos/REPORT.md` section 17. Skipped: 51 authored `ae` keys with no handles (bit tier covers them), 26 zero-delta dimensions, 2 TEXT_DOCUMENT, 2 roving no handle, 1 roving `t`, 1 roving eases. All reasons contract section 4 lists.

Ease matrix gate: PASS on 5f2a2ee, `<repo>/handoff/ease-matrix-01`.

### Step 5, a real Figma scene, UI Card

Frames: 0,12,14,17,20,22,26,30,40,59. Glass Chip's fade runs frames 12 to 22.

- `aeb import figma test/fixtures/figma/mcp/ui-card --source mcp -o work/ui-card.aeir.json`: exit 0, degraded, 1 loss, 41 info, 14 comps, 65 layers.
- `aeb motion run test/motion/ui-card-entrance.js --scene work/ui-card.aeir.json -o work/ui-card-entrance.aeir.json`: exit 0, 51 info, GUIDE_SHOWN on 7 layers (Avatar, Icon Row, Tile Subtract, Heart, Star, Arc, Overlap), 1 isolation precomp (Avatar).
- `aeb build ae work/ui-card-entrance.aeir.json -o handoff/ui-card-01 --frames <list>`: exit 0, 1 info, build 01M6A3269BK71NTCHRFDH10MJD.
- `aeb ae run handoff/ui-card-01`: exit 0 after 14625 ms, script 10849 ms. Evidence ingest exit 0. run.json: 65 layers, 65 built, 0 failed, 0 skipped, 14 text, 0 substituted fonts, 2 presets, 0 preset failures, warnings only FONT_SYNC_FROZEN, no TEXT_ANIMATOR_FAILED, no EASE_SPEED_READBACK.
- `aeb ae run handoff/ui-card-01/aeb-export.jsx`: exit 0 after 13983 ms (`1269 ms until After Effects reached the script, 12714 ms running it`), `export: read 0.5 s, serialize 0.8 s, slowest layer ▽ Tile Overlap 52 ms`.
- `aeb motion verify handoff/ui-card-01`: exit 0, `ease round trip: pass (39 track(s), 202 key(s), 3332 comparisons (248 bit, 76 handle, 2072 readback, 936 exact), 10 skipped)`. failures 0, uncompared 0. Skips: 7 TEXT_DOCUMENT, 3 zero-delta dimensions.

**Keyed guides (GUIDE_SHOWN), read back from AE's own export:** the six `▽` guides that hold keys in UI Card (Icon Row, Tile Overlap, Arc, Star, Heart, Subtract) read `shy: false`, `enabled: false`, and the comp reads `hideShyLayers: true`. So they show in the timeline and draw nothing, as the code says. Avatar, the seventh, was promoted to a precomp. Pass.

**L-14, the fade and the blur.** AE's export of `» Glass Chip Background Blur bg blur` reads an adjustment source, parent `aeb:fig:6:11`, ADBE Opacity keys (0.4 s, 0) and (0.7333 s, 100), Gaussian Blur (Legacy) 16.48, repeat edge pixels 1. So the fade did reach the plate in AE, on the same frames as the chip (12 to 22).

Looked at (6x, AE left, preview right): frame 17, mid-fade and mid-slide: the chip, its stroke, its dot and its text are all at about half strength and match the preview. Frame 26, landed: full strength, chip sits at its design place, matches. Frame 12: nothing at all, no chip-shaped patch. **The fade looks right.**

What the blur does: nearly nothing on this scene, and that limits the finding. The backdrop under the chip is a smooth gradient, so a 16.48 blur has no detail to soften. Measured with the preview as a no-blur control (it has no adjustment layer, BACKEND_CANNOT_SHOW), AE minus preview in bands inside the chip less the same in bands just outside, in 8-bit levels, R, G, B: frame 12 (opacity 0) 0.06, 0.03, -0.01; 14 (20) 0.05, -0.07, -0.14; 17 (50) 0.08, 0.13, -0.37; 20 (80) 0.10, 0.34, -0.34; 22 to 59 (100) 0.38, 0.65, -0.08. G climbs with the fade and frames 22 to 59 hold steady, but the whole effect is under one level, near the rounding of the chip's fill. It shows no pop and no patch; it does not prove the blur scales with opacity. The live-cases row "Fade a primary with a background-blur plate" stays open: a plate over a high-contrast backdrop is what would settle it. If the plate had stayed at 100, this scene would look the same, so the committed UI Card script cannot show the bug L-14 fixed.

**`aeb verify work/ui-card-entrance.aeir.json --against ae handoff/ui-card-01/EVIDENCE -o work/ui-card-verify`** (run though the task did not ask for it): **exit 1, 7 of 10 frames fail**, 7 error, 5 loss, 9 warn, 36 info. Frames 0, 12, 14 pass. Window 4/28 on all but frame 30 (20/28) and frame 0 (0/28), failing layers 0 on all 10. No frame fails on pixels.

| Frame | Failing readings |
|---|---|
| 17 | `» Badge New Rotated 15 bg` span -0.05, -1.076 |
| 20 | Badge bg span -0.674, -1.076, edges 0 0 -1 -1 |
| 22 | Badge bg span -0.654, -1.39, edges 1 1 -1 -1 |
| 26 | Badge bg span -0.299, -1.302; text `Stat Label` (`fig:6:30`) 2 lines against 1 |
| 30 | Badge bg as 26; text `Stat Value` (`fig:6:29`) ink bbox 0 -1 0 8, 2 lines against 1 |
| 40, 59 | Badge bg as 26 |

Bundle `<repo>/handoff/ui-card-01`. Badge bg (`cl:3AN66RMXJJ1WSKCENTPAZ840RH`): the centroid stays within 0.05 px. Looked at 8x on frame 59 the pill sits in the same place and AE's edges and "NEW" are softer, which is what a CT-off precomp rotated 15 degrees does. A column through the bottom edge agrees to about 10 levels. The span gate has no quantization pixel and reads the faint tip of a rotated pill. Frame 59 is the design pose, so I expect the static import reads the same, but I did not run that. Not a repair regression as far as I can tell, and not proven otherwise. Text: `Stat Label` on 26 and `Stat Value` on 30 are mid-fade (opacity 24 to 34), read 1 line in AE and 2 in the preview, and pass on 40 and 59. On frame 30 the 6x crop shows the same glyphs in the same place in both; the bottom edge moving 8 px is `Stat Value`'s rect catching the top of `Following` under it, where preview ink crosses the threshold at that opacity and AE's thinner ink does not. A neighbour's ink again, the same family as the Spinner dot.

Looked at whole frame 17 and frame 59 side by side, nothing else stands out. Known preview-only difference: `Product Designer at Northwind` is all one style in the preview, two runs in AE (BACKEND_CANNOT_SHOW, in fidelity.md).

**L-15:** the committed script cannot reach it: `comp.duration('2s')` is 60 frames, the same as the import, so no COMP_NESTED_LENGTHENED fires. Run as a variant below.

**L-15 variant, my addition.** `<repo>/work/ui-card-3s.js` is the committed script with `duration('3s')`, nothing else. `aeb motion run`: exit 0, 52 info, `COMP_NESTED_LENGTHENED` "comp UI Card went from 60 to 90 frames, and 13 comp(s) it nests went with it". Every comp in the IR reads 90. `aeb build ae ... -o handoff/ui-card-3s-01 --frames 0,59,60,75,89`: exit 0. `aeb ae run handoff/ui-card-3s-01`: exit 0 after 16152 ms, 65 layers, 65 built, 0 failed. Evidence ingest exit 0. Frame 75 side by side with the preview: the whole card is there, all five tiles, stats, buttons, where P2-31's rule left Feature Grid's tiles blank from frame 60. AE frames against its own frame 59: 60 differs in 382 bytes, max 2 levels; 75 and 89 in 754 bytes, max 3 levels. AE frame 59 of this build against frame 59 of the 2 s build: 0 bytes differ. Pass. No export or `motion verify` was run on this variant.

### Where After Effects was left

`aeb ae run <scratchpad>/aestate/state.jsx` at 16:16: exit 0 after 3634 ms, wrote `state_dirty-false_items-23_file-ui-card-3s.aep.png`. A saved project of ours, not dirty, nothing running. `~/.aeb/` holds no `launch.lock`. No modal, no LAUNCH_NO_ANSWER, no LAUNCH_BUSY in any of the 10 launches. `wait_ae_free.sh` answered in 2 to 6 s each time.

### Canary result

| Check | Bundle | Command result | Verdict |
|---|---|---|---|
| Section 7, ease gate | `handoff/motion-example-01` | 19 tracks, 171 keys, 2943 comparisons, 0 failed, 0 uncompared, 1 skipped | pass |
| Section 7, frames | `handoff/motion-example-02` | `aeb verify --against ae` exit 1, 11 of 13 frames | 2 fail, one leaf, reading the ring's rim, not a build defect |
| Ease matrix, ease gate | `handoff/ease-matrix-01` | 389 tracks, 3500 keys, 47358 comparisons, 0 failed, 0 uncompared, 83 skipped | pass |
| Ease matrix, export time | same | 124.5 s, 122.0 s of script | slower than 75 s, cause open |
| UI Card, ease gate | `handoff/ui-card-01` | 39 tracks, 202 keys, 3332 comparisons, 0 failed, 0 uncompared, 10 skipped | pass |
| UI Card, frames | same | `aeb verify --against ae` exit 1, 3 of 10 frames | 7 fail on Badge bg span, 2 of them also on a faded text reading, 0 failing layers |
| L-14 fade | same | keys on the plate in AE; looks right | fade right, blur not proven by this scene |
| Guides not shy | same | shy false, enabled false in AE's export | pass |
| L-15 longer comp | `handoff/ui-card-3s-01` | frames 60, 75, 89 whole | pass |
| `count windows` check, 10 launches | | no LAUNCH_NO_ANSWER | pass |

None of the repairs broke anything the ease gate or a frame comparison at pixel level can see. Both `aeb verify` exits are 1 on this commit, so frames are not a clean pass. Not run: `aeb verify --backend browser` (no browser in a frozen copy without node_modules), an export of the 3 s variant, a static UI Card frame compare.

Small things seen on the way: `aeb evidence ingest` leaves no run.json on disk when the channel is folders, so "read run.json" needs `src/ae/rifx.ts` (summary.md carries most of it). `aeb ae run` on a bare script still prints `next: aeb evidence ingest <its folder>`. `aeb render` and `aeb verify` print `---- failed to open <0> as a font` on stderr on UI Card (exit 0).

## Live cases

Run from the repo after `npm run build`, on the tree with L-22 to L-27 (uncommitted on top of 5f2a2ee), AE 26.5x89 up since 15:39. Launches go through `node bin/aeb.js ae run`. Readings are appended as they are measured. State check before the first launch: `state_dirty-false_items-23_file-ui-card-3s.aep.png`, ours.

### The window pile, 80 saves with the display on (p32_save_windows)

Display on, `caffeinate` holding it. `handoff/p32-windows/ease-matrix.aep`, a 6.1 MB copy of `handoff/ease-matrix-04`, opened by run 1 and saved over itself by each of 80 scripts, one at a time, 17:47:31 to 17:48:41, load falling from 11.7 to 7.8. Window list: `CGWindowListCopyWindowInfo`, on-screen and all, by a compiled reader, no AppleEvent.

| After run | `count windows` ms | On screen | All | Mean wall per run ms |
|---:|---:|---|---|---:|
| 0 | | 1 main | 6 (main, 4 at 1920x38, one 500x500) | |
| 10 | 256 | 1 | 6 | 936 |
| 20 | 139 | 1 | 7 (one Save Project) | 717 |
| 30 | 135 | 1 | 6 | 711 |
| 40 | 128 | 1 | 7 | 705 |
| 50 | 140 | 2 (one Save Project) | 7 | 713 |
| 60 | 126 | 1 | 7 | 717 |
| 70 | 143 | 1 | 7 | 719 |
| 80 | 124 | 1 | 7 | 737 |

80 of 80 exit 0, 80 of 80 moved the file's mtime, no `LAUNCH_NO_ANSWER`, `wait_ae_free.sh` read 0 s every time. **The pile does not build with the display on.** The most AE ever held was the main window and one Save Project, and that one goes within a second. So the 63 to 68 windows of the morning were a symptom of the stalled event loop: AE closes these windows on its event loop, and nothing closed them while that loop took no events. `count windows` never reached a window count past 2 here, so "does AE keep answering past 70" has no reading with the display on: there is no count to find and no limit for a user to work around.

### The exit on this tree, first reading

- `handoff/motion-example-10`, six steps, 17:49: build 1167 ms, export 2761 ms (199 until AE reached the script, 2562 running it), load 6. `aeb motion verify`: exit 0, 19 tracks, 171 keys, 2957 comparisons (190 bit, 16 handle, 1976 readback, 775 exact), 1 skipped, 0 failures.
- `aeb verify work/live/motion-example.aeir.json --against ae handoff/motion-example-10/EVIDENCE`: exit 0 on `--backend skottie-native` and on `--backend canvaskit`, 13 of 13 frames (reports `work/live/me-verify-*`). Degraded, 1 loss, the Spinner collapse as before.
- `handoff/ease-matrix-10`, six steps, 17:49 to 17:51: build 8674 ms, export 69250 ms (154 wait, 69096 run; read 1.5 s, serialize 3.3 s), load 6 at the start and 58 by the end. `aeb motion verify`: exit 0, 450 tracks, 3967 keys, 53401 comparisons (7916 bit, 1176 handle, 24927 readback, 19382 exact), 89 skipped, 0 failures. So the 61 layers the matrix gained since the canary, among them `Selector Words` with Based On words through a build and the static opacity 0 of the selector rows, read right on AE.

### The matrix export's time, from the repo's handoff

Two exports of `handoff/ease-matrix-10` (427 layers), both from the repo, not `/private/tmp`:

| Run | Load during | Launch ms | Script ms | Read | Serialize | Windows sampled during |
|---|---|---:|---:|---|---|---|
| 1 | 6 rising to 58 | 69,250 | 69,096 | 1.5 s | 3.3 s | |
| 2 | 58 rising to 430 (iOS simulators of other sessions) | 141,345 | 140,355 | 3.7 s | 7.0 s | on screen 2 or 3, all 7 to 9, back to 1 and 6 at the end |

The bundle's place was not the canary's 122.0 s against 74.6 s: both of these are the repo's handoff. What I wrote here first, that load fits, was wrong. Later runs on the same AE, `handoff/ease-matrix-11`, the final runtime, the same 427 layers:

| Run | Load during | Script ms | Read | Serialize |
|---|---|---:|---|---|
| 3 | 52 falling to 14 | 269,433 | 3.5 s | 5.8 s |
| 4 | 15 | about 259,000 (wall 260,344) | 1.9 s | 4.0 s |
| 5 | 10 to 15 | 204,866 | 1.9 s | 3.7 s |

So the time is the channel, it spread from 69 to 269 s, and it does not follow the load: 69 s at load 6 and 205 s at load 10. Nor the age of AE on its own: this AE was two hours old at 69 s. `sample` on AE for 8 s during run 5 (`work/live/ae-export-sample.txt`), 4,097 main-thread samples, all inside the script: 1,592 in `ScriptingPlugin::running`, the engine pumping events, and of those 1,103 in `CPanoProjItem::Diddle_RenderFrame`, the Composition panel redrawing itself while the script runs, 685 of them in `DrawOffstageLayerExtents`. So AE's idle loop redraws an open comp's overlays through an export, about 27 percent of this sample. That is a cost the export cannot see from its own clock, and it depends on what the panel shows, which no run controlled. It does not explain a factor of 4 on its own. 1,000 folders outside an export took 2.2 to 6.2 s, add alone (`live/fold/rate*.jsx`), with a save at 0.6 s and no difference across `app.purge`. **Cause of the spread not established.** Next reading to take: the same export with the comp's panel closed by a person.

### A 29.97 fps comp, and what a key time is (p33_keytime)

`handoff/m2997-01`, the 79 layers of the 29.97 subset of `test/motion/ease-matrix.test.ts`, six steps: build 5740 ms, export 9797 ms, `aeb motion verify` exit 0, 83 tracks, 342 keys, 5424 comparisons (1444 bit, 348 handle, 1624 readback, 2008 exact), 14 skipped, 0 failures. Of the 342 exported key times, 341 equal f / 29.97 at 15 digits (`1.001001001001`, where float32 would print `1.00100100040436`) and 83 equal the float32, those on a dyadic time. The one left is the roving key.

So float32 is wrong for a key time, and p04's 4.17e-5 needed another reading. `aeb probe run p33_keytime` wrote keys at frame / fps on seven rates, then 1,000 keys in each doubling from 256 to 8192 s, on five rates, and off a frame at 30 fps. **The stored time is `round(fround(t) * S) / S`**: float32 first, then a tick of 1 / S, with S 30720 at 30 and 60 fps, 24576 at 24, 25600 at 25, 23976 at 29.97, 59.94 and 23.976. That model reproduces every bin of all 30 histograms in `probes/results/26.5-mac/p33_keytime.json` (fps by octave, every bin count equal). Below 512 s the float32 step is under half a tick, so a time on a frame reads back as f / fps within 6e-14, which is why p17 read doubles. Off a frame it snaps: 0.0123456789 reads 0.01233723958333, 379 / 30720.

| Key time | Worst error at 30 fps | At 29.97 |
|---|---:|---:|
| Below 512 s | 0 | 6e-14 |
| 512 to 1024 s | 3.3e-5 | 4.2e-5 |
| 1024 to 2048 s | 6.5e-5 | 4.2e-5 |
| 2048 to 4096 s | 1.3e-4 | 1.3e-4 |
| 4096 to 8192 s | 2.3e-4 | 2.5e-4 |
| 8192 s and past | 4.6e-4 | 5.0e-4 |

The `t` gate is 1e-4 s, so it holds to 2048 s (34 minutes) and would fail a key past that with nothing wrong. No document here goes there.

### Long bake, 2,000 keys on a joint Position

`handoff/longbake-01`, `stressDoc(1, 2000)`, load about 450. Build 12819 ms in all, `layers['aeb:fig:77:0'].ms` 2554, so 1.28 ms a key. Export 69258 ms (read 6.3 s, serialize 3.8 s, that layer 6096 ms). `aeb motion verify`: exit 0, 2 tracks, 2002 keys, 36022 comparisons (12000 bit, 12012 readback, 12010 exact), 0 skipped.

`aeb probe run p34_spatial_calls`, 2,000 keys on Position of a null, three rounds, load about 400: `setValuesAtTimes` 132 to 138 ms; a loop of `setSpatialTangentsAtKey` 232 to 256 (0.12 ms a key); `setSpatialContinuousAtKey` 130 to 141 (0.07); **`setSpatialAutoBezierAtKey` 1249 to 1366 (0.65)**; all three 1863 to 1921 (0.95); reading all five flags and tangents of every key 109 to 142 (0.012 a read). A new key reads spatial continuous true on 2000 of 2000, auto-Bezier false on 2000 of 2000, tangents zero on 2000 of 2000.

So the three calls are 1.9 s of the 2.55 s, and one of them is 2/3 of that. Dropping them blind is not safe: this reading is one machine, and AE's preference Default Spatial Interpolation to Linear may change what a new key gets (the note in `phase2-live-cases.md`). Reading first is safe and nearly free, so `AEB.writeKeys` now reads each and writes only what differs: the same state on any preference, and about 0.03 ms a key where 0.95 was spent on calls that changed nothing.

### What a selector draws (`handoff/textcases-01`)

`probes/ae-26.5-macos/scripts/gen_live_cases.ts textcases`: 14 rows of `HHHHHHHH` in Inter Regular at 64 px, no keys, one frame, read glyph by glyph. AE's frame holds a pixel's colour already matted on the comp's background with the alpha beside it, so its ink is `1 - RGB`, not RGB through the alpha: reading it the second way printed the square of every partial value, and cost a probe to find out (a clean text layer reads 127 at animator opacity 50). Peak ink per glyph:

| Row | After Effects | skottie-native, canvaskit | browser |
|---|---|---|---|
| Edge half: End 56.25, opacity 0 | 0 0 0 0 .502 1 1 1 | same | same |
| Opacity 50 under the same range | .502 x4, **.749**, 1 1 1 | same | .502 x4, **.624**, 1 1 1 |
| Round | **.557 .255 .090 .012** and mirrored | same | **.518 .220 .075 .008** |
| Smooth | **.976 .733 .267 .024** and mirrored | same | **.961 .690 .310 .039** |
| Ramp up | .937 .812 .686 .561 .439 .314 .188 .063 | same | same |
| Ramp down, Triangle | mirror of ramp up; .875 .624 .376 .125 mirrored | same | same |
| End 25, Offset 100 | 1 x8: nothing selected, no wrap | same | same |
| Start 75, End 25 | 1 1 0 0 0 0 1 1: swapped | same | same |
| Line break, `HH\rHH`, Start 60 | 1 1 / .400 0: the break takes no share | same | same |
| Tracking 20 on the last four of eight, glyph left edges | 25 72 120 167 **225 292 359 427** | same | 25 73 120 167 **235 302 369 437** |
| Tracking 20 on two of four | 25 **92 150 197** | same | 25 **93 140 187** |
| Position -20 with End 56.25, glyph tops | 1094 x4, 1104, 1114 x3 | same | 1093 x4, 1103, 1113 x3 |

**Skottie matches After Effects on all 14 rows to the printed digit.** lottie-web is the one that differs: opacity at partial strength, Round, Smooth, tracking on a partial range by 10 px after the first selected glyph. The first selected glyph taking half a step, and every glyph after the range keeping the whole of what the range added, are what AE draws. A line break takes no share of the range, so `text-range-lines` has nothing to correct. In passing: a plain text layer reads `collapse` true and refuses a write to it.

### The reveal, `set`, a rebase on a design frame

- `handoff/reveal-01`, `test/motion/text-reveal.js` on the section 7 scene, six steps: `aeb motion verify` exit 0, 3 tracks, 6 keys, 93 comparisons, 0 skipped. `aeb verify --against ae` skottie-native: exit 0, 6 of 6 frames (0, 5, 10, 15, 20, 30), window 0/28, 0 failing layers. Frames 5 to 20 crop beside the preview: the glyph the edge is inside fades the same way, `To` then a faint `d`. Text at 14 px reads heavier in AE than in the preview, ink sum 18797 against 12717 on `$12.00`, and the same holds on the same text with no animator (`handoff/motion-example-10` frame 59), so that is the rasterizer, not the selector.
- `handoff/set-01`, `text.position.set([0, 12])` and `text.scale.set([150, 150])` with an opacity key: verify exit 0, 95 comparisons (36 readback, the static rows), `aeb verify --against ae` exit 0, 4 of 4 frames. So the static write through `AEB.toAe` works on AE.
- `handoff/rebase-01`, the verbatim example plus `card.position.to([200, 1200], { at: 48, dur: 12, ease: ease.inCubic })`: verify exit 0, 173 keys, 3001 comparisons, 2 skipped; `aeb verify --against ae` exit 0, 6 of 6 frames (24, 40, 48, 49, 54, 59). Opened 24, 49, 54, 59: the items stay on their design rows while the card drops away behind them, and at 59 the card is gone and the four items stand where they stood at 24. L-23's picture is what AE draws.

### A plate fading over a hard edge (L-14)

`handoff/plate-01`: UI Card with a black block left of the chip's middle and a white block right of it, under the plate (`gen_live_cases.ts plateScene`), `sel('Glass Chip Background Blur').opacity.keys([[0, 0], [100, 100]])`, comp 4 s. Verify exit 0, 2 tracks, 4 keys, the plate's keys among them. On the chip's middle row, each frame against the mix of frame 0 and frame 100 at its opacity:

| Frame | Opacity | Mean difference from the mix, levels | Worst | Mean difference from frame 100 |
|---:|---:|---:|---:|---:|
| 20 | 0.2 | 0.87 | 13.6 | 49.45 |
| 50 | 0.5 | 1.36 | 22.0 | 30.24 |
| 80 | 0.8 | 0.88 | 13.4 | 11.96 |

The worst cells sit on the chip's text, whose own fade multiplies in. **AE fades an adjustment layer's result by its opacity**: the ramp across the edge grows with the plate, and a plate stuck at 100 would read as frame 100 on every row. L-14 stands, measured. One frame kept: `probes/results/26.5-mac/plate-fade-frame-50.png`.

### Scale above 100 on a promoted bundle

`handoff/scale-lifted-02` and `handoff/scale-vector-02`: the same `card.scale.keys([[0, [100, 100]], [30, [150, 150]]])`, the first with opacity keys too, so Card is promoted to a precomp (CT off, the lifted bundle of 10.8), the second left on the shape layers. Frame 30, kept as `probes/results/26.5-mac/scale150-lifted-frame-30.png` and `scale150-vector-frame-30.png`:

| Reading | Lifted | Vector |
|---|---:|---:|
| Largest step between neighbour pixels on the text | 151 | 229 |
| Sum of squared steps, text band | 6,688,144 | 14,825,246 |
| An item's edge, rows from 255 to 237 | 2 | 1 |

**It softens.** The precomp rasterizes at its comp's size and scales the pixels up; at 150 the text keeps 45 percent of the edge energy, and the crop shows the blur on the glyphs. Collapse Transformations cannot be on for a layer the planner isolated for opacity, so this is a design call: recorded in `docs/fidelity.md`, row `promoted-scale`, and the planner stands.

### UI Card, this tree

`handoff/ui-card-10`, six steps: build 7285 ms, export 11001 ms, `aeb motion verify` exit 0, 39 tracks, 202 keys, 3339 comparisons, 10 skipped. Frames 0, 12, 14, 17, 20, 22, 26, 30, 40, 59, `aeb verify --against ae`:

- `--backend canvaskit`: exit 0, 10 of 10.
- `--backend skottie-native`: **exit 1**, 9 of 10. Frame 12 fails: window 31 of 28, `Badge New Rotated 15` layer 31 px at ratio 0.043, text `Badge Label` colour 17 levels against 16, inkRatio 0.58. Opened: AE, skottie-native and canvaskit side by side at 8x, `probes/results/26.5-mac/ui-card-frame-12-badge-ae-skottie-canvaskit.png`. The badge sits in the same place and the same size on all three; the word NEW, about 5 px tall at this scale, is simply lighter on skottie-native, the same as `$12.00` is lighter in every preview than in AE. So nothing moved and no key is wrong: a text rasterizer's weight at 5 px. No gate moved, and whether this wants a ruling is left to Peter.

### Keys on a shifted and a stretched layer, and a 24 fps comp in a 30 fps comp

- `handoff/timing-01`: Fab with `startTime: 12` keyed at frames 18 and 42, Hero with `stretch: 50` keyed at frames 6 and 36. Six steps: verify exit 0, 3 tracks, 6 keys, 111 comparisons, 0 skipped. Exported: Fab startTime 0.4 s, keys 0.6 and 1.4 s (frames 18 and 42), Hero stretch 50, keys 0.2 and 1.2 s (frames 6 and 36). `aeb verify --against ae` exit 0, 8 of 8 frames. So `keyTime` reads composition time through a real bundle and `expected` agrees.
- `handoff/nested24-01`: the section 7 example with Spinner at 24 fps, 72 frames, the remap's values and the nested keys rescaled so the seconds stay. Verify exit 0, 171 keys, 2957 comparisons. Exported: Spinner 24 fps, remap keys (0 s, 0) and (2 s, 1). Against `handoff/motion-example-10` frame by frame on all 13 frames: no pixel off by more than 8, largest difference 5. So the time remap plays the same on a nested comp at another rate.

### Ligatures (p35_ligatures)

Roboto reads as a substitute from Adobe's font sync here (`isSubstitute` true, family Roboto), and Times is the installed control. Default shaping, frame `probes/results/26.5-mac/p35_ligatures.png`:

| String | Ink width px at 120 | Its ligature as a code point | Drawn |
|---|---:|---:|---|
| `fi` Roboto | 54.13 | 52.69 | two glyphs, the dot stands |
| `fi` Times | 68.44 | 57.66 | two glyphs |
| `->` Inter | 113.01 | arrow 86.67 | a hyphen and a greater-than |

`TextDocument.ligature` reads false on every default document. **After Effects forms no ligature and no contextual alternate by default, which is what every preview draws.** With `ligature = true` set on the document, `fi` becomes 52.69 and 57.66, the ligature's own ink, and `->` stays 113.01: that switch reaches `liga`, not Inter's `calt`. Nothing here sets it. Figma does form them, so a `fi` in Figma keeps a width AE and the preview do not.

### A separated Position with one static dimension (p36_separated)

X keyed, Y static on one null, Y a flat two-key track on another, 46 frames: worst difference 0 on both axes. Y keeps 0 keys, value 150, and `dimensionsSeparated` going off afterwards gives two joined keys, 100,150 and 300,150. **The flat track can be dropped.** It is not dropped: it costs two keys, the matrix proves the track as written, and nothing has asked for it.

### The long bake again, reading before writing

`handoff/longbake-02`, the same document on the runtime that reads a spatial flag before it writes it, load about 74: layer 1260 ms against 2554, so **0.63 ms a key against 1.28**, whole build 2551 ms against 4840. `aeb motion verify`: exit 0, the same 36022 comparisons (12000 bit, 12012 readback, 12010 exact), so AE holds the same keys. Export 55720 ms, of which read 6.1 s and serialize 2.7 s: the channel is the rest, as on the matrix.

### More than 100 chunks, the ramp

`stressDoc(n, 300)`: n layers of 300 LINEAR keys on Position, the section 7 scene under them. `handoff/stress20-01`, 11 chunks, 2.1 MB of script: build 2382 ms, 40.7 ms a dense layer (36 to 48), 0.14 ms a key, chunk 85.8 ms each. Export 79575 ms (read 1.9 s, serialize 4.1 s), 2,647,137 characters, 6 parts, 3.98 s a layer. `aeb motion verify`: exit 0, 21 tracks, 6002 keys, 108041 comparisons, 0 skipped. Load 6.

`handoff/stress60-01`, 31 chunks, 6.1 MB: build 5899 ms, 42.4 ms a dense layer (36 to 139), chunk 93.0 ms each. Export 344251 ms (read 3.6 s, serialize 11.3 s), 7,730,868 characters, 15 parts, **5.74 s a layer**. `aeb motion verify`: exit 0, 61 tracks, 18002 keys, 324081 comparisons, 0 skipped. Load 5 rising to 18.

| Layers | Chunks | Build per layer | Chunk | Export per layer | Export per KB | Median part |
|---:|---:|---:|---:|---:|---:|---:|
| 20 | 11 | 40.7 ms | 85.8 ms | 3.98 s | 30.1 ms | 14.9 s |
| 60 | 31 | 42.4 ms | 93.0 ms | 5.74 s | 44.5 ms | 20.3 s |

The build is flat, 1.04 times per layer for 3 times the layers. **The export is not: 1.44 times per layer, so by the case's own rule the ramp stopped here and `stress200` was built, 101 chunks, 20 MB, and never launched.** Each part saves the whole project, 2.49 MB a part at 20 layers and 4.60 at 60, which is a square term, and the parts themselves ran 15 to 45 s at 60 with no trend across them, so some of the 1.44 is the same spread the matrix showed. At 200 layers, 26 MB of text in about 50 parts, the same rate is over an hour, past `aeb ae run`'s 3600 s default. So what stands: 31 chunks load cleanly and the key count is no problem for a build. `AEB_DATA_100` across 101 chunks has still never loaded on AE.

Leaving a project dirty stops a bundle before it touches anything: my timing script left the matrix dirty, and `handoff/stress20-01`'s first launch exited 0 in 1335 ms with no evidence and `EVIDENCE_RUN_MISSING` at ingest. The refusal is right. It says so in a palette an unattended run does not open, so the launcher reads as a success.

### Where this stage left things

`npm run build`, then `npm run check`: exit 0, 1848 tests, 1847 pass, 0 fail, 1 skipped, lint 0 errors and 2 warnings. The three call goldens lost 12 calls between them, 6 of `setSpatialTangentsAtKey` and 6 of `setSpatialAutoBezierAtKey`, what L-29 stops sending, and nothing else moved in them. AE's state check after the last launch: `state_dirty-false_items-8_file-stress60.aep.png`, saved, ours, 1 window on screen, no `launch.lock`, no osascript running.

Not run: the slow start of `count windows`, which needs a person to start AE; the export palette, which needs a person to watch it; the 200-layer bundle, stopped by the ramp's rule; `aeb verify --backend browser` on these frames; any export with the comp panel closed.

## Exit

One run of one tree, 2026-10-31, from the repo, every launch through `node bin/aeb.js`. Fingerprint of the code tree (`src`, `runtime`, `dist`, `test`, `bin`, `scripts`, `probes/ae-26.5-macos/scripts`, `package.json`, `tsconfig.json`, `calibration.json`, sha-256 of the sorted file hashes): `9ae3550be8736a8d`. Written down step by step, so a line here was true when it was written.

### Exit step 1, build and check

`npm run build`: exit 0. `npm run check`: exit 0, tests 1848, pass 1847, fail 0, cancelled 0, skipped 1, todo 0, 301 s; lint 0 errors, 2 warnings; ES3 gate inside it. `npm run build` twice more, each exit 0: `cmp` of the sha-256 lists of the 33 files under `dist`, `runtime/dist` and `src/figma/extract.plugin.js` after each, exit 0, byte-identical. Node v25.9.0, git HEAD 5f2a2ee with 87 paths changed or new on top of it. Load 21 to 37.

State check before the first launch, 19:25: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0 after 569 ms, wrote `state_dirty-false_items-8_file-stress60.aep.png`: saved, ours. No `launch.lock`. Display held by the orchestrator's caffeinate (`pmset -g assertions`: PreventUserIdleDisplaySleep 1).

### Exit step 2, section 7 example, the six steps

Bundle `handoff/motion-example-20`, build 01M6AETDHTFNBJW8PFM3MN89BD, 19:25 to 19:26, load 19 to 21.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json` | 0 | 5 warn, 22 info. Warns: PARENT_REBASE_ANIMATED on Items 1 to 4 (L-10, L-23), ISOLATE_INTERLEAVED on Card. 5 tracks baked, 2 isolation precomps |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-20` | 0 | 4 info |
| `aeb ae run handoff/motion-example-20` | 0 | 3046 ms, script 2049 ms (`run.summary.ms`) |
| `aeb evidence ingest handoff/motion-example-20 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED, what `--preview none` asks), 2 info |
| `aeb ae run handoff/motion-example-20/aeb-export.jsx` | 0 | **6184 ms: 861 until AE reached the script, 5323 running it.** 1 part, 932,754 bytes |
| `aeb motion verify handoff/motion-example-20` | 0 | `ease round trip: pass (19 track(s), 171 key(s), 2957 comparisons (190 bit, 16 handle, 1976 readback, 775 exact), 1 skipped)` |

run.json (`EVIDENCE/run.decoded.json`): AE 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1. 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted fonts, 0 presets. `layers[*].failed` absent on all 23. `warnings` holds exactly one row, FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0: none to explain.

ease-check.json: tracks 19, keys 171, compared 2957, bit 190, handle 16, readback 1976, exact 775, failures 0, uncompared 0, pass true. The 1 skip: `/transform/rotation` key 0, field handle, "no handles: an authored ae key, the bit tier covers it", which is `hero.rotation` with `ease.ae`. Counted without `checkEases`: the snapshot holds 19 keyed tracks and 171 keys, and AE's export holds 19 keyed leaves and 171 keys, on 23 layers in 4 comps. So nothing keyed went uncounted: Menu path 2, Header opacity 2, Fab position 23 and opacity 2, Spinner time remap 2, Items 1 to 4 scale 30 each, Card position 2 and opacity 2, Dim opacity 2, Hero scale 2 and rotation 2, Spinner dot rotation 2, Card stroke width 2, Card title and Card price tracking 2 each, Card bg colour 2.

One oddity, in a diagnostic and in no gate: the export's own timing reads `read -0.6 s, serialize 1.8 s`, walkMs -554. Those two come from summing `new Date().getTime()` differences inside AE, so the clock AE's script sees stepped back during the walk; why, I did not find out. The matrix export below read 4.2 s and 5.8 s, both plausible. The launcher's 5323 ms comes from Node. No code was changed for it.

### Exit step 3, looking at it

Frames 0, 6, 12, 15, 18, 24, 30, 36, 42, 45, 48, 54, 59, across the 60-frame comp. `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-21 --frames <list>`: exit 0, same data chunks, `expected.export.json` and `aeb-export.jsx` as `-20` but for the build id, and a manifest that differs in `frames` and the two hashes that follow from the id (compared with `cmp` after masking the id). `aeb ae run handoff/motion-example-21`: exit 0 after 3140 ms. `aeb evidence ingest handoff/motion-example-21 --preview none`: exit 0, 13 frames. `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-21/EVIDENCE -o work/exit/me-verify`, no `--backend`: **exit 0, 13 of 13 pass**, degraded, 1 loss, 33 info. The default backend chose itself: `skottie-native (skottie (@napi-rs/canvas 1.0.13))`. The 1 loss is `IR_LOTTIE_UNSUPPORTED`, Spinner's collapse: a Lottie precomp always flattens. Preview frames for the eye: `aeb render work/motion-example.aeir.json -o work/exit/me-preview --frames <list>`, exit 0, same backend.

| Frame | Verdict | Global / window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Spinner dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 / 0 of 28 | 0 | 12 of 14 | 1 of 3 | Header bar 0.609, 0.123 (masked, alone 0, 0) | 0.001, -0.043; 0 0 0 0 | Header title 0.1, -0.05 |
| 6 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 1.74, 0.358 (masked) | 0, -0.027; 0 0 0 0 | Card price 0.1, -0.2 |
| 12 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 2.796, 0.524 (masked) | -0.08, -0.043; -2 0 0 0 | Card price 0.1, -0.15 |
| 15 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 2.698, 0.503 (masked) | -0.009, 0.023; 0 0 0 0 | Card title 0.1, 0.1 |
| 18 | pass | 3e-6 / 1 | 0 | 12 of 14 | 3 of 3 | Header bar 2.777, 0.516 (masked) | 0.008, 0.072; 0 0 0 0 | Card title 0.1, 0.1 |
| 24 | pass | 0 / 0 | 0 | 12 of 14 | 3 of 3 | Header bar 1.646, -0.108 (masked) | 0.019, -0.078; 0 -1 0 0 | Card title 0.1, 0.15 |
| 30 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | 0.002, 0; 0 0 0 0 | Card title 0.1, 0.15 |
| 36 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | -0.026, -0.081; 0 -1 0 0 | Card title 0.1, 0.15 |
| 42 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | -0.013, 0.073; 0 0 0 0 | Card title 0.1, 0.15 |
| 45 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | 0.006, 0.024; 0 0 0 0 | Card title 0.1, 0.15 |
| 48 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | 0.07, -0.037; 0 0 2 0 | Card title 0.1, 0.15 |
| 54 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | -0.001, -0.076; 0 0 0 0 | Card title 0.1, 0.15 |
| 59 | pass | 0 / 0 | 0 | 12 of 14 | 2 of 3 | Menu -0.106, -0.051 | -0.008, -0.077; 0 0 0 0 | Card title 0.1, 0.15 |

Text counts: on frame 0 Card title and Card price have no ink (opacity 0), and from frame 30 Header title has none (faded out), so those read "no ink in either image". The Spinner dot's edges of 2 on frames 12 and 48 are the ring's rim in the leaf's rect, read again without the agreed cells under L-26: they pass, and the centroid stays under 0.08 px on all 13.

Opened with the Read tool, AE left, preview right (`work/exit/sbs/`):

- **Frame 6:** Menu mid-morph, a broken shape on its way to the cross, the same in both. Hero tilted about 5 degrees. Card sliding in, text tracked wide (`T o d`, `$ 1 2`), Items at their different scales from the spring stagger, Item 1 widest. Same in both.
- **Frame 12:** Menu is the cross, the morph done. Dim at 60 percent. Items 2 and 3 past 100 in the spring's overshoot, Item 4 still small. Same in both, down to `0` of `$12.00` hanging past the card's right edge.
- **Frame 18:** Card landed, Items 3 and 4 overshooting, Items 1 and 2 under 100, Fab on its way up, text at low tracking, `Home` fading. Same in both.
- **Frames 12, 30, 48, Spinner at 8x** (`spin-all.png`, AE top row, preview bottom row): the dot upper right at about 34 degrees, then at the bottom, half a turn on frame 30, then upper left, the mirror of frame 12. That is `inOutSine` on the time remap: 0.0955 of a turn at frame 12, 0.5 at frame 30. AE honours a keyed remap with Collapse Transformations on, and the dot sits on the same pixels in both.
- **Frame 42, after the items land:** all four Items level at 320 wide, Card bg at its second colour, Today and $12.00 at tracking 0, Hero nearly square-on, Fab half faded at its target. Same in both. `$12.00` reads a little heavier in AE, the rasterizer difference recorded under "The reveal".
- **Frame 59:** everything landed, Fab gone, Hero at 100 and square, the dot just short of a full turn at the top. Same in both.

No frame shows anything the two disagree on but text weight.

### Exit step 4, the ease matrix

Bundle `handoff/ease-matrix-20`, build 01M6AF1HGB35XD1S16Q0XVN38K, 7 data chunks, 1.49 MB, in the background, one launch at a time, 19:29 to 19:33, load 14 to 26.

| Command | Exit | Reading |
|---|---:|---|
| `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-20` | 0 | 38 info |
| `aeb ae run handoff/ease-matrix-20` | 0 | 28007 ms, script 23897 ms (`run.summary.ms`) |
| `aeb evidence ingest handoff/ease-matrix-20 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED), 2 info |
| `aeb ae run handoff/ease-matrix-20/aeb-export.jsx` | 0 | **214700 ms: 413 until AE reached the script, 214287 running it.** `export: read 4.2 s, serialize 5.8 s, slowest layer 1D Rotation linear 322 ms`. 2,478,564 characters, 5 parts, 8.2 to 8.5 MB each |
| `aeb motion verify handoff/ease-matrix-20` | 0 | `ease round trip: pass (450 track(s), 3967 key(s), 53401 comparisons (7916 bit, 1176 handle, 24927 readback, 19382 exact), 89 skipped)` |

The export is on the same 69 to 269 s spread as the live-cases readings, and this is the sixth point on it, 214 s at load 14 to 23. No cause is claimed here.

run.json: 428 layers, 428 built, 0 failed, 0 skipped, 144 text, 0 substituted fonts. `warnings` holds only FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0. ease-check.json: failures 0, uncompared 0, pass true. Counted without `checkEases`: 450 keyed tracks and 3967 keys in the snapshot, 450 keyed leaves and 3967 keys in AE's export.

Skipped, all 89, each a reason contract section 4 lists: 57 authored `ae` keys with no handles (the bit tier covers them), 26 zero-delta dimensions, 2 TEXT_DOCUMENT, 2 roving no handle, 1 roving `t`, 1 roving eases.

`checkEases` on the live export one row at a time (`work/exit/rows.ts`, which runs the real function on a snapshot filtered to that row). The rows' compared counts add up to 53401, the whole.

| Row | Layers | Tracks | Keys | Compared | bit | handle | readback | exact | Failures | Skipped |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1D Rotation | 37 | 37 | 305 | 3296 | 216 | 100 | 1614 | 1366 | 0 | 2 |
| 1D Opacity | 37 | 37 | 305 | 3296 | 216 | 100 | 1614 | 1366 | 0 | 2 |
| 2D Rect Size | 20 | 20 | 155 | 2343 | 224 | 96 | 1326 | 697 | 0 | 2 |
| Spatial Position | 20 | 23 | 161 | 2954 | 1030 | 60 | 830 | 1034 | 0 | 2 |
| Spatial Anchor | 20 | 20 | 242 | 4457 | 1540 | 36 | 1364 | 1517 | 0 | 2 |
| Spatial Group Position | 20 | 20 | 242 | 3973 | 1056 | 36 | 1364 | 1517 | 0 | 2 |
| Separated Position | 20 | 40 | 310 | 3350 | 224 | 96 | 1636 | 1394 | 0 | 4 |
| Scale | 20 | 20 | 155 | 2963 | 336 | 96 | 1834 | 697 | 0 | 14 |
| COLOR Fill | 20 | 20 | 242 | 2521 | 88 | 36 | 1364 | 1033 | 0 | 2 |
| SHAPE Path | 19 | 19 | 212 | 2220 | 88 | 36 | 1184 | 912 | 0 | 2 |
| Time Remap | 20 | 20 | 155 | 1675 | 112 | 48 | 818 | 697 | 0 | 2 |
| Effect Shadow Opacity | 20 | 20 | 155 | 1675 | 112 | 48 | 818 | 697 | 0 | 2 |
| Animator Tracking | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| Animator Position | 20 | 20 | 242 | 4597 | 1540 | 36 | 1504 | 1517 | 0 | 2 |
| Animator Scale | 20 | 20 | 155 | 3103 | 336 | 96 | 1974 | 697 | 0 | 14 |
| Animator Fill | 20 | 20 | 242 | 2661 | 88 | 36 | 1504 | 1033 | 0 | 2 |
| Selector Start | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| Selector End | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| Selector Offset | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| TEXT_DOCUMENT | 1 | 1 | 2 | 11 | 0 | 0 | 4 | 7 | 0 | 2 |
| Roving | 1 | 1 | 3 | 56 | 26 | 0 | 6 | 24 | 0 | 4 |
| Hold both sides | 1 | 1 | 3 | 32 | 0 | 0 | 18 | 14 | 0 | 0 |
| Hold one side, BEZIER in | 1 | 1 | 3 | 40 | 6 | 4 | 12 | 18 | 0 | 0 |
| Hold one side, BEZIER out | 1 | 1 | 3 | 40 | 6 | 4 | 12 | 18 | 0 | 0 |
| LINEAR in BEZIER out | 1 | 1 | 3 | 39 | 8 | 4 | 10 | 17 | 0 | 0 |
| Asymmetric flags | 1 | 1 | 3 | 61 | 30 | 0 | 6 | 25 | 0 | 2 |
| Zero-delta dimension | 1 | 1 | 2 | 45 | 24 | 4 | 4 | 13 | 0 | 2 |
| Morph | 1 | 1 | 2 | 29 | 8 | 4 | 4 | 13 | 0 | 0 |
| Selector Percent Start | 1 | 1 | 2 | 36 | 8 | 4 | 11 | 13 | 0 | 0 |
| Selector Index Start | 1 | 1 | 2 | 32 | 8 | 4 | 7 | 13 | 0 | 0 |
| Selector Words | 1 | 1 | 2 | 28 | 0 | 0 | 19 | 9 | 0 | 0 |
| Baked spring | 1 | 1 | 23 | 415 | 138 | 0 | 138 | 139 | 0 | 0 |
| Smooth bake | 1 | 1 | 16 | 193 | 0 | 0 | 96 | 97 | 0 | 15 |

`Nested null` is the 34th, a layer of the nested comp that holds no key: it is there so the matrix reaches a second comp. Spatial Position has 23 tracks for 20 layers because its Back cells separate (route S).

The p16 letters, read from AE's own numbers in the export, speed / influence, keys counted from 1 in this table:

| p16 | Row read | What AE holds | Verdict |
|---|---|---|---|
| a, number channel | every bit row | `19.999999999999993`, `30.000000000000004`, `16.666666666666668` arrive whole | pass, 7916 bit rows equal |
| b, stored precision | `1D Rotation ae`, `Scale ae` | Rotation 7.25/33.33 and 12.5/75 as written. Scale reads 7.249999999999999, the percent trip of 7.25 (L-1) | pass |
| c, one-sided hold | `Hold one side, BEZIER in`, `Hold one side, BEZIER out` | Key 2 in BEZIER 19.999999999999993/30.000000000000004, out HOLD 0/16.666666666999998; the other way round, key 2 in HOLD, out BEZIER 20/30. The ease stays, the HOLD side reads 0 | pass |
| c, the rule of 6.5 step 6 | `LINEAR in BEZIER out` | Key 2 reads BEZIER both sides, in 60/16.667, the segment's straight speed, out 20/30; key 1 out LINEAR 60 | pass |
| d, speeds | `Scale back inOutBack`, `2D Rect Size back inOutBack`, `Time Remap back inOutBack`, `Animator Scale back inOutBack`, `Selector Start back inOutBack`, `COLOR Fill back inBack`, `SHAPE Path back inBack` | Negative speeds stored: Scale -44.11764705882353, -26.47058823529412, 0; Rect Size -35.29411764705882, -26.470588235294116; remap -0.8823529411764706. COLOR and SHAPE Back are baked: both `back inBack` cells read 31 LINEAR keys (L-3) | pass, 0 EASE_SPEED_READBACK |
| e, comp end | not a matrix row; the matrix's 20 `Time Remap` cells and section 7's Spinner | The row's 155 keys are the build's and no default key is left (L-7). Spinner in `handoff/motion-example-20`: (0 s, 0) and (2 s, 1), the comp's end | pass |
| f, text animators | the four Animator rows, 80 layers | Tracking -825.8823529411766/34 (a negative speed on a descending track); Position 81.96721311475409/61 with zero tangents; Scale 3 eases 65.57377049180327, 32.78688524590164, 0; Fill Color 197.18567120282245/61 | pass, 0 TEXT_ANIMATOR_FAILED |
| g, flags after an ease | `Asymmetric flags`, `Smooth bake` | Flags: temporal and spatial continuous true on all 3 keys, and the unequal speeds stay, key 2 in 10/40, out 20/60. Smooth: 16 keys, tc and auto-Bezier on each, in and out speeds equal on a middle key, 617.8127574920654 both ways. AE's own number, compared at readback under L-4; 15 handle compares skipped by rule | pass |
| h, roving | `Roving` | Key 2 re-timed from 2 s to 0.49772135416667 s, equal to `run.json` `rovingTimes`. That is tick 15290 of 30720 (L-28). The neighbours keep what was written: key 1 out 300/100, key 3 in 0/50. The fake's `retimeRovingRun` on these numbers gives 0.49772 by hand, so it needs no change | pass |
| i, channel size | the whole export | 2,478,564 characters, 5 parts, read back whole | pass |
| j, arity | `2D Rect Size`, `Spatial Group Position` | Rect Size 2 eases per side; group Position 1 ease, tangents of 2 elements | pass |
| l, text keys | `TEXT_DOCUMENT` | `One` then `Two`, HOLD both sides, eases empty | pass |
| n, effect keys | `Effect Shadow Opacity` | 76.5 to 178.5 (0.3 and 0.7 x 255), speed 167.21311475409834/61, scaled and stored | pass |
| o, marker | `Baked spring` | Marker at 0.4 s reading `spring k=220 c=18 m=1 v=0 settle=34`, 23 LINEAR keys, `baked` and `authored` kept in the snapshot. The matrix has no stretched layer, so the stretch half stays with `handoff/timing-01` | pass |

**No matrix row exists for p16 k (dashes) or m (gradient keys)**: `grep` finds no dash in the fixture and no gradient in the generator. They rest on p16 alone. Nothing here tests them on a real build.

The text range rows:

| Row | Layers | What AE holds | Verdict |
|---|---|---|---|
| `Selector Start` | 20 | Start keyed, End 100, Offset 0, opacity static 0 | pass, 1815 comparisons |
| `Selector End` | 20 | End keyed 70 to 30, `cubic inSine` reads -65.57377049180327/61; Start 0, Offset 0 | pass, 1815 |
| `Selector Offset` | 20 | Offset keyed -40 to 40, `back outBack` reads 367.05882352941177/34; Start 0, End 100 | pass, 1815 |
| `Selector Percent Start` | 1 | Keyed 0 to 100, 33.333333333333336/30, Units 1 | pass, 36 |
| `Selector Index Start` | 1 | The Index triple: keyed 0 to 2, 0.6666666666666667/30, Units 2, Index End 2 | pass, 32 |
| `Selector Words` | 1 | LINEAR, Percent Start keyed 0 to 100. End 80, Based On 3 and opacity 0 are off the defaults, Mode 1 and Shape 1 are on them, all read through the `static` rows | pass, 28 |

No row failed, so no root cause to chase and no code change.

### Exit step 5, can the gate fail on live evidence

`work/exit/mutate.ts`, adapted from the scratchpad's `mutate-live.ts`. It reads the live export of the bundle through the channel, confirms the clean pass, moves a number, and asks `checkEases`. Instead of 60 sampled numbers it moves **every** BEZIER speed and influence by one ulp, both ways, each checked on its own layer; 60 of those on the whole document confirm that shortcut, 0 disagreements on either bundle. Full output: `work/exit/mutate-ease-matrix-20.txt`, `work/exit/mutate-motion-example-20.txt`. Exit 0 on both.

**One ulp, both ways, on every BEZIER number:**

| Bundle | Numbers | Tries | Caught | Passed by rule |
|---|---:|---:|---:|---|
| `handoff/motion-example-20` | 40 | 80 | 80 | none |
| `handoff/ease-matrix-20` | 3,044 | 6,088 | 5,913 | 175, 0 unexplained: 128 auto-Bezier (`Smooth bake`, L-4), 39 percent trip (L-1, L-20), 8 roving (6.5 step 8) |

Keys below count from 0, as `ease-check.json` does. The whole-document sample of 60 on the matrix reads 58 caught and 2 passed, the same count as the earlier run: `Smooth bake` key 9 speed 1.1690139770507812 (auto-Bezier) and `Scale ae` key 1 speed 7.249999999999999, which moved up one ulp lands on 7.25, the written number.

**The two speeds from the earlier matrix.** 68.35249900817871 is `Smooth bake extra`, Rotation, key 5 of 16, and -3.4703636169433594 is the same row, key 12 of 16, both sides. Both keys are `temporalAutoBezier: true`, and AE's number differs from the one the build wrote (`expected` 68.35249794603351 and -3.4703557282311692), so AE derived them, and a one-ulp move sits inside the readback tier as L-4 says. **Speeds AE derives on auto-Bezier keys, as predicted. Not a hole.**

**The percent trip, read from this run.** The 39 passes are one ulp and only ever one way per number: `eqAeNumber` accepts `x` and `x * 0.01 * 100`, so a number whose trip differs from it has one extra value it can land on. This is the cost L-20 states, and it is why L-20 keeps the term. They spread over 29 cells. It is a real looseness of one ulp at one point, in the range of the bit tier, on every speed and influence, and it is a recorded ruling; I did not change it.

**The other tiers, on every key of both bundles** (a move past the tier's tolerance, each on its own layer). 23,852 tries on the matrix and 904 on section 7, 24,756 in all, nothing passed:

| Field moved, every key | Tries, matrix | Passed | Tries, section 7 | Passed |
|---|---:|---:|---:|---:|
| `interpIn` and `interpOut` flipped | 7,934 | 0 | 342 | 0 |
| `t` + 2e-4 s (roving key excluded) | 3,966 | 0 | 171 | 0 |
| `v` past readback | 3,751 | 0 | 169 | 0 |
| Path vertex + 0.01 | 214 | 0 | 2 | 0 |
| Text document changed | 2 | 0 | | |
| Tangent + one float32 ulp | 4,940 | 0 | 150 | 0 |
| `temporalContinuous` flipped | 618 | 0 | 10 | 0 |
| `temporalAutoBezier` flipped | 618 | 0 | 10 | 0 |
| `spatialContinuous` flipped | 904 | 0 | 25 | 0 |
| `spatialAutoBezier` flipped | 904 | 0 | 25 | 0 |
| `roving` flipped | 1 | 0 | | |

**The two the task named, and the edges either side of each tolerance:**

| Change | Result | Tier that failed |
|---|---|---|
| **1e-6 on a handle-tier number:** influence 65 on `1D Rotation cubic inOutCubic`, key 0 out | caught | bit, `influenceOut`. The bit tier sees it first; the handle tier alone would not at 1e-3 |
| 1e-6 on speed 0, same key | caught | bit, `speedOut` |
| 0.06 on `v` 70 of `1D Opacity cubic outQuint`: inside readback, 0.07 | **caught** | **handle only**, `handleOut.y`: y of a handle at 1 moves 0.0015. So the handle tier does work the bit and readback tiers do not |
| 0.02 on the same `v`: y moves 0.0005 | passed, inside both | |
| 1e-6 on a `v`, inside both | passed, inside both | |
| 0.5 on the same `v` | caught | readback, `v` |
| 9e-5 s on `t`, inside 1e-4 | passed | |
| 1.1e-4 s on `t` | caught | readback, `t` |
| **One unit on an exact field:** one key fewer, one key more | caught | exact, `keys` |
| One ease entry more | caught | exact, `easeOut.length` |
| BEZIER to LINEAR out, BEZIER to HOLD in | caught | exact, `interpOut`, `interpIn` |
| HOLD to BEZIER on a key with `hold: true` | caught | exact, `interpOut` and `hold` |
| One double ulp on a tangent of 40 | passed, L-2 compares float32 | |
| One float32 ulp on it | caught | bit, `tanOut` |
| 0.03 on a LINEAR speed of 40: inside 1e-3 x 40 | passed | |
| 0.05 on it | caught | readback, `speedOut` |

The gate fails where the contract says it fails, on live evidence, and what it lets through has a rule and a number behind it. No hole found, nothing fixed here.

### Exit step 6, the run in one place

| Item | Value |
|---|---|
| After Effects | 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1 (`run.app`, `run.decoded.json`) |
| Node | v25.9.0 |
| Git | HEAD 5f2a2ee30abd074f0a9b0949d1976766b3695c16, **with uncommitted changes**: 87 paths changed or new on top of it, this stage's code and the live stage's. Fingerprint of the code tree `9ae3550be8736a8d`, the same before the first launch, after the matrix and after the mutations |
| Handoff folders | `handoff/motion-example-20` (the gate), `handoff/motion-example-21` (the 13 frames), `handoff/ease-matrix-20` |
| Fixes made in this stage | **None.** No row failed, no gate moved, no ruling added. The only files edited are this one, `docs/ARCHITECTURE.md` section 13 and `docs/dev-notes/phase2-requests-live.md` |

| Bundle | Layers built / failed | Tracks | Keys | Compared | bit | handle | readback | exact | Skipped | Failures | Uncompared | Export, launcher | Export, script |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `motion-example-20` | 23 / 0 | 19 | 171 | 2,957 | 190 | 16 | 1,976 | 775 | 1 | 0 | 0 | 6.2 s | 5.3 s |
| `ease-matrix-20` | 428 / 0 | 450 | 3,967 | 53,401 | 7,916 | 1,176 | 24,927 | 19,382 | 89 | 0 | 0 | 214.7 s | 214.3 s |

Exit status of each command, as printed:

| Command | Exit |
|---|---:|
| `npm run build` (first, third, fourth) | 0, 0, 0 |
| `npm run check` | 0 |
| `cmp` of the last two builds' hashes | 0 |
| `aeb motion run test/motion/example.ts ...` | 0 |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-20` | 0 |
| `aeb ae run handoff/motion-example-20` | 0 |
| `aeb evidence ingest handoff/motion-example-20 --preview none` | 0 |
| `aeb ae run handoff/motion-example-20/aeb-export.jsx` | 0 |
| `aeb motion verify handoff/motion-example-20` | **0** |
| `aeb build ae ... -o handoff/motion-example-21 --frames <13>` | 0 |
| `aeb ae run handoff/motion-example-21` | 0 |
| `aeb evidence ingest handoff/motion-example-21 --preview none` | 0 |
| `aeb render work/motion-example.aeir.json -o work/exit/me-preview --frames <13>` | 0, degraded, the Spinner collapse |
| `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-21/EVIDENCE -o work/exit/me-verify` | **0**, degraded, the same loss |
| `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-20` | 0 |
| `aeb ae run handoff/ease-matrix-20` | 0 |
| `aeb evidence ingest handoff/ease-matrix-20 --preview none` | 0 |
| `aeb ae run handoff/ease-matrix-20/aeb-export.jsx` | 0 |
| `aeb motion verify handoff/ease-matrix-20` | **0** |
| `work/exit/mutate.ts` on both bundles | 0, 0 |

One command was mistyped and is not part of the run: `aeb verify` with `--frames`, which it does not take, exit 2 `CLI_USAGE`, before anything was read; run again without the flag.

Launches: 5 of bundles, one at a time, each through `aeb ae run`, plus the state checks. No modal, no LAUNCH_NO_ANSWER, no LAUNCH_BUSY. `wait_ae_free.sh` read 0 or 1 s each time.

Not run in this stage: `--backend canvaskit` and `--backend browser` on these frames; UI Card, which is no part of the exit, and still carries its one failing frame on skottie-native from `handoff/ui-card-10`; a `motion verify` of `-21`, which holds the same data chunks as `-20`; Windows; Node 22; AE 25.1, 24.6, 24.0. Matrix frames were written and not compared with anything: the matrix's gate is the keys.

### Exit step 8, last build and check

`npm run build`: exit 0, and `cmp` of the 33 output files' hashes against the tree the run used: exit 0, nothing moved. `npm run check`: exit 0, tests 1848, pass 1847, fail 0, cancelled 0, skipped 1, todo 0, 281 s; lint 0 errors, 2 warnings. Code fingerprint after it: `9ae3550be8736a8d`, the one this run started on. git HEAD 5f2a2ee, 87 paths changed or new. No `report.json` left under `src` or `test/fixtures`.

Where After Effects was left, 19:40: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0 after 637 ms, wrote `state_dirty-false_items-130_file-ease-matrix.aep.png`: saved, ours, not dirty. No `osascript` running, no `~/.aeb/launch.lock`. That check ran while the last `npm run build` was in the background, which rewrites `dist/aeb.cjs`, the file the launcher runs from; it ran clean, and it was a mistake of order, not a part of the evidence.

### Exit result

**The Phase 2 exit passes on this tree.** Every step ran on one tree, nothing was fixed, no tolerance moved, no ruling was added.

| Step | Result |
|---|---|
| 1, build, check, rebuild | exit 0; 1848 tests, 1847 pass, 0 fail, 1 skipped; byte-identical |
| 2, section 7, six steps | every command exit 0; 19 tracks, 171 keys, 2,957 comparisons, 0 failures; 0 failed layers; export 6.2 s |
| 3, frames against AE | exit 0, 13 of 13 on skottie-native; frames read, Spinner remap and landed items included |
| 4, ease matrix | every command exit 0; 450 tracks, 3,967 keys, 53,401 comparisons, 0 failures; every row alone 0 failures; export 214.7 s |
| 5, the gate can fail | 5,913 of 6,088 one-ulp moves caught on the matrix, 175 passes all by rule; 80 of 80 on section 7; 24,756 of 24,756 past-tolerance moves caught; the two speeds are `Smooth bake`, auto-Bezier, L-4 |
| 7, section 13 | Status written |
| 8, last build and check | exit 0, 1848 tests, 1847 pass, 0 fail, 1 skipped |

## Closing run

The stage after the last repair, 2026-10-31, from the repo, every launch through `node bin/aeb.js`, one at a time. Written step by step, so a line here was true when it was written. Base: e9720bb with uncommitted changes.

State check before the first launch, 22:07: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0 after 481 ms, wrote `state_dirty-false_items-130_file-ease-matrix.aep.png`: saved, ours. No `launch.lock`, no osascript running. Load 12 to 32.

### Closing step 1, the cases repair left

Each case its own bundle, a script in `work/lc/`, every launch alone. `aeb verify --against ae`, default backend, skottie-native.

| Bundle | Case | Commands | Reading |
|---|---|---|---|
| `handoff/lc-remap-01` | Remap value on the end, past the end, a stretched precomp under a remap | `motion run` 0, `validate` 0, `build ae` 0, `ae run` 0, `evidence ingest` **1** | **Found: 39 of 40 layers.** `layer "Tile Cloud backup" failed at timeRemap: ... Unable to call "setValuesAtTimes" because of parameter 2. Value 4 out of range 0 to 2.` |
| `handoff/lc-remap-02` | A value below 0 | `motion run` 0, `build ae` 0, `ae run` 0, `evidence ingest` **1** | `Value -0.33 out of range 0 to 2.` |
| `handoff/lc-remap-03` | The same after the fix, the past-the-end key lowered to 59 | `motion run` 0, `build ae` 0, `ae run` 0, `evidence ingest` 0, `verify` 0 | 9 of 9 frames. `Clear insights` draws frame 58 at frame 29 and nothing from frame 30 on, in both images |
| `handoff/lc-rig-stencil-01` | A rig above a stencil, children below | all 0, `verify` **1** | 9 of 10 frames. Frame 66, rig on y 267.5, window 29 of 28 |
| `handoff/lc-rig-exit-01` | An exit keyed on a rig before `parentTo` | all 0, `verify` **1** | 8 of 10 frames. Frames 70 and 76 read centroid 0.56 and 0.525 px on one tile's stroke and bg. Design on 0 to 60, gone by 84, read on the frames |
| `handoff/lc-rig-group-01` | A group on a keyed rig, then faded | all 0, `verify` **1** | 7 of 10 frames. All text passes. Frame 12, 0.751 px, is the chain; 36 and 44 are not, next row |
| `handoff/lc-fade-ctl-01` | Control: the same fade, no rig | all 0, `verify` **1** | Frames 36 and 44 fail with the same -0.142, 1.47 and 4.166, 2.366 px, on the same two plates. Not the chain |
| `handoff/lc-empty-text-01` | A selector on an empty text | all 0, `ae run` of `aeb-export.jsx` 0, 2467 ms, `motion verify` 0 | 22 of 22 layers, frames 0, 15, 30 pass, 2 tracks, 4 keys, 49 comparisons, 0 skipped. `export: read 0.1 s, serialize 0.2 s`: `walkMs` read sensibly from `$.hiresTimer` |

**Fix, root cause.** `checkRemapEnd` treated a remap past the nested comp's end as a blank and warned, because Skottie draws a blank there, and After Effects has a range on that property that no row of `matchnames.json` carries. So the only signal was a warn, and the layer failed at the run. L-37: `IR_VALUE_RANGE` at lint in `src/ir/lint.ts`, `rangeOf` in `src/motion/compile.ts` gives a remap 0 to the nested comp's length so a bake clamps, and the fake refuses (`test/fake-ae/model/props.ts`). `aeb motion run` on the first script now exits 1 with `IR_VALUE_RANGE at /comps/0/layers/2/timeRemap/keys/1 ... holds frame 120 of comp Tile Cloud backup, outside the 0 to 60`. Tests: `test/motion/nested-length.test.ts` 3 new or changed, `test/fake-ae/timing.test.ts` 1 new; 16 of 16 pass in those two files. The two rows of `nested-length.test.ts` that pinned a warn past the end were the old assumption, and they moved with the measurement.

The frames that fail in the rig bundles are in `phase2-live-cases.md`: a collapsed-off precomp at a fractional position, and a faint plate fading. No gate moved. None of them is part of the exit.

Still open in that file, each needing a person: `count windows` on a slow start, and the export palette watched by hand.

### Closing step 2, the two refusals on the real engine

Run on `lc-remap.aep` and an empty project, both of this stage. Each state read with the state check, each script gated on the project's name.

| Step | Command | Exit | Reading |
|---|---|---:|---|
| Before | state check | 0 | `state_dirty-false_items-19_file-lc-remap.aep.png` |
| No comps current | `aeb ae run work/lc/newproj.jsx` (saves, `app.newProject`) | 0 | 469 ms, empty project |
| **Exporter, nothing to export** | `aeb ae run handoff/lc-remap-03/aeb-export.jsx` | **1** | 404 ms. `RUN_NO_EVIDENCE`, no `next:` line. `EVIDENCE/stopped-1793510251824-at-roots-NO_COMP-select-the-comp-to-export-or-open-it-in-the-viewer-and-run-the-exporter-again.txt`, 0 bytes, and the message quotes that reason |
| An unsaved change on a project of ours | `aeb ae run work/lc/dirty.jsx` | 0 | state check: `state_dirty-true_items-20_file-lc-remap.aep.png` |
| **Build on a dirty project** | `aeb ae run handoff/lc-remap-03` | **1** | 1849 ms. `RUN_NO_EVIDENCE`. `EVIDENCE/stopped-1793510287412-PROJECT_NOT_SAVED-the-open-project-has-unsaved-changes-save-or-close-it-and-run-the-script-again-nothing-was-changed-.txt`. State check after it reads the same `dirty-true`, 20 items, and `run-01.aep` kept its 22:15 time, so "nothing was changed" is true |
| Dropped | `aeb ae run work/lc/drop.jsx` (`close(DO_NOT_SAVE_CHANGES)`, as a bundle does) | 0 | Empty project; the state check writes nothing on a project with no comp |
| A project with another build's comps | `aeb ae run work/lc/foreign.jsx`, then `aeb ae run handoff/lc-remap-03/aeb-export.jsx` | 0, **0** | State `state_dirty-false_items-21_file-lc-rig-exit.aep.png`. The active comp is exported, 7727 ms, so there is evidence and no `RUN_NO_EVIDENCE`. `aeb motion verify handoff/lc-remap-03`: **exit 1**, `the export came from build 01M6AR9TVQC2BQH9PDRXABS70K, the snapshot is build 01M6ARGZWBECMFX6J8H23WS317`. Caught one step later than the row said, so `docs/report-codes.md` now says which case is which |

No modal, no window: `EVIDENCE/.unattended` holds both. `timing.walkMs` was positive on every export this stage, read 0.1 and 0.8 s, from `$.hiresTimer`.

### Closing step 3, 101 chunks on After Effects

`stressDoc(200, 300)` through `compileKeys` on this tree, `work/lc/stress.ts`. `aeb build ae work/lc/stress200.aeir.json -o handoff/stress200-02`: exit 0, 202 info, 101 chunks, 20,637,547 bytes, the same count and size as `handoff/stress200-01`. Build only, no export, as the orchestrator ruled. In the background, alone.

| Reading | Value |
|---|---|
| `aeb ae run handoff/stress200-02` | **exit 0 after 137338 ms** |
| `aeb evidence ingest handoff/stress200-02 --preview none` | exit 0, 1 warn (`EVIDENCE_COMPARE_SKIPPED`), 2 info |
| `run.decoded.json` `summary` | 221 layers, **221 built, 0 failed**, 0 skipped, 3 text, 0 substituted fonts, 132451 ms |
| Chunks | **101 of 101 listed with their hash, `stress200.data.100.jsx` 1229.8 ms, sha8 `ab546f1d`**. So `AEB_DATA_100` loaded by name and `AEB.CHUNK_VAR_RE`'s `\d{2,}` holds on the real engine. Sum 48,398 ms |
| Dense layers | 200, 0 failed, 77,636 ms, **388.2 ms a layer** (219 to 1991), quarters 383.2, 416.9, 392.4, 360.3 |
| Warnings | Only `FONT_SYNC_FROZEN` |
| Frames | 0 and 329, written |
| After it | `wait_ae_free.sh` 4 s; state check `state_dirty-false_items-8_file-stress200.aep.png`, saved, ours |

**This did not run in the 10 to 20 s the ramp predicted.** 388 ms a layer against 40.7 and 42.4, and 97 to 530 ms a chunk against 86 to 109. Both are about 9 and 4 times higher from the first layer and the first chunk, and the quarters are flat, so nothing grows with the layer count inside this run. The load was 43 to 50 at the launch and 381 two minutes later, where the ramp ran at 5 to 18. That points at the machine and it is not proof: one run cannot separate load from size, and only a second run on a quiet machine can. The last chunk read 1229.8 ms on its own, 2.3 times its neighbours; one reading. What stands: 101 chunks load and 200 dense layers build on 26.5, none failed, no hang, no modal, and 20.6 MB of data is still under what froze AE in Phase 0.

### Closing step 4, build and check

`work/lc/s4.sh`. `npm run build`: exit 0. `npm run check`: exit 0, tests 1906, pass 1905, fail 0, cancelled 0, skipped 1, todo 0; typecheck exit 0, lint 0 errors, 2 warnings, ES3 gate 38 files, 0 problems. `npm run build` twice more, exit 0 each; `cmp` of the sha-256 lists of the 33 files under `dist`, `runtime/dist` and `src/figma/extract.plugin.js` after the last two: exit 0, byte-identical. Code fingerprint, the recipe of the last exit (`src`, `runtime/src`, `runtime/lib`, `runtime/dist`, `dist`, `test`, `bin`, `scripts`, `probes/ae-26.5-macos/scripts`, `package.json`, `tsconfig.json`, `calibration.json`, sha-256 of the sorted file hashes, reports left out): **`20de07bb0a114b1b`**. Node v25.9.0, git HEAD e9720bb with uncommitted changes.

An earlier pass of this step, `s4a`, is not this one: `npm run check` exit 1 at typecheck, 3 errors, `test/motion/raw-effect-keys.test.ts` still calling `rangeOf` with two arguments after L-37. Fixed, and the step ran again from the top.

The check took 9.4 hours, not 5 minutes (`duration_ms` 33,724,944). Started at 22:34 on load 473, it finished at 07:04: the machine sat at load 340 to 630 with 14.4 of 15.4 GB of swap in use and 78 processes runnable, most of it not this stage's. No test failed on a wall-clock limit.

### Closing step 5, section 7 example, the six steps

Bundle `handoff/motion-example-30`, build 01M6BT889MD5JQ0XQPYB9WP1H6, 07:04, load 213 falling to 181.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json` | 0 | 5 warn, 22 info. Warns: PARENT_REBASE_ANIMATED on Items 1 to 4, ISOLATE_INTERLEAVED on Card. 5 tracks baked, 2 isolation precomps |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-30` | 0 | 4 info |
| `aeb ae run handoff/motion-example-30` | 0 | 5511 ms, script 4819 ms |
| `aeb evidence ingest handoff/motion-example-30 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED), 2 info |
| `aeb ae run handoff/motion-example-30/aeb-export.jsx` | 0 | **2337 ms: 149 until AE reached the script, 2188 running it.** `export: read 0.4 s, serialize 0.2 s, slowest layer Item 4 166 ms`. 1 part, 932,760 bytes |
| `aeb motion verify handoff/motion-example-30` | 0 | `ease round trip: pass (19 track(s), 171 key(s), 2957 comparisons (190 bit, 16 handle, 1976 readback, 775 exact), 1 skipped)` |

run.json (`EVIDENCE/run.decoded.json`): AE 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1. 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted fonts, 0 presets. `layers[*].failed` absent on all 23. `warnings` holds exactly one row, FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0, so there is nothing to explain. No `stopped-*.txt`.

ease-check.json: tracks 19, keys 171, compared 2957, bit 190, handle 16, readback 1976, exact 775, failures 0, uncompared 0, pass true. The 1 skip: `/transform/rotation` key 0, field handle, "no handles: an authored ae key, the bit tier covers it", which is `hero.rotation` with `ease.ae`. The same numbers as the exit on 5f2a2ee's tree: nothing since has moved a comparison on this example.

### Closing step 6, frames from a live build

`aeb build ae work/motion-example.aeir.json -o handoff/motion-example-31 --frames 0,6,12,15,18,24,30,36,42,45,48,54,59`: exit 0, data chunks and `expected.export.json` byte-identical to `-30` once the build id is masked (compared in Python, 2 chunks and the file). `aeb ae run handoff/motion-example-31`: exit 0 after 1018 ms. `aeb evidence ingest handoff/motion-example-31 --preview none`: exit 0, 13 frames. `aeb render work/motion-example.aeir.json -o work/lc/me-preview --frames <list>`: exit 0. `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-31/EVIDENCE -o work/lc/me-verify`, no `--backend`: **exit 0, 13 of 13 pass**, degraded, 1 loss, 33 info. Default backend `skottie-native`. The 1 loss is `IR_LOTTIE_UNSUPPORTED`, Spinner's collapse.

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Spinner dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 12 of 14 | 1 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:12 0.1, -0.05 |
| 6 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 1.74, 0.358 | 0, -0.027; 0 0 0 0 | fig:12:31 0.1, -0.2 |
| 12 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 2.796, 0.524 | -0.08, -0.043; -2 0 0 0 | fig:12:31 0.1, -0.15 |
| 15 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 2.698, 0.503 | -0.009, 0.023; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 18 | pass | 1 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 2.777, 0.516 | 0.008, 0.072; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 24 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 1.646, -0.108 | 0.019, -0.078; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 30 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.002, 0; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 36 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.026, -0.081; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 42 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.013, 0.073; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 45 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.006, 0.024; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 48 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.07, -0.037; 0 0 2 0 | fig:12:32 0.1, 0.15 |
| 54 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.001, -0.076; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 59 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.008, -0.077; 0 0 0 0 | fig:12:32 0.1, 0.15 |

`fig:12:11` is Header bar, read again masked under L-11. Text at "2 of 3" and "1 of 3" is a text with no ink in either image, Header title faded out or Card text at opacity 0. The dot's edges of 2 on frames 12 and 48 are the ring's rim, read again under L-26. The text `inkRatio` on these frames runs 0.605 to 1.134, inside L-33's band.

Opened with the Read tool, AE left, preview right (`work/lc/sbs/`):

- **Frame 6:** Menu mid-morph, the broken shape on its way to the cross, the same in both. Hero tilted about 5 degrees. Card sliding in, its text tracked wide (`T o d`, `$ 1 2`), Items at their different scales from the spring stagger. Same in both.
- **Frame 12:** Menu is the cross. Dim at 60 percent. Items 2 and 3 past 100 in the overshoot, Item 4 still small, `0` of `$12.00` hanging past the card's right edge. Same in both.
- **Frame 18:** Card landed, Items 3 and 4 overshooting, Fab on its way up. Same in both.
- **Frames 12, 30, 48, Spinner at 8x** (`spin-all.png`, AE top row, preview bottom): the dot upper right, then at the bottom, half a turn on frame 30, then upper left, the mirror of frame 12. `inOutSine` on the time remap, on the same pixels in both.
- **Frame 42, after the items land:** all four Items level, Card bg at its second colour, `Today` and `$12.00` at tracking 0, Fab half faded. `$12.00` a little heavier in AE, the rasterizer difference recorded under "The reveal".
- **Frame 59:** everything landed, Fab gone, Hero square, the dot just short of a full turn. Same in both.

No frame shows anything the two disagree on but text weight.

### Closing step 7, first pass: the matrix found a defect, so steps 4 to 6 above do not count

`handoff/ease-matrix-30`, the same six steps, on tree `20de07bb0a114b1b`: 798 of 798 layers built, 0 failed, no `TEXT_ANIMATOR_FAILED`, no `EASE_SPEED_READBACK`, no `KEY_READBACK`, export 387271 ms. **`aeb motion verify`: exit 1.** 820 tracks, 8237 keys, 102596 comparisons, **480 failures**, 164 skipped: every one `speedIn` or `speedOut`, tier readback, a LINEAR side on `Tile Center` or `Raw Point`, in the cells `linear`, `back outBack`, `outBounce`, `spring ease` and `.spring`. AE read each 400 times below `expected`, on a 400x400 comp.

**Root cause, measured.** `p37_point_speed` with a Position as the control, in three passes, then `p38_built_tile_curve` on a real bundle: L-38 in `phase2-contracts.md`, `probes/ae-26.5-macos/REPORT.md` section 19. A speed on an effect's Point param is kept as a fraction of the source's height, and a shape or text layer, having no source, draws the number it holds in comp heights per second. So **the build's eased Tile Center on a shape or text layer drew the wrong curve, 24.7 px off on a 78 px move**, and the LINEAR rows are only how it came to light. The BEZIER cells passed at the bit tier because AE stores what it is given, and at the handle tier because the gate read them through the same wrong unit: that is why every earlier exit passed with this in it. The tolerance was not the problem and none moved: the build was, so the build and the handle tier's unit changed. Nothing in the section 7 example keys an effect, which is why it never met this.

A second finding on the way, from a rehearsal on a precomp: AE's trip `x / h * h`, one ulp, 400 of 400, which the bit tier now accepts on these tracks only, for a speed, on a layer with a source. L-38 has the number that forced it.

**Fix.** `pointSpeedUnit` and `pointSpeedTrip` in `src/ae/track-info.ts`, `pointSpeedsToAe` in `src/build/build-doc.ts`, `compareHandles`, `derivedNoise` and the bit tier in `src/motion/check.ts`, `pointUnit` and `pointTrip` in the fake. `test/motion/point-speed.test.ts`, 8 tests; with the unit switched off in a copy of the tree 2 of the first 5 fail, and the build test is one of them. New probes `p37_point_speed.jsx`, `p38_built_tile_curve.jsx`. No runtime change: the runtime writes what it is given.

Rehearsed on the fixed code before spending a check on it, none of this evidence: `handoff/lc-tile-rehearse-01`, `handoff/ease-matrix-29`, `handoff/reveal-29`. The run below starts again from step 4.

## Closing run, from step 4 again

The code froze here. Everything below is one tree.

### Closing step 4, build and check

`work/lc/s4.sh s4d`, 07:47 to 07:49. `npm run build`: exit 0. `npm run check`: exit 0, tests 1914, pass 1913, fail 0, cancelled 0, skipped 1, todo 0, 125 s; typecheck exit 0, lint 0 errors, 2 warnings, ES3 gate 38 files, 0 problems. `npm run build` twice more, exit 0 each; `cmp` of the sha-256 lists of the 33 files under `dist`, `runtime/dist` and `src/figma/extract.plugin.js` after the last two: exit 0, byte-identical. Code fingerprint, the last exit's recipe: **`42983408ccc667ff`**. Node v25.9.0, git HEAD e9720bb with uncommitted changes.

`s4c` before it read 1913 tests, 1 fail: `src/build/motion.test.ts`, which pins the BuildDoc byte-exact against the IR, and L-38 is now the one measured exception; the test states it. And the L-38 mutation in step 9 missed the two `ae` cells on that pass, so the gate gained `speedUnit`, and the step ran again from the top.

### Closing step 5, section 7 example, the six steps

Bundle `handoff/motion-example-40`, build 01M6BWVV4217DGST0HZYQ26DYA, 07:50, load 257 to 284, in the background.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json` | 0 | 5 warn, 22 info. Warns: PARENT_REBASE_ANIMATED on Items 1 to 4, ISOLATE_INTERLEAVED on Card. 5 tracks baked, 2 isolation precomps |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-40` | 0 | 4 info |
| `aeb ae run handoff/motion-example-40` | 0 | 7821 ms, script 3178 ms |
| `aeb evidence ingest handoff/motion-example-40 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED), 2 info |
| `aeb ae run handoff/motion-example-40/aeb-export.jsx` | 0 | **8190 ms: 229 until AE reached the script, 7961 running it.** `export: read 1.4 s, serialize 0.5 s, slowest layer Item 4 659 ms`. 1 part, 932,770 bytes |
| `aeb motion verify handoff/motion-example-40` | 0 | `ease round trip: pass (19 track(s), 171 key(s), 2957 comparisons (190 bit, 16 handle, 1976 readback, 775 exact), 1 skipped)` |

run.json (`EVIDENCE/run.decoded.json`): AE 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1. 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted fonts, 0 presets. `layers[*].failed` absent on all 23. `warnings` holds exactly one row, FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0, so there is nothing to explain. No `stopped-*.txt`.

ease-check.json: tracks 19, keys 171, compared 2957, bit 190, handle 16, readback 1976, exact 775, failures 0, uncompared 0, pass true. The 1 skip: `/transform/rotation` key 0, field handle, "no handles: an authored ae key, the bit tier covers it", which is `hero.rotation` with `ease.ae`.

### Closing step 6, frames from a live build

`aeb build ae work/motion-example.aeir.json -o handoff/motion-example-41 --frames 0,6,12,15,18,24,30,36,42,45,48,54,59`: exit 0, both data chunks and `expected.export.json` byte-identical to `-40` once the build id is masked. `aeb ae run handoff/motion-example-41`: exit 0 after 3681 ms. `aeb evidence ingest handoff/motion-example-41 --preview none`: exit 0, 13 frames. `aeb render work/motion-example.aeir.json -o work/lc/me-preview2 --frames <list>`: exit 0. `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-41/EVIDENCE -o work/lc/me-verify2`, no `--backend`: **exit 0, 13 of 13 pass**, degraded, 1 loss, 33 info. Default backend `skottie-native`. The 1 loss is `IR_LOTTIE_UNSUPPORTED`, Spinner's collapse.

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Spinner dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 12 of 14 | 1 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:12 0.1, -0.05 |
| 6 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 1.74, 0.358 | 0, -0.027; 0 0 0 0 | fig:12:31 0.1, -0.2 |
| 12 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 2.796, 0.524 | -0.08, -0.043; -2 0 0 0 | fig:12:31 0.1, -0.15 |
| 15 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 2.698, 0.503 | -0.009, 0.023; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 18 | pass | 1 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 2.777, 0.516 | 0.008, 0.072; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 24 | pass | 0 of 28 | 0 | 12 of 14 | 3 of 3 | fig:12:11 1.646, -0.108 | 0.019, -0.078; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 30 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.002, 0; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 36 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.026, -0.081; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 42 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.013, 0.073; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 45 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.006, 0.024; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 48 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.07, -0.037; 0 0 2 0 | fig:12:32 0.1, 0.15 |
| 54 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.001, -0.076; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 59 | pass | 0 of 28 | 0 | 12 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.008, -0.077; 0 0 0 0 | fig:12:32 0.1, 0.15 |

`fig:12:11` is Header bar, read again masked under L-11. Text at "2 of 3" and "1 of 3" is a text with no ink in either image. The dot's edges of 2 on frames 12 and 48 are the ring's rim, read again under L-26.

Opened with the Read tool, AE left of the preview (`work/lc/sbs/b-all.png` frames 6, 12, 18, 42; `b-59.png`; `b-spin.png` frames 12, 30, 48 at 8x, AE on top):

- **Frame 6:** Menu mid-morph, Hero tilted, Card sliding in, text tracked wide, Items at their different scales from the stagger. Same in both.
- **Frame 12:** Menu is the cross, Dim at 60 percent, Items 2 and 3 past 100, Item 4 still small, the `0` of `$12.00` past the card's right edge. Same in both.
- **Frame 18:** Card landed, Items 3 and 4 overshooting, Fab on its way up. Same in both.
- **Spinner, frames 12, 30, 48 at 8x:** the dot upper right, at the bottom on frame 30, upper left on 48, on the same pixels in both: `inOutSine` on the remap, with Collapse Transformations on.
- **Frame 42, after the items land:** all four Items level, Card bg at its second colour, text at tracking 0, Fab half faded. `$12.00` a little heavier in AE, the known rasterizer difference.
- **Frame 59:** everything landed, Fab gone, Hero square, the dot just short of a full turn. Same in both.

No frame shows anything the two disagree on but text weight.

### Closing step 7, the ease matrix

Bundle `handoff/ease-matrix-40`, build 01M6BWX1X0DWMJ8N2WC97RB4QA, 13 data chunks, in the background, one launch at a time, 07:50 to 08:04, load 251 falling to 11.

| Command | Exit | Reading |
|---|---:|---|
| `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-40` | 0 | |
| `aeb ae run handoff/ease-matrix-40` | 0 | 197984 ms, script 191825 ms |
| `aeb evidence ingest handoff/ease-matrix-40 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED) |
| `aeb ae run handoff/ease-matrix-40/aeb-export.jsx` | 0 | **597956 ms: 147 until AE reached the script, 597809 running it.** `export: read 4.5 s, serialize 8.4 s, slowest layer 1D Rotation inElastic 386 ms`. 5,298,591 characters, 11 parts, 13.2 to 14.1 MB each |
| `aeb motion verify handoff/ease-matrix-40` | 0 | `ease round trip: pass (820 track(s), 8237 key(s), 102612 comparisons (12556 bit, 1572 handle, 49303 readback, 39181 exact), 164 skipped)` |

The export read 387.3 s on `-30` and about 389 s on `-29`, and 598.0 s here, on the same bundle shape, at a lower load than the first of them. No cause is claimed; the part that moves is still the channel, not the 12.9 s of reading and writing text.

run.json: 798 layers, 798 built, 0 failed, 0 skipped, 164 text, 0 substituted fonts, 60 presets, 0 preset failures. `warnings` holds only FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0. ease-check.json: failures 0, uncompared 0, pass true. `rovingTimes` holds 0.49772135416667, as before.

Skipped, all 164, each a reason contract section 4 lists: 132 authored `ae` keys with no handles, 26 zero-delta dimensions, 2 TEXT_DOCUMENT, 2 roving no handle, 1 roving `t`, 1 roving eases.

`checkEases` on the live export one row at a time (`work/lc/rows.ts`), **the 37 rows that had never been on AE first**. The rows' compared counts add up to 102612, the whole, and stderr, where a failing row would print, is empty.

| Row | New | Layers | Tracks | Keys | Compared | bit | handle | readback | exact | Failures | Skipped |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Stroke Width | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| COLOR Stroke | new | 10 | 10 | 135 | 1385 | 32 | 8 | 778 | 567 | 0 | 2 |
| Dash Offset | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Dash 1 | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Gap 1 | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Fill Opacity | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Gradient Start | new | 10 | 10 | 135 | 2195 | 572 | 8 | 778 | 837 | 0 | 2 |
| Gradient End | new | 10 | 10 | 135 | 2195 | 572 | 8 | 778 | 837 | 0 | 2 |
| Gradient Opacity | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Gradient Stroke Start | new | 10 | 10 | 135 | 2195 | 572 | 8 | 778 | 837 | 0 | 2 |
| Gradient Stroke End | new | 10 | 10 | 135 | 2195 | 572 | 8 | 778 | 837 | 0 | 2 |
| Gradient Stroke Opacity | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Rect Roundness | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Trim Start | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Trim End | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Trim Offset | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Group Opacity | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Animator Opacity | new | 10 | 10 | 106 | 1173 | 40 | 12 | 666 | 455 | 0 | 2 |
| Animator Rotation | new | 10 | 10 | 106 | 1173 | 40 | 12 | 666 | 455 | 0 | 2 |
| Shadow Color | new | 10 | 10 | 135 | 1385 | 32 | 8 | 778 | 567 | 0 | 2 |
| Shadow Direction | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Shadow Distance | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Shadow Softness | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Blur Blurriness | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Effect Fill Color | new | 10 | 10 | 135 | 1385 | 32 | 8 | 778 | 567 | 0 | 2 |
| Effect Fill Opacity | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Tint Black | new | 10 | 10 | 135 | 1385 | 32 | 8 | 778 | 567 | 0 | 2 |
| Tint White | new | 10 | 10 | 135 | 1385 | 32 | 8 | 778 | 567 | 0 | 2 |
| Tint Amount | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Tile Center | new | 10 | 10 | 135 | 2203 | 580 | 8 | 778 | 837 | 0 | 2 |
| Tile Width | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Tile Height | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Tile Output Width | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Tile Output Height | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Raw Scalar | new | 10 | 10 | 106 | 1103 | 40 | 12 | 596 | 455 | 0 | 2 |
| Raw Point | new | 10 | 10 | 135 | 2203 | 580 | 8 | 778 | 837 | 0 | 2 |
| Raw Color | new | 10 | 10 | 135 | 1385 | 32 | 8 | 778 | 567 | 0 | 2 |
| 1D Rotation |  | 37 | 37 | 305 | 3296 | 216 | 100 | 1614 | 1366 | 0 | 2 |
| 1D Opacity |  | 37 | 37 | 305 | 3296 | 216 | 100 | 1614 | 1366 | 0 | 2 |
| 2D Rect Size |  | 20 | 20 | 155 | 2343 | 224 | 96 | 1326 | 697 | 0 | 2 |
| Spatial Position |  | 20 | 23 | 161 | 2954 | 1030 | 60 | 830 | 1034 | 0 | 2 |
| Spatial Anchor |  | 20 | 20 | 242 | 4457 | 1540 | 36 | 1364 | 1517 | 0 | 2 |
| Spatial Group Position |  | 20 | 20 | 242 | 3973 | 1056 | 36 | 1364 | 1517 | 0 | 2 |
| Separated Position |  | 20 | 40 | 310 | 3350 | 224 | 96 | 1636 | 1394 | 0 | 4 |
| Scale |  | 20 | 20 | 155 | 2963 | 336 | 96 | 1834 | 697 | 0 | 14 |
| COLOR Fill |  | 20 | 20 | 242 | 2521 | 88 | 36 | 1364 | 1033 | 0 | 2 |
| SHAPE Path |  | 19 | 19 | 212 | 2220 | 88 | 36 | 1184 | 912 | 0 | 2 |
| Time Remap |  | 20 | 20 | 155 | 1675 | 112 | 48 | 818 | 697 | 0 | 2 |
| Effect Shadow Opacity |  | 20 | 20 | 155 | 1675 | 112 | 48 | 818 | 697 | 0 | 2 |
| Animator Tracking |  | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| Animator Position |  | 20 | 20 | 242 | 4597 | 1540 | 36 | 1504 | 1517 | 0 | 2 |
| Animator Scale |  | 20 | 20 | 155 | 3103 | 336 | 96 | 1974 | 697 | 0 | 14 |
| Animator Fill |  | 20 | 20 | 242 | 2661 | 88 | 36 | 1504 | 1033 | 0 | 2 |
| Selector Start |  | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| Selector End |  | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| Selector Offset |  | 20 | 20 | 155 | 1815 | 112 | 48 | 958 | 697 | 0 | 2 |
| TEXT_DOCUMENT |  | 1 | 1 | 2 | 11 | 0 | 0 | 4 | 7 | 0 | 2 |
| Roving |  | 1 | 1 | 3 | 56 | 26 | 0 | 6 | 24 | 0 | 4 |
| Hold both sides |  | 1 | 1 | 3 | 32 | 0 | 0 | 18 | 14 | 0 | 0 |
| Hold one side, BEZIER in |  | 1 | 1 | 3 | 40 | 6 | 4 | 12 | 18 | 0 | 0 |
| Hold one side, BEZIER out |  | 1 | 1 | 3 | 40 | 6 | 4 | 12 | 18 | 0 | 0 |
| LINEAR in BEZIER out |  | 1 | 1 | 3 | 39 | 8 | 4 | 10 | 17 | 0 | 1 |
| Asymmetric flags |  | 1 | 1 | 3 | 61 | 30 | 0 | 6 | 25 | 0 | 2 |
| Zero-delta dimension |  | 1 | 1 | 2 | 45 | 24 | 4 | 4 | 13 | 0 | 2 |
| Morph |  | 1 | 1 | 2 | 29 | 8 | 4 | 4 | 13 | 0 | 0 |
| Selector Percent Start |  | 1 | 1 | 2 | 36 | 8 | 4 | 11 | 13 | 0 | 0 |
| Selector Index Start |  | 1 | 1 | 2 | 32 | 8 | 4 | 7 | 13 | 0 | 0 |
| Selector Words |  | 1 | 1 | 2 | 28 | 0 | 0 | 19 | 9 | 0 | 0 |
| Baked spring |  | 1 | 1 | 23 | 415 | 138 | 0 | 138 | 139 | 0 | 0 |
| Smooth bake |  | 1 | 1 | 16 | 193 | 0 | 0 | 96 | 97 | 0 | 15 |
| Nested null |  | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

`Tile Center` and `Raw Point` read 2203 where the other spatial short rows read 2195: the 8 `speedUnit` rows of each. Dashes and gradient keys, which rested on p16 alone, passed through a real build here, and AE's own numbers read as compiled: `Dash 1 cubic inOutCubic` 8 to 20, 0/65 both ways; `Gap 1 back outBack` out 55.05882352941176/34; `Gradient Start cubic inOutCubic` [0,0] to [30,40], 0/65 and zero tangents. On the fix: `Tile Center ae` reads 0.03125/75 and 0.018125/33.33, which are 12.5 and 7.25 over 400; `Tile Center linear` reads 0.19525624189766638, the chord over 400, and `aeb motion verify` no longer fails it.

**The fix on every layer kind.** `handoff/lc-tile-curve-02`: `aeb motion run`, `build ae`, `ae run`, `evidence ingest`, `ae run aeb-export.jsx` (3690 ms), `motion verify`: exit 0 on all six, 23 of 23 layers, `ease round trip: pass (6 track(s), 12 key(s), 222 comparisons (76 bit, 16 handle, 40 readback, 90 exact), 0 skipped)`. `aeb probe run p38_built_tile_curve`, exit 0, read Tile Center at each of 31 frames against the IR's cubic (`work/lc/p38.ts`):

| Layer | Kind | Speed out AE holds | Worst px off the IR's curve |
|---|---|---:|---:|
| Hero | shape | 0.610176 | 0.0020 |
| Label | text | 0.610176 | 0.0020 |
| Plate | solid | 488.140605 | 0.0020 |
| Spinner | precomp | 488.140605 | 0.0020 |
| Fab | shape, LINEAR | 0.097628 | 0.0012 |

The p16 letters read on `-20` hold on this bundle: every row of the old table is in the table above at 0 failures. The new matrix's numbers were not read one by one against that table a second time.

### Closing step 8, the reveal

Bundle `handoff/reveal-40`, build 01M6BXP8W5DYBDKKB31Z2ZB3FJ, `--frames 0,5,10,15,20,30`, 08:04 to 08:05.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/text-reveal.js --scene test/fixtures/ir/motion-example.aeir.json -o work/lc/reveal40.aeir.json` | 0 | |
| `aeb build ae work/lc/reveal40.aeir.json -o handoff/reveal-40 --frames 0,5,10,15,20,30` | 0 | |
| `aeb ae run handoff/reveal-40` | 0 | 3218 ms, script 2594 ms. 21 of 21 layers, 0 failed, only FONT_SYNC_FROZEN |
| `aeb evidence ingest handoff/reveal-40 --preview none` | 0 | |
| `aeb ae run handoff/reveal-40/aeb-export.jsx` | 0 | 6057 ms: 408 until AE reached the script, 5649 running it |
| `aeb motion verify handoff/reveal-40` | 0 | `ease round trip: pass (3 track(s), 6 key(s), 93 comparisons (16 bit, 8 handle, 34 readback, 35 exact), 0 skipped)` |
| `aeb render work/lc/reveal40.aeir.json -o work/lc/reveal-preview2 --frames 0,5,10,15,20,30` | 0 | |
| `aeb verify work/lc/reveal40.aeir.json --against ae handoff/reveal-40/EVIDENCE -o work/lc/reveal-verify2` | 0 | **6 of 6 frames**, degraded, 1 loss, the Spinner's collapse |

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Spinner dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 12 of 13 | 1 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:12 0.1, -0.05 |
| 5 | pass | 0 of 28 | 0 | 12 of 13 | 2 of 3 | fig:12:11 0.609, 0.123 | -0.022, 0.012; 0 0 0 1 | fig:12:31 0.15, -0.1 |
| 10 | pass | 0 of 28 | 0 | 12 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | 0.019, -0.04; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 15 | pass | 0 of 28 | 0 | 12 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | 0, 0.003; 0 0 0 0 | fig:12:32 0.05, 0.15 |
| 20 | pass | 0 of 28 | 0 | 12 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | -0.036, -0.043; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 30 | pass | 0 of 28 | 0 | 12 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:32 0.1, 0.15 |

Opened with the Read tool (`work/lc/sbs/reveal.png` crops of frames 5, 10, 15 at 2x, AE left three, preview right three; `reveal2.png` frame 20 whole): `To` and a faint `d`, then `Toda`, then `Today` with `y` half in, and `$12.00` starting 8 frames behind it, `$1` to `$12.`. The glyph the edge is inside fades the same way in both. At frame 20 only the last `0` of `$12.00` is still to come in both. The 14 px line is heavier in AE, the rasterizer difference recorded under "The reveal".

### Closing step 9, can the gate fail on these bundles

`work/lc/mutate.ts`, `work/exit/mutate.ts` plus the L-38 fault. Every BEZIER speed and influence by one ulp, both ways, each on its own layer. Full output `work/lc/o/mutate-*.txt`. Exit 0 on all four.

| Bundle | Numbers | Tries | Caught | Passed by rule | Unexplained |
|---|---:|---:|---:|---|---:|
| `handoff/ease-matrix-40` | 4,428 | 8,856 | 8,637 | 219: 128 auto-Bezier (`Smooth bake`, L-4), 83 percent trip (L-1, L-20), 8 roving (6.5 step 8) | 0 |
| `handoff/motion-example-40` | 40 | 80 | 80 | none | 0 |
| `handoff/reveal-40` | 16 | 32 | 32 | none | 0 |
| `handoff/lc-tile-curve-02` | 32 | 64 | 63 | 1: Spinner's speed 488.1406047441659 moved up one ulp lands on the written 488.14060474416596, the case `Scale ae` 7.249999999999999 was on the last exit | 0 |

The harness files that one under "percent trip" because it tests `eqAeNumber`, and it reads true there as the number the build wrote. The whole-document sample of 60 agrees with the own-layer shortcut, 0 disagreements on every bundle: on the matrix 59 caught and 1 passed, `Smooth bake` key 6 influence, auto-Bezier.

**The fault the speed tiers cannot see (L-38).** A build that wrote px on a shape layer, `expected` and `actual` moved together on each cell with a non-zero BEZIER speed: 4 tries, **4 caught**, `Tile Center custom` and `Raw Point custom` at the handle tier, `Tile Center ae` and `Raw Point ae` by `speedUnit`. On the first pass of this mutation the two `ae` cells were missed, and that is why `speedUnit` exists.

**The other tiers, on every key.** 46,484 tries on the matrix, 904 on section 7, 32 on the reveal, 47,420 in all, nothing passed:

| Field moved, every key | Tries, matrix | Passed | Tries, section 7 | Passed | Tries, reveal | Passed |
|---|---:|---:|---:|---:|---:|---:|
| `interpIn` and `interpOut` flipped | 16,474 | 0 | 342 | 0 | 12 | 0 |
| `t` + 2e-4 s (roving key excluded) | 8,236 | 0 | 171 | 0 | 6 | 0 |
| `v` past readback | 8,021 | 0 | 169 | 0 | 6 | 0 |
| Path vertex + 0.01 | 214 | 0 | 2 | 0 | | |
| Text document changed | 2 | 0 | | | | |
| Tangent + one float32 ulp | 8,180 | 0 | 150 | 0 | | |
| `temporalContinuous` flipped | 964 | 0 | 10 | 0 | 4 | 0 |
| `temporalAutoBezier` flipped | 964 | 0 | 10 | 0 | 4 | 0 |
| `spatialContinuous` flipped | 1,714 | 0 | 25 | 0 | | |
| `spatialAutoBezier` flipped | 1,714 | 0 | 25 | 0 | | |
| `roving` flipped | 1 | 0 | | | | |

The edges either side of each tolerance on the matrix read as on the last exit: 1e-6 on a handle-tier influence caught at bit; 0.06 on `v` caught at handle only; 0.02 and 1e-6 passed inside both; 0.5 caught at readback; 9e-5 s on `t` passed and 1.1e-4 s caught; one key fewer, one more, one ease entry more, BEZIER to LINEAR, BEZIER to HOLD, HOLD to BEZIER, each flag: caught at exact; one double ulp on a tangent passed under L-2 and one float32 ulp caught at bit; 0.03 on a LINEAR speed of 40 passed and 0.05 caught at readback.

### Closing step 10, the run in one place

| Item | Value |
|---|---|
| After Effects | 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1 (`run.decoded.json`) |
| Node | v25.9.0 |
| Git | e9720bb with uncommitted changes, 84 paths changed or new |
| Fingerprint | `42983408ccc667ff` at step 4, read again after step 9: the same |
| Handoff folders that count | `handoff/motion-example-40` (the gate), `-41` (13 frames), `handoff/ease-matrix-40`, `handoff/lc-tile-curve-02`, `handoff/reveal-40` |
| Handoff folders that do not, on code that moved | `motion-example-30`, `-31`, `ease-matrix-30`, `ease-matrix-29`, `reveal-29`, `lc-tile-rehearse-01`, `lc-tile-curve-01` |
| Other live cases of this stage | `lc-remap-01` to `-03`, `lc-rig-stencil-01`, `lc-rig-exit-01`, `lc-rig-group-01`, `lc-fade-ctl-01`, `lc-empty-text-01`, `stress200-02`, run before the code froze. Rulings L-37 and L-38 came from them and from the matrix |

| Bundle | Layers built / failed | Tracks | Keys | Compared | bit | handle | readback | exact | Skipped | Failures | Uncompared | Export, launcher | Export, script |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `motion-example-40` | 23 / 0 | 19 | 171 | 2,957 | 190 | 16 | 1,976 | 775 | 1 | 0 | 0 | 8.2 s | 8.0 s |
| `ease-matrix-40` | 798 / 0 | 820 | 8,237 | 102,612 | 12,556 | 1,572 | 49,303 | 39,181 | 164 | 0 | 0 | 598.0 s | 597.8 s |
| `lc-tile-curve-02` | 23 / 0 | 6 | 12 | 222 | 76 | 16 | 40 | 90 | 0 | 0 | 0 | 3.7 s | 3.4 s |
| `reveal-40` | 21 / 0 | 3 | 6 | 93 | 16 | 8 | 34 | 35 | 0 | 0 | 0 | 6.1 s | 5.6 s |

**Every fix, with its root cause.**

1. **L-37, a time remap outside its comp.** Lint warned because Skottie draws a blank, and AE has a range no row carries, so the layer failed in the run with every Node command ok. Now `IR_VALUE_RANGE`, a bake clamps, the fake refuses.
2. **L-38, an effect's Point speed.** The build wrote px per second where AE draws comp heights per second on a layer with no source, 24.7 px off a 78 px move, and the gate agreed with itself. Now `toBuildDoc` converts, the handle tier converts back, `speedUnit` holds `expected` to the IR, the bit tier accepts the source-height trip, the fake models both, and `p37` and `p38` hold the readings.
3. **`docs/report-codes.md`, `RUN_NO_EVIDENCE`,** which promised a case the exporter does not refuse. Corrected to what closing step 2 read.

No tolerance moved except the one value L-38 adds on those tracks, with the number that forced it. `GEOMETRY_GATES`, `TEXT_GATES`, `TEXT_STRENGTH` and the `t` gate stand.

Launches: all through `node bin/aeb.js`, one at a time. No modal, no LAUNCH_NO_ANSWER, no LAUNCH_BUSY; `wait_ae_free.sh` read 0 to 6 s each time. Nine hours passed inside the first check at load 340 to 630, with After Effects idle: its pid and age held, and it answered at once afterwards.

Not run in this stage: `--backend canvaskit` and `--backend browser` on these frames; UI Card, which keeps its one failing frame on skottie-native; Windows; Node 22; AE 25.1, 24.6, 24.0; `aeb verify --against ae` on `handoff/lc-tile-curve-02`, since the preview's Motion Tile is not the question and `p38` reads the value itself; the 200-layer export; the two cases that need a person, `count windows` on a slow start and the export palette watched by hand.

### Closing step 11, last build and check

`npm run build`: exit 0, and `cmp` of the 33 output files' hashes against the tree the run used, before and after it: exit 0, nothing moved. `npm run check`: exit 0, tests 1914, pass 1913, fail 0, cancelled 0, skipped 1, todo 0, 119 s; lint 0 errors, 2 warnings; ES3 gate 38 files, 0 problems; `docs/commands.md` matches. Code fingerprint after it: **`42983408ccc667ff`**, the one this run started on at step 4. No `report.json` or `report.md` under `src` or `test/fixtures`.

Where After Effects was left: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0, wrote `state_dirty-false_items-8_file-reveal.aep.png`: saved, ours, not dirty. `~/.aeb/launch.lock` absent, 0 osascript running.

### Closing result

**The Phase 2 exit passes on this tree, and it did not pass on the tree this stage started from.** Every step below ran on one tree, `42983408ccc667ff`.

| Step | Result |
|---|---|
| 1, cases repair left | All read. L-37 found. Two rig bundles and the control fail frames on right pictures, recorded, not in the exit |
| 2, the two refusals | `RUN_NO_EVIDENCE` exit 1 on both, on the real engine, the reason in the file's name. The dirty run changed nothing |
| 3, 101 chunks | 221 of 221 layers, 101 of 101 chunks, `AEB_DATA_100` by name, 137 s, 388 ms a dense layer at load 43 to 381 |
| 4, build, check, rebuild | exit 0; 1914 tests, 1913 pass, 0 fail, 1 skipped; byte-identical |
| 5, section 7, six steps | every command exit 0; 19 tracks, 171 keys, 2,957 comparisons, 0 failures; export 8.2 s |
| 6, frames against AE | exit 0, 13 of 13 on skottie-native; frames read, Spinner and landed items included |
| 7, ease matrix | First pass exit 1, 480 failures: L-38. On the fix every command exit 0; 820 tracks, 8,237 keys, 102,612 comparisons, 0 failures; 70 keyed rows alone, 0 failures each; export 598.0 s; p38 within 0.002 px on four layer kinds |
| 8, reveal | every command exit 0; 93 comparisons; 6 of 6 frames, read |
| 9, the gate can fail | 8,637 of 8,856 one-ulp moves caught on the matrix, 219 by rule, 0 unexplained; 80 of 80 and 32 of 32; 63 of 64 on the tile bundle, the other the written number; L-38 fault 4 of 4; 47,420 of 47,420 past tolerance |
| 11, last build and check | exit 0, 1914 tests, 1913 pass, 0 fail, 1 skipped; same fingerprint |
