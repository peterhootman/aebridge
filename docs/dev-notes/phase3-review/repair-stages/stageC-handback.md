# Stage C handback (2026-11-02, agent a0260eea855884370)

STAGE C HANDBACK (data). Tree: /Users/peterhootman/Apps_Claude/aebridge, HEAD d14f5d3. Nothing committed or pushed. AE was not driven this session: it sits idle on the saved rt18-card-01 project, and no osascript is running. No computer use.

== 1. THE 153: TOTALS
- How they were applied:
  - 125 landed verbatim.
  - 27 were restated by hand, because the tree had moved under the attacker's lines.
  - 1 was not applied: m-name-copy. Its mutate.ts half targets the copied row('name') mapping, which no longer exists (group pointers now come from typed-map leaf pointers, mutate.ts groupPointerOf). Its overlay half is m-name-overlay-only verbatim, which was run and caught (6 failing titles).
  - m-group-copy and m-marker-copy ran as their overlay halves (m-group-overlay, m-marker-overlay), for the same reason.
- Beside them: 20 sabotages of mine, on stage A, B and C work, plus 1 control with no edit.
- First full run (copies made as the tree changed, 18:39 to 19:58):
  - Attacker's 152: 143 caught, 9 survived.
  - Mine: 20 of 20 caught.
  - Four of the 9 were first logged as caught, but only by a false failure (see Disclosures): o-mapped-abs, o-marker-duration-rate, o-preset-stale, o-setmatte-kept. The last three were rerun on fresh copies (stage 1, npm test, full harness gate, full blind flips) and survived all of it.
- FINAL SWEEP, fresh copies of the final tree for every item (20:20 to 21:16):
  - 172 sabotages run: 171 caught, every one at stage 1 (the read-side test files).
  - 1 survives every stage: g-gradients-part, which is equivalent.
  - The control passes everything: stage 1, npm test, the full harness gate (67,934 moves, 0 failures) and full blind flips (0 missed).
  - Thinness: 55 are caught by exactly one failing title; the mean is 3.4 titles.
