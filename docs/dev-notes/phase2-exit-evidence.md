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

Run from the repo after `npm run build`, on the tree with L-22 to L-27 (uncommitted on top of 5f2a2ee, later committed as e9720bb), AE 26.5x89 up since 15:39. Launches go through `node bin/aeb.js ae run`. Readings are appended as they are measured. State check before the first launch: `state_dirty-false_items-23_file-ui-card-3s.aep.png`, ours.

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
| Git | HEAD 5f2a2ee30abd074f0a9b0949d1976766b3695c16, **with uncommitted changes**, later committed as e9720bb: 87 paths changed or new on top of it, this stage's code and the live stage's. Fingerprint of the code tree `9ae3550be8736a8d`, the same before the first launch, after the matrix and after the mutations |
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

The stage after the last repair, 2026-10-31, from the repo, every launch through `node bin/aeb.js`, one at a time. Written step by step, so a line here was true when it was written. Base: e9720bb with uncommitted changes, later committed as 1535e4a.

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

`work/lc/s4.sh`. `npm run build`: exit 0. `npm run check`: exit 0, tests 1906, pass 1905, fail 0, cancelled 0, skipped 1, todo 0; typecheck exit 0, lint 0 errors, 2 warnings, ES3 gate 38 files, 0 problems. `npm run build` twice more, exit 0 each; `cmp` of the sha-256 lists of the 33 files under `dist`, `runtime/dist` and `src/figma/extract.plugin.js` after the last two: exit 0, byte-identical. Code fingerprint, the recipe of the last exit (`src`, `runtime/src`, `runtime/lib`, `runtime/dist`, `dist`, `test`, `bin`, `scripts`, `probes/ae-26.5-macos/scripts`, `package.json`, `tsconfig.json`, `calibration.json`, sha-256 of the sorted file hashes, reports left out): **`20de07bb0a114b1b`**. Node v25.9.0, git HEAD e9720bb with uncommitted changes, later committed as 1535e4a.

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

`work/lc/s4.sh s4d`, 07:47 to 07:49. `npm run build`: exit 0. `npm run check`: exit 0, tests 1914, pass 1913, fail 0, cancelled 0, skipped 1, todo 0, 125 s; typecheck exit 0, lint 0 errors, 2 warnings, ES3 gate 38 files, 0 problems. `npm run build` twice more, exit 0 each; `cmp` of the sha-256 lists of the 33 files under `dist`, `runtime/dist` and `src/figma/extract.plugin.js` after the last two: exit 0, byte-identical. Code fingerprint, the last exit's recipe: **`42983408ccc667ff`**. Node v25.9.0, git HEAD e9720bb with uncommitted changes, later committed as 1535e4a.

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
| Git | e9720bb with uncommitted changes, 84 paths changed or new, later committed as 1535e4a |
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

## Played gate

Stage played-gate, 2026-11-01, base 1535e4a with uncommitted changes, later committed as 0100dca, every launch through `node bin/aeb.js`, one at a time, each after `wait_ae_free.sh` and the state check, on projects of this stage. `Allow Scripts to Write Files` stayed off. Rulings L-39 and L-40. The reason for the stage: the last run found L-38 by luck, because the gate compared stored numbers with numbers from the same build.

State check before the first launch, 08:21: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0, no file written: an untitled project with no comp.

### Cost, first

`aeb probe run p39_played_cost` on `handoff/ease-matrix-40`: 798 layers, 932 keyed tracks read, 7,357 non-HOLD segments, 22,071 `valueAtTime` calls, 149 ms in all against 62 ms of `keyValue`, whole probe 8 s. So the time is not the problem and three points stay on every segment. Inside a frame, at steps of 1/600 s, the reading jumps every 5th step: time is quantized to about 1/30720 s, and a quarter of a frame is a whole number of ticks at 24, 25, 29.97, 30 and 60.

### The bundles, six steps each

| Bundle | Document | `aeb motion verify` |
|---|---|---|
| `handoff/ease-matrix-50` | the matrix | exit 0: 820 tracks, 8,237 keys, 132,914 comparisons (12,556 bit, 1,572 handle, 49,303 readback, 39,181 exact, 30,302 played), 164 skipped; played 7,356 of 7,356 segments, 22,068 readings, 0 not judged |
| `handoff/motion-example-50` | section 7 example | exit 0: 19 tracks, 171 keys, 3,581 comparisons, 624 played, 1 skipped; 151 of 151 segments, 453 readings, 0 not judged |
| `handoff/ui-card-50` | UI Card with `test/motion/ui-card-entrance.js` | exit 0: 39 tracks, 202 keys, 4,005 comparisons, 666 played, 10 skipped; 157 of 157, 471 readings, 0 not judged |
| `handoff/reveal-50` | `test/motion/text-reveal.js` | exit 0: 3 tracks, 6 keys, 108 comparisons, 15 played; 3 of 3, 9 readings |
| `handoff/played-tile-50` | `work/lc/tile-curve` | exit 0: 6 tracks, 12 keys, 252 comparisons, 30 played; 6 of 6, 18 readings |
| `handoff/played-rate24-01` | 293 layers of the matrix through `comp.fps(24)` | exit 0: 299 tracks, 2,359 keys, 38,571 comparisons; 2,057 of 2,057, 6,171 readings |
| `handoff/played-rate25-01` | the same at 25 | exit 0: 299 tracks, 2,435 keys, 39,787 comparisons; 2,133 of 2,133, 6,399 readings |
| `handoff/played-rate2997-01` | the same at 29.97 | exit 0: 299 tracks, 2,814 keys, 45,845 comparisons; 2,512 of 2,512, 7,536 readings |
| `handoff/played-rate60-01` | the same at 60 | exit 0: 299 tracks, 2,814 keys, 45,845 comparisons; 2,512 of 2,512, 7,536 readings |
| `handoff/played-stretch-02` | 216 layers: 11 properties at stretch 200, 50, offset 12, stretch 133 with offset 7 | exit 0: 216 tracks, 432 keys, 8,496 comparisons; 216 of 216, 648 readings |
| `handoff/played-extra-01` | 24 layers: paths to 10,000 px, 3 and 20 turns, Back past the range on Opacity, Trim, selectors, Rect Size, Stroke, Dash, Tile, Blur, Fill and Shadow Opacity, a remap past both ends, Scale to 2000 and through 0, a path at 1,000 to 1,500 | exit 0: 24 tracks, 48 keys, 937 comparisons; 24 of 24, 72 readings |

All exit codes above are of the last tree, on the exports already on disk: the exporter did not change after `handoff/ease-matrix-50`, so `aeb motion verify` was run again rather than the export. 11 exports, 51,381 readings, 0 failures, 0 segments not judged. Every `aeb ae run` in these runs exit 0, no `stopped-*.txt`, no modal. `handoff/ease-matrix-50`'s run read 120 `COMMAND_UNVERIFIED`, Deselect All 2004 not clearing the selection and the deselect loop used, where `-40` read none. Nothing of this stage touches it and no key differs; AE was behind other windows. Left for whoever reads the next run's warnings.

The export of the matrix: 6,152,957 characters against 5,298,591, 12 parts of 13.8 to 14.1 MB, first part 08:32:47, last 08:39:17, `read 2.5 s, serialize 5.3 s`.

### What the rows said

Every kind was read, `src/motion/played.ts` taking each from the IR alone. Scalars, vectors and colours agree with the IR's cubic to 7e-14 of the delta on the frame grid, on all five rates. So percent properties, Rect Size, Stroke Width, Dash, Trim, selector values, a Rotation of 20 turns, time remap at every rate, effects with a scale table, Angle, Slider-type params and COLOR through the project play what the script asked, and no row of the matrix was a defect. What the tier found:

- **Defect, L-40.** `handoff/played-stretch-01`, the old build: 74 failures on the 72 layers, stretch 200 and 50. LINEAR `speedOut` 40 reads 80. Literal Opacity 34.44, 43.08, 59.93 reads 33.12, 41.25, 59.35. Root cause: AE keeps a speed per second of layer time, and the build writes the IR's per composition second. Fix: `trackSpeedUnit`, `toBuildDoc`. Test: `test/motion/stretch-speed.test.ts`, including the old build failing the played tier in the fake. Reading after the fix: `handoff/played-stretch-02`, 0 failures.
- **Open in L-38, closed.** `aeb probe run p40_control_params`: a 3D Point on an effect reads chord over speed 300.00 on a shape and a text layer in a 500x300 comp, 1.00 on a solid and a precomp, and a BEZIER speed written as px draws 41.807 px off on shape and text, 0.001 on the others. `pointSpeedUnit` now takes any spatial param. Slider and Angle: 78.0000 of 78 on all four. Color: 216.3747, 255 x the norm, on all four.
- **AE's behaviour, not a defect, the model corrected.** A curve past a range plays at the edge, a flat dimension plays flat, a SHAPE side past its end is shortened, a roving run is one ease, a path plays in steps of 2^-16. All in L-39, all in the fake now. The fake had three of these wrong, and they passed before because nothing compared.

### It can fail on After Effects

`work/played/l38off.sh`: a copy of the tree in the scratchpad with `pointSpeedUnit` returning 1, everything built from the copy, `work/played/tile-eased.ts` (the tile document with Fab eased, because that LINEAR cell is the row that gave L-38 away by luck). `handoff/l38off-01` in the copy, build, run, ingest, export all exit 0. `aeb motion verify`: **exit 1**, 256 comparisons: bit 80, handle 20, readback 32, exact 94, **0 failures in those 226**, and 4 failing rows at `played`: Hero and Label, shape and text, `played[0.25]` and `played[0.5]`, x 141.281 expected, 144.210 read. As a distance 4.575 px at a quarter, 0.439 at a half, 0.016 at three quarters, against a slack of 0.0278 px; Plate, Spinner and Fab within 0.001. That is the old gate passing a wrong curve and the new tier failing it on real AE.

A one-frame shift of the IR against the real readings (`work/played/shift.ts`): `handoff/ease-matrix-50` 819 of 819 moving tracks, 30,211 of 30,302 rows; example 19 of 19; UI Card 37 of 37; reveal 3 of 3; tile 6 of 6; 29.97 299 of 299.

### Not run, not known

`handoff/ease-matrix-50` was not exported again on the last tree, because the exporter did not change, and `aeb build ae` on the last tree gives the same bundle: 13 of 13 data chunks and `expected.export.json` identical with the build id masked, the example 2 of 2. `aeb verify --against ae` frames were not run, for that reason: none of these documents holds a stretched layer. A negative stretch and footage under a Point param have no reading. The matrix itself holds no stretched layer (`phase2-requests-live.md`).

### Build and check

`npm run build` twice, `dist/aeb.cjs` and `runtime/dist/aeb-export.jsx` byte-identical by sha-1. `npm run check`: exit 0, 1931 tests, 1930 pass, 0 fail, 0 cancelled, 1 skipped; es3-gate 38 files, 0 problems; lint 0 errors, 2 warnings. Three fake goldens moved: the export's folder count, since the export grew, and `timing-26.5.calls.json`'s `KeyframeEase` 150 to 225 on a layer at stretch 150, which is L-40 itself. `src/ae/launch.ts` holds another stage's change, not this one's.


## Final run

The fourth round's last stage, 2026-11-01, from the repo, every launch through `node bin/aeb.js`, one at a time. Written step by step, so a line here was true when it was written. Base: 1535e4a with uncommitted changes, later committed as 0100dca.

State check before the first launch, 11:12: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0 after 352 ms, wrote `state_dirty-false_items-9_file-l38off.aep.png`: saved, not dirty, this round's scratch document. No `launch.lock`, no osascript running. Load 4.7.

### Final step 1, the cases the repairs left

Each case its own bundle, a script in `work/final/`, every launch alone.

