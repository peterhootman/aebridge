# Which Inter does Figma use?

Measured 2026-10-30. **Figma's server-side Inter is 3.19.** Inter 4.0 and 4.1 are other builds: they keep the name, change
the outlines and the spacing, and set a short string up to 1.65 px wider or narrower. `KNOWN_BUILDS` in
`src/fonts/known-builds.ts` holds this conclusion; `aeb fonts doctor` (`FONT_BUILD_MISMATCH`) and `FONT_METRICS_DIFFER` read it.

## Method

`probes/figma-inter-build/measure.ts` takes every unrotated single-line text node of the UI Card, Feature Grid and Motion
captures, 21 nodes in Inter Regular, Medium, Semi Bold and Bold at sizes from 12 to 20 px. It lays each one out with fontkit
(`src/fonts/ink.ts` `lineInk`: each run with its own face, size and tracking, kerning on) and compares the ink width with
Figma's own, `absoluteRenderBounds` as read by `src/figma/text.ts` `figmaInkX`. This is a font comparison only: no rasterizer
and no After Effects are involved, and the Figma numbers come from the committed captures under `test/fixtures/figma/mcp/`.

Multi-line and rotated nodes are left out because the dump has no per-line widths and the render bounds of a turned node are
axis-aligned. Root and Calibration hold no text.

## Result

Delta is the build's ink width minus Figma's, at 1x.

| Frame | Node | Text | Figma ink px | 3.19 delta px | 4.0 delta px | 4.1 delta px |
|---|---|---|---:|---:|---:|---:|
| ui-card | 6:13 | Open to work | 76.24 | 0.00 | +0.01 | +0.01 |
| ui-card | 6:19 | Maya Okafor | 122.21 | -0.01 | +0.77 | +0.77 |
| ui-card | 6:20 | Product Designer at Northwind | 192.99 | 0.00 | -1.50 | -1.50 |
| ui-card | 6:23 | 248 | 33.35 | 0.00 | -0.19 | -0.47 |
| ui-card | 6:24 | Posts | 29.84 | +0.01 | -0.22 | -0.22 |
| ui-card | 6:26 | 12.4k | 47.20 | 0.00 | -0.38 | -0.38 |
| ui-card | 6:27 | Followers | 51.95 | 0.00 | +0.44 | +0.44 |
| ui-card | 6:29 | 312 | 30.13 | +0.01 | -1.27 | -1.27 |
| ui-card | 6:30 | Following | 51.31 | 0.00 | +0.48 | +0.48 |
| ui-card | 6:52 | Profile strength | 86.81 | -0.01 | -0.42 | -0.42 |
| ui-card | 6:53 | 72% | 23.13 | +0.01 | +1.65 | +1.65 |
| ui-card | I6:58;6:4 | Follow | 42.14 | -0.01 | +0.23 | +0.23 |
| ui-card | I6:60;6:4 | Message | 59.84 | +0.01 | +0.20 | +0.20 |
| feature-grid | 7:9 | Instant sync | 87.36 | +0.04 | -0.30 | -0.30 |
| feature-grid | 7:16 | Private by default | 125.80 | +0.02 | +0.33 | +0.28 |
| feature-grid | 7:22 | Cloud backup | 98.78 | +0.01 | +0.20 | +0.20 |
| feature-grid | 7:23 | Every version, kept safe. | 136.97 | +0.04 | +0.53 | +0.53 |
| feature-grid | 7:29 | Clear insights | 98.42 | +0.02 | -0.20 | -0.20 |
| motion | 9:6 | Welcome back | 126.94 | +0.01 | +0.60 | +0.60 |
| motion | 9:7 | Your weekly summary is ready. | 188.36 | +0.04 | +1.56 | +1.56 |
| motion | 9:10 | Swipe to continue | 101.88 | -0.01 | -0.26 | -0.26 |

| Build | Mean abs delta px | Max abs delta px | Within 0.5 px |
|---|---:|---:|---:|
| 3.19 | 0.013 | 0.04 | 21/21 |
| 4.0 | 0.560 | 1.65 | 14/21 |
| 4.1 | 0.571 | 1.65 | 14/21 |

Inter 3.19 is the only build within 0.5 px on every node, and its largest error is 0.04 px. Inter 4.0 and 4.1 differ from each other on two nodes only, so the difference from
Figma is a 3.x to 4.x change, not a 4.1 detail. The R3 prediction names the same strings: every row over 0.5 px here is a
`FONT_METRICS_DIFFER` of section 6 of `docs/dev-notes/phase1-closeout-ae.md`, and none fires with 3.19 installed.

## Corroboration

Two readings from before this measurement agree, and a third cannot tell the builds apart:

- **Glyph heights.** The followup-3 research measured Figma's `H` at 72.727 px at 100 px and the descent of `d` at 1.136 px, and
  put the gap to the font (72.754, 1.172) down to the accuracy of the render bounds. Those font numbers were Inter 4.x's. Inter
  3.19 gives 72.727 (2048 / 2816) and 1.136 (32 / 2816) exactly.
- **Style strings.** Figma calls the weight "Semi Bold". The name table of Inter 3.19 says "Semi Bold"; Inter 4.x says "SemiBold".
- **Line height** does not discriminate: 121.02 px for 3.19 and 120.996 px for 4.1 at 100 px both round to Figma's 121.

## Limits

- The rows cover four styles of Inter and 21 strings. Other weights and italics are the same release, but they were not
  measured.
- The check in the table is the major version of name ID 5: any 3.x passes, and only 3.19 was measured.
- Figma can change its build without notice. A capture that starts reporting `FONT_METRICS_DIFFER` with Inter 3.19 installed is
  the sign; rerun this probe on it.
- Hinting, rasterization and After Effects' own text engine are outside this measurement. It shows that the outlines and
  advances match, not that two renderers draw the same pixels: the per-frame compares are in the Phase 1 closeout.

## Reproduce

From the repo root, by hand (`npm test` does not run it):

```
node --experimental-strip-types --no-warnings probes/figma-inter-build/measure.ts
```

That measures the vendored 3.19 faces (`fonts/vendor/inter`, sources in `fonts/vendor/SOURCES.md`). The table above came from
three builds side by side, with the 4.0 and 4.1 static faces unpacked from their release zips (`extras/ttf/`):

```
node --experimental-strip-types --no-warnings probes/figma-inter-build/measure.ts --markdown \
  --build 3.19=fonts/vendor/inter --build 4.0=<dir> --build 4.1=<dir>
```
