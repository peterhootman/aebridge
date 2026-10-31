# Phase 2 report codes: motion-compile

Rows for `docs/report-codes.md` (Code | Level | Stage | Meaning | What to do). `src/motion/{ease,spring,keys,morph,bake,compile,finish}.ts`.

## New rows

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `BAKE_VALUE_CLAMPED` | info | motion | Baked keys overshot the range After Effects accepts for the property (`src/ae/matchnames.json` `range`, scaled to IR units); they were clamped, since the build would refuse them with `IR_VALUE_RANGE` | Nothing: the render clamps there too. A spring on opacity that hits 100 early reads as a plateau; add damping if that shows |
| `EASE_BAKED` | info | motion | An ease no single cubic holds was baked to dense keys: Elastic or Bounce, an overshoot on a property that cannot hold it (P2-8), or `handle.bake()` | Nothing. `aeb motion unbake` restores the authored keys |
| `EASE_HANDLE_CLAMPED` | info, warn | motion | info: a cubic handle x outside [0.01, 0.99] (`inCirc`, `outCirc` always) compiles at the clamp and stays authored for the preview. warn: a handle x outside [0, 1] was stored at the bound, or a negative `ease.ae` speed on a spatial track was written as 0, what AE stores (measured p04) | info: nothing. warn: fix the ease; a time fraction outside [0, 1] has no meaning |
| `MORPH_SUBPATH_MISMATCH` | error | motion | `morphTo` between a closed and an open contour, or (motion-api) `path(d)` holding a second contour (P2-11) | Morph one contour to one contour; a multi-contour icon is one `morphTo` per PathItem |
| `MOTION_EASE_UNKNOWN` | error | motion | `ease.<name>` is not in the namespace, or a value passed as an ease is not one. Scripts are stripped, never type-checked, and `ease: undefined` means linear, so a misspelt name would otherwise be a silent straight line | Use a name the error lists |
| `MOTION_LINT_FAILED` | error | motion | validate or lint found errors in the finished document; nothing was written | Read the first error in the message; every finding is in the report |
| `MOTION_SPRING_DUR` | error | motion | `spring()` with `dur` and no `clip: true`, or a `dur` that is not a positive whole number of frames | Pass `clip: true` to cut it short, or leave `dur` out to run to the settle frame |
| `MOTION_SPRING_INVALID` | error | motion | A spring with mass or stiffness at or below 0, a negative damping, a `spring.bounce` outside [0, 1], or a `spring.figma` preset that does not exist | Fix the parameters; the closed form diverges on these |
| `SQUIRCLE_REGEN` | info | motion | `rect(n).size`, `.radii` or `.smoothing` keyed a squircle: the path track was regenerated at the union of their frames, 16 vertices kept (P2-35) | Nothing |
| `UNBAKE_NO_PROVENANCE` | info, warn | motion | warn: `unbake` found a bake it cannot rebuild (`foreign-dense`, no `authored` and no recorded keys, a record whose frames are not on the track, a Figma custom spring the comp end cut); its keys stay. info: a key write crossed a bake, or a new bake took the place of a record, so the old record is gone and its keys stay as they are | warn: re-import or re-run the script. info: nothing, unless you meant to keep the bake |

## Stage `motion` added to existing rows

`SPRING_SETTLED`, `SPRING_CLIPPED`, `SPRING_PRESET_UNVERIFIED` (P2-23). `SPRING_SETTLED` also carries the note that a velocity was ignored on a spring whose `from` equals its `to`.

`src/motion` also throws these existing codes as a `MotionError`, so stage `motion` joins their rows: `IR_KEY_ORDER`, `IR_NAN`, `IR_INFLUENCE_RANGE`, `IR_PATH_VERTEX_COUNT`, `IR_PATH_TOO_SHORT`.

## Rows that belong to motion-api and are also emitted here

`MOTION_EASE_IGNORED` (warn), `MOTION_FRAME_NOT_INTEGER` (error), `MOTION_DUR_REQUIRED` (error): `keys.ts` emits them too, for the last key's ease, a frame that is not an integer, and `dur <= 0`. The level above is what keys.ts uses.