**Short segments off the frame grid (L-47).** `handoff/final-offgrid-01`, built from `test/motion/build-off-grid-case.ts`: 20 solids, 1-frame and 3-frame segments on stretches 133, 150, 75 and 730. Every command exit 0; `aeb motion verify` exit 0, 21 tracks, 302 keys, 5,586 comparisons (1,104 bit, 480 handle, 1,252 readback, 1,605 exact, 1,145 played), 8 skipped, played 281 of 281 segments, 843 readings, 0 not judged. The counts are the fake's, and the fake's rule holds on the first live reading of a short segment. Read with `work/final/offgrid-read.ts`: 505 distinct reading times, against the three of `played-stretch-02`, and the worst implied time of a reading, value off the curve over the curve's slope, is 2.5e-5 s at stretch 133, 1.6e-5 at 150, 1.2e-5 at 75, 3.3e-5 at 730, all under the 1e-4 s a reading gets, so that number stays and the offset does not grow past it with stretch. Worst key time against the IR: 3.55e-5 s at 133, 3.26e-5 at 150, 8.1e-6 at 75, **1.233e-4 s at 730**, where the fake reads 1.107e-4 and L-47's rule allows 3.04e-4. So a stretch of 730 does pass the old 1e-4 on AE, as L-47 forecast from the fake, and the rule is the one that held it.

**A keyed track with an expression, a defect, L-49.** `handoff/final-expr-01`, Scale keyed under `wiggle(2, 10)`, `--allow-expressions`: every command exit 0 until `aeb motion verify`, exit 1, 3 failures of 114, `played[0.25]` 103.54 expected and 99.42 read, 125.00 and 121.71, 146.46 and 145.61: the exporter's `false` is the value after the expression, as the review read, and a right build failed. `aeb-export.jsx` now reads `valueAtTime(t, true)`; `handoff/final-expr-02`, same document: exit 0, 114 comparisons, 15 played, 9 readings, and the export keeps the expression. L-49, `test/motion/played-expression.test.ts`.

**The other cases.** Each bundle `handoff/final-<name>-01`, every line below `aeb build ae`, `aeb ae run`, `aeb evidence ingest --preview none`, `aeb ae run <bundle>/aeb-export.jsx`, `aeb motion verify`, each exit 0 unless it says, then `aeb render` and `aeb verify --against ae` on the default backend, skottie-native. The script is `work/final/case.sh`. In all of them 0 layers failed, 0 substituted fonts, the only run warning `FONT_SYNC_FROZEN` where a text is present.

| Case | Bundle | `aeb motion verify` | `aeb verify --against ae` | What it settles |
|---|---|---|---|---|
| `aeb import svg` with a key | `final-sv-01` | exit 0, 2 tracks, 4 keys, 84 comparisons, 6 readings | exit 0, 4 of 4 | AE keeps the comment `aeb:svg:...` and the exporter reads it back: 3 of 3 layers carry it in `run.decoded.json` |
| `aeb import lottie`, Position keyed | `final-lot-01` | exit 0, 1 track, 2 keys, 50 comparisons, 3 readings | exit 0, 4 of 4 | Same for `aeb:lt:...` |
| A pill's size keyed beside a plain rect, L-42 | `final-sq-01` | exit 0, 7 tracks, 36 keys, 757 comparisons, 87 readings | exit 0, 6 of 6, window 0 to 9 of 28 | The path keys draw around the middle on AE as in the preview. Frames 12 and 30 read beside the preview, each pill centred on its rest, both growing out over the card alike |
| A font added by a script, L-45 | `final-word-01` | exit 0, 1 track, 2 keys, 34 comparisons, 3 readings | exit 0, 4 of 4, text 1 of 1 on the three frames with ink | `comp.add.text` with no font on a scene with none: Inter Regular, baseline where an imported one lands, `substitutedFonts` 0, frame 30 read beside the preview |
| A `from().to()` over imported keys, L-41 | `final-retime-01` | exit 0, 4 tracks, 38 keys, 812 comparisons, 102 readings | **exit 1, 5 of 6**: frame 6 fails | Below |
| A rebase on an arriving plate, L-43 | `final-tr2-01` | exit 0, 8 tracks, 39 keys, 838 comparisons, 93 readings | **exit 1, 7 of 8**: frame 80 fails | Below |
| A comp height AE rounds | `final-frac-01` | exit 0, 4 tracks, 8 keys, 162 comparisons, 12 readings | not run, the preview's Motion Tile is not the question | A Tile Center on a shape in a nested comp of height 40.5: AE's unit is 41 as section 21 item 106 says, readings within 3.6e-5 px of the curve |

The two failures are one leaf, `» Motion Card bg`, and both are families the closing run recorded and left open, with no ruling, so nothing moved. Frame 6 of `final-retime-01`: centroid -0.1, 0.885 px, edges 0, the plate at 33 percent of the imported fade: a faint white plate fading on a near-white page, as `lc-fade-ctl-01` read 1.47 and 4.166 px. Frame 80 of `final-tr2-01`: centroid -0.634, -0.25 px, one edge at 1, the plate mid-move and scaled under the rig: a collapsed-off precomp on a fractional position, 0.525 to 0.751 px in the closing run. Both frames read with the Read tool beside the preview (`work/final/sbs/retime.png`, `tr2.png`): plate, badge, caption and titles in the same place at the same size in both, frame 18 and frame 100 too, so the pictures the fake and the preview show are AE's, and L-41 and L-43 stand. The text reads heavier in AE, the known rasterizer difference. These two bundles are not part of the exit, and no gate was touched.

Left, because it needs a person: `aeb ae run` the moment AE is launched by hand. Nothing here starts AE.

### Final step 2, build and check

`work/final/step2.sh`, 11:20 to 11:21, load 8. `npm run build`: exit 0. `npm run check`: exit 0, tests 2008, pass 2007, fail 0, cancelled 0, skipped 1, 44 s; lint 0 errors, 2 warnings; `docs/commands.md` matches. `npm run build` twice: exit 0 both, 33 output files byte-identical by sha-256. Code fingerprint **`d5350371d6b78c24`**. Two check failures came first and were this stage's own: the comment in `types.ts` shifted `run.schema.json`'s offsets, regenerated, and the fake's first L-49 model moved a static property read through an expression, which p06 pins, so it now moves a keyed track only.

### Final step 3, section 7 example, the six steps

