# aebridge

A plugin-free bridge between Figma and Adobe After Effects, built to be driven by Claude Code.

It works on machines where IT blocks After Effects plugins and CEP extensions and Figma plugins: the only
thing that runs inside After Effects is a plain `.jsx` script started from **File > Scripts > Run Script File**,
and Figma is read through the Figma MCP server (no token), the REST API (personal access token), or a manual
SVG or PNG export.

## What it does

1. **Figma design to After Effects.** A Figma frame becomes a neat, layered, editable After Effects project:
   shape layers with real bezier paths, editable text, images as footage, precomps only where isolation is
   needed, Figma names preserved, sensible anchors, folders in the project panel, Figma node ids kept in
   layer comments and markers.
2. **Claude animates in code.** Claude writes motion against the imported scene with a small TypeScript API
   (selectors by Figma name or id, keyframes, eases, staggers, springs), previews it as PNG frames, contact
   sheets and an HTML player, then builds an After Effects project with real keyframes and eases.
3. **Round trip (Phase 3, in progress).** An animator's edits in After Effects come back without plugins: the bundle's
   exporter saves them, `aeb ae ingest` reads them onto the build that made the project, and `aeb merge` merges them three
   ways with Claude's next pass, reporting every conflict in a `merge.md` a person can answer. The update build, which writes
   the merge back into the animator's project without clobbering their keyframes, is not built yet: `aeb build ae --update`
   answers `UPDATE_UNSUPPORTED`.

## Requirements

- Node.js 22.12 or newer and git (22.13 or newer for a motion script written as `.ts`; on older Node write it
  as `.js`). A fresh clone runs from the committed bundle (`dist/aeb.cjs`) and the vendored renderer
  (`dist/vendor/`), so `npm install` is only needed for development or the optional faster backends.
- Nothing puts `aeb` on your PATH. From the clone run `node bin/aeb.js <command>`, or add
  `alias aeb="node /path/to/aebridge/bin/aeb.js"` to your shell. The docs and the CLI's `next:` lines write `aeb`.
- Adobe After Effects 2024 or newer on the machine that opens the generated project. A default build targets
  26.5, the version every live probe was measured on (see `probes/`); for an older version build with
  `--ae-version`, which runs in conservative mode.
- Inter 3.19, not 4.x, on any machine that opens the generated After Effects project, when the Figma file uses
  Inter: [rsms/inter v3.19](https://github.com/rsms/inter/releases/tag/v3.19), the static faces in `Inter Desktop/`
  (the same files are in `fonts/vendor/inter/`). Figma's server-side Inter is 3.19, measured in
  `docs/research/figma-inter-build.md`, and After Effects sets text with the installed face. With Inter 4.x the
  project still builds, but a short string comes out up to 1.65 px wider or narrower than in Figma
  (`FONT_BUILD_MISMATCH`, `FONT_METRICS_DIFFER`); with no Inter, After Effects substitutes another font
  (`FONT_SUBSTITUTED`). `aeb fonts doctor` reports the first and the last, `aeb import figma` the second.
- For Figma: Claude Code with the Figma MCP server connected, or a personal access token with
  `file_content:read`, `file_metadata:read` and `current_user:read` on Node 22.19 or newer (the REST path's
  HTTP client needs it, and the MCP dump and manual exports do not), or a manual export from the Figma UI.

## Status

Phases 0, 1 and 2 are built. Phase 2's exit, Claude animating in code with every ease round-tripping through After Effects, is met
on After Effects 26.5 on macOS (`docs/ARCHITECTURE.md` sections 13 and 21). Phase 3, the round trip of a human's edits, is half built on the branch `phase3-wip`: the read side (the exporter and `aeb ae ingest`) and the three-way merge (`aeb merge`) are built and under review, and the update build, its gate and the exit run on real After Effects are not (`docs/dev-notes/phase3-contracts.md`, `docs/dev-notes/phase3-review/README.md`). Today: a Figma frame becomes an editable After Effects project, Claude can animate it in code, and an animator's edits read back and merge with Claude's next pass. Phase 1's exit criterion as written is met
(2026-10-30, `docs/ARCHITECTURE.md` section 13): the four fixture frames with a Figma export build live on After Effects 26.5 with no
failed layer, each passes `aeb evidence ingest --preview none --figma` with exit 0 (all 25 text layers), and no text reads back another
style or string. The fifth frame, Root, has no Figma export and is checked against the preview. The preview is not the gate. From a clone it
runs on CanvasKit, which keeps Feature Grid's text 7:30 on one line where Figma wraps it, so `aeb render --compare` fails that frame
(`TEXT_REFLOW_RISK`); skottie-native, one of the optional backends, passes it. The build
specification is `docs/ARCHITECTURE.md`; the research behind it is under `docs/research/`; the live
After Effects measurements are under `probes/ae-26.5-macos/`.

## Layout

```
bin/aeb.js            CLI entry (uses dist/aeb.cjs, falls back to src/ in development)
src/                  Node side: ir, shared, figma, svg, lottie, plan, fonts, motion, raster, render,
                      build, ae, roundtrip, cli, canvaskit
runtime/              hand-written ES3 ExtendScript: builder, exporter, lib (shim, stringify, evidence)
probes/               live After Effects probe scripts and their committed results per AE version
dist/                 committed bundle, built runtime and vendored CanvasKit and lottie-web
docs/                 ARCHITECTURE.md, commands, report codes, fidelity matrix, research
test/                 unit tests, the fake After Effects, fixtures and goldens
```

## License

MIT (see `LICENSE`). Third-party attributions are listed in `NOTICE`.
