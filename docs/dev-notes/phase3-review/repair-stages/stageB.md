## live (tail)
 node bin/aeb.js ae run, under caffeinate, on AC, no modal, write preference off. AE is left idle on saved handoff/rt17-card-01/rt17-card.aep, no osascript alive.

Untouched:
- rt17-section7-01: 0 human changes, 345 leaves, 171 keys, 23 layers; aeb motion verify ok.
- rt17-card-01: 0 human changes, 900 leaves, 202 keys, 65 layers, including the real two-run text, whose runs send leading 16 and autoLeading false as modelled.

Rate, on rt17-rate-01, Home moved by script:
- 24: one row, fig:12:1/fps, notHeld none.
- 29.97: the same.
- Back to 30: 0 rows.

Scratch edits, by token, no runtime code. Every ingest exit 0, no INGEST_LINT, no error:
- Faux Bold and Horizontal Scale on part of a text: HUMAN_NOT_TYPED fig:12:31 /doc, naming both.
- 3D switch: fig:12:40 flags/threeDLayer.
- Quality Draft: fig:12:36 flags/quality.
- Comp Motion Blur: settings/motionBlur on 4 comps, not 1. The nested comps read true too, likely AE's Switches Affect Nested Comps, which is unmeasured. Only Home was set.
- Marker chapter: /markers plus an ADBE Marker row.
- Camera, light: HUMAN_LAYER_ADDED each, info HUMAN_NOT_TYPED, a null stands in, blend NORMAL.
- Keyed path of unequal counts: a typed row. setValueAtKey with 11 vertices read back [11, 11], so a key rewrote its neighbour. A second pass set 5 vertices at a new time and read [11, 5, 11].
- Path of one vertex: typed row.
- Nested comp shortened under a remap: Spinner comp /durationFrames and /workArea only. The export reads the remap clamped (2, 0.5) and the document keeps the ancestor's keys.
- Two Gaussian Blurs on an added solid: layer added, no row beyond it.
- Time-Reverse on an added text with keys: stretch -100, start 2, in 1.99967, out -0.00033, keys in comp order. The script's return value is not surfaced, so whether the menu command or the fallback stretch write did it was not read; start at 2 points to the command.
- rotoBezier: /masks/0/attrs, and also /masks/0/path, since on this built mask AE moved the path, where p49 read vertices and tangents staying as written.
- Edit Clear (21) on the style: HUMAN_ITEM_REMOVED, /styles/innerShadow.
- Layer Styles Remove All (3744), on its own bundle rt17-cardb-01 since the fixture has one style: the same row.

A merge with no next on the section 7 document exited ok with 14 changed, and aeb validate reads it ok.

Cost of the per-run read, a scratch copy of the exporter's split, all 25 members: longest text, 29 chars, 4 runs: 21 ranges, 7 ms. A 500 char text of 41 runs: 279 ranges, 85 ms.

Not run live: an expression switched off, a moved boxTextPos, and a box text at all.

## tests
In order, each read from its log under /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/stageb:

1. npm run build: exit 0.
2. npm run check, in the background: exit 0. 2,799 tests, 2,798 pass, 0 fail, 1 skipped. Lint 0 errors, 2 warnings. es3-gate 38 files, 0 problems.
3. Second build: exit 0, identical outputs. The gate's own hash skipped dist/runtime/lib and runtime/dist/lib (6 files), so I reran with every file: 33 files identical.
4. npm run typecheck:extract: exit 0.
5. build-ease-matrix.ts --check: exit 0, 797 cells.
6. build-motion-example.ts --check: exit 0, current.
7. control-handoff over handoff, through the CLI: 136 exports, 111 clean, 22 read a change, 3 refused.

Refused:
- lc-remap-03/export-01: BUILD_ID_MISMATCH.
- m100-02/export-01, m40-02/export-01: EVIDENCE_JSON_INVALID, older than timing.startedAt.

Read a change:
- Scripted edits: last-xa-01 and -02 export-02; last-xb-01 and -02 export-02, -03, -04; last-xc-01 export-01; motion-example-01 export-01; rt-read-01 export-02, -03; rt15-card-01 export-02; rt15-section7-02 export-01.
- This stage's edits: rt17-card-01 export-02; rt17-cardb-01 export-02; rt17-rate-01 export-02, -03; rt17-section7-01 export-02, -03.
- Not-held rows from the older build: ease-matrix-30 export-01 (4), played-stretch-01 export-01 (14), both on tracks no human touched.

The older 38 rows and 18 not held match stage A's counts.

Byte identity through identity.sh, exit 0: example, reveal and UI Card entrance IR identical, UI Card import 0 lines beyond clock and font path, printed lines identical on all, matrix 797 cells. aeb motion verify printed lines identical on motion-example-80, ease-matrix-80, reveal-80, ui-card-80, last-xc-02, final-expr-03.

Tests against the frozen pre-stage copy: 27 of the 29 in reads.test.ts failed before. The other two: the p53 table, which is data; and p50 Enable Time Remapping, which is no behaviour change. I added atDefault assertions to the secondread [6] test after it passed before, and that revised test was not rerun on the frozen copy; atDefault's undefined before is from reading the old code. The tests added to ae-ingest, merge, lint, tolerance and traps were not run on the frozen copy.

Goldens: 9 call logs moved by accepting after reading every delta. Each is one character of export length and its crc, from the fake's comp label moving to 15.

