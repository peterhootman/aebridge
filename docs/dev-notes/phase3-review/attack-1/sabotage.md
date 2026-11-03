# unknown4

VERDICT: The repair's baseline holds and the gate does not. On the frozen copy, which is byte-identical in src and test to the working tree, I reproduced 56,030 moves with 0 wrong, 0 lost, 0 invalid and 0 false, and the second read left only allow-listed rows. I then ran 153 sabotages of my own: 146 plain and 7 on copied mappings. The harness caught 18 of the 146. 88 of the 153 pass everything: the full-stride harness, the real mutation.test, all 13 test/roundtrip files, 9 more files run singly, and 71 more on stacked trees. Those last two groups are the rest of the files that reach src/roundtrip. Of the 88, 2 are equivalent mutants (o-mapped-abs, g-gradients-part), so 86 are real holes, each shown as a behaviour change against base. The harness is fitted, and the reason is structural. 21,797 of the 56,030 moves are in kinds with no document check. Comp and document moves also get no second read, so a comp's height, background, work area, duration, name and Hide Shy can go unwritten with everything green. That is the 51,983-of-51,983 failure again at comp level. The second read shares tolerance.ts and the overlay walk, so it cannot see a compare gap: a moved gradient stop, a recoloured text stroke, a changed matte type or a recoloured solid can read as nothing, with no row anywhere. Its allow-list forbids rows and never requires one, so filtering out keys or flags rows passes. The corpus has no reversed layer, no layer with two masks or effects, and no box or stroked text, and no key reaches the derived rule. mutate.ts imports no tolerance, align or overlay helper, as claimed, but it is not free of the code: groupPointer, OWN_MARKER, TEXT_DEFAULT and STYLE_FIELDS are copies. With one wrong mapping in the overlay alone the harness reports 249 misses, and with the same mapping in its copy it reports 0. Two factors are fitted to code constants, stops * 100 and time / 10. Nothing is caught by one harness move alone, but thin catches are common: 21 sabotages are caught by exactly one test title, 14 only by the 1-in-7 second-read sample, and the thinnest harness catch is 2 of 337 reverse moves. Reading the survivors also found three defects in the unsabotaged code: distance is blind on Fill, Gradient Fill, Stroke and Vector Group; pairing is greedy; and a rate rise on a reversed layer attributes all its tracks to the human. Important limit: for 43 of the 86, a real ingest still gives a HUMAN_NOT_TYPED row on an export-level edit, because the second read runs there. Those are gate holes rather than silent loss. The silent ones are finding 2, parts of findings 3 and 7, and finding 11. Full diffs for all 153: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/out/diffs. Per-sabotage results: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/out/r.

## [0] blocker: Comp-level writes are checked by nothing
WHERE: test/roundtrip/mutate.ts:886
WHAT: compMoves pass no holds and their runner passes no secondRead (line 888), so a comp edit is held to its row alone. Same for documentMoves (line 958). 8 sabotages pass everything, and a human's comp edit can go unwritten with 0 misses. The harness was rewritten to end exactly this failure. At real ingest the second read still gives a row on these, unless it is filtered too (combo below).
REPRO:
Harness 56,030 moves, 0 misses, mutation.test pass, all files pass, for each:
o-comp-height-width overlay.ts:409 `a.height` -> `a.width`
o-comp-bg-write overlay.ts:415 write -> `undefined`
o-comp-work-first overlay.ts:417 `a.workArea[1]` -> `a.workArea[0]`
o-comp-dur-frame overlay.ts:414 adds `+ 1`
o-comp-shy-write overlay.ts:416 write -> `undefined`
o-comp-name-write overlay.ts:404 write -> `undefined`
o-marker-label overlay.ts:452 line removed
o-marker-params overlay.ts:453 line removed
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-comp-height-width comp-height
base: changes [comp /height], rows [], doc [400,807]
sabotaged: changes [comp /height], rows [HUMAN_NOT_TYPED /height], doc [400,400]
o-comp-name-write comp-name: base doc Renamed comp, sabotaged doc Home. o-comp-bg-write comp-bg: base doc [0.502,0.251,0.749], sabotaged doc [0.96,0.96,0.97]. o-marker-label comp-marker-label: base label 3, sabotaged no label.
Combined with r-comp-filtered: changes [comp /height], rows [], notHeld null, doc [400,400]: says it changed, holds the old value, warns nothing.
Fix validated: with a second read added to comp moves, base: SECOND7 [], o-comp-height-width: SECOND7 [comp size: comp /height, 51].
FIX: Pass secondRead in the compMoves and documentMoves runners (base stays clean, verified), and give comp moves a holds that reads the document.

