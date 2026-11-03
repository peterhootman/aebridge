// The human in a round trip is a script, and says so (P3-22): one ES3 text, generated with its tokens in a banner, run unchanged on the fake and on real
// After Effects. Layers are found by the token on their comment, never by index, and it shares no code with the runtime (L-19), so a wrong writer and
// a wrong editor cannot agree. A no-op must fail, since the verdict it is read against is a pass: what it cannot find stops it inside `guarded`, which reaches no
// modal, and its result file says so, which is what fails the run (guarded.ts).

import path from 'node:path';
import type { FakeSession } from '../fake-ae/session.ts';
import { guarded, parseResult, requireDone, resultFileOf, runOnAe, type EditResult } from './guarded.ts';

export interface Edits {
  rename?: { token: string; to: string };
  move?: { token: string; by: [number, number] }; // a static Position
  addShape?: { comp: string; name: string }; // comp by the token on its comment
  duplicate?: { token: string };
  precompose?: { tokens: string[]; name: string; open?: boolean }; // moveAllAttributes true, open: the new comp left in the viewer, as the dialog's box does
  slide?: { token: string; by: number };
  notes?: { token: string; text: string; place: 'over' | 'before' | 'after' | 'above' }[]; // notes typed in the Comment column, where a human finds the token
  duplicatePrecompose?: { token: string; name: string }; // a copy, then the original precomposed alone: P3-28's worst case, two holders and no id on record
  swapPaints?: { token: string }; // the Fill and the Stroke of the first group holding both change places
  effectOff?: { token: string }; // the first effect of a layer switched off, which the IR has no field for
  textStroke?: { token: string; width: number }; // a stroke on a text layer the build gave none
  save?: boolean; // save the project afterwards, as an animator does
}

/** The two edits of the live run of the read side, on the section 7 example and on UI Card: test/fixtures/export-corpus/edited holds what real AE made of each. */
export const LIVE_SECTION7: Edits = {
  rename: { token: 'aeb:fig:12:50', to: 'Hero renamed in AE' },
  move: { token: 'aeb:fig:12:21', by: [40, -12] },
  addShape: { comp: 'aeb:fig:12:1', name: 'Human shape' },
  duplicate: { token: 'aeb:fig:12:40' },
  precompose: { tokens: ['aeb:fig:12:50', 'aeb:fig:12:20'], name: 'Pre Hero' },
  notes: [{ token: 'aeb:fig:12:34', text: 'a note of a client', place: 'over' }],
  save: true,
};

export const LIVE_CARD: Edits = {
  rename: { token: 'aeb:fig:6:8', to: 'Back Arrow, renamed' },
  move: { token: 'aeb:fig:6:7', by: [40, -12] },
  addShape: { comp: 'aeb:fig:6:5', name: 'Human shape' },
  duplicatePrecompose: { token: 'aeb:fig:6:46', name: 'Tile group' },
  swapPaints: { token: 'aeb:fig:6:37' },
  effectOff: { token: 'aeb:fig:6:56' },
  textStroke: { token: 'aeb:fig:6:52', width: 3 },
  notes: [
    { token: 'aeb:fig:6:44', text: 'client: keep this arc', place: 'over' },
    { token: 'aeb:fig:6:41', text: 'client wants this', place: 'before' },
    { token: 'aeb:fig:6:38', text: 'bigger', place: 'after' },
    { token: 'aeb:fig:6:35', text: 'a line above', place: 'above' },
  ],
  save: true,
};

