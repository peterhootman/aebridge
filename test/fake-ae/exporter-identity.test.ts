// What the exporter does about a human (P3-8, P3-24, P3-28, P3-31): it writes nothing and decides nothing, finds the build's comps by marker or by root token, keys a matte
// on hasTrackMatte and counts what its filters leave out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { TOKEN_HEAD, TOKEN_SOURCE } from '../../src/ir/ids.ts';
import type { AeirProject, ExportComp, ExportDoc, ExportLayer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { readEntry, CORPUS_DIR } from '../roundtrip/corpus.ts';
import { FakeSession } from './session.ts';
import { REPO } from './test-helpers.ts';

const doc = (name: string): AeirProject => readEntry(path.join(CORPUS_DIR, `${name}.json.gz`)).snapshot.doc;

function withSession(ir: AeirProject, f: (s: FakeSession, dir: string) => void): void {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-exporter-'));
  try {
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBEXP0RTER00000000000000', aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: '26.5', failOnViolation: false });
    s.build(res.dir);
    f(s, res.dir);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const all = (e: ExportDoc): ExportLayer[] => e.comps.flatMap((c) => c.layers);
const FIND = `
  function layerBy(t) {
    var i, j, c;
    for (i = 1; i <= app.project.numItems; i++) {
      c = app.project.item(i);
      if (!(c instanceof CompItem)) { continue; }
      for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).comment.split('\\r')[0].split('\\n')[0] === t) { return c.layer(j); } }
    }
    return null;
  }
  function compBy(n) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === n) { return app.project.item(i); } }
    return null;
  }`;

/** Every comment in the project, which is what the exporter must leave as it found it. */
const COMMENTS = `(function () {
  var out = [], i, j, c;
  for (i = 1; i <= app.project.numItems; i++) {
    c = app.project.item(i);
    if (!(c instanceof CompItem)) { continue; }
    out.push(c.comment);
    for (j = 1; j <= c.numLayers; j++) { out.push(c.layer(j).comment); }
  }
  return out.join('|');
}())`;

test('the token grammar in the exporter is the one in src/ir/ids.ts, character for character', () => {
  const prelude = readFileSync(path.join(REPO, 'runtime', 'src', 'export', '00-prelude.jsx'), 'utf8');
  assert.equal(/AEB\.X\.TOKEN_RE = \/(.*)\/;/.exec(prelude)?.[1], TOKEN_SOURCE);
  const builder = readFileSync(path.join(REPO, 'runtime', 'src', 'builder', '00-prelude.jsx'), 'utf8');
  assert.equal(/AEB\.TOKEN_RE = \/(.*)\/;/.exec(builder)?.[1], TOKEN_HEAD.source, 'contract [3]: and in the builder, which reads a token at the head of a line');
});

test('P3-28: the exporter writes nothing to a layer or a comp, whatever it finds', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`${FIND}
      layerBy('aeb:fig:12:21').comment = 'a note of a client';
      layerBy('aeb:fig:12:40').duplicate();
      var mine = app.project.items.addComp('Mine', 100, 100, 1, 2, 30); mine.layers.addNull();
      compBy('Home').layers.add(mine);
      compBy('Home').duplicate();`);
    const before = s.edit(COMMENTS);
    s.export(dir);
    assert.equal(s.edit(COMMENTS), before);
  });
});

test('P3-28: every holder of a token goes out with its Layer.id, a layer with no token as it stands, and a reference that one token cannot name reads the id', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`${FIND}
      var a = layerBy('aeb:fig:12:50'), child = layerBy('aeb:fig:12:21');
      child.parent = a.duplicate();
      layerBy('aeb:fig:12:34').comment = '';`);
    const e = s.export(dir).export;
    const holders = all(e).filter((l) => l.identity.token === 'aeb:fig:12:50');
    assert.equal(holders.length, 2);
    assert.notEqual(holders[0]?.identity.layerId, holders[1]?.identity.layerId);
    const copy = holders.find((l) => l.identity.name === 'Hero 2') as ExportLayer;
    assert.equal(all(e).find((l) => l.identity.token === 'aeb:fig:12:21')?.flags.parent, `layer:${copy.identity.layerId}`, 'a token two layers hold names neither');
    const lost = all(e).find((l) => l.identity.token === '');
    assert.ok(lost, 'as it stands');
    assert.ok(lost.identity.layerId > 0);
  });
});

test('P3-28: a token is the first text holding to the grammar, wherever a note left it, and what stands around it is the note', () => {
  const cases: [string, string, string][] = [
    ['aeb:fig:12:21 bigger', 'aeb:fig:12:21', 'bigger'],
    ['client wants aeb:fig:12:21', 'aeb:fig:12:21', 'client wants'],
    ['a line above\raeb:fig:12:21', 'aeb:fig:12:21', 'a line above'],
    ['aeb:fig:12:21\rkept\nbelow', 'aeb:fig:12:21', 'kept\rbelow'],
    ['aeb:fig:nonsense', '', 'aeb:fig:nonsense'],
    ['not a token at all', '', 'not a token at all'],
  ];
  withSession(doc('motion-example-80'), (s, dir) => {
    for (const [comment, token, note] of cases) {
      s.edit(`${FIND} var c = compBy('Home'), i; for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === 'Close') { c.layer(i).comment = ${JSON.stringify(comment)}; } }`);
      const l = all(s.export(dir).export).find((x) => x.identity.name === 'Close') as ExportLayer;
      assert.deepEqual([l.identity.token, l.identity.comment], [token, note], comment);
    }
  });
});