Bundle `handoff/motion-example-60`, build 01M6C90ETPGDVRYCM9FK37V32G, 11:23, load 8. `work/final/step3.sh 60`, the contract's six lines as written.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json` | 0 | 5 warn, 22 info. Warns: PARENT_REBASE_ANIMATED on Items 1 to 4, ISOLATE_INTERLEAVED on Card |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-60` | 0 | 4 info |
| `aeb ae run handoff/motion-example-60` | 0 | 1432 ms, script 970 ms |
| `aeb evidence ingest handoff/motion-example-60 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED), 2 info |
| `aeb ae run handoff/motion-example-60/aeb-export.jsx` | 0 | **Export 1967 ms: 148 until AE reached the script, 1819 running it.** `export: read 0.1 s, serialize 0.2 s, slowest layer Item 4 45 ms`. 1 part, 972,254 bytes |
| `aeb motion verify handoff/motion-example-60` | 0 | `ease round trip: pass (19 track(s), 171 key(s), 3581 comparisons (190 bit, 16 handle, 1976 readback, 775 exact, 624 played), 1 skipped; played 151 of 151 segment(s), 453 reading(s), 0 segment(s) not judged)` |

`EVIDENCE/run.decoded.json`: AE 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1. 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted fonts, 0 presets. `layers[*].failed` absent on all 23. `warnings` holds one row, FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0, so none to explain. No `stopped-*.txt`.

`ease-check.json`: tracks 19, keys 171, compared 3,581, bit 190, handle 16, readback 1,976, exact 775, played 624, failures 0, uncompared 0, pass true. Played: 151 of 151 segments, 453 readings, 0 skipped, 0 unread. The 1 skip: `/transform/rotation` key 0, field handle, "no handles: an authored ae key, the bit tier covers it", `hero.rotation` with `ease.ae`.

### Final step 4, frames from a live build

`work/final/step4.sh`: `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-61 --frames 0,6,12,15,18,24,30,36,42,45,48,54,59`: exit 0, both data chunks and `expected.export.json` identical to `-60` once the build id is masked. `aeb ae run handoff/motion-example-61`: exit 0. `aeb evidence ingest handoff/motion-example-61 --preview none`: exit 0, 13 frames. `aeb render work/motion-example.aeir.json -o work/final/me-preview --frames <list>`: exit 0. `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-61/EVIDENCE -o work/final/me-verify`: **exit 0, 13 of 13 frames**, skottie-native, the default, status degraded, 1 loss, the Spinner's collapse.

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 14 of 14 | 1 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:12 0.1, -0.05 |
| 6 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 1.74, 0.358 | 0, -0.027; 0 0 0 0 | fig:12:31 0.1, -0.2 |
| 12 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 2.796, 0.524 | -0.08, -0.043; -2 0 0 0 | fig:12:31 0.1, -0.15 |
| 15 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 2.698, 0.503 | -0.009, 0.023; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 18 | pass | 1 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 2.777, 0.516 | 0.008, 0.072; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 24 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 1.646, -0.108 | 0.019, -0.078; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 30 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.002, 0; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 36 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.026, -0.081; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 42 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.013, 0.073; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 45 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.006, 0.024; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 48 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.07, -0.037; 0 0 2 0 | fig:12:32 0.1, 0.15 |
| 54 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.001, -0.076; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 59 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.008, -0.077; 0 0 0 0 | fig:12:32 0.1, 0.15 |

`fig:12:11` is Header bar, read again masked under L-11. Text at "2 of 3" and "1 of 3" is a text with no ink in either image. The dot's edges of 2 on frames 12 and 48 are the ring's rim, read again under L-26. Every number equals the closing run's table on this document.

Opened with the Read tool, AE left of the preview (`work/final/sbs/me-a.png` frames 6, 12, 18, 30; `me-b.png` frames 42, 48, 54, 59; `me-spin.png` frames 12, 30, 48 at 6x, AE the left three):

- **Frame 6:** Menu mid-morph, Hero tilted, Card sliding in, text tracked wide, Items at their different scales from the stagger. Same in both.
- **Frame 12:** Menu is the cross, Dim at 60 percent, Items 2 and 3 past 100, Item 4 still small, the `0` of `$12.00` past the card's right edge. Same in both.
- **Frame 18:** Card landed, Items 3 and 4 overshooting, Fab on its way up. Same in both.
- **Frame 30:** Header gone, Hero level, tracking settled, Fab at the top of its arc, the dot at the bottom. Same in both.
- **Spinner, frames 12, 30, 48 at 6x:** the dot upper right, at the bottom on frame 30, upper left on 48, on the same pixels in both: `inOutSine` on the remap, with Collapse Transformations on.
- **Frames 42, 48, 54, 59, after the items land:** all four Items level, Card bg at its second colour, text at tracking 0, Fab half faded on 42 and gone after, Hero square, the dot just short of a full turn. `$12.00` reads heavier in AE, the known rasterizer difference.

No frame shows anything the two disagree on but text weight.

### Final step 5, the ease matrix

Bundle `handoff/ease-matrix-60`, build 01M6C92SRJEV1F0HWN7J1WHT20, 11:24 to 11:28, load 3 to 7, in the background, `work/final/step5.sh 60`.

| Command | Exit | Reading |
|---|---:|---|
| `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-60` | 0 | |
| `aeb ae run handoff/ease-matrix-60` | 0 | 74,695 ms, script 72,370 ms |
| `aeb evidence ingest handoff/ease-matrix-60 --preview none` | 0 | |
| `aeb ae run handoff/ease-matrix-60/aeb-export.jsx` | 0 | **Export 190,501 ms: 101 until AE reached the script, 190,400 running it.** `export: read 2.6 s, serialize 4.8 s, slowest layer SHAPE Path back inBack 281 ms`. 12 parts, 13.8 to 14.1 MB each, under the 20 MB limit |
| `aeb motion verify handoff/ease-matrix-60` | 0 | `ease round trip: pass (820 track(s), 8237 key(s), 132914 comparisons (12556 bit, 1572 handle, 49303 readback, 39181 exact, 30302 played), 164 skipped; played 7356 of 7356 segment(s), 22068 reading(s), 0 segment(s) not judged)` |

`run.decoded.json`: 798 layers, 798 built, 0 failed, 0 skipped, 164 text, 0 substituted fonts, 60 presets, 0 preset failures. Warnings: FONT_SYNC_FROZEN, and one COMMAND_UNVERIFIED, Deselect All 2004 not clearing the selection with the deselect loop used, the row `ease-matrix-50` also read. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0. No `stopped-*.txt`.

`ease-check.json`: failures 0, uncompared 0, pass true. Skipped 164: 132 handle on an authored `ae` key, 26 handle on a zero-delta dimension, 2 TEXT_DOCUMENT eases, 1 `t`, 1 eases and 2 handle on the roving key. Every one a reason contract section 4 lists. Played: 7,356 of 7,356 segments, 22,068 readings, 0 skipped, 0 unread. The export ran 190.5 s against 387 to 598 s on the same bundle shape: the load here is 3 to 7, where those read 10 to 345, and the readings are in it. Why it moves so much is still not established.

Every row on its own, the played tier first: `work/final/rows.ts`, one `checkEases` per row, 209 groups in `work/final/o/rows-60.txt`, folded here into the matrix's rows with the Elastic, Bounce and `.spring` cells under their row. **No row fails on any tier.** The last column is the worst reading off the IR's curve over the segment's delta, before any slack. Scalars and colours sit at 1e-8 or below. The 4.4e-2 on spatial rows is L-39's reading, a settling spring's 0.1 px segment, and 1.15e-2 on SHAPE a step of 2^-16 on a small delta.

| Row | Cells | Tracks | Keys | Compared | bit | handle | readback | exact | played | Readings | Failures | Worst reading off, of the delta |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1D Rotation | 37 | 37 | 305 | 4402 | 216 | 100 | 1614 | 1366 | 1106 | 801 | 0 | 1.83e-11 |
| 1D Opacity | 37 | 37 | 305 | 4402 | 216 | 100 | 1614 | 1366 | 1106 | 801 | 0 | 2.89e-11 |
| 2D Rect Size | 20 | 20 | 155 | 2900 | 224 | 96 | 1326 | 697 | 557 | 402 | 0 | 3.38e-11 |
| Spatial Position | 20 | 23 | 161 | 3526 | 1030 | 60 | 830 | 1034 | 572 | 411 | 0 | 4.38e-2 |
| Spatial Anchor | 20 | 20 | 242 | 5362 | 1540 | 36 | 1364 | 1517 | 905 | 663 | 0 | 4.38e-2 |
| Spatial Group Position | 20 | 20 | 242 | 4878 | 1056 | 36 | 1364 | 1517 | 905 | 663 | 0 | 4.38e-2 |
| Separated Position | 20 | 40 | 310 | 4464 | 224 | 96 | 1636 | 1394 | 1114 | 804 | 0 | 1.75e-11 |
| Scale | 20 | 20 | 155 | 3520 | 336 | 96 | 1834 | 697 | 557 | 402 | 0 | 2.90e-11 |
| COLOR Fill | 20 | 20 | 242 | 3426 | 88 | 36 | 1364 | 1033 | 905 | 663 | 0 | 6.82e-9 |
| SHAPE Path | 19 | 19 | 212 | 3008 | 88 | 36 | 1184 | 912 | 788 | 576 | 0 | 1.15e-2 |
| Time Remap | 20 | 20 | 155 | 2232 | 112 | 48 | 818 | 697 | 557 | 402 | 0 | 3.93e-8 |
| Effect Shadow Opacity | 20 | 20 | 155 | 2232 | 112 | 48 | 818 | 697 | 557 | 402 | 0 | 1.06e-10 |
| Animator Tracking | 20 | 20 | 155 | 2372 | 112 | 48 | 958 | 697 | 557 | 402 | 0 | 5.62e-12 |
| Animator Position | 20 | 20 | 242 | 5502 | 1540 | 36 | 1504 | 1517 | 905 | 663 | 0 | 4.38e-2 |
| Animator Scale | 20 | 20 | 155 | 3660 | 336 | 96 | 1974 | 697 | 557 | 402 | 0 | 3.83e-10 |
| Animator Fill | 20 | 20 | 242 | 3566 | 88 | 36 | 1504 | 1033 | 905 | 663 | 0 | 6.82e-9 |
| Selector Start | 20 | 20 | 155 | 2372 | 112 | 48 | 958 | 697 | 557 | 402 | 0 | 2.89e-11 |
| Selector End | 20 | 20 | 155 | 2372 | 112 | 48 | 958 | 697 | 557 | 402 | 0 | 2.53e-11 |
| Selector Offset | 20 | 20 | 155 | 2372 | 112 | 48 | 958 | 697 | 557 | 402 | 0 | 6.09e-12 |
| Stroke Width | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 1.20e-11 |
| COLOR Stroke | 10 | 10 | 135 | 1892 | 32 | 8 | 778 | 567 | 507 | 372 | 0 | 8.52e-10 |
| Dash Offset | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 1.70e-11 |
| Dash 1 | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 1.79e-11 |
| Gap 1 | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 8.12e-11 |
| Fill Opacity | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Gradient Start | 10 | 10 | 135 | 2702 | 572 | 8 | 778 | 837 | 507 | 372 | 0 | 4.38e-2 |
| Gradient End | 10 | 10 | 135 | 2702 | 572 | 8 | 778 | 837 | 507 | 372 | 0 | 4.38e-2 |
| Gradient Opacity | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Gradient Stroke Start | 10 | 10 | 135 | 2702 | 572 | 8 | 778 | 837 | 507 | 372 | 0 | 4.38e-2 |
| Gradient Stroke End | 10 | 10 | 135 | 2702 | 572 | 8 | 778 | 837 | 507 | 372 | 0 | 4.38e-2 |
| Gradient Stroke Opacity | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Rect Roundness | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 8.12e-11 |
| Trim Start | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 3.38e-11 |
| Trim End | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 3.38e-11 |
| Trim Offset | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 6.09e-12 |
| Group Opacity | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Animator Opacity | 10 | 10 | 106 | 1564 | 40 | 12 | 666 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Animator Rotation | 10 | 10 | 106 | 1564 | 40 | 12 | 666 | 455 | 391 | 285 | 0 | 1.69e-11 |
| Shadow Color | 10 | 10 | 135 | 1892 | 32 | 8 | 778 | 567 | 507 | 372 | 0 | 8.52e-10 |
| Shadow Direction | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 3.89e-11 |
| Shadow Distance | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 7.24e-11 |
| Shadow Softness | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 7.24e-11 |
| Blur Blurriness | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 7.24e-11 |
| Effect Fill Color | 10 | 10 | 135 | 1892 | 32 | 8 | 778 | 567 | 507 | 372 | 0 | 8.52e-10 |
| Effect Fill Opacity | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 3.93e-8 |
| Tint Black | 10 | 10 | 135 | 1892 | 32 | 8 | 778 | 567 | 507 | 372 | 0 | 1.02e-9 |
| Tint White | 10 | 10 | 135 | 1892 | 32 | 8 | 778 | 567 | 507 | 372 | 0 | 5.42e-9 |
| Tint Amount | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Tile Center | 10 | 10 | 135 | 2710 | 580 | 8 | 778 | 837 | 507 | 372 | 0 | 4.38e-2 |
| Tile Width | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Tile Height | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 2.89e-11 |
| Tile Output Width | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 8.78e-11 |
| Tile Output Height | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 8.78e-11 |
| Raw Scalar | 10 | 10 | 106 | 1494 | 40 | 12 | 596 | 455 | 391 | 285 | 0 | 7.24e-11 |
| Raw Point | 10 | 10 | 135 | 2710 | 580 | 8 | 778 | 837 | 507 | 372 | 0 | 4.38e-2 |
| Raw Color | 10 | 10 | 135 | 1892 | 32 | 8 | 778 | 567 | 507 | 372 | 0 | 8.52e-10 |
| TEXT_DOCUMENT | 1 | 1 | 2 | 11 | 0 | 0 | 4 | 7 | 0 | 0 | 0 | 0.00e+0 |
| Roving extra | 1 | 1 | 3 | 64 | 26 | 0 | 6 | 24 | 8 | 6 | 0 | 8.52e-5 |
| Hold both sides extra | 1 | 1 | 3 | 38 | 0 | 0 | 18 | 14 | 6 | 3 | 0 | 0.00e+0 |
| Hold one side, BEZIER in extra | 1 | 1 | 3 | 46 | 6 | 4 | 12 | 18 | 6 | 3 | 0 | 3.77e-14 |
| Hold one side, BEZIER out extr | 1 | 1 | 3 | 46 | 6 | 4 | 12 | 18 | 6 | 3 | 0 | 3.84e-14 |
| LINEAR in BEZIER out extra | 1 | 1 | 3 | 48 | 8 | 4 | 10 | 17 | 9 | 6 | 0 | 3.84e-14 |
| Asymmetric flags extra | 1 | 1 | 3 | 70 | 30 | 0 | 6 | 25 | 9 | 6 | 0 | 1.25e-5 |
| Zero-delta dimension extra | 1 | 1 | 2 | 50 | 24 | 4 | 4 | 13 | 5 | 3 | 0 | 3.84e-14 |
| Morph extra | 1 | 1 | 2 | 34 | 8 | 4 | 4 | 13 | 5 | 3 | 0 | 4.08e-6 |
| Selector Percent Start extra | 1 | 1 | 2 | 41 | 8 | 4 | 11 | 13 | 5 | 3 | 0 | 3.74e-14 |
| Selector Index Start extra | 1 | 1 | 2 | 37 | 8 | 4 | 7 | 13 | 5 | 3 | 0 | 3.84e-14 |
| Selector Words extra | 1 | 1 | 2 | 33 | 0 | 0 | 19 | 9 | 5 | 3 | 0 | 0.00e+0 |
| Baked spring extra | 1 | 1 | 23 | 504 | 138 | 0 | 138 | 139 | 89 | 66 | 0 | 4.38e-2 |
| Smooth bake extra | 1 | 1 | 16 | 254 | 0 | 0 | 96 | 97 | 61 | 45 | 0 | 8.95e-6 |
| Nested null | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.00e+0 |

### Final step 6, the reveal and UI Card

`work/final/step6.sh 60`, 11:29, load about 5.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/text-reveal.js --scene test/fixtures/ir/motion-example.aeir.json -o work/final/reveal.aeir.json` | 0 | |
| `aeb build ae work/final/reveal.aeir.json -o handoff/reveal-60 --frames 0,5,10,15,20,30` | 0 | |
| `aeb ae run handoff/reveal-60` | 0 | 1056 ms, 21 of 21 layers, 0 failed, only FONT_SYNC_FROZEN |
| `aeb evidence ingest handoff/reveal-60 --preview none` | 0 | |
| `aeb ae run handoff/reveal-60/aeb-export.jsx` | 0 | 1023 ms: 126 until AE reached the script, 897 running it |
| `aeb motion verify handoff/reveal-60` | 0 | `ease round trip: pass (3 track(s), 6 key(s), 108 comparisons (16 bit, 8 handle, 34 readback, 35 exact, 15 played), 0 skipped; played 3 of 3 segment(s), 9 reading(s), 0 segment(s) not judged)` |
| `aeb render`, `aeb verify work/final/reveal.aeir.json --against ae handoff/reveal-60/EVIDENCE -o work/final/reveal-verify` | 0, 0 | **6 of 6 frames**, degraded, 1 loss, the Spinner's collapse |
| `aeb import figma test/fixtures/figma/mcp/ui-card --source mcp -o work/final/ui-card.aeir.json` | 0 | degraded, 1 loss, 41 info |
| `aeb motion run test/motion/ui-card-entrance.js --scene work/final/ui-card.aeir.json -o work/final/ui-card-entrance.aeir.json` | 0 | |
| `aeb build ae work/final/ui-card-entrance.aeir.json -o handoff/ui-card-60 --frames 0,12,14,17,20,22,26,30,40,59` | 0 | |
| `aeb ae run handoff/ui-card-60` | 0 | 2567 ms, 65 of 65 layers, 0 failed, 14 text, 2 presets, only FONT_SYNC_FROZEN |
| `aeb evidence ingest handoff/ui-card-60 --preview none` | 0 | |
| `aeb ae run handoff/ui-card-60/aeb-export.jsx` | 0 | 6204 ms: 108 until AE reached the script, 6096 running it. 1 part, 2,601,060 bytes |
| `aeb motion verify handoff/ui-card-60` | 0 | `ease round trip: pass (39 track(s), 202 key(s), 4005 comparisons (248 bit, 76 handle, 2079 readback, 936 exact, 666 played), 10 skipped; played 157 of 157 segment(s), 471 reading(s), 0 segment(s) not judged)`. Skips: 7 TEXT_DOCUMENT, 3 zero-delta dimensions |
| `aeb render`, `aeb verify work/final/ui-card-entrance.aeir.json --against ae handoff/ui-card-60/EVIDENCE -o work/final/ui-card-verify` | 0, **1** | **9 of 10 frames on skottie-native.** Frame 12 fails, the open row of section 13 |
| `aeb verify ... -o work/final/ui-card-verify-ck --backend canvaskit` | 0 | 10 of 10 |

