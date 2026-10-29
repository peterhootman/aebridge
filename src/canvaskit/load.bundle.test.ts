// The loader must also work from dist/aeb.cjs, where esbuild has turned import.meta into an empty object and
// the vendor folder sits beside the bundle. This bundles src/canvaskit/index.ts the way scripts/build-dist.mjs
// does, places it under <tmp>/dist with a symlink to the real vendor folder, and runs it in a child process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const VENDOR = path.join(ROOT, 'dist', 'vendor');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'lottie', 'minimal.json');

async function esbuild(): Promise<null | { build: (opts: Record<string, unknown>) => Promise<unknown> }> {
  try {
    return (await import('esbuild')) as unknown as { build: (opts: Record<string, unknown>) => Promise<unknown> };
  } catch {
    return null;
  }
}

test('the loader finds dist/vendor from a CJS bundle beside it', { skip: !existsSync(path.join(VENDOR, 'canvaskit.wasm')) }, async () => {
  const eb = await esbuild();
  if (!eb) {
    assert.ok(true, 'esbuild not installed; bundle path untested here');
    return;
  }
  const tmp = mkdtempSync(path.join(tmpdir(), 'aeb-canvaskit-'));
  try {
    const dist = path.join(tmp, 'dist');
    mkdirSync(dist);
    // a junction on Windows: a directory symlink needs the create-symlink privilege there, a junction does not
    symlinkSync(VENDOR, path.join(dist, 'vendor'), process.platform === 'win32' ? 'junction' : 'dir');
    const outfile = path.join(dist, 'aeb-canvaskit.cjs');
    await eb.build({
      entryPoints: [path.join(ROOT, 'src', 'canvaskit', 'index.ts')],
      outfile,
      bundle: true,
      platform: 'node',
      target: ['node20'],
      format: 'cjs',
      logLevel: 'silent',
    });
    const script = `
      const m = require(${JSON.stringify(outfile)});
      const fs = require('node:fs');
      (async () => {
        const dir = m.findVendorDir();
        const ck = await m.loadCanvasKit();
        const anim = ck.MakeManagedAnimation(fs.readFileSync(${JSON.stringify(FIXTURE)}, 'utf8'), {});
        const size = m.animationSize(anim);
        const s = m.createRasterSurface(ck, size.width, size.height);
        m.renderAnimationFrame(ck, s, anim, 0);
        const png = s.toPng();
        process.stdout.write(JSON.stringify({ dir, same: (await m.loadCanvasKit()) === ck, size, magic: Array.from(png.subarray(0, 4)), sweep: typeof ck.Shader.MakeSweepGradient }));
        s.dispose(); anim.delete();
      })().catch((e) => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });
    `;
    const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', cwd: tmp, env: { ...process.env, AEB_VENDOR_DIR: '' } });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout) as { dir: string; same: boolean; size: { width: number; height: number }; magic: number[]; sweep: string };
    // Node resolves the bundle's real path before setting __dirname, so compare against the realpath of the tmp dir.
    assert.equal(out.dir, path.join(realpathSync(dist), 'vendor'), 'vendor resolved beside the bundle, not from the source tree');
    assert.equal(out.same, true);
    assert.deepEqual(out.size, { width: 400, height: 300 });
    assert.deepEqual(out.magic, [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(out.sweep, 'function');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
