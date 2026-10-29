# Phase 1 requests and notes from src/raster

- Contract: `rasterizePaint(paint, path, size, scale): Promise<PngBuffer>` with `PngBuffer = Uint8Array` (defined
  and exported by src/raster; types.ts has no PngBuffer). Extensions, all optional: `paint` may be a paint stack
  (bottom first, Figma fills order), `path` one BezierPath or a list, and a fifth argument
  `{ fillRule, images, patternTiles, report }`. The `rasterize` PlanDecision's `{ paint, path, size, scale }` maps
  onto it directly; the caller supplies the node's winding rule as `fillRule` (BezierPath carries none).
- Paints are FigmaScene shapes (src/figma/scene.schema.json): gradient handles normalized to the node size. MCP
  dumps that carry `gradientTransform` instead of handles need the figma module's handle recovery first.
- Math: one affine gradient space (origin handle 0, x toward handle 1, y toward handle 2) for all four gradient
  types; angular t = clockwise angle from handle 1 over 360 via `Shader.MakeSweepGradient` with that matrix as the
  local matrix; diamond t = |x| + |y| computed per device pixel in JS (Skia has no diamond shader; the L1 form
  matches the four-quadrant CSS Figma's own export writes). Colors interpolate unpremultiplied in sRGB (Skia's
  default); whether Figma interpolates premultiplied is unverified.
- Unverified, flagged in code: the direction of `imageTransform` for STRETCH (taken as node-normalized to
  image-normalized, Figma's crop convention; fixture F1 settles it), the unit of a PATTERN paint's `spacing` (taken
  as node units) and the hexagonal row offset (half a pitch). IMAGE `filters` (exposure and the rest) are ignored.
- src/canvaskit/types.ts requests are listed in phase1-requests-render.md (same casts).
