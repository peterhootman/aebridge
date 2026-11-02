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

| A bundle of more than 100 chunks | **Answered by the closing run.** `handoff/stress200-02`, build only: 221 of 221 layers, 0 failed, 101 of 101 chunks, `AEB_DATA_100` loaded by name in 1229.8 ms, 137 s in all at load 43 to 381, 388.2 ms a dense layer. `phase2-exit-evidence.md`, closing step 3 | Nothing changed. Its export has still never run: at that size it would pass 3600 s |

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
| Watch the export palette on a bundle of about 50 layers run by hand | That the channel's ticks open it at 2 s (section 21 item 63). No person has seen it during a real export |

## Added by the text range verb (2026-10-31, L-22), all read on 26.5

Every row moved to "Answered by the live cases" below.

## Answered by the canary on 5f2a2ee (2026-10-31)

| Case | Answer |
|---|---|
| CT on with a keyed time remap | AE honours it. Spinner keeps CT on, and the dot's centroid agrees with the preview within 0.08 px on all 13 frames of `handoff/motion-example-02` in the canary (`phase2-exit-evidence.md` step 3). Frames 12 and 30 at 8x and 18 and 59 whole were looked at |
| Keyed guides stay undrawn | `shy` false, `enabled` false on the six keyed guides of UI Card in AE's export, comp `hideShyLayers` true |

## For the last live stage

The rest moved to "Answered by the final run" below. What stays needs a person: AE started by hand.

| Case | How | What it settles |
|---|---|---|
| The `count windows` check on a slow start | `aeb ae run` the moment AE is launched by hand, before it finishes starting | Whether 30 s covers a launch while AE is still starting (`LAUNCH_NO_ANSWER` now says so if not). The canary's 10 launches all found AE already up |

## Added by the sixth review round (2026-11-01), not yet read on 26.5

| Case | How | What it settles |
|---|---|---|
| An expression that errors on AE | The same, with an expression that cannot evaluate | Whether AE turns `expressionEnabled` off by itself. L-51 reads a disabled expression as removed, so that build fails |
| A start between ticks at stretch 100 | A layer at `startTime` 0.3 at 30 fps, keyed on short segments | L-53 leaves such a layer on L-47's branch on the fake's key times. No live export has a fractional start |
| An expression on Source Text | Add its write to `60-text.jsx`, take L-58's drop out, then build, `aeb ae run` the bundle and its exporter, `aeb motion verify` | Whether a text document can take one and AE gives the text back, which is what lifting L-58 needs |
| An expression on a leaf the exporter skips | Read `expressionEnabled` on an effect's Compositing Options in `30-props.jsx`, on a build with one set by hand | Whether L-51's limit can be lifted for that group, the one review case |

## Added by the eighth review round (2026-11-01), not yet read on 26.5

| Case | Why it matters | What the code assumes | What happens now |
|---|---|---|---|
| An expression on an `extra` tree's skip-type leaf | `AEB.EXTRA_SKIP_TYPES` (`TextDocument`, `LayerIndex`, `MaskIndex`, `Custom`, `NoValue`) logs the leaf and writes nothing, yet `expressionPolicy` keeps the text and `leaves.ts` copies it to `expected`, so `aeb build ae --allow-expressions` prints no `EXPRESSION_DROPPED`, the bundle carries text going nowhere, and `aeb motion verify` fails a right build on the expression row, with advice a new bundle cannot help. On the fake, by the review's `e3`: `pass false`, `expression` | Nothing writes `extra`: a grep of `src` finds readers and no writer, `aeb merge` is not built, `--allow-raw` is not built, no verb sets an expression, and 396 documents and 27,847 layers on disk hold none. So it takes a hand-built tree, and it is unreachable today | Nothing changes. Phase 3's first writer of `extra` drops it: on any object with a string `expression` whose `type` is one of `EXTRA_SKIP_TYPES`, `EXPRESSION_DROPPED` ahead of the flag reasons, sharing that list between the build and the runtime. The other way is to write those expressions in `92-extra.jsx`, which needs a live run |
| A time remap's curve past the nested comp's end | L-66 warns from the curve, on what a precomp past its end does: L-35's row reads a key on the end drawing nothing, and no run has read a value that only the curve reaches | It draws nothing there, as Skottie does | A warn at the frame. An AE that draws something else moves the words of the row and no key |
| A time remap's curve below 0 | An undershoot sits in range on its keys and asks for a time before the nested comp starts. L-37 read a key there refused, and no run has read a curve there | Nothing: `remapPastEnd` reads the end alone | No row. If AE draws nothing there, this is the same blank L-66 reports, and the row can read the other end |
| A static Position flagged separated, with an expression | Written for one joint property, the text returns an array, which is an error on a 1D axis, and nothing has read what AE does with it. So the compile does not carry it as it does on a keyed track | Two axes take no text | `EXPRESSION_DROPPED` from the build, from `aeb motion run` and from `aeb motion bake`, and the snapshot does not keep it, the one case where it does not |

