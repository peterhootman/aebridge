// Runs the BUILT src/figma/extract.plugin.js against the mock Plugin API, op by op, the way use_figma does
// (new AsyncFunction('figma', bannerLine + script)), drives the whole dump through src/figma/mcp.ts on a
// temporary directory, and checks every reply against src/figma/dump.schema.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_ARGS, McpError, SCRIPT_LIMIT, SCRIPT_PATH, SCRIPT_WARN, extractorText, mcpScript, nextStep, recordReply, validateDump, type AebArgs } from '../../src/figma/mcp.ts';
import { createMock, fakePng, runPaste, type MockOptions } from './mock-plugin-api.ts';

const ROOT_IDS = ['1:2'];
// every scene node under the root, hidden ones included (the instance child included)
const ALL_UNDER_ROOT = ['1:2', '1:3', '1:4', '1:5', '1:6', '1:7', '1:8', '1:9', '1:10', '1:11', '1:12', '1:13', '1:14', 'I1:14;2:3', '1:15', '1:16', '1:17', '1:18', '1:19'];

function args(over: Partial<AebArgs> & { op: AebArgs['op'] }): AebArgs {
  return { ...DEFAULT_ARGS, fileKey: 'MOCKKEY', roots: ROOT_IDS, ...over };
}

function valid(reply: unknown): void {
  assert.deepEqual(validateDump(reply), [], JSON.stringify(reply).slice(0, 400));
}

function tempDump(): string {
  // shaped like .aeb/cache/figma/<fileKey>/mcp/<timestamp>/ so the default image cache resolves beside it
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-extract-'));
  return path.join(base, 'figma', 'MOCKKEY', 'mcp', '20261028T120000');
}

/** Plan, then --next until complete; every reply recorded through recordReply. */
async function dumpAll(dir: string, mockOpts: MockOptions = {}, planOver: Partial<AebArgs> = {}) {
  const mock = createMock(mockOpts);
  const plan = await runPaste(mcpScript(args({ op: 'plan', ...planOver })), mock.figma);
  valid(plan);
  recordReply(dir, plan);
  const replies: any[] = [];
  for (let i = 0; i < 60; i++) {
    const step = nextStep(dir);
    if (step.op === 'complete') return { mock, plan, replies, step };
    const reply = await runPaste(step.text, mock.figma);
    valid(reply);
    const rec = recordReply(dir, reply);
    assert.equal(rec.saved, step.save);
    replies.push(reply);
  }
  throw new Error('the dump did not complete in 60 calls');
}

