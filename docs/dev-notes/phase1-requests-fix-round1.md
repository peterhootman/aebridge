# Phase 1 fix round 1: requests for the spec owner and others

Each item names the sections to amend and the evidence. Code that implements the request is already in the tree unless
the item says otherwise.

## For the spec owner (docs/ARCHITECTURE.md)

1. **MCP reply cap (9.1, 9.2, 5.4; probe F-MCP1 answered).** use_figma returns at most about 48,000 bytes per reply and
   an over-limit call fails outright (docs/dev-notes/phase1-capture-notes.md). The defaults are now maxChars 40000 and
   imageMaxBytes 34000 (src/figma/mcp.ts MCP_MAX_CHARS, MCP_IMAGE_MAX_BYTES; the extractor's own defaults match). Drop
   the "raise maxChars to 1,500,000 on capped seats" text.
2. **Importer geometry rules (3.2 TextPlacement, 10.6, 10.11, 10.12, 10.13, 10.15).** Record what the Phase 1 renders
   and the AE run measured: a LINE is drawn on the centreline of strokeGeometry with caps inset (UI Card 6:54, 6:55); a
   dashed RECTANGLE or ELLIPSE keeps fillGeometry with Offset = dash / 2 (6:40); a linear gradient's End is the foot of
   h1 on the normal to Figma's isolines (linearEnd, 6:6); an elliptical radial gradient takes its axes from the SVD of
   [h1 - h0, h2 - h0] (radialAxes); box text is widened by up to 2 px when the resolved face is wider than Figma's
   (`TextPlacement.predicted.boxWidenPx`, Feature Grid 7:23), and `--no-box-safety` turns off both the safety extension
   and the widening; LAYER_BLUR writes Repeat Edge Pixels off (AE 26.5 clamps a shape layer's blur to its bounds with it
   on); Miter Limit is written before Line Join (it is hidden unless the join is Miter, measured on feature-grid-01).
3. **Section 4 figma row.** `importFigma(scene, opts?, deps?): Promise<AeirProject>` (the rasterize protocol is async),
   `FigmaImportOptions.fallback: 'svg'`, `FigmaDeps.importSvg`. Shared row: `aebHome(env)` and `mergePathShapesDetail`
   (extra exports).
4. **Commands (5.4).** New or changed flags, all in docs/commands.md: `aeb render` and `aeb verify` `--compare-frame
   n|last` and `--reference-bg #rrggbb`; `aeb verify --backend`; `aeb figma mcp --plan-info whoami.json` and `--fallback
   svg`; `aeb figma ledger --dump dir`; `aeb doctor --file key`; still unlisted from earlier rounds: `figma mcp --record`
   and `--skip-hidden`, `import svg --force` and `--flatten-plain-groups`. `aeb import png` writes SourceInfo kind 'svg'
   (a 'png' kind would be cleaner); MCP images decode into `<name>.assets/`, not `.aeb/cache/figma/<key>/mcp/<ts>/img/`.
5. **Section 8 and 12.7 (compare).** The per-leaf geometric check (`CompareResult.geometry`, COMPARE_GEOMETRY), masks for
   BACKEND_CANNOT_SHOW layers including the projection-level rows `adjustment-layer` and `text-runs`
   (docs/fidelity.json), the reference crop from `SourceInfo.renderBounds` (COMPARE_REFERENCE_CROPPED), the background
   composite, and the Skottie line-break fit (`render.fitBoxText`). Decision needed: the 16 px window gate fails on every
   text-bearing frame at 1x and 2x because Figma rasterizes text differently (UI Card 2x: 26 / 56 with text and the glow
   masked, 101 / 56 with text masked); either mask text leaves at the window gate (grown by 2 px) or recalibrate it on
   Figma exports. Do not recalibrate before the layer blur is (item 9): the glow is a real defect the gate catches.
6. **Backend choice (8).** `--backend auto` picks the browser only when it has strictly fewer losses for the scene
   (src/render/backend.ts); docs/fidelity.json now says box text on the browser backend is `no` (measured: lottie-web
   drew no box text on the UI Card, and no text at all for a substituted face, test/backends/missing-font.test.ts todo).
7. **Rounded clipping root (10.2, 10.8).** A clipping top-level frame with radii or smoothing gets a `▨ <frame> corners`
   matte that the planner makes the shared track matte of every main-comp layer it clips (FRAME_CORNERS_MATTE); a layer
   that already has a matte is reported (FRAME_CORNERS_UNCLIPPED). The golden `overflow-rounded-clip` covers the nested
   case of 12.2.
8. **Contracts (3.2, 3.5).** New optional fields: `Origin.figma.geometryBaked`, `strokeWeight`, `name`, `cornerClip`;
   `SourceInfo.renderBounds`; `FigmaScene.svgs` and the `AebSvg` dump op; `FigmaSceneNode` (FigmaScene.nodes is no
   longer @figma/rest-api-spec's DocumentNode, which requires `scrollBehavior` and type DOCUMENT); `FigmaImageHash`
   (pattern); `AebMotionTrack`, `FigmaMotionKeyframe` and friends; `FigmaMotionMap`, `MotionTarget`;
   `CompareResult.geometry`. 3.5: AABB_UNCHECKED now also covers rotated point text (the node width behind Figma's
   rotated box is not kept); point text is checked by its pivot and top edge; comps without a Figma box are anchored
   through their single holder precomp layer.
9. **Calibration P10.** Three readings of the same 6:56 glow disagree: sigma about 5 px (preview half, multiplier about
   1.25), 5.5 to 5.9 px (round 1 review, erf fit at 1x and 2x, about 1.5 to 1.6), 6.3 to 6.6 px (AE half, 1.75). Measure
   effects.blurMultiplier with a dedicated fixture (several radii on a flat background, fitted at 2x, one method) before
   changing calibration.json. AE's Gaussian Blur fits sigma = 0.2625 x blurriness on 26.5; the background-blur plate
   margin uses that factor.
10. **Phase scope (13, 12.3).** Not done in Phase 1, please move or schedule: the nine 12.3 prior-art fixtures (each
    needs a REST twin, an MCP dump and a PNG captured from Figma, which spends the user's MCP and REST budget);
    `test/backends/group-opacity/` (the p05 geometry is a CanvasKit probe in src/lottie/probes.ts and a fake-AE golden,
    but the two-backend preview contract needs a working browser text path first); `--outline-missing`,
    `--tint-substituted`, `--hard-wrap`, `aeb build ae --single-file` (all report FLAG_NOT_SUPPORTED or NOT_IMPLEMENTED);
    the research fixture's REST twin (one Tier 1 call with the user's token, not spent by this round); the point-text
    justification from auto layout (needs `primaryAxisAlignItems` and `counterAxisAlignItems` in the dump, a new capture);
    the fontkit-versus-Figma ink cross-check of 10.13 (aeAscent and absoluteRenderBounds width).
11. **Exit criteria (13).** "Every layer within 0.5 px" is now checked for 60 of 64 UI Card layers (4 unchecked: two
    instance holders with null Figma boxes, the avatar image, the rotated badge's point text). "No substituted fonts"
    holds on this Mac only because Inter 4.1 sits in ~/Library/Fonts (installed at 13:31 by another session or the
    user); the live AE FONT_SUBSTITUTED path has not been exercised (the fake AE exercises it on every run). "AE
    evidence frames within threshold of the preview" fails on the window gate (item 5) and on two 1x text layers. The
    phase status stays partial.
12. **Manifest (6.1).** `AEB_MANIFEST.options` still lacks `finalAlert`, and manifest.json points `probeResults` at
    probes/results/26.5-mac, which holds only ingest-report.json while the suite lives in probes/ae-26.5-macos.

## For the render owner

- lottie-web draws no text for a substituted face (point or box): test/backends/missing-font.test.ts marks the browser
  case todo. The glass chip's partly transparent interior pixels in AE frames (alpha 250 to 254, about 1,450 px) are not
  caused by the plate size; their cause is open.
