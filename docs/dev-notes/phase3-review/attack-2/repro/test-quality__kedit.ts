// The edited kitchen, as real AE made it: every change, row, addition and deletion the ingest gives, to hold against kitchenEdit's steps.
import { load, go, said, notHeld } from './h.ts';
const e = load('edited/live-kitchen');
const r = go(e);
console.log('changes', said(r).length);
for (const c of said(r)) console.log('  ', c);
console.log('added', JSON.stringify(r.added.map((a: any) => [a.id, a.copyOf ?? null])));
console.log('deleted', JSON.stringify(r.deleted));
console.log('moved', JSON.stringify(r.moved));
console.log('uncompared', JSON.stringify(r.uncompared));
for (const i of r.items.filter((i: any) => i.level !== 'info')) console.log('  item', i.level, i.code, i.at, String(i.message).slice(0, 110));
console.log('notHeld', JSON.stringify(notHeld(r)));
