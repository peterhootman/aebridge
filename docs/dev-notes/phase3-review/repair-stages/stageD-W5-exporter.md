# Stage D, writer W5-exporter: group F (the exporter and the RIFX reader), the fit policy, broken expressions, seeded randomness

Commit `49a66734a688381d0d4133d19fd97fde73d16f40` on `phase3-wip`, local, not pushed, on top of W4-harness's 7304679. harness-gate.ts and blind-full.ts were not run (the coordinator runs those).

## After Effects: not touched

- AE (pid 18423) still sits where W4 left it, at its startup screen since 01:39, about 0.1% CPU. `~/.aeb/launch.lock` still names p56 with `aeStillRunning: true`, and p56's staging folder holds no results, so AE never took that script.
- So I sent nothing to AE, did not clear the lock, and touched nothing on screen. The p57 probe is written, gated and committed, and **not run** (below).
- Coordinator, the same risk W4 named: the DoScriptFile for p56 may still be queued. Clear AE's screen or quit AE before anyone opens a project in it.

## Gates

- `npm run check` (log `check2.txt` beside this file):
  - typecheck clean
  - lint 0 errors, the 2 warnings that stood before (`'t' is defined but never used`)
  - es3-gate 38 files, 0 problems
  - docs:commands passed
  - tests 3044: 3043 pass, 0 fail, 1 skipped, 120 s
- `npm run build` twice: dist/, runtime/dist/ and src/figma/extract.plugin.js byte-identical between the two (`sha1.txt`, `sha2.txt`, 33 files). Changed against W4's tree: dist/aeb.cjs (sha256 986e1b8f589f16202ad7960a4a300ce9981995305adf27a201000b79d5d277af), runtime/dist/aeb-export.jsx and aeb-runtime.jsx, and their copies in dist/runtime/. The extractor is unchanged.
- The Phase 2 identity: `aeb motion run` of test/motion/example.ts, text-reveal.js and ui-card-entrance.js (the section 7 scene and the imported UI Card) gives byte-identical IR before and after, through src (AEB_DEV=1) and through the built dist. Hashes in `before.sha`, `after2.sha`, `after-dist.sha`; script `run-identity.sh`.
- The commit holds no node_modules link, nothing under handoff/, .aeb/ or work/, and no em dash (message and diff checked; the diff adds no non-ASCII character).

## Sabotage matrix

`sab.py <name> <tests>` applies a sabotages.json entry (or `--edit file old new`), rebuilds the runtime when the file is under runtime/, runs, restores and rebuilds. Final run on the full files exporter-attrs, reads, control, runtime, keys, rifx and ae-ingest (`matrix-final.txt`): clean 221 pass.

| Sabotage | Fails (of 221) |
|---|---|
| F-run-merge-reverse-key | 5 |
| F-caps-small-swapped | 3 |
| F-justify-list-one-short | 3 |
| F-run-scan-limit-drift | 2 |
| F-sameattr-first-element | 4 |
| F-characterrange-gate-24-4 | 3 |
| F-silhouette-spelling-fix | 2 |
| F-final-cr-guard-newline | 3 |
| F-spatial-continuous-from-temporal | 3 |
| F-rifx-comp-is-layer-name | 2 |
| F-rifx-stream-scan-past-siblings | 1 |
| F-rifx-truncation-ignores-header | 2 |

Near variants, each killed: the final-break guard always decrementing (8 fail); RUN_SCAN_LIMIT 4100 and 3900 (1 each); sameStyle's first loop dropped (5); the written-number mix dropped (1 exporter, 1 reads); the old fit mapping in the exporter (2) and in inverse.ts (1); the old `fitted` rule in sameBox (1); `holds('box')` always true (1); the read-side unread skip dropped (1), aeSays dropped (1), the runs clip dropped (1); expressionError evaluated pre-expression (2), never sent (2), never rowed (1); the stream scan stopping one level deep (2); assertWhole `<=` (1) and never refusing (1); the seed's reseed dropped (1), the seed always recorded (1), Date.now not frozen (1), the seed from the basename with its extension (2).

## Items

### Group F (all 12 still applied once to 7304679; none is an equivalent mutant; none was closed by an earlier writer)

