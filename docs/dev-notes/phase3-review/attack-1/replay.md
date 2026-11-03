# unknown2

VERDICT: The builder's count of 42 of 44 closed does not hold, though most of the repair does. Every original reproduction was rerun. 21 of the 27 blockers and majors are gone as written, and they stayed gone against the sibling I tried where that sibling's own issue was not the one that broke. Five changed: s1[2], s3[2] and s2[7] are gone only with a run on record. s3[5] is closed in Node and reopened through the exporter. s3[6] still reproduces in its third case. skeptic1 [1] and skeptic2 [1] and [2] pass their own reproductions, but the fix is narrower than the ruling, because the sibling case fails. New blockers came out of the nearby variants. The worst is a regression: P3-31's root-by-comment lets the exporter of build B stamp build B on the project of build A, so ingest invents a human change and `aeb motion verify` passes, where the pre-repair tree refused both with BUILD_ID_MISMATCH. A human camera or light, a human text with a keyed anchor, a nested comp shortened under a time remap, a path of one vertex, a path key with another vertex count, and a hand-damaged token each exit 1 on a real project. P3-29's "detection is exact" is false for Faux Bold, Horizontal Scale, the 3D switch, Quality and the comp Motion Blur switch, which read 0 changes and no row. What held is real: the rewritten harness (56,030 of 56,030, and it fails when sabotaged), id-on-record identity, the fake's id order, the exporter writing nothing, Phase 2 verify parity on five real bundles, the reversed-layer fix across six more families, and the builder's live numbers. Identity, order, unit conversion and the typed overlay are sound. Refusal on what a human can really make, and blindness to what the exporter never sends, are not.

## [0] blocker: Regression: another build's exporter stamps its own id on this project, so ingest invents an edit and verify passes
WHERE: runtime/src/export/99-main.jsx:82
WHAT: P3-31 makes a comp a root when its comment holds a root token, and comp and layer tokens are the same across builds of one document. 99-main.jsx then takes the id from cfg when rootsBy is marker, whatever the comp's marker says. So bundle B's exporter on the project of build A walks every comp, writes buildId B, and the export's own marker still says A. BUILD_ID_MISMATCH no longer fires. Anything that differs between A and B reads as a human change, owner human, and a human edit that lands on B's value reads as nothing. `aeb motion verify` passes a bundle that never ran. This reopens skeptic3 [5] through the exporter and replaces skeptic1 [8]. No row but IDENTITY_UNRECORDED, which says something else.
REPRO:
S=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/replay/scratch; cd $S/ex. Build B differs from A in one static opacity. Nothing was touched in AE.

REPO=<review14/exporter/repo> SCRATCH=$S/ex/ctl node --experimental-strip-types --no-warnings ctl/x1c.ts (pre-repair)
export.buildId 01JBAAAAAAAAAAAAAAAAAAAAAA rootsBy (none) comps 4 roots 1
--- ae ingest exit 1
--- motion verify exit 1
| error | BUILD_ID_MISMATCH | handoff/home-02/snapshot.json is build 01JBBBBBBBBBBBBBBBBBBBBBBB and the export came from build 01JBAAAAAAAAAAAAAAAAAAAAAA |

REPO=$R same script (this tree)
export.buildId 01JBBBBBBBBBBBBBBBBBBBBBBB rootsBy marker comps 4 roots 4
--- ae ingest exit 0
1 human change(s), 0 layer(s) added ... against build 01JBBBBBBBBBBBBBBBBBBBBBBB
--- motion verify exit 0
ease round trip: pass (19 track(s), 171 key(s), 4033 comparisons ...)

x1.ts adds: the comp marker in the export says build [ '01JBAAAAAAAAAAAAAAAAAAAAAA' ]; changes ["fig:12:21/opacity"]; doc opacity of Close {"k":100}
FIX: Read the id from the marker when a root has one, and let the comment make a comp a root only when its marker is gone. In Node, refuse BUILD_ID_MISMATCH when any comp's aeb marker names a build other than export.buildId.

