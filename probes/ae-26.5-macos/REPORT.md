# After Effects 26.5 live probe suite: results

Machine: Adobe After Effects 2026, `app.version = 26.5x89`, `app.buildNumber = 89`, ExtendScript `$.version = 4.5.6`, `$.os = Macintosh OS 26.5.1/64`. Scripts were launched with `osascript ... DoScriptFile` while AE stayed in the background (frontmost app before and after every run was "Claude"; AE never came forward). The preference `Pref_SCRIPTING_FILE_NETWORK_SECURITY` read `0` (off) for the whole suite and was never changed.

Layout of this directory:

- `scripts/evidence.jsx`: shared evidence channel (ES3). Results are serialized to ASCII JSON by a hand-written `toJSON`, cut into chunks of at most 200 characters (never split next to a space, because AE trims whitespace at the ends of item names), stored as project folders named `PROBE:<probe>:<index 000>:<chunk>` plus a `PROBE:<probe>:END:<count>` folder, then `app.project.save(File)`.
- `scripts/p01..p12*.jsx`: the probes. `scripts/run.sh` lints each file (`lint.mjs`: acorn `ecmaVersion: 3` parse plus checks for raw non-ASCII, U+2028/U+2029 (escaped or raw), arrows, const/let, trailing commas) and runs it through `osascript` inside an AppleScript `with timeout` block, waiting for the AE script to exit (no shell kill; see the launcher requirements below).
- `extract.mjs`: RIFX walker; finds the `Utf8` chunks that start with `PROBE:`, groups by probe name, reorders by index, verifies against the END count and writes `results/<probe>.json`. It also pulls every `<prop.map` XML blob that follows an `ADBE Vector Grad Colors` tdmn and lists its color and alpha stops per layer (`results/<probe>.gradients.json`).
- `png.mjs`: dependency-free PNG decoder (zlib inflate, filters 0-4) used to sample pixels. `summarize.mjs`, `render_tables.mjs`, `dumpgrad.mjs`: helpers. `data/`: generated `.ffx` files, payload `.jsx` files, `test.svg`. `results/`: JSON, PNG and small `.aep` files.

Confidence legend: **measured** = read back from AE or from rendered pixels / saved project bytes; **inferred** = follows from measured values but not directly observed; **failed** = could not be run.

## 1. channel (p01_channel)

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Does the folder-name evidence channel survive save + RIFX extraction? | Yes. 8/8 chunks reassembled, JSON parsed, 1451 chars. A 380-char printable-ASCII string, a string holding e-acute, an em dash, two CJK ideographs and an emoji (all escaped as `\uXXXX` in the folder names, so the .aep stays ASCII) and nested arrays/objects round-tripped byte-exact. | `results/p01_channel.json`, `results/p01_channel.aep` | measured |
| Folder name length limit | A 300-character folder name reads back with length 300 (no truncation). AE trims leading/trailing spaces (seen in p02 as `"ADBE Vector Graphic- Stroke"` when a chunk boundary fell on a space; the chunker now avoids that). | p01 `folder_name_len_set_300_readback`, p02 first run | measured |
| app.version / $.version / $.os / JSON | `26.5x89` / `4.5.6` / `Macintosh OS 26.5.1/64`; `typeof JSON`, `Array.prototype.map`, `Object.keys` are all `"undefined"`. | p01 | measured |
| Write preference | `getPrefAsLong("Main Pref Section","Pref_SCRIPTING_FILE_NETWORK_SECURITY") = 0`. `File.open("w")` throws `ReferenceError: Permission denied (is Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network enabled?)` and leaves a 0-byte file. `app.project.save(File)` and `comp.saveFrameToPng` work regardless. | p01 `ERROR_file_write_test`, `results/write_test.txt` (0 bytes) | measured |
| activeItem state | `null` right after `app.newProject()` and still `null` after `items.addComp()`; becomes the comp only after `comp.openInViewer()`. | p01 | measured |
| app.buildNumber | exists, `89`. `$.fileName` inside an included script is the absolute path of the running script; `#include "evidence.jsx"` resolves relative to the script's folder with `$.includePath = ""`. | p01 | measured |
| saveFrameToPng timing | The PNG is written asynchronously: `File.exists` is false immediately after the call and true a few hundred ms later (all PNGs existed by the end of the run). | p02 first run `png_*: missing` vs files on disk | measured |

Implications for the bridge: the folder channel is a reliable, write-permission-free return path (about 170 bytes of payload per folder; a 36 KB result used 182 folders with no problem). Never split chunks next to whitespace. Do not poll a PNG's existence synchronously inside the script.

## 2. gradients (p02_gradients)

Setup: 18 `.ffx` files generated with `gen_ffx.py` (`scripts/gen_probe_ffx.py`), each with a distinctive stop-0 red channel (`k/20`) so the saved project reveals which file landed where. One 240x160 comp per case, white solid under the shape layer. All applies used `comp.openInViewer()` (except case I), deselect everything, select only the target PropertyGroup, `layer.applyPreset(file)`, deselect. Grad Colors read-back is from the saved `.aep` (`results/p02_gradients.gradients.json`, 23 blobs).

| Case | Structure / file | numLayers before -> after | Grad Colors read back (stop 0 r) | PNG |
|---|---|---|---|---|
| A2 / A7 | Group 1 > [Rect, G-Fill]; path says G-Fill tdix 1; 2 and 7 stops | 2 -> 2 | 0.05 / 0.10 = the applied files; 7-stop positions `0, .1667, .3333, .5, .6667, .8333, 1`, alphas `1,.5,1,.5,1,.5,1` exactly as written | `p02_A2.png`, `p02_A7.png` |
| B2 / B7 | Group 1 > [Rect, Stroke, G-Fill]; tdix 2 | 2 -> 2 | 0.15 / 0.20 | `p02_B2.png`, `p02_B7.png` |
| C2 / C7 | Group 2 (group tdix 1) > [Rect, G-Fill] | 2 -> 2 | 0.25 / 0.30 | `p02_C2.png`, `p02_C7.png` |
| D2 / D7 | Group 1 > [Rect, G-Stroke]; G-Stroke path | 2 -> 2 | 0.35 / 0.40 | `p02_D2.png`, `p02_D7.png` |
| E2 | wrong tdix (points at index 0 = the Rect) on structure B | 2 -> 2 | 0.45 (landed in the selected G-Fill anyway) | `p02_E2.png` |
| E7 | wrong group tdix 3 + wrong parent matchName `ADBE Vector Graphic - Fill` tdix 7 | 2 -> 2 | 0.50 (still the selected G-Fill) | `p02_E7.png` |
| F0 | raw AEUX CC 2014 template bytes with the `points[i].rampPoint` placeholders unsubstituted | 2 -> 2, no error | no Grad Colors blob at all for `L_F0` (AE ignored the stream; untouched default streams are not serialized) | `p02_F0.png` shows the default white-to-black gradient |
| F1 / F1a | AEUX template with placeholders substituted the AEUX way (25-byte floats, sizes untouched, trailing XMP junk kept), on structure B (path matches) and on structure A (index mismatch) | 2 -> 2 | 0.55 / 0.55 | `p02_F1.png`, `p02_F1a.png` |
| G2 | Start `[-90,-50]`, End `[90,50]`, Type 2 (radial) set via setValue BEFORE applyPreset | 2 -> 2 | 0.60; after apply Start/End/Type read back unchanged `[-90,-50] [90,50] 2` | `p02_G2.png` (radial) |
| H2 | nothing selected (no layer, no property) | **2 -> 3**: a new `Shape Layer 1` appeared and received the gradient (0.65); `L_H2` untouched | `p02_H2.png` |
| I2 | comp NOT open in the viewer (activeItem was another comp) | 2 -> 2 | 0.70 (works) | `p02_I2.png` |
| J2 | the `ADBE Vector Grad Colors` property itself selected instead of the G-Fill group | 2 -> 2 | 0.75 (works) | `p02_J2.png` |
| K2 | G-Fill-pathed file applied with a G-Stroke selected (the AEUX practice) | 2 -> 2 | 0.80 in the G-Stroke | `p02_K2.png` |
| L2 | unsorted stops (pos 1.0 listed first) | 2 -> 2 | AE re-sorted: stop 0 = pos 0 `[0,0.85,1]`, stop 1 = pos 1 | `p02_L2.png` |
| M2 / O2 / P2 / Q2 | layer selected, NO property selected (a2 on A; a2 on B where tdix 1 is the Stroke; c2 with group tdix 1 on a one-group layer; a2 on a G-Stroke-only layer) | 2 -> 2, no error | **a new `Group 2` containing only a new G-Fill was appended** to Root Vectors and received the gradient; the existing G-Fill/G-Stroke untouched | `p02_M2..Q2.png` |
| N2 | layer-only selection + path whose leaf matchName is `ADBE Vector Graphic - Fill` | error `internal verification failure, sorry! {unexpected match name searched for in group}`; a `Group 2` with a plain Fill was still appended | p02 `case_N2_layerOnly` | measured |

