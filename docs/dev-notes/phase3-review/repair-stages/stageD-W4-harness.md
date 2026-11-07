# Stage D, writer W4-harness: group D, the loosen family, the unwritten-leaf causes, the edited kitchen and guarded

Commit `7304679caa91e46a25b790b3d437a44bd0a5cc6e` on `phase3-wip`, local, not pushed, on top of W3-overlay's c0cda28. Only test files and one new probe script changed. No product file changed. harness-gate.ts and blind-full.ts were not run. My own single-process runs went no lower than stride 2 (`count.ts`, `causes.ts` beside this file).

## Gates

- `npm run check` (after the last change, log `check2.txt`):
  - typecheck clean
  - lint 0 errors, and the 2 warnings that stood before (`'t' is defined but never used`)
  - es3-gate 38 files, 0 problems
  - docs:commands passed
  - tests 3005: 3004 pass, 0 fail, 1 skipped, 114 s
- `npm run build` twice: dist/, runtime/dist/ and src/figma/extract.plugin.js are byte-identical between the two builds (`sha3.txt`, `sha4.txt`, 33 files), and identical to the committed tree. dist/aeb.cjs is sha256 4e41dbc39b183a33d34098559a24c99e6f579679b060af97c811f252fbccea5c, as W3 left it.
- The commit holds no node_modules link, nothing under handoff/, .aeb/ or work/, and no em dash (message and diff checked).
- mutation.test.ts now runs 9,175 moves at stride 40 (was 7,205), 16 s alone.
- On the committed tree, stride 4 (25,520 moves) and stride 2 (44,165 moves, `stride2.txt`, `causes2.txt`) each read 0 wrong, 0 lost, 0 invalid, 0 false rows and 0 unrecorded. Every second-read cause is known, and every NOT_HELD cause reads. Stride 1 is the coordinator's.

## After Effects: one probe, which AE never ran

- `node bin/aeb.js probe run p56` started at 01:39 to answer the motionBlur question (below). AE was not running. osascript launched it, and AE has sat at about 0.1% CPU and 280 MB since then.
- Its licensing log (`~/Library/Logs/NGL/NGLClient_AfterEffects126.5.log`) stops at 01:39:14 after `GetLatestNglProfile Status: Unhandled Error` and `Initial profile failure`. So AE is most likely held at a startup licensing or sign-in screen and never took the script.
- I did not retry it, touched nothing on screen, and killed nothing. I waited for osascript to end by itself under its `with timeout of 3600 seconds`. It did, at 02:39:10, and `aeb probe run` exited 1 with:
  - `LAUNCH_TIMEOUT`: AE did not answer in 3,610,678 ms
  - `PROBE_FAILED`: staging kept
  - (both in `.aeb/probe/report.md`)
- **The launch lock is kept, by design:** `~/.aeb/launch.lock`, written at 02:39. AE may still run the script, so no second script can be sent. I did not clear it. Run `aeb ae clear-lock` only once AE sits idle with no script running.
- AE (pid 18423) is still open at its startup screen.
- **Coordinator, a risk:** the DoScriptFile event can still be queued in AE. If someone clears AE's startup screen, AE may then run p56. p56's PROBE.begin closes the open project unsaved and makes a new one. Its staged copy is kept in `/var/folders/p0/519v7w6n2xj7rm3qvthhbkjw0000gn/T/aeb-probe-p56_comp_motionblur-G9hnIt`, since the run failed. Clear AE's screen before anyone opens a project in it, or quit AE.

## Items

### The audits

1. **loosen [medium], mutate.ts:406: the document check could not tell a written static from an unwritten one.** Fixed in the harness.
   - `holdsLeaf` now also requires `tookTheMove`: where a move moved a number, the built value must stand nearer the moved value than the one it moved from. The move (1.2e-6 of the number, or 1e-5) stays at ten times AE's noise, so the row test keeps its edge. Now the move clears its own tolerance.
   - A build rounds a path to 3 decimals, which is coarser than a move of ten times the path noise. So the document itself is held to a path (`pathInDoc`): the IR holds AE's path as it reads, so a document that took the move holds the moved path exactly.
   - A text anchor on a box a build places is held by its notHeld row where no build holds it (`placedOrHeld`: exactly one of the two). It is its own kind now, `static plain, box anchor`.
   - Under the statics-only sabotage (`animated` returns `was` for a static) on the kitchen at stride 25:
     - before: static 128 of 131, static path 2 of 2, static remap 1 of 1 and static plain 2 of 3 read as held
     - now: every one is lost
   - Test: test/roundtrip/sabotage.test.ts "an overlay that keeps the ancestor's value on every static fails the harness on every static move, by a measure the move clears". It requires `static`, `static path`, `static plain`, `static remap` and `static choice` to be lost on every move.
   - Both sabotage tests fail on the hold as I found it (sabx run, 0 of 2 pass).
