# Stage D, writer W2-identity: group A (identity and alignment)

Commit `e14a25c781800371880fcba9121c0a65ca81117c` on `phase3-wip`, local, not pushed, on top of W1-core's bfd020b. No After Effects was launched. harness-gate.ts and blind-full.ts were not run.

## Gates

- `npm run check` (after the last change, log `check2.txt` beside this file): typecheck clean; lint 0 errors, 2 warnings (the two that stood before, `'t' is defined but never used`); es3-gate 38 files, 0 problems; docs:commands passed; tests 2961, pass 2960, fail 0, skipped 1, 106 s.
- `npm run build` twice: dist/, runtime/dist/ and src/figma/extract.plugin.js byte-identical between the two (`sha3.txt`, `sha4.txt`, 33 files). Only dist/aeb.cjs changed against the committed tree, sha256 2b4a2db8d0348c999ba5f77a464d3e4d01ed598ce165d0b581b3d4c870352671. runtime/dist and the extractor are unchanged.
- The commit holds no node_modules link, nothing under handoff/, .aeb/ or work/, and no em dash (message and diff checked).

## Sabotage matrix (every group A edit, against identity.test.ts, identity-fuzz.test.ts, mutation.test.ts, align.test.ts, ids.test.ts, ae-ingest.test.ts)

| Sabotage | Failing tests |
|---|---|
| A-notwalked-guard | 4 (the three new identity [8] tests and the fuzz) |
| A-unclaimed-first-of-two | 5 (three identity rows, mutation "named" and "holds") |
| A-unclaimed-any-kind | 7 (four identity rows, three mutation tests) |
| A-unclaimed-marked | 4 (one identity row, three mutation tests) |
| A-fit-threshold | 3 (the three drop rows of the fit table) |
| A-align-unsorted-swap | 2 (the property test and the named case) |
| A-align-swap-any-name | 2 (the property test and the named case) |
| A-ids-token-head-only | 8 (four gradient notes, four commentToken rows) |
| A-ids-note-trim-all | 4 on the code as I found it (11.2 note test, mutation "holds", two noteOf tests). On the final code its `old` text is gone (noteOf rewritten, below); the same edit there (`return [line.trim()]` for a line with no token) fails the same 4 |
| A-kept-twice | 4 of 4 new kept tests on the code as I found it. On the final code its `old` text is gone (the branch it edits was replaced by the fix) |

Scripts: `sab.py <name> [--grep p] <tests>` applies a sabotages.json entry to the repo, runs, restores; `sabx.py <file> <old> <new> ...` the same for a near variant. Logs `matrix1.txt` to `matrix3.txt`.

## Items

1. **A-notwalked-guard** (test gap): fixed.
   - test/roundtrip/identity.test.ts, three tests "P3-34, identity [8]: <how>: COMP_NOT_WALKED, and every layer of it stays uncompared, on no holder elsewhere: each holder a walked comp has is a human's copy": the root comp duplicated as a backup then typed over and unmarked; Spinner backed up, shown in its place, typed over and unmarked; Close copied into Spinner then Home unmarked. Each asserts one COMP_NOT_WALKED at that comp, and for every layer token of it: no id, no move, an uncompared row naming "not walked", no IDENTITY_LOW_CONFIDENCE, every export holder in `added` with copyOf; validate clean.
   - test/roundtrip/identity-fuzz.test.ts "who is who holds on 200 seeded runs...": op `unmark` (twice in the list), with `rooted` tracked through compdup and precompose, and a token whose home comp stands unwalked must read undefined, with no "guessed with a row" excuse. 4600 right, 0 guessed, 0 wrong (asserts right > 4000). RUNS stays 200.
