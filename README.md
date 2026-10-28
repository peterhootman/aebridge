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
3. **Round trip.** Human edits in After Effects are exported back (without plugins) and merged with the next
   Claude pass without clobbering the animator's keyframes.

## Requirements

- Node.js 22.12 or newer and git. A fresh clone runs from the committed bundle (`dist/aeb.cjs`) and the
  vendored renderer (`dist/vendor/`), so `npm install` is only needed for development or the optional
  faster backends.
- Adobe After Effects 2024 or newer on the machine that opens the generated project (26.5 is the version
  every live probe was measured on; see `probes/`).
- For Figma: Claude Code with the Figma MCP server connected, or a personal access token with
  `file_content:read` and `file_metadata:read`, or a manual export from the Figma UI.

## Status

Phase 0 (contracts, runtime skeleton, fake After Effects, probes) is under construction. The build
specification is `docs/ARCHITECTURE.md`; the research behind it is under `docs/research/`; the live
After Effects measurements are under `probes/ae-26.5-macos/`.

## Layout

```
bin/aeb.js            CLI entry (uses dist/aeb.cjs, falls back to src/ in development)
src/                  Node side: ir, shared, figma, svg, lottie, plan, fonts, motion, raster, render,
                      build, calibration, roundtrip, ae, cli, canvaskit
runtime/              hand-written ES3 ExtendScript: builder, exporter, lib (shim, stringify, evidence)
probes/               live After Effects probe scripts and their committed results per AE version
dist/                 committed bundle, built runtime and vendored CanvasKit and lottie-web
docs/                 ARCHITECTURE.md, commands, report codes, fidelity matrix, research
test/                 unit tests, the fake After Effects, fixtures and goldens
```

## License

MIT (see `LICENSE`). Third-party attributions are listed in `NOTICE`.
