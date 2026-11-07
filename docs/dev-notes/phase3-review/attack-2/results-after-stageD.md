# The fresh sabotages and what caught them

This is the rerun of the 90 sabotages on stage D's committed tree, 53b5622 (2026-11-07), written by summarize.py from drive.py's results. `results.md` beside it is the first run, on 95d4e4c. Since this run, A-home-copy-list and A-reach-one-level are each held by a test by name (`../repair-stages/stageD-gates.md` says why and how each was checked), so the one survivor below that is not the equivalent mutant is caught on the branch's tip.

90 sabotages written blind by six attackers (groups A to F, see sabotages.json), each applied to its own copy of the frozen tree by drive.py. 90 run so far. Control (no edit): SURVIVES tests (gates not run).

Stages: the read-side test files, then all of npm test, then the harness gate and the full blind flips. After the first 21 survivors the two long gates had caught none, so later runs stop after npm test (verdict "SURVIVES tests (gates not run)"); both gates run once on the repaired tree.

| verdict | count |
|---|---|
| CAUGHT npm test | 1 |
| CAUGHT stage1 | 79 |
| NOT RUN | 8 |
| SURVIVES tests (gates not run) | 2 |

## Survivors, by group

### Group A: 1 survive, 12 caught, 2 not applied, 0 not run

- **A-home-copy-list** (src/roundtrip/identity.ts): The 'a holder in the home comp is a copy when one stands outside it' rule then checks every holder (list) instead of the holders in reach (pool). Take a backup comp, out of reach, plus a cut and paste in the home comp, which gives the original a new Layer.id. The holder in the home comp is dropped because the backup's copy stands outside it, and the backup's copy is dropped as out of reach. The or

Caught: A-notwalked-guard (CAUGHT stage1), A-unclaimed-first-of-two (CAUGHT stage1), A-unclaimed-any-kind (CAUGHT stage1), A-unclaimed-marked (CAUGHT stage1), A-fit-threshold (CAUGHT stage1), A-align-unsorted-swap (CAUGHT stage1), A-align-swap-any-name (CAUGHT stage1), A-ids-token-head-only (CAUGHT stage1), A-rank-threshold (CAUGHT stage1), A-nocomp-empty-record (CAUGHT stage1), A-reach-one-level (CAUGHT stage1), A-marker-nodeid-dropped (CAUGHT stage1)

Not applied, since the edit no longer fits the code and so says nothing either way: A-kept-twice (NOT APPLIED (0 matches)), A-ids-note-trim-all (NOT APPLIED (0 matches))

### Group B: 0 survive, 12 caught, 3 not applied, 0 not run


Caught: B-comp-markers-old-rate (CAUGHT stage1), B-workarea-end-snapped (CAUGHT stage1), B-duration-old-rate (CAUGHT stage1), B-own-marker-unanchored (CAUGHT stage1), B-crop-matte-dangles (CAUGHT stage1), B-gone-comp-without-record (CAUGHT stage1), B-nested-gone-kept (CAUGHT stage1), B-fps-strict (CAUGHT stage1), B-figma-name-overwritten (CAUGHT stage1), B-rescale-workarea-end (CAUGHT stage1), B-human-comp-label (CAUGHT stage1), B-default-name-two-digits (CAUGHT stage1)

Not applied, since the edit no longer fits the code and so says nothing either way: B-stays-one-below (NOT APPLIED (0 matches)), B-slide-keeps-unbaked (NOT APPLIED (2 matches)), B-distance-key-count (NOT APPLIED (0 matches))

### Group C: 1 survive, 12 caught, 2 not applied, 0 not run

- **C-comment-crlf-false-row** (src/roundtrip/overlay.ts): sameComment stops folding CRLF, so a layer comment that comes back with Windows line breaks reads as changed. That is a false '/ae/comment' identity row on every such layer, and the document rewrites the comment.

