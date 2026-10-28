import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AeirProject, BezierPath, BuildDoc, PathItem, ShapeGroup, ShapeLayer } from '../ir/types.ts';
import { compileAe } from '../shared/index.ts';
import { astGate } from './ast-gate.ts';
import { toBuildDoc } from './build-doc.ts';
import { chunk, unchunk } from './chunk.ts';

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/ir/phase0.aeir.json');
const phase0 = (): AeirProject => JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
const norm = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

function circle(n: number, r: number, seed: number): BezierPath {
  const v: [number, number][] = [];
  for (let k = 0; k < n; k++) v.push([r * Math.cos((2 * Math.PI * k) / n) + seed, r * Math.sin((2 * Math.PI * k) / n) + seed / 7]);
  return { closed: true, v, i: v.map(() => [-1.2345, 0.5]), o: v.map(() => [1.2345, -0.5]) };
}

function pathItem(id: string, p: BezierPath): PathItem {
  return { kind: 'path', id, name: `Path ${id}`, enabled: true, path: { k: p }, direction: 1 };
}

// a document large enough to need several chunks: many layers in one comp, many distinct static paths
function bigDoc(layers: number, pathsPerLayer: number): AeirProject {
  const doc = phase0();
  const comp = doc.comps[0];
  assert.ok(comp);
  const card = comp.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
  for (let i = 0; i < layers; i++) {
    const copy = structuredClone(card);
    copy.id = `fig:9:${i}`;
    copy.name = `Card é ${i} ${'long name '.repeat(i % 7)}`;
    const group = copy.contents[0] as ShapeGroup;
    for (let j = 0; j < pathsPerLayer; j++) group.items.unshift(pathItem(`fig:9:${i}#p${j}`, circle(12, 40 + j, i * 100 + j)));
    comp.layers.push(copy);
  }
  return doc;
}

function check(files: { file: string; text: string }[], budget: number, width: number, allowOversize = 0): void {
  let oversize = 0;
  files.forEach((f, n) => {
    assert.equal(f.file, `phase0.data.${String(n).padStart(2, '0')}.jsx`);
    if (f.text.length > budget) oversize++;
    for (const line of f.text.split('\n')) assert.ok(line.length <= width, `${f.file}: line of ${line.length}`);
    const g = astGate(f.file, { text: f.text, lineChars: width });
    assert.deepEqual(g.issues, [], f.file);
  });
  assert.equal(oversize, allowOversize, 'chunks above the budget');
}

test('chunk 00 holds the header and defs; chunk 01 holds the comps; the chunks reassemble to the BuildDoc', () => {
  const build = toBuildDoc(compileAe(phase0()), { buildId: '01JBG7QZ7V3M2X9K4N5P6R8S9Z' });
  const files = chunk(build, { name: 'phase0' });
  assert.equal(files.length, 2);
  assert.ok(files[0]?.text.startsWith('var AEB_DATA_00 = {"aeir":1,"buildId":"01JBG7QZ7V3M2X9K4N5P6R8S9Z"'));
  assert.ok(files[1]?.text.startsWith('var AEB_DATA_01 = {"comps":['));
  check(files, 262144, 2000);
  assert.deepEqual(norm(unchunk(files)), norm(build));
  assert.deepEqual(chunk(build, { name: 'phase0' }), files, 'deterministic');
});

test('a comp larger than the budget is split by layer ranges with layerFrom continuations; defs spill into defs chunks', () => {
  const build = toBuildDoc(compileAe(bigDoc(120, 6)), { buildId: 'B' });
  const budget = 16384;
  const width = 120;
  const files = chunk(build, { name: 'phase0', chunkBytes: budget, lineChars: width });
  assert.ok(files.length > 10, `${files.length} chunks`);
  check(files, budget, width);
  const texts = files.map((f) => f.text);
  assert.ok(texts.some((t) => t.includes('"layerFrom":')), 'a continuation chunk exists');
  assert.ok(texts.slice(1).some((t) => t.startsWith('var AEB_DATA_') && t.includes('{"defs":')), 'defs spilled past chunk 00');
  assert.ok(Object.keys(build.defs).length >= 720);
  const back = unchunk(files);
  assert.deepEqual(norm(back), norm(build));
  assert.equal(back.comps[0]?.layers.length, 123);
});

test('one layer above the budget gets its own oversize chunk; everything else stays within it', () => {
  const doc = phase0();
  const comp = doc.comps[0];
  assert.ok(comp);
  const card = structuredClone(comp.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer);
  card.id = 'fig:9:1';
  const big = circle(600, 100, 1);
  (card.contents[0] as ShapeGroup).items.unshift({
    ...pathItem('fig:9:1#big', big),
    path: { keys: [0, 10, 20].map((t) => ({ t, v: circle(600, 100 + t, t), ae: { interpIn: 'LINEAR' as const, interpOut: 'LINEAR' as const, easeIn: [{ speed: 1, influence: 16.667 }], easeOut: [{ speed: 1, influence: 16.667 }] } })) },
  });
  comp.layers.push(card);
  const build = toBuildDoc(compileAe(doc), { buildId: 'B' });
  const files = chunk(build, { name: 'phase0', chunkBytes: 8192, lineChars: 200 });
  check(files, 8192, 200, 1);
  assert.deepEqual(norm(unchunk(files)), norm(build));
});

test('chunk refuses a budget below 1 KB and a line limit below 40', () => {
  const build = toBuildDoc(compileAe(phase0()), { buildId: 'B' });
  assert.throws(() => chunk(build, { chunkBytes: 100 }), RangeError);
  assert.throws(() => chunk(build, { lineChars: 10 }), RangeError);
});

test('unchunk refuses a continuation of a comp it has not seen and a misplaced layerFrom', () => {
  const head = 'var AEB_DATA_00 = {"aeir":1,"defs":{}};';
  assert.throws(() => unchunk([head, 'var AEB_DATA_01 = {"comps":[{"id":"x","layerFrom":1,"layers":[]}]};']), /unknown comp/);
  assert.throws(() => unchunk([head, 'var AEB_DATA_01 = {"comps":[{"id":"x","layers":[]},{"id":"x","layerFrom":2,"layers":[]}]};']), /continuation/);
  assert.throws(() => unchunk([head, 'var AEB_DATA_02 = {"comps":[]};']), /does not declare AEB_DATA_01/);
  const doc = unchunk([head]) as BuildDoc;
  assert.deepEqual(norm(doc.comps), []);
});
