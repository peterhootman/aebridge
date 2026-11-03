# unknown1

VERDICT: The machinery the builder described is real, but the claim it was built to support does not hold. What held: the harness reproduces at 56,030 moves with 0 wrong, lost, invalid or false. Validate and lint are really called on each move's document and their result is read: sabotaging either one lands on 1,399 of 1,399 checked moves. Over all harness moves run through the real ingest, comp and document moves included (77,170 ingests), there are 0 error items and 0 second-read throws. An ingest that says ok writes a document that `aeb validate` passes, and any lint error turns the ingest to failed. No tolerance hides a real move: every unseen ease is on a LINEAR or HOLD side. Cost is fine at 0.7 s on the biggest export. What did not hold: outside the harness's own moves, ordinary animator work fails the ingest. Enable Time Remapping on a 96-frame precomp, two Glows or Blurs on a layer the human added, a keyed Anchor Point on a text layer the human added, and a Path with different vertex counts across keys or with one point each give exit 1. The second read is not independent of the comparison: it runs the same `overlaid` and `tolerance.ts`, so whatever the comparison skips it skips too. `ae.boxTextPos` and a built style's unwritten leaves are seen by neither read. The rows the merge reads drift off the leaf when a human also deletes or reorders a sibling, so next overwrites a human's keys with no conflict. The 237 rows are not all unbuildable: at least 43 are values the current document can hold, 102 are measured writable and need one IR field, and the test title and allow-list pin the false statement. The zero came from what the harness cannot reach: it has no human-added layer family, it skips every leaf the expected side does not list, and the corpus has no layer with two or more masks, no box text, no style but innerShadow, and only whole-second nested comps. Refusals on one-point paths, vertex counts and a shortened nested comp are not measured on real AE; each finding says so.

## [0] blocker: Enable Time Remapping fails the ingest on about 44 percent of durations
WHERE: src/ir/lint.ts:598 and src/roundtrip/inverse.ts:100
WHAT: AE reads a remap value as float32, `fromNative` multiplies by fps with no snap, and `checkRemapEnd` allows 1e-9 frames past the end. REPORT.md line 263 measures that enabling Time Remapping makes keys valued 0 and the source's duration. So on a nested comp of 96 frames at 30 fps the end key reads frame 96.00000143 and the ingest fails exit 1, with the false sentence 'the layer would fail in the run'. 1,061 of 2,400 durations (1 to 600 frames at 24, 25, 30, 60 fps) round up past the margin. A second trigger through the same line: a human shortens a nested comp below a remap key that stands. No corpus entry shows this, since all 38 nested comps tried have durations that do not round up. What rests on assumption: the 96-frame end value is float32 by the repo's rule and by real samples (0.66666668653488 in the corpus), not read on a 96-frame comp on real AE. Whether AE clamps stored keys when a comp shortens is unmeasured.
REPRO:
S=/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/secondread/scratch; R=$S/../repo; REPO=$R node --experimental-strip-types --no-warnings $S/f/a8.ts
precomp layer Header nested cl:55XGYTE5CW55FJ9AHTE7DMDC0V
a build of 96 frames, untouched: 0 rows, errors 0
value 3.20000004768372 changes [ 'keys fig:12:10 /timeRemap' ]
errors [ 'IR_VALUE_RANGE /comps/0/layers/2/timeRemap/keys/1 layer "Header": its time remap holds frame 96.00000143051159 of comp Header, outside the 0 to 96 After Effects accepts, so the layer would fail in the run; ...' ]
of 2400 frame counts 1..600 at 24, 25, 30 and 60 fps, 1061 read past their end by more than the lint's 1e-9

The shortened comp through the CLI, on a copy of handoff/rt15-section7-01 ($S/f/cli1.mjs): Spinner's nested duration set to 0.5 with keys [0, 1] left as they stand, then cd $S/b; AEB_DEV=1 node $R/bin/aeb.js ae ingest rt15-section7-01/EVIDENCE/remap.json -o $S/b/remap.ae.aeir.json
aeb ae ingest: failed | 1 error, 1 warn, 3 info | report: report.md
exit 1
FIX: On a document with source.kind 'ae', make the range a warn, or hold the end to one float32 step of the end time. Snap in `fromNative`.

