# A proxy of a class is taken for the class.
import abc, contextlib, copy, ctypes, dataclasses, enum, functools, inspect, itertools, operator, pickle, re, sys, types, typing, warnings, weakref
from unittest import mock
try:
    import js
except ImportError:
    js = None
handlers = "{}", "{get: Reflect.get, set: Reflect.set, has: Reflect.has}", "{get: (t, k) => t[k], set: (t, k, v) => (t[k] = v, true), deleteProperty: (t, k) => delete t[k]}", "{get: (t, k) => typeof (k = t[k]) == 'function' ? k.bind(t) : k}"
proxies = itertools.cycle([js.eval(f"t => new Proxy(t, {handler})") if js else lambda t: t for handler in handlers + handlers[:1]])
def classes():
    class C:
        x = 1
        def __init__(s, a=0): s.a = a
        def m(s): return 'm'
        @classmethod
        def c(k): return k.__name__
        def __class_getitem__(k, i): return ('item', i)
    class E(Exception): pass
    class A(abc.ABC): pass
    class N(enum.Enum): a = 1; b = 2
    class S(ctypes.Structure): _fields_ = [('a', ctypes.c_int)]
    class G[T]: pass
    class K(enum.Enum): name = 1; call = 2
    return C, E, A, N, S, G, K
def raises(P):
    try: raise P
    except BaseException as e: return type(e).__name__
def catches(P, T):
    try: raise T()
    except P: return 'caught'
def catches2(P, T):
    try: raise T()
    except (KeyError, P): return 'caught'
def star(P, T):
    try: raise T()
    except* P: r = 'caught'
    return r
def cause(P):
    try: raise KeyError from P
    except KeyError as e: return type(e.__cause__).__name__
def match(P, o):
    match o:
        case P(): return 'yes'
def throw(P):
    g = (x for x in [1])
    try: g.throw(P)
    except BaseException as e: return type(e).__name__
def sub(P):
    class D(P): pass
    return [b.__name__ for b in D.__mro__[:2]]
def setcls(P, T):
    class D(T): pass
    o = D(); o.__class__ = P; return type(o) is T
def setbases(P, T):
    class D(T): pass
    class H(D): pass
    H.__bases__ = (P,); return H.__base__ is T
def reg(P, T):
    class B(abc.ABC): pass
    B.register(P); return issubclass(T, B), issubclass(P, B)
def disp(P, o):
    @functools.singledispatch
    def f(x): return 'base'
    f.register(P, lambda x: 'special'); return f(o)
def sup(P, o):
    with contextlib.suppress(P): raise o
    return 'suppressed'
operations = '''isinstance(P, type) @ type(P).__name__ @ P.__class__.__name__ @ inspect.isclass(P) @ isinstance(o, P) @ issubclass(T, P) @ issubclass(P, T) @ issubclass(P, object) @ issubclass(P, P)
isinstance(o, (str, P)) @ isinstance(o, str | P) @ str(P | None)[-8:] @ str(None | P)[:4] @ raises(P) @ catches(P, T) @ catches2(P, T) @ star(P, T) @ cause(P) @ match(P, o) @ throw(P) @ sub(P)
type('D', (P,), {}).__base__ is T @ types.new_class('D', (P,)).__base__ is T @ setcls(P, T) @ setbases(P, T) @ reg(P, T) @ disp(P, o) @ sup(P, o) @ super(P, o).__init__ @ super(P, P).__new__
super(T, P).__init_subclass__() @ type(object.__new__(P)) is T @ type(T.__new__(P)) is T @ type(P.__new__(P)) is T @ P[int] @ P.c() @ P.m(o) @ P.x @ P.__name__ @ P.__qualname__ @ P.__module__ @ P.__doc__
P.__mro__[0] is T @ P.mro()[0] is T @ P.__bases__ @ P.__subclasses__() @ type.mro(P)[0] is T @ type.__subclasses__(P) @ type.__dict__['__name__'].__get__(P) @ type.__repr__(P) @ repr(P) @ str(P)
format(P) @ sorted(vars(P)) == sorted(vars(T)) @ type(vars(P)).__name__ @ type(P.__dict__).__name__ @ dir(P) == dir(T) @ callable(P) @ bool(P) @ len(P) @ list(P) @ P.a @ P['a'] @ P(1) @ 1 in P
P.__members__ @ hash(P) == hash(T) @ P == T @ T == P @ P != T @ {T: 1}.get(P) @ P in (T,) @ copy.copy(P) is P @ copy.deepcopy(P) is P @ weakref.ref(P)() is P @ str(inspect.signature(P))
inspect.getmro(P)[0] is T @ typing.get_type_hints(P) @ typing.Optional[P] @ list[P] @ typing.cast(P, 1) @ dataclasses.dataclass(P).__name__ @ type(mock.create_autospec(P)).__name__
isinstance(mock.Mock(spec=P), T) @ ctypes.sizeof(P) @ ctypes.POINTER(P).__name__ @ (P * 2).__name__ @ ctypes.alignment(P) @ P.from_buffer_copy(bytes(4)).a
type('Q', (ctypes.Structure,), {'_fields_': [('s', P)]})().s.a @ setattr(P, 'y', 2) or T.y @ setattr(T, 'y', 2) or delattr(P, 'y') or hasattr(T, 'y') @ delattr(P, 'nope') @ P.nope
setattr(P, '__name__', 'Z') or T.__name__ @ setattr(P, '__len__', lambda s: 3) or len(o) @ type.__setattr__(P, 'y', 3) or T.y @ type.__getattribute__(P, 'x') @ type.__call__(P).a
object.__getattribute__(P, '__name__') @ P.__init__ @ P.__init__(o) @ P.__reduce_ex__(o, 2)[0].__name__ @ P.__eq__(o, o) @ P.__hash__ is T.__hash__ @ P.__instancecheck__(o) @ P.__subclasscheck__(T)
P.__sizeof__(o) > 0 @ sys.getsizeof(P) > 0 @ vars(T)['c'].__get__(None, P)() @ T.m.__get__(None, P) @ dict.__dict__['fromkeys'].__get__(None, P) @ warnings.warn('a', P)
types.MethodType(len, P).__self__ is P @ classmethod(len).__get__(None, P).__self__ is P @ types.GenericAlias(P, (int,)).__origin__ is P @ type(types.GenericAlias(P, (int,))()) is T @ operator.index(P)
types.get_original_bases(P) @ ExceptionGroup('', [o]).split(P)[1] @ ExceptionGroup('', [o]).subgroup((P,)) is not None @ inspect.getattr_static(P, 'x') @ inspect.isabstract(P)
pickle.dumps(P) == pickle.dumps(T) @ typing.is_protocol(P) @ P.__abstractmethods__ @ P.__annotations__ @ P.__type_params__ @ P.__orig_bases__ @ P.__static_attributes__ @ P.__weakref__
P.__prepare__('a', ()) @ P.__or__ @ P.__call__ @ P.__text_signature__ @ P.__base__ @ P.__dictoffset__ @ P.name @ P.call @ P.length'''
def outcome(code, T):
    try: return re.sub(r'0x\w+', '', repr(eval(code, globals(), dict(T=T, P=next(proxies)(T), o=T(*[1] * issubclass(T, enum.Enum))))))
    except Exception as error: return type(error).__name__
for text in re.split(' @ |\n', operations):
    print(text, [outcome(text, T) for T in classes()])
