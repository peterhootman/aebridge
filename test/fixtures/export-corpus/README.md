# Real exports

Each `.json.gz` holds one export After Effects 26.5 wrote for a build nobody touched, decoded from its saved project: `export`, the gradient
streams of that project by token (`gradients`), and the `snapshot` and `expected` of the build. `handoff/` and `.aeb/` are gitignored, so this is
what a fresh clone has of them (P3-6). `test/roundtrip/make-corpus.ts` writes them, and the bundles it read are named by the files:

- `motion-example-80`, the section 7 example, and `reveal-80`, the per-character reveal, from the last exit of Phase 2;
- `ui-card-80`, the UI Card entrance, for gradients, mattes, precomps and text runs;
- `final-stretch-03`, `final-offgrid-02`, `final-tile-eased-03`, `final-expr-03` and `final-sq-02`, the stretched, off-grid, effect Point, expression
  and squircle rows of the final runs.

They predate `roots`, `comment`, `label`, `filtered` and the mask `attrs`, and they still carry the Materials group: `readExport` reads both forms.

`live-kitchen` is the kitchen fixture (`test/fixtures/ir/build-kitchen.ts`), a document that holds every kind typed-map types and the second item of every list, two of a kind that read the
same, a layer reversed at -100 and at -200, box, stroked and two-run text, every layer style, a gradient fill and stroke, a Set Matte, a time remap static and keyed, a nested comp at 24, a
roving and an Auto Bezier key, a separated Position and markers on a comp and a layer. It was built into `handoff/live-kitchen-03`, run on real AE 26.5, exported untouched, and read 0 human changes
there first. `edited/live-kitchen` is that project after `test/roundtrip/edit-kitchen.ts` ran on real AE through `guarded.ts`: a layer of every kind a human adds (camera, light, null, solid with two
masks and two effects, a shape of several items, text, box text, a precomp at 25), and the edits a harness can only spell on an export (a reversed layer slid and one re-reversed, a matte type, a
Set Matte's layer deleted, a rate moved, a layer precomposed into a comp at 24, stops by a preset, Solid Settings, switches, a comp's settings). `live-section7`, `live-ui-card` and their edited
entries come from `handoff/rt18-section7-01` and `rt18-card-01`, the same scripts as before (`LIVE_SECTION7`, `LIVE_CARD`) run through `guarded.ts` on real AE on 2026-11-02, so every
live entry holds `projectComps` and every member of a run. Each entry holds `records` and, where the run placed a box by its readback, `solved`.

Earlier: `live-section7` and `live-ui-card` were this exporter's own, from the live run of 2026-11-02, with `roots`, `filtered`, comp comments, mask `attrs`, and a comp's `itemId`, on a bundle
whose run recorded the comps' ids, which an entry holds as `records`. `edited/live-section7` and `edited/live-ui-card` are those projects after a scripted edit on real AE
(`LIVE_SECTION7` and `LIVE_CARD` in `test/roundtrip/edit-script.ts`): a rename, a static move, an added shape, a duplicate, a precompose with `moveAllAttributes` true, a copy then a precompose of the
original, a Fill and Stroke swap, an effect off, a text stroke and a note over, before, after and above a token. `test/roundtrip/live-edit.test.ts` runs the same script on the fake and compares by
token, so what the fake models is held to what After Effects did.