## Answered by the last run (2026-11-01)

Numbers: `phase2-exit-evidence.md` under "Last run". Bundles `handoff/last-xa-02`, `last-xb-02`, `last-xc-02`.

| Case | Answer | What changed |
|---|---|---|
| A text animator's static value with an expression | `p.value` is the value after it: Opacity 40 under `value + 30` read 70, and a right build failed `static` | L-61: the exporter reads `valueAtTime(0, true)` where an expression is running |
| A multi-line expression, on a keyed leaf and a static one | AE gives the text back as written, `\n` on a keyed Position and a static Scale, `\r\n` on a static Rotation | Nothing |
| A stray, changed, removed or disabled expression, set on a real project | Exit 1 with `expression` rows and no other row; `played` stays on the keys, the blocks byte-identical to the control's; one disabled reads as removed | Nothing |

## Answered by the final run (2026-11-01)

Numbers: `phase2-exit-evidence.md` under "Final run", step 1. Each bundle is `handoff/final-<name>-01`, and again `-02` on the tree the run closed on (`final-expr-03` for the expression).

| Case | Answer | What changed |
|---|---|---|
| A layer from `aeb import svg` and `aeb import lottie` | AE keeps `aeb:svg:...` and `aeb:lt:...`, the exporter reads them back, `aeb motion verify` exit 0 on both, 4 of 4 frames on both | Nothing |
| A squircle's size keyed on AE | The path keys draw around the middle, as the preview does and beside a plain rect. Exit 0, 6 of 6 frames | Nothing |
| A font added by a script | Inter Regular set and placed as an imported one, 0 substituted, 4 of 4 frames | Nothing |
| A from().to() over imported keys, a rebase on an arriving plate | The pictures are AE's: same place, same size, frames read. One frame of each fails on `» Motion Card bg`, the faint plate and the fractional precomp families below, open as they were | Nothing |
| A comp height AE rounds | 40.5 reads 41 in AE's unit, readings within 3.6e-5 px | Nothing |
| Short segments off the frame grid | 281 of 281 segments, 843 readings, 0 failures. 505 distinct reading times, worst implied time 3.3e-5 s, so the 1e-4 s stands and does not grow past it with stretch. A key at stretch 730 sits 1.233e-4 s off, inside L-47's 3.04e-4 | Nothing |
| A keyed track with an expression | `false` is the value after the expression, and a right build failed `played` | L-49: the exporter reads `true` |

## Answered by the live cases (2026-10-31)

On the tree with L-22 to L-27. Numbers: `phase2-exit-evidence.md` under "Live cases", `probes/ae-26.5-macos/REPORT.md` section 18.

| Case | Answer | What changed |
|---|---|---|
| The exit, on this tree | Passes. `handoff/motion-example-11` and `handoff/ease-matrix-11`, on the final runtime, numbers in the evidence file | Nothing |
| Frames, on this tree | Section 7: 13 of 13 on both backends. UI Card: 10 of 10 on canvaskit, 9 of 10 on skottie-native; frame 12 is `NEW` at about 5 px, lighter than AE, the same place and size | Nothing. Left for Peter, the crop is `probes/results/26.5-mac/ui-card-frame-12-badge-ae-skottie-canvaskit.png` |
| A plate fading over a high-contrast backdrop | AE fades an adjustment layer's result by its opacity | L-14 is measured now |
| The matrix export's time | 69.1, 140.4, 269.4, about 259 and 204.9 s of script from the repo, at load 6, 345, 50, 15, 10: neither the bundle's place nor the load. The channel is the part that moves. A sample shows the Composition panel redrawing through the script, about 27 percent of main-thread time. Cause of the spread not established | Nothing. Still open: the same export with the comp panel closed by a person |
| A long bake on the real engine | 1.28 ms a key, 1.9 s of 2.55 in three per-key spatial calls that changed nothing | L-29, 0.63 ms a key |
| Time remap on nested comps at another fps | The same frames as at 30, within 5 levels | This row can go, as it asked |
| Keys on a layer with a non-zero `startTime` or a stretch | `expected` and `keyTime` agree in composition seconds, 8 of 8 frames | This row can go |
| Scale above 100 on a promoted layer | It softens: 45 percent of the edge energy at 150 | `promoted-scale` row in `docs/fidelity.md`, planner untouched |
| Text animator behaviours the preview engines disagree on | Skottie matches AE on all 14 rows, lottie-web does not on Round, Smooth, partial opacity, partial tracking | `docs/fidelity.json`, probes compare with AE's digits |
| Ligatures | AE forms none by default, as the preview. `ligature = true` forms `fi`, not `->` | `ligatures` row |
| A separated Position with one dimension static | The flat track can be dropped, and stays | Nothing |
| A glyph the range's edge is inside | Half selected reads .502 ink, as every engine | `text-range-reveal` stands |
| An Offset past 100, and Start past End | Nothing selected, and swapped | Nothing |
| A line break in the count | It takes no share: the glyph after it reads .400 at Start 60 | `text-range-lines` is yes |
| Based On words through a build | The matrix's `Selector Words` passes on its `static` rows | Nothing |
| A reveal in the D1 gates | 6 of 6 frames | Nothing |
| `set` on `text.position` and `text.scale` | Reaches AE, 4 of 4 frames | Nothing |
| A rebase on a design frame | Children stay on their design rows while the card leaves | Nothing |
| A 29.97 fps comp, not a row until now | Passes. Key times are not float32: `round(fround(t) * S) / S` | L-28, the fake's model |