Other measured facts:

- `ADBE Vector Grad Colors`: `propertyValueType = NO_VALUE`, `canSetValue = undefined`, `canVaryOverTime = true`, `value` throws `Can not get or set a value from this property ... PropertyValueType.NO_VALUE`, `setValue` throws the same, `expression` throws `Can not set expression or expressionEnabled on this property`, but **`addKey(0.5)` succeeds** (`numKeys = 1`). Its default Start/End are `[0,0]`/`[100,0]`, Type 1 (linear). G-Fill children in order: Blend Mode, Composite, Fill Rule, Type, Start Point (TwoD_SPATIAL), End Point (TwoD_SPATIAL), Highlight Length, Highlight Angle, **Scale (TwoD)**, **Rotation (OneD)**, Colors, Opacity (Scale and Rotation are new vs the guide).
- A keyed Colors stream serializes with `LIST(list){ lhd3[52], ldat[64] }` before `GCky`, so one no_value keyframe = a 64-byte ldat record (answers the "exact ldat size" question).
- `applyPreset` takes 5-23 ms. AE stayed in the background throughout; no window came forward; the Composition panel does not need focus.
- ExtendScript gotcha hit while building structure C: after `addProperty("ADBE Vector Group")` adds Group 2, the previously held references to Group 1, its Contents and its Fill all throw `ReferenceError: Object is invalid`. Re-fetch by index after adding siblings.

Implications for the bridge: the tdsp path inside the `.ffx` is irrelevant when a G-Fill/G-Stroke (or its Colors child) is selected; AE writes the Colors stream into the selection. One generated file per gradient is still right (the XML carries the stops), but the `tdix` values do not need to match the structure, so a single path template (the AEUX one) is safe for every fill index and group index. The failure signatures are: `numLayers` grows by one (nothing selected) or `Root Vectors Group.numProperties` grows by one (layer selected, property not). Check both. Never use the raw placeholder template. Stops may be emitted unsorted. `app.activate()` / viewer focus are unnecessary.

## 3. text-metrics (p03_text)

