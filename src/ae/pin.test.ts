import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearPin, defaultPinFile, readPin, writePin } from './pin.ts';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'aeb-pin-'));

test('a pin round-trips through its file, with the time it was pinned, and leaves no temporary file behind', () => {
  const home = tmp();
  const file = defaultPinFile(home);
  assert.equal(file, path.join(home, '.aeb', 'ae-pin.json'));
  assert.equal(readPin(file), null, 'no file is no pin');
  const at = new Date('2026-11-07T16:30:00.000Z');
  assert.deepEqual(writePin(file, '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app', at), { app: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app', pinnedAt: '2026-11-07T16:30:00.000Z' });
  assert.deepEqual(readPin(file), { app: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app', pinnedAt: '2026-11-07T16:30:00.000Z' });
  assert.deepEqual(readdirSync(path.dirname(file)), ['ae-pin.json']);
  writePin(file, '/elsewhere/Adobe After Effects 2027.app', at);
  assert.equal((readPin(file) as { app: string }).app, '/elsewhere/Adobe After Effects 2027.app', 'a second pin replaces the first');
});

test('a pin file that holds no app is unparsable, not absent, so a launch refuses it rather than fall back', () => {
  const dir = tmp();
  const file = path.join(dir, 'ae-pin.json');
  for (const text of ['', 'not json', 'null', '[]', '"x"', '{}', '{"app": 3}', '{"app": ""}']) {
    writeFileSync(file, text);
    assert.equal(readPin(file), 'unparsable', JSON.stringify(text));
  }
  writeFileSync(file, '{"app": "/a.app", "pinnedAt": 5}');
  assert.deepEqual(readPin(file), { app: '/a.app' }, 'a stray pinnedAt is dropped, the app kept');
  const asDir = path.join(dir, 'folder');
  mkdirSync(asDir);
  assert.equal(readPin(asDir), 'unreadable', 'a folder at the pin path is there and cannot be read: no pin would be a fall back');
});

test('clearing removes whatever a launch refuses, a folder included, and any failure but an absent path throws', () => {
  const home = tmp();
  const file = defaultPinFile(home);
  mkdirSync(path.join(file, 'inside'), { recursive: true });
  assert.equal(readPin(file), 'unreadable');
  assert.equal(clearPin(file), true);
  assert.equal(existsSync(file), false);
  const blocked = path.join(tmp(), 'a-file');
  writeFileSync(blocked, 'x');
  assert.throws(() => clearPin(path.join(blocked, '.aeb', 'ae-pin.json')), /ENOTDIR/, 'a parent that is a file is no pin to clear, and says so');
});

test('a write that fails leaves no temporary file behind, and throws', () => {
  const file = defaultPinFile(tmp());
  mkdirSync(file, { recursive: true });
  assert.throws(() => writePin(file, '/a.app'));
  assert.deepEqual(readdirSync(path.dirname(file)), ['ae-pin.json']);
});

test('clearing says whether there was a pin, and twice is harmless', () => {
  const file = defaultPinFile(tmp());
  assert.equal(clearPin(file), false);
  writePin(file, '/a.app');
  assert.equal(clearPin(file), true);
  assert.equal(existsSync(file), false);
  assert.equal(clearPin(file), false);
});
