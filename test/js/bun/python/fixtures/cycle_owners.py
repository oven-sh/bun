import collections, functools, gc, types
gc.disable()
log = []
class T:
    def __del__(self): log.append(1)
class N:
    def __init__(self, v=None, w=None): self.v = v; self.w = w
    def m(self): pass
class S:
    __slots__ = 'v', 'w'
def self_list(x): l = [x]; l.append(l)
def self_dict(x): d = {1: x}; d[2] = d
def self_attr(x): n = N(x); n.w = n
def slots(x): s = S(); s.v = x; s.w = s
def pair(x): a = N(x); b = N(a); a.w = b
def via_tuple(x): l = []; t = (l, x); l.append(t)
def via_list(x): n = N(x); n.w = [n]
def via_method(x): n = N(x); n.w = n.m
def via_partial(x): n = N(x); n.w = functools.partial(id, n)
def via_deque(x): d = collections.deque([x]); d.append(N(d))
def via_set(x): n = N(x); n.w = {n}
def via_iterator(x): l = [x]; l.append(iter(l))
def via_varargs(x): n = N(x); n.w = (lambda *a: a)(n)
def via_keywords(x): n = N(x); n.w = (lambda **k: k)(k=n)
def via_default(x): n = N(x); n.w = lambda a=n: a
def via_slice(x): l = [x, 0]; l[1:] = [l]
def via_item(x): l = [x, 0]; l[1] = [l]
def via_namespace(x): n = types.SimpleNamespace(v=x); n.w = n
def via_exception(x): e = KeyError(x); e.w = e
def closure(x):
    def f(): return f, x
def generator(x):
    def g(n): yield n
    n = N(x); n.w = g(n)
def sent(x):
    def g(x): y = yield; yield y
    i = g(x); next(i); i.send(i)
def hanging(x): a = N(); a.v = a; a.w = [[(x,)]]
def long(x):
    first = n = N(x)
    for _ in range(50): n = N(n)
    first.w = n
def broken(x): a = N(x); b = N(a); a.w = b; a.w = None
def acyclic(x): a = N(x); b = N(a); c = [b]; a.w = N(N()); b.w = [a]
for f in [f for f in list(globals().values()) if isinstance(f, types.FunctionType)]:
    early = 0
    for i in range(300):
        x = T(); f(x); del x
        early += len(log); log.clear()
        if i % 50 == 49: gc.collect(); late = len(log); log.clear()
    print(f.__name__, early, late)
