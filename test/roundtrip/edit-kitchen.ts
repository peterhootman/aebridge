// The human on the kitchen fixture (P3-22, P3-43): one ES3 text, run on real After Effects, that adds a layer of every kind a human can add and makes the edits the harness can only spell on an
// export: a slide of a reversed layer, a re-reversal, a second mask, a second effect, a second selector, a matte type, a source a Set Matte read gone, a rate moved, a layer precomposed into a comp of
// another rate, stops replaced through a preset. Everything goes by the token on a comment, and no line here is the runtime's (L-19). It runs through `guarded`, so nothing reaches a modal: what it
// cannot find stops it, and its result file fails the run. test/fixtures/export-corpus/edited/live-kitchen.json.gz is what real AE made of it.
//
//   node --experimental-strip-types --no-warnings test/roundtrip/edit-kitchen.ts <bundle.aep> <saved-as.aep> <folder for the script>
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { genFfx } from '../../src/build/ffx.ts';
import type { GradientStops } from '../../src/ir/types.ts';
import { guarded, resultFileOf, runOnAe } from './guarded.ts';

/** The stops a human's gradient edit leaves on the linear fill: another middle, another colour, another alpha ramp. */
export const HUMAN_STOPS: GradientStops = { color: [{ pos: 0, mid: 0.3, rgb: [1, 0.5, 0] }, { pos: 0.7, mid: 0.5, rgb: [0, 0.5, 1] }, { pos: 1, mid: 0.5, rgb: [0.2, 0.2, 0.2] }], alpha: [{ pos: 0.1, mid: 0.5, a: 0.9 }, { pos: 1, mid: 0.6, a: 0.2 }] };

