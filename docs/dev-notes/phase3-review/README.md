# Phase 3 review evidence (branch phase3-wip, 2026-11-03)

This folder holds what the reviews of Phase 3's read side found, copied out of a session scratchpad that a restart would wipe. It is a work in progress: `main` stays at the verified Phase 2 exit (a2e8151), and this branch is not to be merged until Phase 3's exit.

## Where Phase 3 stands

- Built: the exporter (`runtime/src/export/`), `aeb ae ingest` and `aeb merge` (`src/roundtrip/`), the probes p41 to p55 (`probes/`), the contract and its rulings P3-1 to P3-44 (`docs/dev-notes/phase3-contracts.md`), and seven additions Peter approved on 2026-11-03 (section 6 of the contract; the study behind them is `docs/research/rival-study-2026-11.md`).
- Repaired three times: stages A (identity, exporter), B (compare, lint, merge, guards) and C (the harness). Their reports are in `repair-stages/`.
- Gates on the tree as committed here, rerun independently on a frozen copy (2026-11-03): `npm run check` 2,851 tests, 0 failing; two builds identical to each other and to the tree; ease matrix 797 cells; harness gate 67,934 moves, 0 failures; blind flips 65,430, 0 missed; control over 146 real exports, 116 clean, 27 read a change, 3 refused (all known); Phase 2 byte identity held (three motion runs, the UI Card import and six `aeb motion verify` runs identical to the baseline).
- Not right yet. A fresh, blind attack (`attack-2/`) found:
  - three serious defects, in `attack-2/audits.md`: (1) a human edit to a leaf no build wrote is filed under its AE match path, so the merge never finds it and Claude's next value overwrites it with no row (709 of 1,838 such rows in the probe); (2) a Phase 1 regression, since the bundle's `snapshot.json` is now `portableDoc` with font basenames, so `aeb evidence ingest --figma` marks every predicted text layer `FONT_PREDICTION_STALE` and the preview compare masks text as substituted (reproduced 2026-11-03 with `repro/regress-audit__scripts__stale-predictions.ts`); (3) the second read rebuilds with expressions a build dropped, so an untouched project reads `notHeld` rows that block Claude's next pass;
  - medium findings: `heldInAe` ignores `--prefer`; the `boxAutoFitPolicy` exemption is false; the harness folds unwritten-leaf causes into one literal; the document check cannot tell a written static from an unwritten one; the committed sabotage test is weaker than its header; `npm test` now samples at stride 40; a justification change reads a false anchor row; no test holds the edited kitchen's full change list; `guarded.ts` lets a body's `var` overwrite its own `home`;
  - sabotages that pass every test: 76 of 90, by group A identity 10 of 15, B overlay (first half) 14 of 15, C overlay (second half) and second read 13 of 15, D tolerance and inverse 12 of 15, E merge and ingest 15 of 15, F exporter and RIFX 12 of 15. All 90 applied and ran; none broke the runner. They were written blind, so the tests were not fitted to them. List and causes in `attack-2/results.md`.
- Not started: the update stage (`aeb build ae --update`, `aeb update verify`), its goldens, the exit fixture, the final review, and the exit run on real AE from a fresh clone.

## How to resume

1. Stage D repair of the read side: the three serious and the medium findings in `attack-2/audits.md`, every survivor in `attack-2/results.md` (each repaired with a test that fails without the fix, and the general case, not only the one input), and the four additions that land in stage 3 (an answerable `merge.md` with `--resolve`, `expressionError` read by the exporter, `claude:` marker notes, seeded randomness in the motion sandbox).
2. Then a fresh frozen copy, every gate again (the list above), the sabotages rerun with `attack-2/drive.py` against it, and a new blind attack before committing the read side as done.
3. Fold the departures of stages A to C into the contract (`repair-stages/*` name them; a draft was never written because the login expired), and update CLAUDE.md and README.md, which still say Phase 3 is not built.
4. The update stage, with the three additions that land there (display held on for the run plus a report-only stall scan, every text style member on new text layers, and the failure-path and one-Undo probes).

## What is here

- `attack-1/`: the first attack on the read side (2026-11-02), which led to rulings P3-34 to P3-44 and stages A to C.
- `repair-stages/`: what stages A, B and C did, their gates and departures from the contract.
- `attack-2/`: the fresh blind attack. `sabotages.json` (90 edits, each with the bug it models and an input where it differs), `drive.py` (applies each to its own copy and runs the stages; an edit that does not apply is not counted as caught), `summarize.py` (writes `results.md`), `audits.md`, `weakest-spots.md`, and `repro/`, the auditors' reproduction scripts. Those scripts import from the frozen copy's absolute path in the scratchpad, so point them at a checkout before running them.
