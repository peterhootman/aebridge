// The REST client with a mocked fetch (no network), a temporary HOME and a temporary working directory: token sources, the
// ledger counted before each request, the cache, batching, BUDGET_BLOCKED, Retry-After, the Tier 1 'low' rule, the split
// plan, image maps and bytes, the 407 classification, node id validation, and the token never reaching a message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FetchOptions, ReportItem } from '../ir/types.ts';
import { FigmaError } from './errors.ts';
import { normalizeNodeId, normalizeNodeIds, parseFigmaRef } from './ids.ts';
import { batchIds, figmaFetch, nodesCacheName, readToken } from './rest/client.ts';
import type { FetchLike } from './rest/http.ts';
import { ledgerStatus, loadLedger, mcpAdd, mcpCheck, parsePlanInfo, restCap } from './rest/ledger.ts';
import { UNDICI_SKIP } from '../cli/test-util.ts';

const TOKEN = 'figd_SECRET_TOKEN_1234567890';
const KEY = 'AbCdEf123456';
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

interface Call {
  url: string;
  headers: Record<string, string>;
}

function res(status: number, body: unknown, headers: Record<string, string> = {}): Awaited<ReturnType<FetchLike>> {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const bytes = body instanceof Uint8Array ? body : Buffer.from(text);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => text,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

function nodesBody(ids: string[], image = false): unknown {
  const nodes: Record<string, unknown> = {};
  for (const id of ids) {
    nodes[id] = { document: { id, name: `n${id}`, type: 'FRAME', relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 10, y: 10 }, absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 }, fills: image ? [{ type: 'IMAGE', imageRef: 'img1', scaleMode: 'FILL' }] : [], children: [] } };
  }
  return { name: 'file', version: '777', nodes };
}

/** A scripted Figma: /me, /meta, /nodes, /images and an S3 host; `script` overrides by URL substring. */
function figma(calls: Call[], script: { match: string; respond: () => Awaited<ReturnType<FetchLike>> }[] = [], opts: { image?: boolean } = {}): FetchLike {
  return async (url, init) => {
    calls.push({ url, headers: init.headers ?? {} });
    const hit = script.find((s) => url.includes(s.match));
    if (hit) {
      script.splice(script.indexOf(hit), 1);
      return hit.respond();
    }
    if (url.endsWith('/v1/me')) return res(200, { id: 'user-1', handle: 'pete' });
    if (url.includes('/meta')) return res(200, { file: { version: '777', name: 'file' } });
    if (url.includes('/nodes?')) {
      const ids = (new URL(url).searchParams.get('ids') ?? '').split(',');
      return res(200, nodesBody(ids, opts.image));
    }
    if (url.includes('/images')) return res(200, { meta: { images: { img1: 'https://s3.example/img1' } } });
    if (url.startsWith('https://s3.example/')) return res(200, PNG);
    return res(404, 'not found');
  };
}

function env(home: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { HOME: home, FIGMA_TOKEN: TOKEN, ...extra };
}

function dirs(): { home: string; cwd: string } {
  return { home: mkdtempSync(path.join(os.tmpdir(), 'aeb-home-')), cwd: mkdtempSync(path.join(os.tmpdir(), 'aeb-cwd-')) };
}

function opts(extra: Partial<FetchOptions> = {}): FetchOptions {
  return { fileKey: KEY, nodeIds: ['1:2'], dryRun: false, fetch: true, rasters: false, ...extra };
}

