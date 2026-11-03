# unknown0

VERDICT: Phase 2 stands: the check.ts change only makes a negative slack positive, 55 motion and 6 runtime test files exit 0, 17 real IRs built at d14f5d3 and on the repair give identical chunks, manifests and expected exports (only the reversed `neg` differs, by design), dist rebuilds identical, and every golden delta is intended. docs/report-codes.md has a row for every emitted code, and 120 of 124 real exports ingest through the real CLI. The repair does not hold on three of its central claims. (1) "The merge reads its rows" fails on layer styles: a human's keyed style value reads HUMAN_NOT_TYPED, then the merge gives `result: 'next'` with 0 conflicts. (2) "An ingest that says ok validates and lints clean" was bought by running motion-time lint on what AE holds, so ordinary animator work now fails the ingest: two Gaussian Blurs on an added solid, a reversed added shape or text layer, a keyed anchor on an added text layer, a typo inside a token, and (AE behaviour unmeasured) a short path, unequal key vertex counts, a shortened nested comp. (3) The control's "0 invalid, 1 refused" is not what `aeb ae ingest` does, because control-handoff skips validateContract and records. The real CLI refuses 4, one of them yesterday's exporter on copyOf with a sentence that names no way out. Of the open issues, two are worse than stated (a comp that is only unmarked prints as gone; a Lottie ref with a space reads false changes on an untouched bundle), and eight departures have no text in the contract.

## [0] blocker: The merge does not read a not-held row on a layer style, so next overwrites a human's keyed style value with no row
WHERE: src/roundtrip/merge.ts:467
WHAT: P3-30 says the merge reads the second read's rows. The rows key style leaves as /styles/innerShadow/opacity (typed-map's kind form, from second-read.ts:66), and the merge looks up `${t.id}${ap}`, where ap is /styles/0/opacity. They never match. A human keys Inner Shadow Opacity; the ingest says it stays in After Effects and an update leaves it alone; the merge then records result 'next', which P3-11 says writes. 0 conflicts, no row. HUMAN_NOT_TYPED's fix column ('A change next makes there is a conflict, and AE keeps its own') is false here. The same lookup works on /doc and /transform/position (MERGE_CONFLICT, result ae), so only /styles misses.
REPRO:
node /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/style-merge.mjs (real rt15-card-01 export-01, innerShadow/opacity on fig:6:43 keyed, next sets styles[0].opacity 0.8)

aeb ae ingest: ok | 1 warn, 4 info
notHeld [{"id":"fig:6:43","pointer":"/styles/innerShadow/opacity"}]
0 conflict(s), 0 for a human, against build 01M6EWJVFFNQ857V2X4BB2ASFJ: 2 changed, 0 human layer(s), 0 deleted, 0 removed
aeb merge: ok | 1 info
fig:6:43/styles/0/opacity {"ae":false,"next":true,"result":"next","path":["ADBE Layer Styles","innerShadow/enabled","innerShadow/opacity"]}
merged style {"kind":"innerShadow",...,"opacity":0.8,...}

The control, nh-merge.mjs in the same folder: /doc and /transform/position both give MERGE_CONFLICT and result ae.
FIX: Key notHeld by one form: in merge, resolve /styles/<kind> to the list index, or look up with the kind pointer through qualifyPointer, and add a style case to the merge test.

## [1] blocker: Two same effects on a human layer fail the ingest: IR_GROUP_ORDER reads the second as out of order
WHERE: src/ir/lint.ts:515
WHAT: P3-30's lint step runs checkGroupOrder on a human layer's `extra`. Its regex takes the trailing digits of a matchName as an index. 'ADBE Gaussian Blur 2' twice reads 2 after 2 and is an error. The same goes for any repeated matchName ending in a digit (ADBE Glo2, ADBE Pro Levels2, ADBE Box Blur2). An animator's solid with two blurs gives `aeb ae ingest: failed`, exit 1. Added to a built layer it passes, because each item gets its own extra tree. The harness never added such a layer, which is why 56,030 moves read 0 invalid.
REPRO:
Real exporter path: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/t/fake-human.ts
'error IR_GROUP_ORDER /comps/0/layers/1/extra/0/children/1/children/1 "ADBE Gaussian Blur 2" follows "ADBE Gaussian Blur 2"; indexed groups must be in insertion order'

