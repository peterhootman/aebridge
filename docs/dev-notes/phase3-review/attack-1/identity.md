# unknown3

VERDICT: The ladder holds for every path it was written for, and P3-28's promise that a wrong answer carries a row does not. Held: the exporter writes nothing to a layer or comp; the Layer.id on record beats any comment; marker recovery works on fig: layers; notes before, after, over and above a token read right; duplicate, rename, precompose twice, move back, parent chains and comp rename, marker removed and comment cleared with a run all read right; the read is deterministic under 200 shuffles of 8 cases; live claims re-read true (card export-02 11 changes, 3 added, 1 moved, 1 low; section 7 export 3 changes, 3 added, 2 moved). The harness re-ran at 56,030 moves, 0 wrong, 0 lost. Did not hold, five blockers: (1) a layer deleted after its comp was duplicated as a backup reads as moved into the backup, 0 deleted, 0 warn, and the next pass then writes into the backup; (2) a script layer with a note over its token, then precomposed, reads as a human deletion, or its copy silently takes its identity, and the edit has no row; (3) a token pasted or quoted on a layer that then precomposes ignores the marker that names it and reads as a deletion; (4) a half-deleted token in any comment fails the ingest with IR_EMITTER_MARK, exit 1; (5) ids on record are never checked against the comment, so renumbered ids read 4 comps deleted with 0 warn rows, or 160 false changes, or a false IR_REF_CYCLE refusal. Blocker 5 rests on a simulated renumbering; spec 11.2 says import reassigns Layer.id but nobody has measured it. The kept-name step is defeated by one plain rename, with a row. A ground-truth fuzz of 216 random edit runs gave 4,964 right, 4 wrong with no row, all in causes 1 and 2, no invalid document. A prototype of the fixes, about 20 lines, closes blockers 1 to 4, the rename and those 4 fuzz seeds, and passes the 5 test files I ran on it. It has not had a full check.

