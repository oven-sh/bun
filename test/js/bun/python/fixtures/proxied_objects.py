# A proxy behaves like its target, for which CPython takes it.
import collections, copy, dataclasses, datetime, functools, inspect, io, itertools, json, operator, pickle, re, sys, types, weakref
try:
    import js
except ImportError:
    js = None
handlers = "{}", "{get: Reflect.get, set: Reflect.set, has: Reflect.has}", "{get: (t, k) => t[k], set: (t, k, v) => (t[k] = v, true), deleteProperty: (t, k) => delete t[k]}", "{get: (t, k) => typeof (k = t[k]) == 'function' ? k.bind(t) : k}"
proxies = itertools.cycle([js.eval(f"t => new Proxy(t, {handler})") if js else lambda t: t for handler in handlers + handlers[:1]])
class Field:
    def __set_name__(s, owner, name): s.name = name
    def __get__(s, o, owner): return o and o.__dict__.get(s.name)
    def __set__(s, o, v): o.__dict__[s.name] = v * 2
class Kept:
    values = weakref.WeakKeyDictionary()
    def __get__(s, o, owner): return o and s.values.get(o)
    def __set__(s, o, v): s.values[o] = v
class Body:
    field, kept = Field(), Kept()
    k = 1
    def m(s, a=0): return ('m', a)
    @property
    def p(s): return s.__dict__.get('_p', 'p')
    @p.setter
    def p(s, v): s._p = v
    @p.deleter
    def p(s): s._p = 'deleted'
    @property
    def ro(s): return 1
    @property
    def bad(s): raise AttributeError('inner')
    @property
    def err(s): raise KeyError('inner')
    @err.setter
    def err(s, v): raise KeyError('set')
    @property
    def terr(s): return 1
    @terr.setter
    def terr(s, v): raise TypeError('set')
    @functools.cached_property
    def cp(s): return 7
    @classmethod
    def c(k): return k.__name__
    @staticmethod
    def st(): return 'st'
    none = None
    later = functools.partialmethod(m)
class Plain(Body): pass
class Slots:
    __slots__ = ('a', 'unset', '__weakref__')
    m = Body.m
class GA(Body):
    def __getattr__(s, n):
        if n == 'nope': raise AttributeError('hook')
        return 'ga:' + n
class GAB(Body):
    def __getattribute__(s, n): return 'gab' if n in ('a', 'zz') else object.__getattribute__(s, n)
class SA(Body):
    def __setattr__(s, n, v):
        if n == 'new': raise AttributeError('refused')
        object.__setattr__(s, n, v)
    def __delattr__(s, n): object.__setattr__(s, 'log', n)
@dataclasses.dataclass(frozen=True)
class Fr(Body): a: int = 1
class L(Body, list): pass
class T(Body, tuple): pass
class D(Body, dict): pass
class S(Body, set): pass
class St(Body, str): pass
class I(Body, int): pass
class OD(Body, collections.OrderedDict): pass
class UL(Body, collections.UserList): pass
class UD(Body, collections.UserDict): pass
class Ca(Body):
    def __call__(s, *a, **k): return a, k
class It(Body):
    def __iter__(s): return iter([1, 2])
    def __len__(s): return 2
    def __getitem__(s, i): return [1, 2][i]
    def __enter__(s): return 'in'
    def __exit__(s, *a): pass
    def __add__(s, o): return 'add'
    def __radd__(s, o): return 'radd'
    def __eq__(s, o): return isinstance(o, It)
    def __hash__(s): return 5
    def __index__(s): return 3
    def __fspath__(s): return 'path'
class E(Body, Exception): pass
def fn(a=0, *, b=1): 'doc'; return a, b
class AD(dict): __getattr__, __setattr__ = dict.get, dict.__setitem__
class LO(list):
    def append(s, v): super().append(v * 2)
class DO(dict):
    def __setitem__(s, k, v): super().__setitem__(k, v * 2)
    def __iter__(s): return reversed(s)
