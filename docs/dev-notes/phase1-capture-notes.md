# Phase 1 capture notes: real MCP dumps of the Figma fixture frames

Captured 2026-10-28 from the scratch fixture file `CJPPf3LE3pSL703NxzaEV0` (fileName reads `Document`) through the
Figma MCP `use_figma` tool, one Figma session (`create_session` once, then `use_figma` with `skillNames: "figma-use"`
on every call). Every reply was produced by the real extractor (`src/figma/extract.plugin.js`, extractor id
`aeb-extract 2.0`) and saved by `recordReply` from `src/figma/mcp.ts`, which validates it against
`src/figma/dump.schema.json` before writing. No dump file was edited by hand.

## How the replies were recorded

`test/fixtures/figma/mcp/capture.ts` drives the `src/figma/mcp.ts` state machine:

- `next <slug> <pasteFile>` calls `nextStep(dir, { imageCacheDir: null, plan })` and writes the exact paste text
  (banner line plus extractor) to a scratch file.
- The paste text goes, unchanged, into `use_figma` as `code`.
- `record <slug> <transcript.jsonl>` reads the Claude Code transcript, finds the newest `use_figma` call whose
  `input.code` is byte-equal to the paste text the state machine expects next, refuses on any mismatch (it prints
  the first differing offset) or on an MCP error result, and hands that call's result text to `recordReply`. So
  the JSON on disk is the tool result itself, never retyped.
- `status` prints `coverage` for each frame.

Plan args for all four frames: `maxChars 40000`, `imageMaxBytes 34000`, `rasterIds []`, `rasterScale 2`,
`includeHidden true`, `measureText true`, `variables false`. `use_figma` caps a reply near 48,000 bytes, so
`maxChars` sits below it with headroom, and `imageMaxBytes 34000` keeps a base64 image (4/3 growth, about 45,300
characters) under the cap so an oversized image comes back as `omitted: "size"` instead of failing the call.
`imageCacheDir` is `null`: every dump directory is self-contained and images stay as `image-<hash>.json`.

## Results per frame

All four dumps are complete (`nextStep` returns `complete` with `lost: []`) and every saved file passes
`validateDump`.

| Frame (slug) | Root | planHash | Top-level | Files (plan / nodes / split / image) | Node entries | MCP calls |
|---|---|---|---|---|---|---|
| Root (`root`) | 1:2 on Page 1 | `b0fdcfbd` | 1 | 1 / 1 / 0 / 0 | 17 | 2 |
| UI Card (`ui-card`) | 6:5 | `04200ede` | 14 | 1 / 18 / 3 / 1 | 80 | 23 recorded, 27 made (see below) |
| Feature Grid (`feature-grid`) | 7:4 | `044e3039` | 4 | 1 / 12 / 4 / 0 | 46 | 17 |
| Motion (`motion`) | 9:4 | `e89cae33` | 3 | 1 / 4 / 1 / 0 | 11 | 6 |

"Node entries" counts DumpNode records across the nodes replies, ancestors included (they repeat by design;
`normalize` dedupes them). `status` reports 17, 58, 27 and 7 covered nodes.

Split replies (subtree over `maxChars`; the state machine then asked for each child on its own):

- Motion: 9:5 (42,224 chars) into 9:6, 9:7.
- Feature Grid: tiles 7:5 (47,375), 7:11 (53,669), 7:18 (50,258) and 7:24 (50,414), each into its three children.
- UI Card: 6:14 (45,869) into 6:17, 6:18; 6:21 (46,854) into 6:22, 6:25, 6:28; then 6:18 (42,970) into 6:19, 6:20.

No node needed the terminal single-node split, so nothing was lost and no reply carries `MCP_REPLY_TRIMMED`.

## MCP budget

53 Figma MCP calls in total, counted from the transcript: 1 `create_session` and 52 `use_figma`, all on file
`CJPPf3LE3pSL703NxzaEV0`, well under the 200 reads per day budget, and never more than a handful per minute.
48 calls are the recorded replies (4 plans, 43 nodes or split replies, 1 image). The other 4 were all on the UI
Card image (next section): 2 image replies saying `omitted: "missing"` that were not recorded, and 2 small
read-only diagnostic scripts.

