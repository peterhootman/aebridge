# Phase 2 requests and deviations: motion-api

## For wire

1. Merge `phase2-codes-motion-api.md`.
2. `runScript` returns the document with `report = [...scene.report, ...run]`. The run's own items, the planner's included, are `out.report.slice(scene.report.length)`: that is what report.json and report.md of `aeb motion run` should hold. A `MotionError` carries the report so far in `items`.
3. `dist/` needs a rebuild: `bin/aeb.js` still prints the 1-based `fill(1)` until `npm run build`. The source is right (`src/cli/ls.test.ts`).
4. On Node with an experimental `stripTypeScriptTypes` (25.9 here), a `.ts` script prints `ExperimentalWarning` on stderr once. The loader cannot silence it without touching process-wide warning handling, so decide whether `bin/aeb.js` passes `--disable-warning=ExperimentalWarning` or `aeb motion run` lets it print.
5. Fold back into `docs/ARCHITECTURE.md`:
   - 7.1 step 3: the wrapper puts the body in a block of its own, `{ <body>\n; }`, so `const t = ...` shadows the parameter instead of colliding with it.
   - 7.1 step 4: the context also has `codeGeneration: { strings: false, wasm: false }` and `microtaskMode: 'afterEvaluate'`, and API objects cross through `src/motion/handles/boundary.ts`.
   - 7.1: the 30 s is one budget for the script's top level and its callback together.
   - 7.5: the deviations below.

## Deviations from the contract or the spec, and why

- **`comp.duration` longer (7.2 says only clamp).** A layer or work area that ran to the old end runs to the new one. Without this every imported layer would vanish at the old end of a lengthened comp, since imports span the comp. A layer that ended early is left alone.
- **A layer past the new end.** A layer whose in point is past the new duration keeps its out point; `outPoint < inPoint` means nothing. It counts as cut.
- **`above`, `below`, `moveAbove`, `moveBelow` go by the stack block.** On a container or a primary with helpers they use the whole extent: `below: card` lands under `» Card bg`, not one row under the guide, and moving a guide moves what it groups. Read literally, the example's Dim would sit above the card's contents, and moving a guide would be a silent no-op because a guide draws nothing. This follows P2-16's reasoning: the bg is the bottom of what a frame draws.
- **P2-18, script base name.** It is the name without its extension, so `example.ts` and `example.js` mint the same ids; "TS and JS copies give identical IR" needs that (with `RunOptions.script` set, since `createdBy` and `meta.source` record the path).
- **P2-14, cases it does not name.** `#id` searches nested comps too, since an id is not a path. A bare `**` is every non-helper of the bound comp. `A/**` includes A itself (zero segments). A role tail wins over a name: `plain:text` is `plain` filtered by `:text`, and `Step: one`, whose tail is no role, is a literal name. `Card:` and `:foo` are `SELECTOR_SYNTAX`. A name holding `/` counts as several segments, so it needs no escape.
- **`selAll` on nothing.** Returns an empty set and reports `SELECTOR_NO_MATCH` at warn, so a typo does not pass in silence. `docs/report-codes.md` row has both levels.
- **`text.doc`.** `.keys` writes hold keys with no ease given; any other ease, `.to`, `.from`, `.spring` and `.bake` throw. A partial document merges over the first one, because a script has no way to read a document.
- **`force`.** Additive in `src/ir/types.ts`: `hold(f, v, { force })`, `bake({ force })`, `spring({ force })`, `morphTo(..., { force })`. The spec only shows it on `KeyOpts`, which would leave those four unable to touch a human track at all.
- **`CROP_MOVES_WITH_LAYER`.** Reported for position and anchor keys too, not only scale and rotation: the code's meaning is that the crop follows the keyed transform.
- **`duplicate`.** Brings non-matte helpers along (the copy would otherwise lose its stroke) and drops `origin` and `figmaName`, so `#12:50` still means the source. A crop matte stays shared.
- **`parentTo`.** A crop matte sharing the primary's parent goes with it. A shear is `PARENT_REBASE_KEYED` too: the rebase cannot be held by a transform, and there is no separate code.
- **`trim` on a guide** is refused rather than sent to a helper: P2-9 lists `fill`, `path`, `rect` and `stroke`, and a guide's bg is usually not what should draw on.
- **`gradient(n)` on a guide** counts the bg helper's gradients, then the stroke helper's, as the comment on `LayerHandle.gradient` implies.
- **`comp.fps` collisions.** Keys that round onto one frame collapse with `TIME_ROUNDED`, the track's last key winning, so dense baked keys at a lower rate do not fail `IR_KEY_ORDER`. `baked`, `unbaked`, `source` and spring `authored` frames scale with them.
- **Async scripts.** A promise reaching the API, the callback's return included, is `MOTION_SCRIPT_INVALID`.
- **Host errors from script values.** A non-`MotionError` thrown in host code while a script runs (a value of a shape nothing checked) comes out as `MOTION_SCRIPT_INVALID` with the script's line, the original on `cause`, so the CLI reports it instead of printing a stack.
- **`comp.add.text`** defaults to `fill` black, size 24, leading 1.2 em and the document's first font. **`comp.add.squircle`** with no `fill` makes no paint item.
- **No `blend` verb.** 7.2's guards mention blend, but `LayerHandle` (3.2) has no blend handle, so the coverInner and fan-out clauses apply to opacity only.
- **`MOTION_EASE_IGNORED` and `SQUIRCLE_REGEN`** are emitted inside `keys.ts`, which owns the track, though section 8 of the contract lists the first under motion-api. Regeneration itself is `keys.ts` `squircleTrack`; `handles/squircle.ts` keeps the three parameter tracks.

## Limits

- `node:vm` is not a security boundary. `handles/boundary.ts` stops the obvious chains: every API object is frozen with a null prototype, thrown errors are rebuilt in the context's realm, code generation from strings is off, and `import()` cannot be parsed. What stays open is what node:vm itself leaves open: a deliberate attacker hunting V8 or Node internals, memory exhaustion, and bugs in contextify. Isolating real attackers would need a separate process.
- A loop inside a promise job is stopped by the timeout, but stopping it skips the job's async-hooks `after`, and Node aborts if async hooks are active. The CLI uses none, and `node:test` does, so the test runs in a child process.
- `aeb motion run` on Node 22.12 and 24 is unverified: only 25.9 was available here. `node:vm` options and the `.js` path are old API; `.ts` on 22.12 is tested through the `strip: null` seam, not on a real 22.12.
- `text.*` keys on AE are unmeasured (p16 f), and everything here ran on the fake side at most: no script reached AE.
