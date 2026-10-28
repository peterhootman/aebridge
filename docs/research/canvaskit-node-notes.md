# CanvasKit (Skottie) in Node: verified recipe (2026-10-28, Node 25.9, canvaskit-wasm 0.42.0 full build)

Vendored files: `dist/vendor/canvaskit.js` + `dist/vendor/canvaskit.wasm` (BSD-3, license file beside them).

```js
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const CanvasKitInit = require(vendorDir + '/canvaskit.js');
const CK = await CanvasKitInit({ locateFile: (f) => vendorDir + '/' + f });   // about 300 ms

const anim = CK.MakeManagedAnimation(lottieJsonText, assets /* { name: Uint8Array } for fonts and images */);
const [w, h] = anim.size();          // Float32Array(2), NOT {w, h}
anim.fps(); anim.duration();          // seconds

// CK.MakeSurface(w, h) returns null in Node (it needs a DOM canvas). Use a raster-direct surface:
const info = { width: w, height: h, colorType: CK.ColorType.RGBA_8888, alphaType: CK.AlphaType.Unpremul, colorSpace: CK.ColorSpace.SRGB };
const pixels = CK.Malloc(Uint8Array, w * h * 4);
const surface = CK.MakeRasterDirectSurface(info, pixels, w * 4);
const canvas = surface.getCanvas();
for (const frame of frames) {
  canvas.clear(CK.TRANSPARENT);
  anim.seekFrame(frame);
  anim.render(canvas, CK.LTRBRect(0, 0, w, h));
  surface.flush();
  const img = surface.makeImageSnapshot();
  const png = img.encodeToBytes(CK.ImageFormat.PNG, 100);   // Uint8Array
  img.delete();
}
// pixels.toTypedArray() exposes the raw RGBA buffer for pixel diffs without decoding the PNG.
```

Measured: the research's minimal Lottie (shape, text, image, precomp, two animated properties, 400x300, 30 fps) renders three frames in well under a second after load. `CK.Shader.MakeSweepGradient` exists (for the local angular-gradient rasterizer). Text renders only when the font bytes are supplied in the assets map or the file carries `chars[]` glyphs.