## departures
- The rate tick is RATE_TICK, 1/23976 s, whatever the rate. P3-37 says 1/1024 of a frame, which fits 24, 25 and 30 and not 29.97, where p54's 2.07e-5 s is half of 1/23976 (p33 reads 800 ticks a frame there).
- A comp label is held to the literal 15 where the IR holds none, from p49 and 40 of 40 corpus comps. A machine with other Label Defaults reads /label on every comp, untouched. It is a row and no refusal, and docs/report-codes.md says so.
- Shadow Only is an effect param, ADBE Drop Shadow-0006, with default 0 in matchnames.json, and no style leaf. So it is not in the 97-leaf table: the table equals p53 exactly. A test holds it through the matchnames default.
- Exporter change after stage A: an expression that is off now goes out on its leaf as expressionOff, with its text, and no longer counts in filtered. RawProperty gains the field. Old exports read as they did.
- Comp gains extra?: PropertyGroup[] in the schema, since a comp had nowhere to hold a setting. Attribute values in extra are Custom leaves under a group named AEB Attributes.
- Solid Settings mint a footage of the layer's own, derivedId('footage', layer.id), and do not edit the shared entry: another layer on the same footage may not have read changed.
- A box with autoFit HEIGHT compares width only, unasked. lc-remap-03 built [139, 45] and reads [139, 30.8351402282715], which reads as a false box row on any untouched bundle.
- reading.runs is on only where the export holds projectComps. On an older export an absent run member means not read, so run members are not compared and a flag's absence is not held against the IR's time remap.
- On a source.kind 'ae' document the whole of checkRemapEnd skips, PRECOMP_RUNS_OUT included, not only the range.
- AEB.TOKEN_RE in the builder is tightened to TOKEN_HEAD, which moves the runtime in every new bundle. The contract's 'consider' left that to me: a human's damaged token read as a token at the update otherwise.
- The -o guard also covers aeb merge. buildFolderOf reads a bundle as a folder with manifest.json and aeb-export.jsx.
- pageOf tries every trim at both ends, not trimStart and trimEnd alone: an indented trailer leaves white space inside the body, which those two do not reach.
- AE_FILTERED adds a camera's and a light's options to P3-39's sense of what is not read.

## open_issues
- AE switched three nested comps' Motion Blur on when only Home was set, so one edit reads 4 rows. Unmeasured beyond this run. AE's Switches Affect Nested Comps preference is my likely reading, not a measurement. REPORT.md is not updated.
- setValueAtKey with another vertex count rewrote the other key on a 12-vertex track, [12, 12] to [11, 11]. p51's row names only 0, 1 and 2 vertices and a key's own time. The update stage's setPath must read this.
- rotoBezier on a built mask moved its path, where p49 read vertices and tangents staying as written on the probe's mask. An update that writes it would change the path.
- Open from P3-37: a key's value moved at stretch 50 on a rate change, cause unread. The fake does not model it, and neither fixture has a keyed layer at stretch 50, so it stayed unexercised.
- No fixture holds box text, so boxTextPos and the autoFit rule rest on lc-remap-03's export, whose bundle refuses as BUILD_ID_MISMATCH, and on tolerance tests.
- The human layers' own flags are not kept apart from their props: a 3D switch on a human solid has no row of its own, and it stays in AE. The layer is one HUMAN_LAYER_ADDED.
- After a box resize that keeps the top left, the second read rows /doc, truthfully, since the IR holds no box position. A resize that fits a stale `place` was not walked on real AE.
- The contract and CLAUDE.md are untouched. P3-37's '1/1024 of a frame' and p46's boxTextPos sentence stand as written.

## for_stage_c
- mutate.ts changed in two places. The 'source' move is pointer /footage, typed, on a solid or adjustment. opts.second now reads doc.meta.source.notHeld, as `${kind}: ${pointer}`, since a row the overlay gave no longer says 'second read'.
- mutation.test.ts has NOT_HELD, 32 exact strings from a full run, and the title 'the second read leaves what the IR truly cannot hold'. It samples every 7th move, so the list is a superset of what the test sees. Rerun with secondEvery 1 if a move is added.
- The harness moves none of what stage B compares: flags, settings, comp label, marker and mask attributes, document and run members, boxTextPos, expressionOff. Blind flips must. Corpus entries hold no projectComps, so reading.runs is off on them: a run-member flip needs a new entry. handoff/rt17-section7-01 and rt17-card-01 export-01 are real untouched exports from this exporter, and export-02 are the edited ones.
- Literal exempt list for blind flips: flags.collapse on shape and text; ae.composedLineCount, baselineLocs, pointText, fontObject, justification, fontCapsOption, boxVerticalAlignment, boxAutoFitPolicy; superscript, subscript, allCaps and smallCaps, which follow fontBaselineOption and fontCapsOption; identity.layerId, itemId, projectComps.
- flags.timeRemapEnabled is compared after the walk against the document's time remap, so a real footage remap reads two rows, the leaf and the flag. A flip of the flag alone reads one.
- Row pointers for attributes are not IR pointers: flags/<name>, settings/<name>, markers/attributes, ADBE Marker, /masks/n/attrs. The path is [] for flags, settings and comp markers. typed-map gives none of these, so expected pointers must be literals.
- extra can now hold a group mn 'AEB Attributes' with Custom leaves, and comp.extra exists. The update stage and 92-extra must not address either as a property.
- reads.test.ts holds shaped exports for what the fake does not model: paths of 1 vertex and unequal counts, Edit Clear and Remove All are not in the fake. executeCommand 21 and 3744 read _unmodeled there.
- Ground truth for a rate move: the fake holds rate-keeps-seconds and remap-read-clamps, tagged. Key ticks are snapped only at a rate change, not at key write, so 'read per stretch' noise literals still need real exports.
- The second read takes opts.builtAt, built from the first expected, so a move that runs the second read by another route must pass it, or a reversed layer at a raised rate reads false rows.

