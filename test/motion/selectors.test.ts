// The selector grammar of ruling P2-14 on the section 7 fixture: every form, its order, and the text of every refusal.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, Comp, Layer, NullLayer, PrecompLayer } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { select, selectHits, selectorPath } from '../../src/motion/selectors.ts';
import { fixture, session } from './api-util.ts';

const doc = fixture();
const home = doc.comps[0] as Comp;
const names = (q: string, opts = {}): string[] => select(doc, q, { comp: home, ...opts }).map((l) => l.figmaName ?? l.name);
const byName = (name: string): Layer => home.layers.find((l) => (l.figmaName ?? l.name) === name) as Layer;

function nullLayer(id: string, name: string): NullLayer {
  return { ...structuredClone(byName('Menu')), id, name, kind: 'null', helperOf: undefined } as unknown as NullLayer;
}

test('a bare name is the figmaName, so Card finds the guide and its decorated name does not', () => {
  assert.deepEqual(select(doc, 'Card', { comp: home }).map((l) => l.id), ['fig:12:30']);
  assert.deepEqual(names('▽ Card'), []);
  assert.deepEqual(names('Hero'), ['Hero']);
});

test('comp defaults to the first comp', () => {
  assert.deepEqual(select(doc, 'Hero').map((l) => l.id), ['fig:12:50']);
});

test('a path matches a suffix of the full path, through the parent chain', () => {
  assert.deepEqual(names('Card/List/Item 1'), ['Item 1']);
  assert.deepEqual(names('List/Item 2'), ['Item 2']);
  assert.deepEqual(names('Header/Header bar'), ['Header bar']);
  assert.deepEqual(names('Card/Item 1'), []);
  assert.deepEqual(names('Card/List'), ['List']);
});

test('* is any run within one name and results come in Figma child order', () => {
  assert.deepEqual(names('Card/List/Item *'), ['Item 1', 'Item 2', 'Item 3', 'Item 4']);
  assert.deepEqual(names('Item *'), ['Item 1', 'Item 2', 'Item 3', 'Item 4']);
  assert.deepEqual(names('*tem 3'), ['Item 3']);
  assert.deepEqual(names('Card/*'), ['List', 'Card title', 'Card price']);
});

test('** is zero or more whole segments', () => {
  assert.deepEqual(names('**/Item 2'), ['Item 2']);
  assert.deepEqual(names('Card/**/Item 2'), ['Item 2']);
  assert.deepEqual(names('Card/List/**/Item 2'), ['Item 2'], 'zero segments');
  assert.deepEqual(names('Card/**/title'), []);
  assert.deepEqual(names('List/**'), ['Item 1', 'Item 2', 'Item 3', 'Item 4', 'List'], 'zero segments reach List itself, which sits above its items in the stack');
  const all = names('**');
  assert.equal(all.length, home.layers.filter((l) => l.helperOf === undefined).length, 'bare ** is every non-helper of the bound comp');
  assert.ok(!all.includes('Spinner dot'), 'with no slash the query stays in the bound comp');
});

test('#id takes a Figma node id, a full id and a cl: id; helpers do not answer to the node id they copied', () => {
  assert.deepEqual(names('#12:50'), ['Hero']);
  assert.deepEqual(names('#fig:12:50'), ['Hero']);
  assert.deepEqual(select(doc, '#12:30', { comp: home }).map((l) => l.id), ['fig:12:30']);
  const bg = home.layers.find((l) => l.role === 'bg' && l.helperOf !== undefined) as Layer;
  assert.deepEqual(select(doc, `#${bg.id}`, { comp: home }).map((l) => l.id), [bg.id]);
  assert.deepEqual(names('#I12:60;12:63'), ['Spinner dot'], 'an id reaches a nested comp');
  assert.deepEqual(names('#99:99'), []);
});

