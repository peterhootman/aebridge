# Phase 2 live cases (runtime keys)

**Measured 2026-10-31.** Every case below ran on AE 26.5, with p17 to p20 behind it for what p16 raised and could not answer. Answers: `probes/ae-26.5-macos/REPORT.md` section 15; what changed: rulings L-1 to L-8 in `phase2-contracts.md` section 2, and the column "If AE answers otherwise" was walked case by case (table at the end). The table stays as the record of what was asked. Only the section "Not p16" is still open.

Everything the keyframe and text-animator runtime relies on that p04 and p06 did not measure. Each case is one `PROBE.attempt` in `probes/ae-26.5-macos/scripts/p16_motion.jsx`, under the key named in the first column (letters a to i are the items of `phase2-contracts.md` section 7).

Run it with `aeb probe run p16_motion`, alone, with AE free and Peter's project saved: `PROBE.begin` closes the open project without saving. `aeb probe run` stages it, and the results land in `probes/results/26.5-mac/p16_motion.json`. Speeds and influences come back as `toPrecision(17)` strings.

## Measured facts found while writing this, that nothing downstream has absorbed yet

1. **A COLOR speed being stored as given has no reading behind it.** `REPORT.md` section 4 says "Speed 255 and 1 are stored as given", but `results/p04_ease.json` holds `color.speed_set_255` and `color.speed_set_1` as `ERR ReferenceError: Object is invalid`: the probe's `fc` reference went stale when it added a second Fill. Only the default LINEAR readings are real. Case d reads it properly.
2. **Roving rewrites a neighbour's influence.** `position.roving_firstKey` reads key 1's out ease as `[300, 19.637]` where `overflow_s300_i100` set `[300, 100]`, after key 2 roved and un-roved. Case h showed which step does it: turning roving **off**. Roving on leaves the neighbours alone, so both comparisons are back on (L-6).
3. **A new key reads temporal continuous `false`, spatial continuous `true`** (`position.default`), so the block's `temporalContinuous: true` must be written, and compile's `spatialContinuous: false` is a real change on every spatial key, not a no-op. p04 only ever set the temporal flag before the ease; the runtime now also re-applies the ease after it (case g).

## The cases

