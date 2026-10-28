#!/usr/bin/env node
// aeb: command-line entry. Prefers the committed single-file bundle (dist/aeb.cjs) so a fresh clone
// works without `npm install`; falls back to the TypeScript sources (needs node_modules) for development.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dist = path.join(root, 'dist', 'aeb.cjs');
const argv = process.argv.slice(2);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  process.stderr.write(`aeb needs Node 22.12 or newer; this is ${process.versions.node}\n`);
  process.exit(2);
}

async function main() {
  if (existsSync(dist) && !process.env.AEB_DEV) {
    const require = createRequire(import.meta.url);
    const mod = require(dist);
    const entry = mod.main ?? mod.default?.main;
    return entry(argv);
  }
  // Development path: run src/cli/index.ts through Node's type stripping.
  const src = path.join(root, 'src', 'cli', 'index.ts');
  if (!existsSync(src)) {
    process.stderr.write('aeb: neither dist/aeb.cjs nor src/cli/index.ts exists; run `npm run build`\n');
    process.exit(2);
  }
  if (!process.execArgv.some((a) => a.includes('strip-types')) && major < 23) {
    // Re-exec with type stripping on Node 22.
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(import.meta.url), ...argv], { stdio: 'inherit', env: process.env });
    process.exit(r.status ?? 1);
  }
  const mod = await import(pathToFileURL(src).href);
  return mod.main(argv);
}

main().then(
  (code) => { if (typeof code === 'number') process.exitCode = code; },
  (err) => { process.stderr.write(`aeb: ${err && err.stack ? err.stack : String(err)}\n`); process.exitCode = 1; },
);
