// Section 9.3, test/doctor: a TLS-inspecting proxy. A local CONNECT proxy terminates TLS with a self-signed certificate
// for api.figma.com (mitm-cert.pem, generated once for this test, valid for 100 years) and answers the decrypted
// requests itself. With the real bundled undici fetch: without the certificate the REST client reports
// FIGMA_TLS_UNTRUSTED (with the --ca-file export commands), `aeb doctor --figma --file` says the same, and with
// --ca-file pointing at the certificate the request goes through the proxy and reaches the "inspected" API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReportItem } from '../../src/ir/index.ts';
import { FigmaError } from '../../src/figma/errors.ts';
import { figmaFetch } from '../../src/figma/rest/client.ts';
import { run, UNDICI_SKIP } from '../../src/cli/test-util.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CERT = path.join(HERE, 'mitm-cert.pem');
const KEY = 'AbCdEfGhIjKlMnOp';
const TOKEN = 'figd_TEST_TOKEN_NOT_REAL';

async function mitmProxy(): Promise<{ port: number; seen: { path: string; token: string | undefined }[]; close: () => Promise<void> }> {
  const seen: { path: string; token: string | undefined }[] = [];
  const inner = https.createServer({ key: readFileSync(path.join(HERE, 'mitm-key.pem')), cert: readFileSync(CERT) }, (req, res) => {
    seen.push({ path: req.url ?? '', token: req.headers['x-figma-token'] as string | undefined });
    res.setHeader('content-type', 'application/json');
    if ((req.url ?? '').startsWith('/v1/me')) res.end(JSON.stringify({ id: 'u-mitm', handle: 'mitm' }));
    else if ((req.url ?? '').includes('/meta')) res.end(JSON.stringify({ file: { version: '77', name: 'f' } }));
    else res.end(JSON.stringify({ name: 'f', version: '77', nodes: { '1:2': { document: { id: '1:2', name: 'F', type: 'FRAME', children: [] } } } }));
  });
  const proxy = http.createServer();
  const sockets = new Set<import('node:net').Socket>();
  proxy.on('connect', (_req, socket) => {
    sockets.add(socket as import('node:net').Socket);
    socket.on('error', () => {});
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    inner.emit('connection', socket);
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()));
  const port = (proxy.address() as { port: number }).port;
  const close = async (): Promise<void> => {
    for (const s of sockets) s.destroy();
    proxy.closeAllConnections();
    inner.close();
    await new Promise<void>((r) => proxy.close(() => r()));
  };
  return { port, seen, close };
}

const dirs = () => ({ home: mkdtempSync(path.join(os.tmpdir(), 'aeb-mitm-home-')), cwd: mkdtempSync(path.join(os.tmpdir(), 'aeb-mitm-cwd-')) });

test('through an inspecting proxy with an untrusted certificate the fetch is FIGMA_TLS_UNTRUSTED, and --ca-file trusts it', { skip: UNDICI_SKIP }, async () => {
  const p = await mitmProxy();
  try {
    const env = (home: string): NodeJS.ProcessEnv => ({ HOME: home, AEB_HOME: home, FIGMA_TOKEN: TOKEN, HTTPS_PROXY: `http://127.0.0.1:${p.port}` });
    const a = dirs();
    await assert.rejects(figmaFetch({ fileKey: KEY, nodeIds: ['1:2'], dryRun: false, fetch: true, rasters: false }, { home: a.home, cwd: a.cwd, env: env(a.home), maxRetryWaitMs: 0 }), (e: unknown) => {
      assert.ok(e instanceof FigmaError, String(e));
      assert.equal(e.code, 'FIGMA_TLS_UNTRUSTED', e.message);
      assert.match(e.message, /--ca-file|--use-system-ca/);
      assert.doesNotMatch(e.message, new RegExp(TOKEN));
      return true;
    });
    assert.equal(p.seen.length, 0, 'nothing was sent over the untrusted connection');
    const b = dirs();
    const report: ReportItem[] = [];
    try {
      await figmaFetch({ fileKey: KEY, nodeIds: ['1:2'], dryRun: false, fetch: true, rasters: false, caFile: CERT } as never, { home: b.home, cwd: b.cwd, env: env(b.home), report, maxRetryWaitMs: 0 });
    } catch (e) {
      // the canned answers are minimal; whatever follows, the TLS step must have passed
      assert.ok(!(e instanceof FigmaError && e.code === 'FIGMA_TLS_UNTRUSTED'), String(e));
    }
    assert.ok(p.seen.some((s) => s.path.startsWith('/v1/me') && s.token === TOKEN), JSON.stringify(p.seen));
  } finally {
    await p.close();
  }
});

test('aeb doctor --figma --file names the TLS failure through the inspecting proxy', { skip: UNDICI_SKIP }, async () => {
  const p = await mitmProxy();
  try {
    const d = dirs();
    const r = await run(['doctor', '--figma', '--file', KEY, '--json'], d.cwd, { HOME: d.home, AEB_HOME: d.home, FIGMA_TOKEN: TOKEN, HTTPS_PROXY: `http://127.0.0.1:${p.port}` });
    const all = r.stdout + r.stderr;
    assert.match(all, /FIGMA_TLS_UNTRUSTED/);
    assert.match(all, /proxy for api\.figma\.com http:\/\/127\.0\.0\.1/);
    assert.doesNotMatch(all, new RegExp(TOKEN));
  } finally {
    await p.close();
  }
});
