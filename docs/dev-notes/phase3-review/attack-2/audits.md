# Audits of the frozen read side (2026-11-03)

Four auditors read the repair at a frozen copy of the tree (HEAD d14f5d3 plus the uncommitted repair). Findings as they reported them, not yet repaired. Paths under /private/tmp are the session scratchpad, gone after a restart; the scripts they name that matter are copied into repro/.

## exempt

### [high] src/roundtrip/overlay.ts:1014

A human edit to a leaf no build wrote goes into notHeld under its AE match path, not under the document pointer. The merge only looks notHeld up by document pointer (merge.ts:222, 467), so it never finds the row. Where the IR does have a field for that leaf and next sets it, the merge records result 'next' with ae:false and no conflict. The update then writes Claude's value over the human's, and no merge row says so. This breaks P3-41 and P3-29. The ingest row also says 'the IR has no field for it' (overlay.ts:1018), which is false for these leaves.

Evidence: untyped() defaults its pointer to aPath.join('/') (overlay.ts:1014), and notTyped() calls it for every unwritten leaf off its default (overlay.ts:993). second-read.ts:97 copies those rows into source.notHeld unchanged. My probe (agents/exempt-audit/tree/test/roundtrip/mutate-merge.ts + audit-probe.ts) ran every NOT_HELD kind of mutate.ts on all 11 corpus entries. For each notHeld row it built a next that changes the same IR pointer, then merged. Result: 709 of 1,838 unwritten-leaf rows came back OVERWRITE (merge-probe-kitchen.txt, merge-probe-rest.txt). 153 of those are text-selector Index Start/End/Offset; there the op path is Percent Start, so AE's Index value survives and those are not real. That leaves 556 real overwrites. Families: shape group blend /contents/n/blend (245), Fill/Stroke/G-Fill/G-Stroke and nested blend /contents/n/items/n/blend (250), dashOffset (22), G-Fill highlightAngle and highlightLength (10), star direction, innerRadius and innerRoundness (4), Drop Shadow shadowOnly /effects/n/shadowOnly (24). Two direct cases match. audit-blend.ts: a Fill Blend Mode set in AE, then next blend MULTIPLY, gives merge.changed {ae:false,next:true,result:'next',path:[...Blend Mode]} with no conflicts. audit-style.ts: the same for Drop Shadow mode2 against /styles/0/blend. audit-dashoffset.ts: on 4 real strokes, a human Offset of 33 plus a next dashOffset {k:12} gives result 'next' and no row. Every other NOT_HELD class, which uses a document pointer, came back 'conflict, AE kept'.

Scenario: Claude's round-1 script makes a shape with comp.add.shape and a dashed stroke that has no dashOffset, so the build never writes Offset. The animator sets Dash Offset 20 in AE, and the ingest writes a HUMAN_NOT_TYPED warn under the match path. In round 2 the same script adds stroke(0).dashOffset.set(5), which layer.ts:456-458 allows once the stroke has dashes. aeb merge writes result 'next' with no conflict and no marker, so the update replaces 20 with 5. Other producers that set these fields: a Figma re-import after the designer gives a paint a blend mode (paint.ts:251), a Lottie scene (item and style bm, shadowOnly), or add.shape items carrying blend, innerRadius or highlightAngle. UPDATE_STALE does not fire, because AE still matches export A. By merge time nothing warns: the merge CLI never reads HUMAN_NOT_TYPED (src/cli/merge.ts), and the ingest report that had the warning is replaced by the next command's report.

### [medium] test/roundtrip/blind-rules.ts:157

The EXEMPT reason for leaf.value.ae.boxAutoFitPolicy ('AE's name of box.autoFit, which is compared') is false. The typed field it points to keeps only part of the value: the three HEIGHT_* policies all become 'HEIGHT'. Box height on a fitted box is exempt as well, so a human switching the auto-fit policy reads as zero changes and zero rows.

Evidence: In 50-text.jsx:134, box.autoFit = ae.boxAutoFitPolicy === 'NONE' ? 'NONE' : 'HEIGHT', and the IR type holds only 'NONE' | 'HEIGHT' (types.ts:574). The builder writes HEIGHT as 'HEIGHT' or 'HEIGHT_CURSOR' (builder/60-text.jsx:38). The exemptOf rule at blind-rules.ts:185 also exempts box.size[1] when autoFit is HEIGHT. In audit-autofit.ts and audit-autofit2.ts on kitchen 'Box fit' (HEIGHT_CURSOR), switching to HEIGHT_PRECISE_BOUNDS or HEIGHT_BASELINE gave changes [] and rows [] (also with height -7). A next that edits the text then gave merge /doc {ae:false,next:true,result:'next'} with no row. My earlier full exempt probe (exempt-probe.txt) shows boxAutoFitPolicy flips at seen=3 of 7, with the other 4 producing no row at all.

Scenario: The animator switches a fitted text box from HEIGHT_CURSOR to HEIGHT_PRECISE_BOUNDS so the box hugs the glyphs. The ingest reads 0 human changes. Claude's next fixes a typo in that text, and the merge takes next on /doc with no conflict. If the update's setText writes box.autoFit, the builder writes 'HEIGHT' or 'HEIGHT_CURSOR' and the human's policy is lost with no row. Whether it survives depends on the update stage, which is not built yet. Nothing warns at any step.

### [medium] src/roundtrip/merge.ts:489

heldInAe ignores --prefer. It always keeps AE, and the notHeld row covers the whole property. So a human changing one member of a text document the IR cannot hold (Auto Leading, box size, width, vAlign or autoFit, an expression on Source Text) locks every later Claude change to that text, content and keys included. The lock lasts every round, and --prefer next cannot flip it, although CLAUDE.md documents --prefer as how a conflict is flipped. The same goes for Z rows on /transform/position and anchor, and for an expression switched off on a track.

Evidence: heldInAe (merge.ts:489-491) calls this.conflict(c, 'ae', ...) and never reads opts.prefer. value() routes every notHeld pointer there first (merge.ts:467-469). The rows sit at /doc (mutation-rules.ts:22-23, 35-39). audit-box.ts: on kitchen 'Box top' with the box 40 px wider, a next that only changes the text gave result 'ae' and MERGE_CONFLICT both by default and with prefer 'next'. On 'Stroked' with Auto Leading ticked, the result was identical. AE accumulates every human edit (P3-2), so the same conflict comes back every round.

Scenario: The animator ticks Auto Leading on a headline. On every later round, Claude's next corrects the headline copy, and the merge keeps AE's text with a conflict marker each time. `aeb merge --prefer next` gives the same result, so Claude's change can only land by hand in AE. This is the second-worst class (it blocks Claude's next pass), and it covers more than the human changed.

