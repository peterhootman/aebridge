# aeb commands

Generated from the parseArgs definitions in `src/cli/commands.ts` by `src/cli/check-docs.ts` (`node --experimental-strip-types src/cli/check-docs.ts --write` regenerates it; without `--write` it exits non-zero when this file drifts). The rows follow docs/ARCHITECTURE.md section 5.4. Every command writes report.json and report.md beside its primary output (or beside the input when it writes nothing else; `aeb doctor` and `aeb probe` write into `.aeb/doctor/` and `.aeb/probe/`), merging with an existing report.json by stage (a build bundle keeps its own REPORT.md, so there the CLI writes aeb-report.md), prints a one-line degradation banner on stderr and accepts --json. `-h` or `--help` prints a command's flags. Exit status: 0 when no error-level item was reported, 1 when one was, 2 for a usage error, a command this build does not implement yet, or a failure before the command could report; under --json such a failure prints `{ error: { code, message }, report: ReportItem[] }` instead of the payload.

| Command | Positional | Flags | Writes | `--json` |
|---|---|---|---|---|
| `aeb figma fetch` | `<fileKey\|url>` | `--nodes ids`, `--version id`, `--plan-info whoami.json`, `--seat`, `--plan`, `--ids-per-request n`, `--dry-run`, `--rasters`, `--ca-file` | `.aeb/cache/figma/<key>/<version>/...` | `FetchResult` |
| `aeb figma ledger` | none | `--mcp [+n]`, `--plan-info whoami.json`, `--month YYYY-MM` | `~/.aeb/figma-ledger.json` | `{ rest: {spent, cap}, mcp: {spent, cap} }` |
| `aeb figma mcp` | `<dump-dir>` | `--op plan\|nodes\|image`, `--next`, `--file-key k`, `--roots ids`, `--ids ids`, `--hash h`, `--max-chars n` (500000), `--image-max-bytes n` (2000000), `--raster-ids ids`, `--raster-scale 1\|2\|3\|4` (2), `--include-hidden`, `--no-measure-text`, `--variables` | nothing (prints the paste text to stdout; `--next` reads the directory) | `{ op, ids?, hash?, text, chars, remaining: { nodes: string[], images: string[] } }` or `{ op: 'complete' }` |
| `aeb import figma` | `<nodes.json\|url\|dir>` | `--source rest\|mcp`, `-o <ir>`, `--scale 1\|2\|3`, `--fps n`, `--duration frames\|time`, `--components shared\|inline`, `--flatten-plain-groups`, `--skip-hidden`, `--rasters`, `--outline-missing`, `--hard-wrap`, `--strict`, `--no-reference`, `--fetch`, `--force`, `--dry-run` (the payload banner of 3.4, no IR written), `--keep-empty` (disables the no-paint skip of 10.21), `--keep <selectors>` (comma-separated selectors of 7.2 whose matches are exempt from the 10.21 skip), `--no-box-safety` (disables the fixed-box extension of 10.13 so pixel comparisons see Figma's box), `--fallback svg` (sends a node the extractor cannot handle through the `aeb import svg` fallback path of 9.2 instead of failing) | `<ir>`, `<name>.assets/` | `AeirProject` |
| `aeb import figma-motion` | `<motion.json>` | `--scene <ir>`, `-o <ir>` | `<ir>` | `AeirProject` |
| `aeb import svg` | `<file.svg>` | `-o <ir>`, `--rasters dir`, `--reference png`, `--scale`, `--fps`, `--duration` | `<ir>`, assets | `AeirProject` |
| `aeb import lottie` | `<file.json>` | `-o <ir>` | `<ir>` | `AeirProject` |
| `aeb import png` | `<file.png>` | `-o <ir>`, `--scale` | `<ir>` (one footage layer plus the reference plate) | `AeirProject` |
| `aeb fonts doctor` | `<ir>` | `--run run.json` | `report.*` | `ReportItem[]` |
| `aeb validate` | `<ir>` | `--lottie-safe`, `--target-ae 24.0` | `report.*` | `ReportItem[]` |
| `aeb ls` | `<ir>` | `--contents`, `--keys`, `--comp id` | nothing | `{ layers: LsRow[] }` |
| `aeb motion run` | `<script.ts\|js>` | `--scene <ir>`, `-o <ir>`, `--no-separate`, `--no-rescale` | `<ir>`, `report.*` | `AeirProject` |
| `aeb motion unbake` | `<ir>` | `-o <ir>` | `<ir>` | `AeirProject` |
| `aeb render` | `<ir>` | `-o dir`, `--frames list`, `--every n`, `--sheet`, `--gif`, `--mp4`, `--compare png`, `--threshold` (0.1), `--max-window-diff n` (28), `--layer-ratio r` (0.02), `--ignore x,y,w,h`, `--diff-engine pixelmatch\|odiff`, `--resample`, `--backend auto\|canvaskit\|skottie-native\|browser`, `--keep-lottie`, `--no-glyphs`, `--tint-substituted` | `dir/frames/*.png`, `contact.png`, `motion.gif`, `manifest.json`, `fidelity.md`, `compare.json`, `diff.png` | `{ manifest, compare?: CompareResult }` |
| `aeb preview` | `<ir>` | `--serve`, `--port n`, `--artifact file.html`, `--embed-fonts` | `preview.html` | `{ url }` |
| `aeb verify` | `<ir>` | `--against figma <png> \| ae <frames-dir>`, `--threshold`, `--max-window-diff`, `--layer-ratio`, `--ignore`, `--diff-engine`, `--resample`, `-o dir` | `compare.json`, `diff.png`, `crops/<layerId>.png` | `CompareResult` |
| `aeb build ae` | `<ir>` | `-o handoff/<name>-<nn>`, `--update <build-dir>`, `--single-file`, `--rollback`, `--stop-on-error`, `--assume-defaults`, `--strict-probes`, `--ae-version`, `--channel file\|folders\|pages`, `--export-scope`, `--export-full`, `--export-channel`, `--no-evidence-aep`, `--allow-expressions`, `--allow-raw`, `--keyed add`, `--any-project` | the bundle (6.1), `.aeb/builds/<buildId>/` | `BuildResult` |
| `aeb ae run` | `<bundle-dir\|entry.jsx>` | `--timeout s`, `--ae-path app`, `--clear-lock` | `EVIDENCE/` via the runtime | `{ exit, ms, path }` |
| `aeb ae ingest` | `<export.aep\|.json\|.txt>` | `-o <ir>`, `--build <dir>` | `<ir>` | `AeirProject` |
| `aeb evidence ingest` | `<bundle-dir>` | `--preview dir`, `--timeout s` | `EVIDENCE/summary.md`, `EVIDENCE/compare.json` | `ReportItem[]` |
| `aeb merge` | none | `--ae <ir>`, `--base <build-dir>`, `--next <ir>`, `-o <ir>`, `--prefer ae\|next`, `--keyed add` | `<ir>`, `merge.md` | `AeirProject` |
| `aeb diff` | `<ir> <ir>` | none | nothing | `Change[]` |
| `aeb probe run` / `ingest` | `<name>` / none | `--ae-path`, `--dry-run` | `probes/results/<version>-<os>/` / `calibration.json`, `matchnames.json`, `probes/results/<target>/ingest-report.json` | `ReportItem[]` |
| `aeb doctor` | none | `--figma`, `--ae` | nothing | `ReportItem[]` |