Real CLI on rt15-card-01: node .../scratch/cases.mjs human-two-blurs
==== human-two-blurs exit=1
0 human change(s), 1 layer(s) added, 0 deleted, 0 moved ...
aeb ae ingest: failed | 1 error, 5 info
A later `aeb merge` on the same document says ok, so the ingest's failure is the only stop.
FIX: Skip checkGroupOrder on a document with source.kind 'ae', or limit it to the dash and gap names it was written for.

## [2] blocker: Typed human layers skip the overlay's own rules: a reversed shape or text layer and a keyed text anchor fail the ingest
WHERE: src/roundtrip/overlay.ts:1033
WHAT: typedTransform goes through keysFromNative, which flips a reversed layer. fields() (line 1033) and typedDoc (line 1007) map keys in index order, and on a negative stretch keyTime descends with the index (p43), so lint reads IR_KEY_ORDER. Time-Reverse Layer on a layer the animator added, with keyed shape properties or Source Text, fails the ingest. typedTransform also writes a keyed anchor on a human text layer, which compareLeaf (line 779) sends to untyped on a built layer, so lint reads TEXT_ANCHOR_LOCKED.
REPRO:
node --experimental-strip-types --no-warnings .../scratch/t/fake-human.ts (real exporter, fake AE, comp.layers.addShape, Rect Size keyed, shp.stretch = -100)
'error IR_KEY_ORDER /comps/0/layers/0/contents/0/items/0/size/keys/1 layer "Reversed": key 1 at frame -30.009999999999998 does not follow key 0 at frame -0.01'

node .../scratch/cases2.mjs human-text-reversed human-text-keyed-anchor (real CLI, rt15-section7-01)
==== human-text-keyed-anchor exit=1
   error TEXT_ANCHOR_LOCKED /comps/0/layers/0/transform/anchor layer "Human title": a text layer's anchor is importer-owned and takes no keys
==== human-text-reversed exit=1
   error IR_KEY_ORDER /comps/0/layers/0/doc/keys/1 layer "Reversed note": key 1 at frame 0 does not follow key 0 at frame 60

Full path: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/cases2.mjs
FIX: In fields() and typedDoc, go through inCompOrder or keysFromNative as typedTransform does. On a human text layer send a keyed anchor to extra with a row.

## [3] blocker: The token grammar tightened in the exporter and not in lint: a typo inside a token fails the ingest with IR_EMITTER_MARK
WHERE: src/ir/lint.ts:1003
WHAT: P3-28 tightened the token to the id grammar in ids.ts and the exporter. TOKEN_HEAD in lint stays the loose /^aeb:(fig|cl|ae|svg|lt):/. A comment that starts like a token but no longer holds to the grammar (a space typed in it, a character deleted from a ULID) exports as token '' with the text as the human's note. It lands in layer.ae.comment or comp.comment, and lint calls it a token only the emitter may write. The ingest fails on a layer or comp comment. The same two loose regexes stand in build-doc.ts:77 and expected.ts:66, and builder 00-prelude.jsx:130 matters at the update.
REPRO:
node /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/cases.mjs broken-token-comment broken-token-comp-comment (real CLI, rt15-card-01)
==== broken-token-comment exit=1
aeb ae ingest: failed | 1 error, 1 warn, 4 info
   error IR_EMITTER_MARK /comps/0/layers/1/ae/comment /comps/0/layers/1/ae/comment: the first line "aeb:fig:6: 62 (typo inside the token)" is an identity token, which only the emitter writes (11.2)