## [1] blocker: A human camera or light refuses the ingest
WHERE: runtime/src/export/20-walk.jsx:308
WHAT: A camera or light has no blendingMode, so nameOf returns the string 'undefined', the export schema takes it, and overlay.ts:933 copies it into the document, which the schema refuses. kindOf has a branch for a camera, so the case was meant to work, but the blend never reached it. A camera is one of the commonest things an animator adds. This is skeptic2 [2]'s class of refusal. The harness adds no layer kinds, and the blend reading of a camera is the fake's (see not_run).
REPRO:
REPO=$R SCRATCH=$S/ex node --experimental-strip-types --no-warnings x10.ts (spill to disk, then the real CLI)
=== a camera added: exit=1
0 human change(s), 1 layer(s) added, 0 deleted ...
aeb ae ingest: failed | 1 error, 6 info
   error SCHEMA_INVALID /comps/0/layers/0/blend /comps/0/layers/0/blend: must be equal to one of the allowed values
=== a light added: exit=1 (same row)

x5.ts prints the layer's flags: {"enabled":true,...,"blend":"undefined",...} source {"kind":"camera"}
FIX: In AEB.X.flags send 'NORMAL' when blendingMode is undefined, or in typedLayer use NORMAL when the value is not in the BlendMode enum.

## [2] blocker: Lint rules meant for a build still refuse what a human can make: exit 1 on five ordinary edits
WHERE: src/ir/lint.ts:602, 401, 470, 295, 1009
WHAT: P3-29 says an ingest that says ok validates and lints clean, and refusing the animator's real project is the failure it names. Only IR_MATTE_ORDER, influence 0 and the AABB check were relaxed for source.kind ae. Still refused: (1) a nested comp shortened under a time remap, IR_VALUE_RANGE, whose advice is to change the art, (2) a path key with another vertex count, which a pasted path gives, IR_PATH_VERTEX_COUNT, (3) a path cut to one vertex, IR_PATH_TOO_SHORT, on a built layer or a human shape, (4) a human text layer with its Anchor Point keyed, TEXT_ANCHOR_LOCKED, since typedTransform writes the keys, where overlay.ts:160 handles the same case on a built layer, (5) a comment that starts with the prefix but is no token, a hand-damaged token or a note, IR_EMITTER_MARK, because lint's TOKEN_HEAD is looser than the grammar the exporter now reads. Case 5 is skeptic1 [1]'s neighbour: one backspace in the Comment column refuses the project. The harness holds validate and lint only on the moves it makes, and it makes none of these.
REPRO:
cd $S/ov; node --experimental-strip-types --no-warnings t1.ts (ingestExport on real exports), then the CLI on a real bundle, rt15-section7-01 export JSON edited by $S/ex/edit.mjs:
--- vertex1
1 human change(s) ...
aeb ae ingest: failed | 1 error, 3 info
| error | IR_PATH_TOO_SHORT | /comps/0/layers/0/contents/0/items/0/path/k | path has 1 vertex(es); two is the minimum |
--- keycount
aeb ae ingest: failed | 1 error, 3 info
| error | IR_PATH_VERTEX_COUNT | .../path/keys/1/v | layer "Menu": path key 1 has 10 vertices, key 0 has 12 (equalize with the morph helper) |
--- remap (Spinner shortened to 0.5 s)
2 human change(s) ...
aeb ae ingest: failed | 1 error, 1 warn, 3 info
| error | IR_VALUE_RANGE | /comps/0/layers/4/timeRemap/keys/1 | layer "Spinner": its time remap holds frame 30 of comp Spinner, outside the 0 to 15 After Effects accepts ... lower the key, or lengthen Spinner |

REPO=$R SCRATCH=$S/ex ... x10.ts:
=== a human text with its Anchor Point keyed: exit=1
   error TEXT_ANCHOR_LOCKED /comps/0/layers/0/transform/anchor layer "a": a text layer's anchor is importer-owned and takes no keys
=== a token with its last digits deleted by hand: exit=1
   error IR_EMITTER_MARK /comps/0/layers/0/ae/comment ... the first line "aeb:fig:12:" is an identity token, which only the emitter writes (11.2)
=== a note that opens with the prefix: exit=1
   error IR_EMITTER_MARK ... the first line "aeb:cl: ask Pete" is an identity token ...
FIX: On a document from AE, drop these five to warn or skip them, as P3-16 did for the box check. Make TOKEN_HEAD the full id grammar of ids.ts. For keys on a human text's anchor, go to untyped as the built path does.

