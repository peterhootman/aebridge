import { load, go, said, byToken, child, textOf, inDoc, show, rows } from './h.ts';

// T1 variants: justification on the other box layers, and other doc edits on box centre
for (const t of ['aeb:fig:90:20', 'aeb:fig:90:21', 'aeb:fig:90:22']) {
  for (const j of [1, 2, 3]) {
    const e = load('live-kitchen');
    const d = textOf(byToken(e.export, t));
    d.value.justification = j;
    const r = go(e);
    show(`T1 ${t} justification=${j} (was ${load('live-kitchen') && ''})`, r);
  }
}
{
  const e = load('live-kitchen');
  const d = textOf(byToken(e.export, 'aeb:fig:90:21'));
  console.log('box centre doc keys', Object.keys(d.value), 'ae keys', Object.keys(d.value.ae ?? {}));
  console.log('box centre doc', JSON.stringify(d.value).slice(0, 600));
}
for (const [field, val] of [['fontSize', 40], ['text', 'Changed words here'], ['tracking', 50]] as const) {
  for (const t of ['aeb:fig:90:20', 'aeb:fig:90:21', 'aeb:fig:90:22']) {
    const e = load('live-kitchen');
    const d = textOf(byToken(e.export, t));
    (d.value as any)[field] = val;
    show(`T1b ${t} ${field}=${val}`, go(e));
  }
}
