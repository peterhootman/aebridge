// normalize on the public REST fixtures (the AABB reconstruction of research followup-5: every node within 0.05 px under the
// direct-parent rule; the container rule fails), the boundary id rules, and an AebDump reply set built from a REST fixture
// (absoluteTransform per node, the Plugin API's container-relative relativeTransform) that must normalize to its REST twin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AebDump, DumpNode, ReportItem } from '../ir/types.ts';
import { invert, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { chainScene, checkAabb } from './aabb.ts';
import { FigmaError } from './errors.ts';
import { normalize, sceneReport, walkNodes } from './normalize.ts';
import { FIXTURES, REST_FIXTURES } from './test-util.ts';
import type { FNode } from './types.ts';

const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

for (const f of REST_FIXTURES) {
  test(`normalize ${f}: every absoluteBoundingBox reconstructs within 0.05 px under the direct-parent rule`, () => {
    const scene = normalize(path.join(FIXTURES, f), { fileKey: 'FIXTURE0001' });
    assert.equal(scene.aebScene, 1);
    assert.equal(scene.access, 'rest');
    assert.equal(scene.transformSpace, 'parent');
    const r = checkAabb(chainScene(scene.nodes as unknown as FNode[], 'parent'));
    assert.ok(r.checked > 0, 'some nodes were checked');
    assert.equal(r.warns + r.errors, 0, JSON.stringify(r.items.filter((i) => i.code === 'AABB_MISMATCH').slice(0, 3)));
    assert.ok(r.maxDelta <= 0.05, `max delta ${r.maxDelta}`);
  });
}

test('the container rule fails on the REST fixtures (so the retry can tell the rules apart)', () => {
  let errors = 0;
  for (const f of REST_FIXTURES) {
    const scene = normalize(path.join(FIXTURES, f), { fileKey: 'FIXTURE0001', chaining: 'container' });
    assert.equal(scene.transformSpace, 'container');
    errors += checkAabb(chainScene(scene.nodes as unknown as FNode[], 'container')).errors;
  }
  assert.ok(errors > 100, `container-rule errors ${errors}`);
});

test('493 nodes are checked across the eight fixtures (the research count)', () => {
  let checked = 0;
  for (const f of REST_FIXTURES) checked += checkAabb(chainScene(normalize(path.join(FIXTURES, f), { fileKey: 'FIXTURE0001' }).nodes as unknown as FNode[], 'parent')).checked;
  assert.equal(checked, 493);
});

test('the property catalog in the fixture folder is not a REST response (MCP_DUMP_UNKNOWN)', () => {
  assert.throws(() => normalize(path.join(FIXTURES, 'keifukumori_props.json')), (e: unknown) => e instanceof FigmaError && e.code === 'MCP_DUMP_UNKNOWN');
});

test('REST nodes response: keys normalized, null entries reported, the file key inferred from the cache path', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-norm-'));
  const cache = path.join(dir, '.aeb', 'cache', 'figma', 'AbCdEf123456', '42');
  mkdirSync(path.join(cache, 'img'), { recursive: true });
  writeFileSync(path.join(cache, 'img', 'ref1.png'), PNG_1x1);
  const payload = {
    version: '42',
    nodes: {
      '1-2': { document: { id: '1:2', name: 'F', type: 'FRAME', relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 10, y: 10 }, absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 }, fills: [{ type: 'IMAGE', imageRef: 'ref1', scaleMode: 'FILL' }], children: [] } },
      '3:4': null,
    },
  };
  const file = path.join(cache, 'nodes-x.json');
  writeFileSync(file, JSON.stringify(payload));
  const scene = normalize(file);
  assert.equal(scene.fileKey, 'AbCdEf123456');
  assert.equal(scene.version, '42');
  assert.equal((scene.nodes[0] as unknown as FNode).id, '1:2');
  assert.equal(scene.images['ref1'], path.join(cache, 'img', 'ref1.png'));
  assert.ok(sceneReport(scene).some((i) => i.code === 'FIGMA_NODE_MISSING'));
});

test('L-98: ASSET_MISSING prints the key and the ids the response holds, and placeholders where it holds none', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-norm-'));
  const cache = path.join(dir, '.aeb', 'cache', 'figma', 'AbCdEf123456', '42');
  mkdirSync(cache, { recursive: true });
  const node = { id: '1:2', name: 'F', type: 'FRAME', relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 10, y: 10 }, absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 }, fills: [{ type: 'IMAGE', imageRef: 'gone' }] };
  const missing = (file: string): string => {
    const report: ReportItem[] = [];
    normalize(file, { report });
    return report.find((i) => i.code === 'ASSET_MISSING')?.message ?? '';
  };
  const known = path.join(cache, 'nodes-x.json');
  writeFileSync(known, JSON.stringify({ version: '42', nodes: { '1:2': { document: node } } }));
  assert.ok(missing(known).includes('fetch it with aeb figma fetch AbCdEf123456 --nodes 1:2, which writes'), missing(known));
  const loose = path.join(dir, 'loose.json');
  writeFileSync(loose, JSON.stringify({ version: '42', nodes: { '1:2': { document: node } } }));
  assert.ok(missing(loose).includes('fetch it with aeb figma fetch <key> --nodes <ids>, which writes'), missing(loose));
});

