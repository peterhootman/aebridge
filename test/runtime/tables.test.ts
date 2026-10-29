// Section 4: the runtime depends on "matchnames (table copied at build)", and typed-map.ts is the one forward and
// inverse table. Until scripts/build-runtime.mjs injects the table into the runtime (scratch/deps-requests.md), the
// hand-written tables of runtime/src/builder/50-shape.jsx are checked here against typed-map and enums.json, entry by
// entry, so the two can never drift apart: AEB.SHAPE_ITEMS (item kind to group matchName, IR field to child
// matchName), AEB.GROUP_TRANSFORM_PROPS, AEB.REPEATER_TRANSFORM_PROPS, AEB.VECTOR_BLEND, the effect table AEB.EFFECTS
// and the layer-style table AEB.STYLE_PARAMS of 90-effects, and AEB.STYLE_ORDER against the build's command order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ITEM_GROUP, toMatchPath } from '../../src/ae/typed-map.ts';
import { LAYER_STYLE_ORDER } from '../../src/build/manifest.ts';
import enums from '../../src/ir/enums.json' with { type: 'json' };

const REPO = path.resolve(import.meta.dirname, '..', '..');

interface Tables {
  SHAPE_ITEMS: Record<string, { mn: string; props: string[][] }>;
  GROUP_TRANSFORM_PROPS: string[][];
  REPEATER_TRANSFORM_PROPS: string[][];
  VECTOR_BLEND: Record<string, number>;
  EFFECTS: Record<string, { mn: string; params: string[][]; source?: string }>;
  STYLE_PARAMS: Record<string, string[][]>;
  STYLE_ORDER: string[];
}

function runtimeTables(): Tables {
  const text = readFileSync(path.join(REPO, 'runtime', 'dist', 'aeb-runtime.jsx'), 'latin1');
  const sandbox: Record<string, unknown> = { $: { os: 'Macintosh', fileName: '/x/lib/aeb-runtime.jsx' }, app: {} };
  vm.runInNewContext(text, sandbox, { filename: 'aeb-runtime.jsx' });
  return sandbox['AEB'] as Tables;
}

const leaf = (mp: string[]): string => (mp[mp.length - 1] as string).replace(/:\d+$/, '');

test('AEB.SHAPE_ITEMS equals typed-map for every item kind and field', () => {
  const t = runtimeTables();
  const kinds = Object.keys(t.SHAPE_ITEMS).sort();
  assert.deepEqual(kinds, Object.keys(ITEM_GROUP).filter((k) => kinds.includes(k)).sort());
  for (const kind of kinds) {
    const spec = t.SHAPE_ITEMS[kind] as { mn: string; props: string[][] };
    assert.equal(spec.mn, ITEM_GROUP[kind], `${kind} group matchName`);
    for (const [field, mn] of spec.props) {
      const mp = toMatchPath(`/contents/0@${kind}/${field}`);
      assert.equal(leaf(mp), mn, `${kind}.${field}`);
      assert.equal((mp[mp.length - 2] as string).replace(/:\d+$/, ''), spec.mn, `${kind}.${field} sits in ${spec.mn}`);
    }
  }
});

test('the group and repeater transform tables equal typed-map', () => {
  const t = runtimeTables();
  for (const [field, mn] of t.GROUP_TRANSFORM_PROPS) assert.equal(leaf(toMatchPath(`/contents/0@group/transform/${field}`)), mn, `group transform ${field}`);
  for (const [field, mn] of t.REPEATER_TRANSFORM_PROPS) assert.equal(leaf(toMatchPath(`/contents/0@repeater/transform/${field}`)), mn, `repeater transform ${field}`);
});

test('AEB.VECTOR_BLEND equals the vector column of enums.json blendingMode', () => {
  const t = runtimeTables();
  const want: Record<string, number> = {};
  for (const row of enums.blendingMode as { ae: string; vector?: number | null }[]) if (typeof row.vector === 'number') want[row.ae] = row.vector;
  // and every Figma blend the importer maps agrees with it
  for (const row of enums.blend as { ae: string; vector?: number | null }[]) if (typeof row.vector === 'number') assert.equal(want[row.ae], row.vector, row.ae);
  assert.deepEqual(Object.fromEntries(Object.entries(t.VECTOR_BLEND).sort()), Object.fromEntries(Object.entries(want).sort()));
});

test('AEB.EFFECTS equals typed-map for every effect kind and field', () => {
  const t = runtimeTables();
  for (const [kind, spec] of Object.entries(t.EFFECTS)) {
    const fields: string[][] = [...spec.params];
    if (spec.source) fields.push(['source', spec.source]);
    for (const [field, mn] of fields) {
      const mp = toMatchPath(`/effects/0@${kind}/${field}`);
      assert.equal(leaf(mp), mn, `${kind}.${field}`);
      assert.equal((mp[mp.length - 2] as string).replace(/:\d+$/, ''), spec.mn, `${kind}.${field} sits in ${spec.mn}`);
    }
  }
});

test('AEB.STYLE_PARAMS equals typed-map, and AEB.STYLE_ORDER is the command order of the build manifest', () => {
  const t = runtimeTables();
  for (const [kind, params] of Object.entries(t.STYLE_PARAMS)) {
    for (const [field, mn] of params) {
      const mp = toMatchPath(`/styles/${kind}/${field}`);
      assert.equal(leaf(mp), mn, `${kind}.${field}`);
      assert.equal(mp[mp.length - 2], `${kind}/enabled`);
    }
  }
  assert.deepEqual([...t.STYLE_ORDER], [...LAYER_STYLE_ORDER]);
});
