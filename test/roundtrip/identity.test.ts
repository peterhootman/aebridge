// P3-34: who is who, decided in Node, on what real AE does to ids. The order of the ruling is the order of these tests: the record and its fit, the Layer.id on it, a holder by
// marker then comment, a holder outside the home comp, one in reach, a name kept, the fewest leaves, with a row on what was a guess. Everything runs on the fake, whose ids stand in
// AE's order (test/fake-ae/probe-replay.test.ts holds them to p41, and traps.json tags what p52 and p55 measured), and each scenario runs with its run on record and with none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { aeCompId, aeLayerId } from '../../src/ir/ids.ts';
import { validate, type AeirProject, type ExportDoc, type ExportLayer, type IdMap, type Layer, type Snapshot } from '../../src/ir/index.ts';
import { readExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { importLottie } from '../../src/lottie/import.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { editOnFake } from './edit-script.ts';
import { exampleIr } from './helpers.ts';
import { recordsOf } from './mutate.ts';

interface Run {
  dir: string;
  snapshot: Snapshot;
  expected: ExportDoc;
  session: FakeSession;
  records: IdMap;
}

function withRun(f: (run: Run) => void): void {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-identity-'));
  try {
    const res = buildAe(exampleIr(), { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JB1DENT1TY000000000000AA', aeTarget: '26.5' });
    const session = new FakeSession({ appVersion: '26.5' });
    session.build(res.dir);
    const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(res.dir, file), 'utf8')) as T;
    f({ dir: res.dir, snapshot: read<Snapshot>('snapshot.json'), expected: read<ExportDoc>('expected.export.json'), session, records: recordsOf(session.export(res.dir).export) });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const read = (run: Run, records: IdMap | null = run.records): ReadExportResult => readExport(run.snapshot.doc, run.expected, run.session.export(run.dir).export, {}, records === null ? {} : { records });
const pointers = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.id}${c.pointer}`);
const layerOf = (doc: AeirProject, id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const compOf = (doc: AeirProject, id: string): string => doc.comps.find((c) => c.layers.some((l) => l.id === id))?.id as string;
const low = (r: ReadExportResult): number => r.items.filter((i) => i.code === 'IDENTITY_LOW_CONFIDENCE').length;

const HELP = `
  function has(l, t) { return String(l.comment).split(/\\r\\n|\\r|\\n/)[0] === t; }
  function all() { var o = [], i, j, c; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (c instanceof CompItem) { for (j = 1; j <= c.numLayers; j++) { o.push(c.layer(j)); } } } return o; }
  function find(t) { var a = all(), i; for (i = 0; i < a.length; i++) { if (has(a[i], t)) { return a[i]; } } throw new Error('no ' + t); }
  function compBy(n) { var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === n) { return app.project.item(i); } } throw new Error('no comp ' + n); }
  function nudge(l) { var p = l.property('ADBE Transform Group').property('ADBE Position'), v = p.value; p.setValue([v[0] + 40, v[1], v[2]]); }
`;
const CLOSE = 'fig:12:21'; // static Position, in the main comp
const MENU = 'fig:12:20';
const FAB = 'fig:12:40';
const SPINNER = 'cl:3WF9VVD6HRS921BD65Z4PDSZGS';

for (const [name, comment] of [['replaces', 'a note of a client'], ['stands before', 'client wants aeb:fig:12:21'], ['stands after', 'aeb:fig:12:21 bigger'], ['sits on a line above', 'a line above\raeb:fig:12:21']] as const) {
  test(`P3-28: a note that ${name} the token moves no identity: the layer is that layer, its nudge reads, and nothing reads as deleted`, () => {
    withRun((run) => {
      run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'); nudge(l); l.comment = ${JSON.stringify(comment)};`);
      for (const records of [run.records, null]) {
        const r = read(run, records);
        assert.deepEqual(r.deleted, []);
        assert.deepEqual(r.added, []);
        assert.ok(pointers(r).includes(`${CLOSE}/transform/position`), 'the nudge is on the layer it was made on');
        assert.ok(pointers(r).includes(`${CLOSE}/ae/comment`), 'and the note is the human\'s');
        assert.equal(low(r), 0);
        assert.match(layerOf(r.doc, CLOSE).ae.comment ?? '', /client|bigger|above/);
        assert.deepEqual(validate(r.doc, 'ae'), []);
      }
    });
  });
}

test('P3-34: a layer of a script has what a Figma layer has: its marker says its id, so a note over the token needs no run to hold it', () => {
  withRun((run) => {
    const id = run.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => l.id.startsWith('cl:'))?.id as string;
    run.session.edit(`${HELP} find('aeb:${id}').comment = 'a note';`);
    for (const records of [run.records, null]) {
      const r = read(run, records);
      assert.deepEqual([r.deleted, r.added], [[], []]);
      assert.deepEqual(pointers(r), [`${id}/ae/comment`]);
    }
  });
});

