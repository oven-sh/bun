# generate_programs.py SEED COUNT: prints a program of COUNT random functions whose objects log their deaths
import random, sys
PRE = r'''
import gc, sys, weakref, contextlib, dataclasses, heapq, copy, types, functools, itertools, collections, operator
gc.disable()
L = []; N = [0]
def m(x): L.append(x)
class E(Exception): pass
class P:  # plain
    def __init__(self, a=None, b=None): self.a = a; self.b = b
    def get(self): return self.a
    def put(self, x): self.a = x
    def both(self, x): return (self.b, x)
    @property
    def pa(self): return self.a
    @pa.setter
    def pa(self, v): self.a = v
class S:
    __slots__ = ('a', 'b', '__weakref__')
    def __init__(self, a=None, b=None): self.a = a; self.b = b
class T:
    __match_args__ = ('a',)
    def __init__(self, a=None, b=None):
        N[0] += 1; self.n = N[0]; self.a = a; self.b = b; L.append('+%d' % self.n)
    def __del__(self): L.append('-%d' % self.n)
    def __add__(self, o): return T()
    def __radd__(self, o): return T()
    def __sub__(self, o): return self
    def __rsub__(self, o): return o
    def __mul__(self, o): return NotImplemented
    def __rmul__(self, o): return [self]
    def __iadd__(self, o): return self
    def __neg__(self): return T()
    def __lt__(self, o): return T()
    def __gt__(self, o): return False
    def __eq__(self, o): return self is o
    def __hash__(self): return self.n
    def __bool__(self): return self.n % 3 != 0
    def __len__(self): return 2
    def __contains__(self, o): return T()
    def __getitem__(self, k): return k
    def __setitem__(self, k, v): pass
    def __delitem__(self, k): pass
    def __iter__(self): return I(2)
    def __call__(self, *a, **k): return a
    def __enter__(self): return T()
    def __exit__(self, t, v, tb): m('exit'); return self.n % 2 == 0
    def __format__(self, s): return 'f'
    def __repr__(self): return 'r'
    def get(self): return self.a
    def put(self, x): pass
    def both(self, x): return (self, x)
    @property
    def pa(self): return self.a
    @pa.setter
    def pa(self, v): pass
    @classmethod
    def cm(cls, x=None): return cls()
    @staticmethod
    def sm(x=None): return x
class I(T):
    def __init__(self, k): T.__init__(self); self.k = k
    def __iter__(self): return self
    def __next__(self):
        if not self.k: raise StopIteration
        self.k -= 1; return T()
class TE(Exception):
    def __init__(self): N[0] += 1; self.n = N[0]; L.append('+%d' % self.n)
    def __del__(self): L.append('-%d' % self.n)
def W(a=None):
    p = P(a); N[0] += 1; n = N[0]; L.append('+%d' % n); R.append(weakref.ref(p, lambda r: L.append('-%d' % n))); return p
def Z(a=None):
    p = S(a); Q.append(weakref.ref(p)); return p
def q(): L.append(''.join('0' if r() is None else '1' for r in Q))
def ident(x): return x
def first(x, y): return x
def second(x, y): m('2'); return y
def drop(x, y=None): del x; m('d'); return y
def rebind(x): x = None; m('rb'); return x
def va(*a, **k): return a
def kw(x=None, *, y=None): return y
def boom(*a): raise E()
def boomt(*a): raise TE()
def g1(x):
    yield x
    yield T()
def g2(x):
    try: yield T()
    finally: m('fin')
def g3(x):
    y = yield from g1(x)
    with T(): yield y
def g4(x):
    for i in T(): yield (i, x)
async def co(x): return x
async def co2(x): return (await co(x), await A())
class A(T):
    def __await__(self): yield T(); return T()
def run(c):
    try:
        while 1: c.send(None)
    except StopIteration as e: return e.value
def clo(x):
    def f(): return x
    return f
class C(T):
    def __call__(self, x=None, y=None): x = None; m('c'); return y
    def __getitem__(self, k): m('gi'); return T()
    def __setitem__(self, k, v): del v; m('si'); return T()
    def __delitem__(self, k): k = None; m('di'); return T()
    def __add__(self, o): o = self = None; m('ad'); return T()
    def __lt__(self, o): o = None; m('lt'); return True
    def __len__(self): self = None; m('ln'); return 1
    def __bool__(self): self = None; m('bo'); return True
    def __contains__(self, o): o = None; m('in'); return False
    def __getattr__(self, n): self = None; m('ga'); return T()
    def __iter__(self): self = None; m('it'); return I(1)
    def get(self): return super().get()
    def both(self, x): return super().both(x)
    @property
    def pa(self): m('pg'); return T()
    @pa.setter
    def pa(self, v): v = None; m('ps'); return T()
class B(T):
    def __call__(self, x=None, y=None): raise TE()
    def __getitem__(self, k): raise TE()
    def __setitem__(self, k, v): raise TE()
    def __add__(self, o): raise TE()
    def __bool__(self): raise TE()
    def __iter__(self): raise TE()
    def __enter__(self): raise TE()
    def __hash__(self): raise TE()
    def __eq__(self, o): raise TE()
    @property
    def pa(self): raise TE()
class DS:
    def __get__(self, o, t): o = None; m('dg'); return T()
    def __set__(self, o, v): v = None; m('ds')
    def __delete__(self, o): m('dd')
class U(T):
    d = DS()
    def __new__(cls, a=None, b=None): a = None; m('nw'); return object.__new__(cls)
    def __setattr__(self, n, v): object.__setattr__(self, n, v)
class RS(T):
    def __del__(self): T.__del__(self); K.append(self.a)
class RG(T):
    def __del__(self):
        global G
        T.__del__(self); G = None; H.a = None; m('rg')
class RX(T):
    def __del__(self): T.__del__(self); raise E(T())
class LT(list):
    def __init__(self, *a): list.__init__(self, a); N[0] += 1; self.n = N[0]; L.append('+%d' % self.n)
    def __del__(self): L.append('-%d' % self.n)
class DT(dict):
    def __init__(self, a): dict.__init__(self, {1: a}); N[0] += 1; self.n = N[0]; L.append('+%d' % self.n)
    def __del__(self): L.append('-%d' % self.n)
    def __missing__(self, k): return T()
class TT(tuple):
    def __init__(self, a): N[0] += 1; self.n = N[0]; L.append('+%d' % self.n)
    def __del__(self): L.append('-%d' % self.n)
class AW(T):
    async def __aenter__(self): return T()
    async def __aexit__(self, *a): m('ax')
    def __aiter__(self): return ag(T())
async def ag(x):
    yield x
    try: yield T()
    finally: m('af')
M = [0]
def nm(x, d=3): return '(%s)' % ','.join([nm(t, d - 1) for t in [*x][-4:]]) if d and type(x) in (tuple, list, collections.deque) else str(x.n) if type(x) is T else '.'
def sh(x): m(nm(x)); return x
def up(x): M[0] += 1; return M[0]
def dn(x): return -up(x)
def odd(x): return up(x) & 1
def keep(x): K.append(x); return 0
def yf(x): yield from x
def big(x): return [0] * 40 + [x]
def lag(x):
    u = None
    for t in x: sh(u); u = t
    return u
def un(x):
    u, *w = x
    return w
def cg(x):
    def g(y=T()):
        yield T()
        m('cg'); x
    return g()
def cc(x):
    async def c(): x
    return c()
def unglobal(x):
    global G
    G = None; H.a = None; m('ug'); return x
def deep(k, x): return deep(k - 1, x) if k else unglobal(x)
def fr(x): return sys._getframe()
def tb(x):
    try: raise E()
    except E as e: return e.__traceback__
@contextlib.contextmanager
def cm(x):
    try: yield x
    finally: m('cf')
NT = collections.namedtuple('NT', 'a b')
@dataclasses.dataclass
class DC: a: object; b: object = None
X = []; H = P(); G = None; D = {}; K = []; J = []; R = []; Q = []; FL = types.SimpleNamespace(write=len)
'''
POST = r'''
def main(rounds):
    global G
    for f in F:
        seen = []
        for i in range(rounds):
            N[0] = M[0] = 0; L.clear()
            try: f(T(), P(T()))
            except BaseException as e: m(type(e).__name__)
            m('|'); H.a = H.b = G = None; D.clear(); K.clear(); J.clear(); m('|'); n = len(L)
            if len([x for x in L if x[:1] == '+']) != len([x for x in L if x[:1] == '-']): gc.collect(); L[n:] = sorted(L[n:])
            R.clear(); Q.clear()
            s = ' '.join(L)
            if s not in seen: seen.append(s)
        for s in seen: print(f.__name__, '' if X else s)
        X.clear()
sys.unraisablehook = lambda u: X.append(1) if 'ignored Gen' in str(u.exc_value) else None
import warnings; warnings.simplefilter('ignore')
main(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
'''
class Gen:
    def __init__(s, r): s.r = r; s.k = 0; s.two = seed >= 1000; s.three = seed >= 2000
    def v(s): return s.r.choice('abcxy')
    def obj(s, d): return s.r.choice(['T()', 'T()', 'T(%s)', 'P(%s)', 'P(%s, T())', 'W(%s)', 'H', 'y', 'x'] + s.two * ['C(%s)', 'B()', 'U(%s)', 'RS(%s)', 'RG()', 'RX()', 'DC(%s)', 'NT(%s, T())', 'types.SimpleNamespace(a=%s)']).replace('%s', s.e(d - 1))
    def it(s, d):
        return s.r.choice(['T()', 'I(1)', '[%s, %s]', '(%s, %s)', 'g1(%s)', 'g2(%s)', 'g3(%s)', 'g4(%s)', 'iter([%s, %s])', 'map(ident, [%s, %s])', '{1: %s}.values()',
            'reversed([%s, %s])', '(t for t in [%s, %s])', 'range(2)', 'itertools.chain([%s], T())', 'collections.deque([%s, %s])', 'K'] + s.two * ['C()', 'B()', 'LT(%s, %s)', 'TT((%s, %s))', 'DT(%s).values()', '{T()}', 'filter(None, [%s, %s])', 'itertools.islice(T(), 1)', 'iter(I(1).__next__, None)',
            'itertools.repeat(%s, 2)', 'map(second, T(), T())', 'itertools.takewhile(bool, T())', 'itertools.starmap(first, [(%s, %s)])', '{T(): %s}', 'NT(%s, %s)', 'K[:]', 'D.copy()']).replace('%s', s.e(d - 1), 1).replace('%s', s.e(d - 1))
    def e(s, d):
        r = s.r
        if d <= 0: return r.choice(['T()', 'T()', 'T()', s.v(), s.v(), 'None', '1', 'G', 'W()', 'Z()', 'H.a'])
        t = r.choice(['E', 'O', 'ident(E)', 'first(E, E)', 'second(E, E)', 'drop(E, E)', 'rebind(E)', 'va(E, E)', 'va(*I)', 'va(E, k=E)', 'kw(E, y=E)', 'kw(**{"y": E})', 'drop(*(E, E))', '(E, E)', '[E, E]', '{1: E, 2: E}', '{T(): E}', '{T()}',
            'O.get()', 'O.put(E)', 'O.both(E)', 'O.a', 'O.pa', 'T.cm(E)', 'T().cm(E)', 'T().sm(E)', 'T()(E)', 'T()[E]', '[E, E][0]', '(E, E)[1]', '{1: E, 2: E}[2]', '[E, E][:1]', 'T() + E', 'E + T()', 'T() - E', 'E - T()', 'P(E) * T()', '-T()', 'T() < E', 'T() < T() < E',
            'E is E', 'E is None', 'E == E', 'E in T()', 'E in [E]', 'not E', '(E and E)', '(E or E)', '(E if E else E)', '(V := E)', '[t for t in I]', '[(t, E) for t in I if t]', '{1: t for t in I}', 'list(I)', 'tuple(I)', 'next(iter(I), None)',
            'len([E])', 'id(E) * 0', 'type(E)', 'isinstance(E, T)', 'repr(E)[:0]', 'f"{T()}{T()!r}"', 'bool(E)', 'clo(E)', 'clo(E)()', '(lambda t: t)(E)', '(lambda t=E: t)', 'run(co(E))', 'run(co2(E))', 'co(E)', 'boom(E)', 'boomt(E)', 'I', 'any(I)', 'all(I)',
            'functools.partial(first, E)(E)', 'functools.reduce(second, I, E)', 'max(I, key=lambda t: 0, default=None)', 'sorted(I, key=lambda t: 0)', 'D.get(1, E)', 'D.pop(1, E)', 'D.setdefault(1, E)', 'K.append(E)', 'K.clear()', '(K.pop() if K else E)',
            'getattr(O, "a")', 'setattr(H, "b", E)', 'S(E, E)', 'S(E).a', 'Z(E)', 'q()', 'm("e")', '[*I, E]', '{**{1: E}, 1: E}', 'operator.itemgetter(0)([E, E])', 'dict(a=E)', 'sum(T(), T())', 'sys.exception()', 'T().get', 'E'] + s.two * 2 * ['C()(E, E)', 'C()(E, y=E)', 'C()(*I)', 'B()(E, E)', 'C()[E]', 'B()[E]', 'C() + E', 'B() + E', 'C() < E', 'len(C())', 'E in C()', 'C().zz', 'O.zz', 'U().d', 'None(E, E)', 'ident(E, E)', 'P(E, E, E)',
            'first(G, unglobal(E))', 'first(H.a, deep(4, E))', '(G, unglobal(E))[0]', 'fr(E).f_code', 'tb(E).tb_lasti', 'K.append(fr(E))', 'K.append(tb(E))', 'LT(E, E)[0]', 'DT(E)[1]', 'DT(E)[E]', 'TT((E, E))[1]', 'LT(E) + [E]', '[E] * 2', '(E,) + (E,)', 'K.extend(I)', 'K.insert(0, E)', 'K.remove(E)', 'K.index(E)', 'K.count(E)', 'K.reverse()',
            'D.update({1: E})', 'D.popitem()', 'set(T())', 'frozenset([T()])', '{T()} | {T()}', '{T()}.pop()', 'dict.fromkeys(I, E)', 'copy.copy(O)', 'vars(O)', 'O.__dict__', 'hasattr(O, "pa")', 'callable(E)', 'hash(T())', 'divmod(T(), E)', 'min(C(), C())', 'sorted([C(), C()])',
            'weakref.proxy(O)', 'weakref.ref(O)()', 'types.MethodType(first, E)(E)', 'operator.add(T(), E)', 'operator.attrgetter("a")(O)', 'operator.methodcaller("both", E)(O)', 'functools.partial(kw, y=E)(E)', 'next(g2(E))', 'next(g1(E), E)', 'g2(E).close()', 'print(T(), E, file=FL)',
            'str(T())', '"%s%r" % (T(), T())', '"{}{a}".format(T(), a=T())', 'slice(E, E)', 'T()[E:E]', 'E(E)', 'collections.OrderedDict(a=E)', 'collections.defaultdict(T)[1]', 'heapq.heappush(K, E)', 'type("Y", (), {"a": E})', 'staticmethod(E)', 'property(E)', 'iter(I)', 'reversed(LT(E))', 'ag(E)',
            'sys.getrefcount(T())', 'locals()', 'eval("t", {"t": E})', 'B() == E', '{B(): E}', '(E if B() else E)', 'object.__new__(P)', 'U(E, E)', 'tuple([E])', 'T.get(O)', 'P.both(O, E)'])
        out = ''
        for i, c in enumerate(t):
            solo = not (t[i - 1:i].isalnum() or t[i + 1:i + 2].isalnum() or t[i + 1:i + 2] == '(')
            out += '(%s)' % s.e(d - 1) if c == 'E' and solo else s.obj(d) if c == 'O' and solo else s.it(d) if c == 'I' and solo else s.v() if c == 'V' and solo else c
        return out
    def block(s, d, loop, n=None):
        out = []
        for i in range(n or s.r.randint(1, 3)):
            out += s.st(d, loop); s.k += 1; out.append('m("s%d")' % s.k)
        return ['  ' + l for l in out]
    def st(s, d, loop):
        r = s.r; e = lambda: s.e(r.randint(0, 2)); v = s.v; b = lambda l=loop: s.block(d - 1, l)
        if s.three and r.random() < 0.3:
            i = lambda: r.choice([s.it(1).replace('K', '[*K]'), 'J', 'J', '[T(), T()]', '(T(), P(T()))', 'g1(T())', '"ab"', 'cg(T())'])
            p = r.choice(['enumerate(%s)' % i(), 'zip(%s, %s)' % (i(), i()), 'D.items()', '{T(): %s, T(): T()}.items()' % e(), 'itertools.pairwise(%s)' % i(), 'itertools.zip_longest(%s, %s)' % (i(), i()),
                'reversed({T(): T(), 1: %s}.items())' % e(), 'collections.OrderedDict({T(): T(), 1: T()}).items()', 'enumerate(zip(%s, %s))' % (i(), i()), 'itertools.product(%s, "a")' % i(), 'enumerate(D.items())'])
            if d < 2: p = p.replace('J', 'J[:]')
            fill = ['J[:] = [T(), T(), P(T())]; D.update({1: T(), 2: T()})']
            change = r.choice([[], ['  J[0] = J[1] = None'], ['  D[1] = D[2] = None'], ['  del J[:]'], ['  %s = None' % v()]])
            w = r.choice([v, lambda: r.choice('uw')])
            one = [['%s = [t for t, u in %s]' % (v(), p)], ['%s = [m("c") for t, u in %s]' % (v(), p)], ['%s = list(%s)' % (v(), p)], ['%s = any(m("g") for t, u in %s)' % (v(), p)], ['%s = next(iter(%s), None)' % (v(), p)],
                ['%s = sum(1 for t in %s)' % (v(), p)], ['c = iter(%s)' % p, 'next(c, 0)', 'm("n1")', 'a = next(c, 0)', 'm("n2")', 'next(c, 0)'], ['%s = [m("c") for u, t, w in zip(%s, %s, %s)]' % (v(), i(), i(), i())]]
            if seed >= 3000:
                k = lambda: r.choice(['sh', 'up', 'dn', 'keep', 'odd'])
                q = r.choice([p, p, 'filter(%s, %s)' % (k(), p), 'itertools.islice(%s, 1, None)' % p, 'itertools.islice(%s, 0, None, 2)' % p, 'itertools.compress(%s, [0, 1, 0, 1])' % p, 'map(ident, %s)' % p, 'itertools.chain(%s, %s)' % (p, p),
                    'itertools.dropwhile(%s, %s)' % (k(), p), 'itertools.takewhile(%s, %s)' % (k(), p), 'itertools.filterfalse(%s, %s)' % (k(), p), 'itertools.starmap(va, %s)' % p, 'itertools.tee(%s)[1]' % p, 'itertools.accumulate(%s, second)' % p,
                    'itertools.batched(%s, 2)' % p, 'yf(%s)' % p, '(t for t in %s)' % p, 'itertools.groupby(%s, odd)' % p, 'zip(%s, [big(T()), big(T()), big(T())])' % p, 'enumerate(big(T()) for t in "abc")', 'iter(iter(%s).__next__, 0)' % p])
                return fill * (d == 2) + ['%s = sh(%s)' % (v(), r.choice(['max(%%s, key=%s, default=0)' % k(), 'min(%%s, key=%s, default=0)' % k(), 'sorted(%%s, key=%s)' % k(), 'list(%s)', 'tuple(%s)', 'collections.deque(%s)', 'collections.deque(%s, 1)',
                    'collections.deque(%s, 0)', 'any(map(%s, %%s))' % k(), 'all(%s)', '[*%s]', 'va(*%s)', 'functools.reduce(second, %s, 0)', 'functools.reduce(first, %s, 0)', '0 in %s', 'operator.countOf(%s, 0)', '[sh(t) for t in %s]', '[t for t in %s if odd(t)]',
                    'dict(%s)', 'collections.OrderedDict(%s)', 'K.extend(%s)', 'heapq.nlargest(1, %%s, key=%s)' % k(), 'sum(%s, ())', 'next(iter(%s), 0)', 'list(map(%s, %%s))' % k(), 'lag(%s)', 'un(%s)']) % q)]
            one += [['z = cg(%s)' % e(), r.choice(['list(z)', 'z.close()', 'next(z); z.close()', 'next(z)', 'for t in z: pass', 'K.append(z); list(z)', 'next(z); z.throw(TE())']), 'm("cz")'], ['z = cc(%s)' % e(), 'run(z)', 'm("cz")']]
            if d: one += 3 * [['for %s, %s in %s:' % (w(), w(), p)] + change + b(True), ['for u, w in %s:' % p] + change + b(True) + ['u = w = None'], ['for %s in %s:' % (v(), p)] + change + b(True), ['for u, *w in %s:' % p] + change + b(True),
                ['z = iter(%s)' % p, 'for u, w in z:'] + change + b(True) + ['u = w = None', 'm("z1")', 'next(z, 0)', 'm("z2")', 'del z'], ['for u, (w, z) in enumerate(%s):' % p] + change + b(True),
                ['z = iter(%s)' % p, '%s = next(z, 0)' % v(), 'for u, w in z:'] + change + b(True)]
            return fill * (d == 2) + r.choice(one)
        if s.two and r.random() < 0.3:
            one = [['C()[%s] = %s' % (e(), e())], ['B()[%s] = %s' % (e(), e())], ['del C()[%s]' % e()], ['C().pa = %s' % e()], ['U().d = %s' % e()], ['del U().d'], ['U().a = %s' % e()], ['del H.a', 'm("da")', 'H.a = None'], ['del D[1]'], ['K[:] = %s' % s.it(1)], ['K[0] = %s' % e()],
                ['del K[0]'], ['del K[:]'], ['c = K', 'c += %s' % s.it(1)], ['c = K', 'c *= 0'], ['H.a, H.b = H.b, %s' % e()], ['%s, %s = %s, %s' % (v(), v(), v(), v())], ['(a, b), c = %s, %s' % (s.it(1), e())], ['H.a += %s' % e()], ['D[1] += %s' % e()], ['G += %s' % e()],
                ['class Y(P):', '  t = %s' % e(), '  del t', '  m("cl")', 'del Y'], ['H.__dict__.update(a=%s)' % e()], ['sys._getframe().f_locals["a"] = %s' % e()], ['a: int = %s' % e()], ['import os as b']]
            if d: one += 3 * [['with cm(%s) as %s:' % (e(), v())] + b(), ['with B():'] + b(), ['with contextlib.suppress(Exception):'] + b(), ['try:'] + b() + ['except Exception:', '  m("rr")', '  raise'], ['for a, b in [%s]:' % s.it(1)] + b(True)]
            if d and 'await' in s.y: one += 9 * [['async with AW() as %s:' % v()] + b(), ['async for %s in AW():' % v()] + b(True), ['a = [t async for t in ag(%s)]' % e()]]
            return r.choice(one)
        k = r.randint(0, 33 if d else 19)
        if k < 5: return ['%s = %s' % (v(), e())]
        if k < 7: return [e()]
        if k == 7: return ['H.%s = %s' % (r.choice(['a', 'b', 'pa']), s.e(0).replace('H', 'y').replace('y.a', 'T()'))]
        if k == 8: return ['G = %s' % e()]
        if k == 9: return ['D[%s] = %s' % (r.choice('12'), e())]
        if k == 10: return ['%s, %s = %s' % (v(), v(), r.choice(['%s, %s' % (e(), e()), s.it(1)]))]
        if k == 11: return ['%s, *%s = %s' % (v(), v(), s.it(1))]
        if k == 12: x = v(); return ['del %s' % x, 'm("del")', '%s = None' % x]
        if k == 13: return ['%s = %s = %s' % (v(), v(), e())]
        if k == 14: return ['T()[%s] = %s' % (e(), e())]
        if k == 15: return ['P().a = %s' % e()]
        if k == 16: return ['%s = T()' % 'c', 'c += %s' % e()]
        if k == 17: return [r.choice(['break', 'continue']) if loop else 'q()']
        if k == 18: return [r.choice(['return %s' % e(), 'raise TE()', 'raise E(%s)' % e(), 'q()', 'raise TE() from TE()', 'assert %s, %s' % (e(), e())])]
        if k == 19: return [s.y % e()]
        if k < 22: return ['if %s:' % e()] + b() + r.choice([[], ['else:'] + b()])
        if k < 25: return ['for %s in %s:' % (v(), s.it(2).replace('K', '[*K]'))] + b(True) + r.choice([[], ['else:'] + b()])
        if k == 25: s.k += 1; i = 'i%d' % s.k; return ['%s = 0' % i, 'while %s < 2 and (%s):' % (i, e()), '  %s += 1' % i] + b(True)
        if k < 28: return ['try:'] + b() + ['except %s:' % r.choice(['Exception', 'Exception as ex', '(E, TypeError)', 'TE as ex'])] + b() + r.choice([[], ['else:'] + b(), ['finally:'] + b()])
        if k == 28: return ['try:'] + b() + ['finally:'] + b()
        if k < 31: return ['with T()%s:' % r.choice(['', ' as ' + v(), ', T() as ' + v()])] + b()
        if k == 31: return ['match %s:' % e(), '  case T(%s):' % v()] + ['  ' + l for l in b()] + ['  case [%s, _]:' % v()] + ['  ' + l for l in b()] + ['  case {1: %s}:' % v(), '    pass']
        if k == 32: return ['def h(t=%s):' % e(), '  nonlocal a', '  a = t', '  return %s' % r.choice(['b', 'T()', 't']), r.choice(['h()', 'c = h(T())', 'G = h']), 'del h']
        return ['try:'] + s.block(d - 1, False) + ['except* Exception:', '  m("star")']
    def function(s, name):
        kind = s.r.choice('fffgc'); s.y = {'f': '%s', 'g': s.r.choice(['yield %s', 'a = yield %s', 'yield from g1(%s)']), 'c': 'b = await co2(%s)'}[kind]
        body = ['  global G', '  a = b = c = None'] + s.block(2, False, s.r.randint(2, 6))
        if kind == 'f': return ['def %s(x, y):' % name] + body
        if kind == 'c': return ['async def %s_(x, y):' % name] + body + ['def %s(x, y): return run(%s_(x, y))' % (name, name)]
        return ['def %s_(x, y):' % name] + body + ['  yield', 'def %s(x, y):' % name] + s.r.choice([['  for t in %s_(x, y): m("y")' % name], ['  g = %s_(x, y); del x, y; next(g); m("n"); g.send(T())' % name],
            ['  g = %s_(x, y); next(g); m("n"); g.throw(TE())' % name], ['  g = %s_(x, y); next(g); m("n"); del g; m("z")' % name], ['  return list(%s_(x, y))' % name]])
seed, count = map(int, sys.argv[1:3]); only = sys.argv[3:]
print(PRE); names = []
import warnings; warnings.simplefilter('ignore')
for i in range(count):
    name = 'f%d' % i; src = '\n'.join(Gen(random.Random(seed * 100000 + i)).function(name))
    try: compile(src, '', 'exec')
    except SyntaxError: continue
    if not only or name in only: print(src); names.append(name)
print('F = [%s]' % ', '.join(names)); print(POST)
