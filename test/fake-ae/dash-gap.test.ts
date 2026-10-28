// The dash and gap precedence test of ARCHITECTURE 6.9: a dash pattern is written to Dash n and Gap n from an
// explicit (j - 1) % 2, through the objects addProperty returns (setValue without addProperty throws and the
// stroke renders solid, measured p12), and read back per child. google's loop tested `j-1 % 2 == 0`, which
// parses as j - (1 % 2) and mis-assigns every dash and gap; the readback catches it.
// The routines below stand in for runtime/50-shape until the runtime lands; then this test should drive the
// runtime's own dash routine on the same patterns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snippet } from './test-helpers.ts';

const SETUP = `
var comp = app.project.items.addComp('C', 400, 240, 1, 1, 30);
var c = comp.layers.addShape().property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group');
var p = c.addProperty('ADBE Vector Shape - Group');
var s = new Shape(); s.vertices = [[-180, 0], [180, 0]]; s.closed = false; p.property('ADBE Vector Shape').setValue(s);
var st = c.addProperty('ADBE Vector Graphic - Stroke');
var d = st.property('ADBE Vector Stroke Dashes');
function readback() {
  var out = {};
  for (var i = 1; i <= d.numProperties; i++) { out[d.property(i).name] = d.property(i).value; }
  return out;
}
`;

// runtime/50-shape: Dash n for odd j, Gap n for even j, n = ceil(j / 2); offset last
const CORRECT = `
function writeDashes(group, pattern, offset) {
  var objs = [], j;
  for (j = 1; j <= pattern.length; j++) {
    objs.push(group.addProperty(((j - 1) % 2 === 0 ? 'ADBE Vector Stroke Dash ' : 'ADBE Vector Stroke Gap ') + Math.ceil(j / 2)));
  }
  var off = group.addProperty('ADBE Vector Stroke Offset');
  for (j = 0; j < objs.length; j++) { objs[j].setValue(pattern[j]); }
  off.setValue(offset);
}
`;

// google's loop: `j-1 % 2 == 0` is j - (1 % 2) == 0, true only for j = 1
const BUGGY = `
function writeDashes(group, pattern, offset) {
  var j, k = 1;
  for (j = 1; j <= pattern.length; j++) {
    var name = (j-1 % 2 == 0) ? 'ADBE Vector Stroke Dash ' + k : 'ADBE Vector Stroke Gap ' + k;
    if (j % 2 === 0) { k++; }
    group.addProperty(name).setValue(pattern[j - 1]);
  }
  group.addProperty('ADBE Vector Stroke Offset').setValue(offset);
}
`;

test('four-entry pattern [8, 4, 2, 4]: Dash 1, Gap 1, Dash 2, Gap 2 read back per child, count stays 7', () => {
  const { value, fake } = snippet(`${SETUP}${CORRECT} writeDashes(d, [8, 4, 2, 4], 3); [readback(), d.numProperties]`);
  assert.deepEqual(value, [{ Dash: 8, Gap: 4, 'Dash 2': 2, 'Gap 2': 4, 'Dash 3': 10, 'Gap 3': 10, Offset: 3 }, 7]);
  assert.deepEqual(fake.log.violations, []);
});

test('three-entry pattern [6, 3, 1]: an odd count ends on a Dash with no Gap after it (Dash 2 here)', () => {
  const { value } = snippet(`${SETUP}${CORRECT} writeDashes(d, [6, 3, 1], 0); readback()`);
  assert.deepEqual(value, { Dash: 6, Gap: 3, 'Dash 2': 1, 'Gap 2': 10, 'Dash 3': 10, 'Gap 3': 10, Offset: 0 });
});

test('five-entry pattern reaches Dash 3 without a Gap 3', () => {
  const { value } = snippet(`${SETUP}${CORRECT} writeDashes(d, [5, 4, 3, 2, 1], 0); readback()`);
  assert.deepEqual(value, { Dash: 5, Gap: 4, 'Dash 2': 3, 'Gap 2': 2, 'Dash 3': 1, 'Gap 3': 10, Offset: 0 });
});

test('the precedence bug mis-assigns the pattern and the per-child readback shows it', () => {
  const { value } = snippet(`${SETUP}${BUGGY} writeDashes(d, [8, 4, 2, 4], 3); readback()`);
  assert.notDeepEqual(value, { Dash: 8, Gap: 4, 'Dash 2': 2, 'Gap 2': 4, 'Dash 3': 10, 'Gap 3': 10, Offset: 3 });
  assert.deepEqual(value, { Dash: 8, Gap: 4, 'Dash 2': 10, 'Gap 2': 4, 'Dash 3': 10, 'Gap 3': 10, Offset: 3 });
});

test('without addProperty every dash write throws and the values stay at the defaults (the solid stroke of p12)', () => {
  const { value } = snippet(`${SETUP}
    var errs = 0;
    var names = ['ADBE Vector Stroke Dash 1', 'ADBE Vector Stroke Gap 1', 'ADBE Vector Stroke Offset'];
    for (var i = 0; i < names.length; i++) { try { d.property(names[i]).setValue(5); } catch (e) { errs++; } }
    [errs, readback()]`);
  assert.deepEqual(value, [3, { Dash: 10, Gap: 10, 'Dash 2': 10, 'Gap 2': 10, 'Dash 3': 10, 'Gap 3': 10, Offset: 0 }]);
});