==== broken-token-comp-comment exit=1
   error IR_EMITTER_MARK /comps/0/comment /comps/0/comment: the first line "aeb:fig:6 5" is an identity token, ...
FIX: TOKEN_HEAD reads commentToken from ids.ts, or lint skips this on source.kind 'ae', since noteOf already took every real token out.

## [4] blocker: Lint refuses values read from AE on built layers: a one-vertex path, unequal key vertex counts, and a remap past a comp a human shortened
WHERE: src/roundtrip/second-read.ts:69
WHAT: ingestExport runs the whole of lint at error level on what AE holds, and P3-29 says only 'lint skips what P3-16 says'. IR_PATH_TOO_SHORT, IR_PATH_VERTEX_COUNT and IR_VALUE_RANGE are motion-time rules whose fix text is for a script ('Equalize through the morph helper', 'lower the key, or lengthen Spinner'). An overlay that writes a human's path or comp length into the document meets them with no way to answer. Caveat: no probe here read a one-vertex path, unequal vertex counts across path keys, or what AE keeps of a remap key past a shortened comp, so these three rest on those edits being reachable in AE. The export shape is the one the overlay takes.
REPRO:
node .../scratch/cases.mjs path-one-vertex keyed-path-vertex-count (real CLI, rt15-card-01)
==== path-one-vertex exit=1
   error IR_PATH_TOO_SHORT /comps/0/layers/0/contents/0/items/0/path/k path has 1 vertex(es); two is the minimum
==== keyed-path-vertex-count exit=1
   error IR_PATH_VERTEX_COUNT /comps/0/layers/0/contents/0/items/0/path/keys/1/v layer "▨ UI Card corners": path key 1 has 17 vertices, key 0 has 16 (equalize with the morph helper)

node .../scratch/cases2.mjs nested-comp-shortened (rt15-section7-01, Spinner comp 3 s to 0.5 s)
==== nested-comp-shortened exit=1
   error IR_VALUE_RANGE /comps/0/layers/4/timeRemap/keys/1 layer "Spinner": its time remap holds frame 30 of comp Spinner, outside the 0 to 15 After Effects accepts, so the layer would fail in the run; lower the key, or lengthen Spinner

Folder of both scripts: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch
FIX: On source.kind 'ae', downgrade lint's script rules to rows at ingest, so that an ingest fails only on what the document cannot say. Write the list into P3-29.

## [5] major: A real export from yesterday's exporter refuses on copyOf with a sentence that names no way out, and the control's '0 invalid, 1 refused' is not what the CLI does
WHERE: test/roundtrip/control-handoff.ts:30
WHAT: Departure 10 removed copyOf from export.schema.json. handoff/rt-read-01/EVIDENCE/export-02.aep, a real human-edited export, now fails EVIDENCE_JSON_INVALID. The same export minus copyOf reads ok, so the schema is the only obstacle. The sentence is true and not actionable: the row's fix is 'Check the runtime version that wrote it', and rerunning that bundle's exporter is the way out (export-03 reads, because the old exporter had already minted), which nothing says. control-handoff.ts calls ingestExport directly, with no validateContract and no records, so the report's '0 invalid, 1 refused' misses it. Through the real CLI with records: 120 ok, 4 refused (lc-remap-03 BUILD_ID_MISMATCH, m100-02 and m40-02 older than timing.startedAt, rt-read-01/export-02 copyOf). The report also says 107 read no human change. The CLI's count is 104 clean, since 3 of the 107 are refused.
REPRO:
/bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/ctl.sh; node .../scratch/ctl-sum.mjs
total 124 clean 104
'BUILD_ID_MISMATCH:error': 1, 'EVIDENCE_JSON_INVALID:error': 3

In .../scratch/w3:
$ aeb ae ingest handoff/rt-read-01/EVIDENCE/export-02.aep -o work/e2.ae.aeir.json
aeb ae ingest: failed | 1 error, 1 info
| error | `EVIDENCE_JSON_INVALID` |  | the export does not match its schema, 2 problem(s), the first: /comps/0/layers/4/identity: unexpected property "copyOf" |
exit=1