test('P3-34: with no marker and no token, no record leaves nothing to go by: the layer is no deletion, and it reads as a human\'s, which is all that can be said', () => {
  withRun((run) => {
    const id = run.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => l.id.startsWith('cl:'))?.id as string;
    run.session.edit(`${HELP} var l = find('aeb:${id}'); l.comment = 'a note'; l.property('ADBE Marker').removeKey(1);`);
    const blind = read(run, null);
    assert.deepEqual(blind.deleted, []);
    assert.ok(blind.uncompared.some((u) => u.id === id && /no run was read/.test(u.reason)));
    assert.equal(blind.added.length, 1);
  });
});

test('P3-28, A3 of the first read: duplicate, nudge the original, precompose the original: two holders, no id on record, both reachable, and the row says which it took', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), c = l.containingComp; l.duplicate(); nudge(l); c.layers.precompose([l.index], 'Close group', true);`);
    const r = read(run);
    assert.equal(low(r), 1, 'a guess, and it says so');
    assert.equal(compOf(r.doc, CLOSE), r.doc.comps.find((c) => c.name === 'Close group')?.id, 'the holder that kept its name, since AE numbers a copy\'s');
    assert.ok(pointers(r).includes(`${CLOSE}/transform/position`), 'the nudge has its row');
    assert.deepEqual(r.added.map((a) => [a.copyOf]).filter(([c]) => c !== undefined), [['aeb:fig:12:21']], 'and the copy is the human\'s');
    assert.deepEqual(r.deleted, []);
  });
});

test('P3-28, G of the first read: a comp duplicated as a backup, then work goes on: the moved layers are those reachable from the comp on record, not the backup\'s', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var home = compBy('Home'), l = find('aeb:${CLOSE}'), h = find('aeb:fig:12:50'); home.duplicate(); nudge(l); home.layers.precompose([l.index, h.index], 'Group', true);`);
    const r = read(run);
    const group = r.doc.comps.find((c) => c.name === 'Group')?.id;
    assert.equal(compOf(r.doc, CLOSE), group, 'in the comp the home comp shows, not in the backup');
    assert.equal(compOf(r.doc, 'fig:12:50'), group);
    assert.ok(pointers(r).includes(`${CLOSE}/transform/position`));
    assert.equal(r.doc.comps.find((c) => c.id === 'fig:12:1')?.name, 'Home', 'the CompItem.id on record is the comp, and the copy is another');
    assert.equal(low(r), 2, 'reachable is a guess too, and says so, once a layer');
    assert.deepEqual(r.moved.filter((m) => m.id === CLOSE).map((m) => m.from), ['fig:12:1']);
  });
});

test('P3-28: a copy made before a precompose of both holds a lower id than the moved original (Fab 2 at 895, Hero at 899), and no rule on ids is fooled', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${FAB}'), c = l.containingComp, d = l.duplicate(); c.layers.precompose([d.index, l.index], 'Both', true);`);
    const r = read(run);
    assert.equal(low(r), 1);
    assert.equal(layerOf(r.doc, FAB).name, 'Fab', 'the one that kept its name');
    assert.equal(r.added.filter((a) => a.copyOf === `aeb:${FAB}`).length, 1);
    assert.deepEqual(r.deleted, []);
  });
});

test('P3-34: duplicate then delete the original: the copy is the one holder, so the token stands on it, and with the id on record gone and the name lost it says that is a guess', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${FAB}'); l.duplicate(); l.remove();`);
    const r = read(run);
    assert.deepEqual(r.deleted, []);
    assert.equal(low(r), 1);
    assert.equal(layerOf(r.doc, FAB).name, 'Fab 2');
    assert.ok(pointers(r).includes(`${FAB}/name`));
    assert.equal(low(read(run, null)), 0, 'and with no record there is no id to be gone: one holder is that layer, renamed');
  });
});

test('P3-28: the decision is deterministic: one export reads one way, and a human id comes from the AE id', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${FAB}'); l.duplicate(); var s = compBy('Home').layers.addShape(); s.name = 'Mine';`);
    const e = run.session.export(run.dir).export;
    const one = readExport(run.snapshot.doc, run.expected, e, {}, { records: run.records });
    const two = readExport(run.snapshot.doc, run.expected, e, {}, { records: run.records });
    assert.deepEqual(one.added, two.added);
    assert.deepEqual(one.identity.ids, two.identity.ids);
    const home = e.comps.find((c) => c.id === 'fig:12:1')?.layers as ExportLayer[];
    const mine = home.find((l) => l.identity.name === 'Mine') as ExportLayer;
    assert.ok(one.added.some((a) => a.id === aeLayerId(mine.identity.layerId)));
    assert.equal(one.identity.ids.layers[aeLayerId(mine.identity.layerId)], mine.identity.layerId, 'what an op will address');
    assert.equal(one.identity.ids.layers[CLOSE], run.records.layers[CLOSE]);
  });
});

