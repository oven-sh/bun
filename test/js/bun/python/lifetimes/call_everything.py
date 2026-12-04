# When native functions let go of what they get from their arguments: call_everything.py [PATTERN]
import gc, sys, re, itertools, importlib, types, signal, builtins, warnings
warnings.simplefilter('ignore'); gc.disable(); sys.unraisablehook = lambda u: None
L = []; N = [0]
class Stop(Exception): pass
def born(s):
    N[0] += 1
    if N[0] > 60: raise Stop
    s.__dict__['n'] = N[0]; L.append('+%d' % N[0]); return s
def gone(s): L.append('-%d' % s.__dict__.get('n', 0))
def sub(t): return type(t.__name__.upper(), (t,), {'__del__': gone, '__new__': lambda c, *a: born(t.__new__(c, *a))})
INT, STR, FLOAT, BYTES, TUPLE, COMPLEX = map(sub, (int, str, float, bytes, tuple, complex))
class O:
    __del__ = gone
    def __new__(c, *a): return born(object.__new__(c))
class TRUTH(O):
    def __init__(s, v): s.v = v
    def __bool__(s): L.append('b'); return s.v
class I(O):
    def __init__(s, f, k=2): s.f = f; s.k = k
    def __iter__(s): return s
    def __next__(s):
        L.append('n'); s.k -= 1
        if s.k < 0: raise StopIteration
        return s.f()
def log(name, f):
    def m(s, *a, **k): L.append(name.strip('_')); return f(s, *a)
    return m
class C(O):
    def __hash__(s): L.append('h'); return s.n & 1
for n, f in dict(eq=lambda s, o: s is o, ne=lambda s, o: s is not o, lt=lambda s, o: s.n & 1, gt=lambda s, o: s.n & 2, le=lambda s, o: 1, ge=lambda s, o: 0).items():
    setattr(C, f'__{n}__', log(n, lambda s, o, f=f: TRUTH(bool(f(s, o)))))
for n, f in dict(repr=lambda s: STR('r'), str=lambda s: STR('s'), format=lambda s, x: STR('f'), call=lambda s, *a: C()).items(): setattr(C, f'__{n}__', log(n, f))
for n in 'add sub mul truediv floordiv mod pow and or xor lshift rshift matmul divmod radd rmul rsub rand ror neg pos abs invert round trunc floor ceil'.split(): setattr(C, f'__{n}__', log(n, lambda s, *a: C()))
class Num(C): pass
for n, f in dict(index=lambda s: INT(2), int=lambda s: INT(2), float=lambda s: FLOAT(2.0), complex=lambda s: COMPLEX(1j)).items(): setattr(Num, f'__{n}__', log(n, f))
class It(C):
    item = C
    def __iter__(s): L.append('iter'); return I(s.item)
class It2(It): item = It
class ItN(It): item = Num
class ItS(It): item = staticmethod(lambda: STR('a'))
class ItB(It): item = staticmethod(lambda: BYTES(b'a'))
class Seq(C):
    def __len__(s): L.append('len'); return INT(2)
    def __getitem__(s, i):
        L.append('gi')
        if isinstance(i, int) and not 0 <= i < 2: raise IndexError
        return C()
    def __setitem__(s, i, v): L.append('si')
    def __delitem__(s, i): L.append('di')
    def insert(s, *a): L.append('ins'); return C()
class Map(Seq):
    def keys(s): L.append('keys'); return It()
    def items(s): L.append('items'); return It2()
    def __iter__(s): L.append('iter'); return I(C)
    def __contains__(s, k): return TRUTH(True)
class Any(C):
    def __getattr__(s, n):
        if n[:2] == '__': raise AttributeError(n)
        L.append('.' + n); return C()
    def __fspath__(s): return STR('/nonexistent/x')
    def __bytes__(s): return BYTES(b'ab')
    def __reduce_ex__(s, p): return TUPLE((C, (), C()))
    def __dir__(s): return ItS()
    def __enter__(s): return C()
    def __exit__(s, *a): return C()
    def __buffer__(s, f): L.append('buf'); return memoryview(BYTES(b'ab'))
    def __release_buffer__(s, v): L.append('rel')
