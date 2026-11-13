# Phase 3 update stage: the plan

Started 2026-11-13 on the Mac Studio, at 1ef7320 on `phase3-wip`. This is stage 4 and 5 of `phase3-contracts.md` section 6, laid out in pieces, each landing test first and on its own commit. The contract's rulings win over this file; a piece that departs from one writes a ruling. Read with `docs/ARCHITECTURE.md` 11.4 and the contract's P3-2, P3-3, P3-11 to P3-16, P3-26 to P3-28, P3-52, P3-73 and the paragraph "What the update stage takes from p49 to p55".

## The flow it finishes (contract section 3)

```
aeb merge --ae work/x.ae.aeir.json --next v2.aeir.json -o work/x.merged.aeir.json
aeb build ae work/x.merged.aeir.json --update handoff/x-01 -o handoff/x-02
aeb ae run handoff/x-02
aeb update verify handoff/x-02 --before handoff/x-01/EVIDENCE/export-01.aep
```

## Where the values come from

An op carries AE's own units (P3-12): times in comp seconds, AE speeds, values as AE reads them, and the live path from `merge.changed[pointer].path` (P3-9). The build already turns a document into exactly that: `expectedExport(toBuildDoc(compileAe(doc)))` is what AE reads back after a build, held on real exports to 12,718 static leaves with 0 differing and by the stage D control on 146 exports. So `updatePlan` builds the merged document's expected export once and takes each op's value from the leaf at the merged document's own match path for that pointer, and addresses it by the live path. No second converter to AE units is written, and the gate's `claude` tier holds the result to the same expected export.

## What an op addresses

The `Layer.id` read in export A (P3-28), from `merged.meta.source.ids`, and the comp's `CompItem.id` (P3-12's comp field). Never the token: a token held twice names no one layer. The token rides along for the report and for `UPDATE_TARGET_MISSING`'s message. A new layer's parent, matte and `after` resolve through the same map, or through the ids the run itself mints for layers it adds.

## The op set (P3-15), replacing the stale `UpdateOp` in `src/ir/types.ts`

