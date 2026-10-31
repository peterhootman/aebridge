import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aboveVersion, arity, arityOfType, childrenOf, compareVersions, lookup, MATCHNAMES, minVersion, rows, type ValueType } from './matchnames.ts';

const ROOT = new URL('../../', import.meta.url);

test('every row is well formed and every parent is a row', () => {
  const seen = new Set<string>();
  for (const r of rows()) {
    assert.ok(!seen.has(r.mn), `duplicate ${r.mn}`);
    seen.add(r.mn);
    assert.ok(['group', 'property'].includes(r.kind), r.mn);
    for (const p of r.parent) assert.ok(lookup(p), `${r.mn} parent ${p}`);
    if (r.kind === 'property') assert.ok(r.type, `${r.mn} needs a type`);
    else assert.equal(r.type, null, `${r.mn} is a group`);
    assert.match(r.minVersion, /^\d+\.\d+$/, r.mn);
    assert.ok(['measured', 'verified', 'likely', 'unverified'].includes(r.evidence), r.mn);
    assert.ok(r.source.length > 0, r.mn);
    if (r.ir !== null) assert.match(r.ir, /^\//, `${r.mn} ir`);
    if (r.calibration) assert.ok(['importer', 'emitter'].includes(r.calibration.appliedBy), r.mn);
  }
});

test('arity follows the value type as 6.5 step 5 measured it', () => {
  const expect: Record<ValueType, number> = {
    OneD: 1, TwoD: 2, TwoDSpatial: 1, ThreeD: 3, ThreeDSpatial: 1, Color: 1, Shape: 1, TextDocument: 0, LayerIndex: 0, MaskIndex: 0, Custom: 0, NoValue: 0,
  };
  for (const [t, a] of Object.entries(expect)) assert.equal(arityOfType(t as ValueType), a, t);
  for (const r of rows()) {
    if (r.kind === 'group') assert.equal(r.arity, 0, r.mn);
    else assert.equal(r.arity, expect[r.type as ValueType], r.mn);
  }
  // the measured anchors (p04): Position on a 2D layer is ThreeD_SPATIAL with one ease, Scale three, Opacity one,
  // Color one, Shape one, Text Document none
  assert.equal(arity('ADBE Position'), 1);
  assert.equal(lookup('ADBE Position')?.type, 'ThreeDSpatial');
  assert.equal(arity('ADBE Scale'), 3);
  assert.equal(arity('ADBE Opacity'), 1);
  assert.equal(arity('ADBE Vector Fill Color'), 1);
  assert.equal(arity('ADBE Vector Shape'), 1);
  assert.equal(arity('ADBE Mask Shape'), 1);
  assert.equal(arity('ADBE Text Document'), 0);
  assert.equal(lookup('ADBE Text Document')?.holdOnly, true);
  // TwoD rows (likely until P12 runs them)
  assert.equal(arity('ADBE Vector Rect Size'), 2);
  assert.equal(arity('ADBE Mask Feather'), 2);
  assert.equal(arity('ADBE Text Line Spacing'), 2);
  assert.equal(arity('ADBE Vector Rect Position'), 1);
  assert.equal(lookup('ADBE Vector Rect Position')?.type, 'TwoDSpatial');
  assert.equal(arity('ADBE Text Scale 3D'), 3);
  assert.equal(arity('ADBE Vector Grad Colors'), 0);
  assert.equal(arity('ADBE Set Matte3-0001'), 0);
});

test('lookup returns the measured facts from the probe tables', () => {
  const op = lookup('ADBE Drop Shadow-0002');
  assert.ok(op);
  assert.deepEqual(op.range, [0, 255]);
  assert.equal(op.default, 127.5);
  assert.equal(op.evidence, 'measured');
  assert.equal(op.calibration?.key, 'effects.dropShadowOpacityScale');
  assert.equal(op.ir, '/effects/{i}/opacity');
  assert.equal(lookup('ADBE Fill-0005')?.range?.[1], 1);
  assert.equal(lookup('ADBE Vector Shape Direction')?.range?.[1], 3);
  assert.equal(lookup('ADBE Vector Blend Mode')?.range?.[1], 29);
  assert.equal(lookup('ADBE Vector Grad Colors')?.type, 'NoValue');
  assert.equal(lookup('ADBE Vector Grad Scale')?.type, 'TwoD');
  assert.equal(lookup('ADBE Tile-0004')?.name, 'Output Width');
  assert.equal(lookup('ADBE Set Matte3-0001')?.type, 'LayerIndex');
  assert.equal(lookup('ADBE Fill-0001')?.type, 'MaskIndex');
  assert.equal(lookup('ADBE Text Track Type')?.default, 1, 'AE\'s name, read by p17');
  assert.equal(lookup('ADBE Text Tracking Type'), undefined, 'p06 tried this name and AE does not have it');
  assert.equal(lookup('ADBE Text Expressible Amount')?.type, 'ThreeD');
  assert.equal(lookup('nope'), undefined);
});

test('childrenOf follows the parent lists in AE order, shared matchNames included', () => {
  const stroke = childrenOf('ADBE Vector Graphic - Stroke').map((r) => r.mn);
  assert.deepEqual(stroke, [
    'ADBE Vector Blend Mode', 'ADBE Vector Composite Order', 'ADBE Vector Stroke Color', 'ADBE Vector Stroke Opacity', 'ADBE Vector Stroke Width',
    'ADBE Vector Stroke Line Cap', 'ADBE Vector Stroke Line Join', 'ADBE Vector Stroke Miter Limit', 'ADBE Vector Stroke Dashes', 'ADBE Vector Stroke Taper', 'ADBE Vector Stroke Wave',
  ]);
  const dashes = childrenOf('ADBE Vector Stroke Dashes').map((r) => r.mn);
  assert.deepEqual(dashes, ['ADBE Vector Stroke Dash 1', 'ADBE Vector Stroke Gap 1', 'ADBE Vector Stroke Dash 2', 'ADBE Vector Stroke Gap 2', 'ADBE Vector Stroke Dash 3', 'ADBE Vector Stroke Gap 3', 'ADBE Vector Stroke Offset']);
  const gfill = childrenOf('ADBE Vector Graphic - G-Fill').map((r) => r.mn);
  assert.ok(gfill.includes('ADBE Vector Grad Scale') && gfill.includes('ADBE Vector Grad Rotation'), 'Scale and Rotation measured on 26.5');
  assert.equal(childrenOf('ADBE Drop Shadow').length, 7, 'six params plus Compositing Options');
  assert.deepEqual(childrenOf('ADBE Layer Styles').map((r) => r.mn).slice(0, 3), ['ADBE Blend Options Group', 'dropShadow/enabled', 'innerShadow/enabled']);
  assert.equal(childrenOf('ADBE Layer Styles').length, 11);
  assert.deepEqual(childrenOf('ADBE Text Animator').map((r) => r.mn), ['ADBE Text Selectors', 'ADBE Text Animator Properties']);
  assert.equal(childrenOf('ADBE Text Animator Properties').length, 26);
  assert.deepEqual(childrenOf('ADBE Opacity'), []);
  assert.throws(() => childrenOf('ADBE Nope'), /no row/);
  // the indexed groups the runtime re-fetches by propertyIndex
  for (const mn of ['ADBE Root Vectors Group', 'ADBE Vectors Group', 'ADBE Mask Parade', 'ADBE Effect Parade', 'ADBE Text Animators', 'ADBE Text Selectors']) {
    assert.equal(lookup(mn)?.indexed, true, mn);
  }
  assert.equal(lookup('ADBE Vector Stroke Dashes')?.indexed, false);
});

test('minVersion carries the known floors and aboveVersion flags the newer rows', () => {
  assert.equal(minVersion('ADBE Gaussian Blur 2'), '13.8');
  assert.equal(minVersion('ADBE Vector Stroke Taper'), '17.1');
  assert.equal(minVersion('ADBE Vector Taper Wave Amount'), '17.1');
  assert.equal(minVersion('ADBE Position_0'), '10.0');
  assert.equal(minVersion('ADBE Vector Grad Scale'), '26.5');
  assert.throws(() => minVersion('ADBE Nope'), /no row/);
  assert.equal(compareVersions('24.0', '13.8') > 0, true);
  assert.equal(compareVersions('24.6', '24.10') < 0, true);
  const above24 = aboveVersion('24.0').map((r) => r.mn).sort();
  assert.deepEqual(above24, ['ADBE Vector Grad Rotation', 'ADBE Vector Grad Scale']);
  assert.deepEqual(aboveVersion('26.5'), []);
  // nothing the bridge emits (ir set) sits above the oldest build target
  for (const r of aboveVersion('24.0')) assert.equal(r.ir, null, r.mn);
});

test('every measured row cites a probe table and every typed effect of 10.15 is present', () => {
  const measured = rows().filter((r) => r.evidence === 'measured');
  assert.ok(measured.length > 300, `measured rows: ${measured.length}`);
  for (const r of measured) assert.match(r.source, /probes\/ae-26\.5-macos\/(results\/matchname-tables\.md|REPORT\.md)/, r.mn);
  for (const mn of ['ADBE Drop Shadow', 'ADBE Gaussian Blur 2', 'ADBE Fill', 'ADBE Set Matte3', 'ADBE Tint', 'ADBE Ramp', 'ADBE 4ColorGradient', 'ADBE Tile']) {
    const r = lookup(mn);
    assert.ok(r && r.kind === 'group' && r.parent.includes('ADBE Effect Parade'), mn);
  }
  for (const mn of ['dropShadow/enabled', 'innerShadow/enabled', 'outerGlow/enabled', 'innerGlow/enabled', 'bevelEmboss/enabled', 'chromeFX/enabled', 'solidFill/enabled', 'gradientFill/enabled', 'patternFill/enabled', 'frameFX/enabled']) {
    assert.equal(lookup(mn)?.parent[0], 'ADBE Layer Styles', mn);
  }
  // the names the spec says do not exist on 26.5 are absent
  for (const mn of ['ADBE Set Matte', 'ADBE Motion Tile']) assert.equal(lookup(mn), undefined, mn);
});

test('the table matches the committed probe inventory row for row', () => {
  const p06 = JSON.parse(readFileSync(new URL('probes/ae-26.5-macos/results/p06_matchnames.json', ROOT), 'utf8')) as Record<string, unknown>;
  let checked = 0;
  for (const [key, value] of Object.entries(p06)) {
    if (!key.startsWith('T_')) continue;
    const list = Array.isArray(value) ? value : (value as { children: unknown[] }).children;
    const walk = (entries: unknown[]): void => {
      for (const e of entries as { mn: string; t?: string; grp?: string; kids?: unknown[]; v?: unknown }[]) {
        if (e.mn === 'ADBE Text Tracking Type') continue; // p06 asked for a name AE does not have; AE's is ADBE Text Track Type (p16 f, p17)
        const row = lookup(e.mn);
        assert.ok(row, `probe row ${e.mn} (${key}) missing from matchnames.json`);
        if (e.grp) {
          assert.equal(row.kind, 'group', e.mn);
          walk(e.kids ?? []);
        } else if (e.t) {
          assert.equal(row.kind, 'property', e.mn);
          if (e.v !== 'custom' && e.v !== 'n/a') assert.deepEqual(row.default, e.v, `${e.mn} default`);
        }
        checked++;
      }
    };
    walk(list);
  }
  assert.ok(checked > 250, `checked ${checked}`);
  assert.equal(MATCHNAMES.version, 1);
});

test('the file holds no em dash and the ir column follows the documented templates', () => {
  const text = readFileSync(new URL('src/ae/matchnames.json', ROOT), 'utf8');
  assert.equal(text.includes(String.fromCharCode(0x2014)), false);
  const ok = /^\/(transform\/\w+(\/[xy])?|opacity|timeRemap|markers|doc|masks\/\{i\}\/\w+|contents\/\{i\}\/items\/\{j\}\/(\w+|transform\/\w+|dashes\/\d\/(dash|gap))|effects\/\{i\}\/\w+|styles\/\w+\/\w+|animators\/\{i\}\/(props\/\w+|selectors\/\{j\}(@index)?\/\w+))$/;
  for (const r of rows()) if (r.ir) assert.match(r.ir, ok, r.mn);
});
