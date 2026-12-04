import sys, builtins
N = 500
def warm(f, *a):
    for i in range(N): r = f(*a)
    return r
def t(f, *a):
    try: return f(*a)
    except Exception as e: return type(e).__name__, str(e)
G = 1
def g(): return G + 1
print(warm(g)); G = 2.5; print(g()); warm(g); del G; print(t(g)); G = 3; print(warm(g)); globals()['G'] = 9; print(g()); globals().pop('G'); print(t(g)); builtins.G = 4; print(warm(g)); G = 0; print(g())
def l(x): return len(x)
print(warm(l, [1])); len = lambda x: 42; print(l([1])); del len; print(warm(l, [1])); old = builtins.len; builtins.len = lambda x: 43; print(l([1])); builtins.len = old
class A:
    c = 1
    def m(s): return 1
    def __init__(s): s.x = 1
class B(A): pass
def m(o): return o.m(), o.c, o.x
b = B(); print(warm(m, b)); A.m = lambda s: 2; print(m(b)); warm(m, b); B.m = lambda s: 3; print(m(b)); warm(m, b); b.m = lambda: 4; print(m(b)); del b.m; warm(m, b); del B.m; print(m(b))
A.c = 2; print(m(b)); warm(m, b); A.c = property(lambda s: 'p'); print(m(b)); warm(m, b); A.x = property(lambda s: 'px'); print(m(b)); del A.x; print(warm(m, b)); b.__dict__['x'] = 7; print(m(b)); warm(m, b); b.__dict__ = {'x': 8}; print(m(b))
class C:
    c = 'C'; x = 'cx'
    def m(s): return 'Cm'
b = B(); warm(m, b); b.__class__ = C; print(m(b)); b = B(); warm(m, b); B.__bases__ = (C,); print(m(b)); B.__bases__ = (A,); warm(m, b); A.__getattribute__ = lambda s, n: (lambda: 'ga') if n == 'm' else n; print(m(b)); del A.__getattribute__; print(warm(m, b))
def mk(): return A().x
print(warm(mk)); A.__init__ = lambda s: setattr(s, 'x', 2); print(mk()); warm(mk); A.__new__ = lambda c: C(); print(mk()); del A.__new__
class D:
    def __init__(s, v=1): s.v = v
def mk(): return D().v
print(warm(mk)); D.__init__.__defaults__ = (5,); print(mk()); warm(mk); D.__init__.__code__ = (lambda s, v: setattr(s, 'v', -v)).__code__; print(mk()); warm(mk); D.__setattr__ = lambda s, k, v: object.__setattr__(s, k, 'sa'); print(mk())
def callee(a, b=2, *, c=3): return a, b, c
def caller(): return callee(1), callee(1, b=5), callee(c=1, a=0)
print(warm(caller)); callee.__defaults__ = (7,); print(caller()); warm(caller); callee.__kwdefaults__['c'] = 9; print(caller()); warm(caller); callee.__kwdefaults__ = None; print(t(caller)); callee.__code__ = (lambda a, b, c=0: 'new').__code__; print(t(caller)); callee.__defaults__ = (1, 2); print(warm(caller))
class T:
    pass
def tr(o): return 1 if o else 2
o = T(); print(warm(tr, o)); T.__bool__ = lambda s: False; print(tr(o)); del T.__bool__; warm(tr, o); T.__len__ = lambda s: 0; print(tr(o)); del T.__len__
def ins(o): o.q = 1; return isinstance(o, C), type(o).__name__
print(warm(ins, o)); T.__class__
class U: pass
u = U(); warm(ins, u); U.__getattribute__ = lambda s, n: C; print(ins(u))
class V: pass
v = V(); warm(ins, v); setattr(V, 'z', 1); print(ins(v))
class W:
    __class__ = property(lambda s: C)
print(warm(ins, W()))
def add(a, b): return a + b
class X:
    def __add__(s, o): return 1
x = X(); print(warm(add, x, x)); X.__add__ = lambda s, o: NotImplemented; print(t(add, x, x)); X.__radd__ = lambda s, o: 3; print(t(add, x, x), t(add, 1, x))
class S(A):
    def m(s): return super().m(), super(S, s).c
s = S(); print(warm(S.m, s)); A.m = lambda s: 'n'; print(s.m()); super = lambda *a: C(); print(s.m()); del super; print(warm(S.m, s))
class S2(S, C): pass
print(S2().m())
def mid(n, h):
    t = 0
    for i in range(n):
        t += h.k
        if i == n - 2: h.bump()
    return t
class H:
    k = 1
    def bump(s): H.k = 100
print(mid(20000, H()))
import types
mod = types.ModuleType('mod'); mod.f = lambda: 1
def mf(): return mod.f()
print(warm(mf)); mod.f = lambda: 2; print(mf()); warm(mf); del mod.f; mod.__getattr__ = lambda n: (lambda: 3); print(mf()); mod.__dict__['f'] = lambda: 4; print(warm(mf))
class MM(types.ModuleType):
    f = property(lambda s: (lambda: 5))
mod.__class__ = MM; print(5 if sys.implementation.name == 'cpython' else mf())
def cl():
    v = 1
    def get(): return v
    def put(n):
        nonlocal v; v = n
    def rm():
        nonlocal v; del v
    return get, put, rm
get, put, rm = cl(); print(warm(get)); put(2.5); print(get()); rm(); print(t(get)); get.__closure__[0].cell_contents = 'z'; print(get())
class Sl:
    __slots__ = ('a', 'b')
def sl(o): return o.a
o = Sl(); o.a = 1; print(warm(sl, o)); del o.a; print(t(sl, o)); o.a = 2; warm(sl, o); Sl.a = 5; print(sl(o))
class Cm:
    @classmethod
    def c(k): return k.__name__
    @staticmethod
    def s(): return 's'
class Cn(Cm): pass
def cm(o): return o.c(), o.s()
print(warm(cm, Cm), cm(Cn), cm(Cn()), warm(cm, Cm())); Cm.c = classmethod(lambda k: 0); print(cm(Cm), cm(Cn()))
class Meta(type):
    def __call__(c, *a): return 'meta'
class Plain(type): pass
class P(metaclass=Plain):
    def __init__(s): s.z = 1
def mp(): return type(P()).__name__
print(warm(mp)); Plain.__call__ = lambda c: 5; print(mp()); del Plain.__call__; warm(mp); P.__class__ = Meta; print(mp())
bm = A().m
def cb(): return bm()
print(warm(cb)); bm.__func__.__code__ = (lambda s: 'code').__code__; print(cb())
def dl(d): d['G'] = 77; return G
warm(dl, {}); print(dl(globals()))
def dl2(d): d.update(G=78); return G
warm(dl2, {}); print(dl2(globals()))
def dl3(d): d.pop('G', 0); return G
warm(dl3, {}); print(dl3(globals()))
class I:
    def __init__(s): s.a = 1
def di(o, d):
    x = o.a; d['a'] = x + 1; return o.a
o = I(); warm(di, o, {}); print(di(o, o.__dict__))
