// Fix round 2, the REST client on hostile networks (section 15): the token never follows a redirect, proxy credentials
// with '/', '@', '#', '?' or ':' never leak into a message, an https:// proxy is probed over TLS on 443, and a proxy with
// no undici to honour it refuses instead of connecting directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { FigmaError } from './errors.ts';
import { get, makeDispatcher, redactProxy, scrubProxy, type HttpContext } from './rest/http.ts';
import { UNDICI_SKIP } from '../cli/test-util.ts';

async function server(handler: http.RequestListener): Promise<{ port: number; close: () => Promise<void> }> {
  const s = http.createServer(handler);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  return { port: (s.address() as { port: number }).port, close: () => new Promise<void>((r) => s.close(() => r())) };
}

test('X-Figma-Token is never sent to the target of a redirect (real undici fetch, two local servers)', { skip: UNDICI_SKIP }, async () => {
  const seen: (string | undefined)[] = [];
  const second = await server((req, res) => {
    seen.push(req.headers['x-figma-token'] as string | undefined);
    res.end('{}');
  });
  const first = await server((_req, res) => {
    res.writeHead(302, { location: `http://localhost:${second.port}/login` });
    res.end();
  });
  try {
    const undici = (await import('undici')) as unknown as { fetch: HttpContext['fetchImpl'] };
    const ctx: HttpContext = { fetchImpl: undici.fetch, token: 'PAT_SECRET', sleep: async () => {}, maxRetryWaitMs: 0 };
    await assert.rejects(get(ctx, `http://127.0.0.1:${first.port}/v1/files/x`, { tier: 1 }), (e: unknown) => {
      assert.ok(e instanceof FigmaError);
      assert.equal(e.code, 'FIGMA_HTTP_ERROR');
      assert.match(e.message, new RegExp(`redirect to http://localhost:${second.port}`));
      assert.doesNotMatch(e.message, /PAT_SECRET|\/login/);
      return true;
    });
    assert.deepEqual(seen, [], 'the second server never saw a request carrying the token');
    // a token-less download (image bytes from Figma's CDN) still follows redirects
    const res = await get(ctx, `http://127.0.0.1:${first.port}/img`, { tier: 1, auth: false });
    assert.equal(res.status, 200);
    assert.deepEqual(seen, [undefined]);
  } finally {
    await first.close();
    await second.close();
  }
});

test('proxy credentials are redacted up to the last @, whatever the password holds', () => {
  for (const pass of ['p@ss', 'hunter/2', 'a#b?c', 'x:y:z', 'p@ss/w#rd?:@']) {
    const raw = `http://alice:${pass}@127.0.0.1:38409`;
    assert.equal(redactProxy(raw), 'http://<credentials>@127.0.0.1:38409', raw);
    const text = `bad proxy ${raw}: Invalid URL alice:${pass} (${encodeURIComponent(pass)})`;
    const scrubbed = scrubProxy(text, [raw]);
    assert.ok(!scrubbed.includes(pass), scrubbed);
  }
  assert.equal(redactProxy('host:3128'), 'host:3128');
  assert.equal(redactProxy('user:pw@host:3128'), '<credentials>@host:3128');
});

test('an unusable proxy value is PROXY_CONFIG_INVALID with no credential in the message or the data', async () => {
  const raw = 'http://alice:hunter/2@127.0.0.1:38409';
  await assert.rejects(makeDispatcher(undefined, { HTTPS_PROXY: raw }), (e: unknown) => {
    assert.ok(e instanceof FigmaError);
    assert.equal(e.code, 'PROXY_CONFIG_INVALID');
    const all = JSON.stringify({ m: e.message, items: (e as unknown as { items?: unknown }).items });
    assert.ok(!all.includes('hunter'), all);
    assert.match(e.message, /<credentials>@127\.0\.0\.1:38409/);
    return true;
  });
});

test('the CONNECT probe speaks TLS to an https:// proxy and defaults its port to 443', async () => {
  const { probeConnect } = await import('./rest/http.ts');
  // a plain-HTTP listener on the given port: an https probe must fail the TLS handshake, never send the CONNECT in clear
  const seen: string[] = [];
  const s = http.createServer();
  s.on('connect', (req, sock) => {
    seen.push(String(req.headers['proxy-authorization'] ?? ''));
    sock.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as { port: number }).port;
  try {
    const plain = await probeConnect(`http://u:p@127.0.0.1:${port}`);
    assert.ok('status' in plain && plain.status === 407, JSON.stringify(plain));
    const secure = await probeConnect(`https://u:p@127.0.0.1:${port}`, 'api.figma.com:443', 2000);
    assert.ok('error' in secure, JSON.stringify(secure));
    assert.equal(seen.length, 1, 'the https probe sent no clear-text CONNECT with credentials');
  } finally {
    await new Promise<void>((r) => s.close(() => r()));
  }
});

test('a command that reaches api.figma.com refuses on a Node older than the bundled undici needs', async () => {
  const { nodeTooOldForFigma } = await import('../cli/system-ca.ts');
  assert.match(nodeTooOldForFigma(['figma', 'fetch', 'K'], '20.18.0') ?? '', /Node 22\.19 or newer/);
  assert.match(nodeTooOldForFigma(['doctor', '--figma'], '22.12.0') ?? '', /22\.19/);
  assert.equal(nodeTooOldForFigma(['figma', 'fetch', 'K'], '22.19.0'), null);
  assert.equal(nodeTooOldForFigma(['figma', 'mcp'], '20.0.0'), null, 'the MCP path never reaches the network');
  const { main } = await import('../cli/main.ts');
  let err = '';
  const code = await main(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2'], { stdout: () => {}, stderr: (s: string) => (err += s), cwd: process.cwd(), env: { AEB_NODE_VERSION: '20.18.0' } } as never);
  assert.equal(code, 2);
  assert.match(err, /NODE_TOO_OLD/);
  // help never reaches the network, so it prints on any Node the CLI supports
  let out = '';
  const help = await main(['figma', 'fetch', '--help'], { stdout: (s: string) => (out += s), stderr: () => {}, cwd: process.cwd(), env: { AEB_NODE_VERSION: '20.18.0' } } as never);
  assert.equal(help, 0);
  assert.match(out, /^usage: aeb figma fetch/);
});

test('two ledger writers that loaded the same state both count: spend re-reads the ledger inside its lock', async () => {
  const { mkdtempSync, existsSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadLedger, restEntry, saveLedger, spend, mcpAdd } = await import('./rest/ledger.ts');
  const home = mkdtempSync(path.join(os.tmpdir(), 'aeb-ledger-'));
  const seed = loadLedger(home);
  restEntry(seed, 'u|low|2026-10', 'low', 6);
  saveLedger(home, seed);
  const a = loadLedger(home);
  const b = loadLedger(home);
  spend(home, a, 'u|low|2026-10', 1);
  spend(home, b, 'u|low|2026-10', 1);
  assert.equal(loadLedger(home).rest['u|low|2026-10']?.tier1, 2, 'neither count was lost to the last writer');
  assert.equal(b.rest['u|low|2026-10']?.tier1, 2, 'the caller sees the fresh count');
  mcpAdd(home, 'u', 1, { source: 'default' }, new Date('2026-10-28T00:00:00Z'));
  mcpAdd(home, 'u', 2, { source: 'default' }, new Date('2026-10-28T00:00:00Z'));
  assert.equal(loadLedger(home).mcp['u|2026-10']?.calls, 3);
  assert.ok(!existsSync(path.join(home, '.aeb', 'figma-ledger.json.lock')), 'the lock is released');
});
