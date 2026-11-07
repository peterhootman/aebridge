# Stage D: the coordinator's gates (2026-11-07)

Every gate on a fresh frozen copy of 53b5622 (a `cp -c` of the tree with its own `node_modules`, `handoff/` linked), one at a time, then the 90 sabotages of `attack-2/` again with `attack-2/drive.py`. Nothing launched After Effects. The scripts and the logs that matter are in `stageD-gates/`: `run.sh` ran everything in order, and `rerun-identity.sh` ran the identity check again (below). The frozen tree's `git status` afterwards held only the `handoff` link, so no gate wrote the tree.

| gate | stage D (53b5622) | review17 (95d4e4c), for comparison |
|---|---|---|
| `npm run build` | exit 0, the committed `dist/`, `runtime/dist/` and `extract.plugin.js` reproduced with no diff | same |
| `npm run check` | 3,044 tests, 3,043 pass, 0 fail, 1 skipped, 120 s | 2,851 tests, 2,850 pass |
| two builds | byte identical, 33 files, and identical to the working tree's | same |
| `typecheck:extract` | exit 0 | exit 0 |
| ease matrix `--check` | 797 cells ok | 797 |
| `build-motion-example --check` | current | current |
| harness gate, full stride | 11 entries, 81,883 moves, 73,890 held to the document, 318 kinds, 167 causes of the second read, 0 failures, 63 s | 67,934 moves, 60,141 held, 192 kinds, 85 causes, 0 failures, 1,457 s |
| blind flips, full | 6 entries, 65,430 flips, 31,393 exempt, 34,037 accounted, 0 missed, 0 threw, 176 s | the same counts, 7,682 s |
| control, every real export | 146 exports: 116 clean, 27 read a change, 3 refused; the log is byte identical to review17's | 146: 116, 27, 3 |
| identity against 573705b | 3 motion runs byte identical (397,802, 101,885 and 721,824 bytes), the UI Card import differs in no line but the clock and the font path, every stdout and stderr identical, 6 `motion verify` runs print identical lines | the same |
| identity against a2e8151, the Phase 2 exit | the same as against 573705b | not run |

The control log being byte identical is the point of that gate: no row came or went on any real export, so stage D's fixes added no false row on what AE really writes. The harness grew by W4's families and runs 23 times faster after the speed fixes.

The identity check failed on its first run, all on the baseline side: its baseline, the copy of 573705b at `review9/repo` in the session scratchpad, had every file deleted by macOS's temp cleaner, which empties files under `/private/tmp` not read for three days and leaves their folders. The baselines were rebuilt from git (`git archive`), as 573705b to match every earlier run and as a2e8151, the Phase 2 exit on `main`, and both pass. Evidence that has to last goes into this repo, not the scratchpad.

## The 90 sabotages again

`drive.py` with 2 workers, 4,468 s wall clock. The full list by group is `../attack-2/results-after-stageD.md`.

| verdict | count |
|---|---|
| caught by the read-side test files | 79 |
| caught by `npm test` | 1 |
| not applied, the edit no longer fits the code | 8 |
| survives | 2 |

- The 68 that stage D's writers said they killed are caught on the committed tree, each by a test there.
- The 8 not applied are the 8 the README named before the run: A-kept-twice, A-ids-note-trim-all, B-stays-one-below, B-slide-keeps-unbaked (its text now stands twice), B-distance-key-count, C-human-text-anchor-from-last-key, C-human-shape-key-eases-dropped and E-comp-fields-no-fps. Each writer's report says how it was killed on the old code or through a near variant on the new.
- C-comment-crlf-false-row survives as the equivalent mutant W3 named: no producer puts a line break in a comment that the fold would change.
- **A-home-copy-list survived, and was caught before stage D.** Only the identity fuzz (`identity-fuzz.test.ts`, 200 seeds) caught it, on seeds 152 and 196, which made a backup of a comp and then a cut and paste within it. W2 gave the fuzz a new edit, `unmark`, which changed what every seed draws, and no seed made that pair any more. The code was right; the test lost the case. It is held now by name in `identity.test.ts`, on three kinds of holder the home comp cannot reach (a backup of the root comp, a backup of a nested comp, a copy pasted into the comp that shows the home comp) and on the other side of reach (a copy in a comp the home comp shows still makes the one left in it the copy, with a row). With the sabotage applied the three fail, the layer reading as gone; with the rule taken out the fourth fails.
- **A-reach-one-level was the one other sabotage only the fuzz caught.** It is held by name the same way: a layer precomposed twice and three times from the root comp, and twice within a nested comp, is that layer in the innermost comp. With the sabotage applied all three fail.
- `summarize.py` counted a "not run" only where a sabotage had no result, so the 8 not applied stood in the totals and in no group. It lists them by group now (`attack-2/summarize.py` too).

Gates after the two pins: `npm run check` 3,051 tests, 3,050 pass, 0 fail, 1 skipped; two builds byte identical to each other and to the frozen run's.

A lesson for the next fuzz change: a sabotage the fuzz alone catches is caught by luck of the draw, so any change to the fuzz's list of edits reruns the sabotages, or each such catch gets a test by name first.