## [1] blocker: Human edits that read as nothing, with no row anywhere
WHERE: src/roundtrip/tolerance.ts:233
WHAT: The harness never moves these fields, and the second read cannot help, because it runs the same compare. A careless change to any of the 11 loses a real human edit silently: changes [], rows [], notHeld null. These are the literal blocker case. A gradient stop dragged, a text stroke recoloured or a matte type changed are ordinary edits.
REPRO:
All 11 pass harness, mutation.test and every test file.
t-stop-pos tolerance.ts:233 `near(s.pos, o.pos) && near(s.mid` -> `near(s.mid`
t-stop-mid tolerance.ts:233 drops `near(s.mid, o.mid) &&`
t-stop-alpha-pos tolerance.ts:237 `near(s.pos, o.pos) && near(s.mid, o.mid) && near(s.a` -> `near(s.a`
t-overfill tolerance.ts:116 drops `&& x.overFill === y.overFill`
t-stroke-color tolerance.ts:116 drops `sameFill(x.color, y.color) &&`
t-stroke-width tolerance.ts:116 drops `sameNumber(x.width as number, y.width as number) &&`
t-roving tolerance.ts:176 drops 'roving' from FLAGS
o-matte-source-only overlay.ts:527 `JSON.stringify(af.matte)` -> `JSON.stringify(af.matte?.source)`, same for ef
o-source-height overlay.ts:586 drops `es.height === as.height &&`
o-source-color overlay.ts:586 drops the color clause
o-unwritten-default overlay.ts:853 `seen === true` -> `seen !== undefined`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh t-stop-pos stop-pos
base: changes [stops /contents/0/items/1/stops]; sabotaged: changes [], rows [], notHeld null
o-matte-source-only matte-type, ALPHA to LUMA: base changes [flag /matte], doc LUMA; sabotaged changes [], rows [], doc ALPHA
t-stroke-color stroke-color: base doc color [0,0,1]; sabotaged changes [], doc [1,0,0]
o-source-color source-color: base [untyped /source] with 2 rows; sabotaged changes [], rows []
t-roving roving: base [keys /transform/position]; sabotaged changes []
o-unwritten-default unwritten-leaf: base row HUMAN_NOT_TYPED; sabotaged changes [], rows []
FIX: Add moves for stop pos and mid, stroke color, width and overFill, matte type, source height and color, roving, and a leaf the expected export lacks (mutate.ts:908 skips those).

## [2] blocker: A tolerance widened by 3 passes on five of seven noises
WHERE: src/roundtrip/tolerance.ts:22
WHAT: Past is 10 times the noise by design, so a factor of 3 is inside the harness's resolution by construction. Only float and time trip a boundary test (t-float-x3, t-time-x3). t-bg-x3 is human-reachable: one 8-bit step of a comp background reads as no change, and tolerance.test.ts:23 stops at 0.975, which is 1.6 steps. t-derived-x3 and t-influence-x3 pass because no key in the corpus has temporalAutoBezier, so the derived rule has 0 moves. The tolerance.ts header says each rule is moved past and inside.
REPRO:
All 7 pass harness, mutation.test and every test file.
t-bg-x3 tolerance.ts:22 `0.5 / 255` -> `1.5 / 255`
t-path-x3 :29 `4e-5` -> `1.2e-4`
t-fill-x3 :44 `6e-6` -> `1.8e-5`
t-stops-x3 :47 `1e-6` -> `3e-6`
t-derived-x3 :165 `1e-3` -> `3e-3`
t-influence-x3 :169 `1e-3` -> `3e-3`
t-build-path-x3 :41 `5e-4 + PATH_NOISE` -> `3 * (5e-4 + PATH_NOISE)`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh t-bg-x3 bg-step
base: changes [comp /bgColor], doc [0.9569,0.9608,0.9686]
sabotaged: changes [], rows [], doc [0.96,0.96,0.97]
t-path-x3 path-1e4: base [leaf /masks/0/path]; sabotaged changes []
t-stops-x3 stops-2e6: base [stops ...]; sabotaged changes []
t-derived-x3 derived-2e3 (speed 40 to 40.08): base [keys /timeRemap]; sabotaged changes [], with a second-read row
t-build-path-x3 path-doc-off: base row HUMAN_NOT_TYPED /masks/0/path; sabotaged rows []
Counted in the corpus: temporalAuto 0 on all 10 entries; baseline log has no key speed derived or key influence derived kind.
FIX: In tolerance.test.ts, pin each constant at just past and just inside: one 8-bit step for bg. Add a temporalAutoBezier key to the corpus or to synthetic moves.

## [3] blocker: The second item of a list is never exercised
WHERE: src/roundtrip/overlay.ts:129
WHAT: No corpus layer has two masks or two effects, and every animator has one selector. So groupPointer's index and listPointer's list cases never run with a second item. Mapping every mask to /masks/0 passes everything, and deleting mask 2 then removes mask 1. 8 sabotages pass. Reordering effects is common in AE, and 'reorder ADBE Effect Parade' has 0 moves and is not in the required kinds of mutation.test.ts.
REPRO:
All 8 pass harness, mutation.test and every test file.
o-mask-index overlay.ts:129 `/masks/${i}` -> `/masks/0`
o-effect-index :132 `/effects/${i}` -> `/effects/0`
o-animator-index :130 `/animators/${i}` -> `/animators/0`
o-selector-index :131 `/selectors/${i}` -> `/selectors/0`
o-list-effects :1143, o-list-masks :1142, o-list-animators :1145, o-list-selectors :1146: each case line removed
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-mask-index second-mask-delete
base: changes [item-removed /masks/1], left [Keep me]
sabotaged: changes [item-removed /masks/0], left [Delete me], row HUMAN_NOT_TYPED /masks/0/name
o-mask-index second-mask: base masks inverted [false,true]; sabotaged [true,false]
o-effect-index second-effect-delete: base left [First shadow]; sabotaged left [Second shadow]
o-list-effects effect-order: base order [Second shadow, First shadow]; sabotaged [First shadow, Second shadow]
Corpus stats: layers2+masks and layers2+effects absent from the totals of 511 layers.
FIX: Add a corpus entry or synthetic layers with two masks, two effects, two animators and two selectors, and require the reorder kinds in mutation.test.ts.

