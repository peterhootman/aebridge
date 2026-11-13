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
| KeyframeEase.speed unit, OneD | Value units per second: Opacity 0->100 over 1 s reads out-speed 100; 100->50 over 2 s reads -25. Default influence on LINEAR keys reads 16.667 (this probe rounded to 3 decimals; the digits are 16.666666666999998, section 15). | `opacity.linear_default` | measured |
| TwoD/ThreeD spatial (Position) | `ADBE Position` on a 2D shape layer has `propertyValueType = ThreeD_SPATIAL` and 3-element values `[x,y,0]` (`threeDLayer = false`). Speed = px/s along the path (0->100 px over 2 s reads 50). `setTemporalEaseAtKey` needs exactly 1 KeyframeEase per side (2 elements -> `Value array does not have 1 elements`). | `position.default`, `setEase_2elem` | measured |
| Scale (ThreeD) | Needs exactly 3 eases per side (1 or 2 -> `does not have 3 elements`); per-dimension values read back independently (30/40/50 in, 60/70/80 out). | `scale` | measured |
| COLOR | Exactly 1 ease per side (3 or 4 -> error). Speed = 255 x Euclidean norm of the RGBA delta per second: `[0,0,0,1] -> [1,0.5,0,1]` over 1 s reads 285.099 (= 255 x 1.118), the same delta over 2 s reads 142.549, an alpha-only change 1->0 over 1 s reads 255. **Correction:** this row said "Speed 255 and 1 are stored as given", which had no reading behind it: `results/p04_ease.json` holds `color.speed_set_255` and `color.speed_set_1` as `ERR ReferenceError: Object is invalid`, because the probe's reference went stale when it added a second Fill. Only the default LINEAR readings above are real. p16 d measured it properly: a positive 255 is stored, a negative speed reads 0 (section 15). | `color.def`, `alphaOnly_speed` | measured, corrected by p16 d |
| SHAPE (mask path and `ADBE Vector Shape`) | Default LINEAR speed reads **1 per segment regardless of duration** (segments of 1 s and 2 s both read 1), i.e. the Bodymovin "average speed = 1" convention is exactly what AE reports. 1 ease per side; speeds 1, 2, 100 are accepted and stored as given. | `shape.def`, `shape.vectorShape` | measured |
| TEXT_DOCUMENT | Keys are HOLD only; `setInterpolationTypeAtKey(BEZIER or LINEAR)` -> `Invalid interpolation type for this property`; `setTemporalEaseAtKey` -> `BEZIER interpolation required for ease, but not permitted`. | `sourceText` | measured |
| setTemporalEaseAtKey on a LINEAR key | Silently switches both in and out to BEZIER (`inE [0,33]`). A later `setInterpolationTypeAtKey(LINEAR, LINEAR)` DISCARDS the ease (reads `[100,16.667]` again). Same on a HOLD key: it becomes BEZIER with the ease. | `after_setEase_on_linear_key2`, `after_setLinear_again_key2`, `hold_setEase` | measured |
| Influence range | KeyframeEase constructor rejects 0, 0.01 and 101 (`Value N out of range 0.1 to 100`); 100 accepted. Speed is unbounded (-200 and 5000 accepted on OneD). | `influence_*`, `speed_*` | measured |
| Spatial influence overflow | Out speed 300 / influence 100 on a 100 px, 2 s segment is stored and read back unchanged (no clamping); `valueAtTime` mid-segment stays sane (`[46.4,0,0]`, `[50.0,0,0]`, `[53.6,0,0]` at 0.5/1/1.5 s). A negative spatial speed (-50) is clamped to 0. | `overflow_*`, `negative_speed`, `valueAt1s_after` | measured |
| Temporal flags | `setTemporalEaseAtKey` clears `keyTemporalAutoBezier` but leaves `keyTemporalContinuous` as it was (true stayed true with 40/60 influence). Clearing is not required before setting an ease. | `flags_after_setEase_asym` | measured |
| Spatial tangents | `setSpatialTangentsAtKey` needs 3-element arrays on this ThreeD_SPATIAL property (`[10,20]` -> `does not have 3 elements`); `[10,20,0]/[30,40,0]` reads back exactly; default keys have `keySpatialContinuous = true`, `keySpatialAutoBezier = false`, tangents `[0,0,0]`; after setting tangents, continuous stays true until `setSpatialContinuousAtKey(false)`. | `setSpatialTangents*` | measured |
| setRovingAtKey | On the middle key: `keyRoving = true` and keyTime moved 2 -> 0.7 s; `setRovingAtKey(false)` keeps t = 0.7 and reads derived eases (83.35 / 44.5 influence). On the first key it is ignored (`roving = false`). The neighbour's rewritten influence (19.637) comes from turning roving off, not on (p16 h, section 15). | `position.roving*` | measured |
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

## 15. motion keys (p16_motion, p17_precision, p18_channel, p19_outer_side, p20_runtime_smoke; Phase 2 live stage)