2. **A-unclaimed-first-of-two** (test gap): fixed. mutate.ts family `layer deleted, two like it added` (two humanLayerOf look-alikes at its place; holds: deleted, no id, every look-alike in `added`, found by name). identity.test.ts "P3-34, identity [1], the unclaimed rule: Dim lost both and was precomposed, and a solid named Dim was added: two of its name and kind ..." and the rows with two and three solids added.
3. **A-unclaimed-any-kind** (test gap): fixed. Family `layer deleted, another kind with its name added` (a kind other than last's and not precomp, else a camera, or a light for a camera). identity.test.ts rows: Close (shape) removed plus a solid Close; plus a null Close; Dim (solid) removed plus a shape Dim. Positive: "Dim lost both and was precomposed, and a shape named Dim was added: Dim is the one of its name and kind" (the any-kind sabotage reads that as a deletion).
4. **A-unclaimed-marked** (test gap): fixed. Families `layer deleted, a marked copy renamed to it` (donor with an id or nodeId marker, of last's kind where one stands, not a precomp; copyOf the donor's token) and `layer deleted, one like it out of reach` (a pushed comp nothing shows). identity.test.ts rows: Menu's copy renamed Close, comment cleared, marker kept (pins `markerToken === null`); Menu's copy renamed Close, marker removed, comment holding Menu's token (pins `token === ''`, which no harness move catches); a solid Dim in a backup of Spinner (pins `near.has`). All six new kinds are in KINDS.
5. **A-fit-threshold** (test gap): fixed. identity.test.ts, seven tests "P3-34, the fit of the record: ...": own 1 other 2 (layers) drops; own 2 other 2 fits; own 2 other 3 (a 3-cycle) drops; own 3 other 3 fits; own 1 other 2 (two comps swapped) drops; own 3 (a layer and two comps) other 2 fits; own 1 with five Layer.ids on nothing fits. A drop asserts one IDENTITY_IDS_RENUMBERED with data `{ own, other, twice: 0 }`, record null, nothing read; a fit no row and `identity.record` the record passed. Near variants killed: `other >= own` (2 fail), comps' own not counted (1), a Layer.id on nothing counted as other (1).
6. **A-kept-twice** (product defect): fixed in src/roundtrip/identity.ts. `keptHolder` decides each kept id after the unclaimed pass: the Layer.id on record, else the oldest holder of its token, with IDENTITY_LOW_CONFIDENCE (data: token, chosen, holders) when that was a choice among several. Kept tokens join `known`, so every other holder is a copy (HUMAN_LAYER_ADDED with copyOf). The in-loop kept branch is gone. docs/report-codes.md's IDENTITY_LOW_CONFIDENCE row names the case (no new code). Tests, all failing on the code as I found it:
   - identity.test.ts "P3-16, P3-34: a layer the last merge disabled, duplicated once / copied into a comp the home comp shows / duplicated twice: the original keeps the kept id, by its Layer.id on record or with none the lowest, and every copy reads as a human's copy of it" (each with and without the kept id on record: one fig:99:9 in the document, its id the original's, every copy in `added` with copyOf, no "no layer of the ancestor holds" row, validate clean, ingestExport with no INGEST_LINT; the row only without the record).
   - "... is the holder its Layer.id on record names, though another holder stands on a lower Layer.id, and with no record the lowest, with a row".
   - "... its token typed over, is that layer by its Layer.id on record, and with none a human's".
   - src/cli/ae-ingest.test.ts "P3-16: the layers the last merge disabled read as kept at ingest": extended with a second holder above the first (100000, "Removed 2"): one HUMAN_LAYER_ADDED with copyOf aeb:fig:99:9, one fig:99:9 in the document.
   - Near variants killed: holders in stack order (3 fail), kept tokens left out of `known` (4), the record taken only when its layer holds the token (1).
7. **A-align-unsorted-swap** (test gap): fixed. New test/roundtrip/align.test.ts "align holds its four properties on 4000 seeded cases ..." (a matching; expected order; no crossing of one matchName and expected name unless strictly cheaper; a name one item holds on each side pairs those two), with reach counts asserted (named > 1000, crossed > 100); and "align: two like unnamed items AE named, the second nearer its own ..." with the sabotage's literal case, an effects case and three items. A `>=` swap condition also fails the property test.
8. **A-align-swap-any-name** (test gap): fixed. Property (4) above, and "align: two like items reordered by a human keep their names, whatever the distances say of a swap back": zero cost, the same cost both ways, a far cheaper swap back, no distances.
9. **A-ids-token-head-only** (test gap): fixed. identity.test.ts, seven tests "P3-17, P3-40: a gradient layer's note <note> files its streams where the exporter reads its token, and a stop edit reads on that layer" (ui-card-80 on the fake, HUMAN_STOPS through applyPreset): a /stops change on fig:6:7, no stops uncompared, nothing on fig:6:6, and the layer's streams (by comp and name) filed under exactly `held.get('fig:6:7') ?? ''`. src/ir/ids.test.ts, twelve "commentToken: ..." rows on the exporter's rule.
10. **A-ids-note-trim-all** (test gap): fixed. identity.test.ts "11.2: a note of the ancestor with white space at a line's ends, an empty line, an indented one or an empty first line, on a layer and a comp, reads no change untouched and stands byte for byte, and a note typed so is held as typed" (with and without the record; then '  typed by hand\t' over the token and below it). mutate.ts `identity comment spaced` and `comp comment spaced` (in KINDS). ids.test.ts "noteOf leaves a note with no token as it stands ..." and "noteOf trims only a line it took a token out of ...".

## Found and fixed beside the plan

- **noteOf, a false human change** (src/ir/ids.ts): an ancestor note that opens with an empty line ('\r  after an empty line' on Menu, '\r\r  ...' on Header) read a false /ae/comment and /comment change on an untouched export, with the record and without, and the document stored it without its first line. noteOf dropped an empty first line whatever made it empty, while the exporter's splitComment drops only the line its token emptied. Now noteOf keeps every line a token did not come out of and drops a line a token emptied wherever it stands. Test: the 11.2 test above failed with `[cl:55XGYTE5CW55FJ9AHTE7DMDC0V/comment, fig:12:20/ae/comment]` before the fix. This also changes triage's alsoFound 4: 'note\raeb:Y' now gives 'note' (was 'note\r'), the exporter's own way. Both are stable over rounds, and an older document holding 'note\r' still reads untouched (noteOf leaves a line with no token alone).

## triage alsoFound

1. Folded into A-kept-twice: fixed.
2. Ruling question for Peter, not changed: the P3-34 fit keeps a record on a tie of own and other hits, and a tie reads false human changes with no row (fit-tie, 15 changes). The fit table pins the ruling as written (own 2 other 2 and own 3 other 3 fit), so a new ruling flips those two rows in the open.
3. The fuzz now has `unmark`; the "guessed with a row" excuse no longer covers a token of a comp not walked. It still covers the ops where the ruling allows a guess.
4. Changed by the noteOf fix above.
5. The families skip precomp look-alikes and donors whose marker says nothing, as the prototype did.

## Departures from rulings

1. A kept layer (P3-16) takes P3-34's record rule: its Layer.id on record is that layer whatever its comment says (the plan said "holders" only). Without it, a kept layer whose note was typed over read as a human's new layer.
2. With no record hit, a kept id goes to its oldest holder, which is P3-28's lowest-id rule. P3-28 rejected that rule for build tokens because a precompose gives a moved original a higher id than a copy made before it. A kept layer has no ancestor to rank leaves against, and the plan asked for this rule. Known limit: duplicate a kept layer, then precompose the original, and the copy takes the kept id, with a low-confidence row. Both are disabled layers no ancestor holds, so no human edit is compared on either; what differs is which one an op addresses.
3. noteOf's line rule (above), toward the exporter's.
4. Plan rows adjusted: the unclaimed "other direction" row, read literally, asserts a deletion where the current code rightly binds (Dim precomposed is the one solid named Dim), so it became two rows: Dim removed plus a shape Dim (deleted) and Dim precomposed plus a shape Dim (bound, the positive). The out-of-reach identity row uses a backup of Spinner, since the fake's exporter walks only marked comps and a new comp nothing shows never reaches the export; the mutate family pushes its comp into the export as planned.

## Tests changed, and why

No assertion was loosened.
- src/cli/ae-ingest.test.ts "P3-16 ...": extended with the second holder (stricter).
- test/roundtrip/identity-fuzz.test.ts: two `unmark` entries in the op list, which changes each seed's random sequence (same 200 seeds, other edits); right stays 4600 > 4000, wrong 0. The truth check is stricter.
- test/roundtrip/mutate.ts: `kinds` is computed at the top of documentMoves, not after the comp loop (same values, since every move is undone before the generator resumes); the note moves' `hasMarker` now calls the shared `marked()` (same test).

## Equivalent or unreachable

- None of the ten items is an equivalent mutant.
- My own guard `if (decided.has(id)) continue` in the kept loop cannot fire today: a kept id stands in no ancestor, so nothing decides it before. It stays as a defense against two layers on one id.
- align.ts `j1 < j2` to `j1 <= j2` is equivalent (two pairs never share j). Dropping the distance from the pass sort passes align.test.ts but fails 11 other tests (mutation, reads), so P3-42 is held elsewhere.
