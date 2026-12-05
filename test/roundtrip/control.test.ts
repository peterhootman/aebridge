// The control (P3-6): an untouched export read against its own snapshot reports no human change. It comes before any merge rule is trusted, and a
// bundle's noise that reads as a human edit would be attributed to the animator for ever. test/roundtrip/mutation.test.ts is the other half: a gate that
// reports nothing is only worth something if it reports what moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestExport, readExport } from '../../src/roundtrip/index.ts';
import { validate, validateContract } from '../../src/ir/index.ts';
import { corpus } from './corpus.ts';
import { compareExports, flattenProps } from '../fake-ae/compare.ts';
import type { AeKeyData, ExportDoc } from '../../src/ir/types.ts';
import { recordsOf, seededDoc } from './mutate.ts';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paintsByToken } from '../../src/ae/rifx.ts';
import { buildAe } from '../../src/build/index.ts';
import type { AeirProject, ExportLayer, Layer, PropertyGroup, RawProperty, Snapshot, TextDocument } from '../../src/ir/types.ts';
import type { ReadExportResult } from '../../src/roundtrip/index.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { kitchenDoc } from '../fixtures/ir/build-kitchen.ts';
import { CORPUS_DIR, readEntry } from './corpus.ts';
import { textDefaultRows } from '../../src/ae/text-defaults.ts';
import { ENUMS } from '../fake-ae/model/enums.ts';

const entries = corpus();

/** Where the build sent a roving key, as compareExports names a key's time: `<comp>/<token>/<path> keys[<i>].t`. */
function rovingTimes(expected: ExportDoc): Set<string> {
  const out = new Set<string>();
  for (const c of expected.comps) {
    for (const l of c.layers) {
      for (const [p, { leaf }] of flattenProps(l.props)) {
        (leaf.keys ?? []).forEach((k, i) => {
          if ((k.ae as AeKeyData | undefined)?.roving === true) out.add(`${c.id}/${l.identity.token}/${p} keys[${i}].t`);
        });
      }
    }
  }
  return out;
}

test('the corpus holds the bundles the contract names and fits its 3 MB', () => {
  for (const name of ['motion-example-80', 'reveal-80', 'ui-card-80']) assert.ok(entries.some((e) => e.name === name), name);
  assert.ok(entries.length >= 4);
});