Run 2026-10-31 through `aeb probe run`, one script at a time, AE in the background, the write preference off, no modal. p16 first (10.3 s, all 15 cases, no error), then p17 to p20 for what p16 raised and could not answer: p16 printed numbers with `toPrecision(17)`, which turned out to stop at 15 digits, and its case o could not tell comp time from layer time (0.4 x 0.5 + 0.2 = 0.4). p17 prints through limb arithmetic on the double's bits. Two slips in p17 lost one reading each, recorded where they fall. Results are in `results/` beside p04 and p12, which is what `test/fake-ae/probe-replay.test.ts` replays: `p16_motion.json`, `p17_precision.json`, `p18_channel.json`, `p19_outer_side.json`, `p20_runtime_smoke.json`, the 10 `p17_tr_*.png`; `aeb probe run` also files them under `probes/results/26.5-mac/`.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| What does `String(number)` print | 15 significant digits from 1 up (`1234567.12345679`); 14 decimals below 1 down to 1e-6 (`0.33333333333333`, `0.03333333333333`, `0.00000123456789`); 15 significant digits again below 1e-6 (`3.33333333333333e-7`). `String(0.30000000000000004)` is `0.3` and `String(0.99999999999999989)` is `1`. From 1e15 it prints integers in its own way, above 1e21 with an exponent | `a_number_channel`, p17 `a_forms.stringRule` (32 decades, three mantissas) | measured |
| Can any native formatter print a double | **No.** `toFixed(20)`, `toExponential(16)`, `toPrecision(21)` and `toSource()` carry String's digits and pad with zeros (`0.33333333333333000000`); `toString(2)` and `toString(16)` drop the fraction (`8.33...` reads `1000` and `8`). ExtendScript's `parseFloat` is not correctly rounded either: 295 of 2,000 17-digit strings came back an ulp off | p17 `a_forms` | measured |
| What prints a double, then | Limb arithmetic on the bits: 64 of 64 samples are the digits Node computes for the same expression, and the shipped `lib/aeb-stringify.jsx` gives 16 of 16 in AE. 94 ms per 1,000 numbers there (226 ms in p17, which also parsed each one back) | p17 `exactSample`, p20 `exact_writer` | measured |
| Stored precision of speed and influence | **Doubles.** 120 values, 6 properties in 8 sweeps, 3 frame rates (30, 29.97, 24): speed equal on Rotation, Position, Rect Size, Path and Fill Color; on Scale 20 of 120 and in p16 one Opacity speed read back one ulp off; every influence 19 of 120 one ulp off, the same 19 everywhere, never more than one ulp. `x * 0.01 * 100` reproduces all of it (19, 20, the 3 printed examples and p16's 12345.678901234567, where `x / 100 * 100` gives 15 and 18): AE holds these as fractions | `b_stored_precision`, p17 `b_stored` | measured; the expression fits, it is not read from AE |
| Stored precision of the rest | Key values, static values and spatial tangents are **float32**: 1/3 reads 0.3333333432674408, 8.333333333333334 reads 8.3333330154418945 on Rotation, on tangents (ThreeD and TwoD spatial) and on Fill Color 0.33333334326744. Key times are doubles: `keyTime(k) === 1/3` and `=== 7/30` at 30 fps. Speeds AE derives come from the float32 values: 441.672955930064 is 255 x 1.7320508 | p17 `b_values`, p18 `color_value` | measured |
| One-sided HOLD | On OneD, ThreeD, spatial and COLOR the BEZIER side keeps its ease through `setInterpolationTypeAtKey(k, BEZIER, HOLD)` and `(HOLD, BEZIER)`. The HOLD side reads speed 0, influence 16.666666667, and the ease it held comes back if the side goes BEZIER again. The neighbour's types do not move. A LINEAR in side after a HOLD out reads speed 0. `(LINEAR, HOLD)` and `(HOLD, LINEAR)` read as set | `c_one_sided_hold`, p17 `j_sides` | measured |
| Negative speeds | Stored on OneD (p04), ThreeD Scale, TwoD Rect Size, Text Scale 3D and Tracking Amount. **Clamped to 0 on COLOR** (-120 reads 0, on Fill, Stroke and Text Fill Color) and on SHAPE, as on spatial (p04, and Text Position 3D). A positive 255 is stored on COLOR | `d_speeds`, p17 `j_sides` | measured |
| The side past an end key | Speed reads 0 on every family whatever was written, influence kept: `setTemporalEaseAtKey(1, 7@40, 8@50)` reads in 0@40, a last key out 0@70, one key alone 0 both sides. The written speed is still there if a later key makes it interior | p19, p16 `j_arity` | measured |
| A key at the comp end, or before the layer | `setValuesAtTimes` at exactly `comp.duration` keeps both keys on a transform, and a time at -0.5 s is kept | `e_comp_end` | measured |
| Time remap | Enabling makes two LINEAR keys at the layer's **start time and start plus the source's duration**, valued 0 and that duration, in and out points aside (3 s source, startTime 0.5, trimmed 1..2: keys at 0.5 and 3.5). **Removing the last key switches `timeRemapEnabled` off**, and `setValuesAtTimes` then throws the hidden-property error. One key left keeps it on, a key past the layer's end is accepted, `setValueAtKey` works on the one key and `setValue` throws. Enabling again gives the two defaults | `e_comp_end`, p17 `c_remap` | measured |
| Parking a key past the new ones | `removeKey` to one, `setValueAtTime(past)`, `removeKey(1)`, `setValuesAtTimes`, `removeKey(last)`, on keys at 0 and not at 0, ending at the comp end, past the old keys, and one static key: right keys, LINEAR, remap on, every time | p20 `remap_*` | measured |
| Text animators | The name is settable. `ADBE Text Animator Properties` is a **named** group listing all **103** properties from the start, in AE's order, not the 26 of p06 and not the order they were added in. `addProperty` un-hides one, twice without complaint, and a held reference survives it. `setValue` before that throws the hidden-property error; `value` reads either way. Only `canSetExpression` tells them apart: true once added (keyed too), false on the rest and on `ADBE Text Track Type`; `enabled`, `active`, `elided`, `isModified` and `canAddProperty` read the same. Tracking keys and keeps a negative speed; Position 3D takes 3-element tangents and roving; Scale 3D 3 eases; Fill Color 1; Percent Start and Index End key. Under Units 1 an Index write throws hidden, under Units 2 a Percent write does, and `canSetExpression` reads false on the hidden triple. Based On, Mode and Shape are settable. p06's `ADBE Text Tracking Type` is not a name AE has: the sibling is `ADBE Text Track Type` | `f_text_animators`, p17 `e_props`, p20 `animator_filter` | measured |
| Unit of Tracking Amount | **Px added between characters, at any font size.** 10 characters, Helvetica: Amount 100 widens 900 px at size 100 and at size 50, Amount 10 by 90, -10 by -90, where the document's own tracking of 100 widens 90 at size 100 and 45 at size 50. `sourceRectAtTime` and `baselineLocs` agree | p17 `d_tracking`, `p17_tr_*.png` | measured |
| Flags after an ease | Auto-Bezier makes both sides BEZIER, a LINEAR key included, and the key **continuous**. An ease on it clears auto and keeps continuous. `setTemporalContinuousAtKey(k, true)` **copies the in speed over the out speed**, influences kept, on a key reading false or true, OneD, ThreeD and spatial; the ease again puts them back with the flag still true. `false` changes no speed | `g_flags_after_ease`, p17 `g_continuous` | measured |
| Auto-Bezier speeds | The two segments' average speeds weighted by their durations: (next - prev) / dt on OneD and per dimension on ThreeD (keys 0, 100, 50, 80 at 0, 1, 3, 4 s read 16.667 and -6.667), but the lengths add on spatial (66.667 px/s where the chord is 47.1) and on COLOR (240.4 against 120.2), and SHAPE reads 1. An end key reads its one segment's speed on the inner side and 0 outside. Influence 16.666666667 | `g_flags_after_ease`, p17 `f_auto` | measured |
| Roving | Roving on moves the key and leaves the neighbours' eases and its own written eases as they were (2 s to 0.60611979 s). **The neighbours are rewritten by turning it off again** (300@100 to 300@26.8), which is the 19.637 p04 read. A LINEAR roving key reads the run's average, and with no ease in the run it does not move. Key 1 ignores it (p04); the last key was not tried | `h_roving`, p17 `h_roving` | measured |
| Folder channel, the way the runtime drives it | One part of 2,622 folders of 200 characters under a parent: 3.35 s (**about 780 folders/s**), save 87 ms, removing the parent 260 ms, 1.07 MB saved, and the project back to 1 item. The shape of the matrix's export, 8,559 folders in three parts of 2,622 and one of 693: **11.5 s**, flat from part to part, and 12.3 s with a 600-folder ramp in front. p16 i, the same folders at the project root with no parent: 2,622 in 8.86 s (296 folders/s, slowing from 930 over the first 600), removal 426 ms | p18, `i_channel_size` | measured on a near-empty project |
| Arity | TwoD 2 eases per side (1 throws `Value array does not have 2 elements`). TwoD_SPATIAL 1 ease, 2-element tangents, the spatial flags | `j_arity` | measured |
| Dashes keyed | Dash, Gap and Offset key through the object `addProperty` returned, and it stays valid across a sibling's `addProperty` | `k_dashes` | measured |
| `setValuesAtTimes` with TextDocuments | Two keys, HOLD, the two texts | `l_text_keys` | measured |
| Keyed gradient Start through a preset | Keys, eases and tangents read the same after `applyPreset` | `m_gradient_keys` | measured |
| Effect keys | Drop Shadow opacity keys 0 to 255, speed 100 stored | `n_effect_keys` | measured |
| Keys and markers on a stretched, shifted layer | **`keyTime` and `setValuesAtTimes` speak composition time**, and keys, markers, in and out points follow stretch and start time: 0.3 reads 0.15 at stretch 50 and 0.65 with startTime 0.5, `valueAtTime(0.65)` is the key's value. Written after the shift, 0.65 lands on 0.65. Ease speeds do not rescale, and a marker's duration reads 0.5 unscaled. Case o of p16 could not tell (0.4 either way) | p17 `i_stretch` | measured |

Implications for the bridge: rulings L-1 to L-8 in `docs/dev-notes/phase2-contracts.md` section 2. Not measured: the exporter on a real project, which is the next stage's first run; folder rate on a project with thousands of items; percent trips on properties other than Scale, Opacity and influence; X Rotation (hidden on a 2D layer, p17 `f_auto.auto_then_continuous_false` lost to that); what auto-Bezier does when turned off.

## 16. How ExtendScript reads a number (p21_literal, p22_influence, p23_built_project, p24_chunk, p25_number; Phase 2 exit)

Run 2026-10-31 through `aeb probe run`, one at a time, after the first live export of the section 7 example failed one row of 2,922: an influence written as 31.999999999999996 read 32. Each probe ruled out one suspect. The trip of ruling L-1 was innocent, and the two real causes are in the engine, not in AE's keys.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Is the source-literal parser correctly rounded | **No.** 251 of 2,277 real speeds and influences, taken from two bundles and evaled as one array literal, came back another double: 241 by 1 ulp, 5 by 2, 2 by 3, 2 by 12, 1 by 43. All 251 hold 16 or 17 significant digits; 230 of 230 with 15 or fewer are right | `p21_literal` `literal_eval` | measured |
| Same through the real chunk path | Yes: 50 of 826 speeds wrong, 0 of 826 influences, by the runtime's own read and eval of `motion-example.data.01.jsx` | `p24_chunk` `chunk` | measured |
| What the parser does | Reads the digits as one integer, rounds that to a double, divides once by a power of ten, the fraction cut at 17 digits with the next digit rounding. That model gives 2,277 of 2,277, and 600 of 600 for `Number(string)` (`test/fake-ae/es-number.ts`). Fitted, not read from AE; exponent forms were not in the corpus | `p21_literal` | fitted |
| What is exact | `m/2^k` with both integers under 2^53, in decimal or hex: 600 of 600 | `p21_literal` `expr_decimal`, `expr_hex` | measured |
| Does AE's key move 31.999999999999996 | **No.** Both sides, a first, middle and last key, with and without `setTemporalContinuousAtKey(false)`, in the runtime's exact order: 133 of 133 values follow `x * 0.01 * 100`, 0 exceptions. So ruling L-1 stands, on in sides too, which p17 had only counted | `p22_influence` `sides`, `end_keys` | measured |
| What the built project held | 32, on the saved `.aep`, reopened: the number was wrong before it reached the key | `p23_built_project` | measured |
| What moved it | **`Number(x)` on a number is not the identity.** `Number(31.999999999999996)` is 32, and `parseFloat(x)` does the same. `+x`, `x * 1`, `x + 0`, `x \|\| 0`, `Math.abs`, `Math.min`, `Math.max`, a ternary, `new Number(x).valueOf()` and `KeyframeEase` all leave it alone | `p24_chunk` `variants`, `p25_number` `ops` | measured |
| When | When the number rounds to a whole number at 15 significant digits, the exponent taken from a double log10, half to even: 396 of 396 rows. 0 of 20,000 ordinary doubles move, which is why nothing saw it: 16.666666666666668 is safe and 31.999999999999996 is not | `p25_number` | fitted, on measured rows |

Implications for the bridge: ruling L-9 in `docs/dev-notes/phase2-contracts.md` section 2. `AEB.dataNumber` leaves a number as it is, and the build writes a speed or an influence the parser could misread as the pair `[m, k]`, an integer under 2^53 and a count of halvings, so a chunk stays pure data. Mutating either fix back fails the matrix in the fake.

## 17. What a large export costs (p26_export_cost, p27_walk_cost, p28_array_cost; Phase 2 live stage)

Run 2026-10-31 through `aeb probe run`, one at a time. The ease matrix export took about 46 minutes against 4.7 s for the section 7 example, 14 times the data for 570 times the time. Readings go here as they arrive.

### p26, synthetic data, nothing from a comp

| Step | Sizes and ms | Reading |
|---|---|---|
| `a.push("x")` | 100,000: 66,524 ms | stopped by the 12 s budget at its first size; 0.67 ms a push, on an engine that does `s.charCodeAt` in 3 us |
| `a[i] = "abc"` then `join("")` | 100,000: 143,708 ms | same story, stopped at its first size |
| Object literal and array, dropped | 20,000: 33 to 36 ms, with 0 or 50,000 objects alive | allocation is cheap and does not feel the heap, so this is not the collector |
| `keep.push({...})` to 50,000 objects | 54,407 ms | |
| `AEB.stringify`, 500 synthetic keys, 138,914 characters | **16,958 ms**, stopped there | one size was enough |
| `s += "ab"` | 200,000 chars 1,276 ms, 400,000 5,101, 800,000 21,041 | quadratic, a copy per append, about 8 GB/s |
| `AEB.exactText` | 2,000: 232, 4,000: 452, 8,000: 884 | linear, 0.11 ms each |
| `AEB.evidence.chunk` | 125,000: 18, 500,000: 52, 2,000,000: 368 | linear enough |
| `charCodeAt` on 36, 36,864, 2,359,296 characters | 200,000 reads: 570, 663, 708 | a string's length does not matter |

### p27, the exporter's own functions on the built matrix (366 layers, 8,630 properties, 3,500 keys)

| Step | ms | Reading |
|---|---|---|
| Open the saved project | 2,658 | |
| Tokens of all 366 layers | 66 | |
| The whole walk, layers, flags, props, source | **3,864** | 7 ms `comp.layer`, 280 flags, 3,542 readProps, 21 source |
| readProps by quarter of the stack (layers 1-90, 91-180, 181-270, 271-366) | 487, 851, 887, 1,317 | follows properties (1,490, 2,033, 3,069, 2,038) and text layers, no trend per layer |
| readProps by kind | null 817 (146 layers), shape 1,483 (137), text 1,242 (83) | text 15 ms a layer, the dearest |
| One call at layer 1, 183, 366: `comp.layer` 0 ms, `property(name)` 0.017 to 0.023, `property(i)` 0.007 to 0.01, `value` 0.013 to 0.023, the rest under 0.01 | | no object-model call gets dearer with the layer number |

So the walk is 4 s of the 46 minutes, and no object-model call follows the size of the project. The lead in the task (object model access getting dearer) is ruled out.

### p28, arrays apart, and stringify before and after

Every size preceded by `$.gc()`. All times ms. Ran in 163 s.

| Step | 5,000 | 10,000 | 20,000 | 40,000 |
|---|---|---|---|---|
| `a.push("x")` | 969 (one outlier) | 140 | 1,276 | 8,287 |
| `a[i] = "abc"` | 33 | 83 | 1,151 | 8,462 |
| `new Array(n)`, then `a[i] = "abc"` | 34 | 113 | 678 | 6,202 |
| `o["k" + i] = "abc"`, an object as a list | 39 | 110 | 1,177 | 8,224 |
| `join("")` of that many short strings | 33 | 214 | 2,672 | 15,015 |

| Other | Reading |
|---|---|
| The curve | Cheap to about 10,000 members, then about 6 ns of work per member already there, per operation: 8 us at 10,000, 58 at 20,000, 211 at 40,000, 665 at 100,000 (p26). Preallocating does not help. An object with string keys costs the same as an array, so this is the engine's property store and not `push` |
| Reading | 20,000 `a[i].length` on a 20,000-long array: 2,683 ms, 134 us each. `a.length`: 15 us. So a read pays too |
| `join` of few big pieces | 500 pieces of 4,096 characters, 4 ms; 5,000 of 400, 53 ms. It follows the number of pieces, not the characters |
| `s += "ab"`, flushed to a list at 4,096 characters | 400,000 appends: 195 ms and flat, 0.5 us each, of which the copy is nothing |
| `AEB.quote` on an 18-character name | 60 us, 3.3 us a character: the loop visits every character |
| `AEB.crc32` | 250,000 characters: 1,282 ms, 5 us a character |
| A function call | 0.8 us. `AEB.exact`: 2.9 us |

| `AEB.stringify` | Characters | Old ms | New ms |
|---|---|---:|---:|
| 250 synthetic keys | 69,331 | 4,235 | 522 |
| 500 | 138,914 | 14,277 | 901 |
| 1,000 | 278,805 | | 2,515 |
| 2,000 | 559,206 | | 11,026 |
| Real walk, first 40 layers | 129,028 | | 597 |
| 100 | 433,577 | | 2,471 |
| 200 | 1,068,396 | | 8,110 |
| 366, the whole matrix | **2,156,976** | | **16,223** |

**The cause of the 46 minutes is `AEB.stringify` keeping every token in one array.** One array entry per token, some 650,000 on the matrix, with each push paying for all the entries before it. 139 KB took 14 s and 2.16 MB took 46 minutes, which is the square law the task saw. The walk (4 s) and the channel were never the problem, and the fake could not see it because Node's arrays do not behave this way.

The new one holds a 4,096-character string and a list of those. Real data goes from 7.5 ms per KB at 1 MB to 7.5 at 2.16 MB, so it is linear there. Not explained at this point: the synthetic document, one array of 2,000 key objects, still curves (4.5 times from 1,000 to 2,000 keys). p31 takes that up. Walk time also read 12.9 s here against 3.9 s in p27 on the same project, after the heavy steps above.

### Subsets of the matrix, the whole bundle (every 2.5th or 9th cell, the same mix of kinds)

Machine load was 100 to 600 on 10 cores during these, from other sessions, so these times are upper bounds and only comparable with each other. `handoff/m40-*`, `handoff/m100-*`.

| Bundle | Export characters | Old exporter, launch to return | New exporter | Of which read, serialize, channel |
|---|---:|---:|---:|---|
| m40 | 266,167 | 94,644 ms | 15,461 ms | 1,884, 1,127, 12,450 |
| m100 | 598,916 | **802,721 ms** | 75,871 ms | 6,298, 5,865, 63,700 |

`aeb motion verify` passed on all of them. **The channel is now the largest step**, and it is the one that grows: 3,000 folders took about 64 s here, 21 ms each, against 1.3 ms in p18's empty project. p29 asks why.

### p29, the folder channel in the built matrix, freshly opened (130 items, load about 265)

| 1,000 folders of 200 characters | ms | Save | Remove |
|---|---:|---:|---:|
| `addFolder`, then `parentFolder` (what the channel does) | 1,783 | 725 | 892 |
| `parent.items.addFolder`, directly | 1,139 | 364 | 868 |
| Moved, in an undo group | 1,452 | 438 | 872 |
| Direct, in an undo group | 1,656 | 492 | 1,048 |
| At the root, left there | 1,776 | 502 | 2,420 (one at a time) |

Nothing here is a tenth of what the subsets paid. `AEB.quote` on five typical names, 20,000 times: the loop 541 ms, a regex test first 36, a cache 54. The export's progress palette opened, took a second line and went, 188 ms, on real ScriptUI.

### Where a bundle's channel time really went

The same 2,000 folders, in place on the project `handoff/m100-02` had just built (0-byte file name as the result, `aefold/folders.jsx`): the launch took 41,832 ms, of which the script timed 18,502. The first 500 folders took 10,792 ms, then 702, 1,260, 1,841, and the removal 3,907. So: a stall of about 10 s at the first change to the project, about 23 s before the script ran at all, and then 1.4 to 3.7 ms a folder, rising about 1.6 us per folder already in the parent. The launcher's number includes the wait for After Effects to get to the script, so `ExportDoc.timing.startedAt` was added: the last file's mtime less `startedAt` is what the script really took.

### p30, the regex `AEB.quote` now trusts

12,315 answers (every code unit below 0x1000, the ends of the BMP and the line separators, alone, inside a string and at the end of 250 characters): 0 wrong. `AEB.quote` takes the regex for strings up to 256 characters.

### The final exporter on two subsets (load 340 to 570)

| Bundle | Layers | Characters | Parts | Launch | Script | Read | Serialize | Channel | Script per layer | Per KB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| m100-03 | 100 | 598,942 | 2 | 41,516 ms | 24,300 ms | 5,033 | 2,699 | 16,568 | 243 ms | 40.6 ms |
| m200-02 | 200 | 1,216,742 | 3 | 73,214 ms | 54,776 ms | 12,398 | 7,520 | 34,858 | 274 ms | 45.0 ms |

The time follows the text, about 43 ms per KB, and stays flat as the project doubles. `aeb motion verify` passed on both. By that rate the 2,157 KB matrix takes about 97 s of script, under the 5 minutes the task sets before a full run.

### The full matrix on the fixed exporter (load about 400)

`handoff/ease-matrix-02`, built with the final runtime, 10:19 to 10:22. Against about 46 minutes on a quiet machine.

| Measure | Reading |
|---|---|
| Build | 20,812 ms |
| Export, launch to return | **168,679 ms**, under the 3 minutes |
| Script (last save less `startedAt`) | **123,880 ms**: read 24,618, serialize 27,024, channel 72,238 |
| Text | 2,159,026 characters, 5 parts, 366 + 1 layers |
| Slowest layer | Animator Fill back inOutBack, 516 ms |
| Per layer, m100, m200, matrix | read 50, 62, 67 ms; serialize 27, 38, 74; channel 166, 174, 197 |

`aeb motion verify handoff/ease-matrix-02`: `EASE_ROUNDTRIP_OK`, 389 tracks, 3,500 keys, 47,358 comparisons (7,580 bit, 1,032 handle, 21,464 readback, 17,282 exact), 0 failures, 83 skipped: the same counts as the bundle of 02:12.

### p31, does an object cost anything for being alive

| Objects alive, in lists of 500 | Growing to that level | Fixed job: stringify 100 keys | 50,000 property reads |
|---:|---:|---:|---:|
| 0 | | 83 ms | 4 ms |
| 25,000 | 19,349 ms | 59 | 3 |
| 50,000 | 15,953 | 63 | 3 |
| 100,000 | 51,757 | 95 | 4 |

A small job does not get dearer with what is alive. Keeping an object costs something, 0.6 to 1 ms each here under load against 1.6 us for one dropped at once (p26), and it stays flat as the heap grows. The same 1.1 MB of keys: one list of 4,000 keys 24,425 ms, 80 lists of 50 keys 11,631 ms, so 21.8 against 10.6 us a character. The matrix's 12.5 sits with the short lists, which is the curve p28 could not explain. This table does not clear the live heap: see the last two parts of this section, where it turned out to be the rest of the problem.

### Back to back on the final build, comparable load (80 to 130)

| Bundle | Layers | Characters | Launch | Script | Read | Serialize | Channel | Script per layer | Per KB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| m100-04 | 100 | 598,942 | 26,119 ms | 25,034 ms | 5,968 | 1,964 | 17,102 | 250 ms | 41.8 ms |
| ease-matrix-03 | 366 | 2,159,020 | **147,608 ms** | **144,340 ms** | 33,341 | 16,771 | 94,228 | 394 ms | 66.9 ms |

Verify on ease-matrix-03: 389 tracks, 3,500 keys, 47,358 comparisons (7,580, 1,032, 21,464, 17,282), 0 failures, 83 skipped. Under the 3 minutes, but **not flat**: 58 percent dearer per layer on 3.66 times the layers. Read rises 1.5 times per layer, channel 1.5 times, serialize 2.3 times (8.4 times the time for 3.6 times the text). A part of 2,622 folders took 10 s in m100 and 17, 20, 21, 25 s in the matrix.

p31's fixed job was too small to prove the live heap innocent: it allocates some thousands of objects, and if a collection runs less often than that it never meets one. Keeping an object cost about a thousand times what dropping one did, which is what a collector that scans the live set would charge. So the next step serializes each layer as it is read, and the document never exists as objects all at once.

### The exporter that holds text, not objects (load 60 to 180)

`handoff/m100-05` and `handoff/ease-matrix-04`. Each layer is serialized as soon as it is read and only the text stays (`AEB.rawJson`), so what is alive stays at one layer's objects.

| Bundle | Layers | Characters | Launch | Script | Read | Serialize | Channel | Script per layer | Per KB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| m100-05 | 100 | 598,936 | 33,403 ms | 19,851 ms | 960 | 1,421 | 17,470 | **198.5 ms** | 33.1 ms |
| ease-matrix-04 | 366 | 2,159,019 | **75,340 ms** | **74,603 ms** | 2,871 | 5,638 | 66,094 | **203.8 ms** | 34.6 ms |

| Per layer | m100-05 | ease-matrix-04 |
|---|---:|---:|
| Read | 9.6 ms | 7.8 ms |
| Serialize | 14.2 ms | 15.4 ms |
| Channel | 174.7 ms | 180.6 ms |

| The matrix | Before (ease-matrix-03) | After (ease-matrix-04) |
|---|---:|---:|
| Read | 33,341 ms | 2,871 ms |
| Serialize | 16,771 ms | 5,638 ms |
| Channel | 94,228 ms | 66,094 ms |

**Time per layer is flat: 3.66 times the layers cost 1.03 times as much per layer.** All three steps fell, the channel too, which says each of them was paying for the live document, and that the collector was why read took 24 to 33 s here against 3.9 s in p27 with the same objects kept. Why p27 was that cheap is not settled: it ran with no build in the engine's memory.

The text is the same as the previous exporter's: `work/export-cost/same.ts` on ease-matrix-03 and -04, and on m100-04 and -05, equal over 2,146,629 and 595,328 characters once `timing`, the build id and the marker parameters that carry it are set aside. `aeb motion verify handoff/ease-matrix-04`: 389 tracks, 3,500 keys, 47,358 comparisons (7,580 bit, 1,032 handle, 21,464 readback, 17,282 exact), 0 failures, 83 skipped, the counts of the bundle of 02:12.

**The floor is the folder channel:** 66 of the 75 s, 6.1 ms per folder over 10,800 folders of 200 characters in five parts, each saved as a 7 MB project: `items.addFolder`, `parentFolder`, the removal of the parent and `app.project.save`. Going directly through `parent.items` or an undo group saved nothing that p29 could tell from noise. Longer folder names would cut the count, but `runtime.folderChunkChars` is 200 in `calibration.json`, and only names up to 300 characters have been measured.

A 75 s export is past the 30 s the task names, so a human gets a palette: from 2 s on, `Reading layer n of N in comp`, `Writing out`, `Saving part k of K`. p29 opened and closed it on real ScriptUI. It has not been seen by a person during a real export, since `aeb ae run` is unattended and an unattended run opens no window.

### A state check that did not return (10:49, after every measurement above)

The last AE launch of this stage is `aeb ae run .../aestate/state.jsx`, the read-only state check, osascript started 10:49 after `wait_ae_free.sh` read "AE free after 1 s". It had not returned 16.5 minutes later, at 11:06: AE at 2.5 to 3.8 percent CPU, no frame written. By the stage's rule that is where launching stops. All the runs above had finished by then; the last export returned at 10:41 and its verify passed. Nothing was killed and nothing further was launched.

The window list from outside (`CGWindowListCopyWindowInfo`, read-only, no AppleEvent) at 11:01 held 68 After Effects windows and no dialog of any other name, so nothing suggests a person or an alert is holding AE: 49 named `Save Project` (44 at 363 x 181, 5 at 0 x 0), 18 named `Executing Script <file>...` at 363 x 181, for aeb-export.jsx (7), m100.jsx (4), ease-matrix.jsx (3), m200.jsx, folders.jsx, p30_quote_regex.jsx and p31_live_heap.jsx, and the main window on `handoff/ease-matrix-04/ease-matrix.aep`. None is named for state.jsx, so that script never started.

What happened after, 2026-10-31. Two launches of state.jsx hung (10:49 to its 3,600 s timeout at 11:49, and 12:15 with `--timeout 150`). `activate` and `quit saving no` each gave -1712, and `get name of window 1` gave -1712 at 15 s. Finder and System Events answered, the Automation grant stood, and AE's main thread sat idle in `-[NSApplication run]` at about 3 percent CPU with no modal and no Apple event frames. `get version` went on succeeding throughout, because AppleScript answers it from the app's Info.plist, so `wait_ae_free.sh` had been proving nothing. It now asks `count windows`, and the launcher asks the same before it sends a script (6.10 rule 8, `LAUNCH_NO_ANSWER`).

It ended by itself, from pmset and the loginwindow log:

| Time | Event |
|---|---|
| 09:51:43 | Screen locked |
| 10:05:31 | Display off |
| 10:41:45 | Last script to finish (36 minutes with the display off) |
| 14:15:44 | Display on |
| 14:15:46 | state.jsx wrote its frame, 3 h 26 min after it was sent |
| 14:15:48 | Unlock finished |

By 14:17 AE answered `count windows` with 1, and its 63 windows were down to 6, without a restart. So the display coming on released it, before the unlock finished, and the window pile was a symptom of the same stall and not its cause. The `quit saving no` sent at 12:34 never took effect: AE was still running after the queue drained.

One observation, and it does not say what started the stall: scripts ran 36 minutes with the display off that morning, and overnight runs had worked with the display off. So the Mac being dark or locked is not enough on its own. An earlier note in this stage ruled the lock and the display out on those same timestamps; that was wrong.

These are AE's own progress windows, one per `app.project.save` and one per script, and they stay in the list after the work is over. That is a better reading of the "35 empty transparent windows" of 2026-10-30, which `runtime/src/builder/20-log.jsx` puts down to the palettes: this run was unattended and opened no palette at all. An export of five parts leaves six of them. Whether their number is what stopped AE taking a script is not known; it is one reading of what was seen, and the only time AE was restarted in this period, 2026-10-30 14:20, it was for the same pile.

## 18. Live cases (p32_save_windows, p33_keytime, p34_spatial_calls, p35_ligatures, p36_separated; Phase 2 live stage)

Run 2026-10-31 through `aeb ae run` and `aeb probe run`, one at a time, with the display held on. The full readings are in `docs/dev-notes/phase2-exit-evidence.md` under "Live cases"; this section keeps what a later version has to compare with. `probes/ae-26.5-macos/scripts/gen_live_cases.ts` writes the bundles' documents.

### p32, do the windows pile up with the display on

80 runs of one `app.project.save` on a 6.1 MB project, one at a time, in 70 s, load falling from 11.7 to 7.8. Read every 10 runs through `CGWindowListCopyWindowInfo`, read-only: the main window, and at most one Save Project beside it. `count windows` answered in 124 to 256 ms. 80 of 80 exit 0, 80 of 80 moved the file. During the 141 s export of 427 layers at load 345, sampled every 5 s: 2 or 3 on screen, back to 1 at the end.

**They do not build with the display on.** AE closes these windows on its event loop, and the 63 to 68 of section 17 were what a stalled loop left behind, which is the reading the end of that section reached and this measures. There is no count to find and nothing for a user to do about them. What stalls AE is still not known; a locked Mac with its display off is the only condition it has been seen under.

### p33, what a key time is

`round(fround(t) * S) / S`: the double through float32, then to a tick of 1 / S.

| Rate | S | Ticks a frame |
|---:|---:|---:|
| 24 | 24576 | 1024 |
| 25 | 25600 | 1024 |
| 30 | 30720 | 1024 |
| 60 | 30720 | 512 |
| 23.976 | 23976 | 1000 |
| 29.97 | 23976 | 800 |
| 59.94 | 23976 | 400 |

Every bin of 30 histograms agrees: 1,000 keys on each doubling from 256 s to 8192 s and past, on 29.97, 30, 24, 60 and 59.94. So p04's 4.17e-5 s was one tick at 23976, and p17's doubles were frames below 512 s, where the float32 step is under half a tick. A time off a frame snaps at any size: 0.0123456789 reads 0.01233723958333 at 30 fps. Worst error at 30 fps: 0 below 512 s, 3.3e-5 to 1024, 6.5e-5 to 2048, 1.3e-4 to 4096, 2.3e-4 to 8192, 4.6e-4 past that. Ruling L-28.

### p34, the spatial calls

2,000 keys on Position, three rounds, load about 400: `setValuesAtTimes` 132 to 138 ms; `setSpatialTangentsAtKey` 0.12 ms a key; `setSpatialContinuousAtKey` 0.07; `setSpatialAutoBezierAtKey` 0.65; a read 0.012. A new key reads continuous true, auto-Bezier false, tangents zero. Ruling L-29: read, then write what differs. The long bake went from 1.28 to 0.63 ms a key.

### What a selector draws, `handoff/textcases-01`

Skottie and After Effects print the same peak ink, per glyph of eight, on all 14 rows: Round .557 .255 .090 .012, Smooth .976 .733 .267 .024, ramp up .937 to .063 in eighths, opacity 50 at half strength .749, tracking 20 on two of four at left edges 25, 92, 150, 197. lottie-web differs on Round, Smooth, partial opacity (.624) and partial tracking (10 px). `docs/fidelity.json` holds the rest.

Reading these frames: AE's PNG holds the colour already matted on the comp's background, with the alpha beside it. On a comp with no opaque layer under the ink, read `1 - RGB`, and do not put RGB through the alpha again, or every partial value prints as its square.

A plain text layer reads `collapseTransformation` true and refuses a write to it.

### p35, ligatures

Default shaping forms none: `fi` in Roboto (a font-sync substitute here) and Times, `->` in Inter, each its two glyphs, `TextDocument.ligature` false. `ligature = true` forms `fi` and leaves `->`.

### p36, a separated Position with one static dimension

X keyed, Y static, reads the same as Y on a flat track at every frame, worst 0. Y keeps 0 keys. The flat track could go; it stays.

### Bundles, this tree

| Bundle | What it read |
|---|---|
| `plate-01` | An adjustment layer's result fades with its opacity: each frame is the mix of no plate and full plate, 0.87 to 1.36 levels mean, against 12 to 49 from a plate stuck at 100. L-14 measured |
| `timing-01` | Keys on `startTime` 12 at frames 18, 42 read 0.6, 1.4 s; keys on stretch 50 at frames 6, 36 read 0.2, 1.2 s; `aeb verify --against ae` 8 of 8 |
| `nested24-01` | A 24 fps comp in a 30 fps comp: remap keys (0 s, 0) and (2 s, 1), frames within 5 levels of the same scene at 30 |
| `scale-lifted-02`, `scale-vector-02` | A precomp isolated for opacity softens at 150: text edge energy 45 percent of the same keys on the shape layers. `docs/fidelity.md`, `promoted-scale` |
| `rebase-01` | An exit on the parent leaves the children on their design rows, as L-23 expects |
| `reveal-01`, `set-01` | A reveal passes `aeb verify --against ae` 6 of 6; a static `text.position` and `text.scale` reach AE |
| `m2997-01` | 29.97 through the six steps: 342 keys, 5,424 comparisons, 0 failures |
| `longbake-01`, `longbake-02` | 2,000 keys on Position: 2554 ms, then 1260 ms with L-29 |
| `motion-example-11`, `ease-matrix-11` | The exit on the final runtime: 2,957 and 53,401 comparisons, 0 failures. `ui-card-10`: 3,339, 0 failures |

### The matrix export's time, five readings

427 layers from the repo's handoff: 69.1, 140.4, 269.4, about 259 and 204.9 s of script, at load 6, 345, 50, 15 and 10. Read 1.5 to 3.7 s and serialize 3.3 to 7.0 s throughout, so the rest is the channel. It follows neither the load nor where the bundle sits. An 8 s `sample` during the last one: 4,097 main-thread samples, all inside the script, 1,592 in `ScriptingPlugin::running`, where the engine pumps events, 1,103 of those in `CPanoProjItem::Diddle_RenderFrame`, the Composition panel redrawing while the script runs, 685 in `DrawOffstageLayerExtents`. So AE's idle loop draws an open comp's overlays through an export, about 27 percent of that sample. No run controlled what the panel shows. That is a lead for the spread and does not account for a factor of 4. Not established.

### More than 100 chunks, the ramp stopped at 60 layers

| Layers of 300 keys | Chunks | Script | Build per layer | Chunk | Export per layer | Export per KB |
|---:|---:|---:|---:|---:|---:|---:|
| 20 | 11 | 2.1 MB | 40.7 ms | 85.8 ms | 3.98 s | 30.1 ms |
| 60 | 31 | 6.1 MB | 42.4 ms | 93.0 ms | 5.74 s | 44.5 ms |

The build is flat. The export grew 1.44 times per layer, so the 200-layer bundle stayed unlaunched: its case says to stop when either grows faster than linearly. Every part saves the whole project, 2.49 MB a part at 20 layers and 4.60 at 60. Both `aeb motion verify` runs passed, 108,041 and 324,081 comparisons. 101 chunks have still never loaded on AE.

## 19. What a speed means on an effect's Point param (p37, p38, 2026-11-01)

Found by the 797-cell matrix, `handoff/ease-matrix-30`: AE read every LINEAR speed on Motion Tile's Tile Center 400 times below the px/s chord, on a 400x400 comp. A control decided what that meant: a Position with the same keys and eases, sampled at every frame.

| Layer holding the effect | LINEAR reads | A BEZIER speed of 156.2 written as px/s | The same divided by comp height | A written speed reads back |
|---|---|---|---|---|
| Solid, any size | chord px/s | 0.0065 px from the control | 26.6 px off | `x / h * h`, h the source's height: 400 of 400 |
| Precomp | chord px/s | as a solid | as a solid | `x / h * h`, 400 of 400 |
| Shape, text | chord / comp height: 300, 500, 360, 400 on comps of that height, scale 50 changes nothing | **24.7 px off a 78 px move** | **0.0065 px from the control** | unchanged, 400 of 400 |

So AE holds this speed as a fraction of the source's height, and a layer with no source has height 1 going in and the comp's height when it draws. That is L-38. By the width the trip gives only 326 to 331 of 400, and unchanged 354 to 374. A Position beside them takes no trip: 400 of 400.

p38 read a real bundle afterwards: `handoff/lc-tile-curve-01`, outExpo on Tile Center on a shape, a text, a solid and a precomp layer and a LINEAR control, `valueAtTime` at each of 31 frames against the IR's cubic, worst 0.002 px, on all five.

## 20. Round trip (p41 to p46, 2026-11-02)

Run 2026-11-02 through `aeb probe run`, one script at a time, AE 26.5x89 in the background, on AC with the display held on, the write preference off, no modal. Results are in `probes/results/26.5-mac/`: `p41_identity.json`, `p42_keys.json`, `p43_stretched.json`, `p44_atomic.json`, `p45_gradient.json`, `p45_gradient.gradients.json`, `p46_stack.json`. p41 to p44 ran again as cases were added, and the numbers here are from the last run of each. Each section's question comes from `docs/dev-notes/phase3-contracts.md` section 5. Where a row names a rule, the played rows fit it; nothing is taken from a stored number alone. The projects each script saved are beside the results and gitignored.

### p41, identity

Comp 640x360, 7.5 s, 24 fps, nine shape layers, top to bottom: `OUT_top`, `S1_keyed`, `S2_stretched` (stretch 200, startTime 0.5), `OUT_parent`, `S3_parentOut` (parent `OUT_parent`), `S4_parentIn` (parent `S1_keyed`), `S5_matteSrc`, `OUT_consumer` (matted by S5), `OUT_bg`. Selection 2, 3, 5, 6, 7. Each of the seven with a token holds comment `aeb:fig:1:<n>` plus a second line, a protected `aeb` marker with nodeId, fileKey and url written as `AEB.markerValue` writes it, and three keys on Position.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `precompose(indices, name, true)`, a moved layer | Comment, markers (time, `protectedRegion`, every parameter), keys, eases, `startTime`, `stretch`, in and out point all stay. **`Layer.id` changes**: 20, 19, 17, 16, 15 read 31, 30, 28, 27, 26. S2 keeps start 0.5, stretch 200, its marker at 0.5 and an out point of 15.5, past the new comp's end | `true_before`, `true_new` | measured |
| The new comp | **It takes the old comp's comment and comp markers verbatim**: `aeb:fig:1:true_main` and its note, and the `aeb` marker with the old comp's parameters, on a new item id. Size, pixel aspect, duration and rate are the old comp's, for one layer or five | `true_new`, `single_true_new`, `notviewer_new` | measured |
| What stays behind | One layer at the topmost selected index, comment empty, no marker, new id, startTime 0, stretch 100, 0 to 7.5. `comp.time` and `app.project.activeItem` do not move, with the comp in front or another | `true_old`, `true_active_after`, `notviewer_active_after`, `time_comp_time_after` | measured |
| Parent outside the selection | Parent gone, every key shifted by one constant, the parent's value at time 0 (or at its first key, the two hold the same here) and not at the playhead: [-70,0] [100,40] [123,100] read [130,100] [300,140] [323,200], the same with the playhead at 1.5, where the parent reads [300,140]. Speeds and influences unchanged. The parent's motion is lost | `true_new`, `time_new` | measured |
| Parent inside | Kept, pointing at the moved parent's new id, values unchanged | `true_new` | measured |
| Matte source moved, consumer outside | **The consumer reads `hasTrackMatte` false, `trackMatteLayer` null and `trackMatteType` still ALPHA.** The source in the new comp reads `isTrackMatte` false and `enabled` false, so it is off and draws nothing | `true_old`, `true_new` | measured |
| Consumer moved, matte outside | **AE copies the matte into the new comp**: same comment and marker, id 301, and the consumer reads it. The original stays in the old comp, id 290, `isTrackMatte` false, `enabled` false. One token on two layers, with nobody having copied anything | `cross_old`, `cross_new` | measured |
| `moveAllAttributes` false | Refused on a shape layer, all five kinds, and on text: `After Effects error: layer does not have a source.` Nothing is made and the comp is unchanged. On a solid the same layer, id 261, keeps comment, marker, keys, startTime and stretch with its source swapped for a new comp of the source's size (200x100) at the old comp's rate and duration; inside it a new layer with an empty comment | `false_call_*`, `false_old_solid_text`, `false_new_solid` | measured |
| `layer.duplicate()` | A new layer directly above, named `<name> 2`, new id, the same comment and marker with parameters, the same keys and timing. The original keeps its id. A copy of a child has the same parent, a copy of a consumer the same matte, a copy of a matte source reads `isTrackMatte` false and `enabled` false | `dup_after` | measured |
| `layer.copyToComp(other)` | Returns undefined, the copy is layer 1 of the target, new id, same comment, marker, keys and timing. A parent is dropped with the same jump as a precompose. A consumer's copy reads ALPHA, `hasTrackMatte` false, no source | `copy_into_after` | measured |
| `comp.duplicate()` | New item id, name `<name> 2`, the same comment and `aeb` marker, every layer a new id with its comment and marker, parents and mattes remapped inside the copy | `compdup_source`, `compdup_copy` | measured |
| After a real save, close and open | 23 comps, 6,536 fields compared, 2 differ, both `posValue` of `time_new`, a value read at a playhead the reopen reset. Every `Layer.id`, item id, comment, marker, parent and matte reads the same. `dirty` false | `reopened` | measured |

`runtime/src/export/20-walk.jsx` keys its matte on `trackMatteType` and, with no `trackMatteLayer`, takes the layer above as the source, so the consumer in the matte row above exports a matte on a layer that has nothing to do with it. `run.json` and the export's `identity` already carry `layerId`.

### p42, keys

Comp 400x300, 4 s, 30 fps. A track of 3 keys at 0, 1 and 2 s on Position, Rotation, Opacity, Scale and a Bezier path, three ways: eased with known speeds, temporal auto-Bezier on all three, and LINEAR as `setValuesAtTimes` left them.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `removeKey(2)`, neighbours | Eased neighbours stay to the bit on all five families. Auto-Bezier neighbours are derived again: Rotation 30 and 60 read 45 and 45. LINEAR neighbours read the new chord | `nb_*`, `s1_after_remove` | measured |
| `addKey(1.25)` between eased keys | **It splits the curve and rewrites the neighbours**: key 1 out influence 40 reads 46.6871494367119, key 3 in 60 reads 43.2821264082202, speeds unchanged, and the new key takes AE's own eases, 40.68 and 25.14 on the two sides, with the same speed both sides. The value is what the curve held at that time. The same two numbers on Position, Rotation, Opacity and Scale: it is a split of the time graph | `s2_after_add` | measured |
| An auto-Bezier neighbour under `addKey` | **The flag goes**: `keyTemporalAutoBezier` true reads false on both neighbours, speeds kept, influences 16.02 and 17.74 where they read 16.67 | `nb_*_auto` | measured |
| `addKey` on a path | Neighbours untouched, auto included. Between eased keys the new key reads BEZIER, 1 at 16.667, continuous | `nb_Path_*` | measured |
| `setValueAtTime` and `setValuesAtTimes` at a new time | The same split as `addKey` (25 reads 35.09, 60 reads 51.93) | `into_*_valueAtTime`, `into_*_valuesAtTimes` | measured |
| A write at a time that holds a key | Value replaced, eases and flags kept, by `setValueAtTime`, by `setValuesAtTimes` of one key and of every key | `into_*_valueAtKeyTime`, `into_*_valuesAtKeyTime`, `into_*_valuesAtAllKeyTimes` | measured |
| Value and eases restored by hand on the new key | Holds, but the neighbours keep the influences the split gave them, and auto-Bezier does not come back to them | `s4_restored` | measured |
| What a property holds after its last key goes | **The value of the key removed last**, at any playhead: highest first leaves key 1's value, lowest first the last key's, 13 of 13 rows, playhead at 0, 1 and 3, on Rotation, Position and a path. Not the value at the playhead. `isTimeVarying` false | `clear_*` | measured |
| A keyed Rotation under `value + 10`, cleared and rewritten with eases | `expression`, `expressionEnabled` and `expressionError` read the same at every step, and post-expression is pre-expression plus 10 at all 7 samples. A disabled expression stays disabled through the same steps | `expr_enabled`, `expr_disabled` | measured |
| One-sided LINEAR after eases | `setInterpolationTypeAtKey(2, LINEAR, BEZIER)` and `(BEZIER, LINEAR)` read as set. The BEZIER side keeps its ease, the LINEAR side reads the chord at 16.667, and going back to BEZIER brings the held ease back, bit for bit, on all five families | `one_*` | measured |
| What it plays | The same as BEZIER with the chord's speed at 16.667 on that side: 0 difference at 6 samples on all five, read on the in side. Reasserted through the ease it reads BEZIER on both sides, and `setInterpolationTypeAtKey(k, LINEAR, BEZIER)` after that returns it to one-sided with the BEZIER side's ease kept and 0 difference. Only (LINEAR, LINEAR) discards an ease | `reasserted_through_ease`, `reasserted_then_type` | measured |
| The one-sided call on a key that was LINEAR | The BEZIER side reads speed 0 at **influence 0**, which `new KeyframeEase` refuses, and plays LINEAR. An ease afterwards makes both sides BEZIER, as `ease-linear-to-bezier` says | `on_linear_key`, `then_ease` | measured |

### p43, stretched

Rotation keyed from 10 to 100 between comp seconds 1 and 2, out speed 156.2 at influence 40, in speed 45 at 70, on a layer already shifted and stretched, read by `valueAtTime` at 31 points. Beside it a twin written at layer time before the stretch with the same numbers, as a build writes, and a third with L-40's number. "Fits" is the worst difference from the cubic those speeds draw, taken as units per comp second, each multiplied by the factor shown. Fitted in Node, on AE's played rows.

| Stretch, start | `keyTime` of 1 and 2 | LINEAR reads (chord 90) | Written after, fits | Written before with the same number, worst difference | Written after with speed x S/100, from the asked curve |
|---|---|---|---|---|---|
| 100, 0.4 | 1, 2 | 90 | x1, 6.8e-14 | 0 | 6.8e-14 |
| 200, 0.4 | 1, 2 | 180 | x0.5, 7.1e-14 | 0 | 6.8e-14 |
| 50, 0.4 | 1, 2 | 45 | x2, 6.4e-14 | 0 | 6.8e-14 |
| 133, 0.4 | 1.0000137, 1.9999958 | 119.70 | x0.7519, 0.0042 | 0 | 0.0045 |
| -100, 3.4 | **key 1 reads 1.9999922, key 2 reads 0.9999922** | -90 | sides swapped: x-1, 4.4e-13 | see below | 7.8e-14 |
| -200, 3.4 | key 1 1.9999844, key 2 0.9999844 | -180 | sides swapped: x-0.5, 4.8e-13 | see below | 7.8e-14 |
| -50, 3.4 | key 1 1.9999961, key 2 0.9999961 | -45 | sides swapped: x-2, 4.8e-13 | see below | 7.8e-14 |

**Time.** `setValuesAtTimes`, `addKey`, `setValueAtTime` and a marker all speak composition time on a live shifted, stretched layer, and `keyTime` agrees: exact at 200 and 50, and on 133 the key lands on a tick of the layer's own time, 31 of 31 keys kept, worst 2.57e-5 s. P3-12's 18 and 30 are what this writes.

**Unit.** A speed written after the stretch is held and played per second of the layer's own time, the same as one written before it: stored back unchanged, and 0 difference from the twin at all 31 points. So L-40's unit holds after the stretch too: **stored speed = comp speed x stretch / 100**. Taken as comp units it is 10.98 degrees off a 90 degree move at 200, 21.96 at 50, 5.45 at 133. Written with L-40's number it draws the asked curve. On the other families, at 200 and 50: Position, Scale, Opacity and Fill Color all behave the same (0 from the twin, 0 from the unstretched reference with L-40's number, 9.07 px, 5.17, 8.05 and 0.051 off without it at 200). **SHAPE does not**: its stored number plays the same at any stretch, 0 from the reference, and L-40's number there is 8.88 px off.

