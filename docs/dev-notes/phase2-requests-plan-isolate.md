# Phase 2 requests and deviations: plan-isolate

## For wire

1. Merge `phase2-codes-plan-isolate.md`. Until then `test/report-codes.test.ts` fails on seven codes.
2. Fold into `docs/ARCHITECTURE.md`:
   - 3.2 `PlanDecision`: `precomp.params.lift`, `groupOpacity.params.pass`, `ctOff.params.reason` `isolate`. All additive; a decision without them hashes as before, so committed ids do not move.
   - 3.2 stages paragraph: a `groupOpacity` may repeat for one target with a higher `pass`, because a motion pass writes `/opacity` again (P2-28) and the same value would be an id already in `doc.plan`. Everything else about "never re-emitted" holds.
   - 7.2 guards: the bundle rules below.
   - 10.8 isolation precomps: the lifted case, and that motion-stage sizing covers every frame between keys and every animated property, not only transform keys.
   - Section 4 `ir` row: lint now reads `src/ae/matchnames.ts` for track checks, beyond the one arity check the spec names.

## Deviations from the contract, and why

- **P2-16, what counts as interleaved.** The placement is as ruled. The warning lists only layers that paint and that sit at or below the first member that is not the handle. A guide handle draws nothing, so a layer right under it is above the whole group and stays there; the example's `Dim`, had the API left it there, is that case. Nulls and guides are not listed either: `List ctrl` is not worth a warning.
- **`isolate: 'auto'` on a matte bundle, wider than 7.2 in one place.** 7.2 says scale or rotation. The planner promotes on those, and also on any transform key when the matte beside the primary is not a crop, such as a `fill-matte` from a stroke fallback: nothing about that matte pans. The API only sets the hint for a crop, so this is reachable only from `isolate('auto')` by hand. See the motion-api request below.
- **Position or anchor keys alone on a crop-matted primary do not promote** even with the hint set. That is the pan the crop matte exists for (`IMAGE_CROP`'s report line says so), and 7.2 names only scale and rotation.
- **A lifted bundle's nested comp is the primary's local space**, not a box in the parent's space. It follows from moving the whole transform: `offset` and `size` of that decision are in local space, and the comp carries no `absoluteBoundingBox` because it moves. Scale and rotation stay verbatim on the precomp layer, so a re-run and `aeb ls` read what the script wrote. The nested primary is neutral (scale 100, rotation 0), which also keeps a 2x raster at its own pixels. Why not a rest-pose factorization: it needs a rest for tracks the script replaced, cannot express rotation with a non-uniform scale change, and would rewrite values.
- **Precomp layer time.** An `ISOLATE_AUTO` precomp layer gets `startTime` 0, no `stretch`, and in and out points that span its members, so nested keys stay composition frames (3.1). Other reasons are untouched, so import goldens do not move.
- **`isolate(false)` is honoured for a faded guide.** It was ignored before. The fade then shows nothing, and lint says so (`OPACITY_INERT`).
- **A guide with nothing left under it is not promoted.**

## For motion-api

1. **`below: <guide>` is right already; keep it.** The example's `Dim` lands below `» Card bg`, so it is not interleaved.
2. **A promoted guide loses `fill(n)` and `stroke(n)`.** After promotion the bg and stroke helpers are in the nested comp and have no `helperOf`, so `card.fill(0)` on a re-run throws `PROPERTY_NOT_ANIMATABLE: "Card" is a precomp layer and has no fill(n)`. This is why the section 7 example cannot run on its own output. Suggested fix in `paintHolder`: on a precomp layer, take the layer of role `bg` or `framestroke` at the top level of its comp. Even so the example stops at `sel('Card/List/Item 1')`, which its own `parentTo` makes unresolvable; that one is the script's doing. `src/plan/motion-stage.test.ts` runs a re-runnable script instead.
3. **Stroke-fallback mattes.** 7.2's guard covers a crop only. Scale, rotation or position keys on a primary with a `fill-matte` leave that matte behind just the same; `cropGuard` could set the hint for those.

## For motion-compile and motion-api together

`finishMotion` pushes the applied plan's items into `report`, and `runScript` pushes `report` into `finished.report`, so every plan item is in the document twice (seen on `ISOLATE_INTERLEAVED`). Harmless, but `report.md` will show each promotion twice.

## Not mine, seen while testing

`src/lottie/project.test.ts` "keyframes: handles split across keys, round3, ..." fails in the shared tree: the projection now writes `0.123456` where the test expects `0.123`. That is the lottie-render module's change in progress, nothing in `src/plan` or lint touches it.

## Unverified on After Effects

Nothing here ran on AE. The fake is the only evidence for the promoted documents.

- **Tracking Amount's unit.** P2-25 says px. `animatorReach` in `src/plan/model.ts` takes that reading, capped at the comp's width, along the line only, because a clipped glyph is worse than a wide precomp. With the example it makes Card's nested comp 960 px wide against a 360 px card. If p16 f shows 1/1000 em, which is what I would expect from the Character panel, change the factor to `size / 1000` and the comp shrinks to fit.
- **Scale above 100 on a promoted layer.** With CT off a precomp is expected to rasterize at the nested comp's size, so a lifted vector bundle or a promoted group scaled past 100 would soften, where the same keys on the shape layer stayed sharp. Not measured by any probe; a new p16 item would settle it, and `docs/fidelity.md` should carry the line if it holds.
- **CT on with a time remap.** The CT rule of section 2 does not mention time remap, so `Spinner` keeps CT on with keyed `timeRemap` in the example. Whether AE honours a time remap on a collapsed precomp is unmeasured.