for (const e of entries) {
  test(`control ${e.name}: an untouched export reads no human change, compares something, and keeps the ancestor as it was`, () => {
    const r = readExport(e.snapshot.doc, e.expected, e.export, e.gradients, e.solved !== undefined ? { solved: e.solved } : {});
    assert.deepEqual(r.changes, []);
    assert.deepEqual(r.added, []);
    assert.deepEqual(r.deleted, []);
    assert.deepEqual(r.moved, []);
    assert.deepEqual(r.missingRoots, []);
    assert.deepEqual(r.uncompared.filter((u) => !/Custom value/.test(u.reason)), []);
    assert.ok(r.counts.layers > 0 && r.counts.leaves > 100, JSON.stringify(r.counts));
    const { source: _source, ...meta } = r.doc.meta;
    const { source: _was, ...ancestor } = e.snapshot.doc.meta;
    assert.deepEqual(meta, ancestor);
    assert.deepEqual(r.doc.comps, e.snapshot.doc.comps, 'nothing moved, so no leaf of the ancestor did: handles, authored and baked included');
    assert.deepEqual(validate(r.doc, 'ae'), []);
  });

  test(`control ${e.name}: the second read leaves no row, and the document validates and lints clean`, () => {
    const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) });
    assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'HUMAN_NOT_TYPED'), []);
    const source = r.doc.meta.source;
    assert.equal(source.kind === 'ae' ? source.notHeld : 'not ae', undefined);
  });

  test(`control ${e.name}, provenance: an ancestor with \`unbaked\` on every keyed track reads untouched as no change, keeps every track's authored, baked and unbaked, and says each unbaked track at warn`, () => {
    // no corpus track holds `unbaked` (0 of 11 entries): this is the half of P3-4 that says a leaf that did not move keeps it, which the harness's seeded moves need to stand on
    const ancestor = seededDoc(e.snapshot.doc);
    const tracks = JSON.stringify(ancestor.comps).split('"unbaked"').length - 1;
    assert.ok(tracks > 0, 'the seed reached a track');
    const r = ingestExport(ancestor, e.expected, e.export, e.gradients, { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) });
    assert.deepEqual(r.changes, []);
    assert.deepEqual(r.doc.comps, ancestor.comps, 'nothing moved, so every track keeps what the pipeline said of it');
    assert.equal(r.doc.meta.source.kind === 'ae' ? r.doc.meta.source.notHeld : 'not ae', undefined);
    assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT' || i.code === 'HUMAN_NOT_TYPED'), []);
    assert.equal(r.items.filter((i) => i.code === 'TRACK_UNBAKED' && i.level === 'warn').length, tracks, 'the ingest says each one');
  });

  test(`${e.name}: the export is inside its schema`, () => {
    assert.deepEqual(validateContract('ExportDoc', e.export), []);
  });

  test(`${e.name}: compareExports, the fake's own oracle, reads a real export as a right one, a roving key's time apart (P3-21)`, () => {
    // AE gives a roving key its time (6.5 step 8), so the oracle reports it, as build-ease-matrix pins; that row and no other, each by its own key
    const roving = rovingTimes(e.expected);
    const rows = compareExports(e.export as ExportDoc, e.expected).filter((r) => !roving.has(`${r.at} ${r.why.replace(/:.*/, '')}`));
    assert.deepEqual(rows.slice(0, 5), []);
  });
}

// The control on the fake for values no corpus entry holds (group F of the second attack): a build of each through the real builder, the fake and the real exporter, read untouched.
// The corpus holds caps NORMAL and ALL, justifications 0 to 2, no run whose fill differs past its first channel, no run read on AE 24.3, a handful of blend modes and one fit policy.

/**
 * A build of `ir` on the fake at `appVersion`, its export, and that export read against its own snapshot. `textPanel` is the Character and Paragraph
 * panels of the machine that runs it, and `bundle` sees the bundle before it runs.
 */
