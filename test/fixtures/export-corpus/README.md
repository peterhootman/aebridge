# Real exports

Each `.json.gz` holds one export After Effects 26.5 wrote for a build nobody touched, decoded from its saved project: `export`, the gradient
streams of that project by token (`gradients`), and the `snapshot` and `expected` of the build. `handoff/` and `.aeb/` are gitignored, so this is
what a fresh clone has of them (P3-6). `test/roundtrip/make-corpus.ts` writes them, and the bundles it read are named by the files:

- `motion-example-80`, the section 7 example, and `reveal-80`, the per-character reveal, from the last exit of Phase 2;
- `ui-card-80`, the UI Card entrance, for gradients, mattes, precomps and text runs;
- `final-stretch-03`, `final-offgrid-02`, `final-tile-eased-03`, `final-expr-03` and `final-sq-02`, the stretched, off-grid, effect Point, expression
  and squircle rows of the final runs.

They predate `roots`, `comment`, `label`, `filtered` and the mask `attrs`, and they still carry the Materials group: `readExport` reads both forms.

`live-section7` and `live-ui-card` are this exporter's own, from the live run of 2026-11-02, with `roots`, `filtered`, comp comments and mask `attrs`.
`edited/live-section7` is the project after a scripted edit on real AE (a rename, a static move, an added shape, a duplicate and a precompose with
`moveAllAttributes` true, `test/roundtrip/edit-script.ts`), so what the fake models is held to what After Effects did.