## [0] blocker: A layer deleted after its comp was duplicated reads as moved into the backup, with no deletion and no guess row
WHERE: src/roundtrip/identity.ts:119
WHAT: choose() returns a lone holder with no check, so the reachable rule of P3-28 runs only with two or more holders. An animator duplicates Home as a backup (p41: same comment and marker on every copy, and the copy's aeb marker makes it a root), then deletes Close from Home. The read says 0 human changes, 0 deleted, 1 moved, 0 warn. The human's deletion is lost with no row and HUMAN_LAYER_MOVED is false: Home 2 is not reachable from Home. Layer.id 37, the copy in the backup, becomes what ops address, so the merge writes next's change into the comp the human kept as a backup, and DELETED_LAYER_CHANGED never fires. The identity.ts header's claim that one holder left is that layer, moved, and no guess is the false premise. Same cause: a precompose whose left-behind layer is then deleted (the new comp stays walked because it copied the aeb marker) reads as moved. A human layer whose note quotes a deleted layer's token, even of another kind, reads as that layer (doc says a solid is a shape).
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s2.ts
=== BACKUP: Home duplicated as backup, then Close DELETED from Home
 changes: (none)
 deleted: (none)
 moved:   fig:12:21 fig:12:1 -> ae:C0000000000000000000000838
  info HUMAN_COMP_ADDED at=ae:C0000000000000000000000838: comp "Home 2" is a human's, a copy of fig:12:1
  info HUMAN_LAYER_MOVED at=fig:12:21: "Close" moved from comp fig:12:1 to comp ae:C0000000000000000000000838: its token holds across a precompose (P3-7)
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: fig:12:21 is "Close" in comp "Home 2" (ae:C0000000000000000000000838)
 ops address Layer.id: 37
=== BACKUP control: no duplicate, Close deleted
 deleted: fig:12:21
  info HUMAN_LAYER_DELETED at=fig:12:21: "Close" is gone from comp fig:12:1, which the export walked: a human deleted it

On a real export through the CLI, same cd, node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r5.ts (rt15-section7-01 export-01, comp copied as p41 compdup reads, Close Layer.id 72 removed from Home):
=== backup-then-delete: exit 0
0 human change(s), 13 layer(s) added, 0 deleted, 1 moved, against build 01M6EWJV59CHNMWN0RGSJGCGCS: 345 leaves and 171 keys compared on 23 layers, 0 not typed, 0 not compared
aeb ae ingest: ok | 18 info

Through merge, /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s10.ts, a next that sets Close opacity to 37:
=== control: Close deleted, no backup
 merged: Close in nowhere | deletedLayers [ 'fig:12:21' ]
   warn DELETED_LAYER_CHANGED fig:12:21 "Close": a human deleted this layer, so it stays deleted and next's 1 change(s) to it are dropped
=== backup: Home duplicated, Close deleted from Home
 ingest: changes 0 added 13 deleted [] moved [ 'fig:12:21->ae:C0000000000000000000000838' ] low 0
 merged: Close in "Home 2" (ae:C0000000000000000000000838) opacity {"k":37} | deletedLayers []
 ops address 37

Variants, /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s9.ts and s4.ts beside it:
=== precompose Close into G, delete the precomp layer from Home (G stays, unreachable)
 moved:   fig:12:21 fig:12:1 -> ae:C0000000000000000000000838
 LOW_CONFIDENCE rows: 0; errors: 0
=== human solid with a note quoting a deleted SHAPE token (kind differs)
 deleted: (none)
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: fig:12:21 is "Red" (shape) in comp "Home" (fig:12:1), note "replaces", addr 24

Fuzz with ground truth, /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fuzz.log: seed 131 [compdup, rm fig:12:21] want deleted got 37.
FIX: Run the lone holder through the reachable rule: compute home and near before the length check, return the holder only if home is undefined or near.has(holder.comp), otherwise return null so the token reads deleted and the holder a copy. Prototype in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fixpatch.mjs. A home that is gone should say IDENTITY_LOW_CONFIDENCE.

## [1] blocker: A script layer with a note over its token reads as deleted once precomposed, or its copy takes its identity, and its edit has no row
WHERE: src/roundtrip/identity.ts:158
WHAT: A cl: layer has no aeb nodeId, so a precompose (new Layer.id, p41) plus a note typed over the token leaves nothing on the ladder. Spec 11.2 ends the match order at name with IDENTITY_LOW_CONFIDENCE, and the code uses a name only among token holders. So the layer reads HUMAN_LAYER_DELETED, which 11.3 makes permanent, the same AE layer reads as a new human layer, the human's nudge has no row, and the merge drops next's change saying a human deleted it. Worse with a copy made first: the copy is then the lone holder, so Dim 2 silently becomes Dim, the original's edit is lost, and the only row is a /name change. 5 of the 23 section 7 layers are cl:, as is every script layer. test/roundtrip/identity.test.ts covers the note on a script layer only with its Layer.id still on record.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s4.ts
=== cl: note typed over, kicked, precomposed
 changes: cl:23HN8233W9D4WZECT0Q338VFDB[identity]
 added:   ae:A0000000000000000000000025 in fig:12:1 | ae:A0000000000000000000000024 in ae:C0000000000000000000000838
 deleted: cl:23HN8233W9D4WZECT0Q338VFDB
  info HUMAN_LAYER_DELETED at=cl:23HN8233W9D4WZECT0Q338VFDB: "Dim" is gone from comp fig:12:1, which the export walked: a human deleted it
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: cl:23HN8233W9D4WZECT0Q338VFDB not in doc
=== cl: control: no note, kicked, precomposed
 changes: cl:23HN8233W9D4WZECT0Q338VFDB/transform/position[leaf]
 moved:   cl:23HN8233W9D4WZECT0Q338VFDB fig:12:1 -> ae:C0000000000000000000000838

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s9.ts:
=== cl: copy made, note over ORIGINAL, kick original, precompose original
 changes: cl:23HN8233W9D4WZECT0Q338VFDB/name[identity]
 added:   ae:A0000000000000000000000026 in fig:12:1 | ae:A0000000000000000000000025 in ae:C0000000000000000000000838
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: cl:23HN8233W9D4WZECT0Q338VFDB is "Dim 2" (solid) in comp "Home" (fig:12:1), note null, addr 24

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s12.ts:
=== merge after the false deletion: deletedLayers [ 'cl:23HN8233W9D4WZECT0Q338VFDB' ]
   warn DELETED_LAYER_CHANGED cl:23HN8233W9D4WZECT0Q338VFDB "Dim": a human deleted this layer, so it stays deleted and next's 1 change(s) to it are dropped

Fuzz, /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fuzz.log: seed 153 [pre cl:6TVY407, noteover cl:6TVY407] want 24 got deleted.
FIX: Add the name step spec 11.2 has: where a token has no usable holder and a run is on record, an unclaimed layer with no token and no marker, of the expected name and source kind, reachable from the comp on record, is that layer, with IDENTITY_LOW_CONFIDENCE. Prototyped in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fixpatch.mjs: the case reads moved, its nudge and note have rows, 1 low. It does not cover the copy case on its own, because the copy still holds the token.

## [2] blocker: A token pasted or quoted on a layer that then precomposes ignores the marker and reads as a false deletion
WHERE: src/roundtrip/identity.ts:158
WHAT: The marker is read only when the comment holds no token, and the builder's departure reads a token anywhere in a comment. A layer whose comment holds another layer's token first, pasted over its own or quoted on a line above (match aeb:fig:12:40), is safe while its Layer.id lives. After a precompose it is filed under the other token, where that token's record has already taken its holder, so it is left over: Close reads HUMAN_LAYER_DELETED, the same layer reads as a human copy of Fab, the nudge has no row, and no guess row fires, though the layer's own aeb marker still says 12:21. In the no-run path the same gap swaps layers: tokens swapped between Close and Menu give fig:12:21 the name Menu with no low confidence row.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s4.ts
=== note quoting another token ABOVE own, precompose
 changes: fig:12:21[identity]
 added:   ae:A0000000000000000000000025 in fig:12:1 | ae:A0000000000000000000000024 copyOf aeb:fig:12:40 in ae:C0000000000000000000000838
 deleted: fig:12:21
  info HUMAN_LAYER_DELETED at=fig:12:21: "Close" is gone from comp fig:12:1, which the export walked: a human deleted it
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: fig:12:21 not in doc
=== token of FAB pasted over CLOSE, then CLOSE precomposed
 deleted: fig:12:21
 LOW_CONFIDENCE rows: 0; errors: 0
=== fig: note typed over, kicked, precomposed (marker saves it)
 changes: fig:12:21/ae/comment[identity] | fig:12:21/transform/position[leaf]
 moved:   fig:12:21 fig:12:1 -> ae:C0000000000000000000000838
=== swap tokens of CLOSE and MENU, no record
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: fig:12:21 is "Menu" (shape) in comp "Home" (fig:12:1), note null, addr 13
 doc: fig:12:20 is "Close" (shape) in comp "Home" (fig:12:1), note null, addr 14
FIX: Let the marker speak first: in the list filter use (markerToken(h.layer) ?? h.layer.identity.token) === token. The marker read equals the id on all 15,270 expected layers in 158 bundles, so it is safe. Prototyped in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fixpatch.mjs: the case reads moved with its nudge row.

## [3] blocker: A half-deleted token in any comment fails the ingest with IR_EMITTER_MARK
WHERE: src/ir/lint.ts:1003
WHAT: P3-28 tightened the token to the id grammar, and lint's TOKEN_HEAD still tests the old prefix. A comment that starts aeb:fig:, aeb:cl:, aeb:ae:, aeb:svg: or aeb:lt: and is no token is, by the exporter and identity.ts, a human's note. It goes into the document, lint calls it an identity token only the emitter writes, and the ingest says failed, exit 1. A token partly backspaced in the Comment column is enough, on any layer or comp, built or human. That is a false refusal of the animator's real project, and report-codes.md tells them to remove it from the IR, which is not theirs. The ingest's own rule is that it should say ok and hold a clean document. The harness cannot see it: its notes are fixed strings.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r3.ts (real rt15-section7-01 export with Close's comment changed, through aeb ae ingest)
=== partial-1: exit 1
1 human change(s), 0 layer(s) added, 0 deleted, 0 moved, against build 01M6EWJV59CHNMWN0RGSJGCGCS: 345 leaves and 171 keys compared on 23 layers, 0 not typed, 0 not compared
aeb ae ingest: failed | 1 error, 1 warn, 3 info | report: real/report.md
error IR_EMITTER_MARK /comps/0/layers/0/ae/comment /comps/0/layers/0/ae/comment: the first line "aeb:fig:12" is an identity token, which only the emitter writes (11.2)
Same, exit 1, for "aeb:fig:12:", "aeb:cl:2B1D8", "aeb:fig:", "aeb:svg:logo", "aeb:ae: needs review".

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s14.ts on the fake:
=== half a token on a comp comment
  error IR_EMITTER_MARK at=/comps/1/comment: /comps/1/comment: the first line "aeb:cl:3WF9VV" is an identity token, which only the emitter writes (11.2)
=== half a token on a human layer
  error IR_EMITTER_MARK at=/comps/0/layers/0/ae/comment: /comps/0/layers/0/ae/comment: the first line "aeb:fig:" is an identity token, which only the emitter writes (11.2)
FIX: const TOKEN_HEAD = new RegExp(TOKEN_SOURCE), from ids.ts, in src/ir/lint.ts, or skip the check on a document of source.kind ae. Prototyped: the case reads ok, src/ir/lint.test.ts 26 pass.

## [4] blocker: Ids on record are never checked against the comment, so renumbered ids read as deletions or false changes with no identity row
WHERE: src/roundtrip/identity.ts:153
WHAT: The record pass assigns whatever holds the recorded number, whatever comment it carries, and comps() treats an unmatched CompItem.id as a comp gone for life (line 93). Nothing notices that the record and the comments disagree. This is the case the lens named. With every id renumbered above the record, a project reads 4 HUMAN_COMP_DELETED, 4 human comps and 23 moved, all info, 0 warn rows, and a comp edit in that export (Spinner duration) has no row. With ids that collide (shift by 1, on an export no human touched) every layer takes its neighbour's identity: 160 false changes, 3 false deletions, no IDENTITY row. With comp ids colliding as well the ingest fails IR_REF_CYCLE, a false refusal. One Layer.id on two comps resolves by comp order, last wins, so the read changes with order. Caveat on severity: I simulated the renumbering on real JSON and did not run an import. Spec 11.2 says Layer.id is reassigned when a project is imported into another project, and that is why the exporter used to write tokens; P3-28 removed that write, and REPORT.md lists import as not measured. If the import keeps ids this drops to minor. In real handoff exports of the same build the records agree: 13,160 hits and 0 wrong, so ordinary runs do not hit this.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r8.ts (all ids +5000, Spinner duration +1 s, real rt15-section7-01 export through aeb ae ingest)
=== renumbered-plus-comp-edit: exit 0
7 human change(s), 0 layer(s) added, 0 deleted, 23 moved, against build 01M6EWJV59CHNMWN0RGSJGCGCS: 345 leaves and 171 keys compared on 23 layers, 0 not typed, 0 not compared
aeb ae ingest: ok | 34 info | report: real/report.md
{"EVIDENCE_CHANNEL":1,"HUMAN_COMP_ADDED":4,"HUMAN_LAYER_MOVED":23,"HUMAN_COMP_DELETED":4,"AE_FILTERED":1,"HUMAN_CHANGES":1}
 warn or error rows: 0
 durationFrames row: false

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r2.ts:
=== shift-layers-1: exit 0
160 human change(s), 3 layer(s) added, 3 deleted, 3 moved, against build 01M6EWJV59CHNMWN0RGSJGCGCS: 210 leaves and 64 keys compared on 20 layers, 21 not typed, 2 not compared
aeb ae ingest: ok | 25 warn, 31 info
{"EVIDENCE_CHANNEL":1,"HUMAN_LAYER_MOVED":3,"HUMAN_ITEM_ADDED":7,"HUMAN_ITEM_REMOVED":11,"HUMAN_NOT_TYPED":25,"HUMAN_LAYER_ADDED":3,"HUMAN_LAYER_DELETED":3,"AE_FILTERED":1,"AE_UNCOMPARED":1,"HUMAN_CHANGES":1}
=== shift-layers-minus1-comps-12: exit 1
178 human change(s), 3 layer(s) added, 3 deleted, 20 moved
aeb ae ingest: failed | 1 error, 25 warn, 50 info
error IR_REF_CYCLE /comps/1 precomp cycle: cl:55XGYTE5CW55FJ9AHTE7DMDC0V -> cl:55XGYTE5CW55FJ9AHTE7DMDC0V

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r6.ts (one Layer.id on two comps):
=== collide-false: exit 0
0 human change(s), 14 layer(s) added, 0 deleted, 14 moved
=== collide-true: exit 0
0 human change(s), 14 layer(s) added, 0 deleted, 0 moved
FIX: Keep the order and add a check: where a recorded holder's comment holds a different token of the build and its marker agrees with the comment, or where no comp id on record is held while tokens are, raise one warn row saying the ids are not this project's and fall to tokens. Then measure an import with a probe, as REPORT.md already owes.

## [5] major: The kept-name step is defeated by one plain rename, and the edit on the original is read away
WHERE: src/roundtrip/identity.ts:126
WHAT: The builder's departure puts a kept name before the fewest leaves because live A3 showed the count picks the copy. It only works while the animator never renames. Rename the original, or give the copy the original's name, and A3 returns: the copy takes the token, the moved original reads as a human's, and its nudge has no row. A copyToComp copy keeps its name with no rename at all, so the name step does nothing there either. Fewest leaves is structurally biased to the copy, since the layer the human worked on is by definition the one that differs. Every case carries IDENTITY_LOW_CONFIDENCE, so this is a wrong answer with a row, not a blocker. The row names the wrong layer and the edit is gone from the document.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s1.ts
=== dup, rename orig, nudge orig, precompose orig: name kept by nobody
 changes: fig:12:21/name[identity]
 added:   ae:A0000000000000000000000026 in fig:12:1 | ae:A0000000000000000000000025 copyOf aeb:fig:12:21 in ae:C0000000000000000000000838
  warn IDENTITY_LOW_CONFIDENCE at=fig:12:21: "Close": aeb:fig:12:21 has 2 holders and the Layer.id on record, 14, is on none of them, so Layer.id 24 in comp "Home" is read as it, as the holder with the fewest leaves differing from the ancestor, and the others as human copies
 doc: fig:12:21 is "Close 2" in comp "Home" (fig:12:1) x=[28,32]
=== dup, rename orig away, rename copy to orig name, nudge orig, precompose orig
 changes: (none)
  warn IDENTITY_LOW_CONFIDENCE at=fig:12:21: "Close": ... so Layer.id 24 in comp "Home" is read as it, as the only holder that kept the name, and the others as human copies
 doc: fig:12:21 is "Close" in comp "Home" (fig:12:1) x=[28,32]

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s13.ts:
=== copyToComp into built comp, original precomposed
 changes: (none)
 moved:   fig:12:21 fig:12:1 -> cl:55XGYTE5CW55FJ9AHTE7DMDC0V
 LOW_CONFIDENCE rows: 1; errors: 0
 doc: fig:12:21 is "Close" (shape) in comp "Header" (cl:55XGYTE5CW55FJ9AHTE7DMDC0V), note null, addr 24
FIX: An id on record that nobody holds means the original left its slot, so with a run on record rank a holder outside the home comp above one inside it, before name and count. Prototyped in /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fixpatch2.mjs: both rename cases read the original in G with name and position rows, 14 of 14 identity tests pass. The copyToComp case stays a guess.

## [6] major: With no run read, a comp that lost its token reads as deleted, and a precompose's comp can take the home comp's identity with no row
WHERE: src/roundtrip/identity.ts:94
WHAT: IDENTITY_UNRECORDED says a layer missing from a comp is not called a deletion, and overlay.ts:349 excepts gone comps from that. A comp whose comment was typed over or cleared, with its aeb marker holding the build id and its name unchanged, reads HUMAN_COMP_DELETED, comp "Spinner" is gone from the project, which is false, on a row that outranks the warn. Its layers read moved into a human comp, and its duration edit has no row. Worse: precompose copies the comp's token (p41). If Home's comment is then typed over, the new comp G is the lone holder and is read as Home, with Home's 13 layers read as moved out of it and no low confidence row, because the comp step warns only when list.length exceeds 1. The with-run path is right on both cases. A run read with no comps map behaves the same way only for old runs, and 150 handoff bundles have one.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r4.ts (real rt15-section7-01 export, Spinner comment typed over, duration +1 s, with and without run-01.aep)
=== comp-typed-with-run [real/s7]: exit 0
2 human change(s), 0 layer(s) added, 0 deleted, 0 moved
=== comp-typed-no-run [real2/s7]: exit 0
2 human change(s), 0 layer(s) added, 0 deleted, 2 moved
aeb ae ingest: ok | 1 warn, 7 info
  warn IDENTITY_UNRECORDED  no run of build 01M6EWJV59CHNMWN0RGSJGCGCS was read ...
  info HUMAN_COMP_DELETED cl:3WF9VVD6HRS921BD65Z4PDSZGS comp "Spinner" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its 2 layer(s) read as deleted, but for any that moved out of it

/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s12.ts:
=== NO RUN: precompose, then Home comment typed over
 changes: fig:12:1/name[comp] | fig:12:1/bgColor[comp] | fig:12:1/hideShyLayers[comp]
 moved:   fig:12:20 fig:12:1 -> ae:C0000000000000000000000008 | fig:12:10 fig:12:1 -> ae:C0000000000000000000000008 | ... 13 in all
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: fig:12:21 is "Close" (shape) in comp "G" (fig:12:1), note null, addr 24
FIX: With no record, a comp of the ancestor with no holder is not gone: match a walked comp holding this build's marker and the expected name, with IDENTITY_LOW_CONFIDENCE, and otherwise push to uncompared. Warn on a lone comp holder when the record is missing. Make IDENTITY_UNRECORDED's sentence cover comps.

## [7] major: A gradient edit on a layer whose token was typed over goes unseen, and the row gives a false reason
WHERE: src/ae/rifx.ts:345
WHAT: P3-28 says a note over a token moves no identity, and the layer stays that layer by its Layer.id. The gradient streams are still filed by the token in the saved comment, and paintsByToken drops a stream whose comment holds none. So an edit in the Gradient Editor on that layer has no /stops row, though the identical edit with the token kept has one. P3-29 calls a change that goes unseen a defect. The only trace is AE_UNCOMPARED, info level, whose reason says no saved project came with the export, or the paint holds the AE default. Both are false here: a project came with it and the paint holds a gradient.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/g1.ts (real streams and export of rt15-card-01 export-01; the edit is written into the stream and, for the typed-over case, the stream is removed from the token map, as paintsByToken does when the comment holds no token)
=== untouched
 changes: (none)
 uncompared: (none)
=== gradient edited, token on the comment
 changes: fig:6:7/contents/0/items/1/stops
 uncompared: (none)
=== gradient edited, note typed over the token
 changes: fig:6:7/ae/comment
 uncompared: fig:6:7/contents/0/items/1/stops: no stream joined this paint: no saved project came with the export, or the paint holds the AE default
FIX: Have readGradients return every stream with comp, layer name and ordinal as well as the token, and join a layer that lost its token by comp and name where that is unique. At the least, give compareStops its own reason for a layer with no token, as a warn.

## [8] major: A root comp whose marker and comment are both gone reads as deleted with all its layers, and the stated reason is false
WHERE: runtime/src/export/20-walk.jsx:105
WHAT: The builder lists this as an open issue: no identity survives to find it by. That is not so. Its CompItem.id survives in AE and in run.comps. The exporter never sends the comp, because it walks only marked or token-holding comps and what they reach, so Node never sees the id P3-28 puts first for comps. The result is HUMAN_COMP_DELETED and 14 HUMAN_LAYER_DELETED for a comp that stands in the project, permanent under 11.3, and a kick on Close has no row. It takes two human acts, deleting the comp's markers and clearing its comment, so it is rarer than the blockers, and it is disclosed, which is why this is not a blocker.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/s15.ts
=== root comp Home: comment cleared and comp markers deleted, nothing reaches it, kick on Close
 deleted: fig:12:21 | fig:12:20 | fig:12:10 | fig:12:40 | fig:12:60 | fig:12:37 | fig:12:36 | fig:12:35 | cl:2B1D8JT4MJWXM6PTVW57JQZ08C | fig:12:34 | fig:12:30 | cl:23HN8233W9D4WZECT0Q338VFDB | ...
  info HUMAN_COMP_DELETED at=fig:12:1: comp "Home" is gone from the project: the export looked for the build's comps by their marker and did not find it, so its 14 layer(s) read as deleted, but for any that moved out of it
 LOW_CONFIDENCE rows: 0; errors: 0
 doc: fig:12:21 not in doc
FIX: Have the exporter send a list of every comp's CompItem.id and name, walked or not. A comp with an id on record that the list holds and the walk did not reach is then uncompared, not deleted.

## [9] minor: Several identity rules have no gate: an inverted fewest-leaves rule passes every file that reaches it
WHERE: test/roundtrip/mutate.ts:621
WHAT: The report lists identity 1,409 among the harness families. Those moves are name, comment and note edits on a layer that stands. No move duplicates, precomposes, pastes, or removes a holder, so 56,030 moves say nothing about who is who. On a scratch copy I sabotaged identity.ts one decision at a time. Marker, reachable and kept-name gone were each caught by identity.test.ts, with harness 0 wrong; copies not filed and the layer guess row by several files; kept path by ae-ingest.test.ts. These survived all ten test files that reach identity: fewest leaves inverted, tie break inverted, comp oldest inverted, comp guess row gone, held not filed, note left unstripped. P3-28's last rule and its comp row have no test. The behaviour today is right in direction, so nothing false ships from this alone.
REPRO:
Scripts /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/sabotage.mjs, sab2.mjs and sab3.mjs beside it, on a scratch copy only.
sabotage.log, harness at STRIDE=7:
--- marker step gone: tests failing [identity.test.ts:1 ae-ingest.test.ts:1] harness wrong 0 lost 0 invalid 0 false 0
--- reachable step gone: tests failing [identity.test.ts:1 ae-ingest.test.ts:1] harness wrong 0 lost 0 invalid 0 false 0
--- kept-name step gone: tests failing [identity.test.ts:1 ae-ingest.test.ts:1] harness wrong 0 lost 0 invalid 0 false 0
--- fewest leaves inverted: tests failing [ae-ingest.test.ts:1] harness wrong 0 lost 0 invalid 0 false 0
--- tie break inverted: tests failing [ae-ingest.test.ts:1] harness wrong 0 lost 0 invalid 0 false 0
(the ae-ingest:1 in those lines was the copy lacking docs/: with docs copied its baseline is 0, and the two survivors stay green there)
sab2.log:
--- fewest leaves inverted: SURVIVED all five files
--- tie break inverted: SURVIVED all five files
--- comp oldest inverted: SURVIVED all five files
--- comp guess row gone: SURVIVED all five files
--- kept path gone: SURVIVED all five files
--- held not filed: SURVIVED all five files
--- token left in the note: SURVIVED all five files
sab3.log, all seven together on ae-ingest, merge-rules, portable-snapshot, control, merge-replay:
ALL-SURVIVORS ae-ingest.test.ts: fail 1 P3-16: the layers the last merge disabled read as kept at ingest: no human row and no low confidence
ALL-SURVIVORS merge-rules.test.ts: fail 0
ALL-SURVIVORS portable-snapshot.test.ts: fail 0
ALL-SURVIVORS control.test.ts: fail 0
ALL-SURVIVORS merge-replay.test.ts: fail 0
Full harness on the frozen repo: 511 identity name, 511 identity comment, 120 each of note over, after and above the token; moves 56030 named 56030 held 33917 wrong 0 lost 0.
FIX: Add a test where two holders both differ and the count decides, one for the comp row with no record, and harness moves that duplicate, precompose and delete, with the ground truth of /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/fuzz.ts as a model.

## [10] minor: A comp a precompose made is reported as a copy of the comp it came from
WHERE: src/roundtrip/identity.ts:109
WHAT: p41: a precompose gives the new comp the old comp's comment and marker. identity.ts files that as a copy, so HUMAN_COMP_ADDED says Tile group is a copy of fig:6:5, on the live card export too. It holds one layer of that comp and copies nothing. The statement is false and costs no work, since the comp is a human's either way.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && AEB_DEV=1 node /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/repo/bin/aeb.js ae ingest real/card/EVIDENCE/export-02.aep -o real/card2.aeir.json
| info | `HUMAN_COMP_ADDED` | `ae:C0000000000000000000001739` | comp "Tile group" is a human's, a copy of fig:6:5 |
FIX: Say what is known: holds the comment and marker of fig:6:5, a copy or a precompose's comp.

## [11] minor: A token with no entry in a run that was read still reads as a human deletion
WHERE: src/roundtrip/overlay.ts:349
WHAT: this.recorded is one flag for the whole run, so P3-28's rule that a missing layer is no deletion without a record does not apply per layer. A run read with a layer absent from run.layers, and no failed mark, calls that layer HUMAN_LAYER_DELETED, and IDENTITY_UNRECORDED does not fire. The real bundles do not show this: 0 records at layerId 0 and every record of a same-build export hits, so I rate it minor. A stopped run leaves unreached layers with no entry.
REPRO:
cd /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch && node --experimental-strip-types --no-warnings /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review15/verify/identity/scratch/r7.ts (real export, Dim's token typed over, EVIDENCE/run.json edited)
=== no run: exit 0
 codes: IDENTITY_UNRECORDED HUMAN_LAYER_ADDED
=== run of this build, script layers missing from it: exit 0
1 human change(s), 1 layer(s) added, 1 deleted, 0 moved
 codes: HUMAN_LAYER_ADDED HUMAN_LAYER_DELETED
=== run of this build, layers empty: exit 0
1 human change(s), 1 layer(s) added, 1 deleted, 0 moved
 codes: HUMAN_LAYER_ADDED HUMAN_LAYER_DELETED
FIX: In afterWalk, treat a token with no entry in the records as stays(), the way a failed one is.

## HELD
- The exporter writes nothing to a layer or comp. Tried: grep of runtime/src/export for writes, and the fake's call log of one export: 1,621 calls, sets only on folder items (parentFolder 800, one remove) and the palette, none on a layer or comp comment or name.
- A note before, after, over and above a token moves no identity on fig: layers, with and without a run, in CR, LF and CRLF, with spaces around the token. test/roundtrip/identity.test.ts 14 of 14 and exporter-identity 9 of 9 pass on the frozen copy.
- Layer.id on record beats the comment. Tried: FAB's token pasted over CLOSE, two tokens in one comment in both orders, tokens swapped between two layers, look-alikes aeb:fig:12:999 and aeb:fig:12:21;4:5: the layer stands with no row needed.
- Duplicate then rename the original, and duplicate then rename the copy to the original's name, with no precompose: the record decides, 0 low confidence, the copy reads human with copyOf.
- Duplicate then delete the original in the same comp: the copy is the one holder, /name row. A human may call that a deletion; every difference has a row, and the contract's test says it stands. An edited copy named Submit button reads as fig:12:21 with name and position rows.
- Precompose a layer and its duplicate together: the original is chosen by its kept name, with a row. Three holders after a duplicate of a duplicate: right, with a row. A duplicate of a duplicate after deleting two of three: holds on the survivor.
- Precompose twice: moved from Home to the inner comp, nudge row kept, 0 low. Precompose then back by copy and remove: no moved row, nudge row kept. Back by copy with the moved one kept: two holders, a row.
- Parent chain across a precompose: parent alone, child alone, both, all five, then a duplicate of the parent inside the new comp, a duplicate parent with children left behind, and a re-parent to a copy. Rows match the p41 behaviour, references resolve through layer:<id>, no false /parent.
- Comp renamed, comp marker removed nested and root, comp comment cleared or typed over with a run: all read right. Comp duplicated then the original deleted with its precomp layer: comp deleted, copy human, layers moved with rows. Comp duplicated, source replaced to the copy: /comp row. Duplicate renamed to the original's name: record decides.
- Determinism: 8 cases, each read twice and under 200 shuffles of comp and layer order: identity map, copies, added, deleted, moved and identity rows all equal. The only order dependence I could make needs one Layer.id on two comps, which p41 does not allow.
- Run records: no run, and a run of another build, both give IDENTITY_UNRECORDED through the CLI and a missing layer is no deletion. A run with no comps map falls to tokens. Across handoff, same-build exports: 13,160 of the records hit, 0 name another token, the misses are scripted edits. The one disagreeing bundle, lc-remap-03, is another build's export.
- markerToken is sound: the marker nodeId equals the layer's own id on all 15,270 expected layers in 158 bundles, with no helper layer naming its host.
- Ground truth fuzz, 216 completed runs of 1 to 5 random edits, 4 more stopped on a locked layer in my own script: 4,964 tokens right, 4 wrong with no row, all in the two causes reported, no crash, no error row, no two ids on one Layer.id. A different-kind holder through the fewest-leaves dry run did not throw.
- Live claims re-read through the CLI on copies: rt15-card-01 export-02 reads 11 changes, 3 added, 0 deleted, 1 moved, 1 IDENTITY_LOW_CONFIDENCE, 1 HUMAN_NOT_TYPED. rt15-section7-02 export-01 reads 3 changes, 3 added, 2 moved, 0 low. rt15-section7-01 reads 0 changes.
- Harness numbers: full run on the frozen repo gives moves 56030, named 56030, held 33917, wrong 0, lost 0, invalid 0, false 0. Identity's guess path on 217 layers times 3 holders reads in 309 ms.

## NOT RUN
- Real After Effects, by rule. Every AE statement rests on p41 and the fake. Project import, cut and paste in the UI, and Reduce Project were simulated in JSON or not run at all. The import simulation stands behind the fifth blocker.
- Whether AE reuses a freed Layer.id after a delete, save and reopen. If it does, a record would hit a human's new layer with no row. Needs a probe.
- How AE names a duplicate of a precomp, footage or solid layer whose name was not set. p41 measured shape layers, and the kept-name step assumes numbering.
- A comp removed while a precomp layer uses it: the fake leaves the layer pointing at the removed comp and reads 0 changes. Real AE behaviour is unmeasured here, so I tested it with the layer removed first, as session.test.ts does.
- A non-breaking space before a token in ExtendScript's regex, which Node's \s treats as white space.
- The harness on the sabotages after tie break inverted, since I stopped that slow run; those went through the test files only.
- traps.test.ts and probe-replay.test.ts in the sabotage copy, which lacks probes/ and fails them at baseline. Both pass in the frozen repo.
- The prototype fixes through npm run check. Five single test files pass on them: identity 14, live-edit 6, session 10, lint 26, exporter-identity 9, and the four wrong fuzz seeds replay at 0 wrong. They are evidence that the fixes are small, not reviewed patches.
- The rest of the round trip outside identity: second read, tolerance and exporter fidelity belong to the other readers.
