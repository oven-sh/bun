import sys
N = 400
ev = []
def tr(f, e, a):
    ev.append((f.f_code.co_name, e, f.f_lineno - f.f_code.co_firstlineno)); return tr
def nothing(): pass
def leaf(x):
    return x + 1
def on():
    f = sys._getframe(1)
    while f.f_code.co_name != '<module>': f.f_trace = tr; f = f.f_back
    sys.settrace(tr)
def mid(n, at, hook):
    t = 0
    for i in range(n):
        if i == at: hook()
        t = leaf(t)
    return t
def top(n, at, hook):
    r = mid(n, at, hook)
    return r * 2
for i in range(N): top(10, 3, nothing)
print(top(5000, 4998, on)); sys.settrace(None); print(ev); ev.clear()
for i in range(N): top(10, 3, nothing)
print(top(5000, 4998, lambda: sys.setprofile(tr))); sys.setprofile(None); print(ev); ev.clear()
M = sys.monitoring; M.use_tool_id(2, 'x')
M.register_callback(2, M.events.LINE, lambda c, l: ev.append((c.co_name, l - c.co_firstlineno)))
M.register_callback(2, M.events.PY_RETURN, lambda c, o, v: ev.append((c.co_name, 'ret', v)))
for i in range(N): top(10, 3, nothing)
print(top(5000, 4998, lambda: M.set_local_events(2, leaf.__code__, M.events.LINE | M.events.PY_RETURN))); M.set_local_events(2, leaf.__code__, 0); print(ev); ev.clear()
for i in range(N): top(10, 3, nothing)
print(top(5000, 4998, lambda: M.set_local_events(2, mid.__code__, M.events.LINE | M.events.PY_RETURN))); M.set_local_events(2, mid.__code__, 0); print(ev); ev.clear()
for i in range(N): top(10, 3, nothing)
class G:
    def __init__(s, h): s.h = h
    def __add__(s, o): s.h(); return 5
    @property
    def p(s): s.h(); return 6
def ops(g):
    a = g + 1
    b = g.p
    return a + b
for i in range(N): ops(G(nothing))
print(ops(G(on))); sys.settrace(None); print(ev); ev.clear()
def thrower(h):
    h()
    raise KeyError(1)
def catcher(h):
    try:
        thrower(h)
    except KeyError:
        x = 1
    return x
for i in range(N): catcher(nothing)
print(catcher(on)); sys.settrace(None); print(ev); ev.clear()
def gen(h):
    for i in range(3):
        h()
        yield i
def use(h):
    t = 0
    for x in gen(h):
        t += x
    return t
for i in range(N): use(nothing)
print(use(on)); sys.settrace(None); print(ev); ev.clear()
def jumper(f, e, a):
    if e == 'line' and f.f_code is jmp.__code__ and f.f_lineno == f.f_code.co_firstlineno + 3: f.f_lineno += 1
    return jumper
def jon(): sys._getframe(1).f_trace = jumper; sys.settrace(jumper)
def jmp(h):
    x = 1.5
    h()
    x = 2.5
    return x
for i in range(N): jmp(nothing)
print(jmp(jon)); sys.settrace(None)
import signal
def spin(n):
    t = 0; f = 0.0
    while not ev: t += 1; f += 0.5
    return t == f * 2
def has_begun(f): return f.f_code.co_name.startswith('spin') and f.f_locals.get('t') or not signal.setitimer(signal.ITIMER_REAL, 0.02)
signal.signal(signal.SIGALRM, lambda s, f: has_begun(f) and ev.append(f.f_locals['t'] * 0.5 - f.f_locals['f']))
for i in range(8):
    signal.setitimer(signal.ITIMER_REAL, 0.03); print(spin(0), ev); ev.clear()
def boom(s, f):
    if has_begun(f): raise KeyboardInterrupt
signal.signal(signal.SIGALRM, boom)
def spin2():
    t = 0
    try:
        while True: t += 1
    except KeyboardInterrupt: return t > 0
for i in range(5):
    signal.setitimer(signal.ITIMER_REAL, 0.02); print(spin2())
import threading
stop = []; cnt = [0, 0]
def work(k):
    while not stop: cnt[k] += 1
ts = [threading.Thread(target=work, args=(k,)) for k in (0, 1)]
for t in ts: t.start()
while min(cnt) < 200000: pass
stop.append(1)
for t in ts: t.join()
print('done')
