// Pasted pages (11.1): what a paste does to a page, and what names the one that did not survive it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { PageError, readPages } from '../../src/roundtrip/index.ts';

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
