// The vendored fonts are exactly the files fonts/vendor/SOURCES.md lists (sha256), each a real sfnt with its
// license beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fontVersion } from './ink.ts';
import { buildMismatch } from './known-builds.ts';
import { fallback } from './match.ts';
import { sniffFormat } from './sfnt.ts';
import { vendorFontDir } from './vendor.ts';

const VENDOR = vendorFontDir() as string;

test('every vendored file matches its SOURCES.md sha256, and nothing is unlisted', () => {
  const md = readFileSync(path.join(VENDOR, 'SOURCES.md'), 'utf8');
  const listed = new Map<string, string>();
  for (const m of md.matchAll(/^\| `([^`]+)` \| `([0-9a-f]{64})` \|$/gm)) listed.set(m[1] as string, m[2] as string);
  assert.ok(listed.size >= 34, `rows: ${listed.size}`);
  const onDisk: string[] = [];
  for (const fam of ['inter', 'inter-variable-4.1', 'roboto']) for (const n of readdirSync(path.join(VENDOR, fam)).sort()) onDisk.push(`${fam}/${n}`);
  assert.deepEqual([...listed.keys()].sort(), onDisk.sort());
  for (const [rel, sha] of listed) {
    const bytes = readFileSync(path.join(VENDOR, rel));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, rel);
    if (rel.endsWith('.ttf')) assert.equal(sniffFormat(bytes.subarray(0, 4)), 'ttf', `${rel} has the TrueType magic number`);
    else if (rel.endsWith('.otf')) assert.equal(sniffFormat(bytes.subarray(0, 4)), 'otf', `${rel} has the OpenType CFF magic number`);
    else assert.match(bytes.toString('utf8'), /SIL OPEN FONT LICENSE Version 1\.1/, rel);
  }
});

test('the static Inter faces are the build Figma uses, and only the fixtures folder holds a 4.x face', () => {
  const statics = readdirSync(path.join(VENDOR, 'inter')).filter((n) => n.endsWith('.otf'));
  assert.equal(statics.length, 18);
  assert.deepEqual(readdirSync(path.join(VENDOR, 'inter')).filter((n) => !n.endsWith('.otf')), ['OFL.txt']);
  for (const n of statics) {
    const file = path.join(VENDOR, 'inter', n);
    assert.equal(buildMismatch('Inter', fontVersion({ file, faceIndex: 0, psName: n.replace(/\.otf$/, '') })), null, n);
  }
  const fixtures = fontVersion({ file: path.join(VENDOR, 'inter-variable-4.1', 'InterVariable.ttf'), faceIndex: 0, psName: 'InterVariable' });
  assert.equal(buildMismatch('Inter Variable', fixtures)?.installed, '4.001');
});

test('the fallback never picks a 4.x fixture, and build-dist ships the 3.19 faces only', () => {
  for (const weight of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
    for (const italic of [false, true]) assert.match(fallback({ family: 'No Such Family', style: 'Regular', weight, italic }).file, /[/\\]inter[/\\]Inter-[A-Za-z]+\.otf$/);
  }
  const script = readFileSync(path.join(import.meta.dirname, '..', '..', 'scripts', 'build-dist.mjs'), 'utf8');
  const listed = /inter: \[([^\]]+)\]/.exec(script)?.[1]?.match(/'[^']+'/g)?.map((s) => s.slice(1, -1)) ?? [];
  assert.equal(listed.length, 7);
  for (const name of listed) assert.ok(existsSync(path.join(VENDOR, 'inter', name)), `${name} is in fonts/vendor/inter`);
  assert.ok(!listed.some((name) => name.endsWith('.ttf')));
});