export function kitchenEdit(bundleAep: string, savedAs: string, preset: string, result: string): string {
  return guarded(result, {
    reopen: bundleAep,
    helpers: `var SAVED = ${JSON.stringify(savedAs)}, PRESET = ${JSON.stringify(preset)};
  function token(item) { return String(item.comment || '').split(/\\r\\n|\\r|\\n/)[0]; }
  function find(t) {
    var i, j, c;
    for (i = 1; i <= app.project.numItems; i++) {
      c = app.project.item(i);
      if (!(c instanceof CompItem)) { continue; }
      for (j = 1; j <= c.numLayers; j++) { if (token(c.layer(j)) === t) { return c.layer(j); } }
    }
    throw new Error('no layer holds ' + t);
  }
  function findComp(t) {
    var i, c;
    for (i = 1; i <= app.project.numItems; i++) {
      c = app.project.item(i);
      if (c instanceof CompItem && token(c) === t) { return c; }
    }
    throw new Error('no comp holds ' + t);
  }
  function square(s) {
    var o = new Shape();
    o.vertices = [[0, 0], [s, 0], [s, s], [0, s]];
    o.closed = true;
    return o;
  }
  function xf(layer, mn) { return layer.property('ADBE Transform Group').property(mn); }
  function textDoc(layer) { return layer.property('ADBE Text Properties').property('ADBE Text Document'); }
  function selector(layer, a, s) { return layer.property('ADBE Text Properties').property('ADBE Text Animators').property(a).property('ADBE Text Selectors').property(s); }
  function vectors(layer, g) { return layer.property('ADBE Root Vectors Group').property(g).property('ADBE Vectors Group'); }
  function effects(t) { return find(t).property('ADBE Effect Parade'); }
`,
    body: `
    var main = findComp('aeb:fig:90:1'), nested = findComp('aeb:fig:90:2');
    main.openInViewer();

    // ----- a layer of every kind a human can add
    step('camera');
    var cam = main.layers.addCamera('Human camera', [200, 150]);
    xf(cam, 'ADBE Position').setValueAtTime(0.5, [200, 150, -500]);
    done();
    step('light');
    main.layers.addLight('Human light', [100, 100]);
    done();
    step('null');
    var nul = main.layers.addNull();
    nul.name = 'Human null';
    xf(nul, 'ADBE Position').setValuesAtTimes([0, 1], [[10, 10, 0], [90, 40, 0]]);
    done();
    step('solid');
    var sol = main.layers.addSolid([0.8, 0.2, 0.2], 'Human solid', 120, 90, 1);
    sol.property('ADBE Mask Parade').addProperty('ADBE Mask Atom').property('ADBE Mask Shape').setValue(square(40));
    sol.property('ADBE Mask Parade').addProperty('ADBE Mask Atom').property('ADBE Mask Shape').setValue(square(20));
    sol.property('ADBE Effect Parade').addProperty('ADBE Gaussian Blur 2').property('ADBE Gaussian Blur 2-0001').setValue(3);
    sol.property('ADBE Effect Parade').addProperty('ADBE Gaussian Blur 2').property('ADBE Gaussian Blur 2-0001').setValue(5);
    xf(sol, 'ADBE Opacity').setValuesAtTimes([0, 1], [100, 50]);
    sol.startTime = 0.25;
    done();
    step('shape');
    var sh = main.layers.addShape();
    sh.name = 'Human shape';
    var grp = sh.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
    grp.name = 'Human group';
    var list = vectors(sh, 1);
    list.addProperty('ADBE Vector Shape - Rect').property('ADBE Vector Rect Size').setValue([60, 30]);
    list.addProperty('ADBE Vector Shape - Ellipse').property('ADBE Vector Ellipse Size').setValue([20, 20]);
    list.addProperty('ADBE Vector Shape - Star').property('ADBE Vector Star Points').setValue(6);
    list.addProperty('ADBE Vector Shape - Group').property('ADBE Vector Shape').setValue(square(16));
    list.addProperty('ADBE Vector Graphic - Fill').property('ADBE Vector Fill Color').setValue([0.1, 0.7, 0.3, 1]);
    list.addProperty('ADBE Vector Graphic - Stroke').property('ADBE Vector Stroke Width').setValue(4);
    list.addProperty('ADBE Vector Filter - Trim').property('ADBE Vector Trim End').setValue(70);
    list.addProperty('ADBE Vector Filter - Repeater').property('ADBE Vector Repeater Copies').setValue(2);
    sh.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').name = 'Second human group';
    done();
    step('text');
    var txt = main.layers.addText('Human text');
    xf(txt, 'ADBE Position').setValuesAtTimes([0.2, 0.8], [[60, 200, 0], [140, 220, 0]]);
    txt.stretch = -100;
    done();
    step('box text');
    var box = main.layers.addBoxText([200, 60], 'Human box text');
    box.name = 'Human box';
    xf(box, 'ADBE Anchor Point').setValuesAtTimes([0, 1], [[0, 0, 0], [4, 4, 0]]);
    done();
    step('precomp');
    var made = app.project.items.addComp('Human comp', 200, 150, 1, 2, 25);
    made.layers.addSolid([0, 0.4, 0.8], 'Inside the human comp', 200, 150, 1);
    var pc = main.layers.add(made);
    pc.name = 'Human precomp';
    pc.timeRemapEnabled = true;
    done();

    // ----- the second item of every list, by a human
    step('second mask');
    var mask = find('aeb:fig:90:13').property('ADBE Mask Parade').property(2);
    mask.maskMode = MaskMode.ADD;
    mask.name = 'Mask B, renamed';
    mask.property('ADBE Mask Offset').setValue(9);
    done();
    step('second effect');
    effects('aeb:fig:90:14').property(2).property('ADBE Drop Shadow-0004').setValue(40);
    done();
    step('an effect added above an unnamed one');
    var added = effects('aeb:fig:90:14').addProperty('ADBE Drop Shadow');
    added.property('ADBE Drop Shadow-0004').setValue(77);
    added.moveTo(2);
    done();
    step('effects reordered');
    effects('aeb:fig:90:14').property('ADBE Tint').moveTo(1);
    done();
    step('second selector');
    selector(find('aeb:fig:90:19'), 1, 2).property('ADBE Text Index End').setValue(5);
    done();
    step('second animator');
    find('aeb:fig:90:19').property('ADBE Text Properties').property('ADBE Text Animators').property(2).name = 'Second, renamed';
    done();

    // ----- what a reversed layer does
    step('slide a reversed layer');
    var rev = find('aeb:fig:90:26');
    rev.startTime = rev.startTime + 0.5;
    done();
    step('re-reverse');
    find('aeb:fig:90:27').stretch = 200;
    done();

    // ----- attributes no property holds
    step('matte type');
    find('aeb:fig:90:18').setTrackMatte(find('aeb:fig:90:17'), TrackMatteType.ALPHA);
    done();
    step('Set Matte source gone');
    find('aeb:fig:90:15').remove();
    done();
    step('box');
    var tp = textDoc(find('aeb:fig:90:20')), d = tp.value;
    d.boxVerticalAlignment = BoxVerticalAlignment.BOTTOM;
    d.justification = ParagraphJustification.FULL_JUSTIFY_LASTLINE_CENTER;
    tp.setValue(d);
    done();
    step('box moved in its layer');
    var tq = textDoc(find('aeb:fig:90:21')), e = tq.value;
    e.boxTextPos = [-60, -30];
    tq.setValue(e);
    done();
    step('stroke');
    var ts = textDoc(find('aeb:fig:90:23')), f = ts.value;
    f.strokeColor = [0, 0.5, 0];
    f.strokeWidth = 5;
    f.strokeOverFill = false;
    ts.setValue(f);
    done();
    step('a run');
    var tr = textDoc(find('aeb:fig:90:24')), g = tr.value, r = g.characterRange(9, 13);
    r.fauxBold = true;
    r.fontSize = 30;
    tr.setValue(g);
    done();
    step('solid settings');
    var ad = find('aeb:fig:90:36').source;
    ad.mainSource.color = [0.5, 0.5, 0];
    ad.width = 300;
    done();
    step('switches');
    var sw = find('aeb:fig:90:38');
    sw.locked = false;
    sw.threeDLayer = true;
    sw.quality = LayerQuality.DRAFT;
    sw.label = 12;
    done();
    step('stops');
    var paint = vectors(find('aeb:fig:90:12'), 1).property('ADBE Vector Graphic - G-Fill');
    app.executeCommand(2004);
    paint.selected = true;
    find('aeb:fig:90:12').applyPreset(new File(PRESET));
    app.executeCommand(2004);
    done();
    step('a shape item off, a blend');
    vectors(find('aeb:fig:90:11'), 1).property('ADBE Vector Filter - RC').enabled = false;
    vectors(find('aeb:fig:90:11'), 1).property('ADBE Vector Graphic - Fill').property('ADBE Vector Blend Mode').setValue(1);
    done();

    // ----- a comp's settings and rates, and a layer moved between comps of two rates
    step('comp');
    main.name = 'Kitchen, renamed';
    main.bgColor = [0.25, 0.25, 0.3];
    main.workAreaStart = 0.5;
    main.motionBlur = true;
    main.markerProperty.setValueAtTime(1, new MarkerValue('a human comp marker'));
    done();
    step('rate of the nested comp');
    nested.frameRate = 30;
    done();
    step('a layer moved into a comp of another rate');
    var into = main.layers.precompose([find('aeb:fig:90:40').index], 'Human pre 24', true);
    into.frameRate = 24;
    done();
    step('save');
    app.project.save(new File(SAVED));
    done();
`,
  });
}

if (process.argv[1] !== undefined && process.argv[1] === import.meta.filename) {
  const [bundleAep, savedAs, folder] = process.argv.slice(2) as [string, string, string];
  const preset = path.join(folder, 'human-stops.ffx');
  const script = path.join(folder, 'edit-kitchen.jsx');
  writeFileSync(preset, genFfx(HUMAN_STOPS, 'fill'));
  try {
    console.log(runOnAe(script, kitchenEdit(bundleAep, savedAs, preset, resultFileOf(script))).did.join(', '));
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