same export with copyOf deleted from the JSON:
aeb ae ingest: ok | 3 warn, 9 info
2 human change(s), 3 layer(s) added, 0 deleted, 2 moved, against build 01M6ENQSQ26666JGYAAD5MZS6Q ...
exit=0
FIX: Keep copyOf in export.schema.json as an ignored optional field, and make control-handoff call what the CLI calls (validateContract, runRecord). At the least, name in the row and the message: run the bundle's exporter again.

## [6] major: A comp that lost its marker and token prints as 'gone from the project', its layers deleted for good, and the builder's reason is false
WHERE: src/roundtrip/overlay.ts:338
WHAT: Open issue 3 says no identity survives to find such a comp by. run.json's comps map holds its CompItem.id, so one survives. What is missing is the exporter telling Node which item ids exist. The main comp is reached by nothing, so clearing its comp marker and typing over its comment drops it and all its layers from the document, while AE still holds them. The printed sentence is false ('is gone from the project'), HUMAN_COMP_DELETED's fix column says 'Nothing; it stays deleted', and DELETED_LAYER_CHANGED then drops next's changes on every round. P3-31's stated purpose is that clearing a marker does not read as deleting a comp. The issue is stated in no place a user reads.
REPRO:
node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/t/fake-unmarked.ts (real exporter on the fake: c.comment = 'final approved by client'; c.markerProperty.removeKey(1))
exported marker [ 'Header', 'Spinner', 'Card' ]
deleted 14 changes 15
info HUMAN_COMP_DELETED comp "Home" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its 14 layer(s) read as deleted, but for any that moved out of it
FIX: Have the exporter list every CompItem.id in the project. Node then reads an id on record that is still listed as a comp not walked: uncompared, with a row that says how to restore it, never deleted.

## [7] minor: A Lottie comp ref with a space: 'the id on record covers it' is false, an untouched bundle reads human changes
WHERE: runtime/src/export/20-walk.jsx:172
WHAT: Open issue 8 says the id on record covers it. splitComment takes `aeb:lt:comp:Comp` as the token and leaves `1` as the human's note, so with records an untouched bundle reads 2 /comment changes, against P3-6's control. Without a run it reads both comps as deleted and as human comps. No fixture in test/fixtures/lottie has an asset id with a space, so this is rare. It is stated nowhere a user reads.
REPRO:
cd <repo>; node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch/t/lottie-space.ts
[ 'Comp 1', 'Comp 2' ] export comps [ [ 'lt:comp:root', 2, '""' ], [ 'lt:comp:Comp', 3, '"1"' ], [ 'lt:comp:Comp', 4, '"2"' ] ]
  with records: changes [ 'lt:comp:Comp 1/comment:comp', 'lt:comp:Comp 2/comment:comp' ] added 0 deleted [] []
  no records: changes [ 'lt:0:1/comp:leaf', 'lt:0:2/comp:leaf', 'lt:comp:Comp 1:comp', 'lt:comp:Comp 2:comp' ] ...
  HUMAN_COMP_DELETED comp "Comp 1" is gone from the project ...
FIX: Mint comp ids with no white space in src/lottie/import.ts (replace spaces when forming lt:comp:), or make the comp's root token a whole-comment match.