2. **loosen [medium], sabotage.test.ts:11: it tested less than its header.** Fixed.
   - `EVERY_LEAF` takes out all 8 leaf writes of the overlay:
     - a compared leaf
     - a static text's members and its expression
     - `separate`'s Position
     - a precomp's remap no build wrote
     - the three `typedTransform` writes
   - The probe prints each kind's own uncapped counts.
   - Test: "an overlay that writes none of the leaves it compares fails the harness on every move of a leaf, on the document and not on the rows":
     - every leaf kind holds 0 moves (685 lost at stride 25, 0 wrong)
     - 18 named families must have run
     - lost > 500
     - wrong x 10 < lost
   - The header now says what each copy takes out, and that verdictOf's three-a-kind cap is no count.
3. **loosen [medium], mutation.test.ts:11: npm test sampled at stride 40.** Fixed.
   - A stratum now keys on the place: the layer's stretch, its size as well as its sign, the comp's rate and the kind of layer.
   - A document move stands at its comp (a comp a layer shows apart from one none shows) or at its layer.
   - A leaf the IR has no field for is named by its whole path, which is its cause.
   - New test: "every stretch, every rate and every kind of layer the corpus holds moves its leaves, its keys and their times on each npm test". It takes every place from the corpus's own export, every place that holds keys moved a `key t`, the eight stretches and both rates.
   - The bounds went up: moves > 8000, held > 7000.
   - What the full gate adds, now in the header: each stratum's moves past its first, that is the same kind on the same leaf at the same place, which differ only in their start value and in the item or key they stand in.
   - Found beside it: the `comp fps` hold asked every host's own tracks to drop their provenance. A host's own tracks are frames of the comp it stands in, whose rate did not move. At stride 1 this was 21 false losses: final-sq-02 Motion Card and Spring Badge, live-ui-card Avatar, Actions, Glass Chip and others, live-section7 Card and Header. Now the hold checks the comp's own layers whole and a host's remap. The kitchen's keyed remap is still checked.
4. **exempt [medium], mutate.ts:1406: every unwritten-leaf row was one literal cause.** Fixed.
   - The cause is now `unwritten leaf: <pointer>`: the document's pointer where the IR has the field (P3-41), otherwise the match path. Places read n, as `/n` or `:n`.
   - NOT_HELD lists all 82, read off a stride-1 run of the kind on every entry (`unw1.txt`): 10 document pointers and 72 match paths.
     - The pointers: blend at three depths, dashOffset, star direction, innerRadius and innerRoundness, G-Fill highlightAngle and highlightLength, Drop Shadow shadowOnly.
     - The match paths: Composite Order, dashes, taper, wave, Offset copies, the Tile, Fill and Set Matte leaves, a selector's Index triple and Advanced leaves, and the Percent triple in Index units.
   - Turning W1's `fieldOf` naming back into the match path now fails mutation.test "the second read leaves what the IR truly cannot hold, all of it and nothing else". The old literal passed it.
   - The merge test is W1's (not-held-merge.test.ts).
