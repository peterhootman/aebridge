// Layer creation and the stack and parent verbs of section 7.5 (rulings P2-17, P2-18).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isClId, lint, validate } from '../../src/ir/index.ts';
import type { Animated, Comp, Layer, PathItem, RGB, ShapeGroup, ShapeItem, ShapeLayer, SolidLayer, TextDocument, TextLayer, Vec2 } from '../../src/ir/types.ts';
import { unbake } from '../../src/motion/bake.ts';
import { compHandle, motionLayerId, reparent } from '../../src/motion/layers.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { bounds, toComp } from '../../src/shared/index.ts';
import { EXAMPLE_JS, fixture, script, session, type Session } from './api-util.ts';

function refused(fn: () => unknown, code: string, text?: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, `expected MotionError ${code}, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    if (text !== undefined) assert.match(e.message, text);
    return true;
  });
}

const names = (c: Comp): string[] => c.layers.map((l) => l.figmaName ?? l.name);
const added = (s: Session, name: string): Layer => s.comp.layers.find((l) => l.name === name) as Layer;

function compPoint(s: Session, l: Layer): Vec2 {
  const pos = l.transform.position as Animated<Vec2>;
  return toComp(s.doc, s.comp.id, l.id, 'k' in pos ? pos.k : (pos.keys[0]?.v as Vec2), 0);
}

test('a new layer gets a cl: id derived from the script, the comp, the name and the occurrence', () => {
  const s = session();
  const a = s.api.comp.add.null('Ctrl');
  const b = s.api.comp.add.null('Ctrl');
  assert.ok(isClId(a.id));
  assert.notEqual(a.id, b.id);
  assert.equal(a.id, motionLayerId(s.state, 'Ctrl', 0));
  assert.equal(b.id, motionLayerId(s.state, 'Ctrl', 1));
  const again = session();
  assert.equal(again.api.comp.add.null('Ctrl').id, a.id, 'same script, same scene, same id');
  const other = session();
  other.state.script = 'motion/other.ts';
  assert.notEqual(other.api.comp.add.null('Ctrl').id, a.id);
  const ext = session();
  ext.state.script = 'motion/test.js';
  assert.equal(ext.api.comp.add.null('Ctrl').id, a.id, 'a .js copy of the script mints the same ids');
});

test('rerunning a script over its own output does not collide', () => {
  const s = session();
  const first = s.api.comp.add.null('Ctrl');
  const again = session(s.doc);
  assert.notEqual(again.api.comp.add.null('Ctrl').id, first.id);
});

test('new layers carry label 6 and createdBy, span the comp, and sit on top by default', () => {
  const s = session();
  s.api.comp.add.null('N');
  const n = added(s, 'N');
  assert.equal(n.ae.label, 6);
  assert.deepEqual(n.createdBy, { stage: 'motion', script: 'motion/test.ts' });
  assert.deepEqual([n.inPoint, n.outPoint, n.startTime], [0, 90, 0]);
  assert.equal(s.comp.layers[0], n);
  assert.equal(n.kind, 'null');
  assert.deepEqual((n.transform.position as { k: Vec2 }).k, [200, 400], "a null lands on the comp's center");
  assert.equal(n.origin, undefined);
  assert.equal(n.ae.enabled, true);
  assert.deepEqual(n.markers, [], 'the emitter writes the token and its marker, never the API (11.2)');
  assert.equal(n.ae.comment, undefined);
});

test('above and below go by the stack; on a group or a bundle they go by its whole extent', () => {
  const s = session();
  s.api.comp.add.null('Top', { above: s.api.sel('Hero') });
  s.api.comp.add.null('Under', { below: s.api.sel('Hero') });
  const list = names(s.comp);
  assert.equal(list.indexOf('Top') + 1, list.indexOf('Hero'));
  assert.equal(list.indexOf('Under') - 1, list.indexOf('Hero'));
  s.api.comp.add.null('Under card', { below: s.api.sel('Card') });
  s.api.comp.add.null('Over card', { above: s.api.sel('Card') });
  const after = s.comp.layers.map((l) => l.name);
  const bg = after.indexOf('» Card bg');
  assert.equal(after.indexOf('Under card'), bg + 1, 'below the bottom of what the card draws');
  assert.equal(after.indexOf('Over card') + 1, after.indexOf('▽ Card'));
  refused(() => s.api.comp.add.null('X', { above: s.api.sel('Hero'), below: s.api.sel('Fab') }), 'MOTION_SCRIPT_INVALID', /cannot both/);
  refused(() => s.api.comp.add.null('X', { above: s.api.sel('Spinner/Spinner dot') }), 'MOTION_SCRIPT_INVALID', /comp Spinner/);
  refused(() => s.api.comp.add.null('X', { parent: s.api.sel('Spinner/Spinner dot') }), 'MOTION_SCRIPT_INVALID', /comp Spinner/);
  refused(() => s.api.comp.add.null(''), 'MOTION_SCRIPT_INVALID', /needs a name/);
});

test('parent on a new layer sets the link; its position is in the parent space', () => {
  const s = session();
  s.api.comp.add.null('Child', { parent: s.api.sel('Hero') });
  const child = added(s, 'Child');
  assert.equal(child.parent, 'fig:12:50');
  assert.deepEqual((child.transform.position as { k: Vec2 }).k, [0, 0]);
});

test('a solid fills the comp, makes its footage in Solids, and takes a size', () => {
  const s = session();
  s.api.comp.add.solid('Dim', '#102030', { size: 'comp', below: s.api.sel('Card') });
  const dim = added(s, 'Dim') as SolidLayer;
  const f = s.doc.footage.find((x) => x.id === dim.footage);
  assert.equal(f?.source.kind, 'solid');
  assert.deepEqual(f?.source, { kind: 'solid', color: [0x10 / 255, 0x20 / 255, 0x30 / 255], width: 400, height: 800 });
  assert.equal(s.doc.folders.find((x) => x.id === f?.folder)?.name, 'Solids');
  assert.deepEqual(bounds(s.doc, s.comp.id, dim.id, { space: 'comp' }), { x: 0, y: 0, width: 400, height: 800 });
  s.api.comp.add.solid('Small', [1, 0, 0], { size: [10, 20] });
  const small = added(s, 'Small') as SolidLayer;
  assert.deepEqual((small.transform.anchor as { k: Vec2 }).k, [5, 10]);
  refused(() => s.api.comp.add.solid('Bad', 'red'), 'MOTION_COLOR_INVALID');
  assert.equal(s.doc.footage.length, 2, 'the refused solid left nothing behind');
  assert.deepEqual(lint(s.doc, 'ae').filter((i) => i.code === 'IR_DANGLING_REF'), []);
});

test('a document with no Solids folder gets one under the comp folder', () => {
  const doc = fixture();
  doc.folders = doc.folders.filter((f) => f.name !== 'Solids');
  const s = session(doc);
  s.api.comp.add.solid('Dim', '#000');
  const folder = doc.folders.find((f) => f.name === 'Solids');
  assert.equal(folder?.parent, s.comp.folder);
  assert.ok(folder !== undefined && isClId(folder.id));
  s.api.comp.add.solid('Dim 2', '#000');
  assert.equal(doc.folders.filter((f) => f.name === 'Solids').length, 1);
});

test('comp.add.shape takes items and fills in the bookkeeping', () => {
  const s = session();
  const items = [{
    kind: 'group',
    items: [
      { kind: 'ellipse', size: { k: [10, 10] }, position: { k: [0, 0] }, direction: 1 },
      { kind: 'fill', color: { k: [1, 0, 0] as RGB }, opacity: { k: 100 }, fillRule: 1 },
    ],
    transform: { anchor: { k: [0, 0] }, position: { k: [50, 50] }, scale: { k: [100, 100] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: 100 } },
  }] as unknown as ShapeItem[];
  const h = s.api.comp.add.shape('Dot', items, { below: s.api.sel('Fab') });
  const dot = added(s, 'Dot') as ShapeLayer;
  const group = dot.contents[0] as ShapeGroup;
  assert.equal(group.enabled, true);
  assert.ok(group.id.startsWith(dot.id));
  assert.equal(new Set([group.id, ...group.items.map((i) => i.id)]).size, 3);
  assert.equal(items[0]?.id, undefined, "the script's value is untouched");
  h.fill(0).opacity.keys([[0, 0], [5, 100]]);
  assert.deepEqual(validate(s.doc, 'motion'), []);
  assert.deepEqual(lint(s.doc, 'ae').filter((i) => i.level === 'error'), []);
  refused(() => s.api.comp.add.shape('Bad', [] as never), 'MOTION_SCRIPT_INVALID', /list of ShapeItem/);
});

test('comp.add.squircle is one path with a squircle block, centered where asked', () => {
  const s = session();
  s.api.comp.add.squircle('Tile', { size: [100, 60], radii: [4, 8, 12, 16], smoothing: 0.612345, fill: '#ffffff', at: [10, 20] });
  const layer = added(s, 'Tile') as ShapeLayer;
  const group = layer.contents[0] as ShapeGroup;
  assert.deepEqual(group.items.map((i) => i.kind), ['path', 'fill']);
  const path = group.items[0] as PathItem;
  assert.deepEqual(path.squircle, { size: [100, 60], cornerRadii: [4, 8, 12, 16], smoothing: 0.6123 });
  assert.equal((path.path as { k: { v: unknown[] } }).k.v.length, 16);
  assert.deepEqual(Object.keys((path.path as { k: object }).k).sort(), ['closed', 'i', 'o', 'v'], "the IR holds a BezierPath, not squirclePath's extras");
  assert.deepEqual((layer.transform.position as { k: Vec2 }).k, [10, 20]);
  assert.deepEqual((layer.transform.anchor as { k: Vec2 }).k, [50, 30]);
  s.api.comp.add.squircle('No paint', { size: [10, 10], radii: 2, smoothing: 0 });
  assert.deepEqual(((added(s, 'No paint') as ShapeLayer).contents[0] as ShapeGroup).items.map((i) => i.kind), ['path']);
  assert.deepEqual(validate(s.doc, 'motion'), []);
  assert.deepEqual(lint(s.doc, 'ae').filter((i) => i.level === 'error'), []);
  refused(() => s.api.comp.add.squircle('Bad', undefined as never), 'MOTION_SCRIPT_INVALID');
  refused(() => s.api.comp.add.squircle('Bad', { size: [1], radii: 1, smoothing: 0 } as never), 'MOTION_SCRIPT_INVALID', /two-number array/);
});

test('comp.add.text fills the document in', () => {
  const s = session();
  s.api.comp.add.text('Label', { text: 'Hello\nworld' }, { at: [40, 80], above: s.api.sel('Hero') });
  const text = added(s, 'Label') as TextLayer;
  assert.equal(text.kind, 'text');
  assert.equal(text.pivot, 'firstBaseline');
  assert.deepEqual(text.animators, []);
  const doc = (text.doc as { k: TextDocument }).k;
  assert.equal(doc.text, 'Hello\rworld', 'a paragraph break is \\r (3.2)');
  assert.equal(doc.font, s.doc.fonts[0]?.id);
  assert.equal(doc.size, 24);
  assert.deepEqual(doc.fill, [0, 0, 0]);
  assert.deepEqual(doc.runs, []);
  assert.deepEqual((text.transform.position as { k: Vec2 }).k, [40, 80]);
  s.api.sel('Label').text.tracking.keys([[0, 10], [5, 0]]);
  assert.deepEqual(validate(s.doc, 'motion'), []);
  assert.deepEqual(lint(s.doc, 'ae').filter((i) => i.level === 'error'), []);
  refused(() => s.api.comp.add.text('Bad', 'x' as never, { at: [0, 0] }), 'MOTION_SCRIPT_INVALID', /TextDocument/);
  refused(() => s.api.comp.add.text('Bad', {}, {} as never), 'MOTION_SCRIPT_INVALID', /two-number array/);
  const none = fixture();
  none.fonts = [];
  // L-45: this was a refusal whose advice could not be followed, since no verb could add a font
  session(none).api.comp.add.text('Word', { text: 'x' }, { at: [0, 0] });
  assert.deepEqual(none.fonts.map((f) => [f.family, f.style]), [['Inter', 'Regular']]);
});

test('duplicate copies the layer above its source, drops the Figma identity and brings non-matte helpers along', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const hero = comp.layers.find((l) => l.name === 'Hero') as Layer;
  const donor = comp.layers.find((l) => l.name === 'Fab') as Layer;
  comp.layers.push({ ...structuredClone(donor), id: 'cl:line', name: 'Hero line', role: 'stroke', helperOf: hero.id, parent: hero.id });
  comp.layers.push({ ...structuredClone(donor), id: 'cl:crop', name: 'Hero crop', role: 'crop', helperOf: hero.id });
  const s = session(doc);
  s.api.sel('Hero').opacity.keys([[0, 0], [5, 100]]);
  const h = s.api.sel('Hero').duplicate('Hero 2');
  const copy = comp.layers.find((l) => l.id === h.id) as Layer;
  assert.ok(isClId(copy.id));
  assert.equal(copy.name, 'Hero 2');
  assert.equal(copy.figmaName, undefined);
  assert.equal(copy.origin, undefined);
  assert.equal(copy.ae.label, 6);
  assert.deepEqual(copy.createdBy, { stage: 'motion', script: 'motion/test.ts' });
  assert.deepEqual(copy.opacity, hero.opacity, 'keys come along');
  assert.equal(comp.layers.indexOf(copy) + 1, comp.layers.indexOf(hero));
  const helpers = comp.layers.filter((l) => l.helperOf === copy.id);
  assert.deepEqual(helpers.map((l) => [l.role, l.parent]), [['stroke', copy.id]], 'a matte stays with the image it crops');
  assert.deepEqual(s.api.sel('Hero 2').id, h.id, 'the copy answers to its own name');
  assert.equal(s.api.sel('#12:50').id, hero.id, 'and the node id still means the source');
  assert.equal(s.api.sel('Hero 2').position.from !== undefined, true);
  refused(() => s.api.sel('Hero').duplicate(''), 'MOTION_SCRIPT_INVALID', /needs a name/);
  assert.deepEqual(lint(doc, 'ae').filter((i) => i.code === 'IR_DUPLICATE_ID'), []);
});

test('duplicate works on a layer of a nested comp', () => {
  const s = session();
  const dot = s.api.sel('Spinner/Spinner dot');
  const copy = dot.duplicate('Dot 2');
  const inner = s.doc.comps[1] as Comp;
  assert.ok(inner.layers.some((l) => l.id === copy.id));
  assert.ok(!s.comp.layers.some((l) => l.id === copy.id));
});

test('moveAbove and moveBelow carry a bundle and a group with them', () => {
  const s = session();
  s.api.sel('Fab').moveBelow(s.api.sel('Hero'));
  let list = names(s.comp);
  assert.equal(list.indexOf('Fab') - 1, list.indexOf('Hero'));
  s.api.sel('Hero').moveAbove(s.api.sel('Close'));
  assert.equal(names(s.comp)[0], 'Hero');
  const before = s.comp.layers.length;
  s.api.sel('Card').moveBelow(s.api.sel('■ BG'));
  list = s.comp.layers.map((l) => l.name);
  assert.equal(s.comp.layers.length, before);
  const at = list.indexOf('■ BG');
  assert.equal(list[at + 1], '▽ Card', 'the guide leads its block');
  assert.equal(list[list.length - 1], '» Card bg', 'the whole card moved');
  assert.ok(list.indexOf('Item 1') > at);
  refused(() => s.api.sel('Card').moveAbove(s.api.sel('Item 1')), 'MOTION_SCRIPT_INVALID', /part of what moves/);
  refused(() => s.api.sel('Hero').moveAbove(s.api.sel('Spinner/Spinner dot')), 'MOTION_SCRIPT_INVALID', /different comps/);
  assert.throws(() => s.api.sel('Hero').moveAbove({} as never), /must be a layer handle/);
});

test('parentTo re-bases a static position so the layer does not move', () => {
  const s = session();
  const fab = s.layer('Fab');
  const before = compPoint(s, fab);
  const null1 = s.api.comp.add.null('N', {});
  s.api.sel('Fab').parentTo(null1);
  assert.equal(fab.parent, null1.id);
  assert.deepEqual(compPoint(s, fab), before);
  assert.deepEqual((fab.transform.position as { k: Vec2 }).k, [348 - 200, 748 - 400]);
  s.api.sel('Fab').parentTo(null);
  assert.equal(fab.parent, undefined);
  assert.deepEqual((fab.transform.position as { k: Vec2 }).k, [348, 748]);
  assert.deepEqual(s.codes(), []);
});

test('parentTo adds the translation to every position key', () => {
  const s = session();
  s.api.sel('Fab').position.keys([[0, [348, 748]], [10, [348, 700]]]);
  const parent = s.api.comp.add.null('N');
  s.api.sel('Fab').parentTo(parent);
  const fab = s.layer('Fab');
  assert.deepEqual((fab.transform.position as { keys: { v: Vec2 }[] }).keys.map((k) => k.v), [[148, 348], [148, 300]]);
});

test('parentTo keeps a separated position and a text placement in step', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const title = comp.layers.find((l) => l.name === 'Card title') as TextLayer;
  const was = (title.place as NonNullable<TextLayer['place']>).target.baseline;
  const hero = comp.layers.find((l) => l.name === 'Hero') as Layer;
  hero.transform.position = { separated: true, x: { k: 200 }, y: { k: 188 } };
  const s = session(doc);
  const n = s.api.comp.add.null('N');
  s.api.sel('Card title').parentTo(null);
  const moved = (title.place as NonNullable<TextLayer['place']>).target.baseline;
  assert.notDeepEqual(moved, was);
  assert.deepEqual((title.transform.position as { k: Vec2 }).k, moved, 'the target equals transform.position (3.2)');
  s.api.sel('Hero').parentTo(n);
  assert.deepEqual(hero.transform.position, { separated: true, x: { k: 0 }, y: { k: -212 } });
});

test('a new parent that turns or scales recomposes a static transform through decompose', () => {
  const s = session();
  const fab = s.layer('Fab');
  const hero = s.api.comp.add.null('Turned');
  const turned = added(s, 'Turned');
  turned.transform.rotation = { k: 90 };
  turned.transform.scale = { k: [50, 50] };
  const before = compPoint(s, fab);
  s.api.sel('Fab').parentTo(hero);
  const after = compPoint(s, fab);
  assert.ok(Math.abs(after[0] - before[0]) < 1e-6 && Math.abs(after[1] - before[1]) < 1e-6, JSON.stringify([before, after]));
  assert.ok(Math.abs((fab.transform.rotation as { k: number }).k + 90) < 1e-6);
  const sc = (fab.transform.scale as { k: Vec2 }).k;
  assert.ok(Math.abs(sc[0] - 200) < 1e-6 && Math.abs(sc[1] - 200) < 1e-6, JSON.stringify(sc));
});

test('a separated static position recomposes the same way', () => {
  const s = session();
  const fab = s.layer('Fab');
  fab.transform.position = { separated: true, x: { k: 348 }, y: { k: 748 } };
  const turned = s.api.comp.add.null('Turned');
  added(s, 'Turned').transform.rotation = { k: 90 };
  s.api.sel('Fab').parentTo(turned);
  const p = fab.transform.position as unknown as { x: { k: number }; y: { k: number } };
  const out = toComp(s.doc, s.comp.id, fab.id, [p.x.k, p.y.k], 0);
  assert.ok(Math.abs(out[0] - 348) < 1e-6 && Math.abs(out[1] - 748) < 1e-6, JSON.stringify(out));
});

test('PARENT_REBASE_KEYED: keyed position, rotation or scale under a parent that turns; a shear is refused the same way', () => {
  const s = session();
  s.api.sel('Fab').position.keys([[0, [1, 1]], [5, [2, 2]]]);
  const turned = s.api.comp.add.null('Turned');
  added(s, 'Turned').transform.rotation = { k: 45 };
  refused(() => s.api.sel('Fab').parentTo(turned), 'PARENT_REBASE_KEYED', /keyed position, rotation or scale/);
  assert.equal(s.layer('Fab').parent, undefined, 'nothing changed');
  s.api.sel('Hero').scale.keys([[0, [100, 100]], [5, [120, 120]]]);
  refused(() => s.api.sel('Hero').parentTo(turned), 'PARENT_REBASE_KEYED');
  s.api.sel('Menu').rotation.keys([[0, 0], [5, 5]]);
  refused(() => s.api.sel('Menu').parentTo(turned), 'PARENT_REBASE_KEYED');
  // a turned child of a non-uniform parent is sheared in comp space, which a layer of its own cannot hold
  const shear = session();
  const a = shear.api.comp.add.null('A');
  added(shear, 'A').transform.scale = { k: [200, 100] };
  shear.layer('Close').parent = a.id;
  shear.layer('Close').transform.rotation = { k: 30 };
  refused(() => shear.api.sel('Close').parentTo(null), 'PARENT_REBASE_KEYED', /shear/);
});

test('PARENT_REBASE_ANIMATED warns for an animated ancestor in either chain, and a parentTo lands where the chains land (L-10)', () => {
  const s = session();
  s.api.sel('Card').position.from([0, 40], { relative: true }).to({ at: 0, dur: 18 });
  const item = s.layer('Item 1');
  const rest = (item.transform.position as { k: Vec2 }).k;
  const held = toComp(s.doc, s.comp.id, item.id, rest, 18);
  const ctrl = s.api.comp.add.null('Ctrl');
  s.report.length = 0;
  s.api.sel('Item 1').parentTo(ctrl);
  assert.deepEqual(s.codes(), ['PARENT_REBASE_ANIMATED']);
  assert.equal(s.report[0]?.level, 'warn');
  assert.equal(s.report[0]?.message, '"Item 1": re-based at frame 18 while "▽ Card" in the parent chains is animated, so at frame 0 it sits 40 px from where the old chain held it, and it follows only its new parent.');
  assert.deepEqual(s.report[0]?.data, { at: 18, landing: 18, offset: 40 });
  const after = compPoint(s, item);
  assert.deepEqual(after, [held[0], held[1]], 'the design place, the old chain at rest');
  s.report.length = 0;
  s.api.sel('Fab').parentTo(s.api.sel('Card'));
  assert.deepEqual(s.codes(), ['PARENT_REBASE_ANIMATED'], 'the new chain counts too');
});

test('parentTo { at: 0 } keeps the frame 0 place for an exit, and says where that leaves the landing', () => {
  const s = session();
  s.api.sel('Card').position.from([0, 40], { relative: true }).to({ at: 0, dur: 18 });
  const item = s.layer('Item 1');
  const before = toComp(s.doc, s.comp.id, item.id, (item.transform.position as { k: Vec2 }).k, 0);
  s.report.length = 0;
  s.api.sel('Item 1').parentTo(s.api.comp.add.null('Ctrl'), { at: 0 });
  assert.deepEqual(compPoint(s, item), before);
  assert.equal(s.report[0]?.message, '"Item 1": re-based at frame 0 while "▽ Card" in the parent chains is animated, so at frame 0 it sits 0 px from where the old chain held it, and it follows only its new parent. At frame 18, where the chains land, it sits 40 px from the old chain.');
});

test('parentTo names the last key of either chain clamped to the comp, and takes a time string', () => {
  const s = session();
  s.api.comp.duration(30);
  s.api.sel('Card').position.from([0, 40], { relative: true }).to({ at: 0, dur: 18 });
  const other = s.api.comp.add.null('Other');
  other.rotation.keys([[0, 0], [40, 90]]);
  // the old chain is on the design at 18 and the new one at 0, so no frame holds both, and L-54 asks: the frame it names is clamped
  refused(() => s.api.sel('Item 1').parentTo(other), 'MOTION_SCRIPT_INVALID', /\{ at: 30 \}/);
  s.api.sel('Item 1').parentTo(other, { at: 30 });
  assert.equal((s.report.at(-1)?.data as { at: number }).at, 30, 'the last key is 40, the comp ends at 30');
  s.report.length = 0;
  s.api.sel('Item 2').parentTo(s.api.comp.add.null('Plain'), { at: '200ms' });
  assert.deepEqual(s.report.at(-1)?.data, { at: 6, landing: 18, offset: 13.3 });
  assert.throws(() => s.api.sel('Item 3').parentTo(null, 3 as never), /parentTo\(handle, \{ at \}\)/);
  refused(() => s.api.sel('Item 3').parentTo(null, { at: 1.5 }), 'MOTION_FRAME_NOT_INTEGER');
});

test('the section 7 example lands its items where the design has them: Item 1 at 200,384, Item 4 inside the card (L-10)', () => {
  const out = runScript(EXAMPLE_JS, fixture());
  const home = out.comps.find((c) => c.name === 'Home') as Comp;
  const item = (n: number): Layer => home.layers.find((l) => (l.figmaName ?? l.name) === `Item ${n}`) as Layer;
  const at = (l: Layer): Vec2 => toComp(out, home.id, l.id, (l.transform.position as { k: Vec2 }).k, 0);
  assert.deepEqual(at(item(1)), [200, 384]);
  const card = bounds(out, home.id, (home.layers.find((l) => (l.figmaName ?? l.name) === 'Card') as Layer).id, { space: 'comp', at: 18 });
  const four = bounds(out, home.id, item(4).id, { space: 'comp', at: 59 }); // the spring on its scale has settled
  assert.deepEqual([four.x, four.y, four.width, four.height], [40, 508, 320, 40]);
  assert.ok(four.y + four.height <= card.y + card.height, `Item 4 ends at ${four.y + four.height}, the card at ${card.y + card.height}`);
  const rebase = out.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED');
  assert.equal(rebase.length, 4);
  assert.match(rebase[0]?.message ?? '', /re-based at frame 18 .* at frame 0 it sits 40 px from where the old chain held it/);
});

test('a loop, another comp, a zero-scale parent and a non-handle are refused', () => {
  const s = session();
  refused(() => s.api.sel('Card').parentTo(s.api.sel('Item 1')), 'MOTION_SCRIPT_INVALID', /would make a loop/);
  refused(() => s.api.sel('Hero').parentTo(s.api.sel('Hero')), 'MOTION_SCRIPT_INVALID', /would make a loop/);
  refused(() => s.api.sel('Hero').parentTo(s.api.sel('Spinner/Spinner dot')), 'MOTION_SCRIPT_INVALID', /same comp/);
  assert.throws(() => s.api.sel('Hero').parentTo({ id: 'x' } as never), /must be a layer handle/);
  const flat = s.api.comp.add.null('Flat');
  added(s, 'Flat').transform.scale = { k: [0, 0] };
  refused(() => s.api.sel('Hero').parentTo(flat), 'MOTION_SCRIPT_INVALID', /zero scale/);
  s.api.sel('Hero').parentTo(null);
  assert.deepEqual(s.codes(), [], 'parent unchanged, nothing to do');
});

test('a crop matte goes along with its primary when it shares the parent', () => {
  const doc = fixture();
  const comp = doc.comps[0] as Comp;
  const item = comp.layers.find((l) => l.name === 'Item 1') as Layer;
  const donor = structuredClone(comp.layers.find((l) => l.name === 'Item 2') as Layer);
  const matte: Layer = { ...donor, id: 'cl:crop', name: '» Item 1 crop', role: 'crop', helperOf: item.id, parent: item.parent as string };
  comp.layers.push(matte);
  const s = session(doc);
  const n = s.api.comp.add.null('N');
  s.api.sel('Item 1').parentTo(n);
  assert.equal(matte.parent, n.id);
});

test('reparent and compHandle stand alone for the contract', () => {
  const s = session();
  const handle = compHandle(s.state);
  assert.equal(handle.fps(30), handle);
  reparent(s.state, s.layer('Hero'), s.layer('Fab'));
  assert.equal(s.layer('Hero').parent, 'fig:12:40');
});

test('a rebase carries what a bake keeps: two springs, parentTo, a later write and unbake all stay in the new space', () => {
  const s = session();
  const fab = s.layer('Fab');
  const spring = { stiffness: 220, damping: 18 };
  s.api.sel('Fab').position.spring({ to: [320, 640], ...spring, at: 0 });
  s.api.sel('Fab').position.spring({ to: [100, 640], ...spring, at: 30 });
  const before = structuredClone(fab.transform.position) as { keys: { t: number; v: Vec2 }[]; baked: { source: { keys: { t: number; v: Vec2 }[]; runs: { authored: { from: Vec2; to: Vec2 } }[] } } };
  assert.equal(before.baked.source.keys.length, 4);
  const ctrl = s.api.comp.add.null('Ctrl', {});
  s.api.sel('Fab').parentTo(ctrl);
  const moved = (p: Vec2): Vec2 => [p[0] - 200, p[1] - 400];
  const after = fab.transform.position as typeof before;
  assert.deepEqual(after.keys.map((k) => k.v), before.keys.map((k) => moved(k.v)));
  assert.deepEqual(after.baked.source.keys.map((k) => k.v), before.baked.source.keys.map((k) => moved(k.v)), 'the anchors the next verb rebuilds from');
  assert.deepEqual(after.baked.source.runs.map((r) => r.authored.from), before.baked.source.runs.map((r) => moved(r.authored.from)));
  assert.deepEqual(after.baked.source.runs.map((r) => r.authored.to), before.baked.source.runs.map((r) => moved(r.authored.to)));
  s.api.sel('Fab').position.to([100, 100], { at: 58 });
  const written = fab.transform.position as typeof before;
  assert.deepEqual(written.keys[0]?.v, moved(before.keys[0]?.v as Vec2), 'a later verb keeps the keys in the new space');
  assert.deepEqual(written.keys[written.keys.length - 2]?.v, moved([100, 640]));
  const restored = unbake(s.doc);
  const back = restored.comps[0]?.layers.find((l) => l.id === fab.id)?.transform.position as typeof before;
  assert.deepEqual(back.keys.slice(0, 4).map((k) => k.v), before.baked.source.keys.map((k) => moved(k.v)));
  assert.deepEqual((back as unknown as { unbaked: { source: { keys: { v: Vec2 }[] } } }).unbaked.source.keys.map((k) => k.v), before.baked.source.keys.map((k) => moved(k.v)));
});

test('a promotion moves the bake record with the keys: a layer of a promoted Card unbakes where it was', () => {
  const file = script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      const price = sel('Card/Card price');
      price.position.spring({ to: [30, 66], stiffness: 220, damping: 18, at: 0 });
      price.position.spring({ to: [20, 66], stiffness: 220, damping: 18, at: 30 });
      sel('Card').opacity.keys([[0, 0], [18, 100]]);
    });
  `);
  const out = runScript(file, fixture(), { script: 'motion/test.js' });
  const find = (doc: typeof out): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.name === 'Card price') as Layer;
  const keys = (l: Layer): Vec2[] => (l.transform.position as { keys: { v: Vec2 }[] }).keys.map((k) => k.v);
  assert.deepEqual(keys(find(unbake(out)))[0], keys(find(out))[0], 'one pixel off before the record followed');
});

