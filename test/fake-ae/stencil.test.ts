// Stencil Alpha in the fake AE (decision D2 of the Phase 1 closeout: the rounded root clip). The fake does not render, but
// a STENCIL_ALPHA shape layer gives saveFrameToPng AE's alpha: transparent outside the stencil's outline (the comp
// background at alpha 0, M4), partly covered on its anti-aliased edge, opaque inside. The blend reads back through the
// exporter, so the UI Card bundle's `▨ UI Card corners` layer compares equal with expected.export.json, and its evidence
// frames carry the card's rounded corners.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { decodePng } from '../../src/ae/png.ts';
import { run as cli, tempDir } from '../../src/cli/test-util.ts';
import type { ExportDoc } from '../../src/ir/types.ts';
import { compareExports, runBundle } from './index.ts';
import { REPO, snippet } from './test-helpers.ts';
import { realToVirtual } from './vfs.ts';

const FRAMES = realToVirtual(path.join(REPO, 'tmp-fake-ae-stencil'));

/** A 100 x 80 comp with an opaque red plate under a rounded (r = 20) shape layer in the given blend; frame 0 saved. */
function stencilFrame(blend: string): { value: unknown; png: ReturnType<typeof decodePng> } {
  const r = 20;
  const c = r * 0.5523;
  const src = `
    var comp = app.project.items.addComp('C', 100, 80, 1, 1, 30); comp.bgColor = [0.2, 0.4, 0.6];
    var plate = comp.layers.addSolid([1, 0, 0], 'plate', 100, 80, 1);
    var l = comp.layers.addShape();
    var g = l.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
    var p = g.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Group');
    var sh = new Shape();
    sh.vertices = [[${r}, 0], [${100 - r}, 0], [100, ${r}], [100, ${80 - r}], [${100 - r}, 80], [${r}, 80], [0, ${80 - r}], [0, ${r}]];
    sh.inTangents = [[-${c}, 0], [0, 0], [0, -${c}], [0, 0], [${c}, 0], [0, 0], [0, ${c}], [0, 0]];
    sh.outTangents = [[0, 0], [${c}, 0], [0, 0], [0, ${c}], [0, 0], [-${c}, 0], [0, 0], [0, -${c}]];
    sh.closed = true;
    p.property('ADBE Vector Shape').setValue(sh);
    g.property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - Fill');
    l.property('ADBE Transform Group').property('ADBE Anchor Point').setValue([50, 40]);
    l.property('ADBE Transform Group').property('ADBE Position').setValue([50, 40]);
    l.blendingMode = BlendingMode.${blend};
    l.shy = true; l.locked = true;
    comp.saveFrameToPng(0, new File(${JSON.stringify(FRAMES)} + '/frame-0.png'));
    [l.blendingMode === BlendingMode.${blend}, l.locked, l.shy]`;
  const r2 = snippet(src);
  assert.equal(r2.error, null, String(r2.error));
  assert.deepEqual(r2.fake.log.internalErrors, []);
  r2.fake._vfs.mkdir(FRAMES);
  r2.fake._now += 1000;
  const bytes = r2.fake._vfs.readFile(`${FRAMES}/frame-0.png`);
  assert.ok(bytes, 'the frame was written');
  return { value: r2.value, png: decodePng(bytes as Buffer) };
}

test('a STENCIL_ALPHA shape layer makes the saved frame transparent outside its outline, anti-aliased on the edge', () => {
  const { value, png } = stencilFrame('STENCIL_ALPHA');
  assert.deepEqual(value, [true, true, true]);
  // outside the rounded corner: the comp background at alpha 0 (M4)
  assert.deepEqual(png.px8(0, 0), [51, 102, 153, 0]);
  assert.equal(png.px8(99, 79)[3], 0);
  // inside: opaque
  assert.equal(png.px8(50, 40)[3], 255);
  assert.equal(png.px8(50, 0)[3], 255, 'the straight top edge is pixel aligned');
  assert.equal(png.px8(0, 40)[3], 255);
  // on the arc: partial coverage, one edge
  let partial = 0;
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    const a = png.px8(x, y)[3] as number;
    if (a > 0 && a < 255) partial++;
  }
  assert.ok(partial >= 15 && partial <= 60, `partly covered corner pixels: ${partial}`);
  // along the diagonal the arc passes (5.86, 5.86): empty, then partial, then (nearly) full
  const diag = [4, 5, 6, 7].map((k) => png.px8(k, k)[3] as number);
  assert.equal(diag[0], 0);
  assert.ok(diag[1]! > 0 && diag[1]! < diag[2]! && diag[2]! <= diag[3]! && diag[3]! > 200, `diagonal alphas ${diag}`);
});

