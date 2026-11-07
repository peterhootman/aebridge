# Stage D, writer W3-overlay: groups B and C (the overlay and the second read), and the box anchor

Commit `c0cda2867d9ff5f93b3385fc8bc738987a9a0263` on `phase3-wip`, local, not pushed, on top of W2-identity's e14a25c. No After Effects was launched. harness-gate.ts and blind-full.ts were not run (the coordinator runs those).

## Gates

- `npm run check` (log `check1.txt` beside this file): typecheck clean; lint 0 errors, 2 warnings (the two that stood before, `'t' is defined but never used`); es3-gate 38 files, 0 problems; docs:commands passed; tests 2984, pass 2983, fail 0, skipped 1, 121 s.
- `npm run build` twice: dist/, runtime/dist/ and src/figma/extract.plugin.js byte-identical between the two (`sha1.txt`, `sha2.txt`, 33 files). Only dist/aeb.cjs changed against the committed tree, sha256 4e41dbc39b183a33d34098559a24c99e6f579679b060af97c811f252fbccea5c. runtime/dist and the extractor are unchanged.
- The commit holds no node_modules link, nothing under handoff/, .aeb/ or work/, and no em dash (message and diff checked).
- test/roundtrip/mutation.test.ts (stride 40, kitchen whole) now runs 7,205 moves (`kinds.ts`).

## Sabotage matrix