/** The planHash computed independently in Node: sorted lines of every node under the roots, FNV-1a 32 over UTF-8. */
function referenceHash(mock: ReturnType<typeof createMock>): string {
  const r3 = (v: number) => {
    const n = Math.round(v * 1000) / 1000;
    return String(n === 0 ? 0 : n);
  };
  const lines: string[] = [];
  const walk = (n: any): void => {
    lines.push([n.id, n.type, n.name, r3(n.width), r3(n.height), n.absoluteTransform.map((row: number[]) => row.map(r3).join(',')).join(';')].join('|'));
    for (const c of n.children ?? []) walk(c);
  };
  for (const id of ROOT_IDS) walk(mock.byId.get(id));
  lines.sort();
  let h = 0x811c9dc5;
  for (const b of Buffer.from(lines.join('\n'), 'utf8')) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

function allNodes(replies: any[]): Map<string, any[]> {
  const m = new Map<string, any[]>();
  for (const r of replies) for (const n of r.nodes ?? []) m.set(n.id, [...(m.get(n.id) ?? []), n]);
  return m;
}

test('the committed extractor exists, is ASCII and fits the use_figma budget', () => {
  assert.ok(existsSync(SCRIPT_PATH), 'run node scripts/build-extract.mjs');
  const text = extractorText();
  assert.ok(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(text), 'pure ASCII');
  assert.ok(text.length < SCRIPT_WARN, `script is ${text.length} characters, warn level is ${SCRIPT_WARN}`);
  const long = mcpScript(args({ op: 'nodes', ids: ['123:456'], planHash: 'deadbeef', roots: Array.from({ length: 20 }, (_, i) => `${i + 1}:${i + 2}`), rasterIds: Array.from({ length: 60 }, (_, i) => `I${i}:1;2:3`) }));
  assert.ok(long.length < SCRIPT_LIMIT, `paste text with a long banner is ${long.length} characters`);
  assert.throws(() => mcpScript(args({ op: 'plan', rasterIds: Array.from({ length: 4000 }, (_, i) => `${i}:${i}`) })), (e: unknown) => e instanceof McpError && e.code === 'MCP_SCRIPT_TOO_LONG');
});

test('plan op: top-level children, counts, image hashes, timelines, planHash, page switch, file untouched', async () => {
  const mock = createMock();
  const before = mock.snapshot();
  const plan = await runPaste(mcpScript(args({ op: 'plan', rasterIds: ['1:3'] })), mock.figma);
  valid(plan);
  assert.equal(plan.op, 'plan');
  assert.equal(plan.fileKey, 'MOCKKEY');
  assert.equal(plan.fileName, 'aebridge mock file');
  assert.equal(plan.documentColorProfile, 'SRGB');
  assert.equal(plan.transformSpace, 'absolute');
  assert.match(plan.planHash, /^[0-9a-f]{8}$/);
  assert.deepEqual(plan.roots.map((r: any) => r.id), ['1:2']);
  const top = plan.roots[0].topLevel;
  assert.deepEqual(top.map((t: any) => t.id), ['1:3', '1:4', '1:9', '1:10', '1:11', '1:14', '1:15', '1:16', '1:17']);
  const byId = Object.fromEntries(top.map((t: any) => [t.id, t]));
  assert.equal(byId['1:4'].nodeCount, 5);
  assert.equal(byId['1:17'].nodeCount, 3);
  assert.equal(byId['1:17'].textCount, 1);
  assert.deepEqual(byId['1:3'].imageHashes, ['abc123']);
  assert.ok(byId['1:3'].estChars > byId['1:16'].estChars, 'the rastered node is estimated larger');
  assert.deepEqual(plan.imageHashes, ['abc123']);
  assert.deepEqual(plan.motion, { timelines: [{ id: '1:2', duration: 2 }] });
  assert.deepEqual(plan.args, { maxChars: 40000, imageMaxBytes: 34000, rasterIds: ['1:3'], rasterScale: 2, includeHidden: true, measureText: true });
  assert.deepEqual(mock.log.pageSwitches, ['0:1'], 'use_figma starts on the first page; the root lives on the second');
  assert.equal(mock.snapshot(), before);
  assert.equal(plan.planHash, referenceHash(mock), 'FNV-1a over the UTF-8 of the sorted id|type|name|w|h|matrix lines');
  const again = await runPaste(mcpScript(args({ op: 'plan', rasterIds: ['1:3'] })), createMock().figma);
  assert.deepEqual(again, plan, 'the plan is deterministic');
});

test('the full dump: every node arrives once in its subtree, the root rides along, the file is left as found', async () => {
  const dir = tempDump();
  const { mock, plan, replies, step } = await dumpAll(dir, {}, { rasterIds: ['1:2', '1:17'] });
  assert.deepEqual(step, { op: 'complete', lost: [], remaining: { nodes: [], images: [] } });
  // 9 top-level children, then the one image
  assert.equal(replies.filter((r) => r.op === 'nodes').length, 9);
  assert.deepEqual(replies.filter((r) => r.op === 'image').map((r) => r.hash), ['abc123']);
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, ['image-abc123.json', ...Array.from({ length: 9 }, (_, i) => `nodes-${i + 1}.json`)].concat('plan.json').sort());
  const nodes = allNodes(replies);
  assert.deepEqual([...nodes.keys()].sort(), [...ALL_UNDER_ROOT].sort());
  for (const [id, copies] of nodes) {
    if (id === '1:2') continue;
    // a node is dumped once, except a group parent of a later id would ride along again (none here)
    assert.equal(copies.length, 1, id);
  }
  // the root rides along in every nodes reply, identical apart from the leftmost reply's exportPng and track
  const roots = nodes.get('1:2') as any[];
  assert.equal(roots.length, 9);
  assert.equal(roots.filter((r) => r.exportPng).length, 1, 'the root plate travels once');
  const rootTracks = replies.flatMap((r) => r.motion?.tracks ?? []).filter((t: any) => t.nodeId === '1:2');
  assert.equal(rootTracks.length, 1, 'the root Motion track travels once, with the plate');
  assert.ok(replies[0].motion.tracks.some((t: any) => t.nodeId === '1:2'));
  assert.equal(replies[0].nodes[0].id, '1:2');
  assert.ok(replies[0].nodes[0].exportPng);
  const strip = (r: any) => ({ ...r, exportPng: undefined });
  for (const r of roots) assert.deepEqual(strip(r), strip(roots[0]));
  assert.deepEqual(roots[0].childIds, ['1:3', '1:4', '1:9', '1:10', '1:11', '1:14', '1:15', '1:16', '1:17']);
  assert.equal(roots[0].parentId, '0:1');
  assert.equal(mock.snapshot(), createMock().snapshot(), 'no node added, removed or changed');
  assert.equal(plan.planHash, replies[0].planHash);
  // the image reached the shared cache beside the dump directory
  const cache = path.join(dir, '..', '..', 'images', 'abc123.png');
  assert.deepEqual(new Uint8Array(readFileSync(cache)), fakePng(300, 3));
  const img = replies.find((r) => r.op === 'image');
  assert.equal(img.mime, 'image/png');
  assert.equal(img.bytes, 300);
  // a second --next on the finished directory still says complete, and re-recording a reply is a no-op
  assert.equal(nextStep(dir).op, 'complete');
  assert.equal(recordReply(dir, replies[0]).duplicate, true);
});

