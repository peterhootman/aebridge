// The exact input of scenarios.test.ts line 133, and the same ancestor with the export untouched.
import { load, go, said, byToken, child, inDoc, show, rows, notHeld, xf } from './h.ts';
const L = (doc: any, id: string): any => doc.comps.flatMap((c: any) => c.layers).find((l: any) => l.id === id);
{
  const e = load('live-kitchen');
  L(e.snapshot.doc, 'fig:90:38').opacity = { k: 100, expression: 'value * 0.5' };
  xf(byToken(e.export, 'aeb:fig:90:38'), 'ADBE Opacity').value = 60;
  const r = go(e);
  show('test 133 exact input', r);
  console.log('  notHeld', JSON.stringify(notHeld(r)));
}
{
  const e = load('live-kitchen');
  L(e.snapshot.doc, 'fig:90:38').opacity = { k: 100, expression: 'value * 0.5' };
  const r = go(e);
  show('same ancestor, export untouched', r);
  console.log('  notHeld', JSON.stringify(notHeld(r)));
}
