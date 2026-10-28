#include "evidence.jsx"
(function () {
  PROBE.begin("p01_channel");
  try {
    PROBE.add("es_version", $.version);
    PROBE.add("os", $.os);
    PROBE.add("typeof_JSON", typeof JSON);
    PROBE.add("typeof_Array_map", typeof Array.prototype.map);
    PROBE.add("typeof_Object_keys", typeof Object.keys);
    PROBE.attempt("pref_scripting_file_network", function () { return app.preferences.getPrefAsLong("Main Pref Section", "Pref_SCRIPTING_FILE_NETWORK_SECURITY"); });
    PROBE.add("activeItem_after_newProject", app.project.activeItem ? app.project.activeItem.name : null);
    PROBE.add("numItems_after_newProject", app.project.numItems);
    PROBE.add("has_buildNumber", (typeof app.buildNumber !== "undefined"));
    PROBE.attempt("buildNumber", function () { return app.buildNumber; });
    PROBE.add("include_fileName", String($.fileName));
    PROBE.add("includePath", String($.includePath));
    PROBE.add("isWatchFolder", app.isWatchFolder);
    PROBE.attempt("app_activeViewer", function () { return app.activeViewer ? String(app.activeViewer.type) : null; });
    // round-trip stress: a 400-char string with all printable ASCII, and non-ASCII
    var s = "";
    for (var i = 32; i < 127; i++) s += String.fromCharCode(i);
    PROBE.add("ascii_roundtrip", s + s + s + s);
    PROBE.add("unicode_roundtrip", "caf" + String.fromCharCode(0xe9) + " " + String.fromCharCode(0x2014) + " " + String.fromCharCode(0x65e5, 0x672c) + " " + String.fromCharCode(0xd83d, 0xde00));
    PROBE.add("nested", { a: [1, 2.5, -3e-7, "x"], b: { c: true, d: null }, e: [] });
    // name length test: one deliberately long folder, read back its name length
    var longName = "";
    for (var j = 0; j < 300; j++) longName += String.fromCharCode(65 + (j % 26));
    var fld = app.project.items.addFolder(longName);
    PROBE.add("folder_name_len_set_300_readback", fld.name.length);
    fld.remove();
    // write-file check (expected to fail silently with the pref off)
    PROBE.attempt("file_write_test", function () {
      var f = new File(PROBE.outDir + "/write_test.txt"); var ok = f.open("w"); var w = f.write("hello"); f.close();
      return { open: ok, write: w, exists: f.exists, length: f.length, error: String(f.error) };
    });
    var comp = app.project.items.addComp("p01", 200, 100, 1, 1, 30);
    PROBE.add("activeItem_after_addComp", app.project.activeItem ? app.project.activeItem.name : null);
    comp.openInViewer();
    PROBE.add("activeItem_after_openInViewer", app.project.activeItem ? app.project.activeItem.name : null);
    PROBE.add("frontmost_hint", "see osascript 'frontmost' check on the shell side");
  } catch (e) { PROBE.err("main", e); }
  PROBE.add("saved", PROBE.end());
})();
