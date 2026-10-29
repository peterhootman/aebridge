// The MCP dump state machine on a temporary directory, with hand-made replies (the extractor itself is run
// against the mock Plugin API in test/figma/extract-plugin.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { McpError, bannerLine, coverage, nextStep, readDump, recordReply, validateDump, DEFAULT_ARGS, EXTRACTOR_ID } from './mcp.ts';

const HASH = '0badc0de';
const base = { aebDump: 1, extractor: EXTRACTOR_ID, fileKey: 'KEY', planHash: HASH, warnings: [] as string[] };

function plan(over: Record<string, unknown> = {}) {
  return {
    ...base,
    op: 'plan',
    fileName: 'File',
    documentColorProfile: 'SRGB',
    transformSpace: 'absolute',
    roots: [
      { id: '1:1', name: 'Home', type: 'FRAME', topLevel: [top('1:2'), top('1:3')] },
      { id: '5:1', name: 'Empty', type: 'FRAME', topLevel: [] },
    ],
    imageHashes: ['img1'],
    args: { maxChars: 500000, imageMaxBytes: 2000000, rasterIds: [], rasterScale: 2, includeHidden: true, measureText: true },
    ...over,
  };
}

function top(id: string) {
  return { id, name: id, type: 'FRAME', nodeCount: 1, textCount: 0, imageHashes: [], estChars: 1000 };
}

function node(id: string, parentId: string | null, extra: Record<string, unknown> = {}) {
  return {
    id, name: id, type: 'RECTANGLE', visible: true, locked: false, parentId, childIds: [],
    absoluteTransform: [[1, 0, 0], [0, 1, 0]], relativeTransform: [[1, 0, 0], [0, 1, 0]], size: [10, 10],
    absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 }, opacity: 1, blendMode: 'PASS_THROUGH', isMask: false, ...extra,
  };
}

function nodes(ids: string[], list = ids.map((id) => node(id, '1:1')), over: Record<string, unknown> = {}) {
  return { ...base, op: 'nodes', ids, nodes: list, chars: 100, ...over };
}

function split(ids: string[], parts: string[][]) {
  return { ...base, op: 'nodes', ids, split: parts, chars: 600000 };
}

function image(hash: string, over: Record<string, unknown> = {}) {
  return { ...base, op: 'image', hash, mime: 'image/png', bytes: 8, base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]).toString('base64'), ...over };
}

function dumpDir(): string {
  return path.join(mkdtempSync(path.join(tmpdir(), 'aeb-mcp-')), 'figma', 'KEY', 'mcp', '20261028T000000');
}

const isCode = (code: string) => (e: unknown) => e instanceof McpError && e.code === code;

test('the hand-made fixtures are valid dump replies', () => {
  for (const r of [plan(), nodes(['1:2']), split(['1:3'], [['1:4']]), image('img1')]) assert.deepEqual(validateDump(r), []);
  assert.ok(validateDump({ ...nodes(['1:2']), extra: 1 }).some((p) => p.includes('unexpected property "extra"')));
});

test('without plan.json: an error, or the plan step when the plan banner fields are given', () => {
  const dir = dumpDir();
  assert.throws(() => nextStep(dir), isCode('MCP_DUMP_INCOMPLETE'));
  const step = nextStep(dir, { plan: { fileKey: 'KEY', roots: ['1:1', '5:1'], rasterIds: ['1:2'] } });
  if (step.op !== 'plan') throw new Error('expected the plan step');
  assert.equal(step.save, path.join(dir, 'plan.json'));
  assert.equal(step.text.split('\n')[0], bannerLine(step.args));
  assert.deepEqual(step.args, { ...DEFAULT_ARGS, op: 'plan', fileKey: 'KEY', roots: ['1:1', '5:1'], rasterIds: ['1:2'] });
  assert.ok(step.text.length < 50000);
  assert.equal(step.chars, step.text.length);
});