## Extractor change: the image op on a lazily loaded page

The first image op for the UI Card avatar (`0367b8718f6d02c568e02405454fab5fad4bda50`) answered
`omitted: "missing"`, twice. A read-only probe showed `figma.getImageByHash` returning `null` at the start of a
fresh call even though node 6:16 holds that hash in its fills; a second probe that fetched 6:16 with
`getNodeByIdAsync` first got the image, 12,420 bytes. use_figma loads pages lazily (the UI Card lives on page 6:2,
not the first page), and the image table only knows hashes on loaded pages. The nodes ops never hit this because
they fetch nodes before reading anything.

Fix in `src/figma/extract/image.ts`: on a miss, resolve the plan roots from the banner, switch to each root's page
(`ensurePage`, plus `page.loadAsync()` when the host has it) and ask `getImageByHash` once more before answering
`omitted: "missing"`. `src/figma/extract/README.md` says the same. Rebuilt with `node scripts/build-extract.mjs`
(23,754 characters, byte-identical on a second build). With the rebuilt script the same image op returned
`image/png`, 12,420 bytes, inline base64, and that reply is the saved `image-<hash>.json`.

Consequence: the plan and nodes replies in all four directories were produced by the build before this fix, the
image reply by the build after it. The two builds differ only in the image op (the minifier also renamed
identifiers); the plan and nodes code paths are the same source. The extractor id string is unchanged.

## Observations for the importer and later phases

- Glyph outlines dominate reply size: every TEXT node carries its rendered `fillGeometry`, often 15k to 25k
  characters, which is what forced every split above. The plan's `estChars` underestimates text nodes by a wide
  margin for this reason.
- `documentColorProfile` reads `UNKNOWN` (the file is LEGACY).
- Each root frame reports one Motion timeline (`duration 2`). Motion tracks reached the Motion dump for 9:5
  (OPACITY and TRANSLATION_Y), 9:8 (OPACITY and SCALE_XY with a CUSTOM_SPRING) and 9:10 (an animation preset).
  The 9:5 track travels in the reply of its leftmost child 9:6, as the ancestor rule says.
- Mixed values do occur: frame 6:21 has per-side stroke weights (`strokeWeight` mixed, listed in
  `unknown.mixed`), and the two-run TEXT 6:20 ("Product Designer" bold purple plus " at Northwind" regular gray)
  has mixed `fills` and `fontName`; the node's `fills` is absent, `text.fontName` falls back to the first segment,
  and both segments carry their own fills and fonts. Each such reply has one `MCP_VALUE_MIXED` warning.
- The flipped arrow 6:8 has rotation -180 and its open subpaths land in `unknown.vectorPathsNone`.
- Boolean operation children report `absoluteRenderBounds: null`; the hidden overlay 6:62 (`visible: false`) and
  the mask ellipse 6:15 also report null render bounds. 6:16 carries `maskedBy: "6:15"`.
- Every TEXT node has `text.measured`: the clone measurement ran and Inter loaded in all styles used.
- Instances 6:58 and 6:60 carry `componentProperties` (`Label#6:0`) and `overrides`; the override field list
  on 6:60 contains Figma's own misspelling `stokeTopWeight`, which the importer should not treat as an error.
- The reply's `chars` field is a few characters below the true length (it is measured before its own digits are
  written), for example 18,428 reported against 18,432 saved. Harmless, but do not use it as an exact size.
- No other warnings appeared: no `FIGMA_PLATFORM_ERROR`, `MCP_FONT_LOAD_FAILED`, `MCP_TEXT_MEASURE_FAILED`,
  `MCP_GEOMETRY_DROPPED` or `MOTION_API_UNAVAILABLE`.

## Not covered here

- The cold-page image path has no mock test: `test/figma/mock-plugin-api.ts` resolves every hash at once.
  A mock case where `getImageByHash` returns null until the root's page is switched would lock the fix in.
- `capture.ts record` depends on the agent transcript, so a person re-running the capture uses `aeb figma mcp`
  and saves replies by hand as the README describes; the state machine and validation are the same.
- No reply exercised `omitted: "size"`, `exportPng` rasters (`rasterIds` was empty) or `variables: true`.