## [4] blocker: Nothing moves a layer that is already reversed
WHERE: src/roundtrip/overlay.ts:562
WHAT: The corpus holds 182 stretched layers and 0 reversed ones, and the harness only reverses forward layers. A sabotage that stops a slide moving a reversed layer's keys passes everything. The real bundle handoff/rt15-neg-01 shows the keys left behind. Base is right on it.
REPRO:
o-already-reversed overlay.ts:562 `keysReversed(ef.stretch) !== keysReversed(af.stretch)` -> `keysReversed(af.stretch)`. Harness 0 misses, mutation.test pass, all files pass.
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-already-reversed slide-reversed
base: changes [flag /startTime], position keys [45,60,75], wanted [45,60,75]
sabotaged: changes [flag /startTime], 4 HUMAN_NOT_TYPED rows, keys [30,45,60]
FIX: Commit rt15-neg-01 to the corpus, and read MEASURED.time per stretch so its moves stand.

## [5] blocker: Rate, nested rate and off-grid time writes are unchecked
WHERE: src/roundtrip/overlay.ts:299
WHAT: comp fps moves double one comp with no layer moved between comps, no static remap, no nonzero remap speed and no nested comp at another rate. holdsLayer reads no marker. 6 sabotages pass. o-moved-no-rescale leaves a layer at half its length.
REPRO:
All 6 pass harness, mutation.test and every test file.
o-moved-no-rescale overlay.ts:299 line removed
o-remap-speed overlay.ts:441 line removed
o-remap-static overlay.ts:438 `remap.k *= f` removed
o-marker-duration-rate overlay.ts:1134 line removed
i-remap-speed inverse.ts:147 rate -> `1`
i-frames-wide inverse.ts:28 `1e-6` -> `1e-3`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-moved-no-rescale moved-rate
base: outPoint 120, seconds 2, export 2
sabotaged: outPoint 60, seconds 1, row HUMAN_NOT_TYPED /outPoint
o-remap-static rate-remap-static: base k 24; sabotaged k 12
o-remap-speed rate-remap: base speeds 12; sabotaged 6
o-marker-duration-rate marker-rate: base duration 30; sabotaged 15, no row
i-frames-wide frames-1e4: base t 13.0000999; sabotaged 13, no row. i-remap-speed nested-rate was run, but I did not confirm a difference in its printed output, so treat that one as passing everything and not shown.
FIX: Add moves: a layer moved between comps of two rates, a static remap, a remap with a speed, a nested comp at another rate, and hold markers in holdsLayer.

## [6] blocker: Provenance is checked on the moves that are not text keys alone
WHERE: test/roundtrip/mutate.ts:439
WHAT: holdsTrack is not applied to TextDocument tracks (line 439 passes undefined). keyFacts and holdsLayer read no baked, no preset, no ancestor expression and no dimensionsSeparated flag, and the second read cannot see any of these since a build writes none of them. 5 sabotages pass. P3-4 says a changed track is owner human. o-text-owner leaves it motion with no row.
REPRO:
All 5 pass harness, mutation.test and every test file.
o-text-owner overlay.ts:811 adds `if (row.type === 'TextDocument') return { keys, owner: (was as { owner?: string }).owner };`
o-rescale-baked overlay.ts:1126 `delete held.baked;` removed
o-preset-stale overlay.ts:721 line removed
o-ancestor-expr overlay.ts:809 `a.expression ?? (...)` -> `a.expression`
o-separate-flag overlay.ts:630 line removed
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-text-owner text-owner
base: changes [keys /doc], owner human; sabotaged: same changes, owner motion, rows []
o-rescale-baked rate-baked: base bakedLeft 0; sabotaged bakedLeft 5, rows []
o-preset-stale preset: base preset null; sabotaged old-stops.ffx, rows []
o-ancestor-expr ancestor-expr: base expression wiggle(1, 1); sabotaged null, rows []
o-separate-flag separate: base flag true; sabotaged null, rows []
FIX: Apply holdsTrack to text tracks, and check provenance after slide, stretch, rate and stops moves.