### [medium] test/roundtrip/mutate.ts:1406

The harness cannot see the defect in the first finding. It folds every unwritten-leaf notHeld row into one literal cause, whatever pointer the row carries. NOT_HELD then requires that literal ('unwritten leaf: its own path', mutation-rules.ts:33) and tags the whole family as 'the IR truly cannot hold', which is false for fields the IR has. The blind gate also counts a match-path HUMAN_NOT_TYPED row as an account, and no test merges a next over any notHeld row.

Evidence: mutate.ts:1406: `const cause = move.kind === 'unwritten leaf' ? 'unwritten leaf: its own path' : ...`. In blind.ts:224-230, accounted() accepts any items row whose data.path covers the leaf, with no check that notHeld names a document pointer. I searched test/ and src/ for the heldInAe message ('in a way the document cannot hold') and for notHeld in the merge tests (merge-rules, merge-mutants, merge-replay, cli/merge.test.ts, session.test.ts): there are no hits. Of the 85 NOT_HELD strings, 84 are classes the schema truly cannot hold: Z (7), matte-source enabled (2), effect, mask, animator and selector enabled (4), auto leading (2), expression off (3), selector name (1), footage size (1), box placement at /doc (5), text anchor (10), plain effect and style fields (24), raw style leaves (24), and the Source Text expression (1). The odd one out is 'unwritten leaf', which mixes leaves the IR has no field for (Composite Order, Tile 0006-0008 and others) with leaves it does have fields for: blend, dashOffset, highlightAngle and highlightLength, star fields, shadowOnly, and style blend.

Scenario: A future fix that moves one notHeld family to match paths, or a regression that does, still passes mutation.test.ts, harness-gate.ts and blind.test.ts, because every check counts rows and never asks the merge.

### [low] src/roundtrip/merge.ts:282

For a raw style leaf the human changed (its notHeld row is a match path the merge cannot match), a next that changes the same raw param is recorded as ae:false in merge.changed. The value is safe because no op writes raw styles. But the merge's record denies the human's change, and the 'human' and 'attribution' tiers of update verify (section 4) would read merge.changed as the source of truth.

Evidence: audit-rawstyle.ts on kitchen 'Styled': the human sets chromeFX opacity to 20 and next sets 90. merge.changed fig:90:30/styles/5/params/0/value = {ae:false,next:true,result:'base',other:90}, plus needs-human UPDATE_NO_OP. changedAe comes from sameIr(av, hv), and the ae document does not hold the human's raw value because it sits in extra. The merge probe gives 'row names no IR pointer' for all 24 raw-style NOT_HELD strings.

Scenario: The animator dims a Chrome layer style, and Claude's next touches the same raw param. merge.md shows only an UPDATE_NO_OP row, and merge.changed says AE did not change it, so any later reader of merge.changed (the gate, a second round's audit) is told the value was untouched.

### [low] runtime/src/export/30-props.jsx:81