**Negative stretch**, which L-40 left unread. Key order follows layer time, so `keyTime` descends with the index and key 1 is the comp's last. A layer side is the other comp side: the comp's out speed at its first key is written as the in side of the higher index. And the sign flips: comp speed = stored speed x 100 / stretch with the stretch signed, so a positive number there draws the curve backwards, reading -12.2 and 109.0 at two of the points at -50. Written with sides swapped and speed x S/100, it is 7.8e-14 from the asked curve at all three. Eases written on the naive sides land past the end keys, read speed 0, and draw 27.4 degrees off at all three. The twin written before, on the layer's own sides with the numbers negated, fits the same factors within 0.05 to 0.11, which is the shift below. Key times written read 7.8e-6 s early at -100, 1.56e-5 at -200 and 3.9e-6 at -50. A layer given a negative stretch after its keys moves them by 0.01 frame times |S| / 100 (3.3e-4 s at -100), and its in point reads 3.39966666666667 for a start of 3.4.

At stretch 133, `stretch` reads 133.000004291534 and a `startTime` written 0.4 reads 0.40000489512201.

### p44, atomic

Everything on projects in the staging folder. The real projects were copies of `handoff/motion-example-81/motion-example.aep` and `handoff/ui-card-80/ui-card.aep`, opened from the scratchpad and saved to staging.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Rewriting a protected comp marker | `setValueAtTime` at its time and `setValueAtKey(1)` both replace it in place: one marker, or two where there were two, the new parameters, after reopen too. **A new `MarkerValue` with no `protectedRegion` clears the flag**, read false after reopen. Read, `setParameters`, `setValueAtKey` keeps the flag (A4) | `a_marker` A1 to A7 | measured |
| `project.save` to a copy and back, preference off | **`app.project.file` follows the last save**: the copy after the first, the original after the second, `dirty` false after each. A folder added before the copy's save and removed after is in the copy and not in the original, as `saveChannel` relies on | `b_save_copy` | measured |
| Close without saving, open | A changed value and an added layer are both gone, and everything read before the edit reads the same. Close 6 ms and open 54 ms on a small project; the two together 100 ms on motion-example and 167 ms on UI Card, where the before copy took 56 ms and the save back 51 ms. **The script keeps running.** Between the two `app.project` is an empty project, no file, `dirty` false. A held reference throws `ReferenceError: Object is invalid` | `c_rollback`, `g_real_*` | measured |
| The same inside an open undo group | The same, and `app.endUndoGroup()` after the reopen is quiet | `c_rollback` `ingroup_*` | measured |
| `project.dirty` | False after reads, `comp.time`, `openInViewer`, selecting and deselecting. True after a comment write, **after writing the same comment back**, a comp comment, a marker, and a folder added and removed. False after a save, and after a reopen | `d_dirty` | measured |
| A project that opens dirty | **`ui-card.aep`, its `run-01.aep` and `export-01.aep` read `dirty` true the moment they open, every open, with nothing touched**, from a lone copy or from a copy of the whole bundle. motion-example and reveal read false. Saved once and reopened, all read false. The noise rows below find no value that moved. The cause is not read; the UI Card family is the only one here holding footage | `h_open_*`, `h_footage_*` | measured; cause unknown |
| `layer.comment` on a locked layer | `After Effects error: Can not set attribute "comment" on Layer "E_locked" because the Layer is locked.` with the comment unchanged. A marker on the same locked layer is accepted. The exporter's unlock, write, lock is the right path | `e_locked` | measured |
| A comment on a layer in a comp not in the viewer | Works, comp comment and comp marker too, after reopen | `e_locked` | measured |
| Undo, for completeness | `app.executeCommand(16)` after a closed undo group restores the keys, speeds included, with a held reference still valid; one command undoes one group; `dirty` stays true | `f_undo` | measured |

