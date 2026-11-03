SUMMARY: All seven probes ran on real AE 26.5, one script at a time, with no modal and no fatal script error. I added one companion script, p53b_style_remove, because it tries a command id by guess. Section 22 is in REPORT.md before the "Launcher requirement" heading. p49, p51 and p52 were rerun as cases were added, and the results are from each script's final form. AE is idle and answers events, with no osascript alive. It sits on the saved p55 project, whose file is in the deleted staging folder. Nothing outside the three allowed paths was touched, apart from the runner's gitignored .aeb/probe report, and nothing was committed. The Copy and Cut runs replaced AE's clipboard. The findings that bear most on a ruling: Edit Clear (21) and Remove All (3744) do reach a layer style; a project import renumbers every id; a refused remap write leaves a key; a clamped remap keyValue is a read, not a change; AE keeps seconds across a rate change, not frames; and a boxTextPos write takes unless it is [0,0].

## p49_attrs: blendingMode on a camera and each light
Measured. It reads undefined with typeof undefined and does not throw, on camera, spot, parallel, ambient and point. A write does not throw and reads back 5220 on the same wrapper, an expando, and after reopen it reads undefined.
[layers, blendingMode_write_on_camera_and_lights, reopened_kinds]

## p49_attrs: What reads on each kind of layer, and defaults
Measured, 0 of 494 rows differ after reopen. Undefined on camera and light: threeDLayer, threeDPerChar, quality, samplingQuality, frameBlending, frameBlendingType, preserveTransparency, effectsActive, motionBlur, guideLayer, audioActive, audioEnabled, timeRemapEnabled, hasAudio, isTrackMatte, hasTrackMatte, trackMatteType, collapseTransformation, canSetCollapseTransformation, canSetTimeRemapEnabled, isNameFromSource. lightType throws off a light. cameraOption and lightOption are PropertyGroups on their own kind and undefined elsewhere. AV defaults: NORMAL, BEST, BILINEAR, NO_FRAME_BLEND, NO_AUTO_ORIENT, effectsActive true, audioEnabled true. collapseTransformation is true on shape and text only. canSetTimeRemapEnabled is true only on a precomp.
[layers, top_groups, reopened_kinds]

## p49_attrs: label default and top-level groups by kind
Measured. label differs by kind: camera 4, light 6, null, solid, adjustment and text 1, shape 8, precomp 15, footage 5, comp 15. Camera groups: Marker, Transform, Camera Options. Light groups: Marker, Transform, Light Options, so no Layer Styles, Effects or Masks group. AV has 15 groups, shape 11, text 10.
[layers, top_groups, comp_defaults]

## p49_attrs: CompItem defaults and which take a write
Measured, held after reopen. Defaults: motionBlur false, frameBlending false, pixelAspect 1, shutterAngle 180, shutterPhase 0, displayStart 0, dropFrame false, resolutionFactor [1,1], preserveNested both false, renderer ADBE Advanced 3d, renderers Advanced 3d, Calder and Ernst, samples 16 and 128, label 15, comment empty, hideShyLayers false, draft3d false. All writes take except two: renderers throws read-only, and draft3d is accepted and reads false. displayStartTime and displayStartFrame are one setting.
[comp_defaults, comp_writes, reopened_comp]

## p49_attrs: Mask attributes
Measured. Defaults: rotoBezier false, FFO_SMOOTH, SAME_AS_LAYER, locked false, inverted false, ADD. color cycles per mask, three masks read three colors. All writes take and hold after reopen. A new mask holds the layer's rectangle. In the first run, adding a mask invalidated a reference held to an earlier one.
[mask_defaults, mask_writes, reopened_mask]

## p49_attrs: Marker attributes
Measured. Defaults: strings empty, eventCuePoint true, label 0, protectedRegion false, duration 0, params {}. Every write survives a read back on layer and comp markers and after reopen. Parameters come back as strings: 2 reads "2".
[marker_defaults, marker_read_layer, marker_read_comp, reopened_marker_layer]