Fonts found: 213 families / 589 fonts via `app.fonts.allFonts`; probe used Helvetica, Georgia and Zapfino (large ascender), sizes 24 and 64, text `"Hxg\nline two"`, box 300x150. `results/p03_text.png` draws the measured first baseline (blue), `sourceRectAtTime` (red) and the text box (green) over the glyphs; the lines sit exactly on the glyph baselines.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Default placement of `addText` / `addBoxText` | Both: Position = comp centre `[450,350,0]`, Anchor `[0,0,0]`. Point text: the layer origin is the START OF THE FIRST BASELINE (`baselineLocs[0..1] = [0,0]`). Box text: the box is centred on the anchor, `boxTextPos = [-w/2, -h/2]` (`[-150,-75]` for 300x150, `[-150,-50]` for 300x100). | `defaultPlacement`, `m_*` | measured |
| baselineLocs | 4 numbers per composed line `[x0,y0,x1,y1]`. Point text Helvetica 64: `[0,0,113.81,0, 0,76.8,217,76.8]` (line 2 at y = leading). Box text Helvetica 64: `[-150,-28.98,-36.19,-28.98, -150,47.82,67,47.82]`. | `m_Helvetica_64` | measured |
| Box top -> first baseline (ASCENT default) | Helvetica 17.26 @24, 46.02 @64 (0.719 em); Georgia 18.14 / 48.38 (0.756 em); Zapfino 40.56 / 108.16 (1.69 em). Per-font constant fraction of the size. | `boxTopToFirstBaseline` | measured |
| `boxFirstBaselineAlignment` offsets (Helvetica 64 / Georgia 64 / Zapfino 64) | ASCENT 46.02 / 48.38 / 108.16; CAP_HEIGHT 45.95 / 44.35 / 74.78; EM_BOX 54.95 / 54.17 / 67.52; LEADING 76.8 / 76.8 / 76.8; LEGACY_METRIC 71.78 / 68.78 / error; MINIMUM_VALUE_ASIAN -8.94 / -5.79 / 40.64; MINIMUM_VALUE_ROMAN 0 / 0 / 0; TYPO_ASCENT 48 / 48.41 / 108.32; X_HEIGHT 33.47 / 30.78 / 35.2. | `box_firstBaselineAlignment_offsets` | measured |
| `boxFirstBaselineAlignmentMinimum` semantics | It is an absolute offset, not a floor: 40 -> first baseline 40 px below the box top; 10 -> 10 px (below the 46 px ascent); 0 -> back to the ASCENT value. `boxFirstBaselineAlignment` still reads ASCENT. | `box_firstBaselineMinimum` | measured |
| sourceRectAtTime | Point text reports the INK box in layer space (Helvetica 64: top -45.91, left 4.28, w 209.94, h 123.89). Box text ALSO reports the ink, not the box (same w/h, top -74.89, left -145.72). Changing the anchor to `[40,-30]` changes neither sourceRect nor baselineLocs. | `sourceRect`, `point_afterAnchor40m30` | measured |
| `leading` and `autoLeading` | With autoLeading true, `leading` reads 1.2 x size (28.8 / 76.8), NOT 0 as the guide says. Setting `leading = 96` makes `autoLeading = false` (the guide's "sets autoLeading to true" is a typo) and the baseline pitch becomes 96. Setting `autoLeading = true` again restores 76.8. | `box_afterLeading`, `box_autoLeadingRestored` | measured |
| `"\n"` in `td.text` | `"\n"`, `"\r"` and `"\r\n"` all read back as a single `\r` (13) and compose 2 lines; `"\u0003"` is kept (3) and also breaks the line; U+2028 is kept as a glyph and does NOT break (1 line). `addText("x\ny")` reads back `120,13,121`. | `newline`, `addText_newline_readBack` | measured |
| `addBoxText([w,h], text)` second argument | Accepted; the text is set (`Hxg\rline two`). | `addBoxText_2arg` | measured |
| Bogus PostScript name | `td.font = "NoSuchFont-BogusPS"` then setValue: `font` reads back the bogus name, `fontObject.isSubstitute = true` immediately (same script run), `postScriptName` = the bogus name, `familyName = "NoSuchFont"`, `getFontsByPostScriptName(bogus).length = 1`. | `bogusFont` | measured |
| composedLineCount | Available; Zapfino 64 in a 300x150 box composes only 1 line (second overflowed). | `m_Zapfino_64.box` | measured |
| Installed font object facts | Helvetica: `/System/Library/Fonts/Helvetica.ttc`, Georgia and Zapfino under `/System/Library/Fonts/Supplemental/`; `technology` enum 12413, `type` 12613 (TrueType collection) / 12619 (TrueType). | `fontObject_*` | measured |

Implications for the bridge: for point text, place the layer with Position = (Figma baseline start) and Anchor 0; for box text, set `boxTextPos`/box size and expect the first baseline at `boxTop + ascent(font) x size` with ASCENT, or pin it exactly with `boxFirstBaselineAlignmentMinimum` (absolute px offset from the box top, which is the simplest way to reproduce Figma's half-leading first baseline). Always write `\r` for paragraph breaks, set `leading` then expect autoLeading false, and treat `isSubstitute` as a same-run font-availability check.

## 4. ease-units (p04_ease)

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| KeyframeEase.speed unit, OneD | Value units per second: Opacity 0->100 over 1 s reads out-speed 100; 100->50 over 2 s reads -25. Default influence on LINEAR keys reads 16.667. | `opacity.linear_default` | measured |
| TwoD/ThreeD spatial (Position) | `ADBE Position` on a 2D shape layer has `propertyValueType = ThreeD_SPATIAL` and 3-element values `[x,y,0]` (`threeDLayer = false`). Speed = px/s along the path (0->100 px over 2 s reads 50). `setTemporalEaseAtKey` needs exactly 1 KeyframeEase per side (2 elements -> `Value array does not have 1 elements`). | `position.default`, `setEase_2elem` | measured |
| Scale (ThreeD) | Needs exactly 3 eases per side (1 or 2 -> `does not have 3 elements`); per-dimension values read back independently (30/40/50 in, 60/70/80 out). | `scale` | measured |
| COLOR | Exactly 1 ease per side (3 or 4 -> error). Speed = 255 x Euclidean norm of the RGBA delta per second: `[0,0,0,1] -> [1,0.5,0,1]` over 1 s reads 285.099 (= 255 x 1.118), the same delta over 2 s reads 142.549, an alpha-only change 1->0 over 1 s reads 255. Speed 255 and 1 are stored as given. | `color.def`, `alphaOnly_speed` | measured |
| SHAPE (mask path and `ADBE Vector Shape`) | Default LINEAR speed reads **1 per segment regardless of duration** (segments of 1 s and 2 s both read 1), i.e. the Bodymovin "average speed = 1" convention is exactly what AE reports. 1 ease per side; speeds 1, 2, 100 are accepted and stored as given. | `shape.def`, `shape.vectorShape` | measured |
| TEXT_DOCUMENT | Keys are HOLD only; `setInterpolationTypeAtKey(BEZIER or LINEAR)` -> `Invalid interpolation type for this property`; `setTemporalEaseAtKey` -> `BEZIER interpolation required for ease, but not permitted`. | `sourceText` | measured |
| setTemporalEaseAtKey on a LINEAR key | Silently switches both in and out to BEZIER (`inE [0,33]`). A later `setInterpolationTypeAtKey(LINEAR, LINEAR)` DISCARDS the ease (reads `[100,16.667]` again). Same on a HOLD key: it becomes BEZIER with the ease. | `after_setEase_on_linear_key2`, `after_setLinear_again_key2`, `hold_setEase` | measured |
| Influence range | KeyframeEase constructor rejects 0, 0.01 and 101 (`Value N out of range 0.1 to 100`); 100 accepted. Speed is unbounded (-200 and 5000 accepted on OneD). | `influence_*`, `speed_*` | measured |
| Spatial influence overflow | Out speed 300 / influence 100 on a 100 px, 2 s segment is stored and read back unchanged (no clamping); `valueAtTime` mid-segment stays sane (`[46.4,0,0]`, `[50.0,0,0]`, `[53.6,0,0]` at 0.5/1/1.5 s). A negative spatial speed (-50) is clamped to 0. | `overflow_*`, `negative_speed`, `valueAt1s_after` | measured |
| Temporal flags | `setTemporalEaseAtKey` clears `keyTemporalAutoBezier` but leaves `keyTemporalContinuous` as it was (true stayed true with 40/60 influence). Clearing is not required before setting an ease. | `flags_after_setEase_asym` | measured |
| Spatial tangents | `setSpatialTangentsAtKey` needs 3-element arrays on this ThreeD_SPATIAL property (`[10,20]` -> `does not have 3 elements`); `[10,20,0]/[30,40,0]` reads back exactly; default keys have `keySpatialContinuous = true`, `keySpatialAutoBezier = false`, tangents `[0,0,0]`; after setting tangents, continuous stays true until `setSpatialContinuousAtKey(false)`. | `setSpatialTangents*` | measured |
| setRovingAtKey | On the middle key: `keyRoving = true` and keyTime moved 2 -> 0.7 s; `setRovingAtKey(false)` keeps t = 0.7 and reads derived eases (83.35 / 44.5 influence). On the first key it is ignored (`roving = false`). | `position.roving*` | measured |
| dimensionsSeparated | Setting it true moves the 3 keys to `ADBE Position_0/_1` (OneD) as LINEAR keys and leaves `ADBE Position` with 0 keys; eases set on `Position_0` (BEZIER 80) are lost when un-separating (keys come back LINEAR). | `separated` | measured |
| keyTime drift, 20001 keys at frame/fps | 29.97, 23.976, 30, 24, 60 fps: `max |round(keyTime*fps) - frame| = 0`, 0 mismatches, max |keyTime - frame/fps| = 4.17e-5 s; `frame*comp.frameDuration` also 0 mismatches. `comp.frameRate` reads back as float32 (`29.9700012207031`, `23.9759979248047`). `setValuesAtTimes` with 20001 keys took ~500 ms. | `drift` | measured |

Implications for the bridge: keep the documented order (create keys, set interpolation, set ease, re-assert types) but note the two traps: any setTemporalEase converts LINEAR/HOLD keys to BEZIER, and a later LINEAR re-assert wipes the ease. Use per-type ease array lengths (1 for OneD/spatial/COLOR/SHAPE, 3 for Scale), scale colour speeds by 255 x norm, use speed 1 for SHAPE segments, 3-element spatial tangents, never negative spatial speeds. Frame placement at `frame/fps` is exact through 20000 frames.

## 5. group-opacity (p05_groupopacity)

Geometry: red rect 120x100 centred at x = -30 and blue rect 120x100 centred at x = +30 inside a 300x200 comp with a white solid underneath; red is first in the Contents list (on top). Sample columns: red-only x = 90, overlap x = 150, blue-only x = 210, y = 100. Pixels decoded with `png.mjs`.

| Case | red-only | overlap | blue-only | Reading |
|---|---|---|---|---|
| A: `Group 1 (ADBE Vector Group Opacity 50) > [Group Red, Group Blue]` | 255,127,127 | **255,127,127** | 127,127,255 | **atomic**: the group is composited as one image, then faded; no blue through red |
| B: group 100, layer opacity 50 | 255,127,127 | 255,127,127 | 127,127,255 | atomic (reference) |
| C: two top-level groups, each group opacity 50 | 255,127,127 | **191,63,127** | 127,127,255 | per-group compositing: red 50% over (blue 50% over white) |
| D: one flat group `[Rect, Fill red, Rect, Fill blue]`, group opacity 50 | 255,127,127 | 255,127,127 | 127,127,255 | atomic |
| E: same flat group, opacity 100 | 255,0,0 | 255,0,0 | 0,0,255 | reference (fill scope: red fill paints only the rect above it) |
| F: nested groups, each `ADBE Vector Fill Opacity` 50 | 255,127,127 | 191,63,127 | 127,127,255 | per-paint (reference) |

Evidence: `results/p05_A_group50.png` .. `p05_F_fillOpacity50.png`, `results/p05_groupopacity.json`. Confidence: measured.

Implications for the bridge: `ADBE Vector Group Opacity` behaves like Figma's group/frame opacity (atomic). Map Figma node opacity to the group's Transform > Opacity, and Figma paint opacity to `ADBE Vector Fill Opacity` / `Stroke Opacity`.

## 6. matchname-tables (p06_matchnames)

Full tables (28 of them, 448 lines) are in `results/matchname-tables.md`, generated from `results/p06_matchnames.json` by `render_tables.mjs`. Highlights:

| Question | Result | Confidence |
|---|---|---|
| Effect matchnames that exist on 26.5 | `ADBE Drop Shadow`, `ADBE Gaussian Blur 2`, `ADBE Fill`, `ADBE Set Matte3` (also `ADBE Set Matte2`; plain `ADBE Set Matte` does NOT exist), `ADBE Tint`, `ADBE Ramp`, `ADBE 4ColorGradient`, `ADBE Tile` (display name "Motion Tile"; `ADBE Motion Tile` does not exist). | measured |
| `ADBE Drop Shadow-0002` (Opacity) raw scale | Default 127.5, min 0, max 255; set 50 -> reads 50, set 255 -> 255, set 1 -> 1, set 128 -> 128; `expression = "value"` evaluates to 128. The scripting value IS the 0-255 raw scale (UI shows percent). | measured |
| `canSetValue` | `typeof property.canSetValue === "undefined"` on every property (effects, shapes, transforms, masks). Not usable on 26.5. | measured |
| Stroke dashes | `ADBE Vector Stroke Dashes` already holds 7 children (Dash 1, Gap 1, Dash 2, Gap 2, Dash 3, Gap 3, Offset; defaults 10/10/.../0); `canAddProperty` true for all seven, `addProperty` leaves the count at 7. See probe 12 for whether `addProperty` is needed for rendering. Also present: `ADBE Vector Stroke Taper` (9 props) and `ADBE Vector Stroke Wave` (5 props). | measured |
| Vector Transform Group | Anchor (TwoD_SPATIAL), Position (TwoD_SPATIAL), Scale (TwoD, [100,100]), Skew (-85..85), Skew Axis, Rotation, Opacity (0..100); matchnames `ADBE Vector Anchor/Position/Scale/Skew/Skew Axis/Rotation/Group Opacity`. | measured |
| Shape layer top level | `ADBE Root Vectors Group`, `ADBE Transform Group`, `ADBE Layer Styles`, `ADBE Effect Parade`, `ADBE Mask Parade`, ... (see tables). Vector group children: `ADBE Vector Blend Mode`, `ADBE Vectors Group`, `ADBE Vector Transform Group`, `ADBE Vector Materials Group`. | measured |
| Text animators | `ADBE Text Animators` > `ADBE Text Animator` > {`ADBE Text Selectors`, `ADBE Text Animator Properties`}; selectors `ADBE Text Selector` (Range: Start/End/Offset percent + index variants + `ADBE Text Range Advanced` with Units, Based On `ADBE Text Range Type2`, Mode, Amount, Shape, Smoothness, Ease High/Low, Randomize Order, Random Seed), `ADBE Text Wiggly Selector`, `ADBE Text Expressible Selector` all addable. 25 of 26 animator property matchnames addable with types (Position/Anchor ThreeD_SPATIAL, Scale ThreeD, Fill/Stroke Color COLOR, Line Spacing TwoD, Blur TwoD, Character Value 0..65535, ...); `ADBE Text Tracking Type` is NOT addable (it comes with Tracking Amount). | measured |
| Shape generators / filters | Rect, Ellipse, Star, Path (`ADBE Vector Shape - Group` with `ADBE Vector Shape` SHAPE + Direction), Fill (incl. `ADBE Vector Fill Rule`), G-Fill/G-Stroke (Scale + Rotation present), Merge (`ADBE Vector Merge Type` 1..5), Offset (Amount, Line Join, Miter Limit), Trim (Start/End/Offset/Trim Multiple Shapes), Round Corners (`ADBE Vector RoundCorner Radius`), Repeater (Copies, Offset, Composite, Transform group with Anchor/Position/Scale/Rotation/Start Opacity/End Opacity): all matchnames and ranges in the tables file. | measured |

Implications for the bridge: use `ADBE Set Matte3` and `ADBE Tile`; write drop-shadow opacity as 0-255; do not rely on `canSetValue`; the shape and text-animator matchname inventory in `results/matchname-tables.md` can be checked in as-is.

## 7. commands (p07_commands)

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `app.findMenuCommandId` | "Deselect All" 2004, "Convert Expression to Keyframes" 2639, "Rove Across Time" 3153, "Create Shapes from Vector Layer" 3973, "Create Shapes from Text" 3781, "Convert To Bezier Path" 4162, "Easy Ease" 2509, "Select All" 23, "Keyframe Interpolation..." 2227, "Separate Dimensions" 3764, "Fit to Comp" 2156, "Auto-Orient..." 2165. "Hide Shy Layers" returns -16580618 and executing it does nothing (`comp.hideShyLayers` stays false; use the property instead). "Preferences...", "Precompose...", "Reveal in Project", "Trim Paths" return 0 (not found by that name on this macOS build). Layer styles: "Drop Shadow" 9000, "Inner Shadow" 9001, "Outer Glow" 9002, "Inner Glow" 9003, "Bevel and Emboss" 9004, "Satin" 9005, "Color Overlay" 9006, "Gradient Overlay" 9007, "Stroke" 9008. | `findMenuCommandId` | measured |
| `executeCommand(2004)` | Deselects layers AND properties (2 selected layers -> 0; selected Opacity property -> 0). Works while AE is in the background. | `deselectAll` | measured |
| Layer styles via executeCommand | `ADBE Layer Styles` always contains 11 groups (Blending Options + 10 styles, all `enabled=false`, `canAddProperty` false). With the layer selected, 9000..9008 each flip the corresponding style to `enabled=true` (Blending Options turns on with the first); 9009..9012 do nothing (no error); Pattern Overlay (`patternFill/enabled`) has no command. Group matchnames: `dropShadow/enabled`, `innerShadow/enabled`, `outerGlow/enabled`, `innerGlow/enabled`, `bevelEmboss/enabled`, `chromeFX/enabled` (Satin), `solidFill/enabled` (Color Overlay), `gradientFill/enabled`, `patternFill/enabled`, `frameFX/enabled` (Stroke); drop-shadow children `dropShadow/mode2, color, opacity, useGlobalAngle, localLightingAngle, distance, chokeMatte, blur, noise, layerConceals`. | `layerStyles_*` | measured |
| Convert Expression to Keyframes (2639) | With the layer and the property (`expression = "time*10"`) selected: 30 keys created on a 1 s / 30 fps comp, expression text kept, `expressionEnabled = false`. | `convertExpression` | measured |

Implications for the bridge: layer styles are reachable from script (select layer, `executeCommand(9000 + n)`, then set `dropShadow/*` values), which covers Figma drop shadows without an effect. Use `comp.hideShyLayers` directly. "Deselect All" (2004) is the cheap way to clear selections before `applyPreset`.

## 8. payload-size (p08_*)

Every variant is its own script and its own `DoScriptFile` (gated runner `scripts/run_p08.sh`; wall-clock log `results/p08_timing.txt`). Data files: `var __DATA = {"meta":"payload","vertices":[[x,y],...],"count":N};` with a newline every ~80 characters (longest line 90-91 chars), plus a 5 MB variant whose vertex array is one 5,242,848-character line. Baseline for a trivial script (`p08_inc_none`): 0.9 s wall, 273 ms inside AE (project close + new + save).

| Variant | Bytes | `eval(File.read())` | `$.evalFile(file)` (default timeout) | `#include` (shell wall, includes the 0.9 s baseline) | Vertices parsed | Confidence |
|---|---|---|---|---|---|---|
| 1 MB | 1,048,658 | read 5 ms + eval 1,533 ms | 1,339 ms | 1.7 s | 58,310 | measured |
| 5 MB | 5,242,935 | read 20 ms + eval 114,398 ms | 135,974 ms (no 10 s timeout fired) | 155.8 s | 291,580 | measured |
| 5 MB single line | 5,242,912 | read 24 ms + eval 147,108 ms | 146,103 ms | 116.2 s | 294,886 (no 65k-char line choke) | measured |
| 20 MB | 20,971,624 | skipped by the gate (5 MB took 155 s). Linear extrapolation ~620 s; the real figure is worse because 5x the bytes cost 75x the time between 1 MB and 5 MB | skipped | skipped | | failed (gated) |
| 50 MB | 52,428,836 | skipped (extrapolated ~2,500 s linear, more in practice) | skipped | skipped | | failed (gated) |

Other measured facts (`results/p08_misc.json`): recursion depth before `InternalError: Stack overrun` is **479** frames, both for a bare recursive function and one with array/object/string locals; the engine keeps working afterwards. `eval` of a 70,000- and a 300,000-character single-line string literal works; an array literal with 100,001 elements on one 588,904-character line works. Trailing commas in object and array literals are accepted (`eval("({a:1,})").a = 1`, `eval("[1,2,]").length = 2`). `$.hiresTimer` is a number; `$.memCache = 102400`. A `$.evalFile(file, 600000)` call with an explicit timeout behaves the same as the default call (the unbounded first attempt ran the 50 MB file for over seven minutes before it was cancelled, so no default 10 s abort exists for literal evaluation).

Implications for the bridge: ExtendScript's compile cost is strongly super-linear in literal size (1.5 s/MB at 1 MB, 23 s/MB at 5 MB). Ship scene data in chunks of about 1 MB (or less) evaluated one after another, never a single multi-MB literal; `eval(read)`, `$.evalFile` and `#include` cost the same, so choose by convenience (`#include` cannot be timed or caught from inside the script). Keep every tree walk iterative or under ~400 frames deep.

## 9. build-throughput (p09_throughput)

| Measurement | Result | Confidence |
|---|---|---|
| Shape layers (20-vertex bezier `Shape` with tangents, Stroke, Fill, 2 Position keys set BEZIER + ease 75) inside one undo group | first 50: 757 ms = 15.1 ms/layer; next 250 (budget fill): 6,471 ms = 25.9 ms/layer; 300 total: 7,228 ms = 24.1 ms/layer (cost grows with layer count) | measured |
| Undo group on vs off (50 layers each, fresh comps) | 758 ms without, 831 ms with, 773 ms without again: no meaningful difference | measured |
| Comp NOT open in the viewer (another comp active) | 50 layers in 294 ms = 5.9 ms/layer, 2.6x faster than with the comp open | measured |
| 50 text layers (font Helvetica, size 24, color, two-line text, position) | 4,727 ms = 94.5 ms/layer | measured |
| 20 gradient presets (new shape layer + rect + G-Fill + deselect loop + `applyPreset` + check) | 5,290 ms = 264 ms each, 20/20 applied (numLayers unchanged, 20 Grad Colors blobs in the saved project). The per-call `deselectAll` loop over 370 layers costs 212 ms, so the preset itself is a small part (p02 measured `applyPreset` at 5-23 ms) | measured |
| Whole script (370 layers, one save) | 20.2 s inside AE, 20.7 s wall | measured |

Evidence: `results/p09_throughput.json`, `results/p09_throughput.png`, `results/p09_throughput.gradients.json`.

Implications for the bridge: budget ~25 ms per shape layer, ~95 ms per text layer, and build with the target comp NOT in the viewer (open it at the end) for a 2.6x speed-up; `beginUndoGroup` is free either way. Use `executeCommand(2004)` instead of iterating `selectedProperties` before each `applyPreset`.

## 10. track-matte (p10_trackmatte)

Layer order top to bottom: `A_matte` (200x100 solid at [150,100]), `X_dummy`, `B` (blue 100x200 at [100,100]), `Y_dummy`, `C` (green full frame), `bg` (white). `B.setTrackMatte(A, type)` and `C.setTrackMatte(A, type)` were both called (23+ API); pixels from `png.mjs`.

| Type | A matte colour | B through A (100,100) | C through A (200,100) | outside A (300,100) | outside A, top (100,20) | Confidence |
|---|---|---|---|---|---|---|
| ALPHA | red solid | 0,0,255 (B) | 0,204,0 (C) | white | white | measured |
| LUMA | 50% grey solid | 63,114,191 (B at 50% over C at 50%) | 127,229,127 (C at 50%) | white | white | measured |
| ALPHA_INVERTED | red solid | white | white | 0,204,0 (C) | 0,0,255 (B) | measured |
| LUMA_INVERTED | 50% grey solid | 64,115,191 | 128,230,128 | 0,204,0 | 0,0,255 | measured |

Read-back after `setTrackMatte`: on B and C `hasTrackMatte = true`, `trackMatteType` = the type, `trackMatteLayer = A_matte#1`; on A `isTrackMatte = true` and **`enabled` flipped to false automatically** (video switch off), while A's own `trackMatteType` stays `NO_TRACK_MATTE`. Both non-adjacent layers share the same matte layer. Edge cases (`legacy_and_edge`): the legacy setter `C.trackMatteType = ALPHA` picks the layer directly above (`Y_dummy#4`); `removeTrackMatte()` sets `hasTrackMatte = false` but leaves `trackMatteType = ALPHA`; `setTrackMatte(null, NO_TRACK_MATTE)` resets both; a layer that is itself matted can serve as a matte (`C.setTrackMatte(B)` works, `trackMatteLayer = B#3`); `B.setTrackMatte(B, ...)` throws `Invalid parameters passed to setTrackMatte()`.

Implications for the bridge: one matte layer can serve any number of layers anywhere below it; Figma masks map to one hidden matte layer plus `setTrackMatte(matte, ALPHA)` per masked sibling, with no duplication and no adjacency constraint. Expect the matte's video switch to be turned off by AE.

## 11. svg-import (p11_svg)

`data/test.svg`: `<g id="groupA">` holding a red rect path and a blue curved path with a 4 px black stroke, plus a green `<rect id="rectGreen">`.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `ImportOptions.canImportAs` | FOOTAGE true, COMP false, **COMP_CROPPED_LAYERS true**, PROJECT false; default `importAs` enum value 3813 | `canImportAs`, `io_default` | measured |
| Import as FOOTAGE | one `Footage` item "test.svg", 200x120, `isStill = true`, duration 0, `FileSource`, alphaMode enum 5412; added to a comp it is an `AVLayer` (not a `ShapeLayer`), `canSetCollapseTransformation = true`, 15 properties; renders correctly (`results/p11_footage.png`) | `import_FOOTAGE`, `footageLayer` | measured |
| Import as COMP_CROPPED_LAYERS | `importFile` **returns null** but adds one item: a Composition "test.svg 2" (200x120) containing a single **ShapeLayer** "test.svg 2" (the SVG converted to shapes on import) | `import_COMP_CROPPED_LAYERS.newItems` | measured |
| "Create Shapes from Vector Layer" (3973) on the footage layer | works while AE is in the background: a new ShapeLayer "test Outlines" appears above the footage layer (which is disabled). It has 3 flat top-level groups: Group 1 `[Path, Fill]`, Group 2 `[Path, Stroke, Fill]`, Group 3 `[Path, Fill]` (one per SVG path/rect, stroke kept, SVG `<g>` nesting and `id` names NOT preserved). Render matches the SVG (`results/p11_shapes.png`) | `createShapesFromVectorLayer` | measured |

Implications for the bridge: SVG round-trips are lossy for structure (ids and groups vanish), so the bridge should build shape layers itself and use SVG import only as a fallback renderer; if used, import as COMP_CROPPED_LAYERS (immediate shape layer, but ignore the null return value and find the new comp by diffing `app.project.items`).

## 12. stroke-and-misc (p12_misc)

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| (a) inside-stroke emulation | Shape layer at [300,100]: rect path 120x80 centred on the anchor, fill grey, stroke 20 px blue, plus a layer mask (`ADBE Mask Parade` > `ADBE Mask Atom`, mode enum 6813 = ADD) whose vertices are the SAME numbers as the path (`[-60,-40]..[60,40]`). Pixels at y=100: x=237 white, 245 blue, 255 grey, 300 grey, 345 grey, 355 blue, 363 white; at x=300: y=55 white, 65 blue, 75 grey. The visible stroke is exactly the inner 10 px, like a true inside stroke; the unclipped reference (10 px centred) shows 5 px each side (x=30 white, 40 blue, 50 grey). The alternative mask offset by the comp centre rendered nothing (all white), so **the mask coordinate space of a shape layer is the shape's own space (origin at the anchor), not the comp's top-left** | `a_inside`, `results/p12_a_inside.png`, `p12_a_inside_alt.png` | measured |
| (b) dash Offset sign | Dash 10 / Gap 10, butt caps, path from x=20 to 380. Offset 0: dashes at 20-29, 40-49, ... Offset +5: first run 20-24 then 35-44 (pattern shifted 5 px TOWARD the path start, the same sign convention as SVG `stroke-dashoffset`). Offset -5: 25-34, 45-54 (shifted 5 px forward) | `b_dash_rows`, `results/p12_b_dash.png` row scan | measured |
| (b) dash activation | The Dashes group always lists 7 children (`elided=false, enabled=true, active=true` before and after), but `setValue` on them without `addProperty` throws `Can not "set value" with this property, because the property or a parent property is hidden` and the stroke renders solid. After `addProperty("ADBE Vector Stroke Dash 1")`, `... Gap 1`, `... Offset` (use the returned objects) the values stick (read back 10/10/offset) and the dashes render. The count stays 7, so the hidden state is invisible except through the error | same | measured |
| (c) Shape Direction | Rect children: `ADBE Vector Shape Direction` (default 1), `ADBE Vector Rect Size` [100,100], `ADBE Vector Rect Position` [0,0], `ADBE Vector Rect Roundness` 0. Direction accepts 1, 2 and 3 (min 1, max 3). A path group (`ADBE Vector Shape - Group`) has `ADBE Vector Shape Direction` + `ADBE Vector Shape`; writing CW or CCW vertex order leaves Direction at 1 and the vertices read back in the order written (`[[0,0],[0,50],[50,50],[50,0]]`); setting Direction 2 does not reorder the vertices. Ellipse default 1 | `c_direction` | measured |
| (d) saveFrameToPng at 8 / 16 / 32 bpc | 8 bpc: 8-bit PNG, grey 0.5 -> 128, (0.2,0.6,0.9) -> 51,153,230 (exact). 16 bpc: 16-bit PNG, 32767 and 13107/39321/58981 (exact). **32 bpc: 16-bit PNG that is far too dark**: grey 0.5 -> 3275/65535 (0.05), colour -> 1309/3931/5897. Project: workingSpace "None", linearizeWorkingSpace false, `colorEngine` undefined | `d_bpc`, `results/p12_d_{8,16,32}bpc.png` | measured |
| (e) comments and markers after save + `app.open` | `item.comment` (with e-acute, `<xml>`, `&`, quotes), `layer.comment` with an embedded `\r`, a layer marker at t=1 with comment, duration 0.5, label 3 and `setParameters({figmaId:"12:34", kind:"frame", n:"42"})`, and a comp marker with `{a:"1"}` all read back identically after `app.project.save(File)`, close and `app.open(File)` | `e_meta`, `results/p12_meta_roundtrip.aep` | measured |
| (f) saveFrameToPng matte (Phase 1 live run, not a p12 probe) | Frames are written matted against the comp background colour: a fully transparent pixel stores the background with alpha 0 (UI Card, white background: 420 pixels of 255,255,255,0; Feature Grid, #f7f6fb: 276 pixels of 247,246,251,0) where a straight-alpha writer stores 0,0,0,0, and a partly transparent pixel fits S = C x a + bg x (1 - a) (UI Card corner pixel (12, 2): 237,232,255 at alpha 60, unmatted 179,157 against the preview's straight 181,157 at alpha 65). Compare unmattes AE frames before compositing (CompareOptions.matte) | `docs/research/ae-26.5-phase1-measurements.md` M4, `handoff/ui-card-03/EVIDENCE/frame-0.png`, `handoff/feature-grid-03/EVIDENCE/frame-0.png` (gitignored) | measured |

Implications for the bridge: Figma INSIDE strokes = same path stroked at 2x weight plus a layer mask with the identical vertex list (no coordinate transform); OUTSIDE = 2x stroke with the mask inverted/subtracted. Dash offsets pass through unchanged from SVG semantics but every dash property must be created with `addProperty` first. Shape Direction is independent of vertex order. Render previews at 8 bpc (16 is also exact; 32 bpc is broken for PNG frames). Layer/item comments and marker parameters are a safe place to persist Figma node ids.

## 13. blur-and-shadow (p13_blur_shadow, probe P10 of ARCHITECTURE section 16)

Run 2026-10-28 through `aeb probe run p13_blur_shadow` (one script, 21.6 s, 47 comps, 94 PNGs at 8 bpc, frames 0 and 1 identical in every case, every layer style switched on at the first `executeCommand`), results in `probes/results/26.5-mac/` (`p13_blur_shadow.json`, the PNGs, `p13_fit.json` from `node probes/ae-26.5-macos/fit-p13.mjs ae`). The Figma side is the Calibration frame 55:4 (`test/fixtures/figma/screens/calibration@1x.png`, `probes/ae-26.5-macos/data/p13_figma_fits.json`; method and node ids in `docs/dev-notes/phase1-closeout-calibration.md`). Figma's blur radius is about 2.35 sigma for every effect (sigma = 0.419 to 0.432 x radius). Each AE case is an 80 px square in a 320 px comp, fitted as a pixel-integrated separable Gaussian.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Gaussian Blur (`ADBE Gaussian Blur 2`) on a shape layer, Repeat Edge Pixels off | sigma = 0.2805 x blurriness (0.384 at 2, 1.061 at 4, 2.219 at 8, 4.457 at 16, 8.972 at 32, 17.934 at 64; fit rms under 0.0015 of full scale; M3's 0.2625 came from the glow's edge over other content). Layer-blur multiplier against Figma r2..r32: 1.669, 1.550, 1.534, 1.523, 1.530, so **effects.blurMultiplier = 1.53** | `p13_fit.json` curves.gaussianBlur, multipliers | measured |
| Drop Shadow effect (`ADBE Drop Shadow`), direction 180, distance 8 | the shadow lands (0, +8) (fitted 7.96 to 8.00: direction 180 casts downward); sigma 0.92 at softness 2, 2.10 at 8, 3.52 at 16, 6.56 at 32, 12.59 at 64 (about 0.20 x softness + 0.5, an offset law); multiplier against Figma r4, r8, r16, r24: 1.49, 1.89, 2.05, 2.10 (the fitter's single value 1.97); one multiplier cannot follow an offset law with a tail shorter than a Gaussian's, and **effects.shadowSoftnessMultiplier = 2.15** keeps the sigma within +0.52 px over radii 4..24 and the ink extent (20% of the peak) within 0.3 px of Figma's (1.97 left the r24 shadow 1 px short and failed the 55:13 geometry gate on handoff/calibration-01, 2.05 on calibration-02); peak 0.5015 at raw 127.5 and 1.004 at raw 255, so raw = alpha x 255 holds (252.9 against Figma's 0.497 peak, within 1%) | curves.dropShadowEffect, checks.dropShadowEffectOffset | measured |
| Drop Shadow layer style (9000), angle 90, distance 8 | the shadow lands (0, +8) (angle 90 is light from the top); sigma 0.427 x size (size 2..48), so Size = Figma radius (multipliers 1.040, 0.999, 0.980, 0.983; **styles.dropShadowSizeMultiplier = 0.99**); opacity 100, 50, 25 peak at 0.998, 0.504, 0.251 (**styles.shadowOpacityScale = 100**, percent); Spread (chokeMatte) 43 at size 14 dilates 5.75 px and 50 at size 8 dilates 3.88 px before the blur (Figma's spread 6 fits a 5.96 px dilation): the importer builds a Figma drop shadow with a positive spread as this style, Size = radius + spread, Spread = spread / Size (SHADOW_SPREAD_STYLE) | curves.dropShadowStyle, checks.spread | measured |
| Inner Shadow layer style (9001), angle 135, distance 5.657 | offset (4, 4) (fitted 3.94 to 4.18); sigma 0.42 x size (size 2..24); Figma r8 maps to size 8.02, **styles.innerShadowSizeMultiplier = 1** (the importer used the effect's softness multiplier before, which would have doubled it) | curves.innerShadowStyle, checks.innerShadowOffset | measured |
| Layer-style defaults and ranges | dropShadow and innerShadow: opacity 75 (0..100), distance 5 (0..30000), blur 5 (0..250), chokeMatte 0 (0..100), localLightingAngle 120, useGlobalAngle 0 (0..1), mode2 5 (1..33), noise 0; dropShadow layerConceals 1 | `p13_blur_shadow.json` styleReadback | measured |
| The runtime's background-blur construction (Gaussian Blur 2 through a masked adjustment layer, Repeat Edge Pixels on) | does not fit a Gaussian (rms 13 to 18 levels; degenerate above blurriness 20) and leaves alpha 244 to 249 inside the opaque panel: the fitter's bgBlurMultiplier 1.09 is rejected, section 14 measures the cause | checks.bgBlurMinAlpha | measured |

Implications for the bridge: calibration.json carries the measured `@26.5-mac` entries effects.blurMultiplier 1.53, effects.aeBlurSigmaFactor 0.2805, effects.shadowSoftnessMultiplier 2.15, styles.shadowOpacityScale 100, styles.dropShadowSizeMultiplier 0.99 and styles.innerShadowSizeMultiplier 1 (src/figma/effects.ts sizes the inner shadow with the last); effects.dropShadowOpacityScale 255 (p06) is confirmed against Figma.

## 14. background blur (p14_bgblur_alpha, p15_bgblur_kernel; the glass chip alpha deficit, M5)

Run 2026-10-28, one script each (17 s and 20 s), results in `probes/results/26.5-mac/`. Every comp is 900 x 200: an opaque white solid, eight dark (32) stripes 40 px wide at x 220 + 80 k (the Calibration frame's backdrop), and an adjustment layer over the region (400, 65, 320 x 70); no fill above it. p14 varies one switch at a time at blurriness 12 and 32; p15 brackets the curves with Repeat Edge Pixels off. Fits use the mean of the region's middle rows against the stripes blurred by a pixel-integrated Gaussian.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| What makes the alpha deficit | **Repeat Edge Pixels on** (`ADBE Gaussian Blur 2-0003` = 1). With it, every construction leaves partly transparent pixels in an opaque backdrop, decaying from the top and left edges of the blurred buffer only: masked plate (current construction) 2,270 px down to alpha 241 at blurriness 12, 5,840 px down to 246 at 32; no mask 2,948 px (over the whole solid); a plate the region's own size 2,640 px; a track matte instead of the mask 3,008 px; parented to a layer at a half-pixel position identical to unparented; a rounded mask 2,188 px; a flat grey backdrop the same counts. The same effect on a precomp layer of the backdrop (not an adjustment layer) leaves 8,688 px down to 231. With the checkbox off, every variant (mask, no mask, matte, rounded, grown by 3 or 4 sigmas) has **0** pixels below 255, and so does Gaussian Blur (Legacy). The UI Card glass chip (M5: 1,453 px at 250 to 254, deficit from the top and left) is this | `p14_bgblur_alpha.json`, `p14_*_f0.png` | measured |
| Is Gaussian Blur 2 a Gaussian on opaque content | **No, in the colour channels**: through the adjustment layer (and on a precomp layer alike) every dark edge dips below the darkest backdrop value (to 15 for a backdrop of 32 at blurriness 12, to 0 at 24) and the 10-90 width is 12% narrower than the best Gaussian's; best Gaussian fit rms 12 to 42 levels (sigma about 0.35 to 0.37 x blurriness). Its alpha is a Gaussian (section 13: a dark square on transparent fits within 0.15%) | `p15_bgblur_kernel.json`, `p15_gb2_v*_f0.png`, `p15_precomp_gb2_v*_f0.png` | measured |
| Gaussian Blur (Legacy) (`ADBE Gaussian Blur`) through the same adjustment layer | a clean Gaussian: fit rms 0.4 to 1.1 levels, sigma = 0.381 x blurriness + 0.48 (2.12 at 4, 3.51 at 8, 5.09 at 12, 6.56 at 16, 9.53 at 24, 12.50 at 32, 18.91 at 48); parameters `-0001` Blurriness and `-0002` Blur Dimensions (1 = both), then Compositing Options; no Repeat Edge Pixels; added by matchName while AE is in the background | `p15_legacy_v*_f0.png` | measured |
| Against Figma's background blur r12 (55:25, the 20% white fill composited on the AE frame) | Gaussian Blur (Legacy) at blurriness 12: rms **0.71** levels (max 2.5) over the panel interior; 16: 6.7; Gaussian Blur 2 at its best (12): 17.7; Fast Box Blur (`ADBE Box Blur2`, 3 iterations, Repeat Edge off) at radius 4: 2.8 (sigma 1.03 x radius + 0.45, also clean). The legacy curve inverts Figma's sigma 0.432 x radius to 0.98 x radius at r8, 1.03 at r12, 1.05 at r16, 1.09 at r32: **effects.bgBlurMultiplier = 1.03** | `p15_*_f0.png` against `test/fixtures/figma/screens/calibration@1x.png` rows 420..449 | measured |

Implications for the bridge: the background-blur helper is built with Gaussian Blur (Legacy) as a raw effect (src/shared/bgblur.ts, used by src/figma/effects.ts and src/svg/lower.ts), Blurriness = Figma radius x effects.bgBlurMultiplier, the solid grown by three sigmas of the legacy blur so the backdrop beyond the node feeds it (the legacy effect pulls transparency in past its layer's edge, so the margin keeps that out of the masked region). The layer blur stays Gaussian Blur 2 with Repeat Edge Pixels off (M2): its alpha is a Gaussian and Figma layer blurs are mostly single-colour shapes; a layer blur on an image or a gradient would show the ringing.

## Launcher requirement learned the hard way (applies to every probe and to the bridge CLI)

- `DoScriptFile` AppleEvents are queued by AE. Killing `osascript` (shell timeout, or the default 120 s AppleEvent timeout `-1712`) does NOT stop the AE script; it keeps running with the "Executing Script <name>.jsx..." progress dialog blocking the UI (the dialog's time counter does not refresh while the engine is busy; its Cancel button works).
- If a second `DoScriptFile` arrives while a script is still running, AE shows a modal warning and does NOT run the second script: `After Effects warning: Attempt was made to run a second script while another script was already running. Second script was not run. Try using 'DoScript "your_script_here" with override' to change this behavior.` Every further DoScriptFile sent while that modal is up returns immediately (result `1`) without running, and AE's accessibility tree is not exposed (System Events sees the process but no windows), so the modal cannot be dismissed programmatically.
- Bridge rule: launch exactly one script at a time, wait for `osascript` to exit (use an AppleScript `with timeout of N seconds` block instead of a shell kill), never use `with override`, and bound long work inside the script (chunk it) rather than from the shell. `scripts/run.sh` now refuses to start while another `DoScriptFile` osascript is alive.

## Second launcher requirement: parse-time errors pop a modal that nothing in the script can suppress

- `app.beginSuppressDialogs()` only covers runtime dialogs. A syntax error in the `.jsx` is reported by AE itself before any statement runs, as a modal on the user's screen: `Unable to execute script at line 91. Unterminated string constant` (seen once, from the first p03 draft: the shell heredoc had turned the backslash-u-2028 escape into a raw U+2028 character inside a string literal, and ExtendScript treats U+2028 as a line terminator even when written as an escape; acorn with `ecmaVersion: 3` reports exactly the same position, `91:76`). The osascript call returned result `1` after 25 s, the project was left untouched, and the probe had to be fixed and rerun.
- Bridge rule: every generated script must be parsed with a strict ES3 parser before launch (`lint.mjs` here: acorn `ecmaVersion: 3` on the file with `#include` lines removed, plus rejection of raw non-ASCII, U+2028/U+2029, arrow functions, const/let, trailing commas and ES5 array methods). Keep all string data ASCII with `\uXXXX` escapes or `String.fromCharCode`, and never write `.jsx` through a shell heredoc that may interpret escapes.

## Deliverables present

`scripts/evidence.jsx`, `scripts/p01_channel.jsx` .. `scripts/p12_misc.jsx` plus the per-variant `scripts/p08_{misc,inc_none,eval_*,evalfile_*,inc_*}.jsx`, `scripts/run.sh`, `scripts/run_p08.sh`, `scripts/run_rest.sh`, `scripts/gen_probe_ffx.py`, `extract.mjs`, `lint.mjs`, `png.mjs` (8- and 16-bit), `summarize.mjs`, `render_tables.mjs`, `dumpgrad.mjs`, `sample_misc.sh`, `data/*.ffx` (18), `data/payload_*.jsx` (5), `data/test.svg`; `results/`: 24 JSON files (`p01` .. `p12`, the eleven `p08_*`, `p02_gradients.gradients.json`, `p09_throughput.gradients.json`), `matchname-tables.md`, `p08_timing.txt`, 44 PNGs, 23 `.aep` files (largest `p04_ease.aep` 9.6 MB and `p09_throughput.aep` 8.7 MB; nothing over 20 MB).

Nothing in the brief was left unrun except the 20 MB and 50 MB payload variants, which the agreed gate skipped because the 5 MB variant already took 115-156 s per method (see section 8).
