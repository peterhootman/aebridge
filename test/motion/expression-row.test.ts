// L-51: L-49 was right to read the keys, and it took away the gate's only sight of an expression, which was by accident: a stray one changed the
// value the exporter read. Since then a stray, changed or removed expression passed with exit 0 while After Effects played something else. The
// text is now held on its own, one exact row per leaf, keyed and static, so `played` stays on the keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Comp, ExportDoc, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, type EaseCheckResult } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

function keyed(): AeirProject {
  return runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Hero').rotation.keys([[0, 0], [30, 90]], { ease: ease.inOutCubic });
    });
  `), fixture(), { script: 'motion/test.js' });
}

const hero = (doc: AeirProject): Layer => (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;

function withExpressions(set: (layer: Layer) => void): AeirProject {
  const doc = keyed();
  set(hero(doc));
  return doc;
}

const onRotation = (): AeirProject => withExpressions((l) => {
  (l.transform.rotation as { expression?: string }).expression = 'wiggle(2, 10)';
});
const onOpacity = (): AeirProject => withExpressions((l) => {
  (l.opacity as { expression?: string }).expression = 'time * 10';
});

function withBuild(doc: AeirProject, f: (b: BuiltRun) => void, options?: Parameters<typeof buildAndRun>[1]): void {
  const b = buildAndRun(doc, options);
  try {
    f(b);
  } finally {
    b.cleanup();
  }
}

const check = (b: BuiltRun, actual?: ExportDoc): EaseCheckResult => checkEases({ snapshot: b.snapshot, expected: b.expected, actual: actual ?? channelPrecision(b.run.export) });

function allLeaves(g: PropertyGroup, out: RawProperty[] = []): RawProperty[] {
  for (const c of g.children) {
    if (Array.isArray((c as PropertyGroup).children)) allLeaves(c as PropertyGroup, out);
    else out.push(c as RawProperty);
  }
  return out;
}

function leaf(d: ExportDoc, mn: string, name = 'Hero'): RawProperty {
  const layer = d.comps.flatMap((c) => c.layers).find((x) => x.identity.name === name);
  assert.ok(layer, `no ${name}`);
  const found = allLeaves(layer.props).find((c) => c.mn === mn);
  assert.ok(found, `no ${mn}`);
  return found;
}

const expressions = (r: EaseCheckResult): { field: string; tier: string; expected: unknown; actual: unknown }[] => r.failures.filter((f) => f.field === 'expression').map((f) => ({ field: f.field, tier: f.tier, expected: f.expected, actual: f.actual }));

test('a stray expression on a keyed leaf fails, though every reading is on the keys', () => {
  withBuild(keyed(), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    leaf(actual, 'ADBE Rotate Z').expression = 'value + 200';
    const r = check(b, actual);
    assert.equal(r.pass, false);
    assert.deepEqual(expressions(r), [{ field: 'expression', tier: 'exact', expected: null, actual: 'value + 200' }]);
    assert.ok(r.played.judged > 0, 'the played tier stays on the keys and passes');
    assert.deepEqual(r.failures.filter((f) => f.field.startsWith('played')), []);
  });
});

test('a stray expression on a static leaf fails: nothing else reads a leaf with no keys', () => {
  withBuild(keyed(), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    leaf(actual, 'ADBE Opacity').expression = 'value * 0';
    const r = check(b, actual);
    assert.equal(r.pass, false);
    assert.deepEqual(expressions(r), [{ field: 'expression', tier: 'exact', expected: null, actual: 'value * 0' }]);
  });
});

test('every leaf of every layer has its row, keyed and static', () => {
  withBuild(keyed(), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    const all = actual.comps.flatMap((c) => c.layers).flatMap((l) => allLeaves(l.props));
    assert.ok(all.length > 100 && all.some((l) => l.keys) && all.some((l) => !l.keys), `${all.length} leaves`);
    for (const l of all) l.expression = 'value';
    assert.equal(expressions(check(b, actual)).length, all.length);
  });
});

test('a right build with an expression passes, keyed and static', () => {
  for (const doc of [onRotation(), onOpacity()]) {
    withBuild(doc, (b) => {
      const r = check(b);
      assert.deepEqual(r.failures.slice(0, 3), []);
      assert.equal(r.pass, true);
    }, { allowExpressions: true });
  }
});

test('an expression the build dropped is not asked for: `expected` says what the build wrote, not what the document holds', () => {
  withBuild(onRotation(), (b) => {
    assert.equal(leaf(b.expected, 'ADBE Rotate Z').expression, undefined);
    assert.equal(check(b).pass, true);
  });
});

test('an expression on Source Text is dropped by the build, so `expected` does not ask for what no writer puts in AE (L-58)', () => {
  const doc = keyed();
  const title = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Header title') as Layer & { doc: { expression?: string } };
  title.doc.expression = 'text.sourceText + "!"';
  withBuild(doc, (b) => {
    assert.equal(leaf(b.expected, 'ADBE Text Document', 'Header title').expression, undefined);
    assert.deepEqual(expressions(check(b)), []);
    assert.equal(check(b).pass, true);
  }, { allowExpressions: true });
});

test('an empty text is no expression: it is not asked for, keyed or static, with the flag or without (L-58)', () => {
  const docs: [string, () => AeirProject][] = [
    ['ADBE Rotate Z', () => withExpressions((l) => {
      (l.transform.rotation as { expression?: string }).expression = '';
    })],
    ['ADBE Opacity', () => withExpressions((l) => {
      (l.opacity as { expression?: string }).expression = '';
    })],
  ];
  for (const [mn, doc] of docs) {
    for (const allowExpressions of [true, false]) {
      withBuild(doc(), (b) => {
        assert.equal(leaf(b.expected, mn).expression, undefined);
        assert.equal(check(b).pass, true);
      }, { allowExpressions });
    }
  }
});

test('an expression on every track of a document, and a right build still passes: nothing in `expected` goes unwritten', () => {
  const doc = keyed();
  let sites = 0;
  const stack: { node: unknown; at: string }[] = [{ node: doc.comps, at: '' }];
  while (stack.length > 0) {
    const { node, at } = stack.pop() as { node: unknown; at: string };
    if (node === null || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      node.forEach((x, i) => stack.push({ node: x, at: `${at}/${i}` }));
      continue;
    }
    const o = node as Record<string, unknown>;
    if (('k' in o || Array.isArray(o['keys'])) && !at.includes('/markers/')) {
      o['expression'] = 'value';
      sites++;
    }
    for (const k of Object.keys(o)) if (!['origin', 'ae', 'authored', 'baked', 'unbaked', 'keys'].includes(k)) stack.push({ node: o[k], at: `${at}/${k}` });
  }
  assert.ok(sites > 100, `only ${sites} tracks`);
  withBuild(doc, (b) => {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  }, { allowExpressions: true });
});

test('a changed or removed expression fails, on a keyed leaf and on a static one', () => {
  const cases: [AeirProject, string, string][] = [[onRotation(), 'ADBE Rotate Z', 'wiggle(2, 10)'], [onOpacity(), 'ADBE Opacity', 'time * 10']];
  for (const [doc, mn, text] of cases) {
    withBuild(doc, (b) => {
      const changed = channelPrecision(structuredClone(b.run.export));
      leaf(changed, mn).expression = 'value * 0';
      assert.deepEqual(expressions(check(b, changed)), [{ field: 'expression', tier: 'exact', expected: text, actual: 'value * 0' }]);
      const removed = channelPrecision(structuredClone(b.run.export));
      delete leaf(removed, mn).expression;
      assert.deepEqual(expressions(check(b, removed)), [{ field: 'expression', tier: 'exact', expected: text, actual: null }]);
    }, { allowExpressions: true });
  }
});

test('a leaf that left the export with its expression fails too: the row walks both sides', () => {
  withBuild(onOpacity(), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    const layer = actual.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Hero');
    assert.ok(layer);
    const stack: PropertyGroup[] = [layer.props];
    while (stack.length > 0) {
      const g = stack.pop() as PropertyGroup;
      g.children = g.children.filter((c) => c.mn !== 'ADBE Opacity');
      for (const c of g.children) if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
    assert.deepEqual(expressions(check(b, actual)), [{ field: 'expression', tier: 'exact', expected: 'time * 10', actual: null }]);
  }, { allowExpressions: true });
});

test('an expression AE holds disabled reads as removed, since the exporter reports one only while it is enabled, and that fails', () => {
  const disable = (dir: string): void => {
    for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.jsx'))) {
      const file = path.join(dir, f);
      const text = readFileSync(file, 'latin1');
      const next = text.replace('getProp().expression = anim.expression;', 'getProp().expression = anim.expression; getProp().expressionEnabled = false;');
      if (next !== text) writeFileSync(file, next, 'latin1');
    }
  };
  withBuild(onRotation(), (b) => {
    assert.equal(leaf(b.run.export, 'ADBE Rotate Z').expression, undefined, 'the exporter left it out');
    assert.deepEqual(expressions(check(b)), [{ field: 'expression', tier: 'exact', expected: 'wiggle(2, 10)', actual: null }]);
  }, { allowExpressions: true, patch: disable });
});
