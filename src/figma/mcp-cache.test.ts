// 9.2 image cache and the safety of the --next save paths: importing a dump in the cache layout
// (.aeb/cache/figma/<key>/mcp/<ts>/) writes each decoded image to .aeb/cache/figma/<key>/images/, so a second dump
// beside the first plans no image op; a fill imageHash that is not a plain hash is never requested and never becomes a
// file name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, run, tempDir } from '../cli/test-util.ts';
import { nextStep } from './mcp.ts';

const UI = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card');

test('a re-dump beside an imported dump plans zero image ops: normalize fills the shared image cache', async () => {
  const dir = tempDir('aeb-mcp-cache-');
  const key = JSON.parse(readFileSync(path.join(UI, 'plan.json'), 'utf8')).fileKey as string;
  const mcpDir = path.join(dir, '.aeb', 'cache', 'figma', key, 'mcp');
  const first = path.join(mcpDir, '20261028T100000');
  cpSync(UI, first, { recursive: true });
  const hashes = readdirSync(first).filter((f) => f.startsWith('image-')).map((f) => f.slice(6, -5));
  assert.ok(hashes.length >= 1);
  // the second dump: the same plan and nodes after an edit, no image replies yet
  const second = path.join(mcpDir, '20261028T110000');
  cpSync(UI, second, { recursive: true });
  for (const f of readdirSync(second)) if (f.startsWith('image-')) rmSync(path.join(second, f));
  const before = nextStep(second);
  assert.equal(before.op, 'image', 'without the cache the image is requested again');
  const imp = await run(['import', 'figma', first, '--source', 'mcp', '-o', 'work/ui.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  for (const h of hashes) assert.ok(readdirSync(path.join(dir, '.aeb', 'cache', 'figma', key, 'images')).some((f) => f.startsWith(`${h}.`)), `${h} cached`);
  const after = nextStep(second);
  assert.equal(after.op, 'complete', JSON.stringify(after.op === 'complete' ? after.remaining : after.remaining));
  assert.deepEqual(after.remaining.images, []);
});

test('a fill imageHash that climbs out of the dump is never requested and never a save path', () => {
  const dir = tempDir('aeb-mcp-unsafe-');
  const dump = path.join(dir, 'dump');
  cpSync(UI, dump, { recursive: true });
  for (const f of readdirSync(dump)) if (f.startsWith('image-')) rmSync(path.join(dump, f));
  const file = path.join(dump, 'nodes-1.json');
  const reply = JSON.parse(readFileSync(file, 'utf8')) as { nodes: { fills?: { type: string; imageHash?: string }[] }[] };
  const target = reply.nodes.find((n) => Array.isArray(n.fills));
  assert.ok(target);
  target.fills = [...(target.fills ?? []), { type: 'IMAGE', imageHash: '../../../escaped' }];
  writeFileSync(file, JSON.stringify(reply));
  const step = nextStep(dump, { imageCacheDir: null });
  assert.deepEqual(step.remaining.unsafe, ['../../../escaped']);
  assert.ok(!step.remaining.images.includes('../../../escaped'));
  if (step.op !== 'complete') assert.equal(path.dirname(step.save), dump, `save path ${step.save} stays in the dump folder`);
  assert.ok(!existsSync(path.join(dir, 'escaped.json')));
});