test('role filters', () => {
  assert.deepEqual(names(':text'), ['Card title', 'Card price', 'Header title'].sort((a, b) => byOrder(a) - byOrder(b)));
  assert.deepEqual(names(':group').sort(), ['Card', 'Header', 'List']);
  assert.deepEqual(names(':precomp'), ['Spinner']);
  assert.deepEqual(names(':image'), []);
  const shapes = names(':shape');
  assert.ok(shapes.includes('Hero') && shapes.includes('Fab'));
  assert.ok(!shapes.includes('Card') && !shapes.includes('■ BG'), 'role content only');
  assert.deepEqual(names('Spinner:precomp'), ['Spinner']);
  assert.deepEqual(names('Spinner:text'), []);
  assert.deepEqual(names('Item *:shape'), ['Item 1', 'Item 2', 'Item 3', 'Item 4']);
  assert.deepEqual(names('Card/**/*:text'), ['Card title', 'Card price']);
});
const byOrder = (name: string): number => -home.layers.indexOf(byName(name));

test('a role reaches footage layers as :image', () => {
  const d = fixture();
  const c = d.comps[0] as Comp;
  c.layers.push({ ...nullLayer('cl:img', 'Photo'), kind: 'footage', footage: 'x' } as unknown as Layer);
  assert.deepEqual(select(d, ':image', { comp: c }).map((l) => l.name), ['Photo']);
});

test('a slash reaches through a precomp layer into its nested comp, and no slash stays out of it', () => {
  assert.deepEqual(names('Spinner/*'), ['Spinner ring', 'Spinner dot']);
  assert.deepEqual(names('Spinner/Spinner dot'), ['Spinner dot']);
  assert.deepEqual(names('Spinner dot'), []);
  const hit = selectHits(doc, 'Spinner/Spinner dot', { comp: home })[0];
  assert.equal(hit?.comp.name, 'Spinner');
  assert.equal(hit?.path, 'Spinner/Spinner dot');
});

test('within restricts to descendants through parent links and through a precomp', () => {
  const card = byName('Card');
  assert.deepEqual(names(':text', { within: card }), ['Card title', 'Card price']);
  assert.deepEqual(names('Item 3', { within: card }), ['Item 3']);
  assert.deepEqual(names('Item 3', { within: byName('Header') }), []);
  assert.deepEqual(names('List/Item *', { within: card }), ['Item 1', 'Item 2', 'Item 3', 'Item 4']);
  assert.deepEqual(names('*', { within: byName('Spinner') }), ['Spinner ring', 'Spinner dot']);
  assert.deepEqual(names('Spinner dot', { within: byName('Spinner') }), ['Spinner dot']);
  assert.deepEqual(names(':shape', { within: byName('Hero') }), []);
});

test('a helper answers only to its literal name', () => {
  assert.deepEqual(select(doc, '» Card bg', { comp: home }).map((l) => l.role), ['bg']);
  assert.deepEqual(select(doc, 'Card/» Card stroke', { comp: home }).map((l) => l.role), ['framestroke']);
  assert.deepEqual(names('» Card *'), [], 'no glob reaches a helper');
  assert.ok(!names('Card/*').some((n) => n.startsWith('»')));
  assert.ok(!names('*').some((n) => n.startsWith('»')));
  assert.ok(!names(':shape', { within: byName('Card') }).some((n) => n.startsWith('»')));
});

test('a name holding a slash or a colon needs no escape', () => {
  const d = fixture();
  const c = d.comps[0] as Comp;
  c.layers.unshift(nullLayer('cl:a', 'Button/Primary'), nullLayer('cl:b', 'Step: one'), nullLayer('cl:c', 'plain:text'));
  assert.deepEqual(select(d, 'Button/Primary', { comp: c }).map((l) => l.id), ['cl:a']);
  assert.deepEqual(select(d, 'Button/*', { comp: c }).map((l) => l.id), ['cl:a']);
  assert.deepEqual(select(d, 'Step: one', { comp: c }).map((l) => l.id), ['cl:b']);
  // a tail that is a role is a role: the query is the name `plain` with the filter :text
  assert.deepEqual(select(d, 'plain:text', { comp: c }), []);
});

test('selectorPath prints what a selector matches: Figma names, literal helper names, nested comps', () => {
  assert.equal(selectorPath(doc, home, byName('Item 1')), 'Card/List/Item 1');
  assert.equal(selectorPath(doc, home, home.layers.find((l) => l.role === 'bg' && l.helperOf !== undefined) as Layer), 'Card/» Card bg');
  const spinner = doc.comps.find((c) => c.name === 'Spinner') as Comp;
  assert.equal(selectorPath(doc, home, spinner.layers[0] as Layer), 'Spinner/Spinner dot');
  assert.equal(selectorPath(doc, spinner, spinner.layers[0] as Layer), 'Spinner dot');
});