test('per-node fields: masks, geometry, mixed values, platform errors, text, instance, motion, rasters', async () => {
  const dir = tempDump();
  const { replies } = await dumpAll(dir, { nestedExportMaxScale: 1 }, { rasterIds: ['1:17'] });
  const n = (id: string) => (allNodes(replies).get(id) as any[])[0];
  const warnings = replies.flatMap((r) => r.warnings);

  // masks: 1:5 masks 1:6; the hidden mask 1:7 ends that set and masks nothing, so 1:8 is unmasked
  assert.equal(n('1:5').isMask, true);
  assert.equal(n('1:5').maskType, 'ALPHA');
  assert.equal(n('1:6').maskedBy, '1:5');
  assert.equal(n('1:7').maskedBy, undefined);
  assert.equal(n('1:8').maskedBy, undefined);
  assert.equal(n('1:8').pointCount, 5);
  assert.deepEqual(n('1:6').arcData, { startingAngle: 0, endingAngle: 6.283185307179586, innerRadius: 0 });

  // GROUP has no geometry and no geometryError; shapes carry fillGeometry
  assert.equal(n('1:4').fillGeometry, undefined);
  assert.equal(n('1:4').geometryError, undefined);
  assert.deepEqual(n('1:3').fillGeometry, [{ windingRule: 'NONZERO', data: 'M0 0L400 0L400 300L0 300L0 0Z' }]);
  assert.deepEqual(n('1:3').absoluteTransform, [[1, 0, 100], [0, 1, 50]]);
  assert.deepEqual(n('1:3').size, [400, 300]);
  assert.equal(n('1:3').cornerSmoothing, 0.6);
  assert.equal(n('1:3').fills[0].imageHash, 'abc123');
  assert.equal(n('1:3').fills[0].scalingFactor, 0.5);
  assert.deepEqual(n('1:3').fills[0].filters, { exposure: 0.1 });
  assert.equal('boundVariables' in n('1:12').fills[0], false, 'paint boundVariables only with AEB_ARGS.variables');

  // vector: open subpath parked in unknown, bad fillGeometry entry dropped and counted, network read once
  const icon = n('1:10');
  assert.deepEqual(icon.vectorPaths, [{ windingRule: 'NONZERO', data: 'M0 0L24 0L24 24Z' }]);
  assert.deepEqual(icon.unknown.vectorPathsNone, [{ index: 1, data: 'M0 0L12 12' }]);
  assert.equal(icon.fillGeometry.length, 1);
  assert.ok(warnings.includes('MCP_GEOMETRY_DROPPED 1:10 fillGeometry: 1 unparsable entry'));
  assert.equal(icon.vectorNetwork.vertices.length, 3);
  assert.equal(icon.strokeCap, 'MIXED', 'a mixed string field is written as MIXED');

  // mixed number and a platform error: the field is left out, the rest of the node is read
  const broken = n('1:16');
  assert.equal(broken.cornerRadius, undefined);
  assert.deepEqual(broken.unknown.mixed, ['cornerRadius']);
  assert.equal(broken.topRightRadius, 4);
  assert.equal(broken.effects, undefined);
  assert.ok(warnings.some((w) => w.startsWith('FIGMA_PLATFORM_ERROR 1:16 effects: [platform] Attempted to invoke callback with invalid id')));
  assert.ok(warnings.some((w) => w.startsWith('MCP_VALUE_MIXED ') && w.includes('cornerRadius x1')));

  // boolean, instance and component set
  assert.equal(n('1:11').booleanOperation, 'SUBTRACT');
  assert.deepEqual(n('1:11').childIds, ['1:12', '1:13']);
  assert.equal(n('1:14').componentId, '2:2');
  assert.equal(n('1:14').mainComponentId, '2:2');
  assert.equal(n('1:14').componentSetId, '2:1');
  assert.deepEqual(n('1:14').overrides, [{ id: 'I1:14;2:3', overriddenFields: ['fills'] }]);
  assert.equal(n('I1:14;2:3').parentId, '1:14');

  // hidden nodes are dumped with includeHidden (the banner default)
  assert.equal(n('1:15').visible, false);

  // auto layout
  assert.equal(n('1:17').layoutMode, 'HORIZONTAL');
  assert.equal(n('1:17').itemSpacing, 8);

  // text: two runs, the missing letterSpacing filled from the node and reported, the probe measurement
  const title = n('1:9').text;
  assert.equal(title.characters, 'Hello\nWorld');
  assert.deepEqual(title.segments.map((s: any) => [s.start, s.end, s.fontName.style, s.fontWeight]), [[0, 6, 'Regular', 400], [6, 11, 'Bold', 700]]);
  assert.deepEqual(title.segments[1].letterSpacing, { unit: 'PERCENT', value: 0 });
  assert.ok(warnings.includes('MCP_TEXT_SEGMENT_INCOMPLETE 1:9 6-11: letterSpacing'));
  assert.equal(title.segments[0].textDecorationStyle, undefined, 'null for a string field is left out');
  assert.equal(title.segments[0].hyperlink, null);
  assert.deepEqual(title.fontName, { family: 'Inter', style: 'Regular' });
  // fills and the font differ per run: the fills are left to the segments, the font falls back to the first run
  assert.deepEqual(n('1:9').unknown.mixed, ['fills', 'text.fontName']);
  assert.equal(n('1:9').fills, undefined);
  // 20 px Inter: H from 4 to 18.4, d top at 3.4, two 24 px lines in a fixed 100 px box aligned TOP
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6]));
  assert.deepEqual(round(title.measured), { firstBaselineFromTop: 18.4, aeAscent: 15, lineHeightPx: 24, contentHeight: 48 });
  const body = n('1:18').text;
  assert.equal(body.measured.contentHeight, 20);

  // raster ladder: 1:17 fails at 2x (twice), then succeeds at 1x, and the rung is recorded
  assert.equal(n('1:17').exportPng.scale, 1);
  assert.ok(Buffer.from(n('1:17').exportPng.base64, 'base64').subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])));

  // motion: the animated rectangle and the instance's reaction become tracks in their replies
  const tracks = replies.flatMap((r) => r.motion?.tracks ?? []);
  assert.deepEqual(tracks.map((t: any) => t.nodeId).sort(), ['1:14', '1:2', '1:3'].sort());
  assert.equal(tracks.find((t: any) => t.nodeId === '1:3').animations.OPACITY.timelineDuration, 2);
  assert.deepEqual(replies.find((r) => r.ids[0] === '1:3').motion.timelines, []);

  // rotation lives in unknown only
  assert.equal(n('1:3').rotation, undefined);
  assert.equal(n('1:3').unknown.rotation, 0);
});