test('a fetch spends /me and /meta (Tier 3) and one Tier 1 nodes call, counted in the ledger, cached by id list', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const report: ReportItem[] = [];
  const r = await figmaFetch(opts({ nodeIds: ['1-2', '3:4'] }), { fetchImpl: figma(calls), home, cwd, env: env(home), report });
  assert.equal(r.version, '777');
  assert.deepEqual(r.spent, { tier1: 1, tier2: 0, tier3: 2 });
  assert.equal(r.remaining, 5);
  assert.ok(existsSync(r.nodesPath));
  assert.equal(path.basename(r.nodesPath), nodesCacheName(['1:2', '3:4']));
  assert.ok(r.nodesPath.includes(path.join('.aeb', 'cache', 'figma', KEY, '777')));
  const nodesCall = calls.find((c) => c.url.includes('/nodes?')) as Call;
  assert.equal(new URL(nodesCall.url).searchParams.get('ids'), '1:2,3:4');
  assert.equal(new URL(nodesCall.url).searchParams.get('geometry'), 'paths');
  assert.equal(nodesCall.headers['X-Figma-Token'], TOKEN);
  const ledger = loadLedger(home);
  const entry = Object.values(ledger.rest)[0];
  assert.equal(entry?.tier1, 1);
  assert.equal(entry?.tier3, 2);
  assert.ok(!JSON.stringify(ledger).includes(TOKEN), 'the token is never stored');
  // second run: /me cached in the ledger, /meta again, nodes from the cache
  const calls2: Call[] = [];
  const r2 = await figmaFetch(opts({ nodeIds: ['1:2', '3:4'] }), { fetchImpl: figma(calls2), home, cwd, env: env(home) });
  assert.deepEqual(r2.spent, { tier1: 0, tier2: 0, tier3: 1 });
  assert.ok(!calls2.some((c) => c.url.includes('/nodes?') || c.url.endsWith('/v1/me')));
});

test('--rasters is not built: it requests no image, says so as a warn, and its advice does not send the reader round again', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const report: ReportItem[] = [];
  await figmaFetch(opts({ rasters: true }), { fetchImpl: figma(calls), home, cwd, env: env(home), report });
  assert.ok(!calls.some((c) => /\/v1\/images\//.test(c.url)), calls.map((c) => c.url).join(' '));
  const row = report.find((i) => i.code === 'FIGMA_RASTERS_DEFERRED');
  assert.equal(row?.level, 'warn');
  assert.match(row?.message ?? '', /^--rasters is not built: nothing calls GET \/v1\/images, so this fetch changed nothing for it\. A reference raster comes from an MCP dump planned with its ids: aeb figma mcp <dump-dir> --op plan --file-key \S+ --roots 1:2 --raster-ids <ids>$/);
  assert.doesNotMatch(row?.message ?? '', /fetch again|aeb figma fetch/);
});

test('--rasters on a URL names the key and the roots the URL gave, not the URL: the hint is pasted as it stands', async () => {
  const { home, cwd } = dirs();
  const report: ReportItem[] = [];
  await figmaFetch(opts({ fileKey: `https://www.figma.com/design/${KEY}/x?node-id=1-2`, nodeIds: [], rasters: true }), { fetchImpl: figma([]), home, cwd, env: env(home), report });
  const message = report.find((i) => i.code === 'FIGMA_RASTERS_DEFERRED')?.message ?? '';
  assert.ok(message.endsWith(`--file-key ${KEY} --roots 1:2 --raster-ids <ids>`), message);
  assert.doesNotMatch(message, /https?:/);
});

test('--rasters with nodes both in a URL and in --nodes prints them all, and a bare key prints as it came', async () => {
  const { home, cwd } = dirs();
  const report: ReportItem[] = [];
  await figmaFetch(opts({ fileKey: `https://www.figma.com/design/${KEY}/x?node-id=1-2`, nodeIds: ['3:4'], rasters: true }), { fetchImpl: figma([]), home, cwd, env: env(home), report });
  assert.match(report.find((i) => i.code === 'FIGMA_RASTERS_DEFERRED')?.message ?? '', /--roots 1:2,3:4 --raster-ids <ids>$/);
  const bare: ReportItem[] = [];
  await figmaFetch(opts({ rasters: true }), { fetchImpl: figma([]), home, cwd, env: env(home), report: bare });
  assert.ok((bare.find((i) => i.code === 'FIGMA_RASTERS_DEFERRED')?.message ?? '').endsWith(`--file-key ${KEY} --roots 1:2 --raster-ids <ids>`));
});

test('--rasters keeps an instance id one word: a semicolon would end the printed command', async () => {
  const { home, cwd } = dirs();
  const report: ReportItem[] = [];
  await figmaFetch(opts({ nodeIds: ['I1:2;3:4'], rasters: true }), { fetchImpl: figma([]), home, cwd, env: env(home), report });
  assert.ok((report.find((i) => i.code === 'FIGMA_RASTERS_DEFERRED')?.message ?? '').endsWith(`--file-key ${KEY} --roots "I1:2;3:4" --raster-ids <ids>`), JSON.stringify(report));
});

test('--version pins the cache and skips /meta', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const r = await figmaFetch(opts({ version: '42' }), { fetchImpl: figma(calls), home, cwd, env: env(home) });
  assert.equal(r.version, '42');
  assert.ok(!calls.some((c) => c.url.includes('/meta')));
  assert.equal(new URL((calls.find((c) => c.url.includes('/nodes?')) as Call).url).searchParams.get('version'), '42');
});