5. **closures [medium], live-edit.test.ts:54: no test held the edited kitchen's full list.** Fixed.
   - Test: test/roundtrip/live-edit.test.ts "live-kitchen: every edit of kitchenEdit reads on real AE, the whole list of 39 by kind and pointer, the layers added, deleted and moved, and what the document cannot hold". It holds:
     - the 39 `kind id pointer` rows as literals, grouped by the kitchenEdit step that makes each
     - the 10 added layers by name, kind, comp and copyOf
     - deleted `[fig:90:15]`
     - moved `[fig:90:40, Kitchen, renamed -> Human pre 24]`
     - the four comps and their rates
     - the 7 notHeld rows with their members
     - no uncompared row and no error
   - The fake replay of kitchenEdit is not added. The audit offered it, and the task asked for the lists.
   - Run alone against each sabotages.json edit on src/roundtrip that still applies (58), this test fails 1: C-secondread-asks-human-comp (`kitchenlist.txt`). The other 57 are pinned elsewhere. The test's job is to hold the 39 real-AE edits to their rows.
   - **motionBlur, explained as far as the evidence goes:**
     - kitchenEdit writes `main.motionBlur = true` once (edit-kitchen.ts:204). The export reads motionBlur true on all four comps: Kitchen, Nested 24 (the `untyped fig:90:2 settings/motionBlur` row), Human comp (made before that step) and Human pre 24 (made after it, by a precompose from main).
     - The exporter reads each CompItem's own member (20-walk.jsx `AEB.X.settings` through `AEB.X.differing` on that comp). So the export is what AE held on each comp. It is not the exporter.
     - p49 already measured that a write on one comp leaves another comp of the same project false after a save, close and reopen (p49_attrs.json `reopened_comp` true against `reopened_comp_2997` false). So the write alone does not do it.
     - What p49 did not have: kitchenEdit opened main in the viewer before the write, then moved a nested comp's rate and precomposed from main.
     - `probes/ae-26.5-macos/scripts/p56_comp_motionblur.jsx` asks AE exactly that. It is ES3-gated, every call is in its own try plus an outer one, and it reports through the saved project. AE did not run it (above).
     - Until it runs, the row stands as a true reading of what AE holds on Nested 24. The test comment says so.
6. **closures [medium], guarded.ts:91: a body's var overwrote guarded's locals.** Fixed.
   - Helpers and body now run in a function of their own inside the try. At the top of a function body, a function declaration is ES3. The generated kitchenEdit and both live edit scripts pass the ES3 gate (`gate.ts` beside this file).
   - Test: guarded.test.ts "a body that declares every name guarded keeps, after a precompose, fails back to the project it found, and finishes on it, saved".
     - The body declares did, at, failure, undo, quiet, outcome, RESULT, REOPEN and its own report, settle and quoted, then precomposes with `var home` as a comp. It runs failing and finishing.
     - The same is checked through editScript's own precompose, stopped at swapPaints and finished.
   - It failed on the code as found: AE was left on `aeb-untitled` with no items, where it should be on home.aep.

### Group D (all 12 still applied once at c0cda28; matrix `matrix1.txt`: each fails at least one test on the committed tree)