test('includeHidden false leaves hidden nodes out of the plan, the replies and every childIds', async () => {
  const dir = tempDump();
  const { plan, replies } = await dumpAll(dir, {}, { includeHidden: false });
  assert.deepEqual(plan.roots[0].topLevel.map((t: any) => t.id), ['1:3', '1:4', '1:9', '1:10', '1:11', '1:14', '1:16', '1:17']);
  const nodes = allNodes(replies);
  assert.equal(nodes.has('1:15'), false);
  assert.equal(nodes.has('1:7'), false);
  assert.deepEqual(nodes.get('1:4')?.[0].childIds, ['1:5', '1:6', '1:8']);
  // the hidden mask still ends the first mask set
  assert.equal(nodes.get('1:8')?.[0].maskedBy, undefined);
  const withHidden = await runPaste(mcpScript(args({ op: 'plan' })), createMock().figma);
  assert.equal(plan.planHash, withHidden.planHash, 'the planHash covers hidden nodes either way');
});

test('a file edited between calls: the nodes op returns the stale shape and recordReply refuses it', async () => {
  const dir = tempDump();
  const mock = createMock();
  const plan = await runPaste(mcpScript(args({ op: 'plan' })), mock.figma);
  recordReply(dir, plan);
  (mock.byId.get('1:6') as any).name = 'Dot renamed';
  const step = nextStep(dir);
  assert.equal(step.op, 'nodes');
  const reply = await runPaste((step as any).text, mock.figma);
  valid(reply);
  assert.deepEqual(reply.split, []);
  assert.equal(reply.nodes, undefined);
  assert.deepEqual(reply.warnings, ['MCP_DUMP_STALE']);
  assert.throws(() => recordReply(dir, reply), (e: unknown) => e instanceof McpError && e.code === 'MCP_DUMP_STALE');
});

