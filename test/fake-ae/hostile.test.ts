// The hostile-name corpus of ARCHITECTURE 12.2 through the fake: layer and comp names an attacker or an unlucky
// designer could produce, a bundle folder with spaces and U+00FC, all through the tiny bundle's build, its
// exporter, the ASCII stringify and the folder channel, and back out of the saved .aep byte for byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runJsx } from './index.ts';
import { TINY } from './test-helpers.ts';

/** An ES3 string literal body: ASCII printable kept, quote and backslash escaped, everything else \uXXXX. */
function es3(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s.charAt(i);
    if (ch === '"' || ch === '\\') out += `\\${ch}`;
    else if (c < 0x20 || c > 0x7e) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return out;
}

const CORPUS: Record<string, string> = {
  card: '"); alert(1); //',
  dot: '../../x',
  // U+2028 never reaches a .jsx (jsString writes U+FFFD, 6.9); the replacement survives
  slide: 'line�sep',
  title: `${'W'.repeat(20000)}ü${'z'.repeat(20000)}`,
  subtitle: 'lone \ud800 surrogate',
  matte: 'astral 😀 pair',
};

test('hostile layer names survive build, export, stringify and the folder channel byte for byte', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fake ae ü dir '));
  try {
    cpSync(TINY, dir, { recursive: true });
    const dataFile = path.join(dir, 'tiny.data.00.jsx');
    let data = readFileSync(dataFile, 'latin1');
    for (const [key, name] of Object.entries(CORPUS)) {
      const re = new RegExp(`("${key}": \\{ ?"token": "[^"]+", "name": ")[^"]+(")`);
      assert.ok(re.test(data), key);
      data = data.replace(re, (_m, a: string, b: string) => `${a}${es3(name)}${b}`);
    }
    data = data.replace('"name": "Tiny"', `"name": "${es3('"); alert(1); // comp')}"`);
    writeFileSync(dataFile, data, 'latin1');
    const manifest = path.join(dir, 'tiny.manifest.jsx');
    writeFileSync(manifest, readFileSync(manifest, 'latin1').replace(/"bytes": \d+/, `"bytes": ${Buffer.byteLength(data, 'latin1')}`), 'latin1');

    const r = runJsx(dir, { appVersion: '26.5' });
    const comp = r.export.comps[0];
    assert.ok(comp);
    assert.equal(comp.name, '"); alert(1); // comp');
    const names = comp.layers.map((l) => l.identity.name);
    for (const [key, name] of Object.entries(CORPUS)) {
      if (key === 'subtitle') continue; // renamed below
      assert.ok(names.includes(name), `${key} did not come back intact`);
    }
    // the subtitle layer is a text layer: its explicit name wins over the text
    assert.ok(names.includes(CORPUS['subtitle'] as string));
    // the 40 KB name made the export payload long: the folder channel carried it in hundreds of folders
    const save = r.calls.saves.find((s) => s.run === 'export' && s.channels.includes('export'));
    assert.ok(save?.file.startsWith('<bundle>/EVIDENCE/export-'));
    assert.ok(JSON.stringify(r.export).length > 40000);
    assert.deepEqual(r.calls.violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