**Noise.** Every number under every layer, compared with `===` before and after a save, close and open, and again after a second trip: comp settings, comment, Layer.id, timing, static values, key times, values, speeds, influences, tangents, paths, flags.

| Project | Rows | Save | Close and open | Fields that differ, first trip | Second trip | Largest difference |
|---:|---:|---:|---:|---:|---:|---:|
| Hand-made, 29.97 fps, stretch 100, 200, 50 and 133, off-grid times, float32 values, one-ulp influences | 2,438 | 27 ms | 79 ms | 0 | 0 | 0 |
| motion-example, real build | 8,889 | 33 ms | 101 ms | 0 | 0 | 0 |
| UI Card, real build | 19,452 | 55 ms | 173 ms | 0 | 0 | 0 |

So a saved, reopened project reads bit for bit what it read before: 0 of 30,779 rows on each trip, largest difference 0.

### p45, gradient

One comp, 12 shape layers, presets from `data/*.ffx`, each with stops of its own colour. Saved once, added to, saved again, and read with `src/ae/rifx.ts` `walkRifx` and `readGradients` by a Node script in the scratchpad. "Paint" is a `tdmn` of `ADBE Vector Graphic - G-Fill` or `G-Stroke`.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Two presets in turn on one G-Fill | One stream, one `prop.map` blob, the last preset's stops, 2 then 7 stops and 7 then 2, nothing left of the first. The same preset twice: the same | `L_two_a2_a7`, `L_two_a7_a2`, `L_two_same` | measured |
| G-Fill and G-Stroke on one layer, both orders | Streams in the order the paints stand, whichever was applied first | `L_fill_stroke`, `L_stroke_fill`, `L_applied_backwards` | measured |
| Two G-Fills in nested groups, both orders, and in sibling groups | Streams in depth-first walk order, the exporter's: 21 streams on 12 layers, 21 in walk order | `L_nested`, `L_nested_rev`, `L_siblings` | measured |
| A paint added above one that exists | The new paint's stream comes first and the old one's keeps its stops. A paint moved with `moveTo` takes its stream along | `L_above`, `L_above_stroke`, `L_fill_stroke` in `p45_s2.aep` | measured |
| A paint that never got a preset | **It has a paint `tdmn` and no Grad Colors stream at all**, so the stream ordinal is not the paint ordinal: three paints, a2, untouched, b2, give streams 0 and 1, and the third paint is `indexInLayer` 1. The paint `tdmn`s are in walk order, and each stream follows its paint | `L_three` | measured |
| `cmta` with a second line and non-ASCII | Kept exactly as UTF-8, `\r` and `\n` alike, `café`, CJK and an astral emoji included, on shape, solid and text layers, and read the same through `layer.comment` after reopen. An empty comment has no `cmta`. A comp's comment is a `cmta` whose parent is `Item`, not `Layr` | `p45_s1.aep`, `p45_s2.aep`, `comments_reopened` | measured |
| RIFX order within one comp | Layers in stack order, top first. A layer named by its source (a solid) has an empty name chunk, which is another reason a map keyed by name cannot hold | `p45_s1.aep` | measured |

