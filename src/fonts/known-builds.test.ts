// The table of the builds Figma uses: every row is complete and backed by a committed measurement, the family key folds
// Inter's variable name and nothing else, and only a readable version of another major number counts as a mismatch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { KnownBuild } from './known-builds.ts';
import { buildFix, buildMismatch, KNOWN_BUILDS, knownBuild, parseFontVersion } from './known-builds.ts';
import { normalizeFamily } from './names.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');

test('every row is filled, names a release URL and a committed measurement, and a family has one row', () => {
  assert.ok(KNOWN_BUILDS.length >= 1);
  for (const b of KNOWN_BUILDS) {
    assert.ok(b.family && b.build && b.release && b.measurement, JSON.stringify(b));
    assert.ok(Number.isInteger(b.major) && String(b.build).startsWith(`${b.major}.`), `${b.family}: major ${b.major} is the major of ${b.build}`);
    assert.match(b.releaseUrl, /^https:\/\/github\.com\/.+\/releases\/tag\//);
    assert.ok(existsSync(path.join(ROOT, b.record)), `${b.record} is committed`);
  }
  const keys = KNOWN_BUILDS.map((b) => normalizeFamily(b.family));
  assert.equal(new Set(keys).size, keys.length);
});

test('the Inter row: Figma uses 3.19, measured against 4.x', () => {
  const inter = knownBuild('Inter');
  assert.ok(inter);
  assert.deepEqual([inter.build, inter.major, inter.release, inter.releaseUrl], ['3.19', 3, 'rsms/inter v3.19', 'https://github.com/rsms/inter/releases/tag/v3.19']);
  assert.match(inter.measurement, /21 text nodes.*within 0\.04 px.*1\.65 px/);
  assert.equal(buildFix(inter), "Figma's Inter is 3.19, install it from rsms/inter v3.19 (https://github.com/rsms/inter/releases/tag/v3.19)");
});

test('the family key folds the variable name, not a sibling family', () => {
  assert.equal(knownBuild('Inter Variable')?.family, 'Inter');
  assert.equal(knownBuild('inter')?.family, 'Inter');
  for (const other of ['Inter Tight', 'Inter Display', 'Roboto', '', null, undefined]) assert.equal(knownBuild(other), null, String(other));
});

test('parseFontVersion reads the number of a name ID 5 string', () => {
  assert.deepEqual(parseFontVersion('Version 3.019;git-0a5106e0b'), { major: 3, text: '3.019' });
  assert.deepEqual(parseFontVersion('Version 4.001;git-9221beed3'), { major: 4, text: '4.001' });
  assert.deepEqual(parseFontVersion('1.0'), { major: 1, text: '1.0' });
  for (const none of ['Version', '', null, undefined]) assert.equal(parseFontVersion(none), null);
});

test('a mismatch is another major version of a known family, never a guess', () => {
  const m = buildMismatch('Inter', 'Version 4.001;git-9221beed3');
  assert.ok(m);
  assert.deepEqual([m.family, m.build, m.installed], ['Inter', '3.19', '4.001']);
  assert.match(m.fix, /^Figma's Inter is 3\.19, install it from rsms\/inter v3\.19 /);
  assert.equal(buildMismatch('Inter Variable', 'Version 4.001;git-9221beed3')?.installed, '4.001', 'the variable font of the family');
  assert.equal(buildMismatch('Inter', 'Version 3.019;git-0a5106e0b'), null, 'the build Figma uses');
  assert.equal(buildMismatch('Inter', 'Version 3.015'), null, 'any 3.x');
  assert.equal(buildMismatch('Inter', 'Version 2.5')?.installed, '2.5', 'older builds differ too');
  assert.equal(buildMismatch('Inter', null), null, 'no reading, no claim');
  assert.equal(buildMismatch('Inter', 'no digits here'), null);
  assert.equal(buildMismatch('Roboto', 'Version 4.001'), null, 'a family the table does not know');
});

test('table-driven: another family needs a row and no code', () => {
  const row: KnownBuild = { family: 'Roboto', build: '2.138', major: 2, release: 'googlefonts/roboto v2.138', releaseUrl: 'https://github.com/googlefonts/roboto/releases/tag/v2.138', measurement: 'a measurement', record: 'docs/research/x.md' };
  const table = [...KNOWN_BUILDS, row];
  assert.equal(buildMismatch('Roboto', 'Version 3.016', table)?.fix, "Figma's Roboto is 2.138, install it from googlefonts/roboto v2.138 (https://github.com/googlefonts/roboto/releases/tag/v2.138)");
  assert.equal(buildMismatch('Roboto', 'Version 2.138', table), null);
  assert.equal(buildMismatch('Inter', 'Version 4.001', table)?.build, '3.19', 'the other rows stand');
});