## p49_attrs: TextDocument members and writes
Measured, 61 members on point and box, 7 methods. Take through setValue: fauxBold, fauxItalic, horizontalScale, verticalScale, firstLineIndent, startIndent, endIndent, spaceBefore, spaceAfter, baselineShift, tsume, leading, autoLeading, ligature, kerning, digitSet, direction. Throw read-only: superscript, subscript, allCaps, smallCaps, boxOverflow; these flags are written through fontBaselineOption (FONT_FAUXED_*) and fontCapsOption. composerEngine refuses LATIN_CJK. leading turns autoLeading false, and autoLeading false alone leaves leading 0.00999999977648. kerning turns autoKernType to NO_AUTO_KERN.
[text_writes_point, text_writes_box, text_enums]

## p49_attrs: Two styles, per-run read
Measured. characterRange exposes per-run values, 50 members. Each range reads its own value, a range over a mix reads undefined, and the document reads the first character. Held after reopen. 25 members are per run; the paragraph members (indents, spaces, direction, justification, leadingType, autoHyphenate, everyLineComposer, hangingRoman) take on both runs through a range. leading, kerning, autoKernType, strokeColor and lineOrientation also read undefined with no mix.
[two_read, reopened_two, run_writes, run_reflect]

## p49_attrs: boxTextPos, and setValue of a document as read
Measured. boxTextPos writes take and the text moves at [10,10], [-100,-50], [-150,0] and [0.5,0.5]; only [0,0] reads unchanged. A setValue of an untouched document moves the default fill once, 0.92156898975372 to 0.92156994342804 (2^-20), then 0 changes on four more trips. Written colors do not move.
[box_pos_cases, noop_setvalue]

## p50_remap: Keys on enabling Time Remapping
Measured. Two LINEAR keys, (0,0) and (duration, duration), to the bit: 3.2000000000000002, 0.29166666666666669, 33.400066733400067, 1.6666666666666667. Duration less last value is 0 on all four, not one frame. outPoint equals duration. In a 30 fps host, the 29.97 comp's last key time reads 33.400065104166664, 1.63e-6 early, with the value exact. maxValue is the nested duration and hasMin and hasMax are true. A rate of 30000/1001 reads frameRate 29.97003173828125 with frameDuration 1/29.97.
[enable_n96_30, enable_n7_24, enable_n1001_2997, enable_n100_60, enable_n1001_ntsc]

## p50_remap: Shorten the nested comp below the last key, reopen, lengthen
Measured for reads; that the file keeps the old values is inferred. Key times are kept, and keyValue, valueAtTime and maxValue all clamp to 0.5: (1, 2.5) reads (1, 0.5) and (3.2, 3.2) reads (3.2, 0.5). The remapped layer's outPoint stays 3.2; a control's reads 0.5. The same after reopen. Lengthened back after that reopen, 2.5 and 3.2000000000000002 return to the bit and the control's outPoint returns to 3.2.
[short_after, short_reopened, short_lengthened_again]

## p50_remap: Lengthen past the last key
Measured. Keys do not move, maxValue follows the nested duration, and outPoint stays 1 on the remapped layer and on the control.
[long_after, long_reopened]

## p50_remap: A remap key past the duration
Measured. A value past the duration or negative is thrown: Value 5 out of range 0 to 3.2. The throw still leaves a new key at that time with the curve's value: setValueAtTime(1, 5) leaves (1, 1), and setValuesAtTimes([0.5, 1.5], [7, -2]) leaves (0.5, 0.5). A key past the duration in time is accepted: (10, 1), outPoint stays 3.2, valueAtTime(10) reads 1.
[past_value_new_time, past_value_negative, past_valuesAtTimes, past_time, past_reopened]

## p51_paths: setValue with 1, 0 and 2 vertices, closed and open
Measured, the same after reopen. 1 and 2 vertices are taken on shape and mask paths. s.vertices = [] throws, but new Shape() holds 0 vertices and setValue takes it, reading 0. A shape path never written holds 0 vertices; a mask path holds the layer's rectangle.
[s_n1_closed, s_n2_closed, s_n0_closed, s_empty_new, m_empty_new, reopened_static]

