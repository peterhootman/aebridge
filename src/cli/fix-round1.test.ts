import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { banner } from './report.ts';
import { cacheDir } from '../figma/rest/client.ts';
import { serve } from '../render/serve.ts';

test('the preview server answers its own host names only (DNS rebinding)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-serve-'));
  writeFileSync(path.join(dir, 'preview.html'), '<p>x</p>');
  const s = await serve(dir, 0);
  const get = (host: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, path: '/preview.html', headers: { host } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
  try {
    assert.equal(await get(`127.0.0.1:${s.port}`), 200);
    assert.equal(await get(`localhost:${s.port}`), 200);
    assert.equal(await get(`evil.example:${s.port}`), 421);
  } finally {
    await s.close();
  }
});

test('the banner says conservative mode only for an unmeasured target, and names default keys otherwise', () => {
  const key = { level: 'warn' as const, code: 'CALIBRATION_DEFAULT', stage: 'import', message: 'k', data: { key: 'effects.blurMultiplier', value: 4 } };
  const target = { level: 'warn' as const, code: 'CALIBRATION_DEFAULT', stage: 'build', message: 't', data: { calibration: 'default' } };
  assert.match(banner({ command: 'build ae', items: [key], degraded: [], report: null }), /default calibration for 1 key\(s\)/);
  assert.doesNotMatch(banner({ command: 'build ae', items: [key], degraded: [], report: null }), /conservative/);
  assert.match(banner({ command: 'build ae', items: [target, key], degraded: [], report: null }), /conservative mode/);
});

test('the REST cache folder never leaves the file key folder', () => {
  const base = path.join('/w', '.aeb', 'cache', 'figma', 'K');
  for (const v of ['..', '.', 'v1.', 'v1 ', '']) assert.equal(path.dirname(cacheDir('/w', 'K', v)), base, JSON.stringify(v));
  assert.equal(cacheDir('/w', 'K', '12345'), path.join(base, '12345'));
});
