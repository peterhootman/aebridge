// tiny.jsx: the fake AE's hand-written test bundle (ECMAScript 3, ARCHITECTURE 12.2). It builds one small comp the
// way the runtime of section 6 does (data chunk through eval(File.read()), the 6.5 key order, the 6.6 selection
// discipline with executeCommand readback, track matte, time remap, text placement, layer style, evidence through
// the folder channel) and walks into every measured trap on purpose, recording what it saw in the 'traps'
// channel next to 'run' (run.json) in EVIDENCE/run-01.aep. Nothing here triggers a fake-AE violation, so
// runJsx accepts the run; the violation cases live in test/fake-ae/traps.test.ts.
#include "lib/tiny-json.jsx"
#include "lib/tiny-evidence.jsx"
#include "tiny.manifest.jsx"
(function () {
  var M = AEB_MANIFEST;
  var here = new File($.fileName).parent;
  var evidence = new Folder(here.absoluteURI + '/EVIDENCE');
  var T = {};
  var clock = 0;
  var i, k, p;
  var DESELECT = M.calibration['26.5-mac'].commands.deselectAll;
  var run = {
    'app': { 'version': app.version, 'buildNumber': app.buildNumber, 'esVersion': $.version, 'os': $.os },
    'pref': { 'state': 'unknown' },
    'buildId': M.buildId,
    'calibration': 'default',
    'chunks': [],
    'layers': {},
    'warnings': [],
    'summary': { 'layers': 0, 'built': 0, 'failed': 0, 'skipped': 0, 'textLayers': 0, 'substitutedFonts': 0, 'presets': 0, 'presetFailures': 0, 'ms': 0 },
    'presets': [],
    'easeArityAdjusted': [],
    'commands': [],
    'color': { 'workingSpaceBefore': '', 'linearizeBefore': false, 'linearBlendingBefore': false, 'bpcBefore': 8 },
    'channel': 'folders',
    'projectPath': '',
    'frames': []
  };

  function ms() {
    clock += $.hiresTimer / 1000;
    return Math.round(clock * 1000) / 1000;
  }
  function attempt(id, fn) {
    var v;
    try {
      v = fn();
      T[id] = (v === undefined) ? 'ok' : v;
    } catch (e) {
      T[id] = 'ERR ' + e.toString();
    }
    return T[id];
  }
  function warn(type, code, layerName, token, detail) {
    run.warnings.push({ 'type': type, 'code': code, 'layerName': layerName, 'token': token, 'detail': detail });
  }
  function nothingSelected(comp) {
    return comp.selectedLayers.length === 0 && comp.selectedProperties.length === 0;
  }
  // 6.6: Deselect All, verified by readback; one retry with the comp in the viewer.
  function deselect(comp, token) {
    var rec = { 'id': DESELECT, 'verified': false, 'retriedInViewer': false };
    var n;
    if (token) {
      rec.token = token;
    }
    app.executeCommand(DESELECT);
    rec.verified = nothingSelected(comp);
    if (!rec.verified) {
      comp.openInViewer();
      rec.retriedInViewer = true;
      app.executeCommand(DESELECT);
      rec.verified = nothingSelected(comp);
    }
    if (!rec.verified) {
      warn('command', 'COMMAND_UNVERIFIED', comp.name, token || '', 'Deselect All did not clear the selection; deselecting by hand');
      for (n = 1; n <= comp.numLayers; n++) {
        comp.layer(n).selected = false;
      }
    }
    run.commands.push(rec);
    return rec.verified;
  }
  function tag(layer, token, nodeId) {
    var mv = new MarkerValue('aeb');
    layer.comment = token;
    mv.setParameters({ 'nodeId': nodeId, 'fileKey': 'TINY', 'url': '' });
    mv.protectedRegion = true;
    layer.property('ADBE Marker').setValueAtTime(0, mv);
    run.layers[token] = { 'layerId': layer.id, 'ms': 0 };
    run.summary.layers++;
    run.summary.built++;
  }
  function transform(layer) {
    return layer.property('ADBE Transform Group');
  }

  // ---- 10-caps: write preference, read guarded, then settled empirically (6.2)
  var sections = ['Main Pref Section', 'Main Pref Section v2'];
  for (i = 0; i < sections.length; i++) {
    try {
      if (app.preferences.havePref(sections[i], 'Pref_SCRIPTING_FILE_NETWORK_SECURITY')) {
        run.pref.state = app.preferences.getPrefAsLong(sections[i], 'Pref_SCRIPTING_FILE_NETWORK_SECURITY') ? 'on' : 'off';
        run.pref.section = sections[i];
        break;
      }
    } catch (ePref) {}
  }
  var probe = new File(evidence.absoluteURI + '/aeb-write-probe.txt');
  attempt('file-write-pref-off', function () {
    probe.open('w');
    probe.write('x');
    probe.close();
    return 'written';
  });
  run.pref.empirical = true;
  if (run.pref.state === 'unknown') {
    run.pref.state = (T['file-write-pref-off'] === 'written') ? 'on' : 'off';
  }
  attempt('file-remove-pref-off', function () {
    return probe.remove();
  });
  run.pref.probeFileLeft = probe.exists;
  attempt('folder-create-pref-off', function () {
    return new Folder(evidence.absoluteURI + '/sub').create();
  });
  var verKey = String(parseFloat(app.version)) + '-' + (($.os.indexOf('Windows') === 0) ? 'win' : 'mac');
  run.calibration = M.calibration[verKey] ? verKey : 'default';
  T.env = { 'json': typeof JSON, 'map': typeof [].map, 'keys': typeof Object['keys'], 'version': app.version };

  // ---- 40-project
  var proj = app.project;
  run.color.workingSpaceBefore = proj.workingSpace;
  run.color.linearizeBefore = proj.linearizeWorkingSpace;
  run.color.linearBlendingBefore = proj.linearBlending;
  run.color.bpcBefore = proj.bitsPerChannel;
  proj.linearizeWorkingSpace = false;
  proj.linearBlending = false;
  proj.bitsPerChannel = 8;

  // ---- 30-locate and the chunk: eval(File.read()) after the byte check (6.3)
  var chunkFile = new File(here.absoluteURI + '/' + M.chunks[0].file);
  chunkFile.open('r');
  var src = chunkFile.read();
  chunkFile.close();
  if (src.length !== M.chunks[0].bytes) {
    warn('evidence', 'CHECKSUM_MISMATCH', '', '', M.chunks[0].file + ' has ' + src.length + ' bytes, the manifest says ' + M.chunks[0].bytes);
  }
  var tChunk = ms();
  eval(src);
  run.chunks.push({ 'file': M.chunks[0].file, 'ms': Math.round((ms() - tChunk) * 1000) / 1000 });
  var D = AEB_DATA_00;

  var folder = proj.items.addFolder(D.folder);
  var comp = proj.items.addComp(D.comp.name, D.comp.width, D.comp.height, 1, D.comp.duration, D.comp.fps);
  comp.parentFolder = folder;
  comp.bgColor = D.comp.bgColor;
  comp.comment = D.comp.token;
  T['active-item-null'] = (proj.activeItem === null);
  var cm = new MarkerValue('aeb');
  cm.setParameters({ 'fileKey': 'TINY', 'version': '0', 'buildId': M.buildId });
  cm.protectedRegion = true;
  comp.markerProperty.setValueAtTime(0, cm);
  var fps = D.comp.fps;
  if (parseFloat(app.version) >= 24.6 && typeof app.fonts.freezeSyncSubstitutedFonts !== 'undefined') {
    run.fontSync = { 'frozen': true, 'restored': false };
    var fontSyncBefore = app.fonts.freezeSyncSubstitutedFonts;
    app.fonts.freezeSyncSubstitutedFonts = true;
    warn('font', 'FONT_SYNC_FROZEN', '', '', 'freezeSyncSubstitutedFonts set for the build');
  }

  // ---- BG solid
  var bg = comp.layers.addSolid(D.bg.color, D.bg.name, D.comp.width, D.comp.height, 1);
  tag(bg, D.bg.token, '1:2');
  bg.locked = true;

  // ---- Card: shape, paints, dashes, gradient preset, layer style, keyed opacity
  var card = comp.layers.addShape();
  card.name = D.card.name;
  tag(card, D.card.token, '1:3');
  var root = card.property('ADBE Root Vectors Group');
  var g1 = root.addProperty('ADBE Vector Group');
  var c1 = g1.property('ADBE Vectors Group');
  var rect = c1.addProperty('ADBE Vector Shape - Rect');
  rect.property('ADBE Vector Rect Size').setValue(D.card.size);
  var fill = c1.addProperty('ADBE Vector Graphic - Fill');
  fill.property('ADBE Vector Fill Color').setValue(D.card.fill);
  var stroke = c1.addProperty('ADBE Vector Graphic - Stroke');
  stroke.property('ADBE Vector Stroke Width').setValue(D.card.strokeWidth);
  stroke.property('ADBE Vector Stroke Color').setValue(D.card.stroke);
  // stale references: a second group invalidates everything held under Contents (measured p02)
  var heldFill = fill;
  var g2 = root.addProperty('ADBE Vector Group');
  attempt('stale-reference', function () {
    return heldFill.property('ADBE Vector Fill Color').value;
  });
  // re-fetch by index
  stroke = root.property(1).property('ADBE Vectors Group').property(3);
  var dashes = stroke.property('ADBE Vector Stroke Dashes');
  attempt('dash-hidden', function () {
    dashes.property('ADBE Vector Stroke Dash 1').setValue(D.card.dashes[0]);
    return 'set without addProperty';
  });
  // the explicit (j - 1) % 2 of 6.9: Dash 1, Gap 1, Dash 2, Gap 2, through the returned objects
  var dashObjs = [];
  for (k = 1; k <= D.card.dashes.length; k++) {
    dashObjs.push(dashes.addProperty(((k - 1) % 2 === 0 ? 'ADBE Vector Stroke Dash ' : 'ADBE Vector Stroke Gap ') + Math.ceil(k / 2)));
  }
  var offsetObj = dashes.addProperty('ADBE Vector Stroke Offset');
  for (k = 0; k < dashObjs.length; k++) {
    dashObjs[k].setValue(D.card.dashes[k]);
  }
  offsetObj.setValue(D.card.dashOffset);
  T['dash-readback'] = [dashes.property('ADBE Vector Stroke Dash 1').value, dashes.property('ADBE Vector Stroke Gap 1').value, dashes.property('ADBE Vector Stroke Dash 2').value, dashes.property('ADBE Vector Stroke Gap 2').value, dashes.numProperties];
  // a gradient fill in group 2, applied through the selection protocol of 6.6
  var c2 = root.property(2).property('ADBE Vectors Group');
  c2.addProperty('ADBE Vector Shape - Ellipse').property('ADBE Vector Ellipse Size').setValue([60, 60]);
  var gfill = c2.addProperty('ADBE Vector Graphic - G-Fill');
  attempt('grad-colors-no-value', function () {
    return gfill.property('ADBE Vector Grad Colors').value;
  });
  T['can-set-value-undefined'] = typeof gfill.property('ADBE Vector Grad Type').canSetValue;
  gfill.property('ADBE Vector Grad Type').setValue(1);
  gfill.property('ADBE Vector Grad Start Pt').setValue([-30, 0]);
  gfill.property('ADBE Vector Grad End Pt').setValue([30, 0]);
  T['new-layer-selected'] = card.selected;
  var t0 = ms();
  deselect(comp, D.card.token);
  T['command-inactive-comp'] = run.commands[0].retriedInViewer;
  T['deselect-all-clears'] = nothingSelected(comp);
  var n0 = comp.numLayers;
  var gc0 = root.numProperties;
  gfill = card.property('ADBE Root Vectors Group').property(2).property('ADBE Vectors Group').property(2);
  gfill.selected = true;
  card.applyPreset(new File(here.absoluteURI + '/' + M.presets[0].file));
  deselect(comp, D.card.token);
  run.presets.push({ 'token': D.card.token, 'item': M.presets[0].file, 'n0': n0, 'n1': comp.numLayers, 'g0': gc0, 'g1': card.property('ADBE Root Vectors Group').numProperties, 'ms': Math.round((ms() - t0) * 1000) / 1000 });
  run.summary.presets++;
  // layer style: one layer selected, the menu command, verified (6.6)
  card.selected = true;
  app.executeCommand(M.calibration['26.5-mac'].commands.layerStyles[0]);
  run.commands.push({ 'id': 9000, 'token': D.card.token, 'verified': card.property('ADBE Layer Styles').property('dropShadow/enabled').enabled, 'retriedInViewer': false });
  T['layer-style-command'] = card.property('ADBE Layer Styles').property('dropShadow/enabled').enabled;
  var ds = card.property('ADBE Layer Styles').property('dropShadow/enabled');
  ds.property('dropShadow/distance').setValue(6);
  ds.property('dropShadow/blur').setValue(8);
  attempt('style-enabled-readonly', function () {
    card.property('ADBE Layer Styles').property('innerShadow/enabled').enabled = true;
    return 'enabled';
  });
  deselect(comp, D.card.token);
  // keyed opacity in the order of 6.5: all keys at once, then eases on BEZIER keys, never a LINEAR re-assert
  var op = transform(card).property('ADBE Opacity');
  op.setValuesAtTimes([D.card.opacity.t[0] / fps, D.card.opacity.t[1] / fps], D.card.opacity.v);
  var ease = new KeyframeEase(D.card.opacity.speed, D.card.opacity.influence);
  op.setTemporalEaseAtKey(1, [ease], [ease]);
  op.setTemporalEaseAtKey(2, [ease], [ease]);
  T['ease-linear-to-bezier'] = (op.keyInInterpolationType(1) === KeyframeInterpolationType.BEZIER) && (op.keyOutInterpolationType(2) === KeyframeInterpolationType.BEZIER);
  attempt('ease-arity', function () {
    op.setTemporalEaseAtKey(1, [ease, ease], [ease, ease]);
    return 'accepted';
  });
  attempt('influence-range', function () {
    return new KeyframeEase(0, 0).influence;
  });
  attempt('setvalue-keyed', function () {
    op.setValue(50);
    return 'set';
  });
  T['key-readback'] = [Math.round(op.keyTime(1) * fps), Math.round(op.keyTime(2) * fps), op.keyOutTemporalEase(1)[0].influence];
  attempt('value-range', function () {
    transform(bg).property('ADBE Opacity').setValue(150);
    return 'set';
  });
  attempt('roving-not-spatial', function () {
    op.setRovingAtKey(1, true);
    return 'set';
  });

  // ---- Dot: spatial keys, tangent arity, negative speed, roving
  var dot = comp.layers.addShape();
  dot.name = D.dot.name;
  tag(dot, D.dot.token, '');
  dot.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Ellipse');
  var pos = transform(dot).property('ADBE Position');
  pos.setValuesAtTimes([D.dot.t[0] / fps, D.dot.t[1] / fps, D.dot.t[2] / fps], D.dot.keys);
  T['position-third-element'] = pos.keyValue(1).length;
  attempt('spatial-tangent-arity', function () {
    pos.setSpatialTangentsAtKey(1, [0, 0], [10, 0]);
    return 'set';
  });
  pos.setTemporalEaseAtKey(1, [new KeyframeEase(0, 33.333)], [new KeyframeEase(300, 100)]);
  pos.setTemporalEaseAtKey(3, [new KeyframeEase(-50, 50)], [new KeyframeEase(0, 33.333)]);
  T['spatial-negative-speed'] = pos.keyInTemporalEase(3)[0].speed;
  pos.setRovingAtKey(1, true);
  T['roving-first-key'] = pos.keyRoving(1);
  pos.setRovingAtKey(2, true);
  T['roving-moves-key'] = Math.round(pos.keyTime(2) * 1000) / 1000;
  run.layers[D.dot.token].rovingTimes = { 'ADBE Transform Group/ADBE Position': [pos.keyTime(2)] };

  // ---- Slide: separated dimensions (set before any key, 6.5 step 2), and what un-separating does
  var slide = comp.layers.addShape();
  slide.name = D.slide.name;
  tag(slide, D.slide.token, '');
  var sp = transform(slide).property('ADBE Position');
  attempt('position-hidden-when-joined', function () {
    transform(slide).property('ADBE Position_0').setValue(10);
    return 'set';
  });
  sp.dimensionsSeparated = true;
  var sx = transform(slide).property('ADBE Position_0');
  sx.setValuesAtTimes([D.slide.t[0] / fps, D.slide.t[1] / fps], D.slide.x);
  sx.setTemporalEaseAtKey(1, [new KeyframeEase(0, 75)], [new KeyframeEase(0, 75)]);
  transform(slide).property('ADBE Position_1').setValue(150);
  // a scratch copy shows the loss: joining the dimensions back discards the eases (measured p04)
  var scratchSlide = slide.duplicate();
  scratchSlide.name = 'Slide scratch';
  transform(scratchSlide).property('ADBE Position').dimensionsSeparated = false;
  T['separate-discards-eases'] = (transform(scratchSlide).property('ADBE Position').keyOutInterpolationType(1) === KeyframeInterpolationType.LINEAR);
  scratchSlide.remove();

  // ---- Title: box text, text first, paragraph attributes, one setValue, then runs (6.2 60-text)
  var title = comp.layers.addBoxText(D.title.box, D.title.text);
  title.name = D.title.name;
  tag(title, D.title.token, '1:4');
  run.summary.textLayers++;
  var st = title.property('ADBE Text Properties').property('ADBE Text Document');
  var doc = st.value;
  T['addboxtext-two-args'] = doc.text.length;
  T['box-text-centred'] = doc.boxTextPos;
  doc.text = D.title.text;
  T['newline-reads-cr'] = doc.text.charCodeAt(5);
  doc.font = D.title.font;
  doc.fontSize = D.title.size;
  doc.fillColor = D.title.fill;
  doc.applyFill = true;
  doc.leading = D.title.leading;
  T['leading-turns-autoleading-off'] = doc.autoLeading;
  doc.justification = ParagraphJustification.CENTER_JUSTIFY;
  if (typeof doc.boxFirstBaselineAlignmentMinimum !== 'undefined') {
    doc.boxFirstBaselineAlignmentMinimum = D.title.minimum;
  }
  st.setValue(doc);
  if (typeof st.value.characterRange === 'function') {
    var runDoc = st.value;
    runDoc.characterRange(0, 5).fillColor = [1, 0.8, 0.2];
    st.setValue(runDoc);
  }
  doc = st.value;
  T['first-baseline-minimum-absolute'] = (typeof doc.boxFirstBaselineAlignmentMinimum !== 'undefined') ? Math.round((doc.baselineLocs[1] - doc.boxTextPos[1]) * 100) / 100 : 'n/a below 24.6';
  run.layers[D.title.token].composedLineCount = doc.composedLineCount;
  run.layers[D.title.token].baselineLocs = doc.baselineLocs;
  run.layers[D.title.token].font = { 'name': doc.font, 'status': 'unknown', 'isSubstitute': false, 'candidates': [doc.font] };
  if (typeof app.fonts !== 'undefined' && typeof app.fonts.getFontsByPostScriptName === 'function') {
    run.layers[D.title.token].font.status = app.fonts.getFontsByPostScriptName(doc.font).length ? 'found' : 'missing';
    run.layers[D.title.token].font.chosen = doc.font;
  }
  if (typeof doc.fontObject !== 'undefined') {
    run.layers[D.title.token].font.isSubstitute = doc.fontObject.isSubstitute;
  }
  attempt('text-document-hold-only', function () {
    st.setValueAtTime(0, st.value);
    st.setInterpolationTypeAtKey(1, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
    return 'set';
  });
  while (st.numKeys) {
    st.removeKey(st.numKeys);
  }

  // ---- Subtitle: point text with a font AE does not have, and the setValue(string) order trap
  var sub = comp.layers.addText(D.subtitle.text);
  sub.name = D.subtitle.name;
  tag(sub, D.subtitle.token, '1:5');
  run.summary.textLayers++;
  var sst = sub.property('ADBE Text Properties').property('ADBE Text Document');
  var sdoc = sst.value;
  sdoc.font = D.subtitle.font;
  sdoc.fontSize = D.subtitle.size;
  sst.setValue(sdoc);
  sdoc = sst.value;
  T['font-substitute-same-run'] = (typeof sdoc.fontObject !== 'undefined') ? sdoc.fontObject.isSubstitute : 'n/a below 24.0';
  var subFont = { 'name': sdoc.font, 'status': 'unknown', 'isSubstitute': T['font-substitute-same-run'] === true, 'candidates': [sdoc.font] };
  if (typeof app.fonts !== 'undefined' && typeof app.fonts.getFontsByPostScriptName === 'function') {
    var hits = app.fonts.getFontsByPostScriptName(sdoc.font);
    subFont.status = hits.length === 0 ? 'missing' : (hits[0].isSubstitute ? 'substitute' : 'found');
  }
  run.layers[D.subtitle.token].font = subFont;
  if (subFont.isSubstitute) {
    run.summary.substitutedFonts++;
    warn('font', 'FONT_SUBSTITUTED', D.subtitle.name, D.subtitle.token, sdoc.font + ' is not installed; AE substituted it');
  }
  if (typeof sdoc.characterRange === 'function') {
    sdoc.characterRange(0, 4).fauxBold = true;
    sst.setValue(sdoc);
    sst.setValue(D.subtitle.text);
    T['text-setvalue-order'] = sst.value.characterRange(0, 4).fauxBold;
  } else {
    T['text-setvalue-order'] = 'n/a below 24.3';
  }

  // ---- Matte and Photo: one matte, video switched off by AE (measured p10)
  var matte = comp.layers.addShape();
  matte.name = D.matte.name;
  tag(matte, D.matte.token, '1:6');
  matte.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect').property('ADBE Vector Rect Size').setValue(D.matte.size);
  var photo = comp.layers.addSolid(D.photo.color, D.photo.name, D.comp.width, D.comp.height, 1);
  tag(photo, D.photo.token, '1:7');
  photo.moveAfter(matte);
  photo.setTrackMatte(matte, TrackMatteType.ALPHA);
  T['track-matte-disables-matte'] = matte.enabled;
  attempt('track-matte-self', function () {
    photo.setTrackMatte(photo, TrackMatteType.ALPHA);
    return 'set';
  });

  // ---- Inner: a time-remapped precomp, its two default keys replaced (6.5 step 1). Removing the last key switches remapping
  // off (measured p16 e), so one stays until the new ones are in.
  var innerComp = proj.items.addComp('Inner comp', 160, 90, 1, D.comp.duration, fps);
  innerComp.parentFolder = folder;
  innerComp.layers.addSolid([1, 1, 1], 'fill', 160, 90, 1);
  var inner = comp.layers.add(innerComp);
  inner.name = D.inner.name;
  tag(inner, D.inner.token, '1:8');
  inner.timeRemapEnabled = true;
  var tr = inner.property('ADBE Time Remapping');
  T['time-remap-two-keys'] = tr.numKeys;
  tr.removeKey(1);
  tr.setValuesAtTimes([0, 1], [0, 0.5]);
  tr.removeKey(tr.numKeys);

  // ---- a scratch comp for the destructive preset traps (no aeb marker, so the exporter skips it)
  var scratch = proj.items.addComp('scratch', 120, 80, 1, 1, fps);
  scratch.parentFolder = folder;
  var sl = scratch.layers.addShape();
  var sg = sl.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
  sg.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect');
  sg.property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - G-Fill');
  scratch.openInViewer();
  app.executeCommand(DESELECT);
  var before = scratch.numLayers;
  sl.applyPreset(new File(here.absoluteURI + '/presets/a2.ffx'));
  T['preset-nothing-selected'] = [before, scratch.numLayers, scratch.layer(1).name];
  app.executeCommand(DESELECT);
  sl.selected = true;
  before = sl.property('ADBE Root Vectors Group').numProperties;
  sl.applyPreset(new File(here.absoluteURI + '/presets/a2.ffx'));
  T['preset-layer-only'] = [before, sl.property('ADBE Root Vectors Group').numProperties];
  app.executeCommand(DESELECT);
  sl.selected = true;
  attempt('preset-fill-leaf', function () {
    sl.applyPreset(new File(here.absoluteURI + '/presets/e7_fill_leaf.ffx'));
    return 'applied';
  });
  app.executeCommand(DESELECT);
  sl.property('ADBE Root Vectors Group').property(1).property('ADBE Vectors Group').property(2).selected = true;
  attempt('preset-raw-template', function () {
    sl.applyPreset(new File(here.absoluteURI + '/presets/f0_raw.ffx'));
    return 'applied without an error';
  });
  app.executeCommand(DESELECT);
  var shy = app.findMenuCommandId('Hide Shy Layers');
  app.executeCommand(shy);
  T['hide-shy-command-noop'] = [shy < 0, scratch.hideShyLayers];
  scratch.hideShyLayers = true;
  var padded = proj.items.addFolder('  padded name  ');
  T['item-name-trim'] = padded.name;
  padded.remove();
  // sg went stale when the presets appended groups to the same Contents: fetch it again by index
  sg = sl.property('ADBE Root Vectors Group').property(1);
  attempt('shape-tangent-lengths', function () {
    var s = new Shape();
    s.vertices = [[0, 0], [10, 0], [10, 10]];
    s.inTangents = [[0, 0]];
    s.closed = true;
    sg.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Group').property('ADBE Vector Shape').setValue(s);
    return 'set';
  });

  // ---- 95-finalize: shy, work area, evidence frame, fonts restored, run.json through the folder channel
  comp.hideShyLayers = true;
  comp.workAreaStart = 0;
  comp.workAreaDuration = D.comp.duration;
  comp.openInViewer();
  var frameFile = new File(evidence.absoluteURI + '/frame-0.png');
  var wrote = true;
  try {
    comp.saveFrameToPng(0, frameFile);
  } catch (eFrame) {
    wrote = false;
  }
  T['save-frame-async'] = frameFile.exists;
  run.frames.push({ 'n': 0, 'file': 'EVIDENCE/frame-0.png', 'written': wrote });
  if (run.fontSync) {
    app.fonts.freezeSyncSubstitutedFonts = fontSyncBefore;
    run.fontSync.restored = true;
  }
  run.summary.ms = Math.round(ms() * 1000) / 1000;
  var aep = new File(here.absoluteURI + '/' + M.name + '.aep');
  run.projectPath = 'tiny.aep';
  proj.save(aep);
  TEV.save([{ 'name': 'run', 'json': TJSON.stringify(run) }, { 'name': 'traps', 'json': TJSON.stringify(T) }], evidence, 'run');
})();