## p51_paths: Keys with 12 and 13 vertices
Measured, the same after reopen. Taken as they are, by setValueAtTime and setValuesAtTimes, on shape and mask; counts read 12 and 13. Between keys valueAtTime reads the higher count, on each key its own. Closed and open keys are both kept, and between them the first key's flag reads.
[s_key_12_13, m_key_12_13, s_key_13_12, s_key_closed_open, reopened_keyed]

## p51_paths: Where a key write rewrites an earlier key
Measured, the same after reopen. 1 then 2 turns key 1 into 2 vertices, 2 then 1 turns key 1 into 1, and 12 then new Shape() turns key 1 into 0. 1 then 1, 1 then 3, 2 then 3, 3 then 4 and 1 then 13 keep both.
[s_pair_1c_2c, s_pair_2c_1c, s_empty_key, m_empty_key, m_pair_1c_13c]

## p51_paths: A key of another count copied in, and mask noise
Measured. A 5-vertex key on a track of 8 is taken at a new time (8, 5, 8) and replaces at a key's own time (8, 5, 5). Mask into shape and shape into mask are taken. A mask vertex written 240 reads 240.000030517578 where a shape path reads 240.
[paste_shape, paste_mask, paste_cross]

## p52_ids: Id reuse
Measured. Layers and items share one counter and a comp takes 12 ids. Ids are never reused: after deleting 18 the next are 19 and 20; after deleting 20, 19 and 17 with a reopen, 21 and 22. Comps: after deleting 25 comes 37; after deleting 49 and 37 with a reopen, 61 and 73.
[reuse_layer, reuse_comp]

## p52_ids: Project import
Measured. Every comp, layer, folder and footage id is new: 13 reads 33, 1 reads 51, layers 33 to 26 read 34 to 39 top down, so the order reverses. Ids continue from B's counter and collide with nothing in B, and B's own ids do not move. Comments, comp comments, markers with parameters and protectedRegion, keys, parent and matte all survive verbatim. A second import is a second copy, ids 67 to 99, with one token on two layers. Into an empty project ids restart at 3, none A's own. A's recorded id 30 is B's own precomp layer there. 0 of 12 items differ after reopen.
[A_before, B_after_import_1, B_after_import_2, B_after_reopen, empty_after_import]

## p52_ids: reduceProject
Measured. Returns the count removed, 4 and 1, with no dialog. Ids of what stays do not move and the counter runs on.
[reduce_one, reduce_two]

## p52_ids: Copy, Paste, Cut through executeCommand
Measured with AE in the background, comp in the viewer, layer selected. Copy 19, Cut 18 and Paste 20 all work. Same comp: orig 2, new id 31, comment and marker kept, placed above and selected. Other comp: orig, id 32, not numbered. Cut then Paste: the id does not come back, 27 reads 34 and 29 reads 36. Copy, delete, Paste: 26 reads 38. Undo 16 of a delete restores id 39 with comment and marker. findMenuCommandId("Undo") gives 2371, which restored nothing. A pasted child points at the pasted parent.
[paste, menu_ids]

## p52_ids: A duplicate's name when never set, and comp.duplicate
Measured. Not numbered on a precomp, solid, footage or null layer, nor on a layer named then cleared, and the copy reads isNameSet false too. Numbered on camera, light, shape, text and set names: Camera 2, cam 2, Light 2, Shape Layer 2, words 2, given 2. comp.duplicate is numbered: src_comp 2, 3, 4.
[dup_names]

## p52_ids: replaceSource, fixExpressions false
Measured. Comment, marker, keys and id are all kept. An unset name follows the new source; a set name stays. Remap keys stay. A solid's layer takes the new duration, out 4 reads 3.
[replace_source]