Caught: C-expr-off-nudge-loses-expression (CAUGHT stage1), C-parked-remap-hold-ignored (CAUGHT stage1), C-rate-rescale-keeps-unbaked (CAUGHT stage1), C-keyed-gradient-not-compared (CAUGHT stage1), C-text-expression-lost-beside-unheld (CAUGHT stage1), C-human-reversed-layer-stretch-dropped (CAUGHT stage1), C-extra-path-one-group-short (CAUGHT stage1), C-secondread-asks-human-comp (CAUGHT stage1), C-ingest-drops-lint-warns (CAUGHT stage1), C-human-solid-size-swapped (CAUGHT stage1), C-mask-lock-keeps-derived (CAUGHT stage1), C-human-text-keys-in-seconds (CAUGHT stage1)

Not applied, since the edit no longer fits the code and so says nothing either way: C-human-text-anchor-from-last-key (NOT APPLIED (0 matches)), C-human-shape-key-eases-dropped (NOT APPLIED (0 matches))

### Group D: 0 survive, 15 caught, 0 not applied, 0 not run


Caught: D-rate-tick-float32 (CAUGHT stage1), D-whole-frames-round (CAUGHT stage1), D-lengthshare-one-segment (CAUGHT stage1), D-path-appended-vertex (CAUGHT stage1), D-text-last-char (CAUGHT stage1), D-derived-speed-floor (CAUGHT stage1), D-slack-unit-inverted (CAUGHT stage1), D-reversed-early-floor (CAUGHT stage1), D-handles-hold-dropped (CAUGHT stage1), D-remap-handles-nested-rate (CAUGHT stage1), D-hold-flag-dropped (CAUGHT stage1), D-reversed-multid-magnitude (CAUGHT stage1), D-reversed-color-signed (CAUGHT stage1), D-box-pos-one-axis (CAUGHT stage1), D-toframes-tight (CAUGHT stage1)

### Group E: 0 survive, 14 caught, 1 not applied, 0 not run


Caught: E-align-spare-zero (CAUGHT stage1), E-baked-ancestor-not-atom (CAUGHT stage1), E-raw-effect-path-index (CAUGHT stage1), E-separated-guard-one-way (CAUGHT stage1), E-markers-added-twice (CAUGHT stage1), E-carried-speed-inverted (CAUGHT stage1), E-unparent-no-op (CAUGHT stage1), E-cli-next-unprepared (CAUGHT stage1), E-cli-removed-from-ancestor (CAUGHT stage1), E-cli-md-for-a-human (CAUGHT stage1), E-ingest-summary-swap (CAUGHT stage1), E-ingest-run-any-build (CAUGHT stage1), E-pages-lf-only (CAUGHT stage1), E-lint-merged-strict (CAUGHT stage1)

Not applied, since the edit no longer fits the code and so says nothing either way: E-comp-fields-no-fps (NOT APPLIED (0 matches))

### Group F: 0 survive, 15 caught, 0 not applied, 0 not run


Caught: F-run-merge-reverse-key (CAUGHT stage1), F-caps-small-swapped (CAUGHT stage1), F-workarea-end-is-duration (CAUGHT stage1), F-justify-list-one-short (CAUGHT stage1), F-run-scan-limit-drift (CAUGHT stage1), F-style-off-reads-gone (CAUGHT npm test), F-sameattr-first-element (CAUGHT stage1), F-characterrange-gate-24-4 (CAUGHT stage1), F-silhouette-spelling-fix (CAUGHT stage1), F-final-cr-guard-newline (CAUGHT stage1), F-spatial-continuous-from-temporal (CAUGHT stage1), F-rifx-comp-is-layer-name (CAUGHT stage1), F-rifx-alpha-size-vs-color (CAUGHT stage1), F-rifx-stream-scan-past-siblings (CAUGHT stage1), F-rifx-truncation-ignores-header (CAUGHT stage1)