| Key in p16 | Case to run | Why it matters, ruling | What the runtime assumes now | If AE answers otherwise |
|---|---|---|---|---|
| `a_number_channel` | `String(1/3)`, `(1/3).toPrecision(17)`, parse both back, a 17-digit literal | P2-3 | Nothing (export-fake owns the channel) | `eq15` tier changes by a recorded decision |
| `b_stored_precision` | Set speed and influence pairs (8.333333333333334 and 33.33, 1/3, 100/6, 12345.678901234567, 1.234567890123e-6), read with no rounding, `===` against the double | P2-3: double or float32 | Readback tolerates float32: influence 1e-3 absolute, speed 1e-3 relative | The bit tier fails live; decide the tolerance, nothing in the runtime changes |
| `c_one_sided_hold` | On OneD, ThreeD, ThreeD_SPATIAL, COLOR: ease, then `setInterpolationTypeAtKey(k, BEZIER, HOLD)`; read both eases and the neighbour's types; ease, then `(HOLD, BEZIER)`; `(LINEAR, HOLD)`; `(HOLD, LINEAR)` | 6.5 step 5 says likely. The call has no one-sided form, so BEZIER must be named again | The BEZIER side keeps its ease. Readback fails the layer if it does not (tested with a mock that discards it). A HOLD in side is never judged: how AE reports it changes no motion | One-sided HOLD cannot be written: compile must bake such a segment, and the matrix rows change |
| `d_speeds` | Positive 255 on COLOR, then negative on COLOR, ThreeD Scale, TwoD Rect Size, SHAPE | P2-8 row OneD, TwoD, ThreeD, COLOR "stay BEZIER"; the ease matrix's Back eases depend on it (the section 7 example holds none) | Stored. A clamp is `EASE_SPEED_READBACK` (warn), the layer stands, `aeb motion verify` fails that row | COLOR or Scale move to the bake route in P2-8 |
| `e_comp_end` | `setValuesAtTimes` at exactly `comp.duration` on Rotation and on Time Remap; AE's two default remap keys; `removeKey` down to 0 keys, is `timeRemapEnabled` still true, can keys be written after; keys at a negative layer time | P2-21, 6.5 step 1. The spec's two default keys are documented, not measured. Negative layer time is what a key before a shifted layer's start needs (P12) | A key at the comp end lands. Clearing to zero keys leaves remap on, and `setValuesAtTimes` then works | If clearing switches remap off: keep one default key, write the set, remove it (`45-layer` `writeTimeRemap`) |
| `f_text_animators` | Animator, selector, then properties out of AE's order with held references; `setValuesAtTimes`, ease, tangents, `setRovingAtKey` on Position 3D; Scale 3D with 3 eases; Fill Color; Percent Start; Tracking Amount with a negative speed; `setValue` on the Index triple under Units 1 and on the Percent triple under Units 2; Units 2 then keyed Index End; Based On, Mode, Shape; is the group indexed or named; is the animator's `name` settable; `baselineLocs` with tracking keyed | P2-25. **The exit depends on it:** the example's `text.tracking` line is keyed Tracking Amount | The arities of p06's types; matchName addressing survives a sibling insertion; a static selector value equal to p06's default is not written, so the full-range selector touches only `addProperty`; animator properties are added in p06's order | Whatever throws fails that text layer with `TEXT_ANIMATOR_FAILED`; `62-animators` holds the order |
| `g_flags_after_ease` | Ease then auto-Bezier: what speed and influence read, do neighbours change; an ease on an auto key; continuous true on unequal speeds; the ease again | P2-24. p04 set the flags before an ease only | Auto-Bezier goes last and AE owns that key's ease, so no ease is compared on it. Continuous true is followed by a second ease | If the second ease clears continuous, drop it. If AE's auto speed differs from compile's Catmull-Rom slope, the smooth bake's bit tier must skip those keys |
| `h_roving` | Three eased Position keys; read every key before, after roving on, after roving off | P2-33, fact 2 above | Sides facing a roving key are not compared; `rovingTimes` holds AE's time | Which keys move decides what `checkEases` may compare |
| `i_channel_size` | 600 folders of 200 characters, then up to 2,622 (the 512 KB cap), stopping at 60 s; then removal | P2-26: 574 folders for 159 keys, only 182 ever measured | Nothing (export-fake owns the channel) | Split earlier or filter the export |
| `j_arity` | Rect Size with 1 ease, then 2; shape group Position with 1 ease and 2-element tangents, then the flags | p04 never touched TwoD or TwoD_SPATIAL; the spec's 2 and 1 are from the docs | TwoD 2 eases; TwoD_SPATIAL 1 ease, 2-element tangents | The arity table in `src/ae/matchnames.json` and `AEB.easeArity` |
| `k_dashes` | Key Dash 1, Gap 1 and Offset through the object `addProperty` returned, read that object after a sibling was added | p12 set values through those objects, it never keyed them | Each is keyed right after its own `addProperty`, through the returned object | Re-fetch by matchName instead of `AEB.heldGetter` |
| `l_text_keys` | `setValuesAtTimes` with two TextDocuments | p04 used `setValueAtTime` | All document keys go in at once | One `setValueAtTime` per document key |
| `m_gradient_keys` | Key Start, ease, tangents; apply `a2.ffx` to the selected paint; read the keys again | p02 G2 measured static values surviving a preset, never keys | Keyed Start and End are written after the preset, so the answer changes nothing unless AE refuses keys on a paint it just applied to | Nothing, or move them before if after throws |
| `n_effect_keys` | Drop Shadow opacity keyed 0 to 255 with a speed | P2-30: the emitter multiplies values and speeds together | Scaled speed stored as given | The scale table |
| `o_marker_stretch` | A marker with a duration on a layer, then stretch 50 and a start time; read its time and duration | Spring markers on a stretched layer; 45-layer writes markers before the shift | Time follows the layer. The duration is written as `frames / fps`, unscaled | Scale the duration by the stretch in `AEB.writeMarkers` |

## Not p16: only a real bundle answers these

| Case | How | What to read |
|---|---|---|
| The exit, section 7 example | The six steps of `phase2-contracts.md` section 4 | `run.json` `layers[*].failed` empty; no `TEXT_ANIMATOR_FAILED`; every `EASE_SPEED_READBACK` explained; `aeb motion verify` |
| The ease matrix | The same six steps on `test/fixtures/ir/ease-matrix.aeir.json` | The rows with a p16 letter above; any `KEY_READBACK` |
| A long bake on the real engine | A 2,000-frame spring on Position, joint | `layers[token].ms`. p04 timed `setValuesAtTimes` at 20,001 keys (about 500 ms), not the per-key tangent and flag calls a spatial track adds, which compile names on every key |
| Time remap on nested comps at another fps | A 24 fps comp in a 30 fps comp | `toBuildDoc` now rescales the values into host frames, and `leaves.ts` and the runtime stay on the container's rate on purpose (`phase2-requests-build-motion.md` item 3). Covered in the fake by `src/build/motion.test.ts`; one live run should agree, then this row can go. Before the rescale it read: all divide by the container's rate although 7.6 says the values are nested-comp frames. Consistent, so the exit cannot see it (see the requests file) |

