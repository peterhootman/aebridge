// docs/fidelity.json and the scan that reads it: the generated docs/fidelity.md is current, every row is well formed and
// detectable, and fidelity() reports exactly the cells that are not 'yes'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BACKENDS, fidelity, loadFidelityTable, renderFidelityMarkdown, scanFeatures } from './fidelity.ts';
import { PROBES, type Frame } from './probes.ts';
import type { LottieAnimation } from './types.ts';
import { ROOT } from './test-util.ts';

const table = loadFidelityTable();

test('docs/fidelity.md is generated from docs/fidelity.json (run src/lottie/fidelity-md.ts --write after editing the JSON)', () => {
  assert.equal(readFileSync(path.join(ROOT, 'docs', 'fidelity.md'), 'utf8'), renderFidelityMarkdown(table));
});

test('every feature row is well formed: unique id and detect key, three backend cells, known levels and evidence', () => {
  const levels = new Set(Object.keys(table.levels));
  const evidence = new Set(['measured', 'verified', 'likely', 'unverified']);
  const ids = new Set<string>();
  const detects = new Set<string>();
  for (const f of table.features) {
    assert.ok(!ids.has(f.id), `duplicate id ${f.id}`);
    assert.ok(!detects.has(f.detect), `duplicate detect ${f.detect}`);
    ids.add(f.id);
    detects.add(f.detect);
    for (const b of BACKENDS) {
      const c = f.support[b];
      assert.ok(c, `${f.id}: no ${b} cell`);
      assert.ok(levels.has(c.level), `${f.id}/${b}: level ${c.level}`);
      assert.ok(evidence.has(c.evidence), `${f.id}/${b}: evidence ${c.evidence}`);
    }
    if (f.support.canvaskit.evidence === 'measured') {
      assert.ok(PROBES.some((p) => p.detect === f.detect), `${f.id}: a measured canvaskit cell needs a probe in src/lottie/probes.ts`);
    }
  }
  for (const p of PROBES) assert.ok(detects.has(p.detect), `probe ${p.detect} has no row in docs/fidelity.json`);
  const text = JSON.stringify(table);
  assert.ok(!text.includes(String.fromCharCode(0x2014)), 'no em dashes');
});

// The Lottie animations the probes build, captured by a renderer that draws nothing.
async function probeAnimations(): Promise<Map<string, object[]>> {
  const out = new Map<string, object[]>();
  const blank: Frame = { width: 1, height: 1, px: () => [0, 0, 0, 0] };
  const glyph = { ch: 'H', size: 100, style: 'Regular', fFamily: 'Probe', w: 70, data: {} };
  for (const p of PROBES) {
    const list: object[] = [];
    await p.run(async (lottie) => {
      list.push(lottie);
      return blank;
    }, { chars: [glyph, { ...glyph, ch: ' ' }], font: { bytes: new Uint8Array(4), family: 'X' } });
    out.set(p.detect, list);
  }
  return out;
}

test('the scanner finds each probe\'s feature in the probe\'s own animation', async () => {
  const anims = await probeAnimations();
  for (const [detect, list] of anims) {
    const found = list.some((l) => scanFeatures(l as LottieAnimation).some((o) => o.detect === detect));
    assert.ok(found, `scanFeatures misses ${detect} in its probe`);
  }
});

const sp = (k: unknown): object => ({ a: 0, k });
const layer = (extra: object): object => ({ ddd: 0, ind: 1, ty: 4, nm: 'L', ln: 'cl:x', sr: 1, ks: { o: sp(100), r: sp(0), p: sp([0, 0, 0]), a: sp([0, 0, 0]), s: sp([100, 100, 100]) }, ip: 0, op: 10, st: 0, bm: 0, shapes: [], ...extra });
const anim = (layers: object[]): LottieAnimation => ({ v: '5.12.2', fr: 30, ip: 0, op: 10, w: 10, h: 10, assets: [], layers } as unknown as LottieAnimation);

test('rows without a probe are detectable too', () => {
  const lottie = anim([
    layer({ ddd: 1, ef: [{ ty: 26, nm: 'Radial Wipe', mn: 'ADBE Radial Wipe', en: 1, ef: [] }], shapes: [{ ty: 'tw', a: sp(10) }] }),
  ]);
  const keys = scanFeatures(lottie).map((o) => o.detect).sort();
  assert.deepEqual(keys, ['effect:other', 'layer:ddd', 'shape:unknown']);
  const covered = new Set([...PROBES.map((p) => p.detect), ...keys]);
  // ir:* rows are reported by lottie.project from the IR (the feature leaves nothing in the Lottie to scan)
  for (const f of table.features) if (!f.detect.startsWith('ir:')) assert.ok(covered.has(f.detect), `no fixture exercises ${f.detect}`);
});

test('fidelity: no at level loss, partial and unmeasured at warn, yes silent; at is the IR layer id', () => {
  const lottie = anim([layer({ shapes: [{ ty: 'gr', it: [{ ty: 'mm', mm: 2 }, { ty: 'tr' }] }], masksProperties: [{ mode: 'a', inv: false, pt: sp({}), o: sp(100), x: sp(-5) }] })]);
  const browser = fidelity(lottie, 'browser');
  assert.deepEqual(browser.map((r) => [r.code, r.level, r.at, (r.data as { feature: string }).feature]), [['BACKEND_CANNOT_SHOW', 'loss', 'cl:x', 'merge-paths']]);
  const ck = fidelity(lottie, 'canvaskit');
  assert.deepEqual(ck.map((r) => [r.level, (r.data as { feature: string }).feature]), [['loss', 'mask-expansion']]);
  const native = fidelity(lottie, 'skottie-native');
  assert.deepEqual(native.map((r) => [r.level, (r.data as { feature: string }).feature]), [['loss', 'mask-expansion']]);
  assert.match(ck[0]?.message ?? '', /canvaskit cannot show mask expansion \(x\) on layer "L"/);
});