## [1] blocker: Merge misreads notHeld after a sibling is removed, next overwrites the human's keys
WHERE: src/roundtrip/merge.ts:467 and src/roundtrip/second-read.ts:66
WHAT: `source.notHeld` carries the second read's pointer, on the document's indices. The merge looks it up with `ap`, the pointer on the ancestor's indices. When a human also deletes or reorders an item above a not-held leaf, the two differ. Here the human keyed Miter Limit (not typed) and deleted the Fill above it. The row reads items/1, the merge asks about items/2, finds nothing, and records `ae:false, next:true, result:next`. The merged document takes next's 9, and an op would write over the keys. There is no conflict, no row from the merge, and `merge.changed` says the human did not touch it. P3-30 says the merge reads these rows.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a4.ts
--- human keys Miter Limit
notHeld [{"id":"fig:6:37","pointer":"/contents/0/items/2/miterLimit"}]
rows ["conflict MERGE_CONFLICT fig:6:37/contents/0/items/2/miterLimit"]
merged stroke miterLimit 4
--- human keys Miter Limit and deletes the Fill above it
changes [ 'untyped fig:6:37 /contents/0/items/2/miterLimit', 'item-removed fig:6:37 /contents/0/items/1' ]
notHeld [{"id":"fig:6:37","pointer":"/contents/0/items/1/miterLimit"}]
merge.changed [...["fig:6:37/contents/0/items/1/miterLimit",{"ae":false,"next":true,"result":"next",...}]...]
rows []
merged stroke miterLimit 9
FIX: `this.notHeld.has(`${t.id}${mp}`)`: `mp` is the pointer on the document's indices, which is what the second read holds.

## [2] blocker: Two of one effect on a human-added layer fails the ingest
WHERE: src/ir/lint.ts:521, reached through src/roundtrip/overlay.ts:940
WHAT: A human layer keeps its whole export in `extra`, and `checkGroupOrder` reads a trailing digit in a matchName as an ordinal. 'ADBE Gaussian Blur 2' twice reads n=2 after last=2, so IR_GROUP_ORDER fires at error level. The same applies to any effect whose matchName ends in a digit, such as ADBE Glo2 or ADBE Geometry2. Two Blurs or two stacked Glows on a layer the animator added is ordinary work, and this is P3-29's false refusal. On a built layer the same two effects pass, because `humanItem` gives each its own tree. The harness has no move that adds a human layer.
REPRO:
cd $S/b; node $S/f/cli3.mjs $S/b/rt15-section7-01/EVIDENCE/export-01.export.json $S/b/rt15-section7-01/EVIDENCE; AEB_DEV=1 node $R/bin/aeb.js ae ingest rt15-section7-01/EVIDENCE/twoblurs.json -o $S/b/twoblurs.ae.aeir.json
0 human change(s), 1 layer(s) added, ...
aeb ae ingest: failed | 1 error, 4 info | report: report.md
exit 1
report.md: | error | `IR_GROUP_ORDER` | `/comps/0/layers/0/extra/0/children/3/children/1` | "ADBE Gaussian Blur 2" follows "ADBE Gaussian Blur 2"; indexed groups must be in insertion order |
FIX: Skip `checkGroupOrder` on `extra` when source.kind is 'ae': that tree is AE's own order.

## [3] blocker: A Path keyed across vertex counts, or holding one point, fails the ingest
WHERE: src/ir/lint.ts:400 and src/ir/lint.ts:470
WHAT: `IR_PATH_VERTEX_COUNT` and `IR_PATH_TOO_SHORT` are build rules that still run at error level on what AE holds. A human giving one key of a built Path an extra vertex, a human shape layer keyed across two counts, a built path or mask cut to one point, and a human shape with a stray one-point path all fail exit 1. The harness never changes a vertex count: its `past` moves are tiny and its corpus paths keep their counts. That AE accepts differing counts and a one-point path is from general knowledge of AE, not a probe in this repo, so section 5 should measure it.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a1.ts and $S/f/a6.ts
== A3 a path reduced to one vertex: changes 1: leaf fig:12:21 /contents/0/items/0/path; errors [IR_PATH_TOO_SHORT /comps/0/layers/0/contents/0/items/0/path/k path has 1 vertex(es); two is the minimum]
== A4 one key of a path takes an extra vertex: errors [IR_PATH_VERTEX_COUNT .../path/keys/1/v layer "Menu": path key 1 has 13 vertices, key 0 has 12 (equalize with the morph helper)]
== a human shape layer, Path keyed across two vertex counts: errors [IR_PATH_VERTEX_COUNT ...]
== a human shape layer with a one-point path: errors [IR_PATH_TOO_SHORT ...]
== a built mask reduced to one vertex: errors [IR_PATH_TOO_SHORT /comps/2/layers/0/masks/0/path/k ...]
Through the CLI ($S/f/cli1.mjs, path): aeb ae ingest: failed | 1 error, 3 info, exit 1.
FIX: Skip both rules when source.kind is 'ae', keeping them for a document about to be built fresh.

