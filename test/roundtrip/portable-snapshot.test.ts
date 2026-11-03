// P3-3 and 6.1: the bundle's snapshot.json goes to the animator's machine, so it names nothing of the builder's disk. Written through the same step as the BuildDoc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { exampleIr } from './helpers.ts';

test('the bundle\'s snapshot holds no absolute builder path, and the one in .aeb keeps what a build on this machine needs', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-portable-'));
  try {
    const doc = exampleIr();
    const home = '/Users/someone/Library/Fonts/Inter-Bold.otf';
    const font = doc.fonts[0] as NonNullable<(typeof doc.fonts)[number]>;
    font.resolved = { file: home, faceIndex: 0, psName: 'Inter-Bold', stage: 'ps', candidates: ['Inter-Bold'], metrics: { upm: 2048, asc: 1, desc: 1, lineGap: 0, capHeight: 1, xHeight: 1 } } as NonNullable<typeof font.resolved>;
    doc.meta.source = { kind: 'motion', script: '/Users/someone/work/intro.ts', base: 'x', from: doc.meta.source };
    const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBP0RTAB1E00000000000000', aeTarget: '26.5' });
    const carried = readFileSync(path.join(res.dir, 'snapshot.json'), 'utf8');
    assert.ok(!carried.includes('/Users/someone'), 'no path of the builder\'s in the bundle');
    assert.ok(!carried.includes(tmp), 'nor of the folder it ran in');
    assert.ok(carried.includes('Inter-Bold.otf'), 'the base name stays');
    assert.ok(readFileSync(res.snapshot, 'utf8').includes(home), 'the copy that stays on this machine is the document as it was');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
