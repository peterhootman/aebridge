# Requests from the figma extract module (src/figma/extract/, src/figma/mcp.ts)

## cli: wire `aeb figma mcp` to src/figma/mcp.ts

src/cli/figma-mcp.ts still builds its own banner and refuses `--next`. Replace its internals with the figma
module's driver:

- the paste text: `mcpScript(args)` (banner keys in the 9.2 order, the script's two leading comment lines
  stripped, `MCP_SCRIPT_TOO_LONG` above 50,000 characters). `AebArgs`, `EXTRACTOR_ID`, `bannerLine` and
  `asciiJson` are exported from src/figma/mcp.ts with the same shapes as the CLI's copies, so the CLI copies
  can go.
- `--next`: `nextStep(dumpDir, { variables })` returns `{ op: 'plan' | 'nodes' | 'image', ids?, hash?, args, save,
  text, chars, remaining }` or `{ op: 'complete', lost, remaining }`; print `text` to stdout and `save` (the
  file name for the reply) on stderr, and the `--json` payload is that object minus `args`. Without plan.json
  it throws `McpError('MCP_DUMP_INCOMPLETE')` unless `opts.plan` carries `fileKey` and `roots`.
- an optional `--record <reply.json>` (or stdin) could call `recordReply(dumpDir, text)`, which validates the
  reply, refuses stale ones and saves it under the right name, and also decodes images into
  `.aeb/cache/figma/<fileKey>/images/` so later dumps skip them. Claude saving the reply by hand under the
  printed name works too: nextStep re-validates the whole directory on every call.
- `McpError.code` is the report code (`MCP_DUMP_STALE`, `MCP_DUMP_UNKNOWN`, `MCP_DUMP_INCOMPLETE`,
  `MCP_SCRIPT_TOO_LONG`); `recordReply` returns `items` (MCP_DUMP_SPLIT info, MCP_IMAGE_OMITTED warn) for the
  report.
- default of `includeHidden`: the CLI flag `--include-hidden` makes it false by default, the 9.2 banner example
  and `DEFAULT_ARGS` say true. Pick one; the extractor and the state machine work either way (plan.json
  records the value and the nodes ops repeat it).

## ir: allow `windingRule: 'NONE'` on DumpNode.vectorPaths (and the two geometry lists)

Figma's `vectorPaths` carry `windingRule: 'NONE'` for open, stroke-only subpaths, and section 9.2's VECTOR
reconciliation keeps exactly those, but `DumpNode.vectorPaths` (and `fillGeometry`, `strokeGeometry`) in
src/ir/types.ts allow only `'NONZERO' | 'EVENODD'`, so dump.schema.json rejects them. Until the type is
widened to `'NONZERO' | 'EVENODD' | 'NONE'` and the schema regenerated, the extractor parks those entries in
`node.unknown.vectorPathsNone` (and `fillGeometryNone`, `strokeGeometryNone`) as `{ index, data }`, `index`
being the position in the original list. When the enum is widened, tell this module and the extractor will
emit them inline.

## ir: carry `variables` in `AebPlan.args`

`AebPlan.args` records every banner field the nodes ops must repeat except `variables`, so `nextStep` cannot
recover it from plan.json and takes it as an option. Adding `variables: boolean` to `AebPlan.args` (and the
schema) would make the plan self-describing.

## ir / figma normalize: nodes and image replies do not carry `args`

Section 9.2 says normalize refuses a file whose `args` differ from plan.json, but `AebNodes`, `AebSplit` and
`AebImage` have no `args` field (closed schema), so the check can only use planHash, fileKey and extractor,
which is what `recordReply` and `nextStep` do.

## figma normalize: what the dump looks like (for whoever owns normalize.ts)

Already consistent with src/figma/normalize.ts as read on 2026-10-28; listed so it stays that way.

- Every nodes reply carries the ancestor chain of each requested id up to its plan root, full DumpNodes,
  identical across replies of one planHash except that `exportPng` and the Motion track of an ancestor travel
  only in the reply of its leftmost descendant chain. So the plan roots are always dumped (a root without
  children is requested itself), and `MCP_ROOT_SYNTHESIZED` should only fire for an incomplete dump.
- Motion tracks are in `reply.motion.tracks` only; DumpNode `animations`, `manualKeyframeTracks` and
  `reactions` stay absent. `reply.motion.timelines` holds the timelines of the requested nodes; the root
  frames' timelines are in `plan.motion.timelines`.
- `node.unknown`: `rotation` on every node that has one, `mixed` (field names), `vectorPathsNone`,
  `fillGeometryNone`, `strokeGeometryNone` (see above), and `id`, `name`, `type`, `bounds` for unknown types
  (dumped without children). Paint `boundVariables` are stripped unless `variables` is true.
- The stale shape's warnings are exactly `['MCP_DUMP_STALE']`; other warnings are `CODE [node id] detail`.

## scaffold: scripts/build-extract.mjs banner text

The generated file's second comment line names `aeb figma mcp-script`; the command is `aeb figma mcp`.
`mcpScript` strips the leading comment lines, so this is cosmetic.

## test fixture: reproduce the committed MCP dump

Section 9.2 asks CI to run the mock Plugin API and reproduce the committed fixture dump
(`test/fixtures/figma/mcp/root/`). The fixture is not captured yet; once the capture step commits it, the
mock in test/figma/mock-plugin-api.ts needs a builder that recreates that file's nodes from the fixture's own
DumpNodes, and a test comparing the replies (planHash included).