test('the loop: one nodes op per top-level child, a split, a lost leaf, a childless root, then images, then complete', () => {
  const dir = dumpDir();
  assert.equal(recordReply(dir, JSON.stringify(plan())).kind, 'plan');
  let step = nextStep(dir);
  assert.equal(step.op, 'nodes');
  if (step.op !== 'nodes') return;
  assert.deepEqual(step.ids, ['1:2']);
  assert.deepEqual(step.remaining, { nodes: ['1:2', '1:3', '5:1'], images: ['img1'] });
  assert.equal(step.save, path.join(dir, 'nodes-1.json'));
  assert.deepEqual(step.args.roots, ['1:1', '5:1']);
  assert.equal(step.args.planHash, HASH);
  assert.equal(step.args.op, 'nodes');
  assert.ok(step.text.startsWith('var AEB_ARGS = {"op":"nodes"'));

  // a nodes reply that also references a second image hash in a fill
  const withFill = node('1:2', '1:1', { fills: [{ type: 'IMAGE', imageHash: 'img2', scaleMode: 'FILL' }] });
  assert.equal(recordReply(dir, nodes(['1:2'], [node('1:1', '0:1', { childIds: ['1:2', '1:3'] }), withFill])).saved, path.join(dir, 'nodes-1.json'));
  step = nextStep(dir);
  assert.equal(step.op === 'nodes' && step.ids[0], '1:3');

  // 1:3 is too large: split into two children
  const rec = recordReply(dir, split(['1:3'], [['1:4', '1:5']]));
  assert.equal(rec.kind, 'split');
  assert.equal(rec.items[0]?.code, 'MCP_DUMP_SPLIT');
  assert.equal(rec.items[0]?.level, 'info');
  step = nextStep(dir);
  assert.equal(step.op === 'nodes' && step.ids[0], '5:1', 'the childless root is requested itself, in plan order');
  assert.deepEqual(step.remaining.nodes, ['5:1', '1:4', '1:5']);
  recordReply(dir, nodes(['5:1'], [node('5:1', '0:1')]));
  assert.equal((nextStep(dir) as { ids: string[] }).ids[0], '1:4');
  recordReply(dir, nodes(['1:4'], [node('1:1', '0:1'), node('1:3', '1:1'), node('1:4', '1:3')]));
  // 1:5 alone still exceeds maxChars: split [[1:5]] means lost
  recordReply(dir, split(['1:5'], [['1:5']]));
  step = nextStep(dir);
  assert.equal(step.op, 'image');
  if (step.op !== 'image') return;
  assert.equal(step.hash, 'img1');
  assert.deepEqual(step.remaining, { nodes: [], images: ['img1', 'img2'] });
  assert.equal(step.save, path.join(dir, 'image-img1.json'));
  const imgRec = recordReply(dir, image('img1'));
  assert.equal(imgRec.cachedImage, path.join(dir, '..', '..', 'images', 'img1.png'));
  assert.ok(existsSync(imgRec.cachedImage as string));
  // img2 is already in the shared cache from an earlier dump: not requested again
  writeFileSync(path.join(dir, '..', '..', 'images', 'img2.jpg'), 'x');
  step = nextStep(dir);
  assert.deepEqual(step, { op: 'complete', lost: ['1:5'], remaining: { nodes: [], images: [] } });
  // without the cache it would be needed
  assert.deepEqual(coverage(readDump(dir), null).images, ['img2']);
  assert.equal(nextStep(dir, { imageCacheDir: null }).op, 'image');
});

test('a multi-id split re-requests each leaf alone', () => {
  const dir = dumpDir();
  recordReply(dir, plan({ roots: [{ id: '1:1', name: 'Home', type: 'FRAME', topLevel: [top('1:2'), top('1:3')] }], imageHashes: [] }));
  // the CLI's explicit --ids form can ask for two at once
  recordReply(dir, split(['1:2', '1:3'], [['1:2'], ['1:6', '1:7']]));
  const cov = coverage(readDump(dir), null);
  assert.deepEqual(cov.pending, ['1:2', '1:6', '1:7']);
  assert.deepEqual(cov.lost, []);
});