| Item | Tests (file: title) | Also killed |
|---|---|---|
| D-rate-tick-float32 | tolerance.test.ts "a rate AE reads back as float32 is the rate it was built at: ..."; overlay.test.ts "a comp built at a broadcast rate reads back as float32, and a 1.5-tick nudge on it is still a human's, on every time a rate rules" (key, in, out, layer marker, work area, duration, comp marker at 29.97, 23.976, 59.94) | |
| D-whole-frames-round | tolerance.test.ts P3-39/P3-37 test extended (2.1 s at 24 is 51, 0.1 s is 3, 1.8 s is 44, past and inside FRAME_NOISE); overlay.test.ts "P3-37: a new rate snaps a comp's duration and work area up to whole frames, ..." (kitchen home at 24 and 24.1, frames written by hand) | the harness half was already closed by W3's rate family: mutation.test "every move is named" fails with the sabotage |
| D-lengthshare-one-segment | tolerance.test.ts "L-47: an auto-Bezier speed takes the length share of both segments beside its key, and of no other" | near variants `[k - 1]` and `[k - 2 .. k + 1]` |
| D-path-appended-vertex | tolerance.test.ts "a path with one vertex more or fewer is another path, ..." (closed and open, appended, at 0, dropped, i or o alone, three readings, both orders); mutate.ts `static`/`key v path vertex added`/`removed` (on every key) | mutation.test named, unrecorded, held |
| D-text-last-char | tolerance.test.ts "a style on any one character is a change of runs, the last one too, ..."; mutate.ts `static`/`key char restyled first`/`last` (size, font, tracking, fill; the last run's last character split off) | mutation.test named, unrecorded, held |
| D-derived-speed-floor | tolerance.test.ts "every tolerance, one hair either side" gains speeds 0, 0.2, 0.5, -0.5 and 2 on both sides, and a derived influence of 0.5 | near variant on influenceSame |
| D-slack-unit-inverted | tolerance.test.ts "a derived speed's slack is the derived noise over the size of the unit ..." (units 800, 100/730, -0.5, a colour track) | |
| D-reversed-early-floor | tolerance.test.ts "p43: a reversed layer's keys sit 0.01 frame x \|S\|/100 early, read at -50, -100 and -200" (read from p43_stretched.json); hair table rows at -50 and -25 | |
| D-handles-hold-dropped | tolerance.test.ts irKeysThatDiffer test extended (hold, easeIn, easeOut on key 0 and an interior key, both sides; hold false is none); merge-rules.test.ts five KEYS rows (ae HOLD per key, next HOLD per key, only ae HOLD, ae easeOut per key, ae easeIn per key), values by hand | near variants dropping easeIn or easeOut from sameHandles |
| D-remap-handles-nested-rate | inverse.test.ts "every keyed track of the corpus comes back with the IR's own curve and its hold: ..." (1098 segments, 367 dimensions held at 29 points, exclusions counted, the kitchen's Remap keyed at 24 in 30 required); "a remap ease's y depends on neither rate: ..." | |
| D-hold-flag-dropped | the same corpus test (hold on every key but the last); inverse.test.ts "a key AE holds, by interpOut HOLD at key 0, at an interior key or both, ..." (Rotate Z, Scale, Position, Fill Color); mutate.ts `key interp HOLD` with an IR-level check (`heldInIr`) | mutation.test held |
| D-reversed-multid-magnitude | negative-stretch.test.ts "P3-33 by family: the stretch's unit is signed wherever AE stores a negative speed, and a size where it clamps one" (-50, -100, -200, 50, 200; read-back pin [-50, -50, 0]) | |

None is an equivalent mutant.

Optional pieces not done:
- D-derived-speed-floor's harness inside. It would read nothing today: no corpus entry holds a slow auto key, so the unit test is the pin.
- D-whole-frames-round's `comp fps snapped` family. W3's RATE_KINDS already kill the sabotage (above).

### Triage alsoFound

1. A hold on a reversed layer never reaches the IR (aeToHandles reads only the AE-order out side). This needs a ruling from Peter. The harness's `key interp HOLD` holds the IR's hold on forward layers and counts reversed ones as a limit (`heldInIr`). Not changed.
2. A false size (or font, fill, tracking) change on an untouched text whose runs give the whole text one style (nativeTextDoc together with aeRuns). Deferred: it is a product change outside my list, it is confirmed at the unit level only, and the fix needs a buildAndRun check that nativeTextDoc never feeds the runtime.
3. Measurement gaps only AE closes (a p54 fraction below one half, a float32-inexact rate in the corpus, a slow auto key, a layer at -50, reversed Scale keys) are the coordinator's. The unit and overlay tests above stand in for them.
4. The IR's hold on a last key is not read back. The corpus test skips last keys, as the triage said.

## Departures and tests changed (each in the open)

- mutate.ts `comp fps` hold: a host's own tracks may keep their provenance; only its remap is checked. The measurement is above. This corrects a wrong assertion and loosens nothing: the comp's own layers are still checked whole.
- NOT_HELD:
  - `unwritten leaf: its own path` is gone, and its 82 causes are listed.
  - `static plain: /transform/anchor` is now `static plain, box anchor: /transform/anchor`, since those moves have a kind of their own. A notHeld row holds them and no leaf write does, so the sabotage test sets them apart (`ROW_HELD`).
- KINDS gains `static`/`key v path vertex added`/`removed`, `static`/`key char restyled first`/`last`, `key interp HOLD` and `static plain, box anchor`.
- mutation.test.ts:
  - header rewritten
  - bounds raised to 8000 and 7000
  - the reversed-layer check reads the new stratum form
  - one new test
- sabotage.test.ts rewritten: two copies and uncapped counts. It is stricter.
- guarded.ts: helpers now run inside the try, in the body's function. This is stricter, since a helper's top-level statement can no longer throw outside the catch. guarded's own locals and functions are unchanged.
- mutate.ts `holdsLeaf`: stricter (tookTheMove, pathInDoc).
- Left as found and not mine: guarded.ts:93 [low] (`throw null` escapes the catch). The other [low] closures items, the boxAutoFitPolicy exemption and the reads.test.ts run-members title were also left.

## Scripts beside this file

- `sabrun.mjs <none|one|leaves|statics> <stride>`: the sabotage copies, with per-kind counts.
- `count.ts <stride>` and `causes.ts <stride>`: the whole corpus, with misses and second-read causes.
- `fps.ts <kinds>`: listed kinds on every entry at stride 1.
- `unw.ts`: the unwritten-leaf causes.
- `kedit.ts`: the edited kitchen's full read.
- `rate2.ts`: the broadcast-rate moves.
- `sab.py` and `sabx.py`: one edit of sabotages.json, or an explicit edit, run and restored. `PAT=` filters by test name.
- `matrix.sh`: the group D matrix.
