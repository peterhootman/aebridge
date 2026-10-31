# Phase 2 requests: lottie-render

For the wiring step. Everything here was applied to a scratch copy of the repo (`src/cli/*.test.ts`, `test/figma/preview-integration.test.ts`, `test/backends/*`, `src/render/*`, `src/lottie/*`: 265 pass, 0 fail, on this Mac, with Node 25.9, Inter 3.19, @napi-rs/canvas, puppeteer-core and Chrome). None of it is applied in this tree, since `src/cli/` and `test/figma/` are outside my paths.

## 1. `src/cli/render.ts`: apply this patch

What it does:

- `compareRectsWith` follows the frame into nested comps through time remap, start time and stretch (`nestedFrame`). It passed the parent's frame down, so a remapped Spinner's leaves were read at the wrong nested frame.
- A layer outside its in and out points at the frame has no rect (`activeAt`).
- Text is read at the frame (`textAtFrame`): fills and size from the keyed document in force, a fill animator's colour, and the rect grown by what an active animator can move the glyphs. Without it a text the animator moved out of its box reads `no ink in either image` (`pass: null`). Measured on `test/backends/text-animator`, frames 0, 8, 15, 22, 30, native frames against the browser: unpatched, the Title at frame 30 is unmeasured and the window gate reads 11; patched, both texts are judged on every frame, all pass, window 0.
- Motion blur on a moving layer, or under a keyed parent, is `gate: false` with `gateNote` (`leafAtFrame`). COMPARE_UNCHECKED lists it.
- `usesSubstituted` reads every keyed document.
- `--gif` plays at comp speed (`compFps`). `--gif` or `--mp4` without `--sheet`, `--every` or `--frames` samples 10 fps of comp time, the rate section 8 names.

`textFills` and `textEm` are no longer called by `compareRectsWith` after this; they can go if nothing else needs them.

