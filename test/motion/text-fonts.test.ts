// L-45: comp.add.text on a scene with no text said to name a font, and every name then refused: doc.fonts was empty and no verb could add
// one, so a wordmark on a logo build could not be written. On a scene with fonts the id was a guess, since aeb ls printed none. And 7.2 says
// colors take hex, but a text document's fill reached the schema as a string, refused by pointer with 31 errors for a count-up loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Comp, TextLayer } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { ls } from '../../src/motion/ls.ts';
import { runScript } from '../../src/motion/run.ts';
import { importSvg } from '../../src/svg/import.ts';
import { fixture, script, session } from './api-util.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect x="20" y="20" width="100" height="60" fill="#f00"/></svg>';

function onBareScene(line: string): AeirProject {
  const scene = importSvg(SVG, { name: 'a' });
  assert.deepEqual(scene.fonts, [], 'this scene holds no text');
  return runScript(script(`
    import { motion, color } from 'aeb/motion';
    export default motion(${JSON.stringify((scene.comps[0] as Comp).name)}, ({ comp }) => {
      ${line}
    });
  `), scene, { script: 'motion/word.js' });
}

const docOf = (doc: AeirProject, name: string): TextLayer['doc'] => ((doc.comps[0] as Comp).layers.find((l) => l.name === name) as TextLayer).doc;

test('a scene with no fonts takes a wordmark: Inter Regular joins the document, with a row that says so', () => {
  const out = onBareScene(`comp.add.text('Word', { text: 'Bars', size: 60 }, { at: [100, 140] });`);
  assert.deepEqual(out.fonts.map((f) => [f.id, f.family, f.style, f.weight, f.italic]), [['font:inter-regular', 'Inter', 'Regular', 400, false]]);
  assert.equal((docOf(out, 'Word') as { k: { font: string } }).k.font, 'font:inter-regular');
  assert.equal(out.report.find((i) => i.code === 'MOTION_FONT_ADDED')?.level, 'info');
  assert.deepEqual(lint(out).filter((i) => i.level === 'error'), []);
});

test('the spellings a person tries reach one face, and a second name of it adds nothing', () => {
  for (const [name, id, style, weight] of [
    ['Inter', 'font:inter-regular', 'Regular', 400],
    ['Inter Regular', 'font:inter-regular', 'Regular', 400],
    ['Inter-Regular', 'font:inter-regular', 'Regular', 400],
    ['font:inter-regular', 'font:inter-regular', 'Regular', 400],
    ['Inter Semi Bold', 'font:inter-semibold', 'SemiBold', 600],
    ['Inter-SemiBold', 'font:inter-semibold', 'SemiBold', 600],
    ['font:inter-semi-bold', 'font:inter-semibold', 'SemiBold', 600],
    ['Inter Bold Italic', 'font:inter-bold-italic', 'Bold Italic', 700],
  ] as const) {
    const out = onBareScene(`comp.add.text('A', { text: 'a', font: ${JSON.stringify(name)} }, { at: [0, 0] }); comp.add.text('B', { text: 'b', font: ${JSON.stringify(name)} }, { at: [0, 0] });`);
    assert.deepEqual(out.fonts.map((f) => [f.id, f.style, f.weight]), [[id, style, weight]], name);
  }
});

test('a font the document holds is used by its id, its PostScript name or its family and style, and joins nothing', () => {
  const s = session();
  const held = s.doc.fonts[0];
  assert.ok(held);
  const count = s.doc.fonts.length;
  for (const name of [held.id, `${held.family} ${held.style}`]) {
    s.api.comp.add.text(`T ${name}`, { text: 'x', font: name }, { at: [0, 0] });
    assert.equal(s.doc.fonts.length, count, name);
    assert.equal(((s.layer(`T ${name}`) as TextLayer).doc as { k: { font: string } }).k.font, held.id, name);
  }
});

test('an id or a PostScript name the document holds wins, though it spells no family at all', () => {
  const s = session();
  s.doc.fonts.push({ id: 'font:brand-x', family: 'Acme Sans', style: 'Regular', weight: 400, italic: false, postScriptName: 'AcmeSans-Rg' });
  const count = s.doc.fonts.length;
  for (const name of ['font:brand-x', 'AcmeSans-Rg']) {
    s.api.comp.add.text(`T ${name}`, { text: 'x', font: name }, { at: [0, 0] });
    assert.equal(((s.layer(`T ${name}`) as TextLayer).doc as { k: { font: string } }).k.font, 'font:brand-x', name);
  }
  assert.equal(s.doc.fonts.length, count);
});

test('a held face answers to its family and style whatever the spelling, Figma\'s Semi Bold under the matcher\'s SemiBold', () => {
  const s = session();
  s.doc.fonts.push({ id: 'font:inter-semi-bold', family: 'Inter', style: 'Semi Bold', weight: 600, italic: false, postScriptName: 'Inter-SemiBold' });
  const count = s.doc.fonts.length;
  for (const name of ['Inter Semi Bold', 'Inter-SemiBold', 'font:inter-semibold']) {
    s.api.comp.add.text(`T ${name}`, { text: 'x', font: name }, { at: [0, 0] });
    assert.equal(((s.layer(`T ${name}`) as TextLayer).doc as { k: { font: string } }).k.font, 'font:inter-semi-bold', name);
  }
  assert.equal(s.doc.fonts.length, count);
});

test('text.doc takes a font and a hex color too, and a run inside it', () => {
  const s = session();
  s.api.sel('Card title').text.doc.hold(10, { fill: '#ff0000', font: 'Inter Bold', stroke: { color: '#00ff00', width: 2, overFill: false } } as never);
  const keys = (s.comp.layers.find((l) => (l.figmaName ?? l.name) === 'Card title') as TextLayer).doc as { keys: { t: number; v: { fill: number[]; font: string; stroke: { color: number[] } } }[] };
  const last = keys.keys[keys.keys.length - 1];
  assert.deepEqual(last?.v.fill, [1, 0, 0]);
  assert.deepEqual(last?.v.stroke.color, [0, 1, 0]);
  assert.equal(last?.v.font, 'font:inter-bold');
  const t = session();
  t.api.comp.add.text('Ran', { text: 'ab', fill: '#0000ff', runs: [{ start: 0, end: 1, fill: '#fff' }] } as never, { at: [0, 0] });
  const doc = ((t.layer('Ran') as TextLayer).doc as { k: { fill: number[]; runs: { fill: number[] }[] } }).k;
  assert.deepEqual(doc.fill, [0, 0, 1]);
  assert.deepEqual(doc.runs[0]?.fill, [1, 1, 1]);
});

test('a color that is no color refuses at the line, not by pointer on the finished document', () => {
  const s = session();
  assert.throws(() => s.api.sel('Card title').text.doc.hold(10, { fill: 'red' } as never), (e: unknown) => e instanceof MotionError && e.code === 'MOTION_COLOR_INVALID');
  assert.throws(() => s.api.comp.add.text('X', { text: 'x', font: 7 } as never, { at: [0, 0] }), (e: unknown) => e instanceof MotionError && e.code === 'MOTION_SCRIPT_INVALID');
});

test('aeb ls prints the font ids a script names', () => {
  const doc = fixture();
  const text = ls(doc);
  assert.ok(doc.fonts.length > 0);
  for (const f of doc.fonts) assert.ok(text.includes(`  ${f.id}  ${f.family} ${f.style}`), f.id);
});