1. **F-run-merge-reverse-key** (test gap): fixed.
   - test/fake-ae/exporter-attrs.test.ts "F-run-merge-reverse-key: every member of a character range goes out on any range of a text, head, middle, tail or last character alone, and the runs split exactly there": the 25 members (21 of EXPORT_DEFAULTS.run plus font, fontSize 33, fillColor, tracking), each value written by hand, on [0,5), [3,8), [6,11), [10,11) of 'Hello world', three text layers per export. "a text of 1,024 characters, every 8th bold, goes out as its 256 runs".
   - test/roundtrip/reads.test.ts "F-run-merge-reverse-key, P3-39: each of the 25 members of a range set alone on the tail of an unchanged text reads at /doc: the four a run holds as a change, the rest as a row naming it". It is a new test beside 'P3-39: all 21 members ...', which is unchanged.
2. **F-caps-small-swapped** (test gap): fixed. exporter-attrs "F-caps-small-swapped: each of the four caps options goes out as its IR caps and its AE name, on a document and on a tail range" (literal table). control.test.ts "fake control, F-caps-small-swapped: a build of each caps the IR holds reads untouched as no change". reads "F-caps-small-swapped: a human's small caps is the document's caps SMALL, and all small caps, which the IR cannot say, a row that keeps the old caps".
3. **F-justify-list-one-short** (test gap): fixed. exporter-attrs "F-justify-list-one-short: each of the seven justifications goes out as its index, both ends included, and its AE name"; control "fake control, F-justify-list-one-short: a build of each of the seven justifications reads untouched as no change"; reads "F-justify-list-one-short: a human's justification, each of the seven, reads at /doc and the document holds its index".
4. **F-run-scan-limit-drift** (product defect): fixed.
   - runtime/src/export/50-text.jsx: textRuns returns null past the budget. textOut sends no `runs` and `ae.runsUnread` (`'no characterRange below After Effects 24.3'`, `'scan limit: ...'`, `'unreadable: <error>'`, `'no characterRange on this document'`). RUN_SCAN_LIMIT stays 4000.
   - src/roundtrip/tolerance.ts textDiff: on the marker it skips the per-character compare and runMembersThatDiffer.
   - src/roundtrip/inverse.ts textFromNative: on the marker the document keeps its runs, cut to the characters a shortened text still has (no IR_TEXT_RUN_RANGE).
   - src/roundtrip/overlay.ts aeSays: TEXT_RUNS_UNREAD at warn on `<id> /doc`, every layer of the export, a human's too. New row in docs/report-codes.md. The export schema needed nothing (a TextDocument value is untyped there).
   - Tests:
     - test/runtime/runtime.test.ts "styled runs: the scan reads a text of 2,000 alternating characters whole, and on one character more it says the runs went unread, never runs [] (F-run-scan-limit-drift)"
     - reads "F-run-scan-limit-drift: a text whose runs went unread reads no change of its runs and keeps the build's, at warn, past the scan budget and on AE 24.2, and what else moved still reads": a tracking edit beside the marker reads, and texts cut to 'Hello wor', 'Hello' and 'Hello world\r' keep their runs within reach and lint clean.
