// aeb-evidence.jsx: the folder-name evidence channel and the file channel (ARCHITECTURE.md section 6.8).
//
// The AE preference "Allow Scripts to Write Files and Access Network" is assumed off. With it off,
// File.open('w') throws "Permission denied" and leaves a 0-byte file, but app.project.save(File) and
// comp.saveFrameToPng still work (measured, probe p01). So text comes back as project folder names:
//   AEB:<name>:<index, 3 or more digits>:<chunk>     (chunk at most runtime.folderChunkChars = 200 characters)
//   AEB:<name>:END:<count>
// inside one parent folder "AEB evidence (safe to delete)", then the project is saved as
// EVIDENCE/<name>-<nn>.aep, the parent folder is removed and the project is saved again to its own path.
// AE trims leading and trailing spaces from item names (measured, p01 and p02), so a chunk never starts or
// ends with a space. Measured: 36 KB in 182 folders round-tripped byte-exact including \uXXXX escapes; a
// 300-character name reads back intact. src/ae/rifx.ts reads it back (readChannel).
//
// The text must be the output of AEB.stringify: ASCII, no raw line breaks, and spaces only inside JSON
// strings. That last property is what makes the fallback of chunk() legal: when a run of spaces is too long
// to split around, every space is rewritten as the JSON escape  , which parses to the same value.
//
// Exposes AEB.evidence.{chunk, prefState, writeText, leaveReason, nextNumber, saveChannel, PARENT}.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

if (typeof AEB !== 'object' || AEB === null) {
  AEB = {};
}

AEB.evidence = {};

AEB.evidence.PARENT = 'AEB evidence (safe to delete)';
// The channel is most of a long export (66 of 75 s on the ease matrix), so it says it is alive every so many folders: about 1.5 s.
AEB.evidence.FOLDERS_PER_TICK = 256;
AEB.evidence.PREF_KEY = 'Pref_SCRIPTING_FILE_NETWORK_SECURITY';
AEB.evidence.PREF_SECTIONS = ['Main Pref Section', 'Main Pref Section v2'];

AEB.evidence.pad = function (n, width) {
  var s = String(n);
  while (s.length < width) {
    s = '0' + s;
  }
  return s;
};

// Splits ASCII text into chunks of at most max characters, never ending a chunk with a space and never
// starting the next one with a space. Returns the list of chunks; joining them gives the input back, except
// in the escape fallback described in the header, where the spaces come back as \u0020.
AEB.evidence.chunk = function (text, max) {
  var out = AEB.evidence.chunkOnce(String(text), max);
  if (out === null) {
    out = AEB.evidence.chunkOnce(AEB.evidence.escapeSpaces(text), max);
  }
  return out;
};

// One splitting pass; null when no legal boundary exists (a leading or trailing space, or a run of spaces at
// least as long as the window).
AEB.evidence.chunkOnce = function (text, max) {
  var out = [], i = 0, n = text.length, end, lo;
  if (!(max >= 2)) {
    max = 200;
  }
  if (n === 0) {
    return out;
  }
  if (text.charAt(0) === ' ' || text.charAt(n - 1) === ' ') {
    return null;
  }
  while (i < n) {
    end = Math.min(i + max, n);
    lo = i + 1;
    while (end < n && end > lo && (text.charAt(end - 1) === ' ' || text.charAt(end) === ' ')) {
      end--;
    }
    if (end < n && (text.charAt(end - 1) === ' ' || text.charAt(end) === ' ')) {
      return null;
    }
    out.push(text.substring(i, end));
    i = end;
  }
  return out;
};

AEB.evidence.escapeSpaces = function (text) {
  return String(text).split(' ').join('\\u0020');
};