The exporter's filters (3D transform members, a shape group's Materials, Text Path and More Options, an effect's Compositing Options and masks, a style's Blending Options) and the members AE_FILTERED names (a run's stroke color, mask color) are invisible to the read: the only trace is a doc-wide isModified count at info level. The IR has no field for most of them, so no op writes them and they survive an update. The exception is a run's stroke color: Claude can change the document's stroke color through /doc, and whether setText keeps a per-run stroke color is not shown, since the update stage is not built.

Evidence: leftOut() at 30-props.jsx:81-110 and noteFiltered() at 30-props.jsx:111-119 collect the counts. overlay.ts:1393-1397 turns them into a single info row. docs/report-codes.md AE_FILTERED itself says: 'No change to any of these is detected'. blind cannot flip them, because they are not in the export, and the doc.filtered.* EXEMPT reason ('no leaf') is accurate. Nothing I ran shows a run's stroke color being lost.

Scenario: The animator gives one word of a stroked headline a red stroke, and Claude's next changes the headline's stroke width. The merge takes next on /doc with no row. To show whether the per-run stroke color survives, the update's setText would need to run on real AE. The only warning is the doc-wide AE_FILTERED info row.

Checked and fine: All six phrases with no user voice are mine; the user's only message asked whether everything froze up because of memory pressure. I kept every run single-process and small (peak RSS 342 MB), did not rerun the 34-minute multi-core blind run, and did not launch After Effects or osascript.

Numbers source: blind totals (65,430 flips, 31,393 exempt) and the per-field exempt probe come from my earlier run of this same label: /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/exempt-audit/exempt-probe.txt (each exempt flip applied and ingested). My tree copy matches frozen in src and test (diff -rq; only dist/aeb.cjs and my audit files differ).

(1) EXEMPT reasons I hold true, by class and size:
- played.* (8,426): results of the keys, read with preExpression true.
- leaf.mn and leaf.type (9,742): no human edit moves them.
- Non-BEZIER ease sides (6,800): LINEAR and HOLD ignore the stored ease. Also the past-the-end speed (232), which the ingest accounts for anyway (seen 116 of 116), and roving time and ease (16).
- FIXED group names (1,391) and root group name and enabled (522): copies of identity.name and flags.enabled.
- Pipeline markers (about 2,040): dropped by P3-18. identity.token and layerId, comp.id and itemId, projectComps, roots and rootsBy are identity.
- Envelope, timing and filtered counts: no leaf.
- Layout reads (baselineLocs, composedLineCount) and pointText: read-only results.
- fontObject.*, ae.justification, ae.fontCapsOption (CAPS_NAMES has all four, and ALL_SMALL is handled in tolerance.ts:173), ae.boxVerticalAlignment (a direct copy), and the read-only allCaps, smallCaps, superscript and subscript.
- collapse on shape and text layers.
- Split-text document members, which the run flips cover.
- runs.start and runs.end. A coherent boundary move of one, three or minus one characters on two real texts reads as 'leaf /doc' (audit-runs.ts).
- The only false reason is boxAutoFitPolicy, reported above.

(2) Every NOT_HELD class with a document pointer is protected. On all 11 corpus entries, a next that changes the same property gets 'conflict, AE kept':
- Z (7 classes), matte-source enabled, auto leading, all five box classes at /doc, the text anchor (10), expression off (3), plain effect and style fields under keys or expression (24), the Source Text expression, footage source and selector name.
- Group enabled on effects, masks, animators and selectors has no IR field, so next cannot touch it.
- A selector units change to Index reads as a units change, with conflicts on start, end and offset (audit-selector.ts).

(3) Blind pre-accounting: on the edited entries the blind run counts 1,010 flips on layers that are neither human-added nor deleted before applying them. Applied, 97 move neither the document nor a row. All are on human comps (settings and marker attributes) or an adjustment layer's source, so I found no miss on a Claude leaf there (before2.txt).

Also clean: AE_UNCOMPARED is empty on untouched ingests of all 11 entries, and the control holds.

Scripts and outputs are under /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/exempt-audit/:
- Scripts in tree/test/roundtrip/: audit-probe.ts, audit-merge-run.ts, mutate-merge.ts, audit-dashoffset.ts, audit-blend.ts, audit-style.ts, audit-rawstyle.ts, audit-box.ts, audit-autofit2.ts, audit-runs.ts, audit-before2.ts.
- Outputs: merge-probe-kitchen.txt, merge-probe-rest.txt.

## loosen

### [medium] test/roundtrip/mutate.ts:406

The document check (holds) cannot tell a written static number or static path from an unwritten one: the move is no bigger than the tolerance it is held to. So 'the document holds every move, through the build, by a measure of its own' (mutation.test.ts:31) is empty for the static family. Only the second read guards it, and P3-43 says the second read is not independent of the compare.

Evidence: Arithmetic: pastFloat(v) = max(|v| x 6e-8 x 10 x 2, 1e-5) = max(1.2e-6|v|, 1e-5) (mutate.ts:406). holdsLeaf compares with near(built, moved, LEAF=1e-5), whose tolerance is 1e-5 x max(1,|v|) (mutate.ts:49, 170, 297). That is >= the step for every v. Paths step by MEASURED.path x PAST = 3.3e-4 (mutate.ts:542) and are held to BUILD_GRAIN 6e-4 x max(1,|y|) (mutate.ts:47, 297). Run: in a copy (agents/test-audit/sab) I replaced overlay.ts:904 with 'void held;' (the committed sabotage) and ran mutateEntry on live-kitchen at stride 25 (sab/probe2.ts). The document check still called these held: 'static' 128 of 131, 'static path' 2 of 2, 'static remap' 1 of 1, 'static plain' 2 of 3. Keyed kinds are lost 19/19 and 22/22, but only through holdsTrack's owner check. Their values ('key v', 'key tangent') use the same pastFloat step against LEAF. The second read reported 403 causes unknown to NOT_HELD, so mutation.test fails on this sabotage only through 'the second read leaves ... nothing else'.

Scenario: An overlay change makes a static leaf keep the ancestor's value: say fromNative returns `sample`, or the write is skipped for leaves with no keys. A human's static nudge (opacity 100 to 60, Position) is named by a row, and every harness move of that family still reads 'held'. Only the second read stands between this and a document that silently holds Claude's value, and the second read shares tolerance.ts and the overlay's walk. If the compare and the inverse agree on the same wrong mapping, no test that claims independence sees it.

### [medium] test/roundtrip/sabotage.test.ts:11

The committed sabotage tests less than its header says. It removes one write, not 'writes none of them'. Its thresholds run on verdictOf lists capped at 3 per kind. It passes while the document check it vouches for is blind on statics under that same sabotage.

Evidence: WRITE is only overlay.ts:904. These writes stay intact: the text-static path (overlay.ts:893), time remap (974), separated dimensions (1147, 1153, 1155), and the flag, name, timing and structure writes. verdictOf caps every list with `f(t).slice(0, 3)` (mutate.ts:1637). Measured on the same copy and stride: moves 1180, capped lost 75, actual lost 501, wrong 0. So `v.lost > 20` (line 36) needs only 7 kinds, and `v.wrong * 10 < v.lost` (line 37) compares capped counts. The test reads only moves/wrong/lost from verdictOf. It never runs mutation.test's assertions and never checks the second read's causes. The 133 static-family moves the document check calls held under this sabotage (finding above) pass unnoticed, because keyed and choice kinds carry the threshold.

Scenario: Narrow the sabotage to statics only: in `animated`, return `was` when a.keys is undefined. The document check would report almost nothing lost (3 of 131 above). The committed test cannot show this, so it vouches for a document check that misses a whole family of human static edits.

### [medium] test/roundtrip/mutation.test.ts:11

A sampled loop that no longer reaches cases it used to. HEAD moved every leaf of every corpus entry on each npm test (`past > 40000`). Now npm test and CI run the kitchen whole and every other entry at stride 40. The full run is harness-gate.ts, which neither `npm run check` nor ci.yml runs.

Evidence: In a copy (agents/test-audit/inst/count.ts) I counted take() over the corpus with the test's own strata and strides: 5,978 of 66,329 layer moves are taken. stratumOf (mutate.ts) keys on kind, matchName, second item and the sign of the stretch, not its size, fps or layer kind. 'key t' moves taken by stretch: 150: 1 of 75, 730: 2 of 75, 75: 2 of 75, 133: 5 of 183, 50: 3 of 110, 200: 8 of 110, 100: 82 of 969. The old assertions 'past > 40000' and 'inside > 15000' became 'moves > 4000' and 'inside > 1000'. package.json `check` and .github/workflows/ci.yml run `npm test` only.

Scenario: A change to the time rule or the inverse that is wrong only at one positive stretch (L-47's per-stretch grain at 150) is exercised by one move in CI. If that one move's leaf happens not to show it, CI is green, and the full gate runs only when someone runs harness-gate.ts by hand.

### [low] test/roundtrip/control.test.ts:65

Asked directly: no. The rovingTimes filter drops a roving key's time row whatever the time reads, so the oracle check passes on a time that is plainly wrong. The filter is otherwise exact: comp, token, leaf path and key index, and only the `.t` row of that key.

Evidence: agents/test-audit/roving.ts: on live-kitchen (2 roving keys) I set both exported roving times to -1000 and -1001, before the first key and out of order. compareExports gives 2 rows and the filter removes both, leaving 0. readExport reports 0 changes. The read side skips t on an expected-roving key too (tolerance.ts:323 `w.ae?.roving !== true`), blind-rules.ts:192 exempts it, and mutate.ts:561 limits it. Nothing in the tree checks that a roving key's time even lies between its neighbours. compare.ts itself still reports the row (line 120 comment), so other callers of the fake's oracle are unaffected.

Scenario: An exporter regression that misreads roving keys alone (wrong time base, or keyTime of the wrong index on a roving run) passes the control on every real export and every fake test that filters this way. Impact is bounded, because a roving time follows from neighbours, values and eases, which are compared. An ordering check (neighbour before < t < neighbour after) would keep the exemption honest.

### [low] test/roundtrip/live-edit.test.ts:104

The assertion meant to hold the real-AE Fill and Stroke swap in the document is a tautology. Two checks in the same file were also weakened from HEAD: uncompared now filters out Custom-value rows (line 61, HEAD asserted r.uncompared empty), and the message 'it validates and lints clean' (line 64) checks only error-level items, where HEAD called validate(r.doc, 'ae').

Evidence: `items.indexOf('fill') > items.indexOf('stroke') || items.indexOf('fill') < items.indexOf('stroke')` is true whenever either item is present. agents/test-audit/uncompared.ts: ancestor fig:6:37 items 'ellipse,fill,stroke', read 'ellipse,stroke,fill'. The unswapped ancestor order passes the same assertion. The real-AE swap is therefore held only as the row fig:6:37/contents/0/items. overlay.test.ts:334 holds the order on a synthetic swap, and I checked that it fails on the unswapped order. Measured today on the edited live-section7, live-ui-card and live-kitchen entries: uncompared is empty, 0 INGEST_LINT and 0 validate errors, so nothing is hidden yet.

Scenario: The overlay stops reordering items, which is the 'swap of Fill and Stroke read 0 changes' family of P3-29, and writes the ancestor's order while still giving the row. The live-AE test stays green. A Custom-typed leaf a human changes on a future live entry is uncompared and filtered out here as well.

### [low] test/roundtrip/identity.test.ts:227

'a layer of another kind that quotes a deleted token is no such layer' asserts nothing on its no-record pass. On that pass the read does take the quoting layer as the deleted one, with no low-confidence row.

Evidence: The body is `if (records !== null) { ... }` with no else. Replaying the same edit (agents/test-audit/inst/test/roundtrip/quote-check.ts): with the record, deleted is [fig:12:21] and the solid is added, which matches the title. With no record, the solid that quotes the token is fig:12:21 (layer id 24), with 9 changes on it including /source, /contents/0, /name and /transform/position, and IDENTITY_LOW_CONFIDENCE 0.

Scenario: An export read with run.json unreachable (IDENTITY_UNRECORDED). The animator deleted Claude's shape and added a solid noted 'replaces aeb:fig:12:21'. The ingest calls the solid Claude's shape with a kind change, flags no guess, and the test whose title says otherwise passes.

### [low] test/roundtrip/overlay.test.ts:476

Two titles claim more than their bodies assert. 'a marker's Protected Region is a change' asserts only that the document holds protected=true, after adding a marker that is a change already. 'the second read is clean on what a slide, a reversal and a rate leave' (line 529) reads only the untouched export.

Evidence: Line 476: the only change asserted is the marker add (`pointers(base)` is /markers). After `protected = true` the test reads the document alone. I checked separately (agents/test-audit/protected.ts) that a Protected Region toggle by itself reads /markers, so no defect is hidden. Line 529: the body calls ingestExport on the untouched motion-example-80 and nothing else. The slide, reverse and comp-fps kinds are covered by mutation.test's second-read cause check.

Scenario: A regression where a protected toggle alone reads nothing would leave line 476 green. The real coverage sits elsewhere, so these titles mislead whoever relies on them.

### [low] test/fake-ae/traps.test.ts:1181

'ids-never-reused, copy-name-unnumbered: ... only a layer's own name is numbered' never asserts the unnumbered half. The solid's duplicate is removed before its name is read, and `solid: s.name` (the original's name) is computed but never asserted.

Evidence: The snippet removes `d = s.duplicate()` before the readout. Only `fresh` and the text copies ['w 2','w 3'] are asserted. The trap fires (the 'every trap exercised' test only counts hits), but the fake's behaviour that P3-34's 'a name separates nothing on a precomp, solid, footage or null layer' rests on is not held.

Scenario: The fake starts numbering a solid's copy ('plain 2'). This test stays green, and identity tests on the fake would then tell a solid's copy from its original by name, which real AE (p52 dup_names) never allows.

### [low] test/fake-ae/exporter-identity.test.ts:65

'the exporter writes nothing to a layer or a comp, whatever it finds' holds comments only.

Evidence: The COMMENTS script joins comp and layer comments, and the assertion compares them before and after the export. Names, markers (an aeb marker's params), labels and locked state are not compared. runtime.test.ts's P3-28 test likewise checks a comment alone.

Scenario: An exporter change that rewrites a marker's params or a layer label during the walk, so the next export or update reads the exporter's write as the human's, passes this test.

Checked and fine: I diffed every test file and helper under test/ and src/**/*.test.ts against HEAD, and read the untracked ones whole: blind*, guarded*, identity*, mutation-rules, portable-snapshot, reads, scenarios, sabotage, harness-gate, edit-kitchen and exporter-attrs. No .skip, .todo or .only was added.

test/fake-ae/compare.ts:
- containsKeys' regex was re-indexed correctly (t[2] vs t[3]).
- timeSlack(stretch, fps) widens only on a negative stretch, by 0.01 frame x |S|/100, which is p43's measured shift. Keys at 100 keep 1e-4 in the oracle.
- markersAgree sorts both sides by time, so a swapped comment still rows.
- The parked Time Remapping key and the box height under autoFit HEIGHT are both cited.
- The rovingTimes filter matches exactly one row per roving key: comp/token/path keys[i].t, never another field.

Read-side tolerances were tightened, not widened:
- timeRule at stretch 100 went from 1e-4 to 1/23976.
- STOP_NOISE went from 1e-6 to 2.5e-8.
- tolerance.test.ts pins each constant a hair either side. RATE_TICK is pinned through timeRule = 2/23976.

Goldens:
- The changes are the marker `id` (P3-34), maxDepthSeen +1, export summary text, and text strokeWidth 0 to 1.
- I confirmed the last against probes/results/26.5-mac/p49_attrs.json text_values_point: strokeWidth 1, horizontalScale 1, verticalScale 1, strokeOverFill true, ligature false. The traps.json attr-defaults row tags it.

Corpus re-records (live-section7, live-ui-card and their edited entries) state their provenance in the README: rt18 bundles, real AE, 2026-11-02.

Identity and session tests: the removed copyOf and mint assertions follow P3-28 and P3-34, and the replacements assert the new rule.

Probe-replay: the p41 id exemptions come with an order test.

script.ts parse cache: NON_ASCII and U2028 findings are still computed ahead of the cache.

overlay.test.ts:334 swap assertion: it does fail on the unswapped order (checked).

build.test.ts: 'ae' left the bundle loop because P3-44 refuses a fresh build of an ae document. expressionPolicy still drops the callSystem expression.

Runs, all from my folder (/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/test-audit), with no edits to frozen. git status counts are unchanged: 101 modified, 45 untracked.
- Unsabotaged live-kitchen at stride 25: 1180 moves, 0 wrong, 0 lost, 1003 held.
- Identity fuzz instrumented (all 200 seeds): 602 ops took effect and 1 threw, the locked BG layer refusing a comment, as its catch comment says. Result: 4599 right, 1 guessed with a row, 0 wrong. Most of the 'right > 4000' count is tokens no op touched, so that bound says little.
- The edited live entries read 0 uncompared and 0 INGEST_LINT.

## regress

### [high] src/build/build.ts:605

The bundle's snapshot.json now carries portableDoc(work), where every font file is a basename. aeb evidence ingest reads that copy first, so the Figma gate's FONT_PREDICTION_STALE check (src/cli/render.ts:1105, stalePredictions at :951) compares 'Inter-Bold.otf' with the absolute path AE drew. On the very machine that imported and built, every text layer with an R3 width prediction gets marked stale. It is then judged strictly (withoutPrediction drops fontDelta) and the row tells the user to import again on the machine that runs AE.

Evidence: findSnapshot (src/ae/evidence.ts:350) tries dirname(expectedFile)/snapshot.json first, and findExpected tries <bundle>/expected.export.json first. scripts/which-snapshot.ts on a fresh build returned <bundle>/snapshot.json. scripts/stale-predictions.ts (in agents/regress-audit) built the motion example with fonts resolved to absolute files and place.predicted.fontWidthDeltaPx 1.2, then gave run.json font.location the same absolute files. stalePredictions on the bundle snapshot: stale fig:12:12, fig:12:32, fig:12:31, message 'the import predicted its width with Inter-Bold.otf, After Effects drew /.../fonts/vendor/inter/Inter-Bold.otf, so the compare allows nothing for it; import again on the machine that runs After Effects'. The same doc from .aeb/builds/<id>/snapshot.json: none stale. At HEAD both files held `work`, with absolute paths.

Scenario: Peter imports a Figma frame on the Mini, where the installed face measures differently from Figma's (Inter 4.x, FONT_METRICS_DIFFER, so fontWidthDeltaPx is set). He builds, runs the bundle in AE on the same Mini, then runs `aeb evidence ingest handoff/x-01 --preview none --figma ref.png`. Every predicted text layer gets a FONT_PREDICTION_STALE warn and loses its width allowance, so the Phase 1 exit gate can fail a build that passed at HEAD, and the remedy it prints (re-import on the AE machine) changes nothing.

### [medium] src/cli/render.ts:415

The same portable bundle snapshot makes prepareWith fall back on every resolved font: renderFont sees existsSync('Inter-Bold.otf') false, writes FONT_FILE_MISSING and uses the vendored face with stage 'unresolved', so the font counts as substituted. The AE-against-preview compare of aeb evidence ingest then masks every such text layer as FONT_SUBSTITUTED, and its text is never judged.

Evidence: scripts/portable-fonts.ts in agents/regress-audit uses the same build as the high finding. Prepared the way evidenceCompareHook does (render.ts:1050, prepareWith on hookCtx.snapshotFile), then compareRectsWith. From the bundle snapshot: substituted font:inter-bold, font:inter-regular; FONT_SUBSTITUTED masks on fig:12:12, fig:12:32 and fig:12:31; FONT_FILE_MISSING in prepared.report. From .aeb/builds: substituted none, masks none.

Scenario: After `aeb render`, `aeb evidence ingest handoff/x-01` runs with the default preview folder (./preview or preview/<bundle>). A text layer AE set wrong (wrong weight, clipped line) passes the preview compare, because its rect is masked. This covers every text layer whose font was resolved at import, on the machine that built it.

### [low] src/roundtrip/overlay.ts:247

The ingest clones its ancestor from the bundle's portable snapshot, which findSnapshot picks first. So work/<name>.ae.aeir.json, and the merged document that keeps ae's fonts, carry basename font files. aeb render of either draws the vendored fallback with FONT_FILE_MISSING on the machine that built it.

Evidence: overlay.ts:247 does this.doc = structuredClone(ancestor), and runAeIngest takes base.snapshot.doc from loadBase/findSnapshot (bundle first). merge.ts:705-708 adds next's fonts only where ae lacks the id. src/fonts/render.ts:52 falls back when existsSync(resolved.file) is false. Not run end to end; rendering the ingested IR would show it.

Scenario: After `aeb ae ingest handoff/home-01/EVIDENCE/export-01.aep -o work/home.ae.aeir.json`, running `aeb render work/home.ae.aeir.json --frames 0` previews text in the fallback face with FONT_FILE_MISSING rows, though the fonts are installed.

### [low] runtime/src/export/00-prelude.jsx:265

Nothing refuses a comp id outside the token grammar at build: schema Comp.id is a plain string, lint checks none, and toToken is never called on a comp. The exporter now reads a comp's id as the grammar's prefix. So aeb motion verify reports every keyed track of such a comp as 'leaf missing' on an untouched bundle. The repair renamed the test fixture's comp 'fig:1:70c' to 'fig:1:71' rather than refusing such ids.

Evidence: The exporter regex gives 'aeb:fig:1:70' for 'aeb:fig:1:70c' and 'aeb:lt:comp:Comp' for 'aeb:lt:comp:Comp 1'. The old one, /^aeb:(fig|cl|ae|svg|lt):/, took the whole first line. check.ts matches comps with actual.comps.find((c) => c.id === comp.id). The fixture rename is in test/runtime/phase1-fixture.ts:120 and test/runtime/phase1.test.ts. Every current importer emits grammar ids (checked figma import.ts:237, plan derivedId, svg uuid5, lottie lt:comp, and all three test/fixtures/ir comps). So this reaches only a Lottie IR imported before this change with white space in a refId, or a hand-written IR.

Scenario: An existing work/anim.aeir.json was imported from a Lottie whose precomp refId is 'Comp 1' (comp id 'lt:comp:Comp 1'). A motion script keys it and Peter builds it now. aeb motion verify fails every key in that precomp though nobody touched the bundle, where at HEAD it passed.

### [low] src/lottie/import.ts:240

The new refId escape uses unpadded hex, so it is not one to one. That makes the comment's 'so two refs stay two ids' false.

Evidence: In node, the escape maps ' 00' and ' ' both to lt:comp:%2000, and '\n0' and ' ' both to lt:comp:%a0.

Scenario: A Lottie with asset refIds ' 00' and ' ' (pathological input) imports both as one comp id, so the second asset's precomp layers point at the first, or the import is refused for a duplicate id. Fixed-width hex or encodeURIComponent would keep them apart.

### [low] src/cli/evidence.ts:201

The new refuseBuildOutput refuses the next line the tool itself prints after an exporter run, `aeb ae ingest <bundle>/EVIDENCE/... -o work/<stem>.ae.aeir.json` (src/ae/evidence.ts:278), whenever the command runs with the bundle as working directory. The refusal then suggests the same path.

Evidence: From inside a fresh bundle from buildAe, I ran `AEB_DEV=1 node <copy>/bin/aeb.js ae ingest EVIDENCE/export-01.json -o work/home.ae.aeir.json`. It exited 2 with 'CLI_USAGE: -o work/home.ae.aeir.json lands in ., which a build wrote and the next ingest reads: write it elsewhere, as work/<name>.ae.aeir.json'. I did not check that `aeb ae run` prints a relative `work/` path when run from inside the bundle; one aeb ae run on the fake from that folder would show it.

Scenario: Someone runs `cd handoff/home-01 && aeb ae run aeb-export.jsx` and pastes the printed ingest line. It refuses, and the message names the same path as the way out.

Checked and fine: I worked only in agents/regress-audit/: a copy of the frozen tree with node_modules linked, plus scripts and runs.

Build and tooling:
- dist/aeb.cjs and both runtime dist files rebuilt in the copy match frozen byte for byte, once the symlinked node_modules path is normalized.
- tsc --noEmit is clean.
- The es3-gate passes on runtime and dist/runtime (38 files, 0 problems).
- check-docs reports that docs/commands.md matches.
- These tests pass in the copy: src/ir/lint, src/build/build, test/motion/negative-stretch, test/runtime/phase1, test/runtime/runtime, test/motion/check, src/cli/run-evidence, src/cli/phase1, src/cli/docs.

Report codes and house rules:
- Every new report code in the diff and in the untracked src files is in docs/report-codes.md. The unmatched uppercase strings are AE enum names: COMP_NOT_WALKED, HUMAN_NOT_TYPED, IDENTITY_IDS_RENUMBERED, IDENTITY_LOW_CONFIDENCE, IDENTITY_UNRECORDED, INGEST_LINT, RIFX_TRUNCATED, BUILD_ID_MISMATCH and MERGED_NEEDS_UPDATE are all present.
- There are no em dashes in the diff or the new files.
- The added exporter and builder lines are ES3: no array extras, JSON, console, let/const or arrows, and pure ASCII.
- The new runtime collections are bounded by the count of comps (projectComps, heldBuilds, compIdentities) or by layers per comp, the same shape as before, so the 10,000 member rule holds.
- AEB.TOKEN_RE equals TOKEN_HEAD and AEB.X.TOKEN_RE equals TOKEN_SOURCE. No test holds the builder copy equal, which is a drift risk only.

Phase 1 and Phase 2 behaviour:
- trackSpeedUnit's magnitude touches only spatial and COLOR tracks on a negative stretch. Positive stretch is unchanged, and no caller relies on the sign.
- check.ts's Math.abs on the derived slack only removes a negative tolerance reversed tracks had.
- The Time Remapping skip fires only with one key and an expected static value equal to it, so a remap the IR lacks still fails.
- A disabled expression still fails motion verify: expressionOff is never read as expression.
- sameValue ignores extra text attributes, so the exporter's new 'ae' members and runs cannot fail a Source Text compare.
- Styles that are applied but off: IR LayerStyle has no keyed fields, so motion verify has nothing weaker there.
- The new aeb marker param 'id' and run.json 'comps' reach no Phase 1 or Phase 2 comparison.
- The schemas add no required field to an existing type.
- MERGED_NEEDS_UPDATE on source kind 'ae' only hits ingested documents, which P3-16 and P3-36 cover. A motion run writes kind 'motion', and per P3-1 next runs from the Figma scene, so the fromAe lint relaxations never touch Phase 1 or Phase 2 documents, and merge's new --next lint is the lint finishMotion already passed.
- TOKEN_HEAD only narrows IR_EMITTER_MARK, so it adds no refusal on an import.
- boxAnchorX is a pure refactor.
- RIFX_TRUNCATED does not misfire on real saves: all 95 real AE .aep files under probes are longer than their declared RIFX size, none shorter.
- All current importers and the planner emit comp ids that hold to the strict grammar.

Note for the user's question: I ran one node process at a time and tests at concurrency 1. When I started, the Mac had about 160 MB of free pages. A later memory_pressure reading showed 59 percent free, so nothing from this audit was still holding memory.

## closures

### [high] test/roundtrip/scenarios.test.ts:133

The o-ancestor-expr test is fitted: it sets up an ancestor holding an expression no build sent, nudges the leaf, and checks only `said` and the document's value. It never checks rows, notHeld, or the same ancestor with an untouched export. That untouched case reads a false human claim. The second read rebuilds with `expressionPolicy(emit, true)` (src/roundtrip/second-read.ts:57) on a document whose source is 'ae', so it writes back expressions the original build dropped. AE never had those expressions, so every such leaf of an untouched bundle comes back HUMAN_NOT_TYPED and lands in notHeld. The merge then keeps AE over Claude's next change. The snapshot keeps dropped expressions on purpose (src/build/build.ts:367-369), and a Lottie import keeps them too (src/lottie/import.ts:459-460, EXPRESSION_KEPT).

Evidence: Script /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/test-quality/v7b.ts. With the test's ancestor and its nudge: notHeld [{fig:90:38 /opacity}], which the test never looks at. Same ancestor, export untouched: said [] but notHeld [{fig:90:38 /opacity}]. v7c.ts emulates builds without --allow-expressions by taking every expression out of expected and export alike. final-expr-03 then reads notHeld fig:12:50 /transform/scale. live-kitchen reads notHeld on fig:90:40 /opacity, fig:90:42 /transform/scale and fig:90:42 /transform/rotation, with 0 changes. lottie-expr.ts runs end to end on the fake: a Lottie whose layer opacity holds 'value * 0.5', built with and without allowExpressions, run, exported untouched, ingested. Both give changes [] and notHeld [{lt:0:1 /opacity}]. Then merge(ancestor, read, next) with next setting that opacity to 40 gives result 'ae', a MERGE_CONFLICT, and the merged opacity stays 100.

Scenario: Two routes to the same failure. (a) A motion script writes an expression and Claude builds without --allow-expressions, so the build warns EXPRESSION_DROPPED. (b) A Lottie with any `x` expression is built, with or without the flag. In both, the animator touches nothing and exports. The ingest reports a HUMAN_NOT_TYPED row and a notHeld entry on every leaf whose expression was dropped. On Claude's next pass that leaf is a conflict kept as AE, so Claude's change is blocked on an untouched project. A general test would ingest an untouched bundle for each EXPRESSION_DROPPED reason and assert notHeld is empty, not only `said`.

### [medium] test/roundtrip/scenarios.test.ts:32

The box-anchor test, titled 'a human's justification moves no anchor', asserts only `said` and `uncompared`. On its own exact input (justification 1 on fig:90:21) the ingest emits HUMAN_NOT_TYPED on /transform/anchor and puts {fig:90:21 /transform/anchor} in notHeld. The cause is in solvedAnchor (src/roundtrip/overlay.ts:1000-1011), which reads justification from `w.built`. On the first read that is the ancestor's build, which is right. On the second read it is the rebuild that already holds the human's justification, so the anchor x it computes moves and no longer matches AE's unmoved anchor. The same happens on the TOP-aligned boxes fig:90:20 and fig:90:22, so the defect is general across box text.

Evidence: Script v1b.ts, test input exactly: said ['leaf fig:90:21 /doc'], notHeld [{"id":"fig:90:21","pointer":"/transform/anchor"}], plus a warn HUMAN_NOT_TYPED at fig:90:21 /transform/anchor. In v1.ts, every justification that differs from the build's on 90:20, 90:21 and 90:22 gives the same anchor row. Setting the same justification gives nothing. merge.ts:467 sends any notHeld pointer to heldInAe with changedAe true.

Scenario: An animator changes a box text from centre to right justification and touches nothing else. Claude's next pass moves or animates that layer's anchor. The merge reads anchor as held in AE and keeps AE's value with a conflict, though the human never touched the anchor. A general test would assert, for every box text in the kitchen and each justification, that notHeld and the HUMAN_NOT_TYPED rows hold no /transform/anchor.

### [medium] test/roundtrip/live-edit.test.ts:54

The edited kitchen is the only real-AE ground truth for most edit kinds: masks, selectors, animators, the reversed slide and re-reversal, matte type, stops by preset, switches, comp settings and the rate move. No test holds its full change list. live-edit.test.ts's 'every edit reads on its pointer and nothing else does' loop lists only live-section7 and live-ui-card. scenarios.test.ts reads edited/live-kitchen in 4 tests (lines 60, 69, 95, 328), each checking that one item is included. A regression that drops one of the 39 real edits, or adds a false row beside them, fails nothing that reads the real edit. The blind walk flips scalars on that export but does not hold the human's own edits to their pointers.

Evidence: kedit.ts lists the ingest of edited/live-kitchen: 39 changes, 10 added, deleted [fig:90:15], moved [fig:90:40]. I matched every kitchenEdit step (test/roundtrip/edit-kitchen.ts:55-216) to at least one row, so the code holds today, but no test asserts the list. One line no step explains: 'untyped fig:90:2 settings/motionBlur'. The script sets motionBlur only on the main comp (edit-kitchen.ts:204), yet every comp in that export reads motionBlur true, 'Human comp' included, though it was made before that step. I could not tell whether AE or the exporter did this. A full-list test would force the question.

Scenario: A later repair changes how a second selector or a second mask pairs, so the real 'second selector' edit (fig:90:19 /animators/0/selectors/1/end) stops reading. Every test still passes, and an update build would write over the animator's selector with no row. A general test is the live-edit assertion for live-kitchen: the sorted literal list of the 39 pointers, the added, deleted and moved sets, and the fake replay of kitchenEdit compared by token.

### [medium] test/roundtrip/guarded.ts:91

guarded inlines the body into the IIFE's own function scope (body at line 91, helpers at line 76), so a body's `var` redeclares guarded's locals. editScript's precompose step declares `var first = ..., home = first.containingComp` (test/roundtrip/edit-script.ts:123), which overwrites guarded's `home`, the project File captured at line 88. settle() (lines 68-75) then saves to or reopens a CompItem. On a failure after a precompose, the project is closed unsaved and never reopened. On success, AE is not left on the file it found. LIVE_SECTION7 (edit-script.ts:31) uses precompose. guarded.test.ts only runs bodies that declare no names, so nothing pins the contract 'a failed run leaves the project it found' for a body that does.

Evidence: home-clobber.ts on the fake, after saving the built project as home.aep. 'precompose then fail' gives before=[home.aep items=13], after=[no file items=0], result ok:false at swapPaints. 'rename then fail' (control) leaves AE on home.aep with 13 items. 'precompose, finished' leaves AE on a file the fake names '[object CompItem]' with 14 items, while 'rename, finished' stays on home.aep. Nothing escaped to AE in any case.

Scenario: The live section 7 edit stops after its precompose step, for example on a token AE renamed. AE is left with an empty project instead of the clean one. The next scripted step or exporter then runs on nothing, or on the result file, and the before and after record P3-22 asks for is lost. A general test would run guarded with a body that redeclares every guarded local (home, failure, did, at, undo, quiet) and assert the project restores. The robust fix is to wrap the body in its own function inside the try.

### [low] test/roundtrip/guarded.ts:93

An exception can still reach After Effects: the catch clause runs `failure = err.toString();` with no guard, so a `throw null` or `throw undefined` raises a TypeError inside the catch, outside every try. None of the committed bodies throws a non-Error today.

Evidence: guard-check.ts on the fake with the real guarded(): `throw null` gives 'ESCAPED to AE: EDIT_FAILED: TypeError: Cannot read properties of null (reading 'toString')'. `throw undefined` escapes the same way. `throw "a string"` does not escape.

Scenario: A helper or a future body throws a bare value, or an AE call surfaces one. The modal stays up and an unattended run stalls. A general test would throw null, undefined, a string and a plain object from the body and require a result file each time. `String(err)` in the catch would close it.

### [low] test/roundtrip/scenarios.test.ts:368

The test that every AE-driving script goes through guarded checks text, not behaviour. (1) `text.indexOf('try {', text.indexOf('var outcome'))` finds the beginSuppressDialogs try, not the body's try. So the 'body stands inside the one catch' regex passes when the body sits after the catch, as long as the body has no literal `throw` keyword. kitchenEdit's body has none, since it throws through helpers. (2) Drivers are found by the regex /app\.project|runOnAe/ over test/roundtrip/*.ts minus *.test.ts. (3) Each driver is held only to the text 'return guarded('. Probes (probes/ae-26.5-macos/scripts/p47-p55, new in this repair) drive AE outside guarded, with PROBE.begin and setup before their try. guarded.test.ts does run a throwing body on the fake, so a body moved out of guarded() itself is caught there. The weak point is a driver that builds its own wrapper.

Evidence: mut/guarded-moved.ts is a copy of guarded.ts with ${script.body} moved after the catch. guard-check.ts runs this test's two text checks on it with an editScript-like body: regex=true, no-throw-after-catch=true, so both checks pass. The same text on the fake gives 'ESCAPED to AE: EDIT_FAILED: Error: no layer holds aeb:fig:1:1'. p52_ids.jsx:6-7 run PROBE.begin and set variables before the try at line 84.

Scenario: A new driver in test/roundtrip names `return guarded(` in a comment and builds its script some other way, or a driver lives outside test/roundtrip. A throw from it puts up a modal on an unattended run and this test stays green. A general test would execute every driver's generated script on the fake with a forced failure in each step and require a result file with ok:false and no uncaught error, rather than matching text.

### [low] test/roundtrip/guarded.ts:71

On success, settle() saves the project to `home`, the file the script reopened. kitchenEdit reopens the clean bundle project and saves the edit as a separate file (edit-kitchen.ts:18-19, 215), but settle then writes the edited project back over the bundle's own .aep as well. The test 'a finished run stands on the file it found, saved' pins this for a body that never saves elsewhere.

Evidence: saveas.ts on the fake: the script reopens bundle.aep, adds a folder, and saves as saved-as.aep. Afterwards AE stands on bundle.aep, which now holds 'clean build|a human edit'. saved-as.aep holds the same.

Scenario: After the kitchen edit, the bundle's .aep under handoff/live-kitchen-NN is no longer the untouched build. Re-running the control or the exporter on that bundle to refresh test/fixtures/export-corpus/live-kitchen.json.gz would commit an edited export as the 'untouched' one. A general test would reopen A, save the edit as B, and assert A is byte-for-byte unchanged.

### [low] test/roundtrip/scenarios.test.ts:108

o-marker-duration-rate is fitted to the record-less path: it deletes fig:90:26's record and asserts the markers come out at exactly 40 and 80 frames at 60 fps. With the record kept, the ordinary case, the same untouched markers of the reversed layers come out at AE's noisy reading instead of the ancestor times the rate ratio, which P3-37 asks for. That is 39.98 and 79.98 on fig:90:26, and 39.96 and 79.96 on fig:90:27. No change row is given, so this is drift in the document, not a false human change.

Evidence: v3.ts and v3b.ts: at fps 60 with the record, fig:90:26 markers [{t:39.98},{t:79.98}]; without it, [{t:40},{t:80}]. At 24 fps: 15.992 and 31.992 against 16 and 32. Non-reversed layers rescale exactly: fig:90:28 gives 28, fig:90:40 gives 16 and 44.

Scenario: An animator changes the main comp to 60 fps. The merged document then holds reversed-layer markers 0.02 frames off the ancestor times 2, with no row, and an update build writes them there. A general test would run every marker-bearing layer of the kitchen at 60, 24 and 25 fps, with and without its record, and assert the frames equal the ancestor times newFps/oldFps.

### [low] test/roundtrip/reads.test.ts:193

The title says 'all 21 members of a run read', but the body moves 3 (fauxBold, horizontalScale, baselineShift) and asserts only those. The code is table-driven: runMembersThatDiffer in src/roundtrip/tolerance.ts iterates EXPORT_DEFAULTS.run, and exporter-attrs.test.ts holds that table equal to the exporter's. So the risk is a regression in a member's RUN_WRITTEN mapping, which this test would not see.

Evidence: runs.ts moves each of the 21 EXPORT_DEFAULTS.run members off its default on runs 0 and 1 of fig:90:24 in the real kitchen export. All 42 produce a /doc row naming the member, so the code is general today and the test is not.

Scenario: Someone edits RUN_WRITTEN.strokeWidth to read the wrong field. A human's stroke width on one run then reads as nothing, and reads.test.ts still passes. A general test would loop over Object.keys(EXPORT_DEFAULTS.run) and assert one row naming each member.

Checked and fine: Each check below reran a test's input with one thing changed, against the frozen tree. All scripts are in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/agents/test-quality/. I ran them one small node process at a time, since the machine had warned about memory. These held:

- **scenarios.test.ts tests that generalise:**
  - Reversed-layer markers at -100 and -200: a comment edit, a move of plus or minus 1 frame, plus 0.5 frame, or a duration change each read as a /markers change.
  - Static time remap: a key value moved by 0.5 s or by one nested frame, a key time moved by 1 or 0.25 frame, and a second key added all read.
  - Preset with stale stops: alpha, mid and colour edits on either the gradient fill or the gradient stroke drop only that paint's preset.
  - A Set Matte pointed at another existing layer reads /effects/0/source.
  - Pairing: a human shadow copied to the end, between the others, from the second shadow, or with its opacity or direction moved is always one item-added and leaves Claude's values alone. Twin changes on the second twin, on opacity or on softness read at the right index. A swap without rename reads 'stack' only.
  - layer:<id> parent or matte pointing at another layer reads a change, and comp:<id> pointing at another comp reads a change.
- **secondRead covers every kind of document leaf I tried:** mask expansion and mode, an effect param, text size and string, layer and comp markers, style opacity, a keyed fill colour, name, inPoint, parent, matte, blend, bgColor, and a remap key.
- **Text run members:** all 21 EXPORT_DEFAULTS.run members read on the kitchen's runs.
- **inverse.test.ts corpus test:** 401 keyed tracks, skipping nothing silently except 3 /doc tracks. It includes reversed oneD, spatial and colour tracks (2 each) and a remap at nested 24 fps under a 30 fps comp.
- **Path tolerance:** the corpus paths reach at most 520. AE's path noise is fixed point (0.33500671386719 is 21955/65536), so the absolute PATH_NOISE needs no magnitude term.
- **Edited kitchen on real AE:** every kitchenEdit step has at least one row (39 changes, 10 added, 1 deleted, 1 moved).
- **guarded and parse errors:**
  - A syntax error or an #include that fails to parse cannot reach AE through runOnAe. `aeb ae run` gates the script and every include before launch (src/ae/launch.ts:812-828), and the fake parses too.
  - JSON.stringify of a path or note holding non-ASCII or U+2028 is refused by that same gate before launch rather than raising a modal.
  - The helpers' only top-level statement, `var EDIT = <json literal>`, cannot throw.
  - guarded.test.ts does catch a body moved out of guarded()'s try.
