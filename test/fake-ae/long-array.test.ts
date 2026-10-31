// The two slow patterns of the ease matrix's export, kept out offline (probes/ae-26.5-macos/REPORT.md section 17). On AE 26.5 an array
// pays for its length on every operation, which Node's does not, so the fake reports ARRAY_TOO_LONG and bills the clock: the real
// stringify passes on an export of about 130 KB, and the one-entry-per-token shape it replaced fails on the same document. And every
// step paid for the document being alive as objects, which no clock here can show, so the test reads what the walk keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject } from '../../src/ir/types.ts';
import { FakeAeError } from './index.ts';
import { buildAndRun, REPO } from './test-helpers.ts';

function matrixHead(): AeirProject {
  const doc = JSON.parse(readFileSync(path.join(REPO, 'test', 'fixtures', 'ir', 'ease-matrix.aeir.json'), 'utf8')) as AeirProject;
  const main = doc.comps[0]!;
  main.layers = main.layers.slice(0, 60);
  return doc;
}

// One entry per three characters: fewer than the token per two characters AEB.stringify once pushed, so this errs on the mild side.
const ONE_ARRAY = `
(function () {
  var whole = AEB.stringify;
  AEB.stringify = function (root, cap) {
    var text = whole(root, cap), out = [], i;
    for (i = 0; i < text.length; i += 3) {
      out.push(text.substring(i, i + 3));
    }
    return out.join('');
  };
}());
`;

test('an export of more than 10,000 tokens keeps no array that long, and says where its time went', () => {
  const b = buildAndRun(matrixHead());
  try {
    assert.deepEqual(b.run.calls.violations, []);
    const t = b.run.export.timing;
    assert.ok(t, 'ExportDoc.timing is written');
    assert.ok(t.walkMs > 0);
    assert.equal(typeof t.stringifyMs, 'number');
    assert.ok(t.slowLayer && t.slowLayer.ms > 0 && t.slowLayer.name.length > 0);
  } finally {
    b.cleanup();
  }
});

test('the walk keeps each layer as text, so the document never exists as objects all at once', () => {
  const b = buildAndRun(matrixHead(), {
    patch: (dir) => appendFileSync(path.join(dir, 'aeb-export.jsx'), `
if (AEB.X.lastResult) {
  AEB.X.keptAsText = AEB.X.lastResult.doc.comps[0].layers[0] instanceof AEB.RawJson;
  app.project.items.addFolder('kept-as-text-' + AEB.X.keptAsText);
}
`),
  });
  try {
    const made = b.run.calls.entries.filter((e) => e.kind === 'call' && e.member === 'addFolder').map((e) => String(e.args?.[0] ?? ''));
    assert.ok(made.includes('kept-as-text-true'), 'a layer held as objects until the end costs 12 times as much on the live matrix');
  } finally {
    b.cleanup();
  }
});

test('the one-array shape comes back: the same export fails, and the clock shows why', () => {
  assert.throws(
    () => buildAndRun(matrixHead(), { patch: (dir) => appendFileSync(path.join(dir, 'lib', 'aeb-stringify.jsx'), ONE_ARRAY) }),
    (e: unknown) => {
      assert.ok(e instanceof FakeAeError);
      assert.equal(e.code, 'VIOLATIONS');
      assert.match(e.message, /ARRAY_TOO_LONG/);
      return true;
    },
  );
});