## [3] blocker: Edits the exporter never reads: 0 changes and no row, against 'detection is exact'
WHERE: runtime/src/export/50-text.jsx:39, runtime/src/export/20-walk.jsx:296, runtime/src/export/20-walk.jsx:339
WHAT: skeptic2 [1]'s fix compares the union of what the exporter sends, and the harness moves only what it sends, so its 'every text attribute AE reports' is every attribute the exporter reports. P3-29 says a change that goes unseen is a defect. Faux Bold, Faux Italic, Horizontal and Vertical Scale, Superscript, Subscript and paragraph indents are not sent at all. Nor are the layer switches for 3D, Quality, Frame Blending, Preserve Underlying Transparency and Effects, or the comp settings for Motion Blur, Frame Blending, Pixel Aspect, Shutter Angle and Start Timecode. None is in AE_FILTERED's list except 3D members. AE keeps the value, but the document and every row say nothing changed, and a rebuild drops it. skeptic2 listed the layer flags under not reviewed. The builder's open issues do not list them.
REPRO:
REPO=$R SCRATCH=$S/ex node --experimental-strip-types --no-warnings x8.ts
=== Faux Bold: on the fake false -> true; changes 0 []
=== Faux Italic: on the fake false -> true; changes 0 []
=== Horizontal Scale 80: on the fake 100 -> 80; changes 0 []
=== Vertical Scale 80: on the fake 100 -> 80; changes 0 []
=== Superscript: on the fake false -> true; changes 0 []
=== Subscript: on the fake false -> true; changes 0 []
=== First Line Indent: on the fake 0 -> 20; changes 0 []
=== control: tracking 20: on the fake 0 -> 20; changes 1 [fig:12:32/doc]

x7.ts
=== Close: 3D switch on: changes 0 [] added 0, items 
=== Close: Quality to Draft: changes 0 [] added 0, items 
=== Close: frame blending: changes 0 [] added 0, items 
=== Close: Preserve Underlying Transparency: changes 0 [] added 0, items 
=== Close: effects switch: changes 0 [] added 0, items 
=== Home: comp motion blur switch: changes 0 [] added 0, items 
=== Home: pixel aspect: changes 0 [] added 0, items 
=== Home: frame blending switch: changes 0 [] added 0, items 
=== Home: shutter angle: changes 0 [] added 0, items 
=== Home: start timecode: changes 0 [] added 0, items 

grep -c "fauxBold\|horizontalScale\|superscript\|firstLineIndent" runtime/src/export/50-text.jsx
0
FIX: Send these in the text ae block, flags and settings, with expected at AE's default, and compare them so each gives a HUMAN_NOT_TYPED row. Failing that, state the list in AE_FILTERED and drop 'exact' from P3-29.

## [4] blocker: With no run read, a deleted comp refuses and a comp comment edit reads as a deleted comp
WHERE: src/roundtrip/overlay.ts:349, src/roundtrip/identity.ts:92
WHAT: s1[2], s2[7] and s3[2] are closed only with a run on record. P3-28 says run records unreachable are said, and a missing layer is then not called a deletion. An export carried to another machine is that case. (1) A precomp layer and its comp deleted: the layer stays under the no-run rule, the comp goes, and validate gets a dangling ref, exit 1, the same dead end as EXPORT_PARTIAL with a new code. (2) A comp comment replaced: the comp is walked and whole, but with no record comps() cannot name it, so `gone` holds it and HUMAN_COMP_DELETED says it is gone from the project while its layers read as moved to a human comp. That is permanent under 11.3, on a comment edit. The comp is reached by a precomp layer whose token held, so it can be named. No fallback does.
REPRO:
REPO=$R SCRATCH=$S/ex node --experimental-strip-types --no-warnings c1.ts (real CLI, run file present or removed)
--- precomp and comp deleted, run on record: exit=0
4 human change(s), 0 layer(s) added, 3 deleted ...
--- precomp and comp deleted, run not read: exit=1
3 human change(s), 0 layer(s) added, 2 deleted ... 1 not compared
aeb ae ingest: failed | 1 error, 1 warn, 8 info
   warn IDENTITY_UNRECORDED  no run of build ...
   error IR_DANGLING_REF /comps/0/layers/4/comp precomp layer "Spinner" names a missing comp "cl:3WF9VVD6HRS921BD65Z4PDSZGS"
--- comp comment replaced, run on record: exit=0
1 human change(s), 0 layer(s) added, 0 deleted, 0 moved
--- comp comment replaced, run not read: exit=0
2 human change(s), 0 layer(s) added, 0 deleted, 2 moved
   info HUMAN_COMP_DELETED cl:3WF9VVD6HRS921BD65Z4PDSZGS comp "Spinner" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its 2 layer(s) read as deleted, but for any that moved out of it
