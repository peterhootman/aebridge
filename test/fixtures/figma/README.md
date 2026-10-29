# Figma fixtures (Phase 1)

Real Figma frames built for workflow 1 (Figma frame to a layered, editable After Effects project), plus their
reference renders and motion readbacks. Built on 2026-10-28 through the Figma MCP `use_figma` tool (Plugin API).

- File key: `CJPPf3LE3pSL703NxzaEV0` (scratch fixture file in Peter's drafts, "Peter Hootman's team", pro plan).
  URL: `https://www.figma.com/design/CJPPf3LE3pSL703NxzaEV0/?node-id=6-2`
- Page `Page 1` (`0:1`) holds the research transform fixture, frame `Root` (`1:2`). It was not modified.
- Page `aebridge fixtures` (`6:2`) holds everything below. Document color profile: `LEGACY`.

Other fixture folders: `rest/` (public REST responses), `../svg/figma/` (SVG dialect samples). MCP dumps of
these frames go in `mcp/` (written by the capture step, not by this one).

## Top-level nodes on `aebridge fixtures`

| Node | Id | Type | Canvas x, y | Size | Notes |
|---|---|---|---|---|---|
| UI Card | `6:5` | FRAME | 200, 200 | 360 x 520 | main import case |
| Feature Grid | `7:4` | FRAME | 640, 200 | 390 x 300 | simpler second import case |
| Motion | `9:4` | FRAME | 1080, 200 | 390 x 300 | Figma Motion keyframes, 2 s timeline |
| Button | `6:3` | COMPONENT | 200, 820 | 86 x 41 | main component for the two card instances (outside every frame) |

## Fonts

Only Inter is used: `Inter Regular`, `Inter Medium`, `Inter Semi Bold`, `Inter Bold` (Figma style names; note the
space in "Semi Bold"). When the capture was made Inter was not installed on this Mac; since 2026-10-28 13:31 the
Inter 4.1 static faces sit in `~/Library/Fonts` (byte-identical to `fonts/vendor/inter`, put there by another session or
the user, not by this repo's tools), so a run on this Mac resolves every face. Figma's own Inter is a slightly different
build (advances differ by up to 1.6 px per short string). Wherever Inter is missing, the importer and the AE runtime
must report `FONT_SUBSTITUTED` for every text layer here, never fail silently; the fake AE, which knows no Inter,
exercises that path on every test run.

## UI Card (`6:5`)

Frame: white fill, `cornerRadius` 24 with `cornerSmoothing` 0.6, `clipsContent` true, one `DROP_SHADOW`
(color #17123A at 18 percent, offset 0, 12, radius 32, spread 0). Children in paint order (bottom first):

| Id | Name | Type | Exercises |
|---|---|---|---|
| `6:6` | Banner Linear Gradient | RECTANGLE | `GRADIENT_LINEAR`, 3 stops (#6D4AFF, #B84AFF at 0.55, #FF7A59), diagonal `gradientTransform` `[[0.5,0.5,0],[-0.5,0.5,0.5]]`; clipped by the card's rounded corners |
| `6:7` | Radial Blob | ELLIPSE | `GRADIENT_RADIAL` (identity transform), stop alpha 0.9 to 0; extends outside the card (x 210, y -60, 200 x 200) so the frame clip matters |
| `6:8` | Back Arrow Flipped H | VECTOR | open stroke path (`windingRule` NONE), round caps and joins, 2.5 px white; horizontal flip via `relativeTransform` `[[-1,0,38],[0,1,22]]` |
| `6:9` | Badge New Rotated 15 | FRAME (auto layout) | `rotation` 15 (counter-clockwise in Figma), radius 10, amber fill |
| `6:10` | Badge Label | TEXT | Inter Bold 11, letter spacing 6 percent, inside the rotated frame |
| `6:11` | Glass Chip Background Blur | FRAME (auto layout) | `BACKGROUND_BLUR` radius 16 behind a white 22 percent fill, white 40 percent INSIDE stroke; sits over the banner and the radial blob |
| `6:12` | Status Dot | ELLIPSE | small solid ellipse in auto layout |
| `6:13` | Chip Label | TEXT | Inter Medium 12, white |
| `6:14` | Header | FRAME (auto layout) | horizontal auto layout, spacing 14, counter-axis CENTER, no fill |
| `6:17` | Avatar | GROUP | mask group: first child is the mask |
| `6:15` | Avatar Mask | ELLIPSE | `isMask` true, `maskType` ALPHA (circle mask) |
| `6:16` | Avatar Photo | RECTANGLE | `IMAGE` fill, `scaleMode` FILL, hash `0367b8718f6d02c568e02405454fab5fad4bda50` |
| `6:18` | Name Stack | FRAME (auto layout) | vertical auto layout, spacing 2 |
| `6:19` | Name | TEXT | "Maya Okafor", Inter Bold 20 |
| `6:20` | Subtitle Two Runs | TEXT | ONE text node, two styled runs: "Product Designer" Inter Bold #6D4AFF, " at Northwind" Inter Regular #6B6880 (13 px) |
| `6:21` | Stats Bar Top Border | FRAME (auto layout) | one-sided border: `strokeTopWeight` 1, other sides 0, INSIDE; `SPACE_BETWEEN` |
| `6:22`, `6:25`, `6:28` | Stat Posts / Followers / Following | FRAME (auto layout) | nested vertical auto layout, centered; texts `6:23`/`6:24`, `6:26`/`6:27`, `6:29`/`6:30` |
| `6:31` | Icon Row | FRAME | plain frame (no auto layout, no fill, no clip) holding five tile groups |
| `6:36` | Tile Subtract | GROUP | tile background plus boolean icon |
| `6:32` | Tile Bg Inside Stroke | RECTANGLE | 2 px `INSIDE` stroke, radius 14 |
| `6:35` | Icon Boolean Subtract | BOOLEAN_OPERATION | `SUBTRACT`: `6:33` Subtract Base (rounded rect 22 x 22, radius 6) minus `6:34` Subtract Cutter (ellipse 12 x 12) |
| `6:39` | Tile Heart | GROUP | |
| `6:37` | Tile Bg Outside Stroke | ELLIPSE | 3 px `OUTSIDE` stroke |
| `6:38` | Icon Heart Curves | VECTOR | closed path with cubic `C` segments, `NONZERO`, filled |
| `6:42` | Tile Star | GROUP | |
| `6:40` | Tile Bg Dashed | RECTANGLE | dashed rounded-rectangle border: `dashPattern` [6, 4], 1.5 px `CENTER` stroke, no fill |
| `6:41` | Icon Star | STAR | `pointCount` 5, `innerRadius` 0.45 |
| `6:45` | Tile Arc | GROUP | |
| `6:43` | Tile Bg Inner Shadow | RECTANGLE | `INNER_SHADOW` (#9C1A3A at 35 percent, offset 0, 3, radius 6) |
| `6:44` | Icon Arc Progress | ELLIPSE | `arcData` start -pi/2, end pi, `innerRadius` 0.62 (a 270 degree ring) |
| `6:50` | Tile Overlap | GROUP | nested groups |
| `6:46` | Tile Bg Plain | RECTANGLE | |
| `6:49` | Overlap Group 50pct | GROUP | group `opacity` 0.5 over two overlapping ellipses `6:47` (#FF4D6D) and `6:48` (#3B6EE8): group opacity must apply to the composite, not per layer |
| `6:51` | Progress Header | FRAME (auto layout) | `SPACE_BETWEEN` row with texts `6:52` (Inter Medium 12) and `6:53` (Inter Semi Bold 12) |
| `6:54` | Progress Track Round Caps | LINE | 314 px, 6 px stroke, `strokeCap` ROUND |
| `6:55` | Progress Fill Round Caps | LINE | 226 px, 6 px stroke, `strokeCap` ROUND |
| `6:56` | Button Glow Layer Blur | RECTANGLE | `LAYER_BLUR` radius 14 on a 55 percent purple fill |
| `6:57` | Actions | FRAME (auto layout) | horizontal, spacing 12, two FILL instances |
| `6:58` | Button Follow | INSTANCE of `6:3` | `Label#6:0` = "Follow"; label text id `I6:58;6:4` |
| `6:60` | Button Message | INSTANCE of `6:3` | `Label#6:0` = "Message", plus overrides: white fill, 1.5 px INSIDE purple stroke, label text `I6:60;6:4` fill purple |
| `6:62` | Hidden Grid Overlay | RECTANGLE | `visible` false (must import as a hidden layer, not be dropped silently) |

Button component `6:3`: horizontal auto layout, padding 12/20, radius 12, fill #6D4AFF, child text `6:4` "Label"
(Inter Semi Bold 14, white) bound to the TEXT component property `Label#6:0` (default "Button").

The avatar image is a 64 x 64 RGB PNG (12,420 bytes) generated inside the build script by a minimal encoder
(zlib stored blocks): blue #3B6EE8 background with a peach #F6D3B0 head, shoulders, and a small dot at top
right, so it is asymmetric both ways (catches flips). Figma's image hash is the SHA-1 of the bytes.

## Feature Grid (`7:4`)

Horizontal auto layout with `layoutWrap` WRAP (not the GRID layout mode), 390 x 300 fixed, padding 16,
`itemSpacing` 12, `counterAxisSpacing` 12, fill #F7F6FB, radius 20, `clipsContent` true. Four fixed 173 x 128
tiles (vertical auto layout, padding 16, spacing 8, white, radius 16, 1 px INSIDE stroke #ECEAF3). Each tile:
an `Icon Slot` frame (32 x 32, radius 10, tinted fill, centered) holding an icon frame made by
`figma.createNodeFromSvg` (24 px SVG scaled to 18 x 18, stroke-only paths, round caps and joins), a title
(Inter Semi Bold 15) and a wrapping body (Inter Regular 12, line height 15 px, `textAutoResize` HEIGHT, FILL).

| Tile | Tile id | Icon frame | Icon vectors | Title | Body |
|---|---|---|---|---|---|
| Instant sync | `7:5` | `7:7` Icon Bolt | `7:8` | `7:9` | `7:10` (2 lines) |
| Private by default | `7:11` | `7:13` Icon Lock | `7:14`, `7:15` (arc converted to curves) | `7:16` | `7:17` (2 lines) |
| Cloud backup | `7:18` | `7:20` Icon Cloud | `7:21` (arcs converted to curves) | `7:22` | `7:23` (1 line) |
| Clear insights | `7:24` | `7:26` Icon Chart | `7:27`, `7:28` | `7:29` | `7:30` (2 lines) |

Icon slots: `7:6`, `7:12`, `7:19`, `7:25`. The tiles are plain frames, not component instances, on purpose.

## Motion (`9:4`)

Authored entirely through the Plugin API (`applyManualKeyframeTrack`, `applyAnimationStyle`,
`setTimelineDuration`); nothing failed. Timeline `9:4`, duration 2 s, loops.

| Id | Name | Type | Animation |
|---|---|---|---|
| `9:5` | Motion Card | FRAME (auto layout, white, radius 16, drop shadow) | slides and fades in: `TRANSLATION_Y` 48 to 0 and `OPACITY` 0 to 1, both 0 s to 0.6 s, `EASE_OUT` |
| `9:6`, `9:7` | Card Title, Card Body | TEXT | static (Inter Semi Bold 18, Inter Regular 13) |
| `9:8` | Spring Badge | FRAME (44 x 44, radius 22) | spring: `SCALE_XY` {0.2, 0.2} to {1, 1} from 0.5 s to 1.3 s with `CUSTOM_SPRING` bounce 0.45; `OPACITY` 0 to 1 from 0.5 s to 0.7 s, `LINEAR` |
| `9:9` | Check | VECTOR | static open stroke path inside the badge |
| `9:10` | Fade Caption | TEXT | first-party animation style `Opacity` (fade in), `timelineOffset` 1 s, duration 0.5 s, `EASE_OUT` |

Files in `motion/`:

- `motion-context.json`: `get_motion_context` (recursive) on `9:4`, pretty-printed. It contains only generated CSS
  and motion.dev snippets plus `timelineCohorts`, not raw keyframes. The spring is emitted as a CSS `linear()`
  sample list and a damped-cosine function; the animation style on `9:10` is resolved into keyframes here.
- `plugin-keyframes.json`: the Plugin API readback right after authoring (`manualKeyframeTracks`,
  `animationStyles`, `animations`, `timelines`). This is the raw data an MCP-path importer reads.

Readback facts worth knowing:

- A keyframe written without easing reads back with `CUSTOM_CUBIC_BEZIER` (0.5, 0, 0.5, 1); easing on the first
  keyframe is unused. Named easings read back with their bezier (`EASE_OUT` = 0, 0, 0.58, 1).
- `manualKeyframeTracks.TRANSLATION_Y.baseValue` is 0 (additive) while `animations.TRANSLATION_Y.baseValue` is 92
  (the node's resting y in its parent).
- `SCALE_XY` takes and returns `VECTOR` values; float32 rounding shows (0.2 reads as 0.20000000298023224).
- The applied style reads back as `type` FIGMA, `styleId` `CodeComponentId:9:23` (not "Opacity"),
  `props.delay` 1 mirrors `timelineOffset`, and it does NOT appear in `node.animations` (manual tracks only).
- Static exports (`screens/motion@*.png`, `get_screenshot`) show the resting state (base values), not t = 0.

## Reference renders (`screens/`)

All six PNGs are the exact bytes of `node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: N },
colorProfile: 'SRGB' })` (sRGB was accepted). RGBA, transparent outside the node.

| File | Node | Pixels | Bytes | SHA-1 |
|---|---|---|---|---|
| `ui-card@1x.png` | `6:5` | 424 x 584 | 154,643 | `94ad67f146d11ceea13c420ae8d57fa14239e0fa` |
| `ui-card@2x.png` | `6:5` | 848 x 1168 | 468,943 | `2883cfddb5a6a23b39e03f2b7acc060d18605e12` |
| `feature-grid@1x.png` | `7:4` | 390 x 300 | 18,266 | `e1c236e24e70f366ce489e48172ecf6675db72e8` |
| `feature-grid@2x.png` | `7:4` | 780 x 600 | 40,673 | `dfdbcf3f80947c7cab4c42460bd4f5509c197d8f` |
| `motion@1x.png` | `9:4` | 390 x 300 | 23,050 | `c8cbd8b6ed9442773f4ab921ce47169c7dc5d52d` |
| `motion@2x.png` | `9:4` | 780 x 600 | 59,003 | `706231ab9506b42fd3eedb0f0c5757d99e79dc03` |

The UI Card exports cover `absoluteRenderBounds` (x 168, y 180, 424 x 584), which includes the drop shadow, not
the 360 x 520 frame box. The frame's top-left sits at pixel (32, 20) in `@1x` and (64, 40) in `@2x`; crop
`[32, 20, 360, 520]` (times N) to compare against a 360 x 520 comp. Feature Grid and Motion have no outside
effects, so their render bounds equal their frame boxes.

Server-side renders differ: `download_assets` (export render) and, by the same pipeline, most likely
`get_screenshot` composite transparent pixels onto the canvas gray #F5F5F5. For `motion@1x` the server render
matched the exportAsync pixels exactly except 408 pixels in the four transparent rounded corners. A compare
against a `get_screenshot` PNG must therefore mask or flatten transparent areas (and the UI Card shadow margin
differs entirely).

`screens/page-metadata.xml` is `get_metadata` for page `6:2`, verbatim. It is not a complete tree:

- GROUP nodes are printed as `<frame>`; the Button component is `<symbol>`; rectangles are `<rounded-rectangle>`.
- The children of the five tile groups (`6:36` etc.), of the SVG icon frames (`7:7` etc.) and of the whole
  Motion frame (`9:5`, `9:8`, `9:10`) are omitted.
- Rotated nodes report axis-aligned bounds (the badge `6:9` shows 51.8 x 32.7, not 48 x 21).
- Hidden layers carry `hidden="true"`.

## Plugin readback facts (for the importer)

- The horizontally flipped arrow `6:8` keeps `relativeTransform` `[[-1,0,38],[0,1,22]]` but reads `rotation` -180:
  a pure flip decomposes as rotation 180 plus a vertical flip. Use the matrix, never `rotation`.
- Figma rewrites vector path data: `M 0 7 L 18 7 M 11 0 L 18 7 L 11 14` reads back as
  `M 0 7 L 18 7 M 18 7 L 11 0 M 18 7 L 11 14`.
- Badge `6:9` `relativeTransform` is `[[0.9659,0.2588,280],[-0.2588,0.9659,34]]` for rotation 15.
- Instance `6:60` `overrides` lists `fills`, `strokes`, `strokeWeight`, the four side weights (Figma itself spells
  one `stokeTopWeight`), `width`, `height`; the label text appears only through `componentProperties`
  (`Label#6:0`), and `I6:60;6:4` has a `fills` override.
- The two FILL instances are not equal width (152.5 and 155.5): Figma counts the 1.5 px INSIDE stroke of
  `6:60` when sharing FILL space even after `strokesIncludedInLayout` was set false (heights did equalize at 41).
  This is Figma's real layout output; the importer should take sizes as given.

## How to re-export

Every Figma MCP call counts against the Full-seat budget (200 per day, 10 per minute). This capture used 15
(1 `create_session`, 10 `use_figma` including one over-limit failure, 2 `download_assets`, 1 `get_metadata`,
1 `get_motion_context`).

- `use_figma` returns at most 48,000 bytes of JSON, so base64 PNGs larger than about 35 KB do not fit in one
  reply. The byte-exact, zero-copy route used here:
  1. In `use_figma`: `const bytes = await node.exportAsync({format:'PNG', constraint:{type:'SCALE', value:N},
     colorProfile:'SRGB'}); const img = figma.createImage(bytes);` then put each `img.hash` as an IMAGE fill
     on a rectangle inside a temporary frame, and return the hashes and byte lengths.
  2. `download_assets` on that temporary frame: `rawImages` lists one URL per image (the original bytes).
  3. `curl` each URL, check `shasum -a 1` equals the returned hash, rename, then delete the temporary frame.
- Small exports can instead be returned as `figma.base64Encode(bytes)` and decoded with `base64 -d`.
- Metadata: `get_metadata` with `nodeId` `6:2`. Motion: `get_motion_context` with `nodeId` `9:4`, `recursive` true.