test('P3-28: a human comp takes an id from its CompItem.id, and a layer that shows it reads that id', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var mine = app.project.items.addComp('Mine', 100, 100, 1, 2, 30); mine.layers.addNull(); compBy('Home').layers.add(mine);`);
    const e = run.session.export(run.dir).export;
    const r = readExport(run.snapshot.doc, run.expected, e, {}, { records: run.records });
    const comp = e.comps.find((c) => c.name === 'Mine');
    const id = aeCompId(comp?.itemId as number);
    assert.ok(r.doc.comps.some((c) => c.id === id));
    assert.equal((r.doc.comps.flatMap((c) => c.layers).find((l) => l.name === 'Mine' && l.kind === 'precomp') as Extract<Layer, { kind: 'precomp' }>).comp, id);
  });
});

test('P3-28: a comp whose comment was typed over is that comp, by the CompItem.id on record, with no export refusing it', () => {
  withRun((run) => {
    run.session.edit(`${HELP} compBy('Spinner').comment = 'client: loop this twice';`);
    const r = read(run);
    assert.deepEqual([r.deleted, r.added, r.missingRoots], [[], [], []]);
    assert.ok(pointers(r).some((p) => p.endsWith('/comment')));
  });
});

test('P3-28, P3-31: a built comp deleted reads as a human\'s deletion, and its markers cleared reads as nothing', () => {
  withRun((run) => {
    run.session.edit(`${HELP} compBy('Home').markerProperty.removeKey(1);`);
    assert.deepEqual(read(run).changes, [], 'the root token on its comment finds it, and the marker is the pipeline\'s');
  });
});

// ---------------------------------------------------------------------------- the scenarios of the second read (identity.md, replay.md)

const pair = (run: Run, script: string, check: (r: ReadExportResult, records: IdMap | null) => void): void => {
  run.session.edit(`${HELP} ${script}`);
  for (const records of [run.records, null]) check(read(run, records), records);
};
const inComp = (r: ReadExportResult, id: string): string | undefined => r.doc.comps.find((c) => c.layers.some((l) => l.id === id))?.name;
const rows = (r: ReadExportResult, code: string): string[] => r.items.filter((i) => i.code === code).map((i) => i.at ?? '');
const DIM = 'cl:23HN8233W9D4WZECT0Q338VFDB';
const CTRL = 'cl:2B1D8JT4MJWXM6PTVW57JQZ08C';

test('P3-34, identity [0]: backup then delete: a comp copied and a layer deleted from the original reads deleted, and the backup\'s holder is a copy', () => {
  withRun((run) => {
    pair(run, `var h = compBy('Home'), l = find('aeb:${CLOSE}'); h.duplicate(); l.remove();`, (r, records) => {
      const copy = r.added.find((a) => a.copyOf === `aeb:${CLOSE}`);
      assert.ok(copy, 'the backup\'s layer is a human\'s');
      assert.equal(r.identity.ids.layers[CLOSE], undefined, 'and no holder is the layer');
      assert.equal(r.moved.length, 0);
      if (records !== null) assert.deepEqual(r.deleted, [CLOSE]);
      else assert.ok(r.uncompared.some((u) => u.id === CLOSE));
    });
  });
});

test('P3-34, identity [0]: precompose then delete the precomp layer: what stands in the new comp is out of reach, so it is no such layer', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${CLOSE}'), c = l.containingComp, g = c.layers.precompose([l.index], 'G', true), i; for (i = c.numLayers; i > 0; i--) { if (c.layer(i).source === g) { c.layer(i).remove(); } }`, (r, records) => {
      assert.equal(r.moved.filter((m) => m.id === CLOSE).length, 0);
      if (records !== null) assert.deepEqual(r.deleted, [CLOSE]);
      assert.ok(r.added.some((a) => a.copyOf === `aeb:${CLOSE}`));
    });
  });
});

test('P3-34, identity [0]: a layer of another kind that quotes a deleted token is no such layer', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${CLOSE}'), c = l.containingComp; l.remove(); var s = c.layers.addSolid([1, 0, 0], 'Red', 10, 10, 1); s.comment = 'replaces aeb:${CLOSE}';`, (r, records) => {
      if (records !== null) {
        assert.deepEqual(r.deleted, [CLOSE]);
        assert.equal(r.added.length, 1);
      }
    });
  });
});

