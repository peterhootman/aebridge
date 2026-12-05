// The style members a build writes on every new text layer, at After Effects' default, before the IR's own (the contract's addition of 2026-11-03, rival
// study 2). A new text layer takes the Character and Paragraph panels of the machine that runs the script for every member the script leaves alone: p49
// read the panel's font, size, leading and fill as the defaults of its run. In the round trip that machine is the animator's, and the ingest holds each
// member to EXPORT_DEFAULTS, so a member the panel set would put the type off Figma's and read as the human's edit of every text of an untouched bundle (P3-6).
// runtime/src/builder/59-text-defaults.jsx is these rows in ES3, generated here so the two cannot drift. After a change to the tables:
//
//   node --experimental-strip-types src/ae/text-defaults.ts --write    then npm run build
//
// src/ae/text-defaults.test.ts fails while the committed file differs.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EXPORT_DEFAULTS, TEXT_FIELD_DEFAULTS } from './export-defaults.ts';

/** [member, AE's default, the enum the default names]: the runtime reads an enum's value by name (`AEB.enumValue`). */
export type TextDefaultRow = readonly [member: string, value: string | number | boolean, enumName?: string];

/** The members of EXPORT_DEFAULTS.text and .run that are no row, and why. */
export const NOT_WRITTEN: Readonly<Record<string, string>> = {
  superscript: 'read-only, written through fontBaselineOption (p49)',
  subscript: 'read-only, written through fontBaselineOption (p49)',
  allCaps: 'read-only, written through fontCapsOption (p49)',
  smallCaps: 'read-only, written through fontCapsOption (p49)',
  kerning: 'a write turns autoKernType to NO_AUTO_KERN (p49), so autoKernType alone is written',
  leading: 'written on every text from the IR, which turns autoLeading off (p49)',
  autoLeading: 'written false on every text, beside the IR\'s leading',
  applyFill: 'written on every text from the IR\'s fill',
  applyStroke: 'written on every text from the IR\'s stroke',
};

/** The enum each member's default names, as the exporter's AEB.X.ATTRS names it (test/fake-ae/exporter-attrs.test.ts holds the two equal). */
export const ENUM_OF: Readonly<Record<string, string>> = {
  digitSet: 'DigitSet',
  fontBaselineOption: 'FontBaselineOption',
  autoKernType: 'AutoKernType',
  lineJoinType: 'LineJoinType',
  baselineDirection: 'BaselineDirection',
  lineOrientation: 'LineOrientation',
  direction: 'ParagraphDirection',
  leadingType: 'LeadingType',
  fontCapsOption: 'FontCapsOption',
};

/** The fields of TEXT_FIELD_DEFAULTS the tables do not hold, which AE names as the IR does: the IR sets them only where Figma spaces its paragraphs. */
const PARAGRAPH_SPACES = ['spaceBefore', 'spaceAfter'] as const;

/** Every row, in the tables' order: a document's members, then those only a run has, then the paragraph spaces. A member both tables hold is one row. */
export function textDefaultRows(): TextDefaultRow[] {
  const rows = new Map<string, TextDefaultRow>();
  const add = (member: string, value: unknown): void => {
    if (member in NOT_WRITTEN) return;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw new Error(`text-defaults: ${member} has no default to write`);
    const was = rows.get(member);
    if (was) {
      if (was[1] !== value) throw new Error(`text-defaults: ${member} reads ${String(was[1])} on a document and ${String(value)} on a run`);
      return;
    }
    const e = ENUM_OF[member];
    if (typeof value === 'string' && e === undefined) throw new Error(`text-defaults: ${member} names a value of no enum ENUM_OF knows`);
    rows.set(member, e === undefined ? [member, value] : [member, value, e]);
  };
  for (const [member, value] of Object.entries(EXPORT_DEFAULTS.text)) add(member, value);
  for (const [member, value] of Object.entries(EXPORT_DEFAULTS.run)) add(member, value);
  for (const member of PARAGRAPH_SPACES) add(member, TEXT_FIELD_DEFAULTS[member]);
  return [...rows.values()];
}

/** Where the generated table lives, from the repo's root. */
export const TEXT_DEFAULTS_FILE = path.join('runtime', 'src', 'builder', '59-text-defaults.jsx');

const literal = (v: string | number | boolean): string => (typeof v === 'string' ? `'${v}'` : String(v));

/** runtime/src/builder/59-text-defaults.jsx as it must read: ES3, ASCII, no trailing comma. */
export function textDefaultsJsx(): string {
  const rows = textDefaultRows();
  return [
    "// 59-text-defaults: the style members a build writes on every new text layer, at After Effects' default (p49), before the IR's own, so the",
    "// Character and Paragraph panels of the machine that runs a build cannot leak into it (the contract's addition of 2026-11-03). AEB.textDefaults",
    '// in 60-text.jsx writes them. Generated from src/ae/export-defaults.ts by src/ae/text-defaults.ts, which says why a member is left out; do not',
    '// edit: node --experimental-strip-types src/ae/text-defaults.ts --write, then npm run build.',
    '// [member, default, the enum the default names]',
    'AEB.TEXT_DEFAULTS = [',
    ...rows.map((r, i) => `  [${[`'${r[0]}'`, literal(r[1]), ...(r[2] === undefined ? [] : [`'${r[2]}'`])].join(', ')}]${i < rows.length - 1 ? ',' : ''}`),
    '];',
    '',
  ].join('\n');
}

export function runTextDefaults(argv: readonly string[], out: (s: string) => void = (s) => process.stderr.write(s)): number {
  if (!argv.includes('--write')) {
    out(textDefaultsJsx());
    return 0;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  writeFileSync(path.join(root, TEXT_DEFAULTS_FILE), textDefaultsJsx(), 'latin1');
  out(`wrote ${TEXT_DEFAULTS_FILE.split(path.sep).join('/')}; now npm run build\n`);
  return 0;
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invoked === import.meta.url) process.exitCode = runTextDefaults(process.argv.slice(2));