test('mask sibling sets: the first mask and the siblings above it, a hidden mask masks nothing', () => {
  const kid = (id: string, extra: Partial<FNode> = {}): FNode => ({ id, name: id, type: 'RECTANGLE', ...extra });
  const parent: FNode = { id: '0:1', name: 'p', type: 'GROUP', children: [kid('1:1'), kid('1:2', { isMask: true }), kid('1:3'), kid('1:4'), kid('1:5', { isMask: true, visible: false }), kid('1:6')] };
  const scene = normalize({ nodes: { '0:1': { document: parent } } }, { fileKey: 'TESTFILE0001' });
  const kids = (scene.nodes[0] as unknown as FNode).children as FNode[];
  assert.deepEqual(kids.map((k) => k.aebMaskedBy ?? null), [null, null, '1:2', '1:2', null, null]);
});

// -------------------------------------------------------------------------------------------- an MCP twin of a REST fixture

const CONTAINER_SKIPPED = new Set(['GROUP', 'BOOLEAN_OPERATION']);

/** An AebDump reply set built from a REST tree: absoluteTransform from the direct-parent chain, the Plugin's relativeTransform. */
function dumpFrom(root: FNode, fileKey: string): { replies: AebDump[]; abs: Map<string, Mat2x3> } {
  const abs = new Map<string, Mat2x3>();
  const nodes: DumpNode[] = [];
  const visit = (n: FNode, parent: FNode | null, container: FNode | null): void => {
    const a = parent === null ? (n.relativeTransform as Mat2x3) : multiply(abs.get(parent.id) as Mat2x3, n.relativeTransform as Mat2x3);
    abs.set(n.id, a);
    const pluginRel = container === null ? a : multiply(invert(abs.get(container.id) as Mat2x3), a);
    const d: DumpNode = {
      id: n.id,
      name: n.name,
      type: n.type,
      visible: n.visible !== false,
      locked: false,
      parentId: parent ? parent.id : '0:1',
      childIds: (n.children ?? []).map((c) => c.id),
      absoluteTransform: a,
      size: [n.size?.x ?? 0, n.size?.y ?? 0],
      absoluteBoundingBox: n.absoluteBoundingBox ?? null,
      opacity: typeof n.opacity === 'number' ? n.opacity : 1,
      blendMode: n.blendMode ?? 'PASS_THROUGH',
      isMask: n.isMask === true,
      relativeTransform: pluginRel,
    };
    if (n.fillGeometry) d.fillGeometry = n.fillGeometry.map((g) => ({ windingRule: (g.windingRule ?? 'NONZERO') as 'NONZERO' | 'EVENODD', data: g.path }));
    if (n.fills) d.fills = n.fills.map((p) => (p.type === 'SOLID' ? { type: 'SOLID', color: { r: p.color?.r ?? 0, g: p.color?.g ?? 0, b: p.color?.b ?? 0 }, opacity: (p.opacity ?? 1) * (p.color?.a ?? 1), visible: p.visible !== false, blendMode: p.blendMode ?? 'NORMAL' } : p));
    nodes.push(d);
    const nextContainer = CONTAINER_SKIPPED.has(n.type) ? container : n;
    for (const c of n.children ?? []) visit(c, n, nextContainer);
  };
  visit(root, null, null);
  const base = { aebDump: 1 as const, extractor: 'aeb-extract 2.0', fileKey, planHash: 'deadbeef', warnings: [] as string[] };
  const plan: AebDump = {
    ...base,
    op: 'plan',
    fileName: 'twin',
    documentColorProfile: 'SRGB',
    transformSpace: 'absolute',
    roots: [{ id: root.id, name: root.name, type: root.type, topLevel: (root.children ?? []).map((c) => ({ id: c.id, name: c.name, type: c.type, nodeCount: 1, textCount: 0, imageHashes: [], estChars: 100 })) }],
    imageHashes: ['hash1'],
    args: { maxChars: 500000, imageMaxBytes: 2000000, rasterIds: [], rasterScale: 2, includeHidden: true, measureText: true },
  };
  const nodesReply: AebDump = { ...base, op: 'nodes', ids: (root.children ?? []).map((c) => c.id), nodes, chars: 1000 };
  const image: AebDump = { ...base, op: 'image', hash: 'hash1', mime: 'image/png', bytes: PNG_1x1.length, base64: PNG_1x1.toString('base64') };
  return { replies: [plan, nodesReply, image], abs };
}