test('P3-34, identity [1]: a note over a script layer\'s token then a precompose: the marker holds it, and its nudge and note have their rows', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${DIM}'), c = l.containingComp; nudge(l); l.comment = 'a note'; c.layers.precompose([l.index], 'G', true);`, (r) => {
      assert.deepEqual(r.deleted, []);
      assert.equal(inComp(r, DIM), 'G');
      assert.ok(pointers(r).includes(`${DIM}/transform/position`));
      assert.ok(pointers(r).includes(`${DIM}/ae/comment`));
    });
  });
});

test('P3-34, identity [1]: a bundle older than the marker\'s id: a token with no holder takes the one unclaimed layer in reach with its name and kind, with a row', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${DIM}'), c = l.containingComp; nudge(l); l.comment = 'a note'; l.property('ADBE Marker').removeKey(1); c.layers.precompose([l.index], 'G', true);`);
    const r = read(run);
    assert.deepEqual(r.deleted, []);
    assert.equal(inComp(r, DIM), 'G');
    assert.deepEqual(rows(r, 'IDENTITY_LOW_CONFIDENCE'), [DIM]);
    assert.ok(pointers(r).includes(`${DIM}/transform/position`));
    const blind = read(run, null);
    assert.deepEqual(blind.deleted, [], 'and it takes a record to read a layer by its name alone: with none it is no deletion');
    assert.ok(blind.added.length > 0);
  });
});

test('P3-34, identity [1]: a copy made first and a note over the original, kicked and precomposed: the original is the holder outside the home comp, not its copy', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${DIM}'), c = l.containingComp; l.duplicate(); nudge(l); l.comment = 'a note'; c.layers.precompose([l.index], 'G', true);`);
    const r = read(run);
    assert.equal(inComp(r, DIM), 'G');
    assert.ok(pointers(r).includes(`${DIM}/transform/position`));
    assert.equal(r.added.filter((a) => a.copyOf === `aeb:${DIM}`).length, 1);
  });
});

test('P3-34, identity [2]: a note quoting another token above its own, then a precompose: the marker goes first, since a comment quotes', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${CLOSE}'), c = l.containingComp; nudge(l); l.comment = 'match aeb:${FAB}\\raeb:${CLOSE}'; c.layers.precompose([l.index], 'G', true);`, (r) => {
      assert.deepEqual(r.deleted, []);
      assert.equal(inComp(r, CLOSE), 'G');
      assert.ok(pointers(r).includes(`${CLOSE}/transform/position`));
      assert.equal(inComp(r, FAB), 'Home');
    });
  });
});

test('P3-34, identity [2]: a pasted token moves nothing: the marker says who it is', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${CLOSE}'), c = l.containingComp; nudge(l); l.comment = 'aeb:${FAB}'; c.layers.precompose([l.index], 'G', true);`, (r) => {
      assert.deepEqual([r.deleted, r.added.filter((a) => a.copyOf !== undefined)], [[], []]);
      assert.equal(inComp(r, CLOSE), 'G');
      assert.equal(layerOf(r.doc, FAB).name, 'Fab');
    });
  });
});

test('P3-34, identity [2]: tokens swapped between two layers swap nothing, with no run too', () => {
  withRun((run) => {
    pair(run, `var a = find('aeb:${CLOSE}'), b = find('aeb:fig:12:20'); a.comment = 'aeb:fig:12:20'; b.comment = 'aeb:${CLOSE}';`, (r) => {
      assert.equal(layerOf(r.doc, CLOSE).name, 'Close');
      assert.equal(layerOf(r.doc, 'fig:12:20').name, 'Menu');
      assert.equal(low(r), 0);
    });
  });
});

test('P3-34, identity [5]: duplicate, rename the original, nudge it, precompose it: the holder outside the home comp is the original, not the copy that stayed', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), c = l.containingComp; l.duplicate(); l.name = 'Dismiss'; nudge(l); c.layers.precompose([l.index], 'G', true);`);
    const r = read(run);
    assert.equal(inComp(r, CLOSE), 'G');
    assert.ok(pointers(r).includes(`${CLOSE}/name`));
    assert.ok(pointers(r).includes(`${CLOSE}/transform/position`));
  });
});

test('P3-34, identity [5]: duplicate, give the copy the original\'s name, nudge the original, precompose it: a name kept cannot fool the rule before it', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), c = l.containingComp, d = l.duplicate(); l.name = 'Dismiss'; d.name = 'Close'; nudge(l); c.layers.precompose([l.index], 'G', true);`);
    const r = read(run);
    assert.equal(inComp(r, CLOSE), 'G');
    assert.ok(pointers(r).includes(`${CLOSE}/transform/position`));
  });
});