## Answered by the closing run (2026-10-31)

Numbers: `phase2-exit-evidence.md` under "Closing run", step 1. Each bundle is `handoff/lc-<name>-01`.

| Case | Answer | What changed |
|---|---|---|
| A remap value exactly on the nested comp's end | AE takes it and draws nothing from that frame on, as Skottie does. `lc-remap-03`, frames 29, 30, 31: 9 of 9 frames pass | L-35's `>=` stands |
| A value past the end, and below 0 | AE refuses both, `Value 4 out of range 0 to 2`, `Value -0.33 out of range 0 to 2`, and the layer fails in the run with every Node command ok. The preview was the wrong model: it draws blank | L-37: `IR_VALUE_RANGE` at lint, a bake stops at the end, the fake refuses |
| A stretched precomp under a remap | Keys in composition time on AE too: the clock read +7, +15, +29 px at frames 14, 30, 59 for 0 to 30 over 60 frames at stretch 200. 9 of 9 frames | Nothing |
| A rig above a stencil with its children below | AE's parent link crosses the stack and the corners stay clipped. 9 of 10 frames, frame 66 failing, see below | Nothing |
| An exit keyed on a rig before `parentTo` | L-30 holds on AE: design on 0 to 60, gone by 84, the frames read. 8 of 10, frames 70 and 76 failing, see below | Nothing |
| `aeb verify --against ae` with a rig and a promoted group | Every text passes, so L-33's band says nothing on a keyed chain. 7 of 10: frame 12 is the row below; frames 36 and 44 read the same numbers with no rig (`lc-fade-ctl-01`), a white plate at 70 and 30 percent on a near-white page, so not the chain | Nothing. Open |
| A selector on an empty text | Builds, 22 of 22 layers, frames pass, draws nothing, exports, `aeb motion verify` exit 0, 2 tracks, 4 keys, 49 comparisons | Nothing |

| Rows new to AE, 37 of them, dashes and gradient keys among them | All pass on `handoff/ease-matrix-40`, read one row at a time, except what L-38 found on `Tile Center` and `Raw Point` on the first pass | L-38 |
| `timing.walkMs` from `$.hiresTimer` | Positive on every export, 0.1 to 5.5 s | Nothing |
| The matrix export at 797 cells | 387.3, about 389 and 598.0 s, near what polish expected and with the same unexplained spread | Nothing |

**A collapsed-off precomp on a fractional position.** The frames that fail in the two rig bundles read a 1 px hairline: tile top at y 35.14 reads rows `238 / 251` in AE and `244 / 250` in the preview, centroid 0.525 to 0.751 px against the gate of 0.5, and the frame holding the rig on a half pixel fails the window at 29 of 28. Every frame with the rig on a whole pixel passes. AE rasterizes the CT-off tile and resamples it, the preview draws the vector, the family of `promoted-scale`. No gate moved, and these frames still fail, because neither bundle is part of the exit. Worth a `docs/fidelity.json` row.

## Left as they were, on purpose

- Zero tangents and `spatialAutoBezier: false` are still asked for on every spatial key, though they equal p04's defaults. p04's defaults come from one machine, and an AE preference may change what a new spatial key gets (unmeasured). `AEB.writeKeys` reads each one and writes only what differs, since p34 put the three calls at 0.95 ms a key: the build stays deterministic on any preference.
- `setSpatialContinuousAtKey` is only called with false (6.5 step 7). A block naming true relies on the measured default true.