FIX: In followRefs, drop or mark a kept precomp layer whose comp is gone. In comps(), name a tokenless comp from the built precomp layer that references it. With no records, say a comp was not found and do not read it as deleted.

## [5] blocker: A note over a script layer's token, then a precompose, reads as a deletion plus a human layer, with no low-confidence row
WHERE: src/roundtrip/identity.ts:47
WHAT: This is skeptic1 [1]'s exact symptom, by another route. The note alone is fine. A precompose gives a new Layer.id, and a cl: layer has no marker nodeId, so all of P3-28's rules are spent. Everything falls to the human's: the layer reads deleted, 11.3 makes that permanent, its nudge has no row, its children read as reparented, and nothing says this was a guess. The fig: twin of this case holds through the marker (x3.ts case C). svg: and lt: layers share the gap. The builder's open issues name this for a comp, not for a layer.
REPRO:
REPO=$R SCRATCH=$S/ex node --experimental-strip-types --no-warnings x3.ts
=== B: note over a cl: token, nudged, then precomposed alone (id changes)
  changes: fig:12:37/parent[flag] | fig:12:37/transform/position[leaf] | fig:12:36/parent[flag] | ... | cl:2B1D8JT4MJWXM6PTVW57JQZ08C[identity]
  added: [{"id":"ae:A0000000000000000000000025","comp":"fig:12:1"},{"id":"ae:A0000000000000000000000024","comp":"ae:C0000000000000000000000838"}] deleted: ["cl:2B1D8JT4MJWXM6PTVW57JQZ08C"] moved: []
(no IDENTITY_LOW_CONFIDENCE row)
=== C: note over a fig: token, nudged, then precomposed alone
  changes: fig:12:21/ae/comment[identity] | fig:12:21/transform/position[leaf]
  moved: [{"id":"fig:12:21",...}]
FIX: Write the token into the aeb marker's params for every layer at build, and have markerToken read it, so a cl: layer has what a fig: layer has. Failing that, where a token is unheld and a human layer in the same comps shares its name and source, say low confidence and not deleted.

## [6] major: A note over the token cuts the gradient join: a human preset is lost, and the row gives a false reason
WHERE: src/ae/rifx.ts:344
WHAT: P3-28 moved identity off the comment everywhere but here. paintsByToken still files a stream by the token on cmta, so a layer with a replaced comment has no streams. The layer keeps its identity and its comment row, but the preset is not compared, the document keeps the old stops, and AE_UNCOMPARED says no saved project came with the export, or the paint holds the AE default. Both are false. Nearby: a note before, after or above the token all hold.
REPRO:
REPO=$R SCRATCH=$S/ex node --experimental-strip-types --no-warnings x2.ts
=== control: preset on the layer
  changes ["fig:6:7/contents/0/items/1/stops"] added 0 deleted 0 low 0
  doc stops {"pos":0,"mid":0.5,"rgb":[0.427451,0.290196,1]} n 3
=== note replaces the token, then a preset
  changes ["fig:6:7/ae/comment"] added 0 deleted 0 low 0
  uncompared [{"id":"fig:6:7","pointer":"/contents/0/items/1/stops","reason":"no stream joined this paint: no saved project came with the export, or the paint holds the AE default"}]
  doc stops {"pos":0,"mid":0.5,"rgb":[1,0.858824,0.419608]} n 2
=== note before the token, then a preset
  changes ["fig:6:7/ae/comment","fig:6:7/contents/0/items/1/stops"] ...
FIX: Key streams by comp name and layer order or name as well as token, and join a tokenless holder by its place in its comp. At least give the row a true reason.

## [7] major: skeptic3 [6] reproduces in its third case: -o the .aeb snapshot still overwrites it, exit 0
WHERE: src/cli/evidence.ts:251
WHAT: The guard compares -o with the snapshot and expected file this run found. The bundle's copy is found first, so the .aeb copy, the one that holds the builder's paths and the only one left when a bundle moves, is not guarded. The finding named this case. The next ingest from outside the bundle refuses with build undefined.
REPRO:
/bin/bash $S/ing/o.sh
--- s3[6] third case: -o the .aeb snapshot
1041328964 264109 .aeb/builds/01JBSESSI0N000000000000000/snapshot.json
exit=0
wrote .aeb/builds/01JBSESSI0N000000000000000/snapshot.json
aeb ae ingest: ok | 3 info
2709923504 399054 .aeb/builds/01JBSESSI0N000000000000000/snapshot.json
loose export now: exit=1
| error | BUILD_ID_MISMATCH |  | .aeb/builds/01JBSESSI0N000000000000000/snapshot.json is build undefined and the document came from build 01JBSESSI0N000000000000000 |

