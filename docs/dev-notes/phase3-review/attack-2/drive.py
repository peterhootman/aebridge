#!/usr/bin/env python3 -I
# Fresh sabotages on the frozen copy, each on a copy of its own. Stage 1 is every test that reaches the read side; a sabotage that passes it goes on to the whole of
# npm test, then the harness gate and the blind flips at full stride. An edit that does not apply is NOT caught: it is reported apart and run by nobody.
# A sabotage under runtime/ gets its own runtime/ and dist/, rebuilt with build:runtime, so the fake runs the sabotaged exporter. usage: drive.py <workers> [names]
import json, os, re, subprocess, sys, time, glob
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE) + '/frozen'
W = HERE + '/w'; OUT = HERE + '/r'
os.makedirs(W, exist_ok=True); os.makedirs(OUT, exist_ok=True)
ITEMS = [{'name': 'c-none-control', 'file': None, 'old': None, 'new': None}] + json.load(open(HERE + '/sabotages.json'))
FAST = ['test/roundtrip/mutation.test.ts', 'test/roundtrip/scenarios.test.ts', 'test/roundtrip/control.test.ts', 'test/roundtrip/tolerance.test.ts', 'test/roundtrip/ingest.test.ts', 'test/roundtrip/guarded.test.ts', 'test/roundtrip/reads.test.ts']
STAGE1 = ['test/roundtrip/*.test.ts', 'src/cli/ae-ingest.test.ts', 'src/cli/merge.test.ts', 'src/ir/lint.test.ts', 'src/ae/rifx.test.ts', 'test/fake-ae/exporter-attrs.test.ts', 'test/motion/negative-stretch.test.ts', 'src/lottie/project.test.ts', 'test/runtime/keys.test.ts']
COPIED = {'src', 'test'}

def prepare(it):
    work = f"{W}/{it['name']}"
    if os.path.exists(work + '/.ready'):
        return work, None
    while os.path.exists(work):
        work += '-again'
    rt = bool(it['file']) and it['file'].startswith('runtime/')
    os.makedirs(work + '/test', exist_ok=True)
    subprocess.run(['cp', '-c', '-R', REPO + '/src', work + '/src'], check=True)
    for d in os.listdir(REPO + '/test'):
        if d == 'fixtures': os.symlink(REPO + '/test/fixtures', work + '/test/fixtures')
        else: subprocess.run(['cp', '-c', '-R', f'{REPO}/test/{d}', f'{work}/test/{d}'], check=True)
    for x in sorted(os.listdir(REPO)):
        if x in COPIED or x == '.git' or os.path.exists(work + '/' + x): continue
        if rt and x in ('runtime', 'dist', 'scripts'):
            subprocess.run(['cp', '-c', '-R', f'{REPO}/{x}', f'{work}/{x}'], check=True)
        else:
            os.symlink(REPO + '/' + x, work + '/' + x)
    if it['file']:
        p = os.path.join(work, it['file'])
        if os.path.islink(p) or any(os.path.islink(os.path.join(work, *it['file'].split('/')[:i])) for i in range(1, it['file'].count('/') + 1)):
            return work, 'TARGET IS A LINK: refused, so the frozen copy is never edited'
        s = open(p).read()
        n = s.count(it['old'])
        if n != 1:
            return work, f"NOT APPLIED ({n} matches)"
        open(p, 'w').write(s.replace(it['old'], it['new'], 1))
        if rt:
            b = subprocess.run(['node', 'scripts/build-runtime.mjs'], capture_output=True, text=True, cwd=work)
            if b.returncode != 0:
                return work, 'RUNTIME BUILD FAILED: ' + (b.stdout + b.stderr)[-600:].replace('\n', ' / ')
            g = subprocess.run(['node', 'scripts/es3-gate.mjs'], capture_output=True, text=True, cwd=work)
            if g.returncode != 0:
                return work, 'ES3 GATE REFUSED: ' + (g.stdout + g.stderr)[-400:].replace('\n', ' / ')
    open(work + '/.ready', 'w').write('')
    return work, None

