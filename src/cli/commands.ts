// The command table of ARCHITECTURE.md section 5.4 as data. main() builds node:util parseArgs option objects
// from these definitions, `--help` prints them, and check-docs.ts renders docs/commands.md from them, so the
// three can never disagree. This file imports nothing from the other modules: the docs check loads it alone.
//
// Doc rendering rules (docs.ts): a flag renders as `--name hint` (or `-o hint` when docShort is set) followed by
// its note; positional, writes and json strings are the markdown cells of the table, verbatim except that `|`
// inside a backtick span is escaped. Commands that share a docRow are rendered as one table row (probe run and
// probe ingest), the way section 5.4 lists them.

export type FlagType = 'string' | 'boolean';

export interface FlagSpec {
  /** Long name as parseArgs sees it ('max-chars', 'no-measure-text'). */
  name: string;
  type: FlagType;
  /** One-character alias; only -o (out) and the global -h use one. */
  short?: string;
  /** Docs render the short form (-o <ir>) instead of the long one. */
  docShort?: boolean;
  /** Value placeholder in docs and help ('ids', '<ir>', 'plan|nodes|image'). */
  hint?: string;
  /** Trailing docs text after the flag ('(500000)', '(the payload banner of 3.4, no IR written)'). */
  note?: string;
  /** A string flag that may also appear bare (`--mcp` or `--mcp +1`); the bare form parses as ''. */
  optionalValue?: boolean;
  /** One line for `aeb <command> --help`. */
  help: string;
}

export interface PositionalSpec {
  /** The docs cell without backticks ('<ir>', '<ir> <ir>'); '' renders as none. */
  doc: string;
  min: number;
  /** Infinity for a list (probe run p01 p03 ...). */
  max: number;
}

export interface CommandSpec {
  /** Words after `aeb` ('figma', 'fetch'). */
  words: string[];
  /** ReportItem.stage for items this command emits (section 3.4). */
  stage: string;
  summary: string;
  positional: PositionalSpec;
  flags: FlagSpec[];
  /** Markdown cell, verbatim. */
  writes: string;
  /** Markdown cell, verbatim. */
  json: string;
  /** Commands sharing a key render as one docs row, in table order. */
  docRow?: string;
}

/** The note and the writes cell of what this build registers and cannot do yet: the table is where CLAUDE.md sends a person. */
const NOT_BUILT = '(not built)';
const notBuiltCommand = (answer: string): string => `not built: exit 2 with \`${answer}\`, nothing written`;
const notBuiltJson = (answer: string): string => `the error envelope of \`${answer}\``;

/** Flags every command accepts; not repeated in the table rows (the docs preamble names them). */
export const GLOBAL_FLAGS: readonly FlagSpec[] = [
  { name: 'json', type: 'boolean', help: 'print the machine-readable payload named in the table on stdout (the banner still goes to stderr)' },
  { name: 'help', type: 'boolean', short: 'h', help: 'print this help' },
];

const out = (hint: string, help = 'output path'): FlagSpec => ({ name: 'out', type: 'string', short: 'o', docShort: true, hint, help });
const str = (name: string, hint: string, help: string, note?: string): FlagSpec => (note === undefined ? { name, type: 'string', hint, help } : { name, type: 'string', hint, help, note });
const bool = (name: string, help: string, note?: string): FlagSpec => (note === undefined ? { name, type: 'boolean', help } : { name, type: 'boolean', help, note });
const one = (doc: string): PositionalSpec => ({ doc, min: 1, max: 1 });
const none: PositionalSpec = { doc: '', min: 0, max: 0 };

