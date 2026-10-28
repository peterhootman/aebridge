import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assetExt, bundleName, lintPath, nameFromDir, slug, slugFromSha } from './slug.ts';

const sha = (b: string | Uint8Array): string => createHash('sha256').update(b).digest('hex');

test('slug names footage by content hash, never by id', () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const name = slug('fig:12:34;I5:6', bytes, 'png');
  assert.equal(name, `img_${sha(bytes).slice(0, 16)}.png`);
  assert.ok(!name.includes(':') && !name.includes(';'));
  assert.equal(slug('other-id', bytes, '.PNG'), name, 'the id never changes the name; the extension is normalized');
  assert.equal(slug('preset', 'aeb-ffx-1|fill|...', 'ffx'), `${sha('aeb-ffx-1|fill|...')}.ffx`);
  assert.throws(() => slug('x', bytes, 'p/ng'), /bad extension/);
  assert.throws(() => slug('x', bytes, ''), /bad extension/);
  assert.throws(() => slugFromSha('abc', 'png'), /not a sha256/);
  assert.equal(assetExt('image/jpeg', 'x.png'), 'jpg');
  assert.equal(assetExt(undefined, '/a/b/c.PNG'), 'png');
  assert.equal(assetExt('application/x-unknown', 'noext'), 'bin');
});

test('lintPath rejects the forbidden characters, controls, trailing dot or space, dot segments, absolute paths, device names and long paths', () => {
  assert.deepEqual(lintPath('assets/img_0123456789abcdef.png'), []);
  assert.deepEqual(lintPath('presets/' + 'a'.repeat(64) + '.ffx'), []);
  for (const ch of ['<', '>', ':', '"', '\\', '|', '?', '*', ';']) assert.ok(lintPath(`assets/a${ch}b.png`).length > 0, `char ${ch}`);
  assert.ok(lintPath('assets/a\u0001b.png').length > 0);
  assert.ok(lintPath('assets/a\u007fb.png').length > 0);
  assert.ok(lintPath('assets/name.').length > 0);
  assert.ok(lintPath('assets/name ').length > 0);
  assert.ok(lintPath('../x.png').length > 0);
  assert.ok(lintPath('a/./x.png').length > 0);
  assert.ok(lintPath('/etc/passwd').length > 0);
  assert.ok(lintPath('C:/x.png').length > 0);
  assert.ok(lintPath('a//b').length > 0);
  assert.ok(lintPath('').length > 0);
  assert.ok(lintPath('CON').length > 0);
  assert.ok(lintPath('lib/nul.jsx').length > 0);
  assert.ok(lintPath('a'.repeat(201)).length > 0);
  assert.deepEqual(lintPath('a'.repeat(200)), []);
  // byte length, not character length
  assert.ok(lintPath('\u00e9'.repeat(101)).length > 0);
});

test('the Windows-path fixture is rejected as a path and folds to a safe bundle name', () => {
  const win = 'C:\\Users\\J\u00fcrgen M\u00fcller\\Downloads\\home-01';
  assert.ok(lintPath(win).length > 0);
  const name = bundleName(win);
  assert.deepEqual(lintPath(name), []);
  assert.match(name, /^[A-Za-z0-9._-]+$/);
  assert.equal(nameFromDir(win), 'home');
  assert.equal(nameFromDir('handoff/home-01'), 'home');
  assert.equal(nameFromDir('handoff/home-01/'), 'home');
  assert.equal(nameFromDir('handoff/my build-12'), 'my-build');
  assert.equal(nameFromDir('handoff/plain'), 'plain');
  assert.equal(bundleName('J\u00fcrgen M\u00fcller'), 'Jurgen-Muller');
  assert.equal(bundleName(''), 'aeb');
  assert.equal(bundleName('...'), 'aeb');
  assert.equal(bundleName('CON'), 'CON-aeb');
  assert.equal(bundleName('\u25a0 BG'), 'BG');
  assert.equal(bundleName('x'.repeat(100)).length, 64);
});