function restRoot(f: string, index = 0): FNode {
  const scene = normalize(path.join(FIXTURES, f), { fileKey: 'FIXTURE0001' });
  const roots = scene.nodes as unknown as FNode[];
  const r = roots[index] as FNode;
  if (r.type === 'DOCUMENT') return ((r.children as FNode[])[0]?.children as FNode[])[0] as FNode;
  return r;
}

test('an MCP twin of waha3 normalizes to the REST parent-relative matrices and boxes (within 0.05 px)', () => {
  const root = restRoot('waha3_nodes.json');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-mcp-'));
  const { replies } = dumpFrom(root, 'TWINFILE0001');
  writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(replies[0]));
  writeFileSync(path.join(dir, 'nodes-1.json'), JSON.stringify(replies[1]));
  writeFileSync(path.join(dir, 'image-hash1.json'), JSON.stringify(replies[2]));
  const scene = normalize(dir);
  assert.equal(scene.access, 'mcp');
  assert.equal(scene.transformSpace, 'parent');
  assert.equal(scene.colorProfile, 'SRGB');
  assert.ok(existsSync(scene.images['hash1'] as string), 'the image was decoded');
  assert.equal(path.extname(scene.images['hash1'] as string), '.png');
  // every composed relativeTransform equals the REST (direct-parent) one
  const rest = new Map<string, Mat2x3>();
  walkNodes(root, (n) => rest.set(n.id, n.relativeTransform as Mat2x3));
  let worst = 0;
  walkNodes(scene.nodes[0] as unknown as FNode, (n, p) => {
    if (!p) return;
    const a = n.relativeTransform as Mat2x3;
    const b = rest.get(n.id) as Mat2x3;
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs((a[r] as number[])[c] as number - ((b[r] as number[])[c] as number)));
  });
  assert.ok(worst < 1e-3, `matrix difference ${worst}`);
  const r = checkAabb(chainScene(scene.nodes as unknown as FNode[], 'parent'));
  assert.equal(r.errors + r.warns, 0);
  assert.ok(r.maxDelta <= 0.05);
  // the dump's container-relative matrices agree with the container rule, so no cross-check line
  assert.ok(!sceneReport(scene).some((i) => i.code === 'AABB_MISMATCH'), JSON.stringify(sceneReport(scene).filter((i) => i.code === 'AABB_MISMATCH').slice(0, 2)));
});

test('MCP dumps: unknown, stale and incomplete sets are refused', () => {
  const root = restRoot('vlc_nesting2.json');
  const { replies } = dumpFrom(root, 'TWINFILE0001');
  assert.throws(() => normalize([...replies, { op: 'nodes', bogus: true }]), (e: unknown) => e instanceof FigmaError && e.code === 'MCP_DUMP_UNKNOWN');
  const stale = { ...(replies[1] as object), planHash: 'cafebabe' };
  assert.throws(() => normalize([replies[0], stale, replies[2]], { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) }), (e: unknown) => e instanceof FigmaError && e.code === 'MCP_DUMP_STALE');
  assert.throws(() => normalize([replies[0], replies[2]], { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) }), (e: unknown) => e instanceof FigmaError && e.code === 'MCP_DUMP_INCOMPLETE');
  // allowIncomplete reports instead of throwing
  const scene = normalize([replies[0], replies[2]], { allowIncomplete: true, imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) });
  assert.ok(sceneReport(scene).some((i) => i.code === 'MCP_DUMP_INCOMPLETE'));
});

