import sys, math
N = 600
def warm(f, *a):
    for i in range(N): r = f(*a)
    return r
def t(f, *a):
    try: return f(*a)
    except BaseException as e: return type(e).__name__, str(e)
def mut(l, k):
    r = []
    for x in l:
        r.append(x)
        if x == k: l.append(k + 100)
        if x == -k: l.pop()
    return r
print(warm(mut, [1, 2, 3], 9), mut([1, 2, 3], 3), mut([1, -2, 3], 2))
def kinds(it):
    s = 0
    for x in it: s += x
    return s
def gen(n):
    for i in range(n): yield i
class It:
    def __init__(s): s.i = 0
    def __iter__(s): return s
    def __next__(s):
        s.i += 1
        if s.i > 3: raise StopIteration
        return s.i
class Seq:
    def __getitem__(s, i):
        if i > 2: raise IndexError
        return i
mk = [lambda: [1, 2], lambda: (1, 2, 3), lambda: range(4), lambda: range(9, 0, -3), lambda: gen(5), It, Seq, lambda: {1: 2, 5: 1}, lambda: {7}, lambda: b'ab', lambda: iter([4, 5]), lambda: range(2**31 - 2, 2**31 + 2), lambda: map(int, '12'), lambda: [1.5, 2], lambda: range(2**31 - 3, 2**31 - 1), lambda: range(0, 2**31 - 1, 2**30), lambda: [], lambda: 5]
import itertools
for ws in itertools.chain(itertools.combinations(range(8), 1), itertools.combinations((0, 1, 2, 4, 5, 7), 2), itertools.combinations((0, 1, 2, 4, 7), 3)):
    g = {}; exec(kinds.__code__.replace(co_name='x') and 'def f(it):\n s = 0\n for x in it: s += x\n return s', g); f = g['f']
    for i in range(300): f(mk[ws[i % len(ws)]]())
    print(ws, [t(f, m()) for m in mk])
def exc(n):
    r = []
    for i in range(n):
        try:
            try:
                if i % 3 == 0: raise ValueError(i)
                if i % 3 == 1: r.append(1 / (i - 4))
                else: continue
            except ValueError as e: r.append(e.args[0]); raise KeyError(i) from e
            finally: r.append('f')
        except (KeyError, ZeroDivisionError) as e: r.append((type(e).__name__, repr(e.__context__), sys.exception() is e))
        else: r.append('e')
    return r, sys.exception()
print(warm(exc, 3), exc(6))
class CM:
    def __init__(s, sw): s.sw = sw; s.log = []
    def __enter__(s): s.log.append('in'); return s
    def __exit__(s, a, b, c): s.log.append(a); return s.sw
def wi(c, x):
    with c as d:
        y = 1 / x
    return c.log[-2:]
print(warm(wi, CM(0), 1), wi(CM(1), 0), t(wi, CM(0), 0))
def va(a, b=2, *r, k=0, **kw): return a, b, r, k, kw
def cv(x): return va(x), va(x, 1, 2, 3), va(x, k=1), va(b=1, a=x, z=2), va(*[x, x], **{'q': 1})
print(warm(cv, 1), cv('s'))
def bad(f): return f(1, 2)
warm(bad, lambda a, b: 0); print(t(bad, lambda a: 0), t(bad, lambda a, b, c: 0), t(bad, 5), t(bad, len), bad(max), bad(complex), bad(lambda *a: a))
def grow(n):
    x = 1; r = []
    for i in range(n): x = x * 3 + 1; r.append(x)
    return r[-1]
print(warm(grow, 10), grow(25), grow(40), grow(100))
def fl(n):
    x = 0.0; r = []
    for i in range(n): x += 0.5; r.append(x)
    return r[-2:], x
print(warm(fl, 10), fl(100001))
def sw(n):
    a, b = 0, 1
    for i in range(n): a, b = b, a + b
    return a
print(warm(sw, 20), sw(60), sw(200))
def nan(x):
    y = x - x; l = [y]
    return y in l, y is l[0], y == y, len({y, x - x}), math.copysign(1, -y) == math.copysign(1, y)
print(warm(nan, 1.5), nan(math.inf)[:3], warm(nan, math.inf))
def co():
    r = 0
    while True:
        try: v = yield r
        except ValueError: v = -1
        r += v
def drive(n):
    c = co(); next(c)
    for i in range(n): c.send(i)
    a = c.throw(ValueError); c.close()
    return a