```diff
--- a/src/cli/render.ts
+++ b/src/cli/render.ts
@@ -13,6 +13,7 @@
 import { assetBytes, assetRootFor, frameList, readIr, rectFlag } from './files.ts';
 import { CLI_CODES, CliError, item } from './report.ts';
 import { display } from './paths.ts';
+import { activeAt, growRect, leafAtFrame, nestedFrame, textAtFrame } from '../render/motion-rects.ts';
 
 type RenderModule = typeof import('../render/index.ts');
 type LottieDoc = import('../render/index.ts').LottieDoc;
@@ -315,7 +316,7 @@
   /** The ignoreMask sources: substituted text, BACKEND_CANNOT_SHOW layers (owned pixels only), --ignore. */
   masked: { rect: Rect; code: string; layer?: string; holes?: Rect[] }[];
   /** Every drawn leaf layer, nested ones mapped into the main comp, for the geometric check (text scored apart, against its fills). */
-  leaves: { id: string; rect: Rect; text: boolean; gate?: boolean; fills?: [number, number, number][]; fontDelta?: number; justify?: number; em?: number }[];
+  leaves: { id: string; rect: Rect; text: boolean; gate?: boolean; gateNote?: string; fills?: [number, number, number][]; fontDelta?: number; justify?: number; em?: number }[];
 }
 
 /**
@@ -344,17 +345,20 @@
   const deferred: { id: string; of: string; rect: Rect; holes: Rect[] }[] = [];
   const seeThroughIds = new Set<string>();
   if (comp) {
-    const visit = (compId: string, outer: (p: Vec2) => Vec2, depth: number): void => {
+    const visit = (compId: string, outer: (p: Vec2) => Vec2, depth: number, frame: number): void => {
       const c = doc.comps.find((x) => x.id === compId);
       if (!c || depth > 16) return;
+      const fps = c.fps > 0 ? c.fps : 30;
       // leaves drawn so far in this comp's subtree are above every later layer of the comp (index 1 is the top)
       const leafStart = leaves.length;
       for (const layer of c.layers) {
-        if (!layer.ae.enabled) continue;
+        if (!layer.ae.enabled || !activeAt(layer, frame)) continue;
         if (layer.role === 'matte' || layer.role === 'reference' || layer.ae.guide) continue;
+        const text = layer.kind === 'text' ? textAtFrame(layer, frame, fps, c.layers) : null;
+        const blur = leafAtFrame(layer, frame, c.layers);
         let rect: Rect;
         try {
-          const r = shared.bounds(doc, c.id, layer.id, { space: 'comp', effects: true, at });
+          const r = shared.bounds(doc, c.id, layer.id, { space: 'comp', effects: true, at: frame });
           if (depth === 0) rect = r;
           else {
             const corners: Vec2[] = ([[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]] as Vec2[]).map((q) => outer(q));
@@ -365,9 +369,10 @@
         } catch {
           rect = { x: NaN, y: NaN, width: 0, height: 0 };
         }
+        if (text) rect = growRect(rect, text.growX, text.growY);
         const ok = finite(rect);
         const flag = cannot.get(layer.id);
-        const ungated = flag !== undefined && flag.level !== 'loss';
+        const ungated = (flag !== undefined && flag.level !== 'loss') || !blur.gate;
         if (ok && depth === 0) layers.push({ id: layer.id, rect, ...(ungated ? { gate: false } : {}) });
         // a substituted face sets other glyphs than the reference's, past the line box too (overshoot, a wider fallback):
         // the mask is the text's rect grown by 2 px, the margin D1 measures text in
@@ -394,24 +399,24 @@
         if (layer.kind === 'precomp') {
           let own: Mat;
           try {
-            own = matOf(shared.layerMatrix(layer, at, c.fps > 0 ? c.fps : 30));
+            own = matOf(shared.layerMatrix(layer, frame, fps));
           } catch {
             continue;
           }
-          visit(layer.comp, (q) => outer(shared.toComp(doc, c.id, layer.id, applyMat(own, q), at)), depth + 1);
+          visit(layer.comp, (q) => outer(shared.toComp(doc, c.id, layer.id, applyMat(own, q), frame)), depth + 1, nestedFrame(layer, frame, fps));
           continue;
         }
         if (ok && layer.kind !== 'adjustment' && layer.kind !== 'null') {
-          const fills = layer.kind === 'text' ? textFills(layer) : [];
+          const fills = text?.fills ?? [];
           const font = layer.kind === 'text' ? fontPrediction(layer) : null;
-          const em = layer.kind === 'text' ? textEm(layer) : null;
-          leaves.push({ id: layer.id, rect, text: layer.kind === 'text', ...(ungated ? { gate: false } : {}), ...(fills.length ? { fills } : {}), ...(font ?? {}), ...(em ? { em } : {}) });
+          const em = text?.em ?? null;
+          leaves.push({ id: layer.id, rect, text: layer.kind === 'text', ...(ungated ? { gate: false } : {}), ...(blur.note ? { gateNote: blur.note } : {}), ...(fills.length ? { fills } : {}), ...(font ?? {}), ...(em ? { em } : {}) });
           // a text leaf is see-through between its glyphs (the backdrop shows there; D1 scores only glyph pixels as text)
           if (layer.kind === 'text' || seeThrough(layer)) seeThroughIds.add(layer.id);
         }
       }
     };
-    visit(comp.id, (q) => q, 0);
+    visit(comp.id, (q) => q, 0, at);
     for (const d of deferred) {
       const region = rectOf.get(d.of) ?? d.rect;
       const holes = d.holes.filter((h) => h.x < region.x + region.width && h.x + h.width > region.x && h.y < region.y + region.height && h.y + h.height > region.y);
@@ -522,8 +527,8 @@
 function usesSubstituted(layer: AeirProject['comps'][number]['layers'][number], substituted: ReadonlySet<string>): boolean {
   if (layer.kind !== 'text') return false;
   const a = layer.doc as { k?: { font?: string; runs?: { font?: string }[] }; keys?: { v?: { font?: string; runs?: { font?: string }[] } }[] };
-  const td = a.k ?? a.keys?.[0]?.v;
-  const ids = td ? [td.font, ...(td.runs ?? []).map((run) => run.font)] : [];
+  const docs = a.k ? [a.k] : (a.keys ?? []).map((k) => k.v);
+  const ids = docs.flatMap((td) => (td ? [td.font, ...(td.runs ?? []).map((run) => run.font)] : []));
   return ids.some((id) => typeof id === 'string' && substituted.has(id));
 }
 
@@ -605,7 +610,8 @@
     const n = Number(everyArg);
     if (!Number.isInteger(n) || n < 1) throw new CliError(CLI_CODES.usage, `--every expects a positive integer, got ${JSON.stringify(everyArg)}`);
     frames = r.sampleFrames(lottie, { every: n });
-  } else frames = flag(ctx, 'sheet') || flag(ctx, 'gif') || flag(ctx, 'mp4') ? r.sampleFrames(lottie, { count: 16 }) : [0];
+  } else if (flag(ctx, 'sheet')) frames = r.sampleFrames(lottie, { count: 16 });
+  else frames = flag(ctx, 'gif') || flag(ctx, 'mp4') ? r.sampleFrames(lottie, { fps: 10 }) : [0];
   if (compareArg !== undefined && !frames.includes(compareFrameOf(cmp, lottie))) frames = [compareFrameOf(cmp, lottie), ...frames];
   const total = Math.max(1, Math.round(lottie.op - lottie.ip));
   const outside = frames.filter((f) => f >= total);
@@ -663,7 +669,7 @@
   }
   if (flag(ctx, 'gif')) {
     const f = path.join(outDir, 'motion.gif');
-    writeFileSync(f, r.gif(rendered));
+    writeFileSync(f, r.gif(rendered, { compFps: lottie.fr }));
     written.push(f);
   }
   if (flag(ctx, 'mp4')) {
```