### p46, stack

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `moveBefore`, `moveAfter`, `moveToBeginning`, `moveToEnd` with a parent and a matte across | Parent and `trackMatteLayer` follow the layer through every move, a consumer above its matte, a matte below it, a child above its parent, a parent below its child, and a new layer added on top; `hasTrackMatte`, `isTrackMatte` and `enabled` do not move. The same after reopen | `moves`, `reopened_moves` | measured |
| A LayerIndex param across a move | Set Matte's source follows the layer: the param reads the source's new index after every move, a new layer, a rename and a duplicate of the user, and after reopen | `layer_index`, `reopened_setmatte` | measured |
| What a locked layer refuses | `Can not set attribute "<name>" on Layer "L" because the Layer is locked.`: **comment, name, startTime, stretch, inPoint, parent, and `setParentWithJump`** (which says attribute "parent"). `Can not call method "<name>" ...`: **moveAfter, moveBefore, moveToBeginning of it** | `locked` | measured |
| What a locked layer does not refuse | **setValue, setValueAtTime, setValuesAtTimes, setValueAtKey, removeKey, addKey, setTemporalEaseAtKey, setInterpolationTypeAtKey, expression, enabled, label, shy, a marker, addProperty on effects and on Contents, setTrackMatte.** All took effect with no error. A neighbour moved against it, and a child parented to it | `locked` | measured |
| `setParentWithJump` against the setter | The setter keeps the layer in place and rewrites its values: Position [100,150] reads [-123.2,186.6], Scale 200, Rotation -30, world [100,150]. `setParentWithJump` keeps the values and the layer jumps to [205.8,190.0]. Both undo with null. No argument throws `requires 1 parameter`. On a keyed child the setter shifts every key by the parent's value at the playhead, speeds and influences unchanged | `parents` | measured |
| `boxTextSize` on an existing box | Takes through `setValue` on the TextDocument, and a held document with no `setValue` changes nothing. [200,100] to [400,200] to [120,300]: lines 3, 3, 8. **`boxTextPos` stays [-100,-50]**, so the top left stays and the box does not recentre; Position and Anchor do not move. Writing `boxTextPos` is accepted and ignored at [0,0], the one value tried here (section 22 reads the rest). Per key: `setValueAtTime` holds a size a key. On point text `Text document not of Box document type.` | `box` | measured |
| A long marker param | 1 KB, 64 KB and 1 MB: `getParameters` reads the same string, length and last characters, in memory and after save and reopen. 19 ms to write 1 MB. Quotes, backslash, `\r`, `\n` and non-ASCII survive. A marker comment and a layer comment take 1 MB too. The file grows by what it holds: 3.97 MB, saved in 47 ms | `long_param`, `reopened` | measured |

Implications for the bridge: `docs/dev-notes/phase3-contracts.md` section 2, "What the probes measured". The fake does not model these yet, so they stand as `pending` rows in `test/fake-ae/traps.json` until it does (P3-21). Not measured: what `docs/dev-notes/phase3-contracts.md` calls a real key drag or the Gradient Editor; Layer.id across a project import; an effect's Point param or Time Remap written on a live stretched layer (L-38 and L-40 together); a negative stretch on any property but Rotation; why the UI Card family opens dirty.

## 21. Reversed tracks and a style switched off (p47_reversed, p48_style_off, 2026-11-02)

Run through `aeb probe run`, one script each, AE 26.5 on macOS. Results in `probes/results/26.5-mac/`.

### p47, reversed

A keyed Position, a keyed Fill Color and a control Rotation on a layer at -100, -200 and -50, written with the speed in each candidate unit, after the stretch and before it, each held to a twin at stretch 100 at nine points. `T0` 3.4, keys at 1 s and 2 s, out speed 156.2 at influence 40, in speed 45 at 70.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| What unit a spatial or COLOR speed takes on a reversed layer | **A size: stored = comp speed x \|S\| / 100.** Written so after the stretch, 0 played error at all nine points, on all three stretches, Position and Fill alike | `position_*_after_magnitude`, `fill_*_after_magnitude` | measured |
| What a negative speed does there | Stored 0, on every side: 20.98 px off on Position and 0.06 on Fill, whatever the stretch | `*_after_signed` | measured |
| The control | Rotation takes the signed unit, as p43 read: 0 error signed, 43.65 degrees off as a size | `rotation_*_after_*` | measured |
| Written before the stretch | The same, plus the 0.01 frame x \|S\| / 100 the keys move early (p43): 0.128 px, 0.256 and 0.064 | `*_before_*` | measured |
| Tangents on a reversed layer | Go with their sides: a comp out tangent is the layer's in tangent, key index 2 | `position_*_after_magnitude` keys | measured |
| What a reversal of keys that stand does | Every stored speed stays, on all three families, the list now descending in comp time, and it plays the mirror to within the early shift | `*_reversal` | measured |
| One key reversed | Lands at `start - (t - oldStart)` less the early shift, its interpolation as it was | `*_one_key` | measured |

Through the build's own path, on real AE: Position, Rotation and Stroke Color on one layer at -200 (`handoff/rt15-neg-01`) pass `aeb motion verify`, 312 comparisons, played 7 of 7 segments, 21 readings, and `aeb ae ingest` reads 0 human changes.

### p48, style off

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| A style never applied | `enabled` false, `canSetEnabled` false, `isModified` false, and a write in it throws `...the property or a parent property is hidden.` | `never`, `write_in_never` | measured |
| A style applied and switched off | `enabled` false, **`canSetEnabled` true**, `isModified` true, `active` false, its values kept, and it takes writes | `off`, `write_in_off` | measured |
| On again | `enabled = true` writes on an applied style | `off_on_again` | measured |
| The Layer Styles group | `enabled = false` writes, and leaves each style's own `enabled` true; `canSetEnabled` true on a layer with a style | `on_top_off` | measured |
| Across a reopen | All of the above read the same | `reopened` | measured |
| What a removed style leaves | Not read: `remove()` throws `Can not "remove" this property, because parent is not an INDEXED_GROUP`, and Remove All (2072) changed nothing on a solid. A human's delete in the UI is unmeasured | `gone_remove`, `gone2` | not measured |

Implications for the bridge: `docs/dev-notes/phase3-contracts.md`, P3-33 and the paragraph after it.

## 22. What the read side stands on (p49 to p55, p53b, 2026-11-02)

Run through `aeb probe run`, one script at a time, AE 26.5 on macOS, in the background, on AC with the display held on, the write preference off, no modal. Results are in `probes/results/26.5-mac/`, the projects each script saved beside them and gitignored. p49, p51 and p52 ran again as cases were added, and the numbers here are from the last run of each. p53b is apart from p53 because it tries a command id by guess. A row's "reopened" is a real save, close and open. Numbers that need it are printed to 17 digits from the bits, as `AEB.exactText` does.

### p49, attrs

One of each kind on a 400x300 comp: camera, spot, parallel, ambient and point light, null, solid, adjustment solid, shape, point text, box text, precomp, `test.svg` as footage. The 13 kinds read the same after reopen, 0 of 494 rows differ.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `blendingMode` on a camera and on each light | **Reads undefined, typeof `undefined`, no throw**, on all five. A write does not throw and reads back 5220 on the same object, an expando on the wrapper: after reopen it reads undefined again | `layers`, `blendingMode_write_on_camera_and_lights`, `reopened_kinds` | measured |
| What else is undefined on a camera and a light | threeDLayer, threeDPerChar, quality, samplingQuality, frameBlending, frameBlendingType, preserveTransparency, effectsActive, motionBlur, guideLayer, audioActive, audioEnabled, timeRemapEnabled, hasAudio, isTrackMatte, hasTrackMatte, trackMatteType, collapseTransformation, canSetCollapseTransformation, canSetTimeRemapEnabled, isNameFromSource | `layers` | measured |
| What does read on a camera and a light | autoOrient `CAMERA_OR_POINT_OF_INTEREST`, adjustmentLayer false, environmentLayer false, hasVideo false, nullLayer false, shy, solo and locked false, stretch 100, enabled true, comment empty, isNameSet true. `lightType` reads on a light and throws everywhere else: `Unable to access lightType because layer is not a LightLayer.` `cameraOption` is a PropertyGroup on a camera, `lightOption` on a light, undefined everywhere else | `layers` | measured |
| Defaults on an AV layer (null, solid, adjustment, shape, text, precomp, footage) | blendingMode NORMAL, threeDLayer false, threeDPerChar false, autoOrient `NO_AUTO_ORIENT`, quality BEST, samplingQuality BILINEAR, frameBlending false, frameBlendingType `NO_FRAME_BLEND`, preserveTransparency false, effectsActive true, motionBlur false, guideLayer false, environmentLayer false, audioActive false, audioEnabled true, timeRemapEnabled false, hasVideo true, hasAudio false, isTrackMatte false, hasTrackMatte false, trackMatteType `NO_TRACK_MATTE`, shy, solo and locked false, stretch 100 | `layers` | measured |
| What differs by kind | collapseTransformation true on shape and text, false on the rest; canSetCollapseTransformation false on shape and text, true on the rest; **canSetTimeRemapEnabled true only on a precomp**, false on a solid, a null and the SVG; isNameSet false on null, solid, adjustment, precomp and footage, true on camera, light, shape and text | `layers` | measured |
| `label` at its default | **Differs by kind**: camera 4, light 6, null, solid, adjustment and text 1, shape 8, precomp 15, footage 5, new comp 15 | `layers`, `comp_defaults` | measured |
| Top-level groups | Camera: Marker, Transform, Camera Options. Light: Marker, Transform, Light Options, so **no Layer Styles, Effects or Masks group**. AV: 15 groups. Shape 11, text 10, each with Layer Styles, Effects, Masks | `top_groups` | measured |

| CompItem member | Default on a new comp | Write | Result |
|---|---|---|---|
| motionBlur, frameBlending, preserveNestedFrameRate, preserveNestedResolution, hideShyLayers | false | true | takes, holds after reopen |
| pixelAspect | 1 | 1.5 | takes, holds |
| shutterAngle, shutterPhase | 180, 0 | 90, -45 | takes, holds |
| displayStartTime, displayStartFrame | 0, 0 | 10, then 77 | **one setting**: 10 s reads frame 300, and frame 77 reads 2.5666 s, 2.56923590256924 s at 29.97 |
| dropFrame | false, at 30 and 29.97 | true | takes on both, holds |
| resolutionFactor | [1,1] | [2,2] | takes, holds |
| renderer, renderers | `ADBE Advanced 3d`; `ADBE Advanced 3d`, `ADBE Calder`, `ADBE Ernst` | `ADBE Calder`; [] | renderer takes, holds; renderers throws `It is a readOnly attribute.` |
| motionBlurSamplesPerFrame, motionBlurAdaptiveSampleLimit | 16, 128 | 32, 256 | takes, holds |
| label, comment | 15, empty | 5, text | takes, holds |
| draft3d | false | true | **Accepted with no error and reads false**, after reopen too |
| time | 0 | 1.5 | takes, holds |

| Mask attribute | Default | A write |
|---|---|---|
| rotoBezier | false | takes; vertices and tangents stay as written |
| maskFeatherFalloff | `FFO_SMOOTH` | takes |
| maskMotionBlur | `SAME_AS_LAYER` | takes |
| color | **cycles**: three masks on one layer read [0.910,0.573,0.051], [0.498,0.271,0.165], [0.957,0.427,0.839] | takes |
| inverted | false | takes |
| maskMode | ADD | takes |
| locked | false | takes |

All hold after reopen. A new mask holds the layer's rectangle, [0,0], [0,200], [300,200], [300,0], closed, Feather [0,0], Opacity 100, Expansion 0, named `Mask 1`. Adding a mask invalidates a reference held to an earlier one (`ReferenceError: Object is invalid`, seen in the first run, line 180).

| MarkerValue member | Default | A write, read back from a layer and a comp marker, and after reopen |
|---|---|---|
| chapter, cuePointName, url, frameTarget, comment | empty strings | survives |
| eventCuePoint | **true** | survives |
| label | 0 | survives |
| protectedRegion | false | survives |
| duration | 0 | survives |
| getParameters | {} | survives, every value a string: `b: 2` reads `"2"` |

