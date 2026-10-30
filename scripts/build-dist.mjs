#!/usr/bin/env node
// Bundles src/cli/index.ts into dist/aeb.cjs (one CommonJS file, Node >= 20 at runtime) so a clone works
// without `npm install`. Optional native or browser packages are marked external and probed at runtime.
// Also writes dist/THIRD_PARTY_LICENSES.txt from the bundled packages' license files and copies the
// built runtime (runtime/dist/*.jsx) to dist/runtime/.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const entry = path.join(root, 'src', 'cli', 'index.ts');
if (!existsSync(entry)) {
  console.error('build-dist: src/cli/index.ts does not exist yet; nothing to bundle');
  process.exit(0);
}
mkdirSync(path.join(root, 'dist'), { recursive: true });

const external = [
  ...Object.keys(pkg.optionalDependencies ?? {}),
  // Vendored assets are loaded from disk by path, never bundled.
  'canvaskit-wasm', 'lottie-web',
];

await build({
  entryPoints: [entry],
  outfile: path.join(root, 'dist', 'aeb.cjs'),
  bundle: true,
  platform: 'node',
  target: ['node20'],
  format: 'cjs',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  external,
  define: { 'process.env.AEB_VERSION': JSON.stringify(pkg.version) },
  banner: { js: `/* aebridge ${pkg.version}. Bundled with esbuild; see NOTICE and THIRD_PARTY_LICENSES.txt. */` },
  logLevel: 'info',
});

// Third-party license roll-up for the bundled dependencies.
const parts = [];
for (const name of Object.keys(pkg.dependencies ?? {})) {
  const dir = path.join(root, 'node_modules', ...name.split('/'));
  let text = '';
  for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENSE-MIT', 'LICENCE']) {
    const p = path.join(dir, f);
    if (existsSync(p)) { text = readFileSync(p, 'utf8'); break; }
  }
  let version = '';
  try { version = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version; } catch {}
  parts.push(`==== ${name}@${version} ====\n${text || '(license file not found in package; see npm)'}\n`);
}
writeFileSync(path.join(root, 'dist', 'THIRD_PARTY_LICENSES.txt'), parts.join('\n'));

// Copy the concatenated runtime next to the bundle so a clone has everything.
// lib/ is copied too, so dist/ is self-contained: the bundled CLI finds a complete runtime beside itself
// even outside a clone (src/build/build.ts runtimeCandidates prefers a folder holding every lib file).
const builtRuntime = path.join(root, 'runtime', 'dist');
if (existsSync(builtRuntime)) {
  for (const sub of ['', 'lib']) {
    const from = path.join(builtRuntime, sub);
    if (!existsSync(from)) continue;
    const to = path.join(root, 'dist', 'runtime', sub);
    mkdirSync(to, { recursive: true });
    for (const f of readdirSync(from)) if (f.endsWith('.jsx')) copyFileSync(path.join(from, f), path.join(to, f));
  }
}
// A dist/ copied outside the repo must still import Figma frames: the Plugin-API extractor that aeb figma mcp prints,
// and the vendored fallback faces (the common weights of Inter 3.19, the build Figma uses, and Roboto, OFL) that stand
// in for a missing font. The Inter 4.1 variable fonts under fonts/vendor are test fixtures and stay out of dist.
const extractor = path.join(root, 'src', 'figma', 'extract.plugin.js');
if (existsSync(extractor)) copyFileSync(extractor, path.join(root, 'dist', 'extract.plugin.js'));
const FALLBACK_FACES = {
  inter: ['Inter-Regular.otf', 'Inter-Italic.otf', 'Inter-Medium.otf', 'Inter-SemiBold.otf', 'Inter-Bold.otf', 'Inter-BoldItalic.otf', 'OFL.txt'],
  roboto: ['Roboto-Regular.ttf', 'Roboto-Italic.ttf', 'Roboto-Medium.ttf', 'Roboto-Bold.ttf', 'Roboto-BoldItalic.ttf', 'OFL.txt'],
};
// rebuilt from nothing, so a face dropped from the list does not linger in dist/ (CI asserts byte-identical rebuilds)
rmSync(path.join(root, 'dist', 'fonts', 'vendor'), { recursive: true, force: true });
for (const [family, files] of Object.entries(FALLBACK_FACES)) {
  const from = path.join(root, 'fonts', 'vendor', family);
  if (!existsSync(from)) continue;
  const to = path.join(root, 'dist', 'fonts', 'vendor', family);
  mkdirSync(to, { recursive: true });
  for (const f of files) if (existsSync(path.join(from, f))) copyFileSync(path.join(from, f), path.join(to, f));
}
if (existsSync(path.join(root, 'fonts', 'vendor', 'SOURCES.md'))) copyFileSync(path.join(root, 'fonts', 'vendor', 'SOURCES.md'), path.join(root, 'dist', 'fonts', 'vendor', 'SOURCES.md'));
console.log('build-dist: wrote dist/aeb.cjs');