`matrix.py` beside this file applies each edit of sabotages.json in groups B and C (and near variants where my fix replaced the sabotage's text), runs mutation, overlay, reads, scenarios, identity and control, and restores. Output `matrix1.txt`. Every edit fails at least one test but C-comment-crlf-false-row, which is equivalent (below). The sources' md5 was checked unchanged after the run.

| Edit | Failing tests (count; where) |
|---|---|
| B-comp-markers-old-rate | 3: mutation held, mutation notHeld, reads P3-37 |
| B-workarea-end-snapped | 5: mutation named, unrecorded, held, notHeld; reads P3-37 |
| B-duration-old-rate | 3: mutation held, notHeld; reads P3-37 |
| B-rescale-workarea-end (caught before) | 3: mutation held, notHeld; reads P3-37 |
| B-stays-one-below | text gone (fixed). Near: one slot down, 2; the code as found, 2; the sabotage's own form on the new code, mutation held |
| B-own-marker-unanchored | 4: mutation named, unrecorded, held; overlay P3-18 |
| B-crop-matte-dangles | 1: overlay followRefs table. Near: crop dropped always, 1 (the stands side) |
| B-slide-keeps-unbaked | text applies twice now (my host remap fix holds the same line); the retime one, as a near variant: mutation held |
| B-gone-comp-without-record | 1: identity "with its layers on record and the comp not" |
| B-distance-key-count | text gone (fixed). Near: a prefix of the keys, 3; a pairing blind to expressions, 5; a pairing by values alone, 7; leaves AE alone holds not counted, 4 |
| B-nested-gone-kept | 1: overlay "comps a human deleted together" |
| B-fps-strict | 1: reads "P3-5, p33" |
| B-figma-name-overwritten | 1: mutation held |
| B-human-comp-label | 1: mutation held |
| B-default-name-two-digits | 4: mutation named, unrecorded, held, notHeld |
| C-expr-off-nudge-loses-expression | 2: mutation held; reads "contract [8] a, P3-29" |
| C-parked-remap-hold-ignored | 3: mutation named, unrecorded, held |
| C-rate-rescale-keeps-unbaked | 1: mutation held |
| C-keyed-gradient-not-compared | 4: mutation named, unrecorded, held; overlay gradients |
| C-text-expression-lost-beside-unheld | 4: mutation named, unrecorded, held; reads "a text member no field holds" |
| C-human-text-anchor-from-last-key | text gone (fixed). Near: the code as found, 2 (mutation held, reads contract [2]); the last key, 2 |
| C-extra-path-one-group-short | 1: mutation held |
| C-secondread-asks-human-comp | 1: mutation notHeld |
| C-ingest-drops-lint-warns | 13: 11 control provenance tests, mutation invalid, reads P3-36 lint warn |
| C-human-solid-size-swapped | 2: mutation held; reads P3-36 blurs |
| C-mask-lock-keeps-derived | 1: overlay derived masks (mutation at full stride: live-section7 and live-ui-card lose 1 and 7 moves; at stride 40 those strata fall on final-expr-03, whose old export sends no mask attrs) |
| C-human-text-keys-in-seconds | 2: mutation held; reads contract [2] |
| C-comment-crlf-false-row | 0: equivalent |
| C-human-reversed-layer-stretch-dropped (not mine, caught) | 6 |
| C-human-shape-key-eases-dropped (not mine, caught) | its text is changed by my speed fix; the same edit on the new text fails 4 |
| near: no notDerived on a mask reorder | 1: overlay derived masks |
| near: a box alone unplaces (the code as found for the box anchor) | 2: mutation notHeld, scenarios box justification |
| near: host remap provenance kept | 1: mutation held |
| near: a human shape's raw speeds | 2: mutation held, overlay keyed shape |

## Items

### Group B

1. **B-comp-markers-old-rate** (test gap): fixed. test/roundtrip/mutate.ts `rateMoves` in compMoves (on the shell document): `rated` models p54 in the harness's own words (seconds kept, duration, work area start and length snapped up apart, 29.97 as float32). For each rate in 24, 25, 2 x fps, 29.97 but the comp's own: `comp fps to <rate>` alone and `, then <edit>` for duration, work area start, work area end, marker added, marker moved, name, size, background, every edit on a whole frame of the new rate, held by holdsComp. 45 kinds in KINDS (`RATE_KINDS`). Fake twin: test/roundtrip/reads.test.ts "P3-37: a rate moved reads one row: ...", extended with motion-example-80, work area [3, 57], rates 24, 25, 60, 29.97, alone and with `c.duration = 3` plus a human comp marker at 0.5 s: rows exact, notHeld [], work area [ceil(0.1 fps), that + ceil(1.8 fps)], duration whole frames, marker at 0.5 x fps frames.
2. **B-workarea-end-snapped** (test gap): fixed by the same family; the kitchen's work area (0.1 s to 1.9 s) at 24 separates the snaps, and 25, 60, 29.97 stand on the other side.
3. **B-duration-old-rate** (test gap): fixed by the same family (`, then duration` and the fake twin's duration).
4. **B-stays-one-below** (product defect): fixed in overlay.ts afterWalk `stays`: below the nearest layer above it in the build that the document holds now, at the top where none is. Tests:
   - test/roundtrip/overlay.test.ts "a layer that stays uncompared keeps its place among the ancestor's layers, whatever else the human did to its comp: ..." (motion-example-80 Home and live-kitchen Kitchen, every index, failed / no run read / no record of it, alone / a human layer at the top / a layer above deleted; records from the untouched export; more than 300 cases): shared ids in ancestor order, kept, uncompared, no `<comp>/layers` in the merge.
   - mutate.ts: run() now checks, for every move with no stack row, that every comp of the read and of the unrecorded read holds the ancestor's shared layers in order (`stackMoved`); `layer deleted` runs at the top, middle and bottom of the layers nothing leans on; new kind `layer deleted under a human layer`.
5. **B-own-marker-unanchored** (test gap): fixed. overlay.test.ts "P3-18: ..." gains unit asserts (each prefix opens a comment and nowhere else, after a space is the human's, `aeb ` and ` aeb` are not own, case kept); mutate.ts markerMoves `own marker quoted` (each OWN_TYPED comment quoted and after a space, `aeb notes`, `not aeb`), on layer and comp markers.
6. **B-crop-matte-dangles** (test gap): fixed. overlay.test.ts "P3-29: every reference followRefs owns, a crop's matte layer, a helper's primary and a Set Matte's source, goes with the layer it names and stands while that layer does": untouched, an unrelated layer of another comp deleted, and the named layer deleted (records from the untouched export), with no INGEST_LINT, no error and no IR_DANGLING_REF. The crop case seeds the live-ui-card Avatar photo's crop by matte in the ancestor.
7. **B-slide-keeps-unbaked** (test gap): fixed. mutate.ts `seededDoc`: every entry's moves run on an ancestor with `unbaked` on every keyed track that holds none (the harness's own walk, never `baked`), so `fresh` on slide, stretch and reverse and every holdsTrack hold `unbaked` too. test/roundtrip/control.test.ts "control <entry>, provenance: ..." (11 tests): untouched, no change, comps deep-equal to the seeded ancestor, no notHeld, one TRACK_UNBAKED warn per seeded track.
8. **B-gone-comp-without-record** (test gap): fixed. test/roundtrip/identity.test.ts "P3-34: with its layers on record and the comp not, a comp removed is no deletion: it stays uncompared with its layers, and the layer that showed it goes by its own record".
9. **B-distance-key-count** (product defect): fixed. overlay.ts: `readLeaf` is compareLeaf's detection with no side effect, and compareLeaf acts on it; `leafMoved` (what a pairing goes by) is true exactly where compareLeaf gives a row; `distance` recurses with the expected path, indexed segments as AE numbers them. Found beside it and fixed the same way: a leaf AE holds and no build wrote (the Fill effect's 0007) told two items apart nowhere, so a copy with an expression or a value off default there took Claude's place; `readsAlone` counts what notTyped would row. Tests: test/roundtrip/scenarios.test.ts "a copy of Claude's shadow set above it that differs only in what a key or an expression holds takes nothing of Claude's: ..." (seven forms on Shadow A, and two on the Fill effect's unwritten leaf); mutate.ts humanCopies: `insert same name, <form>` and `insert unnamed, <form>` for one key more, one key fewer, a key's time, an ease, an interpolation, an expression on its keys, an expression on a static leaf (`COPY_KINDS`).
10. **B-nested-gone-kept** (test gap): fixed. overlay.test.ts "P3-34: comps a human deleted together, nested or not, each read deleted, in any order of the build's list, and one a layer still in the document shows stays".
11. **B-fps-strict** (test gap): fixed. reads.test.ts "P3-5, p33: an untouched build at 29.97, 23.976 and 59.94 reads no change, since AE reads a rate as float32, and a rate moved off one to 30 reads that".
12. **B-figma-name-overwritten** (test gap): fixed. mutate.ts identityMoves: the name move holds figmaName (Figma's kept, a Figma layer's build name, none on a script layer); layers whose ancestor holds figmaName get the kind `identity name, figmaName held`.
13. **B-human-comp-label** (test gap): fixed. mutate.ts `comp added`: label 5 and a comment, held. And triage's alsoFound 3, fixed in overlay.ts humanComp: the settings off EXPORT_DEFAULTS.comp and the markers' MARKER_ATTRS stand in comp.extra under AEB Attributes, as a built comp's do, with no row (the comp is a human's). The same move holds them (every member and a marker's chapter), and fails with either half removed.
14. **B-default-name-two-digits** (test gap): fixed. mutate.ts groupMoves `unnamed item, AE number` (`<base> 2`, `10`, `123`, rows [], the document keeps no name) and the near misses `<base>10` and `<base> 1a` as `unnamed item named` (or `selector name`, untyped).

### Group C

1. **C-expr-off-nudge-loses-expression** (test gap): fixed. mutate.ts `offMoves`: `expression off` now has the exporter's shape (expressionOff set, expression deleted) and a stays (the leaf at its live path in extra, and the document's track keeps the text); `expression off, value moved` and `expression off, key moved`, held through a build that writes the expression on. NOT_HELD gains their four causes. reads.test.ts "contract [8] a, P3-29: an expression switched off beside a value or a key moved keeps its text in the document, ...".
2. **C-parked-remap-hold-ignored** (test gap): fixed. mutate.ts `parked key interp` (interpIn and interpOut to HOLD and BEZIER) and `parked key flag` (temporalContinuous, temporalAutoBezier), keyedHold.
3. **C-rate-rescale-keeps-unbaked** (test gap): fixed by the seeding; `layer moved between rates` holds noProvenance; the `comp fps` rate check runs noProvenance on the hosts of the comp too, which found triage's alsoFound 3 on the kitchen's Remap keyed: fixed in overlay.ts rescale (a host's rewritten remap drops authored, baked and unbaked). The control test is in control.test.ts (above), not mutation.test.ts: control.test.ts is where the corpus control lives, and it covers every entry with ingestExport.
4. **C-keyed-gradient-not-compared** (test gap): fixed. mutate.ts stopMoves: a `stops keyed` twin of every stops move (the joined stream keyed, the loss row required) and one `stops keyed unchanged` per stream; overlay.test.ts "gradients: ..." gains keyed with nothing moved, with a colour stop moved and with an alpha stop moved.
5. **C-text-expression-lost-beside-unheld** (test gap): fixed. mutate.ts `static auto leading and expression` and `key auto leading and expression`; NOT_HELD gains their two causes. reads.test.ts "P3-29: a text member no field holds, beside an expression typed on that text, is a row, and the document takes the expression all the same, static or keyed" (six members on fig:90:41 and fig:90:25).
6. **C-human-text-anchor-from-last-key** (product defect): fixed in overlay.ts typedTransform (`inComp(c.keys, layer.stretch ?? 100)[0]`). reads.test.ts "contract [2]: ..." asserts Anchored `{ k: [0, 0] }` and a new Anchored reversed `{ k: [10, 0] }`; mutate.ts typedHuman holds the comp-first rule on the keyed family.
7. **C-extra-path-one-group-short** (test gap): fixed. mutate.ts `inExtraAt` / `staysIn(..., path)`: a tree whose chain of single children spells the live path, `mn:n` as the row writes it, ending in the moved leaf; every notTyped move of leafMoves and unwritten, the auto leading moves, groupMoves' staysGroup and the insert moves' extra check use it.
8. **C-secondread-asks-human-comp** (test gap): fixed. mutate.ts `comp added`: every comp member off its default (blind-rules' values, spelled in mutate.ts) and the human layer's every layer member off default but timeRemapEnabled.
9. **C-ingest-drops-lint-warns** (test gap): fixed. mutate.ts checks(): every warn of lint on the read document must stand in read.items at its code and at; with the seeding every move carries TRACK_UNBAKED warns. reads.test.ts "P3-36: a warn of lint on the document read is the ingest's to say, at its place: a key past the comp's end, a scale keyed through its sign, an unbaked track".
10. **C-human-solid-size-swapped** (test gap): fixed. mutate.ts `typedHuman` on `layer added` and the new `layer added keyed` and `layer added keyed reversed`: the built source (size and colour) equals AE's, and holdsLayer over the typed part, with the stated exemptions (camera and light, a precomp's remap, a text's keyed anchor by the comp-first rule). reads.test.ts "P3-36: two Gaussian Blurs on a solid a human added ..." makes the solid 160 x 90 and asserts its footage.
11. **C-mask-lock-keeps-derived** (product defect, the reorder sibling): fixed in overlay.ts compareOrder (`/masks` reorder drops derivedFrom). overlay.test.ts "P3-29, 10.11: every touch of a derived mask list leaves no mask of it derived, a reorder of two included, and the ingest lints clean; a rename and a switch-off keep it, as the product reads them"; mutate.ts `underived` on mask attrs, every `/masks/` leaf move, delete and reorder of ADBE Mask Parade.
12. **C-human-text-keys-in-seconds** (test gap): fixed. reads.test.ts contract [2] holds the typed key times of Reversed text and a new forward Keyed text to the export's times x fps (and Keyed text at frames 15 and 30); the harness family holds them too.
13. **C-comment-crlf-false-row**: equivalent, no test. Both regexes differ only on a string holding `\n`, and no producer makes either side hold one: the exporter's splitComment joins with `\r`, identity.ts re-splits every comment through noteOf, expectedExport joins with `\r`. The matrix confirms 0 failures.

### The box anchor (closures audit, medium)

Fixed in overlay.ts: a justification a human set on a box text unplaces the box (`placeMoved`), as a box change already did: `place` goes and the anchor is AE's, so the rebuild of the second read holds AE's anchor and no false `/transform/anchor` row is read. This covers both kinds of box: the one the run placed by its readback (fig:90:21, where solvedAnchor read `w.built`) and the ones pinned at the top (fig:90:20, fig:90:22), which the audit also named and which a fix in solvedAnchor alone would not have reached. Test: test/roundtrip/scenarios.test.ts "kitchen: a human's justification on any box text, pinned at the top or placed by the run's readback, reads the document and no anchor, ...": 18 reads (3 boxes x 6 other justifications), each said `leaf <id> /doc` alone, notHeld [], no HUMAN_NOT_TYPED, the document's anchor AE's; and with the anchor moved too, the anchor reads.

## Found and fixed beside the plan

1. distance was blind to a leaf AE holds and no build wrote (readsAlone, under B-distance-key-count).
2. A human shape layer's key speeds were AE's raw ones: typedContents copied `ae` with no unit, so on a negative stretch the sign was wrong and on any other stretch the size, where keysFromNative converts a built track's. Fixed with the same unit (`back`, `scaleSpeeds` now exported from inverse.ts). Found by the keyed reversed family on final-expr-03. Test: overlay.test.ts "P3-16, P3-25: a human's keyed shape run backwards holds its key speeds per comp second, as a built track does, and its typed part builds back as AE holds it", and the harness family.
3. triage C alsoFound 3 (a host remap's provenance on a rate change), under C-rate-rescale-keeps-unbaked.
4. triage B alsoFound 3 (a human comp's members), under B-human-comp-label.

## Departures from rulings

1. A box text a human justified is unplaced: the merge now reads `/transform/anchor` as changed by AE (from the ancestor's placeholder `[0, 0]` to AE's anchor), where before it read a notHeld row there. That is what a human's box change already did (measured: fig:90:20 and fig:90:21, justification and box size, give the same merge.changed). The anchor field of a placed box is one no build writes (place overrides it), so next cannot meaningfully move it there; a next that does conflicts, kept as AE.
2. The keyed human family picks only layers at stretch 100, so its reversal stands at -100: a reversal of a -730 layer has no measured time noise, and TIME_NOISE is a table of measurements that I did not extend.
3. The C-rate control lives in control.test.ts, not mutation.test.ts (above).
4. A rename and a switch-off of a derived mask keep derivedFrom, pinned as the product behaves (triage C alsoFound 5 is a judgment for Peter).

## Tests changed, and why

- test/roundtrip/mutation-rules.ts NOT_HELD: the seven `static justification N: /transform/anchor` causes are gone. They were the false row of the box-anchor finding (measured on the code as found: every justification that moves boxAnchorX's x on fig:90:20, 21 and 22 gave the row; after the fix, none). Added, read off the run: four `expression off, value/key moved` causes and two `... auto leading and expression: /doc`. KINDS gains every new kind (RATE_KINDS, COPY_KINDS and 14 more).
- test/roundtrip/mutate.ts `expression off`: the move set expressionOff and kept expression, a shape no export holds (runtime/src/export/30-props.jsx writes one or the other), which masked what animated() does. It now deletes expression. Stricter, with a stays it lacked.
- mutate.ts staysIn, staysGroup and the insert check: from "the matchName anywhere in extra" to the live path exactly. Stricter.
- mutate.ts `layer added` holds: the times check is kept and typedHuman is added. Stricter.
- mutate.ts runs every move on the seeded ancestor and requires lint warns of the ingest. Stricter.
- reads.test.ts "P3-36: two Gaussian Blurs ...": the solid was 100 x 100, which cannot show a width and height swapped; now 160 x 90 and its footage asserted. Stricter.
- reads.test.ts contract [2] and P3-37, overlay.test.ts gradients and P3-18: extended, nothing removed.
- mutate.ts exports builtFrom, typedPart, keyedHumanOf, typedHuman and seededDoc for the directed tests.

## Deferred

- Triage B alsoFound 2 (a pure rate change reads a false merge row on comp markers where the build shifted a human marker): a decision for the coordinator, as triage put it. Not changed.
- Triage C alsoFound 5 (rename or switch-off of a derived mask keeps derivedFrom): judgment for Peter; pinned as is.
- Triage C alsoFound 6 (a human precomp's time remap is not typed): consistent with P3-16; stated as an exemption of the harness family, no row added.
- Triage C alsoFound 7 (a duplicate notHeld row): no longer reproduces; W1-core's notHeldOf dedups by pointer (measured `[{fig:90:41,/doc}]`, `t10.ts`).
- Triage C alsoFound 8 (a text field outside ae typed as a held leaf): low, not changed.
- Triage C alsoFound 9: no defect.

## Scripts beside this file

`matrix.py` (the sabotage matrix), `sab.py` / `sabx.py` (one edit), `t3.ts` (box texts x justifications), `t5.ts` (merge rows of a justification vs a box change), `t7.ts` (the keyed human family on every entry), `kinds.ts` (kinds that ran and are not in KINDS), `t10.ts` (the notHeld duplicate).
