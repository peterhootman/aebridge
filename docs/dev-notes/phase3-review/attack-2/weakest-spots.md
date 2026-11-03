# Weak spots the attackers named, by group

## Group A

I tested all 17 candidates on copies under scratchpad/review17/agents/A-identity (w1 to w5). Each ran against: test/roundtrip, ae-ingest, merge, lint, rifx, the exporter tests and ids.test, 477 tests. Identity candidates also ran against the 200-seed fuzz, and the ids/align ones against the full suite of 2850 tests. Files under frozen were never edited.

1. unclaimed() in identity.ts, the last-resort rule, is thinnest. One positive test (identity [1]) holds it, with a single candidate that has the right name and kind. No negative test exists for its filters: exactly one candidate, same kind, no marker, in reach. The fuzz never creates a layer that has neither a token nor a marker (every copy carries its marker), so it never reaches a candidate. Three independent breaks pass everything, and each turns a human deletion into a binding to the wrong layer.

2. The COMP_NOT_WALKED guard in choose() has one test, and nothing else holds the comp's tokens there. A backup of a not-walked comp (walked by its copied marker) breaks it unseen.

3. fits() is tested only far from its threshold: whole shifts give other 22 against own 4, or 25 against 0. An off-by-one that keeps a renumbered record and swaps two layers passes. kept is tested with one holder only.

4. The fuzz accepts a wrong answer that has a row, checks only with a record and only new-style markers, and checks no-record reads only for 'no deletion'. Two caught breaks (reach one level short, list for pool in the home-copy rule) are caught by the fuzz alone, on 2 of 200 seeds each. identity.test.ts misses both.

5. In align.ts the crossing-swap loop is held only by the kitchen twins. Those are unnamed and adjacent and are already inserted in index order, so neither the sort before the check nor the name guard is ever exercised. reads.test pins only the pass ordering.

6. In ids.ts the token regexes are pinned character for character against both jsx copies, but only by .source, so a flag change would pass. commentToken has no test with the token anywhere but the first line, and noteOf has no direct test. Filing gradient streams by a different rule than the exporter's split loses a stop edit behind an info-level row, and the P3-40 place join does not rescue it, because the overlay looks only under the held token.

A note on equivalence: breaking the tie by j before i in align's pass sort is an equivalent mutant (the greedy result depends only on the order of conflicting pairs), so I left it out.

## Group B

The thinnest spot in overlay.ts lines 1 to 700 is any second edit stacked on the first. The mutation harness moves one value at a time, and its only rate move doubles fps. Doubling makes every snap exact and makes old-rate and new-rate frame conversions agree up to a factor the checks never combine with another edit. The P3-37 fake test uses motion-example, whose work area starts at 0 and whose durations are whole seconds. As a result, compareComp's rated branches (markers, duration, work area, the whole() model) and rescale() can use the wrong fps or the wrong snapping and nothing notices. No roundtrip test builds at a non-integer rate, so the float32 29.97 case is unguarded too.

afterWalk's rarer branches are the second gap:
- the reinsertion of a staying layer is checked for presence only, never position, although the merge reads stack order from the document;
- comp deletion is tested only with full records and single comps, so the record.comps guard and the order-dependent `kept` check (nested comps deleted together) are unpinned.

followRefs' crop.matteLayer branch has no fixture at all (no corpus layer holds a crop).

Provenance fields no fixture holds go unseen: `unbaked`, and figmaName where the ancestor already has one. The harness holds the build's output and the second read compares builds, and neither looks at fields a build ignores.

ownMarker is only tested on strings that start with the prefix, and defaultName only on single-digit numbering.

distance() has no move that changes a key count or key times while keeping values. While probing I found a real defect on unmodified code from that gap. Take Claude's keyed 'Shadow A' on live-kitchen fig:90:14, copy it under the same name with every key moved 0.4 s later (values unchanged), and set the copy above. The copy takes Claude's place: Claude's opacity reads keys at 12 and 42 with owner human, and the original reads as human-added at :2. distance compares key values only, never times, so the tie goes by order.