The bundle's snapshot and expected do refuse: exit=2 CLI_USAGE. Also unguarded: -o manifest.json exit=0, -o EVIDENCE/run-01.aep exit=0, and the next ingest then says IDENTITY_UNRECORDED.
FIX: Refuse any -o inside a bundle or under .aeb/builds, not only the two paths found.

## [8] major: The Layer.id on record beats an intact token with no row: one renumbering scrambles every identity
WHERE: src/roundtrip/identity.ts:151
WHAT: The rule reads the id on record whatever the comment says, and nothing checks the two against each other. Where every token stands and the ids disagree, the export is telling you the record does not fit this project. Ingest says ok instead. Ids restart per project on real AE (Layer 55 and CompItem 7 in rt15-section7-01, -02 and rt-read-01 alike), so a project imported into another could collide with the record. Whether AE renumbers on import is unmeasured, as skeptic1 said, so this reproduction is a simulated shift of a real export.
REPRO:
cd $S/ing/real; node $S/ex/shift.mjs ids/export-01.export.json handoff/rt15-section7-01/EVIDENCE/export-71.json 3 (every Layer.id +3, every token untouched, on a real untouched export)
ids now 58 84
aeb ae ingest handoff/rt15-section7-01/EVIDENCE/export-71.json -o ids/shift.ae.aeir.json
160 human change(s), 4 layer(s) added, 4 deleted, 7 moved, against build 01M6EWJV59CHNMWN0RGSJGCGCS: 170 leaves and 4 keys compared on 19 layers, 28 not typed, 1 not compared
aeb ae ingest: ok | 26 warn, 46 info
no IDENTITY_LOW_CONFIDENCE in the report
The same export unshifted: 0 human change(s).
FIX: Where a hit's own comment holds a different token of the build, and that token has a holder of its own, treat the record as not fitting: read by token and raise IDENTITY_LOW_CONFIDENCE, or refuse. Then measure Layer.id across a project import.

## [9] major: Main comp with marker and comment cleared reads as deleted, 14 layers with it (disclosed, but the row is false)
WHERE: src/roundtrip/overlay.ts:338
WHAT: The builder lists this in open issues, and it reproduces as listed. It stays a finding because HUMAN_COMP_DELETED states 'gone from the project' as fact, when the comp stands in AE with every layer, and 11.3 makes that permanent. The CompItem.id on record is in hand, and the export does not carry the project's comp ids, so nothing can check it. It is likeliest on the main comp, which nothing references.
REPRO:
REPO=$R SCRATCH=$S/ex node --experimental-strip-types --no-warnings x6.ts
=== main comp marker and comment cleared, others kept: changes 15 added 0 deleted 14 moved 0 missingRoots 0
   info HUMAN_COMP_DELETED fig:12:1 comp "Home" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its 14 layer(s) read as deleted, but for any that moved out of it
FIX: Have the exporter list every CompItem.id in the project, walked or not. A recorded id on that list is a comp not walked, not a deletion.

## [10] minor: skeptic1 [6] reproduces: a comp label a human changed has no row
WHERE: src/roundtrip/overlay.ts:406
WHAT: As the builder says, open.
REPRO:
REPO=$R SCRATCH=$S/ex ... s15.ts
Home label in export 5 comment "human note"
  changes: fig:12:1/comment[comp]
doc comp label undefined comment "human note"
FIX: None

## [11] minor: Pasted pages indented, with a page that ends on a space, refuse with advice that cannot help
WHERE: src/roundtrip/ingest.ts:36
WHAT: pageOf tries the body as is and trimmed both ways. Indentation in front of a page that really ends on a space fits neither, and the row says page 2 fails its checksum, though pasting it again gives the same. Sibling of skeptic3 [1]. Only an indented paste reaches it.
REPRO:
node --experimental-strip-types --no-warnings $S/ing/t/pg.ts
page 2 ends with "Spinner "
no newlines read whole
LF read whole
each line indented, as a quoted mail or a code block leaves it REFUSED page 2 of 3 fails its checksum: d6cd2baf against 47ae39c9
FIX: Try trimStart and trimEnd alone as well.

