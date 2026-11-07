// The one way a script of ours runs in After Effects. An exception that reaches AE puts up a modal nothing unattended can dismiss, so no script lets one through: `guarded` wraps a body in a catch
// and the script always returns. What happened goes to a result file beside the script, and the Node side fails the run on that file (`requireDone`). P3-22's "a no-op edit must fail the run" is met
// here, not by a throw: a run with no file, with an error, or that did nothing fails.
//
// The file is a saved project. With the write preference off `File.open('w')` throws and leaves 0 bytes, and `project.save` works (p01), so the result is one more channel in project folder names,
// `AEB:edit:<index>:<chunk>`, which src/ae/rifx.ts reads as it reads every other. The writer is this file's own and no line of the runtime's (L-19).
//
// After a failure the project is put back: the partial edit is closed unsaved and the project the script found is opened again, so AE is left idle on a saved project and nothing runs on a half-made one.
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readChannel, walkRifx } from '../../src/ae/rifx.ts';

export const EDIT_CHANNEL = 'edit';

export interface EditResult {
  ok: boolean;
  step: string; // where it stopped, or the last step on a finished run
  error: string | null;
  did: string[];
}

/** The result file beside a script: `<dir>/<name>.jsx` reports in `<dir>/<name>.result.aep`. */
export const resultFileOf = (script: string): string => script.replace(/\.jsx$/i, '.result.aep');

/**
 * ES3 text for a body that may throw anywhere. The body sees `step(name)` to say what it starts, `done()` to say that finished, and `home`, the project file it found, or null. `helpers` are
 * function declarations and the vars they read. Both run in a function of their own inside the try, where ES3 has a declaration at the top of a function body, so a name the body or a helper
 * declares is theirs alone: edit-script's precompose declares `home` as a comp, which in guarded's own scope put the project back on a CompItem (closures audit, guarded.ts:91). `reopen` is a
 * file to open first and stand on, closing whatever stands there unsaved, so a run never starts on what an earlier one left.
 */
export function guarded(result: string, script: { helpers?: string; body: string; reopen?: string }): string {
  return `var RESULT = ${JSON.stringify(result)}, REOPEN = ${JSON.stringify(script.reopen ?? null)};
(function () {
  var did = [], at = 'start', failure = null, home = null, undo = false, quiet = false;
  function step(name) { at = name; }
  function done(name) { did.push(name === undefined ? at : name); }
  function quoted(s) {
    var out = '', i, c, h;
    s = String(s);
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c === 34 || c === 92) { out += '\\\\' + s.charAt(i); }
      else if (c <= 32 || c > 126) { h = c.toString(16); while (h.length < 4) { h = '0' + h; } out += '\\\\u' + h; }
      else { out += s.charAt(i); }
    }
    return '"' + out + '"';
  }
  function report() {
    var list = [], i, text, parent = null, n = 0, name;
    for (i = 0; i < did.length; i++) { list.push(quoted(did[i])); }
    text = '{"ok":' + (failure === null ? 'true' : 'false') + ',"step":' + quoted(at) + ',"error":' + (failure === null ? 'null' : quoted(failure)) + ',"did":[' + list.join(',') + ']}';
    try {
      parent = app.project.items.addFolder('AEB evidence (safe to delete)');
      for (i = 0; i < text.length; i += 180) {
        name = String(n);
        while (name.length < 3) { name = '0' + name; }
        app.project.items.addFolder('AEB:${EDIT_CHANNEL}:' + name + ':' + text.substring(i, i + 180)).parentFolder = parent;
        n++;
      }
      app.project.items.addFolder('AEB:${EDIT_CHANNEL}:END:' + n).parentFolder = parent;
      app.project.save(new File(RESULT));
    } catch (e0) {
      failure = failure === null ? 'the result did not save: ' + e0.toString() : failure;
    }
    try { if (parent !== null) { parent.remove(); } } catch (e1) { parent = null; }
    return text;
  }
  function settle() {
    try {
      if (home === null) { return; }
      if (failure === null) { app.project.save(home); return; }
      app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
      app.open(home);
    } catch (e2) { home = null; }
  }
  var outcome = '';
  try {
    app.beginSuppressDialogs();
    quiet = true;
  } catch (e3) { quiet = false; }
  try {
    if (REOPEN !== null) {
      step('open the project afresh');
      if (app.project) { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); }
      app.open(new File(REOPEN));
    }
    home = app.project.file;
    app.beginUndoGroup('a scripted human');
    undo = true;
    (function () {
  ${script.helpers ?? ''}
    ${script.body}
    }());
  } catch (err) {
    failure = err.toString();
  }
  try { if (undo) { app.endUndoGroup(); } } catch (e4) { undo = false; }
  outcome = report();
  settle();
  try { if (quiet) { app.endSuppressDialogs(false); } } catch (e5) { quiet = false; }
  return outcome;
}());
`;
}

/** What a saved result file says. Throws where there is none to read: a script that wrote nothing is a run that failed. */
export function parseResult(bytes: Buffer, file: string): EditResult {
  const text = readChannel(walkRifx(bytes))[EDIT_CHANNEL]?.text;
  if (text === undefined) throw new Error(`${file} holds no ${EDIT_CHANNEL} channel`);
  return JSON.parse(text) as EditResult;
}

/** The run's verdict: an error, a script that stopped early or one that did nothing is a failure, whatever After Effects answered. */
export function requireDone(r: EditResult, file: string): EditResult {
  if (!r.ok || r.error !== null) throw new Error(`${file}: the edit stopped at ${r.step}: ${r.error}, after ${r.did.join(', ') || 'nothing'}`);
  if (r.did.length === 0) throw new Error(`${file}: the edit did nothing, and a no-op must fail the run (P3-22)`);
  return r;
}

/** One script on real AE through `aeb ae run`, the display held on, and its result read. Fails on the result file, a run with none included. */
export function runOnAe(script: string, text: string): EditResult {
  const result = resultFileOf(script);
  rmSync(result, { force: true });
  writeFileSync(script, text);
  const root = path.resolve(import.meta.dirname, '..', '..');
  const run = spawnSync('caffeinate', ['-dimsu', process.execPath, path.join(root, 'bin', 'aeb.js'), 'ae', 'run', script], { encoding: 'utf8', cwd: root, env: process.env });
  process.stderr.write(run.stderr);
  let bytes: Buffer;
  try {
    bytes = readFileSync(result);
  } catch {
    throw new Error(`${result} is not there, so nothing says the script ran: ${run.stdout.slice(-400)}`);
  }
  return requireDone(parseResult(bytes, result), result);
}