5. **F-sameattr-first-element** (test gap): fixed. exporter-attrs "F-sameattr-first-element: an array member that differs at one index alone goes out: a resolution factor, and a tail range's fill at each channel" ([1,2], [2,1], [2,2]; fills [0,1,1], [1,0,1], [1,1,0] on white). reads "F-sameattr-first-element: a fill on the tail of an unchanged text that differs from its own at one channel reads, and so does a resolution factor that differs past its first". control "fake control, F-sameattr-first-element and F-characterrange-gate-24-4: runs whose fill differs past the first channel, and runs read on AE 24.3, read untouched as no change".
6. **F-characterrange-gate-24-4** (test gap, shares item 4's root): fixed. runtime "styled runs: AE 24.3 and later read the runs, 24.2 says they went unread (F-characterrange-gate-24-4)" (24.3x55, 24.4x1, 25.0x1, 26.5x89, 24.2x10). exporter-attrs "F-characterrange-gate-24-4: the runs go out on AE 24.3, and on 24.2, where no characterRange stands, the text says its runs went unread" (fake 24.3, 24.3x55 on a 24.3 target, 24.4, 24.2). The control above at 24.3 and 24.4.
7. **F-silhouette-spelling-fix** (test gap): fixed. exporter-attrs "F-silhouette-spelling-fix: every blending mode the IR knows goes out by its own name, and the exporter's lists hold the IR's": static (BlendingMode = enums.json, MaskMode = maskMode, ParagraphJustification and TrackMatteType contain justification and trackMatte) and all 38 modes set on layers, batched. control "fake control, F-silhouette-spelling-fix: a build of every blend mode the IR knows reads untouched as no change, and no SCHEMA_INVALID".
8. **F-final-cr-guard-newline** (test gap): fixed. runtime "styled runs: a text that ends in a paragraph break scans to the character before it, and one that does not scans to its end (F-final-cr-guard-newline)" ('Title\r', 'a\rb\r', and 'Hello world' with its last character styled, which kills a guard that always decrements). exporter-attrs "F-final-cr-guard-newline: every run of a text that ends in a paragraph break ends before it". reads "F-final-cr-guard-newline: a human's run on a text that ends in a paragraph break reads, and lints clean".
9. **F-spatial-continuous-from-temporal** (test gap): fixed.
   - exporter-attrs "F-spatial-continuous-from-temporal: each key flag goes out as its own, set where the others hold the opposite, on a spatial track and a plain one". Five cases, Position and Opacity; Opacity carries no spatial flag.
   - test/runtime/keys-fixture.ts `flaggedSpatial()` and keys.test.ts "F-spatial-continuous-from-temporal: spatial keys continuous in time and not in space, and the reverse, go through the real build, the fake AE and the exporter with no export diff". This is a new document beside everyTrack, which is unchanged, so no existing count moved.
   - reads "F-spatial-continuous-from-temporal: a lone flip of any flag on a built spatial key reads as the keys of that track".
10. **F-rifx-comp-is-layer-name** (test gap): fixed. src/ae/rifx.test.ts "F-rifx-comp-is-layer-name: a stream names the comp that holds its layer, two comps of one layer name apart, a folder between them" (deepEqual on whole PaintStops). reads "F-rifx-comp-is-layer-name: a human's stops on the kitchen, by a preset as edit-kitchen does on AE, read on the stream of that layer in its comp, and the document holds them" (HUMAN_STOPS on fig:90:12, filtered to stops changes, see alsoFound 2).
11. **F-rifx-stream-scan-past-siblings** (test gap): fixed. rifx.test "F-rifx-stream-scan-past-siblings: a stream reads only its own LIST, a keyed sibling after a static one or before it, on the flat layout and on AE's tdgp layout" (seven layouts, a blob-less keyed stream included).
12. **F-rifx-truncation-ignores-header** (test gap): fixed. rifx.test "F-rifx-truncation-ignores-header: a project cut short by any number of bytes is refused, the whole file and one with bytes past its end are read" (cuts 1, 2, 7, 8, 9, 64, with details { bytes, declared }). src/cli/ae-ingest.test.ts "an .aep cut short is refused ..." gains a 1-byte cut that exits 1 with RIFX_TRUNCATED.

### Found and fixed beside the plan

- **A human's leading on part of a built text was missed with no row** (exporter, a missed edit). A build writes leading on every character (60-text.jsx `td.leading`), so autoLeading reads false on every range. A human's 99 on [0, 5) left the whole range reading leading undefined, which rangeStyle took for "no number written" (p49's reading of an unwritten range). The scan never split: runs [], and the overlay read nothing. Kerning has the same shape where autoKernType reads NO_AUTO_KERN.
  - Fix: AEB.X.WRITTEN_BY. Where a range reads undefined for leading (kerning) and its autoLeading reads false (its autoKernType NO_AUTO_KERN), undefined is a mix, and the range splits.
  - Caught by the 25-member exporter test, which failed on the code as found with `leading on [x, y): runs []` on every range, and by the 25-member reads test.
  - Evidence: p49 measured that a written range reads its number and that a range with an unwritten part reads undefined. That a range of two written numbers reads undefined is inferred, and it is what the fake models.

### The additions

**exempt audit [medium], boxAutoFitPolicy**: fixed.
- The exporter maps each policy by name (AEB.X.AUTOFIT_NAMES: NONE, HEIGHT_CURSOR to HEIGHT, HEIGHT_PRECISE_BOUNDS, HEIGHT_BASELINE). An unknown member goes out by AE's name, which `holds('box')` rows as notHeld.
- The IR type and schema hold the four values. The builder's AEB.AUTOFIT names them (it already wrote any AE name through its fallback).
- inverse.ts reads all four. tolerance.ts `fitsHeight` treats every policy but NONE as fitted (the height is AE's).
- The merge: one text document changed on both sides is one conflict (11.3), next's text wins, and the conflict's `other` carries AE's document with the human's policy. `--prefer ae` keeps it, and a next that leaves the text alone keeps it with no conflict. The audit's "ae:false, no row" is gone: the entry reads ae true, next true, with a MERGE_CONFLICT row.
- The harness:
  - blind-rules.ts flips all four policies, and exempts box.size[1] on any fitted policy.
  - The ae.boxAutoFitPolicy exemption now says what is true: box.autoFit holds every policy by the IR's name and is compared.
  - mutate.ts adds `static box autoFit HEIGHT_PRECISE_BOUNDS` and `... HEIGHT_BASELINE` and skips the box height on any fitted box. mutation-rules.ts KINDS and NOT_HELD carry the two new kinds and their `/doc` causes (read off the run, same cause as `static box autoFit`). test/fake-ae/compare.ts treats any fitted box alike.
- Tests:
  - exporter-attrs "exempt audit, boxAutoFitPolicy: each fit policy of a box goes out by the IR's name in box.autoFit and by AE's in ae.boxAutoFitPolicy, a build's HEIGHT as HEIGHT_CURSOR"
  - reads "exempt audit, boxAutoFitPolicy: a human's fit policy on a fitted box reads at /doc, every one of AE's, the document holds it, and the merge holds it: kept, or a conflict that carries it" (Box fit fig:90:22 to HEIGHT_PRECISE_BOUNDS, HEIGHT_BASELINE, NONE; the audit read 0 changes and 0 rows)
  - control "fake control, exempt audit boxAutoFitPolicy: a build of each fit policy reads untouched as no change, and the export reads the policy the build wrote"
  - tolerance.test.ts "exempt audit, boxAutoFitPolicy: every policy but NONE fits a box's height to its text, ..."

**A broken expression is seen (section 6, exporter half)**: done, measurement deferred.
- runtime/src/export/30-props.jsx AEB.X.expressionError: each enabled expression is evaluated with `valueAtTime(0, false)` (each call in its own try, under the export's beginSuppressDialogs), then expressionError is read. A non-empty one goes out as `RawProperty.expressionError` (types.ts, export.schema.json).
- The overlay's aeSays says EXPRESSION_ERROR at warn, at `<id> <match path>`, with AE's text and the expression in data, on built and human layers. New row in docs/report-codes.md.
- The fake models p55's one failure: an expression naming a missing layer. It reads AE's text, plays the value under it, and fills the text only once a value read runs the expression (the pessimistic reading, until p57 says).
- Tests:
  - exporter-attrs "section 6, a broken expression is seen: an enabled expression goes out with what AE says of it once it has run, its error where it fails and nothing where it runs" (one that runs, one naming no layer, one switched off, and p55's delete)
  - reads "section 6, a broken expression is seen: the ingest says each expression AE evaluates to an error at warn, on a built layer and a human's, and an untouched build says none"
- **The measurement asked for first was not possible** (AE above): `probes/ae-26.5-macos/scripts/p57_expression_error.jsx` is written, passes the ES3 gate, aeb's gateScript and lint.mjs, and is committed. It has no results file. REPORT.md section 23 has its row, marked "failed (not run)", with what the code does until it runs. To run: `node bin/aeb.js probe run p57` once AE is free, then commit `probes/results/26.5-mac/p57_expression_error.json`.
- The update gate's half waits for the update stage.

**Randomness is seeded (section 6)**: done.
- src/motion/loader.ts installs, before any of the script runs, a context-realm Math.random (sfc32 over the SHA-256 of the seed) and a frozen Date (the Unix epoch, FROZEN_TIME). `new Date(x)` is still x, `Date()` a string, and instanceof holds.
- The seed is the script's name without its extension, as a cl: id follows it (P3-32), so a .ts and a .js copy draw the same. motion(name, fn, { seed }) takes a non-empty string or a finite number, reseeds for the callback, and refuses anything else with MOTION_SCRIPT_INVALID.
- run.ts writes `meta.source.seed` only where the script drew or gave a seed (SourceInfo motion gains `seed?`, MotionScript `seed?`, schema regenerated).
- Test: test/motion/seeded.test.ts, five tests:
  - a script drawing twice gives a byte-identical IR on every run, with its seed
  - the same name in another folder or as .ts draws the same, and another name draws otherwise
  - an explicit seed, string and number, recorded as given, with four bad seeds refused
  - Date frozen
  - the committed example writes no seed and is deterministic
- The Phase 2 identity is under Gates.

### alsoFound from triage

1. The shared root of items 4 and 6: fixed (item 4).
2. Fake STYLE_DEFAULTS disagree with p53 (the fake kitchen untouched reads 15 false style rows): **deferred**. It is a fidelity fix of the fake's style model, outside the exporter and the reader, and it moves every fake style test. Until it lands, the new kitchen tests filter to the stops and to fig:90:22, and say why.
3. The mock refuses a characterRange over the final CR and the fake does not, with no 26.5 probe: **deferred**. It needs AE; a p49-style case is the way. The new tests run on both models.
4. Stale pointer in src/ae/style-defaults.ts: fixed. It now names reads.test.ts "the 97 leaves of a layer style are p53's".
5. blind-rules off values: fixed. fontBaselineOption is FONT_FAUXED_SUPERSCRIPT on document and run, lineOrientation VERTICAL_RIGHT_TO_LEFT, and off.comp.resolutionFactor [1, 2], which differs past index 0. blind.test.ts passes.

## Departures from rulings

1. Section 6 says "the seed goes into the authored provenance". I put it in `meta.source.seed`, the motion run's own provenance. A track's `authored` says how its ease was authored, and nothing can say which tracks a draw reached. It is written only where the script drew or gave a seed, so the Phase 2 identity holds.
2. Section 6 says "measure first" for expressionError. The probe is written and not run (AE above), and the exporter half went in on p55's measured case. The open questions:
   - whether expressionError is filled before an evaluation (the exporter evaluates first either way)
   - whether a read raises a modal (p55 read `value` on a broken expression under beginSuppressDialogs and ended)
   - an expression that fails only after time 0, which is not seen
3. The merge rule for a text document both sides changed is unchanged (11.3: one conflict, next wins, AE's in the marker), so a human's fit policy beside next's text edit needs `--prefer ae` or `--resolve` to stand. A member-wise merge of typed text members would be a new merge ruling, which is Peter's call. Before this stage the policy read as nothing at all.
4. Item 9's build half is a new document (`flaggedSpatial()`) beside everyTrack, not a change to everyTrack, so the existing keys tests keep their counts.

## Tests changed, and why

No assertion was loosened.
- test/roundtrip/blind-rules.ts:
  - the autoFit enum gains the two policies
  - the box.size[1] exemption covers every fitted policy, which is the same rule as sameBox
  - the ae.boxAutoFitPolicy reason is rewritten to what is now true
  - off values: alsoFound 5
- test/roundtrip/not-held-merge.test.ts: the `through` literal gains 'static box autoFit HEIGHT_BASELINE' and 'static box autoFit HEIGHT_PRECISE_BOUNDS'. They are new kinds, read off the run, and let next's text through as 'static box autoFit' does.
- test/roundtrip/mutation-rules.ts: the two kinds and their two `/doc` causes.
- test/roundtrip/mutate.ts: the two moves, and FITTED replaces `=== 'HEIGHT'` on the box height (same rule).
- test/fake-ae/compare.ts: any fitted policy keeps the width alone (same rule).
- test/fake-ae/model/props.ts and layers.ts: the expression model above. An expression with no missing layer behaves as before, `value` included.
- test/fake-ae/exporter-attrs.test.ts `withSession` and test/roundtrip/reads.test.ts `withRun` take an optional appVersion (and aeTarget). The defaults are unchanged.

## Scripts beside this file

- `sab.py`: one sabotage or edit, with the runtime rebuilt.
- `run-identity.sh` and `run-identity-dist.sh`: the three Phase 2 scripts, through src and through dist.
- `dbg-fit.ts`: the merge over a human's fit policy.
- `matrix-exporter.txt`, `matrix-reads.txt` and `matrix-final.txt`: the sabotage runs.
- `check1.txt`: the first check, which failed on the schema regeneration. `check2.txt`: the final check.
- `build1.txt`, `build2.txt`, `sha1.txt` and `sha2.txt`: the two builds.