## [7] blocker: Attributes the harness never moves can be written wrong
WHERE: src/roundtrip/inverse.ts:68
WHAT: The corpus has no box text or stroked text, and the harness moves no matte type, no precomp source, no shape blend, and justification only between 1 and 2. static choice has no holds, so booleans rest on the sample. 8 sabotages pass. The doc takes a wrong value with its row intact. At real ingest the second read adds a row on each. i-bool-polarity is seen by the second read on every move (2 rows) and missed by the 1-in-7 sample.
REPRO:
All 8 pass harness, mutation.test and every test file.
o-matte-type-write overlay.ts:529 `af.matte.type ...` -> `layer.matte?.type ?? (...)`
o-precomp-comp-write overlay.ts:582 line removed
i-valign inverse.ts:68 -> `vAlign: 'TOP'`
i-autofit inverse.ts:70 line removed
i-overfill inverse.ts:62 `s.overFill` -> `false`
i-justify-narrow inverse.ts:38 `[0, 1, 2, 3, 4, 5, 6]` -> `[0, 1, 2]`
i-blend-was inverse.ts:104 -> `return was;`
i-bool-polarity inverse.ts:101 `v !== 0` -> `v === 0`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh i-valign box-valign
base: doc vAlign BOTTOM; sabotaged: doc vAlign TOP, row HUMAN_NOT_TYPED /doc
i-justify-narrow justify (3): base doc 3; sabotaged 0
i-blend-was blend-fill: base DARKEN; sabotaged NORMAL
i-bool-polarity tile-edge: base repeatEdge true; sabotaged false
o-precomp-comp-write precomp-comp: base the comp wanted; sabotaged the old comp
FIX: Add moves for these fields and set secondEvery to 1 in mutation.test.ts, so a row is not left to sampling.

## [8] blocker: A kind absent from the corpus can be skipped whole
WHERE: src/roundtrip/overlay.ts:644
WHAT: The walk can drop Repeater, Tint or a text animator's Position with nothing noticing, since no corpus entry holds them. typed-map also declares polystar, roundCorners, offset and gradientStroke, and the fill and setMatte effects, and the kinds list shows none of those in the corpus, so the same applies. With o-skip-tint the human's change has no row at all.
REPRO:
All 3 pass harness, mutation.test and every test file.
o-skip-repeater overlay.ts:644 `if (sep(ec)) continue;` -> `if (sep(ec) || ec.mn === 'ADBE Vector Filter - Repeater') continue;`
o-skip-tint same with 'ADBE Tint'
o-skip-anim-position same with 'ADBE Text Position 3D'
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-skip-tint tint
base: changes [leaf /effects/1/amount], amount 40; sabotaged: changes [], rows [], amount 100
o-skip-anim-position anim-position: base position [0,60]; sabotaged changes [], position [0,20]
o-skip-repeater repeater: base copies 9; sabotaged changes [], copies 3. That scenario's synthetic item is incomplete, so both sides also carry SCHEMA_INVALID.
FIX: A corpus entry per typed kind, or fail mutation.test when a typed kind has no move.

## [9] blocker: The harness says it checks extra and does not
WHERE: test/roundtrip/mutate.ts:800
WHAT: Lines 9-10 and 70 say a move the IR has no field for leaves the moved value in extra. run() checks only that HUMAN_NOT_TYPED exists. So dropping the value from extra passes, and P3-29's 'goes to extra' is not gated for a leaf. Keys in extra can also stay in seconds where the rest holds frames.
REPRO:
Both pass harness, mutation.test and every test file.
o-extra-leaf overlay.ts:827 adds `if (isGroup(node))` before the push
o-extra-seconds overlay.ts:185 line removed
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-extra-leaf z-extra
base: row HUMAN_NOT_TYPED /transform/position, extra holds ADBE Position [28,32,40]
sabotaged: same row, extra null
o-extra-seconds extra-keys: base key times 12, 13, 14 frames; sabotaged 0.4, 0.4333, 0.4667 seconds
FIX: In run(), for notTyped moves, assert the moved leaf is in the layer's extra with its time in frames.

## [10] blocker: Pairing by value is ungated
WHERE: src/roundtrip/align.ts:26
WHAT: All 4 pairing sabotages pass, because the harness's insert is always named 'A human copy' and it moves one thing at a time. o-distance-keys brings back P3-29's blocker on keyed items: a human's keyed effect added above Claude's unnamed one takes Claude's track. a-named-order overwrites Claude's value with no row.
REPRO:
All 4 pass harness, mutation.test and every test file.
a-tie-last align.ts:31 `d < least` -> `d <= least`
a-named-order align.ts:26 `apart === undefined` -> `apart === undefined || expected[i]?.name !== undefined`
a-renamed-order align.ts:21,26,42 the second pass ignores apart
o-distance-keys overlay.ts:147 -> `return 0;`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh a-named-order same-name-above-fx
base: changes [item-added ...Drop Shadow:1], Claude's distance 8
sabotaged: changes [leaf /effects/0/distance, item-added ...:2], Claude's distance 88, rows []
o-distance-keys keyed-unnamed: sabotaged changes [group /effects/0/name, keys /effects/0/opacity, item-added], track owner human, Claude's first value overwritten, rows []
a-tie-last tie, untouched: base changes []; sabotaged false [stack /effects]
a-renamed-order renamed-swap-fx: base [stack, 2 names]; sabotaged 2 names and 2 false distance edits
FIX: Add insert moves with a same-kind unnamed or same-named item, keyed and static, and an untouched pair that ties.