The six-argument constructor sets comment, chapter, url, frameTarget, cuePointName and params. `new MarkerValue("plain")` written to a layer or a comp reads every default above.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Members of a TextDocument | 61 on point and box alike, methods `characterRange`, `composedLineCharacterIndexesAt`, `composedLineRange`, `paragraphCharacterIndexesAt`, `paragraphRange`, `resetCharStyle`, `resetParagraphStyle`. On point text every `box*` member but `boxText` throws `Text document not of Box document type.` `strokeColor` throws with no stroke on | `text_reflect_*`, `text_values_*` | measured |
| Takes through `setValue`, point and box alike | fauxBold, fauxItalic, horizontalScale (1 is 100%), verticalScale, firstLineIndent, startIndent, endIndent, spaceBefore, spaceAfter, baselineShift, tsume, leading, autoLeading, ligature, kerning, digitSet, direction, also fontCapsOption, fontBaselineOption, autoKernType, leadingType, lineJoinType, baselineDirection, lineOrientation, fontSize, fillColor, applyStroke, strokeWidth, strokeOverFill, applyFill, autoHyphenate, everyLineComposer, hangingRoman, noBreak, font, text | `text_writes_point`, `text_writes_box` | measured |
| Refuses | **superscript, subscript, allCaps, smallCaps throw `It is a readOnly attribute.`** They are written through `fontBaselineOption` (`FONT_FAUXED_SUPERSCRIPT`, `FONT_FAUXED_SUBSCRIPT`) and `fontCapsOption` (`FONT_ALL_CAPS`, `FONT_SMALL_CAPS`), and each read then follows, true. composerEngine: `LATIN_CJK_ENGINE cannot be set, use UNIVERSAL_TYPE_ENGINE`. boxOverflow is read-only. strokeColor assigned with no stroke on is dropped with no error | `text_writes_*` | measured |
| Writes that move another member | leading turns autoLeading false. **autoLeading false alone leaves leading 0.00999999977648.** kerning turns autoKernType from `METRIC_KERN` to `NO_AUTO_KERN`. fontSize moves an auto leading (43.2 to 57.6). applyStroke makes strokeColor readable, [0,0,0]. boxAutoFitPolicy rewrites boxTextSize ([300,200] to [300,25.6]). RTL direction makes composedLineCount 2 and baselineLocs hold 3.4e38 | `text_writes_*` `changed` | measured |
| `boxTextPos` | **Takes, and the text moves**: [10,10], [-100,-50], [-150,0], [0.5,0.5] read as written and `sourceRectAtTime` follows. Only **[0,0] reads unchanged**, which was the one value p46 tried | `box_pos_cases` | measured |
| `setValue` of a document as read | **The default fill moves once**: 0.92156898975372 to 0.92156994342804 on all three, 2^-20, then 0 changes on four more trips. A fill or stroke written reads as float32, [0.20000000298023, ...], and 0 changes over three trips | `noop_setvalue` | measured |
| What a default is here | MyriadPro-Regular, 36, leading 43.2 auto, fill 235/255: the app's Character panel state at this run, not a constant of AE | `text_values_point` | inferred |
| Per-run read | **`characterRange(a, b)` exposes per-run values**, 50 members. On AAABBB with the second run written: first and second range read their own value, a range over both reads **undefined**, and the document reads the first character. Held after reopen | `two_read`, `reopened_two` | measured |
| Per-run members | fauxBold, fauxItalic, horizontalScale, verticalScale, baselineShift, tsume, leading, autoLeading, ligature, kerning, digitSet, fontCapsOption, fontBaselineOption, autoKernType, tracking, fontSize, fillColor, font, applyFill, applyStroke, strokeWidth, strokeOverFill, lineJoinType, baselineDirection, noBreak: written on one run, the other keeps its value | `run_writes` | measured |
| Whole-paragraph members | firstLineIndent, startIndent, endIndent, spaceBefore, spaceAfter, direction, justification, leadingType, autoHyphenate, everyLineComposer, hangingRoman: a write through a range takes on both runs | `run_writes` | measured |
| What undefined means on a range | Not always a mix: leading and kerning read undefined on a range with no number written, autoKernType on an untouched run beside a written one, strokeColor and lineOrientation on any range | `run_reflect`, `run_writes` | measured |

Implications for the bridge: `AEB.X.nameOf` returns `String(value)`, so `flags.blend` is the string `undefined` on a camera or a light today, and `20-walk.jsx`'s `try` does not catch that, since nothing throws. A leaf held to an AE default needs the default by kind where it differs by kind (`label`, `collapseTransformation`). A mask's `color` has no constant default to be held to. `AEB.X.RUN_FIELDS` reads 4 of the 25 per-run members, so a human's bold on one run reaches no field. A script cannot write `draft3d`, so an op on it would do nothing with no error. p46's row and the sentence in `docs/dev-notes/phase3-contracts.md` that `boxTextPos` writes are ignored rest on [0,0] alone. A text op that writes back a document as read changes `fillColor` by 2^-20 on a layer with AE's default fill.

### p50, remap

| Nested comp | Duration | Keys AE writes (time, value) | Duration less last value | Layer outPoint |
|---|---:|---|---:|---:|
| 96 at 30 | 3.2000000000000002 | (0, 0), (3.2000000000000002, 3.2000000000000002) | 0 | 3.2000000000000002 |
| 7 at 24 | 0.29166666666666669 | (0, 0), (0.29166666666666669, 0.29166666666666669) | 0 | 0.29166666666666669 |
| 1001 at 29.97 | 33.400066733400067 | at the same rate (33.400066733400067, 33.400066733400067); **in a 30 fps host the time reads 33.400065104166664**, 1.63e-6 early, value as before | 0 | 33.400066733400067 |
| 100 at 60 | 1.6666666666666667 | (0, 0), (1.6666666666666667, 1.6666666666666667) | 0 | 1.6666666666666667 |

Both keys LINEAR. `hasMin` and `hasMax` read true on the property, `minValue` 0 and `maxValue` the nested duration, before Time Remapping is on too. A comp asked for at 30000/1001 reads `frameRate` 29.97003173828125 and `frameDuration` 0.033366700033366697, which is 1/29.97, so 1001 frames read 33.400066733400067 and not the 33.400033 asked.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| The last key's value | **The whole duration, to the bit, on all four, not the duration less a frame.** `valueAtTime` at the last key, at the outPoint and past it read the same | `enable_*` | measured |
| Shorten the nested comp from 96 to 15 frames, under keys at 1 s = 2.5 s and 3.2 s = 3.2 s | **Times kept, every read clamps to the new duration**: (1, 0.5), (3.2, 0.5), `keyValue` and `valueAtTime` alike, `maxValue` 0.5. The remapped layer's outPoint stays 3.2. A control with no remap reads outPoint 0.5 | `short_after` | measured |
| The same after reopen | Identical | `short_reopened` | measured |
| Lengthen it back, after that reopen | **The stored values were kept**: (1, 2.5), (3.2, 3.2000000000000002) to the bit, and the control's outPoint reads 3.2 again. So the clamp is on the read, and the file holds the old values | `short_lengthened_again` | measured for the reads, inferred for the file |
| Lengthen a nested comp past the last key, 30 to 96 frames | Keys do not move, (1, 1) stays last, `maxValue` 3.2, outPoint stays 1 on the remapped layer and on the control | `long_after`, `long_reopened` | measured |
| A remap value past the duration, or negative | **Thrown**: `Unable to call "setValueAtTime" because of parameter 2. Value 5 out of range 0 to 3.2.` The same from `setValueAtKey` and `setValuesAtTimes` | `past_value_*`, `past_valuesAtTimes` | measured |
| What a refused write leaves | **A new key at that time, with the value the curve already held**: `setValueAtTime(1, 5)` throws and leaves (1, 1), `setValuesAtTimes([0.5, 1.5], [7, -2])` leaves (0.5, 0.5) and nothing at 1.5, and both are in the file after reopen. `setValueAtKey` on a key that stands leaves it as it was | `past_value_new_time`, `past_value_negative`, `past_valuesAtTimes`, `past_reopened` | measured |
| A key past the comp's duration in time | Accepted: `setValueAtTime(10, 1)` makes a third key at 10 with value 1, the layer's outPoint stays 3.2, `valueAtTime(10)` reads 1 and at the outPoint 3.2. Duration less last value then reads 2.2 | `past_time` | measured |

Implications for the bridge: a human who shortens a nested comp changes the read of every key above the new length with no key touched, and lengthening it restores them, so an export taken between reads a `keyValue` the file does not hold. `maxValue` reads the nested duration, so keys at it can be read as possibly clamped. A refused remap write leaves a key, so a build or an update that catches the throw and goes on has changed the track. `IR_VALUE_RANGE` stands on the throw. A remap key on a host at another rate lands on the host's tick and its value does not.

### p51, paths

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| A path never written | Shape path: 0 vertices, `closed` false. Mask path: the layer's rectangle, 4 vertices, closed | `s_never_written`, `m_never_written` | measured |
| 1 vertex, closed and open | Accepted on both, read back as written, the same after reopen | `s_n1_*`, `m_n1_*`, `sf_*`, `mf_*`, `reopened_static` | measured |
| 2 vertices, closed and open | Accepted on both, the same after reopen | `s_n2_*`, `m_n2_*` | measured |
| 0 vertices | **`s.vertices = []` throws** `Unable to set "vertices". Value array does not have at least 1 element(s).` before any `setValue`. **`new Shape()` holds 0 vertices, closed true, and `setValue` takes it on both**, so does a value read from a path never written: 4 vertices read 0, the same after reopen | `s_n0_*`, `new_shape`, `*_empty_new`, `*_empty_from_shape_fresh` | measured |
| A key with 12 vertices and a key with 13, shape and mask | **Taken as they are, 12 and 13 read back, by `setValueAtTime` and `setValuesAtTimes`**, open or closed, tangents or none, the same after reopen. A third key at 12 holds 12 | `*_key_12_13*`, `reopened_keyed` | measured |
| What `valueAtTime` reads between them | **The higher count, at every time strictly between**, and each key's own count on the key: 12 then 13 reads 13 from 0.25 to 2, 13 then 12 reads 13 to 0.75 and 12 from 1. AE adds the vertex itself | `s_12_13_at_half`, `m_12_13_at_half` | measured |
| A key closed and a key open | Both kept. Between them it reads the first key's flag, the second from its own time | `*_key_closed_open` | measured |
| **Where the counts are not kept** | Key 2 rewrites key 1: **1 then 2 turns key 1 into 2 vertices, the one point twice; 2 then 1 turns key 1 into 1 vertex; 12 then `new Shape()` turns key 1 into 0 vertices, the 12 gone.** 1 then 1, 1 then 3, 2 then 3, 3 then 4 and 1 then 13 keep both. Shape and mask alike, the same after reopen | `*_pair_*`, `*_empty_key` | measured |
| A key of another count copied in | `setValueAtTime` of a 5-vertex key on a track of 8 at a new time is taken: 8, 5, 8, neighbours untouched, reading 8 between. At a key's own time it replaces it, 8, 5, 5. Mask into shape and shape into mask are taken | `paste_shape`, `paste_mask`, `paste_cross` | measured |
| Mask noise | A mask vertex written 240 reads **240.000030517578** on every write, where a shape path reads 240, 2^-15. Others read within 3.1e-5 of the shape path | every `m_*`, `*_at_half` | measured |

Implications for the bridge: AE holds a path's count per key, so a per-key merge of paths is not bound to one count. A write to a keyed path with 0, 1 or 2 vertices can rewrite the key before it, so a `setPath` op on such a path is not a write to one key. Between keys of two counts `valueAtTime` reads a vertex neither key holds, so a played read of such a track is AE's alone. A mask path read against a written one differs by 3e-5 with nobody having touched it.

### p52, ids

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| The counter | One counter for items and layers. **A comp takes 12 ids**, a layer, folder or footage item 1: comps 1, 13, 25, 37, 49, and layers from 13 in a project with one comp | `reuse_layer`, `reuse_comp` | measured |
| An id after a delete | **Never reused**: 18 deleted, the next are 19 and 20. 20, 19 and 17 deleted, saved, closed, opened: the next are 21 and 22. So the counter is in the project | `reuse_layer` | measured |
| A comp's id after a delete | The same: 25 deleted, then 37 and 49. 49 and 37 deleted, reopened: 61 and 73 | `reuse_comp` | measured |
| `importFile` of a project into one whose ids collide | `canImportAs` true, returns a Folder named for the file. **Every comp, layer, folder and footage id is new**: A_main 13 reads 33, A_nested 1 reads 51, layers 33, 30, 29, 28, 27, 26 read 34 to 39 top down, so their order reverses. They continue from B's counter, and collide with nothing in B. B's own ids do not move | `A_before`, `B_after_import_1` | measured |
| What survives an import | Comments, comp comments, comp and layer markers with `protectedRegion` and every parameter, keys, parent and matte, each remapped to the new ids | `B_after_import_1` | measured |
| A second import | Another whole copy, ids 67 to 99, the same comments and markers: one token on two layers with no copy made inside the project. After reopen 0 of 12 items differ | `B_after_import_2`, `B_after_reopen` | measured |
| Import into an empty project | Ids restart from that project's counter, 3, 4, 5 to 9, 21, 22, none A's own | `empty_after_import` | measured |
| A's recorded ids after an import | **In B they name other layers**: id 30, A's precomp layer, is B's own precomp layer there | `A_before`, `B_after_import_1` | measured |
| `reduceProject` | Returns the number removed, 4 and 1. Ids of what stays do not move, the counter runs on, 40. Solids of an unused comp go. No dialog | `reduce_one`, `reduce_two` | measured |
| Edit Copy and Paste by `executeCommand`, AE in the background, the comp in the viewer, the layer selected | **Both work**: Copy 19, Paste 20. Same comp: `orig 2`, new id 31, directly above, same comment and marker with parameters and keys, and it comes in selected | `paste` | measured |
| Paste into another comp | With that comp in the viewer: `orig`, new id 32, **not numbered**, same comment and marker | `paste` | measured |
| Cut then Paste, Cut 18 | **The id does not come back**: 27 reads 34, 29 reads 36 in another comp, comment and marker kept. Copy, delete the original, Paste the same: 26 reads 38 | `paste` | measured |
| Undo of a delete | `executeCommand(16)` brings the layer back with its own id, 39, comment, marker and keys | `paste` `after_undo` | measured |
| `findMenuCommandId("Undo")` | **Returns 2371, not 16.** Running it restored nothing, and a 16 after it restored nothing either | `menu_ids`, an earlier run | measured |
| A child and its parent pasted together | Both new ids, the copy's parent is the copy, `kid 2` under `mum 2` | `paste` `after_pair` | measured |
| A duplicate's name, name never set | **Not numbered where the name comes from the source**: precomp, solid, footage (solid item and file) and null, `isNameSet` false on the copy too, and a layer named then cleared with `name = ""`. **Numbered where the name is the layer's own**: `Camera 1` reads `Camera 2` and 3, `cam` reads `cam 2`, `Light 2`, `Shape Layer 2`, `words 2`, `given 2` | `dup_names` | measured |
| `comp.duplicate` | Numbered: `src_comp 2`, `src_comp 3`, and a copy of the copy `src_comp 4` | `dup_names` | measured |
| `replaceSource(other, false)` | Returns undefined. Comment, marker, keys and id all kept. A name never set follows the new source, a name set stays. Remap keys stay at (0, 0), (2, 2) on a 3 s source, outPoint 2. A solid's layer takes the new source's duration, out 4 reads 3 | `replace_source` | measured |

Implications for the bridge: P3-28's first step, the `Layer.id` on record, joins a layer only in the project it was built in, since a project imported into another reads new ids and the old numbers can sit on another layer, with the tokens and markers verbatim. An id never comes back inside a project, so an id on record that is gone is gone, but for an undo. `Layer.id` changes on a cut and paste, as on a precompose, with the token held by one layer, so the token stands there. Two imports hold one token on layers no copy made, which is what the name and leaf steps of P3-28 see with no original among them. The step that keeps a name before the count finds nothing on a copy of a precomp, solid, footage or null layer, where both read the same name. A human layer's `ae:` id derived from its AE id changes on an import.

