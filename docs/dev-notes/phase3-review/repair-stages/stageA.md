## live
Section 7 rebuilt from test/motion/example.ts as handoff/rt16-section7-01, build 01M6FCZJ89XSR3RN7S7194R0JX. One AE script at a time through node bin/aeb.js ae run, display held by caffeinate, on AC. Bundle exit 0 in 3769 ms; exporter exit 0 in 2040 ms. Ingest: 0 human changes, 0 added, 0 deleted, 0 moved, 345 leaves and 171 keys on 23 layers. aeb motion verify exit 0. The exporter that ran equals runtime/dist/aeb-export.jsx byte for byte. The export JSON is 594,814 bytes. New in it: flags.timeRemapEnabled true on Spinner only; projectComps with 4 comps, all walked; id in the layer marker params, read back as fig:12:21 on the one layer printed. No new comp setting, marker field or mask field. 3 text documents with no new ae field and no runs. p49's table needed no correction. Multi-run text was not exercised, since section 7 has none. rt16-section7.aep was written at 16:29:54, after export-01.aep at 16:29:53, and nothing has run in AE since. I did not query project.dirty, to avoid launching another script. No osascript is running.

## tests
In order, each read from its log under /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/stagea:

1. npm run build: exit 0.
2. npm run check: first pass exit 1, on schema.test only. A comment edit in types.ts moved the source offsets gen-schema puts in a definition name. I regenerated and rebuilt, then reran the gates from build on. Second pass exit 0: 2758 tests, 2757 pass, 0 fail, 1 skipped. Lint 0 errors, 2 warnings, the one shown in work/live/rebase.js and neither reported as a change of mine. es3-gate 38 files, 0 problems. check-docs matches.
3. Second build: exit 0, 6 output files identical by shasum.
4. typecheck:extract: exit 0.
5. build-ease-matrix.ts --check: exit 0, 797 cells.
6. build-motion-example.ts --check: exit 0, current.

Mutation harness: passes as it stands; all six mutation tests are green in the check log.

identity.sh: exit 0. Section 7, reveal and UI Card entrance IRs byte identical. UI Card import 0 lines differ beyond clock and font path. aeb motion verify printed lines identical on motion-example-80, ease-matrix-80, reveal-80, ui-card-80, last-xc-02, final-expr-03.

control-handoff over real exports: 125 exports, 108 read no human change, 38 rows left, 18 not held, 0 invalid, 1 refused (lc-remap-03).

Goldens: 11 moved and accepted after reading every delta. The 10 call logs moved by marker id params; the 9 that run the exporter also moved by maxDepthSeen +1 from AEB.X.attr, evidence folders +1 and the palette line; tiny.calls moved by a trap row. tiny.export moved by strokeWidth 0 to 1, p49's default.

Scenarios against the old read: on a scratch copy with the old identity.ts, overlay.ts and rifx.ts under the new tests, identity.test and the fuzz gave 30 failing and 23 passing. The new tests that pass there read right already once the new fake exists: solid copy, paste into another comp, cut and paste (2), count decides, tie break, held filing, p55 with a record, contract [7], duplicate and rename, no marker and no token. On the old fake the paste and cut tests could not run, since Copy, Cut and Paste were not modelled. contract [7] rests on src/lottie/import.ts, which that copy kept; it fails against the old id with no separate run recorded here beyond the attacker's reproduction.

Fuzz: 200 seeded runs, 0 wrong with no row. 14.3 s alone, about 26 to 30 s inside npm test.