test('ids are batched by count and URL length; each batch is one Tier 1 call and the result is merged', async () => {
  assert.deepEqual(batchIds(['1:1', '1:2', '1:3'], 2).map((b) => b.length), [2, 1]);
  assert.equal(batchIds(Array.from({ length: 1000 }, (_, i) => `${i}:${i}`), 1000, 200).length > 1, true);
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const r = await figmaFetch(opts({ nodeIds: ['1:1', '1:2', '1:3'], idsPerRequest: 2 }), { fetchImpl: figma(calls), home, cwd, env: env(home) });
  assert.equal(r.spent.tier1, 2);
  const merged = JSON.parse(readFileSync(r.nodesPath, 'utf8')) as { nodes: Record<string, unknown> };
  assert.deepEqual(Object.keys(merged.nodes).sort(), ['1:1', '1:2', '1:3']);
});

test('the monthly Tier 1 cap (6) refuses with BUDGET_BLOCKED before anything is sent; a paid seat has no monthly cap', async () => {
  const { home, cwd } = dirs();
  for (let i = 0; i < 6; i++) await figmaFetch(opts({ nodeIds: [`1:${i + 10}`] }), { fetchImpl: figma([]), home, cwd, env: env(home) });
  const calls: Call[] = [];
  await assert.rejects(figmaFetch(opts({ nodeIds: ['1:99'] }), { fetchImpl: figma(calls), home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'BUDGET_BLOCKED');
  assert.ok(!calls.some((c) => c.url.includes('/nodes?')));
  const paid = await figmaFetch(opts({ nodeIds: ['1:99'], seat: 'full', plan: 'org' }), { fetchImpl: figma([]), home, cwd, env: env(home) });
  assert.equal(paid.remaining, 'unknown');
  assert.equal(paid.spent.tier1, 1);
});

test('L-98: BUDGET_BLOCKED names the fetch by name with --plan-info and the real key and ids, since aeb import figma takes neither --plan-info nor --seat', async () => {
  const { home, cwd } = dirs();
  for (let i = 0; i < 6; i++) await figmaFetch(opts({ nodeIds: [`1:${i + 10}`] }), { fetchImpl: figma([]), home, cwd, env: env(home) });
  const blocked = async (): Promise<string> => {
    try {
      await figmaFetch(opts({ nodeIds: ['1:99'] }), { fetchImpl: figma([]), home, cwd, env: env(home) });
    } catch (e) {
      if (e instanceof FigmaError && e.code === 'BUDGET_BLOCKED') return e.message;
      throw e;
    }
    throw new Error('it fetched');
  };
  const message = await blocked();
  assert.ok(message.includes(`aeb figma fetch ${KEY} --nodes 1:99 --plan-info whoami.json`), message);
  assert.ok(message.includes(`aeb figma mcp <dump-dir> --op plan --file-key ${KEY} --roots 1:99`), message);
  assert.doesNotMatch(message, /--seat|or pass --plan-info/);
});

test('L-98: the same way out where the ledger itself refuses, past a count another process spent while this one read /meta', async () => {
  const { home, cwd } = dirs();
  await figmaFetch(opts({ nodeIds: ['1:10'] }), { fetchImpl: figma([]), home, cwd, env: env(home) });
  const spent = (): void => {
    const file = path.join(home, '.aeb', 'figma-ledger.json');
    const ledger = JSON.parse(readFileSync(file, 'utf8')) as { rest: Record<string, { tier1: number }> };
    for (const entry of Object.values(ledger.rest)) entry.tier1 = 6;
    writeFileSync(file, JSON.stringify(ledger));
  };
  const late = figma([], [{ match: '/meta', respond: () => (spent(), res(200, { file: { version: '777', name: 'file' } })) }]);
  await assert.rejects(figmaFetch(opts({ nodeIds: ['1:99'] }), { fetchImpl: late, home, cwd, env: env(home) }), (e: unknown) => {
    assert.ok(e instanceof FigmaError && e.code === 'BUDGET_BLOCKED', String(e));
    assert.ok(e.message.startsWith('the monthly Tier 1 budget is spent (6 of 6)'), e.message);
    assert.ok(e.message.includes(`aeb figma fetch ${KEY} --nodes 1:99 --plan-info whoami.json`), e.message);
    return true;
  });
});

test('a cache miss without --fetch is BUDGET_BLOCKED; --dry-run spends nothing', async () => {
  const { home, cwd } = dirs();
  await assert.rejects(figmaFetch(opts({ fetch: false }), { fetchImpl: figma([]), home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'BUDGET_BLOCKED');
  const calls: Call[] = [];
  const report: ReportItem[] = [];
  const r = await figmaFetch(opts({ dryRun: true }), { fetchImpl: figma(calls), home, cwd, env: env(home), report });
  assert.equal(r.spent.tier1, 0);
  assert.ok(report.some((i) => i.code === 'FIGMA_DRY_RUN'));
  assert.ok(!calls.some((c) => c.url.includes('/nodes?')));
});

test('a dry run with a token sends the /meta version check and says it did; a pinned version sends nothing, and --rasters warns on either', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const report: ReportItem[] = [];
  const r = await figmaFetch(opts({ dryRun: true, rasters: true }), { fetchImpl: figma(calls), home, cwd, env: env(home), report });
  assert.deepEqual(calls.map((c) => new URL(c.url).pathname.split('/').pop()), ['meta']);
  assert.equal(r.spent.tier3, 1);
  assert.match(report.find((i) => i.code === 'FIGMA_DRY_RUN')?.message ?? '', /1 Tier 3 \/meta, already sent to read the version/);
  assert.ok(report.some((i) => i.code === 'FIGMA_RASTERS_DEFERRED'));
  const pinned: Call[] = [];
  const rows: ReportItem[] = [];
  await figmaFetch(opts({ dryRun: true, version: '7' }), { fetchImpl: figma(pinned), home, cwd, env: env(home), report: rows });
  assert.deepEqual(pinned, []);
  assert.match(rows.find((i) => i.code === 'FIGMA_DRY_RUN')?.message ?? '', /1 Tier 3 \/meta \(skipped: version pinned\)/);
  assert.ok(!rows.some((i) => i.code === 'FIGMA_RASTERS_DEFERRED'), 'control: no flag, no row');
});

test('429 with Retry-After on a Tier 3 call is retried (counted twice); Tier 1 of type low is not retried', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const slept: number[] = [];
  const script = [{ match: '/meta', respond: () => res(429, 'slow down', { 'retry-after': '2', 'x-figma-rate-limit-type': 'high', 'x-figma-plan-tier': 'enterprise' }) }];
  const r = await figmaFetch(opts(), { fetchImpl: figma(calls, script), home, cwd, env: env(home), sleep: async (ms) => void slept.push(ms) });
  assert.deepEqual(slept, [2000]);
  assert.equal(r.spent.tier3, 3);
  const { home: h2, cwd: c2 } = dirs();
  const script2 = [{ match: '/nodes?', respond: () => res(429, 'monthly limit', { 'retry-after': '5', 'x-figma-rate-limit-type': 'low', 'x-figma-upgrade-link': 'https://figma.example/upgrade' }) }];
  await assert.rejects(figmaFetch(opts(), { fetchImpl: figma([], script2), home: h2, cwd: c2, env: env(h2), sleep: async () => undefined }), (e: unknown) => e instanceof FigmaError && e.code === 'RATE_LIMITED');
  const ledger = loadLedger(h2);
  assert.equal(Object.values(ledger.rest)[0]?.tier1, 1, 'a 429 still consumes');
  assert.equal(Object.values(ledger.headers)[0]?.rateLimitType, 'low');
});

test('400 Request too large and 504 are not retried: BUDGET_SPLIT_REQUIRED with a split plan', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const script = [{ match: '/nodes?', respond: () => res(400, { status: 400, err: 'Request too large' }) }];
  await assert.rejects(figmaFetch(opts({ nodeIds: ['1:2', '1:3'] }), { fetchImpl: figma(calls, script), home, cwd, env: env(home) }), (e: unknown) => {
    assert.ok(e instanceof FigmaError && e.code === 'BUDGET_SPLIT_REQUIRED');
    assert.deepEqual((e.items[0]?.data as { split: string[][] }).split, [['1:2'], ['1:3']]);
    assert.equal(e.items[0]?.message, e.message, 'the CLI prints the item, so the item carries the plan');
    assert.match(e.items[0]?.message ?? '', /Request too large for 2 id\(s\); not retried\. Split into 2 request\(s\).*: 1:2 \| 1:3$/);
    return true;
  });
  assert.equal(calls.filter((c) => c.url.includes('/nodes?')).length, 1);
});

test('image fills: one Tier 2 map (cached 14 days) and the bytes from its URLs, without the token', async () => {
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  const r = await figmaFetch(opts(), { fetchImpl: figma(calls, [], { image: true }), home, cwd, env: env(home) });
  assert.equal(r.spent.tier2, 1);
  assert.ok(r.imagesPath && existsSync(r.imagesPath));
  assert.deepEqual(readdirSync(r.imgDir as string), ['img1.png']);
  const s3 = calls.find((c) => c.url.startsWith('https://s3.example/')) as Call;
  assert.equal(s3.headers['X-Figma-Token'], undefined);
});

test('a 407 naming NTLM is PROXY_AUTH_UNSUPPORTED; a bare 407 is PROXY_AUTH_REQUIRED', async () => {
  const { home, cwd } = dirs();
  const ntlm = [{ match: '/v1/me', respond: () => res(407, '', { 'proxy-authenticate': 'NTLM, Negotiate' }) }];
  await assert.rejects(figmaFetch(opts(), { fetchImpl: figma([], ntlm), home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'PROXY_AUTH_UNSUPPORTED');
  const basic = [{ match: '/v1/me', respond: () => res(407, '', { 'proxy-authenticate': 'Basic realm="corp"' }) }];
  await assert.rejects(figmaFetch(opts(), { fetchImpl: figma([], basic), home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'PROXY_AUTH_REQUIRED' && /HTTPS_PROXY=https:\/\/user:pass@host:port/.test(e.message));
  const thrown: FetchLike = async () => {
    throw new Error('Proxy response (407) !== 200 when HTTP Tunneling');
  };
  await assert.rejects(figmaFetch(opts(), { fetchImpl: thrown, home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'PROXY_AUTH_REQUIRED');
});

test('the token never appears in an error or a report, even when the server echoes it', async () => {
  const { home, cwd } = dirs();
  const echo = [{ match: '/nodes?', respond: () => res(500, `bad token ${TOKEN}`) }];
  const report: ReportItem[] = [];
  await assert.rejects(figmaFetch(opts(), { fetchImpl: figma([], echo), home, cwd, env: env(home), report }), (e: unknown) => {
    assert.ok(e instanceof FigmaError);
    assert.ok(!e.message.includes(TOKEN), e.message);
    assert.ok(!JSON.stringify(e.items).includes(TOKEN));
    return true;
  });
  assert.ok(!JSON.stringify(report).includes(TOKEN));
  const failing: FetchLike = async (url, init) => {
    throw new Error(`connect failed for ${url} with ${JSON.stringify(init.headers)}`);
  };
  await assert.rejects(figmaFetch(opts(), { fetchImpl: failing, home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && !e.message.includes(TOKEN));
});

test('token sources: FIGMA_TOKEN first, then ~/.aeb/token (a group-readable file is reported); none is FIGMA_TOKEN', async () => {
  const { home, cwd } = dirs();
  mkdirSync(path.join(home, '.aeb'), { recursive: true });
  writeFileSync(path.join(home, '.aeb', 'token'), 'figd_from_file\n');
  chmodSync(path.join(home, '.aeb', 'token'), 0o644);
  const report: ReportItem[] = [];
  assert.equal(readToken({}, home, report), 'figd_from_file');
  if (process.platform !== 'win32') assert.ok(report.some((i) => i.code === 'FIGMA_TOKEN'));
  assert.equal(readToken({ FIGMA_TOKEN: 'figd_env' }, home, []), 'figd_env');
  const empty = mkdtempSync(path.join(os.tmpdir(), 'aeb-home-'));
  await assert.rejects(figmaFetch(opts(), { fetchImpl: figma([]), home: empty, cwd, env: { HOME: empty } }), (e: unknown) => e instanceof FigmaError && e.code === 'FIGMA_TOKEN');
});

test('node ids are normalized at the boundary and validated before any URL is built', async () => {
  assert.equal(normalizeNodeId('12-34'), '12:34');
  assert.equal(normalizeNodeId('I12-3;4-5'), 'I12:3;4:5');
  assert.equal(normalizeNodeId('I12%3A3%3B4%3A5'), 'I12:3;4:5');
  assert.deepEqual(normalizeNodeIds('1:2, 1-2,3:4'), ['1:2', '3:4']);
  assert.throws(() => normalizeNodeId('1:2&x=1'), (e: unknown) => e instanceof FigmaError && e.code === 'FIGMA_NODE_ID_INVALID');
  assert.deepEqual(parseFigmaRef(`https://www.figma.com/design/${KEY}/Name?node-id=12-34&t=x`), { fileKey: KEY, nodeIds: ['12:34'] });
  assert.throws(() => parseFigmaRef('../etc'), (e: unknown) => e instanceof FigmaError && e.code === 'FIGMA_FILE_KEY_INVALID');
  const { home, cwd } = dirs();
  const calls: Call[] = [];
  await assert.rejects(figmaFetch(opts({ nodeIds: ['1:2;drop'] }), { fetchImpl: figma(calls), home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'FIGMA_NODE_ID_INVALID');
  assert.equal(calls.length, 0);
});

test('plan info: whoami.json, seat flags; the MCP ledger counts calls and refuses past the cap', () => {
  assert.deepEqual(restCap(parsePlanInfo({ plan: "Peter's team", tier: 'pro', seat: 'Full', role: 'admin' })), { planKey: 'pro-full', cap: null });
  assert.deepEqual(restCap(parsePlanInfo({ tier: 'starter', seat: 'view' })), { planKey: 'starter-view', cap: 6 });
  assert.deepEqual(restCap({ source: 'default' }), { planKey: 'low', cap: 6 });
  const home = mkdtempSync(path.join(os.tmpdir(), 'aeb-home-'));
  const now = new Date('2026-10-28T12:00:00Z');
  const low = { source: 'default' } as const;
  mcpAdd(home, 'u', 15, low, now);
  assert.equal(ledgerStatus(home, 'u', low, now).mcp.spent, 15);
  assert.equal(mcpCheck(home, 'u', 5, low, now), 5);
  assert.throws(() => mcpCheck(home, 'u', 6, low, now), (e: unknown) => e instanceof FigmaError && e.code === 'MCP_CALL_BUDGET');
  const paid = parsePlanInfo({ tier: 'org', seat: 'dev' });
  mcpAdd(home, 'p', 199, paid, now);
  assert.throws(() => mcpCheck(home, 'p', 2, paid, now), (e: unknown) => e instanceof FigmaError && e.code === 'MCP_CALL_BUDGET');
  assert.equal(mcpCheck(home, 'p', 1, paid, new Date('2026-10-29T12:00:00Z')), 200);
});

/** A local fake proxy: every CONNECT is answered by `answer` (the test/doctor 407 responder of section 9.3). */
async function fakeProxy(answer: string): Promise<{ port: number; close: () => Promise<void>; seen: string[] }> {
  const net = await import('node:net');
  const seen: string[] = [];
  const server = net.createServer((sock) => {
    sock.once('data', (d) => {
      seen.push(d.toString('latin1').split('\r\n')[0] ?? '');
      sock.end(answer);
    });
    sock.on('error', () => {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { port, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('the real undici fetch through a scheme-less HTTPS_PROXY that answers 407 NTLM is PROXY_AUTH_UNSUPPORTED', { skip: UNDICI_SKIP }, async () => {
  const p = await fakeProxy('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: NTLM\r\nProxy-Authenticate: Negotiate\r\nContent-Length: 0\r\n\r\n');
  try {
    const { home, cwd } = dirs();
    // host:port without a scheme (the curl form): the proxy must still be used, never a direct connection
    await assert.rejects(figmaFetch(opts(), { home, cwd, env: env(home, { HTTPS_PROXY: `127.0.0.1:${p.port}` }), maxRetryWaitMs: 0 }), (e: unknown) => e instanceof FigmaError && e.code === 'PROXY_AUTH_UNSUPPORTED');
    assert.ok(p.seen.some((l) => l.startsWith('CONNECT api.figma.com:443')), JSON.stringify(p.seen));
  } finally {
    await p.close();
  }
  const b = await fakeProxy('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="corp"\r\nContent-Length: 0\r\n\r\n');
  try {
    const { home, cwd } = dirs();
    await assert.rejects(figmaFetch(opts(), { home, cwd, env: env(home, { HTTPS_PROXY: `http://127.0.0.1:${b.port}` }) }), (e: unknown) => e instanceof FigmaError && e.code === 'PROXY_AUTH_REQUIRED');
  } finally {
    await b.close();
  }
});

test('proxy settings: scheme-less values get http://, NO_PROXY applies, HTTP_PROXY is the https fallback, TLS causes are named', async () => {
  const { effectiveProxy, normalizeProxy, errorChain, caExportHelp } = await import('./rest/http.ts');
  assert.equal(normalizeProxy('localhost:3128'), 'http://localhost:3128');
  assert.equal(normalizeProxy('https://p:1'), 'https://p:1');
  assert.deepEqual(effectiveProxy({ HTTP_PROXY: 'corp:8080' }).url, 'http://corp:8080');
  assert.equal(effectiveProxy({ HTTPS_PROXY: 'corp:8080', NO_PROXY: '.figma.com' }).url, undefined);
  const err = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('unable to get local issuer certificate'), { code: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' }) });
  assert.deepEqual(errorChain(err).map((c) => c.code ?? ''), ['', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY']);
  assert.match(caExportHelp('darwin'), /security find-certificate/);
  assert.match(caExportHelp('darwin'), /^mkdir -p ~\/\.aeb && security /, 'L-98: > fails on a machine that has not made the folder');
  assert.match(caExportHelp('linux'), /^mkdir -p ~\/\.aeb && cat /);
  assert.match(caExportHelp('win32'), /certmgr|certutil/);
  const { home, cwd } = dirs();
  const tlsFail: FetchLike = async () => {
    throw err;
  };
  await assert.rejects(figmaFetch(opts(), { fetchImpl: tlsFail, home, cwd, env: env(home) }), (e: unknown) => e instanceof FigmaError && e.code === 'FIGMA_TLS_UNTRUSTED' && /--ca-file/.test(e.message) && /Node's own --use-system-ca/.test(e.message) && !/Run with --use-system-ca/.test(e.message));
});