test('maxChars: a parent splits into its children, a large leaf is trimmed, and the dump still completes', async () => {
  const dir = tempDump();
  // with 3,500 characters the Body text alone is about 9,000 characters (characters plus its one segment)
  const { replies, step } = await dumpAll(dir, { bodyText: 'x'.repeat(3500) }, { maxChars: 9000 });
  assert.equal(step.op, 'complete');
  const splits = replies.filter((r) => 'split' in r);
  assert.ok(splits.some((r) => r.ids[0] === '1:17' && JSON.stringify(r.split) === JSON.stringify([['1:18', '1:19']])), JSON.stringify(splits.map((s) => [s.ids, s.split])));
  for (const r of replies) if (r.op === 'nodes' && !('split' in r)) assert.ok(r.chars <= 9000, `nodes ${r.ids} is ${r.chars}`);
  const nodes = allNodes(replies);
  // the split parent arrives as the ancestor of its children
  assert.ok(nodes.has('1:17'));
  const bodyNode = nodes.get('1:18')?.[0];
  assert.ok(bodyNode, '1:18 arrives');
  assert.match(bodyNode.geometryError, /exceeded maxChars/);
  assert.deepEqual(bodyNode.text.segments, []);
  assert.ok(replies.flatMap((r) => r.warnings).some((w: string) => w.startsWith('MCP_REPLY_TRIMMED 1:18 ')));
  for (const id of ALL_UNDER_ROOT) assert.ok(nodes.has(id), id);
});

test('a leaf that cannot fit at all comes back as split [[id]] and --next records it as lost', async () => {
  const dir = tempDump();
  const { step, replies } = await dumpAll(dir, {}, { maxChars: 1500 });
  assert.equal(step.op, 'complete');
  assert.ok((step as any).lost.length > 0);
  const terminal = replies.filter((r) => 'split' in r && r.ids.length === 1 && r.split.length === 1 && r.split[0][0] === r.ids[0]);
  assert.deepEqual(terminal.map((r) => r.ids[0]).sort(), [...(step as any).lost].sort());
});