## [12] minor: The second read repeats a row it says it does not repeat
WHERE: src/roundtrip/second-read.ts:60
WHAT: The comment above ingestExport says a row the overlay gave is not given twice, but `said` compares `at`, and compareSource files at the bare id while the second read files at `id pointer`.
REPRO:
REPO=$R SCRATCH=$S/ex ... x11.ts
=== built solid-like layer made an adjustment layer: added 0, export schema 0
   warn HUMAN_NOT_TYPED cl:23HN8233W9D4WZECT0Q338VFDB "Dim": its source changed in After Effects ...
   warn HUMAN_NOT_TYPED cl:23HN8233W9D4WZECT0Q338VFDB /source /source: the second read found the document does not hold ...
FIX: File compareSource's row at `${id} /source`.

## [13] minor: The harness still holds a copy of the code's group mapping
WHERE: test/roundtrip/mutate.ts:963
WHAT: skeptic2 [8] reason 3, for groups only. The header says nothing imports the overlay's helpers, and P3-30 says the pointer comes from typed-map, not a copy. Leaf pointers now do. groupPointer is the overlay's function retyped, so a wrong group mapping still agrees with itself. The rest of the finding is gone.
REPRO:
sed -n 960,976p test/roundtrip/mutate.ts prints function groupPointer(path) with the same branches as src/roundtrip/overlay.ts:122: 'ADBE Mask Atom' /masks/i, 'ADBE Text Animator' /animators/i, 'ADBE Text Selector' /selectors/i, Effect Parade /effects/i, Root Vectors /contents/i and /items/i.
FIX: None