| A bundle of more than 100 chunks | The stress IR of `src/build/motion.test.ts` (200 layers of 300 keys, 101 chunks, 20 MB) | `AEB_DATA_100` passes the runtime's regex and the fake, and p08 measured single literals up to 5 MB; nobody has loaded this much across this many chunks. `layers[token].ms` and the total time |
| Keys on a layer with a non-zero `startTime` or a stretch | A keyed layer with `startTime: 12` and one with `stretch: 50`, through the six steps | `expected` holds composition seconds. `keyTime` reads composition time there, measured by p17 `i_stretch`; a bundle should agree, then this row can go |
| Scale above 100 on a promoted layer | The example's Card with a scale key past 100, frames from `aeb build ae --frames` | A CT-off precomp is expected to rasterize at the nested comp's size, so a lifted vector bundle or a promoted group would soften where the same keys on the shape layer stayed sharp. No probe covers it; `docs/fidelity.md` should carry the line if it holds |
| CT on with a keyed time remap | The example's Spinner, frames from `--frames` | The CT rule of section 2 does not mention time remap, so Spinner keeps CT on; whether AE honours a remap on a collapsed precomp is unmeasured |
| Text animator behaviours the preview engines disagree on | Tracking on a partial range (Skottie +30 px, lottie-web +20), opacity at partial selection strength (191 against 159), Round and Smooth selector shapes (up to 2 px apart) | `aeb verify --against ae` on `test/backends/text-animator`. The unit of Tracking Amount is settled, px between characters at any size (p17 `d_tracking`), so `animatorReach` stands and the example's 960 px Card comp is right |

## What each case's answer did

| Key | Measured | What changed |
|---|---|---|
| `a_number_channel` | `String` 15 digits, 14 decimals below 1, 15 again below 1e-6; `toPrecision(17)` and every other formatter pad zeros | Exporter writes speeds and influences through `AEB.exact`; `channelPrecision` gains the below-1e-6 rule (L-1) |
| `b_stored_precision` | Doubles, with `x * 0.01 * 100` on influences and percent speeds; values and tangents float32 | Bit tier is equal doubles (L-1); tangents compare float32 (L-2); derived speeds get float32 noise (L-4) |
| `c_one_sided_hold` | The ease stays, as the runtime assumed; the HOLD side reads 0 | Nothing in compile; the fake now reads it right |
| `d_speeds` | COLOR and SHAPE clamp, Scale and TwoD keep | P2-8 row moves: COLOR bakes (L-3) |
| `e_comp_end` | A key at the end lands; clearing remap switches it off; negative times are kept | `AEB.parkKey` (L-7) |
| `f_text_animators` | Keys behave by value type; 103 named children; hidden triples as assumed | Exporter filters on `canSetExpression`; the runtime stands |
| `g_flags_after_ease` | The second ease is needed and keeps the flag; auto speed is not the plain slope on spatial and COLOR | Runtime stands; `slope` corrected, 0 past the ends (L-8) |
| `h_roving` | Neighbours move on un-rove only | `checkEases` and the readback compare them (L-6) |
| `i_channel_size` | 296 folders/s at the root; p18 780 folders/s under a parent, 11.5 s for 8,559 | Nothing: the channel holds |
| `j_arity` | 2 and 1 as assumed | Nothing; end-key speed found here (p19, L-5) |
| `k_dashes`, `l_text_keys`, `m_gradient_keys`, `n_effect_keys` | As assumed | Nothing |
| `o_marker_stretch` | Inconclusive (0.4 both ways); p17 `i_stretch`: composition time, duration unscaled | Nothing: `AEB.writeMarkers` stands |

## Added by the review of the combined tree (2026-10-31), not yet read on 26.5

| Case | What it settles |
|---|---|
| Fade a primary with a background-blur plate (the UI Card entrance) | That a keyed opacity on an adjustment layer fades its blur, L-14. The fake and the gate only see plain layer opacity |
| Set `fi` in Roboto and `->` in Inter, default shaping | Whether After Effects forms ligatures and contextual alternates by default. The `ligatures` row of `docs/fidelity.json` says the preview never does, and nothing says what AE does. A new probe, not yet written |
| Watch the export palette on a bundle of about 50 layers run by hand | That the channel's ticks open it at 2 s (section 21 item 63). No person has seen it during a real export |
| A separated Position with one dimension static | Whether a flat X track could be dropped. It is written today, and the static case was never built on AE |

## Left as they were, on purpose

- Zero tangents and `spatialAutoBezier: false` are still written on every spatial key, though they equal p04's defaults. p04's defaults come from one machine, and an AE preference may change what a new spatial key gets (unmeasured). Writing them keeps the build deterministic at the cost of per-key calls.
- `setSpatialContinuousAtKey` is only called with false (6.5 step 7). A block naming true relies on the measured default true.
