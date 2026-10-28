import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { animationSize, createRasterSurface, findVendorDir, loadCanvasKit, loadedVendorDir, renderAnimationFrame, vendorCandidates, VENDOR_FILES } from './index.ts';
import { decodePng, isPng } from '../ae/png.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'lottie', 'minimal.json');

test('findVendorDir resolves dist/vendor from src/ and both files exist', () => {
  const dir = findVendorDir();
  assert.equal(dir, path.join(ROOT, 'dist', 'vendor'));
  for (const f of VENDOR_FILES) assert.ok(existsSync(path.join(dir, f)), `${f} present`);
  assert.ok(vendorCandidates().includes(dir));
});

test('loadCanvasKit initializes once, caches the instance and exposes the gradient shaders', async () => {
  const a = await loadCanvasKit();
  const b = await loadCanvasKit();
  assert.equal(a, b, 'the same instance on every call');
  assert.equal(loadedVendorDir(), findVendorDir());
  assert.equal(typeof a.MakeManagedAnimation, 'function');
  assert.equal(typeof a.MakeRasterDirectSurface, 'function');
  assert.equal(typeof a.Shader.MakeSweepGradient, 'function', 'the angular-gradient rasterizer needs MakeSweepGradient');
  assert.equal(typeof a.Shader.MakeLinearGradient, 'function');
  assert.equal(typeof a.Shader.MakeRadialGradient, 'function');
});

test('MakeManagedAnimation on minimal.json renders frame 0 to a PNG with the right size and ink', async () => {
  const ck = await loadCanvasKit();
  const json = readFileSync(FIXTURE, 'utf8');
  const anim = ck.MakeManagedAnimation(json, {});
  assert.ok(anim, 'animation parsed');
  try {
    const size = animationSize(anim);
    assert.deepEqual(size, { width: 400, height: 300 });
    assert.equal(anim.fps(), 30);
    assert.ok(Math.abs(anim.duration() - 2) < 1e-6, 'op 60 at 30 fps is 2 s');

    const target = createRasterSurface(ck, size.width, size.height);
    try {
      renderAnimationFrame(ck, target, anim, 0);
      const png = target.toPng();
      assert.ok(png instanceof Uint8Array);
      assert.ok(isPng(png), 'PNG magic');
      const img = decodePng(png);
      assert.equal(img.width, 400);
      assert.equal(img.height, 300);
      assert.equal(img.channels, 4);
      // The precomp's ellipse (fill 0.9, 0.3, 0.2) sits centred on (100, 150) at frame 0: the precomp layer is
      // at (100, 150) with anchor (100, 100) and the ellipse at (100, 100) inside the 200x200 precomp.
      const centre = img.px(100, 150);
      assert.ok(centre[3] === 255, `ellipse centre opaque, got ${JSON.stringify(centre)}`);
      assert.ok(Math.abs((centre[0] as number) - 230) <= 2 && Math.abs((centre[1] as number) - 77) <= 2 && Math.abs((centre[2] as number) - 51) <= 2, `ellipse colour, got ${JSON.stringify(centre)}`);
      // Outside everything the frame is transparent.
      assert.deepEqual(img.px(395, 5), [0, 0, 0, 0]);
      // The raw buffer agrees with the decoded PNG at the same pixel.
      const raw = target.pixels();
      assert.equal(raw.length, 400 * 300 * 4);
      assert.deepEqual([...raw.subarray((150 * 400 + 100) * 4, (150 * 400 + 100) * 4 + 4)], centre);
      // A second frame renders into the same surface after a clear.
      renderAnimationFrame(ck, target, anim, 59);
      const later = decodePng(target.toPng());
      assert.equal(later.width, 400);
      assert.notDeepEqual(later.px(100, 150), centre, 'the precomp moved to x=300 by frame 59');
    } finally {
      target.dispose();
      target.dispose();
    }
  } finally {
    anim.delete();
  }
});
