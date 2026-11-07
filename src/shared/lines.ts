// Text from other people in a line aeb writes. After Effects and Figma names and text, an animator's marker comment, AE's own error
// texts and an exception's message can hold line endings and control characters: AE's Source Text breaks a paragraph with \r and a line
// inside one with \u0003, and every expression error AE gives holds a lone \r, a syntax error's also \n, tabs and the source (p57). CommonMark
// ends a line on \r, \n and \r\n, some GFM renderers also on U+2028 and U+2029, and a terminal moves its cursor or rewrites its title on \r,
// ESC and the other controls. So a line of report.md, merge.md, fidelity.md, a bundle's REPORT.md or EVIDENCE/summary.md, and a line aeb
// prints, folds them: what was said stays readable, and no row ends early, splits in two, is overwritten or drives the terminal.
// report.json, an item's data and the IR keep the text as it came.

/** A run of spaces, line endings and other control characters (C0 with tab, DEL, C1, U+2028, U+2029): one class, so a long run of spaces costs one pass. */
const BREAK = /[ \u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** A control character or a line separator. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** Printed text keeps its own lines and tabs: \r\n is \n, and every other control character or separator is one space. */
const PRINTED = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** The text on one line: each run of line endings and control characters, with the spaces around it, as one space; spaces alone stay. */
export function oneLine(s: string): string {
  return s.replace(BREAK, (run) => (CONTROL.test(run) ? ' ' : run));
}

/**
 * A cell of a markdown table, inside a code span too: one line, and each `|` escaped. GitHub's cmark-gfm reads any `\|` as an escaped
 * pipe, but marked and markdown-it read backslashes in pairs and split on a `|` an even number of them precede, so the backslashes
 * right before a `|` double: `a\|b` writes `a\\\|b`, which holds the row in all three and renders `a\|b` outside a code span (inside
 * one GitHub shows `a\\|b`). A run of backslashes is matched once, so a long one costs one pass.
 */
export function mdCell(s: string): string {
  return oneLine(s).replace(/\\+\|?|\|/g, (run) => (run.endsWith('|') ? `${run.slice(0, -1).repeat(2)}\\|` : run));
}

/**
 * Text that starts a line of markdown, or a list item's content after `- `: mdCell, and a block marker it opens with escaped, so a
 * name that starts `#`, `>`, `-`, `+`, `*`, `=`, `|`, a fence or `1.` reads as the text it is and opens no heading, quote or list.
 */
export function mdLead(s: string): string {
  const text = mdCell(s);
  return /^(?:[#>+*=|-]|`{3}|~{3}|\d{1,9}[.)])/.test(text) ? text.replace(/^(\d*)(.)/, (_m, digits: string, c: string) => `${digits}\\${c}`) : text;
}

/**
 * A code span holding `s` exactly, folded to one line: its fence is one backtick longer than the longest run inside, and a space pads
 * it where CommonMark would otherwise read a backtick or strip a space at an end. `inCell` (the default) also escapes `|` as mdCell
 * does, which a table needs and a line outside one must not have, since a code span shows a backslash as it stands.
 */
export function mdCode(s: string, inCell = true): string {
  const text = inCell ? mdCell(s) : oneLine(s);
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim() !== '') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * A name to be typed back, on one line. One with no control character shows as it stands. One with any shows as a JSON string, its
 * quotes included (jsonText), which is the JavaScript string literal that holds it: `aeb ls` then shows what a selector must say, a
 * paste of it into a script matches the layer, and the quotes tell it from a name that only reads like an escape.
 */
export function escapeControls(s: string): string {
  return CONTROL.test(s) ? jsonText(s) : s;
}

/**
 * A value as JSON on one line, exact: JSON.stringify escapes C0, and this also escapes DEL, C1, U+2028 and U+2029, which it leaves
 * raw, so a note's text or a path reads back whole from a line of markdown. Undefined, which JSON cannot hold, is ''.
 */
export function jsonText(v: unknown): string {
  return (JSON.stringify(v) ?? '').replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Text for the terminal: its lines and tabs stay, \r\n is \n, and every other control character is one space, so no name, message or path moves the cursor or drives the terminal. */
export function printable(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(PRINTED, ' ');
}