test('MCP_DUMP_INCOMPLETE prints a command that names the dump: the folder as it was given, the folder itself, or a placeholder with no folder', () => {
  const root = restRoot('vlc_nesting2.json');
  const { replies } = dumpFrom(root, 'TWINFILE0001');
  const message = (o: object): string => (sceneReport(normalize([replies[0], replies[2]], { allowIncomplete: true, imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')), ...o })).find((i) => i.code === 'MCP_DUMP_INCOMPLETE') as { message: string }).message;
  assert.match(message({}), /run aeb figma mcp <dump-dir> --next until it prints complete$/);
  assert.match(message({ shownDir: 'work/dump' }), /run aeb figma mcp work\/dump --next until it prints complete$/);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-dump-'));
  (replies as { op: string }[]).forEach((r, i) => {
    if (i !== 1) writeFileSync(path.join(dir, r.op === 'plan' ? 'plan.json' : `nodes-${i}.json`), JSON.stringify(r));
  });
  assert.throws(() => normalize(dir, { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) }), (e: unknown) => e instanceof FigmaError && e.message.endsWith(`run aeb figma mcp ${dir} --next until it prints complete`));
});

test('MCP dumps: split replies are covered by their children and recorded', () => {
  const root = restRoot('vlc_nesting2.json');
  const { replies } = dumpFrom(root, 'TWINFILE0001');
  const top = (root.children ?? [])[0] as FNode;
  const split: AebDump = { aebDump: 1, extractor: 'aeb-extract 2.0', fileKey: 'TWINFILE0001', planHash: 'deadbeef', warnings: [], op: 'nodes', ids: [top.id], split: [(top.children ?? []).map((c) => c.id)], chars: 900000 };
  const scene = normalize([replies[0], split, replies[1], replies[2]], { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) });
  assert.ok(sceneReport(scene).some((i) => i.code === 'MCP_DUMP_SPLIT' && i.level === 'info'));
});

test('MCP dumps: extractor warnings are forwarded with their own code and node', () => {
  const root = restRoot('vlc_nesting2.json');
  const { replies } = dumpFrom(root, 'TWINFILE0001');
  const id = ((root.children ?? [])[0] as FNode).id;
  const warned = { ...(replies[1] as object), warnings: [`FIGMA_PLATFORM_ERROR ${id} effects: [platform] Attempted to invoke callback with invalid id`] };
  const scene = normalize([replies[0], warned, replies[2]], { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) });
  const it = sceneReport(scene).find((i) => i.code === 'FIGMA_PLATFORM_ERROR');
  assert.ok(it);
  assert.equal(it.level, 'loss');
  assert.equal(it.at, `fig:${id}`);
});

test('dumps in test/fixtures/figma/mcp/ normalize, conform to scene.schema.json and pass the AABB check', async () => {
  const base = fileURLToPath(new URL('../../test/fixtures/figma/mcp/', import.meta.url));
  assert.ok(existsSync(base), 'the captured MCP dumps are committed under test/fixtures/figma/mcp/');
  const sceneOk = await sceneValidator();
  const dirs: string[] = [];
  const find = (d: string): void => {
    for (const e of readdirSafe(d)) {
      const p = path.join(d, e);
      if (e === 'plan.json') dirs.push(d);
      else if (!e.includes('.')) find(p);
    }
  };
  find(base);
  // the four Phase 1 captures, every one complete (a partial capture must fail here, not pass with fewer nodes)
  for (const name of ['root', 'ui-card', 'feature-grid', 'motion']) assert.ok(dirs.some((d) => path.basename(d) === name), `${name} dump: ${dirs.join(', ')}`);
  for (const d of dirs) {
    const scene = normalize(d, { imgDir: mkdtempSync(path.join(os.tmpdir(), 'aeb-img-')) });
    assert.deepEqual(sceneOk(scene), [], `${d} conforms to src/figma/scene.schema.json`);
    const r = checkAabb(chainScene(scene.nodes as unknown as FNode[], 'parent'));
    assert.equal(r.errors, 0, `${d}: ${JSON.stringify(r.items.filter((i) => i.level === 'error').slice(0, 3))}`);
  }
});

function readdirSafe(d: string): string[] {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
}

/** ajv over src/figma/scene.schema.json (the frozen normalize -> importFigma contract of section 4). */
async function sceneValidator(): Promise<(v: unknown) => string[]> {
  const { Ajv2020 } = await import('ajv/dist/2020.js');
  const schema = JSON.parse(readFileSync(fileURLToPath(new URL('./scene.schema.json', import.meta.url)), 'utf8'));
  const fn = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  return (v) => (fn(v) ? [] : (fn.errors ?? []).slice(0, 5).map((e) => `${e.instancePath} ${e.message}`));
}

test('every REST fixture normalizes to a scene that conforms to scene.schema.json', async () => {
  const sceneOk = await sceneValidator();
  const restDir = fileURLToPath(new URL('../../test/fixtures/figma/rest/', import.meta.url));
  let n = 0;
  for (const f of readdirSync(restDir).filter((x) => x.endsWith('.json'))) {
    let scene;
    try {
      scene = normalize(path.join(restDir, f), { fileKey: 'FIXTURE0001' });
    } catch {
      continue; // a non-nodes file (the property catalogue) is refused by normalize itself
    }
    assert.deepEqual(sceneOk(scene), [], f);
    n++;
  }
  assert.ok(n >= 8, `${n} REST fixtures validated`);
});