### p53, styles

Each style applied through its command on its own solid, and all of them on one: 97 leaves, and 110 rows with the groups. **On a solid, with all nine on, on a shape layer and on text, the same list and the same values**, 0 differ. Every leaf reads `enabled` true, `canSetEnabled` false, `isModified` false, `active` true, unapplied too, and the values of a style never applied are the same as applied. These are the defaults a build's unwritten leaves are held to. OneD unless marked.

| Style | Group, command | Leaves | Defaults, matchName after the slash |
|---|---|---:|---|
| Drop Shadow | `dropShadow/enabled`, 9000 | 10 | `mode2` 5, `color` [0,0,0,1] (COLOR), `opacity` 75, `useGlobalAngle` 0, `localLightingAngle` 120, `distance` 5, `chokeMatte` 0, `blur` 5, `noise` 0, `layerConceals` 1 |
| Inner Shadow | `innerShadow/enabled`, 9001 | 9 | `mode2` 5, `color` [0,0,0,1] (COLOR), `opacity` 75, `useGlobalAngle` 0, `localLightingAngle` 120, `distance` 5, `chokeMatte` 0, `blur` 5, `noise` 0 |
| Outer Glow | `outerGlow/enabled`, 9002 | 12 | `mode2` 11, `opacity` 75, `noise` 0, `AEColorChoice` 1, `color` [1,1,0.74509803921569,1] (COLOR), `gradient` not readable (NO_VALUE), `gradientSmoothness` 100, `glowTechnique` 1, `chokeMatte` 0, `blur` 5, `inputRange` 50, `shadingNoise` 0 |
| Inner Glow | `innerGlow/enabled`, 9003 | 13 | `mode2` 11, `opacity` 75, `noise` 0, `AEColorChoice` 1, `color` [1,1,0.74509803921569,1] (COLOR), `gradient` not readable (NO_VALUE), `gradientSmoothness` 100, `glowTechnique` 1, `innerGlowSource` 1, `chokeMatte` 0, `blur` 5, `inputRange` 50, `shadingNoise` 0 |
| Bevel and Emboss | `bevelEmboss/enabled`, 9004 | 15 | `bevelStyle` 2, `bevelTechnique` 1, `strengthRatio` 100, `bevelDirection` 1, `blur` 5, `softness` 0, `useGlobalAngle` 0, `localLightingAngle` 120, `localLightingAltitude` 30, `highlightMode` 11, `highlightColor` [1,1,1,1] (COLOR), `highlightOpacity` 75, `shadowMode` 5, `shadowColor` [0,0,0,1] (COLOR), `shadowOpacity` 75 |
| Satin | `chromeFX/enabled`, 9005 | 7 | `mode2` 5, `color` [0,0,0,1] (COLOR), `opacity` 50, `localLightingAngle` 19, `distance` 11, `blur` 14, `invert` 1 |
| Color Overlay | `solidFill/enabled`, 9006 | 3 | `mode2` 1, `color` [1,0,0,1] (COLOR), `opacity` 100 |
| Gradient Overlay | `gradientFill/enabled`, 9007 | 10 | `mode2` 1, `opacity` 100, `gradient` not readable (NO_VALUE), `gradientSmoothness` 100, `angle` 90, `type` 1, `reverse` 0, `align` 1, `scale` 100, `offset` [0,0] (TwoD spatial) |
| Stroke | `frameFX/enabled`, 9008 | 5 | `mode2` 1, `color` [1,0,0,1] (COLOR), `size` 3, `opacity` 100, `style` 1 |
| Pattern Overlay | `patternFill/enabled`, no command | 5 | `mode2` 1, `opacity` 100, `align` 1, `scale` 100, `phase` [0,0] (TwoD spatial) (read unapplied) |
| Blending Options | `ADBE Blend Options Group`, on with the first style | 8 | `Global Angle2` 120, `Global Altitude2` 30, `Layer Fill Opacity2` 100, `R Channel Blend` 1, `G Channel Blend` 1, `B Channel Blend` 1, `Blend Interior` 0, `Blend Ranges` 1 |

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Three leaves with no value | `gradient` on Outer Glow, Inner Glow and Gradient Overlay is `NO_VALUE`: `value` throws `Can not get or set a value from this property ...`, so a default for it is not a script's to read | `style_*` | measured |
| A style applied and untouched | `enabled` true, `canSetEnabled` true, `isModified` **false**, on the group and on Layer Styles above it. Blending Options reads `enabled` true, `canSetEnabled` false | `style_*`, p53b `default_cleared` | measured |
| A style never applied | Layer Styles, Blending Options and each group read `enabled` false, `canSetEnabled` false, `isModified` false, `active` false. Pattern Overlay has no command and reads only so | `never_tree` | measured |
| Delete one style: the group selected (`prop.selected = true`), Edit Clear (21) | **Works**, comp in the viewer, layer selected or not (selecting the group selects the layer). The layer stays. The group reads `enabled` false, `canSetEnabled` false, `active` false, **`isModified` true and its values kept**, distance 33. Its sibling is untouched. A write in it throws `...the property or a parent property is hidden.`, and `enabled = true` throws `...because canSetEnabled is false.` | `clear_with_layer`, `clear_group_only`, p53b `again` | measured |
| The same on a style at its defaults | Reads as a style never applied: `isModified` false. Only the Layer Styles group above it differs, `enabled` true and `canSetEnabled` true | p53b `default_cleared` | measured |
| A deleted style applied again | **Comes back with what it held**: distance 33, color [1,0,0,1] | p53b `again` | measured |
| A style off, then deleted | Reads as deleted | p53b `off_then_cleared` | measured |
| Edit Clear on the Layer Styles group | Every style goes: group and Layer Styles read `enabled` false, `canSetEnabled` false, `isModified` true, values kept | `clear_top` | measured |
| Remove All | `findMenuCommandId("Remove All")` gives 2072, which is **Effect, Remove All**: nothing happens, the styles stay, as p48 read. **Layer, Layer Styles, Remove All is 3744**, the id after Show All (3743), Convert to Editable Styles is 3740, Layer Styles 3739. Layer selected, viewer active: every style goes and **every value goes back to its default**, distance 33 reads 5. All of it reads as never applied, `isModified` false, Blending Options included | `menu_ids`, `remove_all_by_name`, p53b `remove_all` | measured; 3744 found by neighbour and by its effect |
| Across a reopen | All of the above read the same | `reopened`, p53b `reopened` | measured |

A human's Delete key is not run here: Edit Clear from a script on a group the script selected is as near as a script gets.

Implications for the bridge: what `AEB.X` keeps today, `enabled || canSetEnabled`, leaves out a style cleared, a style removed and a style never applied alike, which is P3-29's absent style, and it is right on all three reads. A cleared style keeps values no leaf reports as live, so a read of its values finds them unchanged, and only `enabled` and `canSetEnabled` say it went. An update that applies a style a human cleared brings back the old values, where one a human removed comes back at AE's defaults. `gradient` is the one leaf a script cannot hold to a default.

### p54, rate

A comp at 30 fps, layers at stretch 100, 200, 50, 133, -100 and -200, keys at 1, 1.2345, 46/30 and 67/30 s on Position and Rotation with eases, layer and comp markers on and off the frame grid, a nested comp under a remap with keys, a precomp, a control comp. Then `comp.frameRate` to 60, 24, 29.97 and 30, each read in full, then reopen.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| Does AE keep seconds | **Yes, to a tick.** No key or marker snaps to the new frame grid: at 24 a key at 46/30 s sits on frame 36.7998. Each time lands on a tick of the new rate, p33's S: 1.5333333333333334 reads 1.5333251953125 at 24 and 1.5333249916583249 at 29.97 | `to_24`, `to_2997` | measured |
| 30 to 60 | **Nothing moves**, every time to the bit: 60 shares 30's ticks | `to_60` | measured |
| How far a time moves | To the nearest tick of the new rate: worst 1.63e-5 s at 24, 0.40 of a tick, and 2.07e-5 s at 29.97, 0.50 of a tick, across all six stretches | `to_*` | measured |
| 30 to 60 to 24 to 29.97 and back to 30 | **Not exact**: 1 stays, 46/30 returns, 1.2345052083333334 reads 1.23447265625 and 67/30 reads 2.23330078125, one tick of 30 (3.26e-5 s) early, on stretch 100 and 200. Stretch -100 and 133 return to the bit. The same after reopen | `back_to_30`, `reopened` | measured |
| A key's value | **Moved on one layer**: at stretch 50, Rotation 30 read 30.000834259673006 and Position [140,120,0] read [140.00011405433034,120.00011405433037,0] at 29.97, and back at 30 those returned and the next key read 60.000651045470718 and [200.00008396524026,180.00001399420671,0], its time 1.5333170572916666. Every other layer's values stayed to the bit. Cause not read | `to_2997`, `back_to_30` | measured; cause unknown |
| Speeds and influences | Stored numbers unchanged on every eased key at every rate. On LINEAR keys the chord is derived again, so remap speed -6.0979 reads -6.0982 at 24 and -6.0988 back at 30 | `to_*` | measured |
| Layer timing | **startTime, inPoint, outPoint and stretch do not move**, on every layer, off the new grid included, s133's 0.50001223780502724 and s-100's in point 8.9996666666666663 | `to_*` | measured |
| Layer markers | Move with the keys, on ticks | `to_*` | measured |
| Comp markers | The same: 1.2345052083333334 reads 1.2344970703125 at 24 and 1.2344726562499999 back at 30 | `to_*` | measured |
| Comp fields | **These do snap to the new frames, upward**: 10 s at 29.97 reads 10.01001001001001, 300 frames, the work area 20 and 200 frames, the playhead 46/30 s reads frame 37 at 24, 1.5416666666666667. Back at 30 all three read their first values | `to_*` | measured |
| A nested comp under the remap | **Untouched**: its rate, duration, keys, markers and layers read the same at every step, and so does the control comp. Remap values do not move, remap key times move as any key does, 1.2345052083333334 reads 1.2344970703125, and a last key at time 3.2000000000000002 reads 3.1999918619791665 at 24 with its value still 3.2000000000000002 | `to_*`, `nested` | measured |
| A precomp with no remap | Its layer timing does not move | `to_*` | measured |
| Across a reopen | The same as `back_to_30` to the bit | `reopened` | measured |

A rate changed through the Composition Settings dialog is not run here; `comp.frameRate` is.

Implications for the bridge: AE holds seconds and the IR holds frames, so a human's change of rate moves every frame number of that comp with no key touched, and leaves keys off whole frames of the new rate. The comp's duration, work area and playhead are the exception, whole frames of the new rate, and layer timing is the other, seconds that did not move. A time read after a rate change differs from the same key before it by up to half a tick of the new rate, and a key's value on a stretched layer by 8e-4, with no human on the key.

### p55, comp delete

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| `comp.remove()` on a comp a layer uses | Returns undefined, no refusal, no dialog. **The layer goes with it**: `host` 6 layers read 5, comment, marker and id gone from the project, and the rest keep their ids. A held reference throws `ReferenceError: Object is invalid` | `one_after`, `one_held_layer` | measured |
| What pointed at that layer | **A child**: parent none, keys and values kept to the number, so it moves on screen by what the parent gave it (inferred). **A matte consumer**: `hasTrackMatte` false, `trackMatteLayer` null, `trackMatteType` still ALPHA. **A Set Matte param**: 4 reads 1, which on that layer is its own index. **An expression by name**: the text stays, `expressionEnabled` reads true, `expressionError` reads `Expression disabled. Error at line 1 ...layer named 'inner' is missing...`, and Position falls back to the static value | `one_after` | measured |
| Is anything left pointing at nothing | Those three, the matte type, the param and the expression. No layer is left with no source. The same after reopen | `reopened` | measured |
| Used by two comps, twice in one | All three layers go: `h1` 3 reads 1, `h2` 2 reads 1 | `two_after` | measured |
| The middle of a chain, a in b in c | c's layer goes, and a stays, unused | `chain_after` | measured |
| Undo of the delete | `executeCommand(16)`: the comp back with id 112, the layer with id 136, its comment and marker | `undo_restored` | measured |
| A solid's item removed through `layer.source.remove()` | The layer goes the same way. The Solids folder stays, empty | `solid_after` | measured |

Implications for the bridge: a human's delete of a nested comp deletes every layer that used it in comps P3-8 walks, so they read as layer deletions beside `HUMAN_COMP_DELETED`, with no dangling layer to report. The consumer of such a layer stands in the state P3-24 keys on. A child keeps its keys and loses its parent's motion, which reads as one change to its parent field. An expression that named the layer reads `expressionEnabled` true with an error, so its text alone does not say it is off.

### Not measured

A real Delete key or a drag in the UI; the Composition Settings dialog; a layer with audio; what the bytes of an `.aep` hold for a clamped remap key, beyond reading them back; a remap on a live stretched layer (L-38 and L-40 together, still open from section 20); why a key's value moved at stretch 50; a rate of 59.94 or 23.976; copy and paste with AE frontmost, or with the Timeline panel focused; a `pasteFrom` on a character range; a Character panel state other than this machine's.

## 23. Comp motion blur and a broken expression (p56, p57, 2026-11-07)

After Effects sat at its startup screen from 01:39 with p56's first launch lock held (`aeStillRunning`), so nothing was sent then. It came up idle at 08:11, its project empty, so the DoScriptFile queued at 01:38 never ran. Both probes then ran alone with `aeb probe run <name> --ae-path "/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app"` (why the path, below), each in under a second (`app_version` 26.5x89, `elapsed_ms` 547 and 339). Results: `probes/results/26.5-mac/p56_comp_motionblur.json` and `p57_expression_error.json`.

**p56, `CompItem.motionBlur` written on one comp** (stage D W4, why every comp of the edited kitchen reads true). Comps `before` (made first), `inner` (a layer of `main`), `main`, `outer` (holding `main`), then `later` and `pre` (a precompose from `main` after the write, its rate set to 24).

| step | motionBlur true on |
|---|---|
| fresh | none |
| `main.motionBlur = true` (with `main` open in the viewer) | `main`, `inner` |
| a new comp `later` | `main`, `inner` |
| `inner`'s rate to 30, then a layer of `main` precomposed into `pre` | `main`, `inner`, `pre` |
| `main.motionBlur = false` | none |
| `later.motionBlur = true` | `later` |
| save, close, open | `later` |

A write goes down to every comp the written comp nests, true and false alike, and a comp precomposed from it reads it too. It does not go up to a comp nesting the written one, nor to a comp made later or one unrelated, and the project keeps it through a save and reopen. p49's write left another comp false because those two comps nested neither way. frameBlending and shutterAngle never moved. The edited kitchen's four comps are the main comp, two comps it nests (Nested 24 and Human comp) and one precomposed from it (Human pre 24), so the four rows are what AE holds after the human's one write. Not measured: a comp nested two deep, and AE's General preference Switches Affect Nested Comps, which this Mac's preference files hold no entry for (so it stands at AE's default, on) and which may be what spreads it. For the update stage: a motionBlur write on a comp overwrites the value of every comp it nests, and the fake does not model it.