All 15 sabotages were applied one at a time to copies under agents/B-overlay-first/sab/copies. Each one passed every test that reaches the overlay, 603 in all: the 451-test roundtrip/cli/lint/rifx/exporter-attrs subset, mutation + blind + identity-fuzz (13), and 139 more in cli, motion and typed-map. Probes in sab/probe.ts (output in sab/probe-results.txt) show each one changing behaviour on the input named.

## Group C

The thinnest spot in group C is the typing of what a human adds: typedLayer, typedTransform, typedDoc, typedContents and footageFor. The harness's 'layer added' move holds a human layer only to its id, in and out times, the presence of extra and createdBy. humanLayerOf resets each human layer to stretch 100, no parent, no keys and no expressions. The second read skips human layers and comps by design, so nothing reads their stretch, key times, eases, anchors or footage size back. Only reads.test.ts 325 and session.test.ts 80 touch them, and only for key order, kinds and validate. Second, the harness moves one thing at a time, so branches that matter only when two edits meet are unpinned. Two examples: an expression switched off plus a nudge (animated), and an unheld text attribute plus an expression (compareLeaf). Third, the corpus has no input for some branches: zero `unbaked` tracks, gradient streams keyed only in a flag test with unchanged stops, no parked remap key off LINEAR, no CRLF comment. Fourth, the second read reruns overlaid() and tolerance.ts (P3-43), so any defect in the overlay's compare (oneRemapKey, compareStops, compareLeaf) is invisible to it, and only the harness's document holds can catch those. Fifth, extra's structure is unchecked, since staysIn walks the tree whatever its nesting. Sixth, nothing asserts that a lint warn passes through ingestExport. Last, OverlayChange.kind and keys have no consumer outside reports.

## Group D

The thinnest spots are in tolerance.ts, wherever the noise depends on something the mutation harness cannot produce. test/roundtrip/mutate.ts only perturbs numbers in place on the export side, and its time moves always go later with a floor of 3 ticks. It never adds a path vertex, never restyles one character, never lets AE re-derive an auto-Bezier speed, never changes a rate other than doubling it, and never builds a 29.97 comp. Anything that widens the time rule by less than about two ticks at stretch 100, or anything that only bites on fractional rates, half-frame durations, reversed stretches between -100 and 0, or a slow derived speed, passes it.

tolerance.test pins every constant just inside and just past, but only at fps 30 and stretches 100, 730, -100 and -200, with speedUnit 1, and wholeFrames only on inputs where ceil and round agree.

The merge's per-key ordinals (irKeysThatDiffer) have almost no test with real ae blocks: merge-rules builds keys with no ae, so lengthShare, derived slack and hold handles are unpinned there.

inverse.ts is well held by the corpus round trip for times, values and speeds. Its IR handles (addHandles) are pinned only for Rotation at one rate (the p43 test), and textFromNative has no direct test.

track-info.ts is the best pinned of the three (closing-guards, point-speed, negative-stretch, raw-effect-keys). Its one gap is multiD tracks on a reversed layer.

A suspected live false-change, not a sabotage, checked only at function level: in merges, irKeysThatDiffer reads literal speeds with FROM_EXPORT (exact bits). A literal speed on a stretch-133 layer goes through speedsToAe (divide by unit) and back through keysFromNative (multiply by unit), and lands one ulp off on about 10% of values. For example 7.8500000000000005 comes back as 7.850000000000001, and irKeysThatDiffer returns [0] for an untouched key. So once a human touches any key of such a track, the overlay rewrites the whole track, and its other keys can read as the human's in a per-key merge. The second read allows for exactly this trip (FROM_BUILD literal 1e-12); the merge does not.

Work files: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/groupD (spec.json, equiv.ts, probe-merge.ts, heavy.log). Tests ran one at a time to keep memory down; no After Effects was launched.

## Group E