// Reads the write-preference state the way section 6.2 (10-caps) describes: getPrefAsLong in the two known
// sections (the first returned 0 on 26.5, measured p01); when neither resolves, a 1-byte probe file is
// written into probeDir (a Folder that must exist) and removed again. Returns a RunJson.pref record.
AEB.evidence.prefState = function (probeDir) {
  var res = { state: 'unknown' }, sections = AEB.evidence.PREF_SECTIONS, i, v, f, ok;
  for (i = 0; i < sections.length; i++) {
    try {
      if (app.preferences.havePref(sections[i], AEB.evidence.PREF_KEY)) {
        v = app.preferences.getPrefAsLong(sections[i], AEB.evidence.PREF_KEY);
        res.state = v ? 'on' : 'off';
        res.section = sections[i];
        return res;
      }
    } catch (e) {
      // try the next section name
    }
  }
  res.empirical = true;
  if (!probeDir || !probeDir.exists) {
    return res;
  }
  f = new File(probeDir.absoluteURI + '/aeb-pref-probe.txt');
  ok = false;
  try {
    f.encoding = 'UTF-8';
    if (f.open('w')) {
      ok = f.write('1') !== false;
      f.close();
    }
  } catch (e2) {
    ok = false;
  }
  res.state = ok ? 'on' : 'off';
  try {
    if (f.exists && !f.remove()) {
      res.probeFileLeft = true;
    }
  } catch (e3) {
    res.probeFileLeft = true;
  }
  return res;
};

// Writes ASCII text as a file with UTF-8 encoding and Unix line feeds set before open('w') (section 11.1).
// Returns true when the write went through; never throws.
AEB.evidence.writeText = function (file, text) {
  var ok = false;
  try {
    file.encoding = 'UTF-8';
    file.lineFeed = 'Unix';
    if (file.open('w')) {
      ok = file.write(text) !== false;
      file.close();
    }
  } catch (e) {
    ok = false;
    try {
      file.close();
    } catch (e2) {
      // already closed
    }
  }
  return ok;
};

// A run that saved no evidence still has one way to say why: the name of an empty file. File.open('w') creates the file and then
// throws when the write preference is off (p01), and a script read a 100-character result back this way on 26.5 with the preference
// off and no modal, so this needs no preference, no palette and no change to the project, which a refusal must leave as it was. The
// time keeps the name new on every run. Written as stopped-<ms>-<why>.txt; Node reads it after the launch (src/cli/ae.ts). Returns
// the file's name, or null when nothing could be left. Never throws.
AEB.evidence.leaveReason = function (dir, why) {
  var name, f;
  try {
    if (!dir || !dir.exists) {
      return null;
    }
    name = 'stopped-' + new Date().getTime() + '-' + String(why).replace(/[^A-Za-z0-9_.]+/g, '-').substring(0, 180) + '.txt';
    f = new File(dir.absoluteURI + '/' + name);
  } catch (e) {
    return null;
  }
  try {
    if (f.open('w')) {
      f.close();
    }
  } catch (e2) {
    // the preference is off, which is what leaves the file
  }
  try {
    return f.exists ? name : null;
  } catch (e3) {
    return null;
  }
};

// The next free two-digit sequence number for <name>-<nn> in dir: a number is taken when any of
// <name>-<nn>.aep, <name>-<nn>.json or the first split part <name>-<nn>.1.aep exists.
AEB.evidence.nextNumber = function (dir, name) {
  var n, nn, base;
  for (n = 1; n <= 99; n++) {
    nn = AEB.evidence.pad(n, 2);
    base = dir.absoluteURI + '/' + name + '-' + nn;
    if (!new File(base + '.aep').exists && !new File(base + '.json').exists && !new File(base + '.1.aep').exists) {
      return nn;
    }
  }
  return '99';
};

// Creates the channel folders for one text under `parent` (a fresh parent folder when none is given) and returns
// the parent. A caller that passes its own parent can remove it even when a chunk write throws halfway, so no
// partial AEB:<name>:* folders stay behind in the working project.
AEB.evidence.writeFolders = function (name, text, maxChars, parent, onFolders) {
  var items = app.project.items, chunks, i, f, width;
  if (!parent) {
    parent = items.addFolder(AEB.evidence.PARENT);
  }
  chunks = AEB.evidence.chunk(text, maxChars);
  width = Math.max(3, String(chunks.length).length);
  for (i = 0; i < chunks.length; i++) {
    f = items.addFolder('AEB:' + name + ':' + AEB.evidence.pad(i, width) + ':' + chunks[i]);
    f.parentFolder = parent;
    if (onFolders && i % AEB.evidence.FOLDERS_PER_TICK === 0) {
      onFolders();
    }
  }
  f = items.addFolder('AEB:' + name + ':END:' + chunks.length);
  f.parentFolder = parent;
  return { parent: parent, count: chunks.length };
};

