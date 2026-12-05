// The style members a build writes on every new text layer (src/ae/text-defaults.ts): the committed ES3 table is the generated one, every member of the
// tables is a row or left out for a reason, and every row is a member p49 wrote and read back through setValue on point and box text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EXPORT_DEFAULTS, TEXT_FIELD_DEFAULTS } from './export-defaults.ts';
import { ENUM_OF, NOT_WRITTEN, TEXT_DEFAULTS_FILE, textDefaultRows, textDefaultsJsx } from './text-defaults.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');

test('runtime/src/builder/59-text-defaults.jsx is the table generated from the defaults (node --experimental-strip-types src/ae/text-defaults.ts --write)', () => {
  assert.equal(readFileSync(path.join(REPO, TEXT_DEFAULTS_FILE), 'latin1'), textDefaultsJsx());
  assert.ok(/^[\x20-\x7e\n]*$/.test(textDefaultsJsx()), 'ASCII, as the ES3 gate asks');
});

test('every member of EXPORT_DEFAULTS.text and .run is a row at its default or left out for a reason, and the paragraph spaces are rows too', () => {
  const rows = new Map(textDefaultRows().map((r) => [r[0], r]));
  for (const table of [EXPORT_DEFAULTS.text, EXPORT_DEFAULTS.run] as Record<string, unknown>[]) {
    for (const [member, value] of Object.entries(table)) {
      if (member in NOT_WRITTEN) assert.ok(!rows.has(member), member);
      else assert.equal(rows.get(member)?.[1], value, member);
    }
  }
  const known = new Set([...Object.keys(EXPORT_DEFAULTS.text), ...Object.keys(EXPORT_DEFAULTS.run)]);
  assert.deepEqual(Object.keys(NOT_WRITTEN).filter((m) => !known.has(m)), [], 'a reason for no member of the tables');
  assert.deepEqual([rows.get('spaceBefore')?.[1], rows.get('spaceAfter')?.[1]], [TEXT_FIELD_DEFAULTS.spaceBefore, TEXT_FIELD_DEFAULTS.spaceAfter]);
  assert.equal(rows.size, 27);
});

test('where the IR\'s field defaults and the run table speak of one member they agree: baseline shift 0, and caps NORMAL is FONT_NORMAL_CAPS', () => {
  assert.equal(TEXT_FIELD_DEFAULTS.baselineShift, EXPORT_DEFAULTS.run.baselineShift);
  assert.equal(TEXT_FIELD_DEFAULTS.caps, 'NORMAL');
  assert.equal(EXPORT_DEFAULTS.run.fontCapsOption, 'FONT_NORMAL_CAPS');
});

test('every row is a member p49 wrote and read back through setValue on point and on box text, and none is one that refused', () => {
  const p49 = JSON.parse(readFileSync(path.join(REPO, 'probes', 'results', '26.5-mac', 'p49_attrs.json'), 'utf8')) as Record<string, { attr: string; assign: string; setValue: string }[]>;
  for (const kind of ['text_writes_point', 'text_writes_box']) {
    const writes = p49[kind] as { attr: string; assign: string; setValue: string }[];
    for (const [member] of textDefaultRows()) {
      const tries = writes.filter((w) => w.attr === member);
      assert.ok(tries.length > 0, `${kind}: p49 never wrote ${member}`);
      assert.ok(tries.some((w) => w.assign === 'ok' && w.setValue === 'ok'), `${kind}: ${member} took no write`);
    }
    for (const member of ['superscript', 'subscript', 'allCaps', 'smallCaps']) {
      assert.ok(writes.some((w) => w.attr === member && w.assign !== 'ok'), `${kind}: ${member} refused, so it is no row`);
    }
  }
});

test('the enum of each row is the one the exporter names its value by (AEB.X.ATTRS), so the two read one name', () => {
  const prelude = readFileSync(path.join(REPO, 'runtime', 'src', 'export', '00-prelude.jsx'), 'utf8');
  const text = /AEB\.X\.ATTRS = (\{[\s\S]*?\n\});/.exec(prelude)?.[1] as string;
  const attrs = new Function(`return ${text};`)() as Record<string, [string, unknown, string?][]>;
  const exporter = new Map([...(attrs['text'] ?? []), ...(attrs['run'] ?? [])].map((r) => [r[0], r[2]]));
  for (const [member, , e] of textDefaultRows()) {
    if (exporter.has(member)) assert.equal(e, exporter.get(member), member);
    else assert.equal(e, undefined, `${member} is no member the exporter reads, and names no enum`);
  }
  assert.deepEqual(Object.keys(ENUM_OF).filter((m) => !exporter.has(m)), [], 'ENUM_OF names a member the exporter does not read');
});