## [11] blocker: Identity with no id on record, and references, are ungated
WHERE: src/roundtrip/identity.ts:129
WHAT: The harness always passes records, so the last two rules of P3-28 never run in it. Its own tests pin less than the rules claim. 9 sabotages pass. d-count-off makes the edited copy the layer. d-taken-again gives one layer another's identity and reads a whole layer as deleted. d-matte-ref and d-comp-note make the ingest's document fail with an error, which is a false refusal of a real project. d-ids-comps empties the ids ops address.
REPRO:
All 9 pass harness, mutation.test and every test file.
d-count-off identity.ts:129 rank -> `0`
d-older-flip :129 layerId order swapped
d-comp-newest :97 itemId order swapped
d-comp-note :226 line removed
d-index-keys :194 line removed
d-index-value :193 line removed
d-matte-ref :209 -> `matte: l.flags.matte,`
d-taken-again :158 drops `!taken.has(h.layer) &&`
d-ids-comps :235 line removed
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh d-matte-ref matte-by-id
base: changes [], matte source fig:6:15
sabotaged: changes [flag /matte], error IR_DANGLING_REF, matte source layer:246
d-comp-note comp-note-token: base doc client: loop twice; sabotaged error IR_EMITTER_MARK
d-count-off id-count: base chosen 5049 (the untouched one); sabotaged chosen 9 (the edited one), 2 false rows
d-taken-again taken-again: base deleted [fig:12:20]; sabotaged deleted [fig:12:21], 7 false rows, no warning
d-comp-newest comp-newest: base Home; sabotaged Home backup
d-ids-comps ids-comps: base comps in source 15; sabotaged 0
d-index-value layer-index: base changes []; sabotaged false [leaf /effects/0/source] and the effect lost. d-index-keys layer-index-keyed: base extra aeb:fig:12:20; sabotaged layer:48
d-older-flip id-older: base chosen 49 (older); sabotaged 5049
FIX: Run the moves a second time with records null, and add references by layer:<id>.

## [12] blocker: Ingest gaps: part order, split gradients, trailer case
WHERE: src/roundtrip/ingest.ts:81
WHAT: 3 sabotages pass everything. A split export of 10 or more parts reads in the wrong order, which breaks or corrupts the channel, and no test holds 10 parts. A split project can read no gradient streams, so a human's stops go uncompared. An upper-case trailer the regex accepts can be refused. That last one is low in practice, since the exporter writes lower case.
REPRO:
All 3 pass harness, mutation.test and every test file.
g-part-lex ingest.ts:81 numeric sort -> `.sort((a, b) => (a.f < b.f ? -1 : 1))`
g-gradients-empty :99 -> `paintsByToken(perPart.length > 1 ? [] : (perPart[0] ?? []))`
g-crc-case :48 drops `.toLowerCase()`
Command: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/ing.ts <copy> <dir>
base: part order [1,2,3,9,10,11]; g-part-lex: part order [1,10,11,2,3,9]
base: upper-case trailer reads {a:1}; g-crc-case: REFUSED: page 1 of 1 fails its checksum: 561bacaf against 561BACAF
split.ts on a two-part copy of a real project: base files 2, gradient tokens 2; g-gradients-empty: files 2, gradient tokens 0
FIX: A partFiles test with 11 parts, a split test with a gradient, and an upper-case trailer in ingest.test.ts.

## [13] blocker: The second read's plumbing is not gated
WHERE: src/roundtrip/second-read.ts:45
WHAT: mutation.test.ts's allow-list forbids unknown rows and never requires a known one, so a filter that removes rows passes. The merge reads notHeld to stop an op writing over a human's value, so r-keys-filtered, r-flags-filtered and r-notheld-first remove that protection. r-lint-dropped and r-validate-dropped break P3-29's 'an ingest that says ok validates and lints clean' with no test noticing, since the harness runs validate and lint itself on readExport's document. 8 sabotages pass.
REPRO:
All 8 pass harness, mutation.test and every test file.
r-keys-filtered second-read.ts:45 adds `c.kind !== 'keys' &&`
r-flags-filtered :45 adds `c.kind !== 'flag' &&`
r-comp-filtered :45 adds `c.kind !== 'comp' &&`
r-lint-dropped :69 line removed
r-validate-dropped :68 line removed
r-notheld-first :66 `rows.map` -> `rows.slice(0, 1).map`
r-said-by-layer :60,63 matches by layer id
r-throw-silent :58 -> `void err;`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh r-keys-filtered text-key-autoleading
base: row HUMAN_NOT_TYPED /doc, notHeld 1; sabotaged: rows [], notHeld null
r-flags-filtered matte-source-on: base notHeld 1; sabotaged notHeld null
r-notheld-first two-rows: base notHeld 2; sabotaged 1
r-said-by-layer one-layer-two: base 2 rows; sabotaged 1
r-validate-dropped dangling-ref: base error SCHEMA_INVALID; sabotaged no error
r-lint-dropped lint-only: base error IR_DANGLING_REF; sabotaged none
r-throw-silent dangling-ref: base row could not build; sabotaged none
r-comp-filtered alone reads no different on my edits. It shows with one dropped write, in the combo in finding 1.
FIX: Require the known causes as well as allow them, assert notHeld on them, and hold ingestExport's items to validate and lint, not only readExport's document.

