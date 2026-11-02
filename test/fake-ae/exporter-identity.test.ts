// What the exporter does about a human (P3-8, P3-23, P3-24): two passes, roots by the build, a matte keyed on hasTrackMatte, filters that count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import type { AeirProject, ExportDoc, ExportLayer, PropertyGroup } from '../../src/ir/types.ts';
import { readEntry, CORPUS_DIR } from '../roundtrip/corpus.ts';
import { FakeSession } from './session.ts';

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
  }`;

test('P3-8: the roots are the build\'s comps wherever the viewer is, and every comp reached; the active comp stands in only when none holds the id', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`var n; for (n = app.project.numItems; n > 0; n--) { if (app.project.item(n) instanceof CompItem && app.project.item(n).name === 'Spinner') { app.project.item(n).openInViewer(); } }`);
    const e = s.export(dir).export;
    assert.equal(e.buildId, '01JBEXP0RTER00000000000000');
    assert.equal(e.roots?.length, e.comps.length, 'every comp the build made');
    assert.equal(e.rootsBy, 'marker');
    s.edit(`var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem) { var m = app.project.item(i).markerProperty; m.removeKey(1); } }
      var other = app.project.items.addComp('Other', 100, 100, 1, 2, 30); other.openInViewer();`);
    const fallback = s.export(dir).export;
    assert.deepEqual(fallback.comps.map((c) => c.name), ['Other'], 'nothing holds the id, so the active comp');
    assert.equal(fallback.buildId, null);
    assert.equal(fallback.roots?.length, 1);
    assert.equal(fallback.rootsBy, 'active', 'and it says so, which is all that tells this from a comp a human deleted');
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

test('P3-23: a comp copy is minted and says what it copied; a human comp gets a durable id written to its comment', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`app.project.item(1) instanceof CompItem ? 0 : 0;
      var i, c; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === 'Home') { c = app.project.item(i); } }
      c.duplicate();`);
    const e = s.export(dir).export;
    const copy = e.comps.find((c) => c.name === 'Home 2');
    assert.equal(copy?.copyOf, 'fig:12:1');
    assert.match(copy?.id as string, /^ae:[0-9A-Z]{26}$/);
    assert.equal(e.comps.filter((c) => c.id === 'fig:12:1').length, 1, 'the lowest CompItem.id keeps its token');
    assert.equal(copy?.layers.filter((l) => l.identity.copyOf !== undefined).length, copy?.layers.length, 'every layer of the copy');
    const again = s.export(dir).export;
    assert.equal(again.comps.find((c) => c.name === 'Home 2')?.id, copy?.id, 'written back: the second export reads the same id');
    assert.equal(again.comps.find((c) => c.name === 'Home 2')?.copyOf, undefined, 'and it is no copy any more');
  });
});

test('P3-7: a comp no build made gets a durable id written to its comment, and a layer naming it reads that id', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`var i, c; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === 'Home') { c = app.project.item(i); } }
      var mine = app.project.items.addComp('Mine', 100, 100, 1, 2, 30);
      mine.layers.addNull();
      c.layers.add(mine);`);
    const e = s.export(dir).export;
    const mine = e.comps.find((c) => c.name === 'Mine');
    assert.match(mine?.id as string, /^ae:[0-9A-Z]{26}$/);
    assert.equal(mine?.copyOf, undefined, 'it copied nothing');
    assert.equal(all(e).find((l) => l.source?.kind === 'precomp' && l.source.comp === mine?.id)?.identity.name, 'Mine');
    assert.equal(s.export(dir).export.comps.find((c) => c.name === 'Mine')?.id, mine?.id, 'the next export reads the same one');
  });
});

test('a locked layer takes a minted token and stays locked, and an expression that is off is counted', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`${FIND}
      var a = layerBy('aeb:fig:12:50'), copy = a.duplicate(); copy.locked = true;
      var p = a.property('ADBE Transform Group').property('ADBE Rotate Z'); p.expression = 'value + 1'; p.expressionEnabled = false;`);
    const e = s.export(dir).export;
    const copy = all(e).find((l) => l.identity.copyOf === 'aeb:fig:12:50') as ExportLayer;
    assert.equal(copy.flags.locked, true);
    assert.match(copy.identity.token, /^aeb:ae:/);
    assert.equal(e.filtered?.['expressionsOff'], 1);
  });
});
