// L-46: duplicate on a precomp layer shares the nested comp, as After Effects does, while sel('Card B/Card Title') reads like that card's
// own title. Three cards written with three titles all read 'Third card', every command ok and no row at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Comp, Layer, ShapeItem } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script, session } from './api-util.ts';

test('a write inside a comp two layers show says so, once, naming them', () => {
  const s = session();
  const a = s.api.sel('Spinner:precomp');
  a.duplicate('Spinner B');
  s.api.sel('Spinner B/Spinner dot').rotation.keys([[0, 0], [30, 90]]);
  s.api.sel('Spinner/Spinner dot').opacity.keys([[0, 0], [30, 100]]);
  const rows = s.report.filter((i) => i.code === 'PRECOMP_SHARED');
  assert.equal(rows.length, 1, 'one row for the comp, however many verbs reach it');
  assert.equal(rows[0]?.level, 'warn');
  assert.match(rows[0]?.message ?? '', /2 layers \(Spinner B, Spinner\)/);
  assert.match(rows[0]?.message ?? '', /all of them/);
});

test('a morph and a static value on a text animator are writes too', () => {
  const triangle = { closed: true, v: [[0, 0], [10, 0], [10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };
  const m = session();
  m.api.sel('Spinner:precomp').duplicate('Spinner B');
  const dot = (m.doc.comps[1] as Comp).layers.find((l) => l.name === 'Spinner dot') as Extract<Layer, { kind: 'shape' }>;
  dot.contents = [{ kind: 'path', id: 'p', name: 'P', enabled: true, path: { k: structuredClone(triangle) }, direction: 1 }] as ShapeItem[];
  m.api.sel('Spinner B/Spinner dot').path(0).morphTo(triangle as never, { at: 0, dur: 10 });
  assert.equal(m.report.some((i) => i.code === 'PRECOMP_SHARED'), true, 'morphTo');

  const first = session();
  first.api.sel('Spinner:precomp').duplicate('Spinner B');
  first.api.comp.add.text('Word', { text: 'a' }, { at: [0, 0] });
  (first.doc.comps[1] as Comp).layers.push(...first.comp.layers.splice(first.comp.layers.findIndex((l) => l.name === 'Word'), 1));
  const t = session(first.doc);
  t.api.sel('Spinner B/Word').text.opacity.set(0);
  assert.equal(t.report.some((i) => i.code === 'PRECOMP_SHARED'), true, 'set');
});

test('a nested comp one layer shows, and a write on the precomp layers themselves, say nothing', () => {
  const s = session();
  s.api.sel('Spinner/Spinner dot').rotation.keys([[0, 0], [30, 90]]);
  assert.equal(s.report.some((i) => i.code === 'PRECOMP_SHARED'), false);
  const t = session();
  const b = t.api.sel('Spinner:precomp').duplicate('Spinner B');
  b.position.keys([[0, [10, 10]], [30, [20, 20]]]);
  assert.equal(t.report.some((i) => i.code === 'PRECOMP_SHARED'), false, 'each layer has its own transform');
});

test('a script bound to the shared comp says what it edits, so it stays quiet', () => {
  const doc = fixture();
  const home = doc.comps[0] as Comp;
  const layer = home.layers.find((l) => l.kind === 'precomp');
  assert.ok(layer);
  home.layers.push({ ...structuredClone(layer), id: 'fig:12:98', name: 'Spinner copy' });
  const out = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Spinner', ({ sel }) => {
      sel('Spinner dot').rotation.keys([[0, 0], [30, 90]]);
    });
  `), doc, { script: 'motion/own.js' });
  assert.equal(out.report.some((i) => i.code === 'PRECOMP_SHARED'), false);
});