## [8] minor: Rows and statements in docs/report-codes.md that the code contradicts, and open issues no user can read
WHERE: docs/report-codes.md:11
WHAT: (a) AE_FILTERED, row and message, says of an expression that is off that 'no change to them is detected'. It reads as a keys change on the leaf and the document loses the expression, with no row that says switched off (open issue 6). (b) A comp label a human changed prints 0 human changes and appears in no row (open issue 1), though P3-24 sends it and P3-29 calls an unseen change a defect. (c) IDENTITY_LOW_CONFIDENCE leaves out the kept name of departure 1. (d) EVIDENCE_JSON_INVALID names timing.startedAt and not copyOf. (e) HUMAN_NOT_TYPED's fix column is false on styles (the first finding). (f) IR_* rows list stage validate, while the ingest now emits them at stage ae. (g) HUMAN_NOT_TYPED's second-read sentence on old bundles (ease-matrix-30, played-stretch-01) says the document does not hold what AE holds on a track no human touched.
REPRO:
node .../scratch/cases2.mjs comp-label
0 human change(s), 0 layer(s) added, 0 deleted, 0 moved ...
aeb ae ingest: ok | 3 info

node --experimental-strip-types --no-warnings .../scratch/t/expr.ts (final-expr-03, expression on fig:12:50 Scale off)
changes [ { id: 'fig:12:50', pointer: '/transform/scale', path: [...], kind: 'keys' } ]
[ 'info AE_FILTERED the exporter left out 1 expressionsOff: no document holds these and no change to them is detected' ]

grep -n 'comp label' docs/report-codes.md: no match

Folder: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/contract/scratch
FIX: Correct the rows, and add one line to AE_UNCOMPARED or a new info row for what the ingest knowingly does not compare (comp label).

## [9] minor: Eight of the thirteen departures have no text in the contract, and two contradict a ruling's words
WHERE: docs/dev-notes/phase3-contracts.md:75
WHAT: Grep of the contract finds none of these. (1) Lint skipping IR_MATTE_ORDER and allowing influence 0 on an ae document: P3-16 and P3-29 limit the skip to the box check. (2) FROM_BUILD (path 5.4e-4, literal 1e-12): P3-30 says 'any leaf that still differs'. (3) A token read on any line: P3-28 speaks only of what follows on the line. (4) Raw references layer:<id> and comp:<id>. (5) A comp with an id on record never falling back to a holder, which differs from the layers' rule. (6) copyOf refused, while P3-23's text still names it. (7) snapshot.bundle and the bundle's copy being portableDoc, while P3-3 says what a snapshot holds. (8) control-handoff running no records against P3-6. In addition, P3-30's 'a sabotaged overlay that does not write must fail it' has no standing test: the sabotage lives in a scratchpad, and mutation.test.ts and mutate.ts hold none, so a regression of that claim would go unseen.
REPRO:
cd <repo>; F=docs/dev-notes/phase3-contracts.md; for w in FROM_BUILD 5.4e-4 IR_MATTE_ORDER 'influence 0' 'layer:<' snapshot.bundle portable 'any line' anywhere 'CompItem.id on record' oldest control-handoff; do grep -c -- "$w" $F; done
all print 0
grep -n -i sabot test/roundtrip/mutation.test.ts test/roundtrip/mutate.ts: no match
FIX: Add one ruling, P3-34, stating each, and commit the one sabotage P3-30 names (overlay not writing) as a test that patches a copy.

