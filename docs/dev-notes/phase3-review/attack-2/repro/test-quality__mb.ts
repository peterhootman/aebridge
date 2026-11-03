import { load } from './h.ts';
for (const n of ['live-kitchen', 'edited/live-kitchen']) {
  const e = load(n);
  for (const c of e.export.comps) console.log(n, c.id, c.name, JSON.stringify(c.settings));
  console.log(n, 'projectComps', JSON.stringify(e.export.projectComps));
}