test('P3-28: comps go out with CompItem.id, and a comp a layer shows goes by that id where its token names two', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const first = s.export(dir).export;
    assert.ok(first.comps.every((c) => typeof c.itemId === 'number' && c.id !== ''));
    s.edit(`${FIND} var i, c = compBy('Spinner'); c.duplicate();`);
    const e = s.export(dir).export;
    const spinner = first.comps.find((c) => c.name === 'Spinner') as ExportComp;
    const held = all(e).find((l) => l.source?.kind === 'precomp' && l.identity.name === 'Spinner') as ExportLayer;
    assert.equal(held.source?.comp, `comp:${spinner.itemId as number}`);
    assert.equal(e.comps.filter((c) => c.id === spinner.id).length, 2, 'both go out, and Node says which is which');
  });
});

test('P3-8, P3-31: the roots are the build\'s comps wherever the viewer is, by marker or by root token, and every comp reached; the active comp stands in only when none does, and says so', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`var n; for (n = app.project.numItems; n > 0; n--) { if (app.project.item(n) instanceof CompItem && app.project.item(n).name === 'Spinner') { app.project.item(n).openInViewer(); } }`);
    const e = s.export(dir).export;
    assert.equal(e.buildId, '01JBEXP0RTER00000000000000');
    assert.equal(e.roots?.length, e.comps.length, 'every comp the build made');
    assert.equal(e.rootsBy, 'marker');
    s.edit(`var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem) { var m = app.project.item(i).markerProperty; m.removeKey(1); } }`);
    const unmarked = s.export(dir).export;
    assert.equal(unmarked.rootsBy, 'marker', 'no marker left, and every comp found by the token on its comment');
    assert.equal(unmarked.roots?.length, e.roots?.length);
    assert.equal(unmarked.buildId, e.buildId, 'and the export still says whose it is');
    s.edit(`var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem) { app.project.item(i).comment = ''; } }
      var other = app.project.items.addComp('Other', 100, 100, 1, 2, 30); other.openInViewer();`);
    const fallback = s.export(dir).export;
    assert.deepEqual(fallback.comps.map((c) => c.name), ['Other'], 'nothing holds the build, so the active comp');
    assert.equal(fallback.buildId, null);
    assert.equal(fallback.roots?.length, 1);
    assert.equal(fallback.rootsBy, 'active', 'and it says so, which is all that tells this from a comp a human deleted');
    assert.match(JSON.stringify(s.fake.log), /no comp holds build 01JBEXP0RTER00000000000000, so the active comp Other stands in/, 'and the palette says it, in words');
  });
});

test('P3-24, a live defect: a consumer whose matte source left exports no matte, where the layer above used to read as one', () => {
  const ir = doc('ui-card-80');
  withSession(ir, (s, dir) => {
    const before = s.export(dir).export;
    const consumer = all(before).find((l) => l.flags.matte !== null) as ExportLayer;
    const source = consumer.flags.matte?.source as string;
    s.edit(`${FIND}
      var src = layerBy(${JSON.stringify(source)});
      src.containingComp.layers.precompose([src.index], 'Matte moved', true);`);
    const after = s.export(dir).export;
    const read = all(after).find((l) => l.identity.token === consumer.identity.token) as ExportLayer;
    assert.equal(read.flags.matte, null);
  });
});

test('comps carry their comment, less the token, and their label; Materials are left out and counted; a mask sends its attributes', () => {
  const ir = doc('ui-card-80');
  ir.comps[0]!.comment = 'a note on the comp';
  ir.comps[0]!.label = 9;
  withSession(ir, (s, dir) => {
    const e = s.export(dir).export;
    const main = e.comps.find((c) => c.id === ir.comps[0]?.id);
    assert.equal(main?.comment, 'a note on the comp');
    assert.equal(main?.label, 9);
    assert.ok(!JSON.stringify(e.comps).includes('ADBE Vector Materials Group'));
    assert.ok((e.filtered?.['materials'] ?? 0) > 0, JSON.stringify(e.filtered));
    const parade = all(e).flatMap((l) => l.props.children).find((c) => c.mn === 'ADBE Mask Parade' && (c as PropertyGroup).children.length > 0) as PropertyGroup;
    assert.deepEqual(Object.keys((parade.children[0] as PropertyGroup).attrs ?? {}), ['maskMode', 'inverted', 'locked']);
  });
});

test('an expression that is off goes out on its leaf, as switched off, and no filter counts it', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`${FIND}
      var p = layerBy('aeb:fig:12:50').property('ADBE Transform Group').property('ADBE Rotate Z'); p.expression = 'value + 1'; p.expressionEnabled = false;`);
    const e = s.export(dir).export;
    assert.equal(e.filtered?.['expressionsOff'], undefined);
    const leaf = (e.comps.flatMap((c) => c.layers).find((l) => l.identity.token === 'aeb:fig:12:50')?.props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup).children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty;
    assert.equal(leaf.expressionOff, 'value + 1');
    assert.equal(leaf.expression, undefined);
  });
});