print(warm(drive, 5), drive(1000))
def dele(n):
    r = yield from gen(n)
    s = yield from [1, 2]
    return r, s
print(warm(lambda: list(dele(3))))
async def leaf(x): return x + 1
async def tree(n): return await leaf(n) + (await tree(n - 1) if n else 0)
def run(c):
    try: c.send(None)
    except StopIteration as e: return e.value
print(warm(lambda: run(tree(5))))
async def ag(n):
    for i in range(n): yield i
async def ua(): return [x async for x in ag(4)]
print(warm(lambda: run(ua())))
def comp(l): return [x * 2 for x in l if x], {x: x for x in l}, {x for x in l}, sum(x for x in l), [(a, b) for a in l for b in l][:2]
print(warm(comp, [0, 1, 2]), comp((1.5, 0)))
def wh(n):
    i = 0
    while i < n:
        i += 1
        if i == 7: break
    else: return -i
    return i
print(warm(wh, 5), wh(10), wh(2.5))
def st(s):
    r = ''
    for c in s: r += c; r += '-'
    return r, len(r), r[1:3], r[-2], s * 2, s < r, s.upper(), ord(r[0])
print(warm(st, 'abc'), ascii(st('€\U0001f600\ud800')), ascii(st('𐀀')))
def fib(n): return n if n < 2 else fib(n - 1) + fib(n - 2)
print(fib(22), fib(10.0))
def ev(n): return True if n == 0 else od(n - 1)
def od(n): return False if n == 0 else ev(n - 1)
print(warm(ev, 10), t(ev, 5000)[0])
class V:
    def __init__(s, x, y): s.x = x; s.y = y
    def __add__(s, o): return V(s.x + o.x, s.y + o.y)
    def __eq__(s, o): return s.x == o.x
    def __getitem__(s, i): return s.x if i else s.y
    def __len__(s): return 2
    def __call__(s, k): return s.x * k
    @property
    def n(s): return s.x * s.x + s.y * s.y
    @n.setter
    def n(s, v): s.x = v
def vec(a, b):
    c = a + b; c.n = c.n + 1
    return c.x, c.y, c == a, c != a, c[0], len(c), c(2)
print(warm(vec, V(1, 2), V(3, 4)), vec(V(.5, 2), V(1, 1)), t(vec, V(1, 1), 3), t(vec, V('a', 1), V('b', 2)))
class Bad:
    def __init__(s, r): return r
def mkb(r): return type(Bad(r)).__name__
print(warm(mkb, None), t(mkb, 1))
def esc(n):
    keep = None
    for i in range(n):
        p = (i, i + 0.5); q = V(i, p)
        if i == 777: keep = q
    return keep and (keep.x, keep.y), p, q.y
print(warm(esc, 50), esc(1000))
x = 0
for i in range(30000): x += i * i
print(x, i)
class Body:
    z = 0
    for j in range(20000): z += j
print(Body.z)
def cat(n):
    s = 0
    for i in range(n):
        try: s += {1: 2}[i & 1]
        except KeyError: s += 0.5
    return s
print(cat(20000))
def alias(a, b):
    x = a[0]; b[0] = x + 1; y = a[0]; b.append(1); n = len(a); b.pop(); return x, y, n, len(a)
l = [1]; print(warm(alias, [1], [2]), alias(l, l))
def alias2(a, b):
    x = a.get(1); b[1] = 5; y = a.get(1); n = len(a); b.clear(); return x, y, n, len(a), 1 in a
d = {}; print(warm(alias2, {1: 1}, {}), alias2(d, d))
class E:
    def __init__(s, l): s.l = l
    def __hash__(s): s.l.clear(); return 1
    def __eq__(s, o): s.l.clear(); return False
    def __index__(s): s.l.clear(); return 0
    def __repr__(s): s.l.clear(); return 'E'
def eff(l, d, k):
    a = len(l); r = k in d; return a, len(l), r
l = [1, 2]; warm(eff, l, {1: 1}, 1); print(eff(l, {1: 1}, E(l)))
l = [1, 2]; warm(eff, l, [1], 1); print(eff(l, [1], E(l)))
def eff2(l, k):
    a = len(l); r = f'{k}', str([k]); return a, len(l), r
l = [1, 2]; warm(eff2, l, 1); print(eff2(l, E(l)))
