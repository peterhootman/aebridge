# Phase 1 report codes from the svg module (src/svg)

Rows for docs/report-codes.md. Every item the importer emits has stage `svg` (the module name, the library-caller
convention of section 3.4; `aeb import svg` writes them into report.json beside the IR). Thrown errors
(`SvgImportError`, codes in the `SvgErrorCode` union of src/svg/report.ts) carry the same codes in `error.report`.

## New codes

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `SVG_PARSE_ERROR` | error | svg | The SVG is not well-formed XML (a fatal xmldom error); no document was produced | Re-export the SVG; the message names the parser error and position |
| `SVG_NOT_SVG` | error | svg | The root element is not `<svg>` (or the input is not text); no document was produced | Pass an SVG file; Figma's export is File > Export > SVG with "Include id attribute" on |
| `SVG_TOO_LARGE` | error | svg | The SVG text is larger than the 64 MB input limit; nothing was parsed | Export a smaller frame, or split it |
| `SVG_TOO_COMPLEX` | error | svg | More than 200,000 elements, nesting deeper than 256, or a comp above the layer refuse budget (1000, section 10.18) without `--force`; no document was produced | Split the frame, flatten groups, or pass `--force` for the layer budget |
| `SVG_SANITIZED` | warn | svg | Something unsafe was removed before import: the DOCTYPE (entities), processing instructions, control characters (U+0003 is AE's line break), scripts, foreignObject and other embedded documents, event attributes, external or non-raster hrefs, external `url()` values | Nothing for a Figma export; for other files check that nothing visible depended on the removed parts |
| `SVG_XML_WARNING` | warn | svg | A non-fatal XML parser warning or error (an undefined entity, a duplicate attribute); the parse continued | Usually nothing; fix the file if text looks wrong |
| `SVG_SIZE_CLAMPED` | warn | svg | The root size was unusable or beyond After Effects' 30,000 px comp limit: the viewBox size, the 300x150 default, or a uniform scale-down was used | Check the comp size; export the frame at a sane size |
| `SVG_UNSUPPORTED` | loss | svg | A feature the importer does not build: SMIL animation, `<style>` sheets, markers, `<textPath>`, per-character text positions, nested `<svg>` clipping, a clip-path on a clipPath, skewed text or images, a mask or clip reference that names nothing, CSS basic-shape clips | Rebuild that part in AE, or export it from Figma as part of a flattened vector |
| `SVG_GEOMETRY_INVALID` | warn | svg | An element whose path data or transform does not parse, or whose coordinates are not finite or exceed 1e7, was skipped | Re-export; the element is missing from the import |
| `SVG_USE_SKIPPED` | warn | svg | A `<use>` that names nothing, is cyclic, is nested deeper than 32, or exceeds the document-wide budget of 10,000 instantiated elements (use bombs, reused masks) was skipped | Usually a broken or hostile file; flatten the symbols before export |
| `SVG_PAINT_UNSUPPORTED` | loss | svg | A paint the importer cannot represent exactly: a url() that names nothing or a non-paint element, a vector (non-image) pattern, an image pattern on a stroke, spreadMethod reflect or repeat, a radial focal point away from the center, an elliptical radial on a stroke (drawn circular), a gradient text fill (first stop used), more than 16 stops, a tiled image pattern (placed as one tile) | Check the layer; rasterize it in Figma (`*` prefix) when the look matters |
| `SVG_FILTER_UNSUPPORTED` | loss | svg | A filter primitive outside the four Figma signatures (drop shadow, inner shadow, layer blur, background blur) and the plain Gaussian blur, a spread (feMorphology), a shadow blend mode the Drop Shadow effect cannot draw, an id signature that disagrees with the primitives, or a filter reference that names nothing | Rebuild the effect in AE, or rasterize the node in Figma |
| `SVG_IMAGE_SKIPPED` | warn | svg | An `<image>` or image pattern whose data is not an embedded base64 PNG, JPEG, GIF or WebP, is larger than 64 MB, or has no readable pixel size was skipped (external images are never fetched) | Re-export with images embedded |
| `SVG_CLIP_DROPPED` | info | svg | A clip path or an opaque rectangular mask covers the whole frame, the whole comp or all of the content it applies to (Figma's frame clip), so no mask or matte was built | Nothing |
| `SVG_CLIP_MASK` | info | svg | A clip path on one layer without effects, mattes or masks became same-layer masks (`derivedFrom: 'clip'`, ADD and SUBTRACT per the clip-rule) | Nothing |
| `SVG_CLIP_MATTE` | info | svg | A clip path became a `▨` alpha matte layer shared by every layer of the clipped content | Nothing |
| `SVG_MASK_MATTE` | info | svg | An SVG `<mask>` became the track matte (ALPHA for mask-type alpha or an opaque white luminance mask, LUMA otherwise) above its first consumer | Nothing; for LUMA check the matte renders as expected |
| `SVG_STROKE_ALIGN_RECOVERED` | info | svg | Figma's inside or outside stroke (exported with simplify stroke off: a doubled stroke under a `path-N-inside-N` or `path-N-outside-N` mask) was rebuilt as construction (a): the doubled stroke clipped by same-layer masks synthesized from the fill geometry (section 10.11) | Nothing |
| `SVG_FILLS_MERGED` | info | svg | Consecutive elements with one geometry and transform (Figma writes one element per fill of a multi-fill node) were merged into one layer with several paints | Nothing |
| `SVG_TEXT_LINES_SPLIT` | info, warn | svg | info: lines of one `<text>` start at different x (center or right alignment the SVG no longer states), so each line is its own point-text layer at its drawn position; warn: line gaps differ inside one block and the smallest is used as leading | Re-join the lines in AE if the text will be edited; set the justification there |
| `BACKGROUND_BLUR_ADJUSTMENT` | info, warn | svg | info: a background blur became a `» name blur` adjustment layer (a solid masked by the node's geometry, Gaussian Blur at the Figma radius times `effects.bgBlurMultiplier`, a marker naming the radius) parented to its node, directly below it (section 10.15); warn: the node has no vector geometry (the plate's whole box blurs), or the plate ended at the bottom of a precomp where it blurs nothing | For the warn, move the adjustment layer back above the background in AE |
| `SVG_RASTERS_UNUSED` | warn | svg | `--rasters <dir>` was given, but the SVG importer does not place per-layer raster exports yet | Import the PNGs by hand, or use `aeb import figma` |
| `SVG_RASTER_DEFERRED` | loss | svg | The planner asked to rasterize a layer (an angular or diamond gradient, more than 16 stops, a `*` node); the SVG importer has no raster step yet, so the layer stays vector | Rasterize in AE, or import the frame through `aeb import figma` |
| `SVG_REFERENCE_SKIPPED` | warn | svg | `--reference <png>` could not be read or is not a PNG; no reference plate | Pass the Figma PNG export of the same frame |
| `SVG_PLAN_FAILED` | error | svg | planIsolation or applyPlan threw (other than the layer-budget refusal); the document is kept as the importer built it | Report it with the SVG; the import is usable but unplanned |

## Existing codes the svg module also emits (add `svg` to the Stage column; fill the blank rows)

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `EMPTY_NODE_SKIPPED` | info | svg (and plan) | An element with no fill and no stroke paint, empty geometry, or text with neither fill nor stroke produced no layer (10.21) | Nothing; `--keep-empty` and `--keep` are figma import flags |
| `HIDDEN_NODE` | info | svg (and import) | svg: `visibility="hidden"` built the layer switched off, shy, label 16; `display="none"` skipped the element | Switch the layer on in AE if it should show |
| `SKEW_BAKED` | info | svg (and import) | A non-uniform scale or skew in the element's transform was baked into the path vertices; the layer transform stays at identity rotation and 100% scale | Nothing; a stroke under a non-uniform scale keeps one width |
| `GROUP_OPACITY_INLINE` | info | svg (and plan) | Element or group opacity on content that became one shape layer was put on that layer's root group (`ADBE Vector Group Opacity`, atomic, measured p05) | Nothing |
| `GROUP_OPACITY_PRECOMP` | info | svg (and plan) | Opacity on content of several layers: the layers were precomposed (sized to their bounds, CT off) and the opacity set on the precomp layer (10.9) | Nothing |
| `ISOLATION_PRECOMP` | info | svg (and plan) | A filter (effects or styles) or a mix-blend-mode on content of several layers: the layers were precomposed (CT off) and the effects or blend set on the precomp layer (10.8) | Nothing |
| `MATTE_PRECOMP` | info | svg (add to the existing row) | svg: content that already uses a track matte was precomposed so a clip or mask can matte it, or a mask's content of several layers became a matte precomp | Nothing |
| `FRAME_EFFECT_APPROX` | loss | svg (and plan) | svg: a second (or later) inner shadow on one node was dropped (After Effects has one Inner Shadow style per layer) | Add the shadow by hand (a duplicate layer with the style) |
| `CALIBRATION_DEFAULT` | info | svg (add to the existing row) | svg: blur and shadow sizes used calibration defaults (`effects.blurMultiplier`, `effects.bgBlurMultiplier`, `effects.shadowSoftnessMultiplier`) recorded in `calibration.assumed`, until probe P10 runs | Run probe P10 on the target AE |
| `FONT_SUBSTITUTED` | warn | svg (add to the existing row) | svg: a text names no font-family (Inter, Figma's default, is assumed) or names a family the fonts module does not resolve on this machine (After Effects will substitute it; the preview draws the vendored fallback) | Install the font, or run `aeb fonts doctor` |
| `TEXT_ASTRAL_REPLACED` | warn | svg (and import) | Characters outside the Basic Multilingual Plane were replaced by U+FFFD (runs re-indexed) until probe P12 shows AE keeps them | Retype the characters in AE if needed |
| `TEXT_LINE_SEPARATOR_REPLACED` | info | svg (add to the existing row, level becomes info, warn) | svg: U+2028 in SVG text became the IR's forced line break U+0003 and U+2029 a paragraph break `\r` | Nothing |
