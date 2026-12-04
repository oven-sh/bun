import collections, sys
def t(f, *a):
    try: return f(*a)
    except BaseException as e: return type(e).__name__, str(e)
class Meta(type):
    def __hash__(c): return 5
class H(metaclass=Meta): pass
class M:
    def m(s): pass
m = M()
keys = {'int': [1, -1, -2, 0, 2**31 - 1, 8, 16, 9], 'str': ['a', '', 'ab' + 'c', '€', 'zz'], 'tup': [(1, 2), (), ('a',), (1.0, 2)], 'fn': [int, str, len, H, t, m.m]}
fresh = lambda k: k if not isinstance(k, (str, tuple)) else k[:1] + k[1:]
for body in 'return d[k]', 'return d.get(k)', 'return d.get(k, 7)', 'return k in d', 'return k not in s', 'd[k] = 5; return len(d), d[k]', 'return d["abc"]', 'return "" in d', 'return d.get(-1)':
    for kind, ks in keys.items():
        g = {}; exec('def f(d, s, k):\n ' + body, g); f = g['f']; out = []
        for n in 0, 1, 100, 200, 50000:
            base = {i * 8 + 3: i for i in range(n)}
            for present in 0, 1, 2:
                d = dict(base); d.update({k: repr(k)[:9] for v in keys.values() for k in v} if present else {})
                if present == 2:
                    for k in list(d)[::2]: del d[k]
                s = set(d)
                for i in range(100): t(f, {ks[0]: 1, 'abc': 2}, {ks[0]}, ks[0])
                out += [t(f, d, s, x) for v in keys.values() for k in v for x in (k, fresh(k))] + [t(f, d, s, m.m), t(f, d, s, 1.0), t(f, d, s, [])]
        import re; print(body, kind, re.sub('0x[0-9a-f]+', '', ascii(out)))
class A:
    c = 'c'
    def __init__(s): s.x = 1; s.__dict__
    def m(s): return 'm'
def ga(o): o.y = o.x + 1; return o.x, o.y, o.c, o.m()
def w():
    for i in range(400): ga(A())
    return A()
a = w(); a.c = 5; a.m = lambda: 6; print(ga(a)); a = w(); del a.x; print(t(ga, a)); a = w(); del a.__dict__; print(t(ga, a)); a = w(); a.__dict__ = collections.OrderedDict(x=4); print(ga(a), a.__dict__)
a = w(); A.c = 'd'; print(ga(a)); a = w(); A.x = property(lambda s: 50, lambda s, v: 0); print(ga(a)); del A.x
P = collections.namedtuple('P', 'a b', defaults=[9])
class Q(P):
    def __init__(s, *a): print('init', a)
class N:
    other = None
    def __new__(c, v, *, k=1):
        if c.other: return c.other
        s = object.__new__(c); s.v = v + k; return s
class N2(N):
    def __init__(s, *a, **k): s.i = (a, k)
def mk(v): p = P(v, b=2); q = P(v); n = N(v, k=2); return p, q.b, hash(q) == hash((v, 9)), vars(n)
def w():
    for i in range(400): mk(i)
w(); print(mk(1), mk(.5), t(mk, 'a')); N.other = N2(1); print(mk(7)); N.other = None; w(); N.__init__ = lambda s, v, k: setattr(s, 'z', 1); print(mk(2)); del N.__init__; w(); N.__new__ = lambda c, v, k: Q(1); print(mk(3))
class R:
    def __new__(c, o): return o[0]
class R2(R):
    def __new__(c): return object.__new__(c)
    def __init__(s, *a): s.a = len(a)
def mr(o): return R(o)
for i in range(400): mr([object.__new__(R)])
print(mr([5]), mr([R2()]).a)
def gn(n):
    for i in range(n): yield i
def ug(f): g = f(2); return g.__name__, g.__qualname__, list(g), g.gi_frame, sys.getsizeof(g) > 0
for i in range(400): ug(gn)
gn.__name__ = 'zz'; print(ug(gn)); g = gn(2); fr = g.gi_frame; print(list(g), fr.f_locals)
saved = []
def thrower(k):
    z = k
    if k == 0: raise KeyError(1)
    if k == 1: e = ValueError(); saved.append(e); raise e
    if k == 2: saved.append(sys._getframe()); raise KeyError
    if k == 3: {}[1]
def catcher(k, how):
    loc = k
    try: thrower(k)
    except Exception:
        if how == 1: saved.append(sys.exception())
    try: thrower(k)
    except Exception as e:
        a = e.args
        if how == 2: saved.append(locals()['e'])
    try: thrower(k)
    except Exception as e2:
        if how == 3: saved.append(e2)
    try:
        try: thrower(k)
        except Exception: raise
    except Exception as e3:
        if how == 4: saved.append(e3)
    try:
        try: thrower(k)
        finally: loc += 1
    except Exception:
        try: 1 / 0
        except Exception as e4:
            if how == 5: saved.append(e4.__context__)
for k in range(4):
    for how in range(6):
        for i in range(60): catcher(k, 0)
        saved.clear(); catcher(k, how)
        print(k, how, [(f.f_code.co_name, f.f_locals.get('loc'), f.f_back.f_code.co_name) for s in saved for f in [s.__traceback__.tb_next.tb_frame.f_back if isinstance(s, Exception) else s.f_back]])