## p53_styles: Every style's leaves
Measured. 97 leaves, 110 rows with groups, identical on a solid, with all nine on, on a shape layer and on text, and the same values unapplied. Every leaf reads enabled true, canSetEnabled false, isModified false. The full defaults table is in REPORT section 22. gradient on Outer Glow, Inner Glow and Gradient Overlay is NO_VALUE and its value throws. Pattern Overlay has no command and was read unapplied.
[never_tree, style_dropShadow, style_innerShadow, style_outerGlow, style_innerGlow, style_bevelEmboss, style_chromeFX, style_solidFill, style_gradientFill, style_frameFX, all_tree, shape_tree, text_tree]

## p53_styles: Edit Clear on a selected style group
Measured; this is a script's selection and menu command, not the Delete key. id 21 works. The group reads enabled false, canSetEnabled false, active false, isModified true, values kept (distance 33). Its sibling is untouched. Clearing the Layer Styles group clears them all.
[clear_with_layer, clear_group_only, clear_top, reopened]

## p53b_style_remove: The rest of a delete, and Layer Styles Remove All
Measured. A style at its defaults, cleared, reads as never applied, except that Layer Styles above it stays enabled true. A write in a cleared style throws hidden, and enabled = true throws. Applied again, it returns with its values (33, red). 2072 is Effect, Remove All, and did nothing. Layer Styles Remove All is 3744: every style goes and every value resets, distance 33 reads 5, reading exactly as never applied, across a reopen.
[default_cleared, again, off_then_cleared, remove_all, reopened]

## p54_rate: Rate change, keys and markers
Measured. AE keeps seconds and does not snap to the new frame grid. Times go to the nearest tick of the new rate, worst 0.40 of a tick at 24 and 0.50 at 29.97. 30 to 60 moves nothing. Back at 30 it is not exact: 1.2345052083333334 reads 1.23447265625 and 67/30 reads 2.23330078125, one tick (3.26e-5 s) early at stretch 100 and 200. Stored eases do not change; LINEAR chords are derived again.
[to_60, to_24, to_2997, back_to_30, reopened]

## p54_rate: Rate change, values
Measured; cause unknown. At stretch 50 only, a key's value moved: Rotation 30 read 30.000834259673006 at 29.97, and back at 30 the next key read 60.000651045470718, Position likewise. Every other layer's values stayed to the bit.
[to_2997, back_to_30]

## p54_rate: Rate change, layer timing, comp fields, nested comp
Measured. startTime, in, out and stretch do not move. Comp duration, work area and playhead snap upward to whole frames: 10 s reads 10.01001001001001 at 29.97, and the playhead 46/30 reads 37/24 at 24; all return at 30. The nested comp and a control comp read the same at every step. Remap values stay, and remap times move as any key does: 3.2000000000000002 reads 3.1999918619791665 at 24 with its value unchanged. Reopen matches back_to_30 to the bit.
[to_24, to_2997, back_to_30, reopened]

## p55_comp_delete: comp.remove() on a used comp
Measured, the same after reopen. No refusal and no dialog. The layer goes with it: 6 layers read 5, its comment and id are gone, and the others keep their ids. A held reference throws Object is invalid. Left behind: a child loses its parent with values kept; a consumer reads hasTrackMatte false with trackMatteType still ALPHA; a Set Matte param reads 1, its own index; an expression keeps its text and expressionEnabled true with an expressionError, and Position falls to static. No layer is left with no source.
[one_after, one_held_layer, reopened]

## p55_comp_delete: Used by two comps, and related cases
Measured. All layers go: h1 3 reads 1, h2 2 reads 1. In a chain a in b in c, deleting b removes c's layer and a stays, unused. Undo 16 restores comp id 112, layer id 136 and comment. A solid's source.remove() does the same to its layer, and the Solids folder stays.
[two_after, chain_after, undo_restored, solid_after]