test('image op: bytes, size cap and a missing hash', async () => {
  const mock = createMock();
  const ok = await runPaste(mcpScript(args({ op: 'image', hash: 'abc123', planHash: 'feedf00d' })), mock.figma);
  valid(ok);
  assert.deepEqual([ok.mime, ok.bytes, ok.omitted, ok.planHash], ['image/png', 300, undefined, 'feedf00d']);
  assert.deepEqual(new Uint8Array(Buffer.from(ok.base64, 'base64')), fakePng(300, 3));
  const big = await runPaste(mcpScript(args({ op: 'image', hash: 'big999', planHash: 'feedf00d', imageMaxBytes: 1000 })), mock.figma);
  valid(big);
  assert.deepEqual([big.mime, big.bytes, big.omitted, big.base64], ['image/png', 5000, 'size', undefined]);
  const gone = await runPaste(mcpScript(args({ op: 'image', hash: 'nope', planHash: 'feedf00d' })), mock.figma);
  valid(gone);
  assert.deepEqual([gone.mime, gone.bytes, gone.omitted], ['application/octet-stream', 0, 'missing']);
});

test('image op on a cold page: getImageByHash finds nothing until the plan root page is loaded, then the bytes arrive', async () => {
  // use_figma loads pages lazily (Phase 1 capture): a hash on a page that is not loaded yet reads null
  const mock = createMock();
  const warm = new Set<string>();
  const lookup = mock.figma.getImageByHash.bind(mock.figma);
  mock.figma.getImageByHash = (hash: string) => (warm.has(String(mock.figma.currentPage?.id)) ? lookup(hash) : null);
  for (const p of mock.pages) {
    (p as any).loadAsync = async () => {
      warm.add(String(p.id));
    };
  }
  const switches = mock.log.pageSwitches.length;
  const ok = await runPaste(mcpScript(args({ op: 'image', hash: 'abc123', planHash: 'feedf00d' })), mock.figma);
  valid(ok);
  assert.deepEqual([ok.mime, ok.bytes, ok.omitted], ['image/png', 300, undefined]);
  assert.ok(mock.log.pageSwitches.length > switches, 'the root page was switched to before asking again');
  // without plan roots there is no page to load: the hash is reported missing, never thrown
  const cold = createMock();
  cold.figma.getImageByHash = () => null;
  const gone = await runPaste(mcpScript(args({ op: 'image', hash: 'abc123', planHash: 'feedf00d', roots: [] })), cold.figma);
  valid(gone);
  assert.deepEqual([gone.bytes, gone.omitted], [0, 'missing']);
});

test('older hosts: the newer segment fields are dropped with a warning; a view-only file skips the measurement', async () => {
  const mock = createMock({ rejectNewSegmentFields: true, viewOnly: true });
  const plan = await runPaste(mcpScript(args({ op: 'plan' })), mock.figma);
  const reply = await runPaste(mcpScript(args({ op: 'nodes', ids: ['1:9'], planHash: plan.planHash })), mock.figma);
  valid(reply);
  const text = reply.nodes.find((n: any) => n.id === '1:9').text;
  assert.equal(text.segments.length, 2);
  assert.equal(text.measured, undefined);
  assert.ok(reply.warnings.some((w: string) => w.startsWith('MCP_TEXT_FIELDS_DROPPED 1:9 textDecorationStyle,')));
  assert.ok(reply.warnings.some((w: string) => w.startsWith('MCP_TEXT_MEASURE_FAILED 1:9 ')));
  const off = await runPaste(mcpScript(args({ op: 'nodes', ids: ['1:9'], planHash: plan.planHash, measureText: false })), createMock().figma);
  assert.equal(off.nodes.find((n: any) => n.id === '1:9').text.measured, undefined);
  assert.equal(off.warnings.some((w: string) => w.startsWith('MCP_TEXT_MEASURE_FAILED')), false);
});

