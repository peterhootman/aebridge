// L-48: a bundle carries its own copy of the exporter, so an export made before the played tier stays without readings however often that
// copy runs. The gate has always failed it; what it could not do was say what to do, since each row only reads `played`, `none`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ExportDoc, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { checkEases, channelPrecision } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { run, tempDir } from '../../src/cli/test-util.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const doc = (): ReturnType<typeof runScript> => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => {
    sel('Hero').opacity.keys([[0, 20], [30, 80]], { ease: ease.outExpo });
    sel('Hero').rotation.keys([[0, 0], [30, 90]]);
  });
`), fixture(), { script: 'motion/test.js' });

function strip(g: PropertyGroup, keep?: string): void {
  for (const c of g.children) {
    if (Array.isArray((c as PropertyGroup).children)) strip(c as PropertyGroup, keep);
    else if ((c as RawProperty).mn !== keep) delete (c as RawProperty).played;
  }
}

test('an export with no readings at all counts every segment unread, and one reading anywhere does not', () => {
  const b = buildAndRun(doc());
  try {
    const none = channelPrecision(structuredClone(b.run.export)) as ExportDoc;
    for (const l of none.comps.flatMap((c) => c.layers)) strip(l.props);
    const r = checkEases({ snapshot: b.snapshot, expected: b.expected, actual: none });
    assert.equal(r.pass, false);
    assert.equal(r.played.judged, 0);
    assert.equal(r.played.unread, r.played.segments);
    assert.ok(r.played.unread > 0);
    const some = channelPrecision(structuredClone(b.run.export)) as ExportDoc;
    for (const l of some.comps.flatMap((c) => c.layers)) strip(l.props, 'ADBE Rotate Z');
    const partial = checkEases({ snapshot: b.snapshot, expected: b.expected, actual: some });
    assert.ok(partial.played.judged > 0);
    assert.ok(partial.played.unread > 0);
  } finally {
    b.cleanup();
  }
});

test('aeb motion verify says what to do, once, and what it says is a new build', async () => {
  const b = buildAndRun(doc());
  const dir = tempDir('aeb-readings-');
  try {
    const old = structuredClone(b.run.export) as ExportDoc;
    for (const l of old.comps.flatMap((c) => c.layers)) strip(l.props);
    const file = path.join(dir, 'export-old.json');
    writeFileSync(file, JSON.stringify(old));
    const r = await run(['motion', 'verify', b.dir, '--export', file, '-o', dir], dir);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /Run aeb build ae <ir>, run the new bundle, then its aeb-export\.jsx/);
    assert.match(r.stdout, /^EASE_READINGS_MISSING: this export holds no readings/m, 'the code heads its line, as a warn line prints its own');
    assert.doesNotMatch(r.stdout, /read the first row/, 'this one has its own answer, and no comp edit is behind it');
    const items = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8')) as { code: string; message: string }[];
    assert.equal(items.filter((i) => i.code === 'EASE_READINGS_MISSING').length, 1);
    assert.ok(items.some((i) => i.code === 'EASE_ROUNDTRIP_FAILED' && i.message.includes('played: expected "readings", read "none"')), 'the rows stay, they name the tracks');
    const json = await run(['motion', 'verify', b.dir, '--export', file, '-o', dir, '--json'], dir);
    assert.equal(json.code, 1);
    const payload = JSON.parse(json.stdout) as { pass: boolean; played: { unread: number }; items?: { level: string; code: string; message: string }[] };
    assert.equal(payload.pass, false);
    assert.ok(payload.played.unread > 0, 'the payload is still the check result');
    const missing = payload.items?.filter((i) => i.code === 'EASE_READINGS_MISSING') ?? [];
    assert.equal(missing.length, 1, 'and the report item is in it');
    assert.equal(missing[0]?.level, 'error');
    assert.match(missing[0]?.message ?? '', /Run aeb build ae <ir>/);

    // readings on some tracks are not the old exporter: the rows name what is missing and the line stays away
    const some = structuredClone(b.run.export) as ExportDoc;
    for (const l of some.comps.flatMap((c) => c.layers)) strip(l.props, 'ADBE Rotate Z');
    writeFileSync(file, JSON.stringify(some));
    const partial = await run(['motion', 'verify', b.dir, '--export', file, '-o', dir], dir);
    assert.equal(partial.code, 1);
    assert.ok(!partial.stdout.includes('no readings'), partial.stdout.slice(0, 300));

    const right = await run(['motion', 'verify', b.dir, '--export', (writeFileSync(file, JSON.stringify(b.run.export)), file), '-o', dir], dir);
    assert.equal(right.code, 0, right.stdout.slice(0, 300));
    assert.ok(!right.stdout.includes('no readings'));
  } finally {
    b.cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});
