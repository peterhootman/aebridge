#!/usr/bin/env python3 -I
# Writes attack-2/results.md from the driver's per-sabotage result files.
import json, glob, collections, os
R = os.path.dirname(os.path.abspath(__file__))
D = '/Users/peterhootman/Apps_Claude/aebridge/docs/dev-notes/phase3-review/attack-2'
sabs = {s['name']: s for s in json.load(open(R + '/sabotages.json'))}
res = {json.load(open(f))['name']: json.load(open(f)) for f in glob.glob(R + '/r/*.json')}
real = [n for n in sabs]
done = [n for n in real if n in res]
v = collections.Counter(res[n]['verdict'] for n in done)
out = ['# The fresh sabotages and what caught them', '',
       f"{len(real)} sabotages written blind by six attackers (groups A to F, see sabotages.json), each applied to its own copy of the frozen tree by drive.py. "
       f"{len(done)} run so far. Control (no edit): {res.get('c-none-control', {}).get('verdict', 'not run')}.", '',
       'Stages: the read-side test files, then all of npm test, then the harness gate and the full blind flips. After the first 21 survivors the two long gates had caught none, so later runs stop after npm test (verdict "SURVIVES tests (gates not run)"); both gates run once on the repaired tree.', '',
       '| verdict | count |', '|---|---|'] + [f'| {k} | {c} |' for k, c in sorted(v.items())] + ['', '## Survivors, by group', '']
for g in 'ABCDEF':
    names = [n for n in done if sabs[n]['group'] == g and res[n]['verdict'].startswith('SURVIVES')]
    caught = [n for n in done if sabs[n]['group'] == g and res[n]['verdict'].startswith('CAUGHT')]
    skipped = [n for n in done if sabs[n]['group'] == g and res[n]['verdict'] == 'NOT RUN']
    todo = [n for n in real if sabs[n]['group'] == g and n not in res]
    out += [f'### Group {g}: {len(names)} survive, {len(caught)} caught, {len(skipped)} not applied, {len(todo)} not run', '']
    for n in names:
        out.append(f"- **{n}** ({sabs[n]['file']}): {sabs[n]['bug'][:400]}")
    if caught: out += ['', 'Caught: ' + ', '.join(f"{n} ({res[n]['verdict']})" for n in caught)]
    if skipped: out += ['', 'Not applied, since the edit no longer fits the code and so says nothing either way: ' + ', '.join(f"{n} ({res[n]['notRun']})" for n in skipped)]
    if todo: out += ['', 'Not run: ' + ', '.join(todo)]
    out.append('')
open(D + '/results.md', 'w').write('\n'.join(out).replace('\u2014', ', '))
print(dict(v), len(done), 'of', len(real))