## 2. Tests outside my paths that the promotion and the tracking fix change

All three are real behaviour changes, not noise. Until they are applied these tests fail in this tree, on any machine with @napi-rs/canvas installed (1 and 3) or with Inter 3.19 (2 and 3).

1. `src/cli/phase1.test.ts:105` asserts `auto` is `canvaskit`. Skottie-native promotion (decisions row Default renderer) makes it `skottie-native` when installed:
   ```ts
   assert.match(payload.manifest.backend, /^(canvaskit|skottie-native)$/, 'auto is Skottie: the native build when the optional package is installed');
   ```
2. `test/figma/preview-integration.test.ts:153`: `assert.deepEqual(widthOnly, ['fig:6:10'], ...)` becomes `[]`. The badge "NEW" failed because Skottie in CanvasKit 0.42 ignores a text document's `tr`, so its tracked word was set about 1.5 px narrow. That comment at line 82 and `heldByBadge` describe a defect that is now fixed (`src/render/backends/canvaskit.ts`); `heldByBadge` can stay, it returns `[]`.
3. `test/figma/preview-integration.test.ts`, Motion, the `run(['render', 'motion.aeir.json', ...])` call: add `'--backend', 'canvaskit'`, so the pinned readings stay on the engine they were pinned on. On native the body text shift reads `[1.175, 0.025]` where the pin says `[1.175, 0]`: raster, a different Skia build.

## 3. Things owned elsewhere