def tests(work, files, conc):
    expanded = [g for f in files for g in sorted(glob.glob(os.path.join(work, f), recursive=True))]
    r = subprocess.run(['node', '--experimental-strip-types', '--no-warnings', '--test', f'--test-concurrency={conc}', '--test-reporter=spec'] + expanded, capture_output=True, text=True, cwd=work, timeout=3000)
    fails = sorted({re.sub(r' \([\d.]+m?s\)$', '', l.strip()[2:])[:160] for l in r.stdout.splitlines() if l.startswith('✖')} - {'failing tests:'})
    m = re.search(r'ℹ fail (\d+)', r.stdout)
    if not m:
        fails = ['BROKE: ' + (r.stdout[-1500:] + ' || ' + r.stderr[-1500:]).replace('\n', ' / ')]
    return (int(m.group(1)) if m else -1), fails, r.returncode

def gate(work, script):
    r = subprocess.run(['node', '--experimental-strip-types', '--no-warnings', script], capture_output=True, text=True, cwd=work, timeout=3000)
    return r.returncode, ((r.stdout.strip().splitlines() or [''])[-1])[:300]

def one(it):
    path = f"{OUT}/{it['name']}.json"
    if os.path.exists(path):
        return json.load(open(path))
    t0 = time.time()
    work, bad = prepare(it)
    res = {k: it.get(k) for k in ('name', 'file', 'bug', 'predicted', 'group')}
    if bad:
        res['notRun'] = bad
    else:
        n, fails, code = tests(work, FAST, 3)
        if n == 0 and code == 0:
            n, fails, code = tests(work, STAGE1, 3)
        res['stage1'] = {'fail': n, 'exit': code, 'titles': fails[:15]}
        if n == 0 and code == 0:
            n2, fails2, code2 = tests(work, ['test/**/*.test.ts', 'src/**/*.test.ts'], 3)
            res['npmtest'] = {'fail': n2, 'exit': code2, 'titles': fails2[:15]}
            if n2 == 0 and code2 == 0 and os.environ.get('NOGATES') == '1':
                res['gatesSkipped'] = 'the harness gate and blind flips caught 0 of the first 21 survivors, so they run once on the repaired tree instead'
            elif n2 == 0 and code2 == 0:
                res['harnessGate'] = gate(work, 'test/roundtrip/harness-gate.ts')
                res['blindFull'] = gate(work, 'test/roundtrip/blind-full.ts')
    res['seconds'] = round(time.time() - t0)
    broke = any(res.get(k, {}).get('fail') == -1 for k in ('stage1', 'npmtest'))
    if 'notRun' in res: res['verdict'] = 'NOT RUN'
    elif broke: res['verdict'] = 'BROKE'
    elif res['stage1']['fail'] != 0 or res['stage1']['exit'] != 0: res['verdict'] = 'CAUGHT stage1'
    elif res['npmtest']['fail'] != 0 or res['npmtest']['exit'] != 0: res['verdict'] = 'CAUGHT npm test'
    elif 'gatesSkipped' in res: res['verdict'] = 'SURVIVES tests (gates not run)'
    elif res['harnessGate'][0] != 0: res['verdict'] = 'CAUGHT harness gate'
    elif res['blindFull'][0] != 0: res['verdict'] = 'CAUGHT blind flips'
    else: res['verdict'] = 'SURVIVES'
    json.dump(res, open(path, 'w'), indent=1)
    print(it['name'], res['verdict'], res.get('notRun', ''), res['seconds'], flush=True)
    return res

if __name__ == '__main__':
    workers = int(sys.argv[1]); only = set(sys.argv[2:])
    items = [s for s in ITEMS if not only or s['name'] in only]
    print('items', len(items), flush=True)
    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, items))
    print('done', len(items), flush=True)