**p57, `Property.expressionError`** (P3-61). Eight expressions on one comp, each read before anything evaluates it and after `valueAtTime(0, true)`, `valueAtTime(0, false)`, `value` and `valueAtTime(2, false)`: one naming a missing layer, one that does not parse (`value +`), one that fails only after 1 s, one that runs, one switched off, one on a keyed Opacity, one naming a layer that is deleted later, and one on Source Text; then the two naming that layer after it is deleted, and five after a save, close and open.

| when | what `expressionError` holds |
|---|---|
| just after the script sets them | the failure, at once, for the missing layer, the syntax error, the keyed Opacity and Source Text; empty for the one failing after 1 s until `valueAtTime(2, false)` |
| after the named layer is deleted | empty until `valueAtTime(0, false)`, then the failure; `valueAtTime(0, true)` leaves it empty |
| after a save, close and open | empty until `valueAtTime(0, false)`, then the failure; on Source Text `valueAtTime(0, true)` already fills it |
| switched off | empty at every step, though it names a missing layer |

`expressionEnabled` stays true on every broken expression, though AE's text opens "Expression disabled". The keyed Opacity under its broken expression plays its keys (0 at 0 s, 100 at 2 s). No read raised a modal under `beginSuppressDialogs`: the run ended, saved and reopened. Each read took 0 to 4 ms, 36 ms once (the first evaluation after the reopen). The texts: "Expression disabled. Error at line 1 in property ‘Position’ of layer 8 (‘missing’) in comp ‘host’. \rError: layer named ‘nobody’ is missing or does not exist. ...", with curly quotes and a lone `\r`; a syntax error's starts "Expression Disabled\nError at line 2" (one line further than the source's) and ends with `SyntaxError: Unexpected token '}'` and the source under a `▶` marker. So the exporter's evaluation at 0 before its read is needed, the fake's reading (filled once a value read runs it) is AE's after a reopen, and a failure after time 0 is not seen.

## 24. The update's failure path and one Undo (p58_reopen, p59_undo, 2026-11-13)

Run 2026-11-13 on the Mac Studio through `aeb probe run`, one script at a time, AE 26.5x89 by the machine's pin, the write preference off. Results: `probes/results/26.5-mac/p59_undo.json`, `make_p58_fixture.json` and `p58_reopen.json`; the projects each one saved are beside them and gitignored. The questions are probes A and B of `docs/dev-notes/phase3-update-plan.md`, which steps 3 and 4 of its run in After Effects rest on. Getting there:

- The first launch of p59 met a locked Mac. After Effects did not answer `count windows` in 30 s (`LAUNCH_NO_ANSWER`), so nothing was sent. The window list read from outside (`CGWindowListCopyWindowInfo` through JXA, no AppleEvent to AE) held no dialog. `caffeinate -u -t 240` lit the display at the lock screen, unlocking nothing, and After Effects answered the next launch at once, as section 17 found.
- That launch stopped at the probe's own guard. The open project was untitled with unsaved items, and every probe closes the open project unsaved, so p58, p59 and the fixture maker return before `PROBE.begin` where `app.project.dirty` is true and `numItems` above 0: nothing is touched, no `.aep` is saved, and the runner says the probe did not reach `PROBE.end()`. Peter saved the project, and the runs went through with `caffeinate -d -i -t 900` holding the display on.

### p59, one Undo

Every case starts on a new project, and every value is read before the group and after the Undo, layers matched by `Layer.id`. The scene: a comp of 640x360, 4 s, 30 fps, with a solid under a Gaussian Blur, a solid for timing, a null, a solid for a layer style, a gradient shape layer in p02's structure A, a locked solid, a shape layer with a path, Position keyed three times with an ease, Rotation keyed twice and a marker, a text layer, and the `aeb` comp marker with `protectedRegion` and a buildId parameter. p59 ran three times as cases were mended (a style opacity of 128, out of the style's own 0 to 100; the preset moved to a G-Fill its file addresses; three saves added so the stops can be read); the numbers are from the last run.

| Case | Result | Evidence | Confidence |
|---|---|---|---|
| One group holding every kind of write an update makes | 20 writes in 348 ms, none refused: a sentinel folder; Opacity; Position rewritten whole with its eases; Rotation cleared to a static; a path; a Gaussian Blur param; a text document, then one run of it through `characterRange`; Drop Shadow switched on by `executeCommand(9000)`, with Deselect All (2004) and the layer selected, then its opacity; `applyPreset` on a selected G-Fill; `setParentWithJump`; startTime and outPoint; label; `enabled`; a layer marker; a comp marker; the `aeb` marker's buildId rewritten in place; a shape layer and a text layer added and moved; a gradient layer added with its preset. 26 fields changed. **One `executeCommand(16)`, 29 ms: 0 fields differ from before the group.** The sentinel and the three added layers are gone, and a held reference to any of them throws `ReferenceError: Object is invalid`; the comp's holds. The project reads dirty | `all` | measured |
| The preset's stops | A script cannot read them, so the probe saved before the group, after the presets inside it, and after the Undo, and `src/ae/rifx.ts readGradients` read the three: no Grad Colors stream; the preset's stops on both G-Fills, the layer that was there and the one added; no stream again | `all`, `p59_grad_*.aep` | measured |
| A second Undo | Takes back the scene's last step, `locked = true`: one command undoes one group, and nothing of the update is left for it | `all.second_undo` | measured |
| P3-27's save to a copy and back, before the group | One Undo, 0 fields differ; `app.project.file` stays on the working file; dirty true | `saved_before` | measured |
| The same two saves inside the open group, between writes | One Undo takes back the writes on both sides of them: a save does not split a group | `save_inside` | measured |
| A save after the group (a good update saved, then the animator's Undo) | One Undo, 0 fields differ, dirty true | `save_after` | measured |
| The run.json folder channel after the group, in no group of its own (`AEB.evidence.saveChannel`'s steps: a parent folder, four folders moved under it, the evidence copy saved, the parent removed, the working file saved) | **Ten Undo steps come before the update's.** The first brings the channel's five folders back (8 items read 13), then each `parentFolder` and `addFolder` is a step of its own, and the 11th takes back the update | `channel_after` | measured |
| The channel in a group of its own after the update's | The first Undo changes nothing visible, since the folders were added and removed, and the second takes back the update | `channel_own_group` | measured |
| The channel inside the update's group | One Undo takes back the update, and no folder comes back | `channel_inside` | measured |
| An op that throws inside the group | The comment on the locked layer throws, as p46 measured, after the sentinel, a static and a key list; `endUndoGroup` after the catch is quiet, and one Undo takes back all three | `failure` | measured |
| An empty group after a write outside any group | **The Undo takes back the write outside**: an empty group is no undo step. With the sentinel alone in the group, the Undo takes the sentinel and leaves the write outside | `empty_group` | measured |
| A group opened and closed inside the update's group | One Undo takes back the writes before it, inside it and after it | `nested` | measured |
| Undo on a project just saved, closed and opened | Nothing changes, dirty stays false, and nothing is shown: the history goes with the close | `reopen` | measured |

### p58, reopen

`make_p58_fixture` made the project: a comp holding a footage layer of a PNG it wrote with `saveFrameToPng` into its staging folder, which the runner deletes after the run, and three text layers, on the default font, on a PostScript name no machine has, and on Menlo-Regular. `make-p58-fixture.mjs` then renamed, in the saved bytes and each to a name of the same length so no chunk changed size, the PNG (`p58_footage.png` to `p58_missing.png`) and Menlo-Regular (to `AebNoFont-Reg`), and wrote `data/p58_missing.aep`: the same chunk tree, 25 bytes apart.

| Question | Result | Evidence | Confidence |
|---|---|---|---|
| A PostScript name no machine has, set by script | **Kept**: `font` and `fontObject.postScriptName` read `AebProbeNoFont-Regular` and `isSubstitute` reads true, drawn with the substitute (Myriad Pro, the default font here, from Adobe Fonts), and `app.fonts.missingOrSubstitutedFonts` lists it at once | `make_p58_fixture` | measured |
| What a saved project holds of them | The PNG's name twice in ASCII (the alias record's `fullpath` and one more), Menlo-Regular once in UTF-16BE in the text document, and the family nowhere apart. After Effects writes an XMP packet after the RIFX form, so a form's declared size is not the file's (`assertWhole` checks only that it fits) | the fixture step | measured |
| `app.open()` of the fixture, under `beginSuppressDialogs` | **No modal: 106 ms, and the script went on.** `dirty` reads false. The footage item reads `footageMissing` true, a FileSource whose `file` and `missingFootagePath` keep the path it had; both texts read `isSubstitute` true with their names kept, and `missingOrSubstitutedFonts` lists both | `open_fixture`, `fixture_state` | measured |
| P3-13's rollback, on a working copy saved from it | Close and open in 96 ms; a copy saved and saved back; writes to the footage layer's Opacity and to each text; close without saving and open, 117 ms: every write gone, dirty false. Inside an open undo group the same, 125 ms, and `endUndoGroup` after the reopen is quiet | `reopen_work`, `rollback`, `group_rollback` | measured |
| A text written on a layer whose font is missing | The words change and the font stays the missing one, `isSubstitute` true: the write does not put the substitute in its place | `writes` | measured |
| A footage file deleted under an open project | **A modal raised by no script call**: "A file could not be found. "<path>/p58_footage.png" ( 3 :: 88 )", OK only, on Peter's screen. The maker's project stayed open after its run, and the runner then deleted the staging folder with the PNG in it. Only the maker's projects name `p58_footage.png`, so it was not the reopen's `open()`, which went on, and the window list 45 s after the reopen's launch held no dialog. When After Effects reached for the file was not read. The maker now closes its project before it saves the channel | Peter's screenshot | seen once; its trigger not read |

Implications for the bridge: one Undo takes back an update whole, whatever it wrote, through saves, menu commands, presets and a group opened inside, so P3-13's failure path is the Undo, and the close and reopen is the fallback, which raises no modal on a project with missing footage and missing fonts. The sentinel has to be the group's first write, since an Undo after a group with nothing in it takes back the animator's own last step. The channel goes inside the update's group on success, or the animator's first Undo brings its folders back, and in a group of its own on the failure path, after the Undo. A file deleted under an open project raises a modal outside any script, which no `beginSuppressDialogs` covers, so a run must not delete a file a project it leaves open reads.

## Launcher requirement learned the hard way (applies to every probe and to the bridge CLI)

- `DoScriptFile` AppleEvents are queued by AE. Killing `osascript` (shell timeout, or the default 120 s AppleEvent timeout `-1712`) does NOT stop the AE script; it keeps running with the "Executing Script <name>.jsx..." progress dialog blocking the UI (the dialog's time counter does not refresh while the engine is busy; its Cancel button works).
- If a second `DoScriptFile` arrives while a script is still running, AE shows a modal warning and does NOT run the second script: `After Effects warning: Attempt was made to run a second script while another script was already running. Second script was not run. Try using 'DoScript "your_script_here" with override' to change this behavior.` Every further DoScriptFile sent while that modal is up returns immediately (result `1`) without running, and AE's accessibility tree is not exposed (System Events sees the process but no windows), so the modal cannot be dismissed programmatically.
- Bridge rule: launch exactly one script at a time, wait for `osascript` to exit (use an AppleScript `with timeout of N seconds` block instead of a shell kill), never use `with override`, and bound long work inside the script (chunk it) rather than from the shell. `scripts/run.sh` now refuses to start while another `DoScriptFile` osascript is alive.

## Second launcher requirement: parse-time errors pop a modal that nothing in the script can suppress

- `app.beginSuppressDialogs()` only covers runtime dialogs. A syntax error in the `.jsx` is reported by AE itself before any statement runs, as a modal on the user's screen: `Unable to execute script at line 91. Unterminated string constant` (seen once, from the first p03 draft: the shell heredoc had turned the backslash-u-2028 escape into a raw U+2028 character inside a string literal, and ExtendScript treats U+2028 as a line terminator even when written as an escape; acorn with `ecmaVersion: 3` reports exactly the same position, `91:76`). The osascript call returned result `1` after 25 s, the project was left untouched, and the probe had to be fixed and rerun.
- Bridge rule: every generated script must be parsed with a strict ES3 parser before launch (`lint.mjs` here: acorn `ecmaVersion: 3` on the file with `#include` lines removed, plus rejection of raw non-ASCII, U+2028/U+2029, arrow functions, const/let, trailing commas and ES5 array methods). Keep all string data ASCII with `\uXXXX` escapes or `String.fromCharCode`, and never write `.jsx` through a shell heredoc that may interpret escapes.

## Third launcher requirement: two installs share one bundle id (2026-11-07)

- Creative Cloud installed After Effects 27.0 beside 26.5 on the morning of 2026-11-07 (`/Applications/Adobe After Effects 2027`, 07:10), and both answer to `com.adobe.AfterEffects.application`. With two installs and no `--ae-path`, `aeb` addresses the newest by name (`chooseMacApp`, 6.10 rule 5), so every bare `aeb ae run` and `aeb probe run` on this Mac now goes to 27.0, a version no probe has run on.
- Rule 8's question (`count windows`, `requireAnswer` in `src/ae/launch.ts`) asks whether any After Effects is running and then asks the chosen app. With 26.5 running and 27.0 chosen, the question launched 27.0 (an AppleEvent to an app that is not running starts it), waited out its 30 s while 27.0 started, and refused with `LAUNCH_NO_ANSWER`, naming the AE that was running. Nothing was sent to either AE. The 27.0 it started was quit with a plain `quit` event inside `with timeout`.
- With `--ae-path` to the 26.5 app, the by-name form (`using terms from application id`, then `tell application "Adobe After Effects 2026"`) ran p56 and p57, its first live use. Peter kept both installs and pinned 26.5 the same day: `aeb ae pin <app>` writes `<aeb home>/.aeb/ae-pin.json`, which every launch with no `--ae-path` addresses, and a launch now refuses with `LAUNCH_OTHER_AE` rather than start a second After Effects beside an open one (P3-68, ARCHITECTURE 6.10 rules 5 and 8).

## Deliverables present

`scripts/evidence.jsx`, `scripts/p01_channel.jsx` .. `scripts/p12_misc.jsx` plus the per-variant `scripts/p08_{misc,inc_none,eval_*,evalfile_*,inc_*}.jsx`, `scripts/run.sh`, `scripts/run_p08.sh`, `scripts/run_rest.sh`, `scripts/gen_probe_ffx.py`, `extract.mjs`, `lint.mjs`, `png.mjs` (8- and 16-bit), `summarize.mjs`, `render_tables.mjs`, `dumpgrad.mjs`, `sample_misc.sh`, `data/*.ffx` (18), `data/payload_*.jsx` (5), `data/test.svg`; `results/`: 24 JSON files (`p01` .. `p12`, the eleven `p08_*`, `p02_gradients.gradients.json`, `p09_throughput.gradients.json`), `matchname-tables.md`, `p08_timing.txt`, 44 PNGs, 23 `.aep` files (largest `p04_ease.aep` 9.6 MB and `p09_throughput.aep` 8.7 MB; nothing over 20 MB).

Nothing in the brief was left unrun except the 20 MB and 50 MB payload variants, which the agreed gate skipped because the 5 MB variant already took 115-156 s per method (see section 8).
