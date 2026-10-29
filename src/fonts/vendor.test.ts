// The vendored fonts are exactly the files fonts/vendor/SOURCES.md lists (sha256), each a real sfnt with its
// license beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sniffFormat } from './sfnt.ts';
import { vendorFontDir } from './vendor.ts';

const VENDOR = vendorFontDir() as string;

test('every vendored file matches its SOURCES.md sha256, and nothing is unlisted', () => {
  const md = readFileSync(path.join(VENDOR, 'SOURCES.md'), 'utf8');
  const listed = new Map<string, string>();
  for (const m of md.matchAll(/^\| `([^`]+)` \| `([0-9a-f]{64})` \|$/gm)) listed.set(m[1] as string, m[2] as string);
  assert.ok(listed.size >= 34, `rows: ${listed.size}`);
  const onDisk: string[] = [];
  for (const fam of ['inter', 'roboto']) for (const n of readdirSync(path.join(VENDOR, fam)).sort()) onDisk.push(`${fam}/${n}`);
  assert.deepEqual([...listed.keys()].sort(), onDisk.sort());
  for (const [rel, sha] of listed) {
    const bytes = readFileSync(path.join(VENDOR, rel));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, rel);
    if (rel.endsWith('.ttf')) assert.equal(sniffFormat(bytes.subarray(0, 4)), 'ttf', `${rel} has the TrueType magic number`);
    else assert.match(bytes.toString('utf8'), /SIL OPEN FONT LICENSE Version 1\.1/, rel);
  }
});