test('staleness: another planHash, the stale shape, a second plan and a hand-saved stale file', () => {
  const dir = dumpDir();
  recordReply(dir, plan());
  assert.throws(() => recordReply(dir, nodes(['1:2'], undefined, { planHash: 'ffffffff' })), isCode('MCP_DUMP_STALE'));
  const staleShape = { ...base, op: 'nodes', ids: ['1:2'], split: [], chars: 0, warnings: ['MCP_DUMP_STALE the file changed since the plan (planHash now 12345678): start again from the plan op'] };
  assert.deepEqual(validateDump(staleShape), []);
  assert.throws(() => recordReply(dir, staleShape), isCode('MCP_DUMP_STALE'));
  assert.throws(() => recordReply(dir, image('img1', { extractor: 'aeb-extract 1.9' })), isCode('MCP_DUMP_STALE'));
  assert.throws(() => recordReply(dir, plan({ planHash: '12345678' })), isCode('MCP_DUMP_STALE'));
  // re-recording the same plan is a no-op
  assert.equal(recordReply(dir, plan()).duplicate, true);
  // Claude saved a reply by hand without going through recordReply
  writeFileSync(path.join(dir, 'nodes-1.json'), JSON.stringify(nodes(['1:2'], undefined, { planHash: 'ffffffff' })));
  assert.throws(() => nextStep(dir), (e: unknown) => isCode('MCP_DUMP_STALE')(e) && String((e as Error).message).includes('nodes-1.json'));
});

test('anything that is not a dump reply is MCP_DUMP_UNKNOWN', () => {
  const dir = dumpDir();
  assert.throws(() => recordReply(dir, 'not json'), isCode('MCP_DUMP_UNKNOWN'));
  assert.throws(() => recordReply(dir, { op: 'plan' }), isCode('MCP_DUMP_UNKNOWN'));
  recordReply(dir, plan());
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'image-img1.json'), JSON.stringify(image('other')));
  assert.throws(() => nextStep(dir), isCode('MCP_DUMP_UNKNOWN'));
});

test('a reply for ids already saved replaces that file; an omitted image is reported', () => {
  const dir = dumpDir();
  recordReply(dir, plan());
  const first = recordReply(dir, nodes(['1:2']));
  const again = recordReply(dir, nodes(['1:2'], undefined, { chars: 101 }));
  assert.equal(again.saved, first.saved);
  assert.equal(again.duplicate, false);
  assert.equal(JSON.parse(readFileSync(first.saved, 'utf8')).chars, 101);
  const omitted = recordReply(dir, image('img1', { omitted: 'size', bytes: 3000000, base64: undefined }), { imageCacheDir: null });
  assert.equal(omitted.items[0]?.code, 'MCP_IMAGE_OMITTED');
  assert.equal(omitted.items[0]?.level, 'warn');
  assert.equal(omitted.cachedImage, undefined);
});

test('the banner is ASCII JSON', () => {
  const line = bannerLine({ ...DEFAULT_ARGS, op: 'plan', fileKey: 'Kéy', roots: ['1:2'] });
  assert.ok(/^[\x20-\x7e]+$/.test(line));
  assert.ok(line.includes('K\\u00e9y'));
});

test('an image reply whose hash is a path is refused before anything is written (section 15)', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'aeb-mcp-trav-'));
  const dir = path.join(root, 'a', 'b', 'c', 'd', 'mcp', 'dump');
  recordReply(dir, plan());
  const evil = { ...base, op: 'image', hash: '../../../../../escaped', mime: 'image/png', bytes: 4, base64: 'AAAA' };
  assert.throws(() => recordReply(dir, evil), (e: unknown) => e instanceof McpError && e.code === 'MCP_DUMP_UNKNOWN');
  assert.equal(existsSync(path.join(root, 'escaped.json')), false);
  assert.equal(existsSync(path.join(root, 'a', 'escaped.png')), false);
  const { safeChild } = await import('./safe-path.ts');
  assert.throws(() => safeChild(root, '../x', '.png'), /FIGMA_UNSAFE_NAME|refusing/);
  assert.throws(() => safeChild(root, 'a/b'), /refusing/);
  assert.equal(safeChild(root, 'abc123', '.png'), path.join(root, 'abc123.png'));
});
