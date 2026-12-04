"""Runs modules of CPython's test suite (vendor/cpython/Lib/test) in parallel, resuming after crashes and timeouts.

    bun bd python test/js/bun/python/cpython/run.py [options] MODULE|@core|@lib|@asyncio|@capi|@concurrent_futures|@more...

-n  only failures that known-failures.txt does not list     -u  rewrite known-failures.txt from all results so far
-v, -vv  show failures     -k PATTERN  select tests     -t SECONDS  per test     -j base|dfg|ftl|static|stress  force a tier
"""
import glob, tempfile, sys, os, subprocess, re, time, collections, shutil, signal
from concurrent.futures import ThreadPoolExecutor
a = sys.argv[1:]; exe = sys.executable; update = False; pat = ''; limit = 30; verbose = 0; mods = []; known = None
T = os.path.dirname(os.path.abspath(__file__)) + '/'
TIERS = dict(base='useConcurrentJIT=0 thresholdForJITAfterWarmUp=1 thresholdForJITSoon=1 useDFGJIT=0', dfg='forceEagerCompilation=1 useFTLJIT=0 validateGraph=1',
             ftl='forceEagerCompilation=1 validateGraph=1', static='useJIT=0 compilePythonStatically=1', stress='useJIT=0 stressPythonLifetimes=1')
while a:
    x = a.pop(0)
    if x == '-u': update = True
    elif x == '-v': verbose = 14
    elif x == '-n': known = set(open(T + 'known-failures.txt').read().split()); verbose = 14
    elif x == '-j': os.environ.update({'BUN_JSC_' + k: v for k, v in (o.split('=') for o in TIERS[a.pop(0)].split())})
    elif x == '-vv': verbose = 60
    elif x == '-k': pat = a.pop(0)
    elif x == '-t': limit = int(a.pop(0))
    elif x[0] == '@': mods += open(T + x[1:] + '.list').read().split()
    else: mods.append(x)
D = tempfile.gettempdir() + '/python-tests-' + sys.implementation.name; os.makedirs(D, exist_ok=True)
LIB = os.path.dirname(os.__file__)
if not os.path.exists(LIB + '/test'):
    subprocess.check_call([exe, T + 'build_test_modules.py'], stdout=subprocess.DEVNULL)
    for name in 'idlelib/idle_test', 'test': shutil.copytree(T + '../../../../../vendor/cpython/Lib/' + name, LIB + '/' + name)
def run(m):
    out = f'{D}/{m}.txt'; open(out, 'w').close(); cwd = f'{D}/cwd_{m}'; t0 = time.time()
    for attempt in range(40):
        shutil.rmtree(cwd, ignore_errors=True); os.makedirs(cwd)
        with open(f'{D}/{m}.out', 'w') as log:
            p = subprocess.Popen([exe, T + 'worker.py', 'test.test_' + m, out, pat], stdin=subprocess.DEVNULL, stdout=log, stderr=log, cwd=cwd, start_new_session=True)
            size, last = -1, time.time()
            while True:
                try: why = 'exit %d' % p.wait(0.2); break
                except subprocess.TimeoutExpired:
                    s = os.path.getsize(out)
                    if s != size: size, last = s, time.time()
                    if time.time() - last > limit: why = 'TIMEOUT'; break
            try: os.killpg(p.pid, signal.SIGKILL)
            except OSError: pass
            p.wait()
        text = open(out, errors='replace').read()
        if '@@END ' in text: break
        ev = re.findall(r'^@@(\w+) (\S+)', text, re.M)
        stuck = ev and ev[-1][0] == 'CRASH' or not ev
        open(out, 'a').write('@@CRASH %s\n%s\n%s\n' % (ev[-1][1] if ev else m, why, ''.join(open(f'{D}/{m}.out', errors='replace').readlines()[-12:])[-2500:]))
        if stuck: break
    shutil.rmtree(cwd, ignore_errors=True)
    r = collections.defaultdict(dict)
    for k, t, body in re.findall(r'^@@(\w+) (\S+)\n(.*?)(?=^@@[A-Z]+ |\Z)', open(out, errors='replace').read(), re.M | re.S): r[k].setdefault(t, body)
    return m, r, time.time() - t0
tot = collections.Counter(); good = []
with ThreadPoolExecutor(os.cpu_count()) as ex:
    for m, r, t in ex.map(run, mods):
        for k in r: tot[k] += len(r[k])
        for k in 'FAIL', 'CRASH': r[k] = {t: b for t, b in r[k].items() if t not in (known or ())}
        if not r['FAIL'] and not r['CRASH']: good.append(m + ('' if r['OK'] else '(skip)') + (':%ds' % t if t > 8 else '')); continue
        print('== %s ok=%d fail=%d crash=%d skip=%d %.0fs' % (m, len(r['OK']), len(r['FAIL']), len(r['CRASH']), len(r['SKIP']), t))
        if verbose:
            seen = collections.Counter()
            for k in 'CRASH', 'FAIL':
                for t, body in r[k].items():
                    L = [l[:210] for l in body.rstrip().split('\n') if not re.match(r'\s*[~^]+\s*$|\s*$|Traceback|oh no|To send|please file| https:..bun.report|=====', l)]
                    i = max([j for j, l in enumerate(L) if l.startswith('  File ')], default=0)
                    L = [l.replace(LIB + '/', '') for l in (L[i:i + 7] if verbose < 20 else L[-verbose:])]
                    seen[L[0]] += 1
                    if seen[L[0]] <= 1 or k == 'CRASH': print('--', k, t.split('.', 2)[-1]); print('\n'.join(L))
known is None and print('pass:', ' '.join(good)); print({k: v for k, v in tot.items() if k not in ('START', 'END')})
if update:
    failed = {line.split()[1] for path in glob.glob(D + '/*.txt') for line in open(path, errors='replace') if line.startswith(('@@FAIL ', '@@CRASH '))}
    with open(T + 'known-failures.txt', 'w') as file: file.writelines(name + '\n' for name in sorted(failed))