test('the same layer in NORMAL leaves the frame opaque: only Stencil Alpha cuts the composite', () => {
  const { value, png } = stencilFrame('NORMAL');
  assert.deepEqual(value, [true, true, true]);
  assert.equal(png.px8(0, 0)[3], 255);
  assert.equal(png.px8(99, 79)[3], 255);
});

test('UI Card: the corners layer builds as Stencil Alpha (shy, locked, Aqua), compares equal, and the evidence frames are rounded', async () => {
  const dir = tempDir('aeb-stencil-');
  const imp = await cli(['import', 'figma', path.join(REPO, 'test', 'fixtures', 'figma', 'mcp', 'ui-card'), '--source', 'mcp', '-o', 'ui-card.aeir.json'], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const b = await cli(['build', 'ae', 'ui-card.aeir.json', '-o', 'handoff/ui-card-01', '--ae-version', '26.5'], dir);
  assert.ok(b.code === 0 || b.code === 2, `${b.stdout}${b.stderr}`);
  const bundle = path.join(dir, 'handoff', 'ui-card-01');
  const expected = JSON.parse(readFileSync(path.join(bundle, 'expected.export.json'), 'utf8')) as ExportDoc;
  // the build's output: the corners layer on top with the squircle outline, ■ BG a plain rectangle
  type Node = { mn: string; value?: { v: number[][] }; children?: Node[] };
  const shapeOf = (g: Node): { v: number[][] } | null => {
    if (g.mn === 'ADBE Vector Shape') return g.value ?? null;
    for (const k of g.children ?? []) {
      const r = shapeOf(k);
      if (r) return r;
    }
    return null;
  };
  const xl = (expected.comps.find((c) => c.name === 'UI Card') as unknown as { layers: { identity: { name: string }; flags: Record<string, unknown>; props: Node }[] }).layers;
  assert.equal(xl[0]!.identity.name, '▨ UI Card corners');
  assert.deepEqual([xl[0]!.flags['blend'], xl[0]!.flags['shy'], xl[0]!.flags['locked'], xl[0]!.flags['label']], ['STENCIL_ALPHA', true, true, 3]);
  assert.equal(shapeOf(xl[0]!.props)?.v.length, 16, 'the squircle outline (smoothing 0.6: four points per corner)');
  const bgx = xl.find((l) => l.identity.name === '■ BG')!;
  assert.deepEqual(shapeOf(bgx.props)?.v, [[360, 0], [360, 520], [0, 520], [0, 0]]);
  assert.equal(xl[xl.length - 1], bgx);
  const out = path.join(dir, 'persisted');
  const r = runBundle(bundle, { appVersion: '26.5x89', outDir: out });
  assert.equal(r.run.summary.failed, 0);
  assert.deepEqual(r.calls.violations, []);
  assert.deepEqual(compareExports(r.export, expected).slice(0, 10), []);
  // the stencil layer as AE reads it back
  const main = r.export.comps.find((c) => c.name === 'UI Card') as unknown as { layers: { identity: { name: string }; flags: Record<string, unknown> }[] };
  assert.ok(main, r.export.comps.map((c) => c.name).join(', '));
  const top = main.layers[0]!;
  assert.equal(top.identity.name, '▨ UI Card corners');
  assert.deepEqual([top.flags['blend'], top.flags['shy'], top.flags['locked'], top.flags['label'], top.flags['matte']], ['STENCIL_ALPHA', true, true, 3, null]);
  assert.ok(main.layers.every((l) => l.flags['matte'] === null), 'no layer is track-matted by the corners');
  // the evidence frames: transparent outside the r = 24, smoothing 0.6 corner, opaque in the card
  const ev = path.join(out, 'EVIDENCE');
  const frames = readdirSync(ev).filter((f) => /^frame-\d+\.png$/.test(f));
  assert.ok(frames.length > 0, `frames in ${ev}: ${readdirSync(ev).join(', ')}`);
  const png = decodePng(readFileSync(path.join(ev, frames[0]!)));
  assert.deepEqual([png.width, png.height], [360, 520]);
  assert.equal(png.px8(1, 1)[3], 0);
  assert.equal(png.px8(358, 518)[3], 0);
  assert.equal(png.px8(180, 260)[3], 255);
  const edge = png.px8(12, 2)[3] as number;
  assert.ok(edge > 0 && edge < 255, `UI Card pixel (12, 2) is on the corner's edge, alpha ${edge}`);
});