function untouched(ir: AeirProject, appVersion = '26.5', o: { textPanel?: Record<string, unknown>; bundle?: (dir: string) => void } = {}): { r: ReadExportResult; layers: ExportLayer[] } {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-control-'));
  try {
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBC0NTR0L000000000000000', aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    o.bundle?.(res.dir);
    const s = new FakeSession({ appVersion, failOnViolation: false, ...(o.textPanel ? { textPanel: o.textPanel } : {}) });
    s.build(res.dir);
    const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(res.dir, file), 'utf8')) as T;
    const x = s.export(res.dir);
    assert.deepEqual(validateContract('ExportDoc', x.export), []);
    const r = ingestExport(read<Snapshot>('snapshot.json').doc, read<ExportDoc>('expected.export.json'), x.export, paintsByToken(x.chunks), { records: recordsOf(x.export) });
    return { r, layers: x.export.comps.flatMap((c) => c.layers) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
const home = (): AeirProject => structuredClone(readEntry(path.join(CORPUS_DIR, 'motion-example-80.json.gz')).snapshot.doc);
const layerOf = (doc: AeirProject, id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const textOf = (doc: AeirProject, id: string): TextDocument => ((layerOf(doc, id) as Extract<Layer, { kind: 'text' }>).doc as { k: TextDocument }).k;
const TEXTS = ['fig:12:12', 'fig:12:31', 'fig:12:32'];
/** No change, and no warn or error the build could have caused on the layers named. */
function clean(r: ReadExportResult, ids: readonly string[], what: string): void {
  assert.deepEqual(r.changes.filter((c) => ids.includes(c.id)).map((c) => `${c.kind} ${c.id}${c.pointer}`), [], what);
  assert.deepEqual(r.items.filter((i) => (i.level === 'warn' || i.level === 'error') && ids.some((id) => (i.at ?? '').startsWith(id))).map((i) => `${i.code} ${i.at}`), [], what);
  assert.deepEqual(r.items.filter((i) => i.level === 'error').map((i) => `${i.code} ${i.at}`), [], what);
}

test('fake control, F-caps-small-swapped: a build of each caps the IR holds reads untouched as no change', () => {
  const ir = home();
  (['NORMAL', 'ALL', 'SMALL'] as const).forEach((caps, i) => (textOf(ir, TEXTS[i] as string).caps = caps));
  clean(untouched(ir).r, TEXTS, 'caps');
});

test('fake control, F-justify-list-one-short: a build of each of the seven justifications reads untouched as no change', () => {
  for (let first = 0; first < 7; first += TEXTS.length) {
    const ir = home();
    TEXTS.forEach((id, i) => (textOf(ir, id).justification = Math.min(6, first + i) as TextDocument['justification']));
    clean(untouched(ir).r, TEXTS, `justifications from ${first}`);
  }
});

test('fake control, F-sameattr-first-element and F-characterrange-gate-24-4: runs whose fill differs past the first channel, and runs read on AE 24.3, read untouched as no change', () => {
  const ir = home();
  const fills: [number, number, number][] = [[1, 0, 0], [1, 1, 0], [1, 0, 1]];
  TEXTS.forEach((id, i) => {
    const k = textOf(ir, id);
    k.text = 'Hello world';
    k.fill = [1, 1, 1];
    k.runs = [{ start: 6, end: 11, fill: fills[i] as [number, number, number] }];
  });
  clean(untouched(ir).r, TEXTS, 'fills');
  const sized = home();
  TEXTS.forEach((id) => {
    const k = textOf(sized, id);
    k.text = 'Hello world';
    k.runs = [{ start: 0, end: 5, size: 33 }];
  });
  for (const v of ['24.3', '24.4']) {
    const { r, layers } = untouched(sized, v);
    clean(r, TEXTS, v);
    const td = layers.filter((l) => TEXTS.includes(l.identity.token.slice(4))).map((l) => (((l.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup).children[0] as RawProperty).value as { runs?: unknown[] }).runs?.length);
    assert.deepEqual(td, [2, 2, 2], `${v}: the runs were read, not skipped`);
  }
});

test('fake control, F-silhouette-spelling-fix: a build of every blend mode the IR knows reads untouched as no change, and no SCHEMA_INVALID', () => {
  const enums = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', 'src', 'ir', 'enums.json'), 'utf8')) as { blendingMode: { ae: string }[] };
  const modes = enums.blendingMode.map((m) => m.ae);
  const ids = home().comps.flatMap((c) => c.layers).filter((l) => l.id.startsWith('fig:') && l.matte === undefined && l.blend !== undefined).map((l) => l.id);
  assert.ok(ids.length >= 8);
  for (let i = 0; i < modes.length; i += ids.length) {
    const ir = home();
    const batch = modes.slice(i, i + ids.length);
    batch.forEach((m, j) => (layerOf(ir, ids[j] as string).blend = m));
    const { r, layers } = untouched(ir);
    clean(r, ids.slice(0, batch.length), batch.join(' '));
    assert.deepEqual(r.items.filter((x) => x.code === 'SCHEMA_INVALID'), []);
    assert.deepEqual(batch.map((m, j) => layers.find((l) => l.identity.token === `aeb:${ids[j] as string}`)?.flags.blend), batch, 'the build wrote each, and the export reads each back');
  }
});

test('fake control, exempt audit boxAutoFitPolicy: a build of each fit policy reads untouched as no change, and the export reads the policy the build wrote', () => {
  const FIT = 'fig:90:22';
  const aeName: Record<string, string> = { NONE: 'NONE', HEIGHT: 'HEIGHT_CURSOR', HEIGHT_PRECISE_BOUNDS: 'HEIGHT_PRECISE_BOUNDS', HEIGHT_BASELINE: 'HEIGHT_BASELINE' };
  for (const [fit, name] of Object.entries(aeName)) {
    const ir = kitchenDoc();
    (textOf(ir, FIT).box as NonNullable<TextDocument['box']>).autoFit = fit as NonNullable<NonNullable<TextDocument['box']>['autoFit']>;
    const { r, layers } = untouched(ir);
    clean(r, [FIT], fit);
    const td = ((layers.find((l) => l.identity.token === `aeb:${FIT}`)?.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup).children[0] as RawProperty).value as { box: { autoFit: string }; ae: { boxAutoFitPolicy: string } };
    assert.deepEqual([td.box.autoFit, td.ae.boxAutoFitPolicy], [fit, name], fit);
  }
});

/** Every row of the build's style table off its default, as the Character and Paragraph panels of an animator's machine can hold it, and members the IR writes anyway. */
function leakedPanel(): Record<string, unknown> {
  const panel: Record<string, unknown> = { tracking: 40, justification: 'RIGHT_JUSTIFY', applyStroke: true, autoLeading: true, fontSize: 50 };
  for (const [member, value, enumName] of textDefaultRows()) {
    if (enumName !== undefined) panel[member] = Object.keys(ENUMS[enumName] as Record<string, number>).find((n) => n !== value);
    else if (typeof value === 'boolean') panel[member] = !value;
    else panel[member] = value === 1 ? 0.9 : member === 'tsume' ? 0.5 : (value as number) + 6;
  }
  return panel;
}
const textIds = (doc: AeirProject): string[] => doc.comps.flatMap((c) => c.layers).filter((l) => l.kind === 'text').map((l) => l.id);
/** The bundle's runtime with AEB.TEXT_DEFAULTS emptied. */
function withoutTable(dir: string): void {
  const file = path.join(dir, 'lib', 'aeb-runtime.jsx');
  const src = readFileSync(file, 'latin1');
  const cut = src.replace(/AEB\.TEXT_DEFAULTS = \[[\s\S]*?\n\];/, 'AEB.TEXT_DEFAULTS = [];');
  assert.notEqual(cut, src, 'the table is in the bundle');
  writeFileSync(file, cut, 'latin1');
}

test('fake control, a leaked panel (the contract\'s addition of 2026-11-03): with every style member off its default in the Character and Paragraph panels, a fresh build reads as one built under none', () => {
  const ir = kitchenDoc();
  const texts = textIds(ir);
  assert.ok(texts.length >= 8, `${texts.length} texts`);
  const leaked = untouched(ir, '26.5', { textPanel: leakedPanel() }).r;
  clean(leaked, texts, 'panel');
  // the kitchen built fresh on the fake reads its layer styles' untyped members (fig:90:30) under no panel too, which the compare leaves to their own tests
  const plain = untouched(kitchenDoc()).r;
  assert.deepEqual(leaked.changes, plain.changes);
  assert.deepEqual(leaked.items, plain.items);
});

test('fake control, a leaked panel without AEB.TEXT_DEFAULTS: the same build reads every member of the table as the human\'s, on every text, so each row is what holds its member', () => {
  const ir = kitchenDoc();
  const { r } = untouched(ir, '26.5', { textPanel: leakedPanel(), bundle: withoutTable });
  const named = new Set(r.changes.flatMap((c) => c.members ?? []));
  assert.deepEqual(textDefaultRows().map(([member]) => member).filter((m) => !named.has(m)), [], 'a row whose member no read names');
  assert.deepEqual(textIds(ir).filter((id) => !r.changes.some((c) => c.id === id)), [], 'a text the panel did not reach');
});