test('a shared nested comp is reached once, however many precomp layers show it, and a cycle terminates', () => {
  const d: AeirProject = fixture();
  const c = d.comps[0] as Comp;
  const spinner = c.layers.find((l) => l.kind === 'precomp') as PrecompLayer;
  c.layers.push({ ...structuredClone(spinner), id: 'cl:second', name: 'Spinner two' });
  assert.deepEqual(select(d, '*/Spinner dot', { comp: c }).length, 1);
  const inner = d.comps[1] as Comp;
  inner.layers.push({ ...structuredClone(spinner), id: 'cl:loop', comp: inner.id, name: 'Loop' });
  assert.ok(select(d, '**/Spinner dot', { comp: c }).length >= 1);
});

function refused(fn: () => unknown, code: string, text: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, code);
    assert.match(e.message, text);
    return true;
  });
}

test('malformed queries are SELECTOR_SYNTAX and name the problem', () => {
  refused(() => select(doc, ''), 'SELECTOR_SYNTAX', /non-empty string/);
  refused(() => select(doc, 5 as unknown as string), 'SELECTOR_SYNTAX', /non-empty string/);
  refused(() => select(doc, '#'), 'SELECTOR_SYNTAX', /an id follows #/);
  refused(() => select(doc, 'A//B'), 'SELECTOR_SYNTAX', /empty segment/);
  refused(() => select(doc, '/A'), 'SELECTOR_SYNTAX', /empty segment/);
  refused(() => select(doc, 'A/'), 'SELECTOR_SYNTAX', /empty segment/);
  refused(() => select(doc, ':foo'), 'SELECTOR_SYNTAX', /"foo" is not a role \(text, image, group, shape, precomp\)/);
  refused(() => select(doc, 'Card:'), 'SELECTOR_SYNTAX', /is not a role/);
});

test('sel wants one match: no match and many matches both print paths', () => {
  const { api } = session();
  refused(() => api.sel('Cardd'), 'SELECTOR_NO_MATCH', /no layer matches "Cardd" in comp Home; closest: Card\b/);
  refused(() => api.sel('Item *'), 'SELECTOR_AMBIGUOUS', /"Item \*" matches 4 layers: Card\/List\/Item 1, Card\/List\/Item 2, Card\/List\/Item 3, Card\/List\/Item 4/);
  assert.equal(api.sel('Item 1').id, 'fig:12:34');
});

test('selAll on nothing is an empty set and a warning, so a typo does not pass in silence', () => {
  const s = session();
  assert.equal(s.api.selAll('Nope *').length, 0);
  const item = s.report.find((i) => i.code === 'SELECTOR_NO_MATCH');
  assert.equal(item?.level, 'warn');
  assert.match(item?.message ?? '', /no layer matches "Nope \*"/);
});

test('sort and reverse change the order, stably, and each passes the index', () => {
  const s = session();
  const items = s.api.selAll('Card/List/Item *');
  const seen = (set: typeof items): string[] => {
    const out: string[] = [];
    set.each((h, i) => {
      assert.equal(i, out.length);
      out.push(h.id);
    });
    return out;
  };
  const first = ['fig:12:34', 'fig:12:35', 'fig:12:36', 'fig:12:37'];
  assert.deepEqual(seen(items), first);
  assert.deepEqual(seen(items.reverse()), [...first].reverse());
  assert.deepEqual(seen(items.sort('stack')), [...first].reverse(), 'stack is top of the AE stack first');
  assert.deepEqual(seen(items.reverse().sort('name')), first);
  assert.deepEqual(seen(items.reverse().sort('y')), first, 'items run down the column');
  assert.deepEqual(seen(items.reverse().sort('x')), [...first].reverse(), 'equal x keeps the order it was given');
  assert.equal(items.length, 4);
  assert.deepEqual(seen(items), first, 'sort and reverse return new sets');
  assert.throws(() => items.sort('z' as 'x'), /'x', 'y', 'name' or 'stack'/);
});