K = dict(C='C()', N='Num()', I='It()', J='It2()', IN='ItN()', IS='ItS()', IB='ItB()', S='Seq()', M='Map()', A='Any()', l='[C(), C()]', t='(C(), C())', d='{C(): C(), C(): C()}', s='STR("a")', b='BYTES(b"a")', i='INT(1)', lt='[(C(), C()), It()]')
SELF = {'list': '[C(), C(), C()]', 'tuple': '(C(), C())', 'dict': '{C(): C(), "a": C()}', 'set': '{C(), C()}', 'frozenset': 'frozenset({C(), C()})', 'str': 'STR("a{0}%s{0[a]}")', 'bytes': 'BYTES(b"a%s")', 'bytearray': 'bytearray(b"abc")', 'int': 'INT(5)',
    'float': 'FLOAT(1.5)', 'range': 'range(3)', 'slice': 'slice(Num(), Num())', 'memoryview': 'memoryview(bytearray(b"abc"))', 'deque': 'collections.deque([C(), C(), C()], 3)', 'OrderedDict': 'collections.OrderedDict({C(): C(), "a": C()})',
    'defaultdict': 'collections.defaultdict(C(), {C(): C()})', 'keys': '{C(): C()}.keys()', 'items': '{C(): C()}.items()', 'proxy': 'types.MappingProxyType(Map())', 'array': 'array.array("i", [1, 2])', 'StringIO': 'io.StringIO("a\\nb")', 'BytesIO': 'io.BytesIO(b"a\\nb")',
    'pattern': 're.compile("(a)")', 'match': 're.match("(a)", STR("a"))', 'partial': 'functools.partial(C(), C())', 'lru': 'functools.lru_cache(1)(C())', 'ns': 'types.SimpleNamespace(a=C())', 'property': 'property(C(), C(), C())', 'ctx': 'contextvars.Context()',
    'var': 'contextvars.ContextVar("a", default=C())', 'exc': 'KeyError(C())', 'group': 'ExceptionGroup("a", [KeyError(C())])', 'Struct': 'struct.Struct("ii")', 'queue': 'queue.SimpleQueue()', 'writer': 'csv.writer(Any())', 'Decimal': 'decimal.Decimal(1)',
    'date': 'datetime.datetime(2000, 1, 1)', 'delta': 'datetime.timedelta(1)', 'Random': '_random.Random(1)', 'Element': '_elementtree.Element("a", {C(): C()})', 'frozendict': 'frozendict({C(): C()})', 'alias': 'list[C()]', 'method': 'types.MethodType(C(), C())',
    'itemgetter': 'operator.itemgetter(C(), C())', 'attrgetter': 'operator.attrgetter("a.b", "c")', 'caller': 'operator.methodcaller("a", C())', 'key': 'functools.cmp_to_key(C())(C())', 'Pickler': '_pickle.Pickler(Any())', 'type': 'type("X", (), {"a": C()})', 'gen': '(x for x in It())',
    'BufferedWriter': 'io.BufferedWriter(io.BytesIO())', 'Text': 'io.TextIOWrapper(io.BytesIO(b"a"))', 'object': 'Any()', 'local': '_thread._local()', 'future': '_asyncio.Future(loop=Any())', 'tee': 'itertools.tee(It())[0]', 'wref': '_weakref.proxy(KEPT)', 'super': 'super(Map, Map())', 'cell': 'types.CellType(C())', 'func': '(lambda *a, **k: C())', 'sm': 'classmethod(C())', 'Unpickler': '_pickle.Unpickler(Any())', 'builder': '_elementtree.TreeBuilder(C())', 'scanner': '_json.make_scanner(Any())', 'context': 'decimal.Context()', 'tz': 'datetime.timezone.utc', 'Raw': 'io.RawIOBase()', 'Reader': 'io.BufferedReader(io.BytesIO(b"ab"))', 'hash': '_hashlib.openssl_md5()', 'zobj': 'zlib.compressobj()', 'union': '(int | str)', 'tvar': '_typing.TypeVar("T")', 'db': '_sqlite3.connect(":memory:")', 'cursor': '_sqlite3.connect(":memory:").cursor()', 'ct': '(ctypes.py_object * 2)()', 'enc': '_json.make_encoder(None, C(), lambda s: STR("x"), None, ":", ",", False, False, True)'}
MODS = 'builtins _operator itertools _functools _collections _heapq _bisect math cmath _json _pickle _struct _csv binascii _codecs _abc _weakref _typing marshal unicodedata zlib _datetime _decimal array _io _sre _statistics _string _contextvars _types _hashlib _warnings _elementtree _locale _opcode _symtable _tokenize _ast _zoneinfo _lsprof _queue _uuid _blake2 _bz2 _lzma pyexpat gc'.split()
SKIP = set('input help exit quit breakpoint copyright credits license open print id hash globals locals vars compile exec eval __import__ __build_class__ register register_error register_dialect unregister setcontext field_size_limit _reset_registry open_code get put join __sizeof__ __hash__ __class__ __del__ '
    '__init_subclass__ __subclasshook__ _get_dump get_cache_token now today utcnow scrypt pbkdf2_hmac FileIO _acquire_lock _release_lock __subclasses__ _set_factories seed buffer_info sentinel __lazy_import__ __dir__ dir setlocale textdomain bindtextdomain collect enable disable freeze unfreeze set_debug set_threshold get_objects get_referrers get_count get_stats generate_time_safe from_address from_param in_dll enable_load_extension load_extension'.split()) - {'get', 'join', 'put', 'print'}
