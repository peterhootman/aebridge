// The ground truth of who is who (P3-43): seeded runs of random edits on the fake, each read against what the script knows it did, which is no copy of the code under test. A
// wrong answer with a row is a guess that says so, and one with no row fails the test. A layer the home comp can no longer reach reads deleted (P3-34), wherever it stands, and a
// copy pasted and its original deleted is a cut and paste, the same layer on a new id (p52). A layer of a comp on record that the walk cannot reach, since a human cleared its comment and
// marker and no walked comp shows it, is on no holder, and a row is no excuse there (COMP_NOT_WALKED). One build and one saved project serve every seed: a reopen is what makes this quick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { validate, type ExportDoc, type IdMap, type Snapshot } from '../../src/ir/index.ts';
import { readExport } from '../../src/roundtrip/index.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { exampleIr } from './helpers.ts';
import { recordsOf } from './mutate.ts';

const RUNS = 200;
const SAVED = '/fake-ae-session/pristine.aep';
const HELP = `
  function byId(n) { var i, j, c; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (c instanceof CompItem) { for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).id === n) { return c.layer(j); } } } } throw new Error('no layer ' + n); }
  function compId(n) { var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).id === n) { return app.project.item(i); } } throw new Error('no comp ' + n); }
  function state() { var o = [], i, j, c, ls, sh; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (c instanceof CompItem) { ls = []; sh = []; for (j = 1; j <= c.numLayers; j++) { ls.push(c.layer(j).id); if (c.layer(j).source instanceof CompItem) { sh.push(c.layer(j).source.id); } } o.push(c.id + ':' + ls.join(',') + ':' + sh.join(',')); } } return o.join('|'); }
  function kick(l) { var p = l.property('ADBE Transform Group').property('ADBE Position'); if (p.numKeys > 0) { var v = p.keyValue(1); p.setValueAtKey(1, [v[0] + 40, v[1], v[2]]); } else { var w = p.value; p.setValue([w[0] + 40, w[1], w[2]]); } }
`;

interface State {
  layers: Map<number, number[]>; // comp id: its layer ids, top down
  shows: Map<number, number[]>; // comp id: the comps its layers show
}

function parse(s: string): State {
  const out: State = { layers: new Map(), shows: new Map() };
  for (const row of s.split('|')) {
    const [c, l, sh] = row.split(':');
    out.layers.set(Number(c), (l ?? '').split(',').filter(Boolean).map(Number));
    out.shows.set(Number(c), (sh ?? '').split(',').filter(Boolean).map(Number));
  }
  return out;
}

const compOf = (st: State, id: number): number | undefined => [...st.layers].find(([, ls]) => ls.includes(id))?.[0];

function reach(st: State, from: number): Set<number> {
  const seen = new Set<number>();
  const stack = [from];
  while (stack.length) {
    const c = stack.pop() as number;
    if (seen.has(c)) continue;
    seen.add(c);
    stack.push(...(st.shows.get(c) ?? []));
  }
  return seen;
}

const rng = (seed: number) => (): number => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

interface Base {
  dir: string;
  session: FakeSession;
  snapshot: Snapshot;
  expected: ExportDoc;
  records: IdMap;
  saved: unknown;
}

interface Tally {
  right: number;
  guessed: number; // wrong, with a row
  wrong: string[];
}