## [4] blocker: A human text layer with a keyed Anchor Point fails the ingest
WHERE: src/ir/lint.ts:294 and src/roundtrip/overlay.ts:999
WHAT: The overlay guards a built text layer (line 779 sends a keyed anchor to `untyped`), but `typedTransform` writes a human text layer's keyed anchor straight into the typed field. `TEXT_ANCHOR_LOCKED` says 'importer-owned', which is false for a layer no importer made, and the ingest fails. A human's keyed anchor on their own text layer is ordinary work.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a1.ts
== A2 human text layer, Anchor Point keyed
   changes 0:
   errors ["TEXT_ANCHOR_LOCKED /comps/13/layers/0/transform/anchor layer \"Human text\": a text layer's anchor is importer-owned and takes no keys"]
FIX: In `typedTransform` leave a text layer's keyed anchor to `extra`, as line 779 does, or skip the rule on a layer whose `createdBy.stage` is 'ae'.

## [5] major: ae.boxTextPos is exported and no read compares it
WHERE: src/roundtrip/tolerance.ts:136 and runtime/src/export/50-text.jsx:117
WHAT: `textFieldsThatDiffer` skips `ae` but for `autoLeading`, and expected lists no `boxTextPos`. A box moved 120 left and 80 down within its layer reads 0 rows and 0 not held, so the second read cannot catch it either. Whether a pure move without a size change is reachable by hand is unmeasured. A resize from the left or top handle changes the position with the size, so the second read then says held about a position the document does not hold, and the row names only the size. This is the shared blind spot: the second read calls the same `overlaid`, so its header's 'does not read the code under test' is false for the comparison.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a5.ts
expected box {"size":[139,30.84],"vAlign":"TOP"} expected lists boxTextPos? null
box, untouched: 0 rows, 0 not held, errors []
box dragged 120 left and 80 down inside the layer: 0 rows, 0 not held, errors [] warns 0
FIX: Compare boxTextPos against the measured [-w/2, -h/2] of a build, and give what differs a HUMAN_NOT_TYPED row.

## [6] major: A built style's unwritten leaves change with no row
WHERE: src/roundtrip/overlay.ts:857 and src/roundtrip/tolerance.ts:282
WHAT: A leaf no expected lists goes to `atDefault`. The table has no default for any style leaf, and `UNWRITTEN` covers innerShadow only. So on a built Drop Shadow style a human's Noise of 42 lands in `uncompared`: 0 changes, 0 warns, 0 not held, one info AE_UNCOMPARED that names no change. P3-29 says a change that goes unseen is a defect. The harness cannot reach it: test/roundtrip/mutate.ts:908 `if (eNode === undefined) continue` skips every such leaf, and the corpus holds innerShadow alone. This is a constructed style through the real `expectedExport`, not a real export.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a12.ts
style kinds in the corpus {"innerShadow":2}
leaves a build does not write [ 'dropShadow/noise', 'dropShadow/layerConceals', 'dropShadow/useGlobalAngle' ]
with AE's unwritten leaves at 0: 0 rows 3 uncompared
human sets Noise to 42: 0 rows, warns 0 uncompared 3 []
FIX: Fill the style defaults from a real export of each style, or have a build write every leaf of a style it makes. Until then make an uncompared leaf a warn.

