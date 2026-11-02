// The human in a round trip is a script, and says so (P3-22): one ES3 text, generated with its tokens in a banner, run unchanged on the fake and on real
// After Effects. Layers are found by the token on their comment, never by index, and it shares no code with the runtime (L-19), so a wrong writer and
// a wrong editor cannot agree. A no-op must fail, since the verdict it is read against is a pass: anything it cannot find throws, and it reports what
// it did as its value, which a run through `aeb ae run` prints.

export interface Edits {
  rename?: { token: string; to: string };
  move?: { token: string; by: [number, number] }; // a static Position
  addShape?: { comp: string; name: string }; // comp by the token on its comment
  duplicate?: { token: string };
  precompose?: { tokens: string[]; name: string; open?: boolean }; // moveAllAttributes true, open: the new comp left in the viewer, as the dialog's box does
  slide?: { token: string; by: number };
  save?: boolean; // save the project afterwards, as an animator does
}

export function editScript(edits: Edits): string {
  return `var EDIT = ${JSON.stringify(edits)};
(function () {
  var did = [], stop = null;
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
  try {
    if (EDIT.rename) {
      find(EDIT.rename.token).name = EDIT.rename.to;
      did.push('rename');
    }
    if (EDIT.move) {
      var pos = find(EDIT.move.token).property('ADBE Transform Group').property('ADBE Position');
      var was = pos.value;
      if (pos.numKeys > 0) { throw new Error(EDIT.move.token + ' is keyed'); }
      pos.setValue([was[0] + EDIT.move.by[0], was[1] + EDIT.move.by[1], was[2]]);
      did.push('move');
    }
    if (EDIT.addShape) {
      var shape = findComp(EDIT.addShape.comp).layers.addShape();
      shape.name = EDIT.addShape.name;
      var group = shape.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
      group.name = 'Added group';
      var vectors = group.property('ADBE Vectors Group');
      vectors.addProperty('ADBE Vector Shape - Rect').property('ADBE Vector Rect Size').setValue([64, 32]);
      vectors.addProperty('ADBE Vector Graphic - Fill').property('ADBE Vector Fill Color').setValue([0.2, 0.6, 0.4, 1]);
      did.push('addShape');
    }
    if (EDIT.duplicate) {
      find(EDIT.duplicate.token).duplicate();
      did.push('duplicate');
    }
    if (EDIT.slide) {
      var slid = find(EDIT.slide.token);
      slid.startTime = slid.startTime + EDIT.slide.by;
      did.push('slide');
    }
    if (EDIT.precompose) {
      var first = find(EDIT.precompose.tokens[0]), home = first.containingComp, picked = [], k, sub;
      for (k = 0; k < EDIT.precompose.tokens.length; k++) { picked.push(find(EDIT.precompose.tokens[k]).index); }
      picked.sort(function (a, b) { return a - b; });
      sub = home.layers.precompose(picked, EDIT.precompose.name, true);
      if (EDIT.precompose.open) { sub.openInViewer(); }
      did.push('precompose');
    }
    if (EDIT.save) {
      app.project.save();
      did.push('save');
    }
  } catch (e) {
    stop = e.toString();
  }
  if (stop !== null) { throw new Error('the edit did not happen: ' + stop + ' after ' + did.join(', ')); }
  return did.join(', ');
}());
`;
}