test('P3-34: duplicate and rename with the id on record decides nothing: the record is the record, and with none the row says it guessed', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), d = l.duplicate(); l.name = 'Dismiss'; d.name = 'Close';`);
    const r = read(run);
    assert.equal(low(r), 0);
    assert.equal(layerOf(r.doc, CLOSE).name, 'Dismiss');
    const blind = read(run, null);
    assert.equal(low(blind), 1);
  });
});

test('P3-34: a copy of a solid AE does not number: the name separates nothing, so the leaves do, and with no run the row says so', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${DIM}'); l.name = ''; var d = l.duplicate(); nudge(d);`);
    const e = run.session.export(run.dir).export;
    const holders = e.comps.flatMap((c) => c.layers).filter((x) => x.identity.token === `aeb:${DIM}`);
    assert.equal(holders.length, 2);
    assert.equal(holders[0]?.identity.name, holders[1]?.identity.name, 'p52: a name from the source is not numbered');
    const blind = read(run, null);
    assert.equal(low(blind), 1);
    assert.equal(blind.identity.ids.layers[DIM], run.records.layers[DIM], 'the untouched one reads fewer leaves off');
  });
});

test('P3-34: a paste into another comp is not numbered, and the original stands by its id; with no run, by the leaves', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${FAB}'); compBy('Home').openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(19); compBy('Header').openInViewer(); app.executeCommand(20);`, (r) => {
      assert.equal(inComp(r, FAB), 'Home');
      assert.ok(r.added.some((a) => a.copyOf === `aeb:${FAB}`));
      assert.deepEqual(r.deleted, []);
    });
  });
});

test('P3-34: a cut and paste in one comp is that layer on a new id, its name kept, with no row', () => {
  withRun((run) => {
    pair(run, `var l = find('aeb:${FAB}'); compBy('Home').openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(18); app.executeCommand(20);`, (r) => {
      assert.deepEqual([r.deleted, r.added], [[], []]);
      assert.equal(low(r), 0);
      assert.equal(layerOf(r.doc, FAB).name, 'Fab');
      assert.notEqual(r.identity.ids.layers[FAB], run.records.layers[FAB]);
    });
  });
});

test('P3-34: a cut and paste into a comp the home comp shows reads as a move, and into one out of reach as a deletion and a copy', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${FAB}'); compBy('Home').openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(18); compBy('Header').openInViewer(); app.executeCommand(20);`);
    const r = read(run);
    assert.deepEqual(r.deleted, []);
    assert.equal(inComp(r, FAB), 'Header');
    assert.deepEqual(r.moved.map((m) => m.id), [FAB]);
  });
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${FAB}'), other = app.project.items.addComp('Other', 100, 100, 1, 2, 30); compBy('Home').openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(18); other.openInViewer(); app.executeCommand(20); compBy('Home').markerProperty;`);
    const r = read(run);
    assert.deepEqual(r.deleted, [FAB]);
  });
});

test('P3-34: a name kept goes before the count: a child precomposed away from its parent reads two leaves off where a copy reads one (the live A3)', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), c = l.containingComp, d = l.duplicate(); nudge(l); l.property('ADBE Transform Group').property('ADBE Rotate Z').setValue(9); c.layers.precompose([l.index, d.index], 'Both', true);`);
    const r = read(run, null);
    assert.equal(low(r), 1);
    assert.equal(layerOf(r.doc, CLOSE).name, 'Close', 'two leaves off, its name kept, against a copy one leaf off');
    assert.ok(pointers(r).includes(`${CLOSE}/transform/position`));
  });
});

test('P3-34, identity [9]: two holders that both differ: the count decides, and the row says it did', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), c = l.containingComp, d = l.duplicate(), a = d.duplicate(); d.name = 'One'; a.name = 'Two'; nudge(a); a.property('ADBE Transform Group').property('ADBE Rotate Z').setValue(9); nudge(d); l.remove(); c.layers.precompose([a.index, d.index], 'Both', true);`);
    const r = read(run);
    assert.equal(low(r), 1);
    assert.equal(layerOf(r.doc, CLOSE).name, 'One', 'the one fewer leaves off the ancestor, whatever its id');
  });
});