## HELD
- skeptic1 [0] BLOCKER, gone. s3.ts A3: changes fig:12:21/transform/position[leaf], moved fig:12:21 to the new comp, copy ae:A...24 copyOf aeb:fig:12:21, IDENTITY_LOW_CONFIDENCE 'Layer.id 25 in comp "Close group"'. G: changes fig:12:21/transform/position[leaf], Close moved to Group, no false move into Home 2. s2.ts A, A2, B read the same. Variants x3.ts F, G, H (note then duplicate, original renamed, copy renamed back to the name): each guess carries IDENTITY_LOW_CONFIDENCE. In G and H the guess is the copy, which the row says, so that holds as ruled.
- skeptic1 [1] BLOCKER, gone as written, fix narrower. s18.ts: note over, before, above and after the token each read changes fig:12:21/ae/comment[identity] | fig:12:21/transform/position[leaf], added [], deleted []. s21.ts: 0 schema problems. x3.ts A: same on a cl: token. Its siblings broke: the blocker on cl: plus precompose, IR_EMITTER_MARK on a damaged token, the major on the gradient join.
- skeptic1 [2] BLOCKER, changed: gone with a run (c1.ts exit=0, 3 deleted, HUMAN_COMP_DELETED; comment replaced exit=0, 1 change, 0 moved). With no run it refuses another way: see the no-run finding.
- skeptic1 [3] MAJOR, gone. replay-p41.ts then p41-sem.mjs: true_new AE S1:31 S2:30 S3:28 S4:27 S5:26, fake 14 13 12 11 10, the same order. live-edit.test.ts now runs the edit script on FakeSession. 5 rows remain, all named in the probe-replay KNOWN list: dirty_after_save, dirty_after_open, active_after_open, reopened.time_new posValue 0 and 1.
- skeptic2 [0] BLOCKER, gone. cli-run.sh export-21 real data: 1 human change(s). b2.ts: stack fig:6:37/contents/0/items, b14.ts: stack fig:9:5/effects, second read clean. Variant t2.ts: the only selector deleted and a selector added above both read one row.
- skeptic2 [1] BLOCKER, gone as written, fix narrower. export-22: 1 human change(s). b2.ts stroke, caps, baseline shift and spaceBefore each read leaf fig:6:13/doc, b7.ts point to box reads leaf, second read clean. What the exporter never sends is the blocker above.
- skeptic2 [2] BLOCKER, gone as written. export-23: exit=0 warn HUMAN_NOT_TYPED fig:6:43 /styles/innerShadow/opacity. export-24: exit=0 warn HUMAN_NOT_TYPED fig:6:19 /animators/0/enabled. b5 and b6: effect, selector and mask off read untyped with no schema row. Sibling refusals are the camera and lint blockers.
- skeptic2 [3] BLOCKER, gone. b12.ts: item-removed fig:6:19/animators/0/props/tracking, animators after [["opacity"]]. b14.ts: both properties of animator 1 deleted, animators [ 'aeb', 'second' ]. Variant t2.ts: the only selector deleted reads item-removed, ir [].
- skeptic2 [4] BLOCKER, gone. b1.ts slide: ir start/in/out now 15 15 75, export frames 15 15 75, second read clean. b16.ts off-grid slide: flag fig:12:21/startTime only.
- skeptic2 [5] BLOCKER, gone. b1.ts: comp fig:12:1/fps, durationFrames 120, workArea [0,120], key t [0,48]. Variants x6.ts: 29.97, 23.976, 25, a nested comp under a time remap, and a layer moved out into a comp at another rate all read 1 fps row, notHeld null, comps at the right lengths.
- skeptic2 [6] BLOCKER, gone. b14.ts: item-added ADBE Drop Shadow:1 only, the keyed track untouched. Variant t2.ts: a selector added above, and an effect duplicated with the original edited, both read as an added item, no write over Claude's values, which is what the ruling pairs for.
- skeptic2 [7] BLOCKER, changed: gone on a marker walk with a run. cli-run.sh export-26, an old-format export with no rootsBy, still refuses EXPORT_PARTIAL, correctly, since that exporter did stand on the active comp.
- skeptic2 [8] BLOCKER, gone. Full run on this copy: moves 56030 named 56030 held 33917 wrong 0 lost 0 invalid 0 inside 21140 false 0 limited 8437. A scratch copy with the write removed, PATH_NOISE 4, STOP_NOISE 0.02, BG_STEP 0.05, TEXT_FILL_NOISE 0.05 gave moves 56030 named 51615 held 2560 wrong 4415 lost 2747. MEASURED holds literals, and validate and lint run on each move. One residue is listed as a minor.
- skeptic2 [9] MAJOR, gone. export-25: ok exit=0, then aeb validate ok exit=0. b5.ts mask mode NONE and inverted, b7.ts owner of a helper deleted: no lint row.
- skeptic2 [10] MAJOR, gone. t4.ts: expression removed, doc holds expression null, keys 2. b2.ts Source Text expression: HUMAN_NOT_TYPED and notHeld /doc. b11.ts inner shadow Distance expression: untyped with notHeld.
- skeptic2 [11] MAJOR, gone. b2.ts fill off: ir fill undefined. Two chars inserted: runs [0,18] and [18,31]. b16.ts box to point: box undefined. b7.ts mixed justification: HUMAN_NOT_TYPED. b10.ts whole text set: runs [].
- skeptic2 [12] MAJOR, gone. b5.ts style gone: styles 0 [ '/styles/innerShadow' ]. x9.ts style off and Layer Styles group off: untyped HUMAN_NOT_TYPED, style stays in the document.
- skeptic2 [13] MAJOR, gone. b3.ts Position Z and Scale Z: untyped row with notHeld, {"k":[28,32]} [28,32,120].
- skeptic2 minors, gone: [14] protected and selector name; [15] marker maps, ir marker t -15 against export -0.5; [17] footage time remap untyped. [16] bar Shadow Only: t5.ts HUMAN_NOT_TYPED, extra yes, as stated.
- skeptic3 [0] BLOCKER, gone. run11.sh, comp moved first in save order: preset on orig with a copy, 1 change, 3 stops. Preset on copy: 0 changes, doc stops as built. Variants x2.ts: a note before, after and above the token all join. Note over is the major.
- skeptic3 [1] BLOCKER, gone. run2.sh: p-nonewline exit=0, 0 changes. LF, CR, CRLF+BOM, spaced, reversed, upper all exit=0. Missing page, bad crc, bad body name the page. pg2.ts: a layer named '#aeb-page 1/1 cafebabe' reads whole.
- skeptic3 [2] BLOCKER, changed: run12.sh human del exit=0, 3 deleted, HUMAN_COMP_DELETED. Markers cleared: exit=0, 1 change. With no run: the blocker above.
- skeptic3 [3] MAJOR, gone. run6.sh rotation, position, opacity, scale, color and all five at -100, -200, -50: verify exit=0. run7.sh untouched reversed Position and Color: 0 changes. Variant negx.sh: Anchor Point, group Position, Scale and Opacity, Gaussian Blur, Drop Shadow Color at -100 and -200: verify exit=0, ingest 0 changes.
- skeptic3 [4] MAJOR, gone. run9.sh: beside the bundle, loose, --build .aeb, --build bundle all read 0 deleted, 1 not compared, 'the run could not build this layer'.
- skeptic3 [5] MAJOR, changed. run10.sh and run22.sh: exit=1 BUILD_ID_MISMATCH 'expected.export.json is build ...AAAA and snapshot.json is build ...BBBB'. The pair is fixed in Node. Its effect comes back through the exporter: the first finding.
- skeptic3 [7] MAJOR, gone. run19.sh at 90, 60, 40, 25, 10, 5 percent: exit=1 RIFX_TRUNCATED.
- skeptic3 [8] MAJOR, gone. run8.sh on real build 01M6ENSXR097DVCREB8ZHCG8F5: grep -rl /Users/peterhootman handoff/x-01 returns nothing.
- skeptic3 minors, gone: [9] run15.sh exit=0 at base 30000 and 200000; [10] run21.sh rotation [90], changes include what moved; [11] run16.sh stem reads 0 changes on 798 layers; [12], [13] run20.sh and run3.sh give EVIDENCE_JSON_INVALID; [14] no 'never exported' text left.
- skeptic1 minors: [5] gone by removal, no mint; [7] closed by the AE_FILTERED statement; [8] replaced by the first finding; [9] gone, no mint; [4] all but the KNOWN rows gone.
- Exporter writes nothing: grep for .comment =, .name =, setValue, remove() in runtime/src/export finds no write to a layer or comp. es3-gate 38 files 0 problems. All 8 export sections sit verbatim in runtime/dist/aeb-export.jsx, equal to dist/runtime/aeb-export.jsx. Nothing changed under the real repo.
- Phase 2: motion verify on real final-stretch-03, final-expr-03, reveal-80, ui-card-80, motion-example-80 on this tree and on 26dd544: same exit and same comparison line on all five.
- Builder's live numbers: rt15-card-01 export-01 0 changes on 900 leaves; export-02 11 changes, 3 added, 0 deleted, 1 moved, one IDENTITY_LOW_CONFIDENCE, notHeld fig:6:56 /effects/0/enabled. rt15-section7-01 0; rt15-section7-02 3 changes, 3 added, 2 moved; rt15-neg-01 0; split ease matrix stem 0 changes.
- Typed values: ext.ts set every numeric leaf of final-sq-02 and motion-example-80 to the row's bounds and 0, 4,497 moves. The only refusals are value 0 on 1-based popups, which AE cannot hold.
- Human additions through ingest, x4.ts and x11.ts: null, solid, text, box text, adjustment, shape with rect, ellipse, stroke, keyed size, expression, group transform, gradient, trim, separated Position, 3D with Z, reversed, comps at 24, 29.97, 23.976, unreached comp, parent and matte across human and built layers: all clean.
- Key flags, t3.ts: temporal and spatial continuous, auto Bezier, roving, LINEAR and HOLD on one key each read one keys row.

## NOT RUN
- No After Effects, by rule. Three statements rest on the fake or on reasoning: a camera's blendingMode reads undefined (ExtendScript returns undefined for a member a layer lacks, and the fake agrees), AE keeps remap keys when a nested comp is shortened (if it clamps them that one refusal goes), and a pasted path key keeps its own vertex count.
- Layer.id across a project import: unmeasured, so that finding uses a simulated shift of a real export.
- Reduce Project and cut and paste in the UI, and a human's UI delete of a layer style: unmeasured, as the builder says.
- The 21 sabotages: I reran only the two named in skeptic2 [8], combined, with EVERY=7. The other 19 are the builder's.
- Spliced pages of two exports of one length: pg.ts shows readPages accepts them, each page's crc being good. Not reported as a finding, since it needs a hand mix-up, and the trailer carries no export identity.
- An export taken in a project holding only some comps of a build reads the rest as deleted. I did not test it past x6.ts's comp deletions, and from the export it looks the same as a real deletion.
- The whole test suite, by rule. Windows, by standing rule. The merge beyond grep that it reads notHeld. skeptic2 [14] to [17] and the skeptic3 minors got one script each, not a variant.
