import { load, go, said, byToken, textOf, notHeld, rows } from './h.ts';
const base = load('live-kitchen');
for (const t of ['aeb:fig:90:20', 'aeb:fig:90:21', 'aeb:fig:90:22']) {
  const v = textOf(byToken(base.export, t)).value;
  console.log(t, 'justification', v.justification, v.ae.justification, 'box', JSON.stringify(v.box), 'solved', base.solved?.[t.slice(4)]);
}
// the exact input of scenarios.test.ts line 32
const e = load('live-kitchen');
textOf(byToken(e.export, 'aeb:fig:90:21')).value.justification = 1;
const r = go(e);
console.log('said', said(r));
console.log('notHeld', JSON.stringify(notHeld(r)));
console.log('rows', rows(r));
