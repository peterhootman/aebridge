# Phase 0 integration notes

## Changes made to other modules' code

- src/build/build.ts (build module): findRuntimeDir now auto-selects only a runtime folder that holds every
  LIB_ORDER file (aeb-runtime.jsx plus lib/es3-shim.jsx, lib/aeb-stringify.jsx, lib/aeb-evidence.jsx). Before,
  the bundled CLI (dist/aeb.cjs) picked dist/runtime/, which scripts/build-dist.mjs fills without lib/, and
  `aeb build ae` failed with three RUNTIME_MISSING errors. It now falls through to the repo's runtime/dist; a
  partial folder is still returned when no complete one exists, so the error items keep naming the missing
  files. An explicit runtimeDir is unchanged. Contract of section 4 untouched.
- src/build/build.test.ts: added one test for that selection (AEB_RUNTIME_DIR partial vs complete).

## Phase 0 live run (AE 26.5x89, macOS), 2026-10-28

- `AEB_DEV=1 node bin/aeb.js build ae test/fixtures/ir/phase0.aeir.json -o handoff/phase0-01`: ok, 1 info
  (PLAN_SKIPPED), build 01M61ZCR7TG9P2Z60B432XE0M5.
- `node scripts/es3-gate.mjs handoff/phase0-01`: 10 files, 0 problems.
- test/fake-ae runJsx on the bundle: 3 built, 0 failed, no violations, export equals expected.export.json
  (0 diffs at 26.5x89; at 24.0x46 the only diff is app.version).
- `AEB_DEV=1 node bin/aeb.js ae run handoff/phase0-01`: exit 0 after 736 ms, one launch, no modal reported.
- run.json (folder channel, EVIDENCE/run-01.aep): 3 layers built, 0 failed, 0 skipped, 0 substituted fonts,
  build 331 ms inside AE (BG 7 ms, Card 7 ms, Hello bridge 51 ms), Helvetica found, write preference off,
  warnings: FONT_SYNC_FROZEN only.
- `aeb evidence ingest handoff/phase0-01`: no errors, 0 warnings, 2 info; "degraded" only because the
  Phase 1 frame compare (src/render) did not run.
- Frames EVIDENCE/frame-0.png and frame-59.png (400x300, 8 bpc): BG 240,240,240; frame 0 has no card
  (opacity key 0); frame 59 card fill 255,0,0 from x 100..300, y 90..210 with a 2 px blue stroke centred on the
  edge (x 99 and 100 blue, 101 blended); white text ink bbox x 123..309, y 135..167 (baseline position 120,160).
