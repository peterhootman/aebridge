// p32_save_windows: one app.project.save and nothing else, so a loop of these says whether AE's Save Project and Executing Script
// windows pile up with the display on. REPORT.md section 18 holds the loop and the readings. Run a copy from a folder that holds
// ease-matrix.aep and evidence.jsx, with `aeb ae run <copy>`: the first run opens that project, closing the open one without saving, and every run
// saves it back over itself. It writes no result; the launcher's exit and time, the file's mtime and the window list from outside
// are the readings.
#include "evidence.jsx"
(function () {
  var here = new File($.fileName).parent.fsName;
  var target = new File(here + "/ease-matrix.aep");
  var open = app.project.file;
  if (!open || open.fsName !== target.fsName) {
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.open(target);
  }
  app.project.save(target);
})();