- SURVIVORS, every one named:
  1. i-frames-wide (inverse.ts toFrames snaps within 1e-3 frame). CLOSED in test/roundtrip/inverse.test.ts:
     - By L-28, AE keeps a key time on a grain of 1/30720 s at 30 fps, 1/24576 at 24 and 1/25600 at 25.
     - One grain past a frame must stay its own time. The sabotage snaps it.
  2. o-distance-keys (keyed leaves pair by key count only). CLOSED twice:
     - Scenario: a copy of Shadow A with its keys moved, set above it, reads item-added only, and Shadow A keeps [0.2, 0.6].
     - New harness form on every list, "insert same name / unnamed, its keys alone moved", with 6 kinds added to KINDS. That form alone gives 24 misses on the kitchen under the sabotage.
  3. o-mapped-abs. The attacker called it equivalent. IT IS NOT.
     - On the real-AE edited kitchen, fig:90:27 went from -200 to 200 stretch (a human edit).
     - Under the sabotage this reads a false `leaf fig:90:27 /markers` row and reorders the markers. CLOSED by a scenario.
  4. o-marker-duration-rate. The rescale is overwritten by keptMarkers wherever AE is read. The hole is only on a layer that stays unread for want of a record. CLOSED by a scenario:
     - Setup: comp to 60 fps, fig:90:26 has no record.
     - Expected markers: [{t:40, duration 12}, {t:80}].
  5. o-preset-stale. No ancestor in the corpus holds a preset (build-doc writes it on the build doc and recomputes it every build), so only an IR that carries one reaches it. CLOSED by a scenario:
     - Setup: an ancestor paint with a preset, and the stops changed.
     - Expected: the document holds the new stops and no preset.
  6. o-setmatte-kept. AE 26.5 points the Set Matte at its own layer (measured), so only an export that keeps the old reference reaches it. CLOSED by a scenario on the edited kitchen:
     - Clean: the effect leaves the document with HUMAN_NOT_TYPED.
     - Sabotaged: INGEST_LINT IR_DANGLING_REF.
  7. d-taken-again (by hand: identity's byToken pass ignores `taken`).
     - The old test typed only identity.token, and tokenOf reads the 'aeb' marker first, so the sabotage was equivalent there.
     - CLOSED by a variant that also pastes the marker: under the sabotage, 39's layer is taken as 42 and 39 reads deleted.
     - The old test's title also claimed 42 "deleted". With no record, 42 is uncompared (P3-34), and the test now asserts that.
  8. r-said-by-layer (by hand). CLOSED by a scenario on the edited kitchen: an overlay row (a cue point marker) and the second read's own /doc row on fig:90:20 are two items. Under the sabotage, one is dropped.
  9. g-gradients-part. EQUIVALENT.
     - runtime/lib/aeb-evidence.jsx saveChannel, called from runtime/src/export/80-output.jsx, saves each part as the same project with only its own channel folders.
     - So part 2's streams are part 1's. ingest.test.ts writes the same bytes to both parts for that reason.
- No product defect was behind any survivor: each was a test gap.
- Per-sabotage results:
  - Final sweep: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/stagec/sab/rf/*.json
  - First run: .../stagec/sab/r/*.json, plus .../stagec/sab/r-first/ for the three rerun ones.
  - Definitions: .../stagec/sab/all.json and .../stagec/sab/hand.py (HAND, OWN).
- Test-to-sabotage mapping. Each rf/*.json holds the failing titles. Most frequent:
  - "the document holds every move, through the build..." catches 90.
  - "the second read leaves what the IR truly cannot hold..." catches 67.
  - "every move is named, exactly" catches 42.
  - "the same moves with no record of AE's ids read the same" catches 41.
  - "every tolerance, one hair either side of its line" catches 11.
- Single-title catches: 10 by the document holds; 7 t-*-x3 by the tolerance pins; o-list-animators, o-list-masks, o-list-selectors and r-from-export by the second read; d-count-off, d-older-flip and d-silent-guess by the no-record scenario. The rest are one named test each, in the rf files.

== 2. FINDINGS [0] to [21], REPLAY [13], CONTRACT [9]
Every sabotage named under each finding is caught on the final tree:
- [0] all 9 caught. Comp and document moves have holds and a second read.
- [1] all 11 caught. Moves exist for: stop pos, mid and alpha, stroke color, width and overFill, matte type, source, roving, and the unwritten leaf.
- [2] all 9 caught. Every constant is pinned one hair either side in tolerance.test.ts.
- [3] all 8 caught. The kitchen has two masks, effects, animators and selectors, and the reorder kinds are required.
- [4] caught. The kitchen has layers reversed at -100 and -200.
- [5] all 6 caught (i-frames-wide is new).
- [6] all 5 caught (o-preset-stale is new).
- [7] all 8 caught.
- [8] all 3 caught. The typed-groups-covered test fails if a kind has no move.
- [9] both caught.
- [10] all 4 caught (o-distance-keys is new).
- [11] all 9 caught. There is a records-null pass and references by id.
- [12] all 3 caught.
- [13] all 8 caught. NOT_HELD lists 85 exact strings, each required and allowed.
- [14] all 3 caught. Layer-added and comp-added moves exist, and the kitchen holds a Set Matte.
- [15], [16], [17] are unsabotaged defects: fixed in product code, each held by a test in reads.test.ts ("P3-42, sabotage [15]", "P3-42, sabotage [16]", "P3-37, sabotage [17]") and by tolerance.test.ts P3-37.
- [18] the copies are gone. m-marker, m-name and m-group (overlay halves) and m-typed-skew are all caught.
- [19] the factors are gone. MEASURED.stops is 2e-8 against STOP_NOISE 2.5e-8, and time noise is per stretch (TIME_NOISE).
- [20] all 7 caught. The header states what is held, and the second read runs on every move.
- [21] the kitchen's reversed layers run clean at stride 1 (4,373 moves, 0 misses).
- Replay [13]: closed. groupPointerOf derives from typed-map's leaf pointers, not a copy of the overlay.
- Contract [9], test part: closed. test/roundtrip/sabotage.test.ts copies src and test, patches the overlay's animated write to `void held;`, runs the kitchen at stride 25, and asserts lost > 20 and wrong x10 < lost.
- Contract [9], text part: NOT DONE. The eight departures have no ruling text, and the contract is off-limits to me. They need a ruling from you.
- P3-43, each clause:
  - Blind flips with a literal exempt list (blind-rules.ts EXEMPT, a one-line reason each): met.
  - A real-AE built and edited corpus entry holding every typed kind and the lists' second items: met, except two style blend modes that cannot be built (see 4).
  - Second read on every move, causes by exact pointer: met.
  - Records and none: met.
  - Identity fuzz: met (identity-fuzz.test.ts, from earlier stages).
  - Pointers from typed-map or literals: met.
  - Noise per stretch: met.
  - The committed sabotage test: met.
  - The header says the second read is not independent: met.

== 3. GATES (in order, each read from its log under .../stagec/gates/)
1. Build: exit 0.
2. npm run check (background): exit 0; 2,851 tests, 2,850 pass, 0 fail, 1 skipped; real 91.47 s. Lint: 0 errors, 2 warnings, both already on base (test/motion/example.js, work/live/rebase.js). es3-gate: 0 problems.
3. Second build: exit 0; outputs identical, 33 of 33 files by shasum.
4. typecheck:extract: exit 0.
5. build-ease-matrix --check: exit 0, 797 cells.
6. build-motion-example --check: exit 0, current.
7. Full-stride harness: exit 0; 11 entries, 67,934 moves, 60,141 held to the document, 192 kinds, 85 causes, 0 failures, 59 s.
8. Full blind flips: exit 0; 6 entries, 65,430 flips, 31,393 exempt, 34,037 accounted, 0 missed, 0 threw, 230 s.
9. control-handoff: exit 0; 146 exports, 116 clean, 27 read a change, 3 refused.
   - Against the 18:00 run, the only new rows are the three real-AE edited exports: live-kitchen-03/export-02 (39 rows, 10 not typed), rt18-card-01/export-02 (11 rows, 1 not typed) and rt18-section7-01/export-02 (3 rows).
   - Refused, as before: lc-remap-03 (BUILD_ID_MISMATCH), m100-02 and m40-02 (EVIDENCE_JSON_INVALID, old schema).
10. identity.sh: exit 0.
   - Exits the same.
   - Three motion-run IRs byte-identical: 397,802, 101,885 and 721,800 bytes.
   - UI Card import: 0 differing lines beyond the clock and font path.
   - stdout and stderr identical.
   - Phase 2 aeb motion verify on motion-example-80, ease-matrix-80, reveal-80, ui-card-80, last-xc-02 and final-expr-03: exit 0, printed lines identical to baseline.
- npm run check time: before 106 s (1:46.37, 2,799 tests); after 91.5 s (2,851 tests), under the same order, with the second build running beside it.
- npm test still moves every kind (192 required), every typed group, and every list's second item. blind.test.ts samples at STRIDE 60 (the first flip of each field always); the full run is gate 8.

== 4. KITCHEN AND LIVE RUNS
- Source: test/fixtures/ir/build-kitchen.ts.
- Committed corpus entries: test/fixtures/export-corpus/live-kitchen.json.gz and edited/live-kitchen.json.gz.
- New test pins sha256(JSON.stringify(kitchenDoc())) to the irSha256 of the bundle real AE ran (fe2ec4b6...).
- What it holds:
  - Lists and items: two masks; two drop shadows (the second unnamed); blur, fill, tint, tile and legacy blur; two animators, two selectors on one.
  - Time and layers: layers reversed at -100 and -200, keyed; stretched 200 and 50; keyed and static time remap; a nested comp at 24; temporalAutoBezier with AE's own numbers; separated Position; comp and layer markers.
  - Text: box texts (TOP, CENTER, HEIGHT fit), stroked text, two runs, keyed text, an expression.
  - Mattes: a Set Matte, and a luma-inverted matte.
  - Shapes and paints: gradient fill and stroke, Repeater, polystar, round corners, offset, trim.
  - Other: adjustment, placeholder, switches, a baked track, Twins (two identical unnamed shadows).
  - Styles: two typed and seven raw. Cannot be built: the style blend modes dropShadow/mode2 and innerShadow/mode2, which have no measured integer.
- Live (from before this session):
  - live-kitchen-03, rt18-section7-01 and rt18-card-01 each read 0 human changes untouched, pass motion verify, and ran their guarded edits whole, with no modal.
  - Edited entries: kitchen 39 rows (10 not typed), card 11 rows (1 not typed), section7 3 rows (0 not typed).
- Corpus: 14 entries, 450,153 bytes, under 3 MB.

== 5. PRODUCT DEFECTS FOUND IN STAGE C
1. Reversed-layer markers read as human (overlay).
2. A static remap read as human keys, and motion verify failed on it (overlay, check.ts).
3. An unpinned box's anchor read as human, then solvedAnchor read the human's justification (overlay, evidence.ts, leaves.ts).
4. A self-pointing Set Matte was refused by lint (lint.ts, by the first loop).
5. Twins pairing crossed (align.ts uncross).
6. An ancestor Source Text expression was lost on a text edit (overlay).
7. The timeRule 1e-4 floor hid two-tick moves (tolerance).
8. STOP_NOISE was 50x the measured noise (tolerance).
- None new this session.

== 6. WHO WROTE WHAT
- Original loop (ended 02:07Z):
  - Wrote test/roundtrip/blind.ts, blind-rules.ts and the src/ir/lint.ts Set Matte self change.
  - Refreshed two corpus entries at 18:02, later replaced by mine.
  - I added to blind.ts the take parameter and context.shared. I added to blind-rules.ts the source.kind-on-shared-token exemption, removed its one-key remap exemption, and set off.run.autoLeading to false.
- Second builder (02:10Z to 02:18Z):
  - The src/motion/check.ts 'oned' to 'oneD' fix (verified at line 327).
  - Partial mutate.ts edits, since absorbed; its duplicate import is removed.
  - Its items, verified:
    - Stale read: every point resolved (tsc clean; tolerance.test, ingest [12], blind.test and blind-full exist; the kitchen rerun is done).
    - Dry check: final tree is 125 verbatim, 27 by hand, 1 n/a (m-typed-skew now lands verbatim).
    - Twins: fig:90:43, and a-tie-last is caught.
    - Guard test: present in scenarios ("every script under test/roundtrip that drives After Effects goes through guarded.ts").
    - solvedAnchor CENTER-justification test: present.
- Mine: everything else in stage C. This session:
  - The 8 closures above.
  - The keys-only insert form, and 6 KINDS added.
  - The kitchen source pin.
  - The compare.ts and control.test.ts change (see Disclosures).

== 7. DEPARTURES
1. The guard's result file is a saved project, `<script>.result.aep`, beside the script, read through the folder-name channel. File.open('w') throws with the write preference off (p01).
2. timeRule has no 1e-4 floor any more: grain max(1,|S|/100)/23976, plus 0.01 frame early on a reversed layer, plus RATE_TICK when the rate moved. It is tighter.
3. Harness twins rule: a delete of two items that read the same is held to the last twin, and a swap of them is no move.
4. control.test.ts names a roving key's time rows by key (rovingTimes), as build-ease-matrix pins, instead of compareExports skipping them.
5. The kitchen lacks the two style blend modes named in 4.
6. Contract [9]'s text is not written (see 2).

== 8. DISCLOSURES
1. My earlier compare.ts change skipped roving key times. That broke the ease-matrix pin ("the roving key alone moves"): the control failed npm test, and four sabotages were logged as caught by that failure alone. Reverted; the reruns and the final sweep are on the fixed tree.
2. A stale first driver ran beside the second for about 10 minutes. I killed it. Five results with no runner summary were discarded and rerun, and the driver now marks such runs BROKE.
3. Once, a 2-second in-place sed on src/roundtrip/inverse.ts, reverted. I checked that no work copy took it except i-frames-wide's own.

== 9. FILES (this session's changes)
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/scenarios.test.ts (30 tests; 8 new or changed)
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/inverse.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/mutate.ts (keys-only insert form, header)
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/mutation-rules.ts (KINDS +6)
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/control.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/compare.ts
- Stage C files from before (unchanged this session): build-kitchen.ts, guarded.ts, guarded.test.ts, edit-kitchen.ts, edit-script.ts, blind*.ts, harness-gate.ts, sabotage.test.ts, the corpus entries and README, and the src changes listed in 5.
- Logs and drivers: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/stagec/gates-final.log, .../stagec/gates/, .../stagec/sab/drive-final.log, .../stagec/sab/drive.py, .../stagec/sab/drive-final.py
