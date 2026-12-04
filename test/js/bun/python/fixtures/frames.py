import sys
N = 400
def peek(d=1): return sorted((k, repr(v)) for k, v in sys._getframe(d).f_locals.items())
def poke(name, v, d=1): sys._getframe(d).f_locals[name] = v
def nothing(*a): pass
def a(n, hook):
    x = n * 2; y = n * 0.5; z = 2**40 + n; s = 'a'
    r = hook()
    return x, y, z, s, r
for i in range(N): a(i, nothing)
print(a(3, peek)[4][1:]); print(a(4, peek)[4][1:])
for name, v in (('x', 'str'), ('y', 7), ('z', 1.0), ('s', None), ('n', 5)):
    for i in range(N): a(i, nothing)
    print(a(6, lambda: poke(name, v, 2)))
def loop(n, at, hook):
    t = 0; f = 0.0; u = None
    for i in range(n):
        t += i; f += 0.5
        if i == at: hook()
        u = i
    return t, f, u
for i in range(N): loop(20, 3, nothing)
print(loop(3000, 2500, lambda: print(peek(2)[:2], peek(2)[3:])))
print(loop(3000, 2500, lambda: poke('t', -1, 2)))
print(loop(3000, 2500, lambda: poke('f', 1, 2)))
print(loop(3000, 2500, lambda: poke('t', 0.25, 2)))
def inner(p, hook):
    q = p + 1.5
    hook()
    return q * 2
def outer(p, hook):
    w = p * 2
    v = inner(w, hook)
    return w, v
for i in range(N): outer(i, nothing)
print(outer(1, lambda: print(peek(2)[1:], peek(3)[1:], sys._getframe(1).f_code.co_name, sys._getframe(2).f_lineno, sys._getframe(1).f_back.f_code.co_name)))
for i in range(N): outer(i, nothing)
print(outer(1, lambda: (poke('q', 10, 2), poke('w', 'w', 3))))
def unbound(c):
    if c: v = 1.5
    return v
for i in range(N): unbound(True)
try: unbound(False)
except UnboundLocalError as e: print(e)
def dele(c):
    v = c + 1
    if c == 7: del v
    return locals()
for i in range(N): dele(i)
print(dele(7), dele(8))
def kept(n):
    k = n * 1.0
    return sys._getframe()
fs = [kept(i) for i in range(N)]
print(fs[0].f_locals, fs[-1].f_locals, fs[-1].f_lineno, fs[-1].f_back.f_code.co_name)
def tb(n):
    m = n - 1; h = n / 2
    return 1 // m
def tb2(n):
    o = n
    return tb(o)
for i in range(2, N): tb2(i)
try: tb2(1)
except ZeroDivisionError as e:
    t = e.__traceback__
    while t:
        print(t.tb_lineno, t.tb_lasti, t.tb_frame.f_code.co_name, t.tb_frame.f_locals if t.tb_frame.f_code.co_name != '<module>' else ''); t = t.tb_next
def tup(n, hook):
    t = (n, n + 1); l = [n]; c = lambda: t
    hook()
    return t[0] + t[1]
for i in range(N * 5): tup(i, nothing)
tup(1, lambda: print(peek(2)[2:]))
def gen(n, hook):
    s = 0.0
    for i in range(n):
        s += i
        hook()
        yield s
for i in range(N): sum(gen(5, nothing))
g = gen(5, nothing); next(g); next(g); print(g.gi_frame.f_locals['s'], g.gi_frame.f_lineno); g.gi_frame.f_locals['s'] = 100; print(list(g))
print(list(gen(3, lambda: poke('s', 9, 2))))
def argset(a, b):
    a = a + 1; b = b * 2.0
    r = peek()
    return r
for i in range(N): argset(i, i)
print(argset(1, 2))
class K:
    def __init__(self, v, hook=nothing):
        self.v = v; loc = v + 1
        hook()
        self.w = loc
for i in range(N * 5): K(i)
def mk(h): return K(1, h).w
for i in range(N * 5): mk(nothing)
print(mk(lambda: print([x for x in peek(2) if x[0] in 'loc v'], sys._getframe(1).f_locals['self'].v)), mk(lambda: poke('loc', 50, 2)))
