// The exporter's times come from $.hiresTimer, which does not step back. handoff/motion-example-20 read walkMs -554 from differences of
// new Date().getTime(). The fake models $.hiresTimer as documented (it resets on read); that it never steps back on 26.5 is not measured.
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { buildAe } from '../../src/build/index.ts';
import type { AeirProject, ExportDoc } from '../../src/ir/index.ts';
import { findEntry, readSavedChannels } from './index.ts';
import { FakeAe } from './host.ts';
import { goldenTmp, REPO } from './test-helpers.ts';
import { realToVirtual } from './vfs.ts';

const tmp = goldenTmp('fake-ae-clock-');
after(() => rmSync(tmp, { recursive: true, force: true }));

// every read of the wall clock lands a second before the one before it
const CLOCK_STEPS_BACK = `(function () { var real = Date.prototype.getTime, n = 0; Date.prototype.getTime = function () { n++; return real.call(this) - n * 1000; }; })();\n`;

function exportWith(prelude: string): ExportDoc {
  const doc = JSON.parse(readFileSync(path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
  const dir = buildAe(doc, { out: path.join(tmp, `b-${prelude.length}`), stateDir: path.join(tmp, '.aeb'), buildId: '01JBEXPORTCLOCK00000000000', aeTarget: '26.5' }).dir;
  const v = realToVirtual(dir);
  const fake = new FakeAe({ appVersion: '26.5' });
  fake._currentFolder = v;
  fake._bundleRoot = v;
  fake.run({ file: `${v}/${path.basename(findEntry(dir))}`, label: 'build' });
  fake.run({ file: `${v}/aeb-export.jsx`, label: 'export', prelude });
  return JSON.parse(readSavedChannels(fake)['export'] as string) as ExportDoc;
}

test('a wall clock that steps back leaves every time at or above 0', () => {
  const t = exportWith(CLOCK_STEPS_BACK).timing;
  assert.ok(t, 'timing is written');
  assert.ok(t.walkMs > 0, `read ${t.walkMs}`);
  assert.ok(t.stringifyMs > 0, `serialize ${t.stringifyMs}`);
  assert.ok((t.slowLayer?.ms ?? 0) > 0, `slowest ${t.slowLayer?.ms}`);
});

test('startedAt stays the wall clock: aeb ae run splits the launch at it', () => {
  const t = exportWith('').timing;
  assert.ok(t);
  assert.ok(t.startedAt > 1e12, `startedAt ${t.startedAt}`);
});
