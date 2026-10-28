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

// Floors (ARCHITECTURE section 14): the committed bundle targets Node 20; the development path runs the
// TypeScript sources through type stripping and needs 22.12. The browser backend and .ts motion scripts
// check their own floors when used.
const [major, minor] = process.versions.node.split('.').map(Number);
const useDist = existsSync(dist) && !process.env.AEB_DEV;
if (useDist ? major < 20 : (major < 22 || (major === 22 && minor < 12))) {
  const need = useDist ? '20' : '22.12 (development path; set no AEB_DEV and use dist/aeb.cjs on Node 20)';
  process.stderr.write(`aeb needs Node ${need} or newer; this is ${process.versions.node}\n`);
  process.exit(2);
}

async function main() {
  if (useDist) {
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