## [14] blocker: Human layers and comps, and a lost Set Matte, are ungated
WHERE: src/roundtrip/overlay.ts:930
WHAT: The harness has no layer-added or comp-added move. A human layer's in and out, and a human comp's size, can be wrong with everything green. o-setmatte-kept leaves a Set Matte whose layer is gone, and the ingest's document then fails SCHEMA_INVALID, which is the false refusal P3-29 ruled out. No corpus entry holds a setMatte effect.
REPRO:
All 3 pass harness, mutation.test and every test file.
o-human-outpoint overlay.ts:930 `toFrames(f.outPoint, fps)` -> `toFrames(f.inPoint, fps)`
o-human-comp-size overlay.ts:380 `ac.settings.height` -> `ac.settings.width`
o-setmatte-kept overlay.ts:325 -> `const lost: Layer['effects'] = [];`
Command: /bin/bash /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/cmp.sh o-setmatte-kept setmatte
base: fx [], one HUMAN_NOT_TYPED row
sabotaged: fx [setMatte], error SCHEMA_INVALID /comps/0/layers/0/effects/0/channel. My synthetic effect has no channel in the schema's form, so the error shape is partly the scenario's, while the kept effect is the sabotage's.
o-human-outpoint human-layer: base in 6, out 33; sabotaged in 6, out 6
o-human-comp-size human-comp: base 300 by 200; sabotaged 300 by 300
FIX: Add layer-added and comp-added moves, and a corpus layer with Set Matte.

## [15] blocker: Unsabotaged: distance is blind on fills, strokes and groups
WHERE: src/roundtrip/overlay.ts:150
WHAT: distance compares children by position. An expected Fill holds [Rule, Color, Opacity] and the export [Blend, Composite, Rule, Color, Opacity], so no child lines up and every candidate scores the same. On Fill, Gradient Fill, Stroke and Vector Group, 'fewest leaves differing' reads nothing. Rename a fill and add one above it: Claude's fill takes the human's name and colour, and Claude's real fill lands in extra as the human's. That is P3-29's blocker surviving on these kinds. Rows exist but name the wrong thing, and nothing warns. Each action alone reads right, so no single-move harness can reach it.
REPRO:
Command: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/repro.ts <base> base-rename-add-above
changes [group /contents/0/items/1/name, leaf /contents/0/items/1/color, item-added ...Fill:3], rows [], claudesFill name Human blue, color [0,0,1], extra holds name Brand
Command: dist2.ts in the same folder. pairs, children that line up, that do not:
212 0 636 ADBE Vector Graphic - Fill
4 0 24 ADBE Vector Graphic - G-Fill
23 0 140 ADBE Vector Graphic - Stroke
234 0 468 ADBE Vector Group
48 144 48 ADBE Text Selector
21 105 0 ADBE Drop Shadow
FIX: Join a pair's children by matchName in distance, not by index.

## [16] major: Unsabotaged: pairing is greedy, so deleting the first misreads
WHERE: src/roundtrip/align.ts:40
WHAT: seek takes expected items in order. e0 takes a0 even when a0 is e1 by value. Deleting the first of two same-kind items reads as an edit to the first and a removal of the second. The document's content matches AE, but the row is false and the wrong item keeps its id, so a merge attributes both to the wrong item.
REPRO:
Command: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/repro.ts <base> base-delete-first-unnamed
changes [leaf /effects/0/distance, item-removed /effects/1], rows [], left distance 77
Directly: align([F,F],[F],(i)=>[1,0][i]) gives pairs [[0,0]], removed [1]
FIX: Assign each pass by the least distance over all pairs, not in expected order.

## [17] major: Unsabotaged: a rate rise claims a reversed layer's tracks
WHERE: src/roundtrip/overlay.ts:488
WHAT: timeSlack on a negative stretch shrinks as fps rises, and place reads the new rate. Key times on the real reversed bundle sit 6.67e-4 s off, so doubling the comp's rate pushes the slack below that. Every track on the layer reads as changed, becomes owner human and loses its provenance, though only the rate moved. Not measured in AE: this rests on overlay.ts's own statement that AE keeps seconds across a rate change.
REPRO:
Command: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/negrate.ts <base>
timeSlack(-200,30) 0.000767, timeSlack(-200,60) 0.000433
key time gaps 0.000667
fps 30 rows 0, owners [null,null,motion]
fps 60 rows 5: comp /fps, keys color, position, rotation, opacity; owners [human,human,human]
FIX: Read a layer's time rule at the rate it was built at (builtAt) when the rate moved.