function runSeed(base: Base, seed: number, tally: Tally): void {
  const fake = base.session.fake as unknown as { savedProjects: Map<string, unknown> };
  fake.savedProjects.set(SAVED, base.saved);
  const r = rng(seed * 7919);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  base.session.edit(`app.open(new File(${JSON.stringify(SAVED)}));`, 'open');
  const edit = (s: string): State => parse(base.session.edit(`${HELP} ${s}; state();`, 'op') as string);
  let st = edit('');
  const truth = new Map<string, number | 'deleted'>(Object.entries(base.records.layers));
  const pasted = new Map<string, Set<number>>(); // what a paste or copyToComp made of a token: the same layer once the original goes
  const home = new Map(base.expected.comps.flatMap((c) => c.layers.map((l) => [l.identity.token.slice(4), base.records.comps[c.id] as number] as const)));
  // the comps the exporter walks from: a build's comps hold its marker and root token, a copy of a comp or a precompose's comp copies both, and a comp typed over and cleared of its marker holds neither
  const rooted = new Set<number>(Object.values(base.records.comps));
  const log: string[] = [];
  const newIn = (before: State, after: State): number[] => [...after.layers.values()].flat().filter((x) => ![...before.layers.values()].flat().includes(x));
  const steps = 1 + Math.floor(r() * 5);
  for (let k = 0; k < steps; k++) {
    const live = [...truth].filter(([, v]) => v !== 'deleted') as [string, number][];
    if (live.length === 0) break;
    const [tok, id] = pick(live);
    const op = pick(['dup', 'dup', 'rm', 'rename', 'noteover', 'noteafter', 'noteabove', 'pre', 'pre', 'pre2', 'compdup', 'copyto', 'paste', 'cut', 'kick', 'rmcopy', 'rmleft', 'unmark', 'unmark']);
    const here = compOf(st, id) as number;
    const originals = new Set(live.map(([, v]) => v));
    const spare = [...st.layers.values()].flat().filter((x) => !originals.has(x));
    log.push(`${op} ${tok.slice(0, 12)}`);
    try {
      switch (op) {
        case 'dup': st = edit(`byId(${id}).duplicate()`); break;
        case 'rm': st = edit(`byId(${id}).remove()`); truth.set(tok, 'deleted'); break;
        case 'rename': st = edit(`byId(${id}).name = 'R${k}'`); break;
        case 'noteover': st = edit(`byId(${id}).comment = 'a note ${k}'`); break;
        case 'noteafter': st = edit(`var l = byId(${id}); l.comment = l.comment + ' bigger'`); break;
        case 'noteabove': st = edit(`var l = byId(${id}); l.comment = 'see aeb:${pick(live)[0]}\\r' + l.comment`); break;
        case 'kick': st = edit(`kick(byId(${id}))`); break;
        case 'compdup': {
          const after = edit(`compId(${here}).duplicate()`);
          const fresh = [...after.layers.keys()].find((x) => !st.layers.has(x)) as number;
          if (rooted.has(here)) rooted.add(fresh);
          st = after;
          break;
        }
        case 'unmark': {
          if (!rooted.has(here) || rooted.size < 2) break;
          st = edit(`var c = compId(${here}); c.comment = 'typed ${k}'; while (c.markerProperty.numKeys > 0) { c.markerProperty.removeKey(1); }`);
          rooted.delete(here);
          break;
        }
        case 'copyto':
        case 'paste': {
          const to = pick([...st.layers.keys()]);
          if (to === here) break;
          const after = op === 'copyto' ? edit(`byId(${id}).copyToComp(compId(${to}))`) : edit(`var l = byId(${id}); l.containingComp.openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(19); compId(${to}).openInViewer(); app.executeCommand(20)`);
          pasted.set(tok, new Set([...(pasted.get(tok) ?? []), ...newIn(st, after)]));
          st = after;
          break;
        }
        case 'cut': {
          const to = pick([here, here, ...st.layers.keys()]);
          const after = edit(`var l = byId(${id}); l.containingComp.openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(18); compId(${to}).openInViewer(); app.executeCommand(20)`);
          truth.set(tok, newIn(st, after)[0] as number);
          st = after;
          break;
        }
        case 'rmcopy': if (spare.length > 0) st = edit(`byId(${pick(spare)}).remove()`); break;
        case 'rmleft': if (spare.length > 0) st = edit(`byId(${spare[spare.length - 1] as number}).remove()`); break;
        case 'pre':
        case 'pre2': {
          const list = st.layers.get(here) as number[];
          const sel = op === 'pre2' ? [...new Set([id, pick(list)])] : [id];
          const idx = sel.map((x) => list.indexOf(x) + 1).sort((a, b) => a - b);
          const after = edit(`compId(${here}).layers.precompose([${idx.join(',')}], 'G${k}', true)`);
          const fresh = [...after.layers.keys()].find((x) => !st.layers.has(x)) as number;
          if (rooted.has(here)) rooted.add(fresh);
          const inner = after.layers.get(fresh) as number[];
          idx.forEach((n, i) => {
            const old = list[n - 1] as number;
            for (const [t, v] of truth) if (v === old) truth.set(t, inner[i] as number);
          });
          st = after;
          break;
        }
      }
    } catch {
      // a locked layer refuses a comment and a name (p46), which is the edit not made
      st = edit('');
    }
  }
  const e = base.session.export(base.dir, { file: true }).export;
  const res = readExport(base.snapshot.doc, base.expected, e, {}, { records: base.records });
  const low = new Set(res.items.filter((i) => i.code === 'IDENTITY_LOW_CONFIDENCE').map((i) => i.at));
  assert.deepEqual(res.items.filter((i) => i.code === 'IDENTITY_IDS_RENUMBERED'), [], `seed ${seed}`);
  const addresses = Object.values(res.identity.ids.layers);
  assert.equal(new Set(addresses).size, addresses.length, `seed ${seed}: two ids on one Layer.id`);
  assert.deepEqual(validate(res.doc, 'ae'), [], `seed ${seed} [${log.join(', ')}]`);
  const walked = new Set([...rooted].filter((c) => st.layers.has(c)).flatMap((c) => [...reach(st, c)]));
  for (const [tok, did] of truth) {
    // a layer whose home comp stands and was not walked is not compared, whoever holds its token: no guess, with a row or without (P3-34)
    const homeComp = home.get(tok) as number;
    if (st.layers.has(homeComp) && !walked.has(homeComp)) {
      if (res.identity.ids.layers[tok] === undefined) tally.right++;
      else tally.wrong.push(`seed ${seed} ${tok} [${log.join(', ')}] its comp was not walked, and it reads on ${res.identity.ids.layers[tok]}`);
      continue;
    }
    const at = did === 'deleted' ? undefined : compOf(st, did);
    const gone = did === 'deleted' || at === undefined || !reach(st, home.get(tok) as number).has(at);
    const got = res.identity.ids.layers[tok];
    const ok = gone ? got === undefined || pasted.get(tok)?.has(got) === true : got === did;
    if (ok) tally.right++;
    else if (low.has(tok)) tally.guessed++;
    else tally.wrong.push(`seed ${seed} ${tok} [${log.join(', ')}] want ${gone ? 'deleted' : String(did)} got ${String(got)}`);
  }
  // the same export with no record: nothing is called deleted, and the document holds
  const blind = readExport(base.snapshot.doc, base.expected, e, {}, {});
  assert.deepEqual([blind.deleted, validate(blind.doc, 'ae')], [[], []], `seed ${seed} with no record`);
}

