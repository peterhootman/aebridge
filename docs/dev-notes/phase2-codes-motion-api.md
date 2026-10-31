# Phase 2 report codes: motion-api

Rows for `docs/report-codes.md`. The wiring step merges them. `MotionError` codes are `level: error` when the CLI turns them into a report item.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `COMP_CUT` | info | motion | `comp.duration` shortened the bound comp; the message names the layers whose out point moved and `data.layers` holds their ids | Nothing, unless a layer you need ends early |
| `HUMAN_TRACK` | error | motion | A verb would rewrite a track whose `owner` is `human`: an animator edited those keys. A helper that would be faded with its primary counts too | Pass `{ force: true }`, or leave the track alone |
| `ISOLATE_STROKE_DEFERRED` | error | motion | `isolate('stroke')` is not built (P2-27): precomposing one covered shape does not fix a fill fade | Use `isolate('auto')` |
| `MOTION_ANIMATED_ANCESTOR` | error | motion | `.to(v, { space: 'comp' })` or `morphTo` needs a static parent chain and an ancestor is animated | Give the value in parent space, or key the ancestor after this |
| `MOTION_COLOR_INVALID` | error | motion | A color is not `'#rgb'`, `'#rrggbb'` or three floats in 0..1 | Fix the value; 0 to 255 integers are not colors here |
| `MOTION_COMP_NOT_FOUND` | error | motion | `motion(name, fn)` names no comp of the document; the message lists the comps | Use a comp name from `aeb ls` |
| `MOTION_CONSOLE` | info | motion | One line a script wrote to `console`; it lands in report.md. A run keeps the first 1000 lines | Nothing |
| `MOTION_DUR_REQUIRED` | error | motion | `.from().to()` or `morphTo` has no `dur` (only a spring ease ends by itself), or `dur` is under one frame | Pass `dur`, or use a spring ease |
| `MOTION_EASE_IGNORED` | warn | motion | An ease that shapes no segment: on the last key (an ease leaves its key, P2-10), on a one-key list, or on a hold-only property | Move the ease to the key before |
| `MOTION_FRAME_NOT_INTEGER` | error | motion | A frame is not an integer or a time string such as `'500ms'` or `'0.5s'` | Use a whole frame, or `t('0.5s')` |
| `MOTION_KEY_PAST_END` | warn | motion | A track ends after the comp's last frame. A key exactly at `durationFrames` is allowed (P2-21) | Shorten the keys or lengthen the comp |
| `MOTION_RELATIVE_UNSUPPORTED` | error | motion | `.from(v, { relative: true })` on a color, a path or a text document | Give the start value itself |
| `MOTION_RESCALE_REFUSED` | error | motion | `comp.fps(n)` on a document that holds keys, run with `--no-rescale` | Drop the flag or the call |
| `MOTION_SCRIPT_INVALID` | error | motion | The script cannot run: not a `.ts` or `.js` file, does not parse or strip, top-level await, `import.meta`, a default export that is not `motion(name, fn)`, a promise reaching the API, a value of the wrong shape, a throw (the message has the line), or more than 30 s of run time | Fix the script at the line named |
| `MOTION_TS_UNSUPPORTED` | error | motion | A `.ts` script on a Node without `module.stripTypeScriptTypes` (below 22.13) | Write the script as plain `.js` with the same import line |
| `PARENT_REBASE_ANIMATED` | warn | motion | `parentTo` re-based at frame 0 while a layer in the old or new parent chain is animated, so from frame 1 the layer follows only its new parent | Check this is the motion you want |
| `PARENT_REBASE_KEYED` | error | motion | `parentTo` would have to turn or scale the layer, and its position, rotation or scale is keyed, or the new parent would shear it | Re-parent before keying, or parent to a layer that only translates |
| `PROPERTY_NOT_ANIMATABLE` | error | motion | A verb on a property the builder cannot key; the message names the alternative (a missing index, `timeRemap` on a shape, `text.doc` with anything but hold keys, `roundness` on a squircle) | Use what the message names |
| `SELECTOR_AMBIGUOUS` | error | motion | `sel()` matched several layers; the message lists their paths | Use a longer path, or `selAll` |
| `SELECTOR_NO_MATCH` | error, warn | motion | error: `sel()` matched nothing; the message lists the closest paths. warn: `selAll()` returned an empty set | Check the name against `aeb ls` |
| `SELECTOR_SYNTAX` | error | motion | A malformed selector: empty, `#` with no id, an empty path segment, or `:` with no known role | Use a form the message lists |
| `STYLE_ANIM_REJECTED` | error | motion | A key verb on `style(kind)`: layer styles hold plain numbers and are reached only by `executeCommand` (P2-12) | Add and animate `effect('Drop Shadow')` |
| `TRIM_DIRECTION_UNNORMALIZED` | info | motion | Trim Paths was added and path direction stays as imported: signed-area normalization waits on P13 (P2-34) | Nothing; check the draw direction in AE |

Changes to existing rows:

| Code | Change |
|---|---|
| `MOTION_IMPORT_REJECTED` | Level `warn, error`; stage `import, motion`. Add the second meaning (P2-32): at stage `motion`, a script imports something other than named specifiers of `aeb/motion`, exports by name, or uses `import()` or the identifiers `require`, `process`, `globalThis`, `eval`; the message has the line |
| `TIME_ROUNDED` | Stage `import, motion`. At `motion`: a time string landed more than a quarter frame from a whole frame, or `comp.fps` moved a key off the frame grid (one item per key, plus one when two keys collapsed onto one frame) |
| `GRADIENT_ANIM_REJECTED` | Level `loss, error`; stage `import, motion`. At `motion`: a verb on `gradient(n).colors`; do what the message says and crossfade two gradient fills with fill opacity |
| `IR_KEY_ORDER` | Stage gains `motion` (thrown by `keys.ts`, row from motion-compile if it writes one) |

`MOTION_SPRING_DUR` and `MORPH_SUBPATH_MISMATCH` are in motion-compile's rows; `handles/property.ts` and `helpers.ts` throw them too, with the same meaning.