## [18] major: mutate.ts copies mappings from the code it tests
WHERE: test/roundtrip/mutate.ts:963
WHAT: P3-30 says not a copy of the code, and the header says a wrong mapping cannot agree with itself. groupPointer is a line-for-line copy of overlay.ts:122-137 minus one branch. Line 634 is OWN_MARKER verbatim. TEXT_DEFAULT (line 143) and STYLE_FIELDS (line 145) copy tolerance.ts. The test: a rename written one item up. In the overlay alone the harness reports 249 misses. With the same mapping in the harness's expectation it reports 0, and only the second-read sample still sees it. m-marker-copy also takes the harness from 10 misses to 0, and one overlay test still catches it.
REPRO:
m-name-overlay-only: overlay.ts compareGroup writes through `(pointer as string).replace(/\d+$/, (n) => String(Math.max(0, Number(n) - 1)))`: harness 249 wrong (group name 249/793), second-read sample 70
m-name-copy: the same, and mutate.ts:912 row('name') carries the same shift: harness 0 misses, test/roundtrip 0, second-read sample 70
m-marker-overlay-only: OWN_MARKER adds |intro: harness 10 wrong, overlay.test 1
m-marker-copy: the same in mutate.ts:634: harness 0, overlay.test 1
Full diffs: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/out/diffs
m-typed-skew, a swap in the one table all three read: harness 0, every test/roundtrip file 0, caught only by test/runtime/keys.test.ts.
FIX: Derive a group's pointer from typed-map, as P3-30 says, or spell expected rows as literals per fixture.

## [19] major: Two harness factors are fitted to code constants
WHERE: test/roundtrip/mutate.ts:661
WHAT: The header says past is ten times the noise, inside is half of it, and a constant under test moves no test. stops uses * 100 and time uses / 10, and both are there to fit the code. At the stated rule, 40 of 40 stop moves read nothing, because STOP_NOISE is 50 times the 2e-8 it names. 2,630 inside moves read as changes, because the time rule is 1e-4 at stretch 100 while MEASURED.time is the -100 figure. The stops case shows a real looseness in the code. bg's / 2 is not needed: removing it stays clean.
REPRO:
Harness copies with the factor removed, run by REPO=<copy> node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/s15/mut.ts
stops without * 100: moves 56030 named 55990 wrong 40. 40 of 40 wrong in stops
time without / 10: moves 56030 false 2630: comp duration 51, comp work area 102, flag inPoint 506, flag outPoint 506, key t 1465
bg without / 2: wrong 0 false 0
FIX: Set STOP_NOISE near its measured noise, and take time's noise per stretch from a literal table.

## [20] major: The harness header says more than the harness does
WHERE: test/roundtrip/mutate.ts:8
WHAT: Lines 8-9 say after a move the document is compiled, built and held to the moved value. 21,797 of 56,030 moves are in kinds with no document check: flags, identity, comp, markers, stops, mask attrs, group name and enabled, key interp, flags, speed and influence. Their writes rest on the 1-in-7 sample where they have one, and that sample reaches as few as 1 of 14 key font moves, 2 of 16 mask attrs and 5 of 40 stops. The builder's report gives 33,917 held, which is true, but the header reads as every move. A reader of the header would think the 51,983 failure closed everywhere.
REPRO:
Command: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/sample.ts <instrumented copy>
moves 56030 held 33917 in kinds with no document check 21797
14 moves 1 sampled key font
16 moves 2 sampled mask attrs
40 moves 5 sampled stops
40 moves 7 sampled flag parent
Comp kinds print as sampled but have no secondRead: mutate.ts:888 and 958.
Each of 7 first-run sabotages (o-guide-write, o-label-write, o-blend-write, o-parent-write, o-in-out-swap, o-out-plus-frame, o-in-rounded) reports 0 misses from the harness and fails only 'the second read over the moves'.
FIX: Set secondEvery to 1, about twice the time per the baseline runs, and correct the header to say which kinds are held.

## [21] minor: The harness cannot run on a real reversed bundle
WHERE: test/roundtrip/mutate.ts:405
WHAT: Run on rt15-neg-01, base shows 25 misses, and all but the comp fps one are the harness's own: MEASURED.time is the -100 figure while -200 reads 6.67e-4 off, keyedVersion writes an ascending list AE cannot hold on a reversed layer, and reverse expects a /startTime row that a -200 layer does not give. Until fixed, adding a reversed bundle to the corpus will fail for reasons unrelated to the code.
REPRO:
Command: node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/sabotage/scratch/mutneg.ts <base>
moves 417 held 233 wrong 2 lost 7 invalid 16 false 0
INVALID static to keyed: IR_KEY_ORDER key 1 at frame 0 does not follow key 0 at frame 10
With MEASURED.time at 7e-4: wrong 2 lost 1 invalid 16 false 0
FIX: Take time noise per stretch, and write keyedVersion in AE's order on a negative stretch.

