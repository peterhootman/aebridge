# Brief: plugin-free Figma <-> After Effects bridge, orchestrated by Claude

## Who / where
- Owner: Peter Hootman, motion designer and developer. Works on personal Macs AND on corporate machines
  (Mac or Windows) where IT blocks installing After Effects plugins / CEP extensions and Figma plugins.
- The repo must be cloneable on those corporate machines and usable with only: Node.js, git, After Effects
  (File > Scripts > Run Script File is available), a Figma personal access token OR manual SVG/PNG export
  from the Figma UI OR the Figma MCP server used by Claude Code.
- After Effects is NOT installed on the development Mac. AE-side code must be validated with docs, a mock
  object model, ES3 syntax checks, and later by Peter on a real AE.

## Required workflows (all three)
1. Figma design -> After Effects: import a Figma frame as a neat, orderly, LAYERED, EDITABLE, animation-ready
   AE project (shape layers with real bezier paths, editable text, images as footage, precomps for
   components/frames, Figma layer names preserved, sensible anchors, folders in the project panel).
2. Claude animates in code -> After Effects: Claude writes animation (keyframes with eases, staggers,
   springs baked when needed) against the imported scene, previews it (frames/contact sheets/HTML player),
   iterates, then produces an AE project with REAL keyframes and eases for human refinement.
3. Claude starts from Figma assets, animates, sends to AE (1 + 2 combined), with a path for AE edits to
   flow back (round trip) for further Claude work.

## Hard constraints
- No plugins or extensions on either side. AE entry point is a .jsx script run from File > Scripts.
- Cross-platform (macOS + Windows). Node-only runtime; avoid native deps that need admin or big downloads
  (no bundled Chromium; prefer system Chrome/Edge or a WASM renderer). Prefer a prebuilt single-file CLI
  bundle committed to the repo so a work machine may not even need `npm install`.
- ExtendScript is ES3: the importer runtime must be ES3-safe and CI-checked for that.
- Claude needs a visual feedback loop: render frames to PNG it can look at.
- No em dashes anywhere in docs or copy (owner preference).

## Working hypothesis (to be judged, not assumed)
- Canonical interchange format = Lottie JSON (Bodymovin schema) plus an extension namespace (e.g. `meta.ae`
  and per-layer `x-ae` fields that lottie-web ignores) for AE-only data: labels, folders, font family and
  style, Figma node ids, comments, AE effects.
- Pipelines:
  - `import figma` (REST, geometry=paths) -> Lottie (static scene)
  - `import svg` (Figma UI export or MCP download_assets) -> Lottie
  - `import lottie` (any existing Lottie) -> validated/normalized Lottie
  - `motion` authoring API in TypeScript (scene selectors, keyframes, eases, staggers, bake) -> Lottie
  - `preview` (local HTML player) and `render` (PNG frames, contact sheet, optional MP4/GIF)
  - `build ae` -> single self-contained `.jsx` (ES3 runtime + json polyfill + payload) + assets folder;
    run in AE to create the comp hierarchy with keyframes/eases, masks, mattes, text, footage.
  - `ae-export.jsx` -> walks an AE comp and writes Lottie-shaped JSON back (round trip) without Bodymovin.
- Repo shape: single npm package, `src/` modules per pipeline stage, `dist/bridge.cjs` prebuilt,
  `CLAUDE.md` describing the Claude workflow, docs, fixtures and tests (Node unit tests + AE mock).

## Open design questions for the judges
- Lottie-as-canonical vs a custom AE-shaped IR with Lottie export only.
- Gradient fills in AE via script (known limitation) and the best fallback.
- Group opacity semantics, stroke alignment, text origin math, image crop modes.
- Where precomps are created (frames/components/clipping) vs shape groups.
- How to keep AE output "orderly": naming, folders, anchors, labels, markers, comments with node ids.
- How to make the preview faithful enough to trust before sending to AE.

## Addendum (2026-10-27, after research)
- CORRECTION: Adobe After Effects 2026 (26.5.0) IS now installed on the development Mac at
  "/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app". Live probes are possible via
  osascript DoScriptFile, and frames can be saved with comp.saveFrameToPng for visual comparison.
  Corporate machines still have no plugins; the .jsx path remains the only AE entry point.
- Research results: read `research-summary.md` (same folder, ~40k tokens: summaries, recommendations,
  critique gaps/contradictions/risks) first; `research-digest.md` (~190k tokens) holds every fact with
  confidence tags, code snippets and open questions per topic; read the sections you need from it.
- Prior-art source clones (read-only) live under
  /private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/research/
  (ae-api/ae-guide/docs = AE scripting guide; conventions/aeux and prior-art = AEUX + Bodymovin clones;
  lottie-spec = lottie-web/lottie-docs/bodymovin; followup-1 = .ffx gradient tooling incl. tools/gen_ffx.py;
  followup-3/tools/ae_text_metrics_probe.jsx; svg-pipeline, preview-render, figma-rest).
- Figma access on this Mac: the Figma MCP server is connected to Claude Code (create_session, get_metadata,
  get_design_context, download_assets, get_motion_context, use_figma, whoami). No FIGMA token env var yet.
- Available on this Mac: Node v25.9.0, npm 11.12.1, git 2.50.1, Google Chrome, ffmpeg at /opt/homebrew/bin/ffmpeg,
  Illustrator 2026, Photoshop 2026. Corporate machines: assume only Node + git + AE + a browser.