test('P3-34, identity [9]: two holders that differ alike: the older id, so one export reads one way', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), c = l.containingComp, d = l.duplicate(), a = l.duplicate(); d.name = 'One'; a.name = 'Two'; l.remove(); c.layers.precompose([a.index, d.index], 'Both', true);`);
    const e = run.session.export(run.dir).export;
    const r = readExport(run.snapshot.doc, run.expected, e, {}, { records: run.records });
    const ids = e.comps.flatMap((c) => c.layers).filter((l) => l.identity.token === `aeb:${CLOSE}`).map((l) => l.identity.layerId);
    assert.equal(ids.length, 2);
    assert.equal(r.identity.ids.layers[CLOSE], Math.min(...ids));
    assert.equal(low(r), 1);
  });
});

test('P3-34, identity [9]: comps with no record go by the expected name, then the oldest, and the row is on anything but one holder with the name', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var s = compBy('Spinner'); s.duplicate(); s.name = 'Renamed'; compBy('Spinner 2').name = 'Other name';`);
    const r = read(run, null);
    assert.equal(r.doc.comps.find((c) => c.id === SPINNER)?.name, 'Renamed', 'the oldest, by CompItem.id, since neither kept the name');
    assert.deepEqual(rows(r, 'IDENTITY_LOW_CONFIDENCE').filter((at) => at === SPINNER), [SPINNER]);
    assert.ok([...r.identity.copies.values()].includes(SPINNER), 'and the other is a copy');
  });
  withRun((run) => {
    run.session.edit(`${HELP} var s = compBy('Spinner'), d = s.duplicate(); s.name = 'Renamed'; d.name = 'Spinner';`);
    const r = read(run, null);
    assert.equal(r.doc.comps.find((c) => c.id === SPINNER)?.name, 'Spinner', 'the one holder with the name');
    assert.deepEqual(rows(r, 'IDENTITY_LOW_CONFIDENCE').filter((at) => at === SPINNER), [], 'which needs no row');
  });
});

test('P3-34, identity [9]: what a gradient stream is filed under is the token on the comment, and a note quoting a token leaves none in the document', () => {
  withRun((run) => {
    run.session.edit(`${HELP} find('aeb:${CLOSE}').comment = 'aeb:${FAB}\\rasks for aeb:${MENU}';`);
    const r = read(run);
    assert.equal(r.identity.held.get(CLOSE), `aeb:${FAB}`, 'filed where the saved project files it');
    assert.equal(r.identity.held.get('fig:12:20'), `aeb:${MENU}`);
    assert.equal(layerOf(r.doc, CLOSE).ae.comment, 'asks for');
  });
});

test('P3-34: a home comp that is gone says so on every holder that left it', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var s = compBy('Spinner'), d = s.duplicate(), i; d.name = 'Backup'; for (i = 1; i <= compBy('Home').numLayers; i++) { if (compBy('Home').layer(i).source === s) { compBy('Home').layer(i).replaceSource(d, false); break; } } s.remove();`);
    const r = read(run);
    assert.ok(rows(r, 'HUMAN_COMP_DELETED').includes(SPINNER));
    assert.ok(rows(r, 'IDENTITY_LOW_CONFIDENCE').length >= 2, 'one a layer');
  });
});

test('P3-34, identity [8]: a root comp with neither marker nor comment stands in the project: COMP_NOT_WALKED, its layers not compared, none deleted, and a sentence on how to restore it', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var h = compBy('Home'); h.comment = 'final'; h.markerProperty.removeKey(1); nudge(find('aeb:${CLOSE}'));`);
    const r = read(run);
    assert.deepEqual(r.deleted, []);
    assert.deepEqual(rows(r, 'HUMAN_COMP_DELETED'), []);
    const row = r.items.find((i) => i.code === 'COMP_NOT_WALKED');
    assert.equal(row?.level, 'warn');
    assert.equal(row?.at, 'fig:12:1');
    assert.match(row?.message ?? '', /put aeb:fig:12:1 back in its comment and run the exporter again/);
    assert.ok(r.uncompared.some((u) => u.id === CLOSE));
    assert.equal(layerOf(r.doc, CLOSE).name, 'Close', 'it stands as the ancestor has it');
    assert.deepEqual(validate(r.doc, 'ae'), []);
  });
});

test('P3-34, replay [4]: with no record a comp whose comment was typed over is that comp, by its name, with a row, and none of it reads deleted', () => {
  withRun((run) => {
    run.session.edit(`${HELP} compBy('Spinner').comment = 'client: loop this'; compBy('Spinner').duration = 3.5;`);
    const r = read(run, null);
    assert.deepEqual(rows(r, 'HUMAN_COMP_DELETED'), []);
    assert.deepEqual(r.moved, []);
    assert.ok(pointers(r).includes(`${SPINNER}/durationFrames`));
    assert.deepEqual(rows(r, 'IDENTITY_LOW_CONFIDENCE'), [SPINNER]);
  });
});

test('P3-34, identity [6]: with no record a precompose\'s comp cannot take the home comp\'s identity when that comp lost its comment', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'), h = compBy('Home'); h.layers.precompose([l.index], 'G', true); h.comment = 'typed over';`);
    const r = read(run, null);
    assert.equal(r.doc.comps.find((c) => c.id === 'fig:12:1')?.name, 'Home');
    assert.equal(r.moved.filter((m) => m.from === 'fig:12:1').length, 1, 'only the one layer that moved');
    assert.equal(rows(r, 'IDENTITY_LOW_CONFIDENCE').filter((at) => at === 'fig:12:1').length, 1);
  });
});

