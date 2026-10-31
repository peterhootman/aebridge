# Phase 2 report codes: plan-isolate

New rows for `docs/report-codes.md`, in its column order.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `ISOLATE_INTERLEAVED` | warn | plan | Layers that paint sat between the members of a promoted group or bundle, usually items a script re-parented out of it; the precomp went to the place of its bottom member, so they stay above the frame's bg, and members that drew above them now draw below (P2-16). `data.layers` names them | If a member must stay above one of them, move that layer with `moveAbove` or `moveBelow`, or keep it in the group |
| `IR_KEY_EMPTY` | error | validate | A keyed track with no keys; the planner and `sampleTrack` throw on one | Write a static value, or at least one key |
| `KEY_OUTSIDE_COMP` | warn | validate | Keys before frame 0 or after the comp's last frame, one line per track with `data.frames`; the comp never plays them. A key exactly at `durationFrames` is allowed (P2-21), and a roving key is not judged | Move the keys inside the comp, or lengthen it. `MOTION_KEY_PAST_END` is the API's line for the same thing while a script runs; this one also sees keys a later `comp.duration` cut off and keys from any other source |
| `IR_TRACK_UNMAPPED` | error | validate | A keyed track at a pointer that maps to no After Effects property (a repeater's skew, measured p06), so the build has nowhere to write it | Remove the keys; `TRACK_NOT_EMITTED` is the build's last line for the same case |
| `IR_TRACK_NOT_KEYABLE` | error | validate | A keyed track on a property `src/ae/matchnames.json` marks `keyable: false`. The schema refuses every one of these on the typed model, so this fires only on a document that skipped validate | Remove the keys |
| `OPACITY_INERT` | warn | validate | Keyed opacity on a layer that draws nothing: a guide handle left unpromoted (`isolate(false)`) or a null. AE parenting does not pass opacity on | Remove `isolate(false)`, or fade the children |
| `SPATIAL_SPEED_NEGATIVE` | warn | validate | A negative speed in an `ae` block on a spatial property. AE clamps it to 0 (measured p04), so the segment will not read back as written. `compileKeys` never writes one; a hand-typed `ease.ae` can | Use a speed of 0 or more on spatial properties |

Changes to rows that exist:

| Code | Change |
|---|---|
| `ISOLATE_AUTO` | Meaning, add: a bundle whose primary is keyed is lifted, the precomp layer takes the whole transform with its keys and the nested comp is the primary's local space, except a primary that only pans under a crop matte, one with a non-matte helper beside it, and one with a keyed matte, which keep their keys on the primary, re-based. The hint `isolate: false` opts a faded guide out; `isolate: 'precomp'` also promotes a single layer |
| `CT_FORCED_OFF` | Meaning, add: or `isolate('precomp')` on the layer (`params.reason` `isolate`) |
| `IR_VALUE_RANGE` | Stage becomes `validate, build`: lint refuses a key value outside the row's range while a motion run can still say which script line did it. Static values and tracks in other units than the row (effects, time remap, colors) stay the build's |
| `FLIP_SIGN_CHANGED` | Meaning, add: also through a key on zero, and on text animator scale |