test('L-10: a chain that lands away from the design leaves the Figma box behind, so a valid parentTo is no AABB_MISMATCH', () => {
  const file = script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      sel('Card').position.to([200, 300], { at: 0, dur: 18, ease: ease.outQuint });
      sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'));
    });
  `);
  const out = runScript(file, fixture(), { script: 'motion/test.js' });
  const item = out.report.filter((i) => i.code === 'AABB_UNCHECKED' && /Item 1/.test(i.message));
  assert.equal(item.length, 1);
  assert.match(item[0]?.message ?? '', /parentTo re-based it/);
  assert.equal(out.report.filter((i) => i.code === 'AABB_MISMATCH').length, 0);
});

test('parentTo reads the chains at its line, and a chain keyed further down says what that cost', () => {
  const file = script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'));
      sel('Card').position.to([200, 300], { at: 0, dur: 18, ease: ease.outQuint });
    });
  `);
  const out = runScript(file, fixture(), { script: 'motion/test.js' });
  const rows = out.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.level, 'warn');
  assert.match(rows[0]?.message ?? '', /keyed further down: at frame 18, where they land now, it sits 124 px from the old chain\. Write parentTo below those keys/);
  // the same two lines the other way round read the chain, and an { at } says the frame for itself
  const named = script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'), { at: 0 });
      sel('Card').position.to([200, 300], { at: 0, dur: 18, ease: ease.outQuint });
    });
  `);
  assert.equal(runScript(named, fixture(), { script: 'motion/test.js' }).report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').length, 0);
});

test('duplicate carries the background blur plate; a fade reaches it, on a primary and on a container', () => {
  const s = session();
  const fab = s.layer('Fab');
  const plate: Layer = {
    ...structuredClone(fab), id: 'cl:0PLATE000000000000000000A', name: '» Fab bg blur', role: 'bgblur', kind: 'adjustment', footage: 'solid:x', helperOf: fab.id, parent: fab.id,
  } as unknown as Layer;
  s.comp.layers.splice(s.comp.layers.indexOf(fab) + 1, 0, plate);
  s.api.sel('Fab').opacity.keys([[0, 0], [10, 100]]);
  assert.deepEqual((plate.opacity as { keys: { t: number; v: number }[] }).keys.map((k) => [k.t, k.v]), [[0, 0], [10, 100]]);
  const copy = s.api.sel('Fab').duplicate('Fab 2');
  const plates = s.comp.layers.filter((l) => l.role === 'bgblur' && l.helperOf === copy.id);
  assert.equal(plates.length, 1, 'a duplicate that lost its blur would be a silent loss');

  const c = session();
  const card = c.layer('Card');
  const held = { ...structuredClone(c.layer('Fab')), id: 'cl:0PLATE000000000000000000B', name: '» Card bg blur', role: 'bgblur', kind: 'adjustment', footage: 'solid:x', helperOf: card.id, parent: card.id } as unknown as Layer;
  c.comp.layers.splice(c.comp.layers.indexOf(card) + 1, 0, held);
  c.api.sel('Card').opacity.keys([[0, 0], [18, 100]]);
  assert.equal(card.isolate, 'auto');
  assert.deepEqual((held.opacity as { keys: { t: number }[] }).keys.map((k) => k.t), [0, 18], 'the plate stays outside the precomp, so nothing else fades it');
  assert.deepEqual(c.report.filter((i) => i.level === 'warn'), []);
});