TEXT_ANIMATOR_FAILED, EASE_SPEED_READBACK and KEY_READBACK 0 on both. No `stopped-*.txt`.

The reveal:

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 13 of 13 | 1 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:12 0.1, -0.05 |
| 5 | pass | 0 of 28 | 0 | 13 of 13 | 2 of 3 | fig:12:11 0.609, 0.123 | -0.022, 0.012; 0 0 0 1 | fig:12:31 0.15, -0.1 |
| 10 | pass | 0 of 28 | 0 | 13 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | 0.019, -0.04; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 15 | pass | 0 of 28 | 0 | 13 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | 0, 0.003; 0 0 0 0 | fig:12:32 0.05, 0.15 |
| 20 | pass | 0 of 28 | 0 | 13 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | -0.036, -0.043; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 30 | pass | 0 of 28 | 0 | 13 of 13 | 3 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:32 0.1, 0.15 |

UI Card, skottie-native:

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 15 of 15 | 0 of 13 | cl:692DCZH9ZC0B0SHA3XDKV7HE5Z 0, 0 |  | fig:I6:60;6:4 0, 0 |
| 12 | FAIL | 31 of 28 | 1 | 16 of 16 | 1 of 14 | cl:3AN66RMXJJ1WSKCENTPAZ840RH -0.045, -0.073 |  | fig:6:19 0.15, -0.05 |
| 14 | pass | 4 of 28 | 0 | 16 of 16 | 2 of 14 | fig:6:8 -0.088, 0.023 |  | fig:6:10 0.2, -0.2 |
| 17 | pass | 4 of 28 | 0 | 16 of 16 | 2 of 14 | fig:6:8 -0.109, 0.02 |  | fig:6:10 -0.15, -0.1 |
| 20 | pass | 4 of 28 | 0 | 16 of 16 | 4 of 14 | fig:6:7 0.069, 0.05 |  | fig:6:23 0.05, -0.15 |
| 22 | pass | 4 of 28 | 0 | 18 of 18 | 6 of 14 | fig:6:7 0.067, 0.054 |  | fig:6:23 0.05, -0.2 |
| 26 | pass | 4 of 28 | 0 | 20 of 20 | 8 of 14 | fig:6:32 -0.003, -0.114 |  | fig:6:26 0.15, -0.25 |
| 30 | pass | 4 of 28 | 0 | 22 of 22 | 10 of 14 | fig:6:32 -0.04, -0.102 |  | fig:6:29 0.15, -0.25 |
| 40 | pass | 4 of 28 | 1 | 27 of 27 | 12 of 14 | cl:692DCZH9ZC0B0SHA3XDKV7HE5Z 0.132, 0.405 |  | fig:6:10 0.2, 0.05 |
| 59 | pass | 4 of 28 | 1 | 27 of 27 | 12 of 14 | cl:692DCZH9ZC0B0SHA3XDKV7HE5Z 0.128, 0.244 |  | fig:6:10 0.2, 0.05 |

**Frame 12 of UI Card** is what it has been since `ui-card-10`: window 31 of 28, `fig:6:9` over the ratio, `fig:6:10` the word NEW, 17 levels against the gate of 16, at about 5 px on a CT-off precomp rotated 15 degrees. Skottie draws those glyphs lighter than AE, the pill sits in the same place at the same size (`work/final/sbs/ui-badge.png`, 8x), and canvaskit passes the same frame at 4 of 28. No gate moved. It is not in the exit, whose document is section 7.

Opened with the Read tool, AE left of the preview:

- **Reveal** (`work/final/sbs/reveal.png`, frames 5, 10, 15, 20 at 2x): `To` and a faint `d`, then `Toda`, `Today` with `y` half in, and `$12.00` starting 8 frames behind it. The glyph the edge is inside fades the same way in both. At frame 20 only the last `0` is still to come in both.
- **UI Card** (`ui-a.png` frames 12, 20; `ui-b.png` frames 40, 59): banner, badge, chip, avatar, name with tracking settling, stats, tiles, progress at 41 and 72 percent, the button's colour and glow at the same places. The one visible difference at every frame is the subtitle, whose two runs collapse to the base style in the preview, the `BACKEND_CANNOT_SHOW` row in `fidelity.md`.

### Final step 7, first pass: the mutation found a tolerance wider than its ruling, so steps 2 to 6 above do not count

Run on `handoff/ease-matrix-60`, `motion-example-60`, `reveal-60`, `ui-card-60` and `final-offgrid-01`, with `work/final/mutate.ts`, which is `work/lc/mutate.ts` and one more section that moves every played reading on its own. On the first four every number stood. On the off-grid bundle, 19 of 843 moved readings passed, all at stretch 730, 0.05 on a 1-frame segment. Root cause: L-47 and contract section 4 give a reading the curve's travel over 1e-4 s, and `comparePlayed` gave it the key's time rule, 3.04e-4 s at 730, so the code was looser than the ruling, on a stretch no live run had read until step 1 of this stage. The same step reads 3.3e-5 s at worst there, so the room is not needed. Fix: `READING_SLACK` in `src/motion/played.ts`, L-50. A test in `test/motion/off-grid.test.ts` fails on the old line, in a copy with only that line turned back (`<scratchpad>/final-mut`): 1 of 19 fails. The change touches `aeb motion verify` and nothing that builds or exports, and it still changes the tree, so the run starts again from step 2 and the folders `*-60`, `*-61`, `final-tile-eased-01`, `final-stretch-01` and `off-*-01` do not count. Their logs are in `work/final/first/`.

## Final run, from step 2 again

The whole run on one tree, 11:32:50 to 11:40:01, `work/final/rerun.sh`, every launch through `node bin/aeb.js`, one at a time, `wait_ae_free.sh` reading 0 s before each. Load 3 to 8.

### Final step 2 again, build and check

`npm run build`: exit 0. `npm run check`: exit 0, tests 2009, pass 2008, fail 0, cancelled 0, skipped 1, 43 s; lint 0 errors, 2 warnings; ES3 gate 0 problems; `docs/commands.md` matches. `npm run build` twice: exit 0 both, 33 output files byte-identical by sha-256. Code fingerprint **`fe4db738fdb345d5`**.

### Final step 3 again, section 7 example, the six steps

Bundle `handoff/motion-example-70`, build 01M6C9MSMM54MDVVZNK5PRX1J8, `work/final/step3.sh 70`, the contract's six lines as written. Data chunks and `expected.export.json` identical to `-60` with the build id masked.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json` | 0 | 5 warn, 22 info. Warns: PARENT_REBASE_ANIMATED on Items 1 to 4, ISOLATE_INTERLEAVED on Card |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-70` | 0 | 4 info |
| `aeb ae run handoff/motion-example-70` | 0 | 820 ms, script 529 ms |
| `aeb evidence ingest handoff/motion-example-70 --preview none` | 0 | 1 warn (EVIDENCE_COMPARE_SKIPPED), 2 info |
| `aeb ae run handoff/motion-example-70/aeb-export.jsx` | 0 | **Export 2078 ms: 121 until AE reached the script, 1957 running it.** `export: read 0.2 s, serialize 0.2 s, slowest layer Menu 66 ms`. 1 part, 972,242 bytes |
| `aeb motion verify handoff/motion-example-70` | 0 | `ease round trip: pass (19 track(s), 171 key(s), 3581 comparisons (190 bit, 16 handle, 1976 readback, 775 exact, 624 played), 1 skipped; played 151 of 151 segment(s), 453 reading(s), 0 segment(s) not judged)` |

`EVIDENCE/run.decoded.json`: AE 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1. 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted fonts, 0 presets. `layers[*].failed` absent on all 23. One warning, FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0, so none to explain. No `stopped-*.txt`.

`ease-check.json`: tracks 19, keys 171, compared 3,581, bit 190, handle 16, readback 1,976, exact 775, played 624, failures 0, uncompared 0, pass true. Played 151 of 151 segments, 453 readings, 0 skipped, 0 unread. The 1 skip: `/transform/rotation` key 0, field handle, "no handles: an authored ae key, the bit tier covers it", `hero.rotation` with `ease.ae`.

### Final step 4 again, frames from a live build

`work/final/step4b.sh 71`: `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-71 --frames 0,6,12,15,18,24,30,36,42,45,48,54,59`: exit 0, identical to `-70` with the build id masked. `aeb ae run handoff/motion-example-71`: exit 0. `aeb evidence ingest handoff/motion-example-71 --preview none`: exit 0, 13 frames. `aeb render work/motion-example.aeir.json -o work/final/me-preview --frames <list>`: exit 0. `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-71/EVIDENCE -o work/final/me-verify`: **exit 0, 13 of 13 frames**, skottie-native, the default, degraded, 1 loss, the Spinner's collapse.

| Frame | Verdict | Window | Failing layers | Leaves | Text pass | Largest leaf centroid px | Dot centroid; edges | Largest text shift px |
|---:|---|---|---:|---:|---|---|---|---|
| 0 | pass | 0 of 28 | 0 | 14 of 14 | 1 of 3 | fig:12:11 0.609, 0.123 | 0.001, -0.043; 0 0 0 0 | fig:12:12 0.1, -0.05 |
| 6 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 1.74, 0.358 | 0, -0.027; 0 0 0 0 | fig:12:31 0.1, -0.2 |
| 12 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 2.796, 0.524 | -0.08, -0.043; -2 0 0 0 | fig:12:31 0.1, -0.15 |
| 15 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 2.698, 0.503 | -0.009, 0.023; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 18 | pass | 1 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 2.777, 0.516 | 0.008, 0.072; 0 0 0 0 | fig:12:32 0.1, 0.1 |
| 24 | pass | 0 of 28 | 0 | 14 of 14 | 3 of 3 | fig:12:11 1.646, -0.108 | 0.019, -0.078; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 30 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.002, 0; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 36 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.026, -0.081; 0 -1 0 0 | fig:12:32 0.1, 0.15 |
| 42 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.013, 0.073; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 45 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.006, 0.024; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 48 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | 0.07, -0.037; 0 0 2 0 | fig:12:32 0.1, 0.15 |
| 54 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.001, -0.076; 0 0 0 0 | fig:12:32 0.1, 0.15 |
| 59 | pass | 0 of 28 | 0 | 14 of 14 | 2 of 3 | fig:12:20 -0.106, -0.051 | -0.008, -0.077; 0 0 0 0 | fig:12:32 0.1, 0.15 |