## [7] major: Human changes the exporter never reads vanish with no row and no filter count
WHERE: runtime/src/export/20-walk.jsx:296 and runtime/src/export/50-text.jsx:39
WHAT: P3-24 asks that a filtered change does not vanish with no row, and the harness header says 'every text attribute AE reports'. The exporter reads no fauxBold, fauxItalic, horizontalScale, verticalScale, indents, threeDLayer, autoOrient, frameBlending, samplingQuality, preserveTransparency, comp shutterAngle or pixelAspect, mask rotoBezier or maskFeatherFalloff, or marker chapter or cuePointName. Faux Bold or the 3D switch changes the picture, reads 0 rows, and does not add to `ExportDoc.filtered`, because a flag is not a property, so AE_FILTERED says nothing either. open_issues lists Text Path and Effect Opacity only. AE keeps the value, but a future `setText` on that layer has no word of it.
REPRO:
for w in fauxBold fauxItalic horizontalScale verticalScale firstLineIndent startIndent endIndent threeDLayer autoOrient frameBlending samplingQuality preserveTransparency shutterAngle pixelAspect rotoBezier maskFeatherFalloff chapter cuePointName; do grep -l "\b$w\b" $R/runtime/src/export/*.jsx | wc -l; done
all 18 print 0
FIX: Read at least fauxBold, fauxItalic, the scales, threeDLayer and frameBlending, and compare them. Otherwise state the list in AE_FILTERED.

## [8] major: A fresh build of an ingested document says ok and drops what the IR cannot hold
WHERE: src/build/build.ts:307
WHAT: P3-16's reason for `MERGED_NEEDS_UPDATE` is that a fresh build loses the human's work the IR cannot hold, but the guard reads only `doc.merge`. An ingested `.ae.aeir.json` has `notHeld` rows and no `merge` block, so `aeb build ae` writes a new project with the old solid colour, exit 0, and no word of the row.
REPRO:
cd $S/b; node $S/f/cli2.mjs $S/b/rt15-section7-01/EVIDENCE/export-01.export.json $S/b/rt15-section7-01/EVIDENCE/solid.json; AEB_DEV=1 node $R/bin/aeb.js ae ingest rt15-section7-01/EVIDENCE/solid.json -o $S/b/solid.ae.aeir.json
aeb ae ingest: ok | 2 warn, 3 info
notHeld [{'id': 'cl:23HN8233W9D4WZECT0Q338VFDB', 'pointer': '/source'}]; document solid colour [0, 0, 0]
AEB_DEV=1 node $R/bin/aeb.js build ae $S/b/solid.ae.aeir.json -o $S/b/fresh3
aeb build ae: ok | 4 info, exit 0
grep -c 'HUMAN_NOT_TYPED|not held|notHeld' fresh3/aeb-report.md: 0
FIX: Refuse on `doc.merge !== undefined || doc.meta.source.kind === 'ae'`.

## [9] major: 'All are things no build can write' is false, and a test pins it
WHERE: test/roundtrip/mutation.test.ts:31 and src/roundtrip/overlay.ts:589, overlay.ts:794
WHAT: Of the 237 rows: keyed point to box (16) is an overlay gap. The document holds the box exactly, but `place` survives on the keyed path where the static path calls `unplaced()`, and with `place` deleted the second read reads 0 rows. Source (27) is the move `source.width + 1`: `doc.footage[].source` holds width, height and colour, the runtime reads them at line 188 of 70-footage.jsx, and with them written the second read reads 0 rows. Auto leading (102) is measured writable: REPORT line 72 says 'Setting `autoLeading = true` again restores 76.8', and 60-text.jsx:198 writes the field. It needs one IR field. Source Text expression (90) is a runtime choice, since 60-text.jsx sets none. Matte source on (2): the runtime 'leaves `enabled` alone' and AE switches it off, so a write after it is untested but not ruled out. So 43 rows are holdable by the current document. A reader closes these as impossible. The test title states the claim, its regex allow-lists the causes, `key point to box: ` is an open prefix that passes any new row under that move, and the test samples every 7th move.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a10.ts
keyed point to box, as ingested: [ 'keys fig:6:53 /doc', 'leaf fig:6:53 /transform/anchor' ]
the same with place deleted, as the static path does: []
solid Dim {"kind":"solid","color":[0,0,0],"width":400,"height":800}
Solid Settings, wider and recoloured, as ingested: [{"id":"cl:23HN8233W9D4WZECT0Q338VFDB","pointer":"/source"}] [ 'untyped cl:23HN8233W9D4WZECT0Q338VFDB /source' ]
the same with doc.footage written: []
Row counts from the full run: SECOND [["expression added: leaf /doc",88],["static auto leading: leaf /doc",88],["source: untyped /source",27],["key point to box: keys /doc",14],["key auto leading: keys /doc",14],["expression added: keys /doc",2],["key point to box: leaf /transform/anchor",2],["flag enabled: flag /ae/enabled",2]]
FIX: Call the path that deletes `place` on a keyed box too, write `doc.footage` for a solid, and retitle the test to say the IR holds these. Replace the prefix with exact pointers.

## [10] minor: The lint relaxations also cover Claude's content in a merged document
WHERE: src/ir/lint.ts:387 and src/roundtrip/merge.ts:755
WHAT: `fromAe` reads `source.kind`, and a merged document holds kind 'ae'. The comment says 'a document read back from it', but next's values are in there and `aeb merge` never lints. Claude's own key at influence 0 fails `aeb validate` on next, and passes on the merged document with `result: next`. The runtime clamps it to 0.1 with a warn, so nothing throws, but expected says 0, and the second read says held about a side a build writes at 0.1. The matte relaxation hides nothing: see held.
REPRO:
cd $S/b; node $S/f/next0.mjs rt15-section7-01/snapshot.json next0.aeir.json; AEB_DEV=1 node $R/bin/aeb.js validate next0.aeir.json  -> exit 1, aeb validate: failed | 1 error, 13 info
AEB_DEV=1 node $R/bin/aeb.js merge --ae s7.ae.aeir.json --next next0.aeir.json --base rt15-section7-01 -o s7.merged.aeir.json  -> exit 0, aeb merge: ok | 1 info
AEB_DEV=1 node $R/bin/aeb.js validate s7.merged.aeir.json  -> exit 0, aeb validate: ok | 19 info
merged source.kind ae; influence 0 in merged 1; ('fig:12:10/opacity', {'ae': False, 'next': True, 'result': 'next', 'keys': [0], ...})
FIX: Lint next in `aeb merge`, or hold `fromAe` to values that came from AE.

## [11] minor: A failed ingest prints next and goes straight through merge
WHERE: src/cli/evidence.ts:266
WHAT: After a validate or lint error the ingest writes the document, prints `next: aeb merge ...`, and exits 1. `aeb merge` then reads it with exit 0, since it validates the schema and never lints. So a refusal stops nothing except an exit status, and the printed line tells the reader to carry on.
REPRO:
AEB_DEV=1 node $R/bin/aeb.js ae ingest rt15-section7-01/EVIDENCE/twoblurs.json -o $S/b/twoblurs.ae.aeir.json
next: aeb merge --ae twoblurs.ae.aeir.json --next <ir> -o twoblurs.merged.aeir.json
aeb ae ingest: failed | 1 error, 4 info
AEB_DEV=1 node $R/bin/aeb.js merge --ae $S/b/twoblurs.ae.aeir.json --base rt15-section7-01 -o $S/b/twoblurs.merged.aeir.json
merge exit 0, aeb merge: ok | 1 info
FIX: Print no next on a failed ingest, and have merge lint what it reads.

## [12] minor: A modern JavaScript expression reads as not held while the document holds it
WHERE: src/roundtrip/second-read.ts:41
WHAT: `expressionPolicy` parses at ecmaVersion 3, so `const`, arrow functions and template strings, which AE's default engine runs, are dropped from `emit`. The row then says the document does not hold what AE holds, while the document holds the exact text. It is true of a build and false of the document, conservative, and absent from the builder's causes because the harness's only expression is `value + 1`.
REPRO:
REPO=$R node --experimental-strip-types --no-warnings $S/f/a13.ts
ES3                            rows 1 notHeld [] doc holds "value + 1"
modern, the default engine     rows 1 notHeld [{"id":"fig:12:21","pointer":"/transform/rotation"}] doc holds "const a = 1; value + a"
arrow                          rows 1 notHeld [{"id":"fig:12:21","pointer":"/transform/rotation"}] doc holds "[1,2].map(x => x * 2)[0] + value"
FIX: Add the ES6 case to the row's reason, or parse at the ecmaVersion the project's expression engine uses.

## HELD
- The harness reproduces: 56,030 moves, 56,030 named, 33,917 held, 0 wrong, 0 lost, 0 invalid, 21,140 inside, 0 false, 8,437 limited (114.9 s here, log at scratch/mut-full.log). The second-read rows sum to 237 by the builder's own causes.
- Validate and lint are really called and read. In a scratch copy at stride 40, `checks` ran on 1,399 of 1,405 moves (the other 6 name no row), and sabotaging validate or lint gave 1,399 invalid each.
- Every harness move through the real `ingestExport`, including comp and document moves, which the harness itself sends only through `readExport`: 77,170 ingests, 0 error items, 0 second-read throws. Comp and document moves add no new not-held cause.
- An ingest that says ok validates and lints clean: the written documents of section 7, the edited card and the solid edit all pass `aeb validate` at exit 0, and a lint or validate error gives failed, exit 1. The claim is true as worded; the defect is false refusals, not a dirty ok.
- No tolerance hides a real change. 76 ease patterns moved: every unseen one is on a LINEAR or HOLD side, none on a BEZIER side. `timeSlack` stays under a frame at any real stretch. FROM_BUILD path 5.4e-4 and literal 1e-12 apply to the second read only, after the first read has already written the document at 4e-5, so at worst they forgive a build's own rounding.
- Blind fuzz of every scalar pattern on section 7, UI Card, final-sq-02 and final-tile-eased-03 (4,277 flips): what went unseen was the declared comp label, own markers, Materials, `collapse` on shape and text (P3-5), fixed-group names, mn and type, itemId and AE's own read-only text facts. Every other refusal was a value I invented, past a real enum or range.
- Real enum values pass: all 38 BlendingMode names, 4 matte types, and in-range integers on Shape Direction 1 to 3, Line Cap, Line Join, Fill Rule, Merge, Trim, selector Based On, Mode and Shape. The schema has no numeric bound to trip.
- Text holds: tail run size and tracking, a 3x size, a cut to 2 characters, MULTIPLE_JUSTIFICATIONS, ALL_SMALL and an unreadable leading all read a row, and the second read names the ones the IR cannot hold.
- Human layers in general pass: all 511 corpus layers re-read as human-made, a keyed camera, a non-ASCII font, a layer slid to -5 s, a marker at -2 s, and a flat segment with speed 40 (finite handles, no IR_NAN).
- Comp fps at 11 real rates reads one row with 0 not held and 0 errors.
- 24 of 24 text animator properties a human adds read a row, so that part of the `uncompared` route is closed. Separate Dimensions joined and split both read one row on /transform/position with 0 not held.
- A `kept` layer gives no false second-read rows.
- The matte order relaxation hides nothing: every aeTarget is 24.0 or newer, `setTrackMatte` takes any order, and a human dragging a matte below its consumer reads one stack row with 0 not held.
- The influence 0 relaxation answers a measured reading (REPORT line 625), no real export of 124 holds one, and `AEB.clampInfluence` means a build does not throw on it.
- Cost is acceptable. stress60-01 (7.7 MB, 18,002 keys): readExport about 92 ms, ingestExport about 700 ms. ease-matrix-80 (798 layers): 130 ms against 545 ms. The second read adds about 0.4 to 0.6 s on the largest real exports.
- tolerance.test, control.test and ae-ingest.test pass on the frozen copy: 11, 41 and 22.

## NOT RUN
- Anything on real After Effects, by rule. So these are not measured: a remap end key's float32 value on a 96-frame comp, whether AE keeps a remap key past a shortened nested comp, whether AE accepts one-point paths and differing vertex counts, and whether a human can move boxTextPos without changing the size.
- Update and op behaviour: no update mode exists, so what an op does over a keyed Miter Limit, and what `setText` does to Faux Bold, are read from the contract and not run.
- `IR_MASK_MODES` after a mask reorder: 0 of 124 real exports hold two masks on a layer, so I had nothing real to move.
- Real-export styles other than innerShadow: the Drop Shadow style finding is constructed through the real `expectedExport`, and no real export of that style exists in the corpus.
- The builder's 21 sabotages other than the two I made myself on validate and lint.
- `npm run check` and test/roundtrip/mutation.test.ts as a node test: I used the runner at full stride instead, under the single-test-files rule.
- The 18 older not-held rows on ease-matrix-30 and played-stretch-01, which are outside this lens.
- The pasted pages channel.