KEPT = Map(); G = dict(globals()); G.update({m: importlib.import_module(m) for m in MODS + 'collections io functools contextvars struct queue csv decimal datetime _random operator _thread _asyncio _sqlite3 ctypes'.split()})
targets = [f'{m}.{n}' for m in MODS for n, f in sorted(vars(G[m]).items()) if callable(f) and n not in SKIP and not (isinstance(f, type) and issubclass(f, BaseException) and n not in ('OSError', 'SyntaxError', 'BaseExceptionGroup', 'UnicodeDecodeError', 'ImportError', 'StopIteration'))]
for k, e in SELF.items():
    N[0] = 0; o = eval(e, G)
    targets += [f'({e}).{n}' for n in sorted(dir(type(o))) if n not in SKIP and callable(getattr(type(o), n, 0)) and not (k == 'queue' and n == 'get') and (k == 'object' or getattr(type(o), n) is not getattr(object, n, None)) and not isinstance(getattr(type(o), n), types.FunctionType)]
del o
SYNTAX = """a[b]|a[b:b]|a in b|a not in b|a + b|a * b|a % b|a ** b|a @ b|a | b|a & b|a - b|a == b|a < b|a < b < a|a is b|a and b|a or b|not a|-a|[*a, *b]|(*a, b)|{*a, *b}|{**a, **b}|{a: b}|{a, b}|a(*b)|a(**b)|a(b, *b, k=b)|C()(*a, **b)|len(*a)|dict(**a)|
f'{a}{b!r}'|f'{a:{b}}'|t'{a}{b}'|'%s%r' % (a, b)|'%(a)s' % a|'%d%c' % (a, b)|'%*d' % (a, b)|b'%s%a' % (a, b)|'{0.x}{1[0]}'.format(a, b)|[x for x in a if b]|{x: b for x in a}|[y for x in a for y in x]|a if b else a|a.x|a.x(b)|a.x.y|(lambda x=a, *, y=b: 0)|(x := a, x := b)|
!x, y = a|!x, *y = a|!(x, y), z = a|!a[b] = C()|!del a[b]|!a[b] += C()|!a.x = b|!a.x += b|!del a.x|!x = a; x += b|!x = a; x *= b|!x = a; x |= b|!x = [C(), C()]; x[:] = a|!x = [C(), C()]; x[::-1] = a|!x = [C(), C()]; x[a] = b|!x = [C(), C()]; del x[a:b]|
!with a as x, b as y: L.append('w')|!with a: raise KeyError(b)|!for x in a: L.append('l')|!for x, y in a: L.append('l')|!for x in a: break|!raise a|!raise a from b|!raise KeyError(a) from KeyError(b)|!assert a, b|!class X(a, k=b): pass|!class X(metaclass=a): x = b|!class X: x = a; __slots__ = b|
!match a:\\n  case [x, y]: L.append('m')|!match a:\\n  case {1: x, **y}: L.append('m')|!match a:\\n  case C(x=y): L.append('m')|!match a:\\n  case 1 | 'a': L.append('m')|!try: raise KeyError(b)\\n except a: pass|!try: raise KeyError(b)\\n except* a: pass|!yield from a|!x = yield a|!@a\\n def f(): pass|!def f(x: a) -> b: pass\\n f.__annotations__|!type X = a; X.__value__|!global g; g = a; g = b; del g""".replace('|\n', '|')
targets += ['@' + s + '.' for s in re.split(r'(?<! )\|', SYNTAX)]
def function(t, c):
    if t[0] != '@': return eval('lambda: %s(%s)' % (t, ', '.join(K.get(a, 'key=C()') for a in c)), G)
    if len(c) != 1 + bool(re.search(r'\bb\b(?!\')', t)) or len(c[-1]) > 2: return
    s = re.sub(r"(?<![%!])(?<!%\()(?<!')\b[ab]\b(?!')", lambda m: '(' + K[c[m[0] == 'b']] + ')', t[1:-1].replace('\\n', '\n'))
    exec('def f():\n ' + (s[1:] if s[0] == '!' else 'return ' + s), G); return G['f']
def alarm(*a): raise Stop
signal.signal(signal.SIGALRM, alarm)
out, sys.stdout = sys.stdout, open('/dev/null', 'w')
combos = [()] + [(a,) for a in K] + list(itertools.product(K, K)) + [(a, b, c) for a in 'C I S l s'.split() for b in 'C N I t'.split() for c in 'C N I d'.split()]
part, parts = map(int, (sys.argv[2:] or ['0/1'])[0].split('/'))
for t in targets[part::parts]:
    if not re.search(sys.argv[1] if sys.argv[1:] else '', t): continue
    for c in combos + [(a, 'key=C') for a in K if t.endswith(('sorted', 'min', 'max', 'groupby'))] + [('key=C',)] * t.endswith('sort'):
        if not (f := function(t, c)): continue
        N[0] = 0; L.clear(); signal.setitimer(signal.ITIMER_REAL, 2)
        try:
            r = f(); L.append('|')
            for _ in range(3 * hasattr(type(r), '__next__')): next(r); L.append('|')
        except Stop: L[:] = ['stop']
        except BaseException as e: L.append(type(e).__name__)
        r = None; signal.setitimer(signal.ITIMER_REAL, 0)
        if L[:1] != ['stop']: print(t, *c, '::', *L, file=out)
    gc.collect()