The 13 AE PNGs of `-71` are byte-identical to those of `-61`, so the first pass's frame-by-frame reading stands on them. Opened again from `-71`, AE left of the preview (`work/final/sbs/me71-a.png` frames 12, 30, 42, 59; `me71-spin.png` frames 12, 30, 48 at 6x, AE the left three). Frame 12: Menu the cross, Items 2 and 3 past 100, Item 4 small, the `0` of `$12.00` past the card's edge. Frame 30: Header gone, Hero level, tracking settled, Fab on its arc, the dot at the bottom. Frames 42 and 59, after the items land: four Items level, Fab half faded then gone, Hero square, the dot just short of a full turn. Spinner: upper right, bottom, upper left, on the same pixels in both. The two disagree only on text weight, `$12.00` heavier in AE.

### Final step 5 again, the ease matrix

Bundle `handoff/ease-matrix-70`, build 01M6C9N0TXFCP1Y49DV1XRSCHZ, `work/final/step5.sh 70`, in the background.

| Command | Exit | Reading |
|---|---:|---|
| `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-70` | 0 | |
| `aeb ae run handoff/ease-matrix-70` | 0 | 78,212 ms, script 75,474 ms |
| `aeb evidence ingest handoff/ease-matrix-70 --preview none` | 0 | |
| `aeb ae run handoff/ease-matrix-70/aeb-export.jsx` | 0 | **Export 187,278 ms: 98 until AE reached the script, 187,180 running it.** `export: read 2.7 s, serialize 4.9 s, slowest layer SHAPE Path back inBack 362 ms`. 12 parts, 13.8 to 14.1 MB each |
| `aeb motion verify handoff/ease-matrix-70` | 0 | `ease round trip: pass (820 track(s), 8237 key(s), 132914 comparisons (12556 bit, 1572 handle, 49303 readback, 39181 exact, 30302 played), 164 skipped; played 7356 of 7356 segment(s), 22068 reading(s), 0 segment(s) not judged)` |

`run.decoded.json`: 798 layers, 798 built, 0 failed, 0 skipped, 164 text, 0 substituted fonts, 60 presets, 0 preset failures. One warning, FONT_SYNC_FROZEN, and this time no COMMAND_UNVERIFIED. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0. No `stopped-*.txt`.

`ease-check.json`: failures 0, uncompared 0, pass true. Skipped 164: 132 handle on an authored `ae` key, 26 handle on a zero-delta dimension, 2 TEXT_DOCUMENT eases, 1 `t`, 1 eases and 2 handle on the roving key, each a reason contract section 4 lists. Played 7,356 of 7,356 segments, 22,068 readings, 0 skipped, 0 unread.

Every row on its own, the played tier first: `work/final/rows.ts`, one `checkEases` per row, 209 groups, 208 with keys, in `work/final/o/rows-70.txt`, **0 failures on every row and every tier**. `diff` of that file with the first pass's, past its first line, prints nothing, so the row table under the first pass is this run's table to the digit. No row failed, so no root cause is owed.

### Final step 6 again, the reveal and UI Card

