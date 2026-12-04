import sys
N = 500
def warm(f, *a):
    for i in range(N): r = f(*a)
    return r
def t(f, *a):
    try: return f(*a)
    except BaseException as e: return type(e).__name__, str(e), getattr(e, 'name', 0), type(getattr(e, 'obj', 0)).__name__
names = 'add sub mul truediv pow iadd radd rmul rpow lt le eq gt ge contains len getitem neg invert iter call'.split()
def make(big, **more):
    pad = '    if s is None:\n' + '        s.a.b.c.d.e.f.g.h(1, 2, 3)\n' * 30 if big else ''
    ns = {}
    for n in names + list(more):
        exec('def f(s, *a):\n%s    return s.r[0] + s.k if s.k else s.r[0]' % pad if n == 'call' else 'def f(s%s):\n%s    s.log.append(%r)\n    return s.r[0] + s.k if s.k else s.r[0]' % ('' if n in 'len neg invert iter bool' else ', o', pad, n), ns); ns['__%s__' % n] = ns.pop('f')
    exec('def g(s):\n%s    return s.r[0].x + s.k\ndef p(s, v):\n%s    s.r[0] = v + s.k\ndef si(s, k, v):\n%s    s.r[k] = v + s.k' % (pad, pad, pad), ns)
    ns['prop'] = property(ns['g'], ns['p']); ns['__setitem__'] = ns['si']; ns['__hash__'] = None; del ns['__builtins__']
    ns['__init__'] = lambda s, r, k=0: (setattr(s, 'r', [r]), setattr(s, 'k', k), setattr(s, 'log', []))[0]
    return type('C', (), ns)
class X: x = 1
results = [lambda: True, lambda: False, lambda: NotImplemented, lambda: 0, lambda: 3, lambda: -1, lambda: 2.5, lambda: None, lambda: 'a', lambda: iter([1]), lambda: [2], lambda: 2**70, X]
exprs = ['a + b', 'a - b', 'a * b', 'a / b', 'a ** b', '1 + a', '2.5 * a', '2 ** a', 'b + a', 'a < b', 'a == b', 'a != b', '1 < a', '1 == a', '1 != a', '1 if a < b else 2', '1 if a == b else 2', '1 if a != b else 2', '1 if 1 >= a else 2', 'not a == b',
         'b in a', 'b not in a', '1 if b in a else 2', 'len(a)', '1 if a else 2', 'not a', 'a or 5', 'a[b]', '-a', '~a', '[x for x in a]', 'a(b)', 'a(b, 2)', 'a.prop', 'a.prop()']
stmts = ['a += b; return a', 'a -= b; return a', 'a[0] = b; return a.r', 'a.prop = b; return a.r']
show = lambda v: v if isinstance(v, (int, float, str, tuple, list, type(None))) else type(v).__name__
for big in 0, 1:
    for more in [{'ne': 1, 'bool': 1} if big else {}]:
        for body in ['return ' + e for e in exprs] + stmts:
            for w in [12] if big else [0, 6]:
                C = make(big, **more); g = {}; exec('def f(a, b):\n ' + body, g); f = g['f']
                if isinstance(t(f, C(results[w]()), 1), tuple): continue
                exec('def f(a, b):\n ' + body, g); f = g['f']
                out = []
                for r in results:
                    for k in 0, 1, 0.5:
                        for i in range(60): f(C(results[w]()), 1)
                        a = C(r(), k); out.append((show(t(f, a, 1)), a.log))
                for i in range(60): f(C(results[w]()), 1)
                D = type('D', (C,), {'__radd__': lambda s, o: 'D', '__rmul__': lambda s, o: 'D', '__gt__': lambda s, o: 'D', '__eq__': lambda s, o: 'D'})
                out.append(show(t(f, C(1), D(2))))
                for i in range(200): t(f, C(results[w]()), C(1))
                out += [show(t(f, C(1), D(2))), show(t(f, D(1), C(2))), show(t(f, C(NotImplemented), C(5))), show(t(f, 7, 1))]
                print(big, len(more), body, w, out)
class H:
    def __getattr__(s, n):
        if s.bad: raise AttributeError('no')
        return n
    bad = False
def ga(o): return o.foo
h = H(); print(warm(ga, h)); h.bad = True; print(t(ga, h))
class P:
    bad = False
    @property
    def foo(s): return s.zip if s.bad else 1
p = P(); print(warm(ga, p)); p.bad = True; print(t(ga, p))
class Q:
    bad = False
    @property
    def foo(s):
        if s.bad: raise AttributeError
        return 1
def gq(o): return o.foo
q = Q(); q.bad = False; print(warm(gq, q)); q.bad = True; print(t(gq, q)[:2])
class M:
    def __init__(s, v): s.v = v
    def m(s, a, b=2): return s.v, a, b
    def n(s, a): return 'n'
def cb(f): return f(1)
for i in range(N): cb(M(i).m)
print(cb(M(5).m), cb(M(5).n), cb([1].count), cb(lambda a: 'l'), t(cb, M.m), type(cb(M)))
def cc(f): return f(1)
for i in range(N): cc([].append)
class L(list): pass
l = L(); print(cc(l.append), l, cc([1].count), cc({1: 2}.get), cc(M(1).m), cc(abs), t(cc, list.append))
class W:
    def __enter__(s): return 1
    def __exit__(s, *a): return True
def wi(c):
    with c as x: return x
w = W(); print(warm(wi, w)); w.__enter__ = lambda: 5; print(wi(w)); W.__enter__ = lambda s: 2; print(wi(w)); del W.__exit__; print(t(wi, w))
class S(set):
    def __or__(s, o): return 'or'
def ior(a, b): a |= b; return a
print(warm(ior, S(), 1), ior(S(), {1}))
ev = []
def tr(f, e, a): ev.append((f.f_code.co_name, e, f.f_lineno - f.f_code.co_firstlineno)); return tr
def on():
    f = sys._getframe(1)
    while f.f_code.co_name != '<module>': f.f_trace = tr; f = f.f_back
    sys.settrace(tr)
class T:
    def __init__(s, h, r): s.h = h; s.r = r
    def __eq__(s, o): s.h(); return s.r
    def __len__(s): s.h(); return s.r
def te(a):
    if a != 1:
        return 1
    return 2
def tl(a):
    x = len(a)
    return x
for f, r0, rs in (te, True, (True, False, NotImplemented, 0)), (tl, 1, (2, -1)):
    for r in rs:
        warm(f, T(lambda: 0, r0)); v = t(f, T(on, r)); sys.settrace(None); print(v, ev); ev.clear()