test('P3-34, replay [4]: with no record a precomp layer and its comp deleted delete nothing: the layer keeps its comp, so nothing dangles', () => {
  withRun((run) => {
    run.session.edit(`${HELP} compBy('Spinner').remove();`);
    const r = read(run, null);
    assert.deepEqual([r.deleted, rows(r, 'HUMAN_COMP_DELETED')], [[], []]);
    assert.ok(r.doc.comps.some((c) => c.id === SPINNER));
    assert.deepEqual(validate(r.doc, 'ae'), []);
    assert.ok(r.uncompared.some((u) => u.id === SPINNER));
  });
});

test('P3-34, p55: with a record a comp removed takes its layers with it, in the comps that showed it', () => {
  withRun((run) => {
    run.session.edit(`${HELP} compBy('Spinner').remove();`);
    const r = read(run);
    assert.deepEqual(rows(r, 'HUMAN_COMP_DELETED'), [SPINNER]);
    assert.ok(r.deleted.length >= 2, 'its layers and the layer that showed it');
    assert.ok(!r.doc.comps.some((c) => c.id === SPINNER));
    assert.deepEqual(validate(r.doc, 'ae'), []);
  });
});

test('P3-34, identity [11]: a token with no entry in a run that was read is treated like a layer that failed: no deletion', () => {
  withRun((run) => {
    const { [DIM]: _gone, ...layers } = run.records.layers;
    run.session.edit(`${HELP} var l = find('aeb:${DIM}'); l.comment = 'a note'; l.property('ADBE Marker').removeKey(1);`);
    const r = read(run, { layers, comps: run.records.comps });
    assert.deepEqual(r.deleted, []);
    assert.ok(r.uncompared.some((u) => u.id === DIM && /no record of this layer/.test(u.reason)));
  });
});

test('identity [10]: a comp a precompose made is said to hold the comment and marker it copied, not to be a copy of that comp', () => {
  withRun((run) => {
    run.session.edit(`${HELP} var l = find('aeb:${CLOSE}'); l.containingComp.layers.precompose([l.index], 'G', true);`);
    const row = read(run).items.find((i) => i.code === 'HUMAN_COMP_ADDED');
    assert.match(row?.message ?? '', /comp "G" is a human's: it holds the comment and marker of fig:12:1, so it is a copy of that comp or a precompose's comp/);
  });
});

// ---------------------------------------------------------------------------- the fit of the record

const shifted = (e: ExportDoc, layers: number, comps: number): ExportDoc => {
  const out = structuredClone(e);
  for (const c of out.comps) {
    if (c.itemId !== undefined) c.itemId += comps;
    for (const l of c.layers) l.identity.layerId += layers;
  }
  for (const p of out.projectComps ?? []) p.itemId += comps;
  return out;
};
const readOf = (run: Run, e: ExportDoc, records: IdMap | null = run.records): ReadExportResult => readExport(run.snapshot.doc, run.expected, e, {}, records === null ? {} : { records });
const renumbered = (r: ReadExportResult): number => rows(r, 'IDENTITY_IDS_RENUMBERED').length;

test('P3-34: a record on its own project fits, with work on it, and says nothing', () => {
  withRun((run) => {
    run.session.edit(`${HELP} nudge(find('aeb:${CLOSE}')); find('aeb:${FAB}').comment = 'a note'; var a = find('aeb:${MENU}'), b = find('aeb:fig:12:50'); a.comment = 'aeb:fig:12:50'; b.comment = 'aeb:${MENU}';`);
    const r = read(run);
    assert.equal(renumbered(r), 0);
    assert.equal(r.identity.record, run.records);
  });
});

for (const [name, layers, comps] of [['every id shifted up', 5000, 5000], ['every id shifted by one', 1, 0], ['every id shifted by minus one, comps too', -1, 12], ['comps shifted by one and layers far', 3000, 1]] as const) {
  test(`P3-34: ${name}: the record does not fit, it says so, and an untouched project reads as no change and no deletion`, () => {
    withRun((run) => {
      const r = readOf(run, shifted(run.session.export(run.dir).export, layers, comps));
      assert.equal(renumbered(r), 1);
      assert.equal(r.items.find((i) => i.code === 'IDENTITY_IDS_RENUMBERED')?.level, 'warn');
      assert.equal(r.identity.record, null);
      assert.deepEqual([r.changes, r.added, r.deleted, r.moved], [[], [], [], []]);
    });
  });
}

