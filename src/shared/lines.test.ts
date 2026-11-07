// Text from other people on a line aeb writes (src/shared/lines.ts), held to what After Effects really said: p57's texts, 26.5, 2026-11-07.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { escapeControls, jsonText, mdCell, mdCode, mdLead, oneLine, printable } from './lines.ts';

const P57 = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', '..', 'probes', 'results', '26.5-mac', 'p57_expression_error.json'), 'utf8')) as Record<string, Record<string, Record<string, { error?: string }>>>;
const MISSING = P57['first']?.['missing']?.['fresh']?.error as string;
const SYNTAX = P57['first']?.['syntax']?.['fresh']?.error as string;

/** The pipes GFM splits a row on: those an even number of backslashes precede. */
const splits = (row: string): number => [...row.matchAll(/(\\*)\|/g)].filter((m) => (m[1] as string).length % 2 === 0).length;

test('p57 holds what this guards against: a lone \\r in every expression error, and \\n, tabs and the source in a syntax error', () => {
  assert.match(MISSING, /\u2019\. \rError: layer named \u2018nobody\u2019/);
  assert.equal(/\r(?!\n)/.test(MISSING) && !MISSING.includes('\n'), true);
  assert.equal(SYNTAX.includes('\n') && SYNTAX.includes('\t') && SYNTAX.includes('\u25b6') && /\r(?!\n)/.test(SYNTAX), true);
});

test('oneLine folds each run of line endings and controls, with the spaces around it, to one space, and AE\'s texts read as sentences', () => {
  assert.equal(oneLine(MISSING), MISSING.replace(' \r', ' '));
  assert.equal(oneLine(SYNTAX), "Expression Disabled Error at line 2 in property \u2018Position\u2019 of layer 7 (\u2018syntax\u2019) in comp \u2018host\u2019. SyntaxError: Unexpected token '}' value + \u25b6 ");
  for (const c of ['\r', '\n', '\r\n', '\u2028', '\u2029', '\u0085', '\u0003', '\u001b', '\t', '\v', '\f', '\u0000', '\u007f', '\u009b']) assert.equal(oneLine(`a${c}b`), 'a b', JSON.stringify(c));
  assert.equal(oneLine('a  b'), 'a  b', 'spaces alone stay');
  assert.equal(oneLine('plain \u2018quoted\u2019 \u25b6'), 'plain \u2018quoted\u2019 \u25b6', 'what is not a control stays');
});

test('mdCell keeps a row whole: one line, and every | escaped so that GFM splits on none of them, a backslash before it included', () => {
  for (const s of [MISSING, SYNTAX, 'a | b', 'a\\|b', 'a\\\\|b', 'C:\\|x', '|', '\\|\\|', 'x\r| fake | row |']) {
    const cell = mdCell(s);
    assert.equal(/[\r\n\u2028\u2029]/.test(cell), false, JSON.stringify(s));
    assert.equal(splits(`| ${cell} |`), 2, `${JSON.stringify(s)} -> ${cell}`);
  }
  assert.equal(mdCell('a | b'), 'a \\| b');
  assert.equal(mdCell('a\\|b'), 'a\\\\\\|b', 'the backslash doubles, so it shows as itself and the | stays escaped');
});

test('mdCode spans the text exactly, a backtick inside included, and escapes | only in a table cell', () => {
  assert.equal(mdCode('fig:1:2/transform/position'), '`fig:1:2/transform/position`');
  assert.equal(mdCode('a`b'), '``a`b``');
  assert.equal(mdCode('`x'), '`` `x ``', 'a backtick at an end is padded, or it would join the fence');
  assert.equal(mdCode(' a '), '`  a  `', 'CommonMark strips one space from each end of a span that has both');
  assert.equal(mdCode('a|b'), '`a\\|b`');
  assert.equal(mdCode('a|b', false), '`a|b`', 'outside a table a code span shows a backslash as it stands');
  assert.equal(mdCode('a\nb'), '`a b`');
  assert.equal(mdCode(''), '``');
});

test('escapeControls shows a name with a control character as the string literal a selector writes, and every other name as it stands', () => {
  assert.equal(escapeControls('Card\nCTA\r\t\u0003\u001b[2K\u2028'), '"Card\\nCTA\\r\\t\\u0003\\u001b[2K\\u2028"');
  assert.equal(escapeControls('Hero \u2018x\u2019'), 'Hero \u2018x\u2019');
  assert.equal(escapeControls('a\\nb'), 'a\\nb', 'a typed backslash and n, no control: as it stands, and no quotes');
  assert.notEqual(escapeControls('a\nb'), escapeControls('a\\nb'), 'the quotes tell a line feed from a name that reads like its escape');
  for (const typed of ['Card\nCTA\u0003', 'C:\\x\ry', '"q"\n']) assert.equal(JSON.parse(escapeControls(typed)), typed);
});

test('mdLead escapes the block marker a name opens with, so a list item stays a list item, and leaves every other name as mdCell does', () => {
  assert.equal(mdLead('# Hero'), '\\# Hero');
  assert.equal(mdLead('> quote'), '\\> quote');
  assert.equal(mdLead('- dash'), '\\- dash');
  assert.equal(mdLead('1. first'), '1\\. first');
  assert.equal(mdLead('```fence'), '\\```fence');
  assert.equal(mdLead('Hero #1'), 'Hero #1');
  assert.equal(mdLead('|x'), '\\|x', 'mdCell escaped it already');
  assert.equal(mdLead('2026 plan'), '2026 plan');
});

test('the helpers run in one pass however long a run of spaces, backslashes or backticks: a hostile name stalls nothing', () => {
  const t0 = performance.now();
  assert.equal(oneLine(`${' '.repeat(200_000)}x`).length, 200_001, 'spaces alone stay');
  assert.equal(mdCell(`${'\\'.repeat(200_000)}x`).length, 200_001);
  assert.equal(mdCell(`${'\\'.repeat(3)}|`), `${'\\'.repeat(6)}\\|`);
  assert.equal(oneLine(' \r '.repeat(100_000)), ' ');
  const ticks = 'a`'.repeat(300_000);
  assert.equal(mdCode(ticks).startsWith('`` a`'), true, 'many runs of backticks: no spread into Math.max to overflow');
  assert.ok(performance.now() - t0 < 2000, `${Math.round(performance.now() - t0)} ms`);
});

test('jsonText is JSON on one line that reads back exact, the separators JSON.stringify leaves raw included', () => {
  for (const s of [MISSING, SYNTAX, 'a\u2028b\u2029c\u0085d\u007fe', 'work/a\rb.aeir.json']) {
    const text = jsonText(s);
    assert.equal(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text), false, text);
    assert.equal(JSON.parse(text), s);
  }
  assert.equal(jsonText(undefined), '');
});

test('printable keeps the lines and tabs aeb writes, and nothing else that moves the cursor or drives the terminal', () => {
  assert.equal(printable('a\r\nb\n\tc'), 'a\nb\n\tc');
  assert.equal(printable('note comp "Main\roverwritten"'), 'note comp "Main overwritten"');
  assert.equal(printable('title \u001b]0;owned\u0007 and \u001b[1A\u001b[2Kgone'), 'title  ]0;owned  and  [1A [2Kgone');
  assert.equal(printable('a\u2028b\u009bc\bd'), 'a b c d');
});
