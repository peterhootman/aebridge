# src/figma/extract: the Plugin-API extractor

These TypeScript modules build `src/figma/extract.plugin.js`, the script Claude pastes into the Figma MCP
`use_figma` tool to dump a frame without a REST token (ARCHITECTURE.md sections 5.1 path A and 9.2). The
driver on the Node side is `src/figma/mcp.ts`. Claude never edits the script or the banner.

## The paste loop (for Claude)

1. In the Figma MCP: `create_session` on the file, `get_metadata` once to pick the frame ids, `whoami` for the
   seat. Run `aeb figma ledger --mcp --plan-info whoami.json` to see how many MCP calls are left this month.
2. Pick a fresh dump directory, `.aeb/cache/figma/<fileKey>/mcp/<timestamp>/`, and print the plan op:
   `aeb figma mcp <dir> --op plan --file-key <key> --roots 12:34,56:78` (add `--raster-ids` for nodes that
   need a reference PNG, `--include-hidden` to keep hidden layers).
3. Paste the printed text, unchanged, as the `code` argument of `use_figma`. Save the JSON it returns,
   verbatim, as `<dir>/plan.json`. Run `aeb figma ledger --mcp +1`.
4. Loop: `aeb figma mcp <dir> --next` prints the next paste text and the file name to save the reply under
   (`nodes-<k>.json` for a nodes op, `image-<hash>.json` for an image op). Paste, save, `aeb figma ledger
   --mcp +1`, repeat until it prints `complete`. `--next --json` returns `{ op, ids, hash, text, chars,
   remaining }`; `remaining.nodes.length + remaining.images.length` is the number of calls still planned.
5. `aeb import figma <dir> --source mcp -o work/<name>.aeir.json` and the rest of workflow 1.

What the replies can say:

- A nodes reply with `split` instead of `nodes` means the subtree was larger than `maxChars`. Save it like
  any other reply; `--next` then asks for each child on its own. A split of a single node into itself
  (`split: [["12:34"]]`) means that node alone cannot fit even after its raster and geometry were dropped;
  `--next` records it as lost and moves on, and the importer reports it as `MCP_DUMP_SPLIT` (loss).
- `warnings: ["MCP_DUMP_STALE"]` (with `split: []`) means the file changed after the plan: the reply is
  refused. Start again with a new plan in a new directory.
- An image reply with `omitted: "size"` is over `imageMaxBytes`; fetch that one image with the MCP
  `download_assets` tool or REST (`MCP_IMAGE_OMITTED`).
- `aeb figma mcp --next` refuses with `MCP_DUMP_STALE` when a saved file belongs to another plan and with
  `MCP_DUMP_UNKNOWN` when a file is not a dump reply (for example an MCP error message saved by mistake).

The script is read-only except for one thing: with `measureText` on (the default; `--no-measure-text` turns
it off) each TEXT node is cloned to the page root, measured and removed again in a `finally`. In a view-only
file the clone throws and the reply carries `MCP_TEXT_MEASURE_FAILED` instead.

## The banner

The first pasted line is `var AEB_ARGS = {...};`, an ASCII JSON object with the keys `op`, `fileKey`, `roots`,
`ids`, `hash`, `planHash`, `maxChars` (40000), `imageMaxBytes` (34000) (both under the measured ~48,000-byte use_figma reply cap), `rasterIds`, `rasterScale` (2),
`includeHidden` (true), `measureText` (true), `variables` (false) and `extractor`. `fileKey` comes from the
banner because `figma.fileKey` is private-plugin-only. The nodes and image ops repeat `roots` and `planHash`
from `plan.json`; `mcp.ts` fills them in. The whole paste must stay under 50,000 characters
(`MCP_SCRIPT_TOO_LONG` otherwise); the script itself is about 24,000.

## The three ops (one `AebDump` reply each, src/ir/types.ts, src/figma/dump.schema.json)

- `plan` walks every root once (no geometry): per root the top-level children with node and text counts,
  image hashes and an estimated reply size; the deduplicated `imageHashes`; the root frames' Motion
  `timelines`; `documentColorProfile` (LEGACY reads as UNKNOWN); and `planHash`, FNV-1a 32 over the UTF-8 of
  the sorted lines `id|type|name|w|h|absoluteTransform` (numbers rounded to 1e-3) of every node, hidden ones
  included, printed as 8 hex digits.