## HELD
- check.ts slack: the only change is `/ Math.abs(speedUnit)`. On a positive unit it is byte-identical, and on a negative unit the old slack was negative, so it failed right builds. I read compareTrack and derivedNoise, and P3-33's text matches. It loosens nothing past stretch 100. 55 test/motion and 6 test/runtime files, run one at a time, all exit 0.
- track-info.ts: only kinds spatial and color take |unit|. oneD and multiD stay signed, and separated Position is oneD. This matches p47 (probes/results/26.5-mac/p47_reversed.json): stored = comp x |S|/100, Rotation signed. handoff/rt15-neg-01/EVIDENCE/ease-check.json reads 312 compared, played 7 of 7, 21 readings, pass.
- Phase 1 and 2 build: 17 real IRs (t/bc.ts, one fixed build id) at d14f5d3 and on the repair. *.data.*.jsx, *.manifest.jsx, manifest.json, expected.export.json and REPORT.md are identical on all 16 that are not reversed; the 18th (remap-neg) refuses on both. Only aeb-export.config.jsx, aeb-export.jsx, lib/aeb-runtime.jsx and snapshot.json differ. `neg` differs in the data chunk and expected, by design.
- Files the task names: expressionPolicy is only exported. rootTokens goes through varStatement. COMP_UNREACHABLE changed its message and is true, since expected.ts already holds every comp. manifest.ts adds a field. run.schema gains an optional comps. lint's fromAe is set before checkComp and gates only source.kind 'ae'. No motion or scene document changes behaviour.
- Goldens read line by line in two files and tallied over all nine. Every delta is one of: the run report longer by the comps map, a channel folder 8 to 9 with the item#18 to item#19 that follows, 'new tokens N' dropped from the export line, 1 ms of fake clock from fewer calls, and the CRC of that text. Nothing parses 'new tokens' (grep of src and runtime/src). Intended.
- dist: npm run build in the frozen copy leaves dist/aeb.cjs, dist/runtime and runtime/dist identical by shasum.
- report-codes: my own scan of every UPPER_SNAKE literal in src and runtime/src finds no emitted code without a row, and no row without an emitter except REFERENCE_PLATE, marked historical. item(level, code) level mismatches: 0. test/report-codes.test.ts exits 0.
- Older files: 120 of 124 real exports ingest through the real CLI with records, and IDENTITY_UNRECORDED fires on none, so an old run.json with no comps and an old snapshot with no bundle read. Old ae documents work/rt/edited and control validate and merge ok under the repaired code. merge without .aeb says 'keep the bundle whole, or pass --base', which is true and worked.
- IDENTITY_UNRECORDED: a bundle reached with no run prints a true, actionable sentence (lone/ in w3), and a real run-01.aep holds comps.
- Tokens: all 681 comp ids and 15,270 layer ids in 158 real expected exports hold to the tight grammar (ids-scan.mjs), so tightening cost no real bundle. The fixture's fig:1:70c was invented.
- The exporter writes nothing: grep of `.comment =` in runtime/src/export finds none. The token regex equals ids.ts, by a test I read.
- The 18 not-held rows: 14 are on ae-block layers at stretch 200 and 50 in played-stretch-01, 4 on effect Point tracks in ease-matrix-30. Both builds predate the fix (played-stretch-02 built 2 minutes later and ease-matrix-40 read clean). The builder's attribution holds, though the row's sentence is wrong there.
- The merge's reading of notHeld on /doc (auto leading) and /transform/position (Z): MERGE_CONFLICT, result ae.
- Contract's p47, p48 and rt15-neg-01 numbers match REPORT.md section 21, the result JSON and the evidence.
- Schema enums: every AE blend name is in BlendMode. 243 integer leaf moves on UI Card refuse only values outside AE's dropdowns.
- P3-29 union fields: flags, comp settings and marker fields the exporter sends are all compared, except comp label (open issue) and collapse on shape and text (P3-5).
- dirty, ids type and fake rows: precompose-branches-unmeasured is in traps.json pending, and every fake model change has a tagged trap row.

## NOT RUN
- No After Effects, by rule. So I could not confirm in AE that a one-vertex path, unequal vertex counts across path keys, or a remap key past a shortened comp are held as my edits assume. Those three are marked in their finding.
- I did not run the full mutation harness (mut.ts) or any sabotage. The harness and sabotage counts rest on the builder's log, and other readers hold those lenses.
- I did not run `npm run check` as a whole, by the single-file rule. Beyond test/motion and test/runtime I ran only phase1-goldens, phase0, timing, report-codes, control and portable-snapshot, each alone, all exit 0.
- I did not attack identity's holder rules in depth (duplicates, precompose order). That is another reader's lens, and I checked only the rule text against the code.
- A human's UI delete of a layer style: unmeasured, needs a person at AE.
- I did not re-verify the live rt15 run's stated counts for the 11-change edit row by row. I confirmed its ingest totals through the CLI: 11 changes, 3 added, 1 moved.
- Windows, by standing ruling.