const compareFlags = (withDefaults: boolean): FlagSpec[] => [
  str('threshold', '', 'pixelmatch color threshold', withDefaults ? '(0.1)' : undefined),
  str('max-window-diff', withDefaults ? 'n' : '', 'largest differing pixel count allowed in any window', withDefaults ? '(28)' : undefined),
  str('layer-ratio', withDefaults ? 'r' : '', 'largest differing pixel ratio allowed inside one layer rect', withDefaults ? '(0.02)' : undefined),
  str('ignore', withDefaults ? 'x,y,w,h' : '', 'rectangle excluded from the comparison'),
  str('diff-engine', withDefaults ? 'pixelmatch|odiff' : '', 'pixel diff engine'),
  bool('resample', 'resample when the two images differ in size instead of failing'),
  str('reference-bg', withDefaults ? '#rrggbb' : '', 'colour both images are composited over (get_screenshot puts transparent pixels on #F5F5F5)', withDefaults ? '(the main comp background)' : undefined),
  str('compare-frame', withDefaults ? 'n|last' : '', 'frame of the render compared with the reference (a Figma Motion export is the resting state)', withDefaults ? '(0)' : undefined),
  bool('text-pixels', 'keep text whose geometry passed in the pixel scores (by default its ink is excluded from the layer ratio and the window gate)'),
];