/** `result` is the file the script reports in: a real path for a run on After Effects, RESULT_ON_FAKE for one on the fake. `reopen` is the saved project a run on After Effects starts from. */
export function editScript(edits: Edits, result: string, reopen?: string): string {
  return guarded(result, {
    ...(reopen !== undefined ? { reopen } : {}),
    helpers: `var EDIT = ${JSON.stringify(edits)};
  function token(item) {
    return String(item.comment || '').split(/\\r\\n|\\r|\\n/)[0];
  }
  function comps() {
    var out = [], i;
    for (i = 1; i <= app.project.numItems; i++) {
      if (app.project.item(i) instanceof CompItem) { out.push(app.project.item(i)); }
    }
    return out;
  }
  function find(t) {
    var list = comps(), i, j;
    for (i = 0; i < list.length; i++) {
      for (j = 1; j <= list[i].numLayers; j++) {
        if (token(list[i].layer(j)) === t) { return list[i].layer(j); }
      }
    }
    throw new Error('no layer holds ' + t);
  }
  function findComp(t) {
    var list = comps(), i;
    for (i = 0; i < list.length; i++) {
      if (token(list[i]) === t) { return list[i]; }
    }
    throw new Error('no comp holds ' + t);
  }
`,
    body: `
    if (EDIT.rename) {
      step('rename');
      find(EDIT.rename.token).name = EDIT.rename.to;
      done('rename');
    }
    if (EDIT.move) {
      step('move');
      var pos = find(EDIT.move.token).property('ADBE Transform Group').property('ADBE Position');
      var was = pos.value;
      if (pos.numKeys > 0) { throw new Error(EDIT.move.token + ' is keyed'); }
      pos.setValue([was[0] + EDIT.move.by[0], was[1] + EDIT.move.by[1], was[2]]);
      done('move');
    }
    if (EDIT.addShape) {
      step('addShape');
      var shape = findComp(EDIT.addShape.comp).layers.addShape();
      shape.name = EDIT.addShape.name;
      var group = shape.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
      group.name = 'Added group';
      var vectors = group.property('ADBE Vectors Group');
      vectors.addProperty('ADBE Vector Shape - Rect').property('ADBE Vector Rect Size').setValue([64, 32]);
      vectors.addProperty('ADBE Vector Graphic - Fill').property('ADBE Vector Fill Color').setValue([0.2, 0.6, 0.4, 1]);
      done('addShape');
    }
    if (EDIT.duplicate) {
      step('duplicate');
      find(EDIT.duplicate.token).duplicate();
      done('duplicate');
    }
    if (EDIT.slide) {
      step('slide');
      var slid = find(EDIT.slide.token);
      slid.startTime = slid.startTime + EDIT.slide.by;
      done('slide');
    }
    if (EDIT.precompose) {
      step('precompose');
      var first = find(EDIT.precompose.tokens[0]), home = first.containingComp, picked = [], k, sub;
      for (k = 0; k < EDIT.precompose.tokens.length; k++) { picked.push(find(EDIT.precompose.tokens[k]).index); }
      picked.sort(function (a, b) { return a - b; });
      sub = home.layers.precompose(picked, EDIT.precompose.name, true);
      if (EDIT.precompose.open) { sub.openInViewer(); }
      done('precompose');
    }
    if (EDIT.duplicatePrecompose) {
      step('duplicatePrecompose');
      var held = find(EDIT.duplicatePrecompose.token);
      held.duplicate();
      held.containingComp.layers.precompose([held.index], EDIT.duplicatePrecompose.name, true);
      done('duplicatePrecompose');
    }
    if (EDIT.swapPaints) {
      step('swapPaints');
      var groupOf = function (list) {
        var n, m, kids, fillAt, strokeAt, found;
        for (n = 1; n <= list.numProperties; n++) {
          kids = list.property(n);
          if (kids.matchName !== 'ADBE Vector Group') { continue; }
          kids = kids.property('ADBE Vectors Group');
          fillAt = 0;
          strokeAt = 0;
          for (m = 1; m <= kids.numProperties; m++) {
            if (kids.property(m).matchName === 'ADBE Vector Graphic - Fill') { fillAt = m; }
            if (kids.property(m).matchName === 'ADBE Vector Graphic - Stroke') { strokeAt = m; }
          }
          if (fillAt && strokeAt) { return { list: kids, fill: fillAt, stroke: strokeAt }; }
          found = groupOf(kids);
          if (found) { return found; }
        }
        return null;
      };
      var paints = groupOf(find(EDIT.swapPaints.token).property('ADBE Root Vectors Group'));
      if (!paints) { throw new Error(EDIT.swapPaints.token + ' holds no group with a Fill and a Stroke'); }
      paints.list.property(paints.fill).moveTo(paints.stroke);
      done('swapPaints');
    }
    if (EDIT.effectOff) {
      step('effectOff');
      var parade = find(EDIT.effectOff.token).property('ADBE Effect Parade');
      if (parade.numProperties === 0) { throw new Error(EDIT.effectOff.token + ' holds no effect'); }
      parade.property(1).enabled = false;
      done('effectOff');
    }
    if (EDIT.textStroke) {
      step('textStroke');
      var source = find(EDIT.textStroke.token).property('ADBE Text Properties').property('ADBE Text Document');
      var doc = source.value;
      doc.applyStroke = true;
      doc.strokeColor = [1, 0, 0];
      doc.strokeWidth = EDIT.textStroke.width;
      doc.strokeOverFill = false;
      source.setValue(doc);
      done('textStroke');
    }
    if (EDIT.notes) {
      step('notes');
      for (var w = 0; w < EDIT.notes.length; w++) {
        var one = EDIT.notes[w], noted = find(one.token), rest = String(noted.comment).split(/\\r\\n|\\r|\\n/).slice(1);
        noted.comment = (one.place === 'over' ? one.text : one.place === 'before' ? one.text + ' ' + one.token : one.place === 'after' ? one.token + ' ' + one.text : one.text + '\\r' + one.token) + (one.place !== 'over' && rest.length ? '\\r' + rest.join('\\r') : '');
      }
      done('notes');
    }
    if (EDIT.save) {
      step('save');
      app.project.save();
      done('save');
    }
`,
  });
}

/** Where a script reports on the fake, which has no folder of the caller's to stand in. */
export const RESULT_ON_FAKE = '/fake-ae-session/edit.result.aep';

/** An edit on the fake, held to its result file as a run on After Effects is. */
export function editOnFake(session: FakeSession, edits: Edits): EditResult {
  session.edit(editScript(edits, RESULT_ON_FAKE));
  const file = session.fake._vfs.files().find((f) => f.path === RESULT_ON_FAKE);
  if (file === undefined) throw new Error(`${RESULT_ON_FAKE} is not there, so nothing says the script ran`);
  return requireDone(parseResult(file.data, RESULT_ON_FAKE), RESULT_ON_FAKE);
}

// The two live edits on real After Effects, from the saved project of a clean run:
//   node --experimental-strip-types --no-warnings test/roundtrip/edit-script.ts section7|card <bundle.aep> <folder for the script>
if (process.argv[1] !== undefined && process.argv[1] === import.meta.filename) {
  const [which, project, folder] = process.argv.slice(2) as [string, string, string];
  const script = path.join(folder, `edit-${which}.jsx`);
  try {
    console.log(runOnAe(script, editScript(which === 'card' ? LIVE_CARD : LIVE_SECTION7, resultFileOf(script), project)).did.join(', '));
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