The note that frees memory: I ran tests one process at a time (each about 20 MB peak). Scratch work is in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/E-merge/; nothing under frozen or aebridge was touched.

All 15 sabotages passed every test file that reaches them, run on a private copy: merge-rules, merge-replay, overlay, reads, scenarios, src/cli/merge, ae-ingest, main, report-document, report-sequence, printed-hints, export-timing, fake-ae/exporter-attrs, roundtrip/ingest and lint. A known-bad mutant (RED = 2) was caught, so the runner does detect failures. One correction to the brief: there is no src/cli/ae-ingest.ts; runAeIngest, loadBase, runRecord and buildFolderOf live in src/cli/evidence.ts.

Thinnest spots:

1. merge.ts key alignment. alignKeys' interior-deletion heuristic is only exercised with a shorter side. No row has a same-length list where a key's new value equals the next ancestor key, and that drops a human key.

2. The merge-rules rows never cover these:
   - separated versus joint position (no 'separated' anywhere in merge tests)
   - a raw effect's param path (only typed transform, contents and styles paths are pinned)
   - next's eases carried onto a layer AE stretched (the stretch test has no next change and no eases)
   - comp fields other than durationFrames (fps, workArea, label, comment, hideShyLayers)
   - unparenting by next
   - a marker added on both sides
   - a track baked only in the ancestor
   - CARRIED fonts and footage for a new layer
   - the `ae` flag on a removed layer the human edited

3. merge-mutants only re-runs merge-rules, so it inherits these holes.

4. cli/merge.ts tests merge with exampleIr, which is already compiled and planned, so prepared() is the identity and the compile-plan step on next is never exercised. The test named for removedLayers asserts nothing about them, and nothing reads merge.md's 'For a human' section or the printed needs-human rows.

5. runAeIngest:
   - the summary counts are only asserted at zero
   - a run.json of another build is never placed beside an export
   - buildFolderOf's `.aeb/builds/<file>` branch is untested
   - ingest.ts pastes only ever carry CR/LF at page ends, so CR inside a page is untested

6. lint's ae branches are well pinned by lint.test, overlay and reads (matte order, path, influence, group order, remap, AABB). Only the definition of fromAe itself, for a merged document, has no test.

notHeld is covered by four tests (overlay, P3-41 x3), so I left it alone.

## Group F

The exporter is only reached through fake and mock builds that are mostly untouched. Its human-edit coverage is the handful of P3-39 scenarios in test/fake-ae/exporter-attrs.test.ts and test/roundtrip/reads.test.ts. Those always edit the first character range or a RUN_FIELD, never a later range alone, so the reverse-key loop of sameStyle is unpinned. Fixture values also sit where many reads are degenerate:
- every fake and mock work area starts at 0
- caps are only NORMAL or ALL
- justification is only 0, 1 or 2
- no text ends in a paragraph break
- no export runs at AE 24.3
- no test switches a layer style off on the fake
- resolutionFactor is only ever [2,2]
- styled runs always differ in font or size
- temporal and spatial continuity are equal on every fixture key
- RUN_SCAN_LIMIT and maxDepth are never approached

The thinnest area is gradient stop recovery. No fake-backed test changes stops and reads them back: untouched reads only, and the split test compares two equally broken reads. rifx.test checks a PaintStops' name, layer and paint, never its comp, so the comp filter in paintsOf can be broken silently. Its synthetic blobs always have equal color and alpha counts, never mix a static stream with a later keyed one at one depth, and the truncation test cuts 4096 bytes. The default tables themselves are pinned both ways: ATTRS equals EXPORT_DEFAULTS, STYLE_DEFAULTS equals p53, and blind.test pins the keys. Only the enum column of ATTRS is unpinned, and a change there grows every untouched export and is caught, so I put no sabotage in export-defaults.ts or style-defaults.ts. test/runtime/phase1.test.ts on mock-ae pins the mask inverted and locked attrs and the groupAttrs default, so I left those alone.
