import { corpus } from './test/roundtrip/corpus.ts';
import { mutateEntry } from './test/roundtrip/mutate.ts';
const log: any[] = []; (globalThis as any).__log = log; (globalThis as any).__dry = true;
const tallies = new Map(); const strata = new Map<string, number>();
for (const e of corpus()) mutateEntry(e, tallies, { second: {}, covered: new Set(), strata, stride: e.name === 'live-kitchen' ? 1 : 40 });
const by = new Map<string, { all: number; taken: number }>();
for (const m of log) { const k = `${m.stretch}`; const x = by.get(k) ?? { all: 0, taken: 0 }; x.all++; if (m.taken) x.taken++; by.set(k, x); }
console.log('layer moves by stretch (all, taken):', JSON.stringify([...by]));
const kt = new Map<string, { all: number; taken: number }>();
for (const m of log.filter((m) => m.kind === 'key t')) { const k = `${m.stretch}`; const x = kt.get(k) ?? { all: 0, taken: 0 }; x.all++; if (m.taken) x.taken++; kt.set(k, x); }
console.log('key t by stretch (all, taken):', JSON.stringify([...kt]));
const tot = log.length, taken = log.filter((m) => m.taken).length;
console.log('layer moves', tot, 'taken', taken);