test('P3-34: an edit still reads through a record that does not fit, and a comp edit too', () => {
  withRun((run) => {
    run.session.edit(`${HELP} nudge(find('aeb:${CLOSE}')); compBy('Spinner').duration = 3.5;`);
    const r = readOf(run, shifted(run.session.export(run.dir).export, 5000, 5000));
    assert.equal(renumbered(r), 1);
    assert.deepEqual(pointers(r).sort(), [`${CLOSE}/transform/position`, `${SPINNER}/durationFrames`].sort());
  });
});

test('P3-34: one Layer.id on two comps is no project, and the read does not change with their order', () => {
  withRun((run) => {
    const e = run.session.export(run.dir).export;
    const home = e.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
    const copy = { ...structuredClone(home), itemId: 2001, name: 'Home 2' };
    const twice = (list: ExportDoc['comps']): ExportDoc => ({ ...e, comps: list, projectComps: [...(e.projectComps ?? []), { itemId: 2001, name: 'Home 2' }] });
    const one = readOf(run, twice([...e.comps, copy]));
    const two = readOf(run, twice([copy, ...e.comps]));
    assert.equal(renumbered(one), 1);
    assert.deepEqual([one.deleted, one.moved, one.changes], [[], [], []]);
    assert.deepEqual([two.deleted, two.moved, two.changes], [[], [], []]);
    assert.deepEqual(one.identity.ids, two.identity.ids);
  });
});

test('P3-34, p52: a project imported into another renumbers every id: the record is dropped and the build reads whole, and a second import is a second copy that reads as one', () => {
  withRun((run) => {
    const file = `/fake-ae-session/saved.aep`;
    const edit = (script: string): void => void run.session.edit(`${HELP} ${script}`);
    run.session.fake._vfs.mkdir('/fake-ae-session');
    edit(`app.project.save(new File(${JSON.stringify(file)}));
      var o = new ImportOptions(new File(${JSON.stringify(file)})); o.importAs = ImportAsType.PROJECT;
      var i, first = []; for (i = 1; i <= app.project.numItems; i++) { first.push(app.project.item(i)); }
      app.project.importFile(o);
      for (i = 0; i < first.length; i++) { if (first[i] instanceof CompItem) { first[i].remove(); } }`);
    const once = read(run);
    assert.equal(renumbered(once), 1);
    assert.deepEqual([once.deleted, once.added, once.moved, once.changes], [[], [], [], []]);
    assert.notEqual(once.identity.ids.layers[CLOSE], run.records.layers[CLOSE]);
    edit(`var o = new ImportOptions(new File(${JSON.stringify(file)})); o.importAs = ImportAsType.PROJECT; app.project.importFile(o);`);
    const twice = read(run);
    assert.equal(renumbered(twice), 1);
    assert.deepEqual([twice.deleted, twice.moved, twice.changes], [[], [], []], 'one whole copy is the build, by the oldest and by reach');
    assert.ok(twice.added.length > 0 && twice.added.every((a) => a.copyOf !== undefined), 'and the other is a copy, layer by layer');
  });
});

test('contract [7]: a Lottie comp ref with a space mints an id with none, so an untouched bundle reads no change, with its run and with none', () => {
  const shape = (nm: string): unknown => ({ ty: 4, ind: 1, nm, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 60, st: 0, shapes: [] });
  const shown = (ind: number, refId: string): unknown => ({ ty: 0, ind, nm: refId, refId, w: 100, h: 100, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [50, 50, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 60, st: 0 });
  const ids = ['Comp 1', 'Comp 2'];
  const doc = importLottie({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 100, h: 100, nm: 'L', assets: ids.map((id) => ({ id, nm: id, layers: [shape(`in ${id}`)] })), layers: ids.map((id, i) => shown(i + 1, id)) } as never);
  assert.ok(doc.comps.every((c) => !/\s/.test(c.id)), doc.comps.map((c) => c.id).join());
  const b = buildAndRun(doc);
  try {
    const e = b.run.export as ExportDoc;
    assert.deepEqual(e.comps.map((c) => c.comment), e.comps.map(() => ''), 'the whole id is the token, and no part of it a note');
    for (const records of [recordsOf(e), null]) {
      const r = readExport(b.snapshot.doc, b.expected, e, {}, records === null ? {} : { records });
      assert.deepEqual([r.changes, r.added, r.deleted], [[], [], []]);
    }
  } finally {
    b.cleanup();
  }
});

test('editScript still runs by token, so it refuses what the fake no longer holds', () => {
  withRun((run) => {
    assert.throws(() => editOnFake(run.session, { rename: { token: 'aeb:fig:99:9', to: 'x' } }), /no layer holds/);
  });
});