test('the script also runs with AEB_ARGS passed as a parameter (the CI parse form)', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction('figma', 'AEB_ARGS', extractorText());
  const plan = JSON.parse(JSON.stringify(await fn(createMock().figma, args({ op: 'plan' }))));
  valid(plan);
  assert.equal(plan.roots[0].id, '1:2');
});

test('bad banners fail loudly inside use_figma', async () => {
  const mock = createMock();
  await assert.rejects(runPaste(extractorText(), mock.figma), /AEB_ARGS is missing/);
  await assert.rejects(runPaste(mcpScript(args({ op: 'nodes', ids: ['1:3'] })), mock.figma), /needs AEB_ARGS.ids, roots and planHash/);
  const missing = await runPaste(mcpScript(args({ op: 'plan', roots: ['9:9', '1:2'] })), mock.figma);
  valid(missing);
  assert.ok(missing.warnings.includes('MCP_NODE_MISSING 9:9 root not found'));
});

test('the default banner stays under the measured use_figma reply cap', async () => {
  const { MCP_REPLY_CAP, MCP_MAX_CHARS, MCP_IMAGE_MAX_BYTES } = await import('../../src/figma/mcp.ts');
  assert.ok(DEFAULT_ARGS.maxChars <= MCP_MAX_CHARS && MCP_MAX_CHARS < MCP_REPLY_CAP);
  // an image reply carries base64 (4/3 of the bytes) plus a small envelope
  assert.ok(Math.ceil((DEFAULT_ARGS.imageMaxBytes * 4) / 3) + 2000 < MCP_REPLY_CAP, 'image replies must fit the cap');
  assert.equal(DEFAULT_ARGS.imageMaxBytes, MCP_IMAGE_MAX_BYTES);
  // the extractor applies the same defaults when the banner omits them
  const text = readFileSync(SCRIPT_PATH, 'utf8');
  assert.match(text, /maxChars,4e4\)|maxChars, 4e4\)|maxChars, 40000\)/);
  assert.match(text, /imageMaxBytes,34e3\)|imageMaxBytes, 34e3\)|imageMaxBytes, 34000\)/);
});

test('svg op: one SVG_STRING export per id with the 9.2 options, over maxChars omitted', async () => {
  const mock = createMock();
  const ok = await runPaste(mcpScript(args({ op: 'svg', ids: ['1:3'], planHash: 'feedf00d' })), mock.figma);
  valid(ok);
  assert.equal(ok.op, 'svg');
  assert.match(ok.svgs[0].svg, /^<svg /);
  const small = await runPaste(mcpScript(args({ op: 'svg', ids: ['1:3'], planHash: 'feedf00d', maxChars: 20 })), mock.figma);
  valid(small);
  assert.equal(small.svgs[0].omitted, 'size');
  const gone = await runPaste(mcpScript(args({ op: 'svg', ids: ['9:999'], planHash: 'feedf00d' })), mock.figma);
  assert.equal(gone.svgs[0].omitted, 'missing');
});

test('the built extractor stays read-only and offline (section 15)', () => {
  const text = readFileSync(SCRIPT_PATH, 'utf8');
  for (const bad of ['fetch(', 'XMLHttpRequest', 'figma.ui', 'clientStorage', 'setPluginData', 'setSharedPluginData', 'createImage', 'importComponent', 'closePlugin', 'notify(', 'console.']) {
    assert.ok(!text.includes(bad), `the extractor must not use ${bad}`);
  }
  assert.ok(!/currentPage\s*=[^=]/.test(text), 'the current page is switched with setCurrentPageAsync only, never assigned');
  // the one mutation is the temporary page-root clone of a TEXT node used for measurement, removed in a finally
  assert.equal(text.match(/\.clone\(\)/g)?.length ?? 0, 1);
  assert.equal(text.match(/\.remove\(\)/g)?.length ?? 0, 1);
  // exports: PNG rasters and SVG_STRING (the --fallback svg op) only
  const formats = [...text.matchAll(/format:\s*"([A-Z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(formats)].sort(), ['PNG', 'SVG_STRING']);
});