| Op | From | Notes |
|---|---|---|
| `setStatic` | `result: 'next'`, static on both sides | value as the expected export holds it |
| `setKeys` | `result: 'next'` or `'perKey'`, keyed | the whole track, every ease restated (p42: any write at a new time rewrites the neighbours), one-sided LINEAR re-typed after the ease; `KEYS_REPLACED` or `KEYS_MERGED` |
| `clearKeys` | next static, AE keyed and the merge gave next | followed by `setValue` (p42: a clear leaves the last removed key's value) |
| `setPath` | a shape or mask path, static or keyed | keyed paths can rewrite the key before on 0, 1 and 2 vertices (p51): refuse before the first write where the vertex count changes |
| `setText` | a text document | only the members next changed against what AE holds (P3-52, P3-73), `autoLeading` with `leading`, a box resize moves the anchor itself (P3-27) |
| `addLayer` | `changed[layerId]` with `comp` and `after` | `AEB.buildLayer`, then `moveBefore` or `moveAfter`; every text style member written on a new text layer (rival study 2) |
| `disableLayer`, `relabel` | `removedLayers` | never removed (P3-14) |
| `marker` | a marker next changed | read, change, write one `MarkerValue` (P3-27) |
| `setParent` | `/parent` with `result: 'next'` | `setParentWithJump` |
| `setTiming` | `/startTime`, `/stretch`, `/inPoint`, `/outPoint` | unlock around it where the ancestor locked (P3-26) |
| `setBuildId` | always, last | every comp's `aeb` marker, read and rewritten (P3-13, P3-27) |

`UPDATE_NO_OP` rows come from the merge and pass into the report unchanged. A change both sides made alike owes nothing (P3-53). Before any op: a value past a nested comp's duration on Time Remap refuses (p50), and a document with no `merge` block refuses with `MERGE_REQUIRED` (P3-11). `HUMAN_KEYS_KEPT` and `KEYED_NOT_UPDATED` are the merge's rows and stay there. `EXPRESSION_OVERRIDES_KEYS` is the plan's, on a rewritten track that carries an expression in AE.

## The run in After Effects (P3-13, P3-27, P3-75), in order

1. Refuse before the first write: an unsaved project (`UPDATE_PROJECT_DIRTY`, which means save, not edit), a marker naming another build (`BUILD_ID_MISMATCH`), an op that does not resolve (`UPDATE_TARGET_MISSING`), a touched track that no longer matches what export A read (`UPDATE_STALE`), a layer a human locked (`UPDATE_LAYER_LOCKED`).
2. Save a copy, `EVIDENCE/before-<nn>.aep`, then save back to the original path, since a save moves `app.project.file`.
3. Run every op inside one undo group named for the update, its first write a sentinel folder (P3-75).
4. On any failure: end the group, Undo once, and check the sentinel is gone; where it is still there, close without saving and reopen, which raises no modal on a project with missing footage or fonts (p58). Then `run.json` through the folder channel, in a group of its own. A failure disables nothing.
5. On success write the new buildId into every comp's `aeb` marker, write `run.json` through the folder channel and save, all inside the update's group, so the animator's one Undo takes the whole update back (p59).

The display is held awake for the length of the run with a `caffeinate` bound to the launch lock, with a warning on battery and on a closed lid, never a refusal (rival study 1). The window scan that names a modal is report only, and its layer numbers stay unconfirmed until a probe records 26.5's own modals.

## Probes first, on real After Effects 26.5, unattended through `aeb probe run`

- **p58 reopen**: p44's close-without-saving and reopen on a project with one missing PNG and one uninstalled font, under `beginSuppressDialogs`: does `open()` raise a modal, and does the script keep running.
- **p59 one Undo**: inside `app.beginUndoGroup`, add a sentinel folder, write a static, a key list and a text document, end the group, `executeCommand(16)`, and read whether the sentinel and every write are gone; then whether the group survives P3-27's save to a copy and back.

Both rest under steps 3 to 5 above. They ran on 2026-11-13 (`probes/ae-26.5-macos/REPORT.md` section 24), and P3-75 rules on them: one Undo takes back the whole update, and the reopen raised no modal.

## Pieces, in order

1. **Ops and `updatePlan` in Node**: the op types above in `src/ir/types.ts` and the schema, and `src/build/update.ts` for `setStatic`, `setKeys` and `clearKeys` from `merge.changed`, values from the expected export, addressed by `Layer.id`. Tests on merge-rules fixtures and on a corpus entry merged against a next.
2. **The rest of the ops in Node**: `setPath`, `setText`, `addLayer`, `disableLayer`, `relabel`, `marker`, `setParent`, `setTiming`, the refusals that need no AE, and the drift check on `doc.plan`.
3. **`buildAe`'s update path**: the bundle of 11.4 with P3-3's snapshot (`doc` merged, `ancestor` next after compile and plan, `ids` carried forward), `expected.export.json` of the ancestor, ops split across chunks (P3-12), `REPORT.md` printing the plan before any `.jsx`, the CLI flag no longer `NOT_BUILT`.
4. **Probes p58 and p59** on real AE.
5. **Runtime update mode** (ES3): the run above, `AEB.writeNative` sharing the 6.5 order, `removeStrayLayers` scoped to what the run created (P3-14), and the fake learning each op with a trap row per probe.
6. **Launch**: `caffeinate` bound to the lock, battery and lid warnings, the report-only window scan.
7. **`aeb update verify`**: the four tiers of contract section 4, failing when nothing was compared, and the edit manifest.
8. **Goldens on the fake**: static to keyed, keyed to re-keyed, human keys kept, per-key merged, moved-key conflict, and the two-round golden (every key of update 1 comes back `owner: 'motion'`, and ingest resolves snapshot 2 from the export's buildId).
9. **The exit fixture and harness**: scripted human edits on real AE (moved keyframe, renamed layer, added layer, precomposed group, applied gradient preset), each leaving `EVIDENCE/edit-<nn>.aep`, a no-op edit failing the run (P3-22); the gate's own mutation.
10. **Review and exit**: a blind attack on the read side and the update together, then the exit run on real AE from a fresh clone, then the wiring step into `docs/ARCHITECTURE.md`.

## Status

- **Piece 1, 2026-11-13**: `UpdateOp` holds `setStatic`, `setKeys`, `clearKeys` and `setBuildId`, each later op joining it in its own piece. `updatePlan(base, merged, { expected, newBuildId, exportA })` in `src/build/update.ts`, tested in `test/roundtrip/update-plan.test.ts` on a real export through the ingest and the merge. Two choices a later ruling should fold in. First, the plan takes the merged document's expected export as an input rather than building it, so `update.ts` and `build.ts` import nothing of each other, and `buildAe`'s update path (piece 3) hands it the export its own build makes. Second, an op's `target.comp` is optional: the corpus's exports predate the exporter sending `CompItem.id`, and a `Layer.id` alone names one layer in the project. The plan reads export A for each op's `was` and nothing else, so it still decides nothing from the ae document (11.4). `matchPath` moved from `src/roundtrip/merge.ts` to `src/ae/typed-map.ts` unchanged, and the merge mutant that breaks it patches it there. A plan that meets what no piece plans yet (a path, a text document, a layer field, a new or removed layer) refuses whole with `UPDATE_UNSUPPORTED`; a comp setting never reaches it, since the merge gives every one to AE with `UPDATE_NO_OP`.
- **Piece 2, 2026-11-13**: the rest of P3-15's ops: `setText`, `setTiming`, `setParent`, `relabel`, `disableLayer`, `marker`, `compMarker` and `addLayer`, with the refusals that need no After Effects (`UPDATE_REMAP_OUT_OF_RANGE` for p50, `UPDATE_PATH_KEY_REWRITTEN` for p51). Choices a later ruling should fold in:
  - `setPath` folded into `setStatic` and `setKeys`: a path's value says what it is (`{ closed, v, i, o }`, the leaf typed Shape), and the run builds a `Shape` from it. The p51 refusal stands on any keyed path where a key of 0, 1 or 2 vertices follows a key of another count, which next alone never holds (lint) and a per-key merge with the human's keys can.
  - Markers go by difference, since a conflict's marker (P3-18) and a removal's have no entry of their own: every marker the merged build holds that export A does not, `aeb` aside, is added; nothing is taken away. Time and duration compare within half a frame, since an export writes 14 decimals (an exact compare added two markers on the kitchen untouched, which the corpus control now holds). `compMarker` is the comp's own op, beside P3-15's `marker`.
  - `setText` writes the members `textDiff` finds between export A's document and the merged build's, the overlay's own compare, less those a `notHeld` row keeps for the human unless next won a conflict over them. It carries the layer's `place`, for the run to solve the anchor as a build does, unless the human moved the anchor.
  - `setTiming` writes what the merge gave next in the layer's own time: AE moves in and out with the start, so a slide is the start alone, and an out point next left in place is a field of its own.
  - A value next takes back to AE's default, which a build leaves out, is written as the matchName table's default (p53's for a style), as the overlay holds an absent leaf to it (P3-29).
  - `addLayer` carries the build's layer, the paths it names and the Layer.ids of what it names; new layers come first, top of each comp down, so `after` names one that stands.
  - Tests: `test/roundtrip/update-plan.test.ts`, 26 cases, among them the plan's own control (every corpus entry untouched on both sides plans `setBuildId` alone) and three sweeps of every entry with next changing opacity, label or text on every layer.
  - Open, for Peter: a conflict's or a removal's marker from an earlier round is never taken away, so a conflict answered in round 2 keeps round 1's marker; and a marker next moved reads as one removed and one added (the merge's rule), so After Effects holds both after the update.
- **Piece 3, 2026-11-13**: `aeb build ae --update` writes the update bundle (`buildUpdate` in `src/build/build.ts`, the CLI's finding of its inputs in `src/cli/build.ts`). Choices a later ruling should fold in:
  - The update needs what the merge read, and nothing on disk said which files those were. The ingest now records `meta.source.exportSha256`, the sha256 of `JSON.stringify` of the export it read, and `aeb merge` records `merge.nextSha256`, the same of next as read, before its compile and plan. The CLI finds next where the merge named it, beside the merged document, and export A by its hash among the `.export.json` and `export-<nn>.json` files beside the merged document and in the base bundle's `EVIDENCE/`, then the saved `export-<nn>.aep` there, decoded. `buildAe` checks both hashes again and refuses with `UPDATE_INPUT_CHANGED` where either moved, since round 2 would otherwise read Claude's values as the human's with no row, and with `UPDATE_INPUT_MISSING` where one is gone. A merged document made before the hashes existed refuses: ingest and merge again.
  - Two builds: the ancestor is next through the compile and plan a fresh build gives it, with a fresh build's refusals (lint, value ranges, keys), and its expected export is the bundle's `expected.export.json` (P3-3); the merged document goes through the same compile and plan, keeps the human's layers as the second read builds them, drops the raw `extra` trees on Claude's layers, and every op takes its value from it. Lint errors on the merged document are `UPDATE_LINT` warns, since the update writes only next's values, which the merge linted. Where the merge read no next, the ancestor is the base build's (P3-2).
  - Ops go in chunks of their own (`chunkOps`): chunk 00 is the merged build's header and the ops that fit, and `{ ops: [...] }` chunks follow in order, an op never split, so a large update never refuses where a fresh build would not (P3-12). The entry is `<name>-update.jsx`; the exporter config names the new build; REPORT.md lists every op before anything runs; the snapshot's `doc` is the merged document, `ancestor` next, and `ids` what export A read, carried forward (P3-28). Manifest options: no rollback by delete (P3-14), stop on the first error.
  - `buildAe`'s asset reading, runtime copy and ES3 gate moved into helpers both paths share, the fresh path unchanged (its tests and the byte-identical rebuild hold it).
  - The runtime a bundle carries still refuses mode `update` before its first write, so REPORT.md, README-RUN.txt and the CLI say NOT RUNNABLE YET until piece 5 removes `UPDATE_RUNTIME_PENDING`.
  - Tests: `test/roundtrip/update-build.test.ts` (5, on the fake) and `src/cli/build-update.test.ts` (2, through the CLI: ingest, merge, update, and the refusals).
- **Piece 4, 2026-11-13**: p59 and p58 ran on After Effects 26.5 (`probes/ae-26.5-macos/REPORT.md` section 24), and P3-75 amends P3-13 on them. Steps 3 to 5 above now say what the runtime does. What piece 5 takes from them:
  - One Undo took back 20 writes of every kind P3-15 makes, 26 changed fields to 0 and three added layers gone, through P3-27's saves before and inside the group, Deselect All and a layer style's menu command, `applyPreset` (the stops read back through `readGradients`) and a group opened inside it, as the builder's `app.beginUndoGroup('aebridge ' + comp)` in `45-layer.jsx` would be. A write that throws, caught, then `endUndoGroup` and one Undo, took back everything before it.
  - The sentinel goes first: an empty group is no undo step, and the Undo after one took back a write made outside it. A held reference to the sentinel throws `Object is invalid` once it is gone.
  - Written after the update's group with no group of its own, `saveChannel` cost ten Undo steps, and the animator's first Undo brought its five folders back; inside the group, nothing came back.
  - The reopen of a project with a missing footage file and two missing fonts raised no modal under `beginSuppressDialogs` (106 ms, dirty false), and the rollback took every write back. A text written on a layer whose font is missing keeps the font, so `setText` needs nothing for it.
  - A footage file deleted under an open project raised "A file could not be found ( 3 :: 88 )" as a modal outside any script: the fixture maker's PNG, which the probe runner deleted with its staging folder while the maker's project was still open. The maker now closes its project first. Piece 6's window scan should know this dialog; its window name was not read.
  - The fixture is committed as `probes/ae-26.5-macos/data/p58_missing.aep`, so `aeb probe run p58_reopen` runs alone on a new version; `aeb probe run make_p58_fixture` then `node probes/ae-26.5-macos/make-p58-fixture.mjs` makes it again. p58, p59 and the maker stop before `PROBE.begin`, touching nothing, where the open project holds unsaved items.
  - The first launch met a locked Mac and refused with `LAUNCH_NO_ANSWER`; with the display lit by `caffeinate -u`, still locked, After Effects answered at once, which is piece 6's case.

