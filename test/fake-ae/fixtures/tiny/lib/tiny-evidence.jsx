// tiny-evidence.jsx: the folder-name evidence channel of ARCHITECTURE 6.8, as the fake AE's test bundle uses it
// (ECMAScript 3). Each payload's ASCII JSON is cut into chunks of at most 200 characters, never next to a space
// (AE trims leading and trailing spaces from item names, measured p01/p02), stored as project folders
// AEB:<name>:<index>:<chunk> plus AEB:<name>:END:<count> inside one parent folder, the project is saved to
// EVIDENCE/<stem>-<nn>.aep (works with the write preference off, measured p01), the parent folder is removed and
// the project is saved back to its own path.
var TEV = {};
TEV.PARENT = 'AEB evidence (safe to delete)';
TEV.SIZE = 200;
TEV.pad = function (n, w) {
  var s = String(n);
  while (s.length < w) {
    s = '0' + s;
  }
  return s;
};
TEV.split = function (json) {
  var out = [];
  var i = 0;
  var end;
  while (i < json.length) {
    end = Math.min(i + TEV.SIZE, json.length);
    while (end < json.length && end > i + 1 && (json.charAt(end - 1) === ' ' || json.charAt(end) === ' ')) {
      end--;
    }
    out.push(json.substring(i, end));
    i = end;
  }
  return out;
};
TEV.nextFile = function (folder, stem) {
  var nn, f;
  for (nn = 1; nn < 100; nn++) {
    f = new File(folder.absoluteURI + '/' + stem + '-' + TEV.pad(nn, 2) + '.aep');
    if (!f.exists) {
      return f;
    }
  }
  return new File(folder.absoluteURI + '/' + stem + '-99.aep');
};
// payloads: [{ name: 'run', json: '...' }, ...]; returns the File the evidence project was saved to.
TEV.save = function (payloads, evidenceFolder, stem) {
  var original = app.project.file;
  var parent = app.project.items.addFolder(TEV.PARENT);
  var p, c, chunks, f, target;
  for (p = 0; p < payloads.length; p++) {
    chunks = TEV.split(payloads[p].json);
    for (c = 0; c < chunks.length; c++) {
      f = app.project.items.addFolder('AEB:' + payloads[p].name + ':' + TEV.pad(c, 3) + ':' + chunks[c]);
      f.parentFolder = parent;
    }
    f = app.project.items.addFolder('AEB:' + payloads[p].name + ':END:' + chunks.length);
    f.parentFolder = parent;
  }
  target = TEV.nextFile(evidenceFolder, stem);
  app.project.save(target);
  parent.remove();
  if (original) {
    app.project.save(original);
  }
  return target;
};