- `src/shared/bounds.ts`, `sampleTrack` (no owner in the partition). Three gaps against the projection, none of which the exit needs: it ignores `ae.interpOut === 'HOLD'` on a key without `hold` (the projection holds, `sampleTrack` interpolates); `handlesOf` takes the ae block only when both handles are absent, and with `kind` from the value's type, so a spatial or COLOR ae-only key reads the wrong scale; and spatial tangents are ignored, so a curved Position reads the chord, not the curve. The shape and layer rects inherit the last one at mid-segment. The spatial ease test therefore computes its own arc-length reference.
- `calibration.json` note on `effects.aeBlurSigmaFactor@default` says "no code reads it". `src/lottie/project.ts` now reads the 26.5-mac value (see 4). Its stale wording is not mine to edit.
- `--tint-substituted` stays `FLAG_NOT_SUPPORTED` (section 8 says Phase 2, the task for this module did not name it, and it is a CLI flag).

## 4. Deviations to fold into the spec

Section 8:

- **Projection `ip` and `op`.** The projection now writes `ip: 0`, `op: durationFrames`, as section 8 already claims. It used `workArea`, which moved frame numbers off comp frames on a narrow work area, and which `comp.duration()` can leave stale.
- **Blurriness law.** Layer blur is projected at `blurriness x 0.2805 / 0.3`, so Skottie and lottie-web land on AE's sigma: the option section 13 calls a projection in the engines' own law. Drop Shadow took the other option, `partial` cells, because its softness law is not one factor.
- **Probe order.** Text animators, `tp` and effects 20 to 35 are measured on Skottie now, so they no longer move a scene to the browser; only a strictly lower loss count does. On this table that means expressions and mask expansion.
- **`docs/fidelity.json` v2.** skottie-native and browser columns are measured, by `test/backends/probes.test.ts`. The R1 remainder is settled: the first listed path is the Merge Paths base on Skottie (Subtract keeps the first minus the second); an unknown shape `ty` is skipped and the group draws; unknown layer and root keys are ignored.

Findings worth a line in section 8 or 17:

- Skottie reads element [0] of a per-dimension handle array for every dimension, on both builds. `aeToHandles` returns per-dimension arrays, so before this change every `ae`-derived Scale read the first dimension's ease, and a zero-delta first dimension read garbage. The projection writes one scalar pair from the moving dimensions, and samples to per-frame linear keys when they really differ.
- lottie-web crashes on a keyed property with one key, silently: `renderFrame` catches it and the whole animation draws blank. P2-5 can produce one-key tracks. The projection writes them static.
- lottie-web reads NaN from a pair with `o.x` an array and `i.x` a scalar. The writer used to emit exactly that when one side had a handle and the other took the default.
- lottie-web sizes its effect filter to the layer's own box, so a drop shadow past the shape never drew. The table said `yes (verified)` from reading the source; the probe said no. The pages now widen the filter region.
- `keyTime` in a Lottie key is comp time, also with a non-zero `st`, on all three engines (measured). The IR's composition-frame `t` needs no shift.
- Handles and tangents are written at 6 decimals. Section 13's 1e-3 cannot hold at Bodymovin's 3: rounding moves a value by up to 0.05 percent of its delta.

## 5. For the live stage

Nothing here ran on After Effects. Every text animator cell is backend against backend, and the notes say so. Beyond p16 f, these need a look on 26.5:

- Tracking on a partial range: Skottie keeps +30 px past a range of tracking 20, lottie-web +20. Which one AE does is unknown, and it decides whether `text-range-tracking` is `partial` on one column or both.
- Opacity at partial selection strength: Skottie mixes linearly (alpha 191), lottie-web does not (159). AE is expected to be linear; unmeasured.
- Round and Smooth selector shapes: the engines differ by up to 2 px at an amplitude of 32.
- Tracking Amount's unit. P2-25 says px added, and all three engines read it as px, which is why the section 7 example's `200` spreads the title so far. Bodymovin exports the raw value, which suggests AE agrees; unmeasured.
- Line Spacing: no backend draws an `ls` animator (measured), so the preview cannot check it at all.
- `verify --against ae` needs `aeb build ae --frames list` (wire) to have frames beyond the two a motion build saves.