export const COMMANDS: readonly CommandSpec[] = [
  {
    words: ['figma', 'fetch'],
    stage: 'fetch',
    summary: 'Fetch Figma nodes over REST into the local cache, spending the ledgered Tier 1 budget',
    positional: one('<fileKey|url>'),
    flags: [
      str('nodes', 'ids', 'comma-separated node ids to fetch'),
      str('version', 'id', 'fetch this file version instead of the current one'),
      str('plan-info', 'whoami.json', 'saved whoami reply that names the seat and plan (sets the budget cap)'),
      str('seat', '', 'seat type when no whoami.json is at hand'),
      str('plan', '', 'plan tier when no whoami.json is at hand'),
      str('ids-per-request', 'n', 'node ids per nodes request'),
      bool('dry-run', 'print the requests and the budget they would spend; it sends the Tier 3 /meta version check when a token is present and no --version pins it, and nothing else'),
      bool('rasters', 'would also call GET /v1/images for nodes that need rasters; for now it reports FIGMA_RASTERS_DEFERRED and changes nothing', NOT_BUILT),
      str('ca-file', '', 'PEM file with the inspecting proxy CA'),
    ],
    writes: '`.aeb/cache/figma/<key>/<version>/...`',
    json: '`FetchResult`',
  },
  {
    words: ['figma', 'ledger'],
    stage: 'fetch',
    summary: 'Show or update the monthly Figma REST and MCP call ledger',
    positional: none,
    flags: [
      { name: 'mcp', type: 'string', hint: '[+n]', optionalValue: true, help: 'show the MCP ledger, or record n more MCP calls with +n' },
      str('plan-info', 'whoami.json', 'saved whoami reply that names the seat and plan'),
      str('month', 'YYYY-MM', 'ledger month (default: the current month)'),
      str('dump', 'dir', 'an MCP dump directory: refuse with MCP_CALL_BUDGET when its remaining calls exceed what is left'),
    ],
    writes: '`~/.aeb/figma-ledger.json`',
    json: '`{ month, user, plan, ledger, rest: {spent, cap}, mcp: {spent, cap, today, dailyCap} }`',
  },
  {
    words: ['figma', 'mcp'],
    stage: 'fetch',
    summary: 'Print the Plugin-API paste text (AEB_ARGS banner plus src/figma/extract.plugin.js) for the Figma MCP use_figma tool',
    positional: one('<dump-dir>'),
    flags: [
      str('op', 'plan|nodes|image', 'extractor op'),
      bool('next', 'read the dump directory and print the next paste text, or complete'),
      str('record', 'reply.json', 'validate one use_figma reply, save it under its protocol name, then print the next step', '(implies --next)'),
      str('file-key', 'k', 'Figma file key (figma.fileKey is not readable in the sandbox)'),
      str('roots', 'ids', 'comma-separated root node ids for the plan op'),
      str('ids', 'ids', 'comma-separated node ids for the nodes op'),
      str('hash', 'h', 'image hash for the image op'),
      str('max-chars', 'n', 'reply size above which nodes returns a split', '(40000; use_figma replies are capped near 48,000 bytes)'),
      str('image-max-bytes', 'n', 'image size above which image returns omitted', '(34000; base64 must fit the reply cap)'),
      str('raster-ids', 'ids', 'node ids that also get an exportPng reference raster'),
      str('raster-scale', '1|2|3|4', 'first rung of the raster scale ladder', '(2)'),
      bool('include-hidden', 'include hidden nodes in the dump', '(the default; the import builds them disabled, 10.20)'),
      bool('skip-hidden', 'leave hidden nodes out of the dump'),
      bool('no-measure-text', 'skip the temporary text clone used for measurement'),
      bool('variables', 'include boundVariables'),
      str('plan-info', 'whoami.json', 'saved whoami reply: --next refuses with MCP_CALL_BUDGET when the remaining calls exceed the seat\'s budget'),
      str('fallback', 'svg', 'with --next: after the nodes and images, one svg op (SVG_STRING export) per node of a type the importer cannot build (9.2)'),
    ],
    writes: '`--record`: the reply under its protocol name; `--next` and `--record`: `report.*`; otherwise nothing (prints the paste text to stdout; `--next` reads the directory)',
    json: "`{ op, ids?, hash?, save, text, chars, remaining: { nodes: string[], images: string[] }, recorded? }` or `{ op: 'complete', lost, remaining }`",
  },
  {
    words: ['import', 'figma'],
    stage: 'import',
    summary: 'Import a Figma REST nodes file, a cached URL or an MCP dump directory into an IR document',
    positional: one('<nodes.json|url|dir>'),
    flags: [
      str('source', 'rest|mcp', 'input kind'),
      out('<ir>', 'IR document to write'),
      str('scale', '1|2|3', 'pixel scale'),
      str('fps', 'n', 'comp frame rate'),
      str('duration', 'frames|time', 'comp duration (60, 2s, 500ms)'),
      str('components', 'shared|inline', 'component precomp policy'),
      bool('flatten-plain-groups', 'flatten groups that carry no paint, opacity or effect'),
      bool('skip-hidden', 'drop hidden nodes instead of importing them disabled'),
      bool('rasters', 'allow GET /v1/images rasters (spends budget)', NOT_BUILT),
      bool('outline-missing', 'outline text whose font is missing', NOT_BUILT),
      bool('hard-wrap', 'hard-wrap box text at Figma line breaks', NOT_BUILT),
      bool('strict', 'abort on AABB_MISMATCH'),
      bool('no-reference', 'skip the reference plate'),
      bool('fetch', 'allow a REST fetch when the cache misses', '(under `--dry-run` too: the fetch runs, spends its budget and writes the cache)'),
      bool('force', 'import past the layer budget refusal'),
      bool('dry-run', 'print the payload banner of scene counts and stop', '(the payload banner of 3.4, no IR written)'),
      bool('keep-empty', 'keep nodes without paint', '(disables the no-paint skip of 10.21)'),
      str('keep', '<names>', 'layer names or ids exempt from the no-paint skip', '(comma-separated layer names, `#<nodeId>` or `fig:<nodeId>` ids exempt from the 10.21 skip; no globs or role filters)'),
      bool('no-box-safety', 'keep Figma text boxes unextended', "(disables the fixed-box extension of 10.13 so pixel comparisons see Figma's box)"),
      str('fallback', 'svg', 'fallback path for nodes the extractor cannot handle', '(sends a node the extractor cannot handle through the `aeb import svg` fallback path of 9.2 instead of failing)'),
    ],
    writes: '`<ir>`, `<name>.assets/`',
    json: '`AeirProject` (`--dry-run`: `{ scene, counts, thresholds, over }`)',
  },
  {
    words: ['import', 'figma-motion'],
    stage: 'import',
    summary: 'Map a saved get_motion_context dump onto an existing scene',
    positional: one('<motion.json>'),
    flags: [str('scene', '<ir>', 'IR document the motion applies to'), out('<ir>', 'IR document to write')],
    writes: notBuiltCommand('NOT_IMPLEMENTED'),
    json: notBuiltJson('NOT_IMPLEMENTED'),
  },
  {
    words: ['import', 'svg'],
    stage: 'import',
    summary: 'Import a Figma SVG export into an IR document',
    positional: one('<file.svg>'),
    flags: [
      out('<ir>', 'IR document to write'),
      str('rasters', 'dir', 'folder of per-layer PNG exports'),
      str('reference', 'png', 'reference PNG for the plate'),
      str('scale', '', 'pixel scale'),
      str('fps', '', 'comp frame rate'),
      str('duration', '', 'comp duration'),
      bool('force', 'import past the layer budget refusal'),
      bool('flatten-plain-groups', 'no guide handles for plain named groups'),
    ],
    writes: '`<ir>`, assets',
    json: '`AeirProject`',
  },
  {
    words: ['import', 'lottie'],
    stage: 'import',
    summary: 'Import a Lottie JSON file into an IR document',
    positional: one('<file.json>'),
    flags: [out('<ir>', 'IR document to write')],
    writes: '`<ir>`',
    json: '`AeirProject`',
  },
  {
    words: ['import', 'png'],
    stage: 'import',
    summary: 'Import a PNG as one footage layer plus the reference plate',
    positional: one('<file.png>'),
    flags: [out('<ir>', 'IR document to write'), str('scale', '', 'pixel scale of the PNG')],
    writes: '`<ir>` (one footage layer plus the reference plate)',
    json: '`AeirProject`',
  },
  {
    words: ['fonts', 'doctor'],
    stage: 'fonts',
    summary: 'Resolve every font of a document against the local font folders',
    positional: one('<ir>'),
    flags: [str('run', 'run.json', 'reconcile with the substitution flags of an AE run')],
    writes: '`report.*`',
    json: '`ReportItem[]`',
  },
  {
    words: ['validate'],
    stage: 'validate',
    summary: 'Validate an IR document against src/ir/schema.json and the lint rules of section 3.5',
    positional: one('<ir>'),
    flags: [
      bool('lottie-safe', 'add the Lottie projection loss scan'),
      str('target-ae', '24.0', 'flag matchNames whose minimum AE version is above this one'),
    ],
    writes: 'nothing',
    json: '`ReportItem[]`',
  },
  {
    words: ['ls'],
    stage: 'ls',
    summary: 'List the layers of a document: path, id, kind, role, bounds, positions and flips',
    positional: one('<ir>'),
    flags: [
      bool('contents', 'list shape contents with the per-kind index the motion API uses'),
      bool('keys', 'list every keyed track with its owner'),
      str('comp', 'id', 'list this comp (and the comps it nests) instead of the main comp'),
    ],
    writes: 'nothing',
    json: '`{ layers: LsRow[] }`',
  },
  {
    words: ['motion', 'run'],
    stage: 'motion',
    summary: 'Run a motion script (section 7) against a scene',
    positional: one('<script.ts|js>'),
    flags: [
      str('scene', '<ir>', 'IR document the script animates'),
      out('<ir>', 'IR document to write'),
      bool('no-separate', 'bake instead of separating position dimensions'),
      bool('no-rescale', 'refuse a comp.fps change on a keyed document instead of rescaling'),
      bool('force', 'let -o replace the scene; the script itself can never be replaced'),
    ],
    writes: '`<ir>`, `<ir>.assets/` when the scene\'s images are outside its folder, `report.*`',
    json: '`AeirProject`',
  },
  {
    words: ['motion', 'unbake'],
    stage: 'motion',
    summary: 'Restore authored keys from provenance',
    positional: one('<ir>'),
    flags: [out('<ir>', 'IR document to write'), bool('force', 'let -o replace the input')],
    writes: '`<ir>`, `<ir>.assets/` when the images are outside its folder, `report.*`',
    json: '`AeirProject`',
  },
  {
    words: ['motion', 'bake'],
    stage: 'motion',
    summary: 'Bake again what aeb motion unbake restored',
    positional: one('<ir>'),
    flags: [out('<ir>', 'IR document to write'), bool('force', 'let -o replace the input')],
    writes: '`<ir>`, `<ir>.assets/` when the images are outside its folder, `report.*`',
    json: '`AeirProject`',
  },
  {
    words: ['motion', 'verify'],
    stage: 'motion',
    summary: 'Check every ease of an After Effects export against the build that produced it (the Phase 2 exit)',
    positional: one('<bundle-dir>'),
    flags: [
      str('export', '<file>', 'read this export (the JSON aeb ae ingest writes, or a saved .aep) instead of the newest in the bundle'),
      out('dir', 'folder for ease-check.json (default the bundle EVIDENCE folder)'),
    ],
    writes: '`ease-check.json`, `report.*`',
    json: '`EaseCheckResult`',
  },
  {
    words: ['render'],
    stage: 'render',
    summary: 'Render preview frames on the chosen backend (contact sheet, GIF, compare)',
    positional: one('<ir>'),
    flags: [
      out('dir', 'output folder'),
      str('frames', 'list', 'frames to render (0,15,30)'),
      str('every', 'n', 'render every n-th frame and the last frame'),
      bool('sheet', 'write contact.png'),
      bool('gif', 'write motion.gif'),
      bool('mp4', 'write an MP4 (optional encoder)'),
      str('compare', 'png', 'compare frame 0 with this PNG'),
      ...compareFlags(true),
      str('backend', 'auto|canvaskit|skottie-native|browser', 'render backend'),
      bool('keep-lottie', 'keep the projected Lottie file'),
      bool('no-glyphs', 'let the backend draw text with its own fonts instead of chars[] outlines'),
      bool('tint-substituted', 'tint text whose font was substituted', NOT_BUILT),
    ],
    writes: '`dir/frames/*.png`, `contact.png`, `motion.gif`, `motion.mp4`, `manifest.json`, `fidelity.md`, `compare.json`, `diff.png`',
    json: '`{ manifest, compare?: CompareResult }`',
  },
  {
    words: ['preview'],
    stage: 'preview',
    summary: 'Write or serve preview.html (inlined lottie-web, scrubber, layer toggles)',
    positional: one('<ir>'),
    flags: [
      bool('serve', 'serve on 127.0.0.1'),
      str('port', 'n', 'server port'),
      str('artifact', 'file.html', 'write a single-file copy'),
      bool('embed-fonts', 'embed font files'),
    ],
    writes: '`preview/preview.html`',
    json: '`{ url, file, artifact? }`',
  },
  {
    words: ['verify'],
    stage: 'verify',
    summary: 'Compare a document against a Figma PNG or AE evidence frames, per layer',
    positional: { doc: '<ir>', min: 1, max: 2 },
    flags: [
      str('against', 'figma <png> | ae <frames-dir>', 'what to compare with (the path follows as the next argument)'),
      str('candidate', 'frame.png', 'with --against figma: compare this After Effects evidence frame with the export instead of a preview render'),
      ...compareFlags(false),
      str('backend', 'auto|canvaskit|skottie-native|browser', 'render backend'),
      out('dir', 'output folder'),
    ],
    writes: '`compare.json`, `diff.png`, `crops/<layerId>.png` (several frames: `frame-<n>/` each, and `compare-index.json`)',
    json: '`CompareResult` (`{ frames: [{ frame, result }] }` for several AE frames)',
  },
  {
    words: ['build', 'ae'],
    stage: 'build',
    summary: 'Build the After Effects .jsx bundle (section 6.1) and its snapshot',
    positional: one('<ir>'),
    flags: [
      out('handoff/<name>-<nn>', 'bundle folder'),
      str('update', '<build-dir>', 'the handoff folder of the build the merge read; makes this an update build of a merged document (11.4)'),
      bool('single-file', 'inline every chunk into one .jsx', NOT_BUILT),
      bool('rollback', 'undo the whole run on the first failure'),
      bool('stop-on-error', 'stop at the first failed layer'),
      bool('assume-defaults', 'use default calibration where no probe result exists'),
      bool('strict-probes', 'refuse when the target AE version lacks measured probe results'),
      str('ae-version', '', 'target AE version for --strict-probes (default meta.aeTarget)'),
      str('frames', 'list', 'frames the run saves as EVIDENCE/frame-<n>.png, for aeb verify --against ae', '(0 and the last frame)'),
      str('channel', 'file|folders|pages', 'evidence channel'),
      str('export-scope', '', 'exporter scope written into aeb-export.config.jsx'),
      bool('export-full', 'exporter writes a full export'),
      str('export-channel', '', 'exporter channel written into aeb-export.config.jsx'),
      bool('no-evidence-aep', 'do not save EVIDENCE/run-<nn>.aep'),
      bool('allow-expressions', 'emit expressions'),
      bool('allow-raw', 'emit raw matchName trees', NOT_BUILT),
      str('keyed', 'add', 'update builds add keys at the playhead instead of replacing', NOT_BUILT),
      bool('any-project', 'allow running in a project other than the build one'),
    ],
    writes: 'the bundle (6.1), `.aeb/builds/<buildId>/`',
    json: '`BuildResult`',
  },
  {
    words: ['ae', 'run'],
    stage: 'ae',
    summary: 'Launch a bundle in After Effects on this Mac (one script at a time, parse-gated)',
    positional: one('<bundle-dir|entry.jsx>'),
    flags: [
      str('timeout', 's', 'AppleScript timeout in seconds (default 3600)'),
      str('ae-path', 'app', 'After Effects application to use'),
      bool('clear-lock', 'remove the launch lock a timed-out run left, then launch; aeb ae clear-lock does the first half alone'),
    ],
    writes: '`EVIDENCE/` via the runtime (`EVIDENCE/.unattended` exists for the length of the launch, so the run shows no window; a run that saved no evidence leaves `stopped-<ms>-<why>.txt`, empty, and the command answers `RUN_NO_EVIDENCE`), `report.*`',
    json: '`{ exit, ms, path, waitMs?, runMs? }`: `waitMs` and `runMs` split `ms` at the moment an exporter started, for `aeb-export.jsx` only',
  },
  {
    words: ['ae', 'clear-lock'],
    stage: 'ae',
    summary: 'Remove the launch lock a timed-out run left, launching nothing',
    positional: none,
    flags: [],
    writes: 'nothing',
    json: '`{ cleared }`',
  },
  {
    words: ['ae', 'pin'],
    stage: 'ae',
    summary: 'Pin the After Effects a launch with no --ae-path addresses on this machine, show what a launch addresses, or clear the pin',
    positional: { doc: '[<app>]', min: 0, max: 1 },
    flags: [bool('clear', 'remove the pin, so a launch addresses the newest install again')],
    writes: '`<aeb home>/.aeb/ae-pin.json` with an app, nothing otherwise',
    json: '`{ app, pinFile, installs }`',
  },
  {
    words: ['ae', 'ingest'],
    stage: 'ae',
    summary: 'Type an exporter result (saved .aep, JSON or pasted pages) onto the snapshot of its build',
    positional: one('<export.aep|.json|.txt>'),
    flags: [out('<ir>', 'IR document to write, the ancestor with the human changes over it; refused in a bundle or under .aeb/builds'), str('build', '<dir>', 'folder holding the snapshot (default: the bundle, then .aeb/builds/<buildId>)')],
    writes: '`<stem>.export.json` for an `.aep`, `<ir>` with `-o`, `report.*`',
    json: '`AeirProject`',
  },
  {
    words: ['evidence', 'ingest'],
    stage: 'evidence',
    summary: 'Read run.json and the evidence frames a run left in <bundle-dir>/EVIDENCE',
    positional: one('<bundle-dir>'),
    flags: [
      str('preview', 'dir|none', 'preview folder to compare the frames with (default ./preview or preview/<bundle name>; none skips the preview compare)'),
      str('figma', 'png', 'also compare the AE frames with this Figma export (no preview masks)'),
      str('compare-frame', 'n|last', 'the AE frame compared with --figma (default 0)'),
      bool('text-pixels', 'keep text whose geometry passed in the pixel scores of every compare'),
      str('timeout', 's', 'seconds to wait for asynchronous PNG frames (default 30)'),
    ],
    writes: '`EVIDENCE/summary.md`, `EVIDENCE/compare-<n>/compare.json`, `EVIDENCE/verify-figma/compare.json`, `EVIDENCE/compare-index.json`',
    json: '`ReportItem[]`',
  },
  {
    words: ['merge'],
    stage: 'merge',
    summary: 'Three-way merge of a build snapshot, the AE export and a new Claude pass (section 11.3)',
    positional: none,
    flags: [
      str('ae', '<ir>', 'the ingested AE document (required)'),
      str('base', '<build-dir>', 'bundle or snapshot folder of the build (default from the ae document)'),
      str('next', '<ir>', 'the new motion pass, run from the imported scene (two-way merge without it); it must lint clean'),
      out('<ir>', 'merged IR document to write (required); refused in a bundle or under .aeb/builds'),
      str('prefer', 'ae|next', 'which side a conflict flips to: ae keeps the human\'s static value, next takes next\'s keys'),
      str('resolve', '<file.json>', 'a JSON object of a conflict\'s pointer, as merge.md lists it, to ae or next: an answer for that conflict whatever --prefer says, and a pointer that is no conflict refuses'),
      str('keyed', 'add', 'insert next\'s value as a key at the playhead', NOT_BUILT),
    ],
    writes: '`<ir>`, `<stem>.merge.md`, `report.*`',
    json: '`AeirProject`',
  },
  {
    words: ['diff'],
    stage: 'diff',
    summary: 'List the changes between two IR documents as RFC 6901 pointers',
    positional: { doc: '<ir> <ir>', min: 2, max: 2 },
    flags: [],
    writes: 'nothing',
    json: '`Change[]`',
  },
  {
    words: ['probe', 'run'],
    stage: 'probe',
    summary: 'Run live AE probes on this machine (p01 p03 ...)',
    positional: { doc: '<name>', min: 1, max: Number.POSITIVE_INFINITY },
    flags: [{ name: 'ae-path', type: 'string', help: 'After Effects application to use' }],
    writes: '`probes/results/<version>-<os>/`',
    json: '`ReportItem[]`',
    docRow: 'probe',
  },
  {
    words: ['probe', 'ingest'],
    stage: 'probe',
    summary: 'Check calibration.json and matchnames.json against every committed probe result and write what a new target measures',
    positional: none,
    flags: [bool('dry-run', 'check only: report what would be written and edit neither table')],
    writes: '`calibration.json`, `matchnames.json`, `probes/results/<target>/ingest-report.json`',
    json: '`ReportItem[]`',
    docRow: 'probe',
  },
  {
    words: ['doctor'],
    stage: 'doctor',
    summary: 'Check Node, packages, the vendored renderer and the After Effects install',
    positional: none,
    flags: [bool('figma', 'also check the Figma proxy and certificate setup'), str('file', 'key', 'with --figma: run the Tier 3 /meta probe on this file (needs a token)'), bool('ae', 'also check the AE launcher prerequisites')],
    writes: '`.aeb/doctor/report.*`',
    json: '`ReportItem[]`',
  },
];

export function commandName(spec: CommandSpec): string {
  return spec.words.join(' ');
}

/** The longest command whose words prefix argv; null when none matches. */
export function findCommand(argv: readonly string[]): { spec: CommandSpec; rest: string[] } | null {
  let best: CommandSpec | null = null;
  for (const spec of COMMANDS) {
    if (spec.words.length > argv.length) continue;
    if (spec.words.every((w, i) => argv[i] === w) && (!best || spec.words.length > best.words.length)) best = spec;
  }
  return best ? { spec: best, rest: argv.slice(best.words.length) } : null;
}

/** Command groups ('figma', 'import', ...) whose first word needs a subcommand. */
export function groups(): Map<string, CommandSpec[]> {
  const m = new Map<string, CommandSpec[]>();
  for (const spec of COMMANDS) {
    if (spec.words.length < 2) continue;
    const g = spec.words[0] as string;
    const list = m.get(g) ?? [];
    list.push(spec);
    m.set(g, list);
  }
  return m;
}