// Splits text into parts of at most maxBytes characters (ASCII, so characters are bytes) at boundaries that
// are not next to a space, the same rule as chunk(), so every part is a legal channel payload on its own.
AEB.evidence.parts = function (text, maxBytes) {
  var out = [], i = 0, n = text.length, end;
  if (!(maxBytes > 0) || n <= maxBytes) {
    return [text];
  }
  while (i < n) {
    end = Math.min(i + maxBytes, n);
    while (end < n && end > i + 1 && (text.charAt(end - 1) === ' ' || text.charAt(end) === ' ')) {
      end--;
    }
    out.push(text.substring(i, end));
    i = end;
  }
  return out;
};

// The whole folder channel for one payload. opts:
//   name        'run' or 'export' (the <name> of the folder names and of the .aep files)
//   text        the AEB.stringify output
//   dir         the EVIDENCE Folder (must exist; with the preference off the script may not be able to create it)
//   maxChars    runtime.folderChunkChars (200)
//   maxBytes    runtime.evidenceMaxBytes (524288); larger payloads are split into <name>-<nn>.<k>.aep parts
//   workingFile the File the working project is saved to afterwards; null means the project's own file
//               (app.project.file read before the evidence save), and fallbackFile when it never had one
//   fallbackFile see workingFile
//   beforeWorkingSave  optional function called after the evidence copies are saved and before the
//               working project is saved (the runtime restores the project's bitsPerChannel there)
//   noWorkingSave  true: save only the evidence copies (a scratch project that carries nothing else)
//   onPart      optional function (k, parts) called before each part, 1 based, so a long save can say where it is, again
//               every FOLDERS_PER_TICK folders, and after its save
// Returns { number, files: [fsName...], folders, parts, saved: fsName or null, errors: [string...] }.
AEB.evidence.saveChannel = function (opts) {
  var res = { number: null, files: [], folders: 0, parts: 0, saved: null, errors: [] };
  var orig = null, parts, k, w, file, target, parent, tick;
  try {
    orig = app.project.file;
  } catch (e0) {
    orig = null;
  }
  res.number = AEB.evidence.nextNumber(opts.dir, opts.name);
  parts = AEB.evidence.parts(String(opts.text), opts.maxBytes);
  res.parts = parts.length;
  tick = function () {
    if (typeof opts.onPart === 'function') {
      opts.onPart(k + 1, parts.length);
    }
  };
  // Every part is a complete channel of its own: indices from 000 and its own END count, so Node reads each part
  // file alone and joins the texts in part order (src/ae/rifx.ts readChannelParts).
  for (k = 0; k < parts.length; k++) {
    w = null;
    parent = null;
    try {
      tick();
      parent = app.project.items.addFolder(AEB.evidence.PARENT);
      w = AEB.evidence.writeFolders(opts.name, parts[k], opts.maxChars || 200, parent, tick);
      res.folders += w.count + 1;
      file = new File(opts.dir.absoluteURI + '/' + opts.name + '-' + res.number + (parts.length > 1 ? '.' + (k + 1) : '') + '.aep');
      app.project.save(file);
      res.files.push(file.fsName);
      tick();
    } catch (e) {
      res.errors.push('part ' + (k + 1) + ': ' + String(e));
    }
    if (parent) {
      try {
        parent.remove();
      } catch (e2) {
        res.errors.push('remove channel folder: ' + String(e2));
      }
    }
  }
  if (typeof opts.beforeWorkingSave === 'function') {
    try {
      opts.beforeWorkingSave();
    } catch (e4) {
      res.errors.push('beforeWorkingSave: ' + String(e4));
    }
  }
  if (opts.noWorkingSave === true) {
    return res;
  }
  target = opts.workingFile || orig || opts.fallbackFile || null;
  if (target) {
    try {
      app.project.save(target);
      res.saved = target.fsName;
    } catch (e3) {
      res.errors.push('save working project: ' + String(e3));
    }
  } else {
    res.errors.push('the project had no file and no fallback path was given; it is now associated with the evidence copy');
  }
  return res;
};