## departures
- Reach comes before the outside-home rule, against the ruling's sentence order. The fuzz found it: a layer cut and pasted inside its comp, then that comp duplicated. With the outside rule first, the unreachable backup holder threw out the live layer with no row.
- The fit test has two more triggers than the ruling. One Layer.id on two layers reads as not fitting, as the task's test case needed, and comp hits count toward own and other, because comps shifted by one with layers far away fit otherwise.
- One holder of a recorded token, inside the home comp under another name, now says IDENTITY_LOW_CONFIDENCE. The ruling is silent. Without it, a duplicate then delete of the original is a wrong answer with no row. test 'duplicate then delete the original' moved from low 0 to low 1. A lone holder outside the home comp with a new name stays silent, since the live rt15-section7-02 rename and precompose reads that way.
- With a record, a holder of another source kind is no such layer. That is identity [0]'s solid quoting a shape's token. A replaceSource keeps its id, so it never reaches this step. With no record the filter does not run, since a source can change kind there.
- In the no-record path a tokenless comp with the expected name counts as a candidate with a row, with no check that it holds this build's marker. The ruling says only 'the expected name'.
- The document text table holds more than the task's list: ligature, kerning, digitSet, fontBaselineOption, autoKernType, lineJoinType, baselineDirection, noBreak, lineOrientation. A text of one style has no runs, so a whole-document change would otherwise reach no field.
- Text enums go by name, not p49's numbers, with 13 lists added to AEB.X.ENUMS. A name holds if AE renumbers.
- AE_UNCOMPARED is now info or warn, on one row. The row goes to warn when any entry could not join a stream. The docs row says so.
- The fake's script.ts memoizes acorn parses and instrumentation by text, and FakeSession.export takes { file: true }, both to bring the fuzz down from 18.8 s to 14.3 s alone.
- The fake's text enums moved to AE's measured numbers, and ligature, strokeWidth, strokeOverFill, horizontalScale and verticalScale defaults moved to p49, beyond the rows the task named.

## open_issues
- Stage B must compare flags.timeRemapEnabled against the IR's time remap. expected.ts does not send it, and a naive union compare reads Spinner as changed on an untouched bundle.
- The fuzz runs 26 to 30 s inside parallel npm test, against 14.3 s alone. Its profile is flat, so I did not cut further. If 20 s applies under load, the IR it builds needs to shrink.
- Per-run reads and the camera, light, mask and marker fields rest on p49 and the fake. The live run had no multi-run text, no camera and none of those changed. The first real run of a styled text should be read for cost: each range now reads 25 members.
- The fake keeps separate counters for layers and items, where p52 measured one counter and 12 ids per comp. The import test proves renumbering, not the exact numbering. Undo is not modelled.
- control-handoff still calls ingestExport with no records, so contract [5]'s complaint stands for stage C. Its 108 of 125 is the no-record read.
- docs/ARCHITECTURE.md 11.2's match order and marker params are stale against P3-34. I left them for the wiring step. docs/commands.md and section 5.4 name no moved code, so they did not change.
- I read identity.md, replay.md, contract.md and probes.md as named. secondread.md and sabotage.md were not read.

## files
- /Users/peterhootman/Apps_Claude/aebridge/runtime/src/export/00-prelude.jsx
- /Users/peterhootman/Apps_Claude/aebridge/runtime/src/export/20-walk.jsx
- /Users/peterhootman/Apps_Claude/aebridge/runtime/src/export/30-props.jsx
- /Users/peterhootman/Apps_Claude/aebridge/runtime/src/export/50-text.jsx
- /Users/peterhootman/Apps_Claude/aebridge/runtime/src/export/99-main.jsx
- /Users/peterhootman/Apps_Claude/aebridge/src/ae/export-defaults.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/ae/rifx.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/ae/rifx.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/build/build-doc.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/build/build.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/build/motion.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/cli/evidence.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/cli/ae-ingest.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/ir/types.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/ir/export.schema.json
- /Users/peterhootman/Apps_Claude/aebridge/src/ir/run.schema.json
- /Users/peterhootman/Apps_Claude/aebridge/src/lottie/import.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/roundtrip/identity.ts
- /Users/peterhootman/Apps_Claude/aebridge/src/roundtrip/overlay.ts
- /Users/peterhootman/Apps_Claude/aebridge/docs/report-codes.md
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/identity.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/identity-fuzz.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/overlay.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/roundtrip/session.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/exporter-attrs.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/traps.json
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/traps.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/no-evidence.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/session.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/script.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/host.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/model/app.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/model/enums.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/model/items.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/model/layers.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/model/text.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/model/values.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/fake-ae/goldens/
- /Users/peterhootman/Apps_Claude/aebridge/test/runtime/mock-ae.ts
- /Users/peterhootman/Apps_Claude/aebridge/test/runtime/runtime.test.ts
- /Users/peterhootman/Apps_Claude/aebridge/dist/
- /Users/peterhootman/Apps_Claude/aebridge/runtime/dist/
- /Users/peterhootman/Apps_Claude/aebridge/handoff/rt16-section7-01/
- /Users/peterhootman/Apps_Claude/aebridge/work/export-01.export.json

