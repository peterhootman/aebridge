#!/usr/bin/env node
// Bundles src/cli/index.ts into dist/aeb.cjs (one CommonJS file, Node >= 20 at runtime) so a clone works
// without `npm install`. Optional native or browser packages are marked external and probed at runtime.
// Also writes dist/THIRD_PARTY_LICENSES.txt from the bundled packages' license files and copies the
// built runtime (runtime/dist/*.jsx) to dist/runtime/.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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
console.log('build-dist: wrote dist/aeb.cjs');