class SO(set):
    def add(s, v): super().add(v * 2)
N = collections.namedtuple('N', 'a b')
def w(P):
    with P as x: return x
def mt(P):
    match P:
        case [a, b]: return 'seq'
        case {'x': 1}: return 'map'
        case str() | int(): return 'prim'
        case object(a=1): return 'a'
def rs(P):
    try: raise P
    except Exception as e: return type(e).__name__
objects = '''Plain() @ Slots() @ GA() @ GAB() @ SA() @ Fr() @ L([1, 2]) @ T((1, 2)) @ D(x=1) @ S([1]) @ St('ab') @ I(3) @ OD(x=1) @ UL([1, 2]) @ UD(x=1) @ Ca() @ It() @ E('e')
types.FunctionType(fn.__code__, globals(), None, (0,), None, {"b": 1}) @ types.SimpleNamespace() @ types.ModuleType('m') @ functools.partial(fn, 1) @ collections.deque([1, 2]) @ (1, 2) @ [1, 2] @ {1}
io.StringIO('a') @ Plain().m @ datetime.date(2000, 1, 1) @ b'ab' @ bytearray(b'ab') @ (x for x in [1]) @ range(2) @ collections.defaultdict(int) @ collections.Counter('a') @ N(1, 2) @ AD(x=1)
LO([1, 2]) @ DO(x=1, y=2) @ SO([1])'''
operations = '''P.a @ P.k @ P.m(1) @ P.p @ P.ro @ P.bad @ P.err @ P.cp @ P.c() @ P.st() @ P.none @ P.nope @ P.zz @ P.unset @ hasattr(P, 'bad') @ hasattr(P, 'nope') @ hasattr(P, 'none') @ getattr(P, 'bad', 5)
P.__class__.__name__ @ type(P).__name__ @ isinstance(P, type(o)) @ P.__doc__ == o.__doc__ @ P.__name__ @ P.__qualname__ @ P.__wrapped__ @ P.__slots__ @ P.__weakref__ @ P.__init__ @ P.constructor
P.toString @ P.length @ P.size @ P.name @ P.then @ P.keys @ P.valueOf @ P.push @ P.map @ P.has @ P.forEach @ P.message @ P.stack @ P.call @ P.prototype @ P.a = 2 @ P.new = 2 @ P.p = 2 @ P.ro = 2
P.err = 2 @ P.terr = 2 @ P.k = 2 @ P.m = 2 @ P.none = None @ P.__x__ = 2 @ P.__doc__ = "d" @ P.__name__ = "d" @ P.x = 5 @ P.length = 0 @ setattr(P, "0", 5) @ P.__dict__ = {"q": 1} @ P.__class__ = GA
P.__defaults__ = (5,) @ P.a += 1 @ del P.a @ del P.p @ del P.ro @ del P.k @ del P.nope @ del P.unset @ del P.m @ del P.x @ del P.__doc__ @ del P.__dict__ @ del P.__name__ @ del P.__defaults__
P.cp; del P.cp @ sorted(vars(P)) @ sorted(P.__dict__) @ vars(P)["v"] = 1 @ vars(P).update(v=1) @ vars(P).clear() @ dir(P) == dir(o) @ repr(P) @ str(P) @ format(P) @ f'{P:>5}' @ bool(P) @ len(P) @ list(P)
list(reversed(P)) @ P[0] @ P[-1] @ P[0:1] @ P['x'] @ P['a'] @ P[5] @ 1 in P @ 'x' in P @ 'a' in P @ next(P) @ P() @ P(1) @ P(b=2) @ P(1, 2, 3) @ P(zz=1) @ callable(P) @ w(P) @ mt(P) @ rs(P) @ P + P
P + o @ o + P @ P + 1 @ 1 + P @ P * 2 @ 2 * P @ P | P @ P | o @ o | P @ P - o @ -P @ P == copy.copy(o) @ copy.copy(o) == P @ P < o @ o <= P @ hash(P) == hash(o) @ operator.index(P) @ int(P) @ float(P)
bytes(P) @ [0, 1, 2, 3][P] @ range(P) @ __import__('os').fspath(P) @ dict(P) @ {**P} @ [*P] @ fn(*P) @ tuple(P) @ set(P) @ sorted(P) @ ''.join(P) @ json.dumps(P) @ '%s' % P @ '%d' % P @ '%(x)s' % P
sum(P) @ max(P) @ P[0] = 9 @ P["n"] = 9 @ del P[0] @ del P["x"] @ P += [1] @ P |= {"z": 1} @ P |= {7} @ P *= 2 @ P.append(1) @ P.add(5) @ P.update(z=1) @ P.clear() @ P.pop() @ P.pop("x")
P.setdefault("s", 1) @ P[1:] = [7, 8] @ P.sort(reverse=True) @ P.copy() @ P.get('x') @ P.get('a') @ list(P.items()) @ P.index(2) @ P.upper() @ P.read() @ P.year @ P.bit_length() @ P.args @ P._asdict()
P.most_common() @ copy.copy(P) @ vars(copy.copy(P)) @ copy.deepcopy(P) @ vars(copy.deepcopy(P)) @ pickle.loads(pickle.dumps(P)) @ vars(pickle.loads(pickle.dumps(P))) @ P.__getstate__()
weakref.ref(P)() is P @ inspect.getattr_static(P, 'a') @ inspect.getattr_static(P, 'nope') @ inspect.getattr_static(P, 'p') @ str(inspect.signature(P)) @ inspect.isfunction(P) @ inspect.ismethod(P)
[n for n, _ in inspect.getmembers(P)] == [n for n, _ in inspect.getmembers(o)] @ dataclasses.asdict(P) @ dataclasses.replace(P, a=2) @ object.__getattribute__(P, 'a') @ object.__getattribute__(P, 'nope')
object.__setattr__(P, "new", 1) @ object.__delattr__(P, "a") @ type(o).m(P) @ super(type(o), P).m() @ super(type(o), P).__repr__() @ type(o).__len__(P) @ type(o).__repr__(P) @ type(o).p.fget(P)
isinstance(P, collections.abc.Sequence) @ isinstance(P, collections.abc.Mapping) @ isinstance(P, collections.abc.Hashable) @ isinstance(P, collections.abc.Callable)
isinstance(P, collections.abc.Iterable) @ functools.wraps(P)(lambda: 0).__name__ @ P.__code__.co_name @ P.__defaults__ @ P.__kwdefaults__ @ P.__globals__ is globals() @ P.__get__(1)() @ P.__self__.k
P.__func__.__name__ @ memoryview(P).nbytes @ sys.getsizeof(P) > 0 @ P == o @ o == P @ P != o @ o in [P] @ {o: 1}[P] @ P.m == o.m @ "-".join([P]) @ P.field @ P.field = 2 @ P.kept = 2 @ P.later(1)
P.__call__(b=3) @ P.__get__(None, int) == P @ vars(P).update({1: 1, "2": 2, "length": 3}) or dict(vars(P)) @ vars(o).update({1: 1, "2": 2}) or vars(P).clear() @ P.__dict__ |= {"q": 1}'''
def outcome(function, code, o):
    try: object.__setattr__(o, 'a', 1)
    except AttributeError: pass
    try: result = repr((function(code, globals(), dict(o=o, P=next(proxies)(o))), o))
    except Exception as error: result = type(error).__name__
    return re.sub(r'0x\w+', '', f"{result} {sorted(getattr(o, '__dict__', ()), key=str)} {getattr(o, 'a', 0)} {Kept.values.get(o) if type(o) is Plain else 0}")
objects = [compile(text, '', 'eval') for text in re.split(' @ |\n', objects)]
for text in re.split(' @ |\n', operations):
    function = exec if re.search(r'del | [|*+]?= ', text) else eval
    code = compile(text, '', function.__name__)
    print(text, [outcome(function, code, eval(maker)) for maker in objects])
