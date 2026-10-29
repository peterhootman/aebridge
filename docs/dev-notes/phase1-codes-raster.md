# Report codes emitted by src/raster (Phase 1)

Rows for docs/report-codes.md. rasterizePaint pushes these into `opts.report` with stage `raster`; the plan or
import step that calls it may restate the stage as its own (`import`, `build`). RasterError carries
RASTER_INVALID_INPUT. GRADIENT_RASTERIZED stays with the planner that decides to rasterize; raster does not emit it.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `RASTER_INVALID_INPUT` | error | raster | rasterizePaint was given a non-positive size or scale, or a path whose v, i and o arrays differ in length | Fix the caller; the plan decision carries size, scale and path |
| `RASTER_IMAGE_MISSING` | warn | raster | An IMAGE paint's bytes (by imageRef or imageHash) were not supplied or could not be decoded; a gray hatch was drawn in its place | Fetch the image (MCP `image` op or REST image fill) and rasterize again |
| `RASTER_PATTERN_PLACEHOLDER` | warn | raster | A PATTERN paint arrived without a rendering of its source node (`opts.patternTiles[sourceNodeId]`); a gray hatch was drawn | Export the source node as PNG and pass it with its size |
| `RASTER_PAINT_UNSUPPORTED` | warn | raster | A paint type rasterizePaint does not know (anything but SOLID, the four gradients, IMAGE and PATTERN) was skipped | Report the paint type; the plate lacks that paint |
| `RASTER_BLEND_UNSUPPORTED` | warn | raster | A paint blend mode with no Skia equivalent (LINEAR_BURN) was drawn as NORMAL inside the plate | Expect a color difference where that paint overlaps others |
| `RASTER_GRADIENT_DEGENERATE` | warn | raster | A gradient's three handles are collinear (no invertible gradient space); the area was filled with the last stop color | Check the gradient handles in Figma |