`work/final/step6.sh 70`.

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/text-reveal.js --scene test/fixtures/ir/motion-example.aeir.json -o work/final/reveal.aeir.json` | 0 | |
| `aeb build ae work/final/reveal.aeir.json -o handoff/reveal-70 --frames 0,5,10,15,20,30` | 0 | |
| `aeb ae run handoff/reveal-70` | 0 | 1035 ms, 21 of 21 layers, 0 failed, only FONT_SYNC_FROZEN |
| `aeb evidence ingest handoff/reveal-70 --preview none` | 0 | |
| `aeb ae run handoff/reveal-70/aeb-export.jsx` | 0 | 1081 ms: 121 until AE reached the script, 960 running it |
| `aeb motion verify handoff/reveal-70` | 0 | `ease round trip: pass (3 track(s), 6 key(s), 108 comparisons (16 bit, 8 handle, 34 readback, 35 exact, 15 played), 0 skipped; played 3 of 3 segment(s), 9 reading(s), 0 segment(s) not judged)` |
| `aeb render`, `aeb verify work/final/reveal.aeir.json --against ae handoff/reveal-70/EVIDENCE -o work/final/reveal-verify` | 0, 0 | **6 of 6 frames**, degraded, 1 loss, the Spinner's collapse |
| `aeb import figma test/fixtures/figma/mcp/ui-card --source mcp -o work/final/ui-card.aeir.json` | 0 | degraded, 1 loss, 41 info |
| `aeb motion run test/motion/ui-card-entrance.js --scene work/final/ui-card.aeir.json -o work/final/ui-card-entrance.aeir.json` | 0 | |
| `aeb build ae work/final/ui-card-entrance.aeir.json -o handoff/ui-card-70 --frames 0,12,14,17,20,22,26,30,40,59` | 0 | |
| `aeb ae run handoff/ui-card-70` | 0 | 2473 ms, 65 of 65 layers, 0 failed, 14 text, 2 presets, only FONT_SYNC_FROZEN |
| `aeb evidence ingest handoff/ui-card-70 --preview none` | 0 | |
| `aeb ae run handoff/ui-card-70/aeb-export.jsx` | 0 | 5796 ms: 116 until AE reached the script, 5680 running it |
| `aeb motion verify handoff/ui-card-70` | 0 | `ease round trip: pass (39 track(s), 202 key(s), 4005 comparisons (248 bit, 76 handle, 2079 readback, 936 exact, 666 played), 10 skipped; played 157 of 157 segment(s), 471 reading(s), 0 segment(s) not judged)` |
| `aeb render`, `aeb verify work/final/ui-card-entrance.aeir.json --against ae handoff/ui-card-70/EVIDENCE -o work/final/ui-card-verify` | 0, **1** | **9 of 10 frames on skottie-native.** Frame 12 fails as it did in the first pass and every run since `ui-card-10`: window 31 of 28, `fig:6:9` over the ratio, `fig:6:10` NEW 17 levels against 16, at about 5 px on a CT-off precomp rotated 15 degrees |
| `aeb verify ... -o work/final/ui-card-verify-ck --backend canvaskit` | 0 | 10 of 10 |

TEXT_ANIMATOR_FAILED, EASE_SPEED_READBACK and KEY_READBACK 0 on both, no `stopped-*.txt`. The frame tables are the first pass's. Opened from these bundles, AE left of the preview: `work/final/sbs/ui70.png`, frames 20 and 59, and `reveal70.png`, frames 5 and 15 at 2x. Same picture, the two-run subtitle the one visible difference, a `BACKEND_CANNOT_SHOW` row of `fidelity.md`, and text weight. Frame 12 of UI Card stays a failed frame: it is not in the exit, whose document is section 7, and no gate moved.

### The cases of step 1, on this tree

Each again, with new folders, so the readings above are also this tree's. Every `aeb motion verify` exit 0, each with the counts step 1 gave: `final-sv-02` 84 comparisons, `final-lot-02` 50, `final-word-02` 34, `final-sq-02` 757, `final-retime-02` 812, `final-tr2-02` 838, `final-offgrid-02` 5,586 with 843 readings under the tighter rule, `final-expr-03` 114, `final-frac-02` 162. `aeb verify --against ae`: 4 of 4, 4 of 4, 4 of 4, 6 of 6, and the same two failed frames, 5 of 6 on `final-retime-02` and 7 of 8 on `final-tr2-02`, exit 1 on those two. Each failed frame is `» Motion Card bg` with step 1's numbers, and those two bundles are not in the exit.

### Final step 7 again, can the gates fail on these bundles

`work/final/mutate.ts`. Every BEZIER speed and influence one ulp both ways, each on its own layer, then each other field on every key, then each played reading alone. Exit 0 on all five, full output `work/final/o/mutate-*.txt`.

| Bundle | Numbers | Tries | Caught | Passed by rule | Unexplained |
|---|---:|---:|---:|---|---:|
| `handoff/ease-matrix-70` | 4,428 | 8,856 | 8,637 | 219: 128 auto-Bezier (`Smooth bake`, L-4), 83 percent trip (L-1, L-20), 8 roving (6.5 step 8) | 0 |
| `handoff/motion-example-70` | 40 | 80 | 80 | none | 0 |
| `handoff/reveal-70` | 16 | 32 | 32 | none | 0 |
| `handoff/ui-card-70` | 176 | 352 | 350 | 2, percent trip | 0 |
| `handoff/final-offgrid-02` | 560 | 1,120 | 1,101 | 19, percent trip | 0 |

The whole-document sample of 60 agrees with the own-layer shortcut, 0 disagreements on every bundle: on the matrix 59 caught and 1 passed, `Smooth bake` key 6 influence, auto-Bezier; on off-grid 58 and 2, both percent trip.

Every other field moved past its tolerance, every key: 46,484 tries on the matrix, 904 on section 7, 32 on the reveal, 976 on UI Card, nothing passed. On `final-offgrid-02` 1,872 tries, 38 passed, all `t` + 2e-4 s on a stretch 730 layer, inside L-47's 3.04e-4 s, listed one by one with `work/final/mutate-all.ts`.

**The played tier, one reading at a time**, a hundredth of the segment's delta and at least 0.05, a vertex 0.01: 22,068 on the matrix, 453 on section 7, 9 on the reveal, 471 on UI Card, 843 on off-grid, **23,844 tries, 0 passed.** The 19 that passed on off-grid in the first pass are L-50, and are gone. A one-frame shift of the IR against these readings (`work/final/shift.ts`): matrix 819 of 819 moving tracks, 30,211 of 30,302 rows, the rest a spring's flat stretch; section 7 19 of 19, 623 of 624; reveal 3 of 3, 15 of 15; UI Card 37 of 37, 663 of 666. The edges either side of each tolerance on the matrix read as before, and two are stronger now: 0.02 on `v`, inside readback and handle, is caught by `played`, and 1.1e-4 s on `t` fails `t`, `keyTime` and all three readings. L-38's fault with `expected` and `actual` moved together: 4 of 4.

**On real After Effects, a build with a known wrong curve.** `work/final/wrong.sh 02`: a scratch copy of this tree with `trackSpeedUnit` returning 1, so L-38 and L-40 are both off, and the build, the runtime and the gate all come from the copy. `work/final/right.sh 02` is the same two documents on this tree.

| Document | Right build | Wrong build | Stored tiers on the wrong build | Played on the wrong build |
|---|---|---|---|---|
| Tile Center eased on five layer kinds | `handoff/final-tile-eased-02`: `aeb motion verify` exit 0, 262 comparisons, 0 failures | `handoff/off-tile-eased-02`: **exit 1**, 256 comparisons | bit 80, handle 20, readback 32, exact 94: **0 failures in 226** | **4 failures of 30**, Hero and Label: 144.21 read where the curve asks 141.28 at a quarter, 2.93 px, 148.87 and 148.59 at a half |
| 216 stretched and offset layers | `handoff/final-stretch-02`: exit 0, 8,496 comparisons, 0 failures | `handoff/off-stretch-02`: **exit 1**, 8,184 comparisons | bit 2,128, handle 608, exact 2,776: **0 failures**. Readback 74 of 1,592, every one a LINEAR speed AE derives, 40 reading 80 | **226 failures of 1,080**: Opacity 54.76 read where the curve asks 63.02 |

Build, run, ingest and export exit 0 on both wrong builds, as a real one would. The numbers AE stored agree with themselves, and only what it plays gives them away.

### Final step 8, the run in one place

| Item | Value |
|---|---|
| After Effects | 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1 (`run.decoded.json`) |
| Node | v25.9.0 |
| Git | 1535e4a with uncommitted changes, committed as 0100dca with the fingerprint unchanged |
| Fingerprint | `fe4db738fdb345d5` at step 2, read again after step 9: the same |
| Handoff folders that count | `handoff/motion-example-70` (the gate), `-71` (13 frames), `handoff/ease-matrix-70`, `handoff/reveal-70`, `handoff/ui-card-70`, `handoff/final-tile-eased-02`, `handoff/final-stretch-02`, the nine `final-*` cases of "The cases of step 1", and in `<scratchpad>/final-off` `handoff/off-tile-eased-02`, `handoff/off-stretch-02` |
| Handoff folders that do not, on code that moved | `motion-example-60`, `-61`, `ease-matrix-60`, `reveal-60`, `ui-card-60`, `final-tile-eased-01`, `final-stretch-01`, `final-*-01`, `final-expr-01`, `-02` |

| Bundle | Layers built / failed | Tracks | Keys | Compared | bit | handle | readback | exact | played | Readings | Skipped | Failures | Uncompared | Export, launcher | Export, script |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `motion-example-70` | 23 / 0 | 19 | 171 | 3,581 | 190 | 16 | 1,976 | 775 | 624 | 453 | 1 | 0 | 0 | 2.1 s | 2.0 s |
| `ease-matrix-70` | 798 / 0 | 820 | 8,237 | 132,914 | 12,556 | 1,572 | 49,303 | 39,181 | 30,302 | 22,068 | 164 | 0 | 0 | 187.3 s | 187.2 s |
| `reveal-70` | 21 / 0 | 3 | 6 | 108 | 16 | 8 | 34 | 35 | 15 | 9 | 0 | 0 | 0 | 1.1 s | 1.0 s |
| `ui-card-70` | 65 / 0 | 39 | 202 | 4,005 | 248 | 76 | 2,079 | 936 | 666 | 471 | 10 | 0 | 0 | 5.8 s | 5.7 s |

Frames: section 7 13 of 13, reveal 6 of 6, UI Card 9 of 10 on skottie-native and 10 of 10 on canvaskit.

**Every fix of this stage, with its root cause.**

1. **L-49, a keyed track with an expression.** `valueAtTime(t, false)` is the value after the expression, so the played tier held `wiggle`'s output to the keys' curve and failed a right build, 99.42 read for 103.54. `aeb-export.jsx` reads `true`. Read on AE both ways. Nothing else moved on any row of the matrix.
2. **L-50, a reading off the grid.** `comparePlayed` gave a reading the key's time rule where L-47 and section 4 say 1e-4 s, three times the room at stretch 730. Found by this stage's own one-reading mutation, after the first live read of a short segment put the need at 3.3e-5 s. `READING_SLACK`. A tolerance got tighter and none got looser.

No other tolerance moved. `GEOMETRY_GATES`, `TEXT_GATES`, `TEXT_STRENGTH` and the `t` rule stand.

Launches: all through `node bin/aeb.js`, one at a time. No modal, no LAUNCH_NO_ANSWER, no LAUNCH_BUSY. The Mac stayed awake, and the wall clock ran with no jump.

Not run in this stage: `--backend canvaskit` and `--backend browser` on section 7's frames; Windows; Node 22; AE 25.1, 24.6, 24.0; the 200-layer export; a negative stretch; footage under an effect's Point param; the two cases that need a person, `count windows` on a slow start and the export palette watched by hand. The matrix still holds no stretched layer, no offset layer, no rate but 30 and no keyed squircle size, so `final-stretch-02`, `final-offgrid-02` and `final-sq-02` carry those here and a matrix run alone would not.

### Final step 9, last build and check

`npm run build`: exit 0, and `cmp` of the 33 output files' hashes against the tree the run used: exit 0, nothing moved. `npm run check`: exit 0, tests 2009, pass 2008, fail 0, cancelled 0, skipped 1, todo 0, 43 s; lint 0 errors, 2 warnings; ES3 gate 38 files, 0 problems; `docs/commands.md` matches. Code fingerprint after it: **`fe4db738fdb345d5`**, the one this run started on at step 2. No `report.json` or `report.md` under `src` or `test/fixtures`.

Where After Effects was left, 11:43: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0, wrote `state_dirty-false_items-44_file-off-stretch.aep.png`: saved, ours, not dirty. `~/.aeb/launch.lock` absent, 0 osascript running.

### Final result

**The Phase 2 exit passes on this tree, and it did not pass on the tree this stage started from.** Every step below ran on one tree, `fe4db738fdb345d5`.

| Step | Result |
|---|---|
| 1, cases the repairs left | All read but `count windows` on a slow start, which needs a person. L-49 found. Short segments off the grid stand: 843 readings, worst 3.3e-5 s. Two journey bundles fail one frame each on a right picture, recorded, not in the exit |
| 2, build, check, rebuild | exit 0; 2009 tests, 2008 pass, 0 fail, 1 skipped; byte-identical |
| 3, section 7, six steps | every command exit 0; 19 tracks, 171 keys, 3,581 comparisons, 624 played, 0 failures; export 2.1 s |
| 4, frames against AE | exit 0, 13 of 13 on skottie-native; frames read, Spinner and landed items included |
| 5, ease matrix | every command exit 0; 820 tracks, 8,237 keys, 132,914 comparisons, 30,302 played, 0 failures; 208 keyed groups alone, 0 failures each; export 187.3 s |
| 6, reveal and UI Card | every six-step command exit 0; 108 and 4,005 comparisons, 0 failures; reveal 6 of 6 frames; UI Card **9 of 10 on skottie-native**, frame 12, the open row, and 10 of 10 on canvaskit |
| 7, the gates can fail | First pass found L-50, and the run started again. Then 8,637 of 8,856 one-ulp moves caught on the matrix, 219 by rule, 0 unexplained; 80 of 80; 32 of 32; 350 of 352; 23,844 of 23,844 single readings; 48,396 of 48,396 past tolerance. On real AE a wrong curve exits 1 with 0 failures in the 226 stored comparisons and 4 played rows, and on stretched layers with bit, handle and exact at 0 failures and 226 played rows |
| 9, last build and check | exit 0, 2009 tests, 2008 pass, 0 fail, 1 skipped; same fingerprint |

## Last run

The seventh review's last stage, 2026-11-01, from the repo, every launch through `node bin/aeb.js`, one at a time. Written step by step, so a line here was true when it was written. Base: dd70934 with uncommitted changes, later committed as 9ad7b7f. Scripts in `work/last/`.

State check before the first launch, 14:05: `aeb ae run <scratchpad>/aestate/state.jsx` exit 0 after 348 ms, wrote `state_dirty-false_items-13_file-motion-example.aep.png`: saved, not dirty, ours. No `launch.lock`, no osascript running.

### Last step 1, first pass, and why the run started again

`work/last/step1.sh a`: `npm run build` exit 0, `npm run check` exit 0, tests 2088, pass 2087, fail 0, skipped 1, `npm run typecheck:extract` exit 0, two more builds exit 0, 33 output files byte-identical. Fingerprint `573753c46387d9e1`. That tree is not the one the run closed on.

Steps 4 and 5 were read first on that tree, so that a change to the exporter would not cost a whole run. Step 5 found one.

**The static twin of L-49 is real.** `handoff/last-xc-01`, built with `--allow-expressions`: an animator's Opacity 40 under `value + 30`, a selector's Start 10 under `value + 5` and End 90 under `value - 5`, on Inter text from `comp.add.text`, the expressions patched into the IR because no verb sets one (`work/last/x-patch.mjs`). Build, run, ingest and export exit 0, `aeb motion verify` **exit 1 on a right build**, 3 failures of 328: `/animators/0/props/opacity` 40 expected and 70 read, `/selectors/0/start` 10 and 15, `/selectors/0/end` 90 and 85, all field `static`. A leaf no row compares went out wrong the same way and passed: the Ellipse's Rotation 15 under `value + 10` as 25, its Scale 80 under `value + [5, 5]` as 85. L-61: where an expression is running the exporter reads `valueAtTime(0, true)`. The change is in `AEB.X.readProp`, and `diff` of the old and new `aeb-export.jsx` shows nothing outside it. The fake now answers `value` after a running expression too, and the old exporter on the new fake fails `test/motion/static-expression.test.ts` with the same three rows, 47 for 40, 17 for 10, 97 for 90. On the frozen `dd70934` itself, with its own fake, the test's second case fails and its first is a control: that fake cannot show this.

The first read of step 4 on that tree, `work/last/expr-row.sh 01`, bundles `handoff/last-xa-01` and `last-xb-01`, gave the answers the run below repeats, and the keyed readings were not touched by L-61.

### Last step 1, the tree the run closed on

`work/last/step1.sh b`: `npm run build` exit 0. `npm run check` exit 0: tests 2090, pass 2089, fail 0, cancelled 0, skipped 1, todo 0, 62 s; lint 0 errors, 2 warnings; ES3 gate 38 files, 0 problems; `docs/commands.md` matches. `npm run typecheck:extract` exit 0. `npm run build` twice: exit 0 both, `cmp` of the 33 output files' hashes exit 0. Code fingerprint **`e8b639b22e53304b`**. No `report.json` or `report.md` under `src` or `test/fixtures`.

### Last step 2, every document of the final run on this code

`work/last/step2.sh`: every script and scene of the final run into `work/last/ir`, every bundle into `work/last/rb` under its live name with its live flags, against the live bundle with the build id and hash masked (`work/last/cmp-bundle.cjs`, log `work/last/step2.log`). Every `aeb motion run`, `aeb import` and `aeb build ae` exit 0, so **the `parentTo` refusal of L-54 stopped no script, and `from().to()` of L-55 and L-59 changed none**.

| Document | Live bundle | Data chunks and `expected.export.json` |
|---|---|---|
| Section 7, matrix, reveal | `motion-example-70`, `ease-matrix-70`, `reveal-70` | identical, 3, 14 and 3 files |
| UI Card | `ui-card-70` | `data.00` differs in `meta.created`, the clock of the import, and in nothing else; the other 2 identical. It runs live in step 3 anyway |
| `sv`, `word`, `sq`, `retime`, `tr2` | `final-sv-02`, `final-word-02`, `final-sq-02`, `final-retime-02`, `final-tr2-02` | identical, 3 files each |
| `lot` | `final-lot-02` | `data.00` differs in `meta.created` and in the path of my copy of `lot.json`, and in nothing else. The rule says a difference runs live, so `handoff/final-lot-03` |
| Off the grid, expression, fractional height, stretch, tile | `final-offgrid-02`, `final-expr-03`, `final-frac-02`, `final-stretch-02`, `final-tile-eased-02` | identical, 3, 3, 3, 4 and 3 files |

The exporter's text differs on every bundle by L-61's lines and no others, as step 5 changed it. `lib/` is identical. Those exports stand: only a static leaf under a running expression reads differently, and none of the 15 holds one.

Every live export again under the new gate, `aeb motion verify <bundle> -o work/last/o/re/<bundle>`, `work/last/reverify.log`: 15 of 15 exit 0, 0 failures on each. `motion-example-70` 4,753 comparisons, `ease-matrix-70` 161,300, `reveal-70` 1,397, `ui-card-70` 6,946, `final-sv-02` 296, `final-lot-02` 121, `final-word-02` 253, `final-sq-02` 1,263, `final-retime-02` 1,234, `final-tr2-02` 1,342, `final-offgrid-02` 6,961, `final-expr-03` 1,369, `final-frac-02` 1,425, `final-stretch-02` 14,646, `final-tile-eased-02` 1,570. Against the final run these counts are up by each one's leaves in `exact`, L-51's rows, and in nothing else.

**`handoff/final-lot-03`**, the one a difference sent to AE, through `work/final/case.sh`: every command exit 0, `aeb motion verify` exit 0, 121 comparisons as above, `aeb verify --against ae` exit 0, 4 of 4.

### Last step 3, the four bundles

`work/last/run.sh`, 14:14:06 to 14:20:06, every launch through `node bin/aeb.js`, one at a time, `work/last/guard.sh` before each batch, `wait_ae_free.sh` reading 0 or 1 s before each. Load 7 to 13. Fingerprint read at both ends: `e8b639b22e53304b`.

**Section 7, the contract's six lines as written**, `work/final/step3.sh 80`, bundle `handoff/motion-example-80`, build 01M6CJTRPXPX2KFV78KCVA7YSW:

| Command | Exit | Reading |
|---|---:|---|
| `aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json` | 0 | |
| `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-80` | 0 | Data chunks and `expected.export.json` identical to `-70` with build id and hash masked |
| `aeb ae run handoff/motion-example-80` | 0 | 2,186 ms |
| `aeb evidence ingest handoff/motion-example-80 --preview none` | 0 | |
| `aeb ae run handoff/motion-example-80/aeb-export.jsx` | 0 | **Export 2,385 ms: 143 until AE reached the script, 2,242 running it.** 1 part, 972,234 bytes |
| `aeb motion verify handoff/motion-example-80` | 0 | `ease round trip: pass (19 track(s), 171 key(s), 4753 comparisons (190 bit, 16 handle, 1976 readback, 1947 exact, 624 played), 1 skipped; played 151 of 151 segment(s), 453 reading(s), 0 segment(s) not judged)` |

`run.decoded.json`: AE 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1, 23 layers, 23 built, 0 failed, 0 skipped, 3 text, 0 substituted, one warning, FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0. No `stopped-*.txt`. `ease-check.json`: failures 0, uncompared 0, pass true.

**Frames.** `work/final/step4b.sh 81`: `aeb build ae work/motion-example.aeir.json -o handoff/motion-example-81 --frames 0,6,12,15,18,24,30,36,42,45,48,54,59` exit 0, identical to `-70` masked; `aeb ae run` exit 0; `aeb evidence ingest --preview none` exit 0; `aeb render` exit 0; `aeb verify work/motion-example.aeir.json --against ae handoff/motion-example-81/EVIDENCE -o work/final/me-verify`: **exit 0, 13 of 13 frames**, skottie-native, windows 0 of 28 but frame 18 at 1, as on `-71`. The 13 AE PNGs are byte-identical to `-71`'s by `cmp`, so its reading of the frames stands on them.

**The ease matrix's five**, `work/final/step5.sh 80`, bundle `handoff/ease-matrix-80`, build 01M6CJV1VVBW7XHPC9R3GW97NH:

| Command | Exit | Reading |
|---|---:|---|
| `aeb build ae test/fixtures/ir/ease-matrix.aeir.json -o handoff/ease-matrix-80` | 0 | Identical to `-70` masked, 14 files |
| `aeb ae run handoff/ease-matrix-80` | 0 | 75,281 ms |
| `aeb evidence ingest handoff/ease-matrix-80 --preview none` | 0 | |
| `aeb ae run handoff/ease-matrix-80/aeb-export.jsx` | 0 | **Export 114,338 ms: 98 until AE reached the script, 114,240 running it.** `export: read 3.3 s, serialize 5.4 s, slowest layer SHAPE Path back inBack 607 ms`. 12 parts, 13.8 to 14.1 MB each |
| `aeb motion verify handoff/ease-matrix-80` | 0 | `ease round trip: pass (820 track(s), 8237 key(s), 161300 comparisons (12556 bit, 1572 handle, 49303 readback, 67567 exact, 30302 played), 164 skipped; played 7356 of 7356 segment(s), 22068 reading(s), 0 segment(s) not judged)` |

`run.decoded.json`: 798 layers, 798 built, 0 failed, 164 text, 0 substituted, 60 presets, 0 preset failures, only FONT_SYNC_FROZEN. TEXT_ANIMATOR_FAILED 0, EASE_SPEED_READBACK 0, KEY_READBACK 0. No `stopped-*.txt`. Every row alone, `work/final/rows.ts`, 209 groups, 208 with keys, `work/last/o/rows-80.txt`: **0 failures on every row and every tier**, and against `-70`'s table only the `compared` and `exact` columns moved, on every row, by L-51's rows.

**Reveal and UI Card**, `work/final/step6.sh 80`. Every command exit 0 but the one that says:

| Bundle | `aeb ae run` | Export | `aeb motion verify` | `aeb verify --against ae` |
|---|---|---|---|---|
| `handoff/reveal-80` | 1,842 ms, 21 of 21 layers | 1,616 ms | exit 0, 1,397 comparisons (16 bit, 8 handle, 34 readback, 1,324 exact, 15 played), 0 skipped, played 3 of 3, 9 readings | **exit 0, 6 of 6 frames**, identical PNGs to `-70` |
| `handoff/ui-card-80` | 6,190 ms, 65 of 65 layers, 14 text, 2 presets | 9,004 ms | exit 0, 6,946 comparisons (248 bit, 76 handle, 2,079 readback, 3,877 exact, 666 played), 10 skipped, played 157 of 157, 471 readings | **exit 1, 9 of 10 on skottie-native**, frame 12, window 31 of 28, the open row; `--backend canvaskit` exit 0, 10 of 10; identical PNGs to `-70` |

TEXT_ANIMATOR_FAILED, EASE_SPEED_READBACK and KEY_READBACK 0 on both, only FONT_SYNC_FROZEN, no `stopped-*.txt`.

### Last step 4, the expression row on real After Effects

`work/last/expr-row.sh 02`. The documents are `work/last/xa.js` on the `sv` scene, patched by `work/last/x-patch.mjs` with static Rotations: Inter text from `comp.add.text` and the Ellipse, each with a keyed Position, a keyed Opacity and a static Rotation. The scratch edits are `work/last/jsx/edit-*.jsx`: `es3-gate` 4 files, 0 problems, each does nothing unless the open project is that bundle's, and touches one comp. Every launch came back with exit 0.

| Step | Bundle | `aeb motion verify` | Rows |
|---|---|---|---|
| Control, the five steps | `handoff/last-xa-02` | **exit 0**, 387 comparisons (56 bit, 16 handle, 16 readback, 279 exact, 20 played), 12 readings | 0 |
| `value + [200, 0]` on both keyed Positions, `value + 200` on both static Rotations, by a script in AE, then the bundle's `aeb-export.jsx` | same | **exit 1**, 387 comparisons | 4, all `exact`, field `expression`: `expected null actual "value + [200, 0]"`, `expected null actual "value + 200"`. Every other tier at 0 failures |
| Control under `wiggle(2, 10)` on both keyed Positions, `--allow-expressions` | `handoff/last-xb-02` | **exit 0**, 387 comparisons, 12 readings | 0 |
| The Ellipse's text changed to `wiggle(3, 10)` | same | **exit 1** | 1: `expected "wiggle(2, 10)" actual "wiggle(3, 10)"` |
| Removed, `expression = ''` | same | **exit 1** | 1: `expected "wiggle(2, 10)" actual null` |
| Set back and `expressionEnabled = false` | same | **exit 1** | 1: `expected "wiggle(2, 10)" actual null`: disabled reads as removed, as L-51 says |

**`played` stayed on the keys.** `work/last/expr-read.ts`, the control's export against the stray one, leaf by leaf, 219 leaves: all 4 `played` blocks and all 4 key lists byte-identical, no `value` different. Played on the Ellipse's first segment: [274.33, 175.75], [240.00, 150.00], [205.67, 124.25] in both, where the expression adds 200 px across. The static Rotations went out as 15 and -5 under `value + 200`, by L-61. On `last-xb-02` that segment reads the same three under `wiggle(2, 10)`, `wiggle(3, 10)`, no expression and a disabled one, all four exports. So the text row is the gate's one sight of an expression, on real AE as on the crafted exports.

The first read of this table, `last-xa-01` and `last-xb-01` on the tree before L-61, printed the same rows.

### Last step 5, the static twin of L-49

The defect is above, under step 1. On this tree `handoff/last-xc-02`, `ALLOW=1 work/final/six.sh`, the same document with three multi-line expressions added: **`aeb motion verify` exit 0**, 2 tracks, 4 keys, 328 comparisons (28 bit, 8 handle, 16 readback, 266 exact, 10 played), 0 failures. `work/last/expr-read.ts` on its export:

| Leaf | Expression | `value` under it |
|---|---|---|
| Text Opacity | `value + 30` | 40 |
| Percent Start | `value + 5` | 10 |
| Percent End | `value - 5` | 90 |
| Ellipse Rotation | `value + 10` | 15 |
| Ellipse Scale | `var a = 5;\nvalue + [a, a]` | 80, 80, 100 |
| Word Rotation | `var r = 2;\r\nvalue + r` | -5 |
| Ellipse Position, keyed | `var d = 1;\nvalue + [d, 0]` | keys |

Each text is byte for byte what the build wrote: the row is exact, and it passed. So AE gives a multi-line expression back as written, both line ends, which `phase2-live-cases.md` had open.

### Last step 6, the pass is shown to fail

`work/last/mutate.ts` is `work/final/mutate.ts` with one more section: on every leaf the exporter walks, keyed and static, a stray expression, and where the build wrote one the text a character off and gone; on every static a text animator holds, a move past readback. Every run exit 0, full output `work/last/o/mutate-*.txt`. `last-xb-02` is read on its control export, its first group, since its newest fails before anything moves.

| Bundle | One ulp, tries | Caught | Passed by rule | Unexplained |
|---|---:|---:|---|---:|
| `handoff/ease-matrix-80` | 8,856 | 8,637 | 219: 128 auto-Bezier (L-4), 83 percent trip (L-1, L-20), 8 roving | 0 |
| `handoff/motion-example-80` | 80 | 80 | none | 0 |
| `handoff/reveal-80` | 32 | 32 | none | 0 |
| `handoff/ui-card-80` | 352 | 350 | 2, percent trip | 0 |
| `handoff/final-offgrid-02` | 1,120 | 1,101 | 19, percent trip | 0 |

Whole-document sample of 60: 0 disagreements on every bundle. Every other field past its tolerance, every key: 46,484 on the matrix, 904 on section 7, 32 on the reveal, 976 on UI Card, **48,396 tries, 0 passed**. On `final-offgrid-02` 1,872 tries, 38 passed, all `t` + 2e-4 s at stretch 730, inside L-47's rule. One reading at a time: 22,068, 453, 9, 471, and 843 on off-grid, **23,844 tries, 0 passed**.

| New rows | Bundle | Tries | Passed |
|---|---|---:|---:|
| `expression`, stray, every leaf | `ease-matrix-80`, `motion-example-80`, `reveal-80`, `ui-card-80` | 28,386, 1,172, 1,289, 2,941: **33,788** | **0** |
| `expression`, stray | `final-offgrid-02`, `final-expr-03`, `last-xb-02`, `last-xc-02` | 1,375, 1,254, 217, 229 | 0 |
| `expression`, a character off | `final-expr-03`, `last-xb-02`, `last-xc-02` | 1, 2, 7 | 0 |
| `expression`, removed | the same | 1, 2, 7 | 0 |
| `static`, past readback | `ease-matrix-80`, `motion-example-80`, `reveal-80`, `ui-card-80`, `last-xc-02` | 1,956, 24, 24, 12, 13 | 1,467, 18, 18, 9, 9 |

Every `static` move that passed is on a leaf no row names, listed by name from the same run: a selector's other triple (Index Start, End and Offset on percent units, and the Percent triple on the one selector counting by index), Max Amount, Smoothness, Ease High and Low, Randomize Order, Random Seed. The IR has no field for them, the build never writes them, and contract section 4's row does not claim them. Every leaf the row names failed. That is a limit, and it is in section 13's open list.

One-frame shift of the IR against the readings, `work/final/shift.ts`: matrix 819 of 819 moving tracks, 30,211 of 30,302 rows; section 7 19 of 19, 623 of 624; reveal 3 of 3, 15 of 15; UI Card 37 of 37, 663 of 666.

**On real After Effects, a build with a known wrong curve.** `work/last/wrong.sh 03`, the same `wrong.sh` in a new scratch folder: a copy of this tree with `trackSpeedUnit` returning 1, so L-38 and L-40 are both off, build, runtime and gate all from the copy. `work/last/right.sh 03` is the same two documents on this tree.

| Document | Right build | Wrong build | Stored tiers on the wrong build | Played on the wrong build |
|---|---|---|---|---|
| Tile Center eased on five layer kinds | `handoff/final-tile-eased-03`: exit 0, 1,570 comparisons, 0 failures | `<scratchpad>/last-off/handoff/off-tile-eased-03`: **exit 1**, 1,564 comparisons | bit 80, handle 20, readback 32, exact 1,402: **0 failures in 1,534** | **4 failures of 30**: 144.21 read where the curve asks 141.28, 2.93 px, 148.87 and 148.59 |
| 216 stretched and offset layers | `handoff/final-stretch-03`: exit 0, 14,646 comparisons, 0 failures | `<scratchpad>/last-off/handoff/off-stretch-03`: **exit 1**, 14,334 comparisons | bit 2,128, handle 608, exact 8,926: **0 failures**. Readback 74 of 1,592 | **226 failures of 1,080**: Opacity 54.76 read where the curve asks 63.02 |

Build, run, ingest and export exit 0 on both wrong builds. These are the readings of `-02` to the digit, with L-51's rows added to `exact`.

### Last step 7, the run in one place

| Item | Value |
|---|---|
| After Effects | 26.5x89, build 89, ExtendScript 4.5.6, macOS 26.5.1 (`run.decoded.json`) |
| Node | v25.9.0 |
| Git | dd70934 with uncommitted changes, committed as 9ad7b7f with the fingerprint unchanged |
| Fingerprint | `e8b639b22e53304b` at step 1, at the start and at the end of `work/last/run.sh`, and after the last check below |
| Handoff folders that count | `motion-example-80` (the gate), `-81` (13 frames), `ease-matrix-80`, `reveal-80`, `ui-card-80`, `final-lot-03`, `final-tile-eased-03`, `final-stretch-03`, `last-xa-02`, `last-xb-02`, `last-xc-02`, the final run's exports the compare left standing, and in `<scratchpad>/last-off` `off-tile-eased-03`, `off-stretch-03` |
| Handoff folders that do not, on code that moved | `last-xa-01`, `last-xb-01`, `last-xc-01` |

| Bundle | Layers built / failed | Tracks | Keys | Compared | bit | handle | readback | exact | played | Readings | Skipped | Failures | Uncompared | Export, launcher | Export, script |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `motion-example-80` | 23 / 0 | 19 | 171 | 4,753 | 190 | 16 | 1,976 | 1,947 | 624 | 453 | 1 | 0 | 0 | 2.4 s | 2.2 s |
| `ease-matrix-80` | 798 / 0 | 820 | 8,237 | 161,300 | 12,556 | 1,572 | 49,303 | 67,567 | 30,302 | 22,068 | 164 | 0 | 0 | 114.3 s | 114.2 s |
| `reveal-80` | 21 / 0 | 3 | 6 | 1,397 | 16 | 8 | 34 | 1,324 | 15 | 9 | 0 | 0 | 0 | 1.6 s | 1.4 s |
| `ui-card-80` | 65 / 0 | 39 | 202 | 6,946 | 248 | 76 | 2,079 | 3,877 | 666 | 471 | 10 | 0 | 0 | 9.0 s | 8.9 s |

Frames: section 7 13 of 13, reveal 6 of 6, UI Card 9 of 10 on skottie-native and 10 of 10 on canvaskit.

**The one fix of this run, with its root cause.** L-61: `AEB.X.readProp`'s static branch read `p.value`, which is the value after the expression, and L-49 had moved only the keyed readings. A right build with an expression on a text animator's static failed `static`, and a static no row compares went out wrong without a sound, which Phase 3 would have read as the document. The fake could not show it: it answered `value` plain. No tolerance moved, and no gate.

Launches: all through `node bin/aeb.js`, one at a time. Each came back: no modal held one, and the launch logs hold no LAUNCH_NO_ANSWER, LAUNCH_BUSY or LAUNCH_TIMEOUT. The wall clock ran with no jump, 14:05 to 14:22.

Not run in this run: `--backend canvaskit` and `--backend browser` on section 7's frames; Windows; Node 22; AE 25.1, 24.6, 24.0; the 200-layer export; a negative stretch; footage under an effect's Point param; an expression that errors, which was left out on purpose, since nothing here says what AE shows then and a modal is what this stage may not risk; the two cases that need a person, `count windows` on a slow start and the export palette watched by hand. `aeb verify --against ae` was not run again on the final-run bundles the compare left standing, so `final-retime-02` and `final-tr2-02` keep the one failed frame each they had. Their frames have not changed: their chunks are identical.

### Last step 8, last build and check

`work/last/step1.sh c`, after every doc above was written: `npm run build` exit 0. `npm run check` exit 0: tests 2090, pass 2089, fail 0, cancelled 0, skipped 1, todo 0, 98 s; lint 0 errors, 2 warnings; ES3 gate 38 files, 0 problems; `docs/commands.md` matches. `npm run typecheck:extract` exit 0. `npm run build` twice: exit 0 both, `cmp` of the 33 output files' hashes exit 0, and `cmp` against the hashes the run used exit 0, nothing moved. Code fingerprint after it: **`e8b639b22e53304b`**, the one this run started on. No `report.json` or `report.md` under `src` or `test/fixtures`.

Where After Effects was left, 14:22: `work/last/guard.sh`, `aeb ae run <scratchpad>/aestate/state.jsx` exit 0, wrote `state_dirty-false_items-44_file-off-stretch.aep.png`: saved, ours, not dirty. `~/.aeb/launch.lock` absent, 0 osascript running.

### Last result

**The Phase 2 exit passes on this tree, and a right build with an expression on a text animator's static failed on the tree this run started from.** Every step below ran on one tree, `e8b639b22e53304b`, but the first read of steps 4 and 5, which is what sent it back to step 1.

| Step | Result |
|---|---|
| 1, build, check, rebuild | exit 0; 2090 tests, 2089 pass, 0 fail, 1 skipped; 33 files byte-identical. Run twice, the first tree `573753c46387d9e1`, because step 5 changed the exporter |
| 2, every document again | 15 of 15 build on this code, no script stopped. 13 identical; UI Card differs in `meta.created`, `final-lot-02` in that and my copy's path, and both ran live anyway. The exporter differs by L-61 alone. 15 of 15 exports exit 0 on the new gate |
| 3, four bundles | every command exit 0: 4,753, 161,300, 1,397 and 6,946 comparisons, 0 failures; section 7 13 of 13 frames, reveal 6 of 6; UI Card 9 of 10 on skottie-native, the open frame 12, 10 of 10 on canvaskit; export 2.4, 114.3, 1.6 and 9.0 s |
| 4, the expression row on AE | control exit 0; stray exit 1, 4 `expression` rows, every other tier 0 failures, `played` byte-identical to the control; `wiggle(2, 10)` control exit 0; changed exit 1, removed exit 1, disabled exit 1 as removed |
| 5, the static twin of L-49 | Real: 40 expected and 70 read, exit 1 on a right build. L-61. Exit 0 now, and multi-line text comes back as written |
| 6, the gates can fail | 8,637 of 8,856, 219 by rule, 0 unexplained; 80 of 80; 32 of 32; 350 of 352; 48,396 of 48,396 past tolerance; 23,844 of 23,844 readings; 33,788 of 33,788 stray expressions; 20 of 20 changed or removed. On real AE a wrong curve exits 1 with 0 failures in the 1,534 stored comparisons and 4 played rows, and on stretched layers with bit, handle and exact at 0 failures and 226 played rows |
| 8, last build and check | exit 0, 2090 tests, 2089 pass, 0 fail, 1 skipped; same fingerprint |


## What moved after the last run

Everything from the eighth review on, L-62 to L-99 and section 21 items 133 to 180, moved what the tools refuse, say and report, and how the box check reads a scene. `runtime/` and `dist/runtime` did not move: `diff -r` against 573705b prints nothing, so no script that runs in After Effects changed. The section 7 example, reveal and UI Card entrance write the same IR, byte for byte, 397,802, 101,885 and 721,800 bytes, the ease matrix builds its 797 cells, and `aeb motion verify` prints the same lines on the six bundles of the last run. So the numbers above still stand for what After Effects does. The live run of the final commit is below.

The last two reads of that work ran on frozen copies, with no After Effects and no network. Eight readers took 66,553 and 15,500 generated scripts, 22,000 runs on planted boxes, 5,678 script and scene pairs against the baseline, about 177 report commands and about 190 claims taken literally, and found 7 blockers and 17 majors, which L-82 to L-98 answer. Three readers then took 123,608 generated scripts on three trees, 700 fuzzed report commands and about 130 claims, and found 1 blocker and 4 majors, which L-99 answers. That blocker was L-91, a repair of the first read, which is withdrawn.

### The final commit on real After Effects

Commit 26dd544, pushed, then cloned into a new folder with no `npm install`, code fingerprint `b392e148fe0c3aba`, on Node 25.9.0 and After Effects 26.5x89, 2026-11-02, 01:23 to 01:26, with the screen locked and the display held on. `aeb doctor` exit 0. A state script answered in 398 ms, so a locked screen with the display on stalls nothing.

| Step | Section 7 example | Ease matrix |
|---|---|---|
| `aeb motion run` | exit 0, IR sha `4b272420d229b9f8`, the sha of the last fresh clone | the committed fixture |
| `aeb build ae` | exit 0 | exit 0 |
| `aeb ae run` | exit 0 after 3.7 s | exit 0 after 65.3 s |
| `aeb evidence ingest --preview none` | exit 0 | exit 0 |
| `aeb ae run aeb-export.jsx` | exit 0 after 2.3 s | exit 0 after 99.8 s |
| `aeb motion verify` | exit 0: 19 tracks, 171 keys, 4,753 comparisons (190 bit, 16 handle, 1,976 readback, 1,947 exact, 624 played), 1 skipped; played 151 of 151 segments, 453 readings, 0 not judged | exit 0: 820 tracks, 8,237 keys, 161,300 comparisons (12,556 bit, 1,572 handle, 49,303 readback, 67,567 exact, 30,302 played), 164 skipped; played 7,356 of 7,356 segments, 22,068 readings, 0 not judged |

`npm run check` on that tree: exit 0, 2,379 tests, 2,378 pass, 0 fail, 1 skipped. Two builds compare byte-identical. `diff -r` of `runtime/` and `dist/runtime` against 573705b prints nothing.
