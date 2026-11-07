// What the exporter left, read back: pasted pages (11.1), what a paste does to a page and what names the one that did not survive it, and a save split across part files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { PageError, partFiles, readAepChannel, readPages } from '../../src/roundtrip/index.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { kitchenDoc } from '../fixtures/ir/build-kitchen.ts';

const page = (text: string, n: number, of: number): string => `${text}\r#aeb-page ${n}/${of} ${crc32(text).toString(16).padStart(8, '0')}`;

test('pages go back together through a BOM, CR, LF and whitespace, in any order', () => {
  const json = '{"aebExport":1,"long":"' + 'x'.repeat(50) + '"}';
  const [a, b] = [json.slice(0, 20), json.slice(20)];
  assert.equal(readPages(`${page(a, 1, 2)}\r${page(b, 2, 2)}`), json);
  assert.equal(readPages(`﻿${page(a, 1, 2).replace('\r', '\r\n')}\r\n\r\n${page(b, 2, 2).replace('\r', '\n')}\n`), json);
  assert.equal(readPages(`  ${page(b, 2, 2)}  \n ${page(a, 1, 2)}\n`), json, 'each page says which it is');
});

test('a page that fails its crc32 is named, and so is one that is missing', () => {
  const bad = page('abc', 1, 2).replace('abc', 'abd');
  assert.throws(() => readPages(`${bad}\r${page('def', 2, 2)}`), (e: unknown) => e instanceof PageError && e.page === 1 && /page 1 of 2 fails its checksum/.test(e.message));
  assert.throws(() => readPages(page('abc', 1, 2)), (e: unknown) => e instanceof PageError && e.page === 2 && /page 2 of 2 is missing/.test(e.message));
  assert.throws(() => readPages('no pages here'), PageError);
});

test('a page break inside a string survives, on a space too: the crc32 covers that page\'s characters only', () => {
  const first = '{"a":"ab ', second = 'cd"}';
  assert.equal(readPages(`${page(first, 1, 2)}\n${page(second, 2, 2)}`), '{"a":"ab cd"}');
});

test('a page\'s checksum reads in either case: the trailer the regex takes is the trailer the page holds (sabotage [12])', () => {
  const text = '{"a":1}';
  const sum = crc32(text).toString(16).padStart(8, '0');
  assert.ok(/[a-f]/.test(sum), 'a sum with a letter in it, or the case says nothing');
  assert.equal(readPages(`${text}\r#aeb-page 1/1 ${sum.toUpperCase()}`), text);
});

test('eleven parts go back together in their own order, 10 and 11 last, not after 1 (sabotage [12])', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-parts-'));
  try {
    for (const n of [3, 11, 1, 10, 2, 9, 4, 5, 6, 7, 8]) writeFileSync(path.join(dir, `export-01.${n}.aep`), '');
    writeFileSync(path.join(dir, 'export-02.1.aep'), '');
    assert.deepEqual(partFiles(path.join(dir, 'export-01.1.aep')).map((f) => path.basename(f)), Array.from({ length: 11 }, (_, i) => `export-01.${i + 1}.aep`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a split project reads its gradient streams from its first part, each part being the whole project (sabotage [12])', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-split-'));
  try {
    const res = buildAe(kitchenDoc(), { out: path.join(dir, 'handoff', 'k-01'), stateDir: path.join(dir, '.aeb'), buildId: '01JBL1VEED1T0000000000000B', aeTarget: '26.5', assetRoot: dir, planner: null, force: true, allowExpressions: true });
    const session = new FakeSession({ appVersion: '26.5', failOnViolation: false });
    session.build(res.dir);
    const saved = session.export(res.dir);
    const bytes = session.fake._vfs.files().find((f) => f.path === saved.file)?.data as Buffer;
    const whole = path.join(dir, 'export-01.aep');
    writeFileSync(whole, bytes);
    const one = readAepChannel(whole).gradients;
    assert.ok(Object.values(one).flat().some((s) => s.stops !== null), 'the fixture holds a stream with stops');
    for (const n of [1, 2]) writeFileSync(path.join(dir, `export-02.${n}.aep`), bytes);
    const split = readAepChannel(path.join(dir, 'export-02.1.aep'));
    assert.equal(split.files.length, 2);
    assert.deepEqual(split.gradients, one);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page wrapped inside its body reads whole, in every line ending a mail client or an editor puts there (E-pages-lf-only)', () => {
  const json = JSON.stringify({ aebExport: 1, comps: [{ name: 'Home page', layers: Array.from({ length: 6 }, (_, i) => ({ name: `Layer ${i} of the home page`, v: [i, i * 2.5] })) }] });
  const sum = (p: string): string => crc32(p).toString(16).padStart(8, '0');
  const pages = [json.slice(0, 90), json.slice(90)];
  const wrap = (p: string, width: number, eol: string): string => (p.match(new RegExp(`.{1,${width}}`, 'g')) as string[]).join(eol);
  for (const eol of ['\n', '\r\n', '\r', '\n\r']) {
    for (const width of [7, 76]) {
      const paste = pages.map((p, i) => `${wrap(p, width, eol)}${eol}#aeb-page ${i + 1}/2 ${sum(p)}`).join(eol);
      assert.equal(readPages(paste), json, `${JSON.stringify(eol)} every ${width}`);
    }
  }
});
