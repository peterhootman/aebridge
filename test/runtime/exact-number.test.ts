// AEB.exactText (runtime/lib/aeb-stringify.jsx), the number writer behind ruling L-1. String(number), toFixed, toPrecision and
// toSource all stop at 15 digits on AE 26.5 (p17 a_forms), so the exporter works a double's digits out from its bits. Node's
// String hides that loss in the fake, so the writer is tested here on its own, the way live AE runs it, with the digits p17 printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO = path.resolve(import.meta.dirname, '..', '..');

interface Lib {
  exactText(v: number): string;
  exact(v: number): unknown;
  stringify(v: unknown): string;
}

function lib(): Lib {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(path.join(REPO, 'runtime', 'lib', 'aeb-stringify.jsx'), 'latin1'), ctx);
  return vm.runInContext('AEB', ctx) as Lib;
}

const AEB = lib();

test('exactText parses back to the same double, over the range ease numbers live in and past it', () => {
  const fixed = [1 / 3, 8.333333333333334, 100 / 6, 16.666666666999998, 12345.678901234567, 1.234567890123e-6, 1e22, 1e23, 2 ** 53 + 2, 0.1, 2.5, -2.5, 29.970001220703125, 1e-7, 0.30000000000000004];
  let x = 0.6180339887498949;
  for (let i = 0; i < 20000; i++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    fixed.push(Math.exp((x / 2147483648 - 0.5) * 90) * (i % 2 ? 1 : -1));
  }
  for (const v of fixed) assert.equal(Number(AEB.exactText(v)), v, String(v));
});

test('exactText writes valid JSON numbers: integers plain, 0 and non-finite as stringify has them', () => {
  assert.deepEqual([AEB.exactText(0), AEB.exactText(100), AEB.exactText(-7), AEB.exactText(Infinity)], ['0', '100', '-7', 'null']);
  for (const v of [1e-7, 1.5e-7, 1e22, 1.7976931348623157e308]) assert.equal(JSON.parse(AEB.exactText(v)), v);
  assert.equal(AEB.exactText(1 / 3), '0.33333333333333331');
  assert.equal(AEB.exactText(8.333333333333334), '8.3333333333333339');
});

test('the same digits AE 26.5 worked out itself: p17 a_forms ran this code on 64 doubles', () => {
  const p17 = JSON.parse(readFileSync(path.join(REPO, 'probes', 'ae-26.5-macos', 'results', 'p17_precision.json'), 'utf8')) as { a_forms: { exactSample: string[] } };
  p17.a_forms.exactSample.forEach((text, i) => {
    const n = i + 1;
    const v = n * n * 0.0137 + n / 7;
    assert.equal(text, AEB.exactText(v), `sample ${n}`);
    assert.equal(Number(text), v, `sample ${n} is that double`);
  });
});

test('AEB.exact marks a number for it, inside any object, and stringify writes the rest with String', () => {
  const v = 8.333333333333334;
  assert.equal(AEB.stringify({ speed: AEB.exact(v), v: 1.5 }), '{"speed":8.3333333333333339,"v":1.5}');
  assert.equal(JSON.parse(AEB.stringify([AEB.exact(v)]))[0], v);
});