## HELD
- Baseline: on the frozen copy, 56,030 moves, 56,030 named, 33,917 held, 0 wrong, 0 lost, 0 invalid, 21,140 inside with 0 false, 8,437 limited. Second read on every move left only allow-listed causes. All 13 test/roundtrip files and src/cli/ae-ingest.test.ts passed.
- Frozen copy matches the work: diff -rq of src and test across the frozen copy, my base and the real tree is empty, and no file in src/roundtrip or test/roundtrip changed after the freeze.
- mutate.ts imports nothing from tolerance.ts, align.ts or inverse.ts, and no overlay helper. Its src imports are matchnames, typed-map, build-doc, expected, track-info, ir, readExport, ingestExport and compile. MEASURED holds literals, and float, path, fill and chord moves use them unfitted. bg stays clean at the stated rule too.
- The second read is independent of the harness's expectation: m-name-copy reads 0 misses in the harness and 70 rows in the second read. With a second read added to comp moves, base stays clean and o-comp-height-width gives 51 rows.
- Reversed real bundle rt15-neg-01 on base: untouched reads 0 changes, a slide reads one row, keys land at [45,60,75], no second-read row.
- Base read every scenario I built correctly except the three unsabotaged findings: comp fields, stops pos, mid and alpha pos, text stroke, box, matte type, source, second mask and effect, delete of a second item, list order, separate dimensions, rate on remap and markers, moved layer across rates, identity with no records, kept, human layer and comp, split gradients, part order.
- Equivalent, not holes: o-mapped-abs read identical to base on a slide of a reversed layer and on a reversal; g-gradients-part read the same streams, since each part is a copy of the project.
- Harness catches, misses out of moves: t-outer-swap 17167 (also 79 test titles, sample 1218). i-first-ease 4591 (2 tests, sample 1586). t-axis-swap 3878 (39 tests, sample 638). o-shape-owner 1730, harness alone. i-stretch-unit 1321 (1 test, sample 531). m-group-overlay-only 1338 and m-group-copy 848 (30 tests, sample 130 each). o-keyed-expr 352 (sample 53). m-name-overlay-only 249 (sample 70). i-axis-swap 206 (1 test, sample 123). o-skip-anim-opacity 152, harness alone. i-reversed-abs 109, reverse only (1 test, sample 23). o-disabled-effect 92, group enabled only (3 tests, sample 5). o-skip-trim 80, harness alone. o-comp-markers-first 46, harness alone. o-comp-size-first 41, harness alone. o-stack-first-comp 38 (1 test). i-run-fill 12 (sample 2). m-marker-overlay-only 10 (1 test). t-run-tracking 8 (sample 8). i-run-tracking 4, static run tracking only (sample 2). i-text-key-first 2 of 337 reverse moves (sample 30).
- Caught by the second-read sample alone, harness 0, tests 0: r-from-export 604, i-flags-dropped 499, o-shape-enabled 93, m-name-copy 70, o-box-place 24, o-precomp-markers 10, o-stops-write 5. By mutation.test's second-read title in the first run, with every-move rows: o-guide-write 511, o-label-write 511, o-blend-write 511, o-in-out-swap 511, o-in-rounded 511, o-out-plus-frame 511, o-parent-write 40.
- Caught by test/roundtrip files alone, harness 0, sample 0: d-copy-layer identity 2, live-edit 2, session 1. d-silent-guess identity 3, live-edit 1. o-figma-name live-edit, merge-replay, session 1 each. d-name-off identity 1, live-edit 2. d-ids-off-by-one identity 1, overlay 1. r-dropped live-edit 1, overlay 3. r-notheld-dropped live-edit 1, overlay 3. One title only: d-comp-fallback session, d-marker-param identity, d-parent-ref identity, d-reach-off identity, i-remap-nested inverse, m-marker-copy overlay, o-comp-comment identity, o-comp-markers-write overlay, o-ids-dropped overlay, o-retime-baked session, o-separate-swap overlay, o-slide-markers overlay, t-box-size-only tolerance, t-float-x3 tolerance, t-time-x3 tolerance. i-grad-swap inverse 1 with sample 1.
- Caught by a test outside test/roundtrip alone, one title each: d-kept-ignored, g-failed-sticky and g-whole-dropped by src/cli/ae-ingest.test.ts. i-handles-last and i-handles-swap by test/motion/negative-stretch.test.ts. m-typed-skew by test/runtime/keys.test.ts.
- Thinness: 0 sabotages are caught by one harness move alone. 21 are caught by exactly one test title (15 in test/roundtrip, 6 outside). 14 are caught only by the second-read sample. The harness is the only catcher of 5.

## NOT RUN
- After Effects was not launched, by rule. Every human edit is an edit to a real export, so whether AE produces each exact shape is unmeasured, notably AE's key times across a rate change on a reversed layer.
- The 71 further test files that reach src/roundtrip ran on 3 stacked trees holding all survivors, not once per sabotage. One failed and was bisected to m-typed-skew. A test that fails on one sabotage alone and passes when stacked would be missed.
- The 120 or so test files with no import path to src/roundtrip were not run, except src/ae/rifx, typed-map and matchnames, and src/lottie/project.
- i-remap-speed: it passes everything, but my nested-rate scenario printed truncated output and I did not confirm the difference from base, so it is reported as passing and not shown. Its 86 count stands on the diff alone.
- My 43-of-86 figure for survivors that still give a row at real ingest is a count from the scenario outputs by finding, not a separate per-sabotage run.
- Several scenarios build a synthetic item in all three of expected, export and ancestor, because the corpus holds none: second masks and effects, box and stroked text, Tint, Repeater, Set Matte, a derived key. A real split project with gradients does not exist here, so a two-part copy of a real project stood in.
- Second read on every move was run only on sabotages that passed the harness and the sample. Those the harness caught have sampled counts only.
- merge.ts was not sabotaged. It is outside the seven modules named. Combinations beyond the one comp-filter pair were not tried, and the harness's single-move design leaves that space unexplored.
- The builder's 21 sabotages were not repeated, and comp label (skeptic1 [6], declared open) was not attacked.