## SURPRISES
- contracts section 2 and REPORT p46 say boxTextPos writes are accepted and ignored. That is wrong: p46 only tried [0,0], which is the one ignored value. Other values take and move the text (p49 box_pos_cases).
- P3-28's first step, the Layer.id on record, holds only inside the project it was built in. A project import renumbers every comp and layer with tokens and markers verbatim, and A's old numbers can then sit on other layers (id 30 is B's own layer). A human layer's ae: id derived from its AE id changes on an import too.
- An import makes one token on two layers with no copy made inside the project, and imported ids run in reverse stack order, so P3-23's reading that a copy is the higher id does not hold there.
- P3-28's step that keeps a name before the count finds nothing on a copy of a precomp, solid, footage or null layer: AE does not number those, so original and copy read the same name. A paste into another comp is not numbered either.
- Contracts and REPORT 21 say a human's delete is unread and Remove All (2072) did nothing. 2072 is Effect, Remove All. Layer Styles Remove All is 3744, and it resets every value to default, reading as never applied. Edit Clear (21) on a selected group keeps the values, and they return on re-apply. The enabled || canSetEnabled test reads all three absent states the same.
- A refused write is not atomic: a thrown remap setValueAtTime or setValuesAtTimes still leaves a key at that time with the curve's value, and it survives a save.
- keyValue on Time Remap is a clamped read: shortening a nested comp changes the read of every key above the new length with no key touched, and lengthening restores the stored values, across a reopen. An export taken between reads a change the file does not hold.
- P3-29's rescale of a comp's frame fields assumes one behaviour; AE has three. Key and marker times keep seconds and land on the nearest tick of the new rate. Comp duration, work area and playhead snap upward to whole frames (10 s reads 10.01001001001001 at 29.97). Layer start, in and out do not move. A trip back to 30 is not exact, one tick off.
- A rate change moved a key's value at stretch 50 (30 read 30.000834, later 60 read 60.000651) with no human on the key, where the noise model assumes values do not move. Cause not read.
- Writing a keyed path can rewrite the key before it: 1 then 2, 2 then 1, and 12 then new Shape() all change key 1. A setPath op is not a write to one key on paths of 0 to 2 vertices.
- setValue of a document as read moves AE's default fill by 2^-20 once, so a text op that writes back changes fillColor on a layer it did not mean to.
- autoLeading false alone leaves leading 0.01: the two must be written together.
- AEB.X.nameOf returns String(value), so the exporter's flags.blend is the string undefined on a camera or a light, with no throw for the try to catch.
- AEB.X.RUN_FIELDS reads 4 of 25 per-run members, so a human's run-level bold, italic, scale, shift or caps reaches no field. superscript, subscript, allCaps and smallCaps are read-only, and are written through fontBaselineOption and fontCapsOption.
- The expression after a comp delete reads expressionEnabled true while expressionError says disabled.
- findMenuCommandId("Undo") gives 2371, not the 16 p44 used, and running 2371 restored nothing. draft3d accepts a write and reads false.
- A comp asked for at 30000/1001 reads frameDuration 1/29.97, so 1001 frames read 33.400066733400067 and not 33.400033.

## NOT MEASURED
- A real Delete key or a drag in the AE UI. Edit Clear is run from a script on a group the script selected.
- The Composition Settings dialog. The rate change here is comp.frameRate.
- What the bytes of an .aep hold for a clamped remap key. That the file keeps the old value is inferred from the values returning on lengthening.
- What a frame shows with a remap key past the duration, or with a last remap key moved under the nested duration.
- A remap on a live stretched layer (L-38 and L-40 together, still open from section 20).
- Why a key's value moved at stretch 50.
- Rates of 59.94 and 23.976 under a rate change.
- Copy and paste with AE frontmost or the Timeline panel focused. They ran in the background and worked.
- A layer with audio.
- CharacterRange.pasteFrom.
- A Character panel state other than this machine's. MyriadPro 36 and fill 235/255 are taken to be panel state, inferred.
- What command 3744 is named. It was found as the neighbour of Show All (3743) and identified by its effect.

## FILES
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/REPORT.md
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p49_attrs.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p50_remap.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p51_paths.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p52_ids.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p53_styles.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p53b_style_remove.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p54_rate.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/ae-26.5-macos/scripts/p55_comp_delete.jsx
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p49_attrs.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p50_remap.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p51_paths.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p52_ids.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p53_styles.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p53b_style_remove.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p54_rate.json
- /Users/peterhootman/Apps_Claude/aebridge/probes/results/26.5-mac/p55_comp_delete.json