test(`who is who holds on ${RUNS} seeded runs of 1 to 5 random edits: a wrong answer has a row`, () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-fuzz-'));
  try {
    const res = buildAe(exampleIr(), { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JB1DENT1TY000000000000AA', aeTarget: '26.5', exportChannel: 'file' });
    const session = new FakeSession({ appVersion: '26.5', writePref: true });
    session.build(res.dir);
    const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(res.dir, file), 'utf8')) as T;
    const records = recordsOf(session.export(res.dir, { file: true }).export);
    const fake = session.fake as unknown as { savedProjects: Map<string, unknown>; _vfs: { mkdir(p: string): void } };
    fake._vfs.mkdir('/fake-ae-session');
    session.edit(`app.project.save(new File(${JSON.stringify(SAVED)}));`, 'save');
    const base: Base = { dir: res.dir, session, snapshot: read<Snapshot>('snapshot.json'), expected: read<ExportDoc>('expected.export.json'), records, saved: fake.savedProjects.get(SAVED) };
    const tally: Tally = { right: 0, guessed: 0, wrong: [] };
    for (let seed = 1; seed <= RUNS; seed++) runSeed(base, seed, tally);
    assert.deepEqual(tally.wrong, [], `${tally.right} right, ${tally.guessed} guessed with a row`);
    assert.ok(tally.right > 4000, `${tally.right} right`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
