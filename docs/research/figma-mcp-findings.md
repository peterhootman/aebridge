# Live finding (2026-10-27): the Figma MCP `use_figma` tool is a complete, token-free extractor

Tested against the research fixture file CJPPf3LE3pSL703NxzaEV0 (page "Page 1", frame "Root" 900x700 with nested GROUP > GROUP > FRAME > VECTOR nodes rotated 30/120/180/-90 and flipped H/V/HV), through the Figma MCP server connected to Claude Code (whoami: plan "Peter Hootman's team", tier pro, seat Full, role admin, so the MCP budget is 200 reads/day, 10/min).

What a read-only `use_figma` script returns per node (verified):
- `relativeTransform` (Plugin API semantics: relative to the nearest FRAME/COMPONENT/INSTANCE/CANVAS container, GROUP and BOOLEAN_OPERATION are skipped; e.g. G2 inside G1(+10 deg) reports its own absolute -10 deg), AND `absoluteTransform` (2x3, world space). Having absoluteTransform removes the chaining ambiguity entirely: compute parent-relative transforms as inverse(parentAbsolute) * childAbsolute.
- `rotation` (degrees, Plugin convention: counter-clockwise positive; a horizontal flip reports -180 with a det<0 matrix, so decompose the matrix, never trust `rotation`).
- `size` via width/height, `fills`, `strokes`, `strokeWeight`, `strokeAlign`, `effects`, `opacity`, `blendMode`, `isMask`.
- `fillGeometry` and `strokeGeometry` (arrays of {windingRule, data} SVG path strings in node-local space) on FRAME, RECTANGLE, VECTOR etc.; NOT on GROUP (throws "no such property on GROUP node"), so guard by type. `vectorPaths` on VECTOR nodes.
- TEXT nodes: characters, fontName {family, style}, fontSize, lineHeight, letterSpacing, textAlignHorizontal, textAutoResize (and getStyledTextSegments for runs).
- `await node.exportAsync({ format: 'SVG_STRING' })` works (returns the SVG text; the same dialect as the UI export). `exportAsync({format:'PNG', constraint:{type:'SCALE', value: 2}})` returns bytes (standard Plugin API; not re-tested here).
- `exportAsync({ format: 'JSON_REST_V1' })` is NOT supported in this context ("export format is not supported").
- The script output is JSON-serialized and returned to Claude; there is a 50,000 character limit on the code argument, and large scenes should be dumped in chunks (per top-level child, or by node id list) to keep each response manageable.

Implications for the bridge design:
1. Add a THIRD first-class Figma input path next to REST and manual export: "MCP dump". The repo ships `figma/extract.plugin.js`, a self-contained Plugin API script (ES2017, runs inside use_figma) that walks a frame and emits the bridge's Figma scene JSON (ids, names, types, absoluteTransform, size, geometry, paints, strokes, effects, text runs, masks, clips, component ids, image hashes via `figma.getImageByHash(hash).getBytesAsync()` base64 when small). Claude Code pastes it into use_figma and saves the returned JSON to disk; the CLI then imports it exactly like a REST payload. This needs no PAT, no REST Tier 1 budget, and works on a corporate machine as long as Claude Code can reach the Figma MCP.
2. The scene JSON must carry `transformSpace: "absolute" | "parent" | "container"` and the importer must normalize to parent-relative using absoluteTransform when present.
3. Images: the Plugin API gives image bytes by hash (figma.getImageByHash) so raster fills need no /v1/files/:key/images call on the MCP path.
4. Figma Motion keyframes are reachable on this path too (node.animations / manualKeyframeTracks per research), so Figma-authored motion can be imported without REST.

## Second check (verified in the same session)
- `await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 2 } })` returns a Uint8Array (PNG magic bytes confirmed, 1995 bytes for a 100x50 vector at 2x); `btoa` exists in the use_figma sandbox, so bytes can be returned base64 inside the JSON. Keep per-call payloads modest (chunk large frames: one call per top-level child or per image).
- `figma.getImageByHash` and `figma.createImage` are functions, so raster fills can be fetched by `paint.imageHash` -> `figma.getImageByHash(hash).getBytesAsync()`.
- Figma Motion is exposed: every node has `animations`, `manualKeyframeTracks` (objects) and `timelines` (the test frame reports `[{"id":"1:2","duration":2}]`), plus `reactions`. So Figma-authored motion can be read on the MCP path without REST (REST exposes none of it).
- The fixture has no TEXT nodes; text-run reading (getStyledTextSegments) was not exercised here but is standard Plugin API.