- `nodes` recomputes the hash (a mismatch returns the stale shape above), then returns each requested
  subtree depth-first, preceded by its ancestor chain up to the plan root. The ancestors ride along so the
  root frame and every split parent reach the dump although `--next` only asks for their children;
  `normalize` dedupes them by id. An ancestor carries `exportPng` and its Motion track only in the reply of
  its leftmost descendant chain, so a complete dump holds them exactly once. Motion travels in
  `reply.motion.tracks` (one entry per node with non-empty `animations`, `manualKeyframeTracks` or
  `reactions`), not in the DumpNode fields of the same names.
- `image` returns one hash's bytes in base64 with the mime sniffed from the magic bytes, or `omitted`. use_figma
  loads pages lazily and `getImageByHash` returns null for a hash whose page is not loaded yet, so a miss loads
  the page of every plan root (`roots` from the banner) and asks once more before answering `omitted: "missing"`.

## Conventions the importer relies on

- Warnings are strings that start with a report code, then the node id when one node is concerned, then
  free text: `FIGMA_PLATFORM_ERROR 12:34 effects: [platform] Attempted to invoke callback with invalid id`.
  `[platform]` marks one of penpot's three pinned signatures. Platform errors are capped at 100 per reply
  plus a closing count.
- `figma.mixed`: written as `"MIXED"` in string fields and untyped fields; left out of number, boolean and
  object fields, whose names are listed in `node.unknown.mixed` (`text.fontName`, `segment.fontSize`, ...).
  One `MCP_VALUE_MIXED` line per reply tallies them. A mixed TEXT `fontName` or `fontSize` falls back to the
  first segment's value (the schema requires both).
- `node.unknown` also holds `rotation` (never trust it: decompose the matrix), and `vectorPathsNone`,
  `fillGeometryNone`, `strokeGeometryNone`: subpaths whose `windingRule` is `NONE` (open, stroke-only), as
  `{ index, data }`, because the schema's winding enum has no NONE. Unknown node types carry `id`, `name`,
  `type` and `bounds` there and are dumped without children.
- Geometry entries whose `data` is not SVG path syntax are dropped (`MCP_GEOMETRY_DROPPED` with the count).
- Segment fields Figma returned as undefined are filled from the node (`MCP_TEXT_SEGMENT_INCOMPLETE` names
  the segment range and the fields); a `null` in a string-typed segment field is left out.
- `childIds` lists the dumped children only (hidden ones are absent without `includeHidden`); `maskedBy`
  follows penpot's sibling rule (a mask masks the siblings above it until the next mask; a hidden mask masks
  nothing but still ends the previous set; FigJam-only types cannot mask).
- `exportPng.scale` is the ladder rung that succeeded (rasterScale, then 2, then 1, each capped so neither
  side exceeds 4000 px, each retried once): it is `Asset.exportScale`, never infer it from the PNG.

## Module map

| File | What |
|---|---|
| `main.ts` | entry: reads `AEB_ARGS`, applies defaults, dispatches |
| `plan.ts`, `nodes.ts`, `image.ts` | the three ops |
| `node-fields.ts` | one DumpNode: the field table, geometry guards, components |
| `text.ts` | text fields, segments with the guarded second call, the clone measurement, font loading |
| `raster.ts` | `exportPng` and the scale ladder |
| `motion.ts` | Motion timelines and tracks in try/catch |
| `walk.ts` | node lookup, page switching, dumped children, the mask rule, the planHash walk |
| `value.ts` | guarded reads, JSON-safe copies, the mixed rule |
| `errors.ts` | warning codes, penpot's platform error signatures |
| `yield.ts`, `hash.ts` | yielding every 32 ms and below depth 5; FNV-1a |

Build with `node scripts/build-extract.mjs` (esbuild, es2017, top-level await, trailing default export
rewritten to a `return`, ASCII only, under 50,000 characters with a warning at 40,000) and commit the
output. Type-check with `npx tsc -p tsconfig.extract.json --noEmit`. Tests:
`test/figma/extract-plugin.test.ts` runs the built script against `test/figma/mock-plugin-api.ts` through the
whole `--next` loop, and `src/figma/mcp.test.ts` covers the state machine.

Ported in our own words, with attribution in the source: penpot-exporter-figma-plugin (MPL-2.0) for the
yielding, the mask rule, the vector read guards, the segment field list and the platform error strings;
Paradoximus's AEUX fork (Apache-2.0) for the text measurement; scottlaren's AEUX fork (Apache-2.0) for the
raster ladder.
