// The uniform report writer and the banner (ARCHITECTURE.md sections 1 item 4 and 3.4).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ReportItem } from '../ir/index.ts';
import { banner, countLevels, exitCodeFor, mergeReport, readReport, renderReportMd, writeReport } from './report.ts';
import { tempDir } from './test-util.ts';

const v = (code: string, level: ReportItem['level'] = 'info', extra: Partial<ReportItem> = {}): ReportItem => ({ level, code, stage: 'validate', message: `${code} message`, ...extra });

test('writeReport writes report.json as an array of ReportItem and report.md beside it', () => {
  const dir = path.join(tempDir(), 'nested', 'out');
  const items = [v('AABB_UNCHECKED', 'info', { at: '/comps/0/layers/1' }), v('IR_NAN', 'error', { at: '/comps/0/layers/0/opacity/k' })];
  const w = writeReport(dir, 'validate', items);
  assert.equal(w.json, path.join(dir, 'report.json'));
  const text = readFileSync(w.json, 'utf8');
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(JSON.parse(text), items);
  const md = readFileSync(w.md, 'utf8');
  assert.ok(md.startsWith('# aeb report\n'));
  assert.ok(md.includes('| validate | 1 | 0 | 0 | 0 | 0 | 1 |'), md);
  assert.ok(md.includes('## validate'));
  // most severe first inside a stage
  assert.ok(md.indexOf('`IR_NAN`') < md.indexOf('`AABB_UNCHECKED`'));
  assert.ok(md.includes('| error | `IR_NAN` | `/comps/0/layers/0/opacity/k` | IR_NAN message |'));
});

test('a rerun replaces its own stage and keeps the other stages already in report.json', () => {
  const dir = tempDir();
  writeReport(dir, 'validate', [v('A'), v('B')]);
  writeReport(dir, 'fonts', [{ level: 'warn', code: 'FONT_SUBSTITUTED', stage: 'fonts', message: 'Helvetica' }]);
  const after = writeReport(dir, 'validate', [v('C')]);
  assert.deepEqual(
    after.items.map((i) => `${i.stage}:${i.code}`),
    ['fonts:FONT_SUBSTITUTED', 'validate:C'],
  );
  const md = readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.ok(md.includes('## fonts') && md.includes('## validate'));
});

test('library stages a command owns are replaced with it (import owns figma and plan items)', () => {
  const existing: ReportItem[] = [
    { level: 'info', code: 'MCP_DUMP_SPLIT', stage: 'figma', message: 'old' },
    { level: 'info', code: 'GROUP_OPACITY_INLINE', stage: 'plan', message: 'old' },
    { level: 'info', code: 'AABB_UNCHECKED', stage: 'validate', message: 'kept' },
  ];
  const merged = mergeReport(existing, 'import', [{ level: 'info', code: 'HIDDEN_NODE', stage: 'import', message: 'new' }]);
  assert.deepEqual(
    merged.map((i) => i.message),
    ['kept', 'new'],
  );
});

test('an unreadable or foreign report.json is treated as empty, never trusted', () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, 'report.json'), '{ not json');
  assert.deepEqual(readReport(path.join(dir, 'report.json')), []);
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify([{ level: 'info' }, v('OK')]));
  assert.deepEqual(readReport(path.join(dir, 'report.json')).map((i) => i.code), ['OK']);
  assert.deepEqual(readReport(path.join(dir, 'missing.json')), []);
  const w = writeReport(dir, 'validate', []);
  assert.deepEqual(JSON.parse(readFileSync(w.json, 'utf8')), []);
  assert.ok(readFileSync(w.md, 'utf8').includes('No findings'));
});

test('report.md escapes pipes and newlines and shows fallback, evidence and calibration', () => {
  const md = renderReportMd([v('X', 'loss', { message: 'a | b\nc', fallback: 'rasterized', evidence: 'likely', calibration: 'default' })]);
  assert.ok(md.includes('a \\| b c (fallback: rasterized) [evidence: likely] [calibration: default]'), md);
});

test('banner: one line with status, counts, fallbacks, conservative mode, what did not run and the report path', () => {
  assert.equal(banner({ command: 'validate', items: [], report: 'work/report.md' }), 'aeb validate: ok | no findings | report: work/report.md');
  assert.equal(banner({ command: 'validate', items: [v('A'), v('B')] }), 'aeb validate: ok | 2 info');
  const failed = banner({ command: 'validate', items: [v('A', 'error'), v('B', 'warn'), v('C', 'info')] });
  assert.equal(failed, 'aeb validate: failed | 1 error, 1 warn, 1 info');
  const degraded = banner({
    command: 'build ae',
    items: [v('GRADIENT_RASTERIZED', 'loss', { fallback: 'raster plate' }), v('CALIBRATION_DEFAULT', 'warn'), v('TEXT_REFLOW_RISK', 'needs-human')],
    degraded: ['frame compare\n(src/render absent)'],
    report: 'handoff/x-01/report.md',
  });
  assert.equal(degraded.includes('\n'), false);
  assert.ok(degraded.startsWith('aeb build ae: degraded | 1 needs-human, 1 loss, 1 warn'), degraded);
  assert.ok(degraded.includes('conservative mode'));
  assert.ok(degraded.includes('fallback: raster plate'));
  assert.ok(degraded.includes('not run: frame compare (src/render absent)'));
  assert.ok(degraded.endsWith('report: handoff/x-01/report.md'));
  assert.equal(banner({ command: 'diff', items: [], degraded: ['lint'] }), 'aeb diff: degraded | no findings | not run: lint');
});

test('exit status and level counts', () => {
  assert.equal(exitCodeFor([v('A', 'warn'), v('B', 'loss')]), 0);
  assert.equal(exitCodeFor([v('A', 'error')]), 1);
  const c = countLevels([v('A', 'error'), v('B', 'error'), v('C', 'conflict')]);
  assert.equal(c.error, 2);
  assert.equal(c.conflict, 1);
  assert.equal(c.info, 0);
});

test('a foreign REPORT.md (the build bundle\'s handoff report) is never overwritten, in any letter case', () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, 'REPORT.md'), 'Build report for the animator\n');
  const w = writeReport(dir, 'build', [v('X')]);
  assert.equal(path.basename(w.md), 'aeb-report.md');
  assert.equal(path.basename(w.json), 'report.json');
  assert.equal(readFileSync(path.join(dir, 'REPORT.md'), 'utf8'), 'Build report for the animator\n');
  assert.ok(readFileSync(w.md, 'utf8').startsWith('# aeb report'));
  // our own report.md is rewritten in place on the next run
  const other = tempDir();
  writeReport(other, 'validate', [v('A')]);
  assert.equal(path.basename(writeReport(other, 'validate', [v('B')]).md), 'report.md');
});
